"""Search Console indexing check (site/api/_lib/google-indexing.js) and its alert in the connector."""
import asyncio
import os
import subprocess
import sys
import unittest
from pathlib import Path

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "connector"))
import work_alerts as wa  # noqa: E402
import work_research as wr  # noqa: E402


class FakeStore:
    def __init__(self, data):
        self.data = data

    async def keys(self, prefix=""):
        return sorted(k for k in self.data if k.startswith(prefix))

    async def get(self, key):
        return self.data.get(key)


def record(share, day="2027-01-10", site="acme.com"):
    rows = [{"url": f"https://acme.com/p{i}", "indexed": i < 4, "verdict": "PASS" if i < 4 else "NEUTRAL",
             "coverage": None if i < 4 else "Crawled - currently not indexed"} for i in range(10)]
    return {"website": site, "observed_at": day, "share": share, "listed": 120, "rows": rows}


class IndexingTests(unittest.TestCase):
    def test_node_suite(self):
        suite = Path(__file__).parent / "api" / "google_indexing.test.cjs"
        result = subprocess.run(["node", "--test", str(suite)], capture_output=True, text=True, timeout=30)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

    def test_latest_record_for_this_site(self):
        be = FakeStore({"p.acme.google.gsc-index.2027-01-01": record(0.9, "2027-01-01"),
                        "p.acme.google.gsc-index.2027-01-10": record(0.4, "2027-01-10", "other.com")})
        got = asyncio.run(wa.index_record(be, "acme", "acme.com"))
        self.assertEqual(got["observed_at"], "2027-01-01")
        self.assertEqual(len(got["not_indexed"]), 6)

    def test_alert_levels(self):
        self.assertIsNone(wa.index_alert({"share": 0.95, "checked": 10, "not_indexed": []}))
        self.assertEqual(wa.index_alert({"share": 0.8, "checked": 10, "not_indexed": []})["severity"], "medium")
        low = wa.index_alert({"share": 0.4, "checked": 10, "observed_at": "2027-01-10",
                              "not_indexed": [{"url": "https://acme.com/x", "reason": "Excluded by noindex"}]})
        self.assertEqual(low["severity"], "high")
        self.assertIn("noindex", low["items"][0])

    def test_monthly_history_kept(self):
        months = [{"month": f"2026-{m:02d}", "clicks": m, "impressions": 10 * m, "position": 9.5} for m in range(1, 13)]
        depth = wr.search_depth({"history_monthly": months + ["junk"]})
        self.assertEqual(len(depth["history_monthly"]), 12)
        self.assertEqual(depth["history_monthly"][0]["month"], "2026-01")


if __name__ == "__main__":
    unittest.main()
