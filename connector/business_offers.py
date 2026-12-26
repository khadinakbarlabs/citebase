"""What a website sells, from its page data, menus, price lists and headings.

A wrong offer is worse than a missing one, so every name passes the same strict filter (business_names.py), each source has
a weight, and weak finds are dropped when the site already gave enough strong ones (business_merge.py). Input is the page
facts of scripts/site_business.py.
"""
from __future__ import annotations

import re
import urllib.parse
from collections import Counter

import tools  # noqa: F401  (puts the shared scripts folder on the import path)
import business_places as bp
import business_sections as sections
import business_vocab as vocab
import site_prices
import site_words as sw
from business_merge import CARD, ENOUGH, FOOTER, MENU, PRICED, SCHEMA, choose, merge, path_of, same_thing_in_places
from business_names import borrowed, key_of, plan_name, row, tidy_name, usable
from business_sections import TYPE_OF
from site_business import COMPARE, link_group

_PICKS = {"featured", "popular", "trending", "highlights", "new", "new in", "new arrivals", "explore categories",
          "bestsellers", "best sellers", "beliebt", "en vedette", "destacados"}
_REVIEW = re.compile(r"\b(?:rating|ratings|reviews?|out of 5|in stock|sold out|final stock|save \d+)\b|\d%", re.I)
_FOR_WHOM = re.compile(r"(?:for|para|für|pour|per|voor)\b", re.I)
_GOOD_CAUSE = re.compile(r"\b(?:fund|donations?|fundraisers?)$", re.I)  # what a shop gives to, not what it sells
INSTITUTIONS = ("school", "charity", "public")
MIN_FAMILY = 3  # pages below one menu entry that make it a part of the business


# ---------------------------------------------------------------- page data
def from_schema(page: dict, brand: str) -> list[dict]:
    listed, path = page["facts"]["schema"]["offers"], path_of(page["url"])
    if sw.ARTICLE_PATH.search(path):
        return []  # products named on an integrations or help page belong to somebody else
    listing = sw.folder_kind(path)[0] == "category"
    tiers = sum(bool(_tier(o["name"], brand)) for o in listed)
    out = []
    for offer in listed:
        name, kind = tidy_name(offer["name"]), offer["type"]
        if kind != "plan" and _tier(name, brand) and (tiers >= 2 or page["role"] == "plan"):
            name, kind = _tier(name, brand), "plan"  # 'Standard Features' and 'Pro Features' are the plans Standard and Pro
        if listing and kind == "product" and any(sw.fold(name) == sw.fold(h) for h in page["h1"]):
            kind = "category"
        url = page["same"](offer["url"])
        if offer["url"] and not url and _elsewhere(offer["url"], page["url"]):
            continue  # a list of the best tools names other firms' products, with their addresses
        if sw.ARTICLE_PATH.search(path_of(url)) or not usable(name, brand, words=10 if kind == "product" else 7,
                                                              plan=kind == "plan"):
            continue
        own = kind == "product" and sw.folder_kind(path)[1] > 0 and len(listed) == 1
        name, price, detail = _billed({**offer, "name": name}) if kind == "plan" else (name, offer["price"], offer["detail"])
        price = site_prices.with_payer(price, page["facts"]["text"]) if kind == "plan" and page["role"] == "plan" else price
        out.append(row(name, kind, SCHEMA, "schema", detail=detail, price=price, url=url or (page["url"] if own else ""),
                       own=own))
    return out


def _tier(name: str, brand: str) -> str:
    """The plan a name stands for: 'Standard features' and 'Acme Mover plan' are the plans Standard and Mover. '' for others."""
    bare = re.sub(r"^" + re.escape(brand) + r"\s+(?!for\b)", "", tidy_name(name), flags=re.I) if brand else name
    return plan_name(bare) or (bare[:-5].strip() if bare.lower().endswith(" plan") and len(bare.split()) == 2 else "")


def _elsewhere(url: str, page: str) -> bool:
    """Whether an address belongs to another firm. 'shop.acme.com' and 'acme.com' are one."""
    def firm(address: str) -> str:
        return ".".join((urllib.parse.urlsplit(address).hostname or "").split(".")[-2:])
    try:
        return firm(url) != firm(page)
    except ValueError:
        return False


def _billed(plan: dict) -> tuple[str, str, str]:
    """'Pro, billed monthly' at $12 'per user per month' is the plan Pro at '$12 / user / month'."""
    name = re.sub(r"[\s,(–—-]+(?:billed |paid )?(?:monthly|annually|yearly|annual|per month|per year|month|year)\)?$",
                  "", plan["name"], flags=re.I) or plan["name"]
    price, unit = plan["price"], site_prices.unit(plan["detail"])
    if price and " / " not in price:
        # 'Billed annually' says when it is paid, not that the price is for a year.
        period = re.search(r"\b(month)|(?<!billed )(?<!paid )\b(?:year|annual)", f"{plan['name']} {plan['detail']}", re.I)
        price += unit or (f" / {'month' if period[1] else 'year'}" if period else "")
    return name, price, "" if re.match(r"per \w+", plan["detail"]) else plan["detail"]


# ---------------------------------------------------------------- menus and cards
def link_kind(link: dict) -> str:
    """What a menu link points at. Its own folder says more than the label above it, except under labels such as 'Industries'."""
    group = link_group(link)
    if group in ("audience", "place", "compare") or link["folder"] in ("place", "audience", "compare", "plan"):
        return group if group in ("audience", "place", "compare") else link["folder"]
    return link["folder"] if link["folder"] in sw.SELLING and not (link["folder"] == "product"
                                                                   and group in ("service", "category")) else group


def _industries(links: list[dict]) -> set[str]:
    """Services menus that list 'SaaS', 'Education', 'Real estate' list customers. One such word alone can be a service."""
    names = {link["name"] for link in links if link_kind(link) == "service"
             and bp.INDUSTRY.fullmatch(link["name"].strip())}
    return names if len(names) >= 3 else set()


def _is_story(link: dict) -> bool:
    path = path_of(link["url"])
    return bool(sw.ARTICLE_PATH.search(path) or COMPARE.search(path) or sw.SEASON.match(link["group"]))


def from_links(page: dict, brand: str, software: bool) -> list[dict]:
    links = [*page["facts"]["menu"], *page["facts"]["cards"]]
    children = Counter(sw.fold(link["group"]) for link in links if link_kind(link) in sw.SELLING)
    industries, out = _industries(links) | bp.customer_lists(links), []
    for link in links:
        kind = link_kind(link)
        name = _full_name(link, brand) if kind == "product" else tidy_name(link["name"])
        if kind == "solution" and bp.is_audience(name) or link["name"] in industries:
            continue  # 'Online stores' under Solutions is a customer group, see business_places.audiences()
        if kind not in sw.SELLING or _is_story(link) or not usable(name, brand, words=9 if link["price"] else 6):
            continue
        if name.count(",") and len(name.split()) > 3 and not link["price"]:
            continue  # 'Content updates, delivered at record speed' is a promise
        if link["zone"] not in ("menu", "footer") and not link["price"] and sw.CHATTY.search(name):
            continue
        if _FOR_WHOM.match(name.removeprefix(brand).strip()) and name.startswith(brand) and not link["price"]:
            continue  # 'Acme for hotels' is Acme, told to hotels
        if (software or not link["price"]) and borrowed(name) or kind in (
                "category", "product") and sections.is_shelf_label(name):
            continue
        weight = MENU if link["zone"] == "menu" else FOOTER if link["zone"] == "footer" else PRICED if link[
            "price"] else CARD
        weight += 0.4 if weight == MENU and children[sw.fold(name)] >= 2 else -0.3 if sw.fold(
            link["group"]) in _PICKS else 0
        out.append(row(name, "feature" if kind == "solution" and software else TYPE_OF[kind], weight, "menu"
                       if weight > PRICED else "page", detail=_more(link["more"]), price=link["price"], url=link["url"],
                       own=bool(link["folder"])))
    return out


def _full_name(link: dict, brand: str) -> str:
    """'Steel' that links to '/products/acme-coffee-maker-steel' is the 'Coffee maker steel'."""
    name = tidy_name(link["name"])
    words, own = sw.fold(name).split(), sw.fold(brand).split()
    slug = [w for w in re.split(r"[-_]+", path_of(link["url"]).rstrip("/").rsplit("/", 1)[-1].lower()) if w.isalpha()]
    slug = [w for w in slug if w not in own and w != "".join(own)]
    if words and all(w in vocab.VARIANTS for w in words) and 2 <= len(set(slug) - set(words)) <= 4:
        return tidy_name(" ".join([w for w in slug if w not in words] + words))
    return name


def _more(text: str) -> str:
    """The line under a card's name, without its badge, price and star rating."""
    words = text.split()
    while words and sw.fold(words[0]) in sw.BADGE:
        words = words[1:]
    line = " ".join(words)
    price, start, end = site_prices.read(line)
    if price and start <= 3:
        line = re.sub(r"^[\s–—-]+", "", line[end:])
    elif price and end >= len(line) - 2:
        line = line[:start].strip(" –—-")
    whole = not line.isupper() and (line[:1].isupper() or line[:1].isdigit()
                                    or not line[:1].isascii())  # not the tail of some other sentence
    return line if whole and len(line.split()) >= 3 and not _REVIEW.search(line) else ""


def families(page: dict, brand: str, kind: str) -> list[dict]:
    """Menu entries with three or more pages of their own below them: '/medical-negligence' with '/medical-negligence/...'.

    A law firm or a furniture shop often has no 'Services' or 'Products' label, but its menu still shows its parts."""
    menu = {path_of(link["url"]).rstrip("/"): link for link in reversed(page["facts"]["menu"])
            if link["zone"] == "menu"}
    below: Counter = Counter()
    for path in menu:
        parts = path.split("/")[1:]
        below.update("/" + "/".join(parts[:n]) for n in range(1, min(len(parts), 4)))
    out: list[dict] = []
    for path, count in sorted(below.items(), key=lambda item: item[0].count("/")):
        link = menu.get(path)
        if not link or count < MIN_FAMILY or _is_story(link) or any(
                path.startswith(path_of(r["url"]).rstrip("/") + "/") for r in out):
            continue
        name = tidy_name(link["name"])
        if link_kind(link) or not usable(name, brand, words=4) or sections.is_shelf_label(name) or bp.is_audience(name) \
                or sw.fold(name) in vocab.BROAD:
            continue
        out.append(row(name, "category" if kind == "shop" else "service", MENU - 0.1, "menu", detail=_more(link["more"]),
                       url=link["url"], own=True))
    return out if len(out) >= 2 else []


def trades(page: dict, brand: str) -> list[dict]:
    """'Boiler repair' or 'Web design' straight in the menu, with no 'Services' label above it."""
    out = []
    for link in page["facts"]["menu"]:
        name = tidy_name(link["name"])
        words = sw.fold(name).split()
        if link["zone"] == "menu" and words and words[-1] in vocab.TRADES and not link_kind(link) and not _is_story(
                link) and usable(name, brand, words=4) and path_of(link["url"]).strip("/"):
            out.append(row(name, "service", MENU - 0.2, "menu", detail=_more(link["more"]), url=link["url"], own=True))
    return out


# ---------------------------------------------------------------- the whole site
def words_of(pages: list[dict]) -> dict[str, set[str]]:
    """{common, proper}: words the site writes in small letters somewhere, and words that keep their capital in the middle of a
    sentence and are never written small. Those are names."""
    text = " ".join(" ".join((p["description"], p["facts"]["text"], *p["facts"]["paragraphs"],
                              *(b["after"] for b in p["facts"]["blocks"]))) for p in pages[:15])
    common = {sw.fold(w) for w in re.findall(r"(?<![\w.])[^\W\d_A-Z][^\W\d_]+", text) if w[0].islower()}
    inside = re.findall(r"(?<=[a-z,] )[A-Z][a-z]+(?=[ ,.][a-z ])", " ".join(t for p in pages[:15] for t in (
        p["description"], *p["facts"]["paragraphs"], *(b["after"] for b in p["facts"]["blocks"]))))
    return {"common": common, "proper": {w for w in map(sw.fold, inside) if not {w, w + "s", w.removesuffix("s")} & common}}


def _shown_price(found: dict, software: bool) -> dict:
    """Software is billed per month, user or thousand results. A bare '$12' would mislead, so it is left out."""
    price = found["price"]
    bare = price and " / " not in price and not price.endswith(" once") and re.search(r"[1-9]", price)
    return {**found, "price": ""} if bare and (software or found["type"] == "plan") else found


def find(pages: list[dict], brand: str, kind: str, addresses: dict[str, str], *,
         scoped: bool = False) -> tuple[list[dict], list[str]]:
    """(offers for the answer, places found inside repeated offer names)."""
    software, common = kind == "software", words_of(pages)["common"]
    rows: list[dict] = []
    titles = {link["url"].rstrip("/"): link["name"] for page in reversed(pages) for link in page["facts"]["menu"]}
    for n, page in enumerate(pages):
        found = from_schema(page, brand) + from_links(page, brand, software) + sections.from_own_page(page, brand)
        found += sections.from_sections(page, brand, software) + sections.from_price_rows(page, brand, kind)
        found += sections.from_plans(page, brand)
        if scoped:
            tiers = {sw.fold(r["name"]) for r in found if r["type"] == "plan"}
            found += [r for r in sections.from_items(page, brand) if sw.fold(r["name"]) not in tiers]
        elif kind == "shop":
            found = [r for r in found if r["name"].split()[0].lower() not in vocab.VERBS_FIRST
                     and not _GOOD_CAUSE.search(r["name"])] + sections.from_listings(
                page, brand, titles)  # 'Replace bag parts' is a button of the shop
        if kind in INSTITUTIONS:  # a menu of 'Policies' and 'Term dates' lists pages, only what they call a service is one
            found = [r for r in found if r["type"] == "service" and (r["source"] == "schema" or kind != "public")]
        elif n == 0 and not scoped and not software:
            found += families(page, brand, kind) + (trades(page, brand) if kind != "shop" else [])
        rows += [{**_shown_price(r, software), "read": page["url"]} for r in found]
    if pages and not scoped and kind not in ("shop", *INSTITUTIONS) and len({key_of(r["name"]) for r in rows if r["type"] != "plan"}) < ENOUGH:
        rows += [{**r, "read": pages[0]["url"]} for r in sections.from_home(pages[0], brand, kind, common)]
    rows, places = same_thing_in_places(rows) if kind != "shop" else (rows, [])  # 'Shirt in navy' names a colour
    # Its own page if a link names one, else the page the offer was read on.
    chosen = [r if r["own"] else {**r, "url": addresses.get(key_of(r["name"])) or r["url"] or r["read"]}
              for r in choose(merge(rows), kind)]
    return [{k: r[k] for k in ("name", "type", "detail", "price", "url", "source")} for r in chosen], places


_row = row  # the name the tests know it by
