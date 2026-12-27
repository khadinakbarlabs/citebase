"""How many to-dos of a project are open: one number for the project card, the Inbox, Home and the To-do page.

The rule is the one of the dashboard (site/app/jobs.js): not done, not dismissed, and not seen live on the page yet. To-dos
are private records of their own, so counting them for sixty projects would read every one of them. The count is therefore
kept in the project's own record when a to-do is saved, and that record is read for the list of projects anyway.

Older to-dos stand in the project's record itself and an assistant can still change them there. They are counted from that
list; `older` says which of them have a record of their own by now, as which state, and whether that record is open."""
from __future__ import annotations

from functools import partial
import hashlib
import logging

import storage

log = logging.getLogger("citebase")
FIELD = "_todos"  # {"open": 3, "older": {"<step>": ["open", False]}}
OPEN = frozenset({"open", "in_progress", "approved"})
AT_ONCE = 4  # projects read for their to-dos at the same moment


def is_open(row) -> bool:
    return (row.get("status") or "open") in OPEN and (row.get("recheck") or {}).get("status") != "verified"


def _step(text) -> str:
    return hashlib.sha256(str(text).lower().encode()).hexdigest()[:16]


def of(records) -> dict:
    """The count to keep, from every to-do of a project. One that only stands in the project's record is not in it: it carries
    no mark of a save. An older to-do put away as it was has one, at revision 0."""
    saved = [row for row in records if row.get("revision") or "_mutation" in row]
    older = {_step(row["legacy_step"]): [row.get("_legacy_status"), is_open(row)] for row in saved if row.get("legacy_step")}
    return {"open": sum(is_open(row) for row in saved if not row.get("legacy_step")), **({"older": older} if older else {})}


def usable(count) -> bool:
    return (isinstance(count, dict) and type(count.get("open")) is int and isinstance(count.get("older", {}), dict)
            and all(isinstance(v, list) and len(v) == 2 for v in count.get("older", {}).values()))


def total(count, todo) -> int:
    """Open to-dos now: the kept count, and the project's own list as it is today."""
    older, number = dict(count.get("older") or {}), count["open"]
    for row in todo or []:
        was = older.pop(_step(row.get("step")), None)
        number += bool(was[1]) if was and was[0] in (None, row.get("status")) else row.get("status") in OPEN
    return number + sum(bool(is_it) for _, is_it in older.values())


async def keep(be, slug, meta, records) -> None:
    """Write the count down when it moved, also a first 0: a project without one has its to-dos looked up on every list. `meta`: the project's record as it is saved, read under the project's turn."""
    count = of(records)
    if meta.get(FIELD) != count:
        await be.set(storage.key(slug, "meta"), {**meta, FIELD: count})


async def after_save(be, slug, store, key) -> None:
    """The to-do is saved whatever happens here: a count that could not be kept is put right the next time. The project's
    record is read afresh: looking at a published page takes a while, and something else can have been saved meanwhile."""
    from work_actions import legacy_actions, listed
    import saved_records
    try:
        meta = await be.get(storage.key(slug, "meta"))
        records, _, _ = await listed(store, key, legacy_actions(saved_records.meta(meta, slug)[0], key))
        await keep(be, slug, meta, list(records.values()))
    except Exception as fault:
        log.warning("The number of open to-dos could not be kept: %s", type(fault).__name__)


async def counted(be, metas: dict) -> dict:
    """{project: open to-dos}. A project without a kept count was saved by an older engine or has no to-dos: the names of
    all to-dos are listed once, and only those of such a project are read. None: they could not be read just now."""
    found = {slug: total(meta[FIELD], meta.get("todo")) for slug, meta in metas.items() if usable(meta.get(FIELD))}
    rest = {slug: meta for slug, meta in metas.items() if slug not in found}
    if not rest:
        return found
    plain = {slug: total({"open": 0}, meta.get("todo")) for slug, meta in rest.items()}
    if not hasattr(be, "existing_private_store"):  # a run of the Actor on its own store
        return {**found, **plain}
    from kept_records import pooled
    from work_waiting import Gated
    import work_actions
    try:
        private = await (be.existing_private_store() if getattr(be, "read_only", True) else be.private_store())
        names = await private.keys("") if private is not None else []
    except Exception as fault:
        log.warning("The open to-dos could not be counted: %s", type(fault).__name__)
        return {**found, **dict.fromkeys(rest)}
    places = {slug: work_actions.prefix(be, slug) + ".action" for slug in rest}
    there = {name.split(".action.", 1)[0] + ".action" for name in names if ".action." in name}
    having = [slug for slug in rest if places[slug] in there]
    if not having:
        return {**found, **plain}
    store = await work_actions.RevisionStore.open(be, Gated(private, sorted(names)), "read")

    async def one(slug):
        try:
            records, _, _ = await work_actions.listed(store, places[slug], work_actions.legacy_actions(rest[slug], places[slug]))
            return total(of(records.values()), rest[slug].get("todo"))
        except Exception as fault:
            log.warning("The open to-dos of a project could not be counted: %s", type(fault).__name__)
            return None
    return {**found, **plain, **dict(zip(having, await pooled([partial(one, slug) for slug in having], AT_ONCE)))}
