"""Small answers only the person can give about one contact: this address is right, that email did not go out after all,
this reply does or does not mean stop."""
from __future__ import annotations

import history
import storage
import work_actions
import work_outreach as outreach

FIELDS = {"contact_confirm": ("prospectId", "email", "confirm"), "outreach_undo": ("prospectId", "version"),
          "reply_decide": ("prospectId", "stop", "reply", "expected_revision")}
NOT_YOURS = "Your mail service gave a receipt for this email, so it did go out. That cannot be taken back."


async def confirm_address(store, base, row, data):
    """An address the person typed in themselves may be written to once they say it is right."""
    if data.get("confirm") is not True or data.get("email") != row["email"]:
        raise ValueError("Read the address to the person, letter by letter, and send it with confirm: true once they say it is right.")
    shown = await outreach.view(store, base, row)
    if shown["suppressed"]:
        raise ValueError("This person is on your do-not-contact list. Citebase does not write to them again.")
    if not shown["citationVerified"]:
        await store.private.set(outreach.prospect_key(base, row["id"]) + ".citation", {
            "email": row["email"], "sourceUrl": row["sourceUrl"], "url": row["sourceUrl"], "kind": "confirmed",
            "name": "Address confirmed by you", "confirmedOn": outreach.today_utc().isoformat()})
    return {"prospect": await outreach.view(store, base, row)}


async def undo_sent(backend, store, base, project, row, data):
    """"Email sent" was a mistake: the contact is again what it was before. An email with a receipt stays sent."""
    import work_citation_outreach as mail
    version, before = row.get("closedDraftVersion"), row.get("undoSent")
    if data.get("version") not in (None, version):
        raise ValueError("Something newer happened with this contact. Open it again to see where it stands.")
    slot = f"{outreach.prospect_key(base, row['id'])}.dispatch.{version}" if version else None
    current = await store.read(slot) if slot else None
    if current and (current.get("messageId") or await mail.provider_receipt(backend, project, row["id"], version, current["claimId"])):
        raise ValueError(NOT_YOURS)
    if row["outcome"] != "contacted" or not isinstance(before, dict):
        raise ValueError("There is nothing to take back here: this contact was not marked as sent by hand.")
    if current and current.get("status") == "sent_by_person":
        if mail.on_its_way(current):  # too early to know that it is not in the Sent folder: the question comes back
            await store.write(slot, {"expected_revision": current["revision"]}, current, {
                **work_actions.visible(current), "status": outreach.OPEN_HANDOFF})
        else:
            await mail.put_back(store, base, slot, current, "person", uncount=False)
    history_rows = list(row.get("outcomeHistory") or [])
    if before.get("outcome") != "contacted" and history_rows and history_rows[-1].get("outcome") == "contacted":
        history_rows.pop()
    restored = {**work_actions.visible(row), **before, "outcomeHistory": history_rows, "updated": outreach.today_utc().isoformat()}
    restored = {k: v for k, v in restored.items() if k != "undoSent" and not (k == "followUps" and v is None)}
    restored = {**restored, "outcomeDate": restored.get("outcomeDate") or restored["updated"], "lastContact": restored.get("lastContact") or ""}
    saved = await store.write(outreach.prospect_key(base, row["id"]), {"expected_revision": row["revision"]}, row, restored)
    return {"prospect": await outreach.view(store, base, saved)}


async def decide(store, base, row, data):
    """The person read a reply that may ask to stop, and says what it meant."""
    if not isinstance(data.get("stop"), bool):
        raise ValueError("Send stop: true when they asked not to be written to again, or stop: false when they did not.")
    waiting = await outreach.held(store, row)
    if not data["stop"]:
        if not waiting:
            return {"prospect": await outreach.view(store, base, row)}
        if waiting.get("reply") and data.get("reply") is None:
            raise ValueError("Say which reply this is about: send the `reply` value from this contact's `hold`.")
        if waiting.get("reply") and data["reply"] != waiting["reply"]:
            raise ValueError("Another reply came in that may ask you to stop. Read it in your own mail, open this contact again and answer then.")
    fields = {"id": row["id"], "expected_revision": data.get("expected_revision", row["revision"]),
              **({"outcome": "opted_out"} if data["stop"] else {})}
    await outreach.save_prospect(store, base, fields, system={"hold": None})
    if waiting:  # only now that the answer is saved, and after a "stop" is on the do-not-contact list
        for pid in waiting.get("people", []) if data["stop"] else []:
            await outreach.suppress(store, pid, "opted_out")
        await outreach.answered(store, row["id"], waiting)
    return {"prospect": await outreach.view(store, base, await outreach.require_prospect(store, base, row["id"]))}


async def execute(project, operation, data):
    slug = storage.clean_slug(project)
    backend = await storage.get_backend()
    if await backend.get(storage.key(slug, "meta")) is None:
        raise ValueError("Choose an existing project.")
    if operation not in FIELDS:
        raise ValueError("Select a supported contact step.")
    work_actions.valid_keys(data, FIELDS[operation])
    base = work_actions.prefix(backend, slug)
    store = await outreach.Records.open(backend, operation, data)
    async with history.saving(backend, slug):
        row = await outreach.require_prospect(store, base, data.get("prospectId"))
        if operation == "contact_confirm":
            return await confirm_address(store, base, row, data)
        if operation == "outreach_undo":
            return await undo_sent(backend, store, base, slug, row, data)
        return await decide(store, base, row, data)
