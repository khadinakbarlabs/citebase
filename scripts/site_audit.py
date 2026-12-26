#!/usr/bin/env python3
"""Deterministic site crawler + technical/on-page SEO auditor.

Standard library only. Crawls one host politely (robots.txt aware), records
per-page SEO facts and site-level signals, then scores checks as
pass / warn / fail so the agent reports evidence instead of guesses.

Usage:
  python3 site_audit.py https://example.com --max-pages 50 --out audit.json
"""
from __future__ import annotations

import argparse
import http.client
import ipaddress
import json
import os
import re
import socket
import ssl
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import urllib.robotparser
import zlib
from collections import Counter, defaultdict
from html.parser import HTMLParser

import site_blockers as sb
import site_business as sz
import site_deep as sd
import site_language
import site_pages as sp
import site_standin
import site_verdict as sv
from brand_scope import is_shared
from site_checks import (ANSWER_BOTS, TITLE_RANGE, TRAINING_BOTS, is_key_page, is_money_page, money_url, rendering_checks,  # noqa: F401
                         price_checks, score, snippet_blocked, snippet_check, technical_checks)
from site_queue import ReadingOrder, explains_business, offered_links, translated
from site_rounds import next_round, timed_alone, together
from site_standin import unread
from site_verdict import (SCORE_VERSION, check, notes, order_checks, summarise, weight_of,  # noqa: F401 (part of what this module offers)
                          weighted_score)
from site_words import own_part

UA_TEMPLATE = "Mozilla/5.0 (compatible; CitebaseAudit/{version}; +https://github.com/khadinakbarlabs/citebase)"
FALLBACK_VERSION = "unknown"  # used when the plugin manifest is not next to this script (for example in the connector)
PLUGIN_JSON = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), ".claude-plugin", "plugin.json")
AI_CRAWLERS = ANSWER_BOTS + TRAINING_BOTS
VERSION_TOKEN = re.compile(r"[0-9A-Za-z][0-9A-Za-z.+-]{0,31}")  # fullmatch only: safe inside a User-Agent header


def plugin_version(path: str = PLUGIN_JSON) -> str:
    """The plugin version from its manifest, or FALLBACK_VERSION when it is missing or not a plain token."""
    try:
        with open(path, encoding="utf-8") as fh:
            version = json.load(fh).get("version")
    except (OSError, ValueError, AttributeError):
        return FALLBACK_VERSION
    return version if isinstance(version, str) and VERSION_TOKEN.fullmatch(version) else FALLBACK_VERSION


UA = UA_TEMPLATE.format(version=plugin_version())
TIMEOUT_S = 15
MAX_BYTES = 3_000_000
ALLOW_PRIVATE = False  # set by --allow-private (local development and tests only)
NOT_FOUND_PROBE = "/citebase-audit-should-404"
TOTAL_TIMEOUT_S = 30.0  # wall-clock limit for one response, however slowly it trickles in
MAX_LINKS_PER_PAGE = 5000
MAX_QUEUE = 20000
MAX_SITEMAP_URLS = 5000
MAX_CHILD_SITEMAPS = 3
MAX_CANONICAL_FETCHES = 10
CANONICAL_EXTRA_S = 20   # canonical checks may run this long past the crawl's own time budget
# Pages read before the rest of the queue: pricing and comparison pages ("best" posts wait their turn). See site_queue.py.
PRIORITY_PAGE = re.compile(r"/(pricing|prices?|plans|vs|versus|alternatives?|compare|comparison)(\b|[-_/])", re.I)
MAX_REFUSED = 4  # a site that refuses this many pages does not want to be read: no more are asked for
MAX_CLI_PAGES = 2000  # page limit for the command line; the hosted check keeps its own smaller limit
ROOT_IDS = {"root", "app", "__next", "__nuxt", "___gatsby"}
HOST_FOLDER = re.compile(r"^(?:https?://[^/]+)?/cdn-cgi/", re.I)  # Cloudflare hides mail addresses behind such a link; it is no page
SKIP_EXT = re.compile(r"\.(pdf|jpe?g|png|gif|webp|avif|svg|zip|mp4|mp3|css|js|xml|json|ico)$", re.I)


class PageParser(HTMLParser):
    """Collects the SEO-relevant parts of one HTML document."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.title = ""
        self._in_title = False
        self.title_done = False
        self.scripts = 0
        self.root_depth = 0  # >0 while inside a #root/#app container (client-side app shell detection)
        self.root_found = False
        self.root_content = False
        self.meta: dict[str, str] = {}
        self.links: list[dict] = []
        self.canonical = ""
        self.hreflang: list[str] = []
        self.hreflang_links: list[tuple[str, str]] = []
        self.headings: dict[str, list[str]] = defaultdict(list)
        self._heading: str | None = None
        self._heading_buf: list[str] = []
        self.images: list[dict] = []
        self.jsonld: list[str] = []
        self._in_jsonld = False
        self._jsonld_buf: list[str] = []
        self._skip = 0
        self.text: list[str] = []
        self.lang = ""
        self._a_href: str | None = None
        self._a_rel = ""
        self._a_text: list[str] = []
        self._a_at = 0
        self.words = 0  # visible words read so far: where each link sits on the page
        self.h1_text_index = 0  # index in self.text where the first H1 starts (the page's lead follows it)
        self._h1_seen = False
        self.password = False  # a field for a password: this may be a sign-in page

    def handle_starttag(self, tag, attrs):
        a = {k.lower(): (v or "") for k, v in attrs}
        if self.root_depth:
            if tag == "div":
                self.root_depth += 1
            if not self._skip and tag not in ("script", "style", "noscript"):
                self.root_content = True
        elif tag == "div" and not self.root_found and a.get("id", "").lower() in ROOT_IDS:
            self.root_depth, self.root_found = 1, True
        if tag == "html":
            self.lang = a.get("lang", "")
        elif tag == "title" and not self._skip and not self.title_done:
            self._in_title = True  # first real <title> only; SVG <title> elements are skipped
        elif tag == "meta":
            key = (a.get("name") or a.get("property") or a.get("http-equiv") or "").lower()
            if key:
                self.meta[key] = a.get("content", "")
        elif tag == "link":
            rel = a.get("rel", "").lower()
            if "canonical" in rel:
                self.canonical = a.get("href", "")
            if "alternate" in rel and a.get("hreflang"):
                self.hreflang.append(a.get("hreflang"))
                if len(self.hreflang_links) < 200:
                    self.hreflang_links.append((a.get("hreflang"), a.get("href", "")))
        elif tag == "a":
            self._a_href = a.get("href")
            self._a_rel = a.get("rel", "").lower()
            self._a_text = []
            self._a_at = self.words
        elif tag in ("h1", "h2", "h3"):
            self._heading, self._heading_buf = tag, []
            if tag == "h1" and not self._h1_seen:
                self._h1_seen, self.h1_text_index = True, len(self.text)
        elif tag == "img":
            if len(self.images) < MAX_LINKS_PER_PAGE and not self._skip and not is_invisible(a):
                self.images.append({"src": a.get("src", ""), "alt": attrs_get(attrs, "alt"), "srcset": a.get("srcset", "")})
        elif tag == "input" and a.get("type", "").lower() == "password":
            self.password = True
        elif tag == "script" and "ld+json" in a.get("type", "").lower():
            self._in_jsonld, self._jsonld_buf = True, []
        elif tag in ("script", "style", "noscript", "svg"):
            self._skip += 1
            if tag == "script" and a.get("src"):
                self.scripts += 1

    @property
    def empty_shell(self) -> bool:
        return self.root_found and not self.root_content

    def handle_endtag(self, tag):
        if tag == "div" and self.root_depth:
            self.root_depth -= 1
        if tag == "title" and self._in_title:
            self._in_title, self.title_done = False, True
        elif tag == "a" and self._a_href is not None:
            if len(self.links) < MAX_LINKS_PER_PAGE:
                self.links.append({"href": self._a_href, "rel": self._a_rel,
                                   "text": " ".join(self._a_text).strip()[:120], "at": self._a_at})
            self._a_href = None
        elif tag == self._heading:
            self.headings[tag].append(" ".join(self._heading_buf).strip()[:200])
            self._heading = None
        elif tag == "script" and self._in_jsonld:
            self.jsonld.append("".join(self._jsonld_buf))
            self._in_jsonld = False
        elif tag in ("script", "style", "noscript", "svg") and self._skip:
            self._skip -= 1

    def handle_data(self, data):
        if self._in_title:
            self.title += data
        if self._in_jsonld:
            self._jsonld_buf.append(data)
            return
        if self._skip:
            return
        if self.root_depth and data.strip():
            self.root_content = True
        if self._heading:
            self._heading_buf.append(data)
        if self._a_href is not None:
            self._a_text.append(data)
        self.text.append(data)
        self.words += len(data.split())


def is_invisible(img: dict) -> bool:
    """A visit counter of one pixel, a placeholder without an address, or a picture that is hidden from readers on purpose."""
    small = any(re.fullmatch(r"\s*[01](?:px)?\s*", img.get(side, "")) for side in ("width", "height"))
    lazy = any(img.get(name) for name in ("data-src", "data-srcset", "data-lazy-src", "srcset"))
    empty = not img.get("src") or img["src"].startswith("data:")
    return small or empty and not lazy or img.get("role") in ("presentation", "none") or img.get("aria-hidden") == "true"


def attrs_get(attrs, name):
    """Returns the raw attribute value, or None when the attribute is absent."""
    for k, v in attrs:
        if k.lower() == name:
            return v or ""
    return None


def _ssl_context() -> ssl.SSLContext:
    """Uses certifi or the system bundle when Python ships without CA certs (python.org macOS builds)."""
    try:
        import certifi  # type: ignore
        return ssl.create_default_context(cafile=certifi.where())
    except ImportError:
        pass
    for path in ("/etc/ssl/cert.pem", "/etc/ssl/certs/ca-certificates.crt", "/opt/homebrew/etc/ca-certificates/cert.pem"):
        if os.path.exists(path):
            return ssl.create_default_context(cafile=path)
    return ssl.create_default_context()


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def is_public_ip(ip: "ipaddress.IPv4Address | ipaddress.IPv6Address") -> bool:
    """Global unicast only. IPv6 forms that embed an IPv4 address (mapped, ::a.b.c.d, NAT64, 6to4) must embed a public one."""
    if ip.version == 6:
        packed = ip.packed
        embedded = ip.ipv4_mapped
        if embedded is None and packed[:12] == bytes(12):
            embedded = ipaddress.IPv4Address(packed[12:])
        elif embedded is None and packed[:12] == bytes.fromhex("0064ff9b0000000000000000"):
            embedded = ipaddress.IPv4Address(packed[12:])
        elif embedded is None and packed[:2] == b"\x20\x02":
            embedded = ipaddress.IPv4Address(packed[2:6])
        if embedded is not None and not is_public_ip(embedded):
            return False
    return ip.is_global and not ip.is_multicast


def host_is_public(host: str) -> bool:
    """False when the host is, or resolves to, a private, loopback, link-local or otherwise non-global address.

    Unresolvable names pass: the connection then fails with an ordinary network error."""
    host = host.strip("[]")
    try:
        return is_public_ip(ipaddress.ip_address(host))
    except ValueError:
        pass
    try:
        infos = socket.getaddrinfo(host, None)
    except OSError:
        return True
    return all(is_public_ip(ipaddress.ip_address(i[4][0].split("%")[0])) for i in infos)


def _check_peer(sock, host: str) -> None:
    """Re-checks the address actually connected to, which closes the DNS-rebinding gap after the name check."""
    if ALLOW_PRIVATE:
        return
    peer = sock.getpeername()[0].split("%")[0]
    if not is_public_ip(ipaddress.ip_address(peer)):
        sock.close()
        raise OSError(f"blocked: {host} connected to non-public address {peer}")


_CLOCK = threading.local()  # when the connection of this thread's request stood: the distance to the site is not the site's fault


class _GuardedHTTPConnection(http.client.HTTPConnection):
    def connect(self):
        super().connect()
        _check_peer(self.sock, self.host)
        _CLOCK.connected = time.time()


class _GuardedHTTPSConnection(http.client.HTTPSConnection):
    def connect(self):
        http.client.HTTPConnection.connect(self)  # plain TCP first: verify the peer before any TLS bytes are sent
        _check_peer(self.sock, self.host)
        self.sock = self._context.wrap_socket(self.sock, server_hostname=self.host)
        _CLOCK.connected = time.time()


class _HTTPHandler(urllib.request.HTTPHandler):
    def http_open(self, req):
        return self.do_open(_GuardedHTTPConnection, req)


class _HTTPSHandler(urllib.request.HTTPSHandler):
    def https_open(self, req):
        return self.do_open(_GuardedHTTPSConnection, req, context=self._context)


def _build_opener() -> urllib.request.OpenerDirector:
    """http(s) only: no file://, ftp://, data: or environment proxies."""
    opener = urllib.request.OpenerDirector()
    for handler in (urllib.request.UnknownHandler(), urllib.request.HTTPDefaultErrorHandler(), _NoRedirect(),
                    urllib.request.HTTPErrorProcessor(), _HTTPHandler(), _HTTPSHandler(context=_ssl_context())):
        opener.add_handler(handler)
    return opener


_OPENER = _build_opener()


def _blocked(url: str, why: str, start: float) -> dict:
    return {"url": url, "status": 0, "error": f"blocked: {why}", "headers": {}, "body": b"",
            "ms": int((time.time() - start) * 1000)}


def read_body(resp, headers: dict, deadline: float) -> tuple[bytes, bool]:
    """Reads at most MAX_BYTES of the decoded body before `deadline` (monotonic), so neither a gzip bomb
    nor a slow-drip server can exhaust memory or time."""
    reader = getattr(resp, "read1", resp.read)
    chunks, total = [], 0
    while total < MAX_BYTES:
        if time.monotonic() > deadline:
            raise TimeoutError("total deadline exceeded")
        chunk = reader(min(65536, MAX_BYTES - total))
        if not chunk:
            break
        chunks.append(chunk)
        total += len(chunk)
    raw = b"".join(chunks)
    if headers.get("content-encoding", "").lower() != "gzip":
        return raw, len(raw) >= MAX_BYTES
    try:
        dec = zlib.decompressobj(16 + zlib.MAX_WBITS)
        body = dec.decompress(raw, MAX_BYTES)
        return body, bool(dec.unconsumed_tail) or len(body) >= MAX_BYTES
    except zlib.error:
        return raw, False


def wire(url: str) -> str:
    """The address as it goes over the line: 'https://münchen.example/über uns' -> 'https://xn--mnchen-3ya.example/%C3%BCber%20uns'.
    Raises ValueError for a name that cannot be written that way."""
    parts = urllib.parse.urlsplit(url)
    name = (parts.hostname or "").rstrip(".")
    if not name.isascii():
        try:
            name = name.encode("idna").decode("ascii")
        except UnicodeError as err:
            raise ValueError("invalid name") from err
    if "@" in parts.netloc or parts.netloc.startswith("[") or not name:
        netloc = parts.netloc
    else:
        netloc = name if parts.port is None else f"{name}:{parts.port}"
    keep = "/%:@!$&'()*+,;=~-._"
    return urllib.parse.urlunsplit((parts.scheme, netloc, urllib.parse.quote(parts.path, safe=keep),
                                    urllib.parse.quote(parts.query, safe=keep + "?[]|"), ""))


def _packed_size(resp, body: bytes, headers: dict) -> int:
    """How many bytes a visitor downloads. Without the server's own number: what packing would make of it."""
    said = headers.get("content-length", "")
    if said.isdigit() and headers.get("content-encoding"):
        return int(said)
    return len(zlib.compress(body, 6)) if body else 0


def fetch(url: str) -> dict:
    """Fetches one http(s) URL without following redirects so chains stay visible."""
    start = time.time()
    deadline = time.monotonic() + TOTAL_TIMEOUT_S
    try:
        sent = wire(url)  # first, so the address that is checked is the address that is asked
        parts = urllib.parse.urlsplit(sent)
        host = parts.hostname
    except ValueError:
        return _blocked(url, "invalid URL", start)
    if parts.scheme not in ("http", "https") or not host or "%" in parts.netloc:
        return _blocked(url, "only plain http(s) URLs are fetched", start)
    if not ALLOW_PRIVATE and not host_is_public(host):
        return _blocked(url, "private or local address (use --allow-private for local development)", start)
    try:
        req = urllib.request.Request(sent, headers={"User-Agent": UA, "Accept-Encoding": "gzip"})
        _CLOCK.connected = start
        resp = _OPENER.open(req, timeout=TIMEOUT_S)
        status, hdrs = resp.status, dict(resp.headers)
    except urllib.error.HTTPError as err:
        status, hdrs, resp = err.code, dict(err.headers or {}), err
    except Exception as err:  # network failures are reported as data, not raised
        return {"url": url, "status": 0, "error": str(err)[:200], "headers": {}, "body": b"",
                "ms": int((time.time() - start) * 1000)}
    start = max(start, getattr(_CLOCK, "connected", start))  # looking up the name and shaking hands is not counted
    ttfb = int((time.time() - start) * 1000)  # headers are in: the server has started answering
    headers = {k.lower(): v for k, v in hdrs.items()}
    try:
        body, truncated = read_body(resp, headers, deadline) if getattr(resp, "fp", True) else (b"", False)
    except Exception as err:
        return {"url": url, "status": 0, "error": f"read: {err}"[:200], "headers": headers, "body": b"",
                "ms": int((time.time() - start) * 1000)}
    return {"url": url, "status": status, "headers": headers, "body": body, "truncated": truncated,
            "ms": int((time.time() - start) * 1000), "ttfb_ms": ttfb, "packed": _packed_size(resp, body, headers)}


def head(url: str) -> dict:
    """One HEAD request (no redirects followed, no body read), with the same address guards as fetch()."""
    try:
        sent = wire(url)
        parts = urllib.parse.urlsplit(sent)
        host = parts.hostname
    except ValueError:
        return {"status": 0, "error": "invalid URL"}
    if parts.scheme not in ("http", "https") or not host or "%" in parts.netloc:
        return {"status": 0, "error": "skipped"}
    if not ALLOW_PRIVATE and not host_is_public(host):
        return {"status": 0, "error": "blocked: private or local address"}
    try:
        # The kinds of pictures a browser takes: many sites then send a much smaller file.
        req = urllib.request.Request(sent, method="HEAD", headers={
            "User-Agent": UA, "Accept": "text/html,image/avif,image/webp,image/svg+xml,image/*,*/*;q=0.8"})
        resp = _OPENER.open(req, timeout=TIMEOUT_S)
        status, hdrs = resp.status, resp.headers
        resp.close()
    except urllib.error.HTTPError as err:
        status, hdrs = err.code, err.headers or {}
        err.close()
    except Exception as err:  # network failures are reported as data, not raised
        return {"status": 0, "error": str(err)[:200]}
    return {"status": status, "length": hdrs.get("content-length")}


def follow_detail(url: str, limit: int = 6) -> tuple[dict, list[str], list[int], bool]:
    """Like follow(), plus the status code of each redirect hop and whether the chain loops back on itself."""
    chain, codes, loop = [url], [], False
    res = fetch(url)
    while res.get("status") in (301, 302, 303, 307, 308) and len(chain) <= limit:
        try:
            nxt = plain_port(urllib.parse.urljoin(chain[-1], res["headers"].get("location", "")))
        except ValueError:
            break
        codes.append(res["status"])
        if nxt in chain:
            loop = True
            break
        chain.append(nxt)
        res = fetch(nxt)
    return res, chain, codes, loop


def follow(url: str, limit: int = 6) -> tuple[dict, list[str]]:
    res, chain, _, _ = follow_detail(url, limit)
    return res, chain


def plain_port(url: str) -> str:
    """'https://shop.com:443/tea' -> 'https://shop.com/tea': some servers name the standard port when they redirect."""
    return re.sub(r"^(https://[^/?#]+):443(?=[/?#]|$)|^(http://[^/?#]+):80(?=[/?#]|$)", r"\1\2", url, flags=re.I)


def norm(url: str) -> str:
    if not url.isascii() or (urllib.parse.urlsplit(url).hostname or "").endswith("."):
        url = wire(url)  # one key for a page, however its letters are written
    p = urllib.parse.urlsplit(plain_port(url))
    return urllib.parse.urlunsplit((p.scheme, p.netloc.lower(), p.path or "/", p.query, ""))


def safe_norm(url: str) -> str | None:
    """norm() that returns None for malformed URLs (for example an unclosed IPv6 bracket) instead of raising."""
    try:
        return norm(url)
    except ValueError:
        return None


def safe_join(base: str, ref: str) -> str:
    try:
        return urllib.parse.urljoin(base, ref) if ref else ""
    except ValueError:
        return ""


def decode(body: bytes, headers: dict) -> str:
    m = re.search(r"charset=([\w-]+)", headers.get("content-type", ""))
    try:
        return body.decode(m.group(1) if m else "utf-8", errors="replace")
    except Exception:  # unknown or unusable charset names (LookupError, UnicodeError, ...)
        return body.decode("utf-8", errors="replace")


def schema_types(blocks: list[str]) -> tuple[list[str], int]:
    types: list[str] = []
    invalid = 0
    for raw in blocks:
        try:
            stack = [json.loads(raw)]
        except (ValueError, RecursionError):
            invalid += 1
            continue
        while stack:  # iterative, so deeply nested JSON-LD cannot overflow the stack
            o = stack.pop()
            if isinstance(o, dict):
                t = o.get("@type")
                if t:
                    types.extend(t if isinstance(t, list) else [t])
                stack.extend(o.values())
            elif isinstance(o, list):
                stack.extend(o)
    return sorted(set(map(str, types))), invalid


def analyse_page(url: str, res: dict, chain: list[str], host: str) -> dict:
    page = {"url": url, "final_url": chain[-1], "status": res.get("status"), "ms": res.get("ms"),
            "ttfb_ms": res.get("ttfb_ms"), "redirects": len(chain) - 1, "error": res.get("error")}
    if site_standin.refusal(res.get("status"), res.get("headers") or {}):
        page["challenge"] = True
    if res.get("status") != 200 or "html" not in res["headers"].get("content-type", ""):
        return page
    html = decode(res["body"], res["headers"])
    p = PageParser()
    try:
        p.feed(html)
    except Exception as err:
        page["error"] = f"parse: {err}"[:200]
        return page
    internal, external, nofollow = set(), set(), 0
    for link in p.links:
        href = (link["href"] or "").strip()
        if not href or href.startswith(("#", "mailto:", "tel:", "javascript:")) or HOST_FOLDER.search(href):
            continue
        try:
            absu = urllib.parse.urldefrag(urllib.parse.urljoin(chain[-1], href))[0]
            is_internal = urllib.parse.urlsplit(absu).netloc.lower() == host
        except ValueError:
            continue  # malformed href (for example an unclosed IPv6 bracket from a template placeholder)
        if "nofollow" in link["rel"]:
            nofollow += 1
        (internal if is_internal else external).add(absu)
    types, bad_schema = schema_types(p.jsonld)
    robots_meta = (p.meta.get("robots", "") + " " + res["headers"].get("x-robots-tag", "")).lower().strip()
    text, title = " ".join(p.text), re.sub(r"\s+", " ", p.title).strip()
    words = len(re.findall(r"\b\w+\b", text))
    elsewhere = {safe_norm(link) for link in internal} - {safe_norm(url), safe_norm(chain[-1])}
    visible, h1 = "\n".join(p.text), p.headings.get("h1", [])
    landed = (urllib.parse.urlsplit(chain[-1]).hostname or "").lower()
    stand_in = site_standin.kind_of(title, h1, visible, words, len(elsewhere)) or site_standin.no_page_kind(
        title, h1, visible, words, links=len(elsewhere), password=p.password, address=chain[-1], host=landed, body=html)
    if stand_in:  # not the owner's page, so it counts as one that was not read
        return {**page, "stand_in": stand_in, "stand_in_host": landed}
    if len(chain) > 1 and own_part(landed) != own_part(host.split(":")[0]):
        return {**page, "elsewhere": True}  # the link leads to another website: its faults are not this owner's
    page.update({
        "title": title,
        "meta_description": p.meta.get("description", "").strip(),
        "meta_keywords": p.meta.get("keywords", "")[:500],
        "h1": [h for h in h1 if h],
        "h2": p.headings.get("h2", [])[:15],
        "canonical": safe_join(chain[-1], p.canonical),
        "robots": robots_meta,
        "noindex": "noindex" in robots_meta,
        "lang": p.lang,
        "hreflang": p.hreflang,
        "og_title": p.meta.get("og:title", ""),
        "og_image": p.meta.get("og:image", ""),
        "og_type": p.meta.get("og:type", "").strip().lower(),
        "viewport": bool(p.meta.get("viewport")),
        "word_count": words,
        "images": len(p.images),
        "images_missing_alt": sum(1 for i in p.images if i["alt"] is None),  # alt="" is valid for decorative images
        "scripts": p.scripts,
        "empty_shell": p.empty_shell,
        "truncated": bool(res.get("truncated")),
        "internal_links": sorted(internal),
        "external_links": len(external),
        "nofollow_links": nofollow,
        "schema_types": types,
        "schema_invalid_blocks": bad_schema,
        "html_kb": round((res.get("packed") or len(zlib.compress(res["body"], 6))) / 1024, 1),
        "has_date": bool(re.search(r"(datePublished|dateModified|<time\b|article:(?:modified|published)_time)", html)) or sp.shows_date(text),
        "has_author": bool(re.search(r'("author"|rel="author"|class="[^"]*(?:author|byline)|name="author"|/authors?/)', html, re.I))
        or sp.shows_writer(text),
        "words_seen": site_language.words_seen(text),
        "trust_links": sp.trust_words(p.links),
        "leftover": sv.leftover(title, text),
    })
    page.update(sb.page_facts(p, chain[-1], host, html))
    page.update(sd.page_facts(p, chain[-1], host, html, res["headers"]))
    try:
        page.update(sz.page_facts(p, chain[-1], host, html))
    except Exception as err:  # what the page says about the business is extra: it must never cost the page its checks
        page["business_error"] = type(err).__name__
    return page


def _sitemaps(origin: str, addresses: list[str], answers: list) -> tuple[list[dict], list[str]]:
    """What each sitemap answered, and the page addresses they list. Child sitemaps are read side by side too."""
    rows, children = [], []
    for sm, (res, chain) in zip(addresses, answers):
        body = decode(res["body"], res["headers"]) if res.get("status") == 200 else ""
        is_index, locs = "<sitemapindex" in body, body.count("<loc>")
        inner = [u for u in sb.sitemap_locs(body, 200) if "attachment" not in u] if is_index else []  # pages made for single pictures
        listed = inner[:MAX_CHILD_SITEMAPS - len(children)]
        rows.append(({"url": sm, "final_url": chain[-1], "status": res.get("status"), "index": is_index,
                      "urls": 0 if is_index else locs, "children": locs if is_index else 0}, body, len(listed)))
        children += listed
    read = iter(together([lambda u=urllib.parse.urljoin(origin + "/", c): follow(u) for c in children]))
    urls: list[str] = []
    for row, body, below in rows:
        if not row["index"]:
            urls += sb.sitemap_locs(body, MAX_SITEMAP_URLS - len(urls))
        for _ in range(below):
            child, _ = next(read)
            if child.get("status") == 200:
                urls += sb.sitemap_locs(decode(child["body"], child["headers"]), MAX_SITEMAP_URLS - len(urls))
    return [row for row, _, _ in rows], urls


def site_signals(origin: str) -> tuple[dict, urllib.robotparser.RobotFileParser]:
    sig: dict = {}
    robots, _ = follow(urllib.parse.urljoin(origin, "/robots.txt"))
    txt = decode(robots["body"], robots["headers"]) if robots.get("status") == 200 else ""
    sig["robots_txt"] = {"status": robots.get("status"), "bytes": len(txt)}
    rp = urllib.robotparser.RobotFileParser()
    rp.parse(txt.splitlines())
    if robots.get("status") == 0:
        sig["ai_crawler_access"] = {bot: None for bot in AI_CRAWLERS}  # unknown: robots.txt unreachable
    else:
        sig["ai_crawler_access"] = {bot: rp.can_fetch(bot, origin + "/") for bot in AI_CRAWLERS}
    named = re.findall(r"(?im)^\s*sitemap:\s*(\S+)", txt) or [urllib.parse.urljoin(origin, "/sitemap.xml")]
    sitemaps = [urllib.parse.urljoin(origin + "/", sm) for sm in named[:5]]  # robots.txt may use relative paths
    host = urllib.parse.urlsplit(origin).netloc
    alt_host = host[4:] if host.startswith("www.") else "www." + host
    (llms, _), (http_res, http_chain), (alt_res, alt_chain), not_found, *answers = together([
        lambda: follow(urllib.parse.urljoin(origin, "/llms.txt")), lambda: follow(f"http://{host}/"),
        lambda: follow(f"https://{alt_host}/"), lambda: fetch(urllib.parse.urljoin(origin, NOT_FOUND_PROBE)),
        *(lambda u=sm: follow(u) for sm in sitemaps)])
    sig["sitemaps"], sitemap_urls = _sitemaps(origin, sitemaps, answers)
    sig["llms_txt"] = llms.get("status") == 200 and "html" not in llms["headers"].get("content-type", "")
    sig["http_redirect_chain"] = http_chain
    # Judged only when a page really opened. No answer, a refusal or an error page says nothing about how the site forwards.
    sig["http_to_https"] = True if http_chain[-1].startswith("https://") else False if http_res.get("status") == 200 else None
    landed = urllib.parse.urlsplit(alt_chain[-1]).netloc
    sig["www_consolidated"] = True if landed == host else False if landed == alt_host and alt_res.get("status") == 200 else None
    if origin.startswith("http://"):
        sig["no_https"] = fetch(f"https://{host}/").get("status") != 200
    sig["soft_404"] = not_found.get("status") == 200
    sig["_sitemap_urls"] = sitemap_urls  # removed by crawl(); too long to keep in the report
    return sig, rp


def _read_page(url: str, answer: tuple, host: str, rp: urllib.robotparser.RobotFileParser) -> dict:
    """One page of the report from what follow_detail() brought back."""
    res, ch, codes, loop = answer
    try:
        page = analyse_page(url, res, ch, host)
    except Exception as err:  # one hostile page must not abort the whole audit
        page = {"url": url, "final_url": ch[-1], "status": res.get("status"), "ms": res.get("ms"),
                "redirects": len(ch) - 1, "error": f"analyse: {type(err).__name__}"}
    if codes:
        page["redirect_codes"] = codes
    if loop:
        page["redirect_loop"] = True
    if "word_count" in page:
        page["blocked_for"] = sb.blocked_for(rp, url)
    return page


def _open_site(start: str) -> tuple[dict, list[str]]:
    """The first page. An address that does not answer over https is tried over http: some old websites have nothing else."""
    first, chain = follow(start)
    if first.get("status") == 0 and start.lower().startswith("https://") and not str(first.get("error")).startswith("blocked"):
        plain, plain_chain = follow("http://" + start[len("https://"):])
        if plain.get("status"):
            return plain, plain_chain
    return first, chain


def _shared_scope(url: str) -> str:
    """The folder to stay in when the address is one page on a website many businesses share, else ''."""
    parts = urllib.parse.urlsplit(url)
    path = parts.path.rstrip("/")
    return path if path and is_shared((parts.hostname or "").lower().removeprefix("www.")) else ""


def _first_of_its_kind(page: dict, seen: dict[str, str]) -> dict:
    """The page itself, or only how it was reached when its final address was read before: one page is never counted twice."""
    if "word_count" not in page:
        return page
    key = sp.same_key(page["final_url"])
    first = seen.setdefault(key, page["url"])
    if first == page["url"]:
        return page
    return {k: page[k] for k in ("url", "final_url", "status", "redirects", "redirect_codes", "redirect_loop", "internal_links",
                                 "links_to_broken") if k in page} | {"same_as": first}


def crawl(start: str, max_pages: int, delay: float, time_budget: float | None = None) -> dict:
    """Reads up to max_pages; stops starting new pages once time_budget seconds have passed (if given). Pages that were closed,
    refused, or reached before under another address take no place of the ones that can be read."""
    began = time.monotonic()
    first, chain = _open_site(start)
    if first.get("status") == 0 and str(first.get("error")).startswith("blocked"):
        raise SystemExit(f"Cannot reach {start}: {first.get('error')}")
    parts = urllib.parse.urlsplit(wire(plain_port(chain[-1])))
    origin, host = f"{parts.scheme}://{parts.netloc}", parts.netloc.lower()
    start_url = norm(chain[-1])
    if first.get("status") == 0:
        return {"start": start, "origin": origin, "crawled": 0, "signals": {}, "stopped_early": False,
                "pages": [{"url": start_url, "final_url": start_url, "status": 0, "error": first.get("error"), "depth": 0}]}
    signals, rp = site_signals(origin)
    scope = _shared_scope(start_url)
    seen: set[str] = set()
    pages: list[dict] = []
    inlinks: Counter = Counter()
    # Pages that sell and pages that explain the business jump the queue, so both are read before the page limit.
    queue, queued = ReadingOrder(start_url), {start_url}
    depth_of = {start_url: 0}
    stopped_early, keys = False, {}
    read = refused = 0
    known = {start_url: (first, [start_url], [], False)}  # read a moment ago to find the site: not asked for twice
    while queue and read < max_pages and refused < MAX_REFUSED and len(pages) < max_pages * 2 + 10:
        if time_budget is not None and time.monotonic() - began > time_budget:
            stopped_early = True  # reported to the caller: the result covers fewer pages than asked for
            break
        batch = next_round(queue, seen, max_pages - read)
        allowed = [url for url, _ in batch if rp.can_fetch("*", url)]
        asked = [url for url in allowed if url not in known]
        answers = known | dict(zip(asked, together([lambda u=url: follow_detail(u) for url in asked])))
        for url, priority in batch:
            depth = depth_of[url]
            if url not in allowed:
                pages.append({"url": url, "status": "blocked_by_robots", "depth": depth})
                continue
            page = _first_of_its_kind(_read_page(url, answers[url], host, rp), keys)
            page = {**page, "depth": depth, **({"priority": True} if priority else {})}
            pages.append(page)
            read += "word_count" in page
            refused += sv.is_refused(page)
            offered = {safe_norm(link) for link in offered_links(page)}
            for link in page.get("internal_links", []):
                n = safe_norm(link)
                if n is None or not sp.is_own_page(n, scope):
                    continue
                inlinks[n] += 1
                if n in depth_of and n not in seen:
                    depth_of[n] = min(depth_of[n], depth + 1)  # a shorter path found before the page was read
                if n not in seen and n not in queued and len(queued) < MAX_QUEUE and _worth_reading(n):
                    queued.add(n)
                    depth_of[n] = depth + 1
                    path = urllib.parse.urlsplit(n).path + "/"
                    copy = translated(n, pages[0].get("lang") or "")  # the same pages in another language come last
                    queue.add(n, money=bool(PRIORITY_PAGE.search(path)) and not copy, pricing=bool(sb.PRICING_PAGE.search(
                        path)), explains=0 if copy else explains_business(n, start_url) or (3 if n in offered else 0))
        time.sleep(delay)
    if read == 1 and site_standin.is_empty(pages[0]):  # the whole site is one page without text: there is nothing to judge
        pages[0] = {k: v for k, v in pages[0].items() if k not in ("word_count", "business")} | {"stand_in": site_standin.EMPTY}
        read = 0
    pages = timed_alone(pages, fetch, lambda p: (p.get("ttfb_ms") or 0) > sd.TTFB_SLOW_MS,
                        None if time_budget is None else began + time_budget)
    # Canonical checks run first with most of the extra time; the HEAD sample gets what is left.
    canonical_deadline = None if time_budget is None else began + time_budget + CANONICAL_EXTRA_S * 0.6
    extra_deadline = None if time_budget is None else began + time_budget + CANONICAL_EXTRA_S
    canonicals = canonical_targets([p for p in pages if "word_count" in p], canonical_deadline)
    link_facts = sd.link_facts(pages, norm)
    sd.near_duplicates(pages)
    sample = sd.sample_requests(pages, host, head, extra_deadline, fetch)
    trust = sb.trust_pages(set(inlinks), [link for p in pages for link in p.get("trust_links") or []])
    linked = {sp.same_key(u) for u in inlinks} | {sp.same_key(p["final_url"]) for p in pages if p.get("final_url") and inlinks.get(norm(p["url"]))}
    for p in pages:
        p.pop("priority", None)
        p["trust_seen"] = [link for link in p.pop("trust_links", []) if link[0] == "prices"][:1]
        p["inlinks"] = inlinks.get(norm(p["url"]), 0)
        p["internal_link_count"] = len(p.pop("internal_links", []))
    sitemap_urls = signals.pop("_sitemap_urls", [])
    complete = not stopped_early and not queue and len(queued) < MAX_QUEUE and refused < MAX_REFUSED
    typed, landed = (urllib.parse.urlsplit(wire(u)).hostname or "" for u in (start, chain[-1]))
    # Asked for over https, and only http answered. A site without any https says so in its own line of the report.
    is_insecure = start.lower().startswith("https://") and chain[0].lower().startswith("http://") and origin.startswith("https://")
    forwarded = typed.removeprefix("www.") != landed.removeprefix("www.")
    return {"start": start, "origin": origin, "crawled": read, "signals": signals, "pages": pages,
            "stopped_early": stopped_early, "only_below": scope, **({"forwarded_to": origin} if forwarded else {}),
            **({"insecure_start": wire(start).split("/")[2]} if is_insecure else {}),
            "canonical_targets": canonicals,
            "sitemap_compare": {"listed": 0} if scope else sb.compare_sitemap(sitemap_urls, pages, linked, start_url, complete),
            "trust_pages": {} if scope else trust, "link_facts": link_facts, "sample_requests": sample}


def _worth_reading(url: str) -> bool:
    """No files, no sign-in or basket pages, and no addresses that only sort, filter or export a list."""
    return not (SKIP_EXT.search(urllib.parse.urlsplit(url).path) or sp.is_account(url) or sp.SKIP_QUERY.search(url))


def canonical_targets(pages: list[dict], deadline: float | None = None) -> dict:
    """Canonical tags that point to another address: does that address load as a live, indexable page?"""
    by_url = {norm(p.get("final_url") or p["url"]): p for p in pages}
    out: dict = {}
    fetched = 0
    for p in pages:
        canon = p.get("canonical")
        if not canon or norm(canon) == norm(p.get("final_url") or p["url"]) or p["url"] in out:
            continue
        target = by_url.get(norm(canon))
        if target is None:
            if fetched >= MAX_CANONICAL_FETCHES or (deadline is not None and time.monotonic() > deadline):
                continue
            fetched += 1
            res, ch = follow(canon)
            target = {"status": res.get("status"), "redirects": len(ch) - 1,
                      "noindex": "noindex" in res.get("headers", {}).get("x-robots-tag", "").lower()}
        onward = target.get("canonical")
        problem = ("broken" if target.get("status") != 200 or target.get("noindex") else
                   "redirect" if target.get("redirects", 0) > 0 else
                   "chain" if onward and safe_norm(onward) != safe_norm(target.get("final_url") or canon) else None)
        out[p["url"]] = {"canonical": canon, "status": target.get("status"), "problem": problem}
    return out


def unreadable_reason(audit: dict) -> str | None:
    """Why no page text could be read, in plain words, or None when at least one page was read. See site_standin.unread()."""
    found = unread(audit)
    return found[1] if found else None


def main() -> int:
    ap = argparse.ArgumentParser(description="Crawl a site and score technical, on-page and AI-search checks.")
    ap.add_argument("url")
    ap.add_argument("--max-pages", type=int, default=50)
    ap.add_argument("--delay", type=float, default=0.3, help="seconds between page requests")
    ap.add_argument("--out", default="", help="write the full JSON audit here")
    ap.add_argument("--allow-private", action="store_true",
                    help="allow localhost/private addresses (local development only; blocked by default)")
    args = ap.parse_args()
    global ALLOW_PRIVATE
    ALLOW_PRIVATE = args.allow_private
    url = args.url if re.match(r"^https?://", args.url) else "https://" + args.url
    if args.out:  # create the folder first so a bad path fails now, not after a full crawl
        try:
            os.makedirs(os.path.dirname(args.out) or ".", exist_ok=True)
        except OSError as err:
            print(f"Cannot create the output folder for {args.out}: {err}", file=sys.stderr)
            return 2
    audit = crawl(url, max(1, min(args.max_pages, MAX_CLI_PAGES)), max(0.0, args.delay))
    if found := unread(audit):
        print(f"Could not read {audit['origin']}: {found[1]}", file=sys.stderr)
        return 1
    audit["checks"] = score(audit)
    audit["summary"] = summarise(audit["checks"])
    audit["pages"] = [{k: v for k, v in p.items() if k not in ("business", "words_seen", "trust_seen")} for p in audit["pages"]]  # only the hosted check uses it
    status = 0
    if args.out:
        try:
            with open(args.out, "w") as fh:
                json.dump(audit, fh, indent=2, default=str)
        except OSError as err:
            print(f"Could not write {args.out}: {err}. The crawl result is printed below.", file=sys.stderr)
            status = 1
    print(json.dumps({"origin": audit["origin"], "crawled": audit["crawled"], "summary": audit["summary"],
                      "checks": [{k: c[k] for k in ("level", "area", "check", "detail")} for c in audit["checks"]]},
                     indent=2))
    return status


if __name__ == "__main__":
    sys.exit(main())
