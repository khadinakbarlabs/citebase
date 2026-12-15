"""Traffic-drop diagnosis: fixed order of checks over saved Search Console data."""
import os
import sys
import unittest
from datetime import date

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "connector"))
import drop_diagnosis as dd  # noqa: E402

TODAY = date(2027, 3, 20)


def gsc(clicks, before, views=1000, views_before=1000, pages=None, pages_before=None, months=None):
    return {"start_date": "2027-02-18", "end_date": "2027-03-17", "totals": {"clicks": clicks, "impressions": views},
            "pages": pages or [], "rows": [], "history_monthly": months or [],
            "previous": {"start_date": "2027-01-21", "end_date": "2027-02-17",
                         "totals": {"clicks": before, "impressions": views_before},
                         "pages": pages_before or [], "rows": []}}


def updates(*rows):
    return {"source": "test", "updates": list(rows)}


class DiagnosisTests(unittest.TestCase):
    def test_saved_copy_is_valid(self):
        got = dd.google_updates(fetch=False)
        self.assertTrue(got["updates"])
        self.assertTrue(all(len(u["begin"]) == 10 for u in got["updates"]))

    def test_feed_parsing_keeps_ranking_only(self):
        rows = dd._parse_feed([{"service_name": "Ranking", "external_desc": "X core update",
                                "begin": "2027-03-01T00:00:00+00:00", "end": None},
                               {"service_name": "Crawling", "external_desc": "Crawl issue", "begin": "2027-03-02T00:00"}])
        self.assertEqual(rows, [{"name": "X core update", "begin": "2027-03-01", "end": None}])

    def test_small_change_is_noise(self):
        out = dd.diagnose(gsc(95, 100), None, updates(), TODAY)
        self.assertIn("No real drop", out["verdict"])

    def test_rolling_update_says_wait(self):
        out = dd.diagnose(gsc(50, 100), None, updates({"name": "March 2027 core update", "begin": "2027-03-05", "end": None}), TODAY)
        self.assertIn("still rolling out", out["verdict"])
        self.assertIn("Wait", out["next"][0])

    def test_one_page_loss(self):
        out = dd.diagnose(gsc(50, 100, pages=[{"page": "/a", "clicks": 0}, {"page": "/b", "clicks": 50}],
                              pages_before=[{"page": "/a", "clicks": 45}, {"page": "/b", "clicks": 55}]),
                          {"share": 0.95, "checked": 40, "observed_at": "2027-03-18"}, updates(), TODAY)
        self.assertIn("mostly one page: /a", out["verdict"])

    def test_season(self):
        months = [{"month": "2026-01", "clicks": 100}, {"month": "2026-02", "clicks": 60}]
        out = dd.diagnose(gsc(50, 100, pages=[{"page": "/a", "clicks": 25}, {"page": "/b", "clicks": 25}],
                              pages_before=[{"page": "/a", "clicks": 50}, {"page": "/b", "clicks": 50}],
                              months=months), None, updates(), TODAY)
        self.assertIn("season", out["verdict"])

    def test_same_views_fewer_clicks_is_not_ranking(self):
        out = dd.diagnose(gsc(50, 100), None, updates(), TODAY)
        self.assertTrue(any(c["check"] == "Fewer clicks for the same views?" for c in out["checks"]))

    def test_old_saved_copy_does_not_say_still_rolling_out(self):
        ups = {"source": "saved copy", "saved_on": "2027-01-01",
               "updates": [{"name": "January 2027 core update", "begin": "2027-02-25", "end": None}]}
        out = dd.diagnose(gsc(50, 100), None, ups, TODAY)
        self.assertNotIn("still rolling out", out["verdict"])
        self.assertIn("may be January 2027 core update", out["verdict"])

    def test_no_real_drop_wins_over_rollout(self):
        out = dd.diagnose(gsc(97, 100), None, updates({"name": "X update", "begin": "2027-03-05", "end": None}), TODAY)
        self.assertIn("No real drop", out["verdict"])

    def test_one_page_share_uses_total_lost_clicks(self):
        # /a lost 20, four others lost 1 each, but the site lost 400 in all: not "mostly one page".
        before = [{"page": "/a", "clicks": 30}] + [{"page": f"/p{i}", "clicks": 2} for i in range(4)]
        now = [{"page": "/a", "clicks": 10}] + [{"page": f"/p{i}", "clicks": 1} for i in range(4)]
        out = dd.diagnose(gsc(600, 1000, pages=now, pages_before=before), None, updates(), TODAY)
        self.assertNotIn("mostly one page", out["verdict"])

    def test_bad_dates_are_skipped(self):
        ups = updates({"name": "bad", "begin": "not-a-date", "end": None})
        self.assertIn("verdict", dd.diagnose(gsc(50, 100), None, ups, TODAY))

    def test_page_missing_now_is_not_zero(self):
        rows = dd._losers([], [{"page": "/a", "clicks": 25}], "page")
        self.assertTrue(rows[0]["left_report"])
        self.assertIsNone(rows[0]["clicks_now"])

    def test_flat_change_reads_no_change(self):
        self.assertEqual(dd._move(0.001), "no change")
        self.assertEqual(dd._move(-0.25), "down 25%")

    def test_no_data(self):
        self.assertIn("No Search Console data", dd.diagnose(None, None, updates())["verdict"])


if __name__ == "__main__":
    unittest.main()
