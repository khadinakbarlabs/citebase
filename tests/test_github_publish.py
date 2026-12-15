"""GitHub publishing (site/api/github.js and site/app/github.js): runs the node suites and checks the build ships it."""
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
import build_site  # noqa: E402

FILES = ("api/github.js", "api/_lib/github-auth.js", "api/_lib/github-changes.js", "api/_lib/github-publish.js")


class GitHubPublishTests(unittest.TestCase):
    def node(self, suite: str) -> None:
        result = subprocess.run(["node", "--test", suite], cwd=ROOT, capture_output=True, text=True, timeout=60)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

    def test_server_suite(self):
        self.node("tests/api/github.test.cjs")

    def test_dashboard_suite(self):
        self.node("tests/browser/github_ui.test.cjs")

    def test_build_ships_one_function_within_vercel_limit(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            build_site.build("https://citebase.example", out)
            for name in FILES:
                self.assertTrue((out / name).exists(), name)
            self.assertTrue((out / "app/github.js").exists())
            hosting = json.loads((out / "vercel.json").read_text())
            self.assertEqual(hosting["functions"]["api/github.js"]["maxDuration"], 300)
            functions = [p for p in (out / "api").glob("*.js")]
            self.assertLessEqual(len(functions), 12, "Vercel Hobby allows 12 functions")
            build_site.build("https://citebase.example", out, history_only=True)
            for name in FILES:
                self.assertFalse((out / name).exists(), name)

    def test_dashboard_loads_github_script_before_connections(self):
        page = (ROOT / "site/app/index.html").read_text()
        self.assertLess(page.index('src="github.js"'), page.index('src="connections.js"'))

    def test_no_workflow_or_secret_paths_in_rules(self):
        rules = (ROOT / "site/api/_lib/github-changes.js").read_text()
        self.assertIn("Citebase does not change hidden, build or workflow folders.", rules)


if __name__ == "__main__":
    unittest.main()
