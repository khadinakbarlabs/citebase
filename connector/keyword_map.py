"""Keyword-to-page map: one main page per search, pages that compete, and buyer searches with no page yet.

Pure: built from Search Console page-and-search pairs (28 days) and the project's tracked buyer questions. No paid
data. Search volume is not used: a buyer search with a handful of monthly searches is still worth its own page.
"""
from __future__ import annotations

import re

from search_demand import _buying_like

def brand_terms(name, site) -> tuple[str, ...]:
    """Brand name and the site's first label ("acme" for https://www.acme.com/), for leaving branded searches out."""
    host = re.sub(r"^[a-z][a-z0-9+.-]*://", "", str(site or "").strip().lower()).split("/")[0].split(":")[0]
    host = host[4:] if host.startswith("www.") else host
    return tuple(t for t in (name, host.split(".")[0] if host else None) if isinstance(t, str) and t.strip())


MIN_IMPRESSIONS = 20
COMPETE_SHARE = 0.3      # a second page with 30%+ of a search's impressions is competing with the first
MATCH_SHARE = 0.7        # a tracked search counts as covered when 70%+ of its words appear in a ranking search
MAX_ROWS = 40
MAX_TO_BUILD = 20
STOP = {"a", "an", "the", "and", "or", "for", "of", "to", "in", "on", "with", "your", "my", "is", "are", "what",
        "which", "who", "how", "do", "does", "can", "should", "i", "we", "best", "top", "vs", "versus"}


def _words(text: str) -> set[str]:
    return {w for w in re.findall(r"[a-z0-9]+", (text or "").lower()) if w not in STOP and len(w) > 1}


def _group(pairs: list[dict], brand_low: tuple[str, ...]) -> dict[str, list[dict]]:
    by_term: dict[str, list[dict]] = {}
    for r in pairs:
        term, page = r.get("term"), r.get("page")
        if not (isinstance(term, str) and isinstance(page, str) and isinstance(r.get("impressions"), (int, float))):
            continue
        if any(t in term.lower() for t in brand_low):
            continue
        by_term.setdefault(term.strip().lower(), []).append(r)
    return by_term


def _row(term: str, rows: list[dict]) -> dict | None:
    rows = sorted(rows, key=lambda r: (-(r.get("clicks") or 0), -r["impressions"]))
    total = sum(r["impressions"] for r in rows)
    if total < MIN_IMPRESSIONS:
        return None
    main = rows[0]
    competing = [r["page"] for r in rows[1:] if r["impressions"] >= COMPETE_SHARE * total]
    return {"term": term, "page": main["page"],
            "position": round(main["position"], 1) if isinstance(main.get("position"), (int, float)) else None,
            "impressions": int(total), "clicks": int(sum((r.get("clicks") or 0) for r in rows)),
            "buying": _buying_like(term), "competing_pages": competing}


def _tracked_terms(panel: list[dict], buying_types: set[str]) -> list[str]:
    out = []
    for p in panel or []:
        if p.get("type") not in buying_types:
            continue
        text = p.get("topic") or p.get("prompt") or ""
        # A one-word topic ("cost") is a label for grouping questions, not something buyers type into Google.
        if (isinstance(text, str) and len(text.split()) > 1
                and text.strip().lower() not in (t.lower() for t in out)):
            out.append(text.strip())
    return out


def build(pairs: list[dict], panel: list[dict], buying_types: set[str], brand_terms: tuple[str, ...] = ()) -> dict:
    brand_low = tuple(t.lower() for t in brand_terms if isinstance(t, str) and len(t) >= 3)
    rows = [r for r in (_row(term, items) for term, items in _group(pairs, brand_low).items()) if r]
    rows.sort(key=lambda r: (not r["buying"], -r["impressions"]))
    ranking_words = [_words(r["term"]) for r in rows]
    to_build = []
    # Without Search Console data nobody knows which searches lack a page, so nothing is claimed.
    for term in _tracked_terms(panel, buying_types) if pairs else []:
        want = _words(term)
        if not want:
            continue
        covered = any(len(want & have) / len(want) >= MATCH_SHARE for have in ranking_words)
        if not covered:
            to_build.append({"term": term, "why": "No page of yours shows in Google for this buyer search yet."})
    competing = [r for r in rows if r["competing_pages"]]
    notes = []
    if competing:
        notes.append(f"{len(competing)} searches show two of your pages. Pick one page for each search; merge the "
                     "other into it, or point the other's wording and links at a different search.")
    if to_build:
        notes.append(f"{len(to_build)} tracked buyer searches have no page in Google. Build one page for each, with "
                     "the search words at the start of the title, address, H1 and first sentence. Small search "
                     "volume is fine for buyer searches.")
    if not pairs:
        notes.append("Connect Search Console and import a report to see which page Google shows for each search.")
    return {"rows": rows[:MAX_ROWS], "total": len(rows), "competing": len(competing),
            "to_build": to_build[:MAX_TO_BUILD], "notes": notes}
