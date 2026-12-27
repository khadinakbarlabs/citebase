"""Release 6: the same numbers as before, worked out much faster. The old way of counting stands here as the measure."""
from pathlib import Path
import random
import sys
import time
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "scripts"), str(ROOT / "connector")]

import brand_scope  # noqa: E402
import citation_loop as cl  # noqa: E402
import engine_report  # noqa: E402
import fact_checks  # noqa: E402
import work_offpage  # noqa: E402


def old_range(values, seed=7):
    rng, n = random.Random(seed), len(values)
    means = sorted(sum(rng.choice(values) for _ in range(n)) / n for _ in range(cl.BOOT_N))
    return means[int(0.025 * cl.BOOT_N)], means[int(0.975 * cl.BOOT_N) - 1]


def old_shared(host):
    front = not any(host.endswith("." + b) for b in brand_scope._BUILDERS)
    return host in brand_scope.SHARED_HOSTS or bool(brand_scope._SHARED_ANYWHERE.match(host)) or any(
        host.endswith("." + shared) for shared in brand_scope.SHARED_HOSTS if front)


class TheSameRange(unittest.TestCase):
    def test_every_size_draws_what_it_drew_before(self):
        dice = random.Random(3)
        for n in (2, 3, 4, 5, 7, 8, 9, 16, 31, 33, 64, 100):
            for seed in (7, 11):
                values = [dice.choice((0.0, 0.25, 1 / 3, 0.5, 1.0)) for _ in range(n - 2)] + [0.0, 1.0]
                with self.subTest(n=n, seed=seed):
                    self.assertEqual(cl.boot_ci(values, seed)[1:], old_range(values, seed))

    def test_changes_below_zero_too(self):
        values = [-1.0, 0.0, 0.5, -0.25, 1.0]
        self.assertEqual(cl.boot_ci(values, lo=-1.0, hi=1.0)[1:], old_range(values))

    def test_a_range_is_worked_out_once(self):
        values = [i / 200 for i in range(200)]
        cl._resampled.cache_clear()
        cl.boot_ci(values)
        start = time.perf_counter()
        for _ in range(100):
            cl.boot_ci(list(values))
        self.assertLess(time.perf_counter() - start, 0.25)
        self.assertEqual(cl._resampled.cache_info().misses, 1)


class TheSameOwner(unittest.TestCase):
    def test_shared_hosts(self):
        hosts = ["", "com", "etsy.com", "northpine.etsy.com", "uk.linkedin.com", "notlinkedin.com", "a.b.github.com",
                 "acme.github.io", "amazon.co.uk", "shop.amazon.de", "x.com", "max.com", "acme-payroll.example",
                 *brand_scope.SHARED_HOSTS, *brand_scope._BUILDERS,
                 *("m." + h for h in brand_scope.SHARED_HOSTS), *("acme." + b for b in brand_scope._BUILDERS)]
        for host in hosts:
            with self.subTest(host=host):
                self.assertEqual(brand_scope.is_shared(host), old_shared(host))

    def test_thousands_of_links_are_quick(self):
        brand = {"name": "Acme Payroll", "site": "https://acme-payroll.example", "aliases": ["Acme", "acme-old.example"]}
        links = [f"https://site{i}.example/page/{i}" for i in range(4000)]
        for link in links:
            brand_scope.is_own_link(link, brand)
        start = time.perf_counter()
        for link in links:
            brand_scope.is_own_link(link, brand)
        self.assertLess(time.perf_counter() - start, 1.0)


class TheSameLinks(unittest.TestCase):
    def test_what_may_stand_in_a_link(self):
        for code in [*range(0, 260), 0x2003, 0x2028, 0x3000, 0xfeff, 0x1f600]:
            char, link = chr(code), "https://site.example/a" + chr(code) + "b"
            refused = char.isspace() or char == "\\" or code < 32 or char in "?#"
            with self.subTest(code=code):
                if refused:
                    self.assertRaises(ValueError, fact_checks.clean_source, link)
                else:
                    self.assertEqual(fact_checks.clean_source(link), link)

    def test_a_domain_and_what_is_below_it(self):
        for host in ("", "acme.example", "blog.acme.example", "notacme.example", "acme.example.evil.example"):
            for domains in ((), ["acme.example"], ["", None, "other.example", "acme.example"], ["example"]):
                with self.subTest(host=host, domains=domains):
                    self.assertEqual(work_offpage.on_domain(host, domains),
                                     any(host == d or host.endswith("." + d) for d in domains if d))


class TheSameOrder(unittest.TestCase):
    def test_sites_with_the_same_count_stand_by_name(self):
        rows = [{"cited_domains": ";".join(f"{name}.example" for name in names)} for names in ("cab", "acb", "bacd")]
        self.assertEqual([(s["site"], s["answers"]) for s in engine_report._top_sites(rows, {})],
                         [("a.example", 3), ("b.example", 3), ("c.example", 3), ("d.example", 1)])


if __name__ == "__main__":
    unittest.main()
