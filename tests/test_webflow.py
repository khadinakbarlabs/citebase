"""Sign in with Webflow: server function, dashboard card and build wiring."""
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
import build_site  # noqa: E402

VERCEL_HOBBY_FUNCTIONS = 12


class WebflowTests(unittest.TestCase):
    def node(self, suite):
        result = subprocess.run(["node", "--test", suite], cwd=ROOT, capture_output=True, text=True, timeout=60)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

    def test_server_suite(self):
        self.node("tests/api/webflow.test.cjs")

    def test_dashboard_suite(self):
        self.node("tests/browser/webflow_ui.test.cjs")

    def test_build_ships_the_function_and_stays_inside_the_hobby_limit(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            build_site.build("https://citebase.example/", out)
            for rel in ("api/webflow.js", "api/_lib/webflow-content.js", "app/webflow.js", "app/webflow.css"):
                self.assertTrue((out / rel).is_file(), rel)
            hosting = json.loads((out / "vercel.json").read_text())
            self.assertEqual(hosting["functions"]["api/webflow.js"]["maxDuration"], 300)
            functions = [p for p in (out / "api").glob("*.js")]
            self.assertLessEqual(len(functions), VERCEL_HOBBY_FUNCTIONS, functions)
            build_site.build("https://citebase.example", out, history_only=True)
            self.assertFalse((out / "api/webflow.js").exists())

    def test_never_asks_for_more_than_the_minimal_scopes(self):
        source = (ROOT / "site/api/webflow.js").read_text()
        self.assertIn("const SCOPES='sites:read pages:read pages:write cms:read cms:write';", source)
        self.assertNotIn("sites:write", source)
        self.assertNotIn("sites/' + site.id + '/publish", source)

    def test_setup_guide_names_every_switch(self):
        guide = (ROOT / "docs/webflow-app-setup.md").read_text()
        for name in ("CITEBASE_WEBFLOW_CLIENT_ID", "CITEBASE_WEBFLOW_CLIENT_SECRET",
                     "CITEBASE_WEBFLOW_REDIRECT_URI", "CITEBASE_WEBFLOW_TOKEN_KEY",
                     "sites:read", "pages:write", "cms:write", "/api/webflow/"):
            self.assertIn(name, guide)


if __name__ == "__main__":
    unittest.main()
