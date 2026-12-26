"""Deeper free site checks (scripts/site_deep.py): pure functions over crawl facts, plus one local-server crawl."""
import http.server
import json
import os
import sys
import threading
import unittest
from unittest import mock

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "scripts"))
import site_audit as sa  # noqa: E402
import site_deep as sd  # noqa: E402

BASE = "https://example.com"
TEXT = " ".join(f"token{i}" for i in range(300))


def page(path, **kw):
    url = BASE + path
    base = {"url": url, "final_url": url, "status": 200, "depth": 1, "word_count": 500, "title": "Acme",
            "h1": [path], "canonical": url, "noindex": False}
    base.update(kw)
    return base


def names(checks):
    return {c["check"]: c for c in checks}


def ld(obj):
    return [json.dumps(obj)]


class SchemaGapTests(unittest.TestCase):
    def test_complete_product_has_no_gaps(self):
        self.assertEqual(sd.schema_gaps(ld({"@type": "Product", "name": "A", "offers": {"price": "9"}})), [])

    def test_product_without_offers_or_rating_is_flagged(self):
        gaps = sd.schema_gaps(ld({"@type": "Product", "name": "A"}))
        self.assertEqual(gaps, ["Product: missing offers or review or aggregateRating"])

    def test_software_app_needs_a_price_inside_offers(self):
        gaps = sd.schema_gaps(ld({"@type": "SoftwareApplication", "name": "A", "offers": {"priceCurrency": "USD"},
                                  "aggregateRating": {"ratingValue": 4}}))
        self.assertEqual(gaps, ["Software app: missing offers.price"])

    def test_faq_question_without_answer_text(self):
        faq = {"@type": "FAQPage", "mainEntity": [
            {"@type": "Question", "name": "Q1", "acceptedAnswer": {"text": "A1"}},
            {"@type": "Question", "name": "Q2", "acceptedAnswer": {}}]}
        self.assertIn("1 questions", sd.schema_gaps(ld(faq))[0])

    def test_graph_items_are_checked_and_nested_items_are_not(self):
        graph = {"@graph": [{"@type": "Organization", "name": "Acme"},
                            {"@type": "Product", "name": "A", "review": {"@type": "Review"}}]}
        self.assertEqual(sd.schema_gaps(ld(graph)), ["Organization: missing url"])

    def test_bad_json_is_ignored(self):
        self.assertEqual(sd.schema_gaps(["{not json"]), [])

    def test_check_names_the_family(self):
        pages = [page("/a", schema_gaps=["Product: missing offers or review or aggregateRating"])]
        c = names(sd.schema_field_checks(pages, sa.check))["Product structured data has its required fields"]
        self.assertEqual(c["level"], "warn")


class DuplicateTests(unittest.TestCase):
    def test_identical_text_is_a_near_duplicate(self):
        pages = [page("/a", minhash=sd.minhash(TEXT)), page("/b", minhash=sd.minhash(TEXT + " extra")),
                 page("/c", minhash=sd.minhash(" ".join(f"other{i}" for i in range(300))))]
        sd.near_duplicates(pages)
        self.assertEqual(pages[1].get("near_duplicate_of"), BASE + "/a")
        self.assertNotIn("near_duplicate_of", pages[2])
        self.assertTrue(all("minhash" not in p for p in pages))

    def test_short_pages_get_no_signature(self):
        self.assertIsNone(sd.minhash("only a few words here"))

    def test_same_h1_flagged_but_canonicalised_copies_are_not(self):
        pages = [page("/a", h1=["Payroll"]), page("/b", h1=["Payroll"]),
                 page("/c", h1=["Payroll"], canonical=BASE + "/a")]
        c = names(sd.duplicate_checks(pages, sa.check))["Unique H1 headings"]
        self.assertEqual(c["urls"], [BASE + "/a", BASE + "/b"])


class IndexingTests(unittest.TestCase):
    def run_checks(self, read, **audit):
        audit.setdefault("pages", read)
        return names(sd.indexing_checks(audit, read, sa.check))

    def test_header_noindex_on_pricing_fails(self):
        c = self.run_checks([page("/pricing", header_robots="noindex")])["noindex sent in the X-Robots-Tag header"]
        self.assertEqual(c["level"], "fail")

    def test_index_and_noindex_together_is_mixed(self):
        c = self.run_checks([page("/a", meta_robots="index, follow", header_robots="noindex", noindex=True)])
        self.assertEqual(c["Mixed index signals"]["level"], "warn")

    def test_noindex_alone_is_not_mixed(self):
        c = self.run_checks([page("/a", meta_robots="noindex", noindex=True)])
        self.assertEqual(c["Mixed index signals"]["level"], "pass")

    def test_loops_and_temporary_redirects(self):
        pages = [page("/a"), {"url": BASE + "/x", "status": 302, "redirect_loop": True, "redirect_codes": [302]},
                 {"url": BASE + "/orders", "final_url": BASE + "/login", "status": 200, "redirect_codes": [302]}]  # meant to be temporary
        c = self.run_checks(pages[:1], pages=pages)
        self.assertEqual(c["Redirect loops"]["level"], "fail")
        self.assertEqual(c["Permanent redirects (301) for moved pages"]["urls"], [BASE + "/x"])

    def test_paginated_page_pointing_to_page_one(self):
        c = self.run_checks([page("/blog/page/3", canonical=BASE + "/blog")])
        self.assertIn("Paginated pages canonicalised to page 1", c)

    def test_parameter_address_canonical_to_itself(self):
        c = self.run_checks([page("/shoes?color=red")])
        self.assertIn("Parameter addresses that can be indexed", c)
        self.assertNotIn("Parameter addresses that can be indexed",
                         self.run_checks([page("/shoes?color=red", canonical=BASE + "/shoes")]))

    def test_canonical_chain_reported(self):
        targets = {BASE + "/a": {"canonical": BASE + "/b", "status": 200, "problem": "chain"}}
        self.assertIn("Canonical chains", self.run_checks([page("/a")], canonical_targets=targets))

    def test_canonical_targets_marks_a_chain(self):
        pages = [page("/a", canonical=BASE + "/b"), page("/b", canonical=BASE + "/c")]
        self.assertEqual(sa.canonical_targets(pages)[BASE + "/a"]["problem"], "chain")


class LinkTests(unittest.TestCase):
    def test_links_to_broken_and_buyer_paths(self):
        pages = [page("/", depth=0, internal_links=[BASE + "/gone", BASE + "/vs-rival"]),
                 page("/gone", status=404), page("/pricing", internal_links=[BASE + "/"]),
                 page("/vs-rival", internal_links=[BASE + "/"])]
        del pages[1]["word_count"]
        facts = sd.link_facts(pages, sa.norm)
        self.assertEqual(pages[0]["links_to_broken"], [BASE + "/gone"])
        self.assertFalse(facts["home_links_pricing"])
        self.assertEqual(facts["comparison_without_pricing"], [BASE + "/vs-rival"])
        checks = names(sd.buyer_path_checks({"link_facts": facts}, sa.check))
        self.assertEqual(checks["Pricing one click from home"]["level"], "warn")
        self.assertIn("Comparison pages link to pricing", checks)

    def test_no_pricing_page_means_no_buyer_path_checks(self):
        self.assertEqual(sd.buyer_path_checks({"link_facts": {"pricing_pages": []}}, sa.check), [])

    def test_orphan_money_page_fails(self):
        audit = {"pages": [], "sitemap_compare": {"complete": True, "orphans": [BASE + "/pricing", BASE + "/blog/x"]}}
        c = names(sd.link_checks(audit, [], sa.check, sa.is_money_page))["Buyer pages with no links in"]
        self.assertEqual(c["urls"], [BASE + "/pricing"])

    def test_sample_requests_finds_broken_links_and_heavy_images(self):
        pages = [page("/a", external_sample=["https://gone.test/x", "https://ok.test/"],
                      image_sample=[BASE + "/big.png", BASE + "/small.png"])]
        answers = {"https://gone.test/x": {"status": 404}, "https://ok.test/": {"status": 200},
                   BASE + "/big.png": {"status": 200, "length": str(900 * 1024)},
                   BASE + "/small.png": {"status": 200, "length": "2048"}}
        out = sd.sample_requests(pages, "example.com", answers.__getitem__)
        self.assertEqual([b["url"] for b in out["broken_external"]], ["https://gone.test/x"])
        self.assertEqual(out["big_images"][0]["kb"], 900)
        self.assertNotIn("image_sample", pages[0])
        checks = names(sd.speed_checks({"sample_requests": out}, pages, sa.check)
                       + sd.link_checks({"pages": pages, "sample_requests": out}, pages, sa.check, sa.is_money_page))
        self.assertEqual(checks["Images under 300 KB (sample)"]["level"], "warn")
        self.assertEqual(checks["Broken outbound links (sample)"]["urls"], [BASE + "/a"])

    def test_sample_skipped_after_deadline(self):
        pages = [page("/a", external_sample=["https://x.test/"])]
        self.assertEqual(sd.sample_requests(pages, "example.com", lambda u: {}, deadline=0)["checked"], False)


class HreflangTests(unittest.TestCase):
    def test_one_way_pair_and_bad_code(self):
        pages = [page("/en", hreflang_links=[["en", BASE + "/en"], ["de_DE", BASE + "/de"]]),
                 page("/de", hreflang_links=[["de", BASE + "/de"]])]
        c = names(sd.hreflang_checks(pages, sa.check))
        self.assertEqual(c["hreflang return links"]["urls"], [BASE + "/en"])
        self.assertEqual(c["hreflang language codes valid"]["urls"], [BASE + "/en"])
        self.assertNotIn("hreflang x-default", c)  # optional: a site with two languages needs no third choice

    def test_no_hreflang_means_no_checks(self):
        self.assertEqual(sd.hreflang_checks([page("/a")], sa.check), [])


class OrderTests(unittest.TestCase):
    def test_money_page_problems_sort_first_within_a_level(self):
        checks = [sa.check("warn", "a-area", "Blog thing", "x", [BASE + "/blog/a"]),
                  sa.check("warn", "z-area", "Pricing thing", "x", [BASE + "/blog/b", BASE + "/pricing"]),
                  sa.check("fail", "z-area", "Broken", "x"),
                  sa.check("warn", "z-area", "Images under 300 KB (sample)", "x")]
        out = sa.order_checks(checks, sa.money_url)
        self.assertEqual([c["check"] for c in out], ["Broken", "Pricing thing", "Blog thing", "Images under 300 KB (sample)"])
        self.assertEqual(out[1]["urls"][0], BASE + "/pricing")


HOME = """<!doctype html><html lang="en"><head><title>Deep fixture home page title</title>
<meta name="viewport" content="width=device-width"><link rel="canonical" href="/">
<link rel="alternate" hreflang="en" href="/"><link rel="alternate" hreflang="x-default" href="/"></head>
<body><h1>Home</h1><p>Hello</p><a href="/loop-a">Loop</a> <a href="/old">Old</a> <a href="/missing">Gone</a>
<a href="/blog" rel="nofollow">Blog</a> <a href="/pricing">Pricing</a></body></html>"""
PLAIN = """<!doctype html><html lang="en"><head><title>Deep fixture plain page title</title>
<meta name="viewport" content="width=device-width"></head><body><h1>{h}</h1><p>Hi</p></body></html>"""
ROUTES = {"/": (200, {"Content-Type": "text/html"}, HOME),
          "/loop-a": (301, {"Location": "/loop-b"}, ""), "/loop-b": (301, {"Location": "/loop-a"}, ""),
          "/old": (302, {"Location": "/blog"}, ""),
          "/blog": (200, {"Content-Type": "text/html"}, PLAIN.format(h="Blog")),
          "/pricing": (200, {"Content-Type": "text/html", "X-Robots-Tag": "noindex"}, PLAIN.format(h="Pricing")),
          "/robots.txt": (200, {"Content-Type": "text/plain"}, "User-agent: *\nAllow: /\n")}


class Handler(http.server.BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def _send(self, with_body):
        status, headers, body = ROUTES.get(self.path, (404, {"Content-Type": "text/html"}, "<h1>nope</h1>"))
        data = body.encode()
        self.send_response(status)
        for k, v in {**headers, "Content-Length": str(len(data))}.items():
            self.send_header(k, v)
        self.end_headers()
        if with_body:
            self.wfile.write(data)

    def do_GET(self):
        self._send(True)

    def do_HEAD(self):
        self._send(False)


class CrawlTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        cls.base = f"http://127.0.0.1:{cls.server.server_address[1]}"
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()

    def setUp(self):
        sa.ALLOW_PRIVATE = True
        patcher = mock.patch.object(sa, "TIMEOUT_S", 3)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.addCleanup(setattr, sa, "ALLOW_PRIVATE", False)

    def test_crawl_finds_loops_temporary_redirects_header_noindex_and_broken_links(self):
        audit = sa.crawl(self.base + "/", 20, 0.0)
        by = names(sa.score(audit))
        self.assertEqual(by["Redirect loops"]["level"], "fail")
        self.assertEqual(by["Permanent redirects (301) for moved pages"]["level"], "warn")
        self.assertEqual(by["noindex sent in the X-Robots-Tag header"]["level"], "fail")
        self.assertEqual(by["Internal links to broken pages"]["level"], "warn")
        self.assertIn("nofollow on links to your own pages", by)
        self.assertEqual(by["Pricing one click from home"]["level"], "pass")
        home = next(p for p in audit["pages"] if p.get("depth") == 0)
        self.assertIsInstance(home["ttfb_ms"], int)
        self.assertNotIn("minhash", home)

    def test_money_pages_are_read_first(self):
        audit = sa.crawl(self.base + "/", 2, 0.0)
        self.assertEqual([p["url"].rsplit("/", 1)[-1] for p in audit["pages"]], ["", "pricing"])

    def test_head_reads_length_without_a_body(self):
        res = sa.head(self.base + "/blog")
        self.assertEqual(res["status"], 200)
        self.assertGreater(int(res["length"]), 0)

    def test_head_refuses_private_addresses_by_default(self):
        sa.ALLOW_PRIVATE = False
        self.assertIn("blocked", sa.head(self.base + "/")["error"])


if __name__ == "__main__":
    unittest.main()
