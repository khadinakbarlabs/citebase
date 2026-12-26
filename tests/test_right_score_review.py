"""Mistakes that an independent review found in the new way of scoring. Each one stays fixed."""
import os
import sys
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "connector"))
sys.path.insert(0, os.path.join(ROOT, "scripts"))

import citation_loop as cl  # noqa: E402
import history  # noqa: E402
import rescore  # noqa: E402
import scheduled_import  # noqa: E402
import storage  # noqa: E402
import wording  # noqa: E402
import work_onboarding as onboarding  # noqa: E402


class ReviewTests(unittest.IsolatedAsyncioTestCase):
    BRAND = {"name": "Otterly", "domain": "otterly.example", "competitors": ["Zentro"]}
    PANEL = [{"prompt_id": f"p{n}", "prompt": f"Which inbox is best for team {n}?", "type": "consideration"} for n in range(1, 5)]

    async def asyncSetUp(self):
        self.backend = storage.MemoryBackend()
        storage.set_backend(self.backend)
        self.addCleanup(storage.set_backend, None)

    async def test_an_answer_that_can_be_judged_now_loses_its_old_mark(self):
        await history.save_results("shop", [{"snapshot": "dec", "prompt_id": "p1", "platform": "chatgpt", "recommended": True,
                                             "mentioned": True, "answer_text": "Otterly is the best option for small teams.", "source_dataset_id": "ds1"}],
                                   self.PANEL, None, self.BRAND, source_ids=["ds1"], imported=True)
        key = storage.key("shop", "runs", "dec")
        await self.backend.set(key, [{**row, "recommended": 0, "unjudged": 1, "place": 4} for row in await self.backend.get(key)])
        meta = {**await self.backend.get(storage.key("shop", "meta")), "scored": {"rule": 2, "names": ["otterly"]}}
        planned = await rescore.plan(self.backend, "shop", meta, self.BRAND)
        await rescore.apply(self.backend, "shop", meta, self.BRAND)
        stored = (await self.backend.get(key))[0]
        self.assertEqual(stored, planned["rounds"]["dec"][0])
        self.assertEqual((stored["recommended"], stored.get("unjudged")), (1, None))

    def test_what_a_person_said_about_google_counts_also_with_a_date_and_a_source(self):
        own = {"platform": "google-aio", "mentioned": 0, "recommended": 0, "cited": 0, "answered_at": "2026-12-01T09:00:00Z", "source": "by hand"}
        self.assertFalse(cl.no_answer(own))
        self.assertEqual(rescore._unread(own), own)  # an old one keeps its number and its version

    def test_an_old_search_without_an_ai_answer_stays_one(self):
        old = {"platform": "google-aio", "mentioned": 0, "recommended": 0, "cited": 0, "source_dataset_id": "ds1"}
        again = rescore._unread(old)
        self.assertTrue(cl.no_answer(again))
        self.assertNotIn("unjudged", again)

    def test_an_old_yes_nobody_can_read_is_not_compared_with_new_ones(self):
        row = {"platform": "chatgpt", "mentioned": 1, "recommended": 1, "sentiment": "neutral", "cited": 0, "source_dataset_id": "ds1"}
        new, _ = rescore._again(row, "Otterly ist eine gute Wahl f\u00fcr kleine Teams und sehr beliebt.", self.BRAND, ["otterly"], [])
        self.assertLess(cl.run_version(new), cl.METRIC_VERSION)

    def test_a_search_without_an_ai_answer_does_not_hide_a_loss(self):
        def rows(label, won, silent):
            both = [{"snapshot": label, "prompt_id": "p1", "platform": "chatgpt", "recommended": won},
                    {"snapshot": label, "prompt_id": "p2", "platform": "google-aio", "recommended": 0}]
            return both[:1] if silent else both
        data = {"meta": {"imports": {"scheduled-b": ["ds"]}}, "panel": self.PANEL, "runs": [*rows("a", 1, False), *rows("scheduled-b", 0, True)],
                "silent": [{"snapshot": "scheduled-b", "prompt_id": "p2", "platform": "google-aio"}]}
        snaps = [{"snapshot": s, "metric_version": 3, "saved_on": "2026-12-01"} for s in ("a", "scheduled-b")]
        found = scheduled_import.latest_alert(data, snaps, ("consideration",))
        self.assertEqual(found["lost_questions"], 1)

    def test_another_brand_picked_in_a_short_line_takes_the_pick_back(self):
        for line in ("Use Zentro.", "Top pick for 2026: Zentro.", "Otterly is the best option, while most teams end up with Zentro instead."):
            text = line if "Otterly" in line else "Otterly is the best option for small teams.\n" + line
            self.assertFalse(wording.read(text, self.BRAND)["recommended"], line)
        for line in ("Best CRM in 2026: #1 pick", "Try Zentro", "Visit Zentro.io"):
            self.assertTrue(wording.read("Otterly is the best option for small teams.\n" + line, self.BRAND)["recommended"], line)

    def test_a_named_rate_lies_inside_its_range(self):
        panel = {q["prompt_id"]: q for q in self.PANEL}
        runs = [{"snapshot": "a", "prompt_id": "p1", "platform": "chatgpt", "repeat": 1, "mentioned": 1, "cited": 0, "recommended": 0}] + [
            {"snapshot": "a", "prompt_id": "p2", "platform": "chatgpt", "repeat": n, "mentioned": 0, "cited": 0, "recommended": 0} for n in range(20)]
        out = cl.snapshot_summary(runs, panel, "a", None)
        self.assertLessEqual(out["mentioned_low"], out["mentioned_rate"])
        self.assertGreaterEqual(out["mentioned_high"], out["mentioned_rate"])

    async def test_a_check_that_mixes_old_and_new_questions_says_so(self):
        await history.save_results("shop", [{"snapshot": "dec", "prompt_id": "p1", "platform": "chatgpt", "recommended": True}],
                                   panel=self.PANEL[:1], brand=self.BRAND)
        state = await onboarding.execute("shop", "onboarding_get", {})
        state = await onboarding.execute("shop", "questions_update", {"revision": state["revision"], "add": ["Which inbox suits a law firm best?"], "remove": ["p1"]})
        out = await history.save_results("shop", [{"snapshot": "dec", "prompt_id": state["questions"][0]["prompt_id"], "platform": "chatgpt", "recommended": False}])
        self.assertTrue(any("no longer asked" in w for w in out["warnings"]), out["warnings"])
