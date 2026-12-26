"""Facts that once were wrong: the language, the kind of site, its town, its buyers and what it sells. All sites are made up."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from business_sites import ld, page, serve  # noqa: E402
import business_country  # noqa: E402
import business_kind  # noqa: E402
import business_offers as offers  # noqa: E402
import business_places as places  # noqa: E402
import site_words as sw  # noqa: E402
import tools  # noqa: E402
import work_onboarding as onboarding  # noqa: E402

ARABIC = "نقدم أفضل الخدمات لجميع العملاء في المدينة مع ضمان الجودة والسرعة في التنفيذ "
URDU = "ہمارے اسکول میں بچوں کے لیے بہترین تعلیم اور تربیت کا انتظام ہے اور داخلے جاری ہیں "
PERSIAN = "ما بهترین چای و قهوه را با قیمت مناسب به مشتریان خود در سراسر کشور می‌فروشیم و پشتیبانی می‌کنیم "
RUSSIAN = "Мы продаём мебель для дома и офиса, быстрая доставка по всей стране, новые столы и стулья "
UKRAINIAN = "Ми продаємо меблі для дому та офісу, швидка доставка по всій країні, нові столи і стільці "
BULGARIAN = "Ние продаваме мебели за дома и офиса, бърза доставка в цялата страна, където и да сте, ъглови дивани "
NORWEGIAN = "Vi selger sykler og hjelmer til hele familien. Hva er best for deg? Kom innom etter jobb, det er mye å se nå. "
DANISH = "Vi sælger cykler og hjelme til hele familien. Hvad er bedst for dig? Kom forbi efter arbejde, der er meget at se nu. "
SLOVAK = "Predávame bicykle pre celú rodinu a prilby, ktoré sú na sklade. Naše služby sa vám budú páčiť, ako aj ceny. "


def language(text, lang=""):
    facts = {"text": text * 6}
    return business_country.language([{"title": "", "description": "", "lang": lang, "facts": facts}])


def read(pages, host="northwind.test", max_pages=14):
    with serve(host, pages):
        return tools.run_audit(f"https://{host}/", max_pages)["business"]


def names(result, field="offers"):
    return [row["name"] for row in result[field]]


def links(*rows):
    return "<nav><ul>" + "".join(f"<li><a href='{url}'>{name}</a></li>" for name, url in rows) + "</ul></nav>"


def menu(label, *rows):
    return f"<nav><ul><li><a href='#'>{label}</a><ul>" + "".join(
        f"<li><a href='{url}'>{name}</a></li>" for name, url in rows) + "</ul></li></ul></nav>"


class LanguageTests(unittest.TestCase):
    def test_the_mark_decides_between_languages_that_share_an_alphabet(self):
        for text, mark in ((URDU, "ur"), (PERSIAN, "fa"), (ARABIC, "ar"), (RUSSIAN, "ru"), (BULGARIAN, "bg"), (UKRAINIAN, "uk"),
                           (NORWEGIAN, "nb-NO"), (DANISH, "da"), (SLOVAK, "sk")):
            found = language(text, mark)
            self.assertEqual(found["code"], {"nb-NO": "no"}.get(mark, mark))
            self.assertEqual(found["why"], f"The pages are marked as {found['name']}.")

    def test_without_a_mark_the_letters_and_words_decide(self):
        for text, code in ((URDU, "ur"), (PERSIAN, "fa"), (ARABIC, "ar"), (RUSSIAN, "ru"), (UKRAINIAN, "uk"), (BULGARIAN, "bg"),
                           (NORWEGIAN, "no"), (DANISH, "da"), (SLOVAK, "sk")):
            found = language(text)
            self.assertEqual(found["code"], code)
            self.assertEqual(found["why"], f"Most words on the pages are {found['name']}.")

    def test_a_leftover_mark_loses_to_the_text(self):
        for text, mark, code in ((ARABIC, "en", "ar"), (URDU, "en-US", "ur"), (URDU, "ar", "ur"), (UKRAINIAN, "ru", "uk")):
            self.assertEqual(language(text, mark)["code"], code)

    def test_a_language_without_a_name_here_is_not_called_by_its_neighbours_name(self):
        self.assertIsNone(language("Ние продаваме мебел за домот и канцеларијата, брза достава низ целата земја ", "mk"))
        self.assertIsNone(language("आम्ही घरासाठी फर्निचर विकतो आणि जलद वितरण करतो ", "mr"))

    def test_text_in_two_languages_without_a_mark_gets_no_answer(self):
        self.assertIsNone(language("Vi selger sykler og hjelmer til deg med rabatt. The best bikes and helmets with a warranty for you. "))


class KindTests(unittest.TestCase):
    def test_a_school_with_shelves_of_news_is_no_shop(self):
        nav = links(("Term dates", "/category/term-dates"), ("Sport", "/category/sport"), ("Workshops", "/category/workshops"),
                    ("Parents evening", "/category/parents-evening"), ("Clubs", "/category/clubs"), ("Policies", "/category/policies"))
        for host in ("hilllane.northwind.sch.uk", "hilllane.test"):
            found = read({"/": page("Hill Lane Primary School", nav + "<h1>Welcome to Hill Lane Primary School</h1>")}, host)
            self.assertEqual((found["kind"], found["offers"]), ("school", []))

    def test_a_charity_says_that_it_is_one(self):
        nav = links(("Shop", "/shop"), ("Cards", "/shop/cards"), ("Mugs", "/shop/mugs"), ("Bags", "/shop/bags"))
        found = read({"/": page("Harbour Rescue", nav + "<h1>Out in every storm</h1>", description="Harbour Rescue is a small charity with "
                                "boats in six harbours.")}, "harbourrescue.test")
        self.assertEqual((found["kind"], found["topics"], found["questions"]), ("charity", [], []))

    def test_a_public_body_is_known_by_its_address_or_name(self):
        for host, title in (("services.northwind.gov.uk", "Northwind services"), ("northwind.test", "Northwind Town Council")):
            found = read({"/": page(title, f"<h1>{title}</h1><p>Pay your council tax and find your bin day here.</p>")}, host)
            self.assertEqual((found["kind"], found["questions"]), ("public", []))

    def test_a_business_that_works_for_charities_and_schools_stays_a_business(self):
        for title, text in (("Givebox | Fundraising software for charities", "Givebox is donation software for every charity and school."),
                            ("Tidy Desk Agency", "We are a design agency for charities, schools and city councils."),
                            ("Swift Driving School", "Learn to drive with Swift Driving School in small groups."),
                            ("Ledgerly", "If you are a charity, Ledgerly keeps your books. As a nonprofit you pay less."),
                            ("Department of Coffee", "Coffee bar with fresh beans every day."),
                            ("Iron Gymnasium", "Weights and classes for every level."),
                            ("City of Angels Tattoo", "Tattoos by appointment."),
                            ("Student rooms near Northwind University", "Rooms to rent close to the university.")):
            found = read({"/": page(title, f"<h1>{title}</h1><p>{text}</p>", description=text)}, "swiftdepartmentofcoffeeirongymnasiumcityofangels.test")
            self.assertNotIn(found["kind"], ("school", "charity", "public"), title)

    def test_a_shop_needs_something_for_sale(self):
        nav = links(*((f"Shelf {word}", f"/category/{word}") for word in ("oak", "ash", "elm", "fir", "yew", "box")))
        self.assertEqual(read({"/": page("Northwind", nav + "<h1>Northwind</h1>")})["kind"], "")
        cart = nav + "<a href='/cart'>Cart</a>"
        self.assertEqual(read({"/": page("Northwind", cart + "<h1>Northwind</h1>")})["kind"], "shop")

    def test_an_agency_with_an_address_is_not_a_place_to_visit(self):
        data = ld({"@type": "LocalBusiness", "name": "Northwind", "url": "https://northwind.test/", "telephone": "+44 113 496 0000",
                   "address": {"@type": "PostalAddress", "addressLocality": "Leeds", "addressCountry": "GB"}})
        found = read({"/": page("Digital marketing agency | Northwind", "<h1>Digital marketing agency</h1><p>We craft brand and "
                                "website projects for growing firms.</p>", head=data)})
        self.assertEqual(found["kind"], "services")
        self.assertNotIn("craft brand", found["topics"])

    def test_every_kind_has_a_name_the_rest_of_the_program_knows(self):
        self.assertEqual(business_kind.KINDS[-3:], ("school", "charity", "public"))


class PlaceTests(unittest.TestCase):
    PRIVACY = "<h1>Privacy policy</h1><p>Our maps come from Bigmaps Inc, 1 Search Road, Elmville, CA 94043, and you can object.</p>"

    def test_legal_pages_are_known_by_address_or_title(self):
        for path, title in (("/privacy-policy", ""), ("/datenschutz.html", ""), ("/policies/refunds", ""), ("/p/17", "Terms of service | Acme"),
                            ("/abc_datenschutz.php", ""), ("/mentions-legales", ""), ("/accessibility-statement", "")):
            self.assertTrue(sw.is_legal_page(path, title), path)
        for path, title in (("/", "Privacy policy"), ("/services/gdpr", "GDPR"), ("/impressum", "Impressum"), ("/cookies", "Cookies & cakes"),
                            ("/privacy-software", "Privacy software"), ("/shipping-containers", "")):
            self.assertFalse(sw.is_legal_page(path, title), path)

    def test_a_town_in_the_privacy_page_is_not_where_the_business_is(self):
        home = "<h1>Northwind Bakery</h1><p>Fresh bread every day.</p><a href='/privacy'>Privacy</a>"
        found = read({"/": page("Northwind Bakery", home), "/privacy": page("Privacy policy", self.PRIVACY)})
        self.assertEqual((found["kind"], found["places"]), ("local", []))

    def test_a_town_with_its_surrounding_areas_is_the_place(self):
        body = "<h1>Dale Plumbing</h1><p>We provide plumbing services in Elmville, Texas, and surrounding areas.</p>"
        found = read({"/": page("Dale Plumbing", body)}, "daleplumbing.test")
        self.assertEqual((found["kind"], names(found, "places")), ("local", ["Elmville"]))


class BuyerTests(unittest.TestCase):
    def test_sizes_and_numbers_are_not_buyers(self):
        nav = menu("By size", ("48oz", "/size/48oz"), ("12 oz", "/size/12"), ("Large", "/size/large"), ("XL", "/size/xl"),
                   ("Small businesses", "/size/small-businesses"))
        self.assertEqual(names(read({"/": page("Northwind", nav + "<h1>Bottles</h1>")}), "audiences"), ["small businesses"])

    def test_which_words_are_a_size(self):
        self.assertTrue(all(map(places._is_a_size, ("48oz", "2024", "XXL", "Medium", "size 9"))))
        self.assertFalse(any(map(places._is_a_size, ("B2B teams", "K-12 schools", "large organisations", "families"))))

    def test_clubs_deep_in_a_sports_section_are_not_buyers(self):
        self.assertEqual(sw.folder_kind("/sport/football/teams/elmville"), ("", 0))
        self.assertEqual(sw.folder_kind("/teams/marketing"), ("audience", 1))


class OfferTests(unittest.TestCase):
    def test_buttons_sizes_and_files_are_no_offers(self):
        for name in ("1,50 kg-Laib", "500 g bag", "12 oz", "Makefile", "convert.sed", "Cita previa online", "Termin buchen", "E-boutique",
                     "Online shop", "Year 3 news", "Contact/Imprint"):
            self.assertFalse(offers.usable(offers.tidy_name(name), "Northwind"), name)
        for name in ("500 g coffee", "24oz straw bottle", "Next.js development", "Rye loaf 1 kg", "Accident/injury claims"):
            self.assertTrue(offers.usable(offers.tidy_name(name), "Northwind", words=8), name)

    def test_button_text_leaves_a_product_name(self):
        for raw, clean in (("Add to cart Sold out Ceylon tea", "Ceylon tea"), ("カートに入れる 在庫なし 閉じる 番茶 80g袋", "番茶 80g袋"),
                           ("In den Warenkorb Roggenbrot", "Roggenbrot")):
            self.assertEqual(offers.tidy_name(raw), clean)

    def test_a_price_line_is_named_by_the_link_to_the_product(self):
        rows = "".join(f"<li>Smoky <button>Add to basket</button> <div>Only two each</div> <a href='/products/{n}'>{name}</a> "
                       f"<span>£{n}.50</span></li>" for n, name in ((4, "Ceylon tea"), (5, "Assam tea"), (6, "Kenya tea")))
        found = read({"/": page("Northwind Tea Shop", f"<h1>Northwind Tea Shop</h1><a href='/cart'>Cart</a><ul>{rows}</ul>")})
        self.assertEqual(sorted(names(found)), ["Assam tea", "Ceylon tea", "Kenya tea"])

    def test_an_address_nobody_can_read_does_not_stop_the_page(self):
        body = "<h1>Northwind Bakery</h1><ul><li><a href='https://[/products/rye'>Rye loaf</a> £4.00</li></ul>"
        self.assertEqual(read({"/": page("Northwind Bakery", body)})["kind"], "local")

    def test_a_shop_does_not_sell_its_good_cause(self):
        self.assertTrue(offers._GOOD_CAUSE.search("Clean Rivers Fund"))
        self.assertFalse(offers._GOOD_CAUSE.search("Liquid foundation"))


class SearchTermTests(unittest.TestCase):
    PANEL = [{"topic": topic, "prompt": prompt} for topic, prompt in (
        ("price", "What is the best booking software for salons?"), ("price", "How much should a booking tool cost?"),
        ("small teams", "Which booking tool would you recommend for small teams?"), ("features", "What are the best features to look for?"),
        ("salon software", "Which salon software lasts?"), ("Salon software", "Is salon software worth it?"),
        ("", "What are the best invoice apps?"), ("support", "What is the best way to get support?"))]

    def test_the_list_holds_each_real_search_once(self):
        terms = [row["term"] for row in onboarding.initial({}, self.PANEL)["terms"]]
        self.assertEqual(terms, ["booking software", "salon software", "invoice apps"])

    def test_an_older_saved_list_is_tidied_but_the_persons_own_choice_stays(self):
        saved = [onboarding.candidate("term", term, source, "") for term, source in (
            ("price", "panel"), ("price", "panel"), ("price", "user"), ("salon software", "panel"), ("Salon software", "panel"))]
        self.assertEqual([r["term"] for r in onboarding.tidy_terms({"terms": saved})["terms"]], ["price", "salon software"])
        kept = onboarding.tidy_terms({"terms": saved[:1], "terms_confirmed": True})
        self.assertEqual([r["term"] for r in kept["terms"]], ["price"])


if __name__ == "__main__":
    unittest.main()
