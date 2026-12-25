"""An old address that forwards to the website: links to it count as the brand's, links to anyone else never do."""
import sys
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "connector"), str(ROOT / "scripts"), str(ROOT / "tests")]
import brand_scope as scope
import history
import importer
import insights
import rescore
import runner
import storage
import tools
from business_sites import PIGEON, serve

MOVED = {"name": "Oat", "domain": "oat.agency", "site": "https://oat.agency/", "aliases": ["Old Oat", "oldoat.example"]}
YOURS = ("https://oat.agency/x", "https://oldoat.example", "http://www.oldoat.example/blog?x=1", "https://news.oldoat.example/")
NOT_YOURS = ("https://oldoat.example.evil.test/", "https://myoldoat.example/", "https://rival.example/?u=oldoat.example", "")


class LeadsToAPartOfItselfTests(unittest.TestCase):
    """oat.example was typed and leads to shop.oat.example. The main address and everything beside the shop stay the brand's."""

    def test_the_whole_domain_is_the_brands(self):
        for site in ("https://shop.oat.example/", "https://us.oat.example/en-us/", "https://shop.oat.example/products"):
            brand = {"name": "Oat", "domain": "oat.example", "site": site}
            for url in (site, "https://oat.example/story", "https://www.oat.example/", "https://blog.oat.example/oats"):
                self.assertTrue(importer.is_own(url, importer.brand_view(brand)) and scope.is_own_link(url, brand), (site, url))
            for url in ("https://oat.example.evil.test/", "https://myoat.example/"):
                self.assertFalse(importer.is_own(url, importer.brand_view(brand)) or scope.is_own_link(url, brand), (site, url))
            self.assertIn("oat.example", scope.address_terms(brand))

    def test_a_part_of_a_website_many_share_is_all_that_is_theirs(self):
        shop = {"name": "Oat", "domain": "myshopify.com", "site": "https://oat.myshopify.com/"}
        self.assertTrue(scope.is_own_link("https://oat.myshopify.com/a", shop))
        self.assertFalse(scope.is_own_link("https://rye.myshopify.com/", shop))

    def test_a_typed_part_stays_that_part(self):
        blog = {"name": "Oat", "domain": "blog.oat.example", "site": "https://blog.oat.example/"}
        self.assertFalse(scope.is_own_link("https://oat.example/", blog))


class OtherAddressTests(unittest.TestCase):
    def test_only_whole_domains_of_the_brand_are_taken(self):
        for names, domains in ((["Old Oat", "oldoat.example"], ["oldoat.example"]), (["https://www.OldOat.example/"], ["oldoat.example"]),
                               (["xn--mnchen-3ya.example"], ["münchen.example"]), (["oat.myshopify.com"], ["oat.myshopify.com"]),
                               (["etsy.com", "www.amazon.co.uk", "facebook.com/oat", "bit.ly/oat", "Oat & Co", ""], []), (None, []), ("oat.example", [])):
            self.assertEqual(scope.other_domains({"name": "Oat", "aliases": names}), domains, names)
        self.assertEqual(scope.other_domains(None), [])

    def test_links_to_the_old_address_are_yours(self):
        view = importer.brand_view(MOVED)
        for url in YOURS:
            self.assertTrue(importer.is_own(url, view) and scope.is_own_link(url, MOVED), url)
        for url in NOT_YOURS:
            self.assertFalse(importer.is_own(url, view) or scope.is_own_link(url, MOVED), url)
        for link in ({"domain": "oldoat.example"}, {"url": "https://www.oldoat.example/a", "position": 1}):
            self.assertTrue(importer.is_own(link, view), link)
        umlaut = {**MOVED, "aliases": ["xn--mnchen-3ya.example"]}
        self.assertTrue(importer.is_own("https://www.xn--mnchen-3ya.example/", importer.brand_view(umlaut)))
        shop = {**MOVED, "domain": "etsy.com", "site": "https://www.etsy.com/shop/oat"}
        self.assertTrue(importer.is_own("https://oldoat.example/", importer.brand_view(shop)))
        self.assertFalse(importer.is_own("https://www.etsy.com/shop/rival", importer.brand_view(shop)))

    def test_a_check_that_knows_only_the_new_address_is_read_again(self):
        view = importer.brand_view(MOVED)
        self.assertTrue(importer.is_cited(False, [YOURS[2]], view))
        self.assertTrue(importer.is_cited(True, [], view))
        self.assertFalse(importer.is_cited(False, NOT_YOURS, view))
        self.assertFalse(importer.is_cited(False, [YOURS[2]], importer.brand_view({**MOVED, "aliases": ["Old Oat"]})))

    def test_saved_rounds_are_read_the_same_way_and_no_other_project_is_touched(self):
        plain = {**MOVED, "aliases": ["Old Oat"]}
        self.assertEqual(set(rescore.signature(plain)), {"rule", "names"})
        self.assertEqual(rescore.signature(MOVED)["domains"], ["oldoat.example"])
        self.assertEqual([rescore._cited({"cited_urls": [url]}, 0, MOVED) for url in (YOURS[1], NOT_YOURS[0])], [1, 0])
        self.assertEqual(rescore._cited({"cited_urls": [YOURS[1]]}, 0, plain), 0)

    def test_a_link_that_a_row_does_not_keep_still_counts(self):
        """A row keeps only its first plain links. The websites of all of them stay in `cited_domains`."""
        def cited(domains, brand=MOVED, was=0):
            return rescore._cited({"cited_urls": ["https://guide.example/bread"], "cited_domains": domains}, was, brand)
        self.assertEqual([cited("guide.example; " + d) for d in ("oldoat.example", "news.oldoat.example", "myoldoat.example", "")], [1, 1, 0, 0])
        self.assertEqual([cited("oldoat.example", {**MOVED, "aliases": ["Old Oat"]}, was) for was in (0, 1)], [0, 1])

    def test_a_mark_stays_while_every_old_address_that_counted_still_does(self):
        """An answer with very many sources: the list of its websites was cut before the old address."""
        row = {"cited": 1, "cited_urls": ["https://guide.example/a"], "cited_domains": "guide.example"}
        self.assertEqual(rescore._cited(row, 0, {**MOVED, "aliases": ["Oat Bakery", *MOVED["aliases"]]}, ["oldoat.example"]), 1)
        self.assertEqual(rescore._cited(row, 0, {**MOVED, "aliases": ["x.example"]}, ["oldoat.example"]), 0)

    def test_websites_of_the_brand(self):
        self.assertTrue(insights.is_own_site("news.oldoat.example", MOVED) and insights.is_own_site("www.oat.agency", MOVED))
        self.assertFalse(insights.is_own_site("guide.example", MOVED) or insights.is_own_site("", MOVED) or insights.is_own_site("guide.example", None))

    def test_the_old_address_is_never_a_site_to_win(self):
        panel = [{"prompt_id": f"q{i}", "prompt": f"Which oat is best {i}?", "type": "consideration"} for i in (1, 2)]
        runs = [{"snapshot": "a", "prompt_id": p["prompt_id"], "platform": "chatgpt", "mentioned": 0, "recommended": 0, "competitors": "Rye",
                 "cited_domains": "oldoat.example,guide.example"} for p in panel]
        self.assertEqual([s["site"] for s in insights.citation_gap(runs, panel, MOVED, "a")["sites"]], ["guide.example"])


class ForwardedAddressTests(unittest.TestCase):
    """What the setup page reads to learn where the typed address leads: `site`, and the landing page first in `key_pages`."""

    def check(self, typed, lands_on):
        with serve("parcelpigeon.example", PIGEON, moved={"oldpigeon.example": lands_on}):
            reply = tools.run_audit(typed, 6)
        self.assertEqual((reply["status"], reply["site"], reply["key_pages"][0]), ("ok", "https://parcelpigeon.example", lands_on))
        return reply

    def test_the_new_address_is_checked_and_named(self):
        for typed in ("https://oldpigeon.example", "http://oldpigeon.example/old/page?x=1"):
            self.assertEqual(self.check(typed, "https://parcelpigeon.example/")["business"]["name"], "Parcel Pigeon")

    def test_a_page_inside_a_website_is_named_first(self):
        self.check("https://oldpigeon.example/", "https://parcelpigeon.example/pricing")


class SavedByAnAssistantTests(unittest.IsolatedAsyncioTestCase):
    async def test_a_page_on_a_shared_site_keeps_its_folder(self):
        storage.set_backend(storage.MemoryBackend())
        self.addCleanup(storage.set_backend, None)
        reply = {"site": "https://market.example", "status": "ok", "health_score": 70, "pages_checked": 2, "problems": []}
        for slug, business, kept in (("shop", {"site": "https://market.example/maker/oat"}, "https://market.example/maker/oat"),
                                     ("whole", {"site": "https://market.example"}, "https://market.example"),
                                     ("other", {"site": "https://market.example.evil.test/x"}, "https://market.example"), ("none", None, "https://market.example"),
                                     # A shop's own page about oats names the shop, so the project is about the whole shop.
                                     ("page", {"site": "https://market.example/shop/oats", "name": "Market"}, "https://market.example"),
                                     ("named", {"site": "https://market.example/maker/oat", "name": "Oat"}, "https://market.example/maker/oat")):
            with mock.patch("work_auth.require_caller", new_callable=mock.AsyncMock):
                await history.save_audit(slug, {**reply, "business": business})
            self.assertEqual((await history.load_meta(slug))["brand"]["site"], kept, slug)


class TakenOutAgainTests(unittest.IsolatedAsyncioTestCase):
    async def test_an_unrelated_edit_takes_no_link_to_the_old_address_away(self):
        self.addCleanup(storage.set_backend, None)
        panel = [{"prompt_id": f"q{i}", "prompt": f"Which bakery sells the best oat bread, part {i}?", "type": "consideration"} for i in (1, 2, 3)]
        old, guides = "https://oldoat.example/story", [f"https://guide{i}.example/bread" for i in range(1, 9)]
        many = [f"https://a-rather-long-name-{i:02}.example/bread" for i in range(40)]
        for links in ([old, *guides], [*guides, old], [*many, old], [old + "?utm_source=chatgpt.com"], [old.replace("https", "http")]):
            storage.set_backend(storage.MemoryBackend())
            items = [{"platform": "chatgpt", "query": p["prompt"], "brand_mentioned": False, "is_cited_as_source": False, "sentiment": "neutral",
                      "competitor_mentions": [], "ai_response_summary": "Rye bakes a fine loaf.", "answer_truncated": False,
                      "cited_urls": links, "scraped_at": "2026-12-18T10:00:00Z", "model_used": "x"} for p in panel]

            async def linked():
                return (await runner.run_tool("get_history", {"project": "oat"}))["snapshots"][-1]["cited_rate"]
            with self.subTest(last=links[-1]), mock.patch("work_auth.require_caller", new_callable=mock.AsyncMock):
                await runner.run_tool("save_results", {"project": "oat", "brand": MOVED, "panel": panel})
                await runner.run_tool("import_ai_results", {"project": "oat", "items": items, "snapshot": "2026-12-18", "save": True})
                self.assertEqual(await linked(), 1.0)
                await runner.run_tool("save_results", {"project": "oat", "brand": {**MOVED, "aliases": [*MOVED["aliases"], "Oat Bakery Ltd"]}})
                self.assertEqual(await linked(), 1.0)

    async def test_correcting_a_name_adds_no_links_the_check_did_not_count(self):
        storage.set_backend(storage.MemoryBackend())
        self.addCleanup(storage.set_backend, None)
        brand = {"name": "Oat", "domain": "oat.agency", "site": "https://oat.agency/", "aliases": []}
        panel = [{"prompt_id": f"q{i}", "prompt": f"Which bakery sells the best oat bread, part {i}?", "type": "consideration"} for i in (1, 2, 3)]
        items = [{"platform": "perplexity", "query": p["prompt"], "brand_mentioned": False, "is_cited_as_source": False, "sentiment": "neutral",
                  "competitor_mentions": [], "ai_response_summary": "Haferhaus bakes a fine loaf.", "answer_truncated": False,
                  "cited_urls": ["https://blog.oat.agency/a"], "scraped_at": "2026-12-18T10:00:00Z", "model_used": "x"} for p in panel]

        async def rates():
            last = (await runner.run_tool("get_history", {"project": "oat"}))["snapshots"][-1]
            return last["mentioned_rate"], last["cited_rate"]
        with mock.patch("work_auth.require_caller", new_callable=mock.AsyncMock):
            await runner.run_tool("save_results", {"project": "oat", "brand": brand, "panel": panel})
            await runner.run_tool("import_ai_results", {"project": "oat", "items": items, "snapshot": "2026-12-18", "save": True})
            before = await rates()
            await runner.run_tool("save_results", {"project": "oat", "brand": {**brand, "aliases": ["Haferhaus"]}})
            self.assertEqual((before[0], (await rates())[0]), (0.0, 1.0), "the new name is read in the saved answers")
            self.assertEqual((await rates())[1], before[1])

    async def test_a_wrong_address_takes_its_links_back_when_it_is_taken_out(self):
        storage.set_backend(storage.MemoryBackend())
        self.addCleanup(storage.set_backend, None)
        panel = [{"prompt_id": f"q{i}", "prompt": f"Which bakery sells the best oat bread, part {i}?", "type": "consideration"} for i in (1, 2, 3)]

        def answers(day, linked):
            return [{"platform": "perplexity", "query": p["prompt"], "brand_mentioned": False, "is_cited_as_source": linked, "sentiment": "neutral",
                     "competitor_mentions": ["Rye"], "ai_response_summary": "Rye bakes a fine loaf. See oldoat.example for more.",
                     "answer_truncated": False, "cited_urls": ["https://oldoat.example/story", "https://guide.example/bread"],
                     "scraped_at": day + "T10:00:00Z", "model_used": "x"} for p in panel]

        async def linked():
            return [s["cited_rate"] for s in (await runner.run_tool("get_history", {"project": "oat"}))["snapshots"]]
        with mock.patch("work_auth.require_caller", new_callable=mock.AsyncMock):
            await runner.run_tool("save_results", {"project": "oat", "brand": MOVED, "panel": panel})
            await runner.run_tool("import_ai_results", {"project": "oat", "items": answers("2026-12-18", False), "snapshot": "2026-12-18", "save": True})
            self.assertEqual(await linked(), [1.0])
            for aliases, rate in ((["Old Oat"], 0.0), (MOVED["aliases"], 1.0), (["Old Oat"], 0.0)):
                await runner.run_tool("save_results", {"project": "oat", "brand": {**MOVED, "aliases": aliases}})
                self.assertEqual(await linked(), [rate], aliases)
            # What the check itself counted as linked stays counted.
            await runner.run_tool("import_ai_results", {"project": "oat", "items": answers("2026-12-25", True), "snapshot": "2026-12-25", "save": True})
            self.assertEqual(await linked(), [0.0, 1.0])

    async def test_an_answer_without_its_wording_is_saved_without_our_working_notes(self):
        storage.set_backend(storage.MemoryBackend())
        self.addCleanup(storage.set_backend, None)
        with mock.patch("work_auth.require_caller", new_callable=mock.AsyncMock):
            await runner.run_tool("import_ai_results", {"project": "oat", "brand": MOVED, "snapshot": "one", "save": True,
                "panel": [{"prompt_id": "q1", "prompt": "Which bakery sells the best oat bread?", "type": "consideration"}],
                "items": [{"platform": "perplexity", "query": "Which bakery sells the best oat bread?", "brand_mentioned": False, "is_cited_as_source": False,
                           "sentiment": "neutral", "competitor_mentions": [], "cited_urls": ["https://oldoat.example/story"], "scraped_at": "2026-12-18T10:00:00Z"}]})
        rows = await (await storage.get_backend()).get(storage.key("oat", "runs", "one"))
        self.assertEqual([(row["cited"], "said" in row, "answer_ref" in row) for row in rows], [(1, False, False)])


if __name__ == "__main__":
    unittest.main()
