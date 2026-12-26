"""Scores saved AI answers again when the brand's names, or the way answers are read, change. No new check is run.

Only answers Citebase imported itself and kept the wording of are read again. A verdict a person recorded is never
changed. Each row keeps what the check first said under `check`, so correcting a name twice never adds up mistakes.
"""
from __future__ import annotations

import asyncio

import fact_checks
import saved_records
import storage as stg
import wording  # puts scripts/ on the path
import brand_scope
import insights
from citation_loop import METRIC_VERSION, no_answer, run_version

RULE = 3  # raise when wording.read changes, so older rounds are read the same way before a new one is compared
MAX_CHANGES = 20
FIELDS = ("mentioned", "recommended", "sentiment")
STORED = (*FIELDS, "unjudged", "no_answer", "cited", "check", "place", "competitors", "metric_version", "in_full", "by_words")


def signature(brand: dict | None) -> dict:
    """What the saved scores were made with. Kept in the project's record as `scored`."""
    others = brand_scope.other_domains(brand)  # links to an old address count too, so older rounds are read again
    return {"rule": RULE, "names": sorted(wording.names(brand)), **({"domains": others} if others else {})}


def is_due(meta: dict, brand: dict | None) -> bool:
    return bool(meta.get("snapshots")) and meta.get("scored") != signature(brand)


def _by_citebase(row: dict) -> bool:
    """Imported by Citebase. Older rows only show it through the finished run they came from."""
    return bool(row.get("check") or row.get("source_dataset_id"))


def _again(row: dict, text: str, brand: dict, checked_as: list[str], counted: list[str]) -> tuple[dict, bool]:
    check = row.get("check") or {**{f: row.get(f) for f in FIELDS}, "names": checked_as}
    result = wording.verdict(check, check["names"], text, wording.is_cut(row, text), brand)
    was_cited = check.get("cited", row.get("cited"))
    scored = {"mentioned": int(result["mentioned"]), "recommended": int(result["recommended"]),
              "sentiment": result["sentiment"], "unjudged": int(result["unjudged"]), "cited": _cited(row, was_cited, brand, counted)}
    if result.get("in_full"):
        scored.update({"in_full": 1}, **({} if result["by_words"] is None else {"by_words": result["by_words"]}))
    row = {k: v for k, v in row.items() if k not in ("in_full", "by_words")}
    if scored["cited"] != (row.get("cited") or 0):
        check = {**check, "cited": was_cited}
    # The first version counted every friendly mention as a yes. One that cannot be read again is not made comparable.
    current = result["read"] or not result["recommended"] or run_version(row) >= 2
    row = {**row, **({"metric_version": METRIC_VERSION} if current else {}), "place": wording.place(text, insights.named_rivals(row.get("competitors")), brand)}
    if row["place"] is None:
        row = {k: v for k, v in row.items() if k != "place"}
    if "check" not in row and set(checked_as) == set(wording.names(brand)) and all(
            (row.get(f) or 0) == (scored[f] or 0) for f in scored):
        return row, result["unread"]  # same names, same score: nothing to store
    return _tidy({**row, **scored, "check": check}), result["unread"]


def _cited(row: dict, was_cited, brand: dict, counted=()) -> int:
    """A link to a shared website (Etsy, Apify) is the brand's only when it leads to the brand's own page there."""
    links = row.get("cited_urls")
    own = any(brand_scope.is_own_link(link, brand) for link in links or [])
    if was_cited and links and brand_scope.own(brand)[1] != "":
        return int(own)
    others = brand_scope.other_domains(brand)
    if row.get("cited") and counted and set(counted) <= set(others):
        return 1  # every old address that counted still does, and a row does not keep all its links
    # A row keeps only its first plain links; `cited_domains` names more of the websites.
    hosts = [host.strip() for host in str(row.get("cited_domains") or "").split(";")] if others else []
    return int(bool(was_cited) or bool(others) and (own or any(h == o or h.endswith("." + o) for h in hosts for o in others)))


def _unread(row: dict) -> dict:
    """A row whose words are not saved. One a person judged, or a search without an AI answer, counts as it always did. A
    Google answer cannot be judged. Any other keeps its old score and its old version, so no page compares it with a new one."""
    if no_answer(row):
        return {**row, "metric_version": METRIC_VERSION, "no_answer": 1}
    if not _by_citebase(row):
        return {**row, "metric_version": METRIC_VERSION} if run_version(row) >= 2 else row
    if row.get("platform") in ("google-aio", "google-aimode") and not row.get("recommended"):
        return {**row, "metric_version": METRIC_VERSION, "unjudged": 1}
    return row


def _tidy(row: dict) -> dict:
    return row if row.get("unjudged") else {k: v for k, v in row.items() if k != "unjudged"}


def _id(row: dict) -> tuple:
    return row.get("answer_ref") or "", row.get("prompt_id"), row.get("platform"), row.get("repeat")


def _round(rows: list[dict], texts: dict, brand: dict, checked_as: list[str], counted: list[str]) -> tuple[list, list, int]:
    """(rows to store, [(before, after)] of those read again, how many could not be read) of one check."""
    after, pairs, unread = [], [], 0
    for row in rows:
        text = texts.get(row.get("answer_ref")) if _by_citebase(row) else None
        if not text:
            after.append(_unread(row))
            continue
        new, missing = _again(row, text, brand, checked_as, counted)
        unread += missing
        pairs.append((row, new))
        after.append(new)
    return after, pairs, unread


async def plan(be, slug: str, meta: dict, brand: dict) -> dict:
    """{rounds: {label: rows to store}, pairs: [(before, after)], unread}. Reads only; nothing is stored."""
    checked_as = (meta.get("scored") or {}).get("names") or sorted(wording.names(meta.get("brand")))
    counted = (meta.get("scored") or {}).get("domains") or []
    labels = sorted(meta.get("snapshots") or {})
    fetched = await asyncio.gather(*(be.get(stg.key(slug, "runs", label)) for label in labels))
    rounds, pairs, unread = {}, [], 0
    for label, rows in zip(labels, fetched):
        rows, _ = saved_records.answers(rows, label)
        ours = {ref: r for ref, r in fact_checks.text_answers(rows or []).items() if _by_citebase(r)}
        texts = await fact_checks.load_text(be, ours)
        # Reading the words of a full project takes a while, and other people's pages must not wait for it.
        after, read, missing = await asyncio.to_thread(_round, rows or [], texts, brand, checked_as, counted)
        unread += missing
        pairs += read
        if any(new != old for new, old in zip(after, rows or [])):
            rounds[label] = after
    return {"rounds": rounds, "pairs": pairs, "unread": unread}


def totals(planned: dict) -> dict:
    """Counts of saved answers before and after. All zero when no saved answer could be read again."""
    def count(field: str, side: int) -> int:
        return sum(bool(pair[side].get(field)) for pair in planned["pairs"])
    return {"answers": len(planned["pairs"]),
            "recommended_before": count("recommended", 0), "recommended_after": count("recommended", 1),
            "named_before": count("mentioned", 0), "named_after": count("mentioned", 1), "unread": planned["unread"]}


async def apply(be, slug: str, meta: dict, brand: dict) -> dict | None:
    """Stores the new scores round by round. Safe to repeat: every score starts from the row's own `check`."""
    planned = await plan(be, slug, meta, brand)
    for label, rows in planned["rounds"].items():
        # Read again right before writing: a scheduled check may have added answers to this round meanwhile.
        key = stg.key(slug, "runs", label)
        scored = {_id(row): {f: row[f] for f in STORED if f in row} for row in rows}

        def again(row):  # a mark the new reading took away goes too; an answer added meanwhile stays as it came
            new = scored.get(_id(row))
            return row if new is None else _tidy({**{k: v for k, v in row.items() if k not in STORED}, **new})

        raw = await be.get(key)
        current, _ = saved_records.answers(raw, label)
        await be.set(key, [*map(again, current),
                           *saved_records.unread(raw, label)])
    return totals(planned) if planned["pairs"] else None


async def preview(be, slug: str, meta: dict, brand: dict, panel: list[dict]) -> dict:
    """What correcting the names would change, with the answers it changes. Nothing is stored."""
    planned = await plan(be, slug, meta, brand)
    questions = {q["prompt_id"]: q["prompt"] for q in panel}
    changed = [(b, a) for b, a in planned["pairs"]
               if wording.counted_as(b) != wording.counted_as(a) and b["prompt_id"] in questions]
    return {"project": slug, **totals(planned), "changed": len(changed),
            "changes": [{"question": questions[b["prompt_id"]], "engine": b["platform"], "before": wording.counted_as(b),
                         "after": wording.counted_as(a)} for b, a in changed[:MAX_CHANGES]]}
