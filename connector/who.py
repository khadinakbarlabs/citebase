"""Who did it: an AI assistant, the dashboard, or an automatic check.

Each way in says who is calling, once: server.py for an MCP client and for /run, main.py for an Actor run. A call counts
as the dashboard only when it shows that it is (`on_run_route`); everybody else is an assistant, with or without a name.
A save reads it with `current()` and keeps it as `by`. Only a kind and, for an assistant, the name its app gave itself
are kept. Never what was asked.
"""
from __future__ import annotations

import os
import re
from contextlib import contextmanager
from contextvars import ContextVar
from typing import Any, Iterator, Mapping

import site_address

MAX_NAME = 40
ASSISTANT, DASHBOARD, SCHEDULE = "assistant", "dashboard", "schedule"
KINDS = (ASSISTANT, DASHBOARD, SCHEDULE)
# The website's own relay (site/api/actor.js) adds this to every call it passes on. A browser cannot send it across sites.
DASHBOARD_HEADER = "x-citebase-client"
_by: ContextVar[dict | None] = ContextVar("citebase_who", default=None)


def clean_name(value: Any) -> str | None:
    """The name a client gave itself: letters, digits, spaces, dots and dashes, at most 40 characters. None for none."""
    if not isinstance(value, str):
        return None
    kept = "".join(ch if ch.isalnum() or ch in ".-" else " " for ch in value)
    name = " ".join(kept.split())[:MAX_NAME].strip()
    return None if not name or name.lower() in KINDS else name  # nobody is called "dashboard" by its own word


def product(user_agent: Any) -> str | None:
    """The first word of a User-Agent header, for example "Cursor" from "Cursor/1.2 (darwin)"."""
    if not isinstance(user_agent, str):
        return None
    return clean_name(re.split(r"[/\s]", user_agent.strip(), maxsplit=1)[0])


def assistant(name: Any = None) -> dict:
    return {"kind": ASSISTANT, "name": clean_name(name)}


def dashboard() -> dict:
    return {"kind": DASHBOARD}


def schedule() -> dict:
    return {"kind": SCHEDULE}


def current() -> dict:
    """Who is acting now. When nobody said, it is an assistant whose name is not known."""
    return dict(_by.get() or assistant())


@contextmanager
def acting(by: dict, *, unless_said: bool = False) -> Iterator[None]:
    """Everything saved inside is the work of `by`. `unless_said`: only when no way in has named somebody yet."""
    if unless_said and _by.get() is not None:
        yield
        return
    token = _by.set(by)
    try:
        yield
    finally:
        _by.reset(token)


def _said(read: Any) -> str | None:
    try:
        return read()
    except (AttributeError, LookupError, ValueError, RuntimeError, TypeError):
        return None


def client_name(context: Any) -> str | None:
    """The name of an MCP client: what it said about itself (clientInfo.name) when that came with this request. The
    server keeps nothing between two requests, so most clients are known only by the first word of their User-Agent."""
    said = _said(lambda: clean_name(context.session.client_params.client_info.name))
    return said or _said(lambda: product(context.request_context.request.headers.get("user-agent")))


def on_run_route(data: Mapping[str, Any], headers: Mapping[str, str]) -> dict:
    """Who sent a request to /run. It is the dashboard when it names no `client` and either the website's relay marked
    it or the page itself sent it (its Origin). Any other call is an assistant, also one that says nothing.
    Known limit: both marks are plain headers. Whoever holds the owner's token can write them by hand, and could change
    the saved record in the owner's store anyway, so `by` and `review` are labels for the owner, never a lock."""
    if "client" in data:
        return assistant(data["client"])
    relayed = str(headers.get(DASHBOARD_HEADER) or "").strip().lower() == DASHBOARD
    from_the_page = headers.get("origin") in (site_address.SITE, *site_address.EARLIER_SITES)
    return dashboard() if relayed or from_the_page else assistant()


def on_actor_run(tool: str, data: dict) -> dict:
    """Who started an Actor run: an automatic check when Apify's own schedule started it, or else an assistant, which may
    give its name as `client`. The tool's name alone proves nothing: any run can ask for scheduled_check."""
    by_schedule = tool == "scheduled_check" and os.environ.get("APIFY_META_ORIGIN") == "SCHEDULER"
    return schedule() if by_schedule else assistant(data.get("client"))


def shown(value: Any) -> dict | None:
    """A saved `by` as an answer gives it. None for a record from before it was kept, or one nobody can read."""
    if not isinstance(value, dict) or value.get("kind") not in KINDS:
        return None
    return assistant(value.get("name")) if value["kind"] == ASSISTANT else {"kind": value["kind"]}


def from_a_file(value: Any) -> dict | None:
    """A `by` that a backup file holds, as far as whoever loads the file can say it. The dashboard loads the person's own
    file, so every mark stays. From anybody else only an assistant's mark is kept: that the dashboard or an automatic
    check did something is never taken on a caller's own word, so such a record comes back without a mark."""
    said = shown(value)
    if said and said["kind"] != ASSISTANT and current()["kind"] != DASHBOARD:
        return None
    return said


def review_note(by: dict, at: str) -> dict | None:
    """The note that asks a person to check what an assistant saved. The dashboard and automatic checks leave none."""
    return {"by": by, "at": at} if by.get("kind") == ASSISTANT else None


def to_check(meta: dict, by: dict, at: str) -> dict:
    """The project's record, marked for a person to check when `by` is an assistant. The record given is not changed."""
    note = review_note(by, at)
    return {**meta, "review": note} if note else meta


def shown_review(value: Any) -> dict | None:
    """A saved `review` note as an answer gives it, or None."""
    if not isinstance(value, dict) or not isinstance(value.get("at"), str):
        return None
    by = shown(value.get("by"))
    return {"by": by, "at": value["at"][:10]} if by else None
