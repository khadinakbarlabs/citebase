"""The AI check reads the whole answer and says whether it recommends the brand; Citebase keeps only its first part."""
import os
import sys
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "connector"))
sys.path.insert(0, os.path.join(ROOT, "scripts"))

import backup_records  # noqa: E402
import citation_loop as cl  # noqa: E402
import fact_checks  # noqa: E402
import history  # noqa: E402
import importer  # noqa: E402
import like_for_like  # noqa: E402
import main  # noqa: E402
import report  # noqa: E402
import rescore  # noqa: E402
import scheduled_import  # noqa: E402
import storage  # noqa: E402
import work_insights  # noqa: E402

BRAND = {"name": "Otterly", "domain": "otterly.example", "competitors": ["Zentro"]}
PANEL = [{"prompt_id": f"p{n}", "prompt": f"Which inbox is best for team {n}?", "type": "consideration"} for n in range(1, 5)]
START = "There are many good shared inboxes. Otterly and Zentro are both popular with small teams, and each has a trial."


def item(n=1, picks=True, how="read_in_full", text=START, **more):
    return {"platform": "chatgpt", "query": PANEL[n - 1]["prompt"], "brand_name": "Otterly", "brand_mentioned": True, "sentiment": "neutral",
            "ai_response_summary": text, "answer_truncated": True, "citation_status": "verified", "brand_recommended": picks,
            "recommendation_check": how, "recommendation_quote": "My pick for you: Otterly." if picks else None,
            "scraped_at": "2026-12-20T09:00:00Z", **more}


def old(n=1, text=START, **more):
    return {k: v for k, v in item(n, text=text, **more).items() if not k.startswith("recommendation_") and k != "brand_recommended"}


def one(entry, brand=BRAND):
    return importer.convert([entry], PANEL, "dec", brand)


class ReadTests(unittest.TestCase):
    def test_a_pick_after_the_saved_part_counts(self):
        row = one(item())["runs"][0]
        self.assertEqual((row["recommended"], row["in_full"], row["by_words"], row["quote"]), (True, 1, 0, "My pick for you: Otterly."))
        self.assertFalse(one(old())["runs"][0]["recommended"])

    def test_a_pick_the_rest_of_the_answer_takes_back_does_not(self):
        text = "Otterly is the best option for small teams."
        row = one(item(picks=False, text=text))["runs"][0]
        self.assertEqual((row["recommended"], row["by_words"]), (False, 1))
        self.assertNotIn("quote", row)

    def test_an_answer_in_a_language_the_rules_cannot_read_is_judged(self):
        text = "Otterly ja Zentro ovat molemmat suosittuja, ja molemmissa on hyv\u00e4 kokeilujakso pienille tiimeille."
        row = one(item(text=text))["runs"][0]
        self.assertTrue(row["recommended"])
        self.assertNotIn("unjudged", row)

    def test_a_reading_that_failed_leaves_the_saved_words_to_decide(self):
        for broken in ({"brand_recommended": None, "recommendation_check": "not_checked"}, {"recommendation_check": "new_kind"},
                       {"brand_recommended": "true"}, {"brand_recommended": None}):
            row = one(item(text="Otterly is the best option for small teams.", **broken) if "brand_recommended" not in broken
                      else {**item(text="Otterly is the best option for small teams."), **broken})["runs"][0]
            self.assertTrue(row["recommended"], broken)
            self.assertNotIn("in_full", row)

    def test_a_verdict_about_another_brand_is_not_taken_over(self):
        row = one({**item(), "brand_name": "Pipely"})["runs"][0]
        self.assertFalse(row["recommended"])
        self.assertNotIn("in_full", row)

    def test_a_name_the_check_did_not_find_is_still_found_in_the_words(self):
        entry = item(picks=False, how="not_named", text="Otter Ly is the best option for small teams.", brand_mentioned=False)
        row = one(entry)["runs"][0]
        self.assertTrue(row["mentioned"])
        self.assertNotIn("in_full", row)

    def test_a_read_answer_is_not_put_up_for_review_unless_it_warns(self):
        self.assertEqual(one(item(picks=False))["needs_review"], [])
        self.assertEqual(len(one(item(picks=False, sentiment="negative"))["needs_review"]), 1)


class CompareTests(unittest.TestCase):
    PANEL = {q["prompt_id"]: q for q in PANEL}

    @staticmethod
    def rows(label, won, whole, by_words=None, tool="chatgpt"):
        return [{"snapshot": label, "prompt_id": f"p{n}", "platform": tool, "repeat": 1, "mentioned": 1, "cited": 0, "recommended": int(n <= won),
                 "metric_version": 3, **({"in_full": 1, "by_words": int(n <= by_words)} if whole else {})} for n in range(1, 5)]

    def test_reading_whole_answers_is_not_growth(self):
        since = like_for_like.since(self.rows("nov", 1, False), self.rows("dec", 4, True, 1), self.PANEL, ("nov", "dec"))
        self.assertEqual((since["change"], since["by_engine"], since["clear"], since["saved_part_only"]), (0, {"chatgpt": 0}, False, True))

    def test_two_checks_that_read_whole_answers_are_compared_on_them(self):
        since = like_for_like.since(self.rows("nov", 1, True, 1), self.rows("dec", 4, True, 1), self.PANEL, ("nov", "dec"))
        self.assertEqual((since["change"], since["saved_part_only"]), (0.75, False))

    def test_a_tool_that_was_half_unread_is_counted_on_the_saved_part_and_the_others_are_not(self):
        now = [*self.rows("dec", 4, True, 1), *self.rows("dec", 4, True, 1, "gemini")]
        for n in (0, 1):
            now[n] = {**{k: v for k, v in now[n].items() if k not in ("in_full", "by_words")}, "recommended": int(n == 0), "source_dataset_id": "d"}
        since = like_for_like.since([*self.rows("nov", 1, True, 1), *self.rows("nov", 1, True, 1, "gemini")], now, self.PANEL, ("nov", "dec"))
        self.assertEqual(since["by_engine"], {"chatgpt": 0, "gemini": 0.75})

    def test_a_few_unread_answers_are_left_out_and_are_no_loss(self):
        now = self.rows("dec", 4, True, 4)
        now[0] = {**{k: v for k, v in now[0].items() if k not in ("in_full", "by_words")}, "recommended": 0, "source_dataset_id": "d"}
        since = like_for_like.since(self.rows("nov", 4, True, 1), now, self.PANEL, ("nov", "dec"))
        self.assertEqual((since["change"], since["questions"], since["saved_part_only"]), (0, 3, False))

    def test_rates_stand_on_one_line_only_when_every_tool_was_read_alike(self):
        def check(read, judged=60, **tools):
            return {"judged": judged, "read_in_full": read, "by_engine": {t: {"judged": 10, "read_in_full": n} for t, n in tools.items()}}
        alike = like_for_like.counted_alike
        self.assertTrue(alike(check(60, chatgpt=10), check(59, chatgpt=9)))
        self.assertFalse(alike(check(60, chatgpt=10), check(54, chatgpt=4)))
        self.assertFalse(alike(check(0), check(60)))
        self.assertFalse(alike(check(30), check(30)))
        self.assertTrue(alike(check(0, judged=0), check(60)))

    def test_words_nobody_could_read_are_left_out_and_are_no_loss(self):
        now = [{k: v for k, v in r.items() if k != "by_words"} for r in self.rows("dec", 0, True, 0)]
        since = like_for_like.since(self.rows("nov", 4, False), now, self.PANEL, ("nov", "dec"))
        self.assertIsNone(since["change"])

    def test_the_agent_tool_compares_the_same_way(self):
        runs = [*self.rows("nov", 1, False), *self.rows("dec", 4, True, 1)]
        self.assertEqual(cl.compare(runs, self.PANEL, "nov", "dec", None)["delta"], 0)
        self.assertEqual(cl.diff_in_diff(runs, self.PANEL, "nov", "dec", {"p2", "p3"})["target_delta"], 0)

    def test_no_alert_about_a_loss_that_is_only_another_way_of_counting(self):
        def alert(now):
            runs = [*self.rows("nov", 4, False), *now]
            data = {"meta": {"imports": {"scheduled-dec": ["d"]}}, "panel": PANEL, "runs": runs}
            snaps = [{"snapshot": "nov", "metric_version": 3}, {"snapshot": "scheduled-dec", "metric_version": 3}]
            return scheduled_import.latest_alert(data, snaps, cl.DISCOVERY_TYPES)
        self.assertIsNone(alert(self.rows("scheduled-dec", 0, True, 4)))
        self.assertEqual(alert(self.rows("scheduled-dec", 4, True, 3))["lost_questions"], 1)


class SentTests(unittest.TestCase):
    PANEL = CompareTests.PANEL

    def test_a_person_who_corrects_the_verdict_is_followed_in_every_comparison(self):
        row = {**one(item(picks=False))["runs"][0], "recommended": True}
        saved = cl.normalise_run(row, self.PANEL, "dec", 1)
        self.assertEqual((saved["recommended"], saved["by_words"], cl.by_saved_words(saved)["recommended"]), (1, 1, 1))
        kept = cl.normalise_run(one(item())["runs"][0], self.PANEL, "dec", 1)
        self.assertEqual((kept["recommended"], kept["by_words"]), (1, 0))

    def test_rows_sent_straight_from_the_check_are_understood(self):
        base = {"prompt_id": "p1", "platform": "chatgpt", "brand_mentioned": True}
        unread = cl.normalise_run({**base, "brand_recommended": None, "recommendation_check": "not_checked"}, self.PANEL, "dec", 1)
        self.assertEqual((unread["recommended"], unread["unjudged"]), (0, 1))
        read = cl.normalise_run({**base, "brand_recommended": True, "recommendation_check": "read_in_full"}, self.PANEL, "dec", 1)
        self.assertEqual((read["recommended"], read["in_full"]), (1, 1))


class SavedTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.backend = storage.MemoryBackend()
        storage.set_backend(self.backend)
        self.addCleanup(storage.set_backend, None)

    async def save(self, label, items, brand=BRAND):
        found = importer.convert(items, PANEL, label, brand, item_origins=[f"ds-{label}"] * len(items))
        return await history.save_results("shop", found["runs"], PANEL, None, brand, source_ids=[f"ds-{label}"], imported=True)

    async def rows(self, label):
        return await self.backend.get(storage.key("shop", "runs", label))

    async def test_the_score_uses_it_and_the_words_are_shown_but_not_kept_in_the_row(self):
        await self.save("dec", [item(1), item(2, picks=False)])
        rows = await self.rows("dec")
        self.assertEqual([r["recommended"] for r in rows], [1, 0])
        self.assertNotIn("My pick", str(rows))
        data = await history.load_project("shop")
        snap = history.snapshot_trend(data)[0]
        self.assertEqual((snap["recommendation_share"], snap["read_in_full"], snap["judged"]), (0.5, 2, 2))
        page = await fact_checks.review_page(self.backend, data, "dec", 0)
        self.assertEqual([a["because"] for a in page["answers"]], ["My pick for you: Otterly.", ""])
        self.assertEqual(len(page["answers"]), 2)

    async def test_the_change_from_an_older_check_is_fair_everywhere(self):
        await self.save("nov", [old(n) for n in range(1, 5)])
        await self.save("dec", [item(n) for n in range(1, 5)])
        data = await history.load_project("shop")
        snaps = history.snapshot_trend(data)
        self.assertEqual((snaps[-1]["recommendation_share"], snaps[-1]["since_last"]["change"]), (1.0, 0))
        self.assertEqual({(q["before"]["recommended"], q["before"]["now_recommended"]) for q in history.question_view(data, snaps)}, {(0, 0)})
        self.assertEqual({q["status"] for q in work_insights._changes(data, {})["questions"]}, {"unchanged"})

    async def test_no_page_or_text_that_leaves_citebase_shows_it_as_growth(self):
        await self.save("nov", [old(n) for n in range(1, 5)])
        await self.save("dec", [item(n) for n in range(1, 5)])
        told = await history.history("shop")
        self.assertIn("Answers read in full: nov 0 of 4, dec 4 of 4", told["markdown"])
        public = main.protect_run_summary(told, "get_history")["snapshots"][-1]
        self.assertEqual((public["read_in_full"], public["since_last"]["change"], public["since_last"]["saved_part_only"]), (4, 0, True))
        page = (await report.prepare("shop"))["parts"]["ai"]
        self.assertEqual(page.count("<polyline"), 2)
        self.assertIn("read another way", page)
        await self.save("jan", [item(n) for n in range(1, 5)])
        self.assertEqual((await report.prepare("shop"))["parts"]["ai"].count("<polyline"), 2)

    async def test_another_name_keeps_the_verdict_and_a_removed_one_takes_it_away(self):
        known = {**BRAND, "aliases": ["Zentro Mail"]}
        await self.save("dec", [item(1), item(2, text="Zentro Mail and Pipely are both popular with small teams, and each has a trial.")], known)
        meta = await self.backend.get(storage.key("shop", "meta"))
        await rescore.apply(self.backend, "shop", meta, {**known, "aliases": ["Zentro Mail", "Otterly Inbox"]})
        self.assertEqual([(r["recommended"], r["in_full"]) for r in await self.rows("dec")], [(1, 1), (1, 1)])
        await rescore.apply(self.backend, "shop", meta, BRAND)
        rows = await self.rows("dec")
        self.assertEqual([(r["recommended"], r.get("in_full"), r.get("by_words")) for r in rows], [(1, 1, 0), (0, None, None)])
        await rescore.apply(self.backend, "shop", meta, known)
        self.assertEqual([(r["recommended"], r["in_full"]) for r in await self.rows("dec")], [(1, 1), (1, 1)])

    async def test_a_backup_keeps_it(self):
        await self.save("dec", [item(1), item(2, picks=False)])
        rows = await self.rows("dec")
        clean = [backup_records.ANSWER({k: v for k, v in row.items()}) for row in rows]
        self.assertEqual([(r["in_full"], r["by_words"], r["check"]["in_full"]) for r in clean], [(1, 0, 1), (1, 0, 1)])


if __name__ == "__main__":
    unittest.main()
