"""Accounts with two stores of one kind: bring them together, once.

Until 0.5.16 the first store was made with the person's sign-in. Apify refused it to the engine, so the engine opened a
second, empty store on the next visit, and what had been saved first was out of sight. The second store is the one in
use. This copies into it what only the first one holds, with the person's own access. The first store stays as it was.

Never copied: saved app connections (each is sealed for its own store), the note about which queue a store uses, and
public report pages (their links belong to the first store).
"""
from __future__ import annotations

import asyncio
import logging
import re
import time

import storage

log = logging.getLogger("citebase")
JOINED = "citebase-joined."  # + the id of the first store. Kept in the store in use, so the copy happens once.
WAIT = 3  # seconds for a project that is just being saved: the page that asked goes on, and the copy is tried again
RETRY_AFTER = 30  # seconds before a copy that failed is tried again, so that a page of many requests tries once
BATCH = 12  # the same bound the private reads use, so Apify is never sent a burst
VERSION = re.compile(r"^(.+\.v\.\d{12})\.([a-f0-9]{32})$")
_finished: set[str] = set()  # ids of stores in use that are known to hold everything
_wait_until: dict[str, float] = {}


async def in_batches(items, run) -> list:
    done = []
    for start in range(0, len(items), BATCH):
        done += await asyncio.gather(*(run(item) for item in items[start:start + BATCH]))
    return done


def together(used, name: str) -> bool:
    """Is everything in the store in use? Always so when it is the first one called `name`."""
    return used.store_name == name or used.project_store_id in _finished


async def join(used, name: str, copy) -> None:
    """Bring the first store called `name` into the store in use. A failure is noted and never stops the request."""
    import history
    ident = used.project_store_id
    if used.selection.batch or together(used, name):
        return
    async with history.lock_for("store " + ident):
        if ident in _finished or time.monotonic() < _wait_until.get(ident, 0):
            return
        try:
            first = next((s for s in await used.every_store(name) if s.store_name == name), None)
            if first is not None and await used.get(JOINED + first.project_store_id) is None:
                count = await copy(first, used)
                await used.set(JOINED + first.project_store_id, {"on": history.today(), "records": count})
            _finished.add(ident)
        except Exception as error:
            _wait_until[ident] = time.monotonic() + RETRY_AFTER
            log.warning("Two stores of one account could not be joined yet: %s", type(error).__name__)


async def _copy(first, used, keys) -> int:
    async def one(key):
        value = await first.get(key)
        if value is not None:
            await used.set(key, value)
        return value is not None
    return sum(await in_batches(keys, one))


async def projects(first, used) -> int:
    """Projects that only the first store has, each complete. A project that was made again keeps its newer records."""
    import history
    theirs, ours = await first.keys(storage.KEY_PREFIX), set(await used.keys(storage.KEY_PREFIX))
    copied = 0
    for slug in sorted({key.split(".")[1] for key in theirs}):
        meta, panel = storage.key(slug, "meta"), storage.key(slug, "panel")
        if panel in theirs and not await used.get(panel) if meta in ours else meta in theirs:
            async with history.alone(used, slug, WAIT):  # another process may be doing the same, or saving or deleting this project
                copied += await _project(first, used, slug)
    return copied


async def _project(first, used, slug) -> int:
    own, meta, panel = (storage.key(slug, part) for part in ("", "meta", "panel"))
    theirs, ours = await first.keys(own), set(await used.keys(own))
    if meta in ours:
        if panel in theirs and not await used.get(panel):  # the second save did not carry the questions
            return await _copy(first, used, [panel])
    elif meta in theirs:
        page = storage.key(slug, "report") + "."
        copied = await _copy(first, used, [key for key in theirs if key not in ours and key != meta and not key.startswith(page)])
        return copied + await _copy(first, used, [meta])  # last: a project shows up only when it is whole
    return 0


def private_records(project_store):
    """The copy for private records. Only what belongs to a saved project comes along, and of a record with versions only
    the one its receipt names. What a person asked of the whole account (never write again, or a reply to read first) always does."""
    async def copy(first, used) -> int:
        import work_actions
        ours = set(await used.keys())
        missing = [key for key in await first.keys() if key not in ours]
        if not missing:
            return 0
        queue = await project_store.revision_queue(work_actions.REVISION_QUEUE)
        receipts = work_actions.RevisionStore(used, queue, "join")
        slugs = {key.split(".")[1] for key in missing if key.startswith(storage.KEY_PREFIX)}
        metas = {slug: await project_store.get(storage.key(slug, "meta")) for slug in sorted(slugs)}
        changed = first.changed_on

        async def belongs(key) -> bool:
            if key.startswith(("suppressed.", "hold.")):
                return True
            slug = key.split(".")[1] if key.startswith(storage.KEY_PREFIX) else ""
            meta = metas.get(slug)
            # Nothing was written to the first store since before this project began: it held an earlier, deleted one.
            if not meta or (changed and str(meta.get("created") or "") > changed):
                return False
            if ".work." in key and not key.startswith(work_actions.prefix(project_store, slug) + "."):
                return False
            version = VERSION.match(key)
            if version:
                return queue is not None and await receipts.winner(work_actions.tag(version[1])) == version[2]
            return True

        wanted = await in_batches(missing, belongs)
        return await _copy(first, used, [key for key, yes in zip(missing, wanted) if yes])
    return copy
