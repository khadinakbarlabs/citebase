"""Export to Google Sheets (site/api/_lib/google-sheets.js, the "sheets" service in site/api/google.js, site/app/sheets.js)."""
import re
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


class GoogleSheetsTests(unittest.TestCase):
    def node(self, suite: str) -> None:
        result = subprocess.run(["node", "--test", str(ROOT / suite)], capture_output=True, text=True, timeout=60)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

    def test_export_and_api(self) -> None:
        self.node("tests/api/google_sheets.test.cjs")

    def test_status_logic(self) -> None:
        self.node("tests/browser/sheets.test.cjs")

    def test_only_non_sensitive_scope(self) -> None:
        source = (ROOT / "site/api/_lib/google-reporting.js").read_text()
        self.assertIn("sheets:'https://www.googleapis.com/auth/drive.file'", source)
        for broad in ("auth/drive'", "auth/drive.readonly", "auth/spreadsheets", "gmail.readonly", "gmail.modify", "gmail.metadata"):
            self.assertNotIn(broad, source)

    def test_shipped_and_documented(self) -> None:
        build = (ROOT / "scripts/build_site.py").read_text()
        self.assertEqual(len(re.findall(r'"api/_lib/google-sheets\.js"', build)), 1, "in FUNCTIONS, the one list that is copied or removed")
        self.assertIn('<script src="sheets.js"></script>', (ROOT / "site/app/index.html").read_text())
        self.assertFalse(list((ROOT / "site/api").glob("*sheet*.js")), "Sheets adds no serverless function of its own")
        doc = (ROOT / "docs/google-verification.md").read_text()
        self.assertIn("auth/drive.file", doc)
        self.assertIn("non-sensitive", doc)


if __name__ == "__main__":
    unittest.main()
