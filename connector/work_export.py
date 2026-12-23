"""Everything one project has saved, page by page, for the dashboard's full download.

It copies the records themselves instead of a chosen list, so a new kind of record is included without a change here.
Left out on purpose: app sign-ins (kept outside the project's records), public page copies, which hold nothing of
their own, and old versions of a record.
"""
from __future__ import annotations

import asyncio
import json
import re

import storage
import work_actions

OPERATIONS = {"project_export"}
PAGE_BYTES = 1_500_000  # the dashboard's relay carries at most 4 MB per answer
MAX_RECORD = 3_000_000  # a larger single record is named in the file instead of failing the whole download
PAGE_RECORDS = 64  # keeps one answer quick, whatever the sizes
BATCH = 8
CURSOR = re.compile(r"^(saved|private):(?!p\.)([A-Za-z0-9!_.'()-]{1,250})$")
SKIPPED = ("report.", "report-stopped.")


async def saved_units(be, own):
    names = [k[len(own):] for k in await be.keys(own)]
    return [("saved", name, name) for name in sorted(names) if not name.startswith(SKIPPED)]


async def private_units(private, own, base):
    """One entry per record: versions of the same record are one, and so is a plain record from before versions."""
    if private is None:
        return []
    stems = {k.rpartition(".v.")[0] or k for k in await private.keys(own)}
    # 'work.<store>.' is this store's own folder name; it says nothing to a reader.
    named = {(k[len(base) + 1:] if k.startswith(base + ".") else k[len(own):]): k[len(own):] for k in stems}
    return [("private", name, stem) for name, stem in sorted(named.items())]


def size(value):
    return len(json.dumps(value, default=str))


async def export(be, slug, data):
    work_actions.valid_keys(data, ("cursor",))
    after = data.get("cursor")
    if after is not None and (not isinstance(after, str) or not CURSOR.match(after)):
        raise ValueError("Start the download again: this page marker is not valid.")
    own, base = storage.key(slug, ""), work_actions.prefix(be, slug)
    private = await (be.existing_private_store() if hasattr(be, "existing_private_store") else be.private_store())
    units = await saved_units(be, own) + await private_units(private, own, base)
    if after is not None:
        area, name = CURSOR.match(after).groups()
        units = [u for u in units if (u[0] == "private", u[1]) > (area == "private", name)]
    versions = await work_actions.RevisionStore.open(be, private, "project-export") if private is not None else None

    async def read(area, stem):
        if area == "saved":
            return await be.get(own + stem)
        value = await versions.get(own + stem)
        return value if value is not None else await private.get(own + stem)

    records, too_large, used, done = {}, [], 0, None
    for start in range(0, min(len(units), PAGE_RECORDS), BATCH):
        batch = units[start:min(start + BATCH, PAGE_RECORDS)]
        for (area, name, _), value in zip(batch, await asyncio.gather(*(read(a, stem) for a, _, stem in batch))):
            value = work_actions.visible(value) if isinstance(value, dict) else value
            weight = 0 if value is None else size(value)
            if records and used + weight > PAGE_BYTES and weight <= MAX_RECORD:
                return {"project": slug, "records": records, "too_large": too_large, "next": done}
            if weight > MAX_RECORD:
                too_large.append(name)
            elif value is not None:
                records[name] = value
                used += weight
            done = f"{area}:{name}"
    return {"project": slug, "records": records, "too_large": too_large, "next": done if len(units) > PAGE_RECORDS else None}


async def execute(project, operation, data):
    if operation not in OPERATIONS:
        raise ValueError("Unknown export operation.")
    slug = storage.clean_slug(project)
    be = await storage.get_backend()
    if await be.get(storage.key(slug, "meta")) is None:
        raise ValueError("Choose an existing project.")
    return await export(be, slug, data)
