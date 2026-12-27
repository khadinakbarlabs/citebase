"""WordPress publishing with Application Passwords: the function, its helpers and the dashboard card (node suites)."""
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import build_site  # noqa: E402


def node(suite):
    return subprocess.run(["node", "--test", str(ROOT / suite)], capture_output=True, text=True, timeout=60)


class WordPressPublishTests(unittest.TestCase):
    def test_api_suite(self):
        result = node("tests/api/wordpress.test.cjs")
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

    def test_card_suite(self):
        result = node("tests/browser/wordpress_ui.test.cjs")
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

    def test_build_ships_the_function_and_the_dashboard_script(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            build_site.build("https://citebase.example/", out)
            for rel in ("api/wordpress.js", "api/_lib/wordpress-publish.js", "api/_lib/wordpress-site.js", "api/_lib/live-page.js", "app/wordpress.js"):
                self.assertTrue((out / rel).is_file(), rel)
            page = (ROOT / "site/app/index.html").read_text()
            self.assertLess(page.index('src="wordpress.js"'), page.index('src="connections.js"'))
            bundle = "".join(path.read_text() for path in (out / "app").glob("bundle.*.js"))
            self.assertIn((ROOT / "site/app/wordpress.js").read_text(), bundle)
            functions = list((out / "api").glob("*.js"))
            self.assertLessEqual(len(functions), 12, "Vercel Hobby allows 12 functions")

    def test_application_passwords_replace_wordpress_com(self):
        api = ROOT / "site/api"
        source = "".join((api / name).read_text() for name in ("wordpress.js", "_lib/wordpress-publish.js", "_lib/wordpress-site.js"))
        self.assertNotIn("public-api.wordpress.com", source)
        self.assertNotIn("CITEBASE_WPCOM", source)
        self.assertIn("CITEBASE_WP_TOKEN_KEY", source)
        self.assertIn("authorize-application", (ROOT / "tests/api/wordpress.test.cjs").read_text())
        self.assertIn("status:'draft'", source)
        # The callback URL carries the new password: only one short-code log line exists.
        self.assertEqual(source.count("console."), 1)

    def test_no_wordpress_com_settings_left_anywhere(self):
        for path in list((ROOT / "site").rglob("*.js")) + [ROOT / "scripts/build_site.py"]:
            self.assertNotIn("CITEBASE_WPCOM", path.read_text(), str(path))


if __name__ == "__main__":
    unittest.main()
