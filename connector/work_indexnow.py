"""IndexNow: tell Bing, Yandex, Seznam, Naver and other IndexNow search engines about new or changed pages.

Free and without sign-in. Citebase makes one random key per project (Citebase's own key, never a customer secret).
The user puts a tiny text file holding that key at https://<site>/<key>.txt, which proves the site is theirs.

indexnow_setup creates or returns the key and the file to publish. indexnow_verify reads that file (public address
only, short timeout, size cap, same host, no redirects to elsewhere). indexnow_submit sends up to 10,000 of the
project's own page addresses to https://api.indexnow.org/indexnow and keeps a dated log with the answer code.
indexnow_status shows the key, the file check and recent sends.

key_file() is the hook a publishing helper (for example a GitHub publish step) can call to write the key file for
the user instead of asking them to upload it by hand: it returns the path, content and public address.
"""
from __future__ import annotations

import asyncio
import datetime as dt
import json
import re
import secrets
import urllib.error
import urllib.parse
import urllib.request

import history
import saved_records
import storage
import tools
import work_actions

sa = tools.sa
ENDPOINT = "https://api.indexnow.org/indexnow"
MAX_URLS = 10_000
MAX_URL_LENGTH = 2048
MAX_KEY_FILE_BYTES = 1024
MAX_LOG = 60
MAX_SENDS_PER_DAY = 10
MAX_REDIRECTS = 3
POST_TIMEOUT_S = 20
MAX_SITEMAPS = 6
KEY_PATTERN = re.compile(r"^[a-f0-9]{32}$")
SOURCES = ("urls", "fixed_pages", "key_pages", "sitemap")
REDIRECTS = (301, 302, 303, 307, 308)
ANSWERS = {
    200: "Sent. The search engines have the list.",
    202: "Sent. IndexNow is still checking your key file, which is normal the first time.",
    400: "IndexNow said the request was not valid.",
    403: "IndexNow could not find the key file. Check that the file is still live, then check it again here.",
    422: "IndexNow refused the list: an address is not on this site, or the key does not match.",
    429: "Too many sends for now. Wait a while and try again.",
}


def now() -> str:
    return dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat()


def new_key() -> str:
    """32 lowercase hex characters: inside IndexNow's 8 to 128 character [a-zA-Z0-9-] rule."""
    return secrets.token_hex(16)


def site_host(meta: dict) -> str | None:
    brand = meta.get("brand") or {}
    for site in (brand.get("site"), brand.get("domain")):
        if isinstance(site, str) and site.strip():
            text = site.strip()
            try:
                host = urllib.parse.urlsplit(text if "://" in text else "https://" + text).hostname
            except ValueError:
                continue
            if host and "." in host:
                return host.lower()
    return None


def twin(host: str) -> str:
    """example.com <-> www.example.com."""
    return host[4:] if host.startswith("www.") else "www." + host


def canonical_host(host: str) -> str:
    """The host the site really serves from: when the home page redirects to the www (or bare) twin, use that,
    so the key file and the page list sit on the address search engines index."""
    response = sa.fetch(f"https://{host}/")
    if response.get("status") in REDIRECTS:
        try:
            target = urllib.parse.urlsplit(urllib.parse.urljoin(f"https://{host}/",
                                                                (response.get("headers") or {}).get("location", "")))
        except ValueError:
            return host
        if (target.hostname or "").lower() == twin(host):
            return twin(host)
    return host


def key_location(host: str, key: str) -> str:
    return f"https://{host}/{key}.txt"


def key_file(record: dict) -> dict:
    """Publishing hook: the exact file to place at the root of the site (path, content and public address)."""
    return {"path": f"{record['key']}.txt", "content": record["key"], "url": key_location(record["host"], record["key"]),
            "content_type": "text/plain; charset=utf-8"}


def own_url(value, host: str) -> str | None:
    """The address when it is a plain http(s) page on exactly this host, without fragment; None otherwise."""
    if not isinstance(value, str):
        return None
    text = value.strip()
    if not text or len(text) > MAX_URL_LENGTH or any(c.isspace() or ord(c) < 32 or c == "\\" for c in text):
        return None
    try:
        parts = urllib.parse.urlsplit(text)
        port = parts.port
    except ValueError:
        return None
    if (parts.scheme not in ("http", "https") or not parts.hostname or parts.hostname.lower() not in (host, twin(host))
            or parts.username is not None or parts.password is not None or port is not None):
        return None
    # A www/bare twin address is the same site: send it under the host the key file sits on.
    return urllib.parse.urlunsplit((parts.scheme, host, parts.path or "/", parts.query, ""))


def clean_urls(values, host: str) -> tuple[list[str], int]:
    """Own-host addresses in their first order without repeats, capped at MAX_URLS, and how many were left out."""
    kept, seen, dropped = [], set(), 0
    for value in values or []:
        url = own_url(value, host)
        if url is None:
            dropped += 1
        elif url not in seen:
            if len(kept) >= MAX_URLS:
                dropped += 1
                continue
            seen.add(url)
            kept.append(url)
    return kept, dropped


def check_file(response: dict, key: str) -> tuple[bool, str]:
    status = response.get("status")
    if not status:
        reason = str(response.get("error") or "").strip()[:160]
        return False, "Citebase could not open the file." + (f" ({reason})" if reason else "")
    if status != 200:
        return False, f"The file address answered with code {status}. Upload the file to the top folder of your site."
    body = response.get("body") or b""
    if response.get("truncated") or len(body) > MAX_KEY_FILE_BYTES:
        return False, "The file is too big. It should hold only the key, nothing else."
    text = body.decode("utf-8", "replace").strip().lstrip("﻿").strip()
    if text != key:
        return False, "The file is live but holds different text. It should hold only the key."
    return True, "The key file is live."


def fetch_key_file(url: str, host: str) -> dict:
    """GET through sa.fetch (public addresses only, timeouts, size cap). Follows redirects only on the same host."""
    response = sa.fetch(url)
    for _ in range(MAX_REDIRECTS):
        if response.get("status") not in REDIRECTS:
            break
        try:
            target = urllib.parse.urljoin(url, (response.get("headers") or {}).get("location", ""))
            target_host = urllib.parse.urlsplit(target).hostname
        except ValueError:
            return {"status": 0, "error": "it redirects to an address that is not valid"}
        if (target_host or "").lower() != host:
            return {"status": 0, "error": "it redirects to another website"}
        url = target
        response = sa.fetch(url)
    if response.get("status") in REDIRECTS:
        return {"status": 0, "error": "too many redirects"}
    return response


def post_urls(payload: dict) -> tuple[int, str]:
    """POSTs the list to the fixed IndexNow address. Returns (HTTP code, or 0 when unreachable, and a short detail)."""
    body = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(ENDPOINT, data=body, method="POST",
                                 headers={"Content-Type": "application/json; charset=utf-8", "User-Agent": sa.UA})
    try:
        with urllib.request.urlopen(req, timeout=POST_TIMEOUT_S) as resp:  # noqa: S310 (fixed https address)
            return resp.status, ""
    except urllib.error.HTTPError as err:
        try:
            detail = err.read(300).decode("utf-8", "replace") if err.fp else ""
        except Exception:  # the error body is only a hint
            detail = ""
        return err.code, detail.strip()[:200]
    except Exception as err:  # network failures are logged as data, not raised
        return 0, str(err)[:200]


def sitemap_entries(body: str) -> list[tuple[str, str]]:
    """(loc, lastmod day or '') pairs of a urlset sitemap."""
    out = []
    for block in re.findall(r"<url>(.*?)</url>", body or "", re.I | re.S):
        loc = sa.sb.sitemap_locs(block, 1)
        if loc:
            mod = re.search(r"<lastmod>\s*([0-9]{4}-[0-9]{2}-[0-9]{2})", block, re.I)
            out.append((loc[0], mod.group(1) if mod else ""))
    return out


def read_sitemap(host: str) -> list[tuple[str, str]]:
    """Entries of the sitemaps robots.txt names (or /sitemap.xml), one index level deep, only on this host."""
    robots = sa.fetch(f"https://{host}/robots.txt")
    named = re.findall(r"(?im)^\s*sitemap:\s*(\S+)", sa.decode(robots.get("body") or b"", robots.get("headers") or {})) \
        if robots.get("status") == 200 else []
    queue = [u for u in (own_url(u, host) for u in named) if u][:MAX_SITEMAPS] or [f"https://{host}/sitemap.xml"]
    entries, reads = [], 0
    while queue and reads < MAX_SITEMAPS and len(entries) < MAX_URLS:
        url = queue.pop(0)
        reads += 1
        res = sa.fetch(url)
        if res.get("status") != 200:
            continue
        text = sa.decode(res.get("body") or b"", res.get("headers") or {})
        if "<sitemapindex" in text:
            queue.extend(u for u in (own_url(u, host) for u in sa.sb.sitemap_locs(text, MAX_SITEMAPS)) if u)
        else:
            entries.extend(sitemap_entries(text))
    return entries[:MAX_URLS]


def changed_since(entries: list[tuple[str, str]], since: str | None) -> list[str]:
    """Pages whose lastmod day is after the last successful send; every page when nothing was sent yet."""
    if not since:
        return [loc for loc, _ in entries]
    return [loc for loc, mod in entries if mod and mod > since[:10]]


def answer(code: int, detail: str = "") -> str:
    if code in ANSWERS:
        return ANSWERS[code]
    if not code:
        return "IndexNow could not be reached. Try again later."
    return f"IndexNow answered with code {code}." + (f" {detail}" if detail else "")


def last_success(record: dict) -> str | None:
    sent = [e["at"] for e in record.get("log") or [] if e.get("code") in (200, 202) and e.get("at")]
    return max(sent) if sent else None


def sends_today(record: dict) -> int:
    today = dt.datetime.now(dt.timezone.utc).date().isoformat()
    return sum(1 for e in record.get("log") or [] if str(e.get("at", "")).startswith(today) and e.get("code"))


def setup_steps(record: dict) -> list[str]:
    file = key_file(record)
    return [f"Make a plain text file named {file['path']}.",
            f"Put only this text in it: {file['content']}",
            f"Upload it to the top folder of your site, so it opens at {file['url']}",
            "Come back and choose Check file."]


def view(record: dict | None) -> dict:
    if not record:
        return {"set_up": False, "verified": False, "log": [],
                "next": "Call indexnow_setup to make this site's key file."}
    check = record.get("check") or {}
    ready = bool(check.get("ok"))
    return {"set_up": True, "key": record["key"], "host": record["host"], "file": key_file(record),
            "verified": ready, "checked_at": check.get("at"), "check_message": check.get("message"),
            "last_sent": last_success(record), "log": list(reversed(record.get("log") or []))[:20],
            "next": "Ready. After a page is published or fixed, offer to tell search engines with indexnow_submit."
            if ready else "Put the key file on the site, then call indexnow_verify."}


async def _fixed_pages(project: str, host: str) -> list[str]:
    listed = await work_actions.execute(project, "actions_list", {})
    return [a["page_url"] for a in listed.get("actions") or []
            if a.get("status") == "done" and a.get("page_url") and own_url(a["page_url"], host)]


async def _key_pages(slug: str) -> list[str]:
    latest = await history.latest_audit(slug) or {}
    return [u for u in latest.get("key_pages") or [] if isinstance(u, str)]


async def _candidates(project: str, slug: str, record: dict, data: dict) -> tuple[str, list]:
    source = data.get("source") or ("urls" if "urls" in data else None)
    if source not in SOURCES:
        raise ValueError("Set source to 'urls' (with a urls list), 'fixed_pages', 'key_pages' or 'sitemap'.")
    if source == "urls":
        urls = data.get("urls")
        if not isinstance(urls, list) or not urls or len(urls) > MAX_URLS:
            raise ValueError(f"Send urls as a list of 1 to {MAX_URLS} page addresses on this site.")
        return source, urls
    if "urls" in data:
        raise ValueError("Send urls only with source 'urls'.")
    if source == "fixed_pages":
        return source, await _fixed_pages(project, record["host"])
    if source == "key_pages":
        return source, await _key_pages(slug)
    entries = await asyncio.to_thread(read_sitemap, record["host"])
    return source, changed_since(entries, last_success(record))


async def _verify(be, slug: str, key: str) -> dict:
    record = await be.get(key)
    if not record:
        raise ValueError("Call indexnow_setup first to make this site's key file.")
    response = await asyncio.to_thread(fetch_key_file, key_location(record["host"], record["key"]), record["host"])
    ok, message = check_file(response, record["key"])
    async with history.saving(be, slug):
        current = await be.get(key) or record
        if current.get("key") != record["key"]:
            raise ValueError("The key changed while checking. Check the file again.")
        updated = {**current, "check": {"ok": ok, "at": now(), "message": message}}
        await be.set(key, updated)
    return updated


async def _submit(be, project: str, slug: str, key: str, data: dict) -> dict:
    record = await be.get(key)
    if not record:
        raise ValueError("Call indexnow_setup first to make this site's key file.")
    if not (record.get("check") or {}).get("ok"):
        record = await _verify(be, slug, key)
        if not record["check"]["ok"]:
            return {**view(record), "sent": 0, "message": record["check"]["message"], "steps": setup_steps(record)}
    if sends_today(record) >= MAX_SENDS_PER_DAY:
        return {**view(record), "sent": 0, "message": f"Already sent {MAX_SENDS_PER_DAY} times today. Try again tomorrow."}
    source, raw = await _candidates(project, slug, record, data)
    urls, dropped = clean_urls(raw, record["host"])
    if not urls:
        message = "No pages changed in the sitemap since the last send." if source == "sitemap" else \
            "No pages to send." + (" Addresses on other websites were left out." if dropped else "")
        return {**view(record), "sent": 0, "skipped": dropped, "message": message}
    payload = {"host": record["host"], "key": record["key"],
               "keyLocation": key_location(record["host"], record["key"]), "urlList": urls}
    code, detail = await asyncio.to_thread(post_urls, payload)
    entry = {"at": now(), "source": source, "count": len(urls), "skipped": dropped, "code": code,
             "message": answer(code, detail), "sample": urls[:5]}
    async with history.saving(be, slug):
        current = await be.get(key) or record
        check = current.get("check") or {}
        if code == 403:  # the engines could not read the key file: ask for a fresh check before the next send
            check = {**check, "ok": False, "message": ANSWERS[403], "at": entry["at"]}
        updated = {**current, "log": [*(current.get("log") or []), entry][-MAX_LOG:], "check": check}
        await be.set(key, updated)
    return {**view(updated), "sent": len(urls) if code in (200, 202) else 0, "skipped": dropped, "code": code,
            "message": entry["message"]}


async def execute(project, operation, data):
    slug = storage.clean_slug(project)
    be = await storage.get_backend()
    meta = await be.get(storage.key(slug, "meta"))
    if meta is None:
        raise ValueError("Choose an existing project.")
    meta, _ = saved_records.meta(meta, slug)
    if not isinstance(data, dict):
        raise ValueError("Provide the operation fields as an object.")
    key = storage.key(slug, "indexnow")
    if operation == "indexnow_status":
        work_actions.valid_keys(data, ())
        return view(await be.get(key))
    if operation == "indexnow_setup":
        work_actions.valid_keys(data, ())
        host = site_host(meta)
        if not host:
            raise ValueError("Save the website address for this project first, for example https://example.com.")
        host = await asyncio.to_thread(canonical_host, host)
        async with history.saving(be, slug):
            record = await be.get(key)
            if not record or record.get("host") != host or not KEY_PATTERN.match(str(record.get("key", ""))):
                # A new site address gets a new key; the old send log is kept for the record.
                record = {"key": new_key(), "host": host, "created": now(), "check": {},
                          "log": list((record or {}).get("log") or [])}
                await be.set(key, record)
        return {**view(record), "steps": setup_steps(record)}
    if operation == "indexnow_verify":
        work_actions.valid_keys(data, ())
        record = await _verify(be, slug, key)
        out = view(record)
        return out if out["verified"] else {**out, "steps": setup_steps(record)}
    if operation == "indexnow_submit":
        work_actions.valid_keys(data, ("source", "urls"))
        return await _submit(be, project, slug, key, data)
    raise ValueError("Select a supported IndexNow operation.")
