"""What a site check says about the business: name, offers, prices, country, customers. Made-up sites only."""
import json
import os
import sys
import time
import unittest
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from business_sites import DALE, HOSTILE, INJECTION, MAPLE, PIGEON, SITES, STALL, ld, page, serve  # noqa: E402
import business  # noqa: E402
import site_audit as sa  # noqa: E402
import tools  # noqa: E402

KEYS = {"host", "site", "name", "name_source", "other_names", "icon", "summary", "summary_url", "kind", "offers",
        "audiences",
        "places", "country", "language", "rivals", "profiles", "topics", "questions", "missing", "pages", "ai"}
OFFER = {"name", "type", "detail", "price", "url", "source"}
LIMITS = {"other_names": 5, "offers": 12, "audiences": 6, "places": 6, "rivals": 10, "profiles": 10, "topics": 10,
          "questions": 10, "pages": 8}
NEVER_AN_OFFER = {"log in", "learn more", "blog", "cookie policy", "privacy policy", "about us", "contact", "home",
                  "sale", "shop all", "account",
                  "customers", "work", "our process", "discover", "deliver", "reviews", "contact sales", "get started",
                  "portland", "seattle"}


def audit(host, path="/", pages=None, max_pages=15):
    with serve(host, pages or SITES[host]) as served:
        out = tools.run_audit(f"https://{host}{path}", max_pages)
    return out, served.seen


def facts(host, path="/", pages=None):
    return audit(host, path, pages)[0]["business"]


def names(rows):
    return [row["name"] for row in rows]


class ShapeTests(unittest.TestCase):
    """Every made-up site gives the agreed shape, inside the agreed limits, with only its own pages as proof."""

    def test_every_site_keeps_the_agreed_shape(self):
        for host in SITES:
            out = facts(host)
            with self.subTest(host=host):
                self.assertEqual(set(out), KEYS)
                self.assertEqual((out["host"], out["site"]), (host, "https://" + host))
                for key, limit in LIMITS.items():
                    self.assertLessEqual(len(out[key]), limit, key)
                self.assertTrue(all(set(o) == OFFER for o in out["offers"]))
                self.assertIn(out["kind"], ("software", "shop", "local", "services", "publisher", ""))
                self.assertIn(out["name_source"], ("schema", "site", "address"))
                self.assertLessEqual(len(out["summary"]), 240)
                self.assertNotIn("\n", out["summary"])

    def test_empty_facts_are_named_as_missing(self):
        for host in SITES:
            out = facts(host)
            empty = {k for k in KEYS - {"missing", "ai", "host", "site", "pages", "name", "name_source", "summary_url"}
                     if not out[k]}
            self.assertEqual(set(out["missing"]), empty, host)

    def test_proof_addresses_belong_to_the_site(self):
        for host in SITES:
            out = facts(host)
            urls = [o["url"] for k in ("offers", "audiences", "places", "rivals")
                    for o in out[k]] + out["pages"] + [out["summary_url"]]
            for url in filter(None, urls):
                self.assertTrue(url.startswith(f"https://{host}/") or url == f"https://{host}", url)

    def test_menu_words_slogans_and_the_brand_are_never_offers(self):
        for host in SITES:
            out = facts(host)
            for offer in out["offers"]:
                self.assertNotIn(offer["name"].casefold(), NEVER_AN_OFFER, host)
                self.assertNotEqual(offer["name"].casefold(), out["name"].casefold())
            self.assertEqual(len({n.casefold() for n in names(out["offers"])}), len(out["offers"]), host)

    def test_questions_never_name_the_brand(self):
        for host in SITES:
            out = facts(host)
            for question in out["questions"]:
                self.assertEqual(set(question), {"prompt", "type", "topic"})
                self.assertNotIn(out["name"].casefold(), question["prompt"].casefold())


class SoftwareTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.out = facts("parcelpigeon.example")

    def test_who_it_is(self):
        self.assertEqual((self.out["name"], self.out["name_source"], self.out["kind"]),
                         ("Parcel Pigeon", "schema", "software"))
        self.assertEqual(self.out["summary"], "Shipping software for online stores. Print labels, track orders and "
                                              "handle returns in one place.")
        self.assertEqual(self.out["icon"], "https://parcelpigeon.example/favicon.svg")

    def test_features_come_from_the_menu_and_plans_carry_their_price(self):
        offers = {o["name"]: o for o in self.out["offers"]}
        self.assertEqual(set(offers), {"Label printing", "Returns portal", "Order tracking", "Starter", "Growth",
                                       "Enterprise"})
        self.assertEqual((offers["Starter"]["type"], offers["Starter"]["price"]), ("plan", "$19 / month"))
        self.assertEqual(offers["Growth"]["price"], "$49 / month")
        self.assertEqual((offers["Enterprise"]["price"], offers["Enterprise"]["url"]),
                         ("", "https://parcelpigeon.example/pricing"))
        self.assertEqual((offers["Label printing"]["type"], offers["Label printing"]["source"]), ("feature", "menu"))
        self.assertEqual(offers["Label printing"]["detail"], "Print every carrier label from one screen")

    def test_customers_rivals_and_profiles(self):
        self.assertIn("online stores", names(self.out["audiences"]))
        self.assertEqual(sorted(names(self.out["rivals"])), ["Boxferry", "Crateline"])
        self.assertTrue(all(r["why"] for r in self.out["rivals"]))
        self.assertEqual({p["kind"] for p in self.out["profiles"]}, {"linkedin", "x", "github"})
        self.assertNotIn("intent", json.dumps(self.out["profiles"]))

    def test_country_and_language_say_why(self):
        self.assertEqual((self.out["country"]["code"], self.out["country"]["name"]), ("us", "United States"))
        self.assertTrue(self.out["country"]["why"])
        self.assertEqual((self.out["language"]["code"], self.out["language"]["name"]), ("en", "English"))

    def test_topics_are_searches_not_plan_names(self):
        self.assertEqual(self.out["topics"], ["shipping software"])
        self.assertTrue(self.out["questions"])


class ShopTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.out = facts("fernandfable.example")

    def test_ranges_first_then_products_with_prices(self):
        offers = {o["name"]: o for o in self.out["offers"]}
        self.assertEqual(self.out["kind"], "shop")
        self.assertEqual((self.out["name"], self.out["name_source"]), ("Fern & Fable", "site"))
        self.assertEqual(names(self.out["offers"])[:3], ["Soap bars", "Bath salts", "Gift sets"])
        self.assertEqual(offers["Soap bars"]["type"], "category")
        self.assertEqual((offers["Sea salt soak"]["type"], offers["Sea salt soak"]["price"],
                          offers["Sea salt soak"]["source"]),
                         ("product", "£12", "schema"))
        self.assertEqual(self.out["country"]["code"], "gb")


class LocalTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.out = facts("maplelane.example")

    def test_a_bakery_with_an_address(self):
        self.assertEqual((self.out["name"], self.out["other_names"], self.out["kind"]),
                         ("Maple Lane Bakery", ["Maple Lane"], "local"))
        self.assertEqual(self.out["summary"], "Bread and cakes baked to order in Leeds.")
        self.assertEqual(self.out["country"]["code"], "gb")
        self.assertIn("address", self.out["country"]["why"].lower())
        self.assertIn("Leeds", names(self.out["places"]))
        self.assertIn("Harrogate", names(self.out["places"]))

    def test_its_bakes_with_prices(self):
        offers = {o["name"]: o for o in self.out["offers"]}
        self.assertEqual((offers["Wedding cakes"]["price"], offers["Wedding cakes"]["source"]), ("£180", "schema"))
        self.assertEqual(offers["Wedding cakes"]["url"], "https://maplelane.example/wedding-cakes")
        self.assertEqual(offers["Sourdough loaf"]["price"], "£4.20")
        self.assertNotIn("Opening hours", offers)

    def test_questions_ask_about_the_town(self):
        self.assertIn("wedding cakes", self.out["topics"])
        self.assertTrue(any("Leeds" in q["prompt"] for q in self.out["questions"]))


class ServiceTests(unittest.TestCase):
    def test_an_agency_with_no_page_data(self):
        out = facts("northlight.example")
        self.assertEqual((out["name"], out["kind"]), ("Northlight Studio", "services"))
        self.assertEqual(names(out["offers"]), ["Brand Identity", "Web Design", "Packaging Design"])
        self.assertTrue(all(o["type"] == "service" for o in out["offers"]))
        self.assertEqual({p["name"] for p in out["places"]} & {"Portland", "Seattle"}, {"Portland", "Seattle"})
        self.assertEqual(out["country"]["code"], "us")
        self.assertTrue(any("startups" in a for a in names(out["audiences"])))

    def test_poor_markup_and_no_page_data(self):
        out = facts("daleplumbing.example")
        offers = {o["name"].casefold(): o for o in out["offers"]}
        self.assertEqual(out["name"], "Dale Plumbing")
        self.assertEqual(set(offers), {"boiler repair", "drain cleaning", "bathroom fitting"})
        self.assertEqual(offers["boiler repair"]["price"], "€80")
        self.assertEqual(offers["bathroom fitting"]["price"], "from €2,400")
        self.assertEqual(out["country"]["code"], "ie")
        self.assertIn("plumbers in Galway", out["summary"])

    def test_one_page_site(self):
        out = facts("wrendogwalking.example")
        self.assertEqual(names(out["offers"]), ["Group walks", "Solo walks", "Home visits"])
        self.assertEqual(out["offers"][0]["price"], "£14")
        self.assertEqual((out["name"], out["country"]["code"]), ("Wren Dog Walking", "gb"))


class OtherLanguageTests(unittest.TestCase):
    def test_a_german_shop_keeps_its_own_words(self):
        out = facts("holzwerkbrandt.example")
        offers = {o["name"]: o for o in out["offers"]}
        self.assertEqual(out["name"], "Holzwerk Brandt")
        self.assertEqual(set(offers), {"Esstische", "Stühle", "Regale"})
        self.assertEqual(offers["Esstische"]["price"], "ab 1.290 €")
        self.assertEqual((out["language"]["code"], out["country"]["code"]), ("de", "de"))
        self.assertEqual(out["questions"], [], "questions are written in English only")
        self.assertIn("Esstische", out["topics"])

    def test_a_wrong_language_tag_is_corrected_from_the_words(self):
        german = {k: v.replace('<html lang="de">', '<html lang="en">') for k,
                  v in SITES["holzwerkbrandt.example"].items()}
        self.assertEqual(facts("holzwerkbrandt.example", pages=german)["language"]["code"], "de")


class SharedHostTests(unittest.TestCase):
    def test_a_page_on_a_shared_host_is_read_as_its_own_business(self):
        out = facts("stallside.example", "/makers/hazel-pots", STALL)
        self.assertEqual((out["host"], out["site"]),
                         ("stallside.example", "https://stallside.example/makers/hazel-pots"))
        self.assertEqual(out["name"], "Hazel Pots")
        self.assertEqual(sorted(names(out["offers"])), ["Fern planter", "Speckled mug"])
        self.assertEqual(out["summary"], "Hand-thrown mugs, bowls and planters from a small studio in Totnes.")
        self.assertNotIn("Seller insurance", json.dumps(out))
        self.assertEqual(out["profiles"], [], "the host's own profiles are not this maker's")

    def test_a_deep_page_of_an_ordinary_site_still_means_the_whole_site(self):
        out = facts("parcelpigeon.example", "/pricing", PIGEON)
        self.assertEqual((out["site"], out["name"]), ("https://parcelpigeon.example", "Parcel Pigeon"))


class HostileTests(unittest.TestCase):
    def test_page_text_stays_short_plain_data(self):
        began = time.thread_time()
        out = facts("bramtools.example")
        self.assertLess(time.thread_time() - began, 20)
        text = json.dumps(out, ensure_ascii=False)
        self.assertLess(len(text), 12000)
        for bad in ("javascript:", "evil.example", "127.0.0.1", "user:pw", "<script", "onerror", "\u202e", "\x07",
                    "\x00"):
            self.assertNotIn(bad, text)
        self.assertNotIn(INJECTION, names(out["offers"]) + [out["name"]])
        self.assertIn("Tool hire", names(out["offers"]))
        self.assertEqual(out["icon"], "")

    def test_a_reader_that_breaks_never_breaks_the_site_check(self):
        with mock.patch.object(business, "build", side_effect=RuntimeError("boom")), self.assertLogs("citebase",
            "WARNING"):
            out, _ = audit("maplelane.example", pages=MAPLE)
        self.assertEqual(out["status"], "ok")
        self.assertEqual((out["business"]["name"], out["business"]["name_source"]), ("Maplelane", "address"))
        self.assertEqual(set(out["business"]), KEYS)


class AuditContractTests(unittest.TestCase):
    def test_every_problem_says_how_to_fix_it(self):
        out, _ = audit("daleplumbing.example", pages=DALE)
        self.assertTrue(out["problems"])
        for problem in out["problems"]:
            self.assertIsInstance(problem["how_to_fix"], str, problem["check"])
            self.assertTrue(problem["how_to_fix"].endswith("."), problem["check"])

    def test_an_unreadable_site_has_no_business(self):
        with mock.patch.object(tools.sa, "crawl", return_value={
                "origin": "https://x.example", "start": "https://x.example", "crawled": 1, "signals": {},
                "pages": [{"url": "https://x.example/", "status": 403}]}):
            self.assertIsNone(tools.run_audit("https://x.example")["business"])

    def test_the_page_limit_and_robots_rules_still_hold(self):
        with serve("parcelpigeon.example", PIGEON, robots="User-agent: *\nDisallow: /features/\n") as served:
            tools.run_audit("https://parcelpigeon.example", 6)
        self.assertLessEqual(len(set(served.seen)), 6)
        self.assertFalse([p for p in served.seen if p.startswith("/features/")])

    def test_pages_that_explain_the_business_are_read_early(self):
        many = {**MAPLE, "/": MAPLE["/"].replace("</main>", "".join(f'<a href="/a-news-{i}">News {i}</a>'
                                                                    for i in range(60)) + "</main>"),
                **{f"/a-news-{i}": page(f"News {i}", "<h1>News</h1>") for i in range(60)}}
        with serve("maplelane.example", many) as served:
            tools.run_audit("https://maplelane.example", 6)
        self.assertTrue({"/menu", "/about", "/contact"} <= set(served.seen), served.seen)

    def test_offers_on_a_site_with_nothing_to_sell_stay_empty(self):
        blog = {"/": page("Notes on rain", '<h1>Notes on rain</h1><h2>Why rain smells</h2><p>It is the '
                                           'soil.</p><h2>Rain in March</h2><a href="/2024/03/rain">Read more</a>',
                          nav='<nav><a href="/about">About</a><a href="/archive">Archive</a></nav>',
                          head=ld({"@type": "WebSite", "name": "Notes on rain"}))}
        out = facts("rainnotes.example", pages=blog)
        self.assertEqual(out["offers"], [])
        self.assertIn("offers", out["missing"])


if __name__ == "__main__":
    unittest.main()
