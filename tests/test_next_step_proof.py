"""Release 7: a next step says why, with what was saved: the question you lose, who is named instead, the page AI quoted, the
pages a problem is on and the draft that waits. And one job has one name in the to-dos, the findings and the plan."""
import json
import os
import sys
import unittest
from unittest.mock import AsyncMock, patch

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(__file__)), "connector"))

import history  # noqa: E402
import next_step_proof  # noqa: E402
import project_work  # noqa: E402
import storage  # noqa: E402
import work_actions  # noqa: E402
import work_insights  # noqa: E402

PANEL = [{"prompt_id": "tools", "prompt": "Which payroll tool is best?", "type": "consideration"},
         {"prompt_id": "small", "prompt": "Which payroll suits a cafe?", "type": "consideration"}]
GUIDE = "https://guide.example/payroll"


def answer(ident, repeat, rivals="", urls=(), recommended=False, **more):
    return {"prompt_id": ident, "platform": "chatgpt", "repeat": repeat, "snapshot": "december", "date": "2026-12-20", "competitors": rivals,
            "recommended": recommended, "mentioned": recommended, "cited_domains": ";".join(u.split("/")[2] for u in urls), "cited_urls": list(urls), **more}


ROWS = [answer("tools", 1, "Payhero;Gustav", [GUIDE]), answer("tools", 2, "Gustav", [GUIDE, "https://acme.example/pricing"]),
        answer("tools", 3, "gustav", ["https://acme.example/pricing"]), answer("small", 1, "", recommended=True)]


class Proof(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.be = storage.MemoryBackend()
        storage.set_backend(self.be)
        self.addCleanup(storage.set_backend, None)
        self.enterContext(patch("work_auth.require_caller", new_callable=AsyncMock))
        self.enterContext(patch.object(history, "today", return_value="2026-12-27"))
        await history.save_results("alpha", ROWS, panel=PANEL, brand={"name": "Acme", "domain": "acme.example", "site": "https://acme.example"})

    async def ask(self, operation, **fields):
        return (await project_work.execute("alpha", operation, fields))["result"]

    async def items(self):
        return (await self.ask("project_focus", limit=20))["items"]

    async def audit(self, *problems):
        await history.save_audit("alpha", {"health_score": 70, "site": "https://acme.example", "pages_checked": 9, "problems": list(problems)})

    async def question(self):
        return next(i for i in await self.items() if "Which payroll tool" in i["title"])

    async def test_a_lost_question_says_who_is_named_and_which_page_ai_quoted(self):
        item = await self.question()
        self.assertEqual([p["kind"] for p in item["proof"]], ["question", "rival", "page"])
        question, rival, page = item["proof"]
        self.assertEqual(question["text"], "“Which payroll tool is best?” 0 of 3 answers recommend you.")
        self.assertEqual(rival["text"], "Gustav, in 3 of 3 answers.")
        self.assertEqual((page["text"], page["url"]), ("guide.example/payroll, in 2 of 3 answers.", GUIDE))
        self.assertEqual(item["prompt_id"], "tools")
        self.assertTrue(item["reason"] and item["next_step"])

    async def test_answers_nobody_could_judge_are_not_counted_and_nothing_is_made_up(self):
        await history.save_results("alpha", [answer("tools", 1, snapshot="later", date="2026-12-24"), answer("tools", 2, "Gustav", unjudged=True, snapshot="later", date="2026-12-24")])
        item = await self.question()
        self.assertEqual([(p["kind"], p["text"]) for p in item["proof"]], [("question", "“Which payroll tool is best?” 0 of 1 answer recommends you.")])

    async def test_a_site_ai_quotes_for_rivals_says_who_and_which_page(self):
        item = next(i for i in await self.items() if "guide.example" in i["title"])
        self.assertEqual([(p["kind"], p["text"]) for p in item["proof"]],
                         [("seen", "2 answers quote guide.example and name a competitor, not you."), ("rival", "Gustav, in 2 of 2 answers."),
                          ("page", "guide.example/payroll")])

    async def test_a_site_problem_names_its_pages(self):
        await self.audit({"check": "Missing H1", "level": "fail", "detail": "Three pages have no H1.", "pages": 5,
                          "example_urls": ["https://acme.example/", "https://acme.example/pricing", "https://acme.example/team"]},
                         {"check": "No llms.txt file"})
        first, second = [i for i in await self.items() if i.get("check")]
        self.assertEqual((first["check"], first["proof"]), ("Missing H1", [{"kind": "page", "label": "Where", "text": "5 pages: /, /pricing and 3 more."}]))
        self.assertNotIn("proof", second)

    async def test_a_to_do_brings_the_proof_of_its_finding_and_the_draft_that_waits(self):
        finding = (await self.question())["record_id"]
        saved = (await work_actions.execute("alpha", "action_save", {
            "title": "Answer it on the pricing page", "finding_id": finding, "page_url": "https://acme.example/pricing", "after_title": "My secret wording"}))["action"]
        item = next(i for i in await self.items() if i["record_id"] == saved["id"])
        self.assertEqual([p["kind"] for p in item["proof"]], ["draft", "question", "rival", "page"])
        self.assertEqual(item["proof"][0]["text"], "A new title for /pricing is written.")
        self.assertNotIn("secret", json.dumps(item))
        self.assertEqual(item["finding_id"], finding)

    async def test_a_to_do_of_your_own_says_what_you_wrote_or_nothing(self):
        await work_actions.execute("alpha", "action_save", {"title": "Call the editor", "evidence": "Ask sam@example.com about the list."})
        await work_actions.execute("alpha", "action_save", {"title": "Think"})
        rows = {i["title"]: i for i in await self.items()}
        self.assertEqual(rows["Call the editor"]["proof"], [{"kind": "seen", "label": "What you noted", "text": "Ask [contact removed] about the list."}])
        self.assertNotIn("proof", rows["Think"])

    async def test_a_to_do_made_from_a_page_problem_brings_the_pages(self):
        await self.audit({"check": "Missing H1", "level": "fail", "example_urls": ["https://acme.example/pricing"]})
        await work_actions.execute("alpha", "action_save", {"title": "Give the page a headline", "finding_id": "audit/missing-h1"})
        item = next(i for i in await self.items() if i["title"] == "Give the page a headline")
        self.assertEqual((item["check"], item["proof"][0]["text"]), ("Missing H1", "1 page: /pricing."))

    async def test_a_search_with_few_clicks_says_how_often_you_were_shown(self):
        await history.save_signal("alpha", "search", {"date": "2026-12-20", "gaps": [{"query": "payroll cafe", "impressions": 2100, "clicks": 2}]})
        item = next(i for i in await self.items() if "payroll cafe" in i["title"])
        self.assertEqual(item["proof"], [{"kind": "seen", "label": "Seen in Google", "text": "Shown 2,100 times for this search, with few clicks."}])

    async def test_the_plan_the_findings_and_a_to_do_know_that_they_are_one_job(self):
        await history.save_signal("alpha", "search", {"date": "2026-12-20", "gaps": [{"query": "payroll cafe", "impressions": 900, "clicks": 2}]})
        findings = {f["id"]: f for f in (await self.ask("opportunities_list"))["opportunities"]}
        plan = [row for section in (await self.ask("seo_plan"))["sections"] for row in section["items"]]
        same = {row["title"]: row for row in plan if row.get("finding_id")}
        self.assertEqual({findings[row["finding_id"]]["channel"] for row in same.values()}, {"answers", "off_page", "search"})
        for row in same.values():
            self.assertEqual((findings[row["finding_id"]]["plan_id"], findings[row["finding_id"]]["job"]), (row["id"], row["title"]))
        self.assertLessEqual(set(same), {i["title"] for i in await self.items()})  # the same words on Home and on the To-do page
        lost = next(row for title, row in same.items() if title.startswith("Answer “Which payroll tool"))
        self.assertEqual(lost["prompt_id"], "tools")
        # To-dos saved before the title got better words are found under the same id.
        question = lost["title"].removeprefix("Answer “").removesuffix("” on your website")
        self.assertEqual(lost["id"], work_insights.plan_id("alpha", "on_page", "Answer: " + question))
        # Saved from the plan, the finding is not offered a second time.
        await work_actions.execute("alpha", "action_save", {"title": lost["title"], "finding_id": lost["id"]})
        jobs = [i for i in await self.items() if "Which payroll tool" in i["title"]]
        self.assertEqual([(i["kind"], i["proof"][0]["kind"]) for i in jobs], [("action", "question")])

    def test_what_a_check_wrote_is_not_called_a_note_and_an_address_taken_out_leaves_no_mark(self):
        seen = "22 pages. [link] Stoves for sale [link] Stoves"
        for finding, label in (("audit/unique-title-tags", "What was seen"), ("manual/1", "What you noted"), ("", "What you noted")):
            [line] = next_step_proof.of_action({"finding_id": finding}, seen, [])[1:]
            self.assertEqual((line["label"], line["text"]), (label, "22 pages. Stoves for sale Stoves"))
        self.assertEqual(next_step_proof.of_action({"finding_id": ""}, "[link]", []), [None])

    async def test_a_search_without_an_ai_answer_is_no_lost_answer(self):
        silent = {"platform": "google-aio", "no_answer": True, "snapshot": "later", "date": "2026-12-24"}
        await history.save_results("alpha", [answer("tools", 1, "Gustav", snapshot="later", date="2026-12-24"),
                                             {**answer("tools", 1), **silent}, {**answer("small", 1), **silent}])
        items = await self.items()
        lost = next(i for i in items if "Which payroll tool" in i["title"])
        self.assertEqual(lost["proof"][0]["text"], "“Which payroll tool is best?” 0 of 1 answer recommends you.")
        self.assertFalse([i for i in items if "suits a cafe" in i["title"]])

    async def test_named_instead_is_said_only_when_you_were_not_named(self):
        await history.save_results("alpha", [answer("tools", 1, "Gustav", snapshot="later", date="2026-12-24", mentioned=True)])
        self.assertEqual((await self.question())["proof"][1], {"kind": "rival", "label": "Also named", "text": "Gustav, in 1 of 1 answer."})

    async def test_a_question_with_an_address_in_it_is_shown_without(self):
        await history.save_results("beta", [answer("odd", 1)], brand={"name": "Acme", "domain": "acme.example"},
                                   panel=[{"prompt_id": "odd", "prompt": "Is sam@example.com at https://x.example/?token=abc good at payroll?", "type": "consideration"}])
        rows = (await project_work.execute("beta", "project_focus", {"limit": 20}))["result"]["items"]
        item = next(i for i in rows if "good at payroll" in i["title"])
        self.assertNotRegex(json.dumps(item["proof"]), "sam@example|token=")

    async def test_a_to_do_that_only_checks_a_page_has_no_draft(self):
        await work_actions.execute("alpha", "action_save", {"title": "Page answers", "page_url": "https://acme.example/pricing", "technical_check": "http_status", "expected_value": "200"})
        item = next(i for i in await self.items() if i["title"] == "Page answers")
        self.assertFalse([p for p in item.get("proof", []) if p["kind"] == "draft"])

    async def test_a_to_do_saved_on_the_page_of_a_question_takes_the_place_of_its_finding(self):
        saved = (await work_actions.execute("alpha", "action_save", {"title": "Write a page about it", "finding_id": "question/tools"}))["action"]
        self.assertFalse([i for i in await self.items() if "Which payroll tool" in i["title"]])
        item = next(i for i in await self.items() if i["record_id"] == saved["id"])
        self.assertEqual((item["prompt_id"], item["proof"][0]["kind"]), ("tools", "question"))


if __name__ == "__main__":
    unittest.main()
