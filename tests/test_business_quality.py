"""Faults seen on real websites, each repeated on a made-up one: wrong offers, prices without a unit, odd questions, shouting."""
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from business_sites import page, serve  # noqa: E402
import business_category as category  # noqa: E402
import business_country as country  # noqa: E402
import business_names as names  # noqa: E402
import business_offers  # noqa: E402
import site_prices  # noqa: E402
import site_queue  # noqa: E402
import tools  # noqa: E402

HOST = "quillmoor.example"


def html(body, title, description="", extra=""):
    return page(title, body, description=description, head=extra)


def read(pages, max_pages=10):
    with serve(HOST, pages):
        return tools.run_audit(f"https://{HOST}/", max_pages)["business"]


def links(label, items):
    rows = "".join(f'<li><a href="{url}">{name}</a></li>' for url, name in items)
    return f"<nav><ul><li>{label}<ul>{rows}</ul></li></ul></nav>"


def offers(result):
    return [o["name"] for o in result["offers"]]


def prompts(result):
    return [q["prompt"] for q in result["questions"]]


SOFTWARE = "Quillmoor is scheduling software for clinics. Free trial, no card needed."


class NameTests(unittest.TestCase):
    def test_labels_buttons_and_people_are_not_offers(self):
        for wrong in ("Clara Maywood's contact details", "Pricing Plans", "Latest updates", "Installed apps", "Setup",
                      "Requires confirmation", "Activity", "All Merch", "Recommended products"):
            self.assertFalse(names.usable(names.tidy_name(wrong), "Quillmoor"), wrong)
        for right in ("Label printing", "Boiler repair", "Oak tables", "Team calendar", "Covers & cases"):
            self.assertTrue(names.usable(names.tidy_name(right), "Quillmoor"), right)

    def test_shouting_becomes_a_calm_line(self):
        self.assertEqual(names.tidy_name("LEATHER ALTERNATIVES"), "Leather alternatives")
        self.assertEqual(names.tidy_name("SEO AUDITS"), "SEO audits")
        self.assertEqual(names.tidy_name("MVP"), "MVP")

    def test_occasions_gift_cards_and_page_parts_are_not_offers(self):
        for wrong in ("For the kitchen", "Digital Gift Card", "Gift Guides", "Bundle & Save", "Typical activities", "Specialty Services",
                      "Quillmoor vs Boxferry", "(really just", "Recent Restocks", "Alle Tarife im Vergleich", "Prev"):
            self.assertFalse(names.usable(names.tidy_name(wrong), "Quillmoor"), wrong)
        self.assertEqual(names.tidy_name("Oak pen - Oak pen"), "Oak pen")
        self.assertEqual(names.tidy_name("Luxe Enamel - New"), "Luxe Enamel")

    def test_plans_and_other_firms_are_told_apart(self):
        self.assertEqual([names.plan_name(n) for n in ("Standard Features", "Pro plan", "Key features")],
                         ["Standard", "Pro", ""])
        self.assertTrue(names.borrowed("Chrome & Gmail") and names.borrowed("Google Calendar"))
        self.assertFalse(names.borrowed("Team calendar") or names.borrowed("TikTok scraper"))


class OfferTests(unittest.TestCase):
    def test_counters_units_badges_and_icon_letters_stay_out_of_names(self):
        menu = ('<nav><ul><li>Features<ul><li><a href="/features/contacts">Contacts<b>16</b></a></li>'
                '<li><a href="/features/calls"><i>C</i><span>Call notes</span><span>3 lookups</span></a></li>'
                '<li><a href="/features/rotas">Rota planning<!-- --> <!-- -->Overview</a></li></ul></li></ul></nav>')
        self.assertEqual(offers(read({"/": html(menu + "<h1>Clinic diary</h1>", "Quillmoor", SOFTWARE)})),
                         ["Contacts", "Call notes", "Rota planning"])

    def test_app_pictures_demos_and_integrations_are_not_offers(self):
        body = links("Features", [("/features/rotas", "Rota planning"), ("/features/reminders", "Text reminders"),
                                  ("/features/notes", "Call notes"), ("/integrations/google", "Google Calendar"),
                                  ("/demo/leads", "Lead inbox"), ("/examples/dentist", "Dentist list")])
        body += ('<h1>Clinic diary</h1><h2>Features</h2><div aria-hidden="true"><h3>Unread requests</h3><p>Four people '
                 'wait.</p><h3>Quiet rooms</h3><p>Two rooms are free.</p></div>')
        self.assertEqual(offers(read({"/": html(body, "Quillmoor", SOFTWARE)})),
                         ["Rota planning", "Text reminders", "Call notes"])

    def test_feature_lists_of_plans_are_plans(self):
        data = ",".join(f'{{"@type":"Service","name":"{n} Features"}}' for n in ("Free", "Standard", "Plus"))
        schema = f'<script type="application/ld+json">[{data}]</script>'
        out = read({"/": html("<h1>Clinic diary</h1>", "Quillmoor", SOFTWARE, schema)})
        self.assertEqual([(o["name"], o["type"]) for o in out["offers"]],
                         [("Free", "plan"), ("Standard", "plan"), ("Plus", "plan")])

    def test_a_home_page_without_a_products_menu_is_read_by_its_main_sections(self):
        parts = "".join(f"<h3>{name}</h3><p>{line}</p>" for name, line in (
            ("Buyer questions", "See which buyer questions you win and lose."),
            ("Cited sources", "The cited sources an answer was built from."),
            ("Site fixes", "The site fixes that matter, biggest first."),
            ("Weekly reports", "Weekly reports your team can read in a minute.")))
        nav = '<nav><a href="/docs">Docs</a><a href="/login">Sign in</a></nav>'
        out = read({"/": html(f"{nav}<h1>Know what buyers hear</h1><h2>What you get</h2>{parts}", "Quillmoor",
                              "Quillmoor is a free dashboard app for shop owners.")})
        self.assertEqual((out["kind"], offers(out)),
                         ("software", ["Buyer questions", "Cited sources", "Site fixes", "Weekly reports"]))
        people = "".join(f"<h3>{n}</h3><p>Runs the shop floor and the till.</p>" for n in ("Ada", "Bram", "Cleo", "Dora"))
        out = read({"/": html(f"{nav}<h1>Know what buyers hear</h1><h2>Hello</h2>{people}", "Quillmoor", SOFTWARE)})
        self.assertEqual(offers(out), [])
        self.assertIn("offers", out["missing"])

    def test_menu_entries_with_pages_below_them_are_the_parts_of_a_firm(self):
        rows = [(f"/{part}{sub}", name) for part, name in (("conveyancing", "Conveyancing"), ("wills", "Wills and trusts"))
                for sub, name in (("", name), ("/fees", "Our fees"), ("/steps", "How long it takes"), ("/team", "Who does it"))]
        out = read({"/": html(links("Menu", rows) + "<h1>Solicitors in Leeds</h1>", "Quillmoor Solicitors")})
        self.assertEqual(sorted((o["name"], o["type"]) for o in out["offers"]),
                         [("Conveyancing", "service"), ("Wills and trusts", "service")])


    def test_one_thing_in_three_colours_is_one_offer(self):
        cards = "".join(f'<div><h3><a href="/products/n{n}">Field notebook - {c}</a></h3><p>$28</p></div>'
                        for n, c in enumerate(("Fig", "Slate", "Forest")))
        cards += '<div><h3><a href="/products/pen">Hex pen</a></h3><p>$85</p></div>'
        out = read({"/": html(f'<h1>Notebooks</h1><a href="/cart">Cart</a>{cards}', "Quillmoor shop", "Buy paper goods.")})
        self.assertEqual(sorted(offers(out)), ["Field notebook", "Hex pen"])

    def test_customers_in_a_solutions_menu_are_not_features(self):
        menu = links("Solutions", [("/hotels", "Quillmoor for hotels"), ("/sector-retail", "Retail"),
                                   ("/construction", "Construction"), ("/advice", "Law")])
        menu += links("Features", [("/features/rotas", "Rota planning"), ("/features/notes", "Call notes")])
        out = read({"/": html(menu + "<h1>Clinic diary</h1>", "Quillmoor", SOFTWARE)})
        self.assertEqual(offers(out), ["Rota planning", "Call notes"])
        self.assertIn("construction", [a["name"] for a in out["audiences"]])

    def test_a_list_of_the_best_tools_names_other_firms_products(self):
        data = ",".join(f'{{"@type":"SoftwareApplication","name":"{n}","url":"https://{n.lower()}.example/"}}'
                        for n in ("Boxferry", "Crateline", "Dockwell"))
        page_data = f'<script type="application/ld+json">[{data}]</script>'
        out = read({"/": html('<a href="/best-tools">Best tools</a><h1>Clinic diary</h1>', "Quillmoor", SOFTWARE),
                    "/best-tools": html("<h1>Best clinic diaries compared</h1>", "Best tools", "", page_data)})
        self.assertEqual(offers(out), [])


    def test_a_short_name_takes_the_words_of_its_own_address(self):
        cards = "".join(f'<h3><a href="/products/coffee-press-{s}">{n}</a></h3><p>${p}</p>'
                        for s, n, p in (("steel", "Steel", 90), ("original", "Original", 40)))
        out = read({"/": html(f'<h1>Coffee</h1><a href="/cart">Cart</a>{cards}', "Quillmoor shop", "Buy a coffee press.")})
        self.assertEqual(offers(out), ["Coffee press steel", "Coffee press original"])

    def test_drawn_icons_are_not_words(self):
        menu = links("Features", [("/features/a", '<span class="material-symbols">shopping_cart</span>Order desk'),
                                  ("/features/b", '<i class="material-icons">school</i>Class lists')])
        self.assertEqual(offers(read({"/": html(menu + "<h1>Clinic diary</h1>", "Quillmoor", SOFTWARE)})),
                         ["Order desk", "Class lists"])


class CopyTests(unittest.TestCase):
    def test_the_same_site_in_another_language_adds_nothing(self):
        german = page("Funktionen", links("Funktionen", [("/de/features/a", "Dienstplan"), ("/de/features/b", "Notizen")]),
                      lang="de")
        nav = links("Features", [("/features/rotas", "Rota planning"), ("/features/notes", "Call notes")])
        out = read({"/": html(nav + '<h1>Clinic diary</h1><a href="/de/features">Deutsch</a>', "Quillmoor", SOFTWARE),
                    "/de/features": german})
        self.assertEqual(offers(out), ["Rota planning", "Call notes"])

    def test_translated_pages_are_read_last(self):
        self.assertTrue(site_queue.translated("https://quillmoor.example/de/preise", "en-GB"))
        self.assertFalse(site_queue.translated("https://quillmoor.example/en/pricing", "en-GB"))
        self.assertFalse(site_queue.translated("https://quillmoor.example/design/pricing", "en"))


class PriceTests(unittest.TestCase):
    def test_a_price_keeps_its_unit_or_is_not_shown(self):
        for text, price in (("$0.75 / 1,000 results", "$0.75 / 1,000 results"), ("$25 per user per month",
                            "$25 / user / month"), ("$12 / user / month", "$12 / user / month"), ("$49 once", "$49 once")):
            self.assertEqual(site_prices.read(text)[0], price)
        self.assertEqual(site_prices.read("$0.75 per 1K")[0], "")
        self.assertEqual(site_prices.read("7 Reviews $150.00 Sold out")[0], "$150")
        self.assertEqual(site_prices.with_payer("$12 / month", "Pro $9 per user per month"), "$12 / user / month")
        for page_text in ("Pro $9 per month", "Pro $9 per user per month. Team $90 per month"):
            self.assertEqual(site_prices.with_payer("$12 / month", page_text), "$12 / month")

    def test_software_without_a_readable_unit_shows_no_price(self):
        def plans(line):
            body = "".join(f"<h3>{n}</h3><p>${p}{line}</p>" for n, p in (("Starter", 12), ("Pro", 40)))
            out = read({"/": html('<a href="/pricing">Pricing</a><h1>Clinic diary</h1>', "Quillmoor", SOFTWARE),
                        "/pricing": html("<h1>Pricing</h1>" + body, "Pricing", SOFTWARE)})
            return [(o["name"], o["price"]) for o in out["offers"]]
        self.assertEqual(plans(" per user per month"), [("Starter", "$12 / user / month"), ("Pro", "$40 / user / month")])
        self.assertTrue(all(price == "" for _, price in plans("")))


    def test_billed_annually_says_when_not_how_much(self):
        plan = {"price": "$9", "detail": "", "name": "Starter (billed annually)"}
        self.assertEqual(business_offers._billed(plan)[:2], ("Starter", "$9"))
        self.assertEqual(business_offers._billed({**plan, "name": "Starter (billed monthly)"})[:2], ("Starter", "$9 / month"))


class CategoryTests(unittest.TestCase):
    def said(self, text, brand="Quillmoor"):
        return [phrase for phrase, _, _ in category.in_text(text, brand)]

    def test_what_a_business_calls_itself(self):
        for text, phrase in (("Quillmoor is scheduling software for clinics", "scheduling software"),
                             ("The leading content marketing agency", "content marketing agency"),
                             ("Veteran-owned energy consulting firm", "energy consulting firm"),
                             ("Free online form builder", "form builder"), ("A sales and newsletter CRM", "sales and newsletter CRM"),
                             ("Build it with Quillmoor\u2019s video conferencing API", "video conferencing API"),
                             ("An easy, doc\u2011style form builder", "form builder")):
            self.assertEqual(self.said(text), [phrase])

    def test_customers_and_empty_words_are_not_the_business(self):
        for text in ("Billing for small law firms", "Connect your booking app", "The best platform", "Our new company",
                     "Looking for a nearby developer?", "Restaurant marketing made simple",
                     "Plan, build and review software"):
            self.assertEqual(self.said(text), [], text)


class QuestionTests(unittest.TestCase):
    def test_software_is_asked_about_by_what_it_is(self):
        body = links("Features", [("/features/pulse", "Pulse"), ("/features/reminders", "Get text reminders"),
                                  ("/features/rotas", "Rota planning")]) + "<h1>Scheduling software for clinics</h1>"
        out = read({"/": html(body, "Quillmoor: scheduling software", SOFTWARE)})
        self.assertEqual(out["topics"], ["scheduling software"])
        self.assertEqual(prompts(out)[0], "What is the best scheduling software?")
        self.assertIn("Which scheduling software would you recommend for clinics?", prompts(out))
        self.assertFalse([p for p in prompts(out) if "ulse" in p or "eminders" in p or "ota" in p])

    def test_services_are_asked_about_with_the_firm_and_the_place(self):
        body = links("Services", [("/services/boiler-repair", "Boiler repair"), ("/services/other", "Other services"),
                                  ("/services/product", "Product & technical")])
        schema = ('<script type="application/ld+json">{"@type":"Plumber","name":"Quillmoor","telephone":"+44 113 496 0000",'
                  '"address":{"addressLocality":"Leeds","addressCountry":"GB"}}</script>')
        out = read({"/": html(body + "<h1>Plumber in Leeds</h1>", "Quillmoor", "Quillmoor is a plumber in Leeds.", schema)})
        self.assertEqual(prompts(out), ["What is the best plumber in Leeds?", "How do I choose the right plumber?",
                                        "Which plumber in Leeds would you recommend for boiler repair?"])

    def test_shops_are_asked_about_by_range_in_the_right_number(self):
        items = [("/collections/tables", "OAK TABLES"), ("/collections/wax", "Beeswax polish"),
                 ("/collections/made", "Gifts of making"), ("/collections/travel", "Travel"),
                 ("/collections/dawn", "The Dawn Range")]
        body = links("Shop", items) + '<h1>Oak tables and beeswax polish</h1><a href="/cart">Cart</a><p>We make oak ' \
            "tables and beeswax polish by hand in a small workshop.</p>"
        out = read({"/": html(body, "Quillmoor shop", "Buy oak tables online. Free delivery.")})
        self.assertEqual(prompts(out), ["What are the best oak tables?", "What is the best beeswax polish?",
                                        "What should I look for when buying oak tables?"])

    def test_nothing_certain_means_no_question(self):
        out = read({"/": html("<h1>Make it happen</h1><p>We bring people together and let them shine every day.</p>",
                              "Quillmoor", "Good things take time.")})
        self.assertEqual((out["questions"], out["topics"], out["offers"]), ([], [], []))
        self.assertLessEqual({"questions", "topics", "offers", "kind"}, set(out["missing"]))


class CustomerTests(unittest.TestCase):
    def test_the_firms_own_teams_are_not_its_customers(self):
        body = '<a href="/about-us/our-teams/disputes-team">Disputes team</a><a href="/about-us/our-teams/wills-team">Wills team</a>'
        out = read({"/": html(f"<nav>{body}</nav><h1>Law firm in Leeds</h1>", "Quillmoor law firm", "Advice for families.")})
        self.assertEqual([a["name"] for a in out["audiences"]], ["families"])


class LanguageTests(unittest.TestCase):
    def test_a_number_on_a_page_of_terms_is_another_firms(self):
        out = read({"/": html('<h1>Biscuits</h1><a href="/terms">Terms</a>', "Quillmoor"),
                    "/terms": html("<h1>Terms</h1><p>Hosting: +39 02 5550 1234</p>", "Terms")})
        self.assertIsNone(out["country"])

    def test_made_in_a_country_is_not_a_place_it_serves(self):
        out = read({"/": html("<h1>Socks</h1>", "Quillmoor", "Wool socks for hiking, made in the USA.")})
        self.assertEqual(out["places"], [])

    def test_english_product_names_do_not_make_a_page_czech(self):
        text = "Men's Runner NZ. Women's Tree Glider. Runner Pro. To the hills. A new day. Kid's Dasher Pro. " * 12
        facts = {"text": text, "paragraphs": [], "blocks": []}
        found = country.language([{"lang": "en-US", "facts": facts, "url": "/", "title": "", "description": "", "h1": []}])
        self.assertEqual(found["code"], "en")


if __name__ == "__main__":
    unittest.main()
