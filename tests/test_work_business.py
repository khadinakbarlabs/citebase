"""business_get and business_save: what a project knows about the business, and who said it (the site or a person)."""
import json
import sys
import unittest
from pathlib import Path
from typing import get_args
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
from business_sites import MAPLE, serve  # noqa: E402
import agent_front  # noqa: E402
import history  # noqa: E402
import project_api  # noqa: E402
import project_work  # noqa: E402
import runner  # noqa: E402
import storage  # noqa: E402
import tools  # noqa: E402
import work_onboarding  # noqa: E402
import work_schedules  # noqa: E402

FIELDS = {"name", "other_names", "summary", "kind", "offers", "audiences", "places", "country", "language", "rivals",
          "profiles", "topics"}
OFFER = {"name": "Wedding cakes", "type": "product", "detail": "", "price": "£180",
         "url": "https://maplelane.example/wedding-cakes", "source": "schema"}
SITE = {"name": "Maple Lane Bakery", "other_names": ["Maple Lane"], "summary": "Bread and cakes baked to order in "
                                                                               "Leeds.", "kind": "local",
        "offers": [OFFER],
        "audiences": [], "places": [{"name": "Leeds", "url": "https://maplelane.example/"}],
        "country": {"code": "gb", "name": "United Kingdom", "why": "The address is there."},
        "language": {"code": "en", "name": "English", "why": "The pages are marked as English."},
        "rivals": [{"name": "Oat & Rye", "url": "https://maplelane.example/", "why": "Named there."}],
        "profiles": [{"kind": "facebook", "url": "https://www.facebook.com/maplelanebakery"}],
        "topics": ["wedding cakes"]}


class Case(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.be = storage.MemoryBackend()
        storage.set_backend(self.be)
        self.addCleanup(storage.set_backend, None)
        self.enterContext(mock.patch("work_auth.require_caller", new_callable=mock.AsyncMock))

    async def create(self, slug="bakery", **brand):
        await runner.run_tool("save_results", {"project": slug, "create_only": True,
                                               "brand": {"name": "Maple Lane Bakery", "domain": "maplelane.example",
                                                         "site": "https://maplelane.example", **brand}})

    async def get(self, slug="bakery"):
        return (await project_work.execute(slug, "business_get", {}))["result"]

    async def save(self, revision, business, source="site", slug="bakery"):
        return (await project_work.execute(slug, "business_save", {"expected_revision": revision, "business": business,
                                                                   "source": source}))["result"]

    async def meta(self, slug="bakery"):
        return await history.load_meta(slug)


class SaveTests(Case):
    async def test_a_project_without_a_reading_says_so(self):
        await self.create()
        self.assertEqual(await self.get(), {"business": None, "revision": 0, "read_on": "", "edited": []})
        with self.assertRaisesRegex(ValueError, "No saved project"):
            await self.get("nobody")

    async def test_the_audit_result_can_be_saved_as_it_is(self):
        with serve("maplelane.example", MAPLE):
            audit = await runner.run_tool("audit_site", {"url": "https://maplelane.example"})
        await self.create()
        out = await self.save(0, audit["business"])
        self.assertEqual((set(out["business"]), out["revision"], out["read_on"], out["edited"]),
                         (FIELDS, 1, history.today(), []))
        self.assertEqual(out["business"]["offers"], audit["business"]["offers"])
        self.assertEqual(await self.get(), out)

    async def test_what_a_person_changed_is_never_overwritten_by_the_site(self):
        await self.create()
        await self.save(0, SITE)
        edited = await self.save(1, {"summary": "Cakes for Leeds weddings.",
                                     "offers": [OFFER, {"name": "Cake tasting"}]}, "person")
        self.assertEqual((edited["revision"], sorted(edited["edited"])), (2, ["offers", "summary"]))
        self.assertEqual([(o["name"], o["source"]) for o in edited["business"]["offers"]], [("Wedding cakes", "schema"),
            ("Cake tasting", "person")])
        again = await self.save(2, {**SITE, "summary": "New words.", "offers": [], "topics": ["celebration cakes"]})
        self.assertEqual((again["business"]["summary"], len(again["business"]["offers"]), again["business"]["topics"]),
                         ("Cakes for Leeds weddings.", 2, ["celebration cakes"]))
        self.assertEqual(sorted(again["edited"]), ["offers", "summary"])

    async def test_the_same_call_twice_saves_once_and_an_old_revision_is_refused(self):
        await self.create()
        first = await self.save(0, SITE)
        self.assertEqual(await self.save(0, SITE), first)
        self.assertEqual((await self.get())["revision"], 1)
        with self.assertRaisesRegex(ValueError, "revision"):
            await self.save(0, {**SITE, "summary": "Other words here."})

    async def test_wrong_fields_are_refused_in_plain_words(self):
        await self.create()
        for bad, words in (({"owner": "x"}, "supported"), ({"name": ""}, "name"), ({"kind": "bank"}, "kind"),
                           ({"offers": [{"name": "x" * 200}]}, "characters"), ({"offers": [OFFER] * 30}, "12"),
                           ({"offers": [{**OFFER, "type": "thing"}]}, "type"), ({"topics": "cakes"}, "list"),
                           ({"country": {"code": "Britain"}}, "country"), ({"summary": 5}, "text"),
                           ({"language": {"code": "../x"}}, "language"),
                           ({"profiles": [{"kind": "x", "url": "javascript:alert(1)"}]}, "https"), ({}, "at least one"),
                           ("text", "object")):
            with self.subTest(bad=str(bad)[:60]), self.assertRaisesRegex(ValueError, words):
                await self.save(0, bad, "person")
        with self.assertRaisesRegex(ValueError, "source"):
            await self.save(0, SITE, "robot")
        self.assertEqual((await self.get())["revision"], 0)

    async def test_text_is_plain_and_page_addresses_stay_on_the_site(self):
        await self.create()
        out = await self.save(0, {"name": "Maple\u202e Lane\nBakery",
                                  "offers": [{**OFFER, "url": "https://evil.example/x"},
                                             {"name": "Rolls", "url": "javascript:alert(1)"}],
                                  "places": ["Leeds"]}, "person")
        self.assertEqual(out["business"]["name"], "Maple Lane Bakery")
        self.assertEqual([o["url"] for o in out["business"]["offers"]], ["", ""])
        self.assertEqual(out["business"]["places"], [{"name": "Leeds", "url": ""}])


class BrandTests(Case):
    async def test_the_ai_check_uses_what_was_saved(self):
        await self.create()
        await self.save(0, SITE)
        meta = await self.meta()
        self.assertEqual((meta["brand"]["name"], meta["brand"]["aliases"], meta["brand"]["domain"]),
                         ("Maple Lane Bakery", ["Maple Lane"], "maplelane.example"))
        self.assertEqual(meta["settings"], {"country": "gb", "language": "en"})
        await self.save(1, {"name": "Maple Lane", "other_names": [], "rivals": [{"name": "Crumb House"}],
                            "country": {"code": "ie"}}, "person")
        meta = await self.meta()
        self.assertEqual((meta["brand"]["name"], meta["brand"]["aliases"], meta["brand"]["competitors"],
                          meta["settings"]["country"]), ("Maple Lane", [], ["Crumb House"], "ie"))
        self.assertEqual((await self.get())["business"]["country"]["name"], "Ireland")
        setup = await work_onboarding.execute("bakery", "onboarding_get", {})
        self.assertEqual([c["name"] for c in setup["competitors"]], ["Crumb House"])

    async def test_reading_the_site_never_picks_competitors(self):
        await self.create(competitors=[])
        first = await self.save(0, SITE)
        self.assertEqual((first["business"]["rivals"], (await self.meta())["brand"].get("competitors") or []), ([], []))
        await self.save(1, {"rivals": [{"name": "Crumb House"}]}, "person")
        await self.save(2, {**SITE, "topics": ["bread rolls"]})
        self.assertEqual((await self.meta())["brand"]["competitors"], ["Crumb House"])

    async def test_a_reading_that_found_little_clears_nothing(self):
        await self.create()
        full = await self.save(0, SITE)
        thin = {field: None if field in ("country", "language") else [] for field in FIELDS}
        out = await self.save(1, {**thin, "name": "Maplelane", "name_source": "address", "summary": "", "kind": ""})
        self.assertEqual(out["business"], full["business"])
        meta = await self.meta()
        self.assertEqual((meta["brand"]["name"], meta["brand"]["aliases"], meta["settings"]),
                         ("Maple Lane Bakery", ["Maple Lane"], {"country": "gb", "language": "en"}))

    async def test_a_name_set_elsewhere_counts_as_a_persons_choice(self):
        await self.create(name="Maple Lane Cakes", competitors=["Rolling Pin"])
        first = await self.save(0, SITE)
        self.assertEqual((first["business"]["name"], [r["name"] for r in first["business"]["rivals"]],
                          sorted(first["edited"])), ("Maple Lane Cakes", ["Rolling Pin"], ["name", "rivals"]))
        await runner.run_tool("save_results", {"project": "bakery", "settings": {"country": "ie"}})
        self.assertEqual((await self.get())["business"]["country"]["code"], "ie")
        again = await self.save(1, SITE)
        self.assertEqual((again["business"]["country"]["code"], (await self.meta())["settings"]["country"]),
                         ("ie", "ie"))

    async def test_a_project_known_only_by_its_address_takes_the_sites_name(self):
        await self.create(name="maplelane.example")
        out = await self.save(0, SITE)
        self.assertEqual((out["business"]["name"], (await self.meta())["brand"]["name"], out["edited"]),
                         ("Maple Lane Bakery", "Maple Lane Bakery", []))

    async def test_a_person_can_clear_the_country(self):
        await self.create()
        await self.save(0, SITE)
        out = await self.save(1, {"country": None}, "person")
        self.assertIsNone(out["business"]["country"])
        self.assertNotIn("country", (await self.meta())["settings"])
        self.assertIsNone((await self.save(2, SITE))["business"]["country"])

    async def test_a_corrected_name_scores_saved_answers_again(self):
        await self.create(name="ML Foods")
        await runner.run_tool("save_results",
                              {"project": "bakery", "panel": [{"prompt_id": "q1", "prompt": "Best bakery in Leeds?",
                                                               "type": "consideration"}]})
        await history.save_results("bakery", [{"snapshot": "r1", "prompt_id": "q1", "platform": "chatgpt", "repeat": 1,
                                               "mentioned": False, "recommended": False, "sentiment": "",
                                               "answer_text": "I'd recommend Maple Lane Bakery.",
                                               "source_dataset_id": "ds1"}], source_ids=["ds1"])
        await self.save(0, {"name": "Maple Lane Bakery"}, "person")
        rows = await self.be.get(storage.key("bakery", "runs", "r1"))
        self.assertTrue(rows[0]["recommended"])

    async def test_a_save_cut_off_before_the_brand_changed_is_finished_by_sending_it_again(self):
        await self.create()
        with mock.patch.object(history, "_save_results", side_effect=OSError("cut")), self.assertRaises(OSError):
            await self.save(0, {"name": "Maple Lane"}, "person")
        out = await self.save(0, {"name": "Maple Lane"}, "person")
        self.assertEqual((out["revision"], out["business"]["name"], (await self.meta())["brand"]["name"]),
                         (1, "Maple Lane", "Maple Lane"))


class LifeTests(Case):
    async def test_a_new_save_after_one_that_was_cut_off_keeps_both(self):
        await self.create()
        with mock.patch.object(history, "_save_results", side_effect=RuntimeError("cut off")):
            with self.assertRaises(RuntimeError):
                await self.save(0, {"name": "Maple Lane Cakes", "country": {"code": "ie"}}, "person")
        waiting = await self.get()
        self.assertEqual((waiting["business"]["name"], waiting["business"]["country"]["code"]), ("Maple Lane Cakes", "ie"))
        out = await self.save(1, {"summary": "Cakes for Leeds weddings."}, "person")
        meta = await self.meta()
        self.assertEqual((out["business"]["name"], out["business"]["country"]["code"], out["business"]["summary"]),
                         ("Maple Lane Cakes", "ie", "Cakes for Leeds weddings."))
        self.assertEqual((meta["brand"]["name"], meta["settings"]["country"]), ("Maple Lane Cakes", "ie"))

    async def test_an_old_value_set_again_in_the_settings_is_kept(self):
        await self.create()
        await runner.run_tool("save_results", {"project": "bakery", "settings": {"country": "gb"}})
        await self.save(0, {"country": {"code": "ie"}}, "person")
        await runner.run_tool("save_results", {"project": "bakery", "settings": {"country": "gb"}})
        self.assertEqual((await self.get())["business"]["country"]["code"], "gb")
        await self.save(1, {"summary": "Cakes for Leeds weddings."}, "person")
        self.assertEqual((await self.meta())["settings"]["country"], "gb")

    async def test_rename_export_and_delete_cover_the_record(self):
        await self.create()
        await self.create("bakery-two")
        await self.save(0, SITE)
        await self.save(0, {**SITE, "summary": "The other bakery's words."}, slug="bakery-two")
        await project_work.execute("bakery", "project_rename", {"name": "Our bakery"})
        self.assertEqual((await self.get())["business"]["summary"], SITE["summary"])
        records = (await project_work.execute("bakery", "project_export", {}))["result"]["records"]
        self.assertEqual(records["business"]["business"]["offers"], [OFFER])
        with mock.patch.object(work_schedules, "stop_for_delete", mock.AsyncMock(return_value=(0, 0, []))):
            await project_work.execute("bakery", "project_delete", {"confirm": "bakery"})
        self.assertNotIn("Wedding cakes", json.dumps([v for k, v in (await self.be.private_store()).data.items()
                                                      if k.startswith("p.bakery.")], default=str))
        self.assertEqual((await self.get("bakery-two"))["business"]["summary"], "The other bakery's words.")
        await self.create()
        self.assertEqual((await self.get())["revision"], 0, "a new project with the same name starts fresh")
        self.assertEqual((await self.save(0, SITE))["revision"], 1)

    async def test_the_operations_are_reachable_everywhere(self):
        self.assertTrue({"business_get", "business_save"} <= set(get_args(project_work.Operation)))
        self.assertIn("business_get", project_work.READ_ONLY)
        self.assertNotIn("business_save", project_work.READ_ONLY)
        self.assertEqual([agent_front.stage_of(op) for op in ("business_get", "business_save")],
                         ["project_setup", "project_setup"])
        self.assertTrue({("GET", "business", "business_get", None), ("PATCH", "business", "business_save",
                                                                     None)} <= set(project_api.ROUTES))
        api = json.loads((Path(__file__).resolve().parents[1] / ".actor/web_server_openapi.json").read_text())["paths"]["/v1/projects/{project}/business"]
        self.assertTrue(api["get"]["security"] and api["patch"]["security"])


class NewProjectTests(Case):
    async def test_one_call_creates_the_project_with_questions_and_the_site_check(self):
        with serve("maplelane.example", MAPLE):
            audit = await runner.run_tool("audit_site", {"url": "https://maplelane.example"})
        panel = [{"prompt_id": "q1", "prompt": "Who bakes the best wedding cakes in Leeds?", "type": "consideration",
                  "topic": "wedding cakes"}]
        args = {"project": "bakery", "create_only": True, "brand": {"name": "Maple Lane Bakery",
                                                                    "domain": "maplelane.example",
                                                                    "site": audit["site"], "aliases": [],
                                                                    "competitors": []},
                "settings": {"country": "gb", "language": "en"}, "panel": panel, "audit": audit}
        out = await runner.run_tool("save_results", args)
        self.assertTrue(out["created"])
        self.assertEqual((out["panel_prompts"], out["audit_saved"]["saved_on"]), (1, history.today()))
        stored = await self.be.get(storage.key("bakery", "audit", history.today()))
        self.assertNotIn("business", stored)
        self.assertNotIn("Wedding cakes", json.dumps(stored))
        self.assertEqual(stored["problems"][0]["how_to_fix"], audit["problems"][0]["how_to_fix"])
        self.assertEqual((await self.save(0, audit["business"]))["revision"], 1)
        with self.assertRaisesRegex(ValueError, "already exists"):
            await runner.run_tool("save_results", args)

    async def test_a_new_project_still_takes_no_results_or_logs(self):
        for extra in ({"todo": [{"step": "x"}]}, {"experiments": [{"action": "x"}]}, {"server_log": "x"},
                      {"append": True}):
            with self.assertRaisesRegex(ValueError, "Create a new project"):
                await runner.run_tool("save_results", {"project": "bakery", "create_only": True, "brand": {"name": "M"},
                                                       **extra})
        self.assertEqual(self.be.data, {})

    async def test_an_unreadable_check_creates_nothing(self):
        bad = {"site": "https://x.example", "status": "unreadable", "health_score": None, "problems": [],
               "business": None}
        with self.assertRaisesRegex(ValueError, "could not read"):
            await runner.run_tool("save_results", {"project": "bakery", "create_only": True, "brand": {"name": "M"},
                                                   "audit": bad})
        self.assertEqual(self.be.data, {})

    async def test_a_check_saved_by_name_does_not_keep_the_business_in_the_dated_record(self):
        with serve("maplelane.example", MAPLE):
            out = await runner.run_tool("audit_site", {"url": "https://maplelane.example", "project": "bakery"})
        self.assertEqual(out["business"]["name"], "Maple Lane Bakery")
        self.assertNotIn("business", await self.be.get(storage.key("bakery", "audit", history.today())))


if __name__ == "__main__":
    unittest.main()
