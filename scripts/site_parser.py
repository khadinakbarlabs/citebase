"""Reads one page into the parts a check looks at (used by site_audit.py): title, headings, links, pictures, tags and visible text."""
from __future__ import annotations

import re
import urllib.parse
from collections import defaultdict
from html.parser import HTMLParser

MAX_LINKS_PER_PAGE = 5000
MAX_LEAD_SECONDS = 5  # a page that waits longer before it leads on is meant to be read
ROOT_IDS = {"root", "app", "__next", "__nuxt", "___gatsby"}
_ONWARD = re.compile(r"\s*(\d{1,4})(?:\.\d*)?\s*[;,\s]\s*(?:url\s*=\s*)?['\"]?([^'\"]+)", re.I)
_CHARSET = re.compile(rb"<meta\b[^>]{0,300}?charset\s*=\s*[\"']?\s*([\w-]+)|^\s*<\?xml\b[^>]{0,200}?encoding\s*=\s*[\"']([\w-]+)", re.I)
# What browsers read when a page names one of these.
_READ_AS = {"iso-8859-1": "cp1252", "latin1": "cp1252", "latin-1": "cp1252", "us-ascii": "cp1252", "ascii": "cp1252", "gb2312": "gb18030", "gbk": "gb18030",
            "shift_jis": "cp932", "x-sjis": "cp932", "shift-jis": "cp932", "ks_c_5601-1987": "cp949", "euc-kr": "cp949", "utf-16": "utf-8"}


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
        self.robots: list[str] = []  # every tag that speaks to all robots or to Google: the strictest one counts
        self.base = ""  # where the links of the page start, when it says so
        self.frames = False  # an old page that only holds other pages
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
            key = (a.get("name") or a.get("property") or a.get("http-equiv") or "").strip().lower()
            if key in ("robots", "googlebot") and not self._skip:
                self.robots.append(a.get("content", ""))
            if key and not (key in ("refresh", "robots") and self._skip):  # inside <noscript> it is meant for browsers without scripts
                self.meta[key] = a.get("content", "")
        elif tag == "base" and a.get("href") and not self.base:
            self.base = a["href"].strip()
        elif tag == "frameset":
            self.frames = True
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


def decode(body: bytes, headers: dict) -> str:
    """The text of an answer. The server names the alphabet, else the first lines of the page do."""
    if body.startswith(b"\xef\xbb\xbf"):
        return body[3:].decode("utf-8", errors="replace")
    said = re.search(r"charset\s*=\s*[\"']?([\w-]+)", headers.get("content-type", ""), re.I)
    in_page = None if said else _CHARSET.search(body[:2048])
    name = said[1] if said else (in_page[1] or in_page[2]).decode("ascii", "replace") if in_page else "utf-8"
    try:
        return body.decode(_READ_AS.get(name.lower(), name) if in_page else name, errors="replace")
    except Exception:  # unknown or unusable charset names (LookupError, UnicodeError, ...)
        return body.decode("utf-8", errors="replace")


def leads_to(p: PageParser, address: str) -> str:
    """Where a page sends its visitors by itself within a few seconds (meta refresh), or ''."""
    said = _ONWARD.match(p.meta.get("refresh", "")[:2000])
    if not said or int(said[1]) > MAX_LEAD_SECONDS:
        return ""
    try:
        onward = urllib.parse.urldefrag(urllib.parse.urljoin(p.base or address, said[2].strip()))[0]
        return onward if urllib.parse.urlsplit(onward).scheme in ("http", "https") and onward != urllib.parse.urldefrag(address)[0] else ""
    except ValueError:
        return ""
