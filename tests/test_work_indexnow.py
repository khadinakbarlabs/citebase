"""IndexNow key file, check and sends (connector/work_indexnow.py). No network: fetch and POST are replaced."""
import datetime as dt
import shutil
import subprocess
import sys
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "connector"))
import project_api  # noqa: E402
import project_work  # noqa: E402
import storage  # noqa: E402
import work_indexnow as inx  # noqa: E402

HOST = "acme.io"


def ok_file(key):
    return {"status": 200, "headers": {}, "body": key.encode(), "truncated": False}


class PureTests(unittest.TestCase):
    def test_key_is_random_hex_inside_the_indexnow_rule(self):
        a, b = inx.new_key(), inx.new_key()
        self.assertNotEqual(a, b)
        self.assertRegex(a, inx.KEY_PATTERN)

    def test_host_comes_from_the_saved_site(self):
        self.assertEqual(inx.site_host({"brand": {"site": "https://Acme.io/blog"}}), "acme.io")
        self.assertEqual(inx.site_host({"brand": {"domain": "www.acme.io"}}), "www.acme.io")
        self.assertIsNone(inx.site_host({"brand": {"site": "localhost"}}))
        self.assertIsNone(inx.site_host({}))

    def test_key_file_hook_gives_path_content_and_address(self):
        f = inx.key_file({"key": "a" * 32, "host": HOST})
        self.assertEqual(f["path"], "a" * 32 + ".txt")
        self.assertEqual(f["content"], "a" * 32)
        self.assertEqual(f["url"], "https://acme.io/" + "a" * 32 + ".txt")

    def test_only_own_host_urls_are_kept_once_and_capped(self):
        urls, dropped = inx.clean_urls([
            "https://acme.io/a", "https://acme.io/a#top", "http://acme.io/b", "https://evil.com/x",
            "https://www.acme.io/c", "https://acme.io:8443/d", "https://u:p@acme.io/e", "javascript:alert(1)",
            "https://acme.io/ f", 42, "https://acme.io/a?x=1"], HOST)
        self.assertEqual(urls, ["https://acme.io/a", "http://acme.io/b", "https://acme.io/c", "https://acme.io/a?x=1"])
        self.assertEqual(dropped, 6)
        many, over = inx.clean_urls([f"https://acme.io/p{i}" for i in range(inx.MAX_URLS + 5)], HOST)
        self.assertEqual((len(many), over), (inx.MAX_URLS, 5))

    def test_file_check_needs_200_exact_key_and_small_body(self):
        key = "b" * 32
        self.assertTrue(inx.check_file(ok_file(key + "\n"), key)[0])
        self.assertTrue(inx.check_file({"status": 200, "body": ("﻿" + key).encode()}, key)[0])
        for bad in ({"status": 404}, {"status": 0, "error": "blocked: private"}, {"status": 200, "body": b"other"},
                    {"status": 200, "body": key.encode() + b" " * 2000}, {"status": 200, "body": b"", "truncated": True}):
            self.assertFalse(inx.check_file(bad, key)[0], bad)

    def test_redirects_are_followed_only_on_the_same_host(self):
        key = "c" * 32
        same = [{"status": 301, "headers": {"location": "/k.txt"}}, ok_file(key)]
        with mock.patch.object(inx.sa, "fetch", side_effect=same):
            self.assertEqual(inx.fetch_key_file("https://acme.io/x.txt", HOST)["status"], 200)
        away = [{"status": 302, "headers": {"location": "http://169.254.169.254/k.txt"}}]
        with mock.patch.object(inx.sa, "fetch", side_effect=away):
            self.assertEqual(inx.fetch_key_file("https://acme.io/x.txt", HOST)["status"], 0)
        loop = [{"status": 301, "headers": {"location": "/a"}}] * 5
        with mock.patch.object(inx.sa, "fetch", side_effect=loop):
            self.assertEqual(inx.fetch_key_file("https://acme.io/x.txt", HOST)["status"], 0)

    def test_private_addresses_are_refused_by_the_shared_fetch(self):
        self.assertEqual(inx.sa.fetch("http://127.0.0.1/key.txt")["status"], 0)

    def test_sitemap_changes_since_last_send(self):
        body = ("<urlset><url><loc>https://acme.io/a</loc><lastmod>2026-12-10</lastmod></url>"
                "<url><loc>https://acme.io/b</loc><lastmod>2026-12-14T10:00:00Z</lastmod></url>"
                "<url><loc>https://acme.io/c</loc></url></urlset>")
        entries = inx.sitemap_entries(body)
        self.assertEqual(entries[1], ("https://acme.io/b", "2026-12-14"))
        self.assertEqual(inx.changed_since(entries, None), ["https://acme.io/a", "https://acme.io/b", "https://acme.io/c"])
        self.assertEqual(inx.changed_since(entries, "2026-12-12T08:00:00+00:00"), ["https://acme.io/b"])

    def test_sitemap_index_children_must_be_on_this_host(self):
        pages = {
            "https://acme.io/robots.txt": {"status": 200, "body": b"Sitemap: https://acme.io/index.xml\n", "headers": {}},
            "https://acme.io/index.xml": {"status": 200, "headers": {}, "body": (
                b"<sitemapindex><sitemap><loc>https://acme.io/one.xml</loc></sitemap>"
                b"<sitemap><loc>https://evil.com/two.xml</loc></sitemap></sitemapindex>")},
            "https://acme.io/one.xml": {"status": 200, "headers": {},
                                        "body": b"<urlset><url><loc>https://acme.io/p</loc></url></urlset>"},
        }
        fetched = []

        def fake(url):
            fetched.append(url)
            return pages.get(url, {"status": 404})
        with mock.patch.object(inx.sa, "fetch", side_effect=fake):
            self.assertEqual(inx.read_sitemap(HOST), [("https://acme.io/p", "")])
        self.assertNotIn("https://evil.com/two.xml", fetched)

    def test_answer_codes_read_plainly(self):
        self.assertIn("Sent", inx.answer(200))
        self.assertIn("Sent", inx.answer(202))
        self.assertIn("key file", inx.answer(403))
        self.assertIn("could not be reached", inx.answer(0))
        self.assertIn("500", inx.answer(500))

    def test_operations_are_wired_into_project_work_and_routes(self):
        names = project_work.MODULES["work_indexnow"]
        self.assertEqual(names, {"indexnow_status", "indexnow_setup", "indexnow_verify", "indexnow_submit"})
        self.assertIn("indexnow_status", project_work.READ_ONLY)
        self.assertFalse((names - {"indexnow_status"}) & project_work.READ_ONLY)
        self.assertTrue(names <= {r[2] for r in project_api.ROUTES})


class TwinHostTests(unittest.TestCase):
    def test_home_page_redirect_to_www_moves_the_key_file_there(self):
        moved = {"status": 301, "headers": {"location": "https://www.acme.io/"}}
        with mock.patch.object(inx.sa, "fetch", return_value=moved):
            self.assertEqual(inx.canonical_host("acme.io"), "www.acme.io")
        away = {"status": 301, "headers": {"location": "https://other.io/"}}
        with mock.patch.object(inx.sa, "fetch", return_value=away):
            self.assertEqual(inx.canonical_host("acme.io"), "acme.io")
        with mock.patch.object(inx.sa, "fetch", return_value={"status": 200}):
            self.assertEqual(inx.canonical_host("www.acme.io"), "www.acme.io")

    def test_twin_addresses_are_sent_under_the_key_host(self):
        self.assertEqual(inx.own_url("https://acme.io/pricing", "www.acme.io"), "https://www.acme.io/pricing")
        self.assertEqual(inx.own_url("https://www.acme.io/a?b=1", "acme.io"), "https://acme.io/a?b=1")
        self.assertIsNone(inx.own_url("https://blog.acme.io/a", "acme.io"))


class FlowTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.backend = storage.MemoryBackend()
        storage.set_backend(self.backend)
        self.addCleanup(storage.set_backend, None)
        await self.backend.set(storage.key("alpha", "meta"), {"project": "alpha", "brand": {"site": "https://acme.io"}})
        await self.backend.set(storage.key("alpha", "audit", "2026-12-15"),
                               {"date": "2026-12-15", "key_pages": ["https://acme.io/", "https://acme.io/pricing"]})
        self.sent = []
        patcher = mock.patch.object(inx, "canonical_host", side_effect=lambda host: host)  # no network in tests
        patcher.start()
        self.addCleanup(patcher.stop)

    def post(self, code=200):
        def fake(payload):
            self.sent.append(payload)
            return code, ""
        return mock.patch.object(inx, "post_urls", side_effect=fake)

    async def setup_and_verify(self):
        made = await inx.execute("alpha", "indexnow_setup", {})
        with mock.patch.object(inx.sa, "fetch", return_value=ok_file(made["key"])):
            await inx.execute("alpha", "indexnow_verify", {})
        return made

    async def test_setup_is_stable_and_gives_steps(self):
        first = await inx.execute("alpha", "indexnow_setup", {})
        again = await inx.execute("alpha", "indexnow_setup", {})
        self.assertEqual(first["key"], again["key"])
        self.assertEqual(first["host"], HOST)
        self.assertFalse(first["verified"])
        self.assertIn(first["file"]["url"], " ".join(first["steps"]))

    async def test_new_site_address_gets_a_new_key(self):
        first = await inx.execute("alpha", "indexnow_setup", {})
        await self.backend.set(storage.key("alpha", "meta"), {"project": "alpha", "brand": {"site": "https://new.io"}})
        second = await inx.execute("alpha", "indexnow_setup", {})
        self.assertNotEqual(first["key"], second["key"])
        self.assertEqual(second["host"], "new.io")

    async def test_setup_needs_a_saved_site(self):
        await self.backend.set(storage.key("alpha", "meta"), {"project": "alpha", "brand": {}})
        with self.assertRaisesRegex(ValueError, "website address"):
            await inx.execute("alpha", "indexnow_setup", {})

    async def test_verify_saves_result_and_wrong_file_keeps_steps(self):
        made = await inx.execute("alpha", "indexnow_setup", {})
        with mock.patch.object(inx.sa, "fetch", return_value={"status": 404}) as fetch:
            out = await inx.execute("alpha", "indexnow_verify", {})
        fetch.assert_called_once_with(made["file"]["url"])
        self.assertFalse(out["verified"])
        self.assertIn("404", out["check_message"])
        self.assertTrue(out["steps"])
        with mock.patch.object(inx.sa, "fetch", return_value=ok_file(made["key"])):
            out = await inx.execute("alpha", "indexnow_verify", {})
        self.assertTrue(out["verified"])
        self.assertTrue((await inx.execute("alpha", "indexnow_status", {}))["verified"])

    async def test_submit_sends_own_urls_once_and_logs_the_answer(self):
        made = await self.setup_and_verify()
        with self.post(202):
            out = await inx.execute("alpha", "indexnow_submit", {"urls": [
                "https://acme.io/new", "https://acme.io/new", "https://other.com/x"]})
        self.assertEqual(self.sent[0], {"host": HOST, "key": made["key"], "keyLocation": made["file"]["url"],
                                        "urlList": ["https://acme.io/new"]})
        self.assertEqual((out["sent"], out["skipped"], out["code"]), (1, 1, 202))
        entry = out["log"][0]
        self.assertEqual((entry["source"], entry["count"], entry["code"]), ("urls", 1, 202))
        self.assertEqual(entry["at"][:10], dt.datetime.now(dt.timezone.utc).date().isoformat())
        self.assertEqual(out["last_sent"], entry["at"])

    async def test_submit_checks_the_file_first_and_stops_when_missing(self):
        await inx.execute("alpha", "indexnow_setup", {})
        with mock.patch.object(inx.sa, "fetch", return_value={"status": 404}), self.post():
            out = await inx.execute("alpha", "indexnow_submit", {"urls": ["https://acme.io/a"]})
        self.assertEqual(out["sent"], 0)
        self.assertEqual(self.sent, [])
        self.assertTrue(out["steps"])

    async def test_403_asks_for_a_fresh_file_check(self):
        await self.setup_and_verify()
        with self.post(403):
            out = await inx.execute("alpha", "indexnow_submit", {"source": "key_pages"})
        self.assertEqual(self.sent[0]["urlList"], ["https://acme.io/", "https://acme.io/pricing"])
        self.assertEqual(out["sent"], 0)
        self.assertFalse(out["verified"])

    async def test_daily_limit(self):
        await self.setup_and_verify()
        with self.post():
            for _ in range(inx.MAX_SENDS_PER_DAY):
                await inx.execute("alpha", "indexnow_submit", {"urls": ["https://acme.io/a"]})
            out = await inx.execute("alpha", "indexnow_submit", {"urls": ["https://acme.io/a"]})
        self.assertEqual(len(self.sent), inx.MAX_SENDS_PER_DAY)
        self.assertIn("tomorrow", out["message"])

    async def test_fixed_pages_come_from_done_actions(self):
        await self.setup_and_verify()
        listed = {"actions": [{"status": "done", "page_url": "https://acme.io/fixed"},
                              {"status": "open", "page_url": "https://acme.io/open"},
                              {"status": "done", "page_url": "https://other.com/x"}]}
        with mock.patch.object(inx.work_actions, "execute", mock.AsyncMock(return_value=listed)), self.post():
            out = await inx.execute("alpha", "indexnow_submit", {"source": "fixed_pages"})
        self.assertEqual(self.sent[0]["urlList"], ["https://acme.io/fixed"])
        self.assertEqual(out["sent"], 1)

    async def test_fixed_pages_read_real_actions(self):
        await self.setup_and_verify()
        with self.post():
            out = await inx.execute("alpha", "indexnow_submit", {"source": "fixed_pages"})
        self.assertEqual((out["sent"], self.sent), (0, []))

    async def test_sitemap_with_nothing_new_sends_nothing(self):
        await self.setup_and_verify()
        with mock.patch.object(inx, "read_sitemap", return_value=[]), self.post():
            out = await inx.execute("alpha", "indexnow_submit", {"source": "sitemap"})
        self.assertEqual((out["sent"], self.sent), (0, []))
        self.assertIn("sitemap", out["message"])

    async def test_bad_fields_are_refused(self):
        await self.setup_and_verify()
        for bad in ({"source": "everything"}, {"urls": "https://acme.io/a"}, {"urls": []},
                    {"source": "sitemap", "urls": ["https://acme.io/a"]}, {"extra": 1}):
            with self.assertRaises(ValueError, msg=bad):
                await inx.execute("alpha", "indexnow_submit", bad)
        with self.assertRaises(ValueError):
            await inx.execute("alpha", "indexnow_status", {"x": 1})
        with self.assertRaisesRegex(ValueError, "existing project"):
            await inx.execute("nope", "indexnow_status", {})

    async def test_status_before_setup(self):
        out = await inx.execute("alpha", "indexnow_status", {})
        self.assertEqual((out["set_up"], out["verified"]), (False, False))


class DashboardTests(unittest.TestCase):
    @unittest.skipUnless(shutil.which("node"), "node is not installed")
    def test_indexnow_dashboard(self):
        suite = ROOT / "tests" / "browser" / "indexnow.test.cjs"
        result = subprocess.run(["node", "--test", str(suite)], capture_output=True, text=True, timeout=30)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)


if __name__ == "__main__":
    unittest.main()
