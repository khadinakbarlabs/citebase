import hashlib
import pathlib
import sys
import unittest
from datetime import date

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "connector"))
import history
import search_history as sh
import storage
import work_research as research


def month(m, clicks, searches=(), site="alpha.org", prop="sc-domain:alpha.org"):
    return {"service": "gsc", "website": site, "property": prop, "month": m, "clicks": clicks, "impressions": clicks * 20,
            "position": 7.5, "pages": [{"page": "https://alpha.org/", "clicks": clicks, "impressions": 9, "position": 3}],
            "searches": [{"term": t, "clicks": c, "impressions": 50, "position": 2} for t, c in searches]}


class BrandWordsTests(unittest.TestCase):
    def test_matches_the_dashboard_rules(self):
        self.assertEqual(sh.brand_words({"name": "Acme Pay", "site": "https://www.acmepay.io/x"}), ["acme pay", "acmepay"])
        self.assertEqual(sh.brand_words({"name": "Hi", "domain": "hello.com"}), ["hello"])
        self.assertEqual(sh.brand_words(None), [])

    def test_whole_words_only(self):
        terms = ["acme"]
        self.assertTrue(sh.is_branded("Acme login", terms))
        self.assertTrue(sh.is_branded("acme-pricing", terms))
        self.assertFalse(sh.is_branded("acmes", terms))


class HistoryViewTests(unittest.TestCase):
    def test_brand_split_months_beyond_google_and_tops(self):
        records = [month("2024-06", 100, [("acme login", 30), ("payroll app", 20)]),
                   month("2026-11", 200, [("Acme pricing", 50), ("best payroll", 40)])]
        view = sh.history_view(records, ["acme"], today=date(2026, 12, 15))
        self.assertEqual([m["brand_clicks"] for m in view["months"]], [30, 50])
        self.assertEqual([m["other_clicks"] for m in view["months"]], [70, 150], "hidden searches count as not brand")
        self.assertEqual(view["beyond_google"], 1)
        self.assertEqual(view["first_month"], "2024-06")
        self.assertEqual(view["tops"][-1]["searches"][0]["term"], "Acme pricing")
        self.assertIn("“acme”", view["brand_note"])

    def test_no_brand_words_no_split(self):
        view = sh.history_view([month("2026-11", 5)], [], today=date(2026, 12, 15))
        self.assertNotIn("brand_clicks", view["months"][0])
        self.assertNotIn("brand_note", view)


class HiddenSearchTests(unittest.TestCase):
    def gsc(self, rows=None):
        return {"totals": {"clicks": 100}, "rows": rows or [{"term": "a", "clicks": 60}, {"term": "b", "clicks": 15}],
                "pages": [{"page": "/x", "clicks": 80}, {"page": "/y", "clicks": 15}, {"page": "/tiny", "clicks": 3}]}

    def test_measures_unnamed_clicks_for_site_and_pages(self):
        out = sh.hidden_searches(self.gsc(), [{"page": "/x", "term": "a", "clicks": 60}, {"page": "/y", "term": "b", "clicks": 15}])
        self.assertEqual((out["hidden_clicks"], out["share"], out["exact"]), (25, 0.25, True))
        self.assertEqual([p["page"] for p in out["pages"]], ["/x", "/y"], "small pages left out")
        self.assertEqual(out["pages"][0]["share"], 0.25)
        self.assertTrue(out["pages_exact"])

    def test_full_query_list_is_an_upper_bound(self):
        rows = [{"term": str(i), "clicks": 0} for i in range(sh.QUERY_LIMIT)]
        out = sh.hidden_searches(self.gsc(rows), None)
        self.assertFalse(out["exact"])
        self.assertIn("At most", out["note"])
        self.assertNotIn("pages", out)

    def test_nothing_without_totals(self):
        self.assertIsNone(sh.hidden_searches({"rows": [{"term": "a", "clicks": 1}]}, None))
        self.assertIsNone(sh.hidden_searches({"totals": {"clicks": 0}, "rows": []}, None))


class ResearchGetTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.be = storage.MemoryBackend()
        storage.set_backend(self.be)
        self.addCleanup(storage.set_backend, None)

    async def test_research_get_carries_history_and_hidden_searches(self):
        await history.save_results("alpha", [], brand={"name": "Alpha", "domain": "alpha.org"})
        await self.be.set(storage.key("alpha", "google", "gsc", "2026-12-12"), {
            "service": "gsc", "source": "Google Search Console", "website": "alpha.org", "property": "sc-domain:alpha.org",
            "start_date": "2026-11-15", "end_date": "2026-12-12", "observed_at": "2026-12-15",
            "totals": {"clicks": 50, "impressions": 900, "ctr": 0.05, "position": 6},
            "rows": [{"term": "alpha crm", "clicks": 30, "impressions": 90, "position": 2.1}],
            "pages": [{"page": "https://alpha.org/", "clicks": 50, "impressions": 900, "position": 6}],
            "page_queries": [{"page": "https://alpha.org/", "term": "alpha crm", "clicks": 30, "impressions": 90, "position": 2}]})
        series = storage.key("alpha", "google", "gsc-month", hashlib.sha256(b"alpha.org|sc-domain:alpha.org|www").hexdigest()[:12])
        await self.be.set(series + ".2026-08", dict(month("2026-08", 0), impressions=0))           # before the property had data
        await self.be.set(series + ".2026-10", month("2026-10", 40, [("alpha crm", 10)]))
        await self.be.set(series + ".2026-11", month("2026-11", 60, [("alpha login", 25), ("crm tools", 5)]))
        await self.be.set(series + ".2026-09", month("2026-08", 99))                               # key and month disagree
        other = storage.key("alpha", "google", "gsc-month", "999999999999")
        await self.be.set(other + ".2026-07", month("2026-07", 7, prop="https://alpha.org/"))       # another property
        gsc = (await research.execute("alpha", "research_get", {}))["first_party"]["gsc"]
        self.assertNotIn("page_queries", gsc)
        self.assertEqual(gsc["hidden_searches"]["hidden_clicks"], 20)
        self.assertEqual(gsc["hidden_searches"]["pages"][0]["hidden_clicks"], 20)
        months = gsc["history"]["months"]
        self.assertEqual([m["month"] for m in months], ["2026-10", "2026-11"])
        self.assertEqual([m["brand_clicks"] for m in months], [10, 25])

    async def test_no_saved_months_no_history(self):
        await history.save_results("alpha", [], brand={"name": "Alpha", "domain": "alpha.org"})
        await self.be.set(storage.key("alpha", "google", "gsc", "2026-12-12"), {
            "service": "gsc", "source": "Google Search Console", "website": "alpha.org", "property": "sc-domain:alpha.org",
            "start_date": "2026-11-15", "end_date": "2026-12-12", "observed_at": "2026-12-15",
            "rows": [{"term": "alpha crm", "clicks": 3, "impressions": 9, "position": 2}]})
        gsc = (await research.execute("alpha", "research_get", {}))["first_party"]["gsc"]
        self.assertNotIn("history", gsc)
        self.assertNotIn("hidden_searches", gsc, "an old record without totals cannot measure it")


if __name__ == "__main__":
    unittest.main()
