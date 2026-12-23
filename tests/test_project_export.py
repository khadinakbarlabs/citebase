"""The full download: every record a project saved, and no sign-ins."""
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "connector"))

import project_work
import runner
import storage
import work_actions
import work_export
import work_outreach


class ExportTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.be = storage.MemoryBackend()
        storage.set_backend(self.be)
        self.addCleanup(storage.set_backend, None)
        guard = patch("work_auth.require_caller", return_value=None)
        guard.start()
        self.addCleanup(guard.stop)
        for slug in ("shop", "shop-two"):
            await runner.run_tool("save_results", {"project": slug, "brand": {"name": slug, "domain": slug + ".example.com"},
                                                   "panel": [{"prompt_id": "q1", "prompt": "Best boots for " + slug, "type": "consideration"}]})
            await work_actions.execute(slug, "brief_save", {"expected_revision": 0, "goal": "First goal"})
            await work_actions.execute(slug, "brief_save", {"expected_revision": 1, "goal": "Goal of " + slug})
            row = (await work_outreach.execute(slug, "prospect_save", {
                "email": "ali@example.org", "recipientType": "editor", "sourceUrl": "https://example.org/a", "readerFit": "Boots",
                "asset": "Survey", "contactProvenance": "Byline"}))["prospect"]
            await work_outreach.execute(slug, "draft_save", {"prospectId": row["id"], "expected_revision": 0,
                                                             "subject": "Boots survey", "body": "Hello from " + slug})
            await (await self.be.private_store()).set(storage.key(slug, "answers", "baseline", "abc"), [{"text": "Answer " + slug}])
            for key in ("oauth.google." + slug + ".gsc", "wordpress." + slug + ".site"):
                await self.be.set(key, {"ciphertext": "secret-" + slug})
        await runner.run_tool("make_report", {"project": "shop"})

    async def export(self, slug="shop", **data):
        records, cursor, pages = {}, None, 0
        while True:
            out = (await project_work.execute(slug, "project_export", {**data, **({"cursor": cursor} if cursor else {})}))["result"]
            self.assertFalse(set(records) & set(out["records"]), "no record comes twice")
            records.update(out["records"])
            pages += 1
            cursor = out["next"]
            if not cursor:
                return records, pages

    async def test_everything_the_project_saved_is_there(self):
        records, _ = await self.export()
        text = str(records)
        for expected in ("Best boots for shop", "Goal of shop", "ali@example.org", "Hello from shop", "Answer shop"):
            self.assertIn(expected, text)
        self.assertIn("meta", records)
        self.assertNotIn("First goal", text, "only the newest version of a record")
        self.assertFalse([name for name in records if ".v." in name or name.startswith("p.")])

    async def test_no_sign_in_no_other_project_and_no_page_copy(self):
        records, _ = await self.export()
        text = str(records)
        for private in ("secret-", "shop-two", "<!doctype", "_mutation"):
            self.assertNotIn(private, text)

    async def test_large_projects_come_in_pages_with_nothing_lost(self):
        whole, one = await self.export()
        with patch.object(work_export, "PAGE_BYTES", 200):
            paged, many = await self.export()
        self.assertGreater(many, one)
        self.assertEqual(paged, whole)
        for limit in (1, 3, len(whole)):
            with self.subTest(limit=limit), patch.object(work_export, "PAGE_RECORDS", limit):
                self.assertEqual((await self.export())[0], whole)

    async def test_a_record_too_large_to_carry_is_named_not_dropped_silently(self):
        with patch.object(work_export, "MAX_RECORD", 150):
            out = (await project_work.execute("shop", "project_export", {}))["result"]
        self.assertTrue(out["too_large"])
        self.assertFalse(set(out["too_large"]) & set(out["records"]))

    async def test_it_only_reads(self):
        before = dict(self.be.data)
        await self.export()
        self.assertEqual(self.be.data, before)
        self.assertIn("project_export", project_work.READ_ONLY)

    async def test_a_wrong_cursor_or_project_is_refused(self):
        for bad in ("x", 5, "saved:p.shop-two.meta", "private:p.shop-two.answers"):
            with self.subTest(cursor=bad), self.assertRaises(ValueError):
                await project_work.execute("shop", "project_export", {"cursor": bad})
        with self.assertRaisesRegex(ValueError, "existing project"):
            await project_work.execute("nobody", "project_export", {})


if __name__ == "__main__":
    unittest.main()
