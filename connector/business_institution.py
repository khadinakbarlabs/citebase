"""Schools, charities and public bodies, told apart before anything on their site is called a shop.

Their menus look like aisles ('Categories', 'Shop', 'Classes') although little or nothing is for sale. Each needs proof that a
business cannot show by accident: an official web ending, the site's own name, or a sentence in which it says what it is.
"""
from __future__ import annotations

import re

import tools  # noqa: F401  (puts the shared scripts folder on the import path)
import site_words as sw
from business_offers import INSTITUTIONS

KINDS = INSTITUTIONS
_ENDINGS = {
    "school": re.compile(r"\.(?:sch|edu|ac)\.[a-z]{2}$|\.edu$|\.k12\.[a-z]{2}\.us$"),
    "public": re.compile(r"(?:^|\.)(?:gov|mil)(?:\.[a-z]{2})?$|\.(?:gouv|gob|govt|gub)\.[a-z]{2}$|\.gc\.ca$|\.admin\.ch$|"
                         r"\.bund\.de$|(?:^|\.)europa\.eu$|\.go\.(?:jp|kr|th|id|ke|tz|ug)$")}
# Whole names, after fold(): 'Hill Lane Primary School', 'University of Northwind'. A driving or a dance school is a business.
_SCHOOL = re.compile(r"(?:the )?(?:\w+ ){1,6}(?:primary|elementary|secondary|high|middle|grammar|infants?|junior|nursery|"
                     r"boarding) school|(?:the )?university of \w+(?: \w+){0,3}|(?:\w+ ){1,4}university|"
                     r"(?:\w+ )?(?:grundschule|realschule|gesamtschule)(?: \w+){0,3}|gymnasium(?: \w+){1,3}|universitat [\w ]{3,30}|"
                     r"(?:ecole (?:primaire|maternelle|elementaire)|lycee|universite|universidad|universita) [\w ]{3,40}")
_PUBLIC = re.compile(r"(?:\w+ ){1,5}(?:city|town|county|borough|parish|district|village) council|"
                     r"(?:town|county|municipality) of \w+(?: \w+){0,2}|ministry (?:of|for) [\w ]{3,40}|"
                     r"(?:stadtverwaltung|gemeinde|landkreis) [\w ]{3,30}|mairie de [\w ]{2,30}|"
                     r"ayuntamiento de [\w ]{2,30}|comune di [\w ]{2,30}|gemeente [\w ]{2,30}")
_OFFICIAL = re.compile(r"\bofficial (?:web ?site|site|portal) (?:of|for) the (?:city|town|county|municipality|government|state|"
                       r"ministry|department)\b|\boffizielle[sn]? (?:stadtportal|(?:portal|web ?site|internetauftritt) der (?:stadt|"
                       r"gemeinde|landeshauptstadt))\b|\bsite officiel de la (?:ville|mairie|commune)\b|"
                       r"\b(?:web|sitio|pagina) oficial del? ayuntamiento\b|\bsito ufficiale del comune\b")
_CHARITY = r"(?:charity|charitable (?:trust|organi[sz]ation|foundation)|non ?profit|not for profit|ngo)"
# 'We are a small animal charity', and not 'we are software for every charity' or 'a charity auction platform'.
_SAYS_CHARITY = re.compile(r"\b(?:is|(?<!you )are|were) (?:a|an|the|one of the|\w+s) (?:(?!(?:for|with|to|of|by|and|software|platform|"
                           r"agency|app) )\w+ ){0,4}" + _CHARITY + r"\b(?! (?:software|platform|crm|fundrais\w+|sector|partner\w*|"
                           r"consult\w*|market\w*|events?|auctions?|agency|tools?|web ?sites?|management|accounting|clients?|shops?)\b)")
_CALLED_CHARITY = re.compile(r"(?:\w+ ){1,6}(?:foundation|charitable trust|charity|hospice|food ?bank)")
_REGISTERED = re.compile(r"\bregistered charity(?: in [\w ]{4,40}?)?(?: (?:no|nos|number|numbers))? \d{5,}|\b501 ?c ?3\b")
_CHARITY_TYPES = {"NGO", "NonprofitOrganization", "Nonprofit501c3"}
_PUBLIC_TYPES = {"GovernmentOrganization", "CityHall", "GovernmentOffice"}


def _titles(site: dict) -> list[str]:
    return [sw.fold(part) for part in re.split(r"\s*[|–—•]\s*|\s+-\s+", site["home"]["title"])]


def _is_its_own(part: str, site: dict, name: str) -> bool:
    """Whether a name belongs to this site: 'student rooms near Northwind University' is a landlord's headline."""
    label = sw.site_label(site["host"])
    return part == sw.fold(name) or any(len(word) > 3 and word in label for word in part.split()) or (
        "".join(word[0] for word in part.split()) == label)


def _charity_points(site: dict, name: str) -> int:
    home = site["home"]
    about = next((p for p in site["pages"] if p["role"] == "about"), None)
    lines = [home["title"], *home["h1"][:2], home["description"], *home["facts"]["paragraphs"][:3]]
    lines += [about["title"], about["description"], *about["facts"]["paragraphs"][:2]] if about else []
    return (2 * any(_SAYS_CHARITY.search(sw.fold(line)) for line in lines)
            + any(_CALLED_CHARITY.fullmatch(part) for part in (sw.fold(name), *_titles(site)))
            + bool(_CHARITY_TYPES & set(home["facts"]["schema"]["types"]))
            + any(_REGISTERED.search(sw.fold(page["facts"]["text"])) for page in site["pages"]))


def _sells_software(site: dict) -> bool:
    """Some software is made by a non-profit. What it does says more than who owns it."""
    facts = [page["facts"] for page in site["pages"]]
    return any(f["trial"] or any(offer["software"] for offer in f["schema"]["offers"]) for f in facts)


def kind_of(site: dict, name: str) -> str:
    """'school', 'charity', 'public', or '' for every site without clear proof."""
    if site["scoped"]:
        return ""
    ending = next((kind for kind, rule in _ENDINGS.items() if rule.search(site["host"])), "")
    if ending:
        return ending
    home = site["home"]
    parts = [sw.fold(name), sw.fold(home["facts"]["site_name"]), *_titles(site), *map(sw.fold, home["h1"][:1])]
    if any(_SCHOOL.fullmatch(part) and _is_its_own(part, site, name) for part in parts):
        return "school"
    owners = {kind for owner in home["facts"]["schema"]["owners"] for kind in owner["types"]}
    if owners & _PUBLIC_TYPES or any(_OFFICIAL.search(part) or _PUBLIC.fullmatch(part) and _is_its_own(part, site, name)
                                     for part in parts):
        return "public"
    return "charity" if _charity_points(site, name) >= 2 and not _sells_software(site) else ""
