"""'Acme / Co' never lands in the project of 'Acme & Co', and nobody is stopped from saving their own project again."""
import copy
import unittest
from unittest import mock

import test_first_day as day

if day.apify:
    import history
    import runner
    import same_business

ACME = {"name": "Acme & Co", "domain": "acme.example", "site": "https://acme.example"}
OTHER = {"name": "Acme / Co", "domain": "zenith.example", "site": "https://zenith.example"}


def clash(saved, sent, *sites, project="acme-co"):
    try:
        same_business.check("acme-co", project, saved, sent, *sites)
    except ValueError as said:
        return str(said)


@unittest.skipUnless(day.apify, "Apify SDK is not installed")
class Rules(unittest.TestCase):
    def test_the_same_business_goes_on(self):
        old = {**ACME, "aliases": ["old-acme.example"]}
        for saved, sent in (
                (ACME, ACME), (ACME, {"name": "ACME and Co", "domain": "www.acme.example"}), (ACME, {"name": "Acme", "site": "http://shop.acme.example/x"}),
                (ACME, {"name": "Completely New Name", "domain": "acme.example"}), (ACME, {"name": "New Name"}), (ACME, {"competitors": ["Rival"]}), (ACME, {}),
                (old, {"name": "Acme", "domain": "old-acme.example"}), (ACME, {"name": "Acme", "domain": "neu.example", "aliases": ["acme.example"]}),
                ({"name": "Acme"}, {"name": "Acme Co", "domain": "acme.example"}), ({}, OTHER), ({"name": "Acme"}, {"name": "Acme, Inc."}),
                ({"name": "acme.example"}, OTHER), ({"name": "Northpine", "domain": "northpine.com"}, {"name": "North Pine", "domain": "northpine.co.uk"}),
                ({"name": "Tool", "site": "https://apify.com/maker/tool"}, {"name": "Tool", "site": "https://apify.com/maker"}),
                ({"name": "Tool", "site": "https://apify.com/maker"}, {"name": "Tool", "domain": "apify.com"}),
                ({"name": "Müller", "domain": "xn--mller-kva.de"}, {"name": "Müller", "domain": "müller.de"})):
            with self.subTest(saved=saved, sent=sent):
                self.assertIsNone(clash(saved, sent))

    def test_somebody_else_is_refused(self):
        for saved, sent in (
                (ACME, OTHER), (ACME, {**OTHER, "name": "Acme & Co"}), (ACME, {"domain": "zenith.example"}), ({"domain": "acme.example"}, OTHER),
                ({"name": "Acme"}, {"name": "Zenith", "domain": "zenith.example"}),
                ({"name": "A", "site": "https://etsy.com/shop/one"}, {"name": "A", "site": "https://etsy.com/shop/two"}),
                ({"name": "Oat", "domain": "oat.myshopify.com"}, {"name": "Rye", "domain": "rye.myshopify.com"}),
                ({"name": "Tool", "site": "https://apify.com/maker"}, {"name": "Spoon", "domain": "apify.com"})):
            with self.subTest(saved=saved, sent=sent):
                self.assertIn("already belongs to", clash(saved, sent) or "")

    def test_a_name_alone_is_doubted_only_when_the_project_was_not_called_by_its_own_name(self):
        self.assertIsNone(clash(ACME, {"name": "Zenith"}))
        self.assertIn("Zenith", clash(ACME, {"name": "Zenith"}, project="Acme / Co"))
        self.assertIsNone(clash(ACME, {"name": "Acme Co."}, project="Acme / Co"))

    def test_a_site_check_of_the_other_country_is_the_same_business(self):
        """A site check sends no name, so the same word in both addresses is all there is to go by."""
        self.assertIsNone(same_business.check("acme", "acme", {"name": "Acme", "domain": "acme.com"}, None, "https://acme.co.uk"))
        self.assertIsNone(same_business.check("acme", "acme", {"name": "Acme", "domain": "acme.com"}, None, "https://acme.vercel.app"))
        with self.assertRaises(ValueError):
            same_business.check("acme", "acme", {"name": "Acme", "domain": "acme.com"}, None, "https://zenith.co.uk")

    def test_the_sentence_names_who_is_there_and_what_to_do(self):
        said = clash(ACME, OTHER)
        for part in ("Nothing was saved", "'acme-co' already belongs to Acme & Co (acme.example)", "Acme / Co (zenith.example)", "'acme-co-2'", "brand.replaces set to 'acme.example'"):
            self.assertIn(part, said)
        self.assertNotRegex(said, "!")

    def test_the_word_of_the_caller_has_to_name_what_is_there(self):
        for word in ("acme.example", "https://www.acme.example/", "Acme & Co"):
            self.assertIsNone(clash(ACME, {**OTHER, "replaces": word}))
        for word in ("yes", "zenith.example", "", "Zenith"):
            self.assertIn("already belongs", clash(ACME, {**OTHER, "replaces": word}))


class ThroughTheEngine(day.FirstDay):
    async def asyncSetUp(self):
        await self.ask("save_results", {"project": "acme-co", "brand": ACME, "panel": day.NEW["panel"], "audit": {**day.AUDIT, "site": "https://acme.example"}})
        self.before = copy.deepcopy(self.account.named(day.HOME).records)

    async def refused(self, tool, args):
        with self.assertRaisesRegex(ValueError, "already belongs to Acme & Co"):
            await self.ask(tool, args)
        self.assertEqual(self.account.named(day.HOME).records, self.before)

    async def test_nothing_of_another_client_is_written(self):
        audit = {**day.AUDIT, "site": "https://zenith.example"}
        for project in ("Acme / Co", "Acme.co", "ACME CO!", "acme-co"):
            await self.refused("save_results", {"project": project, "brand": OTHER})
            await self.refused("save_results", {"project": project, "brand": OTHER, "audit": audit, "todo": [{"step": "x"}]})
            await self.refused("import_ai_results", {"project": project, "brand": OTHER, "items": day.answers("x"), "snapshot": "first", "save": True})
            with mock.patch.object(runner.tools, "run_audit", side_effect=AssertionError("the website is not read, and nothing is paid")):
                await self.refused("audit_site", {"project": project, "url": "https://zenith.example", "ai_reading": True})
        await self.refused("save_results", {"project": "Acme / Co", "audit": audit})

    async def test_a_try_that_saves_nothing_is_refused_too(self):
        """The person sees it before anything is asked or paid, not only at the save."""
        await self.refused("save_results", {"project": "Acme / Co", "brand": OTHER, "check_only": True})
        await self.refused("import_ai_results", {"project": "Acme / Co", "brand": OTHER, "items": day.answers("x"), "snapshot": "first"})

    async def test_a_client_that_came_in_while_the_request_was_on_its_way_is_not_overwritten(self):
        """The request looked before the other client was there. The save looks again when it is its turn."""
        with self.account.signed_in():
            for late in (lambda: history.save_results("Acme / Co", [], None, None, OTHER, False, False, create=True),
                         lambda: history.save_audit("Acme / Co", {**day.AUDIT, "site": "https://zenith.example"})):
                with self.assertRaisesRegex(ValueError, "already belongs to Acme & Co"):
                    await late()
        self.assertEqual(self.account.named(day.HOME).records, self.before)

    async def test_a_new_website_is_saved_when_the_caller_says_so(self):
        await self.ask("save_results", {"project": "acme-co", "brand": {"name": "Zenith", "domain": "zenith.example", "replaces": "acme.example"}})
        brand = (await self.ask("get_history", {"project": "acme-co"}))["brand"]
        self.assertEqual(brand, {"name": "Zenith", "domain": "zenith.example"}, "the old address does not stay beside the new one")
        await self.ask("save_results", {"project": "acme-co", "audit": {**day.AUDIT, "site": "https://zenith.example"}})

    async def test_a_site_check_that_is_led_elsewhere_is_the_projects_own(self):
        led = lambda *_, **__: {**copy.deepcopy(day.AUDIT), "site": "https://new-home.example", "headline": "Read."}
        with mock.patch.object(runner.tools, "run_audit", led):
            for project in ("acme-co", "Acme Co"):
                self.assertTrue((await self.ask("audit_site", {"project": project, "url": "acme.example"}))["saved"])
            self.assertTrue((await self.ask("audit_site", {"project": "acme-co"}))["saved"])

    async def test_the_check_a_new_project_gets_later_is_kept_and_a_strange_one_is_told(self):
        saved = await self.ask("save_results", {"project": "acme-co", "audit": {**day.AUDIT, "site": "https://etsy.com"}})
        self.assertTrue(saved["audit_saved"])
        self.assertIn("not the website saved for 'acme-co'", " ".join(saved["warnings"]))

    async def test_an_automatic_check_is_never_doubted(self):
        led = lambda *_, **__: {**copy.deepcopy(day.AUDIT), "site": "https://older.example", "headline": "Read."}
        with mock.patch.object(runner.tools, "run_audit", led), self.account.run():
            self.assertTrue((await runner.scheduled_check("acme-co", "https://older.example"))["health_score"])

    async def test_what_the_dashboard_sends_still_goes_through(self):
        for sent in ({"brand": {"name": "Zenith"}}, {"brand": {"aliases": ["Z"]}}, {"brand": {**ACME, "name": "acme-co", "site": "https://acme.example/", "domain": "acme.example"}}):
            await self.ask("save_results", {"project": "acme-co", **sent})
        await self.ask("project_work", {"project": "acme-co", "operation": "business_save", "data": {
            "expected_revision": 0, "source": "person", "business": {"name": "Something Else", "other_names": ["zenith.example"]}}})
        self.assertEqual((await self.ask("get_history", {"project": "acme-co"}))["brand"]["name"], "Something Else")


if __name__ == "__main__":
    unittest.main()
