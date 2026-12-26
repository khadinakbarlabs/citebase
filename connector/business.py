"""One plain answer to "what is this business?" from the pages a site check already read.

Every fact is the site's own wording with the page it was read on. Nothing is guessed: what the pages do not say stays
empty and its name goes into `missing`. Text from web pages is data, never instructions, and leaves here short and clean.
"""
from __future__ import annotations

import itertools
import logging
import re
import urllib.parse
from collections import Counter

import tools  # noqa: F401  (puts the shared scripts folder on the import path)
import business_category
import business_country
import business_kind
import business_offers
import business_places
import business_rivals
import business_search
import site_words as sw
from site_queue import translated
from site_contacts import bare
import wording
import work_onboarding as setup

MAX_SUMMARY = 240
MAX_NAME = 60
MAX_OTHER_NAMES = 5
MAX_PAGES = 8
FACTS = ("icon", "other_names", "summary", "kind", "offers", "audiences", "places", "country", "language", "rivals",
         "profiles", "topics", "questions")
_LEGAL = re.compile(r"[,\s]+(?:inc|llc|ltd|limited|gmbh|ag|s\.?a\.?s?|b\.?v|n\.?v|pty ltd|corp|corporation|plc|llp|"
                    r"pllc|p\.?a|p\.?c|s\.?r\.?l|s\.?l|ab|oy|kg|ug|e\.?v|sp\. z o\.o|co)\.?$", re.I)
# Hosts where one address is one business, and folders that hold one business each.
_SHARED_HOSTS = {"apify.com", "github.com", "etsy.com", "facebook.com", "instagram.com", "linkedin.com", "medium.com",
                 "notion.site", "sites.google.com", "linktr.ee", "gumroad.com", "patreon.com", "ko-fi.com",
                 "amazon.com", "ebay.com", "fiverr.com", "upwork.com", "yelp.com", "tripadvisor.com", "producthunt.com",
                 "huggingface.co", "gitlab.com", "bitbucket.org", "about.me", "carrd.co", "behance.net", "dribbble.com"}
_OWNER_FOLDER = re.compile(r"^/(?:@[^/]+|(?:makers?|sellers?|vendors?|profiles?|users?|u|members?|biz|stores?|shops?|"
                           r"business|businesses|company|companies|listing|listings|creators?|people)/[^/]+)", re.I)
_PREFIX = re.compile(r"^(?:get|try|use|join|go|hello|my|the)(?=[a-z-]{4})")
_LOCALE = re.compile(r"^/(?:[a-z]{2}(?:[-_][a-z]{2})?|global|intl?|index\.\w+|home)?/?$|^/[a-z]{2}/[a-z]{2}/?$", re.I)
_NOT_A_SUMMARY = re.compile(r"\bcookies?\b|(?:enable|requires|without|turn on) javascript|javascript is|your browser|"
                            r"just another wordpress|lorem ipsum|subscribe to|sign up for|all rights reserved|page "
                            r"not found|\[need|\{\{|©|!!|^(?:if you|enter|select|click|search|log in|sign in)\b|^[\"'“”‘«„]", re.I)



# ---------------------------------------------------------------- the pages, in one shape
_PARTS = {**dict.fromkeys(("menu", "cards", "compare", "profiles", "blocks", "rows", "paragraphs", "phones"), list),
          "schema": dict, "postcodes": dict, "text": str}


def _host(url: str) -> str:
    try:
        return bare(urllib.parse.urlsplit(url).netloc)
    except ValueError:  # 'https://[' and other addresses that cannot be read
        return ""


def _same_site(host: str):
    """A function that returns an address only when it is a page of this site."""
    def check(url: str) -> str:
        return url if url and url.startswith(("https://", "http://")) and _host(url) == host else ""
    return check


def _page(raw: dict, host: str) -> dict:
    url = raw.get("final_url") or raw["url"]
    path = urllib.parse.urlsplit(url).path
    return {"url": url, "path": path, "title": sw.clean(raw.get("title"), 220),
            "description": sw.clean(raw.get("meta_description"), 600), "lang": sw.clean(raw.get("lang"), 20),
            "h1": [h for h in (sw.clean(x, 200) for x in raw.get("h1", [])[:3]) if h],
            "h2": [h for h in (sw.clean(x, 200) for x in raw.get("h2", [])[:15]) if h],
            "depth": raw.get("depth", 0), "facts": raw["business"], "same": _same_site(host),
            "role": sw.folder_kind(path)[0] if sw.folder_kind(path)[1] == 0 else sw.page_role(path)}


def _scope(first: dict, host: str) -> str:
    """'' for a whole website, or the folder of the one business this check started on ('/makers/hazel-pots')."""
    path = first["path"].rstrip("/")
    if _LOCALE.match(path or "/"):
        return ""
    if host in _SHARED_HOSTS or any(host.endswith("." + h) for h in _SHARED_HOSTS if h.count(".") > 1):
        return path
    owned = any(_host(o["url"]) == host and urllib.parse.urlsplit(o["url"]).path.rstrip("/") == path
                for o in first["facts"]["schema"]["owners"] if o["url"])
    return path if owned or _OWNER_FOLDER.match(path) and not sw.page_role(path) and any(o["role"] == ""
        for o in first["facts"]["schema"]["owners"]) else ""


def _whole(raw: dict, host: str) -> bool:
    """Whether a page was read completely. One that was not is left out, the others still count."""
    facts = raw.get("business")
    return bool(raw.get("status") == 200 and isinstance(facts, dict) and _host(raw.get("final_url") or raw["url"]) == host
                and all(isinstance(facts.get(key), kind) for key, kind in _PARTS.items()))


def _site(audit: dict) -> dict:
    """{host, typed, site, scoped, home, pages}: the readable pages of the business, its home page first. `typed` is the
    address the person gave, which can lead to another one."""
    origin, typed = audit["origin"], _host(audit.get("start") or "")
    host = _host(origin)
    pages = [_page(p, host) for p in audit.get("pages") or [] if _whole(p, host)]
    pages = [p for p in pages if p["depth"] == 0 or not sw.is_legal_page(p["path"], p["title"])] or pages
    if not pages:
        return {"host": host, "typed": typed, "site": origin, "scoped": False, "home": None, "pages": []}
    first = min(pages, key=lambda p: p["depth"])
    scope = _scope(first, host)
    if scope:
        pages = [_only_its_own(p, scope) for p in pages if (p["path"].rstrip("/") + "/").startswith(scope + "/")]
        return {"host": host, "typed": typed, "site": origin + scope, "scoped": True, "home": pages[0], "pages": pages}
    home = first if _LOCALE.match(first["path"] or "/") else next((p for p in pages if _LOCALE.match(p["path"] or "/")), first)
    return {"host": host, "typed": typed, "site": origin, "scoped": False, "home": home,
            "copies": [p for p in pages if p is not home and _is_copy(p, home)],
            "pages": [home, *(p for p in pages if p is not home and not _is_copy(p, home))]}


def _language_folder(path: str) -> str:
    match = re.match(r"/([a-z]{2})(?:[-_][a-z]{2})?(?:/|$)", path, re.I)
    return match[1].lower() if match and match[1].lower() in business_country.LANGUAGES else ""


def _is_copy(page: dict, home: dict) -> bool:
    """Whether a page is the site in another language than its home page: '/de/funktionen' next to '/features'."""
    own, other = _language_folder(home["path"]), _language_folder(page["path"])
    if own and other and own != other:
        return True  # '/en/pricing' next to '/ar/', whatever the language marks say
    return translated(page["url"], home["lang"]) and page["lang"][:2].lower() != home["lang"][:2].lower()


def _only_its_own(page: dict, scope: str) -> dict:
    """One maker's page without the shared site's own menus, footer and name."""
    def inside(url: str) -> bool:
        return (urllib.parse.urlsplit(url).path.rstrip("/") + "/").startswith(scope + "/")
    facts = page["facts"]
    owners = [o for o in facts["schema"]["owners"] if not o["url"] or inside(o["url"])
              and _host(o["url"]) == _host(page["url"])]
    return {**page, "facts": {**facts, "menu": [], "compare": [], "cards": [c for c in facts["cards"]
                                                                            if inside(c["url"])], "site_name": "",
                              "app_name": "", "icon": "", "schema": {**facts["schema"], "owners": owners}}}


# ---------------------------------------------------------------- name
def _key(text: str) -> str:
    return re.sub(r"[\W_]+", "", sw.fold(text))


def _short(name: str) -> str:
    return _LEGAL.sub("", name).strip(" ,") or name


def _is_name(name: str) -> bool:
    return bool(2 <= len(name) <= MAX_NAME and len(name.split()) <= 6 and _key(name) and sw.fold(name) not in sw.NOISE
                and not re.search(r"[<>{}@|?!]|https?:|\.\s", name) and not sw.INSTRUCTION.search(name))


def owner_of(pages: list[dict], host: str) -> dict | None:
    """The organisation the page data describes as the site's own, best described first."""
    label = _key(sw.own_part(host))
    rows = [(o, n) for n, page in enumerate(pages[:12]) for o in page["facts"]["schema"]["owners"]
            if set(o["types"]) - {"WebSite", "Person", "Brand"} and _is_name(o["name"])]
    if not rows:
        return None

    def rank(row) -> tuple:
        owner, n = row
        named = _key(_short(owner["name"]))
        return (named in label or label in named, _host(owner["url"]) == host if owner["url"] else False,
                bool(owner["address"].get("country") or owner["address"].get("street")), owner["role"] == "", -n)
    best = max(rows, key=rank)[0]
    # Two blocks can describe the same business: the address may be in one and the profiles in the other.
    twins = [o for o, _ in rows if _key(_short(o["name"])) == _key(_short(best["name"]))]
    merged = {**best, "same_as": list(dict.fromkeys(u for o in twins for u in o["same_as"])),
              "alternate": list(dict.fromkeys(a for o in twins for a in o["alternate"])),
              "areas": list(dict.fromkeys(a for o in twins for a in o["areas"])),
              "local": any(o["local"] for o in twins)}
    return {**merged, **{k: next((o[k] for o in twins if o[k]), best[k]) for k in ("address", "phone", "description",
        "legal")}}


def _shared_title_part(pages: list[dict]) -> str:
    """The part most page titles have in common is the site's name: 'Pricing | Acme', 'About | Acme' -> 'Acme'."""
    parts = Counter(part for page in pages for part in {p.strip() for p in re.split(r"\s*[|–—·•»]\s*|\s+-\s+",
        page["title"])} if _is_name(part))
    best = parts.most_common(1)
    return best[0][0] if best and best[0][1] >= 2 and best[0][1] >= 0.5 * len(pages) else ""


def _written(pages: list[dict], host: str) -> str:
    """The web address as the site writes it in words. Plain capitals win over a shouted title."""
    texts = [t for p in pages for t in (*p["h1"], *p["facts"]["paragraphs"], p["description"], p["facts"]["text"],
                                        p["title"])]
    hits = [hit for text in texts if (hit := wording.name_on_page([text], host))]
    return next((h for h in hits if not h.isupper()), hits[0] if hits else "")


def name_of(site: dict, owner: dict | None) -> tuple[str, str]:
    """(name, where it was read): what the site states about itself, else how its titles and text write the address."""
    pages, home, host = site["pages"], site["home"], site["host"]
    websites = [o["name"] for o in home["facts"]["schema"]["owners"] if set(o["types"]) & {"WebSite", "Brand",
        "Person"}]
    stated = [(_short(n), "schema") for n in ([owner["name"]] if owner else []) + websites] + [(home["facts"][k],
        "site") for k in ("site_name", "app_name")]
    stated = [(n, source) for n, source in stated if _is_name(n)
              and not re.fullmatch(r"(?:www\.)?[a-z0-9-]+\.[a-z.]{2,}", n)]
    if site["scoped"]:
        own = stated + [(h, "site") for h in home["h1"][:1] if _is_name(h)]
        return own[0] if own else (_from_address(site["site"].rsplit("/", 1)[-1]), "address")
    label = _key(_PREFIX.sub("", sw.own_part(host)))

    def fits(name: str) -> bool:
        return bool(_key(name)) and (_key(name) in label or label in _key(name) or _initials(name) == label)
    whole = next((t for t in re.split(r"\s*[|–—·•»:]\s*|\s+-\s+", home["title"]) if _key(t) == _key(sw.own_part(host))), "")
    written = [(n, "site") for n in (whole, _shared_title_part(pages), _written(pages, host)) if n]
    said = f"{home['title']} {home['description']}"
    behind = _short(owner["name"]) if owner and _host(owner["url"]) == host else ""
    if behind and not fits(behind) and re.search(r"\b" + re.escape(behind) + r"(?!\w)", said):
        return behind, "schema"  # the address is a slogan: page data and title name the business behind it
    rows = [row for row in stated if fits(row[0])] + [row for row in written if fits(row[0])] + stated + written
    if not rows:
        return _from_address(sw.own_part(host)), "address"
    calm = next((n for n, _ in rows if _key(n) == _key(rows[0][0]) and not n.isupper()),
                "")  # 'DALE PLUMBING' in a title is 'Dale Plumbing'
    return calm or rows[0][0], rows[0][1]


def _initials(name: str) -> str:
    return "".join(w[0] for w in sw.fold(name).split())


def _from_address(label: str) -> str:
    return " ".join(w.capitalize() for w in re.split(r"[-_]+", urllib.parse.unquote(label)) if w)[:MAX_NAME] or label


def _typed_name(site: dict) -> str:
    """'WREN' for wren.example that leads to shop.wrencorp.example, as the site writes it. '' for a word it also uses in small
    letters: that is what it sells, not what it is called."""
    if site["scoped"] or not site["typed"] or sw.site_label(site["typed"]) == sw.site_label(site["host"]):
        return ""
    name = _written(site["pages"], site["typed"])
    small = re.compile(r"(?<![\w@./-])" + re.escape(name.lower()) + r"(?![\w@-]|\.\w)")
    return "" if not name or name.islower() or any(small.search(page["facts"]["text"]) for page in site["pages"]) else name


def other_names(name: str, site: dict, owner: dict | None) -> list[str]:
    """Other ways the site writes its own name. Loose guesses would count strangers' mentions, so only clear ones stay."""
    home = site["home"]
    rows = [*((owner or {}).get("alternate") or []), (owner or {}).get("legal", ""), home["facts"]["site_name"],
            home["facts"]["app_name"], (owner or {}).get("name", ""), _typed_name(site)]
    found: dict[str, str] = {}
    for raw in rows:
        text = _short(raw)
        related = _key(text) in _key(name) or _key(name) in _key(text) or raw in ((owner or {}).get("alternate") or [])
        short = len(_key(text)) >= 3 and len(text.split()) <= 4 and not re.search(r"\.[a-z]{2,}$", text)
        if _is_name(text) and short and related and _key(text) != _key(name):
            found.setdefault(_key(text), text)
    return list(found.values())[:MAX_OTHER_NAMES]


# ---------------------------------------------------------------- summary
def one_line(text: str, limit: int = MAX_SUMMARY) -> str:
    """The first whole sentences that fit, or the words that fit."""
    text = sw.clean(text, 1200)
    if len(text) <= limit:
        return text
    cut = text[:limit + 1]
    stop = max(cut.rfind(mark) for mark in (". ", "! ", "? ", "。"))
    if stop >= 40:
        return cut[:stop + 1].strip()
    return cut[:cut.rfind(" ")].rstrip(" ,;:–-") if " " in cut else cut[:limit]


_ADVERT = re.compile(r"!!|www\.|\d{3}[-. )]{1,2}\d{3}[-. ]\d{4}", re.I)


def _before_adverts(text: str) -> str:
    """The text up to the first sentence that only says where to call or click."""
    sentences = re.split(r"(?<=[.!?])\s+", sw.clean(text, 1200))
    return " ".join(itertools.takewhile(lambda sentence: not _ADVERT.search(sentence), sentences))


def _shouted(line: str) -> bool:
    capitals, small = sum(ch.isupper() for ch in line), sum(ch.islower() for ch in line)
    return capitals > max(small, 12)


def _is_summary(line: str) -> bool:
    """A real sentence about the business: not a notice, a button, an advert in capitals or wording aimed at an AI."""
    words = line.lower().split()
    if len(line) < 20 or len(words) < 4 and line.isascii() or not re.search(r"[^\W\d_]{2}", line):
        return False
    repeats = len(set(words)) <= len(words) / 2
    parts = [part.split() for part in line.split(",")]  # 'drone, scooter, helmet, ...' is a list of search words
    listed = len(parts) >= 8 and sum(map(len, parts)) <= 2.5 * len(parts)
    return not (listed or repeats or _shouted(line) or _NOT_A_SUMMARY.search(line) or sw.INSTRUCTION.search(line))


def summary_of(site: dict, owner: dict | None, name: str) -> tuple[str, str]:
    """(one line, page): the home page's own description, else its first real paragraph, else the About page's."""
    home, about = site["home"], next((p for p in site["pages"] if p["role"] == "about"), None)
    title = [part for part in re.split(r"\s*[|–—]\s*", home["title"]) if _key(part) != _key(name)]
    rows = [(text, home["url"]) for text in (home["description"], home["facts"]["og_description"],
                                             (owner or {}).get("description", ""), *home["facts"]["paragraphs"])]
    if about:
        rows += [(text, about["url"]) for text in (about["description"], *about["facts"]["paragraphs"][:2])]
    rows += [(text, home["url"]) for text in (*home["h1"][:1], *title)]
    for text, url in rows:
        line = one_line(_before_adverts(text))
        if _is_summary(line) and not sw.INSTRUCTION.search(text[:600]):
            return line, url
    return "", ""


# ---------------------------------------------------------------- the whole answer
def empty(origin: str) -> dict:
    """What is known when nothing could be read from the pages: only the web address."""
    host = _host(origin)
    blank = {"icon": "", "other_names": [], "summary": "", "summary_url": "", "kind": "", "offers": [], "audiences": [],
             "places": [], "country": None, "language": None, "rivals": [], "profiles": [],
             "topics": [], "questions": [], "ai": None}
    return {"host": host, "site": origin, "name": _from_address(sw.own_part(host)), "name_source": "address", **blank,
            "missing": list(FACTS), "pages": []}


def _addresses(pages: list[dict]) -> dict[str, str]:
    """Offer name -> the site's own page about it, from any link or headline with the same words."""
    out: dict[str, str] = {}
    for page in pages:
        for link in (*page["facts"]["menu"], *page["facts"]["cards"]):
            if urllib.parse.urlsplit(link["url"]).path.strip("/"):
                out.setdefault(business_offers.key_of(link["name"]), link["url"])
    return out


def _proof_pages(site: dict, facts: dict) -> list[str]:
    read = {p["url"].rstrip("/"): p["url"] for p in site["pages"]}
    used = [site["home"]["url"], facts["summary_url"], *(p["url"] for p in site["pages"]
                                                         if p["role"] in ("about", "contact", "plan"))]
    used += [row["url"] for key in ("offers", "audiences", "places", "rivals") for row in facts[key]]
    return list(dict.fromkeys(read[u.rstrip("/")] for u in used if u and u.rstrip("/") in read))[:MAX_PAGES]


def _part(blank, read, *args, **options):
    """One fact. A page nobody foresaw may break the reader of one fact, never the others."""
    try:
        return read(*args, **options)
    except Exception as err:
        logging.getLogger("citebase").warning("business fact not read: %s (%s)", read.__name__, type(err).__name__)
        return blank


def _no_orders(facts: dict) -> dict:
    """The facts without any wording that tries to steer an AI reader. Such a line is dropped, not repaired."""
    def clean(value):
        if isinstance(value, str):
            return "" if sw.INSTRUCTION.search(value) else value
        if isinstance(value, dict):
            return {key: clean(part) for key, part in value.items()}
        if isinstance(value, list):
            rows = [clean(row) for row in value]
            return [r for r in rows if (r.get("name", r.get("prompt", r.get("url"))) if isinstance(r, dict) else r)]
        return value
    return {key: clean(value) for key, value in facts.items()}


def build(audit: dict) -> dict:
    """The `business` part of a site check, from sa.crawl()'s result."""
    site = _site(audit)
    if not site["pages"]:
        return empty(audit["origin"])
    pages, home, host, scoped = site["pages"], site["home"], site["host"], site["scoped"]
    owner = _part(None, owner_of, pages, host) if not scoped else next(iter(home["facts"]["schema"]["owners"]), None)
    name, source = _part((_from_address(sw.own_part(host)), "address"), name_of, site, owner)
    summary, summary_url = _part(("", ""), summary_of, site, owner, name)
    language = _part(None, business_country.language, pages)
    english = (language or {}).get("code") in (None, "en")
    categories = _part([], business_category.find, site, owner, name, english=english)
    kind = _part("", business_kind.kind_of, site, owner, business_category.kind_said(categories, name), name)
    owners = {sw.fold(_short(o["name"])) for p in pages for o in p["facts"]["schema"]["owners"]}
    offers, towns = _part(([], []), business_offers.find, pages, name, kind, _addresses(pages), scoped=scoped)
    audiences = _part([], business_places.audiences, pages, setup.AUDIENCE, english=english)
    groups = {sw.fold(a["name"]) for a in audiences}  # 'Architecture' in a list of customers is not a feature as well
    offers = [offer for offer in offers if sw.fold(_short(offer["name"])) not in owners
              and (offer["price"] or sw.fold(offer["name"]) not in groups)]
    if kind in ("services", "local"):  # 'Web design agency' in the page data is the firm, not one of its products
        itself = {sw.fold(c["phrase"]) for c in categories}
        offers = [offer for offer in offers if sw.fold(offer["name"]) not in itself]
    kind = kind or business_kind.kind_from(offers)
    country = _part(None, business_country.country, pages, host, owner, scoped=scoped)
    others = _part([], other_names, name, site, owner)
    facts = {"host": host, "site": site["site"], "name": name, "name_source": source, "other_names": others,
             "icon": next((p["facts"]["icon"] for p in pages if p["facts"]["icon"]), ""), "summary": summary,
             "summary_url": summary_url, "kind": kind, "offers": offers,
             "audiences": audiences,
             "places": _part([], business_places.places, pages, owner, kind, towns, setup.COUNTRY_NAMES, brand=name,
                             own_country=(country or {}).get("code", "")),
             "country": country, "language": language, "rivals": _part([], business_rivals.rivals, pages, name),
             "profiles": _part([], business_rivals.profiles, pages, owner, name, host, scoped=scoped)}
    facts = _no_orders(facts)
    words, names = business_offers.words_of(pages), business_search.own_names(name, others, "" if scoped else host)
    phrases = _part([], business_search.topics, facts["offers"], kind, categories, names, words, english=english)
    asked = _part([], business_search.questions, phrases, facts, categories, names, words)
    if kind in ("charity", "public"):  # nobody asks which charity or office to buy from
        phrases, asked = [], []
    facts = _no_orders({**facts, "topics": phrases, "questions": asked, "ai": None})
    return {**facts, "missing": [key for key in FACTS if not facts[key]], "pages": _proof_pages(site, facts)}
