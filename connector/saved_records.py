"""Read saved records that may hold something unexpected: an older save, a cut-off one, or a hand edit in Apify.

One record nobody can read must not close a page, a project or the whole account. Everything that is sound is kept word
for word; what is not is left out and named, so the person knows what is missing. Only the shape of a record that did
arrive is judged here. A read that failed (no connection, no permission) raises in storage.py and stays an error."""
from __future__ import annotations

import datetime as dt
import re
from typing import Any, Callable

PLAIN = (str, int, float, bool, type(None))
WHO_NOTES = ("by", "snapshot_by", "review")  # who did it (who.py): a note that cannot be read is as good as none
SHAPE_ERRORS = (KeyError, TypeError, AttributeError, IndexError, ValueError)
MAX_NAMED = 20


class Unreadable(ValueError):
    """The project's own record arrived, but nothing in it can be read."""

    def __init__(self, slug: str):
        super().__init__(f"The saved details of the project '{slug}' cannot be read, so it cannot be opened. Nothing was "
                         "deleted and your other projects are not affected. You can delete this one on the Projects page "
                         "and start again under the same name.")


def is_day(value: Any) -> bool:
    try:
        return isinstance(value, str) and bool(dt.date.fromisoformat(value[:10]))
    except ValueError:
        return False


def words(value: Any) -> bool:
    return isinstance(value, str) and bool(value.strip())


def noted(bad: list[str]) -> list[str]:
    """What was left out, each once and never an endless list."""
    names = list(dict.fromkeys(bad))
    return names if len(names) <= MAX_NAMED else [*names[:MAX_NAMED], f"{len(names) - MAX_NAMED} more"]


def meta(saved: Any, slug: str) -> tuple[dict, list[str]]:
    """The project's own record with every part in its right shape, and the names of the parts that were not."""
    if not isinstance(saved, dict) or not saved:
        raise Unreadable(slug)
    out, bad = dict(saved), []

    def fix(name, good, instead, label):
        if saved.get(name) is not None and not good(saved[name]):
            out[name] = instead
            bad.append(label)

    for name, label in (("brand", "brand details"), ("settings", "project settings"), ("snapshots", "list of AI checks"),
                        ("last_audit", "last site check"), ("site_unread", "last site check"), ("imports", "sources of the AI checks"),
                        ("panel_hashes", "versions of the questions")):
        fix(name, lambda v: isinstance(v, dict), {}, label)
    for name, label in (("label", "project name"), ("created", "start date"), ("updated", "last change date")):
        fix(name, lambda v: isinstance(v, str), None, label)
    fix("todo", lambda v: isinstance(v, list), [], "to-dos")
    for name, good in (("_competitors_revision", lambda v: type(v) is int), ("scored", lambda v: isinstance(v, dict)),
                       *((name, lambda v: isinstance(v, dict)) for name in WHO_NOTES)):
        if name in out and not good(out[name]):  # notes of the engine, which it makes again
            del out[name]
    if any(not isinstance(v, str) for v in (out.get("snapshots") or {}).values()):
        out["snapshots"] = {k: v if isinstance(v, str) else "" for k, v in out["snapshots"].items()}
        bad.append("date of an AI check")
    if (out.get("last_audit") or {}).get("date") is not None and not is_day(out["last_audit"]["date"]):
        out["last_audit"] = {}
        bad.append("last site check")
    brand = out.get("brand") or {}
    wrong = {k: [n for n in v if words(n)] if isinstance(v, list) else [] for k, v in brand.items()
             if k in ("competitors", "aliases") and (not isinstance(v, list) or any(not words(n) for n in v))}
    wrong.update({k: "" for k in ("name", "domain", "site") if not isinstance(brand.get(k), (str, type(None)))})
    if wrong:
        out["brand"] = {**brand, **wrong}
        bad.append("brand details")
    listed = out.get("todo") or []
    todo = [t if isinstance(t.get("status"), str) else {**t, "status": "open"} for t in listed
            if isinstance(t, dict) and words(t.get("step"))]
    if todo != listed:
        out["todo"] = todo
        if len(todo) != len(listed):
            bad.append(f"{len(listed) - len(todo)} of the to-dos")
    return out, bad


def panel(saved: Any) -> tuple[list[dict], list[str]]:
    if saved is None:
        return [], []
    if not isinstance(saved, list):
        return [], ["list of questions"]
    good, seen = [], set()
    for q in saved:
        if isinstance(q, dict) and words(q.get("prompt_id")) and words(q.get("prompt")) and q["prompt_id"] not in seen:
            seen.add(q["prompt_id"])
            good.append(q if isinstance(q.get("type"), str) else {**q, "type": ""})
    left = len(saved) - len(good)
    return good, [f"{left} question{'' if left == 1 else 's'}"] if left else []


VERDICTS, YES, NO = ("mentioned", "cited", "recommended"), ("1", "true", "yes"), ("0", "false", "no")


def counts(row: dict) -> bool:
    """Every number is made from these: an answer without them is no answer, and a guess would change the score."""
    return (all(str(row.get(name)).lower() in (*YES, *NO) for name in VERDICTS)
            and re.fullmatch(r"\d{1,9}", str(row.get("repeat"))) is not None)


def answer(row: Any, label: str) -> dict | None:
    """One saved answer of the round `label`, or None. A single field of a wrong kind is emptied, not the whole answer."""
    if not isinstance(row, dict) or not words(row.get("prompt_id")) or not words(row.get("platform")) or not counts(row):
        return None
    # `check` holds what the check itself said, from which an answer is scored again when the names change.
    wrong = {k: "" for k, v in row.items() if not isinstance(v, (*PLAIN, list)) and not (k == "check" and isinstance(v, dict))}
    wrong.update({name: int(row[name].lower() in YES) for name in VERDICTS if isinstance(row[name], str)})
    if row.get("snapshot") != label:
        wrong["snapshot"] = label  # the record's own name says which round this is
    if row.get("cited_urls") is not None and not isinstance(row["cited_urls"], list):
        wrong["cited_urls"] = []
    for name in ("date", "answered_at", "source_dataset_id", "answer_ref", "answer_record"):
        if row.get(name) is not None and not isinstance(row[name], str):
            wrong[name] = ""
    return {**row, **wrong} if wrong else row


def answers(saved: Any, label: str) -> tuple[list[dict], list[str]]:
    name = f"AI check {label}"
    if not isinstance(saved, list) or not saved:
        return [], [name]
    good = [row for raw in saved if (row := answer(raw, label))]
    if not good:
        return [], [name]
    left = len(saved) - len(good)
    return good, [f"{left} answer{'' if left == 1 else 's'} of the {name}"] if left else []


def unread(saved: Any, label: str) -> list:
    """The answers that `answers` leaves out. Whoever writes a round again puts them back: a page says nothing was deleted."""
    return [row for row in saved if answer(row, label) is None] if isinstance(saved, list) else []


def dated(saved: Any, key: str, name: str) -> tuple[dict | None, list[str]]:
    """A record that is kept per day. The day is also in its key, so a strange date inside does not lose the record."""
    day = key.rsplit(".", 1)[-1]
    if not isinstance(saved, dict) or not saved:
        return None, [f"{name} of {day}"]
    if is_day(saved.get("date")):
        return saved, []
    return ({**saved, "date": day}, []) if is_day(day) else (None, [f"{name} of {day}"])


def audit(saved: Any, key: str) -> tuple[dict | None, list[str]]:
    record, bad = dated(saved, key, "site check")
    if not record:
        return record, bad
    wrong = {}
    problems = record.get("problems")
    if problems is not None:
        good = [p for p in problems if isinstance(p, dict)] if isinstance(problems, list) else []
        good = [p if words(p.get("check")) and isinstance(p.get("detail") or "", str) and isinstance(p.get("example_urls") or [], list)
                and isinstance(p.get("names") or [], list)
                else {**p, "check": p["check"] if words(p.get("check")) else "Site finding",
                      "detail": p["detail"] if isinstance(p.get("detail"), str) else "",
                      "example_urls": p["example_urls"] if isinstance(p.get("example_urls"), list) else [],
                      "names": p["names"] if isinstance(p.get("names"), list) else []} for p in good]
        if good != problems:
            wrong["problems"] = good
    for name, kind, instead in (("subscores", dict, {}), ("counts", dict, {}), ("passed", list, []), ("notes", list, []), ("status", str, "ok")):
        if record.get(name) is not None and not isinstance(record[name], kind):
            wrong[name] = instead
    if isinstance(record.get("passed"), list) and any(not isinstance(v, str) for v in record["passed"]):
        wrong["passed"] = [v for v in record["passed"] if isinstance(v, str)]
    for name, most in (("health_score", 100), ("pages_checked", 10**7), ("score_version", 10**3)):
        value = record.get(name)
        if value is not None and (isinstance(value, bool) or not isinstance(value, (int, float)) or not 0 <= value <= most):
            wrong[name] = None
    return {**record, **wrong} if wrong else record, [f"part of the site check of {record['date']}"] if wrong else []


def changes(saved: Any) -> tuple[list[dict], list[str]]:
    """The logged changes ('experiments')."""
    if not saved:
        return [], []
    if not isinstance(saved, list):
        return [], ["logged changes"]
    def plain(name: str, value: Any) -> bool:
        return isinstance(value, PLAIN) or (name == "by" and isinstance(value, dict))  # who logged it, kept as saved

    good = [{k: v if plain(k, v) else "" for k, v in e.items()} if any(not plain(k, v) for k, v in e.items())
            else e for e in saved if isinstance(e, dict) and words(e.get("action"))]
    left = len(saved) - len(good)
    return good, [f"{left} logged change{'' if left == 1 else 's'}"] if left else []


def attempt(bad: list[str], name: str, make: Callable, *args, instead: Any = None) -> Any:
    """One part of a page made from records already in hand. `make` never reads storage, so a failure is the record's."""
    try:
        return make(*args)
    except SHAPE_ERRORS:
        bad.append(name)
        return instead


def left_out_line(bad: list[str]) -> str:
    return "Could not be read and is left out here: " + ", ".join(bad) + ". Nothing was deleted."


def check_new(runs: Any = None, panel: Any = None, experiments: Any = None, brand: Any = None) -> None:
    """Dates and names on their way in, so that no list has to guess about them later. Wrong shapes as a whole are left to
    the save itself, which names them."""
    def rows(value):
        return [(n, row) for n, row in enumerate(value, 1) if isinstance(row, dict)] if isinstance(value, list) else []

    for n, row in rows(runs):
        if row.get("date") and not is_day(row["date"]):
            raise ValueError(f"Run {n} has a date nobody can read. Write it as YYYY-MM-DD, for example 2026-12-25, or leave it "
                             "out for today. Nothing was saved.")
    for n, row in rows(experiments):
        for name, label in (("date", "date"), ("recheck_after", "recheck date")):
            if row.get(name) and not is_day(row[name]):
                raise ValueError(f"Change {n} has a {label} nobody can read. Write it as YYYY-MM-DD, for example 2026-12-25. "
                                 "Nothing was saved.")
    for n, row in rows(panel):
        if row.get("prompt") and not words(row["prompt"]):
            raise ValueError(f"Question {n} has no words. Write the question a buyer would ask. Nothing was saved.")
    name = brand.get("name") if isinstance(brand, dict) else None
    if name and not words(name):
        raise ValueError("The brand name has no words. Send it as plain text, for example 'Acme'. Nothing was saved.")
