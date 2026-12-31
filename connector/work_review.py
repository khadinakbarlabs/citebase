"""A person's check of what an AI assistant saved.

A project that an assistant made, or whose setup it changed, carries a note in its own record: `review` {by, at}.
The dashboard shows it until the person says the project looks right, which is `review_done`. An assistant cannot
say that for them.
"""
from __future__ import annotations

import logging

import history
import site_address
import storage
import who
import work_actions

log = logging.getLogger(__name__)
OPERATIONS = {"review_done"}
# project_work operations that change what a project is about. Measurements and to-dos ask for no check.
SETUP_CHANGES = {"business_save", "onboarding_save", "questions_update"}
A_PERSON_ONLY = ("Only the user can say this project was checked. Ask them to open it in the dashboard and "
                 "confirm there: {url}")


async def mark(project: str) -> None:
    """Asks a person to check the project when the one acting now is an assistant. The change itself is saved already,
    so a project that is busy or gone costs only the note, never the change."""
    note = who.review_note(who.current(), history.today())
    if not note:
        return
    slug = storage.clean_slug(project)
    try:
        async with history.turn(slug, create=False) as (be, meta):
            await be.set(storage.key(slug, "meta"), {**meta, "review": note})
    except Exception as err:  # a failure here would read as "the change was not saved", and it was
        log.warning("A project could not be marked for a check: %s", type(err).__name__)


async def review_done(slug: str) -> dict:
    if who.current()["kind"] != who.DASHBOARD:
        raise ValueError(A_PERSON_ONLY.format(url=site_address.project_home(slug)))
    async with history.turn(slug, create=False) as (be, meta):
        cleared = who.shown_review(meta.get("review"))
        if "review" in meta:
            await be.set(storage.key(slug, "meta"), {name: part for name, part in meta.items() if name != "review"})
    return {"project": slug, "review": None, "cleared": cleared}


async def execute(project: str, operation: str, data: dict) -> dict:
    if operation not in OPERATIONS:
        raise ValueError("Unknown review operation.")
    work_actions.valid_keys(data, ())
    return await review_done(storage.clean_slug(project))
