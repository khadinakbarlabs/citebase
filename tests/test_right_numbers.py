"""Release 1 of the fix plan: every number means what it says, also when a tool is missing, rivals are many, the answer
is not in English or the buyers are in another country."""
import asyncio
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "connector"), str(ROOT / "scripts"), str(ROOT / "tests")]
import history as hist
import importer
import rescore
import runner
import storage as stg
import tools
import wording
import wording_languages as wl

BRAND = {"name": "Northpine", "domain": "northpine.example", "site": "https://northpine.example/"}
PANEL = [{"prompt_id": f"p{n}", "prompt": f"Which shop sells good boots number {n}?", "type": "awareness", "topic": "boots"}
         for n in range(1, 5)]


def run(coro):
    return asyncio.run(coro)


def rows(label, engine, recommended=(), *, named=None, rivals="", **extra):
    named = recommended if named is None else named
    return [{"snapshot": label, "prompt_id": p["prompt_id"], "platform": engine, "repeat": 1,
             "recommended": p["prompt_id"] in recommended, "mentioned": p["prompt_id"] in {*named, *recommended},
             "competitors": rivals, **extra} for p in PANEL]


class Saved(unittest.TestCase):
    def setUp(self):
        stg.set_backend(stg.MemoryBackend())

    def tearDown(self):
        stg.set_backend(None)

    def save(self, *rounds, brand=BRAND):
        for n, runs in enumerate(rounds):
            run(hist.save_results("north", runs, PANEL if not n else None, brand=brand if not n else None))
        return run(hist.history("north"))


class LikeForLikeTests(Saved):
    def test_a_missing_tool_is_left_out_of_the_change(self):
        """Gemini recommended the brand in every answer and then failed. Nothing got worse at the other tool."""
        h = self.save(rows("baseline", "chatgpt", {"p1"}) + rows("baseline", "gemini", {"p1", "p2", "p3", "p4"}),
                      rows("2026-12-20", "chatgpt", {"p1"}))
        last = h["snapshots"][-1]
        self.assertLess(last["recommendation_share"], h["snapshots"][0]["recommendation_share"])
        since = last["since_last"]
        self.assertEqual((since["previous"], since["engines"], since["engines_gone"], since["engines_new"]),
                         ("baseline", ["chatgpt"], ["gemini"], []))
        self.assertEqual((since["before"], since["now"], since["change"]), (0.25, 0.25, 0))
        self.assertEqual(since["by_engine"], {"chatgpt": 0})
        q = {x["prompt_id"]: x for x in h["questions"]}
        self.assertEqual(q["p2"]["before"], {"answers": 1, "recommended": 0, "now_answers": 1, "now_recommended": 0})
        self.assertEqual(h["rivals"]["brands"][0]["before"], h["rivals"]["brands"][0]["now"])

    def test_an_added_tool_is_not_a_win(self):
        h = self.save(rows("baseline", "chatgpt"), rows("later", "chatgpt") + rows("later", "claude", {"p1", "p2"}))
        since = h["snapshots"][-1]["since_last"]
        self.assertEqual((since["change"], since["engines_new"]), (0, ["claude"]))
        self.assertEqual(since["mentioned"], {"before": 0, "now": 0, "clear": False})

    def test_nothing_shared_gives_no_change(self):
        since = self.save(rows("baseline", "chatgpt", {"p1"}), rows("later", "claude", {"p1"}))["snapshots"][-1]["since_last"]
        self.assertIsNone(since["change"])
        self.assertIsNone(since["mentioned"])

    def test_a_check_counted_the_old_way_is_not_compared(self):
        h = self.save(rows("baseline", "chatgpt", {"p1"}, metric_version=1), rows("later", "chatgpt"))
        self.assertIsNone(h["snapshots"][-1]["since_last"])
        self.assertIsNone(h["engine_report"]["engines"][0]["change_since_last_round"])
        self.assertTrue(all(q["before"] is None for q in h["questions"]))

    def test_the_first_check_has_nothing_to_compare_with(self):
        self.assertIsNone(self.save(rows("baseline", "chatgpt"))["snapshots"][0]["since_last"])


class RivalPlaceTests(Saved):
    RIVALS = ";".join(f"Rival {n:02d}" for n in range(1, 17))

    def test_sixteen_rivals_ahead_make_you_seventeenth(self):
        board = self.save(rows("baseline", "chatgpt", {"p1"}, rivals=self.RIVALS))["rivals"]
        self.assertEqual((board["place"]["rank"], board["place"]["of"]), (17, 17))
        self.assertEqual(len(board["brands"]), 17)  # every rival with its number, and you
        you = board["brands"][-1]
        self.assertTrue(you["you"])
        self.assertEqual(you["rank"], 17)
        self.assertEqual([b["rank"] for b in board["brands"][:16]], list(range(1, 17)))

    def test_place_moves_only_on_what_both_checks_have(self):
        board = self.save(rows("baseline", "chatgpt", {"p1", "p2"}) + rows("baseline", "gemini", rivals="Rival 01"),
                          rows("later", "chatgpt", {"p1", "p2"}))["rivals"]
        self.assertEqual((board["place"]["before"], board["place"]["now"]), (1, 1))

    def test_your_other_names_are_never_a_rival(self):
        board = self.save(rows("baseline", "chatgpt", {"p1"}, rivals="North Pine;Rival 01"),
                          brand={**BRAND, "aliases": ["North-Pine"]})["rivals"]
        self.assertEqual({b["name"] for b in board["brands"]}, {"Northpine", "Rival 01"})


PICKS = {
    "de": ("Für Wanderschuhe gibt es viele Läden, und die Auswahl ist groß.\nMeine Empfehlung ist Northpine.\n"
           "Dort findest du auch Schuhe für den Winter."),
    "es": ("Hay muchas tiendas para comprar botas, pero no todas son iguales.\nLa mejor opción es Northpine.\n"
           "También tiene botas para el invierno."),
    "fr": ("Il y a des boutiques pour les bottes dans toute la ville.\nJe vous recommande Northpine.\n"
           "Vous y trouverez aussi des bottes pour les enfants."),
    "ar": "هناك العديد من المتاجر لشراء الأحذية.\nأفضل خيار هو Northpine\nلديهم أيضا أحذية للشتاء.",
}
NOT_PICKS = {
    "de": ("Für Wanderschuhe gibt es viele Läden, und die Auswahl ist groß.\nIch würde Northpine nicht empfehlen.",
           "Es gibt viele Läden für Schuhe, und das ist gut.\nMeine Empfehlung ist Bergwerk.\nNorthpine ist auch ein Laden."),
    "es": ("Hay muchas tiendas para comprar botas y son buenas.\nLa mejor opción es Northpine, pero no para el invierno.",),
    "fr": ("Il y a des boutiques pour les bottes dans la ville.\nJe ne vous recommande pas Northpine.",),
    "ar": ("هناك العديد من المتاجر.\nلا أنصح ب Northpine لأنه مغلق",),
}
ENGLISH = "There are many shops for boots and most of them are good. Northpine is one of the shops in the city."


# Plain picks that the next sentence takes back, or that only ask.
TAKEN_BACK = (
    "Ich empfehle Northpine. Bravo ist jedoch die bessere Wahl.", "Ich empfehle Northpine. Allerdings gibt es den Laden bald nicht mehr.",
    "Recomiendo Northpine. Sin embargo, Bravo es mejor.", "Je recommande Northpine. Je vous recommande plutôt Bravo.",
    "أنا أوصي بـ Northpine. لكن Bravo أفضل.", "Die beste Wahl ist Northpine?", "¿La mejor herramienta es Northpine?",
    "Recomiendo Northpine para probar. Para equipos, mi recomendación es Bravo.",
    "Ich empfehle Northpine.\nUpdate: Der Laden wurde geschlossen.", "Je recommande Northpine. Le service est arrêté.",
    "Le meilleur choix est Northpine ?", "Eu recomendo Bravo, Northpine também existe.")
# The best one for little money, the known one or the second one: the English rules do not count these either.
LESSER_PICKS = (
    "Die beste günstige Option ist Northpine.", "Die beste kostenlose Option ist Northpine.",
    "Die beste Wahl für Sparfüchse ist Northpine.", "La mejor opción gratuita es Northpine.",
    "La mejor opción para un presupuesto pequeño es Northpine.", "Le meilleur choix pour un petit budget est Northpine.",
    "La meilleure option gratuite est Northpine.", "أفضل خيار مجاني هو Northpine")
# English answers with a word or two that also exist in another language.
ENGLISH_WITH_PLACES = (
    "Best plumbers, Los Angeles: Northpine, Bravo, Cole.", "Top Des Moines roofers: Bravo, Northpine.",
    "Die cutters: Northpine, Bravo.", "Los Angeles plumbers: Bravo. Los Angeles roofers: Northpine.")
SHORT_PICKS = ("Ich empfehle Northpine.", "Recomiendo Northpine.", "Je vous recommande Northpine.",
               "La mejor opción es Northpine.", "Le meilleur choix est Northpine.", "Die beste Wahl ist Northpine.", "أنا أوصي بـ Northpine.")


class OtherLanguageTests(Saved):
    def test_a_pick_taken_back_or_asked_is_never_a_yes(self):
        for text in TAKEN_BACK:
            said = wording.read(text, BRAND)
            self.assertEqual((said["named"], said["recommended"], said["judged"]), (True, False, False), text)

    def test_a_pick_for_little_money_is_never_a_yes(self):
        for text in LESSER_PICKS:
            said = wording.read(text, BRAND)
            self.assertEqual((said["named"], said["recommended"], said["judged"]), (True, False, False), text)
        self.assertTrue(wording.read("Ich empfehle Northpine. Der Preis ist transparent.", BRAND)["recommended"])

    def test_a_place_name_does_not_make_an_answer_foreign(self):
        for text in ENGLISH_WITH_PLACES:
            said = wording.read(text, BRAND)
            self.assertEqual((said["named"], said["recommended"], said["judged"]), (True, False, True), text)

    def test_a_short_answer_is_read_in_its_own_language(self):
        for text in SHORT_PICKS:
            self.assertTrue(wording.read(text, BRAND)["recommended"], text)
        for text in ("1. Northpine\n2. Bravo", "Top pick: Bravo, then Northpine."):
            self.assertTrue(wording.read(text, BRAND)["judged"], text)

    def test_the_change_leaves_out_answers_nobody_judged(self):
        """ChatGPT moved to an answer nobody can judge. Gemini said the same as before, so nothing moved."""
        unread = [{**r, "mentioned": 1, "unjudged": 1} for r in rows("later", "chatgpt")]
        h = self.save(rows("baseline", "chatgpt", {"p1", "p2", "p3", "p4"}) + rows("baseline", "gemini"), unread + rows("later", "gemini"))
        since = h["snapshots"][-1]["since_last"]
        self.assertEqual((since["before"], since["now"], since["change"], since["by_engine"]), (0, 0, 0, {"gemini": 0}))

    def test_each_language_is_recognised(self):
        for name, text in {**PICKS, "en": ENGLISH, "pl": "Jest wiele sklepów, które są dobre dla ciebie, oraz Northpine, jak również inne.",
                           "other": "北松是一家很好的靴子商店，在城市里有很多选择。"}.items():
            self.assertEqual(wl.language(text), name, text[:40])
        self.assertEqual(wl.language("Northpine"), "en")  # too short to tell

    def test_a_clear_pick_counts(self):
        for name, text in PICKS.items():
            said = wording.read(text, BRAND)
            self.assertTrue(said["recommended"], name)
            self.assertIn("Northpine", said["quote"])

    def test_a_no_or_another_pick_is_not_judged_and_never_a_yes(self):
        for name, texts in NOT_PICKS.items():
            for text in texts:
                said = wording.read(text, BRAND)
                self.assertEqual((said["named"], said["recommended"], said["judged"]), (True, False, False), text)

    def test_english_is_still_judged(self):
        self.assertEqual(wording.read(ENGLISH, BRAND), {"named": True, "recommended": False, "quote": "", "judged": True})

    def test_the_check_own_verdict_settles_it(self):
        text, names = NOT_PICKS["de"][1], list(wording.names(BRAND))
        for sentiment, unjudged in (("", True), ("neutral", True), ("negative", False), ("mixed", False)):
            check = {"mentioned": True, "recommended": False, "sentiment": sentiment}
            self.assertEqual(wording.verdict(check, names, text, False, BRAND)["unjudged"], unjudged, sentiment)
        recommended = wording.verdict({"mentioned": True, "recommended": True, "sentiment": "positive"}, names, text, False, BRAND)
        self.assertFalse(recommended["unjudged"])

    def imported(self, texts):
        items = [{"platform": "chatgpt", "query": p["prompt"], "brand_mentioned": True, "sentiment": "neutral",
                  "ai_response_summary": text, "is_cited_as_source": False} for p, text in zip(PANEL, texts)]
        return run(runner.import_results("north", items, "baseline", save=True, panel=PANEL, brand=BRAND))

    def test_an_unread_answer_is_left_out_of_the_share(self):
        out = self.imported([PICKS["de"], NOT_PICKS["de"][1], NOT_PICKS["de"][1]])
        self.assertTrue(any("could not be judged" in n for n in out["notes"]))
        h = run(hist.history("north"))
        snap = h["snapshots"][-1]
        self.assertEqual((snap["judged"], snap["unjudged"], snap["recommendation_share"]), (1, 2, 1.0))
        cell = {q["prompt_id"]: q for q in h["questions"]}["p2"]
        self.assertEqual((cell["unjudged"], cell["engines"]["chatgpt"]["unjudged"]), (1, 1))

    def test_when_nothing_could_be_judged_there_is_no_share(self):
        self.imported([NOT_PICKS["de"][1]] * 3)
        data = run(hist.load_project("north"))
        snap = hist.snapshot_trend(data)[-1]
        self.assertEqual((snap["judged"], snap["unjudged"]), (0, 3))
        self.assertEqual([snap[f] for f in ("recommendation_share", "rs_low", "rs_high")], [None] * 3)
        self.assertIn("No answer could be judged", hist.measure_loaded(data)["headline"])
        import report
        self.assertIn("Not judged", report.ai_part("Northpine", [snap], None, []))
        h = run(hist.history("north"))
        self.assertIn("not judged", h["markdown"])
        self.assertNotIn("0.0%", h["markdown"])
        card = h["engine_report"]["engines"][0]
        self.assertEqual((card["recommendation_share"], card["judged"], card["unjudged"]), (None, 0, 3))
        measured = hist.measure_loaded(data)
        self.assertFalse([w for w in measured["warnings"] if "Nothing was recommended" in w])
        self.assertFalse([s for s in tools.next_steps(None, measured)["steps"] if "AI recommends you in" in s["why"]])
        import work_insights
        found = work_insights._opportunities({**data, "audits": []}, None, {})
        self.assertFalse([f for f in found if "0 recommendations" in str(f)], found)
        self.assertNotIn("0 of 1", report.questions_part({"round": "baseline", "questions": h["questions"]}))

    def test_the_words_shown_for_a_row(self):
        self.assertEqual(wording.counted_as({"mentioned": 1, "unjudged": 1}), "not judged")
        self.assertEqual(wording.counted_as({"mentioned": 1, "recommended": 1}), "recommended")
        self.assertEqual(wording.counted_as({"mentioned": 1}), "named")


class RecountTests(Saved):
    """Answers saved before this release are counted again with the new rules, once, at no cost."""
    SHARED = {"name": "Leadlark", "domain": "apify.com", "site": "https://apify.com/maker/leadlark"}

    def old_round(self, text="Apify is the best option for this. It has many tools."):
        runs = [{"snapshot": "baseline", "prompt_id": p["prompt_id"], "platform": "chatgpt", "repeat": 1, "mentioned": True,
                 "recommended": True, "cited": True, "cited_urls": ["https://apify.com/other/tool"], "answer_text": text}
                for p in PANEL]
        run(hist.save_results("north", runs, PANEL, brand=self.SHARED))
        be = run(stg.get_backend())
        key = stg.key("north", "runs", "baseline")
        said = {"mentioned": 1, "recommended": 1, "sentiment": "positive"}
        old = [{**r, **said, "cited": 1, "check": {**said, "names": ["apify", "apify.com", "leadlark"]}}
               for r in run(be.get(key))]
        run(be.set(key, old))
        meta = run(be.get(stg.key("north", "meta")))
        run(be.set(stg.key("north", "meta"), {**meta, "scored": {"rule": 1, "names": ["apify", "apify.com", "leadlark"]}}))

    def test_a_page_on_a_shared_site_loses_the_sites_score(self):
        self.old_round()
        before = run(hist.history("north"))
        self.assertTrue(before["recount_due"])
        self.assertEqual(before["snapshots"][-1]["recommendation_share"], 1.0)
        run(hist.save_results("north", [], brand={"name": "Leadlark"}))
        after = run(hist.history("north"))
        self.assertFalse(after["recount_due"])
        snap = after["snapshots"][-1]
        self.assertEqual((snap["recommendation_share"], snap["mentioned_rate"], snap["cited_rate"]), (0, 0, 0))

    def test_what_the_check_said_about_the_real_name_stays(self):
        self.old_round("Leadlark is the best option for this. You find it on Apify.")
        run(hist.save_results("north", [], brand={"name": "Leadlark"}))
        snap = run(hist.history("north"))["snapshots"][-1]
        self.assertEqual((snap["recommendation_share"], snap["mentioned_rate"], snap["cited_rate"]), (1, 1, 0))

    def test_a_new_project_is_not_due(self):
        self.assertFalse(self.save(rows("baseline", "chatgpt"))["recount_due"])


class CountryTests(Saved):
    def quote(self, settings):
        run(hist.save_results("north", [], PANEL, brand=BRAND, settings=settings))
        return run(runner.quote(None, "ai_check_pilot", "north", ["chatgpt", "google-aio"]))

    def test_every_tool_is_asked_from_the_buyers_country(self):
        q = self.quote({"country": "de", "language": "de"})
        assistants, google = (r["input"] for r in q["ready_runs"])
        self.assertEqual((assistants["country"], google["countryCode"], google["languageCode"]), ("DE", "de", "de"))
        self.assertEqual(q["asked_from"], {"country": "de", "language": "de", "chosen": True, "assistants": "de"})

    def test_a_country_the_assistants_cannot_use_is_said(self):
        q = self.quote({"country": "pk"})
        self.assertNotIn("country", q["ready_runs"][0]["input"])
        self.assertEqual(q["asked_from"]["assistants"], "us")
        self.assertTrue(any("cannot be asked from 'PK'" in w for w in q["warnings"]))

    def test_no_country_is_not_passed_off_as_a_choice(self):
        self.assertFalse(self.quote(None)["asked_from"]["chosen"])

    def test_the_uk_spelling_works(self):
        self.assertEqual(tools.assistants_country({"country": "uk"}), "gb")

    def test_a_schedule_approved_before_keeps_running_as_approved(self):
        settings = {"country": "gb"}
        context = tools.search_context(settings)
        old = tools._ai_check_plan(PANEL, BRAND, ["chatgpt"], [], 1, "monthly", context, send_country=False)
        new = tools._ai_check_plan(PANEL, BRAND, ["chatgpt"], [], 1, "monthly", context)
        si = runner.scheduled_import
        for plan, country in ((old, None), (new, "GB")):
            managed = {"engines": ["chatgpt"], "repeats": 1, "settings_fingerprint": si.fingerprint(context),
                       "caps": [a["suggested_max_cost_usd"] for a in plan["runs"]]}
            config = {"input_fingerprints": [si.fingerprint([a["actor"], a["input"]]) for a in plan["runs"]]}
            data = {"panel": PANEL, "meta": {"brand": BRAND, "settings": settings}}
            checks = runner.managed_schedule_checks(managed, config, data)
            self.assertEqual(checks[0]["input"].get("country"), country)


if __name__ == "__main__":
    unittest.main()
