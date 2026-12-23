"""Rename a saved project, preview what new brand names would change, or delete one project and all it saved.

A project has two names. Its own name (`label`) is only for the person's list of projects. The brand name is what
Citebase looks for in AI answers, so a rename never touches it. The name in storage keys (the slug) never changes.
A delete stops the project's automatic checks first, then removes its public pages, its private records, its saved
connections and its project records. The project's own record goes last, so an interrupted delete still shows the
project and can simply be sent again.
"""
from __future__ import annotations

import asyncio
import re
import unicodedata

import history
import rescore
import sharing
import storage
import work_actions
import work_schedules

OPERATIONS = {"project_rename", "project_delete", "names_preview"}
MAX_NAME = 80
BATCH = 12  # the same bound the private reads use, so Apify is never sent a burst
# Dashboard connections live beside the project records: 'oauth.<app>.<project>.<part>' and 'wordpress.<project>.site'.
CONNECTION_KEY = re.compile(r"^(?:oauth\.([a-z0-9-]+)|(wordpress))\.([a-z0-9-]+)\.")
VERSION_KEY = re.compile(r"^(.+\.v\.\d{12})\.[a-f0-9]{32}$")
NOT_REVOKED = ("Apps you connected stay authorised on their own side until you remove Citebase there, for example in "
               "your Google account or WordPress admin.")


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
    async with history.lock_for(slug):
        key = storage.key(slug, "meta")
        meta = await be.get(key)
        if not meta:
            raise ValueError(history.unknown_project(slug, await history.list_projects()))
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


async def in_batches(items, run):
    for start in range(0, len(items), BATCH):
        await asyncio.gather(*(run(item) for item in items[start:start + BATCH]))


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
    async with history.lock_for(slug):
        own = storage.key(slug, "")  # 'p.<slug>.': the dot keeps 'shop' apart from 'shop-two'
        meta_key = storage.key(slug, "meta")
        meta = await be.get(meta_key)
        prospects = await sharing.find_prospects(be, slug)
        # 1) Automatic checks stop first. A failure here raises, and nothing has been removed yet.
        stopped = await work_schedules.stop_for_delete(be, slug)
        # 2) Public pages.
        await in_batches(prospects, lambda page: page[0].delete(page[1]))
        # 3) Private records, each with its revision receipt, so the same name can be used again later.
        private = await be.private_store()
        revisions = await work_actions.RevisionStore.open(be, private, "project-delete")
        private_keys = await private.keys(own)

        async def drop_private(key):
            versioned = VERSION_KEY.match(key)
            if versioned:
                await revisions.forget(work_actions.tag(versioned[1]))
            await private.delete(key)

        await in_batches(private_keys, drop_private)
        base = work_actions.prefix(be, slug)
        first = work_actions.RevisionStore(be, revisions.queue, "project-delete")  # the project's first-save receipts
        for name in (".create", ".first-panel"):
            await first.forget(work_actions.tag(base + name))
        # 4) Project records and saved connections. The project's own record is removed last.
        project_keys = [k for k in await be.keys(own) if k != meta_key]
        await work_schedules.forget_creations(be, slug, project_keys)
        links_removed = len(prospects) + sum(k.startswith(sharing.prefix(slug)) for k in project_keys)
        links = connection_keys(await be.keys("oauth."), slug) | connection_keys(await be.keys("wordpress."), slug)
        await in_batches(project_keys + sorted(links), be.delete)
        if meta is not None:
            await be.delete(meta_key)
        # A page saved by a check that was already running. From here on such a save sees no project and removes itself.
        await in_batches(await be.keys(sharing.prefix(slug)), be.delete)
    removed = len(project_keys) + (meta is not None)
    gone = meta is None and not (private_keys or project_keys or links or stopped or links_removed)
    return {
        "project": slug, "deleted": not gone, "already_removed": gone,
        "name": (meta or {}).get("label") or ((meta or {}).get("brand") or {}).get("name"),
        "records_removed": removed, "private_records_removed": len(private_keys),
        "share_links_removed": links_removed,
        "connections_removed": sorted(set(links.values())),
        "automatic_checks": "stopped" if stopped else "none", "schedules_removed": stopped,
        "app_permissions_revoked": False, "note": NOT_REVOKED,
    }


async def execute(project, operation, data):
    slug = storage.clean_slug(project)
    if operation not in OPERATIONS:
        raise ValueError("Unknown project work operation.")
    if not isinstance(data, dict):
        raise ValueError("Send project work fields as an object.")
    run = {"project_rename": rename, "project_delete": delete, "names_preview": names_preview}[operation]
    return await run(slug, data)
