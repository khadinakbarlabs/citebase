"""Product context, context-based buyer questions, question edits and the SEO plan."""
import sys
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "connector"))
import history
import storage
import work_focus
import work_onboarding as onboarding
import work_plan

PAGES = [
    {"url": "https://shop.example.co.uk/", "title": "Shop | Handmade boots", "h1": ["Handmade leather boots"],
     "h2": ["Boots for hikers and farmers"], "description": "Handmade leather boots for small businesses across the UK."},
    {"url": "https://shop.example.co.uk/trade", "title": "Trade accounts", "h1": ["Workwear for contractors"], "h2": [],
     "description": ""},
]


class ProfileTests(unittest.TestCase):
    def test_profile_names_summary_buyer_groups_and_markets_with_sources(self):
        profile = onboarding.profile(PAGES, {"settings": {"country": "Ireland"}}, "https://shop.example.co.uk/")
        self.assertEqual(profile["summary"], "Handmade leather boots for small businesses across the UK.")
        self.assertEqual(profile["summary_url"], "https://shop.example.co.uk/")
        names = [a["name"] for a in profile["audiences"]]
        self.assertIn("small businesses", names)
        self.assertIn("contractors", names)
        self.assertTrue(all(a["url"].startswith("https://shop.example.co.uk/") for a in profile["audiences"]))
        markets = {m["name"]: m["source"] for m in profile["markets"]}
        self.assertEqual(markets, {"UK": "website", "Ireland": "project", "United Kingdom": "domain"})

    def test_profile_is_empty_but_valid_without_pages(self):
        profile = onboarding.profile([], {}, "")
        self.assertEqual(profile, {"summary": "", "summary_url": None, "audiences": [], "markets": [], "language": "en"})

    def test_question_ideas_use_context_and_never_name_the_brand(self):
        context = {"audiences": [{"name": "small businesses"}], "markets": [{"name": "United States"}]}
        ideas = onboarding.question_ideas(["payroll software"], ["Gusto"], context)
        prompts = [q["prompt"] for q in ideas]
        self.assertIn("What is the best payroll software in the United States?", prompts)
        self.assertIn("Which payroll software would you recommend for small businesses?", prompts)
        self.assertIn("How do I choose the right payroll software?", prompts)
        self.assertIn("What are the best alternatives to Gusto?", prompts)
        self.assertTrue(all(q["type"] in ("awareness", "consideration") for q in ideas))
        self.assertEqual(len({q["prompt_id"] for q in ideas}), len(ideas))

    def test_question_ideas_without_market_or_audience(self):
        prompts = [q["prompt"] for q in onboarding.question_ideas(["boots"], [], {})]
        self.assertEqual(prompts, ["What are the best boots?", "How do I choose the right boots?"])


class QuestionWordingTests(unittest.TestCase):
    """Auto-written questions stay grammatical for any kind of topic (same rule as the sign-up steps)."""
    ctx = {"audiences": [], "markets": [{"name": "United States"}]}

    def first(self, topic):
        return [q["prompt"] for q in onboarding.question_ideas([topic], [], self.ctx)]

    def test_topics_read_as_real_questions(self):
        cases = {
            "payroll software": ["What is the best payroll software in the United States?", "How do I choose the right payroll software?"],
            "best payroll software for small business": ["What is the best payroll software for small business in the United States?",
                                                         "How do I choose the right payroll software for small business?"],
            "the best brunch": ["What is the best brunch in the United States?", "How do I choose the right brunch?"],
            "running shoes": ["What are the best running shoes in the United States?", "How do I choose the right running shoes?"],
            "invoicing": ["What is the best way to handle invoicing in the United States?", "How do I choose the right tool or service for invoicing?"],
            "bookkeeping": ["What is the best way to handle bookkeeping in the United States?", "How do I choose the right tool or service for bookkeeping?"],
            "coffee shop in Leeds": ["What is the best coffee shop in Leeds?", "How do I choose a good coffee shop in Leeds?"],
            "clothing": ["What is the best clothing in the United States?", "How do I choose the right clothing?"],
        }
        for topic, expected in cases.items():
            self.assertEqual(self.first(topic), expected, topic)

    def test_no_doubled_best(self):
        for topic in ("best CRM", "best payroll software", "invoice tools best for freelancers"):
            for prompt in self.first(topic):
                self.assertNotRegex(prompt.lower(), r"\bbest best\b|\bbest\b.*\bbest\b", topic)


class EditQuestionTests(unittest.TestCase):
    base = [{"prompt": "Which boots last longest?", "prompt_id": "a", "type": "consideration", "topic": "boots"},
            {"prompt": "Best boots for farmers?", "prompt_id": "b", "type": "consideration", "topic": "boots"}]

    def test_add_and_remove(self):
        result = onboarding.edit_questions(self.base, {"remove": ["a"], "add": ["Where can I buy work boots?",
                                                                               {"prompt": "Is Shop any good?", "type": "brand"}]})
        self.assertEqual([q["prompt_id"] for q in result][0], "b")
        self.assertEqual([q["prompt"] for q in result][1:], ["Where can I buy work boots?", "Is Shop any good?"])
        self.assertEqual(result[2]["type"], "brand")

    def test_duplicates_are_ignored_and_bad_input_is_refused(self):
        self.assertEqual(onboarding.edit_questions(self.base, {"add": ["which boots last longest?"]}), self.base)
        for bad in ({"remove": ["missing"]}, {"add": ["short"]}, {}, {"remove": ["a", "b"]},
                    {"add": [{"prompt": "A valid question here?", "type": "other"}]}, {"add": ["x" * 9], "extra": 1}):
            with self.assertRaises(ValueError, msg=bad):
                onboarding.edit_questions(self.base, bad)

    def test_rewording_keeps_place_type_and_topic_and_starts_a_new_id(self):
        base = [{"prompt": "Which boots last longest?", "prompt_id": "a", "type": "awareness", "topic": "boots"},
                {"prompt": "Best boots for farmers?", "prompt_id": "b", "type": "consideration", "topic": "Best boots for farmers?"},
                {"prompt": "Where to buy work boots?", "prompt_id": "c", "type": "consideration", "topic": "shops"}]
        out = onboarding.edit_questions(base, {"edit": [{"prompt_id": "a", "prompt": "  Which work boots   last longest? "}]})
        self.assertEqual([q["prompt"] for q in out],
                         ["Which work boots last longest?", "Best boots for farmers?", "Where to buy work boots?"])
        self.assertEqual((out[0]["type"], out[0]["topic"]), ("awareness", "boots"))
        # The new wording is a new question for comparisons, so it gets a new ID.
        self.assertTrue(out[0]["prompt_id"].startswith("q-") and out[0]["prompt_id"] != "a")
        self.assertEqual(out[1:], base[1:])
        # A topic that only copied the old wording follows the new wording.
        copied = onboarding.edit_questions(base, {"edit": [{"prompt_id": "b", "prompt": "Best boots for sheep farmers?"}]})
        self.assertEqual(copied[1]["topic"], "Best boots for sheep farmers?")
        # The same wording again changes nothing, and the ID stays.
        self.assertEqual(onboarding.edit_questions(base, {"edit": [{"prompt_id": "c", "prompt": "Where to buy work boots?"}]}), base)
        # One call can reword, remove and add; the reworded question stays in place and the new one goes last.
        mixed = onboarding.edit_questions(base, {"edit": [{"prompt_id": "b", "prompt": "Best boots for sheep farmers?"}],
                                                 "remove": ["a"], "add": ["Which boots suit wide feet?"]})
        self.assertEqual([q["prompt"] for q in mixed],
                         ["Best boots for sheep farmers?", "Where to buy work boots?", "Which boots suit wide feet?"])

    def test_rewording_refuses_bad_ids_short_wording_and_copies(self):
        base = [{"prompt": "Which boots last longest?", "prompt_id": "a", "type": "consideration", "topic": "boots"},
                {"prompt": "Best boots for farmers?", "prompt_id": "b", "type": "consideration", "topic": "boots"}]
        ok = "Which work boots last longest?"
        for bad in ({"edit": [{"prompt_id": "zz", "prompt": ok}]}, {"edit": [{"prompt_id": "a", "prompt": "short"}]},
                    {"edit": [{"prompt_id": "a", "prompt": "x" * 301}]}, {"edit": [{"prompt_id": "a"}]},
                    {"edit": [{"prompt_id": "a", "prompt": ok, "type": "brand"}]}, {"edit": ["a"]}, {"edit": "a"},
                    {"edit": [{"prompt_id": ["a"], "prompt": ok}]},
                    {"edit": [{"prompt_id": "a", "prompt": ok}, {"prompt_id": "a", "prompt": ok + "?"}]},
                    {"edit": [{"prompt_id": "a", "prompt": ok}], "remove": ["a"]},
                    {"edit": [{"prompt_id": "a", "prompt": "best BOOTS for farmers?"}]},
                    {"edit": [{"prompt_id": "a", "prompt": ok}] * 21}):
            with self.assertRaises(ValueError, msg=bad):
                onboarding.edit_questions(base, bad)
        # Rewording a question into the wording of one removed in the same call is fine.
        out = onboarding.edit_questions(base, {"edit": [{"prompt_id": "a", "prompt": "Best boots for farmers?"}], "remove": ["b"]})
        self.assertEqual([q["prompt"] for q in out], ["Best boots for farmers?"])


class QuestionsUpdateTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.backend = storage.MemoryBackend()
        storage.set_backend(self.backend)
        self.addCleanup(storage.set_backend, None)
        await self.backend.set(storage.key("shop", "meta"), {"brand": {"name": "Shop", "domain": "shop.example"}})

    async def test_first_question_edit_saves_the_list_an_ai_check_needs(self):
        # Without this, a person who adds questions before finishing the earlier setup steps has no saved
        # list, and the AI check refuses with "needs a saved question list".
        data = {"revision": 0, "add": ["Where can I buy work boots?"]}
        state = await onboarding.execute("shop", "questions_update", data)
        self.assertEqual([q["prompt"] for q in state["questions"]], ["Where can I buy work boots?"])
        self.assertEqual(await self.backend.get(storage.key("shop", "panel")), state["questions"])
        # A repeated request (lost reply) gives the same list and keeps it saved.
        self.assertEqual((await onboarding.execute("shop", "questions_update", data))["questions"], state["questions"])
        # The later setup steps keep the person's own questions.
        await onboarding.execute("shop", "onboarding_save", {"revision": 1, "step": "competitors", "competitors": []})
        ready = await onboarding.execute("shop", "onboarding_save", {"revision": 2, "step": "terms", "terms": ["boots"]})
        self.assertEqual([q["prompt"] for q in ready["questions"]], ["Where can I buy work boots?"])
        self.assertEqual(await self.backend.get(storage.key("shop", "panel")), ready["questions"])

    async def test_suggested_questions_are_marked_unsaved_until_the_person_keeps_them(self):
        # Setup drafts questions from the website. An AI check reads only the saved list, so a screen must be able
        # to tell the two apart, and keeping the draft as it is must save it.
        pages = [{"url": "https://shop.example/", "title": "Work boots for farmers", "h1": ["Work boots"], "h2": [],
                  "keywords": "work boots, steel toe boots", "description": "Work boots for farmers."}]
        with mock.patch.object(onboarding, "site_pages", return_value=pages):
            drafted = await onboarding.execute("shop", "onboarding_suggest", {"revision": 0})
        self.assertTrue(drafted["questions"])
        self.assertIs(drafted["questions_saved"], False)
        opened = await onboarding.execute("shop", "onboarding_get", {})
        self.assertIs(opened["questions_saved"], False)
        self.assertIsNone(await self.backend.get(storage.key("shop", "panel")))  # opening the page saves nothing
        kept = await onboarding.execute("shop", "questions_update", {
            "revision": opened["revision"], "add": [opened["questions"][0]["prompt"]]})
        self.assertIs(kept["questions_saved"], True)
        self.assertEqual([q["prompt"] for q in kept["questions"]], [q["prompt"] for q in opened["questions"]])
        self.assertEqual(await self.backend.get(storage.key("shop", "panel")), kept["questions"])
        self.assertIs((await onboarding.execute("shop", "onboarding_get", {}))["questions_saved"], True)

    async def test_a_second_edit_before_the_other_steps_updates_the_saved_list(self):
        first = await onboarding.execute("shop", "questions_update", {"revision": 0, "add": ["Where can I buy work boots?"]})
        second = await onboarding.execute("shop", "questions_update", {
            "revision": first["revision"], "add": ["Which boots last longest?"], "remove": [first["questions"][0]["prompt_id"]]})
        self.assertEqual([q["prompt"] for q in second["questions"]], ["Which boots last longest?"])
        self.assertEqual(await self.backend.get(storage.key("shop", "panel")), second["questions"])

    async def test_edits_after_the_baseline_update_the_live_list_and_retry_safely(self):
        panel = [{"prompt": "Which boots last longest?", "prompt_id": "a", "type": "consideration", "topic": "boots"},
                 {"prompt": "Best boots for farmers?", "prompt_id": "b", "type": "consideration", "topic": "boots"}]
        await self.backend.set(storage.key("shop", "panel"), panel)
        data = {"revision": 0, "remove": ["a"], "add": ["Where can I buy work boots?"]}
        first = await onboarding.execute("shop", "questions_update", data)
        live = await self.backend.get(storage.key("shop", "panel"))
        self.assertEqual([q["prompt_id"] for q in live][0], "b")
        self.assertEqual(live, first["questions"])
        # A repeated request with the same revision returns the same result instead of failing.
        self.assertEqual((await onboarding.execute("shop", "questions_update", data))["questions"], live)
        # A stale revision is refused.
        with self.assertRaises(ValueError):
            await onboarding.execute("shop", "questions_update", {"revision": 0, "add": ["Another question here?"]})

    async def test_a_reworded_question_is_saved_in_place_and_a_stale_edit_is_refused(self):
        panel = [{"prompt": "Which boots last longest?", "prompt_id": "a", "type": "consideration", "topic": "boots"},
                 {"prompt": "Best boots for farmers?", "prompt_id": "b", "type": "consideration", "topic": "boots"}]
        await self.backend.set(storage.key("shop", "panel"), panel)
        data = {"revision": 0, "edit": [{"prompt_id": "a", "prompt": "Which work boots last longest?"}]}
        state = await onboarding.execute("shop", "questions_update", data)
        live = await self.backend.get(storage.key("shop", "panel"))
        self.assertEqual(live, state["questions"])
        self.assertEqual([q["prompt"] for q in live], ["Which work boots last longest?", "Best boots for farmers?"])
        self.assertEqual(live[1], panel[1])
        self.assertNotEqual(live[0]["prompt_id"], "a")
        # A reload reads the saved wording back.
        self.assertEqual((await onboarding.execute("shop", "onboarding_get", {}))["questions"], live)
        with self.assertRaises(ValueError):
            await onboarding.execute("shop", "questions_update", {"revision": 0, "edit": [{"prompt_id": "b", "prompt": "Best boots for hill farmers?"}]})


class EditedQuestionsWithSavedAnswersTests(unittest.IsolatedAsyncioTestCase):
    """A project with saved AI answers must stay readable after its questions are removed or reworded."""

    async def asyncSetUp(self):
        self.backend = storage.MemoryBackend()
        storage.set_backend(self.backend)
        self.addCleanup(storage.set_backend, None)
        self.panel = [{"prompt_id": "q1", "prompt": "Which shop delivers fresh bread?", "type": "awareness", "topic": "Delivery"},
                      {"prompt_id": "q2", "prompt": "Where can I buy sourdough nearby?", "type": "consideration", "topic": "Sourdough"}]
        runs = [{"snapshot": "baseline", "prompt_id": q["prompt_id"], "platform": engine, "recommended": True}
                for q in self.panel for engine in ("chatgpt", "google-aio")]
        await history.save_results("shop", runs, panel=self.panel, brand={"name": "Shop", "domain": "shop.example"})

    async def edit(self, **change):
        state = await onboarding.execute("shop", "onboarding_get", {})
        return await onboarding.execute("shop", "questions_update", {"revision": state["revision"], **change})

    async def test_a_removed_or_reworded_question_keeps_history_and_the_home_queue_working(self):
        await self.edit(remove=["q2"])
        state = await self.edit(edit=[{"prompt_id": "q1", "prompt": "Which shop delivers bread on Sundays?"}],
                                add=["Who bakes gluten free bread?"])
        loaded = await history.load_project("shop")
        # The check keeps the number it had with the questions it asked; the list shows only the questions tracked now.
        self.assertEqual(len(await self.backend.get(storage.key("shop", "runs", "baseline"))), 4)
        self.assertEqual(loaded["runs"], [])
        seen = await history.history("shop")
        self.assertEqual((seen["panel_prompts"], seen["questions"]), (2, []))
        self.assertEqual([(s["snapshot"], s["prompts"], s["recommendation_share"]) for s in seen["snapshots"]], [("baseline", 2, 1.0)])
        await work_focus.evidence(self.backend, "shop", await history._require_project("shop"))
        # The next AI check asks the current list and its answers are saved and shown.
        await history.save_results("shop", [{"snapshot": "2026-12", "prompt_id": q["prompt_id"], "platform": "chatgpt",
                                             "recommended": False} for q in state["questions"]])
        seen = await history.history("shop")
        self.assertEqual([(s["snapshot"], s["prompts"]) for s in seen["snapshots"]], [("baseline", 2), ("2026-12", 2)])
        self.assertIsNone(seen["snapshots"][-1]["since_last"]["change"])  # no question in common: nothing to compare
        self.assertEqual([q["question"] for q in seen["questions"]],
                         ["Which shop delivers bread on Sundays?", "Who bakes gluten free bread?"])
        await work_focus.evidence(self.backend, "shop", await history._require_project("shop"))

    async def test_one_removed_question_leaves_the_other_answers_in_the_saved_check(self):
        await self.edit(remove=["q2"])
        seen = await history.history("shop")
        self.assertEqual([(s["snapshot"], s["prompts"], s["recommendation_share"]) for s in seen["snapshots"]], [("baseline", 2, 1.0)])
        self.assertEqual([q["prompt_id"] for q in seen["questions"]], ["q1"])

    async def test_removing_the_questions_you_lose_does_not_lift_an_old_result(self):
        panel = [{"prompt_id": f"q{n}", "prompt": f"Which bakery is good for case {n}?", "type": "consideration"} for n in range(1, 5)]
        runs = [{"snapshot": "dec", "prompt_id": q["prompt_id"], "platform": "chatgpt", "recommended": n < 2}
                for n, q in enumerate(panel)]
        await history.save_results("bakery", runs, panel=panel, brand={"name": "Bakery"})
        state = await onboarding.execute("bakery", "onboarding_get", {})
        await onboarding.execute("bakery", "questions_update", {"revision": state["revision"], "remove": ["q3", "q4"]})
        seen = await history.history("bakery")
        self.assertEqual(seen["snapshots"][-1]["recommendation_share"], 0.5)
        self.assertEqual((await history.measure_project("bakery"))["summary"]["all"]["recommendation_share"], 0.5)
        self.assertEqual([q["prompt_id"] for q in seen["questions"]], ["q1", "q2"])
        # The next check asks two questions; the change is counted on those two.
        await history.save_results("bakery", [{**r, "snapshot": "jan"} for r in runs[:2]])
        since = (await history.history("bakery"))["snapshots"][-1]["since_last"]
        self.assertEqual((since["before"], since["now"], since["change"], since["questions"], since["clear"]), (1, 1, 0, 2, False))

    async def test_new_answers_join_a_check_that_only_holds_retired_questions(self):
        # Every question was reworded, and an assistant names the next check "baseline" again. Those answers must be
        # saved, not refused after the paid check has run.
        state = await self.edit(edit=[{"prompt_id": "q1", "prompt": "Which shop delivers bread on Sundays?"},
                                      {"prompt_id": "q2", "prompt": "Where can I buy rye bread nearby?"}])
        fresh = [{"snapshot": "baseline", "prompt_id": q["prompt_id"], "platform": "chatgpt", "recommended": False}
                 for q in state["questions"]]
        saved = await history.save_results("shop", fresh)
        self.assertEqual(saved["snapshots_saved"], {"baseline": 6})
        seen = await history.history("shop")
        self.assertEqual([(s["snapshot"], s["prompts"]) for s in seen["snapshots"]], [("baseline", 4)])
        # A check that still holds live answers is protected as before.
        with self.assertRaises(ValueError):
            await history.save_results("shop", fresh)


class BrandDetailsTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.backend = storage.MemoryBackend()
        storage.set_backend(self.backend)
        self.addCleanup(storage.set_backend, None)

    async def test_saving_some_brand_details_keeps_everything_that_was_not_sent(self):
        panel = [{"prompt_id": "q1", "prompt": "Which boots last longest?", "type": "consideration"}]
        await history.save_results("shop", [], panel=panel, settings={"country": "gb", "language": "en", "device": "mobile"},
                                   brand={"name": "Shop", "domain": "shop.example", "site": "https://shop.example/",
                                          "competitors": ["Rival"], "aliases": ["Shoppe"]})
        saved_panel = await self.backend.get(storage.key("shop", "panel"))
        out = await history.save_results("shop", [], brand={"name": "Shop Ltd", "aliases": ["Shop Limited", "The Shop"]},
                                         settings={"country": "ie", "language": "ga"})
        self.assertEqual(out["brand"], {"name": "Shop Ltd", "domain": "shop.example", "site": "https://shop.example/",
                                        "competitors": ["Rival"], "aliases": ["Shop Limited", "The Shop"]})
        self.assertEqual(out["settings"], {"country": "ie", "language": "ga", "device": "mobile"})
        self.assertEqual(await self.backend.get(storage.key("shop", "panel")), saved_panel)
        # An empty list clears the other names; the brand name and the rivals stay.
        cleared = await history.save_results("shop", [], brand={"name": "Shop Ltd", "aliases": []})
        self.assertEqual(cleared["brand"]["aliases"], [])
        self.assertEqual(cleared["brand"]["competitors"], ["Rival"])
        loaded = await history.load_project("shop")
        self.assertEqual(loaded["meta"]["brand"]["name"], "Shop Ltd")
        self.assertEqual(loaded["meta"]["settings"]["country"], "ie")


class SeoPlanTests(unittest.TestCase):
    def data(self, audits=(), runs=(), panel=()):
        return {"slug": "shop", "audits": list(audits), "runs": list(runs), "panel": list(panel),
                "meta": {"brand": {"name": "Shop"}, "snapshots": {}}}

    def test_empty_project_explains_what_is_missing(self):
        plan = work_plan.build("shop", self.data(), None)
        areas = {s["area"]: s for s in plan["sections"]}
        self.assertEqual(list(areas), ["on_page", "off_page", "technical"])
        self.assertEqual(areas["technical"]["missing_evidence"], "Run the site audit to find these.")
        self.assertEqual(areas["off_page"]["missing_evidence"], "Run an AI check to see which sites answers cite.")
        self.assertTrue(all(s["guidelines"] and s["items"] == [] for s in plan["sections"]))

    def test_audit_findings_split_into_on_page_and_technical_by_priority(self):
        audit = {"date": "2026-11-20", "problems": [
            {"check": "Unique meta descriptions", "area": "on-page", "level": "warn", "detail": "3 pages share one.",
             "example_urls": ["https://shop.example/a"]},
            {"check": "robots.txt reachable", "area": "technical", "level": "fail", "detail": "Returns 500.",
             "example_urls": []},
            {"check": "Published / updated date on long content", "area": "ai-search", "level": "fail", "detail": "Missing.",
             "example_urls": []}]}
        plan = work_plan.build("shop", self.data(audits=[audit]),
                               {"date": "2026-11-18", "gaps": [{"query": "work boots", "impressions": 900}]})
        areas = {s["area"]: s for s in plan["sections"]}
        self.assertEqual([i["title"] for i in areas["technical"]["items"]],
                         ["Make sure your site's robots file loads"])
        robots = areas["technical"]["items"][0]
        self.assertEqual((robots["check"], robots["id"]), ("robots.txt reachable", "audit/robots-txt-reachable"))
        self.assertNotIn("listed pages", robots["how"])
        self.assertEqual(areas["technical"]["items"][0]["priority"], "high")
        on_page = [i["title"] for i in areas["on_page"]["items"]]
        self.assertEqual(on_page[0], "Show when long pages were last updated")
        self.assertIn("Write a different short summary for each key page", on_page)
        self.assertIn("Improve the result for “work boots”", on_page)
        self.assertEqual(areas["on_page"]["items"][1]["pages"], ["https://shop.example/a"])
        self.assertEqual(plan["sources"]["audit_date"], "2026-11-20")
        self.assertEqual(len({i["id"] for s in plan["sections"] for i in s["items"]}),
                         sum(len(s["items"]) for s in plan["sections"]))

    def test_a_site_problem_carries_the_saved_advice_and_keeps_the_order_of_the_check(self):
        audit = {"date": "2026-12-26", "score_version": 2, "problems": [
            {"check": "Most pages do not open", "area": "technical", "level": "fail", "critical": True, "pages": 9,
             "detail": "9 of 12 pages answered 404.", "how_to_fix": "Ask your host why these pages do not open."},
            {"check": "XML sitemap reachable", "area": "technical", "level": "fail", "detail": "404", "pages": None},
            {"check": "A check nobody knows", "area": "technical", "level": "fail", "detail": "Odd."}]}
        items = work_plan.build("shop", self.data(audits=[audit]), None)["sections"][2]["items"]
        self.assertEqual([i["check"] for i in items], [p["check"] for p in audit["problems"]])
        self.assertEqual(items[0]["how"], "Ask your host why these pages do not open.")
        self.assertEqual(items[1]["title"], "Add a sitemap")
        self.assertIn("list of your pages", items[1]["why"])
        self.assertEqual((items[2]["title"], items[2]["why"]), ("A check nobody knows", "Odd."))
        self.assertTrue(all(i["how"] for i in items))


if __name__ == "__main__":
    unittest.main()
