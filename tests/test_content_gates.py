"""Content gates: page draft publish check, refresh and prune lists."""
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "connector"))
import tools  # noqa: E402
import work_plan  # noqa: E402

GOOD = """# Payroll app for dentists

A payroll app for dentists pays chairside staff and hygienists on their real schedules. We tested four apps on our own
clinic's payroll for two months, and saw setup take 40% less time ([source](https://example.com/study)).
"""


class DraftGateTests(unittest.TestCase):
    def test_good_draft_is_ready(self):
        out = tools.check_page_draft(GOOD, "payroll app for dentists")
        self.assertEqual(out["problems"], [])
        self.assertEqual(len(out["publish_questions"]), 5)

    def test_weak_draft_lists_problems(self):
        out = tools.check_page_draft("# Best tools 2027\n\nPayroll is hard. 70% of firms agree. [NEED FACT: price]",
                                     "payroll app for dentists")
        text = " ".join(out["problems"])
        for part in ("title", "first sentence", "year", "NEED FACT", "first-hand", "source link"):
            self.assertIn(part, text)
        self.assertFalse(out["ready"])

    def test_target_search_required(self):
        with self.assertRaises(ValueError):
            tools.check_page_draft(GOOD, " ")

    def test_ai_content_check_carries_page_check_only_when_asked(self):
        self.assertNotIn("page_check", tools.check_ai_content(GOOD))
        self.assertIn("page_check", tools.dispatch("check_ai_content", {"text": GOOD, "target_search": "payroll app"}))


class QueueTests(unittest.TestCase):
    def test_refresh_and_prune(self):
        gsc = {"pages": [{"page": "/a", "clicks": 10}, {"page": "/b", "clicks": 95}],
               "previous": {"pages": [{"page": "/a", "clicks": 50}, {"page": "/b", "clicks": 100}]}}
        index = {"not_indexed": [{"url": "/thin", "reason": "Crawled - currently not indexed"},
                                 {"url": "/blocked", "reason": "Excluded by 'noindex' tag"}]}
        q = work_plan.content_queue(gsc, index)
        self.assertEqual([p["page"] for p in q["refresh"]], ["/a"])
        self.assertEqual([r["url"] for r in q["prune"]], ["/thin"])

    def test_empty_inputs(self):
        self.assertEqual(work_plan.content_queue(None, None), {"refresh": [], "prune": []})


if __name__ == "__main__":
    unittest.main()
