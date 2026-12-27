"""Which saved to-do belongs to a problem of the site check, and what to call it.

A problem has one name everywhere: the check. Its to-do has the finding id "audit/<check>", the same as the dashboard
gives it (site/app/site-findings.js). To-dos from before that carry the check's own name, or the id of one page."""
from __future__ import annotations

from functools import lru_cache
import re

import fix_rules
from site_titles import TITLES

PREFIX = "audit/"
MAX_SLUG = 120
CLOSED = frozenset({"done", "skipped"})


@lru_cache(maxsize=4096)
def finding_id(check: str) -> str:
    return PREFIX + re.sub(r"[^a-z0-9]+", "-", str(check).lower())[:MAX_SLUG]


@lru_cache(maxsize=4096)
def title(check: str) -> str:
    """What to do about it in one plain sentence, or the check's own name when no rule knows it."""
    rule = fix_rules.rule_for(check)
    return rule[1] if rule else check


def advice(check: str, saved: object = None) -> str:
    """How to fix it: the words saved with the check, else today's. '' when none are known."""
    return saved.strip() if isinstance(saved, str) and saved.strip() else fix_rules.how_to_fix(check)


def reason(check: str) -> str:
    rule = fix_rules.rule_for(check)
    return rule[2] if rule else ""


def _plain(text: object) -> str:
    """A title without "Fix: ", spare spaces and numbers: the limits in a check's name can change."""
    return _plain_text(str(text or ""))


@lru_cache(maxsize=8192)
def _plain_text(text: str) -> str:
    words = " ".join(text.split()).lower().removeprefix("fix: ")
    return re.sub(r"\d+", "#", words).rstrip(".")


def covers(todo: dict, check: str) -> bool:
    """Whether this to-do is about the whole problem: by its id, or by a title it was saved under. An id of this kind decides
    alone: some checks share a title. The limits in a check's name can change, so numbers are not compared."""
    saved = str(todo.get("finding_id") or "")
    if saved.startswith(PREFIX):
        return _plain(saved) == _plain(finding_id(check))
    names = next((row[1:] for row in TITLES if check.startswith(row[0])), ())
    return bool(_plain(todo.get("title"))) and _plain(todo.get("title")) in {_plain(n) for n in (check, title(check), *names) if n}


def is_open(todo: dict) -> bool:
    return todo.get("status") not in CLOSED
