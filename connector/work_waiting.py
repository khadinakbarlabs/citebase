"""What waits for the person in every saved project at once: emails to approve or send, and fixes to approve or publish.

The Inbox shows all projects together. Asked project by project it took hundreds of requests, so it stopped after forty
projects and emails in the others were never shown. Here the names of all records are listed once, and only what can be
waiting is read: contacts with a draft, and to-dos. The rules are those of outreach_queue and actions_list.
"""
from __future__ import annotations

import asyncio
import copy
from functools import partial
import logging

import history
from kept_records import pooled
import saved_records
import send_log
import storage
import work_actions
import work_offpage
import work_outreach as outreach
import work_research

log = logging.getLogger("citebase")
AT_ONCE = 8  # projects; what they read together is bounded by Gated
UNDER_WAY = ("approved", "open", "in_progress")
SHOWN = 200  # letters of a new title or description, enough to see that there is one


class Gated(send_log.Listed):
    """A store whose names were listed once, read a bounded number of records at a time by all projects together."""

    def __init__(self, store, names, prefixes=("",)):
        super().__init__(store, names, prefixes)
        self._gate = asyncio.Semaphore(work_actions.WIDE)

    async def get(self, name):
        if name not in self._there:
            return None
        async with self._gate:
            return await self._store.get(name)


async def emails(store, base, today):
    """(to approve, to send). Only a contact with a draft can be one of them."""
    prefix, found = base + ".prospect.", {"to_approve": [], "to_send": []}
    drafted = {name[len(prefix):].split(".", 1)[0] for name in await store.private.keys(prefix) if ".draft" in name[len(prefix):]}

    async def one(ident):
        row = await store.read(prefix + ident)
        return await outreach.view(store, base, row) if outreach.readable(row) else None
    for row in await pooled([partial(one, ident) for ident in sorted(drafted)], work_actions.WIDE):
        place = row and work_offpage.bucket(row, today)
        if place in found:
            found[place].append({"prospectId": row["id"], "email": row["email"], "sourceUrl": row.get("sourceUrl"),
                                 "subject": row["draft"].get("subject"), "updated": row["draft"].get("updated")})
    return found


async def fixes(store, key, meta):
    """The to-dos with a new title or description that somebody has to approve or publish."""
    records, _, _ = await work_actions.listed(store.revisions, key, work_actions.legacy_actions(meta, key))
    return [{"id": ident, "title": row["title"], "status": row["status"], "page_url": row.get("page_url") or "",
             "after_title": (row.get("after_title") or "")[:SHOWN], "after_description": (row.get("after_description") or "")[:SHOWN],
             "owner": row.get("owner") or "", "updated_at": row.get("updated_at") or ""}
            for ident, row in records.items()
            if row["status"] in UNDER_WAY and (row.get("after_title") or row.get("after_description"))]


async def google_report(public, slug, meta):
    """Is there a saved Search Console report for this website? The same reading as research_get."""
    brand = meta.get("brand") or {}
    report = await work_research.first_party_signal(public, slug, brand.get("site") or brand.get("domain"), "gsc")
    return bool(report and (report["provenance"] == "google_sync" or report.get("rows") or report.get("daily")
                            or report.get("clicks") is not None))


async def one_project(be, public, store, slug, today):
    meta, _ = saved_records.meta(await public.get(storage.key(slug, "meta")), slug)
    base = work_actions.prefix(be, slug)
    waiting, actions, google = await asyncio.gather(
        emails(store, base, today), fixes(store, base + ".action", meta), google_report(public, slug, meta))
    return {"project": slug, **waiting, "actions": actions, "google_report": google}


async def execute(project, operation, data):
    if operation != "waiting_counts":
        raise ValueError("Unknown project work operation.")
    work_actions.valid_keys(data, ())
    be = await storage.get_backend()
    if await be.get(storage.key(storage.clean_slug(project), "meta")) is None:
        raise ValueError("Choose an existing project.")
    records = await outreach.Records.open(be, operation, data)
    public, private = (Gated(kept, sorted(names)) for kept, names in zip(
        (be, records.private), await asyncio.gather(be.keys(storage.KEY_PREFIX), records.private.keys(""))))
    revisions = copy.copy(records.revisions)
    revisions.store = private
    store, today = outreach.Records(private, revisions), outreach.today_utc()

    async def careful(slug):
        try:
            return await one_project(be, public, store, slug, today)
        except Exception as fault:  # one project that cannot be read never hides the others; the page names it
            log.warning("waiting_counts: a project could not be read (%s)", type(fault).__name__)
            return slug
    found = await pooled([partial(careful, slug) for slug in history.project_names(public._names)], AT_ONCE)
    return {"projects": [row for row in found if isinstance(row, dict)], "failed": [row for row in found if isinstance(row, str)],
            "next": "These wait for a clear yes from the user. Nothing here was approved, sent or published."}
