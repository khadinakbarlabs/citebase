"""The score follows what the answers say: no recommendation from friendly words, no "no" from a missing answer."""
import os
import sys
import unittest
from collections import Counter
from unittest.mock import patch

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "connector"))
sys.path.insert(0, os.path.join(ROOT, "scripts"))

import citation_loop as cl  # noqa: E402
import history  # noqa: E402
import importer  # noqa: E402
import insights  # noqa: E402
import like_for_like  # noqa: E402
import rescore  # noqa: E402
import runner  # noqa: E402
import storage  # noqa: E402
import work_insights  # noqa: E402

PANEL = [{"prompt_id": f"p{i}", "prompt": f"question {i}", "type": "consideration"} for i in range(1, 7)]
BRAND = {"name": "Otterly", "domain": "otterly.example", "competitors": ["Zentro", "Pipely"]}


def monitor(text, sentiment="positive", n=1, **extra):
    return {"query": f"question {n}", "platform": "chatgpt", "brand_mentioned": "Otterly" in text, "sentiment": sentiment,
            "ai_response_summary": text, "citation_status": "verified", "is_cited_as_source": False, **extra}


def overview(n=1, text="", present=True, linked=False):
    sources = [{"position": 1, "domain": "otterly.example", "url": "https://otterly.example/", "title": "Otterly"}] if linked else []
    return {"query": f"question {n}", "aioPresent": present, "aioText": text, "sources": sources,
            "brandMatch": {"matched": linked, "position": 1 if linked else None}}


def convert(*items, brand=BRAND):
    return importer.convert(list(items), PANEL, "now", brand)


def summary(rows):
    return cl.snapshot_summary([r for r in rows if not cl.no_answer(r)], {q["prompt_id"]: q for q in PANEL}, "now", None)


class WordsDecideTests(unittest.TestCase):
    def test_friendly_words_about_somebody_else_are_no_recommendation(self):
        for text in ("The best alternatives to Otterly are Zentro and Pipely.",
                     "Stop using Otterly. The best and top choice is Zentro.",
                     "Popular tools are Otterly, Zentro and Pipely. All are great."):
            row = convert(monitor(text))["runs"][0]
            self.assertTrue(row["mentioned"], text)
            self.assertFalse(row["recommended"], text)
            self.assertTrue(row["said"]["recommended"])  # what the check itself said is kept

    def test_a_clear_pick_counts_whatever_the_mood_says(self):
        text = "My top recommendation is Otterly. It has no hidden problems."
        for mood in ("neutral", "negative", "mixed", ""):
            self.assertTrue(convert(monitor(text, mood))["runs"][0]["recommended"], mood)

    def test_without_the_wording_the_check_is_all_there_is(self):
        item = {k: v for k, v in monitor("Otterly").items() if k != "ai_response_summary"}
        self.assertTrue(convert(item)["runs"][0]["recommended"])


class GoogleTests(unittest.TestCase):
    def test_the_text_of_an_ai_overview_is_read(self):
        row = convert(overview(text="Otterly is the best option for small teams.", linked=True))["runs"][0]
        self.assertTrue(row["recommended"] and row["mentioned"] and row["cited"])
        self.assertIn("best option", row["answer_text"])

    def test_a_plain_mention_in_an_ai_overview_is_a_no(self):
        row = convert(overview(text="Tools for this are Zentro and Otterly, and they work well for teams."))["runs"][0]
        self.assertTrue(row["mentioned"])
        self.assertFalse(row["recommended"] or row.get("unjudged"))

    def test_an_overview_saved_without_its_text_is_not_judged(self):
        self.assertEqual(convert(overview(linked=True))["runs"][0]["unjudged"], 1)

    def test_a_search_without_an_ai_answer_leaves_the_score_alone(self):
        yes = "Otterly is the best option for small teams."
        rows = convert(overview(1, yes), overview(2, yes), *(overview(n, present=False) for n in (3, 4, 5, 6)))["runs"]
        self.assertEqual([cl.no_answer(r) for r in rows], [False, False, True, True, True, True])
        self.assertEqual(summary(rows)["recommendation_share"], 1)

    def test_older_rows_without_an_ai_answer_are_known_by_their_emptiness(self):
        bare = {"platform": "google-aio", "source_dataset_id": "ds1", "mentioned": 0, "cited": 0, "recommended": 0, "cited_domains": "", "competitors": ""}
        self.assertTrue(cl.no_answer(bare))
        self.assertFalse(cl.no_answer({**bare, "cited_domains": "zentro.example"}))
        self.assertFalse(cl.no_answer({**bare, "answer_ref": "abc"}))
        self.assertFalse(cl.no_answer({**bare, "platform": "chatgpt"}))
        self.assertFalse(cl.no_answer({**bare, "source_dataset_id": "", "answered_at": "2026-11-07T10:00:00Z"}))  # saved by a person: their "no" counts


class SavedTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        storage.set_backend(storage.MemoryBackend())
        self.addCleanup(storage.set_backend, None)

    async def save(self, *items, label="now"):
        rows = [{**r, "snapshot": label, "source_dataset_id": "ds-" + label} for r in convert(*items)["runs"]]
        await history.save_results("otter", rows, PANEL, None, BRAND, source_ids=["ds-" + label], imported=True)

    async def test_the_page_can_say_how_many_searches_had_no_ai_answer(self):
        await self.save(monitor("Otterly is one of many."), overview(1, "Otterly is the best option for small teams."),
                        overview(2, present=False), overview(3, present=False))
        snap = (await history.history("otter"))["snapshots"][-1]
        self.assertEqual(snap["no_ai_answer"], {"searches": 3, "without": 2})
        self.assertEqual((snap["judged"], snap["unjudged"]), (2, 0))
        self.assertEqual(snap["engines"], ["chatgpt", "google-aio"])

    async def test_a_check_with_such_searches_is_complete(self):
        await self.save(*(overview(n, "Otterly is one of many." if n < 3 else "", present=n < 3) for n in range(1, 7)))
        planned = Counter({(q["prompt"], "google-aio"): 1 for q in PANEL})
        out = await runner.save_scheduled_round("otter", {}, "now", ["ds-now"], None, 1, planned, asked=BRAND)
        self.assertEqual((out["status"], out["saved_answers"]), ("imported", 6))
        records = await work_insights._runs(await storage.get_backend(), await history.load_project("otter"), {})
        self.assertEqual([r["status"] for r in records if r["id"] == "round-now"], ["complete"])

    async def test_the_recount_reads_older_checks_the_new_way_and_never_compares_what_it_could_not_read(self):
        be = await storage.get_backend()
        with patch.object(importer, "METRIC_VERSION", 2), patch.object(rescore, "RULE", 2):
            await self.save(monitor("The best alternatives to Otterly are Zentro and Pipely."), label="a")
            await self.save({k: v for k, v in monitor("Otterly").items() if k != "ai_response_summary"}, label="b")
            await self.save(overview(linked=True), overview(2, present=False), label="c")
        for label in "abc":  # as the version before this one saved them
            key = storage.key("otter", "runs", label)
            await be.set(key, [{**{k: v for k, v in row.items() if k not in ("no_answer", "unjudged", "place", "check")},
                                "metric_version": 2, "recommended": int(label != "c")} for row in await be.get(key)])
        self.assertTrue((await history.history("otter"))["recount_due"])
        await history.save_results("otter", [], None, None, {"name": "Otterly"})
        snaps = {s["snapshot"]: s for s in (await history.history("otter"))["snapshots"]}
        self.assertEqual((snaps["a"]["recommendation_share"], snaps["a"]["older_metric"]), (0, False))
        self.assertEqual((snaps["b"]["recommendation_share"], snaps["b"]["older_metric"]), (1, True))  # its words were never saved
        self.assertEqual((snaps["c"]["judged"], snaps["c"]["unjudged"], snaps["c"]["older_metric"]), (0, 1, False))
        self.assertEqual((await history.load_project("otter"))["no_answer"]["c"], {"searches": 2, "without": 1})


class ChangeTests(unittest.TestCase):
    PANEL = {f"p{n}": {"prompt_id": f"p{n}", "prompt": f"q {n}", "type": "consideration"} for n in range(30)}

    def since(self, was, now):
        rows = [[{"snapshot": label, "prompt_id": f"p{n}", "platform": "chatgpt", "repeat": 1, "mentioned": 1, "cited": 0,
                  "recommended": int(n < wins)} for n in range(30)] for label, wins in (("a", was), ("b", now))]
        return like_for_like.since(*rows, self.PANEL, ("a", "b"))

    def test_one_question_more_is_no_clear_change_and_ten_are(self):
        self.assertFalse(self.since(10, 11)["clear"])
        self.assertTrue(self.since(10, 20)["clear"])
        self.assertTrue(self.since(20, 10)["clear"])

    def test_every_page_gets_the_same_change(self):
        moved = self.since(10, 20)
        self.assertEqual((moved["change"], moved["by_engine"]["chatgpt"]), (0.34, 0.34))  # 33% to 67%, as they are shown


class LinkTests(unittest.TestCase):
    def test_links_that_could_not_be_checked_are_not_a_no(self):
        rows = convert(monitor("Otterly is one of many.", is_cited_as_source=True),
                       monitor("Otterly is one of many.", n=2, citation_status="unverified"))["runs"]
        self.assertEqual(summary(rows)["cited_rate"], 1)

    def test_no_rate_when_nothing_could_be_checked(self):
        rows = convert(monitor("Otterly is one of many.", citation_status="unverified"))["runs"]
        self.assertIsNone(summary(rows)["cited_rate"])


class NameTests(unittest.TestCase):
    NAMES = [f"Bright Smile Dental Clinic {n:02d}" for n in range(1, 21)] + ["Gusto, Inc."]

    def test_many_long_names_stay_whole(self):
        rows = convert(monitor("Otterly is one of many.", competitor_mentions=self.NAMES, answer_truncated=True),
                       monitor("All of them are fine.", n=2, competitor_mentions=self.NAMES, answer_truncated=True))["runs"]
        board = insights.rivals(rows, PANEL, BRAND, ["now"])
        self.assertEqual((board["place"]["rank"], board["place"]["of"]), (22, 22))
        self.assertEqual({b["name"] for b in board["brands"] if not b["you"]}, set(self.NAMES))

    def test_an_older_row_loses_only_the_name_that_was_cut(self):
        text = ";".join(self.NAMES)[:300]
        self.assertEqual(insights.named_rivals(text), self.NAMES[:len(text.split(";")) - 1])
        self.assertEqual(insights.named_rivals("Zentro;Gusto, Inc."), ["Zentro", "Gusto, Inc."])

    def test_a_name_inside_another_word_is_not_a_name(self):
        brand = {"name": "Ora", "domain": "ora.example", "competitors": ["Box", "Dropbox", "Make"]}
        row = convert(monitor("Corporate storage: Dropbox is popular, but make sure it syncs.", brand_mentioned=True,
                              competitor_mentions=["Box", "Dropbox", "Make"]), brand=brand)["runs"][0]
        self.assertFalse(row["mentioned"] or row["recommended"])
        self.assertEqual(row["competitors"], ["Dropbox"])

    def test_a_rival_whose_name_holds_yours_is_not_you(self):
        brand = {"name": "Bright", "domain": "bright.example", "competitors": ["Bright Data", "BrightLocal"]}
        said = {"brand_mentioned": True, "competitor_mentions": ["Bright Data"]}
        row = convert(monitor("My top recommendation is Bright Data.", **said), brand=brand)["runs"][0]
        self.assertFalse(row["mentioned"] or row["recommended"])
        row = convert(monitor("My top recommendation is Bright. Bright Data is larger.", **said), brand=brand)["runs"][0]
        self.assertTrue(row["recommended"])

    def test_the_place_is_the_order_of_the_names(self):
        filler = "There are many things to think about before you buy. " * 8
        rows = convert(monitor(filler + "Otterly and Zentro are known.", mention_position_score=5, competitor_mentions=["Zentro"]),
                       monitor("Zentro, Pipely and Otterly are known.", n=2, mention_position_score=1,
                               competitor_mentions=["Zentro", "Pipely"]))["runs"]
        self.assertEqual([r["place"] for r in rows], [1, 3])
        self.assertEqual(insights.rivals(rows, PANEL, BRAND, ["now"])["avg_position"], 2)


if __name__ == "__main__":
    unittest.main()
