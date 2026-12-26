"""One rule for "what changed since the check before", used by every page, alert and report.

Two checks are compared only on the AI tools and the questions both of them have. When a tool gave no answers this
time, a question was added or nobody could judge an answer, the headline numbers are not about the same thing, and their difference says nothing.
Pure functions over saved rows: no network, no storage.
"""
from __future__ import annotations

import math
import os
import statistics
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "scripts"))
import citation_loop as cl  # noqa: E402


def _mean(values: list[float]) -> float:
    return sum(values) / len(values)


def shared_rows(before: list[dict], now: list[dict]) -> tuple[list[dict], list[dict]]:
    """The rows of both checks that ask the same question of the same AI tool."""
    pairs = {(r["prompt_id"], r["platform"]) for r in before} & {(r["prompt_id"], r["platform"]) for r in now}
    return tuple([r for r in rows if (r["prompt_id"], r["platform"]) in pairs] for rows in (before, now))


def points(before: float, now: float) -> float:
    """The change between two shares as a page shows them: 33% to 67% is 34 points, on every page."""
    return (math.floor(100 * now + 0.5) - math.floor(100 * before + 0.5)) / 100


MOSTLY = 0.9  # up to one answer in ten that could not be read moves a rate no more than chance does


def _reading(counted: dict) -> str | None:
    """How the answers behind a rate were read: "full", "part" (only their saved start), or "mixed"."""
    judged = counted.get("judged")
    if not judged:
        return None
    share = (counted.get("read_in_full") or 0) / judged
    return "full" if share >= MOSTLY else "mixed" if share else "part"


def counted_alike(before: dict, now: dict) -> bool:
    """True when the rates of two checks may stand on one line. The page has the same rule in compare.js (sameCounting)."""
    a, b = before.get("by_engine") or {}, now.get("by_engine") or {}
    pairs = [(before, now), *((a[tool], b[tool]) for tool in a.keys() & b.keys())]
    return all(None in seen or seen[0] == seen[1] != "mixed" for seen in ((_reading(x), _reading(y)) for x, y in pairs))


def _share(rows: list[dict], panel: dict, label: str, platform=None) -> dict[str, float]:
    return cl.prompt_props(rows, panel, label, platform, controls=False)


def _moved(before: list[dict], now: list[dict], panel: dict, labels: tuple[str, str], platform=None) -> dict | None:
    before, now = shared_rows(*([r for r in rows if not cl.not_judged(r)] for rows in (before, now)))
    b, n = _share(before, panel, labels[0], platform), _share(now, panel, labels[1], platform)
    both = sorted(set(b) & set(n))
    if not both:
        return None
    was, is_now = _mean([b[p] for p in both]), _mean([n[p] for p in both])
    out = {"before": round(was, 4), "now": round(is_now, 4), "change": points(was, is_now), "questions": len(both)}
    return out if platform else {**out, "clear": _clear(b, n, both)}


def _clear(before: dict[str, float], now: dict[str, float], both: list[str]) -> bool:
    """True when the move is more than chance alone moves this many questions: the 95% range of the average move, question
    by question, does not reach zero. When every question moved the same way and as far, three over n is that range."""
    moves = [now[p] - before[p] for p in both]
    mean = abs(_mean(moves))
    if len(moves) < 2 or not mean:
        return False
    spread = statistics.stdev(moves)
    return mean > (cl.Z95 * spread / math.sqrt(len(moves)) if spread else cl.RULE_OF_THREE / len(moves))


def _rate(before: list[dict], now: list[dict], panel: dict, labels: tuple[str, str], field: str) -> dict | None:
    b, n = (cl.question_rates(rows, panel, label, None, field) for rows, label in zip((before, now), labels))
    both = sorted(set(b) & set(n))
    if not both:
        return None
    return {"before": round(_mean([b[p] for p in both]), 4), "now": round(_mean([n[p] for p in both]), 4), "clear": _clear(b, n, both)}


def since(before: list[dict], now: list[dict], panel: dict, labels: tuple[str, str]) -> dict:
    """What moved between two checks. `before` and `now` are their rows, `labels` their names, oldest first.

    {previous, engines (in both), engines_gone (only before), engines_new (only now), before, now, change, questions, clear
    (the change is bigger than chance), saved_part_only (not every answer was read in full, so both checks are counted on the
    part that is saved),
    by_engine: {engine: change}, mentioned, cited}. The numbers are None when the checks share nothing to compare."""
    tools = [{r["platform"] for r in rows} for rows in (before, now)]
    old, new = shared_rows(before, now)
    by_part = cl.saved_part_only(old, new)
    old, new = cl.same_way(old, new)
    moved = _moved(old, new, panel, labels) or {"before": None, "now": None, "change": None, "questions": 0, "clear": False}
    each = {name: _moved(old, new, panel, labels, name) for name in sorted(tools[0] & tools[1])}
    return {"previous": labels[0], "engines": sorted(each), "engines_gone": sorted(tools[0] - tools[1]),
            "engines_new": sorted(tools[1] - tools[0]), **moved,
            "by_engine": {name: m["change"] for name, m in each.items() if m}, "saved_part_only": by_part,
            "mentioned": _rate(old, new, panel, labels, "mentioned"), "cited": _rate(old, new, panel, labels, "cited")}
