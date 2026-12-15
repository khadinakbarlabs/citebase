"""Slack alert outbox: plain messages queued for the dashboard to send.

The Slack webhook address is a secret encrypted by the dashboard with a key only the dashboard holds
(CITEBASE_SLACK_TOKEN_KEY on Vercel). This connector cannot decrypt it, so it never sends to Slack itself.
After a weekly check it writes short, secret-free messages to `p.<project>.slack-outbox.<id>` in the
project's own store; the dashboard's /api/slack function sends them the next time the project is opened.

Queued only when the project has Slack connected (the encrypted record exists). Each message has a
fingerprint, so the same alert is never queued twice; the outbox keeps at most MAX_OUTBOX messages.
"""
from __future__ import annotations

import asyncio
import datetime as dt
import hashlib
import json
import logging
from typing import Any

import storage

MAX_OUTBOX = 30
MAX_ITEMS = 3
MAX_TEXT = 200
AI_MOVE = 0.05  # a change of 5 points or more in how often AI answers mention or cite the brand
REPLY_CLASSES = {"interested", "replied", "placement_verified", "declined", "later", "paid_offer",
                 "unsubscribed", "question", "out_of_office", "other"}
log = logging.getLogger("citebase")


def _text(value: Any, limit: int = MAX_TEXT) -> str:
    return " ".join(str(value or "").split())[:limit]


def connected_key(project: str) -> str:
    """The dashboard's encrypted Slack record (ciphertext only; its contents are never read here)."""
    return f"oauth.slack.{project}.alerts"


def fingerprint(message: dict) -> str:
    body = {k: v for k, v in message.items() if k not in ("id", "created_at")}
    return hashlib.sha256(json.dumps(body, sort_keys=True, default=str).encode()).hexdigest()[:24]


def alert_message(alert: dict) -> dict:
    severity = alert.get("severity")
    return {"v": 1, "kind": "alert", "alert_kind": _text(alert.get("kind"), 40),
            "severity": severity if severity in ("high", "medium", "good") else "medium",
            "title": _text(alert.get("title")),
            "items": [_text(i, 140) for i in (alert.get("items") or [])[:MAX_ITEMS]],
            "checked_on": _text(alert.get("checked_on"), 10) or None}


def _rate(snap: dict, field: str) -> float | None:
    value = snap.get(field)
    return float(value) if isinstance(value, (int, float)) and not isinstance(value, bool) else None


def ai_change(snaps: list[dict]) -> dict | None:
    """Mention and citation rates in the last two AI rounds, when both were measured the same way."""
    if len(snaps) < 2 or snaps[-2].get("metric_version") != snaps[-1].get("metric_version"):
        return None
    before, after = snaps[-2], snaps[-1]
    out = {}
    for field, name in (("mentioned_rate", "mentioned"), ("cited_rate", "cited")):
        old, new = _rate(before, field), _rate(after, field)
        if old is not None and new is not None:
            out[name] = {"before": round(old, 3), "now": round(new, 3)}
    return out or None


def ai_won(change: dict | None) -> dict | None:
    """A good-news message when AI answers mention or cite the brand at least 5 points more often."""
    if not change:
        return None
    up = [name for name, v in change.items() if v["now"] - v["before"] >= AI_MOVE]
    if not up:
        return None
    items = [f"AI answers {name} you in {round(100 * change[name]['now'])}% "
             f"(was {round(100 * change[name]['before'])}%)" for name in up]
    return {"v": 1, "kind": "alert", "alert_kind": "ai_won", "severity": "good",
            "title": "AI answers mention or cite you more often.", "items": items, "checked_on": None}


def weekly_message(project: str, result: dict, status: str, found: list[dict], change: dict | None) -> dict:
    tracking = (result.get("tracking") or {}).get("status")
    score = result.get("health_score")
    return {"v": 1, "kind": "weekly", "project": project,
            "status": status if status in ("completed", "partial", "failed") else "partial",
            "health_score": score if isinstance(score, (int, float)) and not isinstance(score, bool) else None,
            "high": sum(1 for a in found if a.get("severity") == "high"),
            "medium": sum(1 for a in found if a.get("severity") == "medium"),
            "good": sum(1 for a in found if a.get("severity") == "good"),
            "ai": change, "tracking": tracking if tracking in ("completed", "partial", "failed") else None,
            "checked_on": dt.datetime.now(dt.timezone.utc).date().isoformat()}


async def enqueue(be: Any, project: str, messages: list[dict]) -> int:
    """Queues new messages and skips any already queued. Returns how many were added."""
    prefix = storage.key(project, "slack-outbox") + "."
    existing = await be.keys(prefix)
    now = dt.datetime.now(dt.timezone.utc)
    stamp = now.strftime("%Y%m%dT%H%M%S")
    added = 0
    for n, message in enumerate(messages):
        print_ = fingerprint(message)
        if any(k.endswith("-" + print_) for k in existing):
            continue
        key = f"{prefix}{stamp}{n:02d}-{print_}"
        await be.set(key, {**message, "id": print_, "created_at": now.isoformat()})
        existing = [*existing, key]
        added += 1
    for old in sorted(existing)[:-MAX_OUTBOX]:
        await be.delete(old)
    return added


async def is_connected(be: Any, project: str) -> bool:
    record = await be.get(connected_key(project))
    return isinstance(record, dict) and bool(record.get("ciphertext"))


async def queue_after_check(project: str, result: dict, status: str) -> int:
    """Called at the end of a scheduled check. Never raises: Slack must not fail the check."""
    try:
        be = await storage.get_backend()
        slug = storage.clean_slug(project)
        if not await is_connected(be, slug):
            return 0
        import history
        import work_alerts
        found = (await work_alerts.alerts(slug)).get("alerts") or []
        data = await history.load_project(slug)
        snaps = await asyncio.to_thread(history.snapshot_trend, data) if data["runs"] else []
        change = ai_change(snaps)
        messages = [weekly_message(slug, result, status, found, change)]
        messages += [alert_message(a) for a in found]
        won = ai_won(change)
        if won:
            messages.append(won)
        return await enqueue(be, slug, messages)
    except Exception as err:  # noqa: BLE001 - alerts are best effort
        log.warning("Slack outbox skipped: %s", type(err).__name__)
        return 0


def reply_message(prospect: str, sender: str, classification: str) -> dict:
    """An outreach reply without its body: who replied and what kind of reply it is."""
    kind = _text(classification, 40).lower().replace(" ", "_")
    return {"v": 1, "kind": "reply", "prospect": _text(prospect, 120), "from": _text(sender, 120),
            "classification": kind if kind in REPLY_CLASSES else "other"}


async def queue_reply(project: str, prospect: str, sender: str, classification: str) -> int:
    """For the replies feature: queue one 'new reply' message. Never raises."""
    try:
        be = await storage.get_backend()
        slug = storage.clean_slug(project)
        if not await is_connected(be, slug):
            return 0
        return await enqueue(be, slug, [reply_message(prospect, sender, classification)])
    except Exception as err:  # noqa: BLE001
        log.warning("Slack reply outbox skipped: %s", type(err).__name__)
        return 0
