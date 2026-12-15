"""Keyword-to-page map built from Search Console pairs and tracked buyer questions."""
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "connector"))
import insights  # noqa: E402
import keyword_map as km  # noqa: E402
import work_plan  # noqa: E402


def pair(term, page, impressions, clicks=0, position=8.0):
    return {"term": term, "page": page, "impressions": impressions, "clicks": clicks, "position": position}


PANEL = [{"prompt_id": "p1", "type": "consideration", "topic": "payroll software for dentists"},
         {"prompt_id": "p2", "type": "consideration", "topic": "best payroll app"},
         {"prompt_id": "p3", "type": "control", "topic": "weather"}]


class KeywordMapTests(unittest.TestCase):
    def test_main_page_and_competing_page(self):
        out = km.build([pair("payroll app", "/a", 100, 5), pair("payroll app", "/b", 60, 1),
                        pair("payroll app", "/c", 5)], [], set(insights.BUYING))
        row = out["rows"][0]
        self.assertEqual(row["page"], "/a")
        self.assertEqual(row["competing_pages"], ["/b"])
        self.assertEqual(out["competing"], 1)

    def test_tracked_buyer_search_without_page_is_listed(self):
        out = km.build([pair("payroll app", "/a", 100)], PANEL, set(insights.BUYING))
        self.assertEqual([r["term"] for r in out["to_build"]], ["payroll software for dentists"])

    def test_brand_searches_and_small_rows_skipped(self):
        out = km.build([pair("acme login", "/", 900), pair("rare", "/x", 3)], [], set(insights.BUYING), ("acme",))
        self.assertEqual(out["rows"], [])
        self.assertTrue(any("Connect Search Console" in n for n in km.build([], [], set())["notes"]))

    def test_plan_turns_map_into_items(self):
        data = {"meta": {"brand": {"name": "Acme", "site": "acme.com"}, "snapshots": {}}, "panel": PANEL, "audits": [], "runs": []}
        gsc = {"end_date": "2027-01-10", "page_queries": [pair("payroll app", "/a", 100, 5), pair("payroll app", "/b", 60)]}
        plan = work_plan.build("acme", data, None, gsc)
        titles = [i["title"] for s in plan["sections"] for i in s["items"]]
        self.assertIn("Pick one page for “payroll app”", titles)
        self.assertIn("Build a page for “payroll software for dentists”", titles)
        self.assertEqual(plan["sources"]["search_console"], "2027-01-10")

    def test_refresh_waits_while_update_rolls_out(self):
        data = {"meta": {"brand": {"site": "acme.com"}, "snapshots": {}}, "panel": [], "audits": [], "runs": []}
        gsc = {"end_date": "2027-01-10", "pages": [{"page": "/a", "clicks": 10}],
               "previous": {"pages": [{"page": "/a", "clicks": 100}]}}
        items = [i for s in work_plan.build("acme", data, None, gsc, None, "March 2027 core update")["sections"]
                 for i in s["items"] if i["title"] == "Refresh /a"]
        self.assertEqual(items[0]["priority"], "low")
        self.assertIn("Wait: March 2027 core update", items[0]["how"])



class BrandTermsTests(unittest.TestCase):
    def test_scheme_and_www_stripped(self):
        self.assertEqual(km.brand_terms("Acme", "https://www.acme.com/"), ("Acme", "acme"))
        self.assertEqual(km.brand_terms(None, "acme.io"), ("acme",))
        self.assertEqual(km.brand_terms(None, ""), ())


if __name__ == "__main__":
    unittest.main()
