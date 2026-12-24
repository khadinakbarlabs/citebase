"""Whose name and address an answer is about: a page on a shared site is never scored on the site's own fame."""
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "connector"), str(ROOT / "scripts")]
import brand_scope as scope
import citation_loop as cl
import importer
import wording

SHARED = {"name": "Leadlark", "domain": "apify.com", "site": "https://apify.com/maker/leadlark"}
SUBDOMAIN = {"name": "Northpine", "domain": "store.northpine.example", "site": "https://store.northpine.example/"}


class OwnAddressTests(unittest.TestCase):
    def test_a_page_on_a_shared_site_owns_only_its_folder(self):
        for site, folder in (("https://apify.com/maker/leadlark", "/maker/leadlark"), ("etsy.com/shop/Leadlark/", "/shop/leadlark"),
                             ("https://www.amazon.co.uk/stores/leadlark", "/stores/leadlark"),
                             ("https://play.google.com/store/apps/details?hl=en&id=com.Leadlark.app", "/store/apps/details?id=com.leadlark.app"),
                             ("https://agency.example/clients/leadlark?x=1", "/clients/leadlark")):
            self.assertEqual(scope.own({"name": "Leadlark", "site": site})[1], folder, site)

    def test_a_page_named_only_in_the_question_part_is_not_the_whole_store(self):
        app = {"name": "Leadlark", "site": "https://play.google.com/store/apps/details?id=com.leadlark.app"}
        for url, yours in (("https://play.google.com/store/apps/details?id=com.leadlark.app&hl=de", True),
                           ("https://play.google.com/store/apps/details?id=com.rival", False),
                           ("https://play.google.com/store/apps/details", False)):
            self.assertEqual(scope.is_own_link(url, app), yours, url)
        for site in ("https://facebook.com/profile.php?id=100", "https://www.youtube.com/watch?v=aB1", "marketplace.visualstudio.com/items?itemName=a.b"):
            self.assertIn("?", scope.own({"name": "Leadlark", "site": site})[1], site)
        # Without the part that says which one, no link there can be called theirs.
        for site in ("https://play.google.com/store/apps", "https://facebook.com/profile.php", "https://www.youtube.com/watch"):
            self.assertIsNone(scope.own({"name": "Leadlark", "site": site})[1], site)

    def test_a_shared_site_stays_shared_with_a_word_in_front(self):
        for site, folder in (("https://uk.linkedin.com/company/acme-labs", "/company/acme-labs"),
                             ("https://m.facebook.com/pages/Acme/123", "/pages/acme/123"),
                             ("https://itunes.apple.com/us/app/acme/id1", "/us/app/acme/id1")):
            brand = {"name": "Acme Labs", "site": site}
            self.assertEqual(scope.own(brand)[1], folder, site)
            for text in ("LinkedIn is the best option.", "Facebook is the best option.", "iTunes is the best option."):
                self.assertFalse(wording.read(text, brand)["named"], (site, text))
        people = {"name": "Acme Labs", "site": "https://uk.linkedin.com/company/acme-labs"}
        self.assertTrue(scope.is_own_link("https://www.linkedin.com/company/acme-labs/about", people))
        self.assertFalse(scope.is_own_link("https://de.linkedin.com/company/bravo", people))
        # The shared site's own business, and a shop whose word in front is its own.
        self.assertEqual(scope.own({"name": "Apify", "site": "https://docs.apify.com"}), ("docs.apify.com", ""))
        self.assertEqual(scope.own({"name": "Northpine", "site": "https://northpine.etsy.com"}), ("northpine.etsy.com", ""))

    def test_a_language_home_page_is_the_whole_website(self):
        brand = {"name": "HP", "site": "https://hp.com/us-en/home"}
        self.assertEqual(scope.own(brand), ("hp.com", ""))
        self.assertTrue(scope.is_own_link("https://support.hp.com/x", brand))
        self.assertEqual(scope.own({"name": "Zz", "site": "https://leadlark.example/index.php/home"}), ("leadlark.example", ""))
        self.assertEqual(scope.own({"name": "Zz", "site": "https://agency.example/en/clients/zz"})[1], "/en/clients/zz")

    def test_an_address_with_other_letters_is_an_address(self):
        brand = {"name": "Müller", "site": "https://www.müller.example/"}
        self.assertEqual(scope.own(brand), ("müller.example", ""))
        self.assertIn("müller.example", scope.address_terms(brand))
        self.assertTrue(scope.is_own_link("https://xn--mller-kva.example/laden", brand))

    def test_a_website_of_its_own_stays_whole(self):
        for site in ("https://leadlark.example/", "https://leadlark.example/en", "https://www.leadlark.example/pricing",
                     "https://getleadlark.example/us/home", "https://penpost.example/shop", "leadlark.myshopify.com"):
            self.assertEqual(scope.own({"name": "Leadlark", "site": site})[1], "", site)
        self.assertEqual(scope.own({"name": "Apify", "domain": "apify.com"}), ("apify.com", ""))
        self.assertEqual(scope.own({"domain": "leadlark.example"}), ("leadlark.example", ""))

    def test_a_shared_site_without_a_page_owns_nothing_there(self):
        brand = {"name": "Leadlark", "domain": "apify.com", "site": "https://apify.com/"}
        self.assertEqual(scope.own(brand), ("apify.com", None))
        self.assertEqual(scope.address_terms(brand), [])
        self.assertFalse(scope.is_own_link("https://apify.com/store", brand))

    def test_the_folder_is_found_when_only_the_domain_field_holds_it(self):
        self.assertEqual(scope.own({"name": "Leadlark", "domain": "apify.com/maker/leadlark"}), ("apify.com", "/maker/leadlark"))

    def test_the_word_that_can_be_a_name(self):
        for host, word in (("store.northpine.example", "northpine"), ("blog.northpine.co.uk", "northpine"),
                           ("app.mailotter.com", "mailotter"), ("mailotter.com", "mailotter"), ("gemini.google.com", "gemini"),
                           ("northpine.myshopify.com", "northpine"), ("shop.app", ""), ("store.example", ""), ("ab.example", "")):
            self.assertEqual(scope.label(host), word, host)

    def test_links(self):
        for url, yours in (("https://apify.com/maker/leadlark", True), ("https://www.apify.com/maker/leadlark/reviews?x=1", True),
                           ("https://apify.com/maker/leadlark-2", False), ("https://apify.com/other/tool", False),
                           ("apify.com", False), ("not a link", False), (None, False)):
            self.assertEqual(scope.is_own_link(url, SHARED), yours, url)
        self.assertTrue(scope.is_own_link("https://help.leadlark.example/x", {"name": "Leadlark", "domain": "leadlark.example"}))
        self.assertFalse(scope.is_own_link("https://notleadlark.example", {"name": "Leadlark", "domain": "leadlark.example"}))


class ScoringTests(unittest.TestCase):
    def test_the_host_is_never_the_brand(self):
        said = wording.read("Apify is the best option for this. See https://apify.com/store.", SHARED)
        self.assertEqual(said, {"named": False, "recommended": False, "quote": "", "judged": True})
        self.assertTrue(wording.read("Leadlark is the best option for this.", SHARED)["recommended"])
        self.assertTrue(wording.read("Try apify.com/maker/leadlark for that.", SHARED)["named"])

    def test_a_general_word_in_front_is_never_the_brand(self):
        self.assertFalse(wording.read("Download Monzo from the App Store.", SUBDOMAIN)["named"])
        self.assertTrue(wording.read("Northpine is a good shop.", SUBDOMAIN)["named"])
        self.assertTrue(wording.read("Look at store.northpine.example.", SUBDOMAIN)["named"])

    def test_questions_may_name_the_host(self):
        panel = [{"prompt_id": "q1", "prompt": "Which Apify tool finds leads?", "type": "awareness"}]
        self.assertEqual(cl.panel_warnings(panel, SHARED), [])
        self.assertEqual(cl.brand_terms(SHARED), ["leadlark", "apify.com/maker/leadlark"])

    def test_another_page_on_the_shared_site_is_not_your_link(self):
        panel = [{"prompt_id": "q1", "prompt": "Which tool finds leads?", "type": "awareness"}]
        base = {"platform": "chatgpt", "query": "Which tool finds leads?", "brand_mentioned": True, "sentiment": "neutral",
                "ai_response_summary": "Leadlark and others can do this.", "is_cited_as_source": True}
        for urls, cited in ((["https://apify.com/other/tool"], False), (["https://apify.com/maker/leadlark"], True), ([], False)):
            row = importer.convert([{**base, "cited_urls": urls}], panel, "r1", SHARED)["runs"][0]
            self.assertEqual(bool(row["cited"]), cited, urls)
        google = {"query": "Which tool finds leads?", "responseText": "Apify has many tools.", "searchId": "1",
                  "citations": [{"url": "https://apify.com/other/tool", "position": 1}]}
        row = importer.convert([google], panel, "r1", SHARED)["runs"][0]
        self.assertFalse(row["cited"] or row["mentioned"] or row["recommended"])


if __name__ == "__main__":
    unittest.main()
