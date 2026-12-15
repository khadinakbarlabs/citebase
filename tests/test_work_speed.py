"""Paid page-speed check through the owner's own PageSpeed Actor (connector/work_speed.py)."""
import datetime as dt
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "connector"))
sys.path.insert(0, str(Path(__file__).resolve().parent))
import storage  # noqa: E402
import tools  # noqa: E402
import work_speed as speed  # noqa: E402
from test_work_plays import FakeClient, run  # noqa: E402

HOME, PRICING = "https://acme.io/", "https://acme.io/pricing"
ITEM = {"url": HOME, "strategy": "mobile", "performanceScore": 41, "seoScore": 92, "lcpMs": 4200, "cls": 0.02,
        "tbtMs": 900, "ttfbMs": 650, "coreWebVitalsVerdict": "FAILED",
        "fieldData": {"url": {"available": True, "overallCategory": "SLOW"}},
        "fixFirst": ["Reduce unused JavaScript", "Serve images in modern formats"]}


class PureTests(unittest.TestCase):
    def test_price_job_is_the_owners_actor_and_switches_to_included_usage_on_16_december(self):
        self.assertEqual(tools.PRICES["jobs"]["page_speed"]["actor"], "khadinakbar/google-pagespeed-insights")
        before = tools.job_pricing("page_speed", dt.date(2026, 12, 15))
        after = tools.job_pricing("page_speed", dt.date(2026, 12, 16))
        self.assertEqual((before["per_unit"], before["usage_paid_by_caller"]), (0.003, True))
        self.assertEqual((after["per_unit"], after["usage_paid_by_caller"]), (0.0035, False))

    def test_plan_caps_one_audit_per_page_and_device(self):
        job = speed.plan([HOME, PRICING], ["mobile", "desktop"])
        self.assertEqual(job["actor"], speed.ACTOR)
        self.assertEqual(job["input"]["maxAudits"], 4)
        self.assertGreater(job["maxTotalChargeUsd"], 0)
        self.assertLess(job["maxTotalChargeUsd"], 0.1)
        self.assertTrue(speed.in_scope(job["input"], [HOME, PRICING]))

    def test_runs_that_widen_scope_are_refused(self):
        base = {"urls": [HOME], "strategies": ["mobile"], "maxAudits": 1}
        self.assertTrue(speed.in_scope(base, [HOME]))
        for extra in ({"urls": ["https://other.com/"]}, {"sitemapUrls": ["https://acme.io/sitemap.xml"]},
                      {"crawlStartUrls": [HOME]}, {"alertWebhookUrl": "https://hooks.example/x"},
                      {"maxAudits": 500}, {"urls": []}, {"urls": [{"url": HOME}]}, {"runsPerUrl": 5},
                      {"categories": ["accessibility"]}):
            self.assertFalse(speed.in_scope({**base, **extra}, [HOME]), extra)

    def test_strategies_are_validated(self):
        self.assertEqual(speed.chosen_strategies({}), ["mobile"])
        for bad in (["tablet"], [], ["mobile", "mobile"], "mobile"):
            with self.assertRaises(ValueError):
                speed.chosen_strategies({"strategies": bad})

    def test_row_keeps_scores_vitals_and_fixes_and_drops_bad_values(self):
        r = speed.row({**ITEM, "cls": "x", "performanceScore": 140}, "2026-12-15")
        self.assertIsNone(r["performance"])
        self.assertIsNone(r["cls"])
        self.assertEqual(r["core_web_vitals"], "FAILED")
        self.assertEqual(r["field_category"], "SLOW")
        self.assertEqual(r["fix_first"][0], "Reduce unused JavaScript")
        self.assertIsNone(speed.row({"url": HOME, "strategy": "tablet"}, "2026-12-15"))

    def test_older_run_imported_later_keeps_newer_result(self):
        saved = speed.merged({}, [speed.row({**ITEM, "performanceScore": 70}, "2026-12-15")], "new")
        saved = speed.merged(saved, [speed.row(ITEM, "2026-12-01")], "old")
        page = saved["pages"]["mobile " + HOME]
        self.assertEqual(page["latest"]["performance"], 70)
        self.assertEqual([h["date"] for h in page["history"]], ["2026-12-01", "2026-12-15"])

    def test_summary_lists_worst_first_with_history(self):
        saved = speed.merged({}, [speed.row(ITEM, "2026-12-01")], "r1")
        saved = speed.merged(saved, [speed.row({**ITEM, "performanceScore": 55}, "2026-12-15"),
                                     speed.row({**ITEM, "url": PRICING, "performanceScore": 90,
                                                "coreWebVitalsVerdict": "PASSED"}, "2026-12-15")], "r2")
        out = speed.summary(saved)
        self.assertEqual([p["performance"] for p in out["pages"]], [55, 90])
        self.assertEqual(out["lowest_score"], 55)
        self.assertEqual(out["failing_core_web_vitals"], 1)
        self.assertEqual([h["performance"] for h in out["history"]["mobile " + HOME]], [41, 55])


class FlowTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.backend = storage.MemoryBackend()
        storage.set_backend(self.backend)
        self.addCleanup(storage.set_backend, None)
        await self.backend.set(storage.key("alpha", "meta"), {"project": "alpha", "brand": {"site": "https://acme.io"}})
        await self.backend.set(storage.key("alpha", "audit", "2026-12-15"),
                               {"date": "2026-12-15", "key_pages": [HOME, PRICING]})
        good = {"urls": [HOME, PRICING], "strategies": ["mobile"], "maxAudits": 2, "categories": ["performance"]}
        self.client = FakeClient({
            "a" * 17: run("a" * 17, "PSI", good, [ITEM, {**ITEM, "url": "https://other.com/"}]),
            "b" * 17: run("b" * 17, "PSI", {**good, "urls": ["https://other.com/"]}, [ITEM]),
            "c" * 17: run("c" * 17, "OTHER", good, [ITEM]),
        }, {speed.ACTOR: "PSI", "khadinakbar/scrape-google-serp": "OTHER"})
        self.backend.selection = type("Sel", (), {"caller": self.client, "owner": "u1"})()

    async def test_plan_uses_saved_key_pages(self):
        out = await speed.execute("alpha", "speed_plan", {})
        self.assertEqual(out["jobs"][0]["input"]["urls"], [HOME, PRICING])
        self.assertIn("paid", out["next"])

    async def test_import_keeps_only_planned_pages_once_and_refuses_others(self):
        done = await speed.execute("alpha", "speed_import", {"run_id": "a" * 17})
        self.assertEqual(done["imported"], 1)
        self.assertTrue((await speed.execute("alpha", "speed_import", {"run_id": "a" * 17}))["already"])
        with self.assertRaisesRegex(ValueError, "outside this project"):
            await speed.execute("alpha", "speed_import", {"run_id": "b" * 17})
        with self.assertRaisesRegex(ValueError, "not one of the jobs speed_plan lists"):
            await speed.execute("alpha", "speed_import", {"run_id": "c" * 17})
        got = await speed.execute("alpha", "speed_get", {})
        self.assertEqual(got["tested"], 1)
        self.assertEqual(got["pages"][0]["performance"], 41)

    async def test_plan_without_a_site_check_falls_back_to_the_home_page(self):
        await self.backend.delete(storage.key("alpha", "audit", "2026-12-15"))
        out = await speed.execute("alpha", "speed_plan", {"strategies": ["desktop"]})
        self.assertEqual(out["jobs"][0]["input"]["urls"], ["https://acme.io/"])

    async def test_unknown_fields_are_refused(self):
        with self.assertRaises(ValueError):
            await speed.execute("alpha", "speed_get", {"x": 1})


if __name__ == "__main__":
    unittest.main()
