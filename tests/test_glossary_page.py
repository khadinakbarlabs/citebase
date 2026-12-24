"""The glossary page (/glossary/): the one place that says what a check costs. Its numbers come from connector/prices.json."""
import datetime as dt
import os
import re
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT / "scripts"), str(ROOT / "connector")]
import build_site  # noqa: E402
import glossary_page as gp  # noqa: E402
import tools  # noqa: E402

TODAY = dt.date(2026, 12, 24)


class GlossaryTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.source = (ROOT / "site" / "glossary.html").read_text()
        cls.page = gp.fill(cls.source, TODAY)

    def test_every_job_with_a_price_is_on_the_page(self):
        named = [job for _, jobs in gp.GROUPS for job in jobs]
        self.assertEqual(sorted(named), sorted(tools.PRICES["jobs"]))
        self.assertEqual(len(named), len(set(named)))
        for _, jobs in gp.GROUPS:
            for name, unit in jobs.values():
                self.assertIn(name, self.page)
                self.assertIn(unit, self.page)

    def test_amounts_are_written_so_anyone_can_read_them_and_never_too_low(self):
        for usd, words in ((0.08, "8 cents"), (0.01, "1 cent"), (0.0001, "0.01 cents"), (0.00099, "0.1 cents"), (0.0065, "0.65 cents"),
                           (0.0499, "5 cents"), (0.126, "12.6 cents"), (1.5, "$1.50"), (28.24, "$28.24")):
            self.assertEqual(gp.amount(usd), words)

    def test_the_price_in_force_today_is_shown(self):
        self.assertIn("10 cents", gp.row("work_email", TODAY))
        self.assertIn("3 cents", gp.row("work_email", dt.date(2026, 12, 18)))
        self.assertIn("6.5 cents each time it runs", gp.row("keyword_ideas", TODAY))
        self.assertIn("running cost", gp.row("email_verify", TODAY))

    def test_the_big_checks_say_the_same_as_the_service(self):
        for pack in ("ai_check_pilot", "ai_check"):
            quote = tools.quote_cost(pack=pack, today=TODAY)
            most = sum(run["max_cost_per_run_usd"] * run["runs"] for run in quote["run_caps"])  # what Apify is told, run by run
            self.assertGreaterEqual(most, quote["suggested_cap_usd"])
            self.assertIn("never more than " + gp.amount(most), self.page)
        self.assertIn(gp.amount(tools.PRICES["jobs"]["ai_brand_check"]["per_unit"]), self.page)

    def test_no_job_can_cost_more_than_its_line_says(self):
        for job, spec in tools.PRICES["jobs"].items():
            each, run = gp.at_most(job, TODAY)
            for units, runs in ((1, 1), (40, 1), (40, 3)):
                parts = tools._job_parts(tools.job_pricing(job, TODAY), units, runs)
                real = sum(parts.values()) - parts["compute"]  # Apify's running cost has words of its own
                self.assertGreaterEqual(units * each + runs * (run + gp.start_fee()) + 1e-9, real, job)
            seldom = [e for e in spec.get("other_events", []) if e["event"] not in gp.NEVER_ASKED_FOR]
            for event in seldom:
                self.assertIn(gp.amount(event["price_usd"]), gp.row(job, TODAY), job)

    def test_fees_that_come_only_sometimes_are_in_the_price(self):
        for job, words in (("ai_overview", "0.6 cents"), ("tech_stack", "1.2 cents"), ("quora_question", "plus 2 cents each time it runs"),
                           ("review_site", "plus 4 cents each time it runs"), ("youtube_result", "1 cent more"),
                           ("news_article", "0.5 cents more")):
            self.assertIn(words, gp.row(job, TODAY), job)
        self.assertIn("costs up to 0.6 cents for each question", self.page)

    def test_nothing_is_left_to_fill_in_and_the_source_holds_no_price(self):
        self.assertFalse(re.findall(r"__(?!SITE__)[A-Z_]+__", self.page))
        self.assertNotRegex(self.source, r"\$\d|\d cents?")

    def test_it_is_built_and_linked(self):
        with tempfile.TemporaryDirectory() as folder:
            out = Path(folder)
            build_site.build("https://citebase.example", out)
            page = (out / "glossary" / "index.html").read_text()
            self.assertIn("https://citebase.example/glossary/", page)
            self.assertNotIn("__", re.sub(r"<[^>]+>", "", page))
            self.assertIn("Content-Security-Policy", page)
            self.assertNotIn(" style=", page)
            self.assertIn('id="checks"', page)
            self.assertIn('href="glossary/"', (out / "index.html").read_text())
            self.assertIn('href="/glossary/"', (out / "terms" / "index.html").read_text())

    def test_no_page_promises_a_price_before_a_run_any_more(self):
        for name in ("landing.html", "terms.html", "privacy.html"):
            text = (ROOT / "site" / name).read_text()
            self.assertNotRegex(text, r"(?i)prices? shown before|see the limit first|you see its data charge cap|shows live monthly usage")


if __name__ == "__main__":
    unittest.main()
