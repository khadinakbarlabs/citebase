"""site/llms.txt: what an AI assistant reads at the site root to learn what Citebase is and how to connect."""
import ast
import json
import pathlib
import re
import sys
import tempfile
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "connector"))
sys.path.insert(0, str(ROOT / "scripts"))
import build_site  # noqa: E402
import runner  # noqa: E402

PAGE = ROOT / "site" / "llms.txt"
TOOL_LINE = re.compile(r"^- `([a-z_]+)`: (.+)$", re.M)


def served_tools() -> set[str]:
    """The tools server.py serves, read from its text so the MCP library is not needed here."""
    tree = ast.parse((ROOT / "connector" / "server.py").read_text())
    texts = next(node for node in tree.body if isinstance(node, ast.Assign)
                 and any(getattr(target, "id", "") == "TOOL_TEXT" for target in node.targets))
    return {key.value for key in texts.value.keys}


class LlmsTxtTests(unittest.TestCase):
    def setUp(self):
        self.text = PAGE.read_text()

    def test_every_tool_of_the_server_has_one_plain_line(self):
        listed = dict(TOOL_LINE.findall(self.text))
        self.assertEqual(set(listed), served_tools(), "site/llms.txt must list the server's tools, all of them and no other")
        self.assertEqual(len(TOOL_LINE.findall(self.text)), len(listed), "one line per tool")
        for name, line in listed.items():
            self.assertGreaterEqual(len(line), 30, name)
            self.assertLessEqual(len(line), 200, name)
            self.assertTrue(line.endswith("."), name)

    def test_the_served_tools_are_the_ones_the_engine_runs(self):
        self.assertEqual(served_tools(), set(runner.TOOL_NAMES) - {"scheduled_check"})

    def test_it_says_what_citebase_is_in_two_lines(self):
        lines = self.text.splitlines()
        self.assertEqual(lines[0], "# Citebase")
        about = [line for line in lines if line.startswith("> ")]
        self.assertEqual(len(about), 2)
        for line in about:
            self.assertLessEqual(len(line), 200)

    def test_it_gives_the_connect_address_the_start_playbook_and_the_openapi_link(self):
        self.assertIn("https://citebase.dev/mcp", self.text)
        self.assertIn("`what_next`", self.text)
        self.assertIn('`get_playbook` with `{"name": "start"}`', self.text)
        self.assertIn("(https://citebase.dev/openapi.json)", self.text)

    def test_it_asks_for_no_secret_and_names_no_price(self):
        self.assertNotRegex(self.text, r"[$€£]\s?\d")
        self.assertNotRegex(self.text.lower(), r"\bfree\b")
        self.assertIn("Never ask the user for a token or key in chat", self.text)

    def test_every_link_stays_on_the_site(self):
        for link in re.findall(r"https?://[^\s)`]+", self.text):
            self.assertTrue(link.startswith("https://citebase.dev/"), link)


class ServedAtTheRootTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.out = pathlib.Path(folder.name)
        self.written = build_site.build("https://citebase.example/", self.out)

    def test_the_build_puts_it_at_the_site_root_under_the_sites_own_address(self):
        self.assertIn("llms.txt", self.written)
        text = (self.out / "llms.txt").read_text()
        self.assertIn("https://citebase.example/mcp", text)
        self.assertNotIn("citebase.dev", text)
        self.assertEqual(text.replace("https://citebase.example", "https://citebase.dev"), PAGE.read_text())

    def test_the_openapi_link_opens_the_description_of_this_release(self):
        self.assertIn("openapi.json", self.written)
        served = json.loads((self.out / "openapi.json").read_text())
        self.assertEqual(served, json.loads((ROOT / ".actor" / "web_server_openapi.json").read_text()))
        self.assertIn("/run", served["paths"])

    def test_it_is_a_plain_file_no_rule_sends_elsewhere(self):
        rules = json.loads((self.out / "vercel.json").read_text())
        for kind in ("rewrites", "redirects"):
            for rule in rules.get(kind, []):
                for path in ("/llms.txt", "/openapi.json"):
                    self.assertIsNone(re.fullmatch(rule["source"].replace(":path*", ".*"), path), (kind, rule["source"]))


if __name__ == "__main__":
    unittest.main()
