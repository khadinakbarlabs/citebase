"""Blocker and buyer-page checks (scripts/site_blockers.py): pure functions over crawled page facts."""
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "scripts"))
import site_audit as sa  # noqa: E402
import site_blockers as sb  # noqa: E402


def page(url, **kw):
    base = {"url": url, "final_url": url, "status": 200, "depth": 1, "word_count": 500, "title": "Acme",
            "h1": ["Acme"], "lead": "", "slug": url.split("example.com")[-1], "cta_early": True,
            "hidden_sections": 0, "stock_images": 0, "placeholders": [], "staging_links": [],
            "utm_internal_links": 0, "has_price": True, "blocked_for": [], "canonical": url}
    base.update(kw)
    return base


def names(checks):
    return {c["check"]: c for c in checks}


class BlockerTests(unittest.TestCase):
    def run_blockers(self, pages, **audit):
        return names(sb.blocker_checks({"pages": pages, **audit}, pages, sa.check, sa.norm))

    def test_pricing_page_blocked_for_google_fails(self):
        pages = [page("https://example.com/pricing", blocked_for=["Googlebot"])]
        c = self.run_blockers(pages)["Pages blocked for Google or AI search bots"]
        self.assertEqual(c["level"], "fail")
        self.assertIn("pricing", c["detail"])

    def test_blog_blocked_for_chatgpt_only_warns(self):
        pages = [page("https://example.com/blog/a", blocked_for=["OAI-SearchBot"])]
        self.assertEqual(self.run_blockers(pages)["Pages blocked for Google or AI search bots"]["level"], "warn")

    def test_nothing_blocked_passes(self):
        self.assertEqual(self.run_blockers([page("https://example.com/a")])
                         ["Pages blocked for Google or AI search bots"]["level"], "pass")

    def test_broken_canonical_target_fails(self):
        targets = {"https://example.com/a": {"canonical": "https://example.com/old", "status": 404, "problem": "broken"}}
        c = self.run_blockers([page("https://example.com/a")], canonical_targets=targets)["Canonical targets work"]
        self.assertEqual(c["level"], "fail")

    def test_canonical_to_a_redirect_only_warns(self):
        targets = {"https://example.com/a": {"canonical": "https://example.com/a/", "status": 200, "problem": "redirect"}}
        c = self.run_blockers([page("https://example.com/a")], canonical_targets=targets)["Canonical targets work"]
        self.assertEqual(c["level"], "warn")

    def test_address_words_missing_from_title_warns(self):
        p = page("https://example.com/features", title="What you can do with Acme", h1=["What you can do with Acme"],
                 lead="What you can do with Acme today.")
        self.assertEqual(self.run_buyer([p])["Search words at the start of buyer pages"]["level"], "warn")

    def run_buyer(self, pages):
        return names(sb.buyer_page_checks({"pages": pages}, pages, sa.check))

    def test_placeholders_and_staging_links_flagged(self):
        pages = [page("https://example.com/a", placeholders=["{{"], staging_links=["acme.vercel.app"])]
        got = self.run_blockers(pages)
        self.assertEqual(got["Template placeholders in titles or page data"]["level"], "fail")
        self.assertIn("acme.vercel.app", got["Links to staging or preview sites"]["detail"])

    def test_search_pages_flagged_unless_noindex(self):
        pages = [page("https://example.com/search?q=x"), page("https://example.com/search?q=y", noindex=True)]
        c = self.run_blockers(pages)["Search and share pages left indexable"]
        self.assertEqual(c["urls"], ["https://example.com/search?q=x"])

    def test_sitemap_orphans_only_when_crawl_complete(self):
        pages = [page("https://example.com/"), page("https://example.com/a")]
        smap = ["https://example.com/", "https://example.com/a", "https://example.com/lonely"]
        inlinked = {sa.norm("https://example.com/a")}
        full = sb.compare_sitemap(smap, pages, inlinked, sa.norm("https://example.com/"), True, sa.norm)
        self.assertEqual(full["orphan_count"], 1)
        partial = sb.compare_sitemap(smap, pages, inlinked, sa.norm("https://example.com/"), False, sa.norm)
        self.assertNotIn("orphans", partial)

    def test_sitemap_lists_redirecting_page(self):
        pages = [page("https://example.com/a", redirects=1)]
        out = sb.compare_sitemap(["https://example.com/a"], pages, set(), "https://example.com/", False, sa.norm)
        self.assertEqual(out["bad_count"], 1)


class BuyerPageTests(unittest.TestCase):
    def run_buyer(self, pages, **audit):
        return names(sb.buyer_page_checks({"pages": pages, **audit}, pages, sa.check))

    def test_matching_words_pass(self):
        p = page("https://example.com/payroll-software-pricing", title="Payroll software pricing | Acme",
                 h1=["Payroll software pricing"], lead="Payroll software pricing for small teams starts at $9.")
        self.assertEqual(self.run_buyer([p])["Search words at the start of buyer pages"]["level"], "pass")

    def test_h1_that_drifts_from_title_warns(self):
        p = page("https://example.com/pricing", title="Payroll software pricing | Acme", h1=["Simple plans"],
                 lead="Choose a plan.")
        self.assertEqual(self.run_buyer([p])["Search words at the start of buyer pages"]["level"], "warn")

    def test_no_early_cta_and_hidden_answers(self):
        p = page("https://example.com/vs/rival", cta_early=False, hidden_sections=2)
        got = self.run_buyer([p])
        self.assertIn("Call to action in the first screen", got)
        self.assertIn("Answers hidden in collapsed sections", got)

    def test_no_price_anywhere_warns(self):
        pages = [page(f"https://example.com/p{i}", has_price=False) for i in range(3)]
        self.assertIn("Prices shown as text", self.run_buyer(pages))

    def test_missing_trust_pages_named(self):
        got = self.run_buyer([page("https://example.com/a")],
                             trust_pages={"about": True, "contact": False, "privacy": True, "terms": False})
        self.assertIn("contact, terms", got["About, contact, privacy and terms pages"]["detail"])

    def test_stock_images_flagged(self):
        self.assertIn("Stock photos instead of real screenshots",
                      self.run_buyer([page("https://example.com/a", stock_images=2)]))


class HelperTests(unittest.TestCase):
    def test_main_phrase_takes_first_segment(self):
        self.assertEqual(sb.main_phrase("Best payroll app - Acme"), "Best payroll app")
        self.assertEqual(sb.main_phrase("Payroll | Acme"), "Payroll")

    def test_trust_pages(self):
        got = sb.trust_pages({"https://example.com/about-us", "https://example.com/legal/privacy"})
        self.assertTrue(got["about"])
        self.assertFalse(got["contact"])

    def test_template_folder_detected(self):
        pages = [page(f"https://example.com/for/job-{i}", title=f"Payroll for Job{i} | Acme", word_count=300)
                 for i in range(12)]
        folders = sb.folder_stats(pages)
        self.assertEqual(folders[0]["folder"], "/for/")
        self.assertGreaterEqual(folders[0]["title_likeness"], sb.TEMPLATE_LIKENESS)
        self.assertTrue(sb.folder_checks(pages, sa.check))

    def test_staging_hosts(self):
        self.assertTrue(sb.STAGING_HOST.search("acme.vercel.app"))
        self.assertTrue(sb.STAGING_HOST.search("staging.acme.com"))
        self.assertFalse(sb.STAGING_HOST.search("www.acme.com"))

    def test_parser_records_link_position_and_lead(self):
        p = sa.PageParser()
        p.feed("<html><body><nav>Home About</nav><h1>Payroll pricing</h1><p>Payroll pricing starts at $9 per "
               "month.</p><a href='/signup'>Start free trial</a></body></html>")
        facts = sb.page_facts(p, "https://example.com/pricing", "example.com", "")
        self.assertTrue(facts["cta_early"])
        self.assertTrue(facts["lead"].startswith("Payroll pricing"))
        self.assertTrue(facts["has_price"])

    def test_minified_jsonld_is_not_a_placeholder(self):
        p = sa.PageParser()
        p.feed("<html><head><title>Nan's Bakery prices</title><script type='application/ld+json'>"
               '{"@type":"Organization","address":{"@type":"PostalAddress","addressLocality":"Leeds"}}'
               '</script></head><body><h1>Prices</h1></body></html>')
        self.assertEqual(sb.page_facts(p, "https://example.com/", "example.com", "")["placeholders"], [])

    def test_real_placeholders_still_found(self):
        p = sa.PageParser()
        p.feed('<html><head><title>{{product_name}} pricing</title><script type="application/ld+json">'
               '{"name":"undefined"}</script></head><body><h1>x</h1></body></html>')
        found = sb.page_facts(p, "https://example.com/", "example.com", "")["placeholders"]
        self.assertIn("{{", found)
        self.assertIn("undefined", found)

    def test_sitemap_on_www_host_matches_crawl(self):
        pages = [page("https://acme.com/"), page("https://acme.com/a?x=1&y=2")]
        locs = sb.sitemap_locs("<urlset><url><loc>https://www.acme.com/a?x=1&amp;y=2</loc></url></urlset>", 10)
        out = sb.compare_sitemap(locs, pages, {sa.norm("https://acme.com/a?x=1&y=2")}, "https://acme.com/", True,
                                 sa.norm)
        self.assertEqual(out["listed"], 1)
        self.assertEqual(out["orphan_count"], 0)

    def test_terms_of_use_counts(self):
        self.assertTrue(sb.trust_pages({"https://acme.com/terms-of-use", "https://acme.com/privacy-notice"})["terms"])


if __name__ == "__main__":
    unittest.main()
