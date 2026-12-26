"""What kind of business a website belongs to: software, a shop, a local business, services, a publisher, or not clear.

Schools, charities and public bodies are recognised first, see business_institution.py.
"""
from __future__ import annotations

import re
import urllib.parse
from collections import Counter

import tools  # noqa: F401  (puts the shared scripts folder on the import path)
import business_institution
import business_offers
import site_words as sw

_SELLERS = ("software", "shop", "local", "services", "publisher")
KINDS = (*_SELLERS, *business_institution.KINDS)
ENOUGH = 3  # points a kind needs before it is said
CODE_HOSTS = ("github.com", "gitlab.com", "bitbucket.org", "apify.com", "huggingface.co")
_BLOG_SHELF = re.compile(r"/(?:category|categories|topics?)/")
_SIGN_IN = re.compile(r"^\W*(?:sign in|log in|login|open (?:the )?app|dashboard|sign up|einloggen|anmelden|se connecter)\b", re.I)
# Pages that only software has. Two of them in one menu are a clear sign.
_TECHNICAL = re.compile(r"integrations?|api|api docs|api reference|api documentation|changelog|release notes|roadmap|developers?|"
                        r"docs|documentation|status|system status|product updates|chrome extension|desktop app|"
                        r"entwickler|integrationen|schnittstellen|integraciones|desarrolladores|developpeurs")
_TOOL = re.compile(r"\b(?:software|logiciels?|programa de|app|api|builder|generator|tracker)\b", re.I)
_HOURS = re.compile(r"opening hours|opening times|öffnungszeiten|horaires", re.I)
_STORES = re.compile(r"\b(?:unsere(?:n|r)? filialen|our (?:stores|branches|shops|bakeries|restaurants)|nos (?:boutiques|magasins)|"
                     r"nuestras tiendas|i nostri negozi|onze winkels)\b", re.I)
_WORDS = {
    "software": r"software|saas|platform|app|api|crm|plugin|sdk|open[- ]source|dashboard|automation|cloud|no[- ]code|"
                r"logiciels?|plattform|plateforme|plataforma|piattaforma",
    "shop": r"shop|store|boutique|buy|free (?:uk |us )?(?:shipping|delivery)|handmade|online shop|onlineshop|tienda|"
            r"negozio|webshop|winkel|sklep|butik|möbel",
    "local": r"dentists?|dental|clinic|salon|barber|restaurant|cafe|café|bakery|plumbers?|plumbing|electricians?|"
             r"roofing|roofers?|garage|veterinary|vets?|gym|deli|delicatessen|butchers?|pizzeria|coffee shop|hotel|"
             r"florist|physiotherapy|optician|landscaping|cleaners?|locksmith|near you",
    "services": r"agency|agencies|consultanc(?:y|ies)|consulting|consultants?|law firm|solicitors?|attorneys?|"
                r"lawyers?|accountants?|accounting firm|studio|contractors?|freelance\w*|agentur|kanzlei|beratung|"
                r"agence|cabinet|agencia|consultor\w*|agenzia|bureau",
    "publisher": r"magazine|newspaper|breaking news|latest news|news and|blog|journal|podcast|recipes|zeitung|"
                 r"noticias|actualités"}


def _signs(site: dict, owner: dict | None) -> dict:
    """What the pages show, as plain counts and yes or no answers."""
    pages, home = site["pages"], site["home"]
    menu = {link["name"] for link in home["facts"]["menu"]}
    facts = [p["facts"] for p in pages]
    offers = [o for f in facts for o in f["schema"]["offers"]]
    links = {link["url"]: business_offers.link_kind(link) for f in facts for link in (*f["menu"], *f["cards"])}
    every = [*pages, *site.get("copies", [])]  # a price page tells what is sold in any language
    plan_prices = [b["price"] for p in every if p["role"] == "plan" for b in p["facts"]["blocks"]]
    return {
        "said": " ".join((home["title"], *home["h1"], home["description"], (owner or {}).get("description", ""),
                          *home["facts"]["paragraphs"][:2])),
        "types": {t for f in facts for t in f["schema"]["types"]},
        "count": Counter(links.values()),
        "shelves": sum(kind == "category" and not _BLOG_SHELF.search(urllib.parse.urlsplit(url).path)
                       or kind == "product" and "/products/" in url for url, kind in links.items()),
        "app": any(o["software"] for o in offers),
        "goods": any(o["price"] and o["type"] == "product" and not o["software"] for o in offers)
        or len({o["name"] for o in offers if o["type"] == "product" and not o["software"]}) >= 4,
        "aisles": sum(bool(re.search(r"/(?:collections|products)/", p["path"])) for p in pages) >= 3,
        "priced": any(x["price"] for f in facts for x in (*f["cards"], *f["menu"], *f["rows"], *f["schema"]["offers"])),
        "monthly": any(" / month" in price or " / year" in price for price in plan_prices),
        "trial": any(p["facts"]["trial"] for p in every),
        "cart": any(f["cart"] for f in facts),
        "stores": any(_STORES.search(f["text"]) for f in facts),
        "visit": bool((owner or {}).get("local")),
        "branches": Counter(links.values())["place"] >= 3 and any("LocalBusiness" in f["schema"]["types"] for f in facts),
        "address": any(f["calls"] for f in facts) and any(f["postcodes"] for f in facts),
        "hours": any(_HOURS.search(f["text"]) for f in facts),
        "articles": sum(f["og_type"] == "article" for f in facts) >= max(2, len(pages) / 2),
        "technical": sum(bool(_TECHNICAL.fullmatch(sw.fold(name))) for name in menu) >= 2,
        "tools": sum(bool(_TOOL.search(name)) for name in menu),
        "sign_in": any(_SIGN_IN.search(link["name"]) for link in home["facts"]["menu"]),
        "code": site["scoped"] and site["host"] in CODE_HOSTS,
    }


def _shop_points(s: dict, says_shop: bool) -> float:
    """Shelves alone make no shop: a school sorts its news in 'Categories' too. Something has to be for sale."""
    count, types = s["count"], s["types"]
    if not (s["cart"] or s["priced"] or says_shop or "OnlineStore" in types):
        return 0
    return (3 * s["cart"] + 2 * s["goods"] + 2 * s["aisles"] + 2 * (count["product"] + count["category"] >= 3)
            + (s["shelves"] >= 5) + 2 * (s["cart"] and count["product"] + count["category"] >= 20)
            + 3 * ("OnlineStore" in types))


def kind_of(site: dict, owner: dict | None, named: str = "", name: str = "") -> str:
    """The clearest kind, or '' when the signs are weak or two kinds are equally likely. `named` is the kind the site gives
    itself in words, see business_category.py."""
    institution = business_institution.kind_of(site, name)
    if institution:
        return institution
    s = _signs(site, owner)
    count, types = s["count"], s["types"]
    said = {kind: 2 * bool(re.search(r"\b(?:" + rule + r")\b", s["said"], re.I)) for kind, rule in _WORDS.items()}
    points = {
        "software": 3 * s["app"] + 2 * s["trial"] + 2 * s["monthly"] + min(count["feature"], 2) + 2 * s["code"]
        + 1.5 * (s["sign_in"] and not s["cart"]) + 1.5 * (s["technical"] and not s["cart"])
        + 1.5 * (s["tools"] >= 2) + (count["solution"] >= 3 and not s["cart"]),
        "shop": _shop_points(s, bool(said["shop"])),
        # an agency has an address as well, but nobody walks in
        "local": 0 if named == "services" else 3 * (s["visit"] or s["branches"]) + 2 * (s["address"] or s["stores"]) + s["hours"],
        "services": 2.5 * (count["service"] >= 2) + 1.5 * bool(types & {"Service", "ProfessionalService"}),
        "publisher": (3 * bool(types & {"NewsMediaOrganization", "NewsArticle"}) + 2 * s["articles"]
                      - 2 * (s["cart"] or s["trial"])),
    }
    score = {kind: said[kind] + points[kind] + 1.5 * (kind == named) for kind in _SELLERS}
    first, second = sorted(_SELLERS, key=lambda kind: -score[kind])[:2]
    if score[first] < ENOUGH:
        return ""
    if score[first] > score[second]:
        return first
    return "local" if s["visit"] and named != "services" and score["local"] == score[first] else ""


def kind_from(offers: list[dict]) -> str:
    """A site with no other clear sign that lists three or more services, or three products with prices, sells those."""
    count = Counter(o["type"] for o in offers if o["type"] != "product" or o["price"])
    if count["service"] >= 3 and not count["product"]:
        return "services"
    return "shop" if count["product"] >= 3 and not count["service"] else ""
