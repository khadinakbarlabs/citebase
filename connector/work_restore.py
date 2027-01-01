"""Load a project from its backup file: the way back after a delete.

The page reads the file and sends it in parts, because one request holds two megabytes. Every part is checked by
backup_records.py and saved under its final name. The project's own record comes last, so until then no page, list or
check knows about the project, and a load that was cut off leaves nothing that anybody sees. The same file can go on
where it stopped. Otherwise what it left goes when the next load begins or when a project of that name is made.

A load only ever makes a new project. `restoring` marks one that is under way: whose file it is, which parts arrived and
when the last one did.
"""
from __future__ import annotations

import json

import backup_records as records
import brand_scope
import history
import storage
import who
import work_actions
import work_export
import work_offpage
import work_outreach
import work_project
import work_replies
from work_halves import in_batches

OPERATIONS = {"project_restore"}
MARK = "restoring"
MAX_PARTS, MAX_PART_RECORDS, MAX_PIECES, MAX_PIECE = 600, 64, 40, 600_000
NOT_A_BACKUP = "This file is not a Citebase project file, or it is damaged. Nothing was loaded."
EXISTS = "Project '{slug}' already exists. A backup never replaces a project. Load it under another name."
BUSY = "A backup is being loaded under this name right now. Wait until it is done, or try again in two minutes."
START_AGAIN = "This load stopped before it was done, and nothing was kept. Choose the file again."


def expect(ok, message=NOT_A_BACKUP):
    if not ok:
        raise ValueError(message)


class Load:
    """One load on its way into the project `slug`."""

    def __init__(self, be, private, slug, ident):
        self.be, self.private, self.slug, self.id = be, private, slug, ident
        self.own, self.base = storage.key(slug, ""), work_actions.prefix(be, slug)
        self.mark, self.held = self.own + MARK, self.own + MARK + "."

    async def meta(self):
        """The project's own record, or None while there is no project. A finished load of this same file is no conflict."""
        meta = await self.be.get(self.own + "meta")
        expect(meta is None or (meta.get("restored") or {}).get("id") == self.id, EXISTS.format(slug=self.slug))
        return meta

    async def marker(self):
        marker = await self.be.get(self.mark)
        expect(marker is not None and marker["id"] == self.id, START_AGAIN)
        return marker

    async def take_turn(self):
        """The same election a first save of a new project goes through, so only one of the two makes the project."""
        async def unfinished():
            return await self.be.get(self.own + "meta") is None
        receipts = await work_actions.RevisionStore.open(self.be, self.be, self.id)
        expect(await receipts.elect(self.base + ".create", self.id, unfinished) == self.id, work_actions.JUST_SAVED)

    async def tidy(self):
        await in_batches(await self.private.keys(self.held), self.private.delete)
        await self.be.delete(self.mark)


def old(marker) -> bool:
    """Is this the marker of a load that nobody goes on with?"""
    return marker is not None and not work_actions.just_now(marker.get("at"))


async def make_way(project):
    """Called before a new project is made in any other way: what an unfinished load left must not turn up in it."""
    slug = storage.clean_slug(project)
    be = await storage.get_backend()
    marker = await be.get(storage.key(slug, MARK))
    if marker is None or await be.get(storage.key(slug, "meta")) is not None:
        return
    expect(old(marker), BUSY)

    async def still():
        return old(await be.get(storage.key(slug, MARK)))
    await work_project.clear_leftovers(be, slug, still)
    await nothing_loads(be, slug)


async def nothing_loads(be, slug):
    """Refuses while a load under this name goes on: what it already brought would turn up in the new project."""
    marker = await be.get(storage.key(slug, MARK))
    expect(marker is None or old(marker) or await be.get(storage.key(slug, "meta")) is not None, BUSY)


async def clear_abandoned(load, keys):
    """Loads under other names that nobody went on with. They hold contacts, so they do not stay for good."""
    names, ending = set(history.project_names(keys)), "." + MARK
    for key in keys:
        other = key[len(storage.KEY_PREFIX):-len(ending)] if key.endswith(ending) else ""
        if not other or other == load.slug or "." in other:
            continue
        marker = await load.be.get(key)

        async def still(key=key):
            return old(await load.be.get(key))
        if old(marker):
            if other in names:  # it was finished, only the last answer got lost
                await Load(load.be, load.private, other, marker["id"]).tidy()
            else:
                await work_project.clear_leftovers(load.be, other, still)


async def begin(load, data):
    work_actions.valid_keys(data, ("step", "id", "parts", "name", "about"))
    be, slug, parts = load.be, load.slug, data.get("parts")
    expect(type(parts) is int and 1 <= parts <= MAX_PARTS)
    about = records.main_record(data.get("about"))
    expect(about is not None)
    name = work_project.clean_name(data.get("name"))
    if name != about["brand"].get("name") or data["about"].get("label"):
        about["label"] = name
    if await load.meta():
        return {"done": True}
    keys = await be.keys(storage.KEY_PREFIX)
    expect(len(history.project_names(keys)) < storage.MAX_PROJECTS,
           f"You already have {storage.MAX_PROJECTS} saved projects. Delete one you no longer need first.")
    marker = await be.get(load.mark)
    if not marker or marker["id"] != load.id or marker["parts"] != parts:
        expect(not (marker and marker["id"] != load.id and work_actions.just_now(marker.get("at"))), BUSY)
        await load.take_turn()
        if any(key.startswith(load.own) for key in keys) or await load.private.keys(load.own):
            async def still():
                now = await be.get(load.mark)
                return now is None or now["id"] == (marker or {}).get("id")
            await work_project.clear_leftovers(be, slug, still)  # what a delete, a first save or another load left here
            await load.take_turn()
        marker = {"id": load.id, "parts": parts, "received": [], "left_out": {}}
        await clear_abandoned(load, keys)
    async with history.alone(be, slug):
        expect(await be.get(load.own + "meta") is None, EXISTS.format(slug=slug))
        now = await be.get(load.mark)
        if now and now["id"] == load.id and now["parts"] == parts:
            marker = now  # another window with the same file: what it sent already is kept
        elif now is None:  # cleared or stopped while this one waited for its turn: every part has to come again
            marker = {**marker, "received": [], "left_out": {}}
        expect(not (now and now["id"] != load.id and not old(now)), BUSY)
        await be.set(load.mark, {**marker, "at": work_actions.now()})
        await load.private.set(load.held + "about", about)
    return {"done": False, "received": marker["received"]}


async def assembled(load, piece):
    """A record too large for one request, once its last slice is here: {name: value}. {} before that."""
    expect(isinstance(piece, dict) and set(piece) == {"name", "number", "of", "text"})
    name, number, of, text = (piece[field] for field in ("name", "number", "of", "text"))
    expect(isinstance(name, str) and isinstance(text, str) and 0 < len(text) <= MAX_PIECE and type(of) is int
           and type(number) is int and 1 <= number <= of <= MAX_PIECES)
    place = f"{load.held}piece.{work_actions.tag(name)}."
    await load.private.set(f"{place}{number}", {"text": text})
    found = await in_batches([f"{place}{n}" for n in range(1, of + 1)], load.private.get)
    if not all(found):
        return {}
    try:
        return {name: json.loads("".join(slice_["text"] for slice_ in found))}
    except (ValueError, RecursionError):
        return {name: None}  # refused below like any other damaged record


async def write(load, place, name, value):
    if place in ("shared", "private"):
        await (load.be if place == "shared" else load.private).set(load.own + name, value)
    elif place == "work":
        await load.private.set(f"{load.base}.{name}", value)
    else:
        versions = await work_actions.RevisionStore.open(load.be, load.private, load.id)
        await versions.set(f"{load.base}.{name}", value)
        if name == "business":  # the project's brand and settings show it already: see work_business.unfinished()
            await load.private.set(f"{load.base}.business.done", {"revision": value["revision"]})


async def part(load, data):
    work_actions.valid_keys(data, ("step", "id", "number", "records", "piece"))
    number = data.get("number")
    async with history.alone(load.be, load.slug):
        if await load.meta():
            return {"done": True}
        marker, about = await load.marker(), await load.private.get(load.held + "about")
        expect(about is not None, START_AGAIN)
        expect(type(number) is int and 1 <= number <= marker["parts"])
        sent = data.get("records") if data.get("piece") is None else await assembled(load, data["piece"])
        expect(isinstance(sent, dict) and len(sent) <= MAX_PART_RECORDS)
        into = records.Into(load.slug, load.base, about)
        ready, alone, left_out = [], [], {}
        for name, value in sent.items():
            if name == "meta":
                continue
            try:
                if name == work_export.BLOCKED:
                    alone += records.people_to_leave_alone(value)
                    continue
                found = records.read(name, value, into)
            except (records.Damaged, RecursionError):
                kind = records.part_of(name)
                left_out[kind] = left_out.get(kind, 0) + 1
                continue
            if found:
                *found, rows = found
                ready.append(found)
                for kind, count in rows.items():
                    left_out[kind] = left_out.get(kind, 0) + count
                if records.PERSON_NAME.fullmatch(found[1]) and found[2]["outcome"] in work_outreach.SUPPRESS:
                    alone.append({"email": found[2]["email"], "reason": found[2]["outcome"], "date": found[2]["outcomeDate"]})
        await in_batches(ready, lambda found: write(load, *found))
        if alone:
            await load.private.set(f"{load.held}alone.{number}", alone)
        await load.be.set(load.mark, {**marker, "at": work_actions.now(), "received": sorted({*marker["received"], number}),
                                      "left_out": {**marker["left_out"], str(number): left_out}})
    return {"done": False, "received": number}


MAIL = work_offpage.FREE_MAIL | work_replies.FREE_MAIL | {"web.de"}
MAIL_NAMES = {domain.split(".")[0] for domain in MAIL}


def many_businesses(domain) -> bool:
    """A mail provider in any country, a country's ending such as co.uk, or a website builder: never one business."""
    name, _, ending = domain.partition(".")
    middle, _, land = ending.rpartition(".")
    country = len(land) == 2 and (not middle or middle in brand_scope._SECOND_LEVEL)
    return (not ending or domain in MAIL or domain in brand_scope._BUILDERS or country and name in MAIL_NAMES
            or country and not middle and name in brand_scope._SECOND_LEVEL)


async def leave_alone(load, stored):
    """The wish not to be contacted belongs to the whole account. It is only ever added, for contacts of this project."""
    for row in [row for held in stored for row in held or []]:
        pid, host = work_outreach.prospect_id(row["email"]), row["email"].rsplit("@", 1)[1]
        domain = row.get("domain")
        if domain and host != domain and not host.endswith("." + domain):
            continue
        if domain and many_businesses(domain):
            domain = None  # only this address is left alone
        if not await load.private.keys(f"{load.base}.prospect.{pid}.v."):
            continue
        place = work_outreach.domain_block_key(domain) if domain else "suppressed." + pid
        if await load.private.get(place) is None:
            await load.private.set(place, {**({"entry": "@" + domain} if domain else {}), "reason": row.get("reason") or "opted_out",
                                           "date": row.get("date") or history.today()})


async def whole(load, about):
    """The project's own record, naming only what arrived."""
    keys = {key[len(load.own):] for key in await load.be.keys(load.own)}
    meta = {**about, "project": load.slug, "restored": {"id": load.id, "on": history.today()}}
    for field in ("snapshots", "panel_hashes", "imports"):
        if field in meta:
            meta[field] = {label: value for label, value in meta[field].items() if f"runs.{label}" in keys}
    if meta.get("last_audit") and f"audit.{meta['last_audit']['date']}" not in keys:
        del meta["last_audit"]
    # The file's brand names the rivals as they were on the day it was saved: no older list may win over it.
    setup = await (await work_actions.RevisionStore.open(load.be, load.private, load.id)).get(load.base + ".onboarding") or {}
    revision = max((await history.setup_competitors(load.be, load.slug))[0], setup.get("competitors_revision") or 0)
    return {**meta, "_competitors_revision": revision} if revision else meta


async def finish(load, data):
    work_actions.valid_keys(data, ("step", "id"))
    async with history.alone(load.be, load.slug):
        meta = await load.meta()
        if meta is None:
            marker, about = await load.marker(), await load.private.get(load.held + "about")
            expect(about is not None, START_AGAIN)
            missing = sorted(set(range(1, marker["parts"] + 1)) - set(marker["received"]))
            if missing:
                return {"done": False, "missing": missing}
            await load.take_turn()
            await leave_alone(load, await in_batches(await load.private.keys(load.held + "alone."), load.private.get))
            left_out = {}
            for counts in marker["left_out"].values():
                for kind, count in counts.items():
                    left_out[kind] = left_out.get(kind, 0) + count
            by = who.current()  # the project is made here and now, by whoever loads the file
            meta = who.to_check({**await whole(load, about), "by": by}, by, history.today())
            meta["restored"]["left_out"] = left_out
            await load.marker()  # cancelled meanwhile, in another window?
            await load.be.set(load.own + "meta", meta)
        await load.tidy()
    return {"done": True, "name": meta.get("label") or meta["brand"].get("name") or load.slug,
            "left_out": meta["restored"].get("left_out") or {}}


async def cancel(load, data):
    work_actions.valid_keys(data, ("step", "id"))
    async with history.alone(load.be, load.slug):
        meta, marker = await load.be.get(load.own + "meta"), await load.be.get(load.mark)
        if meta is not None or marker is None or marker["id"] != load.id:
            return {"cancelled": False}
        # Without its marker no part and no finish is accepted any more, also when the rest is cut off here.
        await load.be.delete(load.mark)
        await work_project.remove_all(load.be, load.slug)
    return {"cancelled": True}


FIELDS = ("step", "id", "parts", "name", "about", "number", "records", "piece")
STEPS = {"begin": begin, "part": part, "finish": finish, "cancel": cancel}


async def execute(project, operation, data):
    if operation not in OPERATIONS:
        raise ValueError("Unknown backup operation.")
    work_actions.valid_keys(data, FIELDS)
    step, ident = data.get("step"), data.get("id")
    if step not in STEPS or not isinstance(ident, str) or not records.HEX32.fullmatch(ident):
        raise ValueError("Send step (begin, part, finish or cancel) and the id of this load. The dashboard does this for a chosen file.")
    be = await storage.get_backend()
    load = Load(be, await be.private_store(), storage.clean_slug(project), ident)
    return {"project": load.slug, **await STEPS[step](load, data)}
