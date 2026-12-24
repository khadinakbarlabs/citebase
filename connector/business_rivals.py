"""Competitors the site itself names, and its public profiles."""
from __future__ import annotations

import re
import urllib.parse
from collections import Counter

import tools  # noqa: F401  (puts the shared scripts folder on the import path)
import site_words as sw
import work_onboarding as setup
from business_places import PEOPLES
from site_business import COMPARE
from site_contacts import profile

MAX_RIVALS = MAX_PROFILES = 10
_VS = re.compile(r"\s+(?:vs\.?|versus|gegen|contre)\s+", re.I)
_NOT_A_BRAND = {"a", "an", "the", "our", "your", "simple", "simpler", "better", "privacy first", "great",
                "alternatives", "alternative", "competitors", "others", "other tools", "spreadsheets", "excel",
                "manual", "agency", "agencies", "freelancers", "in house", "hiring", "the competition", "overview",
                "all", "free", "open source", "best", "top", "software", "tools", "tool", "apps", "diy", "traditional",
                "crm", "plans", "products", "the rest", "everyone", "pricing", "features", "review"}
_PLAIN = {"traditional", "regular", "normal", "standard", "ordinary", "typical", "other", "cheap"}
_SWITCH = re.compile(r"\b(?:switch(?:ing)?|migrat\w+|mov(?:e|ing)|import(?:ing)?) from\b|\balternative to\b|\bvs\b|"
                     r"\bversus\b|\bcompar", re.I)
_ALTERNATIVE = re.compile(r"(?:^|\b(?:best|top|a|an|the|free|"
                          r"\d+)\s+)((?-i:[A-Z0-9])[\w.&'-]*(?:\s(?-i:[A-Z0-9])[\w.&'-]*){0,2})\s+(?:alternatives?|"
                          r"competitors?)\b", re.I)


# ---------------------------------------------------------------- rivals
def _rival(raw: str, brand: str) -> str:
    name = re.split(r"\s*[|:–—,(?!]\s*|\s+-\s+|\s+(?:comparison|compared|review|in 20\d\d|for|which|alternatives?|"
                    r"pricing)\b", sw.clean(raw, 80), maxsplit=1, flags=re.I)[0].strip(" .\"'")
    key, own = sw.fold(name), sw.fold(brand)
    if not 2 <= len(name) <= 40 or len(name.split()) > 3 or not re.match(r"[A-Z0-9]|[a-z]+[A-Z.]", name):
        return ""
    if key in _NOT_A_BRAND or key.split()[0] in _PLAIN or name in PEOPLES or key in sw.NOISE or sw.group_of(
            name) or own in key or sw.DANGLING.search(name):
        return ""
    return "" if sw.OPENING.match(name) or sw.INSTRUCTION.search(name) else name


def _versus(text: str, brand: str) -> list[str]:
    """'Acme vs Globex' -> ['Globex'], only when the business itself is one of the sides."""
    sides = _VS.split(text)
    own = sw.fold(brand)
    if len(sides) < 2 or not any(own and own in sw.fold(side) for side in sides):
        return []
    return [side for side in sides if own not in sw.fold(side)]


def rivals(pages: list[dict], brand: str) -> list[dict]:
    """Only names the site itself sets against its own: comparison pages, 'alternative' pages and 'switch from' lines."""
    rows: list[tuple[str, str, str]] = []
    for page in pages:
        links = [(link["name"], link["url"]) for link in page["facts"]["compare"]
                 if not sw.ARTICLE_PATH.search(urllib.parse.urlsplit(link["url"]).path)]
        headings = [(text, page["url"]) for text in (*re.split(r"\s+[|–—]\s+", page["title"]), *page["h1"],
                                                     *(b["text"] for b in page["facts"]["blocks"][:12]))]
        for text, url in [*links, *headings]:
            rows += [(name, url, "Compared with {brand} on the site.") for name in _versus(text, brand)]
            if COMPARE.search(urllib.parse.urlsplit(url).path):
                rows += [(match[1], url, "The site offers itself as an alternative.")
                         for match in _ALTERNATIVE.finditer(text)]
        for name, url in links:
            if sw.folder_kind(urllib.parse.urlsplit(url).path) == ("compare", 1) and not _VS.search(name):
                rows.append((name, url, "Has a comparison page on the site."))
        path = urllib.parse.urlsplit(page["url"]).path
        if sw.ARTICLE_PATH.search(path) or not (COMPARE.search(path)
                                                or _SWITCH.search(" ".join((page["title"], *page["h1"])))):
            continue
        legacy = {"url": page["url"], "title": page["title"], "h1": page["h1"], "h2": page["h2"],
                  "description": page["description"]}
        rows += [(name, page["url"], "Named on a page about switching or comparing.")
                 for name in setup.comparison_names(legacy, brand) if name != name.lower()]
    found: dict[str, dict] = {}
    for raw, url, why in rows:
        name = _rival(raw, brand)
        if name and not any(f"{sw.fold(name)} ".startswith(f"{known} ")
                            for known in found):  # 'Boxferry Shipping' is Boxferry again
            found.setdefault(sw.fold(name), {"name": name, "url": url, "why": why.format(brand=brand)})
    return list(found.values())[:MAX_RIVALS]


# ---------------------------------------------------------------- profiles
def profiles(pages: list[dict], owner: dict | None, brand: str, host: str, *, scoped: bool = False) -> list[dict]:
    """One profile per network. The one named in page data wins, then the one linked from most pages."""
    listed = [found for url in (owner or {}).get("same_as", []) if (found := profile(url))]
    linked = Counter((p["kind"], p["url"]) for page in pages for p in page["facts"]["profiles"]
                     if not (scoped and p["zone"]))
    label = sw.site_label(host) if host else ""
    own = re.sub(r"[^a-z0-9]", "", sw.fold(brand))

    def fit(url: str) -> bool:
        path = re.sub(r"[^a-z0-9]", "", urllib.parse.urlsplit(url).path.lower())
        return any(len(word) > 3 and word in path for word in (label, own))
    ranked = [(p["kind"], p["url"]) for p in listed] + [key for key,
                                                        _ in sorted(linked.items(), key=lambda item: (-fit(item[0][1]),
                                                            -item[1]))]
    found: dict[str, dict] = {}
    for kind, url in ranked:
        found.setdefault(kind, {"kind": kind, "url": url})
    return list(found.values())[:MAX_PROFILES]
