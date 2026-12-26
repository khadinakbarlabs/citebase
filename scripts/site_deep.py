"""Deeper free checks for the site crawl (used by site_audit.py).

Free and deterministic. Facts come from pages the crawl already read, plus a small, time-capped sample of HEAD
requests (external links and images). No paid data, no browser. Each check names a clear fix; checks that only add
noise (word counts, keyword density, every-page schema) are left out on purpose.

Groups: indexing signals, links, duplicates, hreflang, structured-data required fields, speed signals and buyer-page
paths.
"""
from __future__ import annotations

import hashlib
import json
import re
import time
import urllib.parse
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor, as_completed
from concurrent.futures import TimeoutError as FutureTimeout
from typing import Callable

import site_blockers as sb
import site_pages as sp
import site_verdict as sv

COMPARISON = re.compile(r"/(vs|versus|alternatives?|compare|comparison)(\b|[-_/])", re.I)
PAGINATED = re.compile(r"(?:[?&](?:page|p|pg|paged)=(\d+)|/page/(\d+)/?$)", re.I)
LANGUAGE_FOLDER = re.compile(r"/[a-z]{2}(?:[-_][a-z]{2})?/?", re.I)
HREFLANG_CODE = re.compile(r"^(x-default|[a-z]{2,3}(-[a-z]{4})?(-([a-z]{2}|\d{3}))?)$", re.I)
MIXED = re.compile(r"<(?:img|script|iframe|source|video|audio|embed)\b[^>]*?\bsrc\s*=\s*[\"']http://"
                   r"|<link\b[^>]*?\brel\s*=\s*[\"']?stylesheet[^>]*?\bhref\s*=\s*[\"']http://", re.I)
DNS_FAILURE = re.compile(r"nodename nor servname|Name or service not known|getaddrinfo failed|No address associated",
                         re.I)
TTFB_SLOW_MS = 800
SLOW_SHARE = 0.25
BIG_IMAGE_KB = 300
USUAL_WIDTH = 800
MAX_SIZES = 200
_WIDTH = re.compile(r"(\d{1,6})w(?:,(\S*))?")
NEAR_DUP = 0.9
MIN_DUP_WORDS = 150
SHINGLE = 5
MINHASH_N = 32
BAND_ROWS = 4
PER_PAGE_SAMPLE = 5
EXTERNAL_SAMPLE = 20
IMAGE_SAMPLE = 30
EXTRA_WORKERS = 8
EXTRA_SECONDS = 15
RECHECK_SECONDS = 6
MASKS = tuple(int.from_bytes(hashlib.blake2b(str(i).encode(), digest_size=8).digest(), "big")
              for i in range(MINHASH_N))

# Required or strongly expected fields per structured-data type, as groups: a group is missing when none of its
# alternatives has a value. Based on Google's rich-result rules, simplified to what a crawl can see.
SCHEMA_RULES: dict[str, tuple[str, tuple[tuple[str, ...], ...]]] = {
    "Product": ("Product", (("name",), ("offers", "review", "aggregateRating"))),
    "SoftwareApplication": ("Software app", (("name",), ("offers",))),
    "WebApplication": ("Software app", (("name",), ("offers",))),
    "MobileApplication": ("Software app", (("name",), ("offers",))),
    "Organization": ("Organization", (("name",), ("url",))),
    "Corporation": ("Organization", (("name",), ("url",))),
    "Article": ("Article", (("headline",), ("author",), ("datePublished",))),
    "BlogPosting": ("Article", (("headline",), ("author",), ("datePublished",))),
    "NewsArticle": ("Article", (("headline",), ("author",), ("datePublished",))),
    "FAQPage": ("FAQ", (("mainEntity",),)),
    "Review": ("Review", (("itemReviewed",), ("author",), ("reviewRating",))),
    "BreadcrumbList": ("Breadcrumb", (("itemListElement",),)),
}
SCHEMA_FAMILIES = sorted({family for family, _ in SCHEMA_RULES.values()})

CheckFn = Callable[..., dict]
NormFn = Callable[[str], str]


# ---------------------------------------------------------------- per-page facts
def _abs(base: str, ref: str) -> str | None:
    try:
        url = urllib.parse.urldefrag(urllib.parse.urljoin(base, (ref or "").strip()))[0]
        scheme = urllib.parse.urlsplit(url).scheme
    except ValueError:
        return None
    return url if scheme in ("http", "https") else None


def _netloc(url: str) -> str:
    try:
        return urllib.parse.urlsplit(url).netloc.lower()
    except ValueError:
        return ""


def _filled(value) -> bool:
    return value not in (None, "", [], {})


def _top_objects(blocks: list[str]) -> list[dict]:
    """Top-level JSON-LD objects, including items of an @graph. Nested objects (a Review inside a Product) are not
    checked on their own: their parent supplies the missing context."""
    out: list[dict] = []
    for raw in blocks:
        try:
            data = json.loads(raw)
        except (ValueError, RecursionError):
            continue
        for item in data if isinstance(data, list) else [data]:
            if not isinstance(item, dict):
                continue
            graph = item.get("@graph")
            if isinstance(graph, list):
                out.extend(g for g in graph if isinstance(g, dict))
            if item.get("@type"):
                out.append(item)
    return out


def _has_price(offers) -> bool:
    for offer in offers if isinstance(offers, list) else [offers]:
        if isinstance(offer, dict) and any(_filled(offer.get(k)) for k in ("price", "lowPrice", "highPrice")):
            return True
    return False


def _answered(question) -> bool:
    given = question.get("acceptedAnswer") if isinstance(question, dict) else None
    answers = given if isinstance(given, list) else [given]
    return bool(given) and _filled(question.get("name")) and any(isinstance(a, dict) and _filled(a.get("text")) for a in answers)


def _faq_missing(main) -> int:
    return sum(not _answered(q) for q in (main if isinstance(main, list) else [main]))


def shown_picture(img: dict) -> str:
    """The file a browser takes on a usual screen: of several sizes on offer the first of at least 800 dots wide, else the largest."""
    ordered, url = [], ""
    for word in (img.get("srcset") or "").split()[:MAX_SIZES]:  # '/a.jpg 400w, /b.jpg 800w', also without the space
        width = _WIDTH.fullmatch(word)
        if width and url:
            ordered.append((int(width[1]), url))
        url = ((width[2] or "") if width else word).strip(",")
        url = "" if url.startswith("data:") else url  # the picture itself, inside the page
    if not ordered:
        return img.get("src") or ""
    ordered.sort()
    return next((url for width, url in ordered if width >= USUAL_WIDTH), ordered[-1][1])


def schema_gaps(blocks: list[str]) -> list[str]:
    """'Family: missing a or b' lines for each top-level object that lacks a required field."""
    gaps: list[str] = []
    for obj in _top_objects(blocks):
        types = obj.get("@type")
        for t in types if isinstance(types, list) else [types]:
            rule = SCHEMA_RULES.get(str(t))
            if not rule:
                continue
            family, groups = rule
            missing = [" or ".join(g) for g in groups if not any(_filled(obj.get(k)) for k in g)]
            if family == "Software app" and _filled(obj.get("offers")) and not _has_price(obj.get("offers")):
                missing.append("offers.price")
            if family == "FAQ" and _filled(obj.get("mainEntity")):
                bad = _faq_missing(obj["mainEntity"])
                if bad:
                    missing.append(f"question or answer text ({bad} questions)")
            if missing:
                gaps.append(f"{family}: missing {', '.join(missing)}")
    return sorted(set(gaps))[:8]


def minhash(text: str) -> list[int] | None:
    words = re.findall(r"[a-z0-9]+", (text or "").lower())
    if len(words) < MIN_DUP_WORDS:
        return None
    hashes = {int.from_bytes(hashlib.blake2b(" ".join(words[i:i + SHINGLE]).encode(), digest_size=8).digest(), "big")
              for i in range(len(words) - SHINGLE + 1)}
    return [min(h ^ m for h in hashes) for m in MASKS]


def _leads_on(url: str, here: str, text: str | None) -> bool:
    """A link a visitor follows to another page. Sorting a list, filling a basket or cancelling a reply is meant to be nofollow."""
    return bool((text or "").strip()) and sp.same_key(url) != sp.same_key(here) and not sp.is_account(url) and not sp.SKIP_QUERY.search(url)


def page_facts(parser, final_url: str, host: str, html: str, headers: dict) -> dict:
    """Extra facts for one parsed page. `parser` is site_audit.PageParser after feed()."""
    internal_nofollow, externals = 0, []
    for link in parser.links:
        href = (link.get("href") or "").strip()
        if not href or href.startswith(("#", "mailto:", "tel:", "javascript:")):
            continue
        url = _abs(final_url, href)
        if not url:
            continue
        if _netloc(url) == host:
            internal_nofollow += "nofollow" in (link.get("rel") or "") and _leads_on(url, final_url, link.get("text"))
        elif len(externals) < PER_PAGE_SAMPLE and url not in externals:
            externals.append(url)
    images: list[str] = []
    for img in parser.images:
        url = _abs(getattr(parser, "base", "") or final_url, shown_picture(img))
        if url and url not in images:
            images.append(url)
        if len(images) >= PER_PAGE_SAMPLE:
            break
    hreflang = [[lang.strip(), _abs(getattr(parser, "base", "") or final_url, href) or ""] for lang, href in getattr(parser, "hreflang_links", [])]
    return {"internal_nofollow": internal_nofollow,
            "mixed_content": len(MIXED.findall(html)) if final_url.startswith("https://") else 0,
            "hreflang_links": hreflang[:50],
            "schema_gaps": schema_gaps(parser.jsonld),
            "minhash": minhash(" ".join(parser.text)),
            "image_sample": images,
            "external_sample": externals}


# ---------------------------------------------------------------- site-wide facts (run once after the crawl)
def _safe(norm: NormFn, url: str) -> str | None:
    try:
        return norm(url)
    except ValueError:
        return None


def _self_canonical(p: dict) -> bool:
    final = p.get("final_url") or p["url"]
    return sp.same_key(p.get("canonical") or final) == sp.same_key(final)


def near_duplicates(pages: list[dict]) -> None:
    """Marks pages whose text nearly matches an earlier page (estimated overlap >= NEAR_DUP). Uses banded minhash so
    only likely pairs are compared. Pops the minhash afterwards: it is not useful in the saved report."""
    buckets: dict[tuple, list[int]] = defaultdict(list)
    sigs = [p.pop("minhash", None) for p in pages]
    for i, sig in enumerate(sigs):
        if not sig:
            continue
        for b in range(0, MINHASH_N, BAND_ROWS):
            buckets[(b, tuple(sig[b:b + BAND_ROWS]))].append(i)
    seen: set[tuple[int, int]] = set()
    for members in buckets.values():
        for x, i in enumerate(members):
            for j in members[x + 1:]:
                if (i, j) in seen or pages[j].get("near_duplicate_of"):
                    continue
                seen.add((i, j))
                same = sum(a == b for a, b in zip(sigs[i], sigs[j])) / MINHASH_N
                if same >= NEAR_DUP:
                    pages[j]["near_duplicate_of"] = pages[i]["url"]


def link_facts(pages: list[dict], norm: NormFn) -> dict:
    """Per-page links to broken pages, and the buyer-page paths (needs each page's internal_links)."""
    status: dict[str, bool] = {}
    for p in pages:
        for u in (p.get("url"), p.get("final_url")):
            n = _safe(norm, u) if u else None
            if n:
                status.setdefault(n, sv.is_site_fault(p))
    for p in pages:
        broken = []
        for u in p.get("internal_links", []):
            if status.get(_safe(norm, u) or ""):
                broken.append(u)
        if broken:
            p["links_to_broken"] = broken[:10]
    read = [p for p in pages if "word_count" in p]
    pricing = [p["url"] for p in read if sb.PRICING_PAGE.search(urllib.parse.urlsplit(p["url"]).path)]
    pricing_n = {_safe(norm, u) for u in pricing}
    home = next((p for p in read if p.get("depth") == 0), None)
    links_of = {p["url"]: {_safe(norm, u) for u in p.get("internal_links", [])} for p in read}
    return {"pricing_pages": pricing[:10],
            "home_links_pricing": bool(home and (pricing_n & links_of.get(home["url"], set())
                                                 or any(kind == "prices" for kind, _ in home.get("trust_links") or []))),
            "comparison_without_pricing": [p["url"] for p in read
                                           if COMPARISON.search(urllib.parse.urlsplit(p["url"]).path + "/")
                                           and pricing and not pricing_n & links_of[p["url"]]][:15]}


def _run_heads(urls: list[str], head: Callable[[str], dict], seconds: float) -> dict[str, dict]:
    if not urls:
        return {}
    out: dict[str, dict] = {}
    pool = ThreadPoolExecutor(max_workers=EXTRA_WORKERS)
    futures = {pool.submit(head, url): url for url in urls}
    try:
        for fut in as_completed(futures, timeout=max(1.0, seconds)):
            try:
                out[futures[fut]] = fut.result()
            except Exception:  # one odd host must not stop the rest
                continue
    except FutureTimeout:
        pass  # whatever did not answer in time is reported as not checked
    finally:
        pool.shutdown(wait=False, cancel_futures=True)
    return out


def _is_gone(answer: dict) -> bool:
    return answer.get("status") in (404, 410) or bool(DNS_FAILURE.search(str(answer.get("error") or "")))


def sample_requests(pages: list[dict], host: str, head: Callable[[str], dict],
                    deadline: float | None = None, fetch: Callable[[str], dict] | None = None) -> dict:
    """HEAD a capped sample of external links and images. Returns broken links and heavy images, with the page each
    was found on. Some sites answer a HEAD with 'not found' for pages that exist, so each missing one is asked for once more
    the usual way (`fetch`). Pops the per-page samples."""
    ext: dict[str, str] = {}
    img: dict[str, str] = {}
    for p in pages:
        for u in p.pop("external_sample", None) or []:
            if len(ext) < EXTERNAL_SAMPLE and _netloc(u) != host:
                ext.setdefault(u, p["url"])
        for u in p.pop("image_sample", None) or []:
            if len(img) < IMAGE_SAMPLE:
                img.setdefault(u, p["url"])
    seconds = EXTRA_SECONDS if deadline is None else min(EXTRA_SECONDS, deadline - time.monotonic())
    if seconds <= 0 or not (ext or img):
        return {"checked": False}
    res = _run_heads(list(ext) + [u for u in img if u not in ext], head, seconds)
    gone = {u: r for u, r in res.items() if u in ext and _is_gone(r)}
    if fetch and gone:
        left = RECHECK_SECONDS if deadline is None else min(RECHECK_SECONDS, max(1.0, deadline - time.monotonic()))
        again = _run_heads(list(gone), fetch, left)
        gone = {u: r for u, r in gone.items() if _is_gone(again.get(u) or {})}
    broken = [{"url": u, "status": r.get("status"), "on": ext[u]} for u, r in gone.items()]
    big = []
    for u, r in res.items():
        if u not in img or r.get("status") != 200:
            continue
        try:
            kb = int(r.get("length") or 0) / 1024
        except (TypeError, ValueError):
            continue
        if kb > BIG_IMAGE_KB:
            big.append({"url": u, "kb": round(kb), "on": img[u]})
    return {"checked": True, "external_checked": sum(1 for u in res if u in ext),
            "images_checked": sum(1 for u in res if u in img), "broken_external": broken[:15], "big_images": big[:15]}


# ---------------------------------------------------------------- checks
def _pages_with(pages: list[dict], key: str) -> list[str]:
    return [p["url"] for p in pages if p.get(key)]


def _path(url: str) -> str:
    try:
        return urllib.parse.urlsplit(url).path or "/"
    except ValueError:
        return url


def _mixed_signals(pages: list[dict]) -> list[str]:
    out = []
    for p in pages:
        meta, header = p.get("meta_robots") or "", p.get("header_robots") or ""
        says_index = re.search(r"(?<![\w-])index(?![\w-])", meta)
        noindex = "noindex" in meta or "noindex" in header
        if noindex and not sp.is_minor(p) and (says_index or not _self_canonical(p)):
            out.append(p["url"])
    return out


def _paginated_off(pages: list[dict]) -> list[str]:
    out = []
    for p in pages:
        m = PAGINATED.search(p["url"])
        if m and int(m.group(1) or m.group(2) or 0) >= 2 and not _self_canonical(p):
            out.append(p["url"])
    return out


def _moved_for_now(p: dict) -> bool:
    """A temporary redirect to a page of its own. Sending a visitor to the sign-in page or to their language is meant to be temporary."""
    final = p.get("final_url") or p["url"]
    return bool({302, 307} & set(p.get("redirect_codes") or [])) and p.get("depth", 1) > 0 and not p.get("stand_in") \
        and not p.get("elsewhere") and not sp.is_account(final) and not sp.is_account(p["url"]) and not LANGUAGE_FOLDER.fullmatch(_path(final))


def indexing_checks(audit: dict, pages: list[dict], check: CheckFn) -> list[dict]:
    out: list[dict] = []
    hidden = any(c["check"] == sv.HIDDEN for c in sv.disasters(audit, pages))  # one line says so already
    header_noindex = [] if hidden else [p["url"] for p in pages if "noindex" in (p.get("header_robots") or "") and not sp.is_minor(p)]
    if header_noindex:
        buyer = any(sb.is_buyer_page(u) for u in header_noindex)
        out.append(check("fail" if buyer else "warn", "technical", "noindex sent in the X-Robots-Tag header",
                         f"{len(header_noindex)} pages are hidden from Google by a server header, which is easy to "
                         "miss because it is not in the page code" + (" (including buyer pages)" if buyer else "")
                         + ". Remove the header from pages you want found", header_noindex))
    mixed = [] if hidden else _mixed_signals(pages)
    out.append(check("warn" if mixed else "pass", "technical", "Mixed index signals",
                     (f"{len(mixed)} pages say both index and noindex, or are noindex while pointing their canonical "
                      "at another page. Google may follow either. Pick one signal per page") if mixed else
                     "No page sends conflicting index signals", mixed))
    every = audit["pages"]
    loops = [p["url"] for p in every if p.get("redirect_loop")]
    out.append(check("fail" if loops else "pass", "technical", "Redirect loops",
                     f"{len(loops)} addresses redirect in a circle and never load. Point each at its final page"
                     if loops else "No redirect loops", loops))
    temporary = [p["url"] for p in every if _moved_for_now(p)]
    out.append(check("warn" if temporary else "pass", "technical", "Permanent redirects (301) for moved pages",
                     (f"{len(temporary)} addresses use a temporary redirect (302/307). If the move is permanent, "
                      "use 301 so the old address passes its value on") if temporary else
                     "No temporary redirects on internal addresses", temporary,
                     found={p["url"]: f"Leads to {p.get('final_url')} for now" for p in every}))
    chains = [u for u, t in (audit.get("canonical_targets") or {}).items() if t.get("problem") == "chain"]
    if chains:
        out.append(check("warn", "technical", "Canonical chains",
                         f"{len(chains)} pages point their canonical at a page that points somewhere else again. "
                         "Point each canonical straight at the final page", chains))
    params = [p["url"] for p in pages if sp.only_filters(p["url"]) and not p.get("noindex")
              and not sb.SEARCH_PAGE.search(p["url"]) and not PAGINATED.search(p["url"]) and _self_canonical(p)]
    if params:
        out.append(check("warn", "technical", "Parameter addresses that can be indexed",
                         f"{len(params)} addresses with ?parameters canonicalise to themselves, so Google may index "
                         "many copies of one page. Point their canonical at the clean address", params))
    paged = _paginated_off(pages)
    if paged:
        out.append(check("warn", "technical", "Paginated pages canonicalised to page 1",
                         f"{len(paged)} page-2+ addresses point their canonical at another page, so the items on "
                         "them may never be indexed. Let each paginated page canonicalise to itself", paged))
    return out


def link_checks(audit: dict, pages: list[dict], check: CheckFn, is_money: Callable[[dict], bool]) -> list[dict]:
    out: list[dict] = []
    to_broken = [p for p in pages if p.get("links_to_broken")]
    where = "; ".join(f"{_path(p['url'])} -> " + ", ".join(_path(u) for u in p["links_to_broken"][:3])
                      for p in to_broken[:4])
    out.append(check("warn" if to_broken else "pass", "technical", "Internal links to broken pages",
                     f"{len(to_broken)} pages link to your own missing or failing pages ({where}). Update or remove "
                     "those links" if to_broken else "No page links to a broken page of your own",
                     [p["url"] for p in to_broken],
                     found={p["url"]: "Links to " + ", ".join(p["links_to_broken"][:3]) for p in to_broken}))
    nofollow = _pages_with(pages, "internal_nofollow")
    if nofollow:
        out.append(check("warn", "on-page", "nofollow on links to your own pages",
                         f"{len(nofollow)} pages mark links to your own pages as nofollow, which stops those pages "
                         "getting value from the link. Remove nofollow from internal links", nofollow))
    mixed = _pages_with(pages, "mixed_content")
    if mixed:
        out.append(check("warn", "technical", "Mixed content (http files on https pages)",
                         f"{len(mixed)} secure pages load images, scripts or styles over plain http. Browsers block "
                         "or flag these. Switch the file addresses to https", mixed))
    sample = audit.get("sample_requests") or {}
    if sample.get("checked") and sample.get("external_checked"):
        broken = sample.get("broken_external") or []
        out.append(check("warn" if broken else "pass", "on-page", "Broken outbound links (sample)",
                         (f"{len(broken)} of {sample['external_checked']} links to other sites that were checked are "
                          "gone (404/410 or the site no longer exists): "
                          + ", ".join(b["url"] for b in broken[:3]) + ". Replace or remove them") if broken else
                         f"{sample['external_checked']} links to other sites checked, none broken",
                         [b["on"] for b in broken], found={b["on"]: f"Links to {b['url']}" for b in broken}))
    sm = audit.get("sitemap_compare") or {}
    orphan_money = [u for u in sm.get("orphans") or [] if is_money({"url": u})]
    if sm.get("complete") and orphan_money:
        out.append(check("fail", "on-page", "Buyer pages with no links in",
                         f"{len(orphan_money)} pricing or comparison pages are in the sitemap but no page links to "
                         "them, so buyers and crawlers rarely reach them. Link them from the home page and menus",
                         orphan_money))
    return out


def one_family(urls: list[str]) -> list[str]:
    """Addresses that share a title or headline by mistake: without the tabs of one page (/tool, /tool/api), and without a home page
    that is also there under its language (/ and /de)."""
    paths = {u: _path(u).rstrip("/") + "/" for u in urls}
    kept = [u for u in urls if not any(o != u and paths[o] != "/" and paths[u] != paths[o] and paths[u].startswith(paths[o]) for o in urls)]
    if any(paths[u] == "/" for u in kept):
        kept = [u for u in kept if not LANGUAGE_FOLDER.fullmatch(paths[u])]
    return kept if len(kept) > 1 else []


def _shared_headlines(own: list[dict]) -> list[str]:
    groups: dict[str, list[str]] = defaultdict(list)
    for p in own:
        if p.get("h1") and p["h1"][0].strip() and not sp.is_minor(p):
            groups[p["h1"][0].strip().lower()].append(p["url"])
    return [u for urls in groups.values() for u in one_family(urls)]


def duplicate_checks(pages: list[dict], check: CheckFn) -> list[dict]:
    own = [p for p in pages if not p.get("noindex") and not PAGINATED.search(p["url"]) and _self_canonical(p)]
    same_h1 = _shared_headlines(own)
    near = [p for p in own if p.get("near_duplicate_of") and not sp.is_minor(p)
            and one_family([p["url"], p["near_duplicate_of"]])]
    pairs = "; ".join(f"{_path(p['url'])} ~ {_path(p['near_duplicate_of'])}" for p in near[:4])
    everywhere = len(near) >= 2 and (len(near) + 1) * 2 >= len(pages)
    return [check("warn" if same_h1 else "pass", "on-page", "Unique H1 headings",
                  (f"{len(same_h1)} pages share their main heading with another page, so neither is clearly the "
                   "answer for its topic. Give each page its own H1") if same_h1 else "Every page has its own H1",
                  same_h1, found={p["url"]: f"Headline: {p['h1'][0]}" for p in own if p.get("h1")}),
            check(("fail" if everywhere else "warn") if near else "pass", "on-page", "Near-duplicate pages",
                  (f"{len(near)} pages have almost the same text as another page ({pairs}). Merge them, make each one "
                   "different, or point a canonical at the main one") if near else
                  "No pages read are near copies of each other", [p["url"] for p in near],
                  found={p["url"]: f"Almost the same text as {p['near_duplicate_of']}" for p in near})]


def _hreflang_problems(pages: list[dict], with_tags: list[dict]) -> tuple[list, list, list]:
    by_url: dict[str, dict] = {}
    for p in pages:
        for u in (p["url"], p.get("final_url")):
            n = sp.same_key(u) if u else None
            if n:
                by_url.setdefault(n, p)
    no_self, no_return, bad_target = [], [], []
    for p in with_tags:
        me = sp.same_key(p.get("final_url") or p["url"])
        targets = {sp.same_key(href) for _, href in p["hreflang_links"] if href}
        if me not in targets:
            no_self.append(p["url"])
        for t in targets - {me, None}:
            other = by_url.get(t)
            if other is None:
                continue
            back = {sp.same_key(href) for _, href in other.get("hreflang_links") or [] if href}
            if "word_count" in other and me not in back and p["url"] not in no_return:
                no_return.append(p["url"])
            canon_off = other.get("canonical") and sp.same_key(other["canonical"]) != t
            if (other.get("status") != 200 or other.get("noindex") or canon_off) and p["url"] not in bad_target:
                bad_target.append(p["url"])
    return no_self, no_return, bad_target


def hreflang_checks(pages: list[dict], check: CheckFn) -> list[dict]:
    with_tags = [p for p in pages if p.get("hreflang_links")]
    if not with_tags:
        return []
    bad_code = [p["url"] for p in with_tags if any(not HREFLANG_CODE.match(lang) for lang, _ in p["hreflang_links"])]
    no_self, no_return, bad_target = _hreflang_problems(pages, with_tags)
    out = [check("warn" if bad_code else "pass", "technical", "hreflang language codes valid",
                 f"{len(bad_code)} pages use language codes Google does not read (use forms like en, en-GB, "
                 "x-default)" if bad_code else "All hreflang codes are valid", bad_code),
           check("warn" if no_return else "pass", "technical", "hreflang return links",
                 f"{len(no_return)} pages name a language version that does not link back. Google ignores one-way "
                 "hreflang pairs" if no_return else "Every language version read links back", no_return),
           check("warn" if no_self or bad_target else "pass", "technical", "hreflang sets complete",
                 (f"{len(no_self)} pages leave themselves out of their own hreflang list and {len(bad_target)} point "
                  "at a page that errors, is noindex or canonicalises elsewhere") if no_self or bad_target else
                 "hreflang sets include each page and point at live pages", no_self + bad_target)]
    return out


def schema_field_checks(pages: list[dict], check: CheckFn) -> list[dict]:
    out: list[dict] = []
    for family in SCHEMA_FAMILIES:
        hit = [p for p in pages if any(g.startswith(family + ":") for g in p.get("schema_gaps") or [])]
        if hit:
            sample = next(g for g in hit[0]["schema_gaps"] if g.startswith(family + ":"))
            out.append(check("warn", "on-page", f"{family} structured data has its required fields",
                             f"{len(hit)} pages ({sample}). Without these fields Google shows no rich result and "
                             "assistants get less to quote", [p["url"] for p in hit],
                             found={p["url"]: "; ".join(g for g in p["schema_gaps"] if g.startswith(family + ":")) for p in hit}))
    return out


def speed_checks(audit: dict, pages: list[dict], check: CheckFn) -> list[dict]:
    out: list[dict] = []
    timed = [p for p in pages if isinstance(p.get("ttfb_ms"), int)]
    if timed:
        slow = [p["url"] for p in timed if p["ttfb_ms"] > TTFB_SLOW_MS]
        slow = slow if len(slow) >= max(2, len(timed) * SLOW_SHARE) else []  # one slow answer says nothing about the site
        out.append(check("warn" if slow else "pass", "technical", f"Time to first byte under {TTFB_SLOW_MS} ms",
                         (f"{len(slow)} of {len(timed)} pages took longer than {TTFB_SLOW_MS} ms before the server "
                          "started answering, measured from our server. Add caching or a CDN") if slow else
                         f"Pages usually start answering within {TTFB_SLOW_MS} ms", slow,
                         found={p["url"]: f"{p['ttfb_ms'] / 1000:.1f} seconds before the page started to arrive" for p in timed}))
    sample = audit.get("sample_requests") or {}
    if sample.get("checked") and sample.get("images_checked"):
        big = sample.get("big_images") or []
        out.append(check("warn" if big else "pass", "technical", f"Images under {BIG_IMAGE_KB} KB (sample)",
                         (f"{len(big)} of {sample['images_checked']} images checked are over {BIG_IMAGE_KB} KB (largest "
                          f"{max(b['kb'] for b in big)} KB). Compress them or serve WebP/AVIF") if big else
                         f"{sample['images_checked']} images checked, none over {BIG_IMAGE_KB} KB",
                         [b["on"] for b in big], found={b["on"]: f"{b['url']} is {b['kb']} KB" for b in big}))
    return out


def buyer_path_checks(audit: dict, check: CheckFn) -> list[dict]:
    facts = audit.get("link_facts") or {}
    if not facts.get("pricing_pages"):
        return []
    linked = facts.get("home_links_pricing")
    out = [check("pass" if linked else "warn", "on-page", "Pricing one click from home",
                 "The home page links to the pricing page" if linked else
                 "The home page does not link straight to the pricing page. Buyers and assistants look for it there "
                 "first. Add it to the menu or the first screen", facts["pricing_pages"][:1])]
    lost = facts.get("comparison_without_pricing") or []
    if lost:
        out.append(check("warn", "on-page", "Comparison pages link to pricing",
                         f"{len(lost)} comparison or alternatives pages do not link to your pricing page, so readers "
                         "who are ready to choose have no next step", lost))
    return out


def deep_checks(audit: dict, pages: list[dict], check: CheckFn, is_money: Callable[[dict], bool]) -> list[dict]:
    """All checks in this module. `pages` are the pages that were read (have word_count)."""
    return (indexing_checks(audit, pages, check) + link_checks(audit, pages, check, is_money)
            + duplicate_checks(pages, check) + hreflang_checks(pages, check)
            + schema_field_checks(pages, check) + speed_checks(audit, pages, check)
            + buyer_path_checks(audit, check))
