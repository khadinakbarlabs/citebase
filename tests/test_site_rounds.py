"""Pages are read four at a time in fixed rounds: same order, same result, same limits as one by one."""
import os
import sys
import threading
import time
import unittest
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from business_sites import page, serve  # noqa: E402
import site_audit as sa  # noqa: E402
import site_rounds  # noqa: E402

HOST = "roundfield.example"
LINKS = "".join(f'<a href="/p{n}">Page {n}</a>' for n in range(20))
SITE = {"/": page("Roundfield", f"<h1>Home</h1>{LINKS}"),
        **{f"/p{n}": page(f"Page {n}", f"<h1>Page {n}</h1>") for n in range(20)}}


class TogetherTests(unittest.TestCase):
    def test_answers_keep_their_order_and_four_run_at_once(self):
        running, most, lock = [0], [0], threading.Lock()

        def job(n):
            with lock:
                running[0] += 1
                most[0] = max(most[0], running[0])
            time.sleep(0.02 * (5 - n % 5))  # later jobs finish first
            with lock:
                running[0] -= 1
            return n
        self.assertEqual(site_rounds.together([lambda n=n: job(n) for n in range(10)]), list(range(10)))
        self.assertGreater(most[0], 1)
        self.assertLessEqual(most[0], 4)

    def test_no_jobs_and_one_job(self):
        self.assertEqual(site_rounds.together([]), [])
        self.assertEqual(site_rounds.together([lambda: 5]), [5])


class CrawlRoundTests(unittest.TestCase):
    def crawl(self, max_pages=10, delay=0, budget=30, slow=0.0, robots="User-agent: *\nAllow: /\n", pauses=None):
        with serve(HOST, SITE, robots=robots) as served:
            real, wait = sa.fetch, threading.Event().wait  # serve() switches time.sleep off
            with mock.patch.object(sa, "fetch", lambda url: (wait(slow), real(url))[1]), \
                    mock.patch.object(sa.time, "sleep", (pauses if pauses is not None else []).append):
                return sa.crawl(f"https://{HOST}/", max_pages, delay, budget), served.seen

    def test_the_same_site_gives_the_same_order_every_time(self):
        orders = [[p["url"] for p in self.crawl()[0]["pages"]] for _ in range(4)]
        self.assertEqual(len(orders[0]), 10)
        self.assertTrue(all(order == orders[0] for order in orders))

    def test_the_page_limit_holds_exactly_and_no_page_is_asked_for_twice(self):
        for limit in (1, 2, 5, 6, 9):
            audit, seen = self.crawl(limit)
            self.assertEqual(audit["crawled"], limit)
            inner = [path for path in seen if path != "/"]  # the http:// check lands on the front page once more
            self.assertEqual((len(inner), len(set(inner))), (limit - 1, limit - 1), seen)
            self.assertEqual(seen.count("/"), 2)

    def test_pages_closed_by_robots_are_never_asked_for(self):
        audit, seen = self.crawl(12, robots="User-agent: *\nDisallow: /p1\n")
        self.assertFalse([path for path in seen if path.startswith("/p1")])
        self.assertIn("blocked_by_robots", {p["status"] for p in audit["pages"]})

    def test_the_pause_is_kept_between_rounds(self):
        pauses = []
        self.crawl(9, delay=0.2, pauses=pauses)
        self.assertEqual(pauses.count(0.2), 3)  # the front page, then two rounds of four

    def test_no_new_round_starts_after_the_time_limit(self):
        audit, seen = self.crawl(15, budget=0.05, slow=0.03)
        self.assertTrue(audit["stopped_early"])
        self.assertLess(audit["crawled"], 15)


class SpeedTests(unittest.TestCase):
    """Four reads at once can make a quick server look slow. That must not end up as a fault of the customer's site."""
    TOO_SLOW = "Time to first byte under 800 ms"

    def crawl(self, first: dict, alone: int, max_pages=21):
        """`first`: how long a page seems to take while others are read too. `alone`: how long it takes on its own."""
        asked = []
        with serve(HOST, SITE):
            real = sa.fetch

            def fetch(url):
                path = url.removeprefix(f"https://{HOST}")
                answer = real(url)
                if path not in first or not answer.get("body"):
                    return answer
                asked.append(path)
                ms = alone if asked.count(path) > 1 else first[path]
                return {**answer, "ms": ms, "ttfb_ms": ms}
            with mock.patch.object(sa, "fetch", fetch):
                audit = sa.crawl(f"https://{HOST}/", max_pages, 0, 30)
        level = {c["check"]: c["level"] for c in sa.score(audit)}[self.TOO_SLOW]
        return level, asked, audit

    def test_a_page_that_is_quick_on_its_own_is_not_called_slow(self):
        level, asked, audit = self.crawl({"/p3": 1400}, alone=200)
        self.assertEqual((level, asked), ("pass", ["/p3", "/p3"]))
        self.assertEqual([p["ttfb_ms"] for p in audit["pages"] if p["url"].endswith("/p3")], [200])

    def test_pages_that_are_slow_on_their_own_stay_slow(self):
        self.assertEqual(self.crawl({f"/p{n}": 1400 for n in range(6)}, alone=1300)[0], "warn")

    def test_at_most_three_pages_are_timed_again(self):
        slow = {f"/p{n}": 1400 for n in range(9)}
        level, asked, audit = self.crawl(slow, alone=200)
        self.assertEqual((len(asked), level), (12, "pass"))  # the other six were slow because of us, so they do not count
        self.assertEqual(sum(p["ttfb_ms"] is None for p in audit["pages"]), 6)
        level, asked, audit = self.crawl(slow, alone=1300)
        self.assertEqual((len(asked), level), (12, "warn"))
        self.assertEqual(sum((p["ttfb_ms"] or 0) > 800 for p in audit["pages"]), 9)

    def test_nothing_is_timed_again_when_all_pages_are_quick(self):
        self.assertEqual(self.crawl({"/p3": 300}, alone=200)[1], ["/p3"])


if __name__ == "__main__":
    unittest.main()
