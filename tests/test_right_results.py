"""Right results: the brand is found the way people write it, the whole answer decides "recommended", and saved
answers are scored again when a name changes. TOP_PICK has the shape of a real answer that showed 0% for a top pick."""
import sys
import time
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "connector"))
import history
import importer
import keyword_map
import project_work
import rescore
import runner
import storage
import wording
import work_onboarding
import work_project

TOP_PICK = ("For a small customer support team, my top recommendation is **Mail Otter**\\. It offers the best balance of "
            "simplicity and affordability.\n\nHowever, there are a few strong alternatives.\n\n## Best shared inbox "
            "software compared\n\n**1\\. Mail Otter**\n\n(Best overall)\n\n**2\\. Penpost**\n\n(Best budget option)")
DOMAIN_BRAND = {"name": "mailotter.com", "domain": "mailotter.com", "site": "https://www.mailotter.com/"}
QUESTION = "What is the best shared inbox software for a small support team?"
PANEL = [{"prompt_id": "q1", "prompt": QUESTION, "type": "consideration", "topic": "shared inbox"}]


def item(text=TOP_PICK, sentiment="neutral", mentioned=True, truncated=True, query=QUESTION):
    return {"platform": "chatgpt", "query": query, "brand_mentioned": mentioned, "brand_mention_count": 3,
            "sentiment": sentiment, "sentiment_sentence": "Sources: www.mailotter.com", "competitor_mentions": ["Deskly"],
            "cited_urls": ["https://www.mailotter.com/"], "is_cited_as_source": True, "ai_response_summary": text,
            "answer_truncated": truncated, "scraped_at": "2026-12-22T08:28:49Z"}


def said(text, brand=None):
    return wording.read(text, brand or {"name": "Mail Otter", "domain": "mailotter.com"})


class NameTests(unittest.TestCase):
    def test_a_web_address_finds_the_name_people_write(self):
        for text in ("Mail Otter is simple.", "MailOtter is simple.", "Mail-Otter is simple.", "Try mailotter.com."):
            self.assertTrue(said(text, DOMAIN_BRAND)["named"], text)

    def test_a_long_domain_ending_does_not_hide_the_name(self):
        brand = {"name": "textpolisher.pro", "domain": "textpolisher.pro"}
        self.assertTrue(said("I like Text Polisher Pro for this.", brand)["named"])

    def test_ordinary_words_are_not_the_brand(self):
        self.assertFalse(said("We want to get her a desk, together.", {"name": "together.ai", "domain": "together.ai"})["named"])
        self.assertFalse(said("Keep the front desk happy.", {"name": "Frontdesk", "domain": "frontdesk.example"})["named"])
        self.assertFalse(said("Mailottering is not a word.", DOMAIN_BRAND)["named"])

    def test_the_name_is_read_off_the_site(self):
        self.assertEqual(wording.name_on_page(["Shared inbox | Mail Otter"], "www.mailotter.com"), "Mail Otter")
        self.assertEqual(wording.name_on_page(["Mail Otter: shared inbox"], "getmailotter.com"), "Mail Otter")
        self.assertEqual(wording.name_on_page(["Shared inbox software"], "mailotter.com"), "")
        self.assertEqual(wording.name_on_page(["Anything"], ""), "")


class RecommendedTests(unittest.TestCase):
    def test_clear_recommendations_are_found_with_the_words_that_prove_it(self):
        for text in (TOP_PICK, "I'd recommend Mail Otter for this.", "I’d highly recommend Mail Otter.",
                     "Our top pick is Mail Otter.", "**Best overall:** Mail Otter",
                     "Mail Otter is the best option for small teams.", "### 1. Mail Otter — best overall",
                     "| Mail Otter | Best overall |", "If I had to pick one, I would go with Mail Otter.",
                     "The best shared inbox software for small teams is Mail Otter.",
                     "I recommend Mail Otter, not Deskly.", "I recommend Mail Otter over Deskly."):
            result = said(text)
            self.assertTrue(result["recommended"], text)
            self.assertIn("Mail Otter", result["quote"])
        self.assertEqual(said(TOP_PICK)["quote"],
                         "For a small customer support team, my top recommendation is Mail Otter.")

    def test_words_around_the_pick_can_take_it_back(self):
        """Each of these was counted by the first version of the rules (found in review)."""
        for text in ("We recommend Mail Otter be avoided.", "It is false that Mail Otter is the best option.",
                     "I doubt Mail Otter is the best choice.", "Some people say Mail Otter is the best option, but I disagree.",
                     "Myth: Mail Otter is the best tool.", "Mail Otter is our top pick for worst support.",
                     "Mail Otter is the top cause of bounced mail.", "The top risk here is Mail Otter.",
                     "I'd recommend Mail Otter as a backup, but Deskly is my top pick.",
                     "I'd suggest trying Mail Otter last, after the others.", "I'd pick Mail Otter apart for its pricing.",
                     "I'd recommend Mail Otter only if you never send more than 100 emails; otherwise use Deskly.",
                     "If you're on a tight budget, I'd recommend Mail Otter.",
                     "I would recommend Mail Otter over nothing, but Deskly over Mail Otter.",
                     "The best-priced plan is Mail Otter's.", "Mail Otter is the best of a bad bunch.",
                     "Choose Mail Otter if price matters, choose Deskly for power.",
                     "If you want the best, skip Mail Otter.", "Our top pick, Deskly, beats Mail Otter."):
            self.assertFalse(said(text)["recommended"], text)
        self.assertFalse(said("The best approach for this is linear scaling.", {"name": "Linear"})["named"])
        self.assertFalse(said("I'd suggest trying the Notion of a paper planner.", {"name": "Notion"})["recommended"])
        self.assertFalse(said("I'd recommend the front desk at your hotel.", {"name": "Front Desk"})["named"])

    def test_a_pick_with_anything_unclear_attached_goes_to_review(self):
        for text in ("I'd recommend Mail Otter for hobbyists. For your business, go with Deskly.",
                     "We suggest Mail Otter for very small lists and Deskly for everyone else.",
                     "If you want to overpay, I'd recommend Mail Otter.", "I recommend Mail Otter for nobody.",
                     "Mail Otter's marketing says Mail Otter is the best option.", "Best overall: Mail Otter (discontinued).",
                     "I recommend Mail Otter, which I consider overpriced and unreliable.",
                     "The best way to lose subscribers is Mail Otter.", "I'd suggest using Mail Otter with caution.",
                     "For hobbyists, Mail Otter is the best option. For your case choose Deskly.",
                     "I'd recommend Mail Otter if you don't care about delivery.", "Mail Otter is the best known option.",
                     "Mail Otter is the best option because it is never late, but I'd wait.",
                     "However, my top pick is Mail Otter (simple and fast).", "Best overall: Mail Otter \u2013 now closed"):
            self.assertFalse(said(text)["recommended"], text)

    def test_a_second_pick_or_a_step_back_elsewhere_goes_to_review(self):
        for more in ("But for most people I'd go with Deskly.", "Deskly is the best option for your team.", "Best overall: Deskly",
                     "My own pick is Deskly.", "Actually, I would avoid it.", "It was discontinued in 2025.",
                     "Deskly is even better.", "That said, Deskly is better.", "But Deskly wins.", "My winner: Deskly.",
                     "Most teams should buy Deskly.", "It was acquired and closed last year.", "I would not recommend it today.", "**2. Deskly**\n\n(Best overall)"):
            self.assertFalse(said("I'd recommend Mail Otter.\n\n" + more)["recommended"], more)

    def test_the_line_above_can_change_the_meaning(self):
        for text in ("For hobbyists:\nMail Otter is the best option.\nFor businesses:\nDeskly.", "Avoid these:\n- Recommended: Mail Otter",
                     "Worst email tools:\n1. Mail Otter\nBest overall", "Best overall: Mail Otter? Not quite.",
                     "Here is what their website claims:\nMail Otter is the best option.",
                     "I recommend Mail Otter for its terrible support."):
            self.assertFalse(said(text)["recommended"], text)
        self.assertTrue(said("My advice:\nMail Otter is the best option.")["recommended"])

    def test_side_notes_about_other_tools_keep_the_pick(self):
        for more in ("If you need phone calls, choose Deskly.", "Deskly is the best budget option.", "Deskly and Frontly are close.",
                     "2. Deskly\n(Best budget option)", "Deskly has more reports.\nIt costs more."):
            self.assertTrue(said("I'd recommend Mail Otter.\n\n" + more)["recommended"], more)

    def test_ordinary_endings_keep_the_pick(self):
        for text in ("There are many tools, but I'd recommend Mail Otter.", "I'd recommend Mail Otter because it is simple.",
                     "I'd go with Mail Otter, since it is easy to learn.", "I'd recommend Mail Otter as your main inbox.",
                     "Mail Otter is the best shared inbox for small teams.", "Overall, Mail Otter is probably the best fit for you.",
                     "**Bottom line:** I'd go with Mail Otter.", "1. **Mail Otter** \u2013 *Best overall* for small teams",
                     "For most small teams, Mail Otter is the best choice.", "Verdict: Mail Otter is the best overall."):
            self.assertTrue(said(text)["recommended"], text)

    def test_a_short_name_the_user_typed_is_matched_exactly(self):
        self.assertTrue(said("HP is the best option for offices.", {"name": "HP", "domain": "hp.com"})["recommended"])
        self.assertFalse(said("Add 20 hp to the engine.", {"name": "HP"})["named"])

    def test_hostile_text_is_read_quickly(self):
        for text in ("A" * 8000, "Best A" * 1300, "the best a b c d tool " * 360, "I'd recommend Mail Otter because it " + "never " * 1300):
            began = time.thread_time()
            said(text)
            self.assertLess(time.thread_time() - began, 1, text[:30])

    def test_malformed_names_never_stop_an_import(self):
        self.assertEqual(list(wording.names({"name": "abc", "aliases": 5})), ["abc"])

    def test_a_mention_or_a_no_is_not_a_recommendation(self):
        for text in ("Deskly, Mail Otter and Frontly all have shared inboxes.", "I would not recommend Mail Otter.",
                     "My top recommendation is Deskly. Mail Otter is smaller.", "Is Mail Otter the best option?",
                     "I'd recommend Deskly over Mail Otter.", "I recommend Mail Otter alternatives such as Frontly.",
                     "Mail Otter is not the best option here.", "I don't think my top pick is Mail Otter.",
                     "I don't think Mail Otter is the best option.", "Mail Otter is the best known name.",
                     "Sources: www.mailotter.com", "Best overall: Deskly\nMail Otter costs more.",
                     "1. Mail Otter\n2. Deskly\n(Best overall)", "The best budget option is Mail Otter.",
                     "The best alternative to Mail Otter is Deskly.", "The best thing about Deskly is that Mail Otter lacks it.",
                     "", None):
            self.assertFalse(said(text)["recommended"], text)


class ImportTests(unittest.TestCase):
    def convert(self, *items, brand=DOMAIN_BRAND):
        return importer.convert(list(items), PANEL, "r1", brand)

    def test_the_real_answer_counts_as_recommended(self):
        out = self.convert(item())
        self.assertEqual((out["summary"]["recommended"], out["summary"]["mentioned"]), (1, 1))
        self.assertEqual(out["needs_review"], [])
        self.assertEqual(out["runs"][0]["sentiment"], "positive")

    def test_a_brand_the_check_missed_is_named(self):
        out = self.convert(item(mentioned=False, sentiment=""))
        self.assertEqual((out["runs"][0]["mentioned"], out["runs"][0]["recommended"]), (True, True))

    def test_a_plain_mention_the_check_missed_goes_to_review(self):
        out = self.convert(item("Deskly and Mail Otter both have inboxes.", mentioned=False, sentiment=""))
        self.assertEqual((out["summary"]["mentioned"], out["summary"]["recommended"], len(out["needs_review"])), (1, 0, 1))

    def test_a_clear_pick_counts_against_a_negative_mood_and_a_plain_mention_does_not(self):
        self.assertEqual(self.convert(item(sentiment="negative"))["summary"]["recommended"], 1)
        out = self.convert(item("Deskly and Mail Otter both have inboxes.", sentiment="negative"))
        self.assertEqual((out["summary"]["recommended"], len(out["needs_review"])), (0, 1))

    def test_a_plain_mention_still_goes_to_review(self):
        out = self.convert(item("Deskly and Mail Otter both have inboxes."))
        self.assertEqual((out["summary"]["recommended"], len(out["needs_review"])), (0, 1))


class ProjectCase(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        storage.set_backend(storage.MemoryBackend())
        self.addCleanup(storage.set_backend, None)

    async def save(self, brand, text=TOP_PICK, *, truncated=True, sentiment="neutral", source="ds1", **row):
        run = {"snapshot": "r1", "prompt_id": "q1", "platform": "chatgpt", "repeat": 1, "mentioned": True,
               "recommended": False, "sentiment": sentiment, "answer_text": text, "answer_truncated": truncated, **row}
        if source:
            run["source_dataset_id"] = source
        return await history.save_results("desk", [run], PANEL, None, brand, source_ids=[source] if source else None)

    async def row(self, label="r1"):
        return (await (await storage.get_backend()).get(storage.key("desk", "runs", label)))[0]

    async def names(self, name, aliases=None):
        return await runner.run_tool("save_results", {"project": "desk", "brand": {"name": name, "aliases": aliases or []}})


class RescoreTests(ProjectCase):
    async def test_correcting_the_name_scores_saved_answers_again(self):
        await self.save({"name": "HS Inc", "domain": "hs.example"})
        self.assertFalse((await self.row())["recommended"])
        out = await self.names("Mail Otter")
        self.assertTrue((await self.row())["recommended"])
        self.assertEqual(out["rescored"], {"answers": 1, "recommended_before": 0, "recommended_after": 1,
                                           "named_before": 1, "named_after": 1, "unread": 0})
        view = await history.history("desk")
        self.assertEqual(view["snapshots"][0]["recommendation_share"], 1)

    async def test_going_back_restores_what_the_check_said(self):
        await self.save({"name": "HS Inc", "domain": "hs.example"})
        before = await self.row()
        await self.names("Mail Otter")
        await self.names("HS Inc")
        after = await self.row()
        self.assertEqual([after[k] for k in ("mentioned", "recommended", "sentiment")],
                         [before[k] for k in ("mentioned", "recommended", "sentiment")])

    async def test_a_complete_answer_without_the_new_name_no_longer_counts(self):
        await self.save({"name": "Penpost"}, "I'd recommend Penpost here.", truncated=False, sentiment="positive",
                        recommended=True)
        await self.names("Mail Otter")
        row = await self.row()
        self.assertEqual((bool(row["mentioned"]), bool(row["recommended"])), (False, False))

    async def test_a_verdict_about_the_old_name_is_not_handed_to_the_new_one(self):
        await self.save({"name": "Penpost"}, "I'd recommend Penpost. Mail Otter also exists.", truncated=False,
                        sentiment="positive", recommended=True)
        await self.names("Mail Otter")
        row = await self.row()
        self.assertEqual((bool(row["mentioned"]), bool(row["recommended"])), (True, False))

    async def test_a_cut_answer_without_the_name_keeps_its_score_and_is_reported(self):
        await self.save({"name": "Penpost"}, "I'd recommend Penpost here.", sentiment="positive", recommended=True)
        self.assertEqual((await self.names("Mail Otter"))["rescored"]["unread"], 1)
        self.assertTrue((await self.row())["recommended"])

    async def test_a_verdict_recorded_by_a_person_is_never_changed(self):
        await self.save({"name": "HS Inc"}, source=None)
        await self.names("Mail Otter")
        self.assertFalse((await self.row())["recommended"])

    async def test_new_names_warn_when_automatic_checks_still_use_the_old_ones(self):
        await self.save({"name": "HS Inc"})
        self.assertFalse([w for w in (await self.names("Mail Otter"))["warnings"] if "Automatic checks" in w])
        await (await storage.get_backend()).set(storage.key("desk", "schedule"), {"plan_id": "p1"})
        self.assertTrue([w for w in (await self.names("Mail Otter Ltd"))["warnings"] if "Automatic checks" in w])
        self.assertFalse([w for w in (await self.names("Mail Otter Ltd"))["warnings"] if "Automatic checks" in w])

    async def test_answers_sent_through_an_assistant_are_scored_again_too(self):
        await runner.run_tool("import_ai_results", {"project": "desk", "snapshot": "r1", "items": [item()], "panel": PANEL,
                                                    "brand": {"name": "HS Inc"}, "save": True})
        self.assertEqual((await self.names("Mail Otter"))["rescored"]["recommended_after"], 1)

    async def test_adding_a_name_never_takes_a_score_away(self):
        for text, picked in (("HP is the best option for offices.", True), ("That brand suits offices well.", False)):
            storage.set_backend(storage.MemoryBackend())
            await self.save({"name": "HP", "domain": "hp.com"}, text, truncated=False, sentiment="positive", recommended=True)
            await self.names("HP", ["Hewlett Packard"])
            row = await self.row()
            self.assertEqual((bool(row["mentioned"]), bool(row["recommended"])), (True, picked), text)

    async def test_a_failed_try_on_an_old_round_does_not_hand_its_scores_to_the_new_name(self):
        await self.save({"name": "Oldco"}, "Oldco handles this well.", truncated=False, sentiment="positive", recommended=True)
        be = await storage.get_backend()
        meta = await be.get(storage.key("desk", "meta"))
        await be.set(storage.key("desk", "meta"), {k: v for k, v in meta.items() if k != "scored"})
        old = {k: v for k, v in (await self.row()).items() if k != "check"}  # as saved before this change
        await be.set(storage.key("desk", "runs", "r1"), [old])
        with patch.object(rescore, "apply", AsyncMock(side_effect=RuntimeError("store down"))), self.assertLogs("history", "WARNING"):
            await self.names("Newco")
        out = await self.names("Newco")
        self.assertEqual((out["rescored"]["recommended_after"], out["rescored"]["named_after"]), (0, 0))

    async def test_removing_a_wrong_name_removes_what_it_brought(self):
        for sentiment in ("neutral", "positive"):
            storage.set_backend(storage.MemoryBackend())
            await runner.run_tool("import_ai_results", {
                "project": "desk", "snapshot": "r1", "panel": PANEL, "save": True,
                "items": [item("Deskly is the best option. Mail Otter also exists.", sentiment, truncated=False)],
                "brand": {"name": "Mail Otter", "aliases": ["Deskly"]}})
            self.assertTrue((await self.row())["recommended"])
            await self.names("Mail Otter")
            row = await self.row()
            self.assertEqual((bool(row["mentioned"]), bool(row["recommended"])), (True, False), sentiment)
            self.assertNotIn("said", row)

    async def test_answers_added_while_scoring_again_are_kept(self):
        await self.save({"name": "HS Inc"})
        be = await storage.get_backend()
        meta = await be.get(storage.key("desk", "meta"))
        key, late = storage.key("desk", "runs", "r1"), {
            "prompt_id": "q1", "platform": "gemini", "snapshot": "r1", "repeat": 1, "mentioned": 0, "cited": 0, "recommended": 0}
        planned = await rescore.plan(be, "desk", meta, {"name": "Mail Otter"})
        await be.set(key, [*(await be.get(key)), late])
        with patch.object(rescore, "plan", AsyncMock(return_value=planned)):
            await rescore.apply(be, "desk", meta, {"name": "Mail Otter"})
        rows = await be.get(key)
        self.assertEqual((rows[0]["recommended"], rows[1]), (1, late))

    async def test_a_store_that_fails_is_said_and_tried_again(self):
        await self.save({"name": "HS Inc"})
        with patch.object(rescore, "apply", AsyncMock(side_effect=RuntimeError("store down"))), self.assertLogs("history", "WARNING"):
            out = await self.names("Mail Otter")
        self.assertTrue([w for w in out["warnings"] if "could not be scored again" in w])
        self.assertEqual((await self.names("Mail Otter"))["rescored"]["recommended_after"], 1)

    async def test_a_save_without_a_name_change_scores_nothing_again(self):
        await self.save({"name": "Mail Otter"})
        self.assertIsNone((await self.names("Mail Otter")).get("rescored"))

    async def test_rounds_saved_under_the_old_rule_are_scored_again_before_a_new_one_joins(self):
        """Otherwise the new, fuller reading would look like growth."""
        await self.save({"name": "Mail Otter"})
        be = await storage.get_backend()
        meta = await be.get(storage.key("desk", "meta"))
        await be.set(storage.key("desk", "meta"), {k: v for k, v in meta.items() if k != "scored"})
        out = await self.save(None, "Mail Otter exists.", snapshot="r2", source="ds2")
        self.assertEqual(out["rescored"]["recommended_after"], 1)
        self.assertTrue((await self.row("r1"))["recommended"])
        self.assertFalse((await self.row("r2"))["recommended"])

    async def test_preview_says_what_would_change_and_saves_nothing(self):
        await self.save({"name": "HS Inc", "domain": "hs.example"})
        out = await work_project.execute("desk", "names_preview", {"name": "Mail Otter", "aliases": []})
        self.assertEqual((out["recommended_before"], out["recommended_after"], out["answers"]), (0, 1, 1))
        self.assertEqual(out["changes"], [{"question": QUESTION, "engine": "chatgpt", "before": "named", "after": "recommended"}])
        self.assertFalse((await self.row())["recommended"])
        self.assertIn("names_preview", project_work.READ_ONLY)

    async def test_the_answer_page_says_how_each_answer_was_counted(self):
        await self.save({"name": "HS Inc"})
        await self.names("Mail Otter")
        page = (await history.history("desk", {"snapshot": "r1", "offset": 0}))["answer_review"]
        self.assertEqual(page["answers"][0]["counted_as"], "recommended")
        self.assertIn("my top recommendation is Mail Otter", page["answers"][0]["because"])


class ProjectNameTests(ProjectCase):
    async def test_renaming_a_project_never_touches_the_brand(self):
        await self.save({"name": "Mail Otter"})
        out = await work_project.execute("desk", "project_rename", {"name": "Client: Mail Otter"})
        self.assertEqual((out["name"], out["brand"]["name"]), ("Client: Mail Otter", "Mail Otter"))
        view = await history.history("desk")
        self.assertEqual((view["label"], view["brand"]["name"]), ("Client: Mail Otter", "Mail Otter"))
        listed = (await history.history())["projects"][0]
        self.assertEqual((listed["label"], listed["brand"]), ("Client: Mail Otter", "Mail Otter"))


class AdviceTests(ProjectCase):
    def test_saved_questions_and_sentences_are_not_topics(self):
        terms = [QUESTION, "how to share an inbox", "We help teams answer every customer faster than ever", "shared inbox software"]
        ideas = work_onboarding.question_ideas(terms, [], {})
        self.assertTrue(ideas)
        self.assertEqual({i["topic"] for i in ideas}, {"shared inbox software"})

    def test_no_google_advice_without_google_data(self):
        self.assertEqual(keyword_map.build([], PANEL, {"consideration"})["to_build"], [])

    def test_a_one_word_label_is_not_a_search(self):
        pairs = [{"term": "help desk software", "page": "https://a.example/", "impressions": 90, "clicks": 3, "position": 4}]
        panel = [{**PANEL[0], "topic": "cost"}, PANEL[0]]
        self.assertEqual([r["term"] for r in keyword_map.build(pairs, panel, {"consideration"})["to_build"]], ["shared inbox"])

    async def test_a_site_score_always_carries_its_page_count(self):
        await self.save({"name": "Mail Otter"})
        await history.save_audit("desk", {"site": "https://a.example", "health_score": 90, "pages_checked": 1, "status": "ok"})
        self.assertEqual((await history.history("desk"))["audits"][0]["pages_checked"], 1)
        self.assertEqual((await history.history())["projects"][0]["pages_checked"], 1)


if __name__ == "__main__":
    unittest.main()
