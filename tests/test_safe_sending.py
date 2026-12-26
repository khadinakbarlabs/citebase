"""Nobody gets a second email they did not want: one limit and one contact list for all projects, a refusal that costs
nothing, an email nobody is sure about, a mistake taken back, and "stop" in a reply. Every address is made up."""
import datetime as dt
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "connector"))
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tests"))
import backup_records  # noqa: E402
import history  # noqa: E402
import send_log  # noqa: E402
import storage  # noqa: E402
import work_actions  # noqa: E402
import work_citation_outreach as mail  # noqa: E402
import work_contact_steps as steps  # noqa: E402
import work_offpage as offpage  # noqa: E402
import work_outlook_replies as outlook  # noqa: E402
import work_outreach as outreach  # noqa: E402
import work_replies  # noqa: E402
from test_work_outreach import DRAFT, PROSPECT  # noqa: E402

DAY = dt.date(2026, 12, 7)
MODULES = {**{op: mail for op in mail.FIELDS}, **{op: steps for op in steps.FIELDS}, **{op: offpage for op in offpage.FIELDS},
           "outlook_replies_save": outlook, "replies_import": work_replies}


class Sending(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        history._locks.clear()
        self.backend = storage.MemoryBackend()
        storage.set_backend(self.backend)
        self.addCleanup(storage.set_backend, None)
        for project, label in (("alpha", "Alpha shop"), ("bravo", None)):
            await self.backend.set(storage.key(project, "meta"), {"project": project, "label": label, "brand": {"name": project.title()}})
        self.private = await self.backend.private_store()
        self.day = DAY
        clock = patch.object(outreach, "today_utc", lambda: self.day)
        clock.start()
        self.addCleanup(clock.stop)

    async def work(self, op, project="alpha", **data):
        return await MODULES.get(op, outreach).execute(project, op, data)

    def base(self, project="alpha"):
        return work_actions.prefix(self.backend, project)

    async def row(self, pid, project="alpha"):
        return next(r for r in (await self.work("prospects_list", project))["prospects"] if r["id"] == pid)

    async def contact(self, address="ali@example.org", project="alpha", confirm=True):
        row = (await self.work("prospect_save", project, **{**PROSPECT, "email": address}))["prospect"]
        if confirm:
            await self.work("contact_confirm", project, prospectId=row["id"], email=address, confirm=True)
        return row["id"]

    async def approved(self, pid, project="alpha", extra=""):
        previous = (await self.row(pid, project))["draft"]
        body = DRAFT["body"].replace("We have survey data", f"Your page {pid[:12]} {project} {extra} cites {pid[12:20]}. We have survey data", 1)
        draft = (await self.work("draft_save", project, prospectId=pid, subject=DRAFT["subject"], body=body,
                                 expected_revision=previous["revision"] if previous else 0))["draft"]
        await self.work("draft_approve", project, prospectId=pid, version=draft["version"], expected_revision=draft["revision"])
        return draft

    def exact(self, pid, draft):
        return {"prospectId": pid, "confirm": True, **{k: draft[k] for k in ("version", "to", "subject", "body")}}

    async def claim(self, pid, draft, project="alpha", **more):
        return await self.work("outreach_claim", project, **self.exact(pid, draft), **more)

    async def send(self, pid, draft, project="alpha", **more):
        claim = await self.claim(pid, draft, project, **more)
        return await self.work("outreach_finish", project, prospectId=pid, version=draft["version"], claimId=claim["claimId"],
                               messageId="m" + draft["version"][:8])

    async def refusal(self, pid, draft, claim, **changes):
        await self.backend.set(storage.key("alpha", "gmail-refusal", claim), {
            "provider": "gmail", "prospectId": pid, "version": draft["version"], "claimId": claim, "status": "refused",
            "reason": "Gmail does not accept this address.", **changes})

    async def sent_today(self, project="alpha"):
        return (await self.work("outreach_settings", project))["sent_today"]

    async def later(self, pid, draft, project="alpha", seconds=600):
        """The handoff happened ten minutes ago."""
        store = await outreach.Records.open(self.backend, "test", {"n": draft["version"]})
        slot = f"{outreach.prospect_key(self.base(project), pid)}.dispatch.{draft['version']}"
        current = await store.read(slot)
        at = dt.datetime.fromisoformat(current["claimedAt"]) - dt.timedelta(seconds=seconds)
        await store.write(slot, {"expected_revision": current["revision"]}, current, {**current, "claimedAt": at.isoformat()})


class OneMailbox(Sending):
    async def test_the_same_person_is_not_written_to_from_two_projects_without_a_question(self):
        first, other = await self.contact(), await self.contact(project="bravo")
        self.assertEqual(first, other)
        await self.send(first, await self.approved(first))
        draft = await self.approved(other, "bravo")
        shown = await self.work("outreach_prepare", "bravo", prospectId=other, version=draft["version"])
        self.assertEqual(shown["emailedElsewhere"], {"project": "alpha", "name": "Alpha shop", "date": "2026-12-07"})
        with self.assertRaisesRegex(ValueError, "You emailed this person from your project Alpha shop on 2026-12-07"):
            await self.claim(other, draft, "bravo")
        self.assertEqual(await self.sent_today("bravo"), 1)
        self.assertEqual((await self.claim(other, draft, "bravo", anyway=True))["status"], "claimed")

    async def test_an_email_that_is_still_open_counts_as_well(self):
        first, other = await self.contact(), await self.contact(project="bravo")
        await self.claim(first, await self.approved(first))
        with self.assertRaisesRegex(ValueError, "You emailed this person"):
            await self.claim(other, await self.approved(other, "bravo"), "bravo")

    async def test_a_contact_noted_by_hand_in_another_project_counts(self):
        await self.work("prospect_save", **PROSPECT, outcome="contacted", lastContact="2026-12-01")
        other = await self.contact(PROSPECT["email"].lower(), "bravo")
        with self.assertRaisesRegex(ValueError, "on 2026-12-01"):
            await self.claim(other, await self.approved(other, "bravo"), "bravo")

    async def test_after_thirty_days_nobody_is_asked(self):
        first, other = await self.contact(), await self.contact(project="bravo")
        await self.send(first, await self.approved(first))
        self.day = DAY + dt.timedelta(days=31)
        await self.send(other, await self.approved(other, "bravo"), "bravo")

    async def test_an_answer_to_their_own_reply_needs_no_question(self):
        first, other = await self.contact(), await self.contact(project="bravo")
        await self.send(first, await self.approved(first))
        await self.work("prospect_save", "bravo", id=other, outcome="replied", expected_revision=(await self.row(other, "bravo"))["revision"])
        await self.send(other, await self.approved(other, "bravo"), "bravo")

    async def test_the_daily_limit_is_one_for_all_projects(self):
        await self.work("outreach_settings", dailyCap=2, ramp=False)
        self.assertEqual((await self.work("outreach_settings", "bravo"))["cap_today"], 2)
        for number, project in enumerate(("alpha", "bravo")):
            pid = await self.contact(f"p{number}@site{number}.org", project)
            await self.send(pid, await self.approved(pid, project), project)
        last = await self.contact("p3@site3.org", "bravo")
        draft = await self.approved(last, "bravo")
        with self.assertRaisesRegex(ValueError, r"limit \(2\) is reached. It counts the emails of all your projects"):
            await self.claim(last, draft, "bravo")
        shown = await self.work("outreach_prepare", "bravo", prospectId=last, version=draft["version"])
        self.assertIn("limit (2)", shown["hold"])
        self.assertEqual(shown["limits"], {"cap_today": 2, "sent_today": 2, "left_today": 0})

    async def test_the_first_week_counts_from_the_first_email_of_any_project(self):
        pid = await self.contact()
        await self.send(pid, await self.approved(pid))
        self.day = DAY + dt.timedelta(days=2)
        self.assertEqual((await self.work("outreach_settings", "bravo"))["cap_today"], 11)

    async def test_emails_of_the_version_before_count_too(self):
        store = await outreach.Records.open(self.backend, "older", {})
        await store.write(self.base() + ".sent-day.2026-12-07", {}, None, {"sends": [
            {"prospectId": outreach.prospect_id(f"p{n}@x.org"), "followUp": 0, "domain": "x.org"} for n in range(4)]})
        self.assertEqual(await self.sent_today("bravo"), 4)
        for n in range(2):
            pid = await self.contact(f"new{n}@site{n}.org", "bravo")
            draft = await self.approved(pid, "bravo")
            if n:
                with self.assertRaisesRegex(ValueError, r"limit \(5\)"):
                    await self.claim(pid, draft, "bravo")
            else:
                await self.claim(pid, draft, "bravo")
        self.assertEqual(await self.sent_today(), 5)

    async def test_two_projects_at_the_same_moment_share_the_last_place(self):
        await self.work("outreach_settings", dailyCap=1, ramp=False)
        waiting = []
        for number, project in enumerate(("alpha", "bravo")):
            pid = await self.contact(f"p{number}@site{number}.org", project)
            waiting.append((pid, await self.approved(pid, project), project))
        looked = send_log.Account.look.__func__
        ready = [0]

        async def both_look_first(cls, *args, **kwargs):  # both have read the count before either of them adds to it
            import asyncio
            state = await looked(cls, *args, **kwargs)
            ready[0] += 1
            while ready[0] < 2:
                await asyncio.sleep(0)
            return state
        import asyncio
        with patch.object(send_log.Account, "look", classmethod(both_look_first)):
            results = await asyncio.gather(*(self.claim(*one) for one in waiting), return_exceptions=True)
        self.assertEqual(sorted(type(r).__name__ for r in results), ["ValueError", "dict"], results)
        self.assertEqual(await self.sent_today(), 1)

    async def test_nothing_in_the_shared_list_names_a_person(self):
        pid = await self.contact()
        await self.send(pid, await self.approved(pid))
        shared = {k: v for k, v in self.private.data.items() if k.startswith("account.")}
        self.assertTrue(shared)
        self.assertNotIn("example.org", str(shared))


class ClearNo(Sending):
    async def test_a_refused_email_costs_no_send_and_keeps_the_draft(self):
        pid = await self.contact()
        draft = await self.approved(pid)
        claim = (await self.claim(pid, draft))["claimId"]
        await self.refusal(pid, draft, claim)
        state = await self.work("outreach_status", prospectId=pid, version=draft["version"])
        self.assertEqual((state["status"], state["reason"]), ("refused", "Gmail does not accept this address."))
        self.assertEqual(await self.work("outreach_release", prospectId=pid, version=draft["version"], claimId=claim),
                         {"status": "unclaimed", "counted": False})
        self.assertEqual(await self.sent_today(), 0)
        row = await self.row(pid)
        self.assertEqual((row["outcome"], row["draft"]["approved"], row["draft"].get("handoff")), ("new", True, None))
        again = await self.claim(pid, draft)
        self.assertNotEqual(again["claimId"], claim)
        self.assertEqual(await self.sent_today(), 1)

    async def test_a_refusal_of_something_else_is_no_proof(self):
        pid = await self.contact()
        draft = await self.approved(pid)
        claim = (await self.claim(pid, draft))["claimId"]
        for changes in ({"claimId": "f" * 32}, {"version": "e" * 32}, {"prospectId": "a" * 64}, {"status": "maybe"}, {"provider": "mars"}):
            await self.refusal(pid, draft, claim, **changes)
            with self.assertRaisesRegex(ValueError, "Look in your Sent folder first"):
                await self.work("outreach_release", prospectId=pid, version=draft["version"], claimId=claim)
        self.assertEqual(await self.sent_today(), 1)

    async def test_an_approval_that_ends_at_the_last_moment_costs_nothing(self):
        pid = await self.contact()
        draft = await self.approved(pid)
        real = offpage.reserve_send

        async def stop_arrives(*args, **kwargs):
            done = await real(*args, **kwargs)
            await self.private.set("suppressed." + pid, {"reason": "opted_out", "date": "2026-12-07"})
            return done
        with patch.object(offpage, "reserve_send", stop_arrives), self.assertRaisesRegex(ValueError, "do-not-contact list"):
            await self.claim(pid, draft)
        self.assertEqual(await self.sent_today(), 0)

    async def test_the_true_reason_is_said(self):
        pid = await self.contact(confirm=False)
        draft = await self.approved(pid)
        with self.assertRaisesRegex(ValueError, "Confirm that this address is right"):
            await self.claim(pid, draft)
        await self.work("contact_confirm", prospectId=pid, email="ali@example.org", confirm=True)
        await self.work("draft_save", prospectId=pid, subject="Another", body=DRAFT["body"], expected_revision=(await self.row(pid))["draft"]["revision"])
        with self.assertRaisesRegex(ValueError, "changed after you opened it"):
            await self.claim(pid, draft)
        changed = (await self.row(pid))["draft"]
        with self.assertRaisesRegex(ValueError, "Your yes for this draft is missing"):
            await self.claim(pid, changed)
        await self.work("dnc_save", entry="ali@example.org")
        with self.assertRaisesRegex(ValueError, "do-not-contact list"):
            await self.claim(pid, changed)


class NobodyKnows(Sending):
    async def open_one(self):
        pid = await self.contact()
        draft = await self.approved(pid)
        return pid, draft, (await self.claim(pid, draft))["claimId"]

    async def test_an_unconfirmed_email_has_its_own_state_and_blocks_a_second_one(self):
        pid, draft, claim = await self.open_one()
        row = await self.row(pid)
        self.assertEqual(row["draft"]["handoff"], "unconfirmed")
        self.assertEqual(offpage.bucket(row, DAY), "waiting_mail_app")
        for op, data in (("draft_save", {"subject": "New", "body": DRAFT["body"], "expected_revision": row["draft"]["revision"]}),
                         ("draft_approve", {"version": draft["version"], "expected_revision": row["draft"]["revision"]})):
            with self.assertRaisesRegex(ValueError, "does not know whether the last email"):
                await self.work(op, prospectId=pid, **data)
        with self.assertRaisesRegex(ValueError, "handed to your mail before"):
            await self.claim(pid, draft)

    async def test_the_question_stays_when_the_approval_is_too_old(self):
        pid, draft, claim = await self.open_one()
        store = await outreach.Records.open(self.backend, "old", {})
        key = outreach.prospect_key(self.base(), pid) + ".draft"
        saved = await store.read(key)
        await store.write(key, {"expected_revision": saved["revision"]}, saved, {
            **saved, "approval": {"version": draft["version"], "expiresAt": "2020-01-01T00:00:00+00:00"}})
        self.assertEqual(offpage.bucket(await self.row(pid), DAY), "waiting_mail_app")

    async def test_no_it_did_not_go_out_opens_the_draft_again_and_keeps_the_count(self):
        pid, draft, claim = await self.open_one()
        args = {"prospectId": pid, "version": draft["version"], "claimId": claim}
        with self.assertRaisesRegex(ValueError, "a moment ago"):
            await self.work("outreach_release", **args, notSent=True)
        await self.later(pid, draft)
        with self.assertRaisesRegex(ValueError, "Look in your Sent folder first"):
            await self.work("outreach_release", **args)
        self.assertEqual(await self.work("outreach_release", **args, notSent=True), {"status": "unclaimed", "counted": True})
        self.assertEqual(await self.sent_today(), 1)
        self.assertEqual(await self.work("outreach_status", prospectId=pid, version=draft["version"]), {"status": "unclaimed"})
        self.assertEqual(offpage.bucket(await self.row(pid), DAY), "to_send")
        with self.assertRaisesRegex(ValueError, "did not go out"):
            await self.work("outreach_finish", **args, sentByMe=True)
        await self.send(pid, draft)

    async def test_a_receipt_that_comes_after_the_no_still_counts_as_sent(self):
        pid, draft, claim = await self.open_one()
        await self.later(pid, draft)
        await self.work("outreach_release", prospectId=pid, version=draft["version"], claimId=claim, notSent=True)
        await self.work("outreach_finish", prospectId=pid, version=draft["version"], claimId=claim, messageId="late1")
        self.assertEqual((await self.row(pid))["outcome"], "contacted")

    async def test_an_email_with_a_receipt_is_never_put_back(self):
        pid, draft, claim = await self.open_one()
        await self.later(pid, draft)
        await self.backend.set(storage.key("alpha", "gmail-receipt", claim), {
            "provider": "gmail", "prospectId": pid, "claimId": claim, "version": draft["version"], "status": "provider_accepted", "messageId": "gm1"})
        with self.assertRaisesRegex(ValueError, "did go out"):
            await self.work("outreach_release", prospectId=pid, version=draft["version"], claimId=claim, notSent=True)


class TakenBack(Sending):
    async def test_a_wrong_email_sent_can_be_undone(self):
        pid = await self.contact()
        draft = await self.approved(pid)
        row = await self.row(pid)
        await self.work("prospect_save", id=pid, outcome="contacted", expected_revision=row["revision"])
        self.assertEqual((await self.row(pid))["undoSent"]["outcome"], "new")
        back = (await self.work("outreach_undo", prospectId=pid))["prospect"]
        self.assertEqual((back["outcome"], back["lastContact"], back.get("undoSent"), back["draft"]["version"], back["draft"]["approved"]),
                         ("new", "", None, draft["version"], True))
        self.assertEqual([e["outcome"] for e in back["outcomeHistory"]], ["new"])
        await self.send(pid, draft)

    async def test_yes_it_was_sent_can_be_undone_and_the_email_goes_out_once(self):
        pid = await self.contact()
        draft = await self.approved(pid)
        claim = (await self.claim(pid, draft))["claimId"]
        await self.work("outreach_finish", prospectId=pid, version=draft["version"], claimId=claim, sentByMe=True)
        back = (await self.work("outreach_undo", prospectId=pid, version=draft["version"]))["prospect"]
        self.assertEqual((back["outcome"], back["draft"]["handoff"]), ("new", "unconfirmed"))  # it can still be on its way
        with self.assertRaisesRegex(ValueError, "handed to your mail before"):
            await self.claim(pid, draft)
        await self.later(pid, draft)
        await self.work("outreach_finish", prospectId=pid, version=draft["version"], claimId=claim, sentByMe=True)
        await self.work("outreach_undo", prospectId=pid, version=draft["version"])
        self.assertEqual((await self.row(pid))["outcome"], "new")
        await self.send(pid, draft)
        with self.assertRaisesRegex(ValueError, "receipt"):
            await self.work("outreach_undo", prospectId=pid)

    async def test_after_an_answer_there_is_nothing_to_undo(self):
        pid = await self.contact()
        for outcome in ("contacted", "replied"):
            await self.work("prospect_save", id=pid, outcome=outcome, expected_revision=(await self.row(pid))["revision"])
        with self.assertRaisesRegex(ValueError, "nothing to take back"):
            await self.work("outreach_undo", prospectId=pid)


class TypedDate(Sending):
    async def test_a_typed_date_is_saved(self):
        pid = await self.contact()
        for day, outcome in (("2026-11-20", "contacted"), ("2026-11-25", "contacted")):
            await self.work("prospect_save", id=pid, outcome=outcome, lastContact=day, expected_revision=(await self.row(pid))["revision"])
            self.assertEqual((await self.row(pid))["lastContact"], day)
        with self.assertRaisesRegex(ValueError, "future"):
            await self.work("prospect_save", id=pid, lastContact="2027-01-01", expected_revision=(await self.row(pid))["revision"])

    async def test_never_before_an_email_citebase_sent(self):
        pid = await self.contact()
        await self.send(pid, await self.approved(pid))
        self.day = DAY + dt.timedelta(days=60)
        with self.assertRaisesRegex(ValueError, "sent this person an email on 2026-12-07"):
            await self.work("prospect_save", id=pid, lastContact="2026-12-01", expected_revision=(await self.row(pid))["revision"])
        await self.work("prospect_save", id=pid, lastContact="2027-01-10", expected_revision=(await self.row(pid))["revision"])
        self.assertEqual((await self.row(pid))["lastContact"], "2027-01-10")


class ByHand(Sending):
    async def test_an_address_typed_in_by_hand_is_confirmed_first(self):
        pid = await self.contact(confirm=False)
        for bad in ({}, {"email": "ali@example.org"}, {"email": "other@example.org", "confirm": True}):
            with self.assertRaisesRegex(ValueError, "letter by letter"):
                await self.work("contact_confirm", prospectId=pid, **bad)
        row = (await self.work("contact_confirm", prospectId=pid, email="ali@example.org", confirm=True))["prospect"]
        self.assertTrue(row["citationVerified"])
        await self.send(pid, await self.approved(pid))

    async def test_a_draft_says_its_gaps_when_it_is_saved(self):
        pid = await self.contact()
        saved = await self.work("draft_save", prospectId=pid, subject="Hello", body="Hi [name], look at this.", expected_revision=0)
        self.assertFalse(saved["checks"]["ready"])
        self.assertIn("brackets", " ".join(saved["checks"]["problems"]))
        good = await self.work("draft_save", prospectId=pid, **DRAFT, expected_revision=saved["draft"]["revision"])
        self.assertTrue(good["checks"]["ready"], good)


class Replies(Sending):
    def reply(self, pid, kind, day="2026-12-08", number=1):
        return {"prospectId": pid, "from": "ali@example.org", "subject": "RE: Survey", "receivedDate": day + "T08:00:00Z", "snippet": "…",
                "messageId": f"<r{number}@example.org>", "threadId": "AAQk=", "classification": kind}

    async def no_stop(self, pid, project="alpha"):
        """The person read the reply that the contact shows and says it did not mean stop."""
        return await self.work("reply_decide", project, prospectId=pid, stop=False, reply=(await self.row(pid, project))["hold"]["reply"])

    async def answered(self, kind, project="alpha"):
        pid = await self.contact(project=project)
        await self.send(pid, await self.approved(pid, project), project)
        self.day = DAY + dt.timedelta(days=5)
        return pid, await self.work("outlook_replies_save", project, replies=[self.reply(pid, kind)])

    async def test_stop_stops_everywhere(self):
        pid, saved = await self.answered("unsubscribe")
        self.assertEqual(saved["stopped"], 1)
        row = await self.row(pid)
        self.assertEqual((row["outcome"], row["suppressed"], row["nextFollowUp"], row["lastReply"]["classification"]),
                         ("opted_out", True, None, "unsubscribe"))
        await self.work("prospect_save", "bravo", **PROSPECT)
        with self.assertRaisesRegex(ValueError, "Contact has stopped"):
            await self.approved(pid, "bravo")

    async def test_an_address_that_does_not_exist_stops_too(self):
        pid, saved = await self.answered("bounced")
        self.assertEqual(((await self.row(pid))["outcome"], (await self.row(pid))["suppressed"]), ("hard_bounce", True))

    async def test_an_unclear_reply_holds_the_next_email_until_it_is_read(self):
        pid, saved = await self.answered("maybe_stop")
        self.assertEqual((saved["to_read"], (await self.row(pid))["outcome"]), (1, "replied"))
        self.assertEqual(offpage.bucket(await self.row(pid), self.day), "to_reply")
        draft = await self.approved(pid, extra="again")
        with self.assertRaisesRegex(ValueError, "may ask you to stop"):
            await self.claim(pid, draft)
        await self.no_stop(pid)
        self.assertNotIn("hold", await self.row(pid))
        await self.claim(pid, draft)

    async def test_yes_it_meant_stop(self):
        pid, _ = await self.answered("maybe_stop")
        await self.work("reply_decide", prospectId=pid, stop=True)
        row = await self.row(pid)
        self.assertEqual((row["outcome"], row["suppressed"], "hold" in row), ("opted_out", True, False))

    async def test_a_link_that_is_live_stays_live_and_nobody_writes_again(self):
        for number, save in enumerate((lambda pid: self.work("outlook_replies_save", replies=[self.reply(pid, "unsubscribe")]),
                                       lambda pid: self.work("replies_import", replies=[{
                                           "prospectId": pid, "from": f"p{number}@site{number}.org", "receivedDate": "2026-12-07",
                                           "messageId": "a1", "classification": "unsubscribe"}]))):
            pid = await self.contact(f"p{number}@site{number}.org")
            await self.work("prospect_save", id=pid, outcome="placement_verified", proofUrl="https://example.org/a",
                            expected_revision=(await self.row(pid))["revision"])
            await save(pid)
            row = await self.row(pid)
            self.assertEqual((row["outcome"], row["suppressed"]), ("placement_verified", True), number)

    async def test_a_reply_that_is_no_longer_stored_is_not_handled_twice(self):
        pid, _ = await self.answered("other")
        with patch.object(outlook, "MAX_STORED", 1):
            await self.work("outlook_replies_save", replies=[self.reply(pid, "auto_reply", "2026-12-10", 2)])
            again = await self.work("outlook_replies_save", replies=[self.reply(pid, "other")])
        self.assertEqual(again["added"], 0)

    async def test_an_older_answer_never_hides_a_newer_stop(self):
        pid = await self.contact()
        await self.send(pid, await self.approved(pid))
        self.day = DAY + dt.timedelta(days=9)
        await self.work("outlook_replies_save", replies=[self.reply(pid, "unsubscribe", "2026-12-14", 2), self.reply(pid, "other", "2026-12-09", 1)])
        self.assertEqual((await self.row(pid))["outcome"], "opted_out")


    async def test_an_unclear_reply_holds_the_emails_of_every_project(self):
        pid, _ = await self.answered("maybe_stop")
        await self.contact(project="bravo")
        self.day = DAY + dt.timedelta(days=45)  # so long ago that the other project would not ask about it
        draft = await self.approved(pid, "bravo")
        self.assertEqual((await self.row(pid, "bravo"))["hold"]["reason"], "maybe_stop")
        self.assertIn("may ask you to stop", (await self.work("outreach_prepare", "bravo", prospectId=pid, version=draft["version"]))["hold"])
        with self.assertRaisesRegex(ValueError, "may ask you to stop"):
            await self.claim(pid, draft, "bravo", anyway=True)
        await self.no_stop(pid, "bravo")
        self.assertNotIn("hold", await self.row(pid))
        self.assertNotIn("hold", await self.row(pid, "bravo"))
        await self.claim(pid, draft, "bravo")

    async def test_an_answer_counts_only_for_the_reply_that_was_read(self):
        pid, _ = await self.answered("maybe_stop")
        draft, seen = await self.approved(pid, extra="again"), await self.row(pid)
        await self.work("outlook_replies_save", replies=[self.reply(pid, "maybe_stop", "2026-12-09", 2)])
        for wrong, said in (({}, "which reply"), ({"reply": seen["hold"]["reply"]}, "Another reply came in"),
                            ({"reply": (await self.row(pid))["hold"]["reply"], "expected_revision": seen["revision"]}, "")):
            with self.assertRaisesRegex(ValueError, said):
                await self.work("reply_decide", prospectId=pid, stop=False, **wrong)
            with self.assertRaisesRegex(ValueError, "may ask you to stop"):
                await self.claim(pid, draft)
        await self.no_stop(pid)
        await self.claim(pid, draft)

    async def test_a_colleague_who_may_mean_stop_waits_too_and_is_stopped_with_the_contact(self):
        for stop in (False, True):
            ali, jo = [await self.contact(f"{name}@{stop}.org".lower()) for name in ("ali", "jo")]
            await self.send(ali, await self.approved(ali))
            await self.work("outlook_replies_save", replies=[{**self.reply(ali, "maybe_stop", number=stop), "from": f"jo@{stop}.org".lower()}])
            self.assertIn("hold", await self.row(jo))
            if stop:
                await self.work("reply_decide", prospectId=ali, stop=True)
            else:
                await self.no_stop(ali)
            row = await self.row(jo)
            self.assertEqual((row["suppressed"], "hold" in row), (stop, False))

    async def test_a_question_about_one_contact_never_wipes_out_another(self):
        ali, jo = await self.contact(), await self.contact("jo@example.org", project="bravo")
        await self.send(ali, await self.approved(ali))
        await self.work("outlook_replies_save", "bravo", replies=[{**self.reply(jo, "maybe_stop"), "from": "jo@example.org"}])
        await self.work("outlook_replies_save", replies=[{**self.reply(ali, "maybe_stop", number=2), "from": "jo@example.org"}])
        await self.no_stop(ali)
        self.assertNotIn("hold", await self.row(ali))
        self.assertIn("hold", await self.row(jo, "bravo"))
        await self.no_stop(jo, "bravo")
        self.assertNotIn("hold", await self.row(jo, "bravo"))

    async def test_an_old_bounce_of_somebody_who_answered_later_changes_nothing(self):
        pid = await self.contact()
        await self.send(pid, await self.approved(pid))
        rows = [self.reply(pid, "bounced", "2026-12-07", 1), self.reply(pid, "other", "2026-12-08", 2)]
        await self.private.set(self.base() + ".outlook-replies", {"replies": [{**r, "source": "outlook"} for r in rows]})
        self.assertEqual((await self.work("outlook_replies_save", replies=rows))["stopped"], 0)
        self.assertFalse((await self.row(pid))["suppressed"])

    async def test_a_hold_that_comes_in_while_sending_stops_the_email(self):
        pid = await self.contact()
        draft, reserve = await self.approved(pid), offpage.reserve_send

        async def slow(store, *args, **more):
            done = await reserve(store, *args, **more)
            await outreach.hold(store, pid, {"reason": "maybe_stop", "date": "2026-12-07", "reply": "a" * 16})
            return done
        with patch.object(offpage, "reserve_send", slow), self.assertRaisesRegex(ValueError, "may ask you to stop"):
            await self.claim(pid, draft)
        self.assertEqual((await self.work("outreach_status", prospectId=pid, version=draft["version"]))["status"], "unclaimed")

    async def test_stop_said_in_one_project_ends_the_question_everywhere(self):
        pid, _ = await self.answered("maybe_stop")
        await self.contact(project="bravo")
        await self.work("reply_decide", "bravo", prospectId=pid, stop=True)
        for project in ("alpha", "bravo"):
            row = await self.row(pid, project)
            self.assertEqual((row["suppressed"], "hold" in row), (True, False), project)

    async def test_a_hold_in_a_backup_counts_until_the_account_knows_better(self):
        pid, _ = await self.answered("maybe_stop")
        await self.private.delete(outreach.hold_key(pid))
        self.assertEqual((await self.row(pid))["hold"]["reason"], "maybe_stop")
        with self.assertRaisesRegex(ValueError, "may ask you to stop"):
            await self.claim(pid, await self.approved(pid, extra="again"))

    async def test_a_stop_that_an_earlier_version_overlooked_is_caught_up_once(self):
        for old, now in (("other", "unsubscribe"), ("bounced", "bounced"), ("other", "maybe_stop")):
            pid = await self.contact(f"{old}-{now}@{old}-{now}.org")
            await self.send(pid, await self.approved(pid))
            key = self.base() + ".outlook-replies"
            await self.private.set(key, {"replies": [{**self.reply(pid, old), "source": "outlook"}]})
            await self.work("outlook_replies_save", replies=[])  # what opening the Outreach page does
            saved = await self.work("outlook_replies_save", replies=[self.reply(pid, now)])
            row = await self.row(pid)
            self.assertEqual((saved["added"], row["suppressed"], "hold" in row), (0, now != "maybe_stop", now == "maybe_stop"), now)
            self.assertEqual((await self.private.get(key))["replies"][0]["classification"], now)
            if now == "maybe_stop":  # read and answered: the same reply does not ask again
                await self.no_stop(pid)
                await self.work("outlook_replies_save", replies=[self.reply(pid, now)])
                self.assertNotIn("hold", await self.row(pid))

    async def test_a_colleague_who_says_stop_is_left_alone_too(self):
        pid = await self.contact("editor@example.org")
        await self.send(pid, await self.approved(pid))
        await self.work("outlook_replies_save", replies=[{**self.reply(pid, "unsubscribe"), "from": "jane@example.org"}])
        for address in ("editor@example.org", "jane@example.org"):
            row = (await self.work("prospect_save", "bravo", **{**PROSPECT, "email": address}))["prospect"]
            self.assertTrue(row["suppressed"], address)
        other = await self.contact("ann@other.org")
        await self.send(other, await self.approved(other))
        await self.work("outlook_replies_save", replies=[{**self.reply(other, "bounced", number=7), "from": "mailer-daemon@other.org"}])
        self.assertIsNone(await self.private.get("suppressed." + outreach.prospect_id("mailer-daemon@other.org")))

    async def test_a_noted_stop_counts_whatever_the_contact_looked_like(self):
        noted = {"from": "ali@example.org", "receivedDate": "2026-12-07", "messageId": "a1"}
        pid = await self.contact()  # nobody knew that an email went out
        self.assertEqual(len((await self.work("replies_import", replies=[{**noted, "prospectId": pid, "classification": "other"}]))["skipped"]), 1)
        await self.work("replies_import", replies=[{**noted, "prospectId": pid, "classification": "unsubscribe"}])
        self.assertTrue((await self.row(pid))["suppressed"])

    async def test_a_reply_that_is_read_again_and_does_say_stop_counts(self):
        pid = await self.contact()
        await self.send(pid, await self.approved(pid))
        for kind in ("other", "unsubscribe", "unsubscribe"):
            await self.work("replies_import", replies=[{"prospectId": pid, "from": "ali@example.org", "receivedDate": "2026-12-07",
                                                        "messageId": "a1", "classification": kind}])
        self.assertTrue((await self.row(pid))["suppressed"])


class EarlierEmail(Sending):
    async def changed_while_open(self):
        """An earlier version let people change a draft whose email nobody was sure about."""
        pid = await self.contact()
        first = await self.approved(pid)
        claim = (await self.claim(pid, first))["claimId"]
        await self.later(pid, first)
        store = await outreach.Records.open(self.backend, "old", {})
        key = outreach.prospect_key(self.base(), pid) + ".draft"
        saved = await store.read(key)
        await store.write(key, {"expected_revision": saved["revision"]}, saved, {
            **saved, "version": "c" * 32, "approval": {"version": "c" * 32, "expiresAt": "2099-01-01T00:00:00+00:00"}})
        return pid, first, claim, (await self.row(pid))["draft"]

    async def test_the_question_about_it_comes_first(self):
        pid, first, claim, now = await self.changed_while_open()
        self.assertNotEqual(first["version"], now["version"])
        for op in ("outreach_prepare", "outreach_claim"):
            data = self.exact(pid, now) if op == "outreach_claim" else {"prospectId": pid, "version": now["version"]}
            with self.assertRaisesRegex(ValueError, "earlier email to this person may have gone out"):
                await self.work(op, **data)
        state = await self.work("outreach_status", prospectId=pid, version=now["version"])
        self.assertEqual((state["status"], state["version"], state["claimId"], state["onItsWay"]), ("claimed", first["version"], claim, False))

    async def test_no_opens_the_new_text(self):
        pid, first, claim, now = await self.changed_while_open()
        await self.work("outreach_release", prospectId=pid, version=first["version"], claimId=claim, notSent=True)
        self.assertEqual((await self.claim(pid, now))["status"], "claimed")

    async def test_yes_makes_the_new_text_a_follow_up(self):
        pid, first, claim, now = await self.changed_while_open()
        await self.work("outreach_finish", prospectId=pid, version=first["version"], claimId=claim, sentByMe=True)
        self.assertEqual((await self.row(pid))["outcome"], "contacted")
        with self.assertRaisesRegex(ValueError, "next follow-up is due"):
            await self.claim(pid, now)


class AnotherAccount(Sending):
    async def test_emails_of_a_project_that_came_from_another_account_count_today(self):
        for number in range(3):
            pid = await self.contact(f"p{number}@site{number}.org")
            await self.send(pid, await self.approved(pid))
        for key in [k for k in self.private.data if k.startswith(send_log.LOG)]:
            await self.private.delete(key)
        self.assertEqual(await self.sent_today(), 3)


class Backup(unittest.TestCase):
    def test_the_new_notes_come_back_from_a_backup(self):
        class Into:
            project = "x"
        pid = outreach.prospect_id("ali@example.org")
        slot = {"claimId": "a" * 32, "status": "released", "claimedAt": "2026-12-07T09:00:00+00:00", "releasedBy": "person", "revision": 2}
        self.assertEqual(backup_records.read(f"prospect.{pid}.dispatch.{'b' * 32}", slot, Into)[2]["status"], "released")
        row = {"email": "ali@example.org", "recipientType": "editor", "outcome": "replied", "sourceUrl": "https://example.org/a",
               "hold": {"reason": "maybe_stop", "date": "2026-12-08", "reply": "a" * 16, "people": [pid]}, "revision": 1}
        self.assertEqual(backup_records.read(f"prospect.{pid}", row, Into)[2]["hold"], row["hold"])
        self.assertIsNone(backup_records.read("gmail-refusal." + "a" * 32, {}, Into))
        self.assertIsNone(backup_records.read("outlook-checked", {}, Into))


if __name__ == "__main__":
    unittest.main()
