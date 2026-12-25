"""The engine report card is read from saved answers and the price list only."""
import os
import sys
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "connector"))
import engine_report as er  # noqa: E402
import tools  # noqa: E402


def snap(label, by_engine, since_last=None):
    return {"snapshot": label, "engines": sorted(by_engine), "by_engine": by_engine, "since_last": since_last}


def rates(share):
    return {"prompts": 20, "recommendation_share": share, "rs_low": max(0, share - 0.1), "rs_high": min(1, share + 0.1),
            "mentioned_rate": share, "cited_rate": share / 2}


RUNS = [
    {"snapshot": "dec", "prompt_id": "p1", "platform": "chatgpt", "cited_domains": "g2.com;www.example.com"},
    {"snapshot": "dec", "prompt_id": "p2", "platform": "chatgpt", "cited_domains": "g2.com;reddit.com"},
    {"snapshot": "dec", "prompt_id": "p1", "platform": "google-aio", "cited_domains": ""},
    {"snapshot": "nov", "prompt_id": "p1", "platform": "chatgpt", "cited_domains": "old.com"},
]
SNAPS = [snap("nov", {"chatgpt": rates(0.2)}),
         snap("dec", {"chatgpt": rates(0.35), "google-aio": rates(0.5)}, {"previous": "nov", "by_engine": {"chatgpt": 0.15}})]
BRAND = {"name": "Example", "domain": "example.com"}


class EngineReportTests(unittest.TestCase):
    def setUp(self):
        self.report = er.engine_report(RUNS, SNAPS, BRAND)

    def test_an_old_address_is_yours_too(self):
        rows = [{**RUNS[0], "cited_domains": "oldexample.example;www.example.com;g2.com"}]
        sites = next(e for e in er.engine_report(rows, SNAPS, {**BRAND, "aliases": ["oldexample.example"]})["engines"] if e["engine"] == "chatgpt")["top_cited_sites"]
        self.assertEqual({s["site"]: s["yours"] for s in sites}, {"oldexample.example": True, "example.com": True, "g2.com": False})

    def test_no_round_means_no_report(self):
        self.assertIsNone(er.engine_report([], [], BRAND))

    def test_engines_are_the_latest_round_best_first(self):
        self.assertEqual(self.report["round"], "dec")
        self.assertEqual(self.report["previous_round"], "nov")
        self.assertEqual([e["engine"] for e in self.report["engines"]], ["google-aio", "chatgpt"])
        chatgpt = self.report["engines"][1]
        self.assertEqual((chatgpt["label"], chatgpt["answers"]), ("ChatGPT", 2))

    def test_change_is_against_the_round_before_and_null_when_it_had_no_such_engine(self):
        by = {e["engine"]: e for e in self.report["engines"]}
        self.assertAlmostEqual(by["chatgpt"]["change_since_last_round"], 0.15)
        self.assertIsNone(by["google-aio"]["change_since_last_round"])

    def test_top_cited_sites_count_answers_and_mark_your_own_site(self):
        chatgpt = next(e for e in self.report["engines"] if e["engine"] == "chatgpt")
        self.assertEqual(chatgpt["top_cited_sites"][0], {"site": "g2.com", "answers": 2, "yours": False})
        self.assertIn({"site": "example.com", "answers": 1, "yours": True}, chatgpt["top_cited_sites"])
        self.assertNotIn("old.com", [s["site"] for s in chatgpt["top_cited_sites"]])  # other rounds are left out

    def test_prices_come_from_the_price_list(self):
        by = {e["engine"]: e for e in self.report["engines"]}
        self.assertEqual(by["chatgpt"]["price_per_answer_usd"], tools.PRICES["jobs"]["ai_brand_check"]["per_unit"])
        self.assertEqual(by["google-aio"]["price_per_answer_usd"], tools.PRICES["jobs"]["ai_overview"]["per_unit"])

    def test_every_other_engine_is_listed_as_not_checked_with_its_price(self):
        missing = [e["engine"] for e in self.report["not_checked"]]
        self.assertEqual(missing, [e for e in tools.ENGINE_ORDER if e not in ("chatgpt", "google-aio")])
        self.assertEqual(len(missing), 6)
        self.assertTrue(all(e["price_per_answer_usd"] for e in self.report["not_checked"]))
        self.assertEqual(set(er.LABELS), set(tools.ENGINE_ORDER))

    def test_rounds_counted_differently_are_not_compared(self):
        report = er.engine_report(RUNS, [SNAPS[0], {**SNAPS[1], "since_last": None}], BRAND)
        self.assertTrue(all(e["change_since_last_round"] is None for e in report["engines"]))

    def test_unknown_engine_is_kept_with_no_price(self):
        report = er.engine_report([], [snap("x", {"copilot": rates(0.1)})], BRAND)
        self.assertEqual(report["engines"][0]["label"], "copilot")
        self.assertIsNone(report["engines"][0]["price_per_answer_usd"])


if __name__ == "__main__":
    unittest.main()
