"""Connect Shopify: server function, dashboard card, build output and owner guide."""
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import build_site  # noqa: E402

ENV = ("CITEBASE_SHOPIFY_CLIENT_ID", "CITEBASE_SHOPIFY_CLIENT_SECRET",
       "CITEBASE_SHOPIFY_REDIRECT_URI", "CITEBASE_SHOPIFY_TOKEN_KEY")


class ShopifyTests(unittest.TestCase):
    def node(self, suite):
        result = subprocess.run(["node", "--test", str(ROOT / suite)], capture_output=True, text=True, timeout=60)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

    def test_server_suite(self):
        self.node("tests/api/shopify.test.cjs")

    def test_card_suite(self):
        self.node("tests/browser/shopify_ui.test.cjs")

    def test_build_ships_the_function_and_card(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "site"
            build_site.build("https://citebase.example", out, "client")
            for name in ("api/shopify.js", "api/_lib/shopify-auth.js", "api/_lib/shopify-admin.js", "app/shopify.js", "app/shopify.css"):
                self.assertTrue((out / name).exists(), name)
            functions = [p for p in (out / "api").glob("*.js")]
            self.assertLessEqual(len(functions), 12, "Vercel Hobby allows 12 functions")
            hosting = json.loads((out / "vercel.json").read_text())
            self.assertEqual(hosting["functions"]["api/shopify.js"]["maxDuration"], 300)

    def test_scopes_are_minimal_and_documented(self):
        code = (ROOT / "site/api/_lib/shopify-auth.js").read_text()
        self.assertIn("const SCOPES = 'write_products,write_content';", code)
        for forbidden in ("orders", "customers", "read_all", "payment"):
            self.assertNotIn(forbidden + "'", code)
        guide = (ROOT / "docs/shopify-app-setup.md").read_text()
        self.assertIn("write_products,write_content", guide)
        for name in ENV:
            self.assertIn(name, guide)
            self.assertIn(name, (ROOT / "site/api/shopify.js").read_text())
        self.assertIn("/api/shopify/", guide)

    def test_no_pasted_keys(self):
        ui = (ROOT / "site/app/shopify.js").read_text()
        self.assertNotRegex(ui, r"(?i)api[ _-]?key|password'|type: 'password'")
        self.assertIn("This is an address, not a password.", ui)


if __name__ == "__main__":
    unittest.main()
