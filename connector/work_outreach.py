"""Private outreach records and a client-safe weekly digest for an existing project."""
from __future__ import annotations

import asyncio
import datetime as dt
from functools import partial
import hashlib
import json
import re
import uuid

import fact_checks
import history
import saved_records
import send_log
import shared_reads
import storage
import tools
import work_actions

GUIDANCE = {
    "customer": "Ask about the customer's own experience. Keep feedback voluntary and open to criticism.",
    "editor": "Reference a specific article and explain how the offered evidence helps its readers.",
    "partner": "Describe the shared audience and the concrete collaboration you propose.",
    "creator": "Reference a specific piece of their work and disclose any sponsorship.",
    "directory": "Check the listing criteria and provide verifiable business information.",
}
SUPPRESS = {"opted_out", "hard_bounce", "complaint"}
# later = asked to come back later (no automatic follow-ups); paid_offer = they asked for money.
# The agent never pays or agrees: the user decides.
OUTCOMES = ("new", "contacted", "declined", "replied", "later", "paid_offer", "opted_out", "hard_bounce",
            "complaint", "placement_verified")
# Written only by Citebase (sends, follow-ups, link checks and imported replies), never by a prospect_save caller.
# hold: a reply that may ask to stop, until the person has read it. undoSent: what stood here before they said "it was sent".
SYSTEM_FIELDS = ("followUps", "nextFollowUp", "linkCheck", "lastReply", "hold", "undoSent")
PROSPECT_FIELDS = ("email", "recipientType", "outcome", "sourceUrl", "proofUrl", "lastContact", "readerFit", "asset",
                   "contactProvenance", "replyNote", "id", "expected_revision")
# What prospects_list also shows. A caller that sends a whole contact back may include these; they change nothing.
SHOWN_FIELDS = (*SYSTEM_FIELDS, "outcomeDate", "updated", "outcomeHistory", "closedDraftVersion", "revision", "suppressed",
                "citationVerified", "draft")
WENT_OUT = ("Citebase does not know whether the last email to this person went out. Look in your Sent folder and answer "
            "that first, so nobody gets it twice.")
OPEN_HANDOFF = "claimed"  # handed over to the mail service, and no answer came back
DEFAULT_DIGEST = {"revision": 0, "enabled": False, "recipients": [], "muteUnchanged": True}
HANDOFF = ("Read your weekly issue here. To share it, review the exact client copy and recipients, "
           "then prepare separate messages for your own mail app. Email delivery requires your approval there.")

MAX_PROSPECTS = 300


def email(value):
    if not isinstance(value, str) or len(value) > 254 or not tools.st.EMAIL_RE.fullmatch(value.strip()):
        raise ValueError("Enter one plain email address for each recipient.")
    return value.strip().lower()


def text(data, name, limit=1200):
    return fact_checks.field(data, name, limit, required=True)


def date(value):
    try:
        if not isinstance(value, str) or dt.date.fromisoformat(value).isoformat() != value:
            raise ValueError
    except ValueError:
        raise ValueError("Enter the contact date as YYYY-MM-DD.") from None
    if value > today_utc().isoformat():
        raise ValueError("Last contact cannot be in the future.")
    return value


def prospect_id(address):
    return hashlib.sha256(address.encode()).hexdigest()


def domain_block_key(domain):
    return "suppressed.domain." + hashlib.sha256(domain.lower().encode()).hexdigest()


def is_prospect_id(pid):
    return isinstance(pid, str) and len(pid) == 64 and all(c in "0123456789abcdef" for c in pid)


def prospect_key(slug, pid):
    if not is_prospect_id(pid):
        raise ValueError("Select a saved prospect.")
    return slug + ".prospect." + pid


class Records:
    """Mutable project records use compare-and-set. Suppression is a separate, permanent account flag."""

    def __init__(self, private, revisions):
        self.private = private
        self.revisions = revisions

    @classmethod
    async def open(cls, backend, operation, data):
        private = await backend.private_store()
        mutation = work_actions.tag(json.dumps([operation, data], sort_keys=True))
        return cls(private, await work_actions.RevisionStore.open(backend, private, mutation))

    async def read(self, key):
        current = await self.revisions.get(key)
        if current:
            return current
        legacy = await self.private.get(key)
        return {**legacy, "revision": 0} if isinstance(legacy, dict) and legacy else None

    async def write(self, key, data, current, updated, *, lost=None):
        revision = (current or {}).get("revision", 0)
        expected = data.get("expected_revision", 0)
        if (current and type(expected) is int and revision > expected
                and current.get("_mutation") == self.revisions.mutation):
            return current  # lost acknowledgement of the same exact edit
        work_actions.validate_revision(data, revision)
        return await self.revisions.set(key, {**updated, "revision": revision + 1}, lost=lost)

    async def prospect_keys(self, prefix):
        # Include old plain records as well as elected revisions. Draft and approval keys are excluded.
        candidates = await self.private.keys(prefix)
        return sorted({key.split(".v.", 1)[0] for key in candidates if
                       "." not in key[len(prefix):].split(".v.", 1)[0]})


async def require_prospect(store, slug, pid):
    row = await store.read(prospect_key(slug, pid))
    if not row:
        raise ValueError("Select a saved prospect in this project.")
    return row


async def open_handoff(store, key, row, draft):
    """The version of an earlier email nobody answered for yet, or None. Before 0.5.21 a draft could be changed while its
    email was still unconfirmed, so the question can belong to another text than the one that stands here now."""
    prefix = key + ".dispatch."
    known = (row.get("closedDraftVersion"), (draft or {}).get("version"))
    versions = sorted({name[len(prefix):].split(".v.", 1)[0] for name in await store.private.keys(prefix)} - set(known))
    slots = await asyncio.gather(*(store.read(prefix + version) for version in versions))
    waiting = [(slot.get("sentAt") or "", version) for version, slot in zip(versions, slots)
               if slot and slot.get("status") == OPEN_HANDOFF]
    last = row.get("lastContact") or ""  # an email that somebody noted later has answered the question
    return max((pair for pair in waiting if pair[0] >= last), default=(None, None))[1]


async def handoff_of(store, key, row, draft):
    """'unconfirmed' while nobody knows whether this version went out, 'unrecorded' when it did and that is not saved yet."""
    if not draft or row.get("closedDraftVersion") == draft.get("version"):
        return None
    slot = await store.read(f"{key}.dispatch.{draft['version']}")
    if not slot or slot.get("status") == "released":
        return None
    return "unconfirmed" if slot.get("status") == OPEN_HANDOFF else "unrecorded"


async def view(store, slug, row):
    key = prospect_key(slug, row["id"])
    host = row["email"].rsplit("@", 1)[1].lower().split(".")
    parents = [".".join(host[i:]) for i in range(len(host) - 1)]  # a block on example.com covers mail.example.com
    blocked, asked, draft, citation, *domain_blocked = await asyncio.gather(
        store.private.get("suppressed." + row["id"]), held(store, row), store.read(key + ".draft"),
        store.private.get(key + ".citation"),
        *(store.private.get(domain_block_key(d)) for d in parents))
    blocked = blocked or next((b for b in domain_blocked if b), None)
    if draft:
        approval = draft.get("approval") if "approval" in draft else await store.private.get(key + ".approval")
        usable = bool(isinstance(approval, dict) and approval.get("version") and approval["version"] == draft["version"]
                      and approval["expiresAt"] > dt.datetime.now(dt.timezone.utc).isoformat()
                      and row.get("closedDraftVersion") != draft["version"]
                      and not blocked and row["outcome"] != "declined")
        handoff = await handoff_of(store, key, row, draft)
        draft = {**work_actions.visible(draft), "approved": usable, **({"handoff": handoff} if handoff else {})}
        draft.pop("approval", None)
    waits = {"hold": asked} if asked and not blocked and row["outcome"] != "declined" else {}
    return {**{k: v for k, v in work_actions.visible(row).items() if k != "hold"}, **waits, "suppressed": bool(blocked),
            "citationVerified": bool(isinstance(citation, dict) and citation.get("email") == row["email"]), "draft": draft}


def readable(row):
    return (isinstance(row, dict) and is_prospect_id(row.get("id"))
            and all(isinstance(row.get(name), str) for name in ("email", "outcome")) and "@" in row["email"])


async def rows_for(store, slug, left_out=None):
    """Every saved contact. One that is half saved or damaged is skipped and its key goes into `left_out`."""
    rows, skipped = await shared_reads.contacts(store.private, slug, lambda: _rows_for(store, slug))
    if left_out is not None:
        left_out.extend(skipped)
    return rows


async def _rows_for(store, slug):
    prefix = slug + ".prospect."
    store = await send_log.listed(store, prefix, "suppressed.", hold_key(""))
    keys = await store.prospect_keys(prefix)

    async def one(key):
        row = await store.read(key)
        return await view(store, slug, row) if readable(row) else None
    found = await send_log.together([partial(one, key) for key in keys])
    return [row for row in found if row is not None], [key for key, row in zip(keys, found) if row is None]


MAX_ASKED = 20


def hold_key(pid):
    """A reply that may ask to stop holds the emails of every project, like the do-not-contact list."""
    return "hold." + pid


async def held(store, row):
    """The reply somebody has to read before anything more goes to this person, or None. The contact's own note only
    counts while the account has none: after a backup came back in another account."""
    note = await store.private.get(hold_key(row["id"]))
    if isinstance(note, dict) and note:
        return note if note.get("reason") else None
    return row.get("hold")


async def hold(store, pid, reply):
    """Nothing more goes to this person until somebody read their reply. `reply` None: it was read."""
    await store.private.set(hold_key(pid), reply or {"read": today_utc().isoformat()})


async def ask(store, row, sender, reason, day, reply):
    """A reply that may ask to stop: it holds the emails to this contact and to whoever wrote it. `reply` tells replies
    apart, so an answer about one never clears another that nobody has read. Gives the contact's own note."""
    noted = {"reason": reason, "date": day, "reply": reply}
    waiting = await held(store, row) or {}
    people = list(dict.fromkeys([row["id"], prospect_id(sender), *waiting.get("people", [])]))[:MAX_ASKED]
    for pid in people:
        note = await store.private.get(hold_key(pid)) if pid != row["id"] else None
        if isinstance(note, dict) and note.get("reason") and note.get("reply") not in (reply, waiting.get("reply")):
            continue  # a question of their own, that has to be answered where it was asked
        await hold(store, pid, {**noted, "people": people})
    return {**noted, "people": people}


async def answered(store, pid, question):
    """The person said what this reply meant. A newer one that came in meanwhile keeps waiting."""
    for one in dict.fromkeys([pid, *question.get("people", [])]):
        note = await store.private.get(hold_key(one))
        waiting = isinstance(note, dict) and note.get("reason")
        if (waiting and note.get("reply") == question.get("reply")) or (one == pid and not note):
            await hold(store, one, None)


async def suppress(store, pid, reason):
    """Never write to this person again, from any project."""
    await store.private.set("suppressed." + pid, {"reason": reason, "date": today_utc().isoformat()})


def before_sent(row):
    """What a contact looked like before the person said "it was sent", so they can take that back."""
    kept = ("outcome", "outcomeDate", "lastContact", "followUps", "nextFollowUp", "closedDraftVersion")
    return {name: row.get(name) for name in kept}


async def sent_by_citebase(store, slug, row):
    """The day Citebase itself handed an email for this person to a mail service, or None."""
    key, version = prospect_key(slug, row["id"]), row.get("closedDraftVersion")
    slot = await store.read(f"{key}.dispatch.{version}") if version else None
    if slot and slot.get("status") != "released" and row.get("lastContact"):
        return row["lastContact"]
    recent = await send_log.Account.look(store, today_utc(), send_log.KEEP_DAYS)
    return max((day for day, project in recent.sends_to(row["id"]) if project == send_log.project_of(slug)), default=None)


async def contact_day(store, slug, old, data):
    """The last contact as typed. A day before an email that Citebase sent is refused: the limits count from that email."""
    saved, typed = (old or {}).get("lastContact") or "", data.get("lastContact")
    if typed is None or typed == saved:
        return saved
    if typed == "":  # emptied: that is only true for somebody nobody wrote to yet
        return "" if data.get("outcome", old["outcome"]) == "new" and not await sent_by_citebase(store, slug, old) else saved
    typed = date(typed)
    sent = await sent_by_citebase(store, slug, old) if old else None
    if sent and typed < sent:
        raise ValueError(f"Citebase sent this person an email on {sent}, so the last contact cannot be earlier than that.")
    return typed


async def save_prospect(store, slug, data, system=None):
    pid = data.get("id")
    if pid is None:
        pid = prospect_id(email(data.get("email")))
        old = await store.read(prospect_key(slug, pid))
    else:
        old = await require_prospect(store, slug, pid)
    fields = {**(old or {}), **data}
    address = email(fields.get("email"))
    if prospect_id(address) != pid:
        raise ValueError("Save a different address as a new prospect.")
    kind, outcome = fields.get("recipientType"), fields.get("outcome", "new")
    if not isinstance(kind, str) or kind not in GUIDANCE or outcome not in OUTCOMES:
        raise ValueError("Select a supported recipient type and outcome.")
    proof = fact_checks.clean_source(fact_checks.field(fields, "proofUrl", 1500))
    if outcome == "placement_verified" and not proof:
        raise ValueError("Open the published placement and save its URL to record your verification.")
    if old and old["outcome"] != "new" and outcome == "new":
        raise ValueError("A contacted prospect cannot go back to new. Record what happened instead.")
    today = today_utc().isoformat()
    last = data["lastContact"] if system is not None and "lastContact" in data else await contact_day(store, slug, old, data)
    row = {"id": pid, "email": address, "recipientType": kind, "outcome": outcome,
           "sourceUrl": fact_checks.clean_source(text(fields, "sourceUrl", 1500)), "proofUrl": proof,
           "lastContact": date(last) if last else "", "outcomeDate": today, "updated": today,
           "readerFit": text(fields, "readerFit"),
           # The form says these two can wait, so an address without them is saved as it is.
           **{name: fact_checks.field(fields, name, 1200) for name in ("asset", "contactProvenance")},
           "replyNote": fact_checks.field(fields, "replyNote", 500)}
    for name in SYSTEM_FIELDS:
        if (old or {}).get(name) is not None:
            row[name] = old[name]
    events = list((old or {}).get("outcomeHistory", []))
    if not old or old["outcome"] != outcome or old.get("proofUrl") != proof:
        events.append({"outcome": outcome, "date": today, "proofUrl": proof})
    row["outcomeHistory"] = events[-100:]
    row["closedDraftVersion"] = (old or {}).get("closedDraftVersion")
    if (old or {}).get("outcome") != outcome and outcome in ("contacted", "declined"):
        draft = await store.read(prospect_key(slug, pid) + ".draft")
        if draft:
            row["closedDraftVersion"] = draft["version"]
    if (old or {}).get("outcome") != outcome:
        row.pop("undoSent", None)
        if outcome == "contacted" and system is None:
            row["undoSent"] = before_sent(old or {"outcome": "new"})
        if outcome in SUPPRESS or outcome == "declined":
            row.pop("hold", None)  # they were read, and the answer is to stop
    row.update(system or {})
    for name in ("hold", "undoSent"):
        if row.get(name) is None:
            row.pop(name, None)
    if outcome != "contacted":
        row["nextFollowUp"] = None  # a reply, a "later" or a stop ends automatic follow-ups
    if old and old["outcome"] == outcome:
        row["outcomeDate"] = old["outcomeDate"]
    if not old:
        prefix = slug + ".prospect."
        if len(await store.prospect_keys(prefix)) >= MAX_PROSPECTS:
            raise ValueError("This project already has the maximum number of saved prospects.")
    if outcome in SUPPRESS:
        # Write first so a partial failure can never leave someone contactable after an opt-out.
        await suppress(store, pid, outcome)
    if outcome == "contacted" and not row["lastContact"]:
        row["lastContact"] = today
    comparable = {k: v for k, v in (old or {}).items() if k not in {"revision", "_mutation"}}
    if old and {**row, "updated": old["updated"]} == comparable:
        return {"prospect": await view(store, slug, old)}
    try:
        row = await store.write(prospect_key(slug, pid), data, old, row)
    except ValueError:
        if outcome in SUPPRESS:
            raise ValueError("This recipient is on the account do-not-contact list. Reload the prospect "
                             "and review its latest revision before recording the outcome.") from None
        raise
    return {"prospect": await view(store, slug, row)}


async def draft_checks(store, slug, pid, draft):
    """What still stands between this draft and the person's yes. Shown when it is saved, and enforced when it is approved."""
    # Every pitch must differ: compare with the drafts saved for the other people in this project.
    listed = await send_log.listed(store, slug + ".prospect.")
    others = [key for key in await listed.prospect_keys(slug + ".prospect.") if not key.endswith(pid)]
    drafts = await send_log.together([lambda key=key: listed.read(key + ".draft") for key in others])
    checked = tools.check_outreach_draft(draft["to"], draft["subject"], draft["body"],
                                         others=[d["body"] for d in drafts if d and isinstance(d.get("body"), str)])
    return {name: checked[name] for name in ("ready", "problems", "warnings")}


async def edit_draft(store, slug, operation, data):
    pid = data.get("prospectId")
    row = await view(store, slug, await require_prospect(store, slug, pid))
    if row["suppressed"] or row["outcome"] == "declined":
        raise ValueError("Contact has stopped for this recipient.")
    if (row["draft"] or {}).get("handoff"):
        raise ValueError(WENT_OUT)
    key = prospect_key(slug, pid)
    draft_key = key + ".draft"
    saved = await store.read(draft_key)
    if operation == "draft_save":
        subject, body = text(data, "subject", 250), text(data, "body", 8000)
        if "\n" in subject or "\r" in subject:
            raise ValueError("The subject must fit on one line.")
        if row["draft"] and (subject, body) == (row["draft"]["subject"], row["draft"]["body"]):
            return {"draft": row["draft"], "checks": await draft_checks(store, slug, pid, row["draft"])}
        updated = {"to": row["email"], "subject": subject, "body": body, "version": uuid.uuid4().hex,
                   "updated": today_utc().isoformat(), "approval": None}
        stored = await store.write(draft_key, data, saved, updated)
        return {"draft": {k: v for k, v in {**work_actions.visible(stored), "approved": False}.items()
                          if k != "approval"}, "checks": await draft_checks(store, slug, pid, stored)}
    draft = row["draft"]
    if not draft or not saved or saved["version"] != draft["version"] or draft["version"] != data.get("version"):
        raise ValueError("Review the latest saved draft before approving.")
    if row.get("closedDraftVersion") == draft["version"]:
        raise ValueError("This draft is closed. Write and review a new draft to follow up.")
    checked = await draft_checks(store, slug, pid, draft)
    if not checked["ready"]:
        raise ValueError(" ".join(checked["problems"]))
    expires = dt.datetime.now(dt.timezone.utc) + dt.timedelta(hours=48)
    updated = {**saved, "approval": {"version": draft["version"], "expiresAt": expires.isoformat()}}
    await store.write(draft_key, data, saved, updated)
    current = await view(store, slug, await require_prospect(store, slug, pid))
    if not current["draft"] or current["draft"]["version"] != draft["version"] or not current["draft"]["approved"]:
        raise ValueError("The draft or recipient changed. Review the prospect again.")
    return {"draft": current["draft"]}


def digest_settings(data):
    enabled = data.get("enabled")
    mute = data.get("muteUnchanged")
    addresses = data.get("recipients")
    if not isinstance(enabled, bool) or not isinstance(mute, bool):
        raise ValueError("Choose whether to enable the digest and mute unchanged weeks.")
    if not isinstance(addresses, list) or len(addresses) > 20:
        raise ValueError("Select up to twenty client recipients for optional email copies.")
    return {"enabled": enabled, "recipients": list(dict.fromkeys(email(a) for a in addresses)), "muteUnchanged": mute}


def today_utc():
    return dt.datetime.now(dt.timezone.utc).date()


def summarize(period_end, review_date, meta, audit_keys, actions, rows):
    start = (period_end - dt.timedelta(days=6)).isoformat()
    end = period_end.isoformat()

    def in_period(value):
        return isinstance(value, str) and start <= value[:10] <= end

    snapshots = list((meta.get("snapshots") or {}).values())
    checks = sum(in_period(d) for d in snapshots)
    audit = sum(in_period(key.rsplit(".", 1)[-1]) for key in audit_keys)

    def recorded_this_week(row, outcome):
        return any(e["outcome"] == outcome and in_period(e["date"]) for e in row.get("outcomeHistory", []))

    placements = sum(recorded_this_week(r, "placement_verified") for r in rows)
    replies = sum(recorded_this_week(r, "replied") for r in rows)
    pending = sum(bool(r["draft"] and not r["draft"]["approved"] and not r["suppressed"]
                       and r.get("closedDraftVersion") != r["draft"]["version"]
                       and r["outcome"] != "declined") for r in rows)
    open_actions = [a for a in actions if a.get("status") in {"open", "in_progress"}]
    action_updates = sum(in_period(a.get("updated_at")) for a in actions)
    next_due = min((a["due_date"] for a in open_actions if isinstance(a.get("due_date"), str)
                    and re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", a["due_date"])), default=None)
    next_check = (f"Next open action due: {next_due}." if next_due else
                  f"Next suggested weekly review: {(review_date + dt.timedelta(days=7)).isoformat()}.")
    preview = {
        "whatChanged": (f"{start} to {end} · AI rounds: {checks}. Site checks: {audit}. Actions updated: {action_updates}. "
                        f"Prospects who replied: {replies}. Placements you verified: {placements}."),
        "needsDecision": f"{pending} outreach drafts await review. {len(open_actions)} project actions are open.",
        "nextCheck": next_check,
    }
    changed = checks or audit or action_updates or placements or replies or any(
        in_period(r["updated"]) or in_period((r["draft"] or {}).get("updated"))
        or any(in_period(e["date"]) for e in r["outcomeHistory"]) for r in rows)
    return preview, bool(changed)


def this_week():
    today = today_utc()
    return today - dt.timedelta(days=today.weekday())


async def issue_is_due(store, base, settings):
    """Does this week's summary still have to be put into the archive?"""
    return (settings["enabled"] and not storage._read_only.get()
            and await store.private.get(f"{base}.issue.{this_week().isoformat()}") is None)


async def digest_state(backend, store, base, settings, meta, audit_keys, actions, archive):
    """`archive`: put this week's summary away when it is not there yet. Only inside the project's turn."""
    today = today_utc()
    rows = await rows_for(store, base)
    live, changed = summarize(today, today, meta, audit_keys, actions, rows)
    prefix = base + ".issue."
    week = this_week()
    key = prefix + week.isoformat()
    current = None
    if settings["enabled"]:
        current = await store.private.get(key)
        if current is None and archive:
            period_end = week - dt.timedelta(days=1)
            preview, had_changes = summarize(period_end, today, meta, audit_keys, actions, rows)
            current = {"week": week.isoformat(), "periodStart": (week - dt.timedelta(days=7)).isoformat(),
                       "periodEnd": period_end.isoformat(), "createdOn": today.isoformat(), "preview": preview,
                       "status": "muted" if settings["muteUnchanged"] and not had_changes else "delivered"}
            current["version"] = hashlib.sha256(json.dumps([base, current], sort_keys=True).encode()).hexdigest()
            # Elect a single private copy even if two Standby instances open this inbox together.
            # After a lost response the same slot recovers its winner before materializing the archive entry.
            election = await work_actions.RevisionStore.open(backend, store.private, "weekly-digest-v1")
            elected = await election.set(base + ".issue-winner." + week.isoformat(), {**current, "revision": 1})
            current = {k: v for k, v in elected.items() if k not in {"_mutation", "revision"}}
            await store.private.set(key, current)
    keys = sorted(await store.private.keys(prefix), reverse=True)
    issues = []
    for start in range(0, len(keys), 12):
        records = await asyncio.gather(*(store.private.get(k) for k in keys[start:start + 12]))
        issues.extend(r for r in records if r and r["status"] == "delivered")
        if len(issues) >= 52:
            break
    return {**work_actions.visible(settings), "delivery": "in_app", "handoffDelivery": "manual", "preview": live, "handoff": HANDOFF,
            "muted": bool(settings["muteUnchanged"] and not changed), "currentIssue": current, "archive": issues[:52]}


async def prepare_handoff(store, base, data):
    settings = await store.read(base + ".weekly-digest") or DEFAULT_DIGEST
    if not settings["enabled"] or data.get("confirmed") is not True:
        raise ValueError("Enable the weekly summary and confirm the exact client copy and recipients first.")
    week = data.get("week")
    if not isinstance(week, str) or not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", week):
        raise ValueError("Choose a delivered weekly issue.")
    issue = await store.private.get(base + ".issue." + week)
    if not issue or issue["status"] != "delivered" or issue["version"] != data.get("version"):
        raise ValueError("Review the current copy of a delivered issue before preparing messages.")
    selected = digest_settings({"enabled": True, "muteUnchanged": False, "recipients": data.get("recipients")})
    addresses = selected["recipients"]
    if not addresses or any(address not in settings["recipients"] for address in addresses):
        raise ValueError("Select recipients from the saved weekly summary settings.")
    blocked = await asyncio.gather(*(store.private.get("suppressed." + prospect_id(address)) for address in addresses))
    if any(blocked):
        raise ValueError("A selected recipient is on the account's do-not-contact list.")
    preview = issue["preview"]
    body = "\n\n".join(preview[k] for k in ("whatChanged", "needsDecision", "nextCheck"))
    subject = f"Weekly project summary · {issue['periodStart']} to {issue['periodEnd']}"
    return {"status": "prepared", "sent": False, "week": week, "version": issue["version"],
            "messages": [{"to": address, "subject": subject, "body": body} for address in addresses]}


async def only_shown(store, slug, data):
    """Citebase keeps some fields itself. Sent back unchanged they are fine; a change to one is not saved in silence."""
    kept = [name for name in SYSTEM_FIELDS if name in data]
    if not kept:
        return
    pid = data.get("id") or prospect_id(email(data.get("email")))
    old = await store.read(prospect_key(slug, pid)) or {}
    for name in kept:
        if data[name] != old.get(name):
            raise ValueError(f"Citebase keeps '{name}' itself, so it cannot be changed here. Leave it out and save again.")


FIELDS = {"prospects_list": (), "digest_get": (), "prospect_save": (*PROSPECT_FIELDS, *SHOWN_FIELDS),
          "draft_save": ("prospectId", "subject", "body", "expected_revision"),
          "draft_approve": ("prospectId", "version", "expected_revision", "confirmed"),
          "digest_save": ("enabled", "recipients", "muteUnchanged", "expected_revision"),
          "digest_handoff": ("week", "version", "recipients", "confirmed")}


async def execute(project, operation, data):
    slug = storage.clean_slug(project)
    backend = await storage.get_backend()
    meta = await backend.get(storage.key(slug, "meta"))
    if meta is None:
        raise ValueError("Choose an existing project.")
    meta, _ = saved_records.meta(meta, slug)
    base = work_actions.prefix(backend, slug)
    if not isinstance(data, dict):
        raise ValueError("Provide the operation fields as an object.")
    work_actions.valid_keys(data, FIELDS.get(operation, tuple(data)))
    store = await Records.open(backend, operation, data)
    if operation in {"digest_get", "digest_save"}:
        actions = (await work_actions.execute(slug, "actions_list", {}))["actions"]
        audit_keys = await backend.keys(storage.key(slug, "audit") + ".")
        key = base + ".weekly-digest"

        async def state(settings, archive):
            return await digest_state(backend, store, base, settings, meta, audit_keys, actions, archive)
        if operation == "digest_get":
            settings = await store.read(key) or DEFAULT_DIGEST
            if await issue_is_due(store, base, settings):
                async def put_away():
                    return await state(await store.read(key) or DEFAULT_DIGEST, True)
                done, shown = await history.in_passing(backend, slug, put_away)
                if done:
                    return shown
            return await state(settings, False)
        async with history.saving(backend, slug):
            settings = await store.read(key) or DEFAULT_DIGEST
            return await state(await store.write(key, data, settings, digest_settings(data)), True)
    async with history.saving(backend, slug):
        if operation == "digest_handoff":
            return await prepare_handoff(store, base, data)
        if operation == "prospects_list":
            left_out = []
            return {"prospects": await rows_for(store, base, left_out), "recipientTypes": list(GUIDANCE),
                    "outcomes": list(OUTCOMES), "guidance": GUIDANCE, **({"left_out": len(left_out)} if left_out else {})}
        if operation == "prospect_save":
            await only_shown(store, base, data)
            return await save_prospect(store, base, {k: v for k, v in data.items() if k in PROSPECT_FIELDS})
        if operation in {"draft_save", "draft_approve"}:
            return await edit_draft(store, base, operation, data)
    raise ValueError("Select a supported outreach operation.")
