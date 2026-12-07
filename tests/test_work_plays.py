import datetime as dt
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "connector"))
import storage  # noqa: E402
import work_citation_outreach as citation  # noqa: E402
import work_offpage as offpage  # noqa: E402
import work_outreach as outreach  # noqa: E402
import work_plays as plays  # noqa: E402
from test_work_outreach import DRAFT  # noqa: E402

DAY = dt.date(2026, 12, 7)
VIEW = {"brand": {"name": "Acme", "site": "https://acme.io"}, "rival_domains": {"rival.com": 3},
        "terms": ["crm software", "best crm"], "questions": ["Best CRM?"], "market": {"country": "us", "language": "en"},
        "pages": [{"term": "best crm", "url": "https://list.com/best-crm", "position": 2},
                  {"term": "best crm", "url": "https://blog.com/crm-guide", "position": 6}],
        "citations": [{"term": "Best CRM?", "engine": "ChatGPT", "url": "https://list.com/best-crm"}]}


def sources(prospects=(), rows=None):
    return offpage.build_sources(VIEW, list(prospects), "acme.io", ["rival.com"], rows)[0]


class PlanTests(unittest.TestCase):
    def test_plan_lists_capped_jobs_inside_scope(self):
        jobs = []
        plays.link_jobs(VIEW, sources(), jobs)
        plays.contact_jobs(sources(), [], {}, [{"name": "Jane Doe", "domain": "list.com"}], jobs)
        by_actor = {j["actor"]: j for j in jobs}
        self.assertEqual(by_actor[plays.SERP]["input"]["queries"], ['"Acme" -site:acme.io'])
        self.assertEqual(by_actor[plays.PROSPECTS]["input"]["excludeDomains"], ["rival.com"])
        self.assertEqual(by_actor[plays.BACKLINKS]["input"]["targets"], ["rival.com"])
        self.assertEqual(by_actor[plays.SITE]["input"]["startUrls"], [{"url": "https://list.com"}, {"url": "https://blog.com"}])
        self.assertEqual(by_actor[plays.WORK]["input"]["directLeads"], [{"fullName": "Jane Doe", "companyDomain": "list.com"}])
        broken = [j for j in jobs if j["actor"] == plays.BROKEN]
        self.assertEqual({j["input"]["startUrl"] for j in broken}, {"https://list.com/best-crm", "https://blog.com/crm-guide"})
        for job in jobs:
            self.assertGreater(job["maxTotalChargeUsd"], 0)
            self.assertTrue(plays.in_scope(job["actor"], job["input"], VIEW, sources(), {}, []), job["actor"])

    def test_people_must_be_named_authors_on_source_sites(self):
        for bad in ([{"name": "x", "domain": "list.com"}], [{"name": "Jane Doe", "domain": "other.com"}], ["Jane"]):
            with self.assertRaises(ValueError):
                plays.leads_from(bad, sources())

    def test_out_of_scope_inputs_are_refused(self):
        found = sources()
        cases = [(plays.SERP, {"queries": ["anything"]}), (plays.PROSPECTS, {"targetDomain": "acme.io", "keywords": ["x"]}),
                 (plays.BACKLINKS, {"mode": "backlinks", "targets": ["someone.com"]}),
                 (plays.BROKEN, {"mode": "crawl", "maxPages": 50, "startUrl": "https://list.com/best-crm"}),
                 (plays.SITE, {"startUrls": [{"url": "https://other.com"}]}),
                 (plays.WORK, {"directLeads": [{"fullName": "A B", "companyDomain": "list.com"}],
                               "linkedinUrls": ["https://linkedin.com/in/x"]}),
                 (plays.CHECK, {"emails": ["stranger@x.com"]})]
        for actor, actual in cases:
            self.assertFalse(plays.in_scope(actor, actual, VIEW, found, {}, []), actor)

    def test_stored_defaults_are_allowed_but_never_added_scope(self):
        import work_research
        planned = {"queries": ["best crm"], "maxResultsPages": 1, "countryCode": "US", "languageCode": "en"}
        stored = {**planned, "startUrls": [], "device": "desktop", "includeAds": True, "maxConcurrency": 10}
        self.assertTrue(work_research.same_input(planned, stored))
        self.assertTrue(plays.in_scope(plays.SERP, {**stored, "queries": ['"Acme" -site:acme.io']}, VIEW, sources(), {}, []))
        for extra in ({"startUrls": ["https://x.com"]}, {"targetDomains": ["x.com"]}, {"site": "x.com"}):
            self.assertFalse(work_research.same_input(planned, {**stored, **extra}), extra)
            self.assertFalse(plays.in_scope(plays.SERP, {**stored, "queries": ['"Acme" -site:acme.io'], **extra},
                                            VIEW, sources(), {}, []), extra)
        self.assertFalse(work_research.same_input(planned, {**stored, "maxResultsPages": 5}))
        tools_defaults = {"userAgent": "LinkChecker/2.0 (+https://apify.com)", "proxyConfiguration": {"useApifyProxy": False}}
        self.assertTrue(work_research.same_input(planned, {**stored, **tools_defaults}))
        for bad in ({"proxyConfiguration": {"proxyUrls": ["http://p.example:8000"]}}, {"note": "see https://x.com"}):
            self.assertFalse(work_research.same_input(planned, {**stored, **bad}), bad)


class RowTests(unittest.TestCase):
    def test_page_rows(self):
        skip = ["acme.io", "rival.com"]
        serp = plays.page_rows(plays.SERP, [{"organic_results": [{"url": "https://news.com/acme-launch", "title": "Acme"},
                                                                   {"url": "https://acme.io/about"}]}], skip)
        self.assertEqual([(r["url"], r["play"]) for r in serp], [("https://news.com/acme-launch", "unlinked_mention")])
        opp = plays.page_rows(plays.PROSPECTS, [{"url": "https://r.com/tools", "opportunityType": "resource_page"},
                                                {"url": "https://r.com/x", "opportunityType": "unknown"}], skip)
        self.assertEqual([(r["play"], r["type"], r["channel"]) for r in opp], [("resource_page", "resource", "email")])
        links = plays.page_rows(plays.BACKLINKS, [{"sourceUrl": "https://w.com/post", "target": "rival.com"},
                                                  {"sourceUrl": "https://rival.com/own", "target": "rival.com"}], skip)
        self.assertEqual([r["url"] for r in links], ["https://w.com/post"])
        broken = plays.page_rows(plays.BROKEN, [{"sourceUrl": "https://list.com/best-crm", "url": "https://dead.com/x",
                                                 "isBroken": True, "status": 404},
                                                {"sourceUrl": "https://list.com/best-crm", "url": "https://ok.com", "isBroken": False}], skip)
        self.assertEqual(len(broken), 1)
        self.assertIn("404", broken[0]["action"])
        self.assertEqual(plays.page_rows(plays.SERP, [{"organic_results": [{"url": "https://x.com/?email=a@b.com"}]}], skip), [])

    def test_contact_rows_only_keep_real_addresses(self):
        site, _ = plays.contact_rows(plays.SITE, [{"domain": "list.com", "emails": ["Editor@List.com", "x@gmail.com", "bad"],
                                                   "source_url": "https://list.com/contact"}])
        self.assertEqual([(c["email"], c["kind"]) for c in site], [("editor@list.com", "site")])
        work, _ = plays.contact_rows(plays.WORK, [{"email": "jane@list.com", "emailQuality": "confirmed", "companyDomain": "list.com"},
                                                  {"email": "guess@list.com", "emailQuality": "pattern", "companyDomain": "list.com"},
                                                  {"email": "me@elsewhere.com", "emailQuality": "confirmed", "companyDomain": "list.com"}])
        self.assertEqual([c["email"] for c in work], ["jane@list.com"])
        _, checks = plays.contact_rows(plays.CHECK, [{"email": "A@b.com", "status": "invalid", "score": 5},
                                                     {"email": "c@d.com", "status": "weird"}])
        self.assertEqual(checks, {"a@b.com": {"status": "invalid", "score": 5}})

    def test_merge_dedupes_and_caps(self):
        row = {"url": "https://r.com/tools", "play": "resource_page", "type": "resource", "channel": "email", "action": "a", "detail": ""}
        once = plays.merged({}, [row, row], [], {}, "r1", "2026-12-07")
        twice = plays.merged(once, [row], [], {}, "r2", "2026-12-08")
        self.assertEqual((len(twice["rows"]), twice["runs"]), (1, ["r1", "r2"]))
        with patch.dict(plays.LIMITS, {"rows": 1}):
            with self.assertRaisesRegex(ValueError, "full"):
                plays.merged(once, [{**row, "url": "https://r.com/2"}], [], {}, "r3", "2026-12-08")

    def test_play_rows_join_sources_as_warm_targets(self):
        rows = [{"url": "https://blog.com/crm-guide", "play": "broken_link", "type": "article", "channel": "email",
                 "action": "Tell them about the broken link.", "detail": "https://dead.com"},
                {"url": "https://pod.com/show", "play": "podcast", "type": "podcast", "channel": "email", "action": "Pitch.", "detail": ""},
                {"url": "https://rival.com/x", "play": "podcast", "type": "podcast", "channel": "email", "action": "Pitch.", "detail": ""}]
        by_url = {s["url"]: s for s in sources(rows=rows)}
        self.assertNotIn("https://rival.com/x", by_url)
        self.assertEqual(by_url["https://pod.com/show"]["priority"], "medium")
        guide = by_url["https://blog.com/crm-guide"]
        self.assertEqual((guide["plays"][0]["play"], guide["action"]), ("broken_link", "Tell them about the broken link."))


class FakeClient:
    def __init__(self, runs, actors, owner="u1"):
        self.runs, self.actors, self.owner = runs, actors, owner

    def run(self, run_id):
        return SimpleNamespace(get=self._async(self.runs.get(run_id, {}).get("run")))

    def actor(self, name):
        found = self.actors.get(name.replace("~", "/"))
        return SimpleNamespace(get=self._async(SimpleNamespace(id=found) if found else None))

    def key_value_store(self, store_id):
        run = next(r for r in self.runs.values() if r["run"].default_key_value_store_id == store_id)

        async def get_record(key):
            return {"value": run["input"]}
        return SimpleNamespace(get_record=get_record)

    def dataset(self, dataset_id):
        run = next(r for r in self.runs.values() if r["run"].default_dataset_id == dataset_id)

        async def list_items(limit):
            return SimpleNamespace(items=run["items"][:limit])
        return SimpleNamespace(get=self._async(SimpleNamespace(id=dataset_id, user_id=run.get("dataset_owner", self.owner),
                                                               act_run_id=run["run"].id)), list_items=list_items)

    @staticmethod
    def _async(value):
        async def get():
            return value
        return get


def run(run_id, act_id, actual, items, **extra):
    return {"run": SimpleNamespace(id=run_id, user_id="u1", status="SUCCEEDED", act_id=act_id,
                                   default_key_value_store_id="kv" + run_id, default_dataset_id="ds" + run_id,
                                   finished_at=dt.datetime(2026, 12, 7, 9)), "input": actual, "items": items, **extra}


class ImportFlowTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.backend = storage.MemoryBackend()
        storage.set_backend(self.backend)
        self.addCleanup(storage.set_backend, None)
        await self.backend.set(storage.key("alpha", "meta"), {"project": "alpha"})
        self.base = outreach.work_actions.prefix(self.backend, "alpha")
        self.private = await self.backend.private_store()
        for target, name, stub in ((offpage, "research_view", self._view), (outreach, "today_utc", lambda: DAY)):
            p = patch.object(target, name, stub)
            p.start()
            self.addCleanup(p.stop)
        site = {"domain": "list.com", "emails": ["editor@list.com"], "source_url": "https://list.com/contact"}
        self.client = FakeClient({
            "a" * 17: run("a" * 17, "SITE", {"startUrls": [{"url": "https://list.com"}]}, [site]),
            "b" * 17: run("b" * 17, "SITE", {"startUrls": [{"url": "https://evil.com"}]}, [site]),
            "c" * 17: run("c" * 17, "CHECK", {"emails": ["editor@list.com"]}, [{"email": "editor@list.com", "status": "invalid"}]),
            "d" * 17: run("d" * 17, "SITE", {"startUrls": [{"url": "https://list.com"}]}, [site], dataset_owner="u2"),
        }, {plays.SITE: "SITE", plays.CHECK: "CHECK"})
        self.backend.selection = SimpleNamespace(caller=self.client, owner="u1")

    @staticmethod
    async def _view(slug):
        return VIEW

    @staticmethod
    async def _project(slug):
        return {"panel": [], "runs": []}

    async def test_import_saves_contacts_once_and_refuses_other_scope(self):
        done = await plays.execute("alpha", "plays_import", {"run_id": "a" * 17})
        self.assertEqual(done["contacts"], 1)
        again = await plays.execute("alpha", "plays_import", {"run_id": "a" * 17})
        self.assertTrue(again["already"])
        with self.assertRaisesRegex(ValueError, "outside this project"):
            await plays.execute("alpha", "plays_import", {"run_id": "b" * 17})
        with self.assertRaisesRegex(ValueError, "do not match"):
            await plays.execute("alpha", "plays_import", {"run_id": "d" * 17})
        with self.assertRaisesRegex(ValueError, "successful run"):
            await plays.execute("alpha", "plays_import", {"run_id": "e" * 17})
        plan = await plays.execute("alpha", "plays_plan", {})
        site_jobs = [j for j in plan["jobs"] if j["actor"] == plays.SITE]
        self.assertEqual(site_jobs[0]["input"]["startUrls"], [{"url": "https://blog.com"}])  # list.com already has a contact

    async def test_job_contact_can_be_saved_but_invalid_check_blocks_send(self):
        await plays.execute("alpha", "plays_import", {"run_id": "a" * 17})
        await self.private.set(self.base + ".research", {"pages": VIEW["pages"], "citations": VIEW["citations"]})
        with patch.object(citation.history, "load_project", self._project):
            saved = await citation.execute("alpha", "citation_prospect_save", {
                "url": "https://list.com/best-crm", "term": "best crm", "email": "editor@list.com", "asset": "Survey of 500 teams"})
            with patch.object(citation, "inspect_article", lambda url: {"authors": [], "contacts": []}):
                with self.assertRaisesRegex(ValueError, "credited"):
                    await citation.execute("alpha", "citation_prospect_save", {
                        "url": "https://list.com/best-crm", "term": "best crm", "email": "someone@list.com", "asset": "x"})
        pid = saved["prospect"]["id"]
        draft = (await outreach.execute("alpha", "draft_save", {"prospectId": pid, "subject": DRAFT["subject"],
                                                                "body": DRAFT["body"], "expected_revision": 0}))["draft"]
        await outreach.execute("alpha", "draft_approve", {"prospectId": pid, "version": draft["version"],
                                                          "expected_revision": draft["revision"]})
        await plays.execute("alpha", "plays_import", {"run_id": "c" * 17})
        args = {"prospectId": pid, "confirm": True, **{k: draft[k] for k in ("version", "to", "subject", "body")}}
        with self.assertRaisesRegex(ValueError, "invalid"):
            await citation.execute("alpha", "outreach_claim", args)


if __name__ == "__main__":
    unittest.main()
