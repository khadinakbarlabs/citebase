"""CI must fail, not silently skip, when the connector dependencies are missing.

Set CITEBASE_REQUIRE_CONNECTOR_DEPS=1 (the workflow does for every Python that installs them). Without it the
connector tests that need apify, mcp, pydantic, uvicorn or httpx skip, which is fine on a plain local checkout."""
import importlib
import os
from pathlib import Path
import re
import unittest

REQUIRED = ("apify", "mcp", "pydantic", "uvicorn", "httpx")


@unittest.skipUnless(os.environ.get("CITEBASE_REQUIRE_CONNECTOR_DEPS") == "1", "dependencies are optional here")
class ConnectorDependenciesPresent(unittest.TestCase):
    def test_every_connector_dependency_imports(self):
        for name in REQUIRED:
            with self.subTest(package=name):
                importlib.import_module(name)


class WorkflowRequiresThem(unittest.TestCase):
    def test_workflow_sets_the_switch_for_the_job_that_installs_them(self):
        root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        with open(os.path.join(root, ".github", "workflows", "ci.yml"), encoding="utf-8") as fh:
            text = fh.read()
        self.assertIn("CITEBASE_REQUIRE_CONNECTOR_DEPS", text)


class WorkflowRunsEverything(unittest.TestCase):
    """A test that never runs on GitHub protects nothing: until 0.5.16 every walk-through and most Node tests were left out."""

    def setUp(self):
        self.root = Path(__file__).resolve().parents[1]
        self.text = (self.root / ".github" / "workflows" / "ci.yml").read_text(encoding="utf-8")

    def test_every_walk_through_that_can_be_started_has_its_own_job(self):
        starts = [path.name.removesuffix("_journey.py") for path in (self.root / "tests" / "browser").glob("*_journey.py")
                  if re.search(r"^(?:with sync_playwright|if __name__)", path.read_text(encoding="utf-8"), re.M)]
        listed = re.search(r"^ +walk: \[(.+)\]$", self.text, re.M).group(1).split(", ")
        self.assertEqual(listed, sorted(starts))

    def test_the_first_day_is_also_walked_in_the_engine_of_every_iphone_and_in_firefox(self):
        job = self.text.split("\n  other-browsers:\n")[1].split("\n  all-green:\n")[0]
        self.assertEqual(re.findall(r"- browser: (\w+)\n +walks: (\w+)", job), [("webkit", "first_day"), ("firefox", "first_day")])
        for step in ("CITEBASE_BROWSER_CHANNEL: ${{ matrix.browser }}", "install --with-deps ${{ matrix.browser }}", "for walk in ${{ matrix.walks }};"):
            self.assertIn(step, job)

    def test_every_folder_with_node_tests_is_run(self):
        folders = {path.parent.relative_to(self.root).as_posix() + "/*.test.cjs" for path in self.root.glob("tests/**/*.test.cjs")}
        self.assertEqual(set(re.search(r"node --test (.+)$", self.text, re.M).group(1).split()), folders)

    def test_all_green_waits_for_every_other_job(self):
        jobs = re.findall(r"^  ([a-z-]+):$", self.text.split("\njobs:\n")[1], re.M)
        needed = re.search(r"needs: \[(.+)\]", self.text).group(1).split(", ")
        self.assertEqual(jobs, [*needed, "all-green"])
        self.assertIn("    if: always()\n    needs:", self.text)  # without it a red job would leave this one skipped, which counts as passed

    def test_the_workflow_may_only_read_and_knows_no_secret(self):
        self.assertIn("\npermissions:\n  contents: read\n", self.text)
        self.assertNotRegex(self.text, r"secrets\.|: write|pull_request_target")
