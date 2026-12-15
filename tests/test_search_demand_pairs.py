"""Search Console page-and-search pairs -> what to work on."""
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "connector"))
import search_demand as sd  # noqa: E402
import work_research as wr  # noqa: E402


def pair(term, position, impressions=100, clicks=1, page="https://acme.com/a"):
    return {"page": page, "term": term, "position": position, "impressions": impressions, "clicks": clicks}


class OpportunityTests(unittest.TestCase):
    def test_buckets_and_buying_first(self):
        out = sd.search_opportunities([pair("what is payroll", 6, 500), pair("best payroll software", 9, 120),
                                       pair("payroll tool for dentists", 33), pair("payroll app", 2, 400, 3)],
                                      ("acme",))
        self.assertEqual(out["near_page_one"][0]["term"], "best payroll software")
        self.assertEqual([i["term"] for i in out["needs_a_page"]], ["payroll tool for dentists"])
        self.assertEqual([i["term"] for i in out["top_three_few_clicks"]], ["payroll app"])

    def test_branded_split_and_small_rows_skipped(self):
        out = sd.search_opportunities([pair("acme login", 1, 900, 600), pair("payroll", 8, 100, 10),
                                       pair("rare query", 8, 5)], ("acme",))
        self.assertEqual(out["branded_click_share"], round(600 / 611, 3))
        self.assertEqual([i["term"] for i in out["near_page_one"]], ["payroll"])

    def test_unknown_brand_is_said(self):
        out = sd.search_opportunities([pair("payroll", 8)])
        self.assertIsNone(out["branded_click_share"])
        self.assertTrue(any("Brand name not saved" in n for n in out["notes"]))

    def test_sync_record_keeps_valid_pairs_only(self):
        depth = wr.search_depth({"page_queries": [pair("a", 5), {"page": 1, "term": "b"}, "junk"]})
        self.assertEqual(len(depth["page_queries"]), 1)


if __name__ == "__main__":
    unittest.main()
