"""Everything one project has saved, page by page, for the dashboard's full download.

It copies the records themselves instead of a chosen list, so a new kind of record is included without a change here.
Left out on purpose: app sign-ins (kept outside the project's records), public page copies, which hold nothing of
their own, and old versions of a record.

The dashboard asks for `pieces`: a record too large for one answer then comes as slices of its JSON text. Without it such
a record is only named, as before. work_restore.py reads the finished file back into a new project.
"""
from __future__ import annotations

import asyncio
import json
import re

import history
import storage
import work_actions
import work_outreach

OPERATIONS = {"project_export"}
PAGE_BYTES = 1_500_000  # the dashboard's relay carries at most 4 MB per answer
MAX_RECORD = 3_000_000  # a larger single record is named in the file instead of failing the whole download
PIECE = 1_000_000  # characters of one slice: plain ASCII, so at most twice as many bytes inside the answer
PAGE_RECORDS = 64  # keeps one answer quick, whatever the sizes
BATCH = 8
CURSOR = re.compile(r"^(saved|private):(?!p\.)([A-Za-z0-9!_.'()-]{1,250})(?:#([1-9]\d{0,2}))?$")
SKIPPED = ("report.", "report-stopped.", "restoring")
PROSPECT = re.compile(r"prospect\.[a-f0-9]{64}")
BLOCKED = "do-not-contact"  # made here: that list belongs to the account, and the file has to carry it for its own contacts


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
    return [("private", name, stem) for name, stem in sorted(named.items()) if not name.startswith(SKIPPED)]


def block_keys(address):
    """Where a wish not to be contacted can stand for this address: (key, domain or ''), as work_outreach.view reads it."""
    host = address.rsplit("@", 1)[-1].lower().split(".")
    parents = [".".join(host[i:]) for i in range(len(host) - 1)]
    return [("suppressed." + work_outreach.prospect_id(address), ""), *((work_outreach.domain_block_key(d), d) for d in parents)]


async def blocked(private, read, units):
    """The contacts of this project that nobody may write to: {email, reason, date} and, for a whole website, its domain."""
    listed = set(await private.keys("suppressed.")) if private is not None else set()
    if not listed:
        return []
    found = []
    stems = [stem for _, name, stem in units if PROSPECT.fullmatch(name)]
    for start in range(0, len(stems), BATCH):
        for row in await asyncio.gather(*(read("private", stem) for stem in stems[start:start + BATCH])):
            address = row.get("email") if isinstance(row, dict) else None
            for key, domain in block_keys(address) if isinstance(address, str) else ():
                note = await private.get(key) if key in listed else None
                if note:
                    note = note if isinstance(note, dict) else {}  # damaged, and still a wish not to be contacted
                    found.append({"email": row["email"], "reason": note.get("reason") or "", "date": note.get("date") or "",
                                  **({"domain": domain} if domain else {})})
    return found


def slices(value):
    text = json.dumps(value, default=str)
    return [text[start:start + PIECE] for start in range(0, len(text), PIECE)]


def size(value):
    return len(json.dumps(value, default=str))


async def export(be, slug, data):
    work_actions.valid_keys(data, ("cursor", "pieces"))
    after, pieces = data.get("cursor"), data.get("pieces") is True
    if after is not None and (not isinstance(after, str) or not CURSOR.match(after)):
        raise ValueError("Start the download again: this page marker is not valid.")
    own, base = storage.key(slug, ""), work_actions.prefix(be, slug)
    private = await (be.existing_private_store() if hasattr(be, "existing_private_store") else be.private_store())
    everything = units = await saved_units(be, own) + await private_units(private, own, base)
    given = 0  # slices of the first record that came with earlier answers
    if after is not None:
        area, name, slice_ = CURSOR.match(after).groups()
        given = int(slice_ or 0)
        units = [u for u in units if (u[0] == "private", u[1]) > (area == "private", name) or (given and u[:2] == (area, name))]
    versions = await work_actions.RevisionStore.open(be, private, "project-export") if private is not None else None

    async def read(area, stem):
        if area == "saved":
            value = await be.get(own + stem)
            # Rivals chosen in the setup live in a record beside the main one. The file says who they are now.
            return await history.with_setup_competitors(be, slug, value) if stem == "meta" and isinstance(value, dict) else value
        value = await versions.get(own + stem)
        return value if value is not None else await private.get(own + stem)

    async def closing():
        people = await blocked(private, read, everything)
        return {BLOCKED: people} if people else {}

    records, too_large, used, done = {}, [], 0, None
    for start in range(0, min(len(units), PAGE_RECORDS), BATCH):
        batch = units[start:min(start + BATCH, PAGE_RECORDS)]
        for (area, name, _), value in zip(batch, await asyncio.gather(*(read(a, stem) for a, _, stem in batch))):
            value = work_actions.visible(value) if isinstance(value, dict) else value
            weight = 0 if value is None else size(value)
            if records and used + weight > PAGE_BYTES and weight <= MAX_RECORD:
                return {"project": slug, "records": records, "too_large": too_large, "next": done}
            if weight > MAX_RECORD and pieces:
                if records:
                    return {"project": slug, "records": records, "too_large": too_large, "next": done}
                text = slices(value)
                if given >= len(text):
                    raise ValueError("Start the download again: this page marker is not valid.")
                piece, last = {"name": name, "number": given + 1, "of": len(text), "text": text[given]}, given + 1 == len(text)
                if last and units[-1][:2] == (area, name):
                    return {"project": slug, "records": await closing(), "too_large": too_large, "piece": piece, "next": None}
                return {"project": slug, "records": {}, "too_large": too_large, "piece": piece,
                        "next": f"{area}:{name}" + ("" if last else f"#{given + 1}")}
            if weight > MAX_RECORD:
                too_large.append(name)
            elif value is not None:
                records[name] = value
                used += weight
            done = f"{area}:{name}"
    if len(units) > PAGE_RECORDS:
        return {"project": slug, "records": records, "too_large": too_large, "next": done}
    return {"project": slug, "records": {**records, **await closing()}, "too_large": too_large, "next": None}


async def execute(project, operation, data):
    if operation not in OPERATIONS:
        raise ValueError("Unknown export operation.")
    slug = storage.clean_slug(project)
    be = await storage.get_backend()
    if await be.get(storage.key(slug, "meta")) is None:
        raise ValueError("Choose an existing project.")
    return await export(be, slug, data)
