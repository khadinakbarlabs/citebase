"""Bing positions, the monthly rival snapshot and the history views built on them."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "connector"))
import history
import insights
import main
import scheduled_tracking as st

MARKET = {"country": "us", "language": "en"}


def packs(**kw):
    return st.plan_jobs(["crm", "notes app"], "example.com", MARKET, ranks=True, bing=True,
                        rivals=["https://www.Rival.com/pricing", "other.io", "example.com"], location="United States", **kw)


def bing(keyword, position=None, url=None, quality="ok", target="example.com"):
    return {"keyword": keyword, "targetDomain": target, "position": position, "rankingUrl": url, "serpQuality": quality,
            "checkStatus": "ranked" if position else "not_found"}


class PackPlanTests(unittest.TestCase):
    def test_plan_freezes_bing_and_rival_jobs_with_caps(self):
        plan = packs(rival_rows=8)
        self.assertEqual(plan["rivals"], ["rival.com", "other.io"])  # own site dropped, address cleaned
        keys = [st.job_key(j) for j in plan["jobs"]]
        self.assertEqual(keys, ["ranks", "bing_ranks", "rival_traffic", "rival_links", "rival_pages:rival.com",
                                "rival_pages:other.io"])
        jobs = {st.job_key(j): j for j in plan["jobs"]}
        self.assertEqual(jobs["bing_ranks"]["input"]["keywords"], ["crm", "notes app"])
        self.assertEqual(jobs["bing_ranks"]["input"]["targetDomain"], "example.com")
        self.assertEqual(jobs["rival_traffic"]["input"]["domains"], ["example.com", "rival.com", "other.io"])
        self.assertEqual(jobs["rival_links"]["input"]["targets"], ["example.com", "rival.com", "other.io"])
        self.assertEqual(jobs["rival_pages:other.io"]["input"]["maxResults"], 8)
        self.assertTrue(all(j["cap"] > 0 for j in plan["jobs"]))
        self.assertEqual(st.validate(plan), plan["jobs"])

    def test_thirty_terms_allowed_and_more_cut(self):
        terms = [f"term {i}" for i in range(40)]
        plan = st.plan_jobs(terms, "example.com", MARKET, bing=True)
        self.assertEqual(len(plan["jobs"][0]["input"]["keywords"]), st.MAX_TERMS)
        self.assertEqual(st.validate(plan), plan["jobs"])

    def test_plan_refuses_bad_rivals_rows_and_markets(self):
        for kw in ({"rivals": []}, {"rivals": ["example.com"]}, {"rivals": ["not a site"]},
                   {"rivals": ["rival.com"], "rival_rows": 4}, {"rivals": ["rival.com"], "rival_rows": 26},
                   {"rivals": ["rival.com"], "location": None}):
            with self.subTest(kw=kw), self.assertRaises(ValueError):
                st.plan_jobs([], "example.com", MARKET, **{"location": "United States", **kw})
        many = st.plan_jobs([], "example.com", MARKET, rivals=["a.com", "b.com", "c.com", "d.com"], location="United States")
        self.assertEqual(many["rivals"], ["a.com", "b.com", "c.com"])

    def test_validate_refuses_changed_rival_or_bing_jobs(self):
        plan = packs()
        jobs = plan["jobs"]

        def swap(key, **inp):
            return [{**j, "input": {**j["input"], **inp}} if st.job_key(j) == key else j for j in jobs]
        bad_plans = [
            {**plan, "jobs": swap("bing_ranks", targetDomain="rival.com")},
            {**plan, "jobs": swap("bing_ranks", keywords=["crm", "other"])},  # Google and Bing must ask the same
            {**plan, "jobs": swap("rival_traffic", domains=["example.com", "evil.com", "other.io"])},
            {**plan, "jobs": swap("rival_links", targets=["rival.com"])},
            {**plan, "jobs": swap("rival_pages:rival.com", target="evil.com")},
            {**plan, "jobs": [j for j in jobs if st.job_key(j) != "rival_links"]},
            {**plan, "jobs": [j for j in jobs if st.job_key(j) != "rival_pages:other.io"]},
            {**plan, "rivals": ["rival.com"]},
            {**plan, "rivals": ["example.com", "other.io"]},
            {k: v for k, v in plan.items() if k != "rivals"},
            {**plan, "extra": 1},
        ]
        for bad in bad_plans:
            with self.subTest(bad=[st.job_key(j) for j in bad.get("jobs", [])]), self.assertRaises(ValueError):
                st.validate(bad)

    def test_bing_rows_skip_low_quality_pages_and_other_sites(self):
        job = st.plan_jobs(["crm", "notes app", "todo", "wiki"], "example.com", MARKET, bing=True)["jobs"][0]
        items = [bing("CRM", 4, "https://blog.example.com/crm"), bing("notes app"),
                 bing("todo", 2, "https://example.com/t", quality="low"),  # unknown, never a false drop
                 bing("wiki", 3, "https://example.com/w", target="rival.com"),
                 bing("unplanned", 1, "https://example.com/")]
        rows = {r["keyword"]: r for r in st.bing_rows(items, job, "example.com")}
        self.assertEqual(set(rows), {"crm", "notes app"})
        self.assertEqual((rows["crm"]["position"], rows["crm"]["engine"]), (4, "bing"))
        self.assertIsNone(rows["notes app"]["position"])
        self.assertEqual(st.bing_rows([bing("crm", quality="low")], job, "example.com"), [])

    def test_rival_snapshot_keeps_missing_parts_unmeasured(self):
        plan = packs(rival_rows=5)
        found = {
            "rival_traffic": [{"domain": "example.com", "status": "OK", "organicEtv": 120.4, "countryName": "United States"},
                              {"domain": "rival.com", "status": "OK", "organicEtv": 5400, "countryName": "United States"},
                              {"domain": "other.io", "status": "OK", "organicEtv": 99, "countryName": "Canada"}],
            "rival_links": [{"target": "rival.com", "referringDomains": 310, "backlinks": 9000, "domainRank": 61}],
            "rival_pages:rival.com": [
                {"target": "rival.com", "mode": "organic_keywords", "keyword": "crm", "rank": 2,
                 "rankingUrl": "https://rival.com/crm", "estimatedTraffic": 800},
                {"target": "rival.com", "mode": "organic_keywords", "keyword": "crm pricing", "rank": 5,
                 "rankingUrl": "https://rival.com/crm", "estimatedTraffic": 100},
                {"target": "rival.com", "mode": "organic_keywords", "keyword": "stolen", "rank": 1,
                 "rankingUrl": "https://elsewhere.com/x", "estimatedTraffic": 5000}],
            "rival_pages:other.io": None,
        }
        snap = st.rival_snapshot(found, plan["jobs"], plan)
        self.assertEqual(snap["site"]["traffic"], 120)
        self.assertIsNone(snap["site"]["referring_domains"])
        rival, other = snap["rivals"]
        self.assertEqual((rival["traffic"], rival["referring_domains"], rival["domain_rank"]), (5400, 310, 61))
        self.assertEqual([s["keyword"] for s in rival["top_searches"]], ["crm", "crm pricing"])
        self.assertEqual(rival["top_pages"], [{"url": "https://rival.com/crm", "traffic": 900}])
        self.assertIsNone(other["traffic"])  # other market's figure is not this market's traffic
        self.assertFalse(other["measured_searches"])


class HistoryViewTests(unittest.TestCase):
    def test_rank_history_lists_recent_checks_per_search_and_engine(self):
        def rec(day, google, bing_pos):
            rows = [{"keyword": "crm", "engine": "google", "country": "us", "position": google},
                    {"keyword": "crm", "engine": "bing", "country": "us", "position": bing_pos}]
            return {"date": day, **insights.summarise_ranks(rows)}
        records = [rec(f"2026-10-{d:02d}", d, None) for d in range(1, 11)]
        view = history.ranks_view(records)
        self.assertEqual(len(view["history"]["dates"]), history.RANK_HISTORY_CHECKS)
        lines = {(x["keyword"], x["engine"]): x for x in view["history"]["lines"]}
        self.assertEqual(lines[("crm", "google")]["positions"][-1], 10)
        self.assertEqual(lines[("crm", "bing")]["positions"], [None] * 8)
        self.assertTrue(all(lines[("crm", "bing")]["checked"]))
        self.assertEqual(view["engines"], ["bing", "google"])

    def test_rival_view_builds_a_monthly_trend_per_site(self):
        def snap(day, mine, theirs):
            return {"date": day, "market": "us", "site": {"domain": "example.com", "traffic": mine, "referring_domains": 10},
                    "rivals": [{"domain": "rival.com", "traffic": theirs, "referring_domains": None}]}
        view = history.rival_snapshot_view([snap("2026-10-02", 100, 900), snap("2026-11-01", 140, None)])
        self.assertEqual(view["previous_date"], "2026-10-02")
        trend = {t["domain"]: [p["traffic"] for p in t["points"]] for t in view["trend"]}
        self.assertEqual(trend, {"example.com": [100, 140], "rival.com": [900, None]})
        self.assertIsNone(history.rival_snapshot_view([]))


class RunSummaryTests(unittest.TestCase):
    def test_public_run_summary_shows_rival_status_and_count_only(self):
        out = main.protect_run_summary({"tracking": {"status": "completed", "rivals": {
            "status": "saved", "rivals": 2, "names": ["rival.com"]}}}, "scheduled_check")
        self.assertEqual(out["tracking"]["rivals"], {"status": "saved", "rivals": 2})


if __name__ == "__main__":
    unittest.main()


class ReviewFixTests(unittest.TestCase):
    def plan(self):
        return st.plan_jobs(["crm"], "example.com", MARKET, bing=True, rivals=["rival.com"], rival_rows=5,
                            location="United States")

    def test_extra_or_changed_options_on_new_jobs_are_refused(self):
        for kind, key, value in (("bing_ranks", "includeCompetitors", True), ("rival_traffic", "includeSimilarweb", True),
                                 ("rival_pages", "extraOption", 1), ("rival_links", "excludeLost", True)):
            plan = self.plan()
            job = next(j for j in plan["jobs"] if j["kind"] == kind)
            job["input"] = {**job["input"], key: value}
            with self.subTest(kind=kind), self.assertRaises(ValueError):
                st.validate(plan)

    def test_unmeasured_page_traffic_is_not_listed_as_zero(self):
        plan = self.plan()
        found = {"rival_traffic": None, "rival_links": None, "rival_pages:rival.com": [
            {"target": "rival.com", "mode": "organic_keywords", "keyword": "crm", "rank": 3,
             "rankingUrl": "https://rival.com/a", "estimatedTraffic": None}]}
        snap = st.rival_snapshot(found, plan["jobs"], plan)
        self.assertEqual(snap["rivals"][0]["top_pages"], [])
        self.assertIsNone(snap["rivals"][0]["top_searches"][0]["traffic"])

    def test_rank_alerts_name_the_engine_when_both_are_tracked(self):
        import work_alerts
        rows = lambda g, b: [{"keyword": "crm", "engine": "google", "country": "us", "position": g, "url": ""},
                             {"keyword": "crm", "engine": "bing", "country": "us", "position": b, "url": ""}]
        records = [{"date": "2026-12-01", **insights.summarise_ranks(rows(3, 4))},
                   {"date": "2026-12-08", **insights.summarise_ranks(rows(12, 15))}]
        alert = work_alerts.rank_alert(st.rank_alerts(records))
        self.assertEqual(alert["title"], "2 Bing and Google positions dropped")
        self.assertTrue(any("(Bing)" in i for i in alert["items"]) and any("(Google)" in i for i in alert["items"]))

