"""Pages that stand in for the real website: robot checks and maintenance notices sent with an 'all is well' status.

Scoring one would tell an owner that a page they never made is 80 out of 100. The websites are made up."""
import os
import sys
import time
import unittest
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from business_sites import PIGEON, page, serve  # noqa: E402
import ai_model  # noqa: E402
import site_audit as sa  # noqa: E402
import site_standin  # noqa: E402
import tools  # noqa: E402

HOST = "larkspur.example"
ROBOT = page("Client Challenge", "<p>A required part of this site couldn’t load. This may be due to a browser extension, network "
             "issues, or browser settings. Please check your connection or try using a different browser.</p>")
REPAIRS = page("Larkspur Outdoor Clothing", "<h1>We’re working on it.</h1><p>System maintenance is in progress. We should be up "
               "shortly. Please try again in a few minutes.</p><p>" + "Call our help desk on weekdays from nine to five. " * 14 + "</p>",
               description="We’re working on it. System maintenance is in progress.")


def checked(pages, **more):
    with serve(HOST, pages):
        return tools.run_audit(f"https://{HOST}/", 5, **more)


class StandInTests(unittest.TestCase):
    def test_a_robot_check_is_never_scored(self):
        out = checked({"/": ROBOT})
        self.assertEqual((out["status"], out["health_score"], out["pages_checked"]), ("unreadable", None, 0))
        self.assertIn("robot check", out["headline"])

    def test_a_maintenance_page_is_never_scored(self):
        out = checked({"/": REPAIRS})
        self.assertEqual((out["status"], out["health_score"]), ("unreadable", None))
        self.assertIn("maintenance", out["headline"])

    def test_nobody_pays_for_reading_one(self):
        with mock.patch.object(ai_model, "ask") as ask:
            checked({"/": ROBOT}, ai_reading=True)
        ask.assert_not_called()

    def test_a_robot_check_halfway_does_not_count_as_a_page_of_the_site(self):
        with serve(HOST, {**PIGEON, "/pricing": ROBOT}):
            audit = sa.crawl(f"https://{HOST}/", 15, 0, 30.0)
        self.assertIsNone(sa.unreadable_reason(audit))
        self.assertNotIn("Client Challenge", [p.get("title") for p in audit["pages"]])

    def test_the_usual_titles_are_known(self):
        for title in ("Just a moment...", "Attention Required! | Cloudflare", "Access Denied", "Pardon Our Interruption",
                      "Verifying you are human", "Are you a robot?", "Checking your browser before accessing larkspur.example"):
            self.assertEqual(site_standin.kind_of(title, [], "Please wait.", 20), "robot check", title)
        for title in ("Site under maintenance", "We'll be back soon", "Down for maintenance", "Be right back"):
            self.assertEqual(site_standin.kind_of(title, [], "Thank you.", 20), "maintenance", title)

    def test_a_real_page_about_these_things_is_a_real_page(self):
        for title, heading, text in (
                ("Lift maintenance in Leeds | Larkspur Lifts", "Lift maintenance", "We keep lifts under maintenance contracts."),
                ("Access control systems", "Access denied to thieves", "Door locks and cards for offices."),
                ("Robot check-in desks for hotels", "Meet the robot", "A check-in robot for your lobby."),
                ("Website maintenance services", "Website maintenance", "We look after your website every month."),
                ("Larkspur", "Just a moment of calm", "A tea room by the sea.")):
            self.assertEqual(site_standin.kind_of(title, [heading], text, 60), "", title)
        self.assertEqual(site_standin.kind_of("Just a moment...", [], "word " * 900, 900), "")

    def test_a_small_business_that_uses_these_words_keeps_its_page(self):
        for title, heading, text in (
                ("Larkspur Repairs", "Repairs", "Your one-stop shop for maintenance. Call us today."),
                ("Larkspur Repairs", "Repairs", "Visit our website for maintenance, repairs and new installations."),
                ("Larkspur Gutters", "Our work", "Gutter maintenance in progress at a client's home in Leeds."),
                ("Larkspur Tea", "Tea room", "We are closed for the Christmas holidays. We'll be back soon! Order gift vouchers online."),
                ("Larkspur Piano", "Piano lessons", "I teach piano. Lessons resume in May, be right back."),
                ("Larkspur Tools", "Store for maintenance", "Tools and oil for lifts."),
                ("Larkspur Pool", "Swimming pool", "We are closed for maintenance until 5 January. Swim with us after that."),
                ("Larkspur Lifts", "Lifts", "We are under maintenance contracts with forty hotels."),
                ("Larkspur Heizung", "Heizung", "Wir führen Wartungsarbeiten durch. Rufen Sie uns an."),
                ("Contact Larkspur", "Contact", "Name Email Message. Verify you are human. Send"),
                ("Contact Larkspur", "Contact", "To send an enquiry, complete the security check to submit the form.")):
            self.assertEqual(site_standin.kind_of(title, [heading], text, len(text.split())), "", text)

    def test_a_page_with_a_menu_is_the_real_site(self):
        for title in ("Site Maintenance", "Wartungsarbeiten", "Security check", "We'll be back soon"):
            self.assertEqual(site_standin.kind_of(title, [title], "Call us today.", 30, links=4), "", title)
        self.assertEqual(site_standin.kind_of("Larkspur", ["Larkspur"], "Our website is under maintenance.", 90, links=12), "")

    def test_the_usual_maintenance_pages_are_known_in_other_languages_too(self):
        for title, heading, text in (
                ("Under Maintenance", "Under Maintenance", "Please check back later."),
                ("Site Maintenance", "", ""),
                ("Larkspur | Under maintenance", "", "Please check back later."),
                ("Larkspur", "Larkspur", "Our website is currently down for scheduled maintenance and will be back at noon."),
                ("Maintenance", "", "Briefly unavailable for scheduled maintenance. Check back in a minute."),
                ("Larkspur", "", "Larkspur\nWe're currently undergoing maintenance"),
                ("Wartungsarbeiten", "Wartungsarbeiten", "Wir sind bald zurück."),
                ("Larkspur", "", "Unsere Website befindet sich derzeit im Wartungsmodus."),
                ("Sitio en mantenimiento", "", "Volvemos pronto."),
                ("Larkspur", "Notre site est actuellement en maintenance", "Merci de votre patience."),
                ("Site em manutenção", "", ""),
                ("Larkspur", "Sito in manutenzione", ""),
                ("Larkspur", "", "只今サイトはメンテナンス中です。"),
                ("Larkspur", "", "시스템 점검 중입니다.")):
            self.assertEqual(site_standin.kind_of(title, [heading] if heading else [], text, len(text.split())), "maintenance",
                             title + " / " + text)

    def test_a_small_firm_is_still_read_and_scored(self):
        firm = page("Larkspur Repairs", "<h1>Repairs in Leeds</h1><p>Your one-stop shop for maintenance. Call us today.</p>"
                    "<p>We mend gutters, doors and windows for homes in Leeds and nearby towns.</p>")
        self.assertIsNotNone(checked({"/": firm})["health_score"])

    def test_a_hostile_page_costs_no_time(self):
        began = time.thread_time()  # this thread's own work: other programs on a busy computer do not count
        with mock.patch.object(site_standin, "_sentences", wraps=site_standin._sentences) as split:
            for text in ("." * 2_000_000, "site is currently " * 80, ("our website is under " + "scheduled " * 60) * 3, "メンテナンス中" * 60_000):
                site_standin.kind_of("x", [], text, 200)
        self.assertLess(time.thread_time() - began, 2.0)
        self.assertLessEqual(max(len(call.args[0]) for call in split.call_args_list), site_standin.MAX_LETTERS)


class PortTests(unittest.TestCase):
    def test_the_standard_port_is_not_part_of_an_address(self):
        self.assertEqual(sa.norm("https://Shop.larkspur.example:443/tea?a=1#top"), "https://shop.larkspur.example/tea?a=1")
        self.assertEqual(sa.norm("http://larkspur.example:80"), "http://larkspur.example/")
        self.assertEqual(sa.norm("https://larkspur.example:8443/"), "https://larkspur.example:8443/")

    def test_a_redirect_that_names_the_port_gives_a_clean_site(self):
        with serve(HOST, PIGEON):
            inside = sa.fetch

            def fetch(url):
                if url.startswith("https://www.old-larkspur.example"):
                    return {"url": url, "status": 301, "headers": {"location": f"https://{HOST}:443/"}, "body": b"", "ms": 1}
                return inside(url)
            with mock.patch.object(sa, "fetch", fetch):
                audit = sa.crawl("https://www.old-larkspur.example/", 5, 0, 30.0)
        self.assertEqual(audit["origin"], f"https://{HOST}")
        self.assertFalse([p["final_url"] for p in audit["pages"] if ":443" in p["final_url"]])


if __name__ == "__main__":
    unittest.main()
