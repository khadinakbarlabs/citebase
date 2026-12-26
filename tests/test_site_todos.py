"""One to-do per site problem: the plan, the focus list and the dashboard agree on its name and its id."""
import json
import pathlib
import re
import subprocess
import sys
import unittest
from unittest.mock import AsyncMock, patch

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "connector"), str(ROOT / "scripts")]
import fix_rules
import history
import project_work
import site_todos
import storage
import work_actions
import work_focus
import work_insights

PAGES = [f"https://example.org/{n}" for n in "abc"]
CHECKS = ["XML sitemap reachable", "<html lang> set", "Meta description 70–160 chars", "Title tag present"]


class NameTests(unittest.TestCase):
    def test_the_dashboard_gives_a_problem_the_same_id(self):
        script = ("const vm=require('vm'),fs=require('fs');const window={CB:{}};"
                  "for(const f of ['audit-words.js','site-findings.js'])vm.runInNewContext(fs.readFileSync(process.argv[1]+'/site/app/'+f,'utf8'),{window,URL});"
                  "console.log(JSON.stringify(JSON.parse(process.argv[2]).map(window.CB.siteFindings.todoId)))")
        out = subprocess.run(["node", "-e", script, str(ROOT), json.dumps(CHECKS)], capture_output=True, text=True, check=True)
        self.assertEqual(json.loads(out.stdout), [site_todos.finding_id(c) for c in CHECKS])

    def test_a_to_do_is_matched_by_its_id_and_by_every_title_it_can_have(self):
        check = "Meta description 70–160 chars"
        for todo in ({"finding_id": site_todos.finding_id(check), "title": "My own words"}, {"title": check},
                     {"title": "Fix: Meta description 50–160 chars"}, {"title": site_todos.title(check) + "."}):
            self.assertTrue(site_todos.covers(todo, check), todo)
        for todo in ({"title": "Write a blog post"}, {"title": ""}, {}, {"title": None, "finding_id": "audit/title-tag-present"}):
            self.assertFalse(site_todos.covers(todo, check), todo)

    def test_saved_advice_wins_and_an_unknown_check_keeps_its_name(self):
        self.assertEqual(site_todos.advice("XML sitemap", " Do this. "), "Do this.")
        self.assertEqual(site_todos.advice("XML sitemap", None), fix_rules.how_to_fix("XML sitemap"))
        self.assertEqual((site_todos.title("Odd"), site_todos.advice("Odd"), site_todos.reason("Odd")), ("Odd", "", ""))


def big_audit(pages=15, **more):
    """A check as it comes since problems carry up to 15 pages."""
    urls = [f"https://example.org/page-{n:02}" for n in range(1, pages + 1)]
    return {"date": "2026-12-26", "pages_checked": 40, "score_version": 2, "problems": [
        {"check": check, "level": "fail", "detail": "", "pages": 22, "example_urls": urls} for check in CHECKS], **more}


def opportunities(audit):
    return work_insights._opportunities({"slug": "alpha", "meta": {"snapshots": {}}, "panel": [], "runs": [], "audits": [audit]}, None, {})


class ManyPagesTests(unittest.TestCase):
    def test_fifteen_pages_a_problem_make_no_more_findings_than_three_did(self):
        found = opportunities(big_audit())
        self.assertEqual(len(found), 3 * len(CHECKS))
        # The same pages under the same ids as when a check kept only three, so to-dos made then still belong to them.
        self.assertEqual([f["id"] for f in found], [f["id"] for f in opportunities(big_audit(3))])

    def test_a_to_do_of_a_page_that_is_no_longer_among_the_three_still_covers_its_problem(self):
        audit = big_audit()
        audit["problems"] = audit["problems"][:1]
        ident = work_insights.site_finding_id("alpha", CHECKS[0], audit["problems"][0]["example_urls"][9])
        findings = work_focus.with_problems(opportunities(audit), audit, "alpha")
        items = {f["id"]: work_focus.opportunity_item(f, "alpha") for f in findings}
        left = lambda status: work_focus.still_open(findings, items, [{"finding_id": ident, "title": "My own words", "status": status}], "alpha")
        self.assertEqual(left("open"), [])
        self.assertEqual(len(left("done")), 1, "one finished page leaves the others to do")

    def test_a_new_way_of_counting_is_not_told_as_problems_that_came_or_went(self):
        old = {"date": "2026-11-20", "problems": [{"check": "Odd"}], "passed": ["Title tag present"]}
        new = {"date": "2026-12-26", "score_version": 2, "problems": [{"check": "Title tag present"}], "passed": ["Odd"]}
        def told(*audits):
            data = {"slug": "alpha", "meta": {"snapshots": {}}, "panel": [], "runs": [], "audits": list(audits)}
            return [c["title"] for c in work_insights._changes({**data}, {})["changes"]]
        self.assertEqual(told(old, new), [])
        self.assertEqual(told({**old, "score_version": 2}, new), ["Title tag present", "Odd"])


class FocusTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        storage.set_backend(storage.MemoryBackend())
        self.addCleanup(storage.set_backend, None)
        self.enterContext(patch("work_auth.require_caller", new_callable=AsyncMock))
        self.enterContext(patch.object(history, "today", return_value="2026-12-26"))
        await history.save_results("alpha", [], brand={"domain": "example.org"})
        await history.save_audit("alpha", {"site": PAGES[0], "health_score": 60, "pages_checked": 3, "problems": [
            {"check": "Title tag present", "level": "fail", "detail": "3 pages", "example_urls": PAGES}]})

    async def focus(self):
        return (await project_work.execute("alpha", "project_focus", {}))["result"]

    async def action(self, **fields):
        return (await work_actions.execute("alpha", "action_save", fields))["action"]

    async def page_ids(self):
        found = (await work_insights.execute("alpha", "opportunities_list", {}))["opportunities"]
        return [f["id"] for f in found]

    async def test_a_problem_on_three_pages_is_one_next_step_in_plain_words(self):
        item, = (await self.focus())["items"]
        self.assertEqual(item["title"], "Give every page a clear title")
        self.assertIn(item["id"], await self.page_ids())
        self.assertEqual(item["evidence_url"], "#/p/alpha/site")
        self.assertIn("first thing", item["reason"])
        self.assertNotIn("Inspect the affected", item["next_step"])

    async def test_a_saved_to_do_of_the_whole_problem_is_not_offered_again(self):
        for fields in ({"title": "Title tag present"}, {"title": "Fix: Title tag present"},
                       {"title": "Our words", "finding_id": "audit/title-tag-present"}):
            with self.subTest(fields):
                await self.asyncSetUp()
                await self.action(**fields)
                self.assertEqual([i["kind"] for i in (await self.focus())["items"]], ["action"])

    async def test_one_open_page_covers_the_problem_and_a_finished_page_only_itself(self):
        first = (await self.page_ids())[0]
        saved = await self.action(title="Page a", finding_id=first)
        self.assertEqual([i["kind"] for i in (await self.focus())["items"]], ["action"])
        await self.action(id=saved["id"], expected_revision=saved["revision"], status="done")
        left, = (await self.focus())["items"]
        self.assertEqual(left["kind"], "opportunity")
        self.assertNotEqual(left["id"], first)


if __name__ == "__main__":
    unittest.main()
