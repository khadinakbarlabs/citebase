"""The owner's own look at the error counts (scripts/error_counts.py). Everything here is made up; nothing leaves the Mac."""
import datetime as dt
import io
import json
import sys
import unittest
import urllib.parse
from contextlib import redirect_stdout
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import error_counts

TODAY = dt.date(2026, 12, 27)


def blob(day, kind="server", page="home", n=0):
    path = f"errors/{day}/{kind}/{page}/{n:016x}"
    return {"pathname": path, "url": "https://store.example/" + path}


class Store:
    def __init__(self, blobs):
        self.blobs, self.gone, self.asked = blobs, [], []

    def __call__(self, request, timeout=None):
        self.asked.append(request)
        url = urllib.parse.urlsplit(request.full_url)
        if request.get_method() == "POST":
            self.gone.append(json.loads(request.data)["urls"])
            return io.BytesIO(b"null")
        query = urllib.parse.parse_qs(url.query)
        start = int(query.get("cursor", ["0"])[0])
        part = self.blobs[start:start + 2]
        more = start + 2 < len(self.blobs)
        return io.BytesIO(json.dumps({"blobs": part, "hasMore": more, "cursor": str(start + 2) if more else None}).encode())


class ErrorCounts(unittest.TestCase):
    def run_it(self, store, *args, token="made-up"):
        out = io.StringIO()
        with mock.patch.object(error_counts.OPENER, "open", store), mock.patch.dict("os.environ", {"BLOB_READ_WRITE_TOKEN": token}), redirect_stdout(out):
            code = error_counts.main(list(args), today=TODAY)
        return code, out.getvalue()

    def test_counts_by_kind_and_page_over_every_part_of_the_list(self):
        store = Store([blob("2026-12-26", n=1), blob("2026-12-26", n=2), blob("2026-12-27", "script", "traffic", 3), blob("2026-12-27", n=4), blob("2026-11-01", n=5)])
        code, text = self.run_it(store, "--days", "7")
        self.assertEqual(code, 0)
        self.assertRegex(text, r"(?m)^\s*3\s+server\s+home$")
        self.assertRegex(text, r"(?m)^\s*1\s+script\s+traffic$")
        self.assertRegex(text, r"(?m)^2026-12-26\s+2$")
        self.assertIn("4 errors in the last 7 days", text)
        self.assertNotIn("made-up", text)
        self.assertEqual(store.gone, [])

    def test_days_older_than_90_are_removed_and_nothing_else(self):
        odd = {"pathname": "errors/2020-01-01/notes.txt", "url": "https://store.example/notes"}
        old = [blob("2026-09-27", n=n) for n in range(3)]
        store = Store([*old, blob("2026-09-28"), odd])
        code, text = self.run_it(store)
        self.assertEqual(store.gone, [[one["url"] for one in old]])
        self.assertIn("Removed 3 counts older than 90 days", text)

    def test_only_a_look_removes_nothing(self):
        store = Store([blob("2020-01-01")])
        self.run_it(store, "--keep")
        self.assertEqual(store.gone, [])

    def test_no_errors_and_no_key_say_so(self):
        self.assertIn("No errors were counted", self.run_it(Store([]))[1])
        store = Store([])
        code, text = self.run_it(store, token="")
        self.assertEqual((code, store.asked), (1, []))
        self.assertIn("BLOB_READ_WRITE_TOKEN", text)


if __name__ == "__main__":
    unittest.main()
