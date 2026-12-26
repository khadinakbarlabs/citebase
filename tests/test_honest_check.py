"""The website check tells the truth: a disaster is the first line, a page that was not read gets no score, and no line blames a
site for something its owner would not see. The website is made up; nothing leaves the computer."""
from __future__ import annotations

import os
import sys
import unittest
import urllib.parse
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path[:0] = [os.path.join(ROOT, folder) for folder in ("connector", "scripts") if os.path.join(ROOT, folder) not in sys.path]
import history  # noqa: E402
import site_audit as sa  # noqa: E402
import site_checks  # noqa: E402
import site_language  # noqa: E402
import site_pages as sp  # noqa: E402
import site_verdict as sv  # noqa: E402
import tools  # noqa: E402

HOST = "northwind.test"
TOPICS = {"/": "Garden sheds built in Leeds", "/sheds": "Timber sheds in six sizes", "/greenhouses": "Greenhouses with real glass",
          "/delivery": "Delivery and building on site", "/about": "About the two carpenters behind Northwind",
          "/contact": "Contact the workshop by phone", "/privacy": "Privacy policy", "/terms": "Terms of sale"}
WORDS = ("oak cedar hinge roof window floor beam nail paint door lock shelf bench gutter felt frame panel corner joint plank "
         "screw brush varnish ladder saw drill tape level glove apron trestle clamp chisel plane mallet rasp vise dowel").split()


def text_for(path: str) -> str:
    """180 words that differ from page to page."""
    start = sum(map(ord, path))
    return " ".join(WORDS[(start * (i + 3) + i * i) % len(WORDS)] + ("." if i % 12 == 11 else "") for i in range(180))


def html(path: str, *, title: str | None = None, h1: str | None = None, head: str = "", body: str | None = None, lang: str = "en",
         canonical: str | None = None, viewport: bool = True, links: tuple[str, ...] = tuple(TOPICS)) -> str:
    name = TOPICS.get(path, path.strip("/").replace("-", " ").capitalize() or "Home")
    title = f"{name} | Northwind" if title is None else title
    nav = "".join(f'<a href="{u}">{TOPICS.get(u, u)}</a> ' for u in links)
    return (f'<!doctype html><html lang="{lang}"><head>{f"<title>{title}</title>" if title else ""}'
            f'<meta name="description" content="{name}: made by hand in our Leeds workshop and brought to your garden.">'
            f'{"<meta name=viewport content=width=device-width>" if viewport else ""}'
            f'<link rel="canonical" href="{canonical or f"https://{HOST}{path}"}">'
            f'<meta property="og:title" content="{name}"><meta property="og:image" content="https://{HOST}/shed.jpg">'
            '<script type="application/ld+json">{"@context":"https://schema.org","@type":"Organization","name":"Northwind",'
            f'"url":"https://{HOST}/"}}</script>{head}</head><body><nav>{nav}</nav><main><h1>{name if h1 is None else h1}</h1>'
            f'<p>{text_for(path) if body is None else body}</p></main></body></html>')


def page(content: str, status: int = 200, **headers) -> dict:
    return {"status": status, "body": content.encode(), "headers": {"content-type": "text/html; charset=utf-8",
                                                                     **{k.replace("_", "-"): v for k, v in headers.items()}}}


def moved(to: str, status: int = 301) -> dict:
    return {"status": status, "body": b"", "headers": {"location": to}}


def healthy() -> dict[str, dict]:
    listed = "".join(f"<url><loc>https://{HOST}{p}</loc></url>" for p in TOPICS)
    return {**{p: page(html(p)) for p in TOPICS},
            "/robots.txt": {"status": 200, "body": f"User-agent: *\nAllow: /\nSitemap: https://{HOST}/sitemap.xml\n".encode(),
                            "headers": {"content-type": "text/plain"}},
            "/sitemap.xml": {"status": 200, "body": f"<urlset>{listed}</urlset>".encode(), "headers": {"content-type": "application/xml"}}}


def check(pages: dict[str, dict], address: str = f"https://{HOST}/", others: dict[str, dict] | None = None, heads=None, https: bool = True) -> dict:
    """Runs the whole site check. `pages` by path of the made-up site; `others` by full address."""
    def fetch(url: str) -> dict:
        parts = urllib.parse.urlsplit(sa.wire(url))
        full = {"url": url, "ms": 5, "ttfb_ms": 4}
        if (others or {}).get(url):
            return {**full, **others[url]}
        if parts.netloc == HOST and parts.scheme == "http" and https:
            return {**full, **moved(f"https://{HOST}{parts.path}")}
        if parts.netloc == "www." + HOST and https:
            return {**full, **moved(f"https://{HOST}{parts.path}")}
        if parts.netloc == HOST and parts.scheme == ("https" if https else "http"):
            asked = (parts.path or "/") + (f"?{parts.query}" if parts.query else "")
            return {**full, **(pages.get(asked) or pages.get("*") or page("<h1>Not found</h1>", 404))}
        return {**full, "status": 0, "error": "<urlopen error [Errno 8] nodename nor servname provided>", "headers": {}, "body": b""}

    with mock.patch.object(sa, "fetch", fetch), mock.patch.object(sa, "head", heads or (lambda url: {"status": 200})), \
            mock.patch.object(sa.time, "sleep", lambda seconds: None):
        return tools.run_audit(address, 10, 60)


def names(result: dict) -> list[str]:
    return [p["check"] for p in result["problems"]]


class Disasters(unittest.TestCase):
    """Each of ten disasters on a site that is fine otherwise must be the first line shown."""

    def first(self, pages: dict, expected: str, **how) -> dict:
        result = check(pages, **how)
        self.assertEqual(expected, names(result)[0], names(result))
        return result

    def everywhere(self, **how) -> dict:
        return {**healthy(), **{p: page(html(p, **how)) for p in TOPICS}}

    def hidden(self, pages: dict) -> None:
        result = self.first(pages, sv.HIDDEN)
        self.assertTrue(result["problems"][0]["critical"])
        self.assertLessEqual(result["health_score"], sv.CRITICAL_CAP)

    def test_a_healthy_site_has_no_disaster_and_a_high_score(self):
        result = check(healthy())
        self.assertEqual([], [p for p in result["problems"] if p["critical"] or p["level"] == "fail"])
        self.assertGreaterEqual(result["health_score"], 90)

    def test_1_every_page_asks_not_to_be_shown(self):
        self.hidden(self.everywhere(head='<meta name="robots" content="noindex">'))

    def test_2_only_the_home_page_asks_not_to_be_shown(self):
        self.hidden({**healthy(), "/": page(html("/", head='<meta name="robots" content="noindex">'))})

    def test_3_the_server_asks_not_to_be_shown(self):
        self.hidden({**healthy(), **{p: page(html(p), x_robots_tag="noindex") for p in TOPICS}})

    def test_4_google_is_shut_out(self):
        self.hidden({**healthy(), "/robots.txt": {"status": 200, "headers": {"content-type": "text/plain"},
                                                  "body": b"User-agent: Googlebot\nDisallow: /\n"}})

    def test_5_every_page_names_another_website_as_the_original(self):
        result = self.first(self.everywhere(canonical="https://old-shop.test/"), sv.ELSEWHERE)
        self.assertLessEqual(result["health_score"], sv.CRITICAL_CAP)

    def test_6_every_link_is_dead(self):
        result = self.first({k: v for k, v in healthy().items() if k not in TOPICS or k == "/"}, sv.DEAD)
        self.assertLessEqual(result["health_score"], sv.CRITICAL_CAP)
        self.assertEqual("Page not found", result["problems"][0]["found"][0]["text"])
        self.assertNotIn("Broken internal pages (4xx/5xx)", names(result))

    def test_7_the_same_page_on_every_address(self):
        same = html("/", canonical="").replace(f'<link rel="canonical" href="https://{HOST}/">', "")
        result = check({**healthy(), **{p: page(same) for p in TOPICS}})
        near = next(p for p in result["problems"] if p["check"] == "Near-duplicate pages")
        self.assertEqual("fail", near["level"])
        self.assertIn(near["check"], names(result)[:3])

    def test_8_no_page_has_a_title(self):
        self.first(self.everywhere(title=""), "Title tag present")

    def test_9_no_page_fits_a_phone(self):
        self.first(self.everywhere(viewport=False), "Mobile viewport meta")

    def test_10_the_site_has_no_secure_version(self):
        plain = {k: {**v, "body": v["body"].replace(b"https://" + HOST.encode(), b"http://" + HOST.encode())} for k, v in healthy().items()}
        result = self.first(plain, "No secure version (https)", https=False)
        self.assertTrue(result["site"].startswith("http://"))
        self.assertNotIn("HTTP redirects to HTTPS", names(result))


class NoScore(unittest.TestCase):
    """When there is no page of the owner to judge, there is a reason and no number."""

    def kind(self, home: dict, address: str = f"https://{HOST}/", **how) -> str:
        result = check({"/": home}, address, **how)
        self.assertEqual("unreadable", result["status"], result["headline"])
        self.assertIsNone(result["health_score"])
        self.assertEqual(1, len(result["problems"]))
        return result["unreadable_kind"]

    def test_a_page_that_only_a_browser_can_fill(self):
        self.assertEqual("empty_page", self.kind(page('<html><head><title>Shop</title></head><body><div id="root"></div><script src="/a.js"></script>')))

    def test_a_parked_name(self):
        self.assertEqual("parked", self.kind(page("<title>northwind.test</title><p>This domain is for sale. Make an offer today.</p>")))
        self.assertEqual("parked", self.kind(page('<script>window.onload=function(){window.location.href="/lander"}</script>')))

    def test_a_sign_in_page_of_another_company(self):
        form = page('<title>Sign in - Accounts</title><h1>Sign in</h1><form><input type="password"></form><a href="/help">Help</a>' + "<p>word</p>" * 60)
        self.assertEqual("sign_in", self.kind(moved("https://login.example.test/start", 302), others={"https://login.example.test/start": form}))

    def test_a_shop_with_a_sign_in_box_on_its_home_page_is_still_checked(self):
        home = html("/", head="") + '<form><input type="password"></form>'
        self.assertEqual("ok", check({**healthy(), "/": page(home)})["status"])

    def test_refused_missing_and_failing_pages(self):
        for status, kind in ((403, "refused"), (429, "refused"), (404, "not_found"), (503, "server_error"), (202, "robot_check")):
            with self.subTest(status=status):
                self.assertEqual(kind, self.kind(page("<p>no</p>", status)))

    def test_an_address_that_does_not_answer_says_why(self):
        result = check({}, "https://northwnid.test/")
        self.assertEqual("no_answer", result["unreadable_kind"])
        self.assertIn("no website with this name", result["headline"])

    def test_a_small_old_page_is_still_scored(self):
        self.assertEqual("ok", check({"/": page("<title>Old Company</title>" + "<p>word</p>" * 40 + '<a href="/letters">Letters</a>')})["status"])


class ReadingFairly(unittest.TestCase):
    def test_one_page_under_two_addresses_is_one_page(self):
        pages = healthy()
        pages["/"] = page(html("/", links=(*TOPICS, "/our-story", "/contact/", "/sheds?utm_source=menu", "/sheds?sid=81")))
        pages["/our-story"], pages["/contact/"] = moved("/about"), page(html("/contact"))
        pages["/sheds?utm_source=menu"] = pages["/sheds?sid=81"] = page(html("/sheds"))
        result = check(pages)
        self.assertEqual(len(TOPICS), result["pages_checked"])
        self.assertFalse({"Unique title tags", "Unique H1 headings", "Unique meta descriptions", "Near-duplicate pages"} & set(names(result)))

    def test_a_robot_check_half_way_is_a_note_and_no_fault(self):
        pages = {**healthy(), **{p: page("<title>Just a moment...</title>", 403, cf_mitigated="challenge") for p in ("/delivery", "/greenhouses")}}
        result = check(pages)
        self.assertEqual(["stopped_reader"], [n["kind"] for n in result["notes"]])
        self.assertIn("on 2 pages", result["notes"][0]["text"])
        self.assertFalse({"Broken internal pages (4xx/5xx)", "Internal links to broken pages", sv.DEAD} & set(names(result)))

    def test_a_forwarded_address_is_named(self):
        result = check(healthy(), "https://old-shop.test/", others={"https://old-shop.test/": moved(f"https://{HOST}/")})
        self.assertEqual([{"kind": "forwarded", "text": f"This address forwards to {HOST}. That website was checked.", "to": f"https://{HOST}"}],
                         result["notes"])

    def test_the_other_name_with_www_is_no_forward(self):
        self.assertEqual([], check(healthy(), f"https://www.{HOST}/")["notes"])

    def test_one_page_of_a_shared_website_is_read_without_its_neighbours(self):
        base = "https://github.com"
        home = page(html("/maker/shed", canonical=base + "/maker/shed", links=("/maker/shed/docs", "/other/thing", "/pricing")))
        docs = page(html("/maker/shed/docs", canonical=base + "/maker/shed/docs", links=("/maker/shed",)))
        result = check({}, base + "/maker/shed", others={base + "/maker/shed": home, base + "/maker/shed/docs": docs})
        self.assertEqual(2, result["pages_checked"])
        self.assertIn("part_of_site", [n["kind"] for n in result["notes"]])
        self.assertFalse({"XML sitemap reachable", "robots.txt reachable", "About, contact, privacy and terms pages"} & set(names(result)))

    def test_every_way_to_write_an_address(self):
        for typed in (f"https://{HOST}.", f"HTTPS://{HOST.upper()}/", f"  {HOST} "):
            with self.subTest(typed=typed):
                self.assertEqual("ok", check(healthy(), typed)["status"])

    def test_other_alphabets_go_over_the_line(self):
        self.assertEqual("https://xn--mnchen-3ya.test/%C3%BCber%20uns?q=a%C3%A9", sa.wire("https://münchen.test./über uns?q=aé"))
        self.assertEqual(sa.norm("https://a.test/%C3%BCber"), sa.norm("https://a.test/über"))
        with self.assertRaises(ValueError):
            sa.wire("https://a\u2024b..test/")

    def test_a_page_that_answers_a_normal_request_is_no_broken_link(self):
        pages = {**healthy(), "/": page(html("/") + '<a href="https://social.test/me">Us</a><a href="https://gone.test/x">Old</a>')}
        result = check(pages, others={"https://social.test/me": page("<h1>Profile</h1>"), "https://gone.test/x": page("", 404)},
                       heads=lambda url: {"status": 404 if ".test/" in url and HOST not in url else 200})
        row = next(p for p in result["problems"] if p["check"] == "Broken outbound links (sample)")
        self.assertIn("gone.test", row["detail"])
        self.assertNotIn("social.test", row["detail"])


class WordsAndPrices(unittest.TestCase):
    def test_a_mail_address_hidden_by_the_host_is_no_broken_page(self):
        site = healthy()
        site["/contact"] = page(html("/contact", body=text_for("/contact") + '<a href="/cdn-cgi/l/email-protection#1a2b">[email protected]</a>'))
        names = {p["check"] for p in check(site)["problems"]}
        self.assertFalse(names & {"Broken internal pages (4xx/5xx)", "Internal links to broken pages"}, names)

    def test_a_page_about_homes_is_not_a_page_called_home(self):
        site = healthy()
        site["/sheds"] = page(html("/sheds", title="Home offices and sheds | Northwind"))
        self.assertNotIn("Titles that start with 'Home' or 'Welcome'", {p["check"] for p in check(site)["problems"]})
        for title in ("Home | Northwind", "Home - Northwind", "Home", "Welcome to Northwind"):
            site["/sheds"] = page(html("/sheds", title=title))
            self.assertIn("Titles that start with 'Home' or 'Welcome'", {p["check"] for p in check(site)["problems"]}, title)

    def test_a_secure_address_that_does_not_open_is_told(self):
        others = {"https://old.test/": {"status": 0, "error": "certificate has expired", "headers": {}, "body": b""},
                  "http://old.test/": moved(f"https://{HOST}/")}
        notes = {n["kind"]: n["text"] for n in check(healthy(), "https://old.test/", others)["notes"]}
        self.assertIn("The secure address https://old.test does not open", notes["insecure_address"])
        self.assertNotIn("insecure_address", {n["kind"] for n in check(healthy())["notes"]})

    def test_trust_pages_in_other_languages(self):
        for kind, text, href in (("about", "Über uns", "/u"), ("privacy", "Datenschutz", "/d"), ("terms", "特定商取引法に基づく表記", "/t"),
                                 ("contact", "اتصل بنا", "/c"), ("about", "Conoce al equipo", "/dentistas"), ("terms", "Mentions légales", "/m"),
                                 ("about", "Our Story", "/#story"), ("contact", "", "mailto:hello@northwind.test")):
            with self.subTest(text=text or href):
                self.assertIn([kind, href], sp.trust_words([{"text": text, "href": href}]))

    def test_a_headline_is_not_the_name_of_a_page(self):
        self.assertEqual([], sp.trust_words([{"text": "What the new terms of the trade deal mean for small makers in the north", "href": "/news/8812"}]))

    def test_terms_are_only_asked_of_those_who_sell(self):
        self.assertEqual({"about": False, "contact": False, "privacy": False, "terms": False}, sa.sb.trust_pages(set(), []))
        for kind, expected in (("shop", ["terms"]), ("publisher", []), ("", [])):
            rows = sa.sb.buyer_page_checks({"trust_pages": {"about": True, "contact": True, "privacy": True, "terms": False}}, [], sv.check, kind)
            self.assertEqual(expected, rows[0]["names"] if rows else [])

    def test_prices_are_not_asked_of_a_charity_or_a_newspaper(self):
        pages = [{"url": f"https://{HOST}/{i}", "word_count": 200} for i in range(12)]
        self.assertEqual([], site_checks.price_checks(pages, "publisher", False))
        self.assertEqual([], site_checks.price_checks(pages, "", False))
        self.assertEqual("Pricing or comparison pages found", site_checks.price_checks(pages, "software", False)[0]["check"])
        self.assertEqual([], site_checks.price_checks(pages, "shop", True))

    def test_only_an_article_needs_a_date_and_a_writer(self):
        def one(path, **facts):
            return sp.is_article({"url": f"https://{HOST}{path}", "depth": 1, "title": "", **facts})
        self.assertTrue(one("/blog/how-to-paint-a-shed") and one("/2024/05/new-saw") and one("/x", schema_types=["NewsArticle"]))
        self.assertFalse(one("/about", og_type="article") or one("/blog") or one("/blogs/news") or one("/blog/category/tools")
                         or one("/features", schema_types=["BlogPosting"]))

    def test_length_as_a_reader_sees_it(self):
        self.assertEqual(4, sp.seen_length("お茶"))
        self.assertLess(sp.seen_length("हिंदी"), len("हिंदी"))

    def test_a_wrong_language_mark(self):
        english = "the garden and the shed of our workshop are for you with your tools that this is from the and of " * 12
        page_ = {"lang": "de-DE", "words_seen": site_language.words_seen(english)}
        self.assertEqual("Marked as German, but the text is English", site_language.wrong_mark(page_))
        for lang in ("en-GB", "", "cy"):
            self.assertEqual("", site_language.wrong_mark({**page_, "lang": lang}))

    def test_words_the_website_builder_left_behind(self):
        for title, text in (("My Site 2 | Home", ""), ("Northwind – Just another WordPress site", ""), ("Sheds", "Click here to edit this")):
            self.assertTrue(sv.leftover(title, text), title)
        self.assertEqual("", sv.leftover("Garden sheds | Northwind", "We paint and edit nothing here"))


class Counting(unittest.TestCase):
    def row(self, level="warn", name="Image alt text", pages=1, share=0.1):
        return {**sv.check(level, "on-page", name, "", [f"https://{HOST}/{i}" for i in range(pages)]), "share": share}

    def test_one_page_weighs_less_than_every_page(self):
        few, many = self.row(share=0.05), self.row(share=1.0)
        self.assertGreater(sv.weighted_score([few]), sv.weighted_score([many]))

    def test_things_that_are_fine_do_not_lift_the_score(self):
        fine = [self.row("pass", f"Fine {i}") for i in range(30)]
        self.assertEqual(sv.weighted_score([self.row("fail", "Title tag present", share=1.0)]),
                         sv.weighted_score([self.row("fail", "Title tag present", share=1.0), *fine]))

    def test_speed_is_told_and_not_counted(self):
        self.assertEqual(100, sv.weighted_score([self.row("warn", "Time to first byte under 800 ms", share=1.0), self.row("pass")]))

    def test_the_home_page_weighs_as_half_the_site(self):
        rows = sv.with_shares([sv.check("warn", "on-page", "x", "", [f"https://{HOST}/"])], [{"url": f"https://{HOST}/", "depth": 0}] + [{"url": str(i)} for i in range(19)])
        self.assertEqual(0.5, rows[0]["share"])

    def test_a_guess_comes_after_what_was_measured(self):
        order = [c["check"] for c in sv.order_checks([self.row("warn", "Images under 300 KB (sample)", share=1.0), self.row(share=0.1)], lambda u: False)]
        self.assertEqual(["Image alt text", "Images under 300 KB (sample)"], order)


class Saved(unittest.TestCase):
    def test_everything_the_pages_show_is_kept(self):
        result = check({**healthy(), **{p: page(html(p, title="Shed")) for p in TOPICS}})
        kept = history.clean_audit(result)
        self.assertEqual(sv.SCORE_VERSION, kept["score_version"])
        for before, after in zip(result["problems"], kept["problems"], strict=True):
            for field in ("critical", "pages", "found"):
                self.assertEqual(before[field], after[field], (before["check"], field))

    def test_an_old_check_is_never_compared_with_a_new_one(self):
        self.assertFalse(history.same_scale({"health_score": 80}, {"health_score": 60, "score_version": 2}))
        self.assertTrue(history.same_scale({"score_version": 1}, {}))
        changes = history.compare_audits({"date": "2026-12-01", "problems": [{"check": "Exactly one H1"}], "passed": []},
                                         {"score_version": 2, "problems": [{"check": "Image alt text"}], "passed": ["Exactly one H1"]})
        self.assertEqual(([], []), (changes["new"], changes["fixed"]))

    def test_found_words_with_a_strange_address_are_left_out(self):
        audit = {"site": "x", "problems": [{"check": "a", "found": [{"url": "javascript:1", "text": "x"}, "no", {"url": f"https://{HOST}/a", "text": "y" * 999}]}]}
        found = history.clean_audit(audit)["problems"][0]["found"]
        self.assertEqual([f"https://{HOST}/a"], [f["url"] for f in found])
        self.assertLessEqual(len(found[0]["text"]), sv.MAX_FOUND_TEXT + 1)


if __name__ == "__main__":
    unittest.main()
