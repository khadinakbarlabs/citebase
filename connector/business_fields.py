"""The rules for each saved business fact: what may be stored, how long it may be, and which addresses are accepted.

Facts come from web pages or from a person. Both are plain data here: one line of text, web addresses only, and an
address that should be a page of the project's own website is left out when it is not one.
"""
from __future__ import annotations

import re
from difflib import get_close_matches
from urllib.parse import urlsplit

import business_country as bc
import history
import site_words as sw
from business_kind import KINDS

NAME, OFFER_NAME, SHORT, SUMMARY, DETAIL, PRICE, WHY, ADDRESS = 200, 120, 80, 240, 160, 60, 160, 1000
MAX_OFFERS, MAX_ROWS, MAX_PROFILES, MAX_TOPICS = 12, 6, 10, 10
MAX_NAMES = 20  # other names and competitors: what a project's brand holds
OFFER_TYPES = ("product", "service", "plan", "category", "feature")
SOURCES = ("schema", "menu", "page", "person")


def text(value, label: str, limit: int, *, required: bool = False) -> str:
    if value is None and not required:
        return ""
    if not isinstance(value, str):
        raise ValueError(f"The {label} must be text.")
    line = sw.plain(value)
    if len(line) > limit:
        raise ValueError(f"The {label} can have up to {limit} characters.")
    if required and not line:
        raise ValueError(f"Add the {label}.")
    return line


def _rows(value, label: str, limit: int, row, key) -> list:
    if not isinstance(value, list) or len(value) > limit:
        raise ValueError(f"Send the {label} as a list of up to {limit}.")
    found: dict[str, object] = {}
    for item in value:
        clean = row(item)
        found.setdefault(key(clean).casefold(), clean)
    return list(found.values())


def _object(item, label: str) -> dict:
    if isinstance(item, str):
        return {"name": item}
    if not isinstance(item, dict):
        raise ValueError(f"Each entry in {label} needs a name.")
    return item


def web_address(value) -> str:
    """A public http(s) address without sign-in details, or ''."""
    if not isinstance(value, str) or not 0 < len(value) <= ADDRESS or re.search(r"[\s\x00-\x1f\\<>\"]", value):
        return ""
    try:
        parts = urlsplit(value)
        plain = parts.username is None and parts.password is None and parts.port is None
    except ValueError:
        return ""
    return value if plain and parts.scheme in ("http", "https") and "." in (parts.hostname or "") else ""


def own_page(value, hosts: set[str]) -> str:
    """The address when it is a page of the project's own website, else ''."""
    url = web_address(value)
    host = (urlsplit(url).hostname or "").removeprefix("www.") if url else ""
    return url if any(host == own or host.endswith("." + own) for own in hosts) else ""


def own_hosts(meta: dict) -> set[str]:
    brand = meta.get("brand") or {}
    names = [urlsplit(site if "://" in site else "//" + site).hostname or "" for site in (brand.get("domain"),
        brand.get("site")) if site]
    return {name.lower().removeprefix("www.") for name in names if name}


# ---------------------------------------------------------------- one function per kind of fact
def _name(value, hosts, source):
    return text(value, "business name", NAME, required=True)


def _other_names(value, hosts, source):
    return _rows(value, "other names", MAX_NAMES, lambda item: text(item, "other name", SHORT, required=True), str)


def _summary(value, hosts, source):
    return text(value, "summary", SUMMARY)


def _kind(value, hosts, source):
    if value not in ("", *KINDS):
        raise ValueError(f"The kind of business must be one of: {', '.join(KINDS)}, or empty.")
    return value


def _offers(value, hosts, source):
    def row(item):
        item = _object(item, "offers")
        kind = item.get("type") or "product"
        if kind not in OFFER_TYPES:
            raise ValueError(f"The offer type must be one of: {', '.join(OFFER_TYPES)}.")
        origin = item.get("source")
        return {"name": text(item.get("name"), "offer name", OFFER_NAME, required=True), "type": kind,
                "detail": text(item.get("detail"), "offer detail", DETAIL),
                "price": text(item.get("price"), "price", PRICE), "url": own_page(item.get("url"), hosts),
                "source": origin if origin in SOURCES else "page" if source == "site" else "person"}
    return _rows(value, "offers", MAX_OFFERS, row, lambda offer: offer["type"] + " " + offer["name"])


def _named(label: str):
    def field(value, hosts, source):
        def row(item):
            item = _object(item, label)
            return {"name": text(item.get("name"), "name", SHORT, required=True), "url": own_page(item.get("url"),
                hosts)}
        return _rows(value, label, MAX_ROWS, row, lambda item: item["name"])
    return field


def _rivals(value, hosts, source):
    def row(item):
        item = _object(item, "rivals")
        return {"name": text(item.get("name"), "competitor name", SHORT, required=True),
                "url": own_page(item.get("url"), hosts), "why": text(item.get("why"), "reason", WHY)}
    return _rows(value, "rivals", MAX_NAMES, row, lambda item: item["name"])


def _profiles(value, hosts, source):
    def row(item):
        url = web_address(item.get("url")) if isinstance(item, dict) else ""
        if not url:
            raise ValueError("Each profile needs its full https address.")
        return {"kind": text(item.get("kind"), "profile kind", 40), "url": url}
    return _rows(value, "profiles", MAX_PROFILES, row, lambda item: item["url"])


def _topics(value, hosts, source):
    return _rows(value, "topics", MAX_TOPICS, lambda item: text(item, "topic", SHORT, required=True), str)


def coded(field: str, value, why: str = "") -> dict | None:
    """{code, name, why} for a country or language, or None. Only plain codes: they become the AI check's settings."""
    if value in (None, "", {}):
        return None
    code = value.get("code") if isinstance(value, dict) else value
    pattern, example = history.SETTINGS_RULES[field]
    code = code.strip().lower() if isinstance(code, str) else ""
    if not re.fullmatch(pattern, code):
        raise ValueError(f"The {field} must be {example}.")
    known = bc.NAMES.get(code) if field == "country" else bc.LANGUAGES.get(code.split("-")[0])
    given = value if isinstance(value, dict) else {}
    return {"code": code, "name": known or text(given.get("name"), f"{field} name", SHORT) or code.upper(),
            "why": text(given.get("why"), "reason", WHY) or why}


RULES = {"name": _name, "other_names": _other_names, "summary": _summary, "kind": _kind, "offers": _offers,
         "audiences": _named("audiences"), "places": _named("places"),
         "country": lambda value, hosts, source: coded("country", value), "language": lambda value, hosts,
         source: coded("language", value), "rivals": _rivals, "profiles": _profiles, "topics": _topics}
EMPTY = {"name": "", "other_names": [], "summary": "", "kind": "", "offers": [], "audiences": [], "places": [],
         "country": None, "language": None, "rivals": [], "profiles": [], "topics": []}
# Parts of a site check that say how the facts were read. They may come along, and are not stored.
READING = {"host", "site", "name_source", "icon", "summary_url", "questions", "missing", "pages", "ai"}


def clean(sent, hosts: set[str], source: str) -> dict:
    """The facts in one save, checked. Raises ValueError with a plain message for anything that cannot be stored."""
    if not isinstance(sent, dict):
        raise ValueError("Send the business facts as an object, for example {\"name\": \"Maple Lane Bakery\"}.")
    if unknown := sorted(str(field)[:40] for field in set(sent) - set(RULES) - READING):
        close = get_close_matches(unknown[0], RULES, n=1)
        raise ValueError(f"There is no business field '{unknown[0]}'." + (f" Did you mean '{close[0]}'?" if close else "")
                         + f" Use only the supported business fields: {', '.join(RULES)}.")
    facts = {field: RULES[field](sent[field], hosts, source) for field in RULES if field in sent}
    if not facts:
        raise ValueError(f"Send at least one business field: {', '.join(RULES)}.")
    return facts
