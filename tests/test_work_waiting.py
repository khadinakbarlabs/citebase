"""Release 6: one question answers the Inbox for every project, also for the sixtieth."""
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(__file__)), "connector"))

import agent_front  # noqa: E402
import project_work  # noqa: E402
import storage  # noqa: E402
import work_actions  # noqa: E402
import work_offpage  # noqa: E402
import work_outreach  # noqa: E402
import work_waiting  # noqa: E402
from test_work_outreach import DRAFT, PROSPECT  # noqa: E402

PAGE = "https://acme.example/pricing"
BODY = ("{address} {word}: we have survey data for your article about {word}. If this isn't relevant, just tell me and I won't write again."
        "\n\nAli Example\nExample Research")


class Counting(storage.MemoryBackend):
    calls = 0

    async def get(self, key):
        type(self).calls += 1
        return await super().get(key)

    async def keys(self, prefix=""):
        type(self).calls += 1
        return await super().keys(prefix)


class WaitingTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        Counting.calls = 0
        self.backend = Counting()
        storage.set_backend(self.backend)
        self.addCleanup(storage.set_backend, None)

    async def make(self, slug):
        await self.backend.set(storage.key(slug, "meta"), {"project": slug, "brand": {"name": slug, "site": "https://acme.example"}})

    async def email(self, slug, address, approve=False, **more):
        row = (await work_outreach.execute(slug, "prospect_save", {**PROSPECT, "email": address, **more}))["prospect"]
        draft = (await work_outreach.execute(slug, "draft_save", {"prospectId": row["id"], **DRAFT, "body": BODY.format(address=address, word=row["id"][:12])}))["draft"]
        if approve:
            await work_outreach.execute(slug, "draft_approve", {"prospectId": row["id"], "version": draft["version"],
                                                                "expected_revision": draft["revision"]})
        return row["id"]

    async def fix(self, slug, title, **more):
        return (await work_actions.execute(slug, "action_save", {"title": title, "request_id": title, "page_url": PAGE, **more}))["action"]["id"]

    async def waiting(self, slug="shop-00"):
        return await work_waiting.execute(slug, "waiting_counts", {})

    async def test_the_sixtieth_project_is_read_like_the_first(self):
        for n in range(60):
            await self.make(f"shop-{n:02d}")
        first, last = await self.email("shop-00", "a@one.example"), await self.email("shop-59", "b@two.example", approve=True)
        Counting.calls = 0
        found = await self.waiting()
        self.assertEqual(len(found["projects"]), 60)
        rows = {p["project"]: p for p in found["projects"]}
        self.assertEqual([r["prospectId"] for r in rows["shop-00"]["to_approve"]], [first])
        self.assertEqual([r["prospectId"] for r in rows["shop-59"]["to_send"]], [last])
        self.assertEqual(rows["shop-59"]["to_send"][0]["subject"], DRAFT["subject"])
        self.assertLess(Counting.calls, 60 * 4)

    async def test_it_says_what_each_project_says(self):
        await self.make("shop-00")
        await self.email("shop-00", "a@one.example")
        await self.email("shop-00", "b@two.example", approve=True)
        gone = await self.email("shop-00", "c@three.example")
        row = next(p for p in (await work_outreach.execute("shop-00", "prospects_list", {}))["prospects"] if p["id"] == gone)
        await work_outreach.execute("shop-00", "prospect_save", {"id": gone, "outcome": "opted_out", "expected_revision": row["revision"]})
        await work_outreach.execute("shop-00", "prospect_save", {**PROSPECT, "email": "d@four.example"})
        queue = await work_offpage.execute("shop-00", "outreach_queue", {})
        project, = (await self.waiting())["projects"]
        for name in ("to_approve", "to_send"):
            self.assertEqual([r["prospectId"] for r in project[name]], [r["prospectId"] for r in queue[name]])
            self.assertEqual(len(project[name]), 1)

    async def test_only_fixes_with_new_words_wait(self):
        await self.make("shop-00")
        ready = await self.fix("shop-00", "New title", after_title="Acme prices")
        await self.fix("shop-00", "Think about the menu")
        await self.fix("shop-00", "Old one", after_title="Done already", status="skipped")
        project, = (await self.waiting())["projects"]
        self.assertEqual([(a["id"], a["status"], a["page_url"], a["after_title"]) for a in project["actions"]],
                         [(ready, "open", PAGE, "Acme prices")])

    async def test_a_saved_google_report_of_this_website_counts(self):
        await self.make("shop-00")
        self.assertFalse((await self.waiting())["projects"][0]["google_report"])
        await self.backend.set(storage.key("shop-00", "google", "gsc", "2026-12-20"), {
            "service": "gsc", "source": "Google Search Console", "website": "https://acme.example", "property": "p", "end_date": "2026-12-20", "rows": []})
        self.assertTrue((await self.waiting())["projects"][0]["google_report"])

    async def test_a_project_that_cannot_be_read_is_named_and_hides_nothing(self):
        await self.make("shop-00")
        await self.email("shop-00", "a@one.example")
        await self.backend.set(storage.key("broken", "meta"), "not a project")
        with self.assertLogs("citebase", "WARNING") as said:
            found = await self.waiting()
        self.assertEqual((found["failed"], [p["project"] for p in found["projects"]]), (["broken"], ["shop-00"]))
        self.assertNotIn("broken", "".join(said.output))

    async def test_it_only_reads_and_takes_no_fields(self):
        self.assertIn("waiting_counts", project_work.READ_ONLY)
        self.assertEqual(agent_front.stage_of("waiting_counts"), "project_outreach")
        await self.make("shop-00")
        with self.assertRaisesRegex(ValueError, "Choose an existing project"):
            await self.waiting("nobody")
        with self.assertRaisesRegex(ValueError, "only the supported fields"):
            await work_waiting.execute("shop-00", "waiting_counts", {"limit": 4})


if __name__ == "__main__":
    unittest.main()
