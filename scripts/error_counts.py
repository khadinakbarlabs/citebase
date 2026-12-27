#!/usr/bin/env python3
"""Shows the owner how many errors people saw: by kind and page, and by day.

    BLOB_READ_WRITE_TOKEN=... python3 scripts/error_counts.py [--days 90] [--keep]

The website keeps one nameless object per error in a private Vercel Blob store (site/api/_lib/problem-count.js).
This only reads their names, adds them up, and removes the ones older than 90 days. --keep removes nothing.
"""
from __future__ import annotations

import argparse
import collections
import datetime as dt
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request

STORE = "https://vercel.com/api/blob"
KEEP_DAYS = 90
AT_ONCE = 500
NAME = re.compile(r"errors/(\d{4}-\d\d-\d\d)/([a-z-]+)/([a-z-]+)/[0-9a-f]{16}")


class NoRedirect(urllib.request.HTTPRedirectHandler):
    """The key only ever goes to the store itself."""

    def redirect_request(self, *args, **kwargs):
        return None


OPENER = urllib.request.build_opener(NoRedirect)


def ask(token: str, address: str, body: dict | None = None):
    request = urllib.request.Request(STORE + address, data=json.dumps(body).encode() if body else None,
                                     method="POST" if body else "GET")
    request.add_header("Authorization", "Bearer " + token)
    request.add_header("X-Api-Version", "13")
    request.add_header("X-Vercel-Blob-Store-Id", (token.split("_") + [""] * 4)[3])
    if body:
        request.add_header("Content-Type", "application/json")
    with OPENER.open(request, timeout=30) as answer:
        return json.loads(answer.read() or b"null")


def read_all(token: str) -> list[tuple[str, str, str, str]]:
    """Every count as (day, kind, page, address)."""
    found, cursor = [], None
    while True:
        query = {"prefix": "errors/", "limit": "1000", **({"cursor": cursor} if cursor else {})}
        part = ask(token, "?" + urllib.parse.urlencode(query))
        for blob in part.get("blobs", []):
            name = NAME.fullmatch(blob["pathname"])
            if name:
                found.append((*name.groups(), blob["url"]))
        cursor = part.get("cursor")
        if not part.get("hasMore") or not cursor:
            return found


def main(argv: list[str] | None = None, today: dt.date | None = None) -> int:
    parser = argparse.ArgumentParser(description="Count the errors people saw on the website.")
    parser.add_argument("--days", type=int, default=KEEP_DAYS, help="how many days to show (default: 90)")
    parser.add_argument("--keep", action="store_true", help="only look, remove nothing")
    args = parser.parse_args(argv)
    token = os.environ.get("BLOB_READ_WRITE_TOKEN", "").strip()
    if not token:
        print("Set BLOB_READ_WRITE_TOKEN first. It is in the Vercel project, under Storage. See docs/error-counts.md.")
        return 1
    today = today or dt.datetime.now(dt.timezone.utc).date()
    try:
        rows = read_all(token)
        since = (today - dt.timedelta(days=max(1, args.days) - 1)).isoformat()
        shown = [row for row in rows if row[0] >= since]
        if not shown:
            print(f"No errors were counted in the last {args.days} days.")
        else:
            print(f"{len(shown)} errors in the last {args.days} days\n")
            for (kind, page), number in collections.Counter((row[1], row[2]) for row in shown).most_common():
                print(f"{number:6}  {kind:<15} {page}")
            print()
            for day, number in sorted(collections.Counter(row[0] for row in shown).items()):
                print(f"{day}  {number}")
        oldest = (today - dt.timedelta(days=KEEP_DAYS)).isoformat()
        old = [row[3] for row in rows if row[0] < oldest]
        if old and not args.keep:
            for start in range(0, len(old), AT_ONCE):
                ask(token, "/delete", {"urls": old[start:start + AT_ONCE]})
            print(f"\nRemoved {len(old)} counts older than {KEEP_DAYS} days.")
    except urllib.error.HTTPError as error:
        print(f"The store refused with code {error.code}. Check that the key belongs to the store.")
        return 1
    except (urllib.error.URLError, TimeoutError) as error:
        print(f"The store did not answer: {error}")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
