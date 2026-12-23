"""Public report links: what each page shows, and how to take one down.

A page carries its own choice in a hidden marker, so a link and what it shows are one record and cannot disagree.
Every new link gets a random address. A stopped address is never used again, so nobody who had it can open a later page.
"""
from __future__ import annotations

import asyncio
import hashlib
import html
import logging
import re
import secrets

import history as hist
import storage as stg

# What a page can show, in the order the choices are listed. Everything but the AI results is private until chosen.
PARTS = {
    "ai": "AI results",
    "rivals": "Sites AI cites for rivals",
    "questions": "Questions you track",
    "site": "Site health and problems",
    "positions": "Search positions",
    "visits": "Visits and AI bots",
    "changes": "Changes you logged",
    "steps": "What to do next",
}
DEFAULT = ("ai",)
OLDER_PAGE = "report.html"  # pages made before the choice existed: one fixed address, showing everything
MARKER = re.compile(r'<meta name="citebase-share" content="([a-z,]+)\|(\d{4}-\d\d-\d\d)\|(\d{4}-\d\d-\d\d)">')
PROSPECT_KEY = re.compile(r"^prospect-([0-9a-f]{24})\.html$")
SHARE_ID = re.compile(r'<meta name="citebase-share-id" content="[0-9a-f]{24}">')
CHECKED = re.compile(r"Checked ([^<]{4,40})</p>")
READ_BATCH = 12


def choice(show) -> tuple[str, ...]:
    """The chosen parts in page order. Raises ValueError for anything else, so a typing slip never shows more."""
    if not isinstance(show, (list, tuple)) or not show or any(not isinstance(p, str) or p not in PARTS for p in show):
        raise ValueError(f"Choose what the page shows: a list with one or more of {', '.join(PARTS)}.")
    return tuple(p for p in PARTS if p in show)


def marker(show, created: str) -> str:
    return f'<meta name="citebase-share" content="{",".join(show)}|{created}|{hist.today()}">'


def text_of(page) -> str:
    return page.decode("utf-8", "replace") if isinstance(page, (bytes, bytearray)) else page if isinstance(page, str) else ""


def prefix(slug: str) -> str:
    return stg.key(slug, "report") + "."


def stopped_key(key: str) -> str:
    """Written before a page is removed, so an update that was already on its way cannot bring the page back."""
    slug, name = re.match(r"^p\.([^.]+)\.report\.(.+)$", key).groups()
    return stg.key(slug, "report-stopped", name)


def described(key: str, page) -> dict:
    found = MARKER.search(text_of(page))
    return {"key": key, "show": tuple(found[1].split(",")) if found else None,
            "created": found[2] if found else None, "updated": found[3] if found else None}


async def live_pages(be, slug: str) -> list[dict]:
    pages = []
    for key in await be.keys(prefix(slug)):
        page = await be.get(key)
        if page is not None:
            pages.append(described(key, page))
    return pages


async def allowed(be, key: str) -> bool:
    """A page may be public only while its project exists and its link was not stopped."""
    slug = key.split(".")[1]
    return await be.get(stopped_key(key)) is None and await be.get(stg.key(slug, "meta")) is not None


async def put(be, key: str, page: str) -> bool:
    """Save a public page. False when sharing was stopped, or the project deleted, meanwhile: the page is removed again."""
    try:
        await be.set(key, page, content_type="text/html; charset=utf-8")
    finally:  # also after a lost answer: the page may be saved although the call failed
        keep = await allowed(be, key)
        if not keep:
            await be.delete(key)
    return keep


async def publish(be, slug: str, draw, show=None) -> dict:
    """Make the project's page, or update it at the same address. `draw(show, marker)` returns the page."""
    async with hist.lock_for(slug):
        pages = await live_pages(be, slug)
        current = pages[0] if pages else None
        shows = choice(show) if show is not None else (current or {}).get("show") or DEFAULT
        key = current["key"] if current else prefix(slug) + secrets.token_hex(12) + ".html"
        page = draw(shows, marker(shows, (current or {}).get("created") or hist.today()))
        if not await put(be, key, page):
            raise ValueError("Sharing was stopped while the page was being made. Make a new link if you still want one.")
        # Two computers sharing at the same moment can leave a second page. It follows the same choice.
        for twin in pages[1:]:
            await put(be, twin["key"], draw(shows, marker(shows, twin["created"] or hist.today())))
    return {"key": key, "show": shows, "bytes": len(page.encode())}


async def refresh(be, slug: str, draw) -> str | None:
    """Bring live pages up to date after a check, each with its own choice. Never makes a new page."""
    live = None
    async with hist.lock_for(slug):
        for page in await live_pages(be, slug):
            shows = page["show"]
            fresh = draw(shows, marker(shows, page["created"])) if shows else draw(tuple(PARTS), "")
            if await put(be, page["key"], fresh):
                live = live or page["key"]
    return live


def fingerprint(slug: str, page) -> str:
    return hashlib.sha256((slug + "\n" + text_of(page)).encode()).hexdigest()[:24]


def owns(slug: str, key: str, page) -> bool:
    """A prospect page's name is a fingerprint of the project and the page, so ownership can be proven."""
    found = PROSPECT_KEY.match(key)
    return bool(found) and fingerprint(slug, page) == found[1]


def with_id(page: str) -> str:
    """A prospect page's address comes from its text, so each new page carries a random mark: after a stop, the same
    results get a new address."""
    return page.replace("<title>", f'<meta name="citebase-share-id" content="{secrets.token_hex(12)}"><title>', 1)


async def same_prospect(store, slug: str, page: str) -> tuple[str, str] | None:
    """A live page with exactly these results, so making it again keeps one link."""
    return next(((k, p) for k, p in await prospect_pages(store, slug) if SHARE_ID.sub("", p) == page), None)


async def prospect_pages(store, slug: str) -> list[tuple[str, str]]:
    keys, mine = [k for k in await store.keys("prospect-") if PROSPECT_KEY.match(k)], []
    for start in range(0, len(keys), READ_BATCH):
        batch = keys[start:start + READ_BATCH]
        pages = await asyncio.gather(*(store.get(k) for k in batch))
        mine += [(k, text_of(p)) for k, p in zip(batch, pages) if p is not None and owns(slug, k, p)]
    return mine


async def links(be, slug: str) -> dict:
    """Every live public link of this project and what it shows."""
    out = []
    for page in await live_pages(be, slug):
        out.append({"id": page["key"], "kind": "report", "url": await be.public_url(page["key"]),
                    "shows": list(page["show"] or PARTS), "older": page["show"] is None,
                    "created": page["created"], "updated": page["updated"]})
    checked = True
    try:
        for store in await be.existing_prospect_stores():
            for key, page in await prospect_pages(store, slug):
                found = CHECKED.search(page)
                out.append({"id": key, "kind": "prospect", "url": await store.public_url(key), "shows": ["ai"],
                            "older": False, "created": None, "updated": None,
                            "answers_from": html.unescape(found[1]) if found else None})
    except Exception as err:  # said in the reply, so a page is never quietly missing from the list
        logging.getLogger("citebase").warning("Prospect links could not be listed: %s", type(err).__name__)
        checked = False
    return {"links": out, "prospects_checked": checked}


async def stop(be, slug: str, key) -> None:
    """Take one page down. Only a page that provably belongs to this project can be removed."""
    refusal = ValueError("Choose a link from this project's share_get list.")
    if not isinstance(key, str) or not re.fullmatch(r"[A-Za-z0-9.-]{5,200}", key):
        raise refusal
    if PROSPECT_KEY.match(key):
        gone = True
        for store in await be.existing_prospect_stores():
            page = await store.get(key)
            if page is None:
                continue
            if not owns(slug, key, page):
                raise refusal
            await store.delete(key)
            gone = gone and await store.get(key) is None
    else:
        name = key[len(prefix(slug)):] if key.startswith(prefix(slug)) else ""
        if name != "html" and not re.fullmatch(r"[0-9a-f]{24}\.html", name):
            raise refusal
        await be.set(stopped_key(key), {"stopped": hist.today()})
        await be.delete(key)
        gone = await be.get(key) is None
    if not gone:
        raise ValueError("The page is still there. Try again in a minute.")


async def find_prospects(be, slug: str) -> list[tuple]:
    """(store, key) of each of this project's prospect pages. A project delete asks first: later nobody could tell whose
    pages these were, so when they cannot be checked the delete must not start."""
    try:
        return [(store, key) for store in await be.existing_prospect_stores() for key, _ in await prospect_pages(store, slug)]
    except Exception as err:
        raise ValueError("Citebase could not check this project's public prospect links. Nothing was deleted. "
                         "Try again in a minute, or delete the project in the Citebase dashboard.") from err
