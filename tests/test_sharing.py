"""Public report links: private parts stay off unless chosen, and a stopped link stays stopped."""
import re
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "connector"))

import history as hist
import project_work
import report
import runner
import sharing
import storage
import tools
import work_project
import work_sharing

PANEL = [{"prompt_id": f"q{i}", "prompt": f"Which inbox tool suits team {i}?", "type": "consideration"} for i in range(1, 4)]
PRIVATE = {"questions": "Which inbox tool suits team 1?", "site": "Missing sitemap", "changes": "Rewrote the pricing page",
           "visits": "Visits from AI assistants", "positions": "shared inbox software"}
AUDIT = {"site": "https://mailotter.com", "health_score": 70, "subscores": {}, "counts": {}, "pages_checked": 5, "passed": [],
         "limits": "", "problems": [{"check": "Missing sitemap", "detail": "none found", "level": "fail", "area": "technical",
                                     "example_urls": []}]}


def answers(snapshot, recommended=True):
    return [{"snapshot": snapshot, "prompt_id": q["prompt_id"], "platform": "chatgpt", "repeat": n, "recommended": recommended}
            for q in PANEL for n in (1, 2, 3)]


class Linked(storage.MemoryBackend):
    """A memory store that can hand out links, like the real one."""
    async def public_url(self, k):
        return "https://api.apify.com/v2/key-value-stores/s/records/" + k + "?signature=x"

    async def prospect_store(self):
        if self._prospects is None and not storage._read_only.get():
            self._prospects = Linked()
        return self._prospects or Linked()


class Case(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.be = Linked()
        storage.set_backend(self.be)
        self.addCleanup(storage.set_backend, None)
        for slug, name in (("mail-otter", "Mail Otter"), ("mail-otter-two", "Deskly")):
            await hist.save_results(slug, answers("baseline"), PANEL, brand={"name": name, "domain": "mailotter.com"},
                                    experiments=[{"action": "Rewrote the pricing page"}])
            await hist.save_audit(slug, AUDIT)
            await runner.run_tool("save_results", {"project": slug, "ranks": [
                {"keyword": "shared inbox software", "engine": "google", "position": 4}]})
            await self.be.set(storage.key(slug, "signal", "traffic", "2026-12-01"),
                              {"rows_read": 9, "ai_visits": 41, "all_visits": 900, "date": "2026-12-01", "by_month": []})

    def pages(self, slug="mail-otter"):
        return {k: v for k, v in self.be.data.items() if k.startswith(f"p.{slug}.report.")}

    async def make(self, show=None, slug="mail-otter", **more):
        return await runner.run_tool("make_report", {"project": slug, **({"show": show} if show else {}), **more})

    async def work(self, operation, data=None, slug="mail-otter"):
        return (await project_work.execute(slug, operation, data or {}))["result"]

    def asCaller(self):
        guard = patch("work_auth.require_caller", return_value=None)
        guard.start()
        self.addCleanup(guard.stop)


class WhatThePageShows(Case):
    async def test_a_new_link_shows_only_ai_results(self):
        out = await self.make()
        page = self.be.data[out["stored_key"]]
        self.assertEqual(out["shows"], ["ai"])
        self.assertIn("Mail Otter", page)
        self.assertIn("100.0%", page)
        for part, text in PRIVATE.items():
            self.assertNotIn(text, page, part)
        self.assertNotIn("What to do next", page)

    async def test_each_part_appears_only_when_it_is_chosen(self):
        for part, text in PRIVATE.items():
            with self.subTest(part=part):
                page = self.be.data[(await self.make(["ai", part]))["stored_key"]]
                self.assertIn(text, page)
                for other, hidden in PRIVATE.items():
                    if other != part:
                        self.assertNotIn(hidden, page, f"{part} also showed {other}")

    async def test_ai_results_can_be_left_out(self):
        page = self.be.data[(await self.make(["site"]))["stored_key"]]
        self.assertNotIn("100.0%", page)
        self.assertIn("70/100", page)

    async def test_the_project_name_and_private_links_are_never_on_the_page(self):
        page = self.be.data[(await self.make(list(sharing.PARTS)))["stored_key"]]
        self.assertNotIn("mail-otter", page)
        self.assertNotIn("console.apify.com", page)
        self.assertNotIn("<script", page)

    async def test_unknown_or_empty_choices_are_refused(self):
        for bad in ([], ["emails"], ["ai", "emails"], "ai", [1], {"ai": True}):
            with self.subTest(show=bad), self.assertRaisesRegex(ValueError, "Choose what the page shows"):
                await runner.run_tool("make_report", {"project": "mail-otter", "show": bad})
        self.assertEqual(self.pages(), {})

    async def test_updating_keeps_the_address_and_the_choice(self):
        first = await self.make(["ai", "site"])
        again = await self.make()
        self.assertEqual((again["stored_key"], again["shows"]), (first["stored_key"], ["ai", "site"]))
        less = await self.make(["ai"])
        self.assertEqual(less["stored_key"], first["stored_key"])
        self.assertNotIn("70/100", self.be.data[first["stored_key"]])
        self.assertEqual(len(self.pages()), 1)

    async def test_the_preview_is_the_page(self):
        """The window hides switched-off parts of the preview, so preview minus those parts must equal the public page."""
        self.asCaller()
        before = dict(self.be.data)
        full = (await self.work("share_get", {"preview": True}))["html"]
        self.assertEqual(self.be.data, before, "a preview saves nothing")
        page = self.be.data[(await self.make(["ai", "positions"]))["stored_key"]]
        kept = re.sub(r'<section data-part="(?!ai"|positions")[a-z]+">.*?</section>', "", full, flags=re.S)
        body = lambda text: re.search(r"<main>.*</main>", text, re.S)[0]
        self.assertEqual(body(kept), body(page))


MAIL, PHONE = "jane.doe@customer.example", "+49 171 5551234"
KEPT = "€1.234,56 2026-11-03 12.5% https://acme.example/p/0171555123"


class ContactsStayPrivate(Case):
    """An email address and a phone number typed into every field a page can show. None of them may reach a public page."""

    async def fill(self):
        typed = f"{MAIL}, {PHONE} {KEPT}"
        panel = [{**q, "prompt": f"{q['prompt']} {typed}", "topic": typed} for q in PANEL]
        rows = [{**r, "competitors": f"Rival {MAIL}", "cited_domains": "list.example", "recommended": r["platform"] == "x", "cited_urls": [f"https://list.example/?to={MAIL}"]}
                for r in answers(f"round {MAIL}")]
        await hist.save_results("contacts", rows, panel, brand={"name": f"Acme {typed}", "domain": "mailotter.com"}, experiments=[{"action": typed}])
        await hist.save_audit("contacts", {**AUDIT, "problems": [{**AUDIT["problems"][0], "check": f"Check {typed}", "detail": f"Seen {typed}"}]})
        await runner.run_tool("save_results", {"project": "contacts", "ranks": [{"keyword": typed, "engine": "google", "position": 4}]})
        await self.be.set(storage.key("contacts", "signal", "traffic", "2026-12-01"),
                          {"rows_read": 9, "ai_visits": 41, "all_visits": 4915550123, "date": "2026-12-01", "by_month": []})
        await self.be.set(storage.key("contacts", "signal", "bots", "2026-12-01"),
                          {"bots": [{"bot": typed, "owner": typed, "kind": "answer", "requests": 5550100199, "blocked": 0}], "findings": [typed], "date": "2026-12-01"})

    def clean(self, page, name):
        for told in (MAIL, "customer.example", "jane.doe", PHONE, "5551234"):
            self.assertNotIn(told, page, name)

    async def test_no_part_of_a_page_shows_an_email_address_or_a_phone_number(self):
        await self.fill()
        ready = await report.prepare("contacts")
        self.assertEqual([key for key in sharing.PARTS if not ready["parts"].get(key)], [], "every part has something in it")
        for key, part in ready["parts"].items():
            self.clean(part, key)
        for key in ("questions", "changes", "site", "positions", "visits"):
            for kept in ("€1.234,56", "2026-11-03", "12.5%", "https://acme.example/p/", "(email address hidden)", "(phone number hidden)"):
                self.assertIn(kept, ready["parts"][key], key)
        self.assertIn("4915550123", ready["parts"]["visits"])  # a count is a count, however long

    async def test_the_public_page_the_preview_and_the_prospect_page(self):
        await self.fill()
        self.asCaller()
        made = await self.make(list(sharing.PARTS), slug="contacts")
        seen = (await self.work("share_get", {"preview": True}, slug="contacts"))["html"]
        page = self.be.data[made["stored_key"]]
        prospect = await self.make(slug="contacts", prospect=True)
        for name, text in (("page", page), ("preview", seen), ("prospect", await (await self.be.prospect_store()).get(prospect["stored_key"]))):
            self.clean(text, name)
            self.assertIn("Acme", text)

    async def test_a_live_page_is_cleaned_by_the_next_check(self):
        await self.fill()
        self.asCaller()
        made = await self.make(["changes"], slug="contacts")
        self.be.data[made["stored_key"]] = self.be.data[made["stored_key"]].replace("(email address hidden)", MAIL)
        await report.refresh("contacts")
        self.clean(self.be.data[made["stored_key"]], "refreshed")


class ProspectPreview(Case):
    async def test_the_window_can_show_the_exact_prospect_page_before_it_is_public(self):
        self.asCaller()
        before = dict(self.be.data)
        seen = await self.work("share_get", {"preview": True, "prospect": True})
        self.assertEqual(self.be.data, before, "a preview saves nothing")
        self.assertNotIn("parts", seen)
        made = await self.make(prospect=True)
        page = await (await self.be.prospect_store()).get(made["stored_key"])
        self.assertEqual(sharing.SHARE_ID.sub("", page), seen["html"])

    async def test_without_a_round_the_preview_says_what_is_missing(self):
        await hist.save_results("empty", [], PANEL, brand={"name": "Empty"})
        self.asCaller()
        with self.assertRaisesRegex(ValueError, "Save a round"):
            await self.work("share_get", {"preview": True, "prospect": True}, slug="empty")


class StopSharing(Case):
    async def asyncSetUp(self):
        await super().asyncSetUp()
        self.asCaller()

    async def test_links_are_listed_with_what_they_show(self):
        self.assertEqual((await self.work("share_get"))["links"], [])
        made = await self.make(["ai", "visits"])
        prospect = await self.make(prospect=True)
        await self.make(slug="mail-otter-two")
        await self.make(slug="mail-otter-two", prospect=True)
        links = (await self.work("share_get"))["links"]
        self.assertEqual([(x["kind"], x["id"]) for x in links],
                         [("report", made["stored_key"]), ("prospect", prospect["stored_key"])])
        self.assertEqual((links[0]["shows"], links[0]["older"]), (["ai", "visits"], False))
        self.assertTrue(all(x["url"].startswith("https://") for x in links))

    async def test_stop_removes_the_page_and_a_new_link_gets_a_new_address(self):
        made = await self.make()
        left = await self.work("share_stop", {"id": made["stored_key"]})
        self.assertEqual((left["stopped"], left["links"]), (True, []))
        self.assertEqual(self.pages(), {})
        self.assertNotEqual((await self.make())["stored_key"], made["stored_key"])

    async def test_a_prospect_link_can_be_stopped(self):
        made = await self.make(prospect=True)
        await self.work("share_stop", {"id": made["stored_key"]})
        self.assertIsNone(await (await self.be.prospect_store()).get(made["stored_key"]))

    async def test_a_stopped_prospect_address_is_not_used_again(self):
        made, again = await self.make(prospect=True), await self.make(prospect=True)
        self.assertEqual(made["stored_key"], again["stored_key"], "making it again keeps one link")
        await self.work("share_stop", {"id": made["stored_key"]})
        self.assertNotEqual((await self.make(prospect=True))["stored_key"], made["stored_key"])

    async def test_prospect_pages_in_every_store_of_the_account_are_found(self):
        made = await self.make(prospect=True)
        first, second = await self.be.prospect_store(), Linked()
        second.data[made["stored_key"]] = first.data.pop(made["stored_key"])

        async def both():
            return [first, second]

        with patch.object(self.be, "existing_prospect_stores", side_effect=both):
            self.assertEqual([x["id"] for x in (await self.work("share_get"))["links"]], [made["stored_key"]])
            await self.work("share_stop", {"id": made["stored_key"]})
        self.assertEqual(second.data, {})

    async def test_a_platform_error_in_the_prospect_store_does_not_hide_the_report_link(self):
        made = await self.make()
        with patch.object(self.be, "existing_prospect_stores", side_effect=RuntimeError("503")):
            self.assertFalse((await self.work("share_get"))["prospects_checked"])
            self.assertTrue((await self.work("share_stop", {"id": made["stored_key"]}))["stopped"])

    async def test_a_page_saved_by_a_call_that_then_failed_is_still_checked(self):
        made, write = await self.make(), self.be.set

        async def lost_answer(key, value, content_type=None):
            if key == made["stored_key"]:
                await sharing.stop(self.be, "mail-otter", key)
                await write(key, value, content_type)
                raise RuntimeError("connection lost")
            await write(key, value, content_type)

        with patch.object(self.be, "set", side_effect=lost_answer), self.assertRaises(RuntimeError):
            await self.make()
        self.assertEqual(self.pages(), {})

    async def test_a_new_choice_reaches_every_live_page_of_the_project(self):
        await self.make(["ai", "questions"])
        twin = "p.mail-otter.report." + "0" * 24 + ".html"
        self.be.data[twin] = next(iter(self.pages().values()))
        await self.make(["ai"])
        self.assertEqual(len(self.pages()), 2)
        for page in self.pages().values():
            self.assertNotIn(PRIVATE["questions"], page)

    async def test_stop_never_touches_another_project_or_another_record(self):
        other, other_prospect = await self.make(slug="mail-otter-two"), await self.make(slug="mail-otter-two", prospect=True)
        for bad in (other["stored_key"], other_prospect["stored_key"], "p.mail-otter.meta", "p.mail-otter.report.", "", None, 7,
                    "p.mail-otter.report.x/../meta"):
            with self.subTest(id=bad), self.assertRaisesRegex(ValueError, "Choose a link"):
                await self.work("share_stop", {"id": bad})
        self.assertIn(other["stored_key"], self.be.data)
        self.assertIsNotNone(await (await self.be.prospect_store()).get(other_prospect["stored_key"]))
        self.assertIn("p.mail-otter.meta", self.be.data)

    async def test_stopping_twice_is_fine(self):
        made = await self.make()
        await self.work("share_stop", {"id": made["stored_key"]})
        self.assertTrue((await self.work("share_stop", {"id": made["stored_key"]}))["stopped"])

    async def test_an_older_link_is_listed_as_showing_everything_and_can_be_stopped(self):
        await self.be.set("p.mail-otter.report.html", "<html>older page</html>")
        link = (await self.work("share_get"))["links"][0]
        self.assertEqual((link["older"], link["shows"]), (True, list(sharing.PARTS)))
        await self.work("share_stop", {"id": link["id"]})
        self.assertEqual(self.pages(), {})
        self.assertNotIn("p.mail-otter.report.html", self.be.data)
        self.assertNotEqual((await self.make())["stored_key"], "p.mail-otter.report.html")

    async def test_making_an_older_link_again_keeps_its_address_and_hides_private_parts(self):
        await self.be.set("p.mail-otter.report.html", "<html>older page</html>")
        out = await self.make()
        self.assertEqual((out["stored_key"], out["shows"]), ("p.mail-otter.report.html", ["ai"]))
        self.assertNotIn(PRIVATE["questions"], self.be.data["p.mail-otter.report.html"])

    async def test_an_unreadable_prospect_store_is_said_not_hidden(self):
        made = await self.make()
        with patch.object(self.be, "existing_prospect_stores", side_effect=ValueError("no access")):
            out = await self.work("share_get")
        self.assertEqual(([x["id"] for x in out["links"]], out["prospects_checked"]), ([made["stored_key"]], False))


class AutomaticChecks(Case):
    async def check(self, slug="mail-otter"):
        with patch.object(tools, "run_audit", return_value={**AUDIT, "health_score": 81}):
            return await runner.run_tool("scheduled_check", {"project": slug, "url": "mailotter.com"})

    async def test_a_check_never_makes_a_page_public_by_itself(self):
        self.assertIsNone((await self.check())["report_url"])
        self.assertEqual(self.pages(), {})

    async def test_a_check_refreshes_a_live_page_with_the_same_choice(self):
        made = await self.make(["site"])
        out = await self.check()
        self.assertIn(made["stored_key"], out["report_url"])
        page = self.be.data[made["stored_key"]]
        self.assertIn("81/100", page)
        self.assertNotIn(PRIVATE["questions"], page)
        self.assertNotIn("100.0%", page)

    async def test_a_check_does_not_bring_a_stopped_link_back(self):
        made = await self.make()
        await work_sharing.execute("mail-otter", "share_stop", {"id": made["stored_key"]})
        await self.check()
        self.assertEqual(self.pages(), {})

    async def test_a_stop_during_the_refresh_still_wins(self):
        made = await self.make()
        write = self.be.set

        async def stopped_midway(key, value, content_type=None):
            if key == made["stored_key"]:
                await sharing.stop(self.be, "mail-otter", key)  # from another computer, so without this process's lock
            await write(key, value, content_type)

        with patch.object(self.be, "set", side_effect=stopped_midway):
            out = await self.check()
        self.assertEqual((self.pages(), out["report_url"]), ({}, None))

    async def test_an_older_link_keeps_showing_what_it_showed(self):
        await self.be.set("p.mail-otter.report.html", "<html>older page</html>")
        await self.check()
        self.assertIn(PRIVATE["questions"], self.be.data["p.mail-otter.report.html"])


class DeletingAProject(Case):
    stopped: list = []

    async def delete(self, slug="mail-otter"):
        self.stopped = []

        async def stop(be, name):
            self.stopped.append(name)
            return 0, 0, []

        with patch("work_schedules.stop_for_delete", side_effect=stop):
            return await work_project.execute(slug, "project_delete", {"confirm": slug})

    async def test_every_public_page_of_that_project_goes(self):
        await self.make()
        mine = await self.make(prospect=True)
        await hist.save_results("mail-otter", answers("2026-12", False), PANEL)
        later = await self.make(prospect=True)
        other = await self.make(slug="mail-otter-two", prospect=True)
        kept = await self.make(slug="mail-otter-two")
        out = await self.delete()
        store = await self.be.prospect_store()
        self.assertNotEqual(mine["stored_key"], later["stored_key"])
        self.assertEqual([await store.get(x["stored_key"]) for x in (mine, later)], [None, None])
        self.assertIsNotNone(await store.get(other["stored_key"]))
        self.assertIn(kept["stored_key"], self.be.data)
        self.assertEqual(out["share_links_removed"], 3)

    async def test_when_links_cannot_be_checked_nothing_is_deleted(self):
        before = dict(self.be.data)
        with patch.object(self.be, "existing_prospect_stores", side_effect=ValueError("no access")), \
                self.assertRaisesRegex(ValueError, "Nothing was deleted"):
            await self.delete()
        self.assertEqual(self.be.data, before)
        self.assertEqual(self.stopped, [], "the automatic checks were left alone too")

    async def test_an_update_already_on_its_way_cannot_bring_a_page_back(self):
        made = await self.make()
        page = self.be.data[made["stored_key"]]
        await self.delete()
        self.assertFalse(await sharing.put(self.be, made["stored_key"], page))
        self.assertEqual(self.pages(), {})

    async def test_a_page_written_while_the_project_is_being_deleted_goes_too(self):
        made, remove = await self.make(), self.be.delete

        async def late(key):
            if key == "p.mail-otter.meta":  # another computer saves its page just before the project record goes
                self.be.data[made["stored_key"]] = "late page"
            await remove(key)

        with patch.object(self.be, "delete", side_effect=late):
            await self.delete()
        self.assertEqual(self.pages(), {})

    async def test_a_project_that_never_shared_makes_no_prospect_store(self):
        self.assertEqual((await self.delete())["share_links_removed"], 0)
        self.assertIsNone(self.be._prospects)


class Wording(Case):
    async def test_the_note_says_what_is_shown_and_how_to_stop(self):
        out = await self.make(["ai", "visits"])
        self.assertIn("Visits and AI bots", out["note"])
        self.assertIn("share_stop", out["note"])

    def test_the_tool_lists_every_part(self):
        self.assertEqual(sharing.DEFAULT, ("ai",))
        self.assertEqual(set(sharing.PARTS), {"ai", "rivals", "questions", "site", "positions", "visits", "changes", "steps"})
        self.assertTrue({"share_get"} <= project_work.READ_ONLY)
        self.assertNotIn("share_stop", project_work.READ_ONLY)


if __name__ == "__main__":
    unittest.main()
