"""WordPress.com publishing: the serverless function, its helpers and the dashboard card (node suites)."""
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
            for rel in ("api/wordpress.js", "api/_lib/wordpress-publish.js", "app/wordpress.js"):
                self.assertTrue((out / rel).is_file(), rel)
            page = (out / "app/index.html").read_text()
            self.assertLess(page.index('src="wordpress.js"'), page.index('src="connections.js"'))
            functions = list((out / "api").glob("*.js"))
            self.assertLessEqual(len(functions), 12, "Vercel Hobby allows 12 functions")

    def test_no_pasted_keys_or_global_scope(self):
        source = (ROOT / "site/api/wordpress.js").read_text() + (ROOT / "site/api/_lib/wordpress-publish.js").read_text()
        self.assertNotIn("application_password", source.lower().replace("-", "_"))
        self.assertIn("const SCOPE='posts';", source)
        self.assertNotIn("global", source)
        self.assertIn("status:'draft'", source)


if __name__ == "__main__":
    unittest.main()
