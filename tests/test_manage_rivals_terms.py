"""Managing competitors and search terms from the dashboard, outside the guided setup."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "connector"))
import history
import storage
import work_onboarding as onboarding


def names(state, field="name", key="competitors"):
    return [row[field] for row in state[key] if row.get("selected")]


class ChooseRulesTests(unittest.TestCase):
    def state(self, **extra):
        return {"stage": "research", "website": "https://shop.example", "questions": [], "terms": [], "competitors": [
            {"name": "Acme", "selected": True, "source": "user", "domain": "acme.com", "domain_confirmed": True},
            {"name": "Bolt", "selected": False, "source": "website", "domain": ""}], **extra}

    def save(self, state=None, **data):
        return onboarding.choose(state or self.state(), {"revision": 1, "step": "competitors", **data}, [])

    def test_rename_keeps_the_website_source_and_tracking_choice(self):
        rows = self.save(rename={"acme": "Acme Ltd"}, competitors=["Acme Ltd"])["competitors"]
        self.assertEqual(rows[0], {"name": "Acme Ltd", "selected": True, "source": "user", "domain": "acme.com",
                                   "domain_confirmed": True})
        self.assertEqual([r["name"] for r in rows], ["Acme Ltd", "Bolt"])
        # A rename by itself keeps every choice as it was.
        self.assertEqual([(r["name"], r["selected"]) for r in self.save(rename={"Bolt": "Bolt Co"})["competitors"]],
                         [("Acme", True), ("Bolt Co", False)])

    def test_rename_is_refused_for_an_unknown_empty_long_or_taken_name(self):
        for bad in ({}, {"Nobody": "New"}, {"Acme": ""}, {"Acme": "   "}, {"Acme": "x" * 161}, {"Acme": 7},
                    {"Acme": "bolt"}, ["Acme"], {str(i): "x" for i in range(21)}):
            with self.assertRaises(ValueError, msg=bad):
                self.save(rename=bad)
        with self.assertRaises(ValueError):
            onboarding.choose(self.state(terms=[{"term": "boots", "selected": True}]),
                              {"revision": 1, "step": "terms", "rename": {"boots": "shoes"}}, [])

    def test_remove_drops_the_row_and_never_brings_it_back_as_a_choice(self):
        saved = self.save(remove=["ACME"], competitors=["Acme", "Bolt"])
        self.assertEqual([(r["name"], r["selected"]) for r in saved["competitors"]], [("Bolt", True)])
        self.assertEqual(self.save(remove=["Bolt"])["competitors"], self.state()["competitors"][:1])
        for bad in ([], ["Nobody"], "Acme", [7], ["Acme"] * 21):
            with self.assertRaises(ValueError, msg=bad):
                self.save(remove=bad)

    def test_a_website_can_be_set_for_a_paused_rival_and_cleared(self):
        rows = self.save(competitor_domains={"Bolt": "www.bolt.io", "Acme": ""})["competitors"]
        self.assertEqual([(r["name"], r["domain"], r["domain_confirmed"], r["selected"]) for r in rows],
                         [("Acme", "", True, True), ("Bolt", "bolt.io", True, False)])
        # A cleared website stays cleared when suggestions are refreshed.
        fresh = onboarding.preserve_choices(rows, [{"name": "Acme", "domain": "guess.com", "selected": True}], "name")
        self.assertEqual(fresh[0]["domain"], "")
        with self.assertRaises(ValueError):
            self.save(competitor_domains={"Nobody": "nobody.com"})

    def test_managing_terms_keeps_the_guided_step_and_the_questions(self):
        questions = [{"prompt_id": "a", "prompt": "Which boots last longest?", "type": "consideration", "topic": "boots"}]
        for stage in ("competitors", "terms", "research"):
            state = self.state(stage=stage, questions=questions, terms=[{"term": "boots", "selected": True, "source": "user"},
                                                                         {"term": "laces", "selected": True, "source": "website"}])
            saved = onboarding.choose(state, {"revision": 1, "step": "terms", "manage": True, "terms": ["boots", "wellies"],
                                              "remove": ["laces"]}, [])
            self.assertEqual((saved["stage"], saved["terms_confirmed"]), (stage, True))
            self.assertEqual([(r["term"], r["selected"]) for r in saved["terms"]], [("boots", True), ("wellies", True)])
            self.assertEqual(saved["questions"], questions)
            self.assertNotIn("tracking_note", saved)

    def test_managing_terms_has_the_same_guards_as_the_guided_step(self):
        state = self.state(stage="competitors", terms=[{"term": "boots", "selected": True}])
        for bad in ({"terms": []}, {"terms": ["x"] * 21}, {"remove": ["boots"]}, {"manage": "yes", "terms": ["boots"]},
                    {"terms": ["boots"], "competitor_domains": {}}):
            with self.assertRaises(ValueError, msg=bad):
                onboarding.choose(state, {"revision": 1, "step": "terms", "manage": True, **bad}, [])
        # Without manage the guided order still holds, and manage is only for terms.
        for bad in ({"step": "terms", "terms": ["boots"]}, {"step": "competitors", "manage": True, "competitors": []}):
            with self.assertRaises(ValueError, msg=bad):
                onboarding.choose(state, {"revision": 1, **bad}, [])
        with self.assertRaises(ValueError):
            onboarding.choose({**state, "stage": "website"}, {"revision": 1, "step": "terms", "manage": True, "terms": ["boots"]}, [])


class SavedProjectTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.backend = storage.MemoryBackend()
        storage.set_backend(self.backend)
        self.addCleanup(storage.set_backend, None)
        await self.backend.set(storage.key("shop", "meta"), {"snapshots": {}, "brand": {
            "name": "Shop", "domain": "shop.example", "site": "https://shop.example/", "competitors": ["Acme"]}})

    async def save(self, **data):
        state = await onboarding.execute("shop", "onboarding_get", {})
        return await onboarding.execute("shop", "onboarding_save", {"revision": state["revision"], **data})

    async def brand(self):
        return (await history.load_meta("shop"))["brand"]["competitors"]

    async def test_add_rename_and_remove_reach_the_project_and_load_back(self):
        await self.save(step="competitors", competitors=["Acme", "Bolt"], competitor_domains={"Bolt": "bolt.io"})
        self.assertEqual(await self.brand(), ["Acme", "Bolt"])
        await self.save(step="competitors", rename={"Bolt": "Bolt Bakes"}, competitors=["Acme", "Bolt Bakes"])
        self.assertEqual(await self.brand(), ["Acme", "Bolt Bakes"])
        state = await self.save(step="competitors", remove=["Acme"])
        self.assertEqual(await self.brand(), ["Bolt Bakes"])
        # What a reload reads: the same list, with the renamed rival's website kept.
        loaded = await onboarding.execute("shop", "onboarding_get", {})
        self.assertEqual(loaded, state)
        self.assertEqual([(r["name"], r["domain"], r["selected"]) for r in loaded["competitors"]], [("Bolt Bakes", "bolt.io", True)])
        # Pausing keeps the row and takes the name out of the AI check.
        paused = await self.save(step="competitors", competitors=[])
        self.assertEqual(([r["name"] for r in paused["competitors"]], await self.brand()), (["Bolt Bakes"], []))

    async def test_a_repeated_save_after_a_lost_reply_gives_the_same_list(self):
        data = {"revision": 0, "step": "competitors", "rename": {"Acme": "Acme Ltd"}, "remove": ["Acme Ltd"]}
        first = await onboarding.execute("shop", "onboarding_save", data)
        self.assertEqual(await onboarding.execute("shop", "onboarding_save", data), first)
        self.assertEqual((first["competitors"], await self.brand()), ([], []))

    async def test_a_list_saved_with_the_brand_later_shows_in_setup(self):
        await self.save(step="competitors", competitors=["Acme", "Bolt"])
        # An assistant (or an older screen) saves the brand's competitors directly.
        await history.save_results("shop", [], brand={"competitors": ["Bolt", "Crumb"]})
        self.assertEqual(await self.brand(), ["Bolt", "Crumb"])
        loaded = await onboarding.execute("shop", "onboarding_get", {})
        self.assertEqual([(r["name"], r["selected"]) for r in loaded["competitors"]], [("Acme", False), ("Bolt", True), ("Crumb", True)])
        # The next setup save builds on that list and is the current one again.
        await self.save(step="competitors", competitors=["Bolt", "Crumb", "Dough"], remove=["Acme"])
        self.assertEqual(await self.brand(), ["Bolt", "Crumb", "Dough"])
        self.assertEqual(names(await onboarding.execute("shop", "onboarding_get", {})), ["Bolt", "Crumb", "Dough"])

    async def test_terms_are_managed_before_the_guided_setup_is_finished(self):
        state = await self.save(step="terms", manage=True, terms=["work boots", "wellies"])
        self.assertEqual((state["stage"], names(state, "term", "terms")), ("competitors", ["work boots", "wellies"]))
        self.assertIsNone(await self.backend.get(storage.key("shop", "panel")))
        self.assertEqual(state["questions"], [])
        # The guided setup carries on from where it was, with those terms ticked.
        await self.save(step="competitors", competitors=["Acme"])
        done = await self.save(step="terms", terms=["work boots", "wellies"])
        self.assertEqual((done["stage"], [q["topic"] for q in done["questions"]]), ("research", ["work boots", "wellies"]))

    async def test_changing_terms_never_changes_the_tracked_questions(self):
        added = await onboarding.execute("shop", "questions_update", {"revision": 0, "add": ["Where can I buy work boots?"]})
        tracked = added["questions"]
        key = storage.key("shop", "panel")
        self.assertEqual(await self.backend.get(key), tracked)
        # From the dashboard, at every guided step, and through the guided terms step itself.
        await self.save(step="terms", manage=True, terms=["boots"])
        await self.save(step="competitors", competitors=[])
        await self.save(step="terms", manage=True, terms=["boots", "wellies"])
        await self.save(step="terms", terms=["sandals"])
        last = await self.save(step="terms", manage=True, terms=["clogs"], remove=["boots"])
        self.assertEqual(names(last, "term", "terms"), ["clogs"])
        self.assertEqual(last["questions"], tracked)
        self.assertEqual(await self.backend.get(key), tracked)
        self.assertEqual((await onboarding.execute("shop", "onboarding_get", {}))["questions"], tracked)

    async def test_managed_terms_are_the_terms_research_uses(self):
        import work_research
        await self.save(step="terms", manage=True, terms=["work boots"])
        view = await work_research.execute("shop", "research_get", {})
        self.assertEqual((view["terms"], view["provisional_terms"]), (["work boots"], []))


if __name__ == "__main__":
    unittest.main()
