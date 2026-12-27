"""Bing Webmaster Tools connection: the node suite and the dashboard build that ships it."""
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
import build_site  # noqa: E402


class BingConnectionTests(unittest.TestCase):
    def test_node_suite(self) -> None:
        suite = ROOT / "tests" / "browser" / "bing.test.cjs"
        result = subprocess.run(["node", "--test", str(suite)], capture_output=True, text=True, timeout=60)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

    def test_build_ships_the_bing_function_and_page_script(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            build_site.build("https://citebase.example/", out)
            for rel in ("api/bing.js", "api/_lib/bing-webmaster.js", "app/bing.js"):
                self.assertTrue((out / rel).is_file(), rel)
            hosting = json.loads((out / "vercel.json").read_text())
            self.assertEqual(hosting["functions"]["api/bing.js"]["maxDuration"], 300)
            self.assertIn('<script src="bing.js"></script>', (ROOT / "site/app/index.html").read_text())
            self.assertIn((ROOT / "site/app/bing.js").read_text(), "".join(path.read_text() for path in (out / "app").glob("bundle.*.js")))
            build_site.build("http://127.0.0.1:8000/", out, local_static=True)
            self.assertFalse((out / "api/bing.js").exists())

    def test_no_pasted_keys(self) -> None:
        source = (ROOT / "site/api/bing.js").read_text() + (ROOT / "site/api/_lib/bing-webmaster.js").read_text()
        self.assertNotIn("apikey", source.lower())
        self.assertIn("webmaster.read", source)
        self.assertNotIn("webmaster.manage", source)


if __name__ == "__main__":
    unittest.main()
