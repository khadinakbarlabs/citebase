"""Google Business Profile: dashboard import (site/api/_lib/google-business.js), its card, and the connector reader."""
import os
import shutil
import subprocess
import sys
import unittest
from pathlib import Path

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "connector"))
import history  # noqa: E402
import storage  # noqa: E402
import work_local  # noqa: E402
import work_research as research  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
SUITES = ("tests/api/google_business.test.cjs", "tests/browser/google_business_oauth.test.cjs",
          "tests/browser/local_profile.test.cjs")


def record(site="acme.org", day="2026-12-12", **extra):
    return {"service": "gbp", "source": "Google Business Profile", "website": site, "property": "accounts/1/locations/2",
            "start_date": "2026-11-15", "end_date": day, "observed_at": "2026-12-15", "count": 28, "rows": [],
            "profile": {"name": "Acme", "category": "Plumber", "phone": "+1 555", "secret": "x"},
            "totals": {"views": 120, "calls": 4, "website_clicks": 7, "direction_requests": 2, "maps_views": True},
            "completeness": {"score": 71, "missing": [{"field": "hours", "fix": "Add your opening hours."}, "bad"]},
            "keywords": [{"term": "plumber near me", "views": 40}, {"term": ""}],
            "reviews": {"average": 4.5, "total": 12, "unanswered": 1,
                        "waiting": [{"id": "r1", "rating": 2, "author": "Ann", "text": "Late again", "created": "2026-12-01"}]},
            **extra}


class NodeSuites(unittest.TestCase):
    @unittest.skipUnless(shutil.which("node"), "node is not installed")
    def test_node_suites(self):
        result = subprocess.run(["node", "--test", *SUITES], cwd=ROOT, capture_output=True, text=True, timeout=60)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)


class LocalReaderTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.be = storage.MemoryBackend()
        storage.set_backend(self.be)
        self.addCleanup(storage.set_backend, None)

    async def test_latest_import_for_this_site_with_reply_guidance(self):
        await self.be.set(storage.key("acme", "google", "gbp", "2026-12-12"), record())
        await self.be.set(storage.key("acme", "google", "gbp", "2026-12-20"), record(site="other.org", day="2026-12-20"))
        got = await work_local.local_signal(self.be, "acme", "acme.org")
        self.assertEqual(got["source"], "Google Business Profile")
        self.assertEqual(got["provenance"], "google_sync")
        self.assertEqual(got["end_date"], "2026-12-12")
        self.assertNotIn("secret", got["profile"])
        self.assertIsNone(got["totals"]["maps_views"], "true is not a count")
        self.assertEqual(got["completeness"]["missing"], [{"field": "hours", "fix": "Add your opening hours."}])
        self.assertEqual([k["term"] for k in got["keywords"]], ["plumber near me"])
        self.assertEqual(got["reviews"]["waiting"][0]["text"], "Late again")
        self.assertIn("does not post replies", got["reply_drafts"])

    async def test_mismatched_or_misfiled_records_are_ignored(self):
        await self.be.set(storage.key("acme", "google", "gbp", "2026-12-12"), record(day="2026-12-11"))
        await self.be.set(storage.key("acme", "google", "gbp", "2026-12-13"), record(day="2026-12-13", source="Upload"))
        self.assertIsNone(await work_local.local_signal(self.be, "acme", "acme.org"))
        self.assertIsNone(await work_local.local_signal(self.be, "acme", None))

    async def test_no_waiting_reviews_means_no_reply_prompt(self):
        reviews = {"average": 5, "total": 3, "unanswered": 0, "waiting": []}
        await self.be.set(storage.key("acme", "google", "gbp", "2026-12-12"), record(reviews=reviews))
        self.assertNotIn("reply_drafts", await work_local.local_signal(self.be, "acme", "acme.org"))

    async def test_research_get_adds_local_only_when_imported(self):
        await history.save_results("acme", [], brand={"name": "Acme", "domain": "acme.org"})
        self.assertNotIn("local", await research.execute("acme", "research_get", {}))
        await self.be.set(storage.key("acme", "google", "gbp", "2026-12-12"), record())
        view = await research.execute("acme", "research_get", {})
        self.assertEqual(view["local"]["profile"]["name"], "Acme")
        self.assertEqual(view["first_party"], {"gsc": None, "ga4": None})


if __name__ == "__main__":
    unittest.main()
