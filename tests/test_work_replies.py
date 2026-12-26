"""Replies found by the user's own assistant in their own mailbox, handed to Citebase (connector/work_replies.py)."""
import datetime as dt
import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "connector"))
import storage  # noqa: E402
import work_offpage as offpage  # noqa: E402
import work_outreach as outreach  # noqa: E402
import work_replies as replies  # noqa: E402
import test_work_offpage  # noqa: E402  (module import, so its tests are not collected twice)

FLOW = test_work_offpage.SendFlowTests

LATER = dt.date(2026, 12, 9)


def reply(**extra):
    base = {"from": "ali@example.org", "subject": "Re: Survey for your review", "receivedDate": "2026-12-09",
            "snippet": "Sounds good, send the data.", "messageId": "18c0ffee", "threadId": "t-1",
            "classification": "interested"}
    return {**base, **extra}


class ParseTests(unittest.TestCase):
    def test_snippet_is_cleaned_and_capped(self):
        got = replies.parse_reply(reply(snippet="Hi\x00 there\n\n" + "x" * 400, subject="Re:\tHello\r\n"), LATER)
        self.assertTrue(got["snippet"].startswith("Hi there xx"))
        self.assertLessEqual(len(got["snippet"]), replies.SNIPPET + 1)
        self.assertEqual(got["subject"], "Re: Hello")
        self.assertEqual(got["from"], "ali@example.org")

    def test_dates(self):
        self.assertEqual(replies.received_date("2026-12-09T23:30:00-05:00", LATER), "2026-12-09")  # capped at today
        self.assertEqual(replies.received_date("2026-12-08T10:00:00Z", LATER), "2026-12-08")
        for bad in ("2026-13-01", "yesterday", "2027-01-05", 20261209):
            with self.assertRaises(ValueError):
                replies.received_date(bad, LATER)

    def test_rejects_bad_input(self):
        bad = [reply(classification="yes please"), reply(**{"from": "not an email"}), reply(messageId=""),
               reply(messageId="has spaces in it"), reply(prospectId="nope"), {**reply(), "body": "full text"},
               reply(snippet=123)]
        for item in bad:
            with self.assertRaises(ValueError):
                replies.parse_reply(item, LATER)

    def test_outcome_rules(self):
        contacted = {"outcome": "contacted", "suppressed": False}
        self.assertEqual(replies.next_outcome(contacted, "interested"), "replied")
        self.assertEqual(replies.next_outcome(contacted, "asked_price"), "paid_offer")
        self.assertIsNone(replies.next_outcome(contacted, "auto_reply"))
        self.assertIsNone(replies.next_outcome({**contacted, "outcome": "placement_verified"}, "not_interested"))
        self.assertIsNone(replies.next_outcome({**contacted, "outcome": "paid_offer"}, "interested"))  # user decides
        self.assertEqual(replies.next_outcome({**contacted, "outcome": "paid_offer"}, "unsubscribe"), "opted_out")
        self.assertIsNone(replies.next_outcome({**contacted, "suppressed": True}, "interested"))


class ReplyFlowTests(unittest.IsolatedAsyncioTestCase):
    asyncSetUp = FLOW.asyncSetUp
    work = FLOW.work
    row = FLOW.row
    ready = FLOW.ready
    approve = FLOW.approve
    send = FLOW.send

    async def replies(self, op, data):
        return await replies.execute("alpha", op, data)

    async def sent(self, address="ali@example.org"):
        pid = await self.ready(address)
        draft = await self.approve(pid)
        await self.send(pid, draft)
        return pid, draft

    async def test_to_check_lists_sent_outreach_without_replies(self):
        pid, draft = await self.sent()
        await self.ready("new@other.org")  # never sent: not listed
        got = await self.replies("replies_to_check", {})
        self.assertEqual(len(got["toCheck"]), 1)
        item = got["toCheck"][0]
        self.assertEqual((item["prospectId"], item["to"], item["subject"], item["sentDate"]),
                         (pid, "ali@example.org", draft["subject"], "2026-12-07"))
        self.assertEqual(item["messageId"], "m" + draft["version"][:8])
        self.assertEqual(item["search"]["gmail"], "from:ali@example.org after:2026/12/07")
        self.assertIn("Outlook", got["next"])
        with self.assertRaises(ValueError):
            await self.replies("replies_to_check", {"extra": 1})

    async def test_import_marks_replied_stops_follow_ups_and_keeps_provenance(self):
        pid, _ = await self.sent()
        self.assertEqual((await self.row(pid))["nextFollowUp"], "2026-12-11")
        self.day = LATER
        got = await self.replies("replies_import", {"provider": "gmail", "replies": [reply(prospectId=pid)]})
        self.assertEqual((got["imported"], got["skipped"], got["paidOffers"]), (1, [], []))
        row = await self.row(pid)
        self.assertEqual((row["outcome"], row["nextFollowUp"]), ("replied", None))
        self.assertEqual(row["lastReply"], {"date": "2026-12-09", "classification": "interested",
                                            "source": "user_assistant", "observedOn": "2026-12-09"})
        saved = await self.private.get(outreach.prospect_key(self.base, pid) + ".replies")
        self.assertEqual(saved["items"][0]["provider"], "gmail")
        self.assertEqual(saved["items"][0]["source"], "user_assistant")
        self.assertEqual((await self.replies("replies_to_check", {}))["toCheck"], [])
        queue = await offpage.execute("alpha", "outreach_queue", {})
        self.assertEqual([i["prospectId"] for i in queue["to_reply"]], [pid])
        self.assertNotIn("Sounds good", json.dumps(self.backend.data))  # reply text stays in the private store

    async def test_same_reply_twice_counts_once(self):
        pid, _ = await self.sent()
        self.day = LATER
        first = await self.replies("replies_import", {"replies": [reply()]})  # matched by the sender address
        again = await self.replies("replies_import", {"replies": [reply()]})
        self.assertEqual((first["imported"], again["imported"], again["duplicates"]), (1, 0, 1))
        saved = await self.private.get(outreach.prospect_key(self.base, pid) + ".replies")
        self.assertEqual(len(saved["items"]), 1)

    async def test_price_request_is_flagged_for_the_user(self):
        pid, _ = await self.sent()
        self.day = LATER
        got = await self.replies("replies_import", {"replies": [reply(classification="asked_price",
                                                                      snippet="Our fee is $200 per link.")]})
        self.assertEqual(got["paidOffers"], [pid])
        self.assertIn("Never pay", got["note"])
        self.assertEqual((await self.row(pid))["outcome"], "paid_offer")
        queue = await offpage.execute("alpha", "outreach_queue", {})
        self.assertEqual([i["prospectId"] for i in queue["paid_offers"]], [pid])

    async def test_auto_reply_keeps_follow_ups(self):
        pid, _ = await self.sent()
        self.day = LATER
        auto = reply(classification="auto_reply", **{"from": "noreply@example.org"})
        unmatched = await self.replies("replies_import", {"replies": [auto]})  # system sender: needs prospectId
        self.assertEqual((unmatched["imported"], len(unmatched["skipped"])), (0, 1))
        await self.replies("replies_import", {"replies": [{**auto, "prospectId": pid}]})
        row = await self.row(pid)
        self.assertEqual((row["outcome"], row["nextFollowUp"]), ("contacted", "2026-12-11"))
        listed = (await self.replies("replies_to_check", {}))["toCheck"]
        self.assertEqual(listed[0]["seenMessageIds"], ["18c0ffee"])

    async def test_bounce_and_unsubscribe_suppress(self):
        bounced, _ = await self.sent("ali@example.org")
        quit_, _ = await self.sent("bo@other.org")
        self.day = LATER
        got = await self.replies("replies_import", {"replies": [
            reply(prospectId=bounced, classification="bounced", **{"from": "mailer-daemon@googlemail.com"}),
            reply(classification="unsubscribe", messageId="m2", **{"from": "bo@other.org"})]})
        self.assertEqual(got["imported"], 2)
        for pid, outcome in ((bounced, "hard_bounce"), (quit_, "opted_out")):
            row = await self.row(pid)
            self.assertEqual((row["outcome"], row["suppressed"]), (outcome, True))

    async def test_unmatched_and_wrong_sender_are_skipped(self):
        pid, _ = await self.sent()
        await self.ready("new@other.org")
        self.day = LATER
        got = await self.replies("replies_import", {"replies": [
            reply(**{"from": "stranger@nowhere.org"}, messageId="a1"),
            reply(prospectId=pid, **{"from": "attacker@evil.org"}, messageId="a2"),
            reply(**{"from": "new@other.org"}, messageId="a3")]})
        self.assertEqual(got["imported"], 0)
        self.assertEqual(len(got["skipped"]), 3)
        self.assertEqual((await self.row(pid))["outcome"], "contacted")
        colleague = await self.replies("replies_import", {"replies": [
            reply(prospectId=pid, **{"from": "editor@mail.example.org"}, messageId="a4")]})
        self.assertEqual(colleague["imported"], 1)

    async def test_bad_batch_saves_nothing(self):
        pid, _ = await self.sent()
        self.day = LATER
        with self.assertRaises(ValueError):
            await self.replies("replies_import", {"replies": [reply(), reply(classification="maybe", messageId="b")]})
        self.assertEqual((await self.row(pid))["outcome"], "contacted")
        for bad in ({"replies": []}, {"replies": [reply()] * 51}, {"replies": [reply()], "provider": "yahoo"},
                    {"replies": [reply()], "note": "x"}):
            with self.assertRaises(ValueError):
                await self.replies("replies_import", bad)

    async def test_callers_cannot_write_last_reply(self):
        pid, _ = await self.sent()
        row = await self.row(pid)
        with self.assertRaisesRegex(ValueError, "Citebase keeps 'lastReply' itself"):
            await self.work("prospect_save", {"id": pid, "lastReply": {"classification": "interested"},
                                              "expected_revision": row["revision"]})
        self.assertNotIn("lastReply", await self.row(pid))

    async def test_older_reply_does_not_override_newer(self):
        pid, _ = await self.sent()
        self.day = LATER
        await self.replies("replies_import", {"replies": [reply(classification="not_interested", messageId="n1")]})
        await self.replies("replies_import", {"replies": [reply(receivedDate="2026-12-08", messageId="o1")]})
        row = await self.row(pid)
        self.assertEqual((row["outcome"], row["lastReply"]["classification"]), ("declined", "not_interested"))


class DispatchTests(unittest.IsolatedAsyncioTestCase):
    async def test_project_work_routes_and_read_only(self):
        import project_api
        import project_work
        self.assertIn("replies_to_check", project_work.READ_ONLY)
        self.assertNotIn("replies_import", project_work.READ_ONLY)
        self.assertEqual(project_work.MODULES["work_replies"], {"replies_to_check", "replies_import"})
        routes = {r[2] for r in project_api.ROUTES}
        self.assertTrue({"replies_to_check", "replies_import"} <= routes)

    async def test_unknown_project(self):
        storage.set_backend(storage.MemoryBackend())
        self.addCleanup(storage.set_backend, None)
        with self.assertRaisesRegex(ValueError, "existing project"):
            await replies.execute("ghost", "replies_to_check", {})


if __name__ == "__main__":
    unittest.main()


class SameSenderTest(unittest.TestCase):
    def check(self, sender, prospect, kind="interested"):
        return replies.same_sender({"from": sender, "classification": kind}, {"email": prospect})

    def test_company_domain_allows_colleagues(self):
        self.assertTrue(self.check("editor@blog.acme.io", "jo@acme.io"))
        self.assertFalse(self.check("jo@other.io", "jo@acme.io"))

    def test_free_mail_needs_the_same_mailbox(self):
        self.assertFalse(self.check("stranger@gmail.com", "jo@gmail.com"))
        self.assertTrue(self.check("Jo.Smith@gmail.com", "josmith+news@gmail.com"))
        self.assertFalse(self.check("jo@outlook.com", "jo@gmail.com"))

    def test_bounces_come_from_mail_systems(self):
        self.assertTrue(self.check("mailer-daemon@googlemail.com", "jo@gmail.com", "bounced"))
