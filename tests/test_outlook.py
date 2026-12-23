"""Outlook / Microsoft 365: stored replies (connector), Outlook receipts, and the dashboard's Node tests."""
import os
import shutil
import subprocess
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "connector"))
sys.path.insert(0, str(ROOT / "tests"))
import storage  # noqa: E402
import work_citation_outreach as citation  # noqa: E402
import work_outlook_replies as replies  # noqa: E402
import work_outreach as outreach  # noqa: E402
from test_work_outreach import DRAFT, PROSPECT  # noqa: E402

NODE_TESTS = ("tests/browser/outlook_mail.test.cjs", "tests/browser/microsoft_oauth.test.cjs",
              "tests/browser/outlook_ui.test.cjs")


def reply(pid, **changes):
    return {"prospectId": pid, "from": "Ali@example.org", "subject": "RE: Survey", "receivedDate": "2026-12-16T08:00:00Z",
            "snippet": "Sounds useful", "messageId": "<r1@example.org>", "threadId": "AAQk=", "classification": "other",
            **changes}


class OutlookRepliesTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.backend = storage.MemoryBackend()
        storage.set_backend(self.backend)
        self.addCleanup(storage.set_backend, None)
        await self.backend.set(storage.key("alpha", "meta"), {"project": "alpha"})
        row = (await outreach.execute("alpha", "prospect_save", PROSPECT))["prospect"]
        self.pid = row["id"]

    async def save(self, items):
        return await replies.execute("alpha", "outlook_replies_save", {"replies": items})

    async def prospect(self):
        rows = (await outreach.execute("alpha", "prospects_list", {}))["prospects"]
        return next(r for r in rows if r["id"] == self.pid)

    async def contacted(self):
        current = await self.prospect()
        await outreach.execute("alpha", "prospect_save", {"id": self.pid, "outcome": "contacted",
                                                          "expected_revision": current["revision"]})

    async def test_saves_once_and_marks_a_contacted_prospect_replied(self):
        await self.contacted()
        first = await self.save([reply(self.pid, subject="RE: Survey‮\n", snippet="Hi\n\nthere")])
        self.assertEqual((first["added"], first["marked_replied"]), (1, 1))
        saved = first["replies"][0]
        self.assertEqual(saved["subject"], "RE: Survey")
        self.assertEqual(saved["snippet"], "Hi there")
        self.assertEqual(saved["from"], "ali@example.org")
        self.assertEqual(saved["source"], "outlook")
        self.assertEqual((await self.prospect())["outcome"], "replied")
        again = await self.save([reply(self.pid)])
        self.assertEqual(again["added"], 0)
        self.assertEqual(len(again["replies"]), 1)
        self.assertEqual((await self.save([]))["replies"], again["replies"], "an empty list reads the saved replies")

    async def test_auto_replies_and_unknown_prospects_change_nothing(self):
        await self.contacted()
        result = await self.save([reply(self.pid, classification="auto_reply", messageId="<auto@example.org>"),
                                  reply("f" * 64, messageId="<other@example.org>")])
        self.assertEqual((result["added"], result["marked_replied"]), (1, 0))
        self.assertEqual((await self.prospect())["outcome"], "contacted")

    async def test_rejects_malformed_rows(self):
        bad = [reply(self.pid, classification="interested"), reply(self.pid, threadId="bad thread"), reply(self.pid, messageId="no-brackets"),
               reply(self.pid, receivedDate="yesterday"), reply(self.pid, receivedDate="2026-12-16T08:00:00"),
               {**reply(self.pid), "body": "full text"}, reply("not-an-id"), reply(self.pid, **{"from": "nobody"})]
        for item in bad:
            with self.assertRaises(ValueError):
                await self.save([item])
        with self.assertRaises(ValueError):
            await replies.execute("alpha", "outlook_replies_save", {"replies": "x"})
        with self.assertRaises(ValueError):
            await self.save([reply(self.pid, messageId=f"<m{i}@x.org>") for i in range(replies.MAX_INCOMING + 1)])


class OutlookReceiptTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.backend = storage.MemoryBackend()
        storage.set_backend(self.backend)
        self.addCleanup(storage.set_backend, None)
        await self.backend.set(storage.key("alpha", "meta"), {"project": "alpha"})

        async def work(op, data):
            return await outreach.execute("alpha", op, data)
        row = (await work("prospect_save", PROSPECT))["prospect"]
        draft = (await work("draft_save", {"prospectId": row["id"], **DRAFT}))["draft"]
        await work("draft_approve", {"prospectId": row["id"], "version": draft["version"],
                                     "expected_revision": draft["revision"]})
        self.args = {"prospectId": row["id"], "confirm": True,
                     **{k: draft[k] for k in ("version", "to", "subject", "body")}}
        key = outreach.prospect_key(citation.work_actions.prefix(self.backend, "alpha"), row["id"])
        await (await self.backend.private_store()).set(key + ".citation", {"email": self.args["to"]})

    async def test_outreach_status_accepts_a_matching_outlook_receipt_only(self):
        query = {k: self.args[k] for k in ("prospectId", "version")}
        claim = await citation.execute("alpha", "outreach_claim", self.args)
        receipt = {**query, "provider": "outlook", "claimId": claim["claimId"], "messageId": "a" * 40,
                   "status": "provider_accepted", "conversationId": "AAQk="}
        record = storage.key("alpha", "outlook-receipt", claim["claimId"])
        await self.backend.set(record, {**receipt, "provider": "gmail"})
        self.assertEqual((await citation.execute("alpha", "outreach_status", query))["status"], "claimed")
        await self.backend.set(record, receipt)
        self.assertEqual(await citation.execute("alpha", "outreach_status", query),
                         {"status": "provider_accepted", "messageId": "a" * 40, "claimId": claim["claimId"],
                          "recorded": False})


class OperationRegistrationTests(unittest.TestCase):
    def test_outlook_replies_save_is_a_writing_project_operation(self):
        try:
            import project_work
        except ImportError as missing:  # needs the connector's own dependencies
            self.skipTest(str(missing))
        self.assertIn("outlook_replies_save", project_work.get_args(project_work.Operation))
        self.assertIn("outlook_replies_save", project_work.MODULES["work_outlook_replies"])
        self.assertNotIn("outlook_replies_save", project_work.READ_ONLY)


@unittest.skipUnless(shutil.which("node"), "Node.js is not installed")
class DashboardNodeTests(unittest.TestCase):
    def test_outlook_node_suites(self):
        result = subprocess.run(["node", "--test", *NODE_TESTS], cwd=ROOT, capture_output=True, text=True,
                                timeout=120, env={**os.environ, "NODE_OPTIONS": ""})
        self.assertEqual(result.returncode, 0, result.stdout[-4000:] + result.stderr[-2000:])


if __name__ == "__main__":
    unittest.main()
