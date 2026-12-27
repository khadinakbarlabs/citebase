"""Engine report card: one line per AI engine for the latest saved round, plus the engines not checked yet.

Built only from saved answers and the price list, so it costs nothing to read. Each line gives how often the engine
recommends the brand (with its range), the change since the round before, which sites it cites most, and what one
answer costs to check. Engines that were not in the round are listed with their price, so a user can decide whether
to add them.
"""
from __future__ import annotations

from collections import Counter

import insights
import tools

LABELS = {"perplexity": "Perplexity", "chatgpt": "ChatGPT", "gemini": "Gemini", "claude": "Claude", "grok": "Grok",
          "deepseek": "DeepSeek", "google-aio": "Google AI Overviews", "google-aimode": "Google AI Mode"}
TOP_SITES = 5


def price_per_answer(engine: str) -> float | None:
    """What one answer from this engine costs to check, at the price list's worst case, or None if not priced."""
    if engine in tools.GOOGLE_ENGINES:
        job = tools.GOOGLE_ENGINES[engine][0]
    elif engine in tools.ASSISTANT_ENGINES:
        job = "ai_brand_check"
    else:
        return None
    spec = tools.PRICES["jobs"].get(job)
    return spec.get("per_unit_worst", spec["per_unit"]) if spec else None


def _top_sites(rows: list[dict], brand: dict) -> list[dict]:
    counts: Counter = Counter()
    for row in rows:
        counts.update({insights._host(d) for d in insights._items(row.get("cited_domains"))})
    return [{"site": site, "answers": n, "yours": insights.is_own_site(site, brand)}
            for site, n in sorted(counts.items(), key=lambda row: (-row[1], row[0]))[:TOP_SITES] if site]


def engine_report(runs: list[dict], snaps: list[dict], brand: dict | None) -> dict | None:
    """The report card for the latest round, or None when no round is saved."""
    if not snaps:
        return None
    latest, previous = snaps[-1], (snaps[-2] if len(snaps) > 1 else None)
    brand = brand or {}
    rows_by_engine: dict[str, list[dict]] = {}
    for row in runs:
        if row.get("snapshot") == latest["snapshot"]:
            rows_by_engine.setdefault(str(row.get("platform")), []).append(row)
    moved = (latest.get("since_last") or {}).get("by_engine") or {}
    engines = []
    for name, metrics in latest.get("by_engine", {}).items():
        rows = rows_by_engine.get(name, [])
        engines.append({
            "engine": name, "label": LABELS.get(name, name), "answers": len(rows),
            "recommendation_share": metrics.get("recommendation_share"), "rs_low": metrics.get("rs_low"),
            "rs_high": metrics.get("rs_high"), "mentioned_rate": metrics.get("mentioned_rate"),
            "cited_rate": metrics.get("cited_rate"), "judged": metrics.get("judged"), "unjudged": metrics.get("unjudged"),
            "change_since_last_round": moved.get(name),
            "top_cited_sites": _top_sites(rows, brand),
            "price_per_answer_usd": price_per_answer(name)})
    engines.sort(key=lambda e: (e["recommendation_share"] is None, -(e["recommendation_share"] or 0)))
    checked = {e["engine"] for e in engines}
    not_checked = [{"engine": e, "label": LABELS[e], "price_per_answer_usd": price_per_answer(e)}
                   for e in tools.ENGINE_ORDER if e not in checked]
    return {"round": latest["snapshot"], "previous_round": previous["snapshot"] if previous else None,
            "engines": engines, "not_checked": not_checked,
            "note": ("Recommendation share is per engine for buying questions, 0-1, with a likely range, and null when "
                     "no answer could be judged. Change is "
                     "since the round before and is null when that round did not check the engine or counted "
                     "differently. Prices are the base price per answer from the price list, read on "
                     f"{tools.PRICES['read_on']}; Google AI Overviews adds a small fee when it cites your site. Give "
                     "them only if the "
                     "user asks what a check costs. To add an engine, pass it in platforms to schedule_checks or "
                     "the AI check.")}
