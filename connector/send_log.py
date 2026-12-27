"""Who was emailed, and how many emails went out today, counted over every project of the account.

One mailbox and one do-not-contact list serve all projects, so the daily limit does too: ten projects are not ten times
the limit, and one person never hears from two projects without a clear yes. The log holds no addresses. It names a
contact by the same hash as the contact's own record.

Emails that are only in their project's own list for that day count too: those of a version before this log existed, and
those of a project that was put back from another account.
"""
from __future__ import annotations

import asyncio
import bisect
import copy
import datetime as dt
import re

import storage
from kept_records import pooled
import work_actions

LOG = "account.sent-day."
SETTINGS = "account.sending"
SHARED = ("dailyCap", "ramp")  # how fast one mailbox may send. Who says yes, and how often to follow up, stays per project.
KEEP_DAYS = 30
TRIES = 6  # other projects can be sending at the same moment
WIDE = work_actions.WIDE
DAY = re.compile(r"\.sent-day\.(\d{4}-\d{2}-\d{2})(?:\.v\.|$)")
COUNT_LOST = "Citebase cannot read how many emails went out today, so it sends no more today. Send the rest tomorrow."
CROWDED = "Several projects are sending at this moment. Nothing was sent. Try again in a minute."


class Listed:
    """The private store with its list of names read once. Asking Apify for that list again for each record is slow."""

    def __init__(self, store, names, prefixes=("",)):
        self._store, self._names, self._prefixes = store, names, tuple(prefixes)
        self._there = frozenset(names)

    async def keys(self, prefix=""):
        start = bisect.bisect_left(self._names, prefix)
        end = start
        while end < len(self._names) and self._names[end].startswith(prefix):
            end += 1
        return self._names[start:end]

    async def get(self, name):
        if name.startswith(self._prefixes) and name not in self._there:
            return None  # the list says that there is none
        return await self._store.get(name)

    def __getattr__(self, name):
        return getattr(self._store, name)


async def listed(store, *prefixes):
    """The same records, for reading many of them: names under these prefixes saved after this moment are not seen."""
    prefixes = prefixes or ("",)
    found = await asyncio.gather(*(store.private.keys(prefix) for prefix in prefixes))
    private = Listed(store.private, sorted({name for names in found for name in names}), prefixes)
    revisions = copy.copy(store.revisions)
    revisions.store = private
    return type(store)(private, revisions)


async def together(jobs):
    """Many small reads, a few at a time."""
    return await pooled(jobs, WIDE)


def project_of(name):
    """Whose record this is, from its key 'p.<project>.work…'. Project names hold no dots."""
    return name[len(storage.KEY_PREFIX):].split(".", 1)[0] if name.startswith(storage.KEY_PREFIX) else None


def stem(name):
    return name.split(".v.", 1)[0]


class Account:
    """What the account sent lately. Read it with `look`; `add` and `take_back` change it."""

    def __init__(self, store, names, days, settings, first):
        self.store, self.names, self.days, self.settings, self.first = store, names, days, settings, first

    @classmethod
    async def look(cls, store, today, back=0):
        """`back`: how many days before today are needed as well."""
        everything = await listed(store)
        names = [name for name in everything.private._names if ".restoring" not in name]  # a backup that is still being put back
        since = (today - dt.timedelta(days=back)).isoformat()
        found = {}
        for name in names:
            match = DAY.search(name)
            if match:
                found.setdefault(match.group(1), set()).add(stem(name))
        wanted = [(day, key) for day in sorted(found) if day >= since for key in sorted(found[day])]
        records = await together([lambda key=key: everything.read(key) for _, key in wanted])
        sends = [(day, key.startswith(LOG), key, send) for (day, key), record in zip(wanted, records)
                 for send in (record or {}).get("sends", [])]
        shared = {send.get("claimId") for _, own, _, send in sends if own}
        days = {}
        for day, own, key, send in sends:
            if own or not send.get("claimId") or send["claimId"] not in shared:
                days.setdefault(day, []).append({**send, "project": send.get("project") if own else project_of(key), "_shared": own})
        settings = await everything.read(SETTINGS) or {}
        return cls(everything, names, days, settings, min(found, default=None))

    def used(self, day):
        return len(self.days.get(day.isoformat(), []))

    def sends_to(self, pid):
        """[(day, project)] of the emails handed over to this person."""
        return [(day, send.get("project")) for day, sends in self.days.items() for send in sends if send.get("prospectId") == pid]

    async def elsewhere(self, pid, project, today):
        """The latest contact with this person from another project in the last 30 days: {"project", "date"}, or None."""
        since = (today - dt.timedelta(days=KEEP_DAYS)).isoformat()
        found = [(day, other) for day, other in self.sends_to(pid) if other and other != project]
        tail = ".prospect." + pid
        keys = {stem(name) for name in self.names if tail in name and stem(name).endswith(tail)}
        others = [(project_of(key), key) for key in sorted(keys) if project_of(key) not in (None, project)]
        rows = await together([lambda key=key: self.store.read(key) for _, key in others])
        found += [(row["lastContact"], other) for (other, _), row in zip(others, rows)
                  if row and (row.get("lastContact") or "") >= since]
        return dict(zip(("date", "project"), max(found))) if found else None


async def change(store, key, edit):
    """Read, change and save one account record. Another project may save it at the same moment: then look again.
    `edit(record)` returns the new record, or None to leave it as it is."""
    for _ in range(TRIES):
        current = await store.read(key)
        updated = edit(work_actions.visible(current) if current else {})
        if updated is None:
            return current
        try:
            return await store.write(key, {"expected_revision": (current or {}).get("revision", 0)}, current, updated, lost=COUNT_LOST)
        except work_actions.Overtaken:
            continue
    raise ValueError(CROWDED)


async def add(store, day, send, check):
    """Count one email before it is released. `check(sends)` raises when somebody else was faster and there is no room left."""
    def edit(record):
        sends = record.get("sends", [])
        check(sends)
        return {**record, "sends": [*sends, send]}
    await change(store, LOG + day.isoformat(), edit)


async def take_back(store, base, claim, day):
    """The mail service said no before anything went out, so this one does not count."""
    def edit(record):
        sends = record.get("sends", [])
        kept = [s for s in sends if s.get("claimId") != claim]
        return {**record, "sends": kept} if len(kept) < len(sends) else None
    await change(store, LOG + day, edit)
    await change(store, f"{base}.sent-day.{day}", edit)


async def share_settings(store, settings):
    shared = {name: settings[name] for name in SHARED}
    await change(store, SETTINGS, lambda record: None if {n: record.get(n) for n in SHARED} == shared else {**record, **shared})
