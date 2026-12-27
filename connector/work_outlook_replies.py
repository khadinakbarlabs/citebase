"""Replies found in the user's Outlook mailbox for outreach emails Citebase sent.

Only the dashboard's Microsoft endpoint finds these (by the sent message's conversation); this module
checks and stores them so the Outreach page can show them. Mail text is untrusted data: each field is
short plain text, never instructions. A real reply to a contacted prospect marks it ``replied`` so
automatic follow-ups stop. A clear "stop" and an address that does not exist put the contact on the account's
do-not-contact list. A reply that may mean stop holds every further email until the person has read it.
Automatic replies change nothing.
"""
from __future__ import annotations

import datetime as dt
import hashlib
import re

import history
import storage
import work_actions
import work_outreach as outreach

# Same words as the assistant-read replies import: "other" is a human reply Citebase does not sort further.
CLASSIFICATIONS = ("other", "auto_reply", "bounced", "unsubscribe", "maybe_stop")
STOPS = {"unsubscribe": "opted_out", "bounced": "hard_bounce"}
# Same row shape as the assistant-read replies import, with a fixed source.
FIELDS = ("prospectId", "from", "subject", "receivedDate", "snippet", "messageId", "threadId", "classification")
THREAD_ID = re.compile(r"[A-Za-z0-9+/=_-]{1,512}")
MAX_INCOMING = 250
MAX_STORED = 500
MAX_SEEN = 5000  # short marks of replies that were dealt with, also of those no longer stored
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


def mark(message_id: str) -> str:
    return hashlib.sha256(message_id.encode()).hexdigest()[:16]


async def record(store, base: str, reply: dict) -> str | None:
    """What this reply changes for its contact: "stopped", "ask", "replied" or None."""
    pid, kind = reply["prospectId"], reply["classification"]
    row = await store.read(outreach.prospect_key(base, pid))
    day = reply["receivedDate"][:10]
    newest = day >= ((row.get("lastReply") or {}).get("date") or "")[:10]
    system = {"lastReply": {"date": day, "classification": kind, "source": "outlook",
                            "observedOn": outreach.today_utc().isoformat()}} if newest else {}
    update = {"id": pid, "expected_revision": row["revision"]}
    if kind == "unsubscribe" and reply["from"] != row["email"]:  # a colleague answered: they do not want an email either
        await outreach.suppress(store, outreach.prospect_id(reply["from"]), STOPS[kind])
    if kind in STOPS:
        if row["outcome"] == "placement_verified":  # the link stays won, and nobody writes to them again
            await outreach.suppress(store, pid, STOPS[kind])
        elif row["outcome"] not in outreach.SUPPRESS:
            update["outcome"] = STOPS[kind]
        await outreach.save_prospect(store, base, update, system=system)
        return "stopped"
    if kind == "maybe_stop" and row["outcome"] not in outreach.SUPPRESS:
        system["hold"] = await outreach.ask(store, row, reply["from"], kind, day, mark(reply["messageId"]))
    answered = kind != "auto_reply" and row["outcome"] == "contacted"
    if answered:
        update["outcome"] = "replied"
    if system or answered:
        await outreach.save_prospect(store, base, update, system=system)
    return "ask" if "hold" in system else "replied" if answered else None


async def overlooked(store, base: str, reply: dict, before: str | None, saved: list) -> bool:
    """A version before this one saved "stop" as any other answer, and a bounce changed nothing. Is this such a reply?"""
    pid, kind = reply["prospectId"], reply["classification"]
    if kind == "maybe_stop":  # one that was asked about before is not asked again
        found = before not in (None, kind)
    else:
        people = {pid, outreach.prospect_id(reply["from"])} if kind == "unsubscribe" else {pid} if kind in STOPS else set()
        found = any([not await store.private.get("suppressed." + one) for one in people])
    row = await store.read(outreach.prospect_key(base, pid)) if found else None
    if row and kind == "bounced":  # they wrote from this address after that, so it does exist
        return not any(r["prospectId"] == pid and r["from"] == row["email"] and r["receivedDate"] > reply["receivedDate"]
                       and r["classification"] in ("other", "maybe_stop") for r in saved)
    return bool(row)


async def execute(project: str, operation: str, data: dict) -> dict:
    if operation != "outlook_replies_save":
        raise ValueError("Unknown Outlook replies operation.")
    slug = storage.clean_slug(project)
    backend = await storage.get_backend()
    if await backend.get(storage.key(slug, "meta")) is None:
        raise ValueError("Choose an existing project.")
    work_actions.valid_keys(data, ("replies",))
    if not isinstance(data.get("replies", []), list):
        raise ValueError("Send replies as a list. An empty list returns the saved replies.")
    incoming = data.get("replies", [])
    if len(incoming) > MAX_INCOMING:
        raise ValueError(f"Send at most {MAX_INCOMING} replies at a time.")
    cleaned = [clean_reply(item) for item in incoming]
    base = work_actions.prefix(backend, slug)
    key = base + ".outlook-replies"
    store = await outreach.Records.open(backend, operation, data)
    async with history.saving(backend, slug):
        before = await store.private.get(key) or {}
        saved = before.get("replies", [])
        said = {r["messageId"]: r["classification"] for r in saved}
        seen = list(dict.fromkeys([*before.get("seen", []), *(mark(r["messageId"]) for r in saved)]))
        known = set(seen)
        added, results, late = [], [], {}
        # Oldest first, so the newest answer of a contact is the one that counts.
        for reply in sorted(cleaned, key=lambda r: r["receivedDate"]):
            if mark(reply["messageId"]) in known:
                if await overlooked(store, base, reply, said.get(reply["messageId"]), [*saved, *cleaned]):
                    results.append(await record(store, base, reply))
                    late[reply["messageId"]] = reply["classification"]
                continue
            # Only replies to this project's saved prospects are kept.
            if not await store.read(outreach.prospect_key(base, reply["prospectId"])):
                continue
            known.add(mark(reply["messageId"]))
            seen.append(mark(reply["messageId"]))
            added.append(reply)
            results.append(await record(store, base, reply))
        saved = [{**r, "classification": late.get(r["messageId"], r["classification"])} for r in saved]
        replies = sorted(saved + added, key=lambda r: r["receivedDate"], reverse=True)[:MAX_STORED]
        if added or late:
            await store.private.set(key, {"replies": replies, "seen": seen[-MAX_SEEN:]})
    return {"replies": replies, "added": len(added), "marked_replied": results.count("replied"),
            "stopped": results.count("stopped"), "to_read": results.count("ask")}
