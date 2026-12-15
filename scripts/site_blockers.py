"""Blocker and buyer-page checks for the site crawl (used by site_audit.py).

Free and deterministic: everything here reads what the crawl already fetched, plus at most a few extra requests made
by site_audit.py (canonical targets, child sitemaps). No paid data, no browser.

Why these checks: the most common reason a page cannot win search or AI answers is that Google never indexes it
(blocked by robots.txt, pointed elsewhere by a broken canonical, missing from or wrong in the sitemap, staging links,
template placeholders). After that, buyer pages lose when the search words are not at the start of the title, H1,
address and first lines, when the call to action is below the fold, or when proof is stock imagery.
"""
from __future__ import annotations

import html as html_lib
import json
import re
import statistics
import urllib.parse
from collections import Counter, defaultdict
from typing import Callable

# Search and answer bots whose access matters most per page (robots.txt rules can differ per path).
KEY_BOTS = ("Googlebot", "Bingbot", "OAI-SearchBot")
BUYER_PAGE = re.compile(
    r"[/-](pricing|prices?|plans|vs|versus|alternatives?|compare|comparison|use-cases?|solutions?|integrations?|"
    r"features?)[-_/]|/for[-/]", re.I)
PRICING_PAGE = re.compile(r"/(pricing|prices?|plans)(/|$)", re.I)
CTA_WORDS = re.compile(
    r"\b(start|try|sign ?up|get started|book|demo|buy|subscribe|join|free trial|get (it|access)|contact sales|"
    r"talk to|schedule|request|download|install|add to)\b", re.I)
CTA_EARLY_WORDS = 200  # a call to action within the first ~200 words is "in the first screen"
LEAD_WORDS = 60
STOCK_HOSTS = ("unsplash.com", "pexels.com", "shutterstock.com", "istockphoto.com", "gettyimages.com", "pixabay.com",
               "stock.adobe.com", "depositphotos.com", "dreamstime.com", "123rf.com")
STAGING_HOST = re.compile(
    r"(^|\.)(staging|stage|dev|preview|test|qa|uat)[.-]|\.(vercel\.app|netlify\.app|lovable\.app|pages\.dev|"
    r"herokuapp\.com|webflow\.io|framer\.app|replit\.app|onrender\.com|fly\.dev|ngrok\.io|ngrok-free\.app)$", re.I)
# Unfilled template text. "{{" / "${" open a template slot; a lone "}}" is normal minified JSON, so it is not matched.
# "undefined" and "NaN" only in that exact case ("Nan's Bakery" is a real name).
PLACEHOLDER = re.compile(r"\{\{|\$\{|\[object Object\]|(?i:lorem ipsum)|(?i:\[NEED FACT[^\]]*\])|\bundefined\b|\bNaN\b")
PRICE = re.compile(r"([$€£¥₹]\s?\d|\d\s?(usd|eur|gbp)\b|per (month|year|user|seat)|/\s?(mo|month|yr|year)\b|"
                   r"\bfree plan\b)", re.I)
SEARCH_PAGE = re.compile(r"([?&](q|s|query|search)=|/search(/|$)|/share/)", re.I)
TRUST_PAGES = {"about": re.compile(r"/(about|about-us|company|team)/", re.I),
               "contact": re.compile(r"/(contact|contact-us|support)/", re.I),
               "privacy": re.compile(r"/(privacy[-a-z]*)/", re.I),
               "terms": re.compile(r"/(terms[-a-z]*|tos|legal)/", re.I)}
STOP = {"a", "an", "the", "and", "or", "for", "of", "to", "in", "on", "with", "your", "you", "our", "is", "are", "by",
        "at", "from", "how", "what", "best", "top", "new", "vs", "versus"}
TEMPLATE_MIN_PAGES = 10
TEMPLATE_LIKENESS = 0.6
MAX_URLS = 15

CheckFn = Callable[..., dict]


def tokens(text: str) -> list[str]:
    return [t for t in re.findall(r"[a-z0-9]+", (text or "").lower()) if t not in STOP and len(t) > 1]


def main_phrase(title: str) -> str:
    """The title's first segment: the words a buyer page is meant to rank for."""
    return re.split(r"\s+[|\-–—:·]\s+|\s*[|·]\s*", (title or "").strip(), maxsplit=1)[0].strip()


def covers(words: list[str], text: str, share: float) -> bool:
    if not words:
        return True
    have = set(tokens(text))
    return sum(1 for w in words if w in have) / len(words) >= share


def is_buyer_page(url: str) -> bool:
    return bool(BUYER_PAGE.search(urllib.parse.urlsplit(url).path + "/"))


def page_facts(parser, final_url: str, host: str, html: str) -> dict:
    """Extra facts for one parsed page. `parser` is site_audit.PageParser after feed()."""
    words = " ".join(parser.text[parser.h1_text_index:]).split()
    external_hosts, utm_internal = set(), 0
    for link in parser.links:
        href = (link.get("href") or "").strip()
        if not href or href.startswith(("#", "mailto:", "tel:", "javascript:")):
            continue
        try:
            absu = urllib.parse.urljoin(final_url, href)
            netloc = urllib.parse.urlsplit(absu).netloc.lower()
        except ValueError:
            continue
        if netloc == host:
            utm_internal += "utm_" in absu.lower()
        elif netloc:
            external_hosts.add(netloc)
    cta_early = any(CTA_WORDS.search(link.get("text") or "") and link.get("at", 10 ** 9) <= CTA_EARLY_WORDS
                    for link in parser.links)
    stock = 0
    for img in parser.images:
        try:
            netloc = urllib.parse.urlsplit(urllib.parse.urljoin(final_url, img.get("src") or "")).netloc.lower()
        except ValueError:
            continue
        stock += any(netloc == h or netloc.endswith("." + h) for h in STOCK_HOSTS)
    head_text = " ".join([parser.title, " ".join(parser.headings.get("h1", [])),
                          parser.meta.get("description", ""), *_jsonld_strings(parser.jsonld)])
    return {"lead": " ".join(words[:LEAD_WORDS])[:400],
            "slug": urllib.parse.unquote(urllib.parse.urlsplit(final_url).path),
            "cta_early": cta_early,
            "hidden_sections": len(re.findall(r"<details\b", html, re.I)),
            "stock_images": stock,
            "placeholders": sorted({m.group(0)[:20] for m in PLACEHOLDER.finditer(head_text)})[:5],
            "staging_links": sorted(h for h in external_hosts if STAGING_HOST.search(h) and h != host)[:5],
            "utm_internal_links": utm_internal,
            "has_price": bool(PRICE.search(" ".join(parser.text)))}


def blocked_for(rp, url: str) -> list[str]:
    """Key search and answer bots that robots.txt keeps off this exact address."""
    try:
        return [bot for bot in KEY_BOTS if not rp.can_fetch(bot, url)]
    except Exception:  # robotparser can choke on odd URLs; unknown is not blocked
        return []


def _jsonld_strings(blocks: list[str]) -> list[str]:
    """String values inside JSON-LD blocks (keys and JSON punctuation left out). Unparseable blocks are skipped."""
    out: list[str] = []

    def walk(node):
        if isinstance(node, str):
            out.append(node)
        elif isinstance(node, dict):
            for v in node.values():
                walk(v)
        elif isinstance(node, list):
            for v in node:
                walk(v)
    for block in blocks:
        try:
            walk(json.loads(block))
        except (ValueError, RecursionError):
            continue
    return out[:500]


def sitemap_locs(body: str, cap: int) -> list[str]:
    found = re.findall(r"<loc>\s*(?:<!\[CDATA\[)?\s*([^<\s\]]+)\s*(?:\]\]>)?\s*</loc>", body or "", re.I)
    return [html_lib.unescape(u.strip()) for u in found][:cap]


def _bare_host(host: str | None) -> str:
    host = (host or "").lower()
    return host[4:] if host.startswith("www.") else host


def _align_host(url: str, start: str) -> str | None:
    """Sitemap URL moved onto the crawled host when it differs only by www or http/https; None for another site."""
    try:
        u, s = urllib.parse.urlsplit(url), urllib.parse.urlsplit(start)
    except ValueError:
        return None
    if _bare_host(u.hostname) != _bare_host(s.hostname):
        return None
    return urllib.parse.urlunsplit((s.scheme, s.netloc, u.path, u.query, ""))


def compare_sitemap(sitemap_urls: list[str], pages: list[dict], inlinked: set[str], start: str, complete: bool,
                    norm: Callable[[str], str]) -> dict:
    """Sitemap against what the crawl saw. Orphans are only reported when the crawl read the whole site."""
    if not sitemap_urls:
        return {"listed": 0}
    listed = {norm(a) for a in (_align_host(u, start) for u in sitemap_urls) if a}
    if not listed:
        return {"listed": 0}
    by_url = {norm(p["url"]): p for p in pages}
    bad = []
    for key in listed:
        p = by_url.get(key)
        if not p:
            continue
        status, canon = p.get("status"), p.get("canonical")
        if (isinstance(status, int) and status != 200) or p.get("redirects", 0) or p.get("noindex") or \
                status == "blocked_by_robots" or (canon and norm(canon) != norm(p.get("final_url") or p["url"])):
            bad.append(p["url"])
    out = {"listed": len(listed), "bad": sorted(bad)[:MAX_URLS], "bad_count": len(bad), "complete": complete}
    if complete:
        orphans = sorted(u for u in listed if u not in inlinked and u != norm(start))
        out.update(orphans=orphans[:MAX_URLS], orphan_count=len(orphans))
    return out


def folder_stats(pages: list[dict]) -> list[dict]:
    """Folders with many pages built from one template: page count, title likeness, median words."""
    groups: dict[str, list[dict]] = defaultdict(list)
    for p in pages:
        parts = [x for x in urllib.parse.urlsplit(p["url"]).path.split("/") if x]
        if len(parts) >= 2:
            groups["/" + parts[0] + "/"].append(p)
    out = []
    for folder, items in groups.items():
        if len(items) < TEMPLATE_MIN_PAGES:
            continue
        # Shape of the title with every word replaced: "Payroll for Dentists | Acme" and "Payroll for Lawyers | Acme"
        # share one shape. Titles of one template share their shape and most of their words.
        shapes = Counter(re.sub(r"[^\W_]+", "w", p.get("title", "")) for p in items)
        common = Counter(t for p in items for t in set(tokens(p.get("title", ""))))
        shared = [t for t, n in common.items() if n >= 0.8 * len(items)]
        word_share = statistics.mean(
            (sum(1 for t in set(tokens(p.get("title", ""))) if t in shared) / max(1, len(set(tokens(p.get("title", ""))))))
            for p in items)
        likeness = max(shapes.most_common(1)[0][1] / len(items), word_share) if shared else \
            shapes.most_common(1)[0][1] / len(items)
        out.append({"folder": folder, "pages": len(items), "title_likeness": round(likeness, 2),
                    "median_words": int(statistics.median(p.get("word_count", 0) for p in items))})
    return sorted(out, key=lambda f: -f["pages"])


def trust_pages(urls: set[str]) -> dict:
    paths = [urllib.parse.urlsplit(u).path.rstrip("/") + "/" for u in urls]
    return {k: any(rx.search(p) for p in paths) for k, rx in TRUST_PAGES.items()}


def blocker_checks(audit: dict, pages: list[dict], check: CheckFn, norm: Callable[[str], str]) -> list[dict]:
    """Index and access blockers. `pages` are the pages that were read (have word_count)."""
    out: list[dict] = []
    every = audit["pages"]
    robots_blocked = [p["url"] for p in every if p.get("status") == "blocked_by_robots"]
    bot_blocked = [p["url"] for p in pages if p.get("blocked_for")]
    google_blocked = [p["url"] for p in every if "Googlebot" in (p.get("blocked_for") or [])
                      or p.get("status") == "blocked_by_robots"]
    all_blocked = list(dict.fromkeys(robots_blocked + bot_blocked))
    key_hit = any(is_buyer_page(u) for u in all_blocked)
    if all_blocked:
        out.append(check("fail" if google_blocked and key_hit else "warn", "technical",
                         "Pages blocked for Google or AI search bots",
                         f"{len(all_blocked)} pages are kept off by robots.txt for Google, Bing or ChatGPT search"
                         + (" (including pricing or comparison pages)" if key_hit else "")
                         + ". Blocked pages cannot rank or be quoted. Check the Disallow lines match only what "
                           "you mean to hide", all_blocked))
    else:
        out.append(check("pass", "technical", "Pages blocked for Google or AI search bots",
                         "No page read is blocked for Google, Bing or ChatGPT search"))
    targets = audit.get("canonical_targets") or {}
    broken = [u for u, t in targets.items() if t.get("problem") == "broken"]
    redirecting = [u for u, t in targets.items() if t.get("problem") == "redirect"]
    if broken:
        out.append(check("fail", "technical", "Canonical targets work",
                         f"{len(broken)} canonical tags point to an address that is missing, errors or is noindex, "
                         "so Google may index neither page", broken))
    elif redirecting:
        out.append(check("warn", "technical", "Canonical targets work",
                         f"{len(redirecting)} canonical tags point to an address that redirects. Point each one at "
                         "the final address", redirecting))
    elif targets:
        out.append(check("pass", "technical", "Canonical targets work", f"{len(targets)} canonical targets checked"))
    sm = audit.get("sitemap_compare") or {}
    if sm.get("listed"):
        if sm.get("bad_count"):
            out.append(check("warn", "technical", "Sitemap lists only live, indexable pages",
                             f"{sm['bad_count']} sitemap addresses redirect, error, are noindex or point their "
                             "canonical elsewhere. A sitemap should list only the pages you want indexed",
                             sm.get("bad")))
        if sm.get("complete"):
            orph = sm.get("orphan_count", 0)
            out.append(check("warn" if orph else "pass", "on-page", "Pages linked from your own pages",
                             (f"{orph} pages in the sitemap have no link from any page read. Link to them from "
                              "pages that already get visits, or remove them") if orph else
                             "Every sitemap page is linked from at least one page", sm.get("orphans")))
    placeholder = [p["url"] for p in pages if p.get("placeholders")]
    if placeholder:
        found = sorted({x for p in pages for x in p.get("placeholders", [])})
        out.append(check("fail", "on-page", "Template placeholders in titles or page data",
                         f"{len(placeholder)} pages show unfilled template text ({', '.join(found[:4])}) in the "
                         "title, H1, description or structured data", placeholder))
    staging = [p["url"] for p in pages if p.get("staging_links")]
    if staging:
        hosts = sorted({h for p in pages for h in p.get("staging_links", [])})
        out.append(check("warn", "technical", "Links to staging or preview sites",
                         f"{len(staging)} pages link to {', '.join(hosts[:3])}. Remove them, and make sure those "
                         "hosts are noindex so they do not compete with the real site", staging))
    search_pages = [p["url"] for p in pages if SEARCH_PAGE.search(p["url"]) and not p.get("noindex")]
    if search_pages:
        out.append(check("warn", "technical", "Search and share pages left indexable",
                         f"{len(search_pages)} site-search or share pages can be indexed. Add noindex to them",
                         search_pages))
    utm = [p["url"] for p in pages if p.get("utm_internal_links")]
    if utm:
        out.append(check("warn", "technical", "Tracking tags on internal links",
                         f"{len(utm)} pages link to your own pages with utm_ tags, which creates duplicate "
                         "addresses. Use plain links inside the site", utm))
    return out


def buyer_page_checks(audit: dict, pages: list[dict], check: CheckFn) -> list[dict]:
    """Relevance, conversion and proof on buyer pages (pricing, vs, alternatives, use cases, integrations)."""
    out: list[dict] = []
    buyers = [p for p in pages if p.get("depth", 0) > 0 and is_buyer_page(p["url"]) and p.get("title")]
    if buyers:
        off = []
        for p in buyers:
            words = tokens(main_phrase(p["title"]))
            h1 = " ".join(p.get("h1") or [])
            slug_words = tokens(p.get("slug", "").rstrip("/").rsplit("/", 1)[-1])
            # The address is short: its words should be in the title, not the other way round.
            if not (covers(words, h1, 0.6) and covers(slug_words, p["title"], 0.5)
                    and covers(words, p.get("lead", ""), 0.5)):
                off.append(p["url"])
        out.append(check("warn" if off else "pass", "on-page", "Search words at the start of buyer pages",
                         (f"{len(off)} of {len(buyers)} buyer pages do not repeat the title's main words in the H1, "
                          "the address and the first lines. Put the same words in all four places") if off else
                         f"{len(buyers)} buyer pages repeat their main words in title, H1, address and first lines",
                         off))
        no_cta = [p["url"] for p in buyers if not p.get("cta_early")]
        if no_cta:
            out.append(check("warn", "on-page", "Call to action in the first screen",
                             f"{len(no_cta)} buyer pages have no 'start', 'try', 'book a demo' or similar link near "
                             "the top. Put one under the H1 and another near the end", no_cta))
        hidden = [p["url"] for p in buyers if p.get("hidden_sections")]
        if hidden:
            out.append(check("warn", "on-page", "Answers hidden in collapsed sections",
                             f"{len(hidden)} buyer pages hide text in collapsed sections. Show buyer questions and "
                             "answers in full on the page", hidden))
    home_titled = [p["url"] for p in pages if p.get("depth", 0) > 0 and
                   re.match(r"\s*(home|welcome)\b", p.get("title", ""), re.I)]
    if home_titled:
        out.append(check("warn", "on-page", "Titles that start with 'Home' or 'Welcome'",
                         f"{len(home_titled)} inner pages. Start each title with what the page is about", home_titled))
    stock = [p["url"] for p in pages if p.get("stock_images")]
    if stock:
        out.append(check("warn", "on-page", "Stock photos instead of real screenshots",
                         f"{len(stock)} pages use stock-photo images. Real product screenshots and photos show "
                         "first-hand proof", stock))
    if len(pages) >= 3 and not any(p.get("has_price") for p in pages):
        pricing_pages = [p["url"] for p in pages if PRICING_PAGE.search(p["url"])]
        out.append(check("warn", "ai-search", "Prices shown as text",
                         ("The pricing page shows no price as text" if pricing_pages else
                          "No page read shows a price as text") +
                         ". Buyers and AI assistants quote prices they can read; if pricing is custom, say what it "
                         "starts from or how it is set", pricing_pages))
    trust = audit.get("trust_pages") or {}
    missing = [k for k, seen in trust.items() if not seen]
    if trust and missing:
        out.append(check("warn", "on-page", "About, contact, privacy and terms pages",
                         "No link found to: " + ", ".join(missing) + ". These pages show a real business stands "
                         "behind the site"))
    return out


def folder_checks(pages: list[dict], check: CheckFn) -> list[dict]:
    folders = [f for f in folder_stats(pages) if f["title_likeness"] >= TEMPLATE_LIKENESS]
    if not folders:
        return []
    desc = "; ".join(f"{f['folder']} {f['pages']} pages, titles {int(f['title_likeness'] * 100)}% alike, "
                     f"median {f['median_words']} words" for f in folders[:4])
    return [check("warn", "on-page", "Folders of template pages",
                  f"{desc}. Pages made from one template need their own facts each, and should be published in small "
                  "batches; keep pages that get visits, improve or merge the rest",
                  [f["folder"] for f in folders])]
