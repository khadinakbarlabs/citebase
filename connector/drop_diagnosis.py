"""Why did search traffic drop? A fixed order of checks over data the project already has. No paid data.

Order (from the most common cause to the least): is the drop real, is it the season, is a Google update rolling
out or just finished, which pages and searches lost the clicks, and are pages still indexed. Changing ranking pages
during an update rollout is the most common self-inflicted mistake, so a running rollout always says "wait".
Google's own update list (status.search.google.com) is read live, with a saved copy as fallback.
"""
from __future__ import annotations

import json
import os
import time
import urllib.request
from datetime import date, timedelta

FEED = "https://status.search.google.com/incidents.json"
SAVED = os.path.join(os.path.dirname(__file__), "google_updates.json")
CACHE_SECONDS = 6 * 3600
NOISE = 0.10            # under a 10% change is normal week-to-week movement
UPDATE_LEAD_DAYS = 7    # an update that started up to a week before the window can explain it
SETTLE_DAYS = 14        # rankings keep moving for about two weeks after a rollout ends
SAVED_STALE_DAYS = 21   # an open-ended update in a saved copy this old may have ended since
MAX_LIST = 5
_cache: dict = {}


def _day(value) -> date | None:
    try:
        return date.fromisoformat(str(value)[:10])
    except (TypeError, ValueError):
        return None


def _parse_feed(raw: list) -> list[dict]:
    rows = []
    for i in raw if isinstance(raw, list) else []:
        if not isinstance(i, dict) or i.get("service_name") != "Ranking" or not _day(i.get("begin")):
            continue
        end = _day(i.get("end"))
        rows.append({"name": str(i.get("external_desc") or "Google ranking update")[:120],
                     "begin": str(i["begin"])[:10], "end": end.isoformat() if end else None})
    return sorted(rows, key=lambda r: r["begin"], reverse=True)


def google_updates(fetch: bool = True) -> dict:
    """Google ranking updates, newest first. Live feed when reachable, else the saved copy."""
    now = time.monotonic()
    if _cache.get("at") and now - _cache["at"] < CACHE_SECONDS:
        return _cache["value"]
    value = None
    if fetch:
        try:
            req = urllib.request.Request(FEED, headers={"Accept": "application/json", "User-Agent": "Mozilla/5.0 (Citebase)"})
            with urllib.request.urlopen(req, timeout=8) as resp:  # noqa: S310 (fixed https address)
                rows = _parse_feed(json.loads(resp.read(2_000_000)))
            if rows:
                value = {"source": "live", "updates": rows}
        except (OSError, ValueError):
            value = None
    if value is None:
        with open(SAVED) as fh:
            saved = json.load(fh)
        value = {"source": f"saved copy from {saved['saved_on']}", "saved_on": saved["saved_on"],
                 "updates": saved["updates"]}
    _cache.update(at=now, value=value)
    return value


def _change(now, before):
    if not isinstance(now, (int, float)) or not isinstance(before, (int, float)) or not before:
        return None
    return round((now - before) / before, 3)


def _losers(now: list, before: list, key: str) -> list[dict]:
    """Rows that lost clicks. A row missing from the current report is marked left_report: it fell below the report's
    cut-off, so its current clicks are unknown (not zero) when the report is full."""
    current = {r[key]: r.get("clicks") or 0 for r in now or [] if isinstance(r, dict) and r.get(key)}
    out = []
    for r in before or []:
        if not isinstance(r, dict) or not r.get(key):
            continue
        gone = r[key] not in current
        lost = (r.get("clicks") or 0) - current.get(r[key], 0)
        if lost > 0:
            out.append({key: r[key], "clicks_before": int(r.get("clicks") or 0),
                        "clicks_now": None if gone else int(current[r[key]]), "lost": int(lost), "left_report": gone})
    return sorted(out, key=lambda x: -x["lost"])[:MAX_LIST]


def _now_text(row: dict) -> str:
    return "no longer in the report" if row["left_report"] else str(row["clicks_now"])


def _season(months: list, today: date) -> dict | None:
    """The same two months last year: did clicks fall then too?"""
    by = {m["month"]: m.get("clicks") for m in months or [] if isinstance(m, dict) and m.get("month")}
    this = today.replace(day=1) - timedelta(days=1)
    prev = this.replace(day=1) - timedelta(days=1)
    pair = [f"{prev.year - 1}-{prev.month:02d}", f"{this.year - 1}-{this.month:02d}"]
    change = _change(by.get(pair[1]), by.get(pair[0]))
    return {"months": pair, "change": change} if change is not None else None


def _updates_in(updates: dict, start: date, today: date) -> list[dict]:
    """Updates that can explain this period. rolling_out is None when only an old saved copy says it is still open."""
    saved_on = _day(updates.get("saved_on"))
    stale = saved_on is not None and (today - saved_on).days > SAVED_STALE_DAYS
    out = []
    for u in updates.get("updates") or []:
        begin, end = _day(u.get("begin")), _day(u.get("end"))
        if begin is None or begin > today:
            continue
        if end is None or end + timedelta(days=SETTLE_DAYS) >= start - timedelta(days=UPDATE_LEAD_DAYS):
            out.append({**u, "rolling_out": (None if stale else True) if end is None else False})
    return out


def _pct(value) -> int:
    return abs(round(100 * (value or 0)))


def _move(value) -> str:
    """'down 12%', 'up 5%' or 'no change' (under 1%)."""
    if _pct(value) == 0:
        return "no change"
    return f"{'down' if value < 0 else 'up'} {_pct(value)}%"


def _calm(clicks) -> str:
    """The verdict when there is no real drop. A drop is only named when clicks went down."""
    if clicks is None:
        return "No earlier 28 days to compare with yet."
    if clicks >= NOISE:
        return f"Clicks went up {_pct(clicks)}%. There is no drop to explain."
    move = _move(clicks)
    if move.startswith("down"):
        return "No real drop: the change is within normal movement."
    return "Clicks held steady." if move == "no change" else f"Clicks are {move}, which is normal movement."


def _checks(gsc: dict, index: dict | None, near: list, today: date) -> tuple[list, dict]:
    prev = gsc.get("previous") or {}
    totals, before = gsc["totals"], prev.get("totals") or {}
    clicks = _change(totals.get("clicks"), before.get("clicks"))
    views = _change(totals.get("impressions"), before.get("impressions"))
    real = clicks is not None and clicks <= -NOISE
    fell = clicks is not None and _move(clicks).startswith("down")
    checks = [{"check": "Is the drop real?" if fell else "Did clicks drop?", "status": "problem" if real else "ok",
               "finding": "No earlier 28 days to compare with." if clicks is None else
               f"{'' if fell else 'No. '}Clicks {_move(clicks)} and views {_move(views)} against the 28 days before."
               + (" Under 10% is normal movement." if abs(clicks) < NOISE else "")}]
    if real and views is not None and views > -NOISE:
        checks.append({"check": "Fewer clicks for the same views?", "status": "problem",
                       "finding": "Views held but clicks fell: the results page changed (an AI answer, ads, new "
                                  "features) or your titles stopped matching the searches. This is not a ranking loss."})
    season = _season(gsc.get("history_monthly"), today)
    if season and fell:
        checks.append({"check": "Is it the season?", "status": "ok" if season["change"] <= -NOISE else "unknown",
                       "finding": f"Last year {season['months'][0]} to {season['months'][1]}: clicks "
                                  f"{_move(season['change'])}."})
    open_text = {True: "still rolling out", None: "end not known yet; check Google's status page"}
    checks.append({"check": "Google update?", "status": "problem" if near else "ok",
                   "finding": "; ".join(f"{u['name']} ({u['begin']} to {u['end'] or open_text[u['rolling_out']]})"
                                        for u in near) or "No Google ranking update in this period."})
    pages = _losers(gsc.get("pages"), prev.get("pages"), "page")
    terms = _losers(gsc.get("rows"), prev.get("rows"), "term")
    if pages:
        checks.append({"check": "Which pages lost clicks?" if fell else "Which pages still got fewer clicks?", "status": "problem" if real else "ok", "pages": pages,
                       "finding": ", ".join(f"{p['page']} ({p['clicks_before']} to {_now_text(p)})" for p in pages)})
    if terms:
        checks.append({"check": "Which searches lost clicks?" if fell else "Which searches still got fewer clicks?", "status": "problem" if real else "ok", "searches": terms,
                       "finding": ", ".join(f"'{t['term']}' ({t['clicks_before']} to {_now_text(t)})" for t in terms)})
    share = (index or {}).get("share")
    if isinstance(share, (int, float)):
        checks.append({"check": "Are pages still indexed?", "status": "problem" if share < 0.9 else "ok",
                       "finding": f"{round(100 * share)}% of {index.get('checked')} sitemap pages indexed on "
                                  f"{index.get('observed_at')}."})
    lost_total = (before.get("clicks") or 0) - (totals.get("clicks") or 0)
    return checks, {"real": real, "clicks": clicks, "season": season, "pages": pages, "indexed": isinstance(share, (int, float)),
                    "lost_total": lost_total}


def diagnose(gsc: dict | None, index: dict | None, updates: dict, today: date | None = None) -> dict:
    today = today or date.today()
    if not gsc or not isinstance(gsc.get("totals"), dict):
        return {"verdict": "No Search Console data yet.", "checks": [],
                "next": ["Connect Search Console in the dashboard and import a report, then ask again."],
                "updates_source": updates["source"]}
    start = _day(gsc.get("start_date")) or today - timedelta(days=30)
    near = _updates_in(updates, start, today)
    rolling = [u for u in near if u["rolling_out"] is True]
    maybe = [u for u in near if u["rolling_out"] is None]
    checks, f = _checks(gsc, index, near, today)
    pages, nxt, lost = f["pages"], [], f["lost_total"]
    if not f["real"]:
        verdict = _calm(f["clicks"])
        if rolling:
            nxt.append(f"{rolling[0]['name']} is still rolling out: leave pages that rank alone until it ends.")
    elif rolling:
        verdict = (f"{rolling[0]['name']} is still rolling out. Do not change pages that rank until it ends and two "
                   "weeks pass; then compare again.")
        nxt.append("Wait for the rollout to end, then re-import Search Console and run this check again.")
    elif maybe:
        verdict = (f"The drop may be {maybe[0]['name']}. Check on status.search.google.com whether it has finished: "
                   "while it is rolling out, do not change pages that rank.")
        nxt.append("If the update has finished, wait two weeks after its end, then re-import and run this check again.")
    elif f["season"] and f["season"]["change"] <= -NOISE:
        verdict = "Most likely the season: the same dip happened last year."
    elif pages and lost > 0 and pages[0]["lost"] >= 0.5 * lost:
        verdict = f"The loss is mostly one page: {pages[0]['page']}."
        nxt.append(f"Open {pages[0]['page']}: check it loads, is indexed, its canonical points to itself and nothing "
                   "changed on it recently. Then compare it with the pages now above it.")
    elif near:
        verdict = f"The drop lines up with {near[0]['name']}. It is site-wide, not one page."
        nxt.append("Read what the update targets on Google's page for it. Improve the pages that lost most for "
                   "searchers (first-hand facts, clear answers); do not just change dates or rewrite titles.")
    else:
        verdict = "Spread across pages with no Google update: check technical problems first."
        nxt.append("Run a site check for blocked pages, broken canonicals and server errors.")
    if not f["indexed"]:
        nxt.append("Run 'Check indexing' on the Search Console card to see which pages Google does not list.")
    nxt.append("Never ask Google to index pages in bulk, and do not edit many ranking pages at once: change one "
               "thing, wait, measure.")
    prev = gsc.get("previous") or {}
    return {"verdict": verdict, "checks": checks, "next": nxt, "updates_source": updates["source"],
            "period": {"start": gsc.get("start_date"), "end": gsc.get("end_date"),
                       "previous_start": prev.get("start_date"), "previous_end": prev.get("end_date")}}
