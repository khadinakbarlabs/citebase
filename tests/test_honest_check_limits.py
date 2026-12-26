"""Where the honest website check must hold back: ordinary websites that look like a disaster, disasters that look ordinary, and
pages made to be slow or strange. Every case was found by a reviewer who tried to break the check. The websites are made up."""
from __future__ import annotations

import os
import sys
import time
import unittest
import urllib.parse
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import test_honest_check as made  # noqa: E402

import history  # noqa: E402
import saved_records  # noqa: E402
import site_audit as sa  # noqa: E402
import site_blockers as sb  # noqa: E402
import site_deep as sd  # noqa: E402
import site_prices  # noqa: E402
import site_robots  # noqa: E402
import site_standin  # noqa: E402
import site_verdict as sv  # noqa: E402
import tools  # noqa: E402

HOST, TOPICS = made.HOST, made.TOPICS
check, healthy, html, moved, names, page, text_for = made.check, made.healthy, made.html, made.moved, made.names, made.page, made.text_for
HIDE = '<meta name="robots" content="noindex">'
NO_ANSWER = {"status": 0, "error": "timed out", "headers": {}, "body": b""}


def only(*paths: str, **changed: dict) -> dict[str, dict]:
    """A healthy site with just these pages, each linking to the others."""
    listed = "".join(f"<url><loc>https://{HOST}{p}</loc></url>" for p in paths)
    return {**{k: v for k, v in healthy().items() if k not in TOPICS}, **{p: page(html(p, links=paths)) for p in paths},
            "/sitemap.xml": {"status": 200, "body": f"<urlset>{listed}</urlset>".encode(), "headers": {"content-type": "application/xml"}}, **changed}


def robots(text: str) -> dict:
    return {"/robots.txt": {"status": 200, "headers": {"content-type": "text/plain"}, "body": text.encode()}}


def served(answer, address: str) -> dict:
    """A check of a website whose every answer comes from `answer(parts of the address)`, None for no such website."""
    def fetch(url: str) -> dict:
        parts = urllib.parse.urlsplit(sa.wire(url))
        return {"url": url, "ms": 5, "ttfb_ms": 4, **(answer(parts) or {**NO_ANSWER, "error": "nodename nor servname provided"})}
    with mock.patch.object(sa, "fetch", fetch), mock.patch.object(sa, "head", lambda url: {"status": 200}), \
            mock.patch.object(sa.time, "sleep", lambda seconds: None):
        return tools.run_audit(address, 10, 60)


class NoFalseDisaster(unittest.TestCase):
    def calm(self, result: dict, least: int = 70) -> dict:
        self.assertEqual([], [p["check"] for p in result["problems"] if p["critical"]])
        self.assertGreaterEqual(result["health_score"], least, names(result))
        return result

    def test_small_print_and_tag_pages_may_be_hidden(self):
        paths = ("/", "/about", "/privacy", "/terms")
        self.calm(check({**only(*paths), **{p: page(html(p, links=paths, head=HIDE)) for p in ("/privacy", "/terms")}}))
        tags = ("/", "/sheds", "/about", "/tag/oak", "/tag/pine", "/tag/ash")
        self.calm(check({**only(*tags), **{p: page(html(p, links=tags, head=HIDE)) for p in tags[3:]}}))

    def test_a_name_with_an_umlaut_is_one_name(self):
        def answer(parts):
            if parts.hostname != "xn--mnchen-3ya.test":
                return None
            if parts.scheme == "http":
                return moved(f"https://{parts.hostname}{parts.path}")
            full = tuple(f"https://münchen.test{p}" for p in TOPICS)
            return page(html(parts.path, links=full).replace(HOST, "münchen.test")) if parts.path in TOPICS else page("x", 404)
        result = self.calm(served(answer, "https://münchen.test/"))
        self.assertEqual(len(TOPICS), result["pages_checked"])

    def test_links_start_where_the_page_says_they_start(self):
        paths = ("/", "/shop/sheds", "/shop/saws", "/about", "/contact")
        links = "".join(f'<a href="{p.strip("/") or "./"}">{p}</a> ' for p in paths)
        based = {p: page(html(p, links=(), head=f'<base href="https://{HOST}/">', body=text_for(p) + links)) for p in paths}
        result = self.calm(check({**only(*paths), **based}))
        self.assertEqual(len(paths), result["pages_checked"])
        self.assertNotIn("Broken internal pages (4xx/5xx)", names(result))

    def test_half_is_not_most(self):
        paths = ("/", "/sheds", "/about")
        self.calm(check({**only(*paths), "/": page(html("/", links=(*paths, "/old-1", "/old-2", "/old-3")))}), least=60)

    def test_one_article_first_printed_elsewhere(self):
        paths = ("/", "/blog/oak-or-pine")
        result = check({**only(*paths), paths[1]: page(html(paths[1], links=paths, canonical="https://magazine.test/oak-or-pine"))},
                       others={"https://magazine.test/oak-or-pine": page(html("/x"))})
        self.calm(result, least=60)

    def test_a_robots_file_that_lets_google_in(self):
        for text in ("User-agent: *\nDisallow: /\nAllow: /\n", "User-agent: *\nDisallow: /x\n\nUser-agent: Googlebot\nDisallow:\n",
                     "User-agent: Googlebot-Image\nDisallow: /\n"):
            with self.subTest(text=text):
                self.calm(check({**healthy(), **robots(text)}))

    def test_one_page_of_a_shared_website_that_google_may_read(self):
        base = "https://github.com"
        others = {base + "/maker/shed": page(html("/maker/shed", canonical=base + "/maker/shed", links=("/maker/shed/docs",))),
                  base + "/maker/shed/docs": page(html("/maker/shed/docs", canonical=base + "/maker/shed/docs", links=("/maker/shed",))),
                  base + "/robots.txt": robots("User-agent: Googlebot\nAllow: /maker\nDisallow: /\n")["/robots.txt"]}
        self.calm(check({}, base + "/maker/shed", others=others), least=60)

    def test_a_rule_for_another_search_engine(self):
        self.calm(check({**healthy(), **{p: page(html(p), x_robots_tag="bingbot: noindex") for p in TOPICS}}))
        self.calm(check({**healthy(), **{p: page(html(p, head=f"<noscript>{HIDE}</noscript>")) for p in TOPICS}}))


class NoMissedDisaster(unittest.TestCase):
    def hidden(self, pages: dict) -> dict:
        result = check(pages)
        self.assertEqual(sv.HIDDEN, names(result)[0], names(result))
        self.assertLessEqual(result["health_score"], sv.CRITICAL_CAP)
        return result

    def test_every_way_to_hide_a_page(self):
        for head in ('<meta name="robots" content="none">', '<meta name="googlebot" content="noindex">', '<meta name="Robots" content="NOINDEX;nofollow">',
                     HIDE + '<meta name="robots" content="max-image-preview:large">'):
            with self.subTest(head=head):
                self.hidden({**healthy(), **{p: page(html(p, head=head)) for p in TOPICS}})
        for header in ("none", "googlebot: noindex", "max-snippet:-1, noindex", "bingbot: nofollow\nnoindex"):
            with self.subTest(header=header):
                self.hidden({**healthy(), **{p: page(html(p), x_robots_tag=header) for p in TOPICS}})

    def test_every_way_to_shut_google_out(self):
        for text in ("User-agent: Googlebot\nDisallow: /*\n", "User-agent: Googlebot\nDisallow: *\n", "\ufeffUser-agent: Googlebot\nDisallow: /\n",
                     "user-agent: bingbot\nuser-agent: googlebot\n\ndisallow: / # all of it\n"):
            with self.subTest(text=text):
                self.hidden({**healthy(), **robots(text)})

    def test_google_may_only_see_the_home_page(self):
        self.hidden({**healthy(), **robots("User-agent: Googlebot\nDisallow: /\nAllow: /$\n")})

    def test_everyone_is_shut_out(self):
        result = check({**healthy(), **robots("User-agent: *\nDisallow: /\n")})
        self.assertEqual("unreadable", result["status"])
        self.assertTrue(result["problems"][0]["critical"])
        self.assertEqual("shut_out", result["unreadable_kind"])
        self.assertIn("Google", result["problems"][0]["detail"])


class Robots(unittest.TestCase):
    def test_the_longest_rule_wins(self):
        rules = site_robots.Robots("User-agent: *\nDisallow: /shop\nAllow: /shop/sheds\nDisallow: /*.pdf$\nDisallow: /a*b*c\nDisallow: /%C3%BCber\n")
        for path, open_ in (("/", True), ("/shop", False), ("/shop/sheds/6", True), ("/shop/saws", False), ("/x.pdf", False), ("/x.pdf?a", True),
                            ("/a1b2c3", False), ("/a1c", True), ("/über", False), ("/SHOP", True)):
            with self.subTest(path=path):
                self.assertEqual(open_, rules.can_fetch("Googlebot", f"https://{HOST}{path}"))

    def test_each_robot_follows_its_own_group(self):
        rules = site_robots.Robots("User-agent: *\nDisallow: /\n\nUser-agent: Googlebot\nDisallow: /a\n\nUser-agent: Googlebot\nDisallow: /b\n")
        self.assertFalse(rules.can_fetch("Bingbot", f"https://{HOST}/x"))
        self.assertEqual([True, False, False], [rules.can_fetch("Googlebot", f"https://{HOST}{p}") for p in ("/x", "/a", "/b")])

    def test_a_hostile_file_is_read_quickly(self):
        began = time.monotonic()
        rules = site_robots.Robots("User-agent: *\n" + "Disallow: /" + "*a" * 200_000 + "\nDisallow: /b\n" * 50_000)
        for _ in range(20):
            rules.can_fetch("Googlebot", f"https://{HOST}/" + "a" * 2000)
        self.assertLess(time.monotonic() - began, 5)


class Fairness(unittest.TestCase):
    def test_a_link_that_leads_to_another_website_is_not_our_broken_page(self):
        go = ("/go/a", "/go/b", "/go/c", "/go/d")
        site = {**healthy(), "/": page(html("/", links=(*go, *TOPICS))), **{g: moved("https://out.test" + g, 302) for g in go}}
        for status in (403, 404, 503, 999, 0):
            with self.subTest(status=status):
                result = check(site, others={"https://out.test" + g: NO_ANSWER if not status else page("x", status) for g in go})
                self.assertEqual(len(TOPICS), result["pages_checked"])
                self.assertEqual([], result["notes"])
                self.assertFalse({"Broken internal pages (4xx/5xx)", "Internal links to broken pages", "Unreachable pages (network error)"} & set(names(result)))

    def test_a_secure_address_that_forwards_is_a_secure_address(self):
        def answer(parts):
            if parts.hostname not in (HOST, "www." + HOST):
                return None
            if parts.scheme == "https" and parts.hostname == HOST:
                return moved(f"https://www.{HOST}{parts.path}")
            return healthy().get(parts.path) or page("x", 404)
        self.assertNotIn("No secure version (https)", names(served(answer, f"http://{HOST}/")))

    def test_one_slow_moment_is_no_broken_certificate(self):
        for broken, landed in (("https://" + HOST + "/", HOST), ("https://old.test/", HOST)):
            asked = []

            def answer(parts, broken=broken, asked=asked):
                url = parts.geturl()
                if url == broken:
                    asked.append(url)
                    if len(asked) == 1:
                        return NO_ANSWER
                if parts.hostname not in (HOST, "old.test"):
                    return None
                if parts.scheme == "http" or parts.hostname == "old.test":
                    return moved(f"https://{HOST}{parts.path}")
                return healthy().get(parts.path) or page("x", 404)
            with self.subTest(broken=broken):
                self.assertNotIn("insecure_address", [n["kind"] for n in served(answer, broken)["notes"]])

    def test_the_certificate_is_only_named_when_it_is_the_cause(self):
        for error, named in (("certificate has expired", True), ("[Errno 61] Connection refused", False)):
            others = {"https://old.test/": {**NO_ANSWER, "error": error}, "http://old.test/": moved(f"https://{HOST}/")}
            text = next(n["text"] for n in check(healthy(), "https://old.test/", others)["notes"] if n["kind"] == "insecure_address")
            self.assertEqual(named, "certificate" in text, error)

    def test_member_pages_do_not_end_the_check(self):
        members = tuple(f"/members/{i}" for i in range(5))
        result = check({**healthy(), "/": page(html("/", links=(*members, *TOPICS))), **{m: page("x", 401) for m in members}})
        self.assertEqual(len(TOPICS), result["pages_checked"])
        self.assertEqual([], result["notes"])

    def test_an_old_alphabet_is_read_as_written(self):
        body = html("/", title="Садовые домики из дуба", h1="Садовые домики", body="Мы строим домики своими руками. " * 40, lang="ru")
        old = {"status": 200, "headers": {"content-type": "text/html"}, "body": ("<meta charset=windows-1251>" + body).encode("cp1251", "replace")}
        self.assertIn("Садовые", sa.analyse_page(f"https://{HOST}/", old, [f"https://{HOST}/"], HOST)["title"])
        self.assertEqual("é", sa.decode(b'<meta http-equiv="Content-Type" content="text/html; charset=iso-8859-1">\xe9', {})[-1])
        self.assertEqual("é", sa.decode("é".encode(), {"content-type": 'text/html; charset="UTF-8"'}))

    def test_pages_that_differ_only_in_v_are_different_pages(self):
        items = tuple(f"/item?v={i}" for i in range(1, 5))
        paths = ("/", "/index.php?about", *items)
        site = {**only("/"), **{p: page(html(p, links=paths, title=f"Shed {p[-1]} | Northwind", canonical=f"https://{HOST}{p}", body=text_for(p))) for p in paths}}
        self.assertEqual(len(paths), check(site)["pages_checked"])

    def test_a_list_that_was_cut_keeps_its_real_number(self):
        rows = sb.blocker_checks({"pages": [], "sitemap_compare": {"listed": 60, "bad": [f"https://{HOST}/{i}" for i in range(15)], "bad_count": 40,
                                                                   "complete": True, "orphans": [f"https://{HOST}/o{i}" for i in range(15)], "orphan_count": 30}}, [], sv.check)
        self.assertEqual([40, 30], [r["pages"] for r in rows if r["level"] == "warn"])
        many = [{"url": f"https://{HOST}/town/{i}", "title": f"Sheds in Town{i}", "word_count": 200} for i in range(12)]
        self.assertEqual(12, sb.folder_checks(many, sv.check)[0]["pages"])

    def test_words_in_a_real_sentence_are_the_owners(self):
        for text in ("You can create a free website with our partner.", "On the plan, click here to edit the size of the shed.", "Select the box and edit this text as you like."):
            self.assertEqual("", sv.leftover("Garden sheds | Northwind", text), text)
        for text in ("Sheds\nClick here to edit.\nMore", "I'm a paragraph. Click here to add your own text and edit me. It's easy.", "x\nCreate a free website with Weebly\ny"):
            self.assertTrue(sv.leftover("Garden sheds | Northwind", text), text)


class NothingToJudge(unittest.TestCase):
    def unread(self, body: str, others: dict | None = None) -> dict:
        result = check({"/": page(body)}, others=others)
        self.assertIsNone(result["health_score"], result["headline"])
        return result

    def test_pages_with_nothing_on_them_get_no_score(self):
        cookies = "<div>" + "We use cookies to make this site work for you. " * 4 + "</div>"
        for body in ("", "<html><head><title>Northwind</title></head><body></body></html>",
                     '<frameset cols="20%,80%"><frame src="/menu.html"><frame src="/main.html"></frameset><noframes>Your browser shows no frames.</noframes>',
                     '<title>Shop</title><div id="root"></div><script>start()</script>', f'<title>Shop</title><div id="root"></div>{cookies}<script>start()</script>'):
            with self.subTest(body=body):
                self.assertEqual("empty_page", self.unread(body)["unreadable_kind"])
        self.assertNotIn("JavaScript", self.unread("<title>Northwind</title>")["headline"])

    def test_a_page_that_only_leads_on_is_followed(self):
        for wait in ("0;url=/start", "0; URL='https://northwind.test/start'", "3;/start"):
            with self.subTest(wait=wait):
                site = {**healthy(), "/": page(f'<title>x</title><meta http-equiv="refresh" content="{wait}">'), "/start": page(html("/start"))}
                self.assertEqual("ok", check(site)["status"])
        circle = {"/": page('<meta http-equiv=refresh content="0;url=/b">'), "/b": page('<meta http-equiv=refresh content="0;url=/">')}
        self.assertEqual("unreadable", check(circle)["status"])

    def test_a_circle_is_called_a_circle(self):
        result = check({"/": moved("/")})
        self.assertEqual("unreadable", result["status"])
        self.assertEqual("circle", result["unreadable_kind"])
        self.assertIn("keeps forwarding", result["headline"])
        self.assertNotIn("JavaScript", result["headline"])

    def test_a_page_about_domains_is_not_parked(self):
        def kind(text):
            return site_standin.no_page_kind("Ada Webb, web help", [], text, len(text.split()), links=1, password=False, address=f"https://{HOST}/", host=HOST)
        self.assertEqual("", kind("I make sure your domain is registered and your mail works. Call me."))
        self.assertEqual("", kind("Has your domain expired? The day your domain has expired your mail stops. I can help."))
        for text in ("This domain is registered at a registrar.", "This domain has expired.", "The domain northwind.test is for sale.", "Domain is for sale"):
            self.assertEqual("parked", kind(text), text)


class StrangePages(unittest.TestCase):
    def test_a_canonical_nobody_can_read_does_not_stop_the_check(self):
        for address in ("https://ü..test/x", "https://shop.test:abc/über", "https://[::1/x"):
            with self.subTest(address=address):
                self.assertEqual("ok", check({**healthy(), "/sheds": page(html("/sheds", canonical=address))})["status"])

    def test_big_tables_and_pictures_inside_the_page_are_read_quickly(self):
        began = time.monotonic()
        site_prices.AMOUNT.search("111 " * 100_000)
        sd.shown_picture({"srcset": "data:image/png;base64," + "a" * 400_000 + " 400w"})
        sd.shown_picture({"srcset": "a, " * 200_000})
        self.assertLess(time.monotonic() - began, 3)

    def test_the_picture_a_browser_takes(self):
        self.assertEqual("/b.jpg", sd.shown_picture({"srcset": "/a.jpg 400w,/b.jpg 800w, /c.jpg 1600w", "src": "/z.jpg"}))
        self.assertEqual("/z.jpg", sd.shown_picture({"srcset": "/a.jpg 1x, /b.jpg 2x", "src": "/z.jpg"}))

    def test_a_length_that_is_no_number(self):
        for said in ("²", "9" * 5000, "-1"):
            self.assertIsInstance(sa._packed_size(None, b"abc", {"content-length": said, "content-encoding": "gzip"}), int)


class ReadsAsOne(unittest.TestCase):
    def test_the_total_lies_between_the_scores_of_its_areas(self):
        every = [("fail", "technical", "HTTP redirects to HTTPS"), ("warn", "on-page", "Title length"), ("fail", "on-page", "Exactly one H1"),
                 ("pass", "ai-search", "Prices shown as text"), ("fail", "technical", "XML sitemap reachable"), ("fail", "technical", sv.HIDDEN)]
        for n in range(1, len(every) + 1):
            with self.subTest(n=n):
                out = sv.summarise([sv.check(*c, "x") for c in every[:n]])
                self.assertLessEqual(min(out["subscores"].values()), out["health_score"])
                self.assertLessEqual(out["health_score"], max(out["subscores"].values()))

    def test_every_page_named_says_what_was_seen_and_a_cut_line_says_so(self):
        urls = [f"https://a.test/{i}" for i in range(20)]
        rows = sv.check("warn", "on-page", "Meta description", "x", urls, found={u: "many words " * 40 for u in urls})["found"]
        self.assertEqual(sv.MAX_URLS, len(rows))
        self.assertTrue(rows[0]["text"].endswith((" many…", " words…")))
        self.assertLessEqual(len(rows[0]["text"]), sv.MAX_FOUND_TEXT)


class SavedSafely(unittest.TestCase):
    def saved(self, *urls: str, text: str = "x") -> dict:
        return history.clean_audit({"site": "x", "problems": [{"check": "a", "detail": text, "example_urls": list(urls),
                                                               "found": [{"url": urls[0], "text": text}]}]})["problems"][0]

    def test_no_key_in_an_address_is_kept(self):
        base = f"https://{HOST}/welcome"
        for tail in ("?jwt=abc", "?t=abc", "?access=1", "?otp=482913", "?pwd=x", "?hash=ab", "?ticket=9", "?invite=q", "?phone=0123", "?page=2;token=abc",
                     "#access_token=abc", "?id=0b7e6a52-8f0e-4b8e-9a55-6fd1f1f0c1aa", "?session=SECRETKEY123"):
            with self.subTest(tail=tail):
                kept = self.saved(base + tail, text=f"Leads to {base + tail} for now")
                self.assertEqual([base], kept["example_urls"])
                self.assertEqual([{"url": base, "text": f"Leads to {base} for now"}], kept["found"])
                self.assertNotIn(tail, kept["detail"])

    def test_what_tells_two_pages_apart_is_kept(self):
        for tail in ("?page=2", "?id=17", "?lang=de&p=4", "?page_id=8"):
            self.assertEqual([f"http://{HOST}/x{tail}"], self.saved(f"http://{HOST}/x{tail}")["example_urls"])

    def test_wrong_shapes_are_left_out_and_not_fatal(self):
        for odd in ({"problems": [{"check": "a", "names": 5}]}, {"notes": {"a": 1}}, {"problems": {"a": 1}}, {"notes": "x"}, {"problems": [{"check": "a", "names": {"about": 1}}]}):
            with self.subTest(odd=odd):
                self.assertEqual("x", history.clean_audit({"site": "x", **odd})["site"])
        record, _ = saved_records.audit({"date": "2026-12-01", "problems": [{"check": "a", "detail": "", "example_urls": [], "names": 5}]}, "k")
        self.assertNotIsInstance(record["problems"][0].get("names"), int)


if __name__ == "__main__":
    unittest.main()
