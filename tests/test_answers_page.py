"""What the AI answers page asks for: who is named where you are not, the share of each brand per check, and one question's answers."""
import os
import sys
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "connector"))
sys.path.insert(0, os.path.join(ROOT, "scripts"))

import history  # noqa: E402
import importer  # noqa: E402
import insights  # noqa: E402
import storage  # noqa: E402

PANEL = [{"prompt_id": f"p{i}", "prompt": f"question {i}", "type": "consideration"} for i in (1, 2)] + [
    {"prompt_id": "own", "prompt": "is Otterly any good", "type": "control"}]
BRAND = {"name": "Otterly", "domain": "otterly.example", "competitors": ["Zentro", "Pipely"]}


def row(prompt, tool, names=(), named=False, snapshot="now"):
    return {"snapshot": snapshot, "prompt_id": prompt, "platform": tool, "mentioned": int(named), "recommended": 0, "competitors": list(names)}


def item(n, text, tool="chatgpt", names=("Zentro",)):
    return {"query": f"question {n}", "platform": tool, "brand_mentioned": "Otterly" in text, "sentiment": "positive", "ai_response_summary": text,
            "citation_status": "verified", "is_cited_as_source": False, "competitor_mentions": [x for x in names if x in text]}


class WithoutYouTests(unittest.TestCase):
    def test_each_question_says_which_tools_name_a_rival_and_not_you(self):
        rows = [row("p1", "chatgpt", ["Zentro"]), row("p1", "gemini", ["Zentro", "Pipely"]), row("p1", "perplexity", ["Zentro"], named=True),
                row("p2", "chatgpt"), row("own", "chatgpt", ["Zentro"]), row("p2", "gemini", ["Zentro"], snapshot="before")]
        found = insights.without_you(rows, PANEL, BRAND, "now")
        self.assertEqual(found, {"p1": {"answers": 2, "tools": ["chatgpt", "gemini"], "rivals": ["Zentro", "Pipely"]}})

    def test_your_own_other_name_is_no_rival(self):
        rows = [row("p1", "chatgpt", ["Otterly Inc", "Otter Pro"])]
        self.assertEqual(insights.without_you(rows, PANEL, {**BRAND, "aliases": ["Otter Pro", "Otterly Inc"]}, "now"), {})


class TrendTests(unittest.TestCase):
    def test_the_share_of_every_listed_brand_in_every_check(self):
        rows = [row("p1", "chatgpt", ["Zentro"], snapshot="one"), row("p2", "chatgpt", ["Pipely"], named=True, snapshot="one"),
                row("p1", "chatgpt", ["Zentro"], named=True, snapshot="two"), row("p2", "chatgpt", ["Zentro"], named=True, snapshot="two")]
        trend = insights.rivals(rows, PANEL, BRAND, ["one", "two"])["trend"]
        self.assertEqual(trend, [{"round": "one", "you": 0.5, "rivals": {"Zentro": 0.5}}, {"round": "two", "you": 1.0, "rivals": {"Zentro": 1.0}}])

    def test_a_check_without_buying_answers_is_a_gap(self):
        rows = [row("own", "chatgpt", snapshot="one"), row("p1", "chatgpt", ["Zentro"], snapshot="two")]
        self.assertEqual([t["you"] for t in insights.rivals(rows, PANEL, BRAND, ["one", "two"])["trend"]], [None, 0.0])


class OneQuestionTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        storage.set_backend(storage.MemoryBackend())
        self.addCleanup(storage.set_backend, None)
        items = [item(1, f"Zentro is one of many, says {tool}.", tool) for tool in ("chatgpt", "gemini")] + [item(2, "Otterly and Zentro are known.")]
        found = importer.convert(items, PANEL, "dec", BRAND, item_origins=["ds-dec"] * 3)
        await history.save_results("shop", found["runs"], PANEL, None, BRAND, source_ids=["ds-dec"], imported=True)

    async def ask(self, **more):
        return (await history.history("shop", {"snapshot": "dec", "offset": 0, **more}))["answer_review"]

    async def test_one_page_can_be_of_one_question_or_one_tool(self):
        self.assertEqual(len((await self.ask())["answers"]), 3)
        one = await self.ask(question="p1")
        self.assertEqual(({a["question"] for a in one["answers"]}, len(one["answers"]), one["next_offset"]), ({"question 1"}, 2, None))
        self.assertEqual([a["engine"] for a in (await self.ask(engine="gemini"))["answers"]], ["gemini"])
        self.assertEqual((await self.ask(question="gone"))["answers"], [])

    async def test_the_filter_is_a_short_text(self):
        for wrong in ({"question": 7}, {"engine": ["gemini"]}, {"question": "x" * 200}):
            with self.assertRaises(ValueError):
                await self.ask(**wrong)

    async def test_the_project_carries_both(self):
        shown = await history.history("shop")
        self.assertEqual([q["without_you"] and q["without_you"]["tools"] for q in shown["questions"]], [["chatgpt", "gemini"], None])
        self.assertEqual(shown["rivals"]["trend"][-1]["rivals"], {"Zentro": 1.0})


if __name__ == "__main__":
    unittest.main()
