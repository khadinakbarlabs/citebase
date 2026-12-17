import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "connector"))
import storage  # noqa: E402
import work_offpage as offpage  # noqa: E402
import work_outreach as outreach  # noqa: E402
import work_people as people  # noqa: E402
import work_plays as plays  # noqa: E402
from test_work_plays import DAY, VIEW, FakeClient, run, sources  # noqa: E402

PERSON = {"fullName": "Jane Doe", "headline": "Editor at List Media", "currentCompany": "List Media",
          "profileUrl": "https://uk.linkedin.com/in/jane-doe-123?trk=x", "location": "London"}


def planned(domain="list.com", **change):
    return {**people.job_for("alpha", domain, "List Media", "us")["input"], **change}


class PlanTests(unittest.TestCase):
    def test_targets_skip_rivals_and_own_site(self):
        self.assertEqual(people.targets(sources(), "acme.io"), ["list.com", "blog.com"])

    def test_job_is_capped_and_never_enriches(self):
        job = people.job_for("alpha", "list.com", "List Media", "us")
        self.assertEqual(job["actor"], people.PEOPLE)
        self.assertGreater(job["maxTotalChargeUsd"], 0)
        self.assertLessEqual(job["maxTotalChargeUsd"], 0.05)
        self.assertEqual(job["input"]["maxResults"], people.PER_SITE)
        self.assertFalse(job["input"]["enrich"])
        self.assertFalse(job["input"]["onlyNewProfiles"])
        self.assertEqual(people.scope(job["input"], sources(), "acme.io", "alpha"), "list.com")

    def test_scope_refuses_changed_input(self):
        found = sources()
        bad = [planned(keywords="anything"), planned(enrich=True), planned(onlyNewProfiles=True),
               planned(maxResults=50), planned(maxResults="5"), planned(currentCompany=""),
               planned(dedupeListName=people.list_name("other", "list.com")),
               planned(dedupeListName=people.list_name("alpha", "rival.com")),
               planned(startUrls=["https://x.com"]), "not a dict"]
        for actual in bad:
            self.assertIsNone(people.scope(actual, found, "acme.io", "alpha"), actual)

    def test_company_name_prefers_given_then_domain(self):
        self.assertEqual(people.company_name("list.com", "List Media"), "List Media")
        with patch("work_citation_outreach.same_site_fetch", side_effect=OSError("down")):
            self.assertEqual(people.company_name("my-list.com"), "My List")

    def test_chosen_sites_refuses_other_domains(self):
        allowed = ["list.com", "blog.com"]
        self.assertEqual(people.chosen_sites({}, allowed, {"list.com"}), ["blog.com"])
        self.assertEqual(people.chosen_sites({"domains": ["www.List.com"]}, allowed, set()), ["list.com"])
        with self.assertRaisesRegex(ValueError, "not one of"):
            people.chosen_sites({"domains": ["evil.com"]}, allowed, set())


class RowTests(unittest.TestCase):
    def test_rows_keep_real_people_in_fitting_roles(self):
        items = [PERSON,
                 {**PERSON, "profileUrl": "https://www.linkedin.com/in/jane-doe-123/"},  # same person
                 {**PERSON, "fullName": "Bob Roe", "profileUrl": "https://linkedin.com/company/list"},  # not a person
                 {**PERSON, "fullName": "Sam Poe", "profileUrl": "https://evil.com/in/sam"},
                 {**PERSON, "fullName": "Ann Lee", "headline": "Accountant at List Media",
                  "profileUrl": "https://linkedin.com/in/ann"},  # wrong role
                 {**PERSON, "fullName": "Tom Kay", "headline": "Editor at Other Co", "currentCompany": "Other Co",
                  "profileUrl": "https://linkedin.com/in/tom"},  # wrong company
                 {**PERSON, "fullName": "12345", "profileUrl": "https://linkedin.com/in/num"},
                 {**PERSON, "fullName": "Mia Fox", "headline": "Co-founder, List", "currentCompany": "",
                  "profileUrl": "https://linkedin.com/in/mia"}, "junk"]
        rows = people.people_rows(items, "list.com", "List Media")
        self.assertEqual([(r["name"], r["role"]) for r in rows], [("Jane Doe", "Editor"), ("Mia Fox", "Founder")])
        self.assertEqual(rows[0]["profileUrl"], "https://www.linkedin.com/in/jane-doe-123/")

    def test_short_company_names_match_whole_words_only(self):
        item = {**PERSON, "fullName": "Tanuja Bahirat", "headline": "Content Editor at G2", "currentCompany": "G2"}
        self.assertEqual([r["role"] for r in people.people_rows([item], "g2.com", "G2")], ["Editor"])
        other = {**item, "headline": "Content Editor at G2X", "currentCompany": "G2X"}
        self.assertEqual(people.people_rows([other], "g2.com", "G2"), [])

    def test_merge_dedupes_and_caps(self):
        row = people.people_rows([PERSON], "list.com", "List Media")[0]
        merged = people.merge_people({}, [row], "r1", "2026-12-07")
        self.assertEqual(len(people.merge_people({"people": merged}, [row], "r2", "2026-12-08")), 1)
        full = {"people": [{**row, "profileUrl": f"https://www.linkedin.com/in/p{i}/"} for i in range(people.LIMIT)]}
        with self.assertRaisesRegex(ValueError, "most saved"):
            people.merge_people(full, [row], "r3", "2026-12-08")

    def test_default_messages_are_short_and_fit_the_play(self):
        person = {"name": "Jane Doe", "domain": "list.com"}
        cases = [({"url": "https://list.com/best-crm", "plays": ["unlinked_mention"]}, "mentioning Acme"),
                 ({"url": "https://list.com/best-crm", "plays": ["broken_link"]}, "broken link"),
                 ({"url": "https://list.com/best-crm", "plays": [], "ai_questions": ["Best CRM?"]}, "AI assistants"),
                 (None, "I read list.com")]
        for source, words in cases:
            text = people.default_message(person, source, "Acme", "acme.io")
            self.assertIn(words, text)
            self.assertTrue(text.startswith("Hi Jane,"))
            self.assertLessEqual(len(text), people.NOTE_LIMIT)
            self.assertEqual(people.check_message(text), text)

    def test_check_message_refuses_bad_text(self):
        for bad in ("short", "x" * (people.MESSAGE_LIMIT + 1), "Hi [Name], I loved your article on CRMs.",
                    "Hi Jane, this is a guaranteed winner for your readers today.", None):
            with self.assertRaises(ValueError):
                people.check_message(bad)


class ImportFlowTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.backend = storage.MemoryBackend()
        storage.set_backend(self.backend)
        self.addCleanup(storage.set_backend, None)
        await self.backend.set(storage.key("alpha", "meta"), {"project": "alpha"})
        for target, name, stub in ((offpage, "research_view", self._view), (outreach, "today_utc", lambda: DAY),
                                   (people, "company_name", lambda d, given=None: given or "List Media")):
            p = patch.object(target, name, stub)
            p.start()
            self.addCleanup(p.stop)
        other = {**PERSON, "fullName": "Ann Lee", "headline": "Head of SEO at List Media",
                 "profileUrl": "https://linkedin.com/in/ann-lee"}
        self.client = FakeClient({
            "p" * 17: run("p" * 17, "PEOPLE", planned(), [PERSON, other]),
            "q" * 17: run("q" * 17, "PEOPLE", planned(keywords="ceo"), [PERSON]),
            "r" * 17: run("r" * 17, "PEOPLE", planned(enrich=True), [PERSON]),
        }, {people.PEOPLE: "PEOPLE"})
        self.backend.selection = type("S", (), {"caller": self.client, "owner": "u1"})()

    @staticmethod
    async def _view(slug):
        return VIEW

    async def test_plan_import_list_and_save_message(self):
        plan = await people.execute("alpha", "people_plan", {})
        self.assertEqual([j["domain"] for j in plan["jobs"]], ["list.com", "blog.com"])
        self.assertEqual(plan["jobs"][0]["input"], planned())
        done = await plays.execute("alpha", "plays_import", {"run_id": "p" * 17})
        self.assertEqual(done["people"], 2)
        again = await plays.execute("alpha", "plays_import", {"run_id": "p" * 17})
        self.assertTrue(again["already"])
        for bad in ("q", "r"):
            with self.assertRaisesRegex(ValueError, "outside this project"):
                await plays.execute("alpha", "plays_import", {"run_id": bad * 17})
        listed = await people.execute("alpha", "people_list", {})
        site = listed["sites"][0]
        self.assertEqual(site["domain"], "list.com")
        self.assertEqual([p["role"] for p in site["people"]], ["Editor", "SEO"])
        self.assertEqual(listed["not_searched"], ["blog.com"])
        self.assertIn("never sends", listed["next"])
        url = site["people"][0]["profileUrl"]
        text = "Hi Jane, I loved your CRM list. Would a short survey of 500 teams help your readers?"
        saved = await people.execute("alpha", "people_message", {"profileUrl": url, "domain": "list.com", "message": text})
        self.assertTrue(saved["saved"])
        listed = await people.execute("alpha", "people_list", {})
        first = listed["sites"][0]["people"][0]
        self.assertEqual((first["message"], first["edited"]), (text, True))
        with self.assertRaisesRegex(ValueError, "saved person"):
            await people.execute("alpha", "people_message", {"profileUrl": "https://www.linkedin.com/in/x/",
                                                             "domain": "list.com", "message": text})
        plan = await people.execute("alpha", "people_plan", {})
        self.assertEqual([j["domain"] for j in plan["jobs"]], ["blog.com"])

    async def test_unknown_project_and_operation(self):
        with self.assertRaisesRegex(ValueError, "existing project"):
            await people.execute("nope", "people_list", {})
        with self.assertRaisesRegex(ValueError, "supported"):
            await people.execute("alpha", "people_send", {})


if __name__ == "__main__":
    unittest.main()
