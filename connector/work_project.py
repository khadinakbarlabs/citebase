"""Rename a saved project, preview what new brand names would change, or delete one project and all it saved.

A project has two names. Its own name (`label`) is only for the person's list of projects. The brand name is what
Citebase looks for in AI answers, so a rename never touches it. The name in storage keys (the slug) never changes.
A delete stops the project's automatic checks first, then removes its public pages, its private records, its saved
connections and its project records, and looks again until none is left. The project's own record goes last, so an
interrupted delete still shows the project and can simply be sent again.
"""
from __future__ import annotations

import re
import unicodedata

import history
import rescore
import saved_records
import sharing
import storage
import work_actions
import work_schedules
from work_halves import in_batches

OPERATIONS = {"project_rename", "project_delete", "names_preview"}
MAX_NAME = 80
SWEEPS = 3
LEFT = "Some of this project's records are still there, so it stays on your list. Delete it again in a minute."
# Dashboard connections live beside the project records: 'oauth.<app>.<project>.<part>' and 'wordpress.<project>.site'.
CONNECTION_KEY = re.compile(r"^(?:oauth\.([a-z0-9-]+)|(wordpress))\.([a-z0-9-]+)\.")
VERSION_KEY = re.compile(r"^(.+\.v\.\d{12})\.[a-f0-9]{32}$")
NOT_REVOKED = ("Apps you connected stay authorised on their own side until you remove Citebase there, for example in "
               "your Google account or WordPress admin.")
STILL_ON = ("These schedules you made in Apify also do other work, so they stay on: {names}. Take this project out of them in "
            "Apify Console, or their next run adds it again.")


def clean_name(value):
    name = " ".join(value.split()) if isinstance(value, str) and not any(
        unicodedata.category(c).startswith("C") for c in value) else ""
    if not 1 <= len(name) <= MAX_NAME:
        raise ValueError("A project's display name needs 1 to 80 characters, with no line breaks or control characters.")
    return name


async def rename(slug, data):
    work_actions.valid_keys(data, ("name",))
    name = clean_name(data.get("name"))
    be = await storage.get_backend()
    async with history.alone(be, slug):
        key = storage.key(slug, "meta")
        meta = await be.get(key)
        if meta is None:
            raise ValueError(history.unknown_project(slug, await history.list_projects()))
        meta, _ = saved_records.meta(meta, slug)
        if name != meta.get("label"):
            await be.set(key, {**meta, "label": name, "updated": history.today()})
    return {"project": slug, "name": name, "brand": meta.get("brand") or {}}


async def names_preview(slug, data):
    """What saving these brand names would change in the answers already saved. Reads only."""
    work_actions.valid_keys(data, ("name", "aliases"))
    names = history.clean_brand({k: v for k, v in data.items() if v is not None})
    if not names.get("name"):
        raise ValueError("Send the brand name to try.")
    be = await storage.get_backend()
    saved = await history.load_project(slug)
    return await rescore.preview(be, slug, saved["meta"], {**(saved["meta"].get("brand") or {}), **names}, saved["panel"])


async def sweep(store, listed, drop):
    """Delete, then look again until nothing is left. Returns the names of what was removed."""
    removed = {}
    for _ in range(SWEEPS):
        keys = await listed(store)
        if not keys:
            return list(removed)
        await in_batches(keys, drop)
        removed.update(dict.fromkeys(keys))
    if await listed(store):
        raise ValueError(LEFT)
    return list(removed)


def connection_keys(keys, slug):
    """Saved app connections of exactly this project: 'shop' never matches 'shop-two'."""
    found = {}
    for key in keys:
        match = CONNECTION_KEY.match(key)
        if match and match[3] == slug:
            found[key] = match[1] or match[2]
    return found


async def delete(slug, data):
    work_actions.valid_keys(data, ("confirm",))
    if data.get("confirm") != slug:
        raise ValueError(f"To delete project '{slug}', send its exact name '{slug}' as the confirm field. "
                         "Nothing was deleted.")
    be = await storage.get_backend()
    async with history.alone(be, slug):
        return await remove_all(be, slug)


async def clear_leftovers(be, slug, still):
    """Remove what is saved under a name that no project has. Another process may have saved that project, or begun to load
    it, while this one waited for its turn: so it looks again, and `still()` says whether the rest is still left over."""
    async with history.alone(be, slug):
        if await be.get(storage.key(slug, "meta")) is None and await still():
            await remove_all(be, slug)


async def remove_all(be, slug):
    """Everything under this project's name. Call it inside alone(be, slug)."""
    own = storage.key(slug, "")  # 'p.<slug>.': the dot keeps 'shop' apart from 'shop-two'
    meta_key = storage.key(slug, "meta")
    meta = await be.get(meta_key)
    prospects = await sharing.find_prospects(be, slug)
    # An account can have two stores of one kind (see work_halves.py): everything below clears each of them.
    projects = await be.every_store(storage.STORE_NAME)
    privates = await be.every_store(storage.PRIVATE_STORE)
    queues = await be.every_queue(work_actions.REVISION_QUEUE)
    # 1) Automatic checks stop first. A failure here raises, and nothing has been removed yet.
    stopped, switched_off, left = await work_schedules.stop_for_delete(be, slug)
    # 2) Public pages.
    await in_batches(prospects, lambda page: page[0].delete(page[1]))

    # 3) Private records, each with its revision receipt, so the same name can be used again later.
    async def forget(store, name):
        for queue in queues:
            await work_actions.RevisionStore(store, queue, "project-delete").forget(work_actions.tag(name))

    async def forget_once(store, name):
        for queue in queues:
            await work_actions.RevisionStore(store, queue, "project-delete").forget_once(name)

    def drop_from(store):
        async def drop(key):
            versioned = VERSION_KEY.match(key)
            if versioned:
                await forget(store, versioned[1])
            await store.delete(key)
        return drop

    private_removed = 0
    for store in privates:
        private_removed += len(await sweep(store, lambda s: s.keys(own), drop_from(store)))
    # 4) Project records and saved connections. The project's own record is removed last.
    removed, links = [], {}
    for store in projects:
        in_use = store is be or store.project_store_id == be.project_store_id
        for name in (".create", ".first-panel"):  # the project's first-save receipts
            await forget_once(store, work_actions.prefix(store, slug) + name)
        if in_use:
            await work_schedules.forget_creations(be, slug, await be.keys(own))

        async def listed(half, in_use=in_use):
            apps = connection_keys(await half.keys("oauth."), slug) | connection_keys(await half.keys("wordpress."), slug)
            links.update(apps)
            return [k for k in await half.keys(own) if not (in_use and k == meta_key)] + sorted(apps)
        removed += await sweep(store, listed, store.delete)
    if meta is not None:
        await be.delete(meta_key)
    # A page or a note saved by a check that was already running. From here on such a save sees no project: it stops, or
    # removes what it wrote.
    await sweep(be, lambda s: s.keys(own), be.delete)
    records = [k for k in removed if k not in links]
    brand = meta.get("brand") if isinstance(meta, dict) else None  # a record nobody can read can still be deleted
    links_removed = len(prospects) + sum(k.startswith(sharing.prefix(slug)) for k in records)
    gone = meta is None and not (private_removed or removed or stopped or switched_off or links_removed)
    return {
        "project": slug, "deleted": not gone, "already_removed": gone,
        "name": (isinstance(meta, dict) and meta.get("label")) or (brand.get("name") if isinstance(brand, dict) else None),
        "records_removed": len(records) + (meta is not None), "private_records_removed": private_removed,
        "share_links_removed": links_removed,
        "connections_removed": sorted(set(links.values())),
        "automatic_checks": "stopped" if stopped or switched_off else "none", "schedules_removed": stopped,
        "schedules_switched_off": switched_off, "schedules_left": left,
        "app_permissions_revoked": False, "note": " ".join([NOT_REVOKED, *([STILL_ON.format(names=", ".join(left))] if left else [])]),
    }


async def execute(project, operation, data):
    slug = storage.clean_slug(project)
    if operation not in OPERATIONS:
        raise ValueError("Unknown project work operation.")
    if not isinstance(data, dict):
        raise ValueError("Send project work fields as an object.")
    run = {"project_rename": rename, "project_delete": delete, "names_preview": names_preview}[operation]
    return await run(slug, data)
