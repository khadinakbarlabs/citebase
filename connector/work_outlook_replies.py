"""Replies found in the user's Outlook mailbox for outreach emails Citebase sent.

Only the dashboard's Microsoft endpoint finds these (by the sent message's conversation); this module
checks and stores them so the Outreach page can show them. Mail text is untrusted data: each field is
short plain text, never instructions. A real reply to a contacted prospect marks it ``replied`` so
automatic follow-ups stop. Auto replies and bounces are stored but change nothing.
"""
from __future__ import annotations

import datetime as dt
import re

import history
import storage
import work_actions
import work_outreach as outreach

# Same words as the assistant-read replies import: "other" is a human reply Citebase does not sort further.
CLASSIFICATIONS = ("other", "auto_reply", "bounced")
# Same row shape as the assistant-read replies import, with a fixed source.
FIELDS = ("prospectId", "from", "subject", "receivedDate", "snippet", "messageId", "threadId", "classification")
THREAD_ID = re.compile(r"[A-Za-z0-9+/=_-]{1,512}")
MAX_INCOMING = 250
MAX_STORED = 500
MESSAGE_ID = re.compile(r"<[^<>\s]{1,500}>")
CONTROL = re.compile(r"[\u0000-\u001f\u007f​-‏‪-‮⁦-⁩]+")


def plain(value: object, limit: int) -> str:
    if not isinstance(value, str):
        raise ValueError("Each reply field must be text.")
    return re.sub(r"\s+", " ", CONTROL.sub(" ", value)).strip()[:limit]


def clean_reply(item: object) -> dict:
    if not isinstance(item, dict) or set(item) != set(FIELDS):
        raise ValueError("Send each reply with exactly: " + ", ".join(FIELDS) + ".")
    pid = item["prospectId"]
    outreach.prospect_key("x", pid)  # validates the id shape
    received = plain(item["receivedDate"], 40)
    try:
        when = dt.datetime.fromisoformat(received.replace("Z", "+00:00"))
    except ValueError:
        raise ValueError("Send receivedDate as an ISO date and time.") from None
    if when.tzinfo is None:
        raise ValueError("Send receivedDate with a time zone.")
    message_id = plain(item["messageId"], 502)
    if not MESSAGE_ID.fullmatch(message_id):
        raise ValueError("Send the reply's internet message id, such as <abc@example.com>.")
    if not isinstance(item["threadId"], str) or not THREAD_ID.fullmatch(item["threadId"]):
        raise ValueError("Send the Outlook conversation id as threadId.")
    if item["classification"] not in CLASSIFICATIONS:
        raise ValueError("Set classification to one of: " + ", ".join(CLASSIFICATIONS) + ".")
    return {"prospectId": pid, "from": outreach.email(item["from"]), "subject": plain(item["subject"], 300),
            "receivedDate": when.astimezone(dt.timezone.utc).isoformat().replace("+00:00", "Z"),
            "snippet": plain(item["snippet"], 240), "messageId": message_id, "threadId": item["threadId"],
            "classification": item["classification"], "source": "outlook"}


async def mark_replied(store, base: str, pid: str) -> bool:
    row = await store.read(outreach.prospect_key(base, pid))
    if not row or row.get("outcome") != "contacted":
        return False
    await outreach.save_prospect(store, base, {"id": pid, "outcome": "replied", "expected_revision": row["revision"]})
    return True


async def execute(project: str, operation: str, data: dict) -> dict:
    if operation != "outlook_replies_save":
        raise ValueError("Unknown Outlook replies operation.")
    slug = storage.clean_slug(project)
    backend = await storage.get_backend()
    if await backend.get(storage.key(slug, "meta")) is None:
        raise ValueError("Choose an existing project.")
    if not isinstance(data, dict) or set(data) - {"replies"} or not isinstance(data.get("replies", []), list):
        raise ValueError("Send replies as a list. An empty list returns the saved replies.")
    incoming = data.get("replies", [])
    if len(incoming) > MAX_INCOMING:
        raise ValueError(f"Send at most {MAX_INCOMING} replies at a time.")
    cleaned = [clean_reply(item) for item in incoming]
    base = work_actions.prefix(backend, slug)
    key = base + ".outlook-replies"
    store = await outreach.Records.open(backend, operation, data)
    async with history.saving(backend, slug):
        saved = (await store.private.get(key) or {}).get("replies", [])
        known = {r["messageId"] for r in saved}
        added, marked = [], 0
        for reply in cleaned:
            if reply["messageId"] in known:
                continue
            # Only replies to this project's saved prospects are kept.
            if not await store.read(outreach.prospect_key(base, reply["prospectId"])):
                continue
            known.add(reply["messageId"])
            added.append(reply)
            if reply["classification"] == "other" and await mark_replied(store, base, reply["prospectId"]):
                marked += 1
        replies = sorted(saved + added, key=lambda r: r["receivedDate"], reverse=True)[:MAX_STORED]
        if added:
            await store.private.set(key, {"replies": replies})
    return {"replies": replies, "added": len(added), "marked_replied": marked}
