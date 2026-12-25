import pathlib
import sys
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "connector"))
import work_research as research


class ResearchTests(unittest.TestCase):
    def test_zero_demand_keeps_source(self):
        row = research.rows("keywords", [{"term": "apple", "search_volume": 0}], "CSV", "2026-01-01")[0]
        self.assertEqual(row["search_volume"], 0)
        self.assertEqual(row["provenance"], "user_imported")

    def test_wrong_page_host_fails(self):
        with self.assertRaises(ValueError):
            research.rows("pages", [{"term": "apple", "domain": "example.org", "url": "https://other.org/a", "position": 2}], "CSV", "2026-01-01")


from datetime import datetime
from types import SimpleNamespace as Obj
from unittest.mock import AsyncMock, Mock
import history
import storage


class EvidenceTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.be = storage.MemoryBackend()
        storage.set_backend(self.be)
        self.addCleanup(storage.set_backend, None)
        self.project = {"meta": {"brand": {"name": "Alpha", "competitors": ["rival.com"]}},
                        "panel": [{"prompt_id": "q", "prompt": "Which CRM?", "topic": "CRM"}], "runs": []}
        self.view = research.report(self.project, {})
        self.jobs = research.plan(self.view)["jobs"]
        self.client = Mock()
        self.backend = Obj(selection=Obj(caller=self.client, owner="me"))
        self.run = Obj(id="a"*17, user_id="me", status="SUCCEEDED", act_id="actor",
                       default_dataset_id="ds", default_key_value_store_id="kv", finished_at=datetime.now())
        self.client.run.return_value.get = AsyncMock(return_value=self.run)
        self.client.actor.return_value.get = AsyncMock(return_value=Obj(id="actor"))
        ds = self.client.dataset.return_value
        ds.get = AsyncMock(return_value=Obj(id="ds", user_id="me", act_run_id=self.run.id, item_count=1))

    def inputs(self, actor):
        job = next(j for j in self.jobs if j["actor"] == actor)
        self.client.key_value_store.return_value.get_record = AsyncMock(return_value={"value": job["input"]})
        return job["input"]

    async def test_scope_checked_before_loading_dataset(self):
        self.run.user_id = "stranger"
        with self.assertRaises(ValueError):
            await research.run_rows(self.backend, self.run.id, self.view)
        self.client.dataset.assert_not_called()

    async def test_actor_and_market_mismatch(self):
        self.inputs(research.ACTOR)
        self.run.act_id = "other"
        with self.assertRaises(ValueError):
            await research.run_rows(self.backend, self.run.id, self.view)
        self.client.dataset.assert_not_called()
        self.run.act_id = "actor"
        self.client.dataset.return_value.list_items = AsyncMock(return_value=Obj(items=[{"keyword": "CRM", "locationCode": 2124, "languageCode": "en", "searchVolume": 200}]))
        with self.assertRaisesRegex(ValueError, "market"):
            await research.run_rows(self.backend, self.run.id, self.view)

    async def test_foreign_term_and_rival(self):
        for actor, row in [(research.SERP, {"search_query": "unrelated", "country_code": "US", "language_code": "en"}),
                           (research.TRAFFIC, {"domain": "wrong.org", "countryName": "United States", "languageCode": "en"})]:
            self.inputs(actor)
            self.client.dataset.return_value.list_items = AsyncMock(return_value=Obj(items=[row]))
            with self.assertRaises(ValueError):
                await research.run_rows(self.backend, self.run.id, self.view)

    async def test_project_revision_and_replay(self):
        await history.save_results("alpha", [], brand={"domain": "alpha.org"})
        args = {"expected_revision": 0, "source": "Search export", "observed_at": "2026-01-01",
                "pages": [{"term": "CRM", "url": "https://example.com/crm", "domain": "example.com", "position": 2, "estimated_traffic": 20}]}
        first = await research.execute("alpha", "research_import", args)
        replay = await research.execute("alpha", "research_import", args)
        self.assertEqual(first, replay)
        self.assertEqual(first, await research.execute("alpha", "research_get", {}))
        with self.assertRaises(ValueError):
            await research.execute("alpha", "research_import", {**args, "source": "Another export"})

    async def test_verified_ai_citations(self):
        inp = self.inputs(research.AI_ACTOR)
        row = {"platform": inp["platforms"][0], "query": "Which CRM?", "brand_mentioned": True,
               "brand_mention_count": 1, "sentiment": "positive", "competitor_mentions": ["rival.com"],
               "cited_urls": ["https://example.com/r"], "mention_position_score": 3}
        self.client.dataset.return_value.list_items = AsyncMock(return_value=Obj(items=[row]))
        result = await research.run_rows(self.backend, self.run.id, self.view)
        self.assertEqual(result["citations"][0]["url"], "https://example.com/r")
        self.assertEqual(result["ai"][1]["mentions"], 1)
        self.assertIsNone(result["ai"][0]["position"])

    async def test_serp_keeps_rank_and_volume_uses_organic_field(self):
        for actor, row, key, metric, expected in [
            (research.SERP, {"search_query": "CRM", "country_code": "US", "language_code": "en",
                             "organic_results": [{"url": "https://rival.com/guide", "position": 2}]},
             "pages", "position", 2),
            (research.TRAFFIC, {"domain": "rival.com", "countryName": "United States", "languageCode": "en",
                                "organicEtv": 97.5, "visits": 20000, "status": "OK"},
             "competitors", "estimated_organic_traffic", 97.5)]:
            self.inputs(actor)
            self.client.dataset.return_value.list_items = AsyncMock(return_value=Obj(items=[row]))
            result = await research.run_rows(self.backend, self.run.id, self.view)
            self.assertEqual(result[key][0][metric], expected)
            self.assertEqual(result[key][0]["run_id"], self.run.id)

    async def test_provisional_terms_only_quote_rank_discovery(self):
        project = dict(self.project, panel=[], onboarding={"stage": "competitors", "terms": [{"term": "CRM", "selected": True}]})
        jobs = research.plan(research.report(project, {}))["jobs"]
        self.assertIn(research.SERP, [j["actor"] for j in jobs])
        self.assertNotIn(research.ACTOR, [j["actor"] for j in jobs])

    async def test_ranked_keyword_source_estimate_and_scope(self):
        self.inputs(research.RANKED)
        row = {"target": "rival.com", "mode": "organic_keywords", "locationName": "United States",
               "languageCode": "en", "rank": 4, "keyword": "CRM systems", "estimatedTraffic": 17.2,
               "rankingUrl": "https://rival.com/top"}
        self.client.dataset.return_value.list_items = AsyncMock(return_value=Obj(items=[row]))
        result = await research.run_rows(self.backend, self.run.id, self.view)
        self.assertEqual(result["pages"][0]["estimated_traffic"], 17.2)
        row["rankingUrl"] = "https://other.com/poison"
        with self.assertRaises(ValueError):
            await research.run_rows(self.backend, self.run.id, self.view)

    async def test_delayed_import_retains_scope_after_other_measurements(self):
        actual = self.inputs(research.ACTOR)
        self.view["keywords"].append({"term": "CRM", "search_volume": 50})
        self.assertIsNotNone(research.match_job(self.view, actual))
        self.view["terms"] = ["unrelated"]
        self.assertIsNone(research.match_job(self.view, actual))

    async def test_ranked_recommendations_require_explicit_order(self):
        names = ["Alpha", "Rival"]
        text = "Our top recommendations:\n1. **Rival** — a choice for teams\n2. Alpha: reporting"
        self.assertEqual(research.numbered_recommendations(text, names), {"Rival": (1, "1. **Rival**"), "Alpha": (2, "2. Alpha")})
        for ambiguous in ("1. Rival\n2. Alpha", "Rival is followed by Alpha.",
                          "Top recommendations:\n2. Rival\n1. Alpha",
                          "Top recommendations:\n1. Rival and Alpha\n3. Rival",
                          "Top recommendations:\n1. Alpha\n2. Alpha"):
            self.assertEqual(research.numbered_recommendations(ambiguous, names), {})
        data = {**self.project, "meta": {"brand": {"name": "Alpha", "competitors": ["Rival"]}},
                "runs": [{"platform": "claude", "prompt_id": "q", "date": "2026-01-05", "snapshot": "first",
                          "mentioned": True, "competitors": "Rival", "answer_text": text}]}
        ai = research.report(data, {})["ai"]
        self.assertEqual([(r["brand"], r["position"], r["position_samples"]) for r in ai], [("Alpha", 2, 1), ("Rival", 1, 1)])

    async def test_new_rival_never_inherits_old_zero(self):
        base = {"platform": "claude", "prompt_id": "q", "date": "2026-01-05", "snapshot": "first",
                "mentioned": True, "competitors": ""}
        def result(row):
            return research.report({**self.project, "runs": [row]}, {})
        unknown = result(base)
        self.assertEqual([x["brand"] for x in unknown["ai"]], ["Alpha"])
        self.assertTrue(any(j["input"].get("platforms") == ["claude"] for j in research.plan(unknown)["jobs"]))
        known = result(dict(base, monitored_competitors=["rival.com"]))
        self.assertEqual((known["ai"][1]["mentions"], known["ai"][1]["answers"]), (0, 1))
        self.assertFalse(any(j["input"].get("platforms") == ["claude"] for j in research.plan(known)["jobs"]))
        positive = result(dict(base, competitors="rival.com"))
        self.assertEqual((positive["ai"][1]["mentions"], positive["ai"][1]["answers"]), (1, None))

    async def test_verified_run_retry_returns_latest_report_even_with_stale_revision(self):
        from unittest.mock import patch
        await history.save_results("alpha", [], brand={"domain": "alpha.org"})
        rid = self.run.id
        measurement = {"keywords": [{"term": "CRM", "search_volume": 4, "provenance": "verified_actor_run",
                                     "actor": research.ACTOR, "run_id": rid, "dataset_id": "ds"}]}
        with patch.object(research, "run_rows", AsyncMock(return_value=measurement)) as verified:
            await research.execute("alpha", "research_import", {"expected_revision": 0, "run_id": rid})
            second = await research.execute("alpha", "research_import", {
                "expected_revision": 1, "source": "Sheet", "observed_at": "2026-01-01",
                "keywords": [{"term": "support", "search_volume": 5}]})
            for revision in (0, 1, 2):
                self.assertEqual(await research.execute("alpha", "research_import", {
                    "run_id": rid, "expected_revision": revision}), second)
            verified.assert_awaited_once()
            with self.assertRaisesRegex(ValueError, "revision"):
                await research.execute("alpha", "research_import", {"run_id": "b"*17, "expected_revision": 0})

    async def test_private_saved_answers_yield_only_ranked_labels(self):
        text = "Top recommendations:\n1. Rival — private explanation\n2. Alpha: private reasoning"
        await history.save_results("alpha", [{"snapshot": "baseline", "prompt_id": "q", "platform": "claude",
                                               "answer_text": text, "competitors": "Rival", "mentioned": True,
                                               "recommended": True}], panel=[{"prompt_id": "q", "type": "awareness", "prompt": "Which CRM?"}],
                                   brand={"name": "Alpha", "domain": "alpha.org", "competitors": ["Rival"]})
        saved = await history.load_project("alpha")
        self.assertNotIn("answer_text", saved["runs"][0])
        result = await research.execute("alpha", "research_get", {"lists": ["ai"]})
        self.assertEqual([r["position"] for r in result["ai"]], [2, 1])
        self.assertNotIn("private reasoning", str(result))

    async def many_checks(self, rounds=12, questions=6, first=0):
        panel = [{"prompt_id": f"q{n}", "type": "awareness", "prompt": f"Which CRM is best for team {n}?"} for n in range(questions)]
        rivals = [f"Rival {n}" for n in range(5)]
        await history.save_results("alpha", [], panel=panel, brand={"name": "Alpha", "domain": "alpha.org", "competitors": rivals})
        for n in range(first, rounds):
            await history.save_results("alpha", [
                {"snapshot": f"week-{n:02d}", "prompt_id": q["prompt_id"], "platform": tool, "date": f"2026-{1 + n // 28:02d}-{1 + n % 28:02d}",
                 "mentioned": True, "recommended": n % 2 == 0, "competitors": ";".join(rivals[:3]), "monitored_competitors": ";".join(rivals),
                 "cited_urls": [f"https://news.example/{n % 4}", "https://blog.example/list"]}
                for q in panel for tool in ("chatgpt", "claude", "perplexity")])

    async def test_the_two_long_lists_come_in_parts_newest_first_and_complete(self):
        await self.many_checks()
        whole = research.report({**await history.load_project("alpha"), "first_party": {}}, {})
        view = await research.execute("alpha", "research_get", {})
        # Without asking: the newest rows, for a page that was opened before the engine sent parts. Asking for none sends none.
        for kind in ("ai", "citations"):
            self.assertTrue(0 < len(view[kind]) <= 100 < whole["coverage"][kind], kind)
            self.assertEqual(view[kind][0]["observed_at"], max(r["observed_at"] for r in whole[kind]))
        none = await research.execute("alpha", "research_get", {"lists": []})
        self.assertEqual((none["ai"], none["citations"], none["coverage"]), ([], [], whole["coverage"]))
        self.assertEqual(view["coverage"], whole["coverage"])  # the totals still say what is there
        self.assertEqual({k: v["total"] for k, v in view["long_lists"].items() if k != "how"}, {"ai": 576, "citations": 288})
        self.assertIn('"lists"', view["long_lists"]["how"])
        for field in ("keywords", "competitors", "pages", "terms", "market", "brand", "questions", "rivals", "rival_domains"):
            self.assertEqual(view[field], whole[field], field)
        for kind in ("ai", "citations"):
            rows, offset = [], 0
            while offset is not None:
                part = await research.execute("alpha", "research_get", {"lists": [kind], "offset": offset, "limit": 50})
                self.assertLessEqual(len(part[kind]), 50)
                rows += part[kind]
                offset = part["long_lists"][kind]["next"]
            pages = [r.pop("cited_pages") for r in rows if "cited_pages" in r]
            self.assertTrue(all(n == 2 for n in pages))
            order = lambda r: (r["snapshot"], r["term"], r["engine"], r.get("brand") or r.get("url"))
            self.assertEqual(sorted(rows, key=order), sorted(whole[kind], key=order))
            days = [r["observed_at"] for r in rows]
            self.assertEqual(days, sorted(days, reverse=True))
        # A web address sends everything as text.
        text = await research.execute("alpha", "research_get", {"lists": "ai,citations", "offset": "0", "limit": "5"})
        self.assertTrue(text["ai"] and text["citations"])
        for wrong in ({"lists": ["ranks"]}, {"lists": 5}, {"lists": [["ai"]]}, {"offset": -1}, {"limit": 201}, {"limit": 0}, {"limit": True}, {"since": 1}):
            with self.assertRaises(ValueError):
                await research.execute("alpha", "research_get", wrong)

    async def test_the_answer_does_not_grow_with_the_number_of_checks(self):
        import work_actions
        await self.many_checks(rounds=3)
        few = work_actions.size(await research.execute("alpha", "research_get", {"lists": []}))
        few_rows = work_actions.size(await research.execute("alpha", "research_get", {"lists": ["ai", "citations"]}))
        await self.many_checks(rounds=60, first=3)
        self.assertLess(work_actions.size(await research.execute("alpha", "research_get", {"lists": []})), few + 200)
        self.assertLess(work_actions.size(await research.execute("alpha", "research_get", {})), few_rows * 1.5)
        self.assertLess(work_actions.size(await research.execute("alpha", "research_get", {"lists": ["ai", "citations"]})), few_rows * 1.5)

    async def test_plan_and_sources_still_see_every_check(self):
        import work_offpage
        await self.many_checks()
        whole = research.report({**await history.load_project("alpha"), "first_party": {}}, {})
        sources = {(r["term"], r["engine"], r["url"]) for r in (await work_offpage.research_view("alpha"))["citations"]}
        self.assertEqual(sources, {(r["term"], r["engine"], r["url"]) for r in whole["citations"]})
        self.assertEqual(await research.execute("alpha", "research_plan", {}), research.plan(whole))

    async def test_an_import_answers_with_its_own_rows_only(self):
        await self.many_checks(rounds=2)
        args = {"expected_revision": 0, "source": "Export", "observed_at": "2026-01-01",
                "citations": [{"term": "Which CRM is best for team 1?", "url": "https://paper.example/a", "engine": "Claude"}]}
        for _ in range(2):  # the second one is the same request again after a lost answer
            reply = await research.execute("alpha", "research_import", args)
            self.assertEqual([r["url"] for r in reply["citations"]], ["https://paper.example/a"])
            self.assertEqual((reply["ai"], reply["long_lists"]["citations"]["total"]), ([], 49))

    async def test_first_party_history_and_google_provenance(self):
        await history.save_results("alpha", [], brand={"name": "Alpha", "domain": "alpha.org"})
        await history.save_signal("alpha", "search", {"clicks": 8, "impressions": 100,
                                  "top_questions": [{"query": "Which CRM?", "clicks": 8, "impressions": 100, "position": 3.5}]})
        await history.save_signal("alpha", "traffic", {"all_visits": 40, "ai_visits": 2})
        get = lambda: research.execute("alpha", "research_get", {})
        view = await get()
        self.assertEqual(view["first_party"]["gsc"]["provenance"], "user_imported")
        self.assertEqual(view["first_party"]["ga4"]["all_visits"], 40)
        for service, source, rows in [("ga4", "Google Analytics 4", [{"source": "chatgpt.com", "sessions": 10}]),
                                      ("gsc", "Google Search Console", [{"term": "CRM", "position": 3, "clicks": 14, "impressions": 60}])]:
            for site, day in [("alpha.org", "2026-01-25"), ("other.org", "2026-01-27")]:
                record = dict(service=service, source=source, website=site, property="owned", start_date="2026-01-01", end_date=day,
                              observed_at="2026-01-28", rows=rows)
                await self.be.set(storage.key("alpha", "google", service, day), record)
        view = await get()
        self.assertEqual(view["first_party"]["gsc"]["rows"][0]["clicks"], 14)
        self.assertEqual(view["first_party"]["ga4"]["rows"][0]["sessions"], 10)
        self.assertEqual(view["first_party"]["ga4"]["end_date"], "2026-01-25")
        self.assertEqual(view["first_party"]["gsc"]["provenance"], "google_sync")
        self.assertEqual(view["keywords"], [])

    async def test_search_sync_carries_trend_pages_countries_devices_and_previous_period(self):
        await history.save_results("alpha", [], brand={"name": "Alpha", "domain": "alpha.org"})
        base = dict(service="gsc", source="Google Search Console", website="alpha.org", property="sc-domain:alpha.org",
                    start_date="2026-01-01", end_date="2026-01-28", observed_at="2026-01-31",
                    rows=[{"term": "alpha crm", "clicks": 9, "impressions": 90, "position": 2.1}])
        await self.be.set(storage.key("alpha", "google", "gsc", "2026-01-28"), base)
        old = (await research.execute("alpha", "research_get", {}))["first_party"]["gsc"]
        self.assertEqual(old["rows"][0]["term"], "alpha crm")
        for key in ("totals", "daily", "pages", "countries", "devices", "previous"):
            self.assertNotIn(key, old, "an older query-only record stays as it was")
        record = dict(base, totals={"clicks": 9, "impressions": 90, "ctr": 0.1, "position": 2.1, "secret": "x"},
                      daily=[{"date": "2026-01-01", "clicks": 4, "impressions": 40, "position": 2.0, "extra": 1}, "bad", {"clicks": 1}],
                      pages=[{"page": "https://alpha.org/blog", "clicks": 9, "impressions": 90, "position": True}] * 150,
                      countries=[{"country": "usa", "clicks": 5, "impressions": 50, "position": 3}],
                      devices=[{"device": "MOBILE", "clicks": 6, "impressions": 60, "position": 2}],
                      previous={"start_date": "2025-12-04", "end_date": "2025-12-31",
                                "totals": {"clicks": 20, "impressions": 100, "ctr": 0.2, "position": 4.0},
                                "daily": [{"date": "2025-12-04", "clicks": 20, "impressions": 100, "position": 4}],
                                "rows": [{"term": "alpha crm", "clicks": 20, "impressions": 100, "position": 12.5}],
                                "pages": "not a list"})
        await self.be.set(storage.key("alpha", "google", "gsc", "2026-01-28"), record)
        gsc = (await research.execute("alpha", "research_get", {}))["first_party"]["gsc"]
        self.assertEqual(gsc["totals"], {"clicks": 9, "impressions": 90, "ctr": 0.1, "position": 2.1})
        self.assertEqual(gsc["daily"], [{"date": "2026-01-01", "clicks": 4, "impressions": 40, "position": 2.0}])
        self.assertEqual(len(gsc["pages"]), 100)
        self.assertIsNone(gsc["pages"][0]["position"], "true is not a position")
        self.assertEqual(gsc["countries"][0]["country"], "usa")
        self.assertEqual(gsc["devices"][0]["device"], "MOBILE")
        self.assertEqual(gsc["previous"]["totals"]["clicks"], 20)
        self.assertEqual(gsc["previous"]["rows"][0]["position"], 12.5)
        self.assertEqual(gsc["previous"]["pages"], [])
        self.assertEqual((gsc["previous"]["start_date"], gsc["previous"]["end_date"]), ("2025-12-04", "2025-12-31"))

    async def test_synced_traffic_totals_ai_visits_and_flags_checkout_returns(self):
        await history.save_results("alpha", [], brand={"name": "Alpha", "domain": "alpha.org"})
        rows = [{"source": "chatgpt.com", "sessions": 524}, {"source": "(direct)", "sessions": 418},
                {"source": "checkout.stripe.com", "sessions": 172}, {"source": "google", "sessions": 143},
                {"source": "accounts.google.com", "sessions": 92}, {"source": "perplexity.ai / referral", "sessions": 6},
                {"source": "chatgpt.com", "sessions": "bad"}]
        await self.be.set(storage.key("alpha", "google", "ga4", "2026-01-25"),
                          dict(service="ga4", source="Google Analytics 4", website="alpha.org", property="owned",
                               start_date="2026-01-01", end_date="2026-01-25", observed_at="2026-01-26", rows=rows))
        ga4 = (await research.execute("alpha", "research_get", {}))["first_party"]["ga4"]
        self.assertEqual((ga4["all_visits"], ga4["ai_visits"], ga4["return_visits"]), (1355, 530, 264))
        self.assertEqual(ga4["ai_share"], round(530 / 1355, 4))
        self.assertEqual(ga4["assistants"], [{"assistant": "ChatGPT", "visits": 524}, {"assistant": "Perplexity", "visits": 6}])
        by_source = {row["source"]: row for row in ga4["rows"]}
        self.assertEqual(by_source["chatgpt.com"]["assistant"], "ChatGPT")
        self.assertEqual(by_source["checkout.stripe.com"]["returning_from"], "Stripe checkout")
        self.assertEqual(by_source["accounts.google.com"]["returning_from"], "Google sign-in")
        self.assertNotIn("assistant", by_source["google"])
        self.assertNotIn("returning_from", by_source["(direct)"])

    async def test_same_source_observation_is_counted_once_across_imports(self):
        row = dict(prompt_id="q", platform="claude", source_dataset_id="dataset01", date="2026-01-01", mentioned=True)
        project = {**self.project, "runs": [dict(row, snapshot="first"), dict(row, snapshot="copy")]}
        self.assertEqual(sum(x["answers"] for x in research.report(project, {})["ai"]), 1)
        verified = {"ai": [dict(term="Which CRM?", engine="Claude", brand="Alpha", answers=1,
                                 dataset_id="dataset01", provenance="verified_actor_run")]}
        self.assertEqual(research.report(project, verified)["ai"], verified["ai"])

    async def test_website_change_hides_legacy_google_mirrors(self):
        await history.save_results("alpha", [], brand={"name": "Alpha", "domain": "alpha.org"})
        await history.save_signal("alpha", "search", {"clicks": 12, "impressions": 35})
        await history.save_signal("alpha", "traffic", {"all_visits": 26})
        for service, source in (("gsc", "Google Search Console"), ("ga4", "Google Analytics 4")):
            await self.be.set(storage.key("alpha", "google", service, "2026-01-25"),
                              dict(service=service, source=source, website="alpha.org", property="alpha",
                                   start_date="2026-01-01", end_date="2026-01-25", rows=[]))
        meta_key = storage.key("alpha", "meta")
        meta = await self.be.get(meta_key)
        await self.be.set(meta_key, {**meta, "brand": {"domain": "bravo.org"}})
        result = await research.execute("alpha", "research_get", {})
        self.assertEqual(result["first_party"], {"gsc": None, "ga4": None})
