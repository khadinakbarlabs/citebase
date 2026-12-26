"""How the checks of a website become one honest answer: the score, the order, and what was not seen (used by site_audit.py).

Three rules. A site that is hidden, closed or dead is never healthy, whatever else is fine. A problem on one page weighs less
than the same problem everywhere. And a guess comes after everything that was measured.
"""
from __future__ import annotations

import math
import re
import urllib.parse
from collections import Counter
from typing import Callable

SCORE_VERSION = 2  # 1 took no notice of how many pages a problem was on. Scores of two versions are never compared.
CRITICAL_CAP = 40
HARM_SCALE = 14  # one serious fault on the whole site takes about 20 points, a small one on a few pages 1 or 2
MAX_URLS = 15
MAX_FOUND = 5
MAX_FOUND_TEXT = 200
KEY_PAGE_SHARE = 0.5  # a problem on the home page weighs as much as one on half of the pages
SITE_FAULTS = (404, 410)
HIDDEN = "Site hidden from search engines"
ELSEWHERE = "Site names another website as the original"
DEAD = "Most pages do not open"
CRITICAL = (HIDDEN, ELSEWHERE, DEAD)
HIGH_WEIGHT = (*CRITICAL, "Search + AI crawler access", "robots.txt reachable", "HTTP redirects to HTTPS", "No secure version",
               "Broken internal pages", "Unreachable pages", "Title tag present", "Content present in server HTML",
               "Pages blocked for Google or AI search bots")
MED_WEIGHT = ("XML sitemap", "Soft 404", "Mobile viewport", "Canonical tag present", "Exactly one H1", "Unique title",
              "Redirect chains", "Canonical targets work", "Template placeholders", "Near-duplicate pages", "noindex pages",
              "noindex sent in")  # meta description and schema are hygiene: weight 1
# Measured from one place on one day, so it is told and never counted.
NO_WEIGHT = ("Time to first byte", "Server response under")
# Read from signs that can mean something else. Shown after everything that was measured.
UNCERTAIN = ("Time to first byte", "Server response under", "Images under", "HTML under", "Stock photos", "Folders of template",
             "Answers hidden", "Call to action", "Click depth", "Pricing or comparison", "Prices shown",
             "Author byline", "Published / updated", "Entity schema", "About, contact", "Permanent redirects", "Pages linked from")
POINTS = {"pass": 1.0, "warn": 0.5, "fail": 0.0}


def weight_of(name: str) -> int:
    return 0 if name.startswith(NO_WEIGHT) else 3 if name.startswith(HIGH_WEIGHT) else 2 if name.startswith(MED_WEIGHT) else 1


def check(level: str, area: str, name: str, detail: str, urls: list[str] | None = None, *, found: dict[str, str] | None = None,
          names: list[str] | None = None, whole_site: bool = False) -> dict:
    """One line of the report. `found`: what was seen on a page, by its address. `whole_site`: the addresses are examples of
    something that is true of the whole site."""
    urls = list(dict.fromkeys(urls or []))
    seen = [{"url": u, "text": " ".join(str(found[u]).split())[:MAX_FOUND_TEXT]} for u in urls if found and found.get(u)]
    return {"level": level, "area": area, "check": name, "detail": detail, "urls": urls[:MAX_URLS], "weight": weight_of(name),
            "pages": None if whole_site or not urls else len(urls), "found": seen[:MAX_FOUND], "critical": name in CRITICAL and level == "fail",
            **({"names": names} if names else {})}


def with_shares(checks: list[dict], pages: list[dict]) -> list[dict]:
    """Each check with the part of the site it concerns, from 0 to 1."""
    home = {p["url"] for p in pages if p.get("depth", 1) == 0}
    out = []
    for c in checks:
        share = 1.0 if c["pages"] is None else min(1.0, c["pages"] / max(1, len(pages)))
        out.append({**c, "share": max(share, KEY_PAGE_SHARE) if home & set(c["urls"]) else share})
    return out


def harm(c: dict) -> float:
    """What a problem costs. The square root keeps a fault on a few pages visible: 1 page in 25 costs a fifth of all 25."""
    return c["weight"] * (1 - POINTS[c["level"]]) * math.sqrt(c.get("share", 1.0))


def weighted_score(checks: list[dict]) -> int | None:
    """100 without a problem, less for every problem by its harm. What is fine does not lift the score: a site with ten faults is
    not healthier because fifty other things were looked at."""
    if not any(c["weight"] for c in checks):
        return None
    score = round(100 * math.exp(-sum(map(harm, checks)) / HARM_SCALE))
    return min(score, CRITICAL_CAP) if any(c.get("critical") for c in checks) else score


def order_checks(checks: list[dict], is_money_url: Callable[[str], bool]) -> list[dict]:
    """Worst first: what hides or kills the site, then by harm, with guesses last and what is fine at the end. Of two equal
    problems the one on a selling page comes first, and each check names its selling pages before the rest."""
    out = []
    for c in checks:
        urls = sorted(c["urls"], key=lambda u: not is_money_url(str(u)))
        out.append({**c, "urls": urls, "money": any(is_money_url(str(u)) for u in urls)})
    return sorted(out, key=lambda c: (c["level"] == "pass", not c.get("critical"), c["check"].startswith(UNCERTAIN),
                                      -round(harm(c), 3), not c["money"], c["area"]))


def summarise(checks: list[dict]) -> dict:
    counts = Counter(c["level"] for c in checks)
    areas = sorted({c["area"] for c in checks})
    return {"fail": counts["fail"], "warn": counts["warn"], "pass": counts["pass"], "health_score": weighted_score(checks),
            "subscores": {a: weighted_score([c for c in checks if c["area"] == a]) for a in areas}, "score_version": SCORE_VERSION,
            "scoring": "100 less the harm of each problem: critical x3, important x2, others x1, and more the more pages it is on; at most "
                       f"{CRITICAL_CAP} while the site is hidden, closed or dead"}


# ---------------------------------------------------------------- what kind of answer a page was
def is_site_fault(page: dict) -> bool:
    """A page the site itself cannot show. A refusal (401, 403, 429) or a robot check says nothing about visitors."""
    status = page.get("status")
    return isinstance(status, int) and (status in SITE_FAULTS or status >= 500) and not page.get("stand_in") and not page.get("challenge")


def is_refused(page: dict) -> bool:
    status = page.get("status")
    return bool(page.get("challenge") or page.get("stand_in") == "robot check"
                or isinstance(status, int) and 400 <= status < 500 and status not in SITE_FAULTS)


# ---------------------------------------------------------------- the three disasters
def _host(url: str) -> str:
    try:
        return (urllib.parse.urlsplit(url).hostname or "").lower().removeprefix("www.")
    except ValueError:
        return ""


def _hidden(audit: dict, pages: list[dict]) -> dict | None:
    home = [p["url"] for p in pages if p.get("depth", 1) == 0 and p.get("noindex")]
    hidden = [p["url"] for p in pages if p.get("noindex")]
    closed = ((audit.get("signals") or {}).get("ai_crawler_access") or {}).get("Googlebot") is False
    if closed:
        return check("fail", "technical", HIDDEN, "The robots file tells Google to stay away from the whole site, so none of its pages can "
                     "be found. Remove the lines that shut Google out", [p["url"] for p in pages], whole_site=True)
    if not home and not (len(hidden) >= 2 and len(hidden) * 2 >= len(pages)):
        return None
    what = f"{len(hidden)} of {len(pages)} pages read" + (", the home page among them," if home else "")
    return check("fail", "technical", HIDDEN, f"{what} tell search engines not to show them (noindex). Remove that setting from every page "
                 "that should be found", hidden, found={u: "Asks search engines not to show this page (noindex)" for u in hidden})


def _original_elsewhere(pages: list[dict]) -> dict | None:
    away = {p["url"]: p["canonical"] for p in pages if p.get("canonical") and _host(p["canonical"])
            and _host(p["canonical"]) != _host(p.get("final_url") or p["url"])}
    home = any(p["url"] in away for p in pages if p.get("depth", 1) == 0)
    if not away or not home and len(away) * 2 < len(pages):
        return None
    where = Counter(map(_host, away.values())).most_common(1)[0][0]
    return check("fail", "technical", ELSEWHERE, f"{len(away)} of {len(pages)} pages read name {where} as the original address (canonical), "
                 "so search engines show that website and not this one. Let each page name its own address", list(away),
                 found={u: f"Names {c} as the original" for u, c in away.items()})


def _dead(audit: dict, pages: list[dict]) -> dict | None:
    dead = [p for p in audit["pages"] if is_site_fault(p) or p.get("status") == 0]
    if len(dead) < 2 or len(dead) < len(pages):
        return None
    return check("fail", "technical", DEAD, f"{len(dead)} of the {len(dead) + len(pages)} pages asked for do not open", [p["url"] for p in dead],
                 found={p["url"]: answer(p) for p in dead})


def answer(page: dict) -> str:
    """What a page that does not open said, in plain words."""
    status = page.get("status")
    return "No answer" if status == 0 else "Page not found" if status in SITE_FAULTS else f"The server gave an error ({status})"


def disasters(audit: dict, pages: list[dict]) -> list[dict]:
    return [c for c in (_hidden(audit, pages), _original_elsewhere(pages), _dead(audit, pages)) if c]


# ---------------------------------------------------------------- what the reader should know about the check itself
def notes(audit: dict) -> list[dict]:
    """Plain sentences to show under the score: what was read, and what was not."""
    pages = [p for p in audit["pages"] if "word_count" in p]
    refused = [p for p in audit["pages"] if is_refused(p)]
    out = []
    if to := audit.get("forwarded_to"):
        out.append({"kind": "forwarded", "text": f"This address forwards to {_host(to)}. That website was checked.", "to": to})
    if name := audit.get("insecure_start"):
        out.append({"kind": "insecure_address", "text": f"The secure address https://{name} does not open. Visitors who type it see a warning, "
                                                        "so ask your host to renew its certificate."})
    if audit.get("only_below"):
        out.append({"kind": "part_of_site", "text": "This address is one page on a website that many businesses share. Only this page and the "
                                                    "pages below it were checked."})
    if refused:
        out.append({"kind": "stopped_reader", "text": f"This site stopped our reader on {_pages(len(refused))}. Visitors can probably open "
                    f"{'it' if len(refused) == 1 else 'them'}, so {'it is' if len(refused) == 1 else 'they are'} not counted as a fault."})
    if 0 < len(pages) <= 2 and not audit.get("only_below"):
        out.append({"kind": "few_pages", "text": f"Only {_pages(len(pages))} could be read, so this score says little about the rest of the site."})
    return out


def _pages(count: int) -> str:
    return "1 page" if count == 1 else f"{count} pages"


# ---------------------------------------------------------------- checks about words that must fit the page
_ADVERTS = re.compile(r"create (?:a|your) free website|just another wordpress (?:site|weblog)|this is a sample page|hello world!? welcome to wordpress|"
                      r"this site was designed with the .{1,20} website builder|powered by shopify.{0,20}password|your awesome title|"
                      r"edit this text|click here to edit|insert your text here|add your text here|site title goes here", re.I)
_ADVERT_TITLES = re.compile(r"(?:sample page|hello world!?|my wordpress (?:blog|site)|my site(?: \d+)?|my store|untitled(?: document| page)?|new page(?: \d+)?|"
                            r"home ?page title|page title|document|react app|vite app|create next app|.{0,40}\bjust another wordpress site)", re.I)


def leftover(title: str, text: str) -> str:
    """Words a website builder put there and the owner never replaced, or ''."""
    first = re.split(r"\s[|–—-]\s", title.strip())[0].strip()
    if _ADVERT_TITLES.fullmatch(first) or _ADVERT_TITLES.fullmatch(title.strip()):
        return title.strip()[:80]
    hit = _ADVERTS.search(text)
    return hit.group(0)[:80] if hit else ""
