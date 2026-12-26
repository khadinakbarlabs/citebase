"""Whom a business serves and which places it names, each with the page it was read on."""
from __future__ import annotations

import re
from collections import Counter

import tools  # noqa: F401  (puts the shared scripts folder on the import path)
import site_words as sw
from business_country import ORIGIN, _tells, country_code
from site_business import link_group

MAX_AUDIENCES = MAX_PLACES = 6
# Customer groups that menus list under "Solutions". Anything else there is something the business does.
_CUSTOMERS = re.compile(r"\b(?:businesses|small business|companies|teams|start-?ups|agencies|founders|freelancers|"
                        r"marketers|developers|engineers|designers|retailers|restaurants|clinics|practices|schools|"
                        r"students|"
                        r"universities|families|parents|homeowners|landlords|brands|creators|sellers|shops|stores|"
                        r"warehouses|enterprises?|non-?profits|charities|organi[sz]ations|professionals|accountants|"
                        r"lawyers|"
                        r"law firms|recruiters|employers|contractors|manufacturers|hotels|gyms|hospitals|banks|"
                        r"builders|farmers|landowners|scientists|researchers|policy ?makers|volunteers|carriers|"
                        r"distributors|wholesalers|publishers|consultants|coaches|teachers|"
                        r"doctors|dentists|"
                        r"healthcare|health care|finance|financial services|education|higher education|retail|"
                        r"manufacturing|e-?commerce|hospitality|real estate|construction|logistics|government|public "
                        r"sector|insurance|"
                        r"technology|saas|automotive|energy|legal|life sciences|media|travel|sales|marketing|hr|human "
                        r"resources|it|engineering|operations|customer (?:service|support|success)|product teams?|"
                        r"legal teams?|recruiting|recruitment)$", re.I)
# Customer groups that agencies list among their services. Words that are also services (marketing, insurance) are left out.
INDUSTRY = re.compile(r"saas|b2b|b2b saas|fintech|finance|e-?commerce|health|healthcare|health care|medical|travel|"
                      r"education|higher education|real estate|cybersecurity|hospitality|manufacturing|retail|"
                      r"automotive|"
                      r"non-?profits?|government|public sector|energy|construction|technology|tech|life sciences|"
                      r"biotech|pharma|logistics|restaurants|startups?|enterprise|small business(?:es)?|law firms|"
                      r"legal|law|accounting|gaming|consultor[ií]a|tecnolog[ií]a|hoteles|hosteler[ií]a|"
                      r"industrial?|construcci[oó]n|educaci[oó]n|"
                      r"sanidad|salud|pymes|agencias|despachos|restaurantes|gastronomie|handwerk\w*|handel|immobilien|bildung|"
                      r"gesundheit|hotellerie|restauration|btp|commerce|santé|immobilier|associations|artisans|indépendants|"
                      r"selbstständige|agenturen|vereine|steuerberater\w*|kleinunternehmer|freiberufler", re.I)
_NOT_PLACE = re.compile(r"\b(?:info|information|map|maps|parking|directions|banner|hours|book|booking|menu|menus|"
                        r"accessibility|order|tours?|careers?|events?|help|support|page|site|office hours|verified|"
                        r"near me|details|worldwide|global|globally|international|nationwide|remote|online|everywhere)\b", re.I)
_NOT_A_GROUP = re.compile(r"\bteam$|\b(?:with|to|of|by|in|on|at|from|that|who)\b", re.I)  # 'the disputes team' is their own
_FOR = re.compile(r"^.{0,40}\b(?:for|für|pour|para)\s+(?=\w)|^(?:sector|secteur|settore|branche)\s+(?=\w)", re.I)
# '48oz', 'XL' and 'Large' sit under 'Shop by size'. 'B2B teams' and 'K-12 schools' are customers.
_SIZE = re.compile(r"\d|^(?:x*s|m|x*l|(?:extra )?(?:small|large)|medium|mini|regular|tall|petite|grande|one size|full size)$", re.I)
_WITH_DIGIT = re.compile(r"\b(?:[bdc]2[bcg]|k-?12)\b", re.I)
_THING = re.compile(r"\b(?:analytics|software|apps?|tools?|platforms?|crm|api|plugins?|dashboards?|reporting)$", re.I)
_LEADING = re.compile(r"^(?:the|all|alle|any|our|other|many|more|most|over|modern|busy|growing|small and|these|those|"
                      r"and|or|every|today's|thousands of|leading|top|best|great|new|existing|seasoned|experienced|"
                      r"ambitious|serious|dedicated|professional|passionate|creative) ", re.I)
_TOWN = {"gb": re.compile(r"(?:[,.\n]|^)\s*([A-Z][a-z]+(?:[ -][A-Z][a-z]+){0,2}),? +[A-Z]{1,2}\d[A-Z\d]? ?\d[A-Z]{2}\b"),
         "us": re.compile(r"(?:[,.\n]|\d)\s*([A-Z][a-z]+(?: [A-Z][a-z]+){0,2}),? +[A-Z]{2}\.?,? \d{5}\b")}

# 'repairs in Elmville, Texas, and surrounding areas', 'Serving Leeds & the surrounding area'
_AROUND = re.compile(r"\b(?:in|serving|servicing|supplying|covering|across|around)\s+((?-i:[A-Z][\w'’-]+(?: [A-Z][\w'’-]+){0,2}))"
                     r"(?:,\s*(?-i:[A-Z][\w. ]{1,25}?))?,?\s+(?:and|&)\s+(?:the |its |all )?surrounding\b", re.I)


# ---------------------------------------------------------------- customers and places
PEOPLES = frozenset("""Japanese Italian French Spanish German Chinese Indian Mexican Thai Turkish Greek Korean Arabic English
    Australian Canadian Scottish Welsh Irish African Asian Swedish Danish Dutch Persian Moroccan British American European
    Nordic Swiss Austrian Belgian Portuguese Polish Norwegian Finnish Brazilian Vietnamese Lebanese""".split())
_PROPER = PEOPLES | frozenset("""Google Reddit Android Windows Mac Excel Shopify Facebook Instagram Amazon Etsy Pinterest Slack
    Gmail Outlook Microsoft Apple Samsung Zapier Stripe Salesforce Notion Webflow Figma Adobe Islamic Muslim Christmas Invisalign
    Botox Montessori Python Java Kubernetes Linux Bluetooth""".split())


def phrase(name: str) -> str:
    """'Online Stores' -> 'online stores', while 'SEO', 'iOS' and 'B2B teams' keep their capitals."""
    return " ".join(w.lower() if re.fullmatch(r"[A-Z][a-z'’&]*(?:-[A-Z]?[a-z]+)*", w) and w not in _PROPER else w
                    for w in name.split())


def is_audience(name: str) -> bool:
    return bool(_CUSTOMERS.search(name.strip()))


_GENERIC = {"teams", "businesses", "companies", "professionals", "organizations", "organisations", "customers", "users",
            "people", "clients", "business", "individuals", "company", "brands and businesses"}


def _group_links(pages: list[dict], kind: str) -> list[tuple[str, str]]:
    return [(link["name"], link["url"]) for page in pages for link in (*page["facts"]["menu"], *page["facts"]["cards"])
            if link["folder"] == kind and link_group(link) not in ("audience", "place") or link_group(link) == kind
            and link["folder"] != "compare"]


def customer_lists(links: list[dict]) -> set[str]:
    """A 'Solutions' list with three or more customer groups lists customers only: 'Recruiting', 'Education', 'Law'."""
    lists: dict[str, dict[str, bool]] = {}
    for link in links:
        if "solution" in (link["folder"], link_group(link)):
            slug = re.sub(r"[-_]+", " ", link["url"].rstrip("/").rsplit("/", 1)[-1])
            named = _FOR.sub("", link["name"])
            known = named != link["name"] or any(is_audience(x) or INDUSTRY.fullmatch(x.strip()) for x in (named, slug))
            lists.setdefault(sw.fold(link["group"]), {})[link["name"]] = known
    return {name for names in lists.values() if sum(names.values()) >= max(3, len(names) * 0.4) for name in names}


def _unique(rows, limit: int) -> list[dict]:
    found: dict[str, dict] = {}
    for name, url in rows:
        found.setdefault(sw.fold(name), {"name": name, "url": url})
    return [row for key, row in found.items() if key][:limit]


def _nameable(name: str, words: int) -> bool:
    key = sw.fold(name)
    return bool(2 < len(name) <= 60 and len(name.split()) <= words and key not in sw.NOISE
                and (not sw.group_of(name) or is_audience(name))
                and not re.search(r"\bfaqs?\b", key) and not sw.OPENING.match(name) and not sw.SPOKEN.search(name)
                and not sw.INSTRUCTION.search(name) and not re.search(r"[?!<>{}@|]|https?:|\d{3}", name))


def _without_shared_word(rows: list[tuple[str, str]]) -> list[tuple[str, str]]:
    """'Payroll software retail', 'Payroll software trades', 'Payroll software farms' -> 'retail', 'trades', 'farms'."""
    starts = Counter(name.split()[0] for name in {n for n, _ in rows} if len(name.split()) > 1)
    shared = {word for word, count in starts.items() if count >= 3 and len(word) > 5 and not is_audience(word)}
    return [(name.split(None, 1)[1] if name.split()[0] in shared and len(name.split()) > 1 else name, url)
            for name, url in rows if name.split()]


def audiences(pages: list[dict], pattern, *, english: bool = True) -> list[dict]:
    """Customer groups the site names: in its menu, or as 'for <group>' in titles, headlines and descriptions."""
    rows = [(name, url) for name, url in _group_links(pages, "audience")]
    groups = {name for page in pages for name in customer_lists([*page["facts"]["menu"], *page["facts"]["cards"]])}
    rows += [(name, url) for name, url in _group_links(pages, "solution") if is_audience(name) or name in groups]
    listed = [(name, url) for name, url in _group_links(pages, "service") if INDUSTRY.fullmatch(name.strip())]
    rows += listed if len({name for name, _ in listed}) >= 3 else []
    rows += [(name, page["url"]) for page in pages for owner in (*page["facts"]["schema"]["owners"],
                                                                 *page["facts"]["schema"]["offers"])
             for name in owner["audience"]]
    for page in pages:
        for text in (page["title"], *page["h1"], page["description"], *page["facts"]["paragraphs"][:3]):
            rows += [(" ".join(match[1].split()), page["url"]) for match in pattern.finditer(text)]
    tidy = []
    for name, url in _without_shared_word(rows):
        name = _FOR.sub("", name).strip(" .,:;")  # a card that says 'Perfect for creators.'
        while _LEADING.match(name):
            name = _LEADING.sub("", name)
        if not all(sw.fold(part) in _GENERIC for part in re.split(r"\s+and\s+|\s*&\s*", name)):
            tidy.append((phrase(name) if english else name, url))
    return _unique([(n, u) for n, u in tidy if _nameable(n, 5) and not _NOT_A_GROUP.search(n) and not _is_a_size(n)
                    and not (_THING.search(n) and not is_audience(n))], MAX_AUDIENCES)


def _is_a_size(name: str) -> bool:
    return bool(_SIZE.search(_WITH_DIGIT.sub("", name).strip()))


def _towns_written(pages: list[dict]) -> list[tuple[str, str]]:
    """Towns in an address or in 'Leeds and surrounding areas'. One deep page that names a town may speak of somebody else."""
    found = [(match[1], page) for page in pages for rule in (_AROUND, *_TOWN.values())
             for match in rule.finditer(page["facts"]["text"])]
    often = Counter(town for town, _ in {(town, page["url"]) for town, page in found})
    return [(town, page["url"]) for town, page in found if often[town] > 1 or _tells(page)]


def places(pages: list[dict], owner: dict | None, kind: str, extra: list[str], pattern, *, brand: str = "",
           own_country: str = "") -> list[dict]:
    """Towns, areas and countries the business says it serves, or the town of a business people visit."""
    home = pages[0]["url"] if pages else ""
    rows: list[tuple[str, str]] = []
    here = kind in ("local", "services", "school") or bool((owner or {}).get("local")) and kind not in ("charity", "public")
    if owner and here and owner["address"].get("locality"):
        rows.append((owner["address"]["locality"], home))
    rows += [(area, home) for area in (owner or {}).get("areas", [])] + _group_links(pages, "place")
    rows += [(name, home) for name in extra]
    if here and not rows:
        rows += _towns_written(pages)
    for page in pages:
        text = " ".join((page["title"], *page["h1"], page["description"]))
        rows += [(match[1].removeprefix("the "), page["url"]) for match in pattern.finditer(text)
                 if not ORIGIN.search(text[:match.start()] + " ")]  # 'made in the USA' is not where it is sold
    own = sw.fold(brand)
    first = own.split(" ")[0] if own else "-"

    def is_place(name: str) -> bool:
        key = sw.fold(name)
        if not _nameable(name, 4) or _NOT_PLACE.search(name) or not name[:1].isalpha():
            return False
        return first not in key.split() and not key.startswith("the ") and country_code(name) != (own_country or "-")
    return _unique([(n, u) for n, u in rows if is_place(n)], MAX_PLACES)
