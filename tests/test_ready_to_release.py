"""Nothing goes live while a test is red: .github/ready_to_release.py says no to every doubtful commit."""
import contextlib
import importlib.util
import io
import json
from pathlib import Path
import tarfile
import tempfile
import unittest
from unittest import mock

spec = importlib.util.spec_from_file_location("ready_to_release", Path(__file__).parents[1] / ".github" / "ready_to_release.py")
release = importlib.util.module_from_spec(spec)
spec.loader.exec_module(release)


def check(ident, name, conclusion="success", status="completed"):
    return {"id": ident, "name": name, "status": status, "conclusion": conclusion}


class ReadyToRelease(unittest.TestCase):
    def test_a_commit_with_every_check_passed_is_ready(self):
        self.assertEqual(release.problems([check(1, "python (3.13)"), check(2, "all-green")]), [])

    def test_anything_else_is_not(self):
        for checks, said in (
                ([], "all-green: never ran on this commit"),
                ([check(1, "test (3.11)"), check(2, "test (3.12)"), check(3, "test (3.13)", "failure")], "test (3.13): failure"),
                ([check(1, "all-green", None, "in_progress")], "all-green: in_progress"),
                ([check(1, "all-green"), check(2, "walk (setup)", "cancelled")], "walk (setup): cancelled"),
                ([check(1, "all-green"), check(9, "all-green", "failure")], "all-green: failure"),
                ([check(1, "all-green"), check(2, "extra", "skipped")], "extra: skipped")):
            with self.subTest(said):
                self.assertIn(said, release.problems(checks))

    def test_a_check_that_passed_when_it_was_run_again_counts_as_passed(self):
        self.assertEqual(release.problems([check(7, "all-green"), check(3, "all-green", "failure")]), [])

    def folder_for(self, conclusion, runs):
        """Ask for a release of a commit with this result and these runs on main. Returns what was said, or the files."""
        def github(*command):
            asked = command[-1]
            if command[0] == "git":
                return b"abc123\n" if command[1] == "rev-parse" else self.packed
            if "/check-runs" in asked:
                return json.dumps([{"check_runs": [check(1, "all-green", conclusion)]}]).encode()
            self.assertIn("actions/runs?head_sha=abc123&branch=main", asked)
            return json.dumps({"workflow_runs": runs}).encode()
        with tempfile.TemporaryDirectory() as tmp, mock.patch.object(release, "ask", side_effect=github), \
                contextlib.redirect_stdout(io.StringIO()):
            try:
                release.main("HEAD", tmp + "/release")
            except SystemExit as said:
                self.assertFalse(Path(tmp, "release").exists())
                return str(said)
            return sorted(p.name for p in Path(tmp, "release").iterdir())

    @property
    def packed(self):
        box = io.BytesIO()
        with tarfile.open(fileobj=box, mode="w") as tar:
            tar.addfile(tarfile.TarInfo("app.py"))
        return box.getvalue()

    def test_only_a_commit_that_passed_on_main_gets_a_folder(self):
        ran = {"name": "ci", "event": "push", "conclusion": "success"}
        by_hand = {**ran, "event": "workflow_dispatch"}
        self.assertEqual(self.folder_for("success", [ran]), ["app.py"])
        self.assertEqual(self.folder_for("success", [by_hand]), ["app.py"], "started by hand on main: it tested this very commit")
        self.assertIn("all-green: failure", self.folder_for("failure", [ran]))
        # GitHub tests a pull request together with main and shows the result on the pull request's own last commit.
        for runs in ([], [{**ran, "event": "pull_request"}], [{**ran, "name": "other"}], [{**ran, "conclusion": "failure"}], [{**ran, "conclusion": None}]):
            self.assertIn("release the commit on main", self.folder_for("success", runs))


if __name__ == "__main__":
    unittest.main()
