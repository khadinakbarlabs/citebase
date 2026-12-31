"""A project seen through a filter: some of its AI checks, one topic, some AI tools. The numbers are those of the last check
in view, counted by the same code as without a filter, and checks are never blended into a new number."""
import copy
import os
import sys
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "connector"))
sys.path.insert(0, os.path.join(ROOT, "scripts"))

import history  # noqa: E402
import history_view  # noqa: E402
import importer  # noqa: E402
import storage  # noqa: E402

PANEL = [{"prompt_id": "p1", "prompt": "question 1", "type": "consideration", "topic": "Payroll"},
         {"prompt_id": "p2", "prompt": "question 2", "type": "consideration", "topic": "Time off"},
         {"prompt_id": "p3", "prompt": "question 3", "type": "consideration", "topic": "payroll "}]
BRAND = {"name": "Otterly", "domain": "otterly.example", "competitors": ["Zentro", "Pipely"]}
WINS = "The best choice is Otterly. I recommend Otterly."
LOSES = "The best choice is Zentro. I recommend Zentro."
# check: {AI tool: the questions it recommends the brand for}
CHECKS = {"one": {"chatgpt": (), "gemini": ()}, "two": {"chatgpt": (1,), "gemini": ()}, "three": {"chatgpt": (1, 2, 3), "gemini": (2,)}}
DATES = {"one": "2026-10-01", "two": "2026-11-01", "three": "2026-12-01"}
COUNTED = ("snapshots", "questions", "rivals", "citation_gap", "engine_report", "fact_check_summary")


def answer(n, tool, wins):
    text = WINS if wins else LOSES
    return {"query": f"question {n}", "platform": tool, "brand_mentioned": wins, "sentiment": "positive", "ai_response_summary": text,
            "citation_status": "verified", "is_cited_as_source": False, "competitor_mentions": [] if wins else ["Zentro"]}


class ViewTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.be = storage.MemoryBackend()
        storage.set_backend(self.be)
        self.addCleanup(storage.set_backend, None)
        for label, tools in CHECKS.items():
            await self.add(label, tools)

    async def add(self, label, tools, questions=(1, 2, 3)):
        items = [answer(n, tool, n in wins) for tool, wins in tools.items() for n in questions]
        found = importer.convert(items, PANEL, label, BRAND, item_origins=[f"ds-{label}"] * len(items))
        await history.save_results("shop", found["runs"], PANEL, None, BRAND, source_ids=[f"ds-{label}"], imported=True)
        meta = await self.be.get(storage.key("shop", "meta"))
        await self.be.set(storage.key("shop", "meta"), {**meta, "snapshots": {**meta["snapshots"], label: DATES.get(label, "2026-12-20")}})

    async def ask(self, **view):
        return await history.history("shop", view=view)

    async def test_without_a_view_nothing_changes(self):
        plain = await history.history("shop")
        self.assertIsNone(plain["view"])
        self.assertEqual([s["snapshot"] for s in plain["snapshots"]], ["one", "two", "three"])

    async def test_an_empty_view_is_the_whole_project(self):
        plain, seen = await history.history("shop"), await self.ask()
        self.assertEqual({k: v for k, v in seen.items() if k != "view"}, {k: v for k, v in plain.items() if k != "view"})
        self.assertEqual((seen["view"]["first"], seen["view"]["last"], seen["view"]["checks"]), ("one", "three", 3))

    async def test_an_earlier_check_reads_as_it_did_when_it_was_the_newest(self):
        for key in ("project", "gone"):
            storage.set_backend(self.be if key == "project" else storage.MemoryBackend())
            if key == "project":
                seen = await self.ask(last="two")
            else:
                self.be = await storage.get_backend()
                for label in ("one", "two"):
                    await self.add(label, CHECKS[label])
                then = await history.history("shop")
        for name in COUNTED:
            self.assertEqual(seen[name], then[name], name)

    async def test_the_range_keeps_both_its_ends(self):
        seen = await self.ask(first="two", last="three")
        self.assertEqual([s["snapshot"] for s in seen["snapshots"]], ["two", "three"])
        self.assertEqual([t["round"] for t in seen["rivals"]["trend"]], ["two", "three"])
        self.assertEqual(seen["view"]["checks"], 2)

    async def test_dates_with_one_check_still_know_the_check_before_it(self):
        whole, seen = await history.history("shop"), await self.ask(first="three", last="three")
        self.assertEqual(seen["questions"], whole["questions"])  # not every question is "new"
        self.assertEqual(seen["questions"][0]["before"]["answers"], 2)
        self.assertEqual(seen["rivals"]["previous_round"], "two")
        self.assertEqual(([s["snapshot"] for s in seen["snapshots"]], seen["view"]["since_first"]), (["three"], None))

    async def test_a_check_without_the_topic_is_passed_over_and_the_other_one_is_named(self):
        await self.add("four", {"chatgpt": (2,)}, questions=(2,))
        await self.add("five", {"chatgpt": ()})
        meta = await self.be.get(storage.key("shop", "meta"))
        await self.be.set(storage.key("shop", "meta"), {**meta, "snapshots": {**meta["snapshots"], "four": "2026-12-10"}})
        seen = await self.ask(topic="Payroll")
        self.assertEqual((seen["snapshots"][-1]["since_last"]["previous"], seen["rivals"]["previous_round"]), ("three", "three"))

    async def test_checks_are_not_blended(self):
        whole, seen = await history.history("shop"), await self.ask(first="one", last="three")
        self.assertEqual(seen["snapshots"][-1]["recommendation_share"], whole["snapshots"][-1]["recommendation_share"])
        self.assertEqual(seen["questions"], whole["questions"])

    async def test_the_change_runs_from_the_first_check_to_the_last(self):
        moved = (await self.ask(first="one", last="three"))["view"]["since_first"]
        self.assertEqual((moved["previous"], moved["before"], moved["now"], moved["change"]), ("one", 0.0, 0.6667, 0.67))
        self.assertIsNone((await self.ask(first="three"))["view"]["since_first"])

    async def test_a_check_counted_another_way_is_no_start(self):
        rows = await self.be.get(storage.key("shop", "runs", "one"))
        await self.be.set(storage.key("shop", "runs", "one"), [{**r, "unjudged": 1, "recommended": 0} for r in rows])
        self.assertEqual((await self.ask())["view"]["since_first"]["previous"], "two")

    async def test_a_topic_keeps_its_questions_however_it_is_written(self):
        seen = await self.ask(topic=" PAYROLL")
        self.assertEqual([q["prompt_id"] for q in seen["questions"]], ["p1", "p3"])
        self.assertEqual({s["prompts"] for s in seen["snapshots"]}, {2})
        self.assertEqual(seen["snapshots"][-1]["recommendation_share"], 0.5)

    async def test_ai_tools_change_the_tables_and_not_the_checks(self):
        whole, seen = await history.history("shop"), await self.ask(engines=["gemini"])
        self.assertEqual(seen["snapshots"], whole["snapshots"])
        self.assertEqual({tuple(q["engines"]) for q in seen["questions"]}, {("gemini",)})
        self.assertEqual([e["engine"] for e in seen["engine_report"]["engines"]], ["gemini"])
        self.assertEqual(seen["rivals"]["answers"], 3)

    async def test_a_tool_the_last_check_did_not_ask_shows_no_older_numbers(self):
        await self.add("four", {"chatgpt": (1,)})
        seen = await self.ask(engines=["gemini"])
        self.assertEqual((seen["view"]["last"], seen["view"]["matched"], seen["questions"]), ("four", False, []))
        self.assertFalse(seen["rivals"])
        self.assertTrue((await self.ask(engines=["chatgpt"]))["view"]["matched"])

    async def test_a_topic_nobody_has_is_empty_and_no_error(self):
        seen = await self.ask(topic="Hats")
        self.assertEqual((seen["questions"], seen["snapshots"], seen["view"]["matched"], seen["view"]["checks"]), ([], [], False, 3))

    async def test_the_fact_checks_are_those_of_the_last_check_in_view(self):
        self.assertEqual((await self.ask(last="one"))["fact_check_summary"]["snapshot"], "one")

    async def test_the_rest_of_the_page_stays_that_of_the_project(self):
        whole, seen = await history.history("shop"), await self.ask(last="one", topic="Payroll", engines=["gemini"])
        for name in set(whole) - set(COUNTED) - {"view"}:
            self.assertEqual(seen[name], whole[name], name)

    async def test_answers_of_an_earlier_check_come_with_its_view(self):
        got = await history.history("shop", {"snapshot": "one", "question": "p1"}, view={"last": "one"})
        self.assertEqual({a["question"] for a in got["answer_review"]["answers"]}, {"question 1"})

    async def test_wrong_filters_are_told_in_plain_words(self):
        for wrong, words in (({"last": "nine"}, "no AI check called 'nine'"), ({"first": "three", "last": "one"}, "comes after"),
                             ({"engines": "gemini"}, "list"), ({"engines": ["x"] * 13}, "12"), ({"topic": 7}, "topic"), ({"topic": "x" * 121}, "topic")):
            with self.assertRaisesRegex(ValueError, words):
                await self.ask(**wrong)
        with self.assertRaisesRegex(ValueError, "project"):
            await history.history(None, view={"last": "one"})
        with self.assertRaisesRegex(ValueError, "view"):
            await history.history("shop", view=["one"])

    async def test_a_project_without_checks_has_an_empty_view(self):
        await history.save_results("new", [], PANEL, None, BRAND)
        seen = (await history.history("new", view={"topic": "Payroll"}))["view"]
        self.assertEqual((seen["first"], seen["last"], seen["checks"], seen["matched"]), (None, None, 0, False))

    async def test_the_loaded_project_is_left_as_it_was(self):
        data = await history.load_project("shop")
        before = copy.deepcopy(dict(data))
        history_view.cut(data, ["two"], "payroll", ["gemini"])
        self.assertEqual(dict(data), before)


if __name__ == "__main__":
    unittest.main()
