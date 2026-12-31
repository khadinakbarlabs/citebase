"""A project seen through a filter: some of its AI checks, one topic, some AI tools.

The numbers of a view are counted by the same functions as those of the whole project, over a smaller copy of it. Checks are
never blended: the tables are those of the last check in view, and read as they did when that check was the newest one:
their "before" is the check before it, also when that one is outside the dates. `since_first` runs from the first check in view.
Pure functions over a loaded project: no network, no storage."""
from __future__ import annotations

from typing import Any

import like_for_like

MAX_LABEL, MAX_TOPIC, MAX_TOOLS, MAX_TOOL = 40, 120, 12, 120


def _short(value: Any, name: str, limit: int) -> str | None:
    if value is None:
        return None
    if not isinstance(value, str) or len(value) > limit:
        raise ValueError(f"Send {name} as a text of up to {limit} letters.")
    return value.strip() or None


def clean(view: Any) -> dict:
    """{first, last, topic, engines} with None for what is not filtered. Raises ValueError for anything else."""
    if not isinstance(view, dict):
        raise ValueError("Send view with first, last, topic or engines.")
    tools = view.get("engines")
    if tools is not None and (not isinstance(tools, list) or len(tools) > MAX_TOOLS):
        raise ValueError(f"Send engines as a list of up to {MAX_TOOLS} AI tools, for example ['chatgpt'].")
    tools = sorted({t for t in (_short(t, "each AI tool", MAX_TOOL) for t in tools or []) if t})
    return {"first": _short(view.get("first"), "first", MAX_LABEL), "last": _short(view.get("last"), "last", MAX_LABEL),
            "topic": _short(view.get("topic"), "topic", MAX_TOPIC), "engines": tools or None}


def between(labels: list[str], first: str | None, last: str | None) -> list[str]:
    """The checks from `first` to `last`, both included. `labels`: every check, oldest first."""
    for label in (first, last):
        if label and label not in labels:
            raise ValueError(f"This project has no AI check called '{label}'.")
    if not labels:
        return []
    start, end = labels.index(first) if first else 0, labels.index(last) if last else len(labels) - 1
    if start > end:
        raise ValueError(f"The AI check '{first}' comes after '{last}'. Send the older one as first.")
    return labels[start:end + 1]


def _same_topic(question: dict, topic: str) -> bool:
    return str(question.get("topic") or "").strip().casefold() == topic.strip().casefold()


def cut(data: dict, labels: list[str], topic: str | None = None, engines: list[str] | None = None) -> dict:
    """The part of a loaded project that is in view, as a new project. `data` and its rows stay as they are."""
    checks, tools = set(labels), set(engines or [])

    def questions(panel: list[dict]) -> list[dict]:
        return [q for q in panel if not topic or _same_topic(q, topic)]

    def answers(rows: list[dict], panel: list[dict]) -> list[dict]:
        known = {q["prompt_id"] for q in panel}
        return [r for r in rows if r["snapshot"] in checks and r["prompt_id"] in known and (not tools or r["platform"] in tools)]

    panel, meta, split = questions(data["panel"]), data["meta"], bool(topic or tools)
    out = {**data, "panel": panel, "runs": answers(data["runs"], panel),
           "meta": {**meta, "snapshots": {k: v for k, v in (meta.get("snapshots") or {}).items() if k in checks}},
           # Searches without an AI answer are counted per check, not per topic or tool.
           "silent": [] if split else [r for r in data.get("silent") or [] if r["snapshot"] in checks],
           "no_answer": {} if split else {k: v for k, v in (data.get("no_answer") or {}).items() if k in checks}}
    if data.get("asked"):
        whole = questions(data["asked"]["panel"])
        out["asked"] = {"runs": answers(data["asked"]["runs"], whole), "panel": whole}
    return out


def since_first(part: dict, snaps: list[dict], last: str | None) -> dict | None:
    """What moved from the oldest check in view that is counted like the last one, to the last one."""
    if not snaps or snaps[-1]["snapshot"] != last or not snaps[-1]["judged"]:
        return None
    version = snaps[-1]["metric_version"]
    start = next((s["snapshot"] for s in snaps[:-1] if s["judged"] and s["metric_version"] == version), None)
    if start is None:
        return None
    whole = part.get("asked") or part
    before, now = ([r for r in whole["runs"] if r["snapshot"] == label] for label in (start, last))
    return like_for_like.since(before, now, {q["prompt_id"]: q for q in whole["panel"]}, (start, last))


def counted(data: dict, wanted: dict, labels: list[str], trend, answer_views) -> dict:
    """Everything a page draws from the answers, for one view. `trend` and `answer_views` are those of history.py, which
    imports this file. The checks keep every AI tool, so a page can still show the tools side by side."""
    seen = between(labels, wanted["first"], wanted["last"])
    last = seen[-1] if seen else None
    past = between(labels, None, last)
    part = cut(data, past, wanted["topic"])
    before = trend(part)
    snaps = [s for s in before if s["snapshot"] in seen]
    mine = cut(part, past, None, wanted["engines"]) if wanted["engines"] else part
    rounds = trend(mine) if wanted["engines"] else before
    # A check that did not ask this topic or tool has no numbers for it. An older check must not stand in for it.
    matched = bool(rounds) and rounds[-1]["snapshot"] == last
    tables = answer_views(mine, rounds if matched else [])
    if tables["rivals"]:
        tables["rivals"] = {**tables["rivals"], "trend": [t for t in tables["rivals"]["trend"] if t["round"] in seen]}
    return {"snapshots": snaps, **tables,
            "view": {**wanted, "first": seen[0] if seen else None, "last": last, "checks": len(seen), "matched": matched,
                     "since_first": since_first(part, snaps, last)}}
