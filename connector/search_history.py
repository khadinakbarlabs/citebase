"""Long Search Console history, hidden searches and the brand trend, from the user's own synced data.

The dashboard's Google sync saves each whole month once (totals, top 25 pages, top 250 searches) under
`p.<project>.google.gsc-month.<series>.<YYYY-MM>`. Google keeps about 16 months; saved months stay, so a
project's history grows past what Google keeps from the first sync on. Nothing here estimates: hidden searches
are measured as the clicks Google counts but does not name, and the brand split uses the searches Google names.
"""
from __future__ import annotations

import asyncio
import hashlib
import re
from datetime import date

import storage

MAX_KEYS = 400           # newest saved months read, across every series
MAX_MONTHS = 120         # ten years shown
TOP_MONTHS = 13          # top searches and pages for the last year and the same month a year before
TOP_ROWS = 5
GOOGLE_KEEPS_MONTHS = 16
QUERY_LIMIT = 1000       # named searches read per sync (google-reporting.js LIMITS.query)
PAIR_LIMIT = 2000        # page and search pairs read per sync
MIN_PAGE_CLICKS = 10     # pages with fewer clicks are too small to read a hidden share
MAX_HIDDEN_PAGES = 10
READ_BATCH = 20
MONTH = re.compile(r"^\d{4}-(0[1-9]|1[0-2])$")


def _num(value) -> float | None:
    return value if isinstance(value, (int, float)) and not isinstance(value, bool) else None


def _words(text) -> str:
    return re.sub(r"[^\w]+|_", " ", str(text or "").lower()).strip()


def brand_words(brand: dict | None) -> list[str]:
    """Brand words as the dashboard reads them: the name as a phrase, the domain name, the name without spaces."""
    brand = brand if isinstance(brand, dict) else {}
    terms: list[str] = []
    name = _words(brand.get("name"))
    if len(name) >= 3:
        terms.append(name)
    host = str(brand.get("domain") or "").lower()
    if not host:
        host = re.sub(r"^[a-z][a-z0-9+.-]*://", "", str(brand.get("site") or "").lower()).split("/")[0].split(":")[0]
    label = re.sub(r"^www\.", "", host).split(".")[0]
    if len(label) >= 4 and label not in terms:
        terms.append(label)
    compact = name.replace(" ", "")
    if len(compact) >= 4 and compact not in terms:
        terms.append(compact)
    return terms


def is_branded(term, terms: list[str]) -> bool:
    text = " " + _words(term) + " "
    return any(" " + t + " " in text for t in terms)


async def saved_months(be, slug: str, site: str | None, prop: str | None) -> list[dict]:
    """Saved whole months for this website and Search Console property, oldest first."""
    if not site or not prop:
        return []
    # Same series id as the dashboard's sync (google-months.js prefixFor): only this website and property, counted this way.
    series = hashlib.sha256(f"{site}|{prop}|www".encode()).hexdigest()[:12]
    prefix = storage.key(slug, "google", "gsc-month", series) + "."
    keys = [k for k in await be.keys(prefix) if MONTH.match(k.rsplit(".", 1)[-1])]
    keys = sorted(keys, key=lambda k: k.rsplit(".", 1)[-1], reverse=True)[:MAX_KEYS]
    records: list = []
    for i in range(0, len(keys), READ_BATCH):
        records += await asyncio.gather(*(be.get(k) for k in keys[i:i + READ_BATCH]))
    found: dict[str, dict] = {}
    for key, record in zip(keys, records):
        if not isinstance(record, dict) or record.get("website") != site or record.get("property") != prop:
            continue
        month = record.get("month")
        if month != key.rsplit(".", 1)[-1] or _num(record.get("clicks")) is None or month in found:
            continue
        found[month] = record
    months = [found[m] for m in sorted(found)]
    while months and not _num(months[0].get("impressions")):
        months.pop(0)  # months before the property had data
    return months[-MAX_MONTHS:]


def _rows(rows, name: str, limit: int) -> list[dict]:
    if not isinstance(rows, list):
        return []
    return [{name: r[name], "clicks": _num(r.get("clicks")), "impressions": _num(r.get("impressions")),
             "position": _num(r.get("position"))}
            for r in rows if isinstance(r, dict) and isinstance(r.get(name), str)][:limit]


def _months_back(today: date, n: int) -> str:
    y, m = divmod(today.year * 12 + today.month - 1 - n, 12)
    return f"{y:04d}-{m + 1:02d}"


def history_view(records: list[dict], terms: list[str], today: date | None = None) -> dict:
    """Month by month totals, the brand split and the top searches and pages of the last 13 months."""
    today = today or date.today()
    months = []
    for r in records:
        row = {"month": r["month"], "clicks": _num(r.get("clicks")), "impressions": _num(r.get("impressions")),
               "position": _num(r.get("position"))}
        if terms:
            searches = _rows(r.get("searches"), "term", 250)
            brand = sum(s["clicks"] or 0 for s in searches if is_branded(s["term"], terms))
            row["brand_clicks"] = brand
            row["other_clicks"] = max(0, (row["clicks"] or 0) - brand)
        months.append(row)
    oldest_google = _months_back(today, GOOGLE_KEEPS_MONTHS)
    tops = [{"month": r["month"], "searches": _rows(r.get("searches"), "term", TOP_ROWS),
             "pages": _rows(r.get("pages"), "page", TOP_ROWS)} for r in records[-TOP_MONTHS:]]
    view = {"months": months, "first_month": months[0]["month"] if months else None,
            "beyond_google": sum(1 for m in months if m["month"] < oldest_google), "tops": tops,
            "note": "Whole months saved from your Search Console each time it syncs. Google keeps about 16 months; "
                    "saved months stay in your project."}
    if terms:
        view["brand_terms"] = terms
        view["brand_note"] = ("Brand clicks come from searches containing " + " or ".join(f"“{t}”" for t in terms) +
                              " among the 250 searches Google names each month. Everything else is all other clicks, "
                              "including searches Google does not name, so brand is a floor and everything else a "
                              "ceiling.")
    return view


def hidden_searches(gsc: dict, pairs: list | None) -> dict | None:
    """Share of clicks from searches Google counts but does not name, for the site and its biggest gaps by page."""
    totals = gsc.get("totals") if isinstance(gsc.get("totals"), dict) else {}
    clicks = _num(totals.get("clicks"))
    rows = gsc.get("rows") if isinstance(gsc.get("rows"), list) else []
    if not clicks or clicks <= 0 or not rows:
        return None
    named = sum(_num(r.get("clicks")) or 0 for r in rows if isinstance(r, dict))
    hidden = max(0, clicks - named)
    exact = len(rows) < QUERY_LIMIT
    out = {"clicks": clicks, "named_clicks": named, "hidden_clicks": hidden, "share": round(hidden / clicks, 4),
           "exact": exact, "note": ("Google does not name rare searches, to protect searchers' privacy. These clicks are "
                                    "counted in your totals but no search is shown for them." if exact else
                                    "At most this share: Google hides rare searches, and Citebase reads your top 1,000 "
                                    "named searches, so part of the gap is smaller named searches.")}
    if isinstance(pairs, list):
        by_page: dict[str, float] = {}
        for p in pairs:
            if isinstance(p, dict) and isinstance(p.get("page"), str):
                by_page[p["page"]] = by_page.get(p["page"], 0) + (_num(p.get("clicks")) or 0)
        pages = []
        for p in gsc.get("pages") or []:
            page_clicks = _num(p.get("clicks")) if isinstance(p, dict) else None
            if not page_clicks or page_clicks < MIN_PAGE_CLICKS or not isinstance(p.get("page"), str):
                continue
            gap = max(0, page_clicks - by_page.get(p["page"], 0))
            pages.append({"page": p["page"], "clicks": page_clicks, "hidden_clicks": gap,
                          "share": round(gap / page_clicks, 4)})
        out["pages"] = sorted(pages, key=lambda x: (-x["hidden_clicks"], x["page"]))[:MAX_HIDDEN_PAGES]
        out["pages_exact"] = len(pairs) < PAIR_LIMIT
    return out
