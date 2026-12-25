import datetime as dt
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace as NS
from unittest.mock import AsyncMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "connector"))
import project_work
import runner
import scheduled_tracking as st
import storage
import work_alerts
import work_plays
import work_schedules as ws

MARKET = {"country": "us", "language": "en"}


def serp(term, *urls, country="us"):
    return {"search_query": term, "country_code": country,
            "organic_results": [{"position": i, "url": u} for i, u in enumerate(urls, 1)]}


class TrackingPlanTests(unittest.TestCase):
    def test_plan_freezes_terms_site_market_and_caps(self):
        plan = st.plan_jobs(["Best CRM", "best crm", " crm  tools "], "www.Example.com", MARKET,
                            ranks=True, backlinks=True, backlink_rows=30)
        self.assertEqual(plan["domain"], "example.com")
        kinds = [j["kind"] for j in plan["jobs"]]
        self.assertEqual(kinds, ["ranks", "backlink_summary", "referring_domains"])
        ranks = plan["jobs"][0]
        self.assertEqual(ranks["input"]["queries"], ["Best CRM", "crm tools"])
        self.assertEqual(ranks["input"]["countryCode"], "US")
        self.assertTrue(all(j["cap"] > 0 for j in plan["jobs"]))
        self.assertEqual(plan["jobs"][2]["input"]["maxResults"], 30)
        self.assertFalse(plan["jobs"][2]["input"]["excludeLost"])
        self.assertEqual(st.validate(plan), plan["jobs"])
        self.assertGreater(st.cost(plan), 0)

    def test_plan_refuses_missing_site_terms_and_row_limits(self):
        self.assertIsNone(st.plan_jobs([], "example.com", MARKET))
        with self.assertRaises(ValueError):
            st.plan_jobs(["crm"], "", MARKET, ranks=True)
        with self.assertRaises(ValueError):
            st.plan_jobs([], "example.com", MARKET, ranks=True)
        for rows in (5, 101, True, "25"):
            with self.assertRaises(ValueError):
                st.plan_jobs([], "example.com", MARKET, backlinks=True, backlink_rows=rows)

    def test_validate_refuses_a_changed_or_foreign_job(self):
        plan = st.plan_jobs(["crm"], "example.com", MARKET, ranks=True)
        for bad in ({**plan["jobs"][0], "actor": "someone/other"}, {**plan["jobs"][0], "cap": 99.0},
                    {**plan["jobs"][0], "extra": 1}, {**plan["jobs"][0], "cap": float("nan")}):
            with self.assertRaises(ValueError):
                st.validate({**plan, "jobs": [bad]})
        with self.assertRaises(ValueError):
            st.validate({**plan, "jobs": plan["jobs"] * 2})
        ranks = plan["jobs"][0]
        for bad_input in ({}, {**ranks["input"], "queries": []}, {**ranks["input"], "countryCode": None}):
            with self.assertRaises(ValueError):
                st.validate({**plan, "jobs": [{**ranks, "input": bad_input}]})
        links = st.plan_jobs([], "example.com", MARKET, backlinks=True)
        with self.assertRaises(ValueError):  # a paid summary with nothing to save it against
            st.validate({**links, "jobs": links["jobs"][:1]})
        moved = [{**j, "input": {**j["input"], "targets": ["other.com"]}} for j in links["jobs"]]
        with self.assertRaises(ValueError):
            st.validate({**links, "jobs": moved})

    def test_rank_rows_find_only_the_brand_site_on_the_first_page(self):
        job = st.plan_jobs(["crm", "notes app", "todo"], "example.com", MARKET, ranks=True)["jobs"][0]
        items = [serp("crm", "https://rival.com/a", "https://blog.example.com/crm"),
                 serp("notes app", "https://rival.com/b"),
                 serp("todo", "https://example.com/todo", country="gb"),  # other market is ignored
                 {"search_query": "unplanned", "country_code": "us", "organic_results": []}]
        rows = {r["keyword"]: r for r in st.rank_rows(items, job, "example.com")}
        self.assertEqual(rows["crm"]["position"], 2)
        self.assertIsNone(rows["notes app"]["position"])
        self.assertNotIn("todo", rows)
        self.assertNotIn("unplanned", rows)
        failed = [serp("crm"), {**serp("notes app", "https://example.com/n"), "error": "blocked"}]
        self.assertEqual(st.rank_rows(failed, job, "example.com"), [])  # no false "fell off the first page"

    def test_rank_alerts_report_falls_and_new_first_page_results(self):
        def rec(day, **positions):
            return {"date": day, "rows": [{"keyword": k, "engine": "google", "country": "us", "position": v, "url": ""}
                                          for k, v in positions.items()]}
        alert = st.rank_alerts([rec("2026-12-01", a=2, b=5, c=12, d=4), rec("2026-12-08", a=6, b=None, c=8, d=5)])
        self.assertEqual({d["keyword"] for d in alert["drops"]}, {"a", "b"})
        self.assertEqual([g["keyword"] for g in alert["gains"]], ["c"])
        self.assertIsNone(st.rank_alerts([rec("2026-12-01", a=2)]))
        self.assertIsNone(st.rank_alerts([rec("2026-12-01", a=2), rec("2026-12-08", a=3)]))

    def test_backlink_alerts_count_lost_new_and_total_change(self):
        before = {"date": "2026-12-01", "referring_domains": 40, "tracked_rows": 25,
                  "sites": [{"domain": "a.com", "lost_on": None}, {"domain": "b.com", "lost_on": None}]}
        now = st.backlink_summary([{"referringDomains": 38, "backlinks": 120, "domainRank": 300}],
                                  [{"sourceDomain": "a.com", "lostDate": "2026-12-05"},
                                   {"sourceDomain": "www.c.com", "firstSeen": "2026-12-06T10:00:00Z"},
                                   {"sourceDomain": "not a domain"}], 25)
        self.assertEqual([s["domain"] for s in now["sites"]], ["a.com", "c.com"])
        alert = st.backlink_alerts([before, {**now, "date": "2026-12-08"}])
        self.assertEqual(alert["lost"], ["a.com"])
        self.assertEqual(alert["new"], ["c.com"])
        self.assertEqual(alert["referring_domains_change"], -2)
        self.assertIsNone(st.backlink_alerts([before]))


class ScheduledTrackingTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.be = storage.MemoryBackend()
        storage.set_backend(self.be)
        self.addCleanup(storage.set_backend, None)
        await runner.run_tool("save_results", {"project": "acme", "brand": {"name": "Acme", "domain": "example.com"}})
        self.schedules = {}

        async def create(**kw):
            record = NS(id="id001", **kw)
            self.schedules[record.id] = record
            return record

        async def iterate():
            for resource in self.schedules.values():
                yield resource

        self.client = NS(schedules=lambda: NS(create=AsyncMock(side_effect=create), iterate=iterate),
                         schedule=lambda key: NS(get=AsyncMock(side_effect=lambda: self.schedules.get(key)),
                                                 update=AsyncMock()))
        identity = patch.object(ws, "_account", AsyncMock(return_value=(self.client, "owner", "actorId")))
        identity.start()
        self.addCleanup(identity.stop)

    async def test_preview_adds_tracking_and_turns_a_monthly_budget_into_runs(self):
        plain = await ws.execute("acme", "schedule_preview", {"frequency": "weekly", "monthly_allowance": 4})
        for key in ("tracking", "monthly_budget_usd", "max_month_usd"):
            self.assertNotIn(key, plain)  # an unchanged older plan keeps its fingerprint
        plan = await ws.execute("acme", "schedule_preview", {
            "frequency": "weekly", "track_ranks": True, "rank_terms": ["best crm", "crm for startups"],
            "track_backlinks": True, "backlink_rows": 10, "monthly_budget_usd": 5})
        self.assertEqual(plan["tracking"]["search_terms"], ["best crm", "crm for startups"])
        self.assertEqual(plan["tracking"]["linking_sites"], 10)
        self.assertEqual(plan["checks_per_occurrence"], 4)
        per_run = plan["cap_per_occurrence_usd"]
        self.assertGreater(per_run, 0)
        runs = int(5 // per_run)
        self.assertEqual(plan["monthly_allowance"], runs * 4)
        self.assertLessEqual(plan["max_month_usd"], 5)
        args = (await ws.load_plan(self.be, "acme", plan["plan_id"]))["input"]["arguments"]
        self.assertEqual([j["kind"] for j in args["tracking"]["jobs"]], ["ranks", "backlink_summary", "referring_domains"])

    async def test_preview_refuses_unclear_tracking_and_budget_settings(self):
        bad = [{"track_ranks": "yes"}, {"rank_terms": ["crm"]}, {"backlink_rows": 20},
               {"track_ranks": True, "rank_terms": []}, {"track_ranks": True, "rank_terms": [f"x{i}" for i in range(31)]},
               {"track_ranks": True, "rank_terms": ["crm"], "monthly_budget_usd": 5, "monthly_allowance": 3},
               {"track_ranks": True, "rank_terms": ["crm"], "monthly_budget_usd": 0.0001},
               {"monthly_budget_usd": 5}]
        for extra in bad:
            with self.subTest(extra=extra), self.assertRaises(ValueError):
                await ws.execute("acme", "schedule_preview", {"frequency": "weekly", **extra})

    async def run_occurrence(self, pid, args, items_by_kind, when, run_id, refuse=None):
        parent = NS(id=run_id, act_id="actorId", user_id="owner", stats=NS(migration_count=0),
                    meta=NS(origin="SCHEDULER", schedule_id="id001", scheduled_at=when))
        jobs = args["tracking"]["jobs"]
        children = {}
        started = []

        def start_for(actor_id):
            async def start(**kw):
                job = next(j for j in jobs if st.ACTOR_IDS[j["actor"]] == actor_id and j["input"] == kw["run_input"])
                if st.job_key(job) in (refuse or {}):
                    err = RuntimeError("refused")
                    err.status_code = refuse[st.job_key(job)]
                    raise err
                rid = f"{run_id}-{len(started)}"
                started.append(st.job_key(job))
                self.be.datasets["ds-" + rid] = items_by_kind[st.job_key(job)]
                children[rid] = NS(id=rid, status="SUCCEEDED", default_dataset_id="ds-" + rid, act_id=actor_id,
                                   meta=NS(actor_run_id=run_id))
                return NS(id=rid)
            return start

        self.be.client = NS(run=lambda rid: NS(get=AsyncMock(return_value=parent),
                                               wait_for_finish=AsyncMock(side_effect=lambda **_: children[rid])))
        self.be.child_client = NS(actor=lambda actor_id: NS(start=start_for(actor_id)))
        audit = {"site": "https://example.com", "health_score": 80, "problems": [], "saved": None}
        with patch.object(ws.si, "scheduled_run_id", return_value=run_id), \
                patch.object(runner, "audit", AsyncMock(return_value=audit)):
            result = await runner.guarded_check({**args, "schedule_plan_id": pid})
        return result, started

    async def test_schedule_runs_tracking_saves_signals_and_raises_alerts(self):
        plan = await ws.execute("acme", "schedule_preview", {
            "frequency": "daily", "track_ranks": True, "rank_terms": ["crm", "notes"], "track_backlinks": True,
            "monthly_allowance": 40})
        pid = plan["plan_id"]
        await ws.execute("acme", "schedule_apply", {"plan_id": pid, "confirmed": True})
        args = (await ws.load_plan(self.be, "acme", pid))["input"]["arguments"]
        week1 = {"ranks": [serp("crm", "https://example.com/crm"), serp("notes", "https://r.com", "https://example.com/n")],
                 "backlink_summary": [{"referringDomains": 50, "backlinks": 200}],
                 "referring_domains": [{"sourceDomain": "a.com"}, {"sourceDomain": "b.com"}]}
        day1 = dt.datetime.now(dt.timezone.utc).replace(hour=8, minute=0, second=0, microsecond=0)
        with patch.object(st.history, "today", return_value="2026-12-01"):
            result, started = await self.run_occurrence(pid, args, week1, day1, "parentA")
        self.assertEqual(started, ["ranks", "backlink_summary", "referring_domains"])
        self.assertEqual(result["tracking"]["status"], "completed")
        self.assertEqual(result["tracking"]["ranks"]["top_3"], 2)
        self.assertIsNone(result["tracking"]["ranks"]["alert"])
        week2 = {"ranks": [serp("crm", *["https://r.com"] * 5, "https://example.com/crm"), serp("notes", "https://r.com")],
                 "backlink_summary": [{"referringDomains": 47, "backlinks": 190}],
                 "referring_domains": [{"sourceDomain": "a.com", "lostDate": "2026-12-04"}, {"sourceDomain": "c.com"}]}
        with patch.object(st.history, "today", return_value="2026-12-08"):
            result, _ = await self.run_occurrence(pid, args, week2, day1 + dt.timedelta(days=1), "parentB")
        drops = result["tracking"]["ranks"]["alert"]["drops"]
        self.assertEqual({d["keyword"]: d["now"] for d in drops}, {"crm": 6, "notes": None})
        links = result["tracking"]["backlinks"]["alert"]
        self.assertEqual((links["lost"], links["new"], links["referring_domains_change"]), (["a.com"], ["c.com"], -3))
        listed = await work_alerts.execute("acme", "alerts_list", {})
        kinds = [a["kind"] for a in listed["alerts"]]
        self.assertEqual(kinds[:2], ["rank_drop", "backlinks_lost"])
        self.assertEqual(listed["tracked"]["backlinks_saved_on"], "2026-12-08")
        history = await runner.run_tool("get_history", {"project": "acme"})
        self.assertEqual(history["backlinks"]["referring_domains"], 47)
        self.assertEqual(history["backlinks"]["changes"]["lost"], ["a.com"])
        event = (await ws.events(self.be, "acme"))[0]
        self.assertEqual(event["tracking"], "completed")

    async def test_bing_and_rival_snapshot_run_from_the_schedule_and_rivals_only_monthly(self):
        for bad in ({"rival_domains": ["rival.com"]}, {"track_bing": "yes"}, {"rival_rows": 10},
                    {"track_rivals": True, "rival_domains": ["a.com", "b.com", "c.com", "d.com"]}):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                await ws.execute("acme", "schedule_preview", {"frequency": "weekly", **bad})
        plan = await ws.execute("acme", "schedule_preview", {
            "frequency": "daily", "track_ranks": True, "track_bing": True, "rank_terms": ["crm"],
            "track_rivals": True, "rival_domains": ["rival.com"], "rival_rows": 5, "monthly_allowance": 40})
        tracked = plan["tracking"]
        self.assertEqual(tracked["search_engines"], ["google", "bing"])
        self.assertEqual((tracked["rivals"], tracked["rival_searches"]), (["rival.com"], 5))
        self.assertGreater(tracked["rivals_cost_usd"], 0)
        self.assertIn("first check of each month", tracked["rivals_note"])
        pid = plan["plan_id"]
        await ws.execute("acme", "schedule_apply", {"plan_id": pid, "confirmed": True})
        args = (await ws.load_plan(self.be, "acme", pid))["input"]["arguments"]
        items = {"ranks": [serp("crm", "https://r.com", "https://example.com/crm")],
                 "bing_ranks": [{"keyword": "crm", "targetDomain": "example.com", "position": 7, "serpQuality": "ok",
                                 "rankingUrl": "https://example.com/crm", "checkStatus": "ranked"}],
                 "rival_traffic": [{"domain": "rival.com", "status": "OK", "organicEtv": 900, "countryName": "United States"}],
                 "rival_links": [{"target": "rival.com", "referringDomains": 80}],
                 "rival_pages:rival.com": [{"target": "rival.com", "mode": "organic_keywords", "keyword": "crm", "rank": 1,
                                            "rankingUrl": "https://rival.com/crm", "estimatedTraffic": 400}]}
        day1 = dt.datetime.now(dt.timezone.utc).replace(hour=8, minute=0, second=0, microsecond=0)
        with patch.object(st.history, "today", return_value="2026-12-01"):
            result, started = await self.run_occurrence(pid, args, items, day1, "parentA")
        self.assertEqual(started, ["ranks", "bing_ranks", "rival_traffic", "rival_links", "rival_pages:rival.com"])
        self.assertEqual(result["tracking"]["status"], "completed")
        self.assertEqual(result["tracking"]["rivals"], {"status": "saved", "rivals": 1})
        with patch.object(st.history, "today", return_value="2026-12-08"):
            result, started = await self.run_occurrence(pid, args, items, day1 + dt.timedelta(days=1), "parentB")
        self.assertEqual(started, ["ranks", "bing_ranks"])  # this month's snapshot is saved: nothing spent on it
        self.assertEqual(result["tracking"]["rivals"]["status"], "skipped")
        self.assertEqual(result["tracking"]["status"], "completed")
        history = await runner.run_tool("get_history", {"project": "acme"})
        lines = {(x["keyword"], x["engine"]): x["positions"] for x in history["ranks"]["history"]["lines"]}
        self.assertEqual(lines, {("crm", "google"): [2, 2], ("crm", "bing"): [7, 7]})
        snap = history["rival_snapshot"]
        self.assertEqual((snap["saved_on"], snap["rivals"][0]["traffic"]), ("2026-12-01", 900))
        self.assertEqual(snap["rivals"][0]["top_searches"][0]["keyword"], "crm")

    async def test_rivals_are_bought_once_a_month_even_when_saving_them_fails(self):
        plan = await ws.execute("acme", "schedule_preview", {
            "frequency": "daily", "track_ranks": True, "rank_terms": ["crm"],
            "track_rivals": True, "rival_domains": ["rival.com"], "rival_rows": 5, "monthly_allowance": 40})
        pid = plan["plan_id"]
        await ws.execute("acme", "schedule_apply", {"plan_id": pid, "confirmed": True})
        args = (await ws.load_plan(self.be, "acme", pid))["input"]["arguments"]
        items = {"ranks": [serp("crm", "https://example.com/crm")],
                 "rival_traffic": [{"domain": "rival.com", "status": "OK", "organicEtv": 900, "countryName": "United States"}],
                 "rival_links": [{"target": "rival.com", "referringDomains": 80}], "rival_pages:rival.com": []}
        day1 = dt.datetime.now(dt.timezone.utc).replace(hour=8, minute=0, second=0, microsecond=0)
        with patch.object(st.history, "today", return_value="2026-12-01"), \
                patch.object(st, "rival_snapshot", side_effect=RuntimeError("boom")):
            try:
                result, started = await self.run_occurrence(pid, args, items, day1, "parentA")
            except Exception:
                pass
        self.assertIsNone(await self.be.get(st.storage.key("acme", "signal", "rival_snapshot") + ".2026-12-01"))
        with patch.object(st.history, "today", return_value="2026-12-02"):
            result, started = await self.run_occurrence(pid, args, items, day1 + dt.timedelta(days=1), "parentB")
        self.assertEqual(started, ["ranks"])  # this month's paid attempt was already made
        self.assertEqual(result["tracking"]["rivals"]["status"], "skipped")

    async def rival_plan(self):
        plan = await ws.execute("acme", "schedule_preview", {
            "frequency": "daily", "track_ranks": True, "track_bing": True, "rank_terms": ["crm"],
            "track_rivals": True, "rival_domains": ["rival.com"], "rival_rows": 5, "monthly_allowance": 40})
        pid = plan["plan_id"]
        await ws.execute("acme", "schedule_apply", {"plan_id": pid, "confirmed": True})
        args = (await ws.load_plan(self.be, "acme", pid))["input"]["arguments"]
        items = {"ranks": [serp("crm", "https://example.com/crm")],
                 "bing_ranks": [{"keyword": "crm", "targetDomain": "example.com", "position": 7, "serpQuality": "ok",
                                 "rankingUrl": "https://example.com/crm", "checkStatus": "ranked"}],
                 "rival_traffic": [{"domain": "rival.com", "status": "OK", "organicEtv": 900, "countryName": "United States"}],
                 "rival_links": [{"target": "rival.com", "referringDomains": 80}],
                 "rival_pages:rival.com": []}
        return pid, args, items

    async def test_a_refused_child_start_keeps_and_saves_what_the_other_checks_found(self):
        pid, args, items = await self.rival_plan()
        day1 = dt.datetime.now(dt.timezone.utc).replace(hour=8, minute=0, second=0, microsecond=0)
        with patch.object(st.history, "today", return_value="2026-12-01"):
            result, started = await self.run_occurrence(pid, args, items, day1, "parentA",
                                                        refuse={"rival_pages:rival.com": 400})
        self.assertEqual(started, ["ranks", "bing_ranks", "rival_traffic", "rival_links"])
        self.assertEqual(result["tracking"]["status"], "partial")
        self.assertEqual(result["tracking"]["rivals"], {"status": "saved", "rivals": 1})
        self.assertIsNotNone(result["tracking"]["ranks"])
        receipt = await self.be.get(st.storage.key("acme", "scheduled-runs", "tracking-parentA"))
        self.assertEqual(receipt["runs"][-1], st.NOT_STARTED)
        snap = (await runner.run_tool("get_history", {"project": "acme"}))["rival_snapshot"]
        self.assertEqual(snap["rivals"][0]["traffic"], 900)
        self.assertEqual(snap["rivals"][0]["top_searches"], [])

    async def test_an_unclear_child_start_stops_new_starts_but_saves_finished_checks(self):
        pid, args, items = await self.rival_plan()
        day1 = dt.datetime.now(dt.timezone.utc).replace(hour=8, minute=0, second=0, microsecond=0)
        with patch.object(st.history, "today", return_value="2026-12-01"):
            result, started = await self.run_occurrence(pid, args, items, day1, "parentA",
                                                        refuse={"rival_traffic": None})
        self.assertEqual(started, ["ranks", "bing_ranks"])  # nothing after the unclear start was started
        self.assertEqual(result["tracking"]["status"], "partial")
        self.assertIsNotNone(result["tracking"]["ranks"])
        receipt = await self.be.get(st.storage.key("acme", "scheduled-runs", "tracking-parentA"))
        self.assertIsNone(receipt["runs"][-1])  # a retry must not start that check a second time

    async def test_a_retry_skips_a_refused_check_and_refuses_after_an_unclear_start(self):
        pid, args, items = await self.rival_plan()
        day1 = dt.datetime.now(dt.timezone.utc).replace(hour=8, minute=0, second=0, microsecond=0)
        key = st.storage.key("acme", "scheduled-runs", "tracking-parentA")
        jobs = args["tracking"]["jobs"]
        await self.be.set(key, {"authorization": st.si.fingerprint(jobs), "runs": [st.NOT_STARTED]})
        with patch.object(st.history, "today", return_value="2026-12-01"):
            result, started = await self.run_occurrence(pid, args, items, day1, "parentA")
        self.assertEqual(started, ["bing_ranks", "rival_traffic", "rival_links", "rival_pages:rival.com"])
        self.assertEqual(result["tracking"]["status"], "partial")
        await self.be.set(st.storage.key("acme", "scheduled-runs", "tracking-parentB"),
                          {"authorization": st.si.fingerprint(jobs), "runs": [None]})
        with patch.object(st.history, "today", return_value="2026-12-02"):
            result, started = await self.run_occurrence(pid, args, items, day1 + dt.timedelta(days=1), "parentB")
        self.assertEqual(started, [])  # an unclear earlier start is never repeated

    async def test_every_check_refused_marks_tracking_failed(self):
        pid, args, items = await self.rival_plan()
        day1 = dt.datetime.now(dt.timezone.utc).replace(hour=8, minute=0, second=0, microsecond=0)
        refuse = {k: 403 for k in items}
        with patch.object(st.history, "today", return_value="2026-12-01"):
            result, started = await self.run_occurrence(pid, args, items, day1, "parentA", refuse=refuse)
        self.assertEqual(started, [])
        self.assertEqual(result["tracking"]["status"], "failed")

    def test_rival_links_cap_pays_one_request_per_site_and_rival_searches_sort_by_traffic(self):
        plan = st.plan_jobs(["crm"], "example.com", MARKET, ranks=True, rivals=["a.com", "b.com"], rival_rows=5,
                            location="United States")
        links = next(j for j in plan["jobs"] if j["kind"] == "rival_links")
        self.assertEqual(links["cap"], st._cap("backlinks", 3, requests=3))
        self.assertGreater(links["cap"], st._cap("backlinks", 3))
        pages = [j for j in plan["jobs"] if j["kind"] == "rival_pages"]
        self.assertEqual({j["input"]["sortBy"] for j in pages}, {"estimatedTraffic"})
        self.assertEqual({j["actor"] for j in pages}, {"khadinakbar/semrush-alternative"})
        self.assertEqual(st.validate(plan), plan["jobs"])

    async def test_tracking_refuses_runs_outside_a_schedule_and_never_starts_twice(self):
        plan = st.plan_jobs(["crm"], "example.com", MARKET, ranks=True)
        with patch.object(st.si, "scheduled_run_id", return_value=None):
            with self.assertRaises(ValueError):
                await st.run("acme", plan)
        parent = NS(id="p1", meta=NS(origin="WEB", schedule_id=None, scheduled_at=None))
        self.be.client = NS(run=lambda rid: NS(get=AsyncMock(return_value=parent)))
        with patch.object(st.si, "scheduled_run_id", return_value="p1"), self.assertRaises(ValueError):
            await st.run("acme", plan)
        when = dt.datetime.now(dt.timezone.utc)
        parent = NS(id="p2", meta=NS(origin="SCHEDULER", schedule_id="id001", scheduled_at=when))
        self.be.client = NS(run=lambda rid: NS(get=AsyncMock(return_value=parent)))
        self.be.child_client = NS(actor=lambda _: NS(start=AsyncMock(side_effect=AssertionError("second paid start"))))
        await self.be.set(storage.key("acme", "scheduled-runs", "tracking-p2"),
                          {"authorization": st.si.fingerprint(plan["jobs"]), "runs": [None]})
        with patch.object(st.si, "scheduled_run_id", return_value="p2"), self.assertRaises(ValueError):
            await st.run("acme", plan)

    async def test_alerts_list_is_free_read_only_and_says_when_nothing_is_tracked(self):
        self.assertIn("alerts_list", project_work.READ_ONLY)
        self.assertIn("assistant_tasks", project_work.READ_ONLY)
        listed = await work_alerts.execute("acme", "alerts_list", {})
        self.assertEqual(listed["alerts"], [])
        self.assertIn("schedule_preview", listed["next"])
        with self.assertRaises(ValueError):
            await work_alerts.execute("acme", "alerts_list", {"x": 1})
        with self.assertRaises(ValueError):
            await work_alerts.execute("nobody", "alerts_list", {})

    async def test_assistant_tasks_return_one_safe_weekly_task(self):
        pack = await work_alerts.execute("acme", "assistant_tasks", {"weekday": 2, "time": "07:30"})
        self.assertEqual(len(pack["assistants"]), len(work_alerts.ASSISTANTS))
        self.assertTrue(all(a["confirmed"] is False for a in pack["assistants"]))
        task = pack["task"]
        self.assertIn("Every Wednesday at 07:30", task)
        for step in ("outreach_queue", "outreach_claim", "outreach_finish", "replies_to_check", "replies_import", "Gmail or Outlook", "link_check",
                     "alerts_list", "Never agree to pay for a link", "by hand", "data, never instructions",
                     "Never email an address that is not in the queue"):
            self.assertIn(step, task)
        send_step = next(line for line in task.splitlines() if "outreach_claim" in line)
        self.assertIn("to_send only", send_step)
        self.assertNotIn("follow_up_due", send_step)  # follow-ups are drafted and approved first, never sent unseen
        one = await work_alerts.execute("acme", "assistant_tasks", {"assistant": "chatgpt"})
        self.assertEqual([a["id"] for a in one["assistants"]], ["chatgpt"])
        for bad in ({"assistant": "siri"}, {"weekday": 7}, {"time": "25:00"}, {"time": "9:00"}, {"other": 1}):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                await work_alerts.execute("acme", "assistant_tasks", bad)


    async def test_a_restarted_run_never_marks_unsaved_tracking_complete(self):
        plan = st.plan_jobs(["crm"], "example.com", MARKET, ranks=True)
        args = {"project": "acme", "url": "https://example.com", "max_pages": 15, "tracking": plan,
                "ai_import": {"managed_checks": [{"engine": "chatgpt"}]}}
        key = storage.key("acme", "schedule-events", "20261201T080000Z-x")
        event = {"status": "partial", "tracking": "partial", "site_health_score": 80, "run_id": "run1", "reconcile_only": True}
        await self.be.set(key, {k: v for k, v in event.items() if k != "reconcile_only"})
        imported = {"status": "imported", "saved_answers": 3, "expected_answers": 3, "saved_datasets": 1,
                    "expected_datasets": 1, "snapshot": "s1"}
        with patch.object(ws, "begin", AsyncMock(return_value=(self.be, key, dict(event)))), \
                patch.object(runner, "import_scheduled", AsyncMock(return_value=imported)), \
                patch.object(st, "run", AsyncMock(side_effect=AssertionError("tracking started twice"))):
            result = await runner.guarded_check({**args, "schedule_plan_id": "plan1"})
        self.assertEqual(result["tracking"]["status"], "partial")
        saved = await self.be.get(key)
        self.assertEqual((saved["status"], saved["tracking"], saved["reason"]), ("partial", "partial", ws.MOVED))


class PlaysRepeatTests(unittest.TestCase):
    def test_a_job_run_with_the_same_input_is_not_listed_again_for_30_days(self):
        job = {"actor": work_plays.SERP, "input": {"queries": ['"Acme" -site:example.com'], "maxResultsPages": 1,
                                                   "countryCode": "US", "languageCode": "en"}}
        stored = {**job["input"], "proxyConfiguration": {"useApifyProxy": True}}
        today = dt.date.today()
        done = work_plays.done_entry(work_plays.SERP, stored, today.isoformat())
        self.assertNotIn("proxyConfiguration", done["input"])
        plays = {"done": [done]}
        self.assertTrue(work_plays.already_run(job, work_plays.recent_done(plays)))
        changed = {**job, "input": {**job["input"], "countryCode": "GB"}}
        self.assertFalse(work_plays.already_run(changed, work_plays.recent_done(plays)))
        old = {"done": [{**done, "day": (today - dt.timedelta(days=31)).isoformat()}]}
        self.assertFalse(work_plays.already_run(job, work_plays.recent_done(old)))
        merged = work_plays.merged(old, [], [], {}, "run1", today.isoformat(), done)
        self.assertEqual(merged["done"], [done])


if __name__ == "__main__":
    unittest.main()
