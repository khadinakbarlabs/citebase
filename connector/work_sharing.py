"""See what a project shares publicly, preview the page before anyone else can, and stop a link."""
from __future__ import annotations

import history
import report
import sharing
import storage
import work_actions

OPERATIONS = {"share_get", "share_stop"}


async def share_get(be, slug, data):
    work_actions.valid_keys(data, ("preview", "prospect"))
    out = {"project": slug, **await sharing.links(be, slug), "default": list(sharing.DEFAULT)}
    if data.get("preview") is not True:
        return out
    if data.get("prospect") is True:
        return {**out, "html": await report.prospect_page(await history.load_project(slug))}
    ready = await report.prepare(slug)
    return {**out, "html": report.draw(ready, tuple(sharing.PARTS)),
            "parts": [{"key": key, "label": label, "saved": bool(ready["parts"].get(key))}
                      for key, label in sharing.PARTS.items()]}


async def share_stop(be, slug, data):
    work_actions.valid_keys(data, ("id",))
    async with history.lock_for(slug):
        await sharing.stop(be, slug, data.get("id"))
    return {"project": slug, "stopped": True, "id": data["id"], **await sharing.links(be, slug)}


async def execute(project, operation, data):
    if operation not in OPERATIONS:
        raise ValueError("Unknown sharing operation.")
    slug = storage.clean_slug(project)
    be = await storage.get_backend()
    if await be.get(storage.key(slug, "meta")) is None:
        raise ValueError("Choose an existing project.")
    return await {"share_get": share_get, "share_stop": share_stop}[operation](be, slug, data)
