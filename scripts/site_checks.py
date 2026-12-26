"""The checks of a website: what was read becomes pass, warn or fail (used by site_audit.py).

Every line has to survive its owner's look at the page, so a check only speaks where the fault can hurt. site_blockers.py and
site_deep.py hold the checks on indexing, selling pages, links, copies and languages.
"""
from __future__ import annotations

import re
import urllib.parse
from collections import defaultdict

import site_blockers as sb
import site_deep as sd
import site_language
import site_pages as sp
import site_verdict as sv
from site_verdict import check

# Bots that fetch pages to ANSWER people (search and assistants). Blocking these can hide a site from AI answers.
ANSWER_BOTS = ["Googlebot", "Bingbot", "OAI-SearchBot", "ChatGPT-User", "PerplexityBot", "Perplexity-User", "Claude-SearchBot",
               "Claude-User"]
# Bots that collect training data only. Blocking these is a choice about training; it does not remove a site from answers.
TRAINING_BOTS = ["GPTBot", "ClaudeBot", "Google-Extended", "CCBot", "Applebot-Extended"]
TITLE_RANGE = (15, 110)  # only flag titles that are clearly too short or absurdly long; longer is fine if it states the topic
DESC_RANGE = (50, 200)  # letters as they look on the page; a few more or fewer than Google shows is no problem
MONEY_PAGE = re.compile(r"/(pricing|prices?|plans|vs|versus|alternatives?|compare|comparison|best(?![-_]?sell))(\b|[-_/])", re.I)
MIN_PAGES_FOR_MONEY_CHECK = 10
THIN_WORDS = 100  # near-empty only; word count is not a quality signal
LONG_CONTENT_WORDS = 600
HEAVY_HTML_KB = 300  # packed, as a visitor downloads it
MAX_DEPTH_OK = 3
SERIOUS_SHARE = 0.25  # a missing title or headline is urgent on the home page, or from this part of the pages on
SELLS_BY_PLAN = ("software", "services", "local")  # businesses whose buyers look for a price list
SELLS = (*SELLS_BY_PLAN, "shop")


def is_money_page(page: dict) -> bool:
    return bool(MONEY_PAGE.search(urllib.parse.urlsplit(page["url"]).path + "/"))


def is_key_page(page: dict) -> bool:
    """Home page or a page that sells (pricing, comparison, alternatives)."""
    return page.get("depth", 0) == 0 or is_money_page(page)


def _urls(pages: list[dict]) -> list[str]:
    return [p["url"] for p in pages]


def _serious(hit: list[dict], pages: list[dict]) -> bool:
    return any(is_key_page(p) for p in hit) or len(hit) >= len(pages) * SERIOUS_SHARE


def _access_check(signals: dict) -> dict:
    blocked = [b for b, ok in signals["ai_crawler_access"].items() if ok is False]
    answer_blocked = [b for b in blocked if b in ANSWER_BOTS]
    training_blocked = [b for b in blocked if b in TRAINING_BOTS]
    level = "fail" if {"Googlebot", "Bingbot"} & set(answer_blocked) else ("warn" if answer_blocked else "pass")
    detail = "Search and answer bots blocked: " + (", ".join(answer_blocked) or "none")
    if training_blocked:
        detail += (". Training-only bots blocked (" + ", ".join(training_blocked) + "): your choice; this does not "
                   "remove you from search or AI answers")
    return check(level, "ai-search", "Search + AI crawler access (robots.txt)", detail)


def _address_checks(s: dict) -> list[dict]:
    """How the site itself opens: secure, under one name, with a sitemap, and with an honest 'not found'."""
    out = []
    if s.get("no_https"):
        out.append(check("fail", "technical", "No secure version (https)", "The site opens only over http, so browsers call it not secure"))
    elif s["http_to_https"] is not None:
        out.append(check("pass" if s["http_to_https"] else "fail", "technical", "HTTP redirects to HTTPS", " -> ".join(s["http_redirect_chain"])))
    if s["www_consolidated"] is False:
        out.append(check("warn", "technical", "www / non-www consolidation",
                         "Alternate host serves content without redirecting to the canonical host"))
    good_sm = [x for x in s["sitemaps"] if x["status"] == 200 and (x["urls"] or x["children"])]
    unsure = [x for x in s["sitemaps"] if x["status"] in (0, 202, 401, 403, 429)]
    if good_sm or not unsure:
        out.append(check("pass" if good_sm else "fail", "technical", "XML sitemap reachable", "; ".join(
            f"{x['url']} -> {x.get('final_url')} ({x['status']}, " + (f"index of {x['children']} sitemaps" if x["index"] else f"{x['urls']} urls")
            + ")" for x in s["sitemaps"])))
    if s["soft_404"]:
        out.append(check("fail", "technical", "Soft 404", "A non-existent URL returns HTTP 200"))
    return out


def _page_answer_checks(audit: dict, dead: bool) -> list[dict]:
    """Pages that do not open. When most of the site is dead, one line says so and these would only repeat it."""
    if dead:
        return []
    errors = [p for p in audit["pages"] if sv.is_site_fault(p)]
    found = {p["url"]: sv.answer(p) for p in audit["pages"]}
    out = [check("fail" if errors else "pass", "technical", "Broken internal pages (4xx/5xx)", f"{len(errors)} found", _urls(errors), found=found)]
    unreachable = [p for p in audit["pages"] if p.get("status") == 0 and not str(p.get("error")).startswith("blocked")]
    if unreachable:
        out.append(check("fail", "technical", "Unreachable pages (network error)", f"{len(unreachable)}", _urls(unreachable), found=found))
    return out


def _noindex_check(pages: list[dict]) -> list[dict]:
    """Only pages a buyer would look for. Legal, account and listing pages are hidden on purpose."""
    hidden = [p for p in pages if p.get("noindex") and not sp.is_minor(p) and (is_key_page(p) or sb.is_buyer_page(p["url"]) or p.get("explains"))]
    if not hidden:
        return []
    return [check("warn", "technical", "noindex pages (confirm intentional)", f"{len(hidden)} pages ask search engines not to show them", _urls(hidden))]


def technical_checks(audit: dict, pages: list[dict]) -> list[dict]:
    s, below = audit["signals"], bool(audit.get("only_below"))
    big = sv.disasters(audit, pages) if pages else []
    names = {c["check"] for c in big}
    out = list(big)
    if not below:  # one maker's page on a shared website: how that website is set up is not the maker's doing
        if None in s["ai_crawler_access"].values():
            out.append(check("fail", "technical", "robots.txt reachable", "Could not fetch robots.txt (network/TLS error)"))
        out += [_access_check(s), *_address_checks(s)]
    out += _page_answer_checks(audit, sv.DEAD in names)
    chains = [p for p in audit["pages"] if p.get("redirects", 0) > 1]
    if chains:
        out.append(check("warn", "technical", "Redirect chains (>1 hop)", f"{len(chains)} pages", _urls(chains),
                         found={p["url"]: f"{p['redirects']} steps before the page opens" for p in chains}))
    heavy = [p for p in pages if p.get("html_kb", 0) > HEAVY_HTML_KB]
    if heavy:
        out.append(check("warn", "technical", f"HTML under {HEAVY_HTML_KB} KB", f"{len(heavy)} heavy pages", _urls(heavy),
                         found={p["url"]: f"{round(p['html_kb'])} KB to download" for p in heavy}))
    if sv.HIDDEN not in names and not below:
        out += _noindex_check(pages)
    return out + _head_tag_checks(pages, sv.ELSEWHERE in names)


def _head_tag_checks(pages: list[dict], away: bool) -> list[dict]:
    no_canon = [p for p in pages if not p.get("canonical")]
    out = [check("warn" if no_canon else "pass", "technical", "Canonical tag present", f"{len(no_canon)} missing", _urls(no_canon))]
    off = [p for p in pages if p.get("canonical") and sp.same_key(p["canonical"]) != sp.same_key(p["final_url"]) and not sp.is_minor(p)]
    if off and not away:
        out.append(check("warn", "technical", "Canonical points to another URL", f"{len(off)} pages (confirm duplicates are intended)", _urls(off),
                         found={p["url"]: f"Names {p['canonical']} as the main address" for p in off}))
    no_vp = [p for p in pages if not p.get("viewport")]
    if no_vp:
        out.append(check("fail", "technical", "Mobile viewport meta", f"{len(no_vp)} missing", _urls(no_vp)))
    no_lang = [p for p in pages if not p.get("lang")]
    if no_lang:
        out.append(check("warn", "technical", "<html lang> attribute", f"{len(no_lang)} missing", _urls(no_lang)))
    wrong = {p["url"]: said for p in pages if (said := p.get("wrong_lang"))}
    if wrong:
        out.append(check("warn", "technical", "Page language mark fits the text", f"{len(wrong)} pages say they are in another language than "
                         "their text", list(wrong), found=wrong))
    return out


def rendering_checks(pages: list[dict]) -> list[dict]:
    """Heuristic only (no browser runs here): flags server HTML that looks like an empty JavaScript app shell."""
    likely = [p["url"] for p in pages if p.get("empty_shell") and p["word_count"] < 80]
    possible = [p["url"] for p in pages if p["url"] not in likely and p["word_count"] < 60
                and p.get("scripts", 0) >= 5 and p.get("internal_link_count", 0) < 3]
    name = "Content present in server HTML (heuristic)"
    if not likely and not possible:
        return [check("pass", "ai-search", name, "No empty app shells detected in the server HTML")]
    home_hit = any(p.get("depth", 1) == 0 for p in pages if p["url"] in likely)
    level = "fail" if home_hit or len(likely) > len(pages) / 2 else "warn"
    return [check(level, "ai-search", name,
                  f"{len(likely)} pages look like an empty app shell and {len(possible)} serve very little text with "
                  "many scripts. This is a heuristic, not a render: confirm with curl or view-source. If true, "
                  "crawlers that do not run JavaScript (reported for GPTBot, ClaudeBot, PerplexityBot) see little: "
                  "use SSR/SSG or prerendering.", likely + possible,
                  found={p["url"]: f"{p['word_count']} words of text" for p in pages})]


def _repeated(pages: list[dict], field: str) -> list[dict]:
    """Pages that share a title or a summary with another page. Later pages of one list may."""
    groups: dict[str, list[dict]] = defaultdict(list)
    for p in pages:
        if p.get(field) and not sd.PAGINATED.search(p["url"]) and not sp.is_minor(p):
            groups[p[field]].append(p)
    kept = {u for group in groups.values() if len(group) > 1 for u in sd.one_family(_urls(group))}
    return [p for p in pages if p["url"] in kept]


def _title_checks(pages: list[dict]) -> list[dict]:
    missing = [p for p in pages if not p["title"]]
    bad = [p for p in pages if p["title"] and not TITLE_RANGE[0] <= sp.seen_length(p["title"]) <= TITLE_RANGE[1] and not sp.is_minor(p)]
    twice = _repeated(pages, "title")
    titles = {p["url"]: f"Title now: {p['title']}" for p in pages}
    return [check(("fail" if _serious(missing, pages) else "warn") if missing else "pass", "on-page", "Title tag present",
                  f"{len(missing)} missing", _urls(missing)),
            check("warn" if bad else "pass", "on-page", f"Title length {TITLE_RANGE[0]}-{TITLE_RANGE[1]} chars",
                  f"{len(bad)} clearly too short or too long (a longer title is fine if it states the topic)", _urls(bad), found=titles),
            check("warn" if twice else "pass", "on-page", "Unique title tags", f"{len(twice)} duplicated", _urls(twice), found=titles)]


def _summary_checks(pages: list[dict]) -> list[dict]:
    # Descriptions are worth writing for the home page and the pages that sell, not for every page.
    missing = [p for p in pages if not p["meta_description"] and is_key_page(p)]
    bad = [p for p in pages if p["meta_description"] and not DESC_RANGE[0] <= sp.seen_length(p["meta_description"]) <= DESC_RANGE[1]
           and not sp.is_minor(p) and not sp.is_article(p)]
    twice = _repeated(pages, "meta_description")
    now = {p["url"]: f"Summary now: {p['meta_description']}" for p in pages}
    out = [check("warn" if missing else "pass", "on-page", "Meta description present",
                 f"{len(missing)} missing on the home page or pricing / comparison pages (other pages do not need one)", _urls(missing))]
    if bad:
        out.append(check("warn", "on-page", f"Meta description {DESC_RANGE[0]}-{DESC_RANGE[1]} chars", f"{len(bad)} outside range",
                         _urls(bad), found=now))
    if twice:
        out.append(check("warn", "on-page", "Unique meta descriptions", f"{len(twice)} duplicated", _urls(twice), found=now))
    return out


def onpage_checks(pages: list[dict]) -> list[dict]:
    listed = [p for p in pages if not p.get("noindex") or p.get("depth", 1) == 0] or pages  # others show no title in search
    out = _title_checks(listed) + _summary_checks(listed)
    no_h1 = [p for p in pages if not p["h1"] and not sp.is_legal(p)]
    multi_h1 = [p for p in pages if len(p["h1"]) > 1 and not sp.is_legal(p)]
    level = "fail" if no_h1 and _serious(no_h1, pages) else "warn" if no_h1 or multi_h1 else "pass"
    out.append(check(level, "on-page", "Exactly one H1", f"{len(no_h1)} missing, {len(multi_h1)} multiple", _urls(no_h1 + multi_h1),
                     found={p["url"]: "Headlines now: " + " / ".join(p["h1"][:4]) if p["h1"] else "No main headline" for p in no_h1 + multi_h1}))
    # Length is not quality: a 400-word buyer page can win. Only near-empty pages are flagged here.
    thin = [p for p in pages if p["word_count"] < THIN_WORDS and p.get("depth", 0) > 0 and not sp.is_minor(p)]
    out.append(check("warn" if thin else "pass", "on-page", f"Near-empty pages (under {THIN_WORDS} words)",
                     f"{len(thin)} pages with almost no text; check each still answers what visitors came for", _urls(thin),
                     found={p["url"]: f"{p['word_count']} words of text" for p in thin}))
    alt = [p for p in pages if p.get("images_missing_alt")]
    out.append(check("warn" if alt else "pass", "on-page", "Image alt text",
                     f"{sum(p['images_missing_alt'] for p in pages)} images missing alt on {len(alt)} pages", _urls(alt),
                     found={p["url"]: f"{p['images_missing_alt']} of {p.get('images', 0)} pictures without a description" for p in alt}))
    no_og = [p for p in pages if not (p.get("og_title") and p.get("og_image")) and not sp.is_minor(p)]
    if no_og:
        out.append(check("warn", "on-page", "Open Graph title + image", f"{len(no_og)} pages incomplete", _urls(no_og)))
    deep = [p for p in pages if p.get("depth", 0) > MAX_DEPTH_OK and not sp.is_minor(p) and not sp.is_article(p)]
    if deep:
        out.append(check("warn", "on-page", f"Click depth over {MAX_DEPTH_OK}", f"{len(deep)} pages", _urls(deep)))
    left = {p["url"]: f"The page says: {p['leftover']}" for p in pages if p.get("leftover")}
    if left:
        out.append(check("warn", "on-page", "Words left by the website builder", f"{len(left)} pages still show a sample title or text of the "
                         "website builder", list(left), found=left))
    return out


def price_checks(pages: list[dict], kind: str | None, priced: bool) -> list[dict]:
    """Prices people can read, asked only of businesses that sell. `kind`: what the business is, '' when that is not clear, None
    when nobody looked. `priced`: a price was found when the business was read."""
    if kind is not None and kind not in SELLS:
        return []
    lists = [p["url"] for p in pages if sb.PRICING_PAGE.search(urllib.parse.urlsplit(p["url"]).path)]
    shown = priced or any(p.get("has_price") for p in pages)
    linked = any(link[0] == "prices" for p in pages for link in p.get("trust_seen") or [])
    if lists and not shown and len(pages) >= 3:
        return [_no_price(lists)]
    if lists or linked or shown and kind is not None:
        return []
    if kind == "shop":
        return [_no_price([])] if not shown and len(pages) >= 3 else []
    if len(pages) < MIN_PAGES_FOR_MONEY_CHECK or any(is_money_page(p) for p in pages):
        return []
    return [check("warn", "ai-search", "Pricing or comparison pages found",
                  "None of the pages read look like a pricing, comparison or alternatives page. Pages that state "
                  "prices and compare options are the ones assistants lean on when people ask what to buy")]


def _no_price(lists: list[str]) -> dict:
    return check("warn", "ai-search", "Prices shown as text", ("The pricing page shows no price as text" if lists else
                 "No page read shows a price as text") + ". Buyers and AI assistants quote prices they can read; if pricing is custom, say "
                 "what it starts from or how it is set", lists)


NO_SNIPPET = re.compile(r"(?<![\w-])nosnippet(?![\w-])|max-snippet\s*:\s*0+(?![\d.])", re.I)


def snippet_blocked(robots) -> bool:
    """True when a robots directive string (meta robots plus X-Robots-Tag) forbids text snippets."""
    return isinstance(robots, str) and bool(NO_SNIPPET.search(robots))


def snippet_check(pages: list[dict]) -> dict:
    """One aggregated check: pages that forbid snippets cannot be quoted in results or by Google's AI features."""
    blocked = [p["url"] for p in pages if snippet_blocked(p.get("robots"))]
    if not blocked:
        return check("pass", "ai-search", "Snippets allowed (no nosnippet / max-snippet:0)", "0 pages block snippets")
    return check("warn", "ai-search", "Snippets allowed (no nosnippet / max-snippet:0)",
                 f"{len(blocked)} pages forbid text snippets (nosnippet or max-snippet:0). Google's own documentation says "
                 "these controls also limit what its AI features can quote. Remove them from pages you want cited", blocked)


def _identity_checks(pages: list[dict]) -> list[dict]:
    """One line about the business details for machines, not two that say the same."""
    types = {t for p in pages for t in p.get("schema_types", [])}
    entity = types & {"Organization", "LocalBusiness", "Corporation", "Person", "WebSite", "ProfessionalService", "Store", "OnlineStore",
                      "NewsMediaOrganization", "EducationalOrganization", "GovernmentOrganization", "NGO", "Dentist", "Bakery", "Restaurant"}
    bare_home = [p["url"] for p in pages if not p.get("schema_types") and p.get("depth", 0) == 0]
    if bare_home:
        return [check("pass" if entity else "warn", "on-page", "JSON-LD structured data",
                      "Home page has no structured data (organisation name, logo and profile links). Other pages are fine with your site "
                      "builder's defaults; a controlled test found no AI-citation lift from adding more", [] if entity else bare_home)]
    return [check("pass", "on-page", "JSON-LD structured data", "Home page has structured data"),
            check("pass" if entity else "warn", "on-page", "Entity schema (Organization / Person / WebSite)",
                  "Found: " + (", ".join(sorted(entity)) or "none"))]


def ai_search_checks(pages: list[dict]) -> list[dict]:
    out = [snippet_check(pages), *_identity_checks(pages)]
    # llms.txt is recorded in signals but not scored: no evidence it changes citations.
    bad = [p["url"] for p in pages if p.get("schema_invalid_blocks")]
    if bad:
        out.append(check("warn", "on-page", "Valid JSON-LD", f"{len(bad)} pages with unparsable JSON-LD", bad))
    articles = [p for p in pages if sp.is_article(p) and p["word_count"] > LONG_CONTENT_WORDS]
    undated = [p["url"] for p in articles if not p.get("has_date")]
    if undated:
        out.append(check("warn", "ai-search", "Published / updated date on long content", f"{len(undated)} articles without a date", undated))
    unsigned = [p["url"] for p in articles if not p.get("has_author")]
    if unsigned:
        out.append(check("warn", "ai-search", "Author byline (E-E-A-T) on long content", f"{len(unsigned)} articles without a writer", unsigned))
    return out


def score(audit: dict) -> list[dict]:
    """Every check of the site, worst first. `audit["about"]` ({kind, priced}) is what the business reading found, if it ran."""
    pages = [p for p in audit["pages"] if "word_count" in p]
    about = audit.get("about") or {}
    checks = technical_checks(audit, pages)
    if pages:
        pages = [{**p, "wrong_lang": site_language.wrong_mark(p)} if "words_seen" in p else p for p in pages]
        checks += rendering_checks(pages) + onpage_checks(pages) + ai_search_checks(pages)
        checks += price_checks(pages, about.get("kind"), bool(about.get("priced")))
        checks += sb.buyer_page_checks(audit, pages, check, about.get("kind")) + sb.folder_checks(pages, check)
        checks += sb.blocker_checks(audit, pages, check)
        checks += sd.deep_checks(audit, pages, check, is_money_page)
    return sv.order_checks(sv.with_shares(checks, pages), money_url)


def money_url(url: str) -> bool:
    try:
        return is_money_page({"url": url})
    except ValueError:
        return False
