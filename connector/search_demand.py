"""What people search for, from the user's own Google Search Console export (the Performance report as CSV).

Pure functions: no network, no storage, no cost, no Google sign-in. The user exports the report and pastes the text.
Only short summaries leave this module (top questions, gaps, totals); the pasted rows are never kept.

Search Console shows what people TYPE into Google. That is the best free source of real buying questions to test in
AI assistants, and it shows where the site is seen often but clicked rarely. It does not show what AI assistants
answer, and it does not split out AI Overviews: say so when presenting it.
"""
from __future__ import annotations

import re
from collections import Counter
from typing import Any

import customer_files
import file_headings as headings

TOP = 15
MIN_GAP_IMPRESSIONS = 50
LOW_CTR = 0.02
BAD_POSITION = 10.0
QUESTION_WORDS = ("what", "which", "who", "why", "how", "when", "where", "can", "does", "do", "is", "are", "should",
                  "best", "top", "cheapest", "affordable", "alternative", "alternatives")
BUYING_WORDS = ("best", "top", "vs", "versus", "alternative", "alternatives", "compare", "comparison", "review",
                "reviews", "price", "pricing", "cost", "cheap", "cheapest", "affordable", "software", "tool", "tools",
                "service", "services", "near me", "for small business", "for startups")


def parse_gsc_csv(text: str) -> list[dict]:
    """Rows from a pasted Search Console export (Queries or Pages tab). Same limits as the analytics export."""
    return customer_files.read_table(text, "Search Console export")


def _question_like(query: str) -> bool:
    words = query.lower().split()
    return bool(words) and (query.strip().endswith("?") or words[0] in QUESTION_WORDS
                            or any(w in BUYING_WORDS for w in words) or " vs " in f" {query.lower()} ")


def _buying_like(query: str) -> bool:
    low = f" {query.lower()} "
    return any(f" {w} " in low for w in BUYING_WORDS)


def _clean_query(value: Any) -> str:
    text = re.sub(r"\s+", " ", str(value or "")).strip()
    return text[:120]


NO_QUERY_OR_PAGE = ("No query or page column found. Export the Performance report from Search Console (the "
                    "Queries tab has 'Top queries', Clicks, Impressions, CTR, Position) and paste it with its "
                    "header row.")


def _own_total(names: list[str], clicks: list[float | None]) -> bool:
    """Is the last line the sum of the lines above it? People do search for "total", so the word alone proves nothing."""
    above = [c for c in clicks[:-1] if c is not None]
    return (len(names) > 1 and headings.plain(names[-1]) in headings.TOTALS and clicks[-1] is not None
            and abs(sum(above) - clicks[-1]) < 1 and clicks[-1] > 0)


def summarise_search_demand(rows: list[dict], brand_terms: tuple[str, ...] = (), file_style: dict | None = None) -> dict:
    """Totals, the questions people search, the gaps, and queries worth testing in AI assistants. `read_as` says how the
    file was read and what was left out; it holds a few rows, so it is shown once and never saved."""
    brand_low = tuple(t.lower() for t in brand_terms if t and len(t) >= 3)
    told = customer_files.style_of(file_style)
    table = customer_files.Table(rows)
    columns = {"search": table.column(headings.QUERY, headings.QUERY_WORDS), "page": table.column(headings.PAGE, headings.PAGE_WORDS),
               "clicks": table.column(headings.CLICKS), "impressions": table.column(headings.IMPRESSIONS),
               "click_rate": table.column(headings.CLICK_RATE), "position": table.column(headings.POSITION)}
    if not columns["search"].heading and not columns["page"].heading:
        raise ValueError(NO_QUERY_OR_PAGE)
    if not columns["clicks"].heading and not columns["impressions"].heading:
        raise ValueError("Citebase finds no clicks and no impressions in this export. A file that compares two periods cannot be "
                         "read: choose one period in Search Console and export again." + customer_files.NOTHING_SAVED)
    kinds = {"clicks": customer_files.COUNT, "impressions": customer_files.COUNT, "click_rate": customer_files.RATE,
             "position": customer_files.PLACE}
    numbers = customer_files.read_all({name: columns[name] for name in kinds}, kinds, told.get("decimal"))
    names = [str(q or p or "").strip() for q, p in zip(columns["search"].cells, columns["page"].cells)]
    own_total = len(names) - 1 if _own_total(names, numbers["clicks"].values) else None
    left_out: Counter = Counter({"position": numbers["position"].unread})
    queries: list[dict] = []
    pages: list[dict] = []
    first_rows: list[dict] = []
    for at, _name in enumerate(names):
        if at == own_total:
            left_out["totals_line"] += 1
            continue
        query = _clean_query(columns["search"].cells[at])
        page = str(columns["page"].cells[at] or "").split("?")[0][:200]
        if not query and not page:
            left_out["no_search"] += 1
            continue
        clicks, impressions, rate, position = (numbers[name].values[at] for name in kinds)
        if any(columns[name].heading and (value is None or value < 0) for name, value in (("clicks", clicks), ("impressions", impressions))):
            left_out["no_count"] += 1
            continue
        clicks, impressions = clicks or 0.0, impressions or 0.0
        written_rate = "%" in str(columns["click_rate"].cells[at] or "")
        ctr = max(0.0, min(1.0, rate / 100)) if written_rate and rate is not None else clicks / impressions if impressions else 0.0
        row = {"clicks": clicks, "impressions": impressions, "ctr": round(ctr, 4),
               "position": round(position, 1) if position else None}
        if query:
            queries.append({"query": query, **row, "branded": any(t in query.lower() for t in brand_low)})
        else:
            pages.append({"page": page, **row})
        if len(first_rows) < customer_files.PREVIEW_ROWS:
            first_rows.append({"search": query, **row} if query else {"page": page, **row})
    if not queries and not pages:
        odd = numbers["clicks"].unreadable or numbers["impressions"].unreadable
        raise ValueError(f'Citebase cannot read the numbers in this export, for example "{odd}". Send whole counts, for example 1204.'
                         if odd else NO_QUERY_OR_PAGE)
    total_clicks = sum(q["clicks"] for q in queries) or sum(p["clicks"] for p in pages)
    total_impr = sum(q["impressions"] for q in queries) or sum(p["impressions"] for p in pages)
    out: dict[str, Any] = {"kind": "queries" if queries else "pages", "rows_read": len(queries) or len(pages),
                           "clicks": int(total_clicks), "impressions": int(total_impr),
                           "ctr": round(total_clicks / total_impr, 4) if total_impr else None}
    out["read_as"] = customer_files.preview(table, columns, numbers, None, left_out, len(queries) + len(pages), first_rows,
                                            {"clicks": out["clicks"], "impressions": out["impressions"]})
    if pages and not queries:
        top = sorted(pages, key=lambda p: -p["impressions"])[:TOP]
        out.update(top_pages=top, findings=["This is the Pages tab. Export the Queries tab too, to see the questions "
                                            "people type."])
        return out
    unbranded = [q for q in queries if not q["branded"]]
    out["branded_share_of_clicks"] = (round(sum(q["clicks"] for q in queries if q["branded"]) / total_clicks, 3)
                                      if total_clicks and brand_low else None)
    questions = sorted((q for q in unbranded if _question_like(q["query"]) and len(q["query"].split()) >= 3),
                       key=lambda q: -q["impressions"])
    # Buying searches first: zero clicks on a "what is" question often means the answer was shown in the results,
    # while a buying search seen but not clicked is a lost customer.
    gaps = sorted((q for q in questions if q["impressions"] >= MIN_GAP_IMPRESSIONS
                   and ((q["position"] or 0) > BAD_POSITION or q["ctr"] < LOW_CTR)),
                  key=lambda q: (not _buying_like(q["query"]), -q["impressions"]))
    for q in gaps:
        q["buying"] = _buying_like(q["query"])
    candidates = [q["query"] for q in sorted((q for q in unbranded if _buying_like(q["query"])
                                              and len(q["query"].split()) >= 3), key=lambda q: -q["impressions"])][:TOP]
    out.update(top_questions=questions[:TOP], gaps=gaps[:TOP], test_in_ai=candidates,
               long_queries=sum(1 for q in unbranded if len(q["query"].split()) >= 6))
    out["findings"] = _findings(out, bool(brand_low))
    return out


def _findings(out: dict, knows_brand: bool) -> list[str]:
    notes: list[str] = []
    if out["gaps"]:
        g = out["gaps"][0]
        notes.append(f"People search \"{g['query']}\" ({int(g['impressions'])} views) and the site is seen but rarely "
                     f"chosen (position {g['position'] if g['position'] is not None else 'unknown'}, click rate "
                     f"{100 * g['ctr']:.1f}%). " + ("Add these exact words to the opening lines or a heading of the page that "
                     "ranks, or build a page for it if that page is about something else." if g.get("buying") else
                     "It is an information search: few clicks often means the answer is already shown in the "
                     "results, so fix buying searches first."))
    if out["test_in_ai"]:
        notes.append(f"{len(out['test_in_ai'])} buying-style searches can go into the question list to test in AI "
                     "assistants. Use their wording; never put the brand name in a buying question.")
    if out["long_queries"]:
        notes.append(f"{out['long_queries']} searches are six words or longer: people now type full questions, "
                     "the same shape AI assistants get.")
    if not knows_brand:
        notes.append("The brand name was not known, so brand searches are mixed in. Save the brand details and send "
                     "the export again for a cleaner read.")
    notes.append("Search Console counts Google searches only. It does not show what AI assistants answer and it does "
                 "not separate AI Overviews: use it to choose questions, not as a score.")
    return notes


NEAR_PAGE_ONE = (4.0, 20.0)   # already ranking: the page needs work, not a new page
NEEDS_A_PAGE = (20.0, 50.0)   # seen but far down: often a page built for this search is missing
TOP_THREE = 3.0
MIN_PAIR_IMPRESSIONS = 20
LOW_TOP_CTR = 0.05
MAX_LIST = 15


def search_opportunities(pairs: list[dict], brand_terms: tuple[str, ...] = ()) -> dict:
    """What to work on from Search Console page-and-search pairs (28 days).

    Buying searches first. Near page one (positions 4-20) means improve the page that already ranks: put the exact
    words in its opening lines or a heading. 20-50 usually means build a page for the search. Top three with few
    clicks means the title, H1 and first lines do not match what the searcher wants. Branded searches are split off:
    they measure fame, not search work.
    """
    brand_low = tuple(t.lower() for t in brand_terms if t and len(t) >= 3)
    rows = [r for r in pairs if isinstance(r, dict) and r.get("term") and r.get("page")
            and isinstance(r.get("impressions"), (int, float)) and isinstance(r.get("position"), (int, float))]
    branded = [r for r in rows if any(t in r["term"].lower() for t in brand_low)]
    plain = [r for r in rows if r not in branded and r["impressions"] >= MIN_PAIR_IMPRESSIONS]

    def item(r: dict) -> dict:
        clicks = r.get("clicks") or 0
        return {"term": r["term"], "page": r["page"], "position": round(r["position"], 1),
                "impressions": int(r["impressions"]), "clicks": int(clicks),
                "ctr": round(clicks / r["impressions"], 4) if r["impressions"] else 0.0,
                "buying": _buying_like(r["term"])}

    def order(items: list[dict]) -> list[dict]:
        return sorted(items, key=lambda x: (not x["buying"], -x["impressions"]))[:MAX_LIST]

    near = order([item(r) for r in plain if NEAR_PAGE_ONE[0] <= r["position"] <= NEAR_PAGE_ONE[1]])
    far = order([item(r) for r in plain if NEEDS_A_PAGE[0] < r["position"] <= NEEDS_A_PAGE[1]])
    weak_top = order([i for i in (item(r) for r in plain if r["position"] <= TOP_THREE) if i["ctr"] < LOW_TOP_CTR])
    clicks_all = sum((r.get("clicks") or 0) for r in rows)
    clicks_brand = sum((r.get("clicks") or 0) for r in branded)
    notes = []
    if near:
        notes.append(f"{len(near)} searches already rank 4-20. Improve the page that ranks: put the exact words in its "
                     "opening lines or a heading. Buying searches are listed first.")
    if far:
        notes.append(f"{len(far)} searches show the site far down (21-50). Check whether a page built for each one is "
                     "missing; if the ranking page is about something else, build one.")
    if weak_top:
        notes.append(f"{len(weak_top)} searches rank in the top three but few people click. Change the title, H1 and "
                     "first lines together so they match the search.")
    if not brand_low:
        notes.append("Brand name not saved, so brand searches are mixed in. Save the brand to split them out.")
    return {"near_page_one": near, "needs_a_page": far, "top_three_few_clicks": weak_top,
            "branded_click_share": round(clicks_brand / clicks_all, 3) if clicks_all and brand_low else None,
            "pairs_read": len(rows), "notes": notes}
