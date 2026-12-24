"""Fills site/glossary.html, the one page that says what checks cost, from the price list the service quotes from.

The dashboard shows no prices (owner's decision, 24 December 2026), so this page has to hold every job that has one: a test
fails when a job in connector/prices.json has no plain name here. Prices are the most a job can cost: fees that come only
sometimes are in them, because the terms of service send people here.
"""
from __future__ import annotations

import datetime as dt
import math
import sys
from html import escape
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "connector"))
import tools  # noqa: E402

PRICES = tools.PRICES

# Heading -> job in prices.json -> (what it does, what one unit is).
GROUPS: list[tuple[str, dict[str, tuple[str, str]]]] = [
    ("AI answers", {
        "ai_brand_check": ("Ask an AI tool one of your questions", "answer"),
        "ai_overview": ("Read Google’s AI Overview", "search"),
        "ai_mode": ("Read Google’s AI Mode", "search"),
        "ai_citation_scan": ("See which sources Perplexity uses", "question"),
        "ai_page_citation": ("See if AI uses your page as a source", "question and AI tool")}),
    ("Your website", {
        "site_audit": ("Deep website audit", "website"),
        "crawl_page": ("Read a page in a real browser", "page"),
        "page_speed": ("Measure page speed", "page"),
        "broken_links": ("Find broken links", "link"),
        "tech_stack": ("See what a website is built with", "website")}),
    ("Google, Bing and maps", {
        "serp_page": ("Read a Google results page", "page"),
        "bing_rank": ("Find your place on Bing", "search"),
        "news_article": ("Find news articles", "article"),
        "google_trend": ("See if a topic is growing", "topic"),
        "traffic_rank": ("Estimate a website’s traffic", "website"),
        "local_rank": ("Find your place on the map", "search"),
        "local_pack": ("Read the map results", "search")}),
    ("Keywords and content", {
        "keyword_ideas": ("Keyword ideas", "keyword"),
        "keyword_volume": ("How often a keyword is searched", "keyword"),
        "domain_ranked_keywords": ("Keywords a website is found for", "keyword"),
        "search_suggestion": ("Google’s own suggestions", "lookup"),
        "longtail_keyword": ("Longer search ideas", "keyword"),
        "keyword_difficulty": ("How hard keywords are", "list of keywords"),
        "keyword_metrics": ("Keyword numbers", "keyword"),
        "content_brief": ("Outline for a new page", "outline")}),
    ("Links and outreach", {
        "backlinks": ("Links to a website", "link"),
        "backlink_prospects": ("Websites that could link to you", "website"),
        "site_contacts": ("Contact details on a website", "website"),
        "website_contact": ("Contact details, many websites at once", "website"),
        "work_email": ("Find a work email", "person"),
        "email_verify": ("Check that an email works", "email"),
        "linkedin_people": ("Find people on LinkedIn", "person"),
        "agency_listing": ("Agencies in a directory", "company"),
        "newsletter_post": ("Newsletter posts", "post")}),
    ("Communities, video and reviews", {
        "reddit_result": ("Reddit posts and comments", "result"),
        "reddit_search": ("Search Reddit", "result"),
        "forum_search": ("Search forums", "results page"),
        "quora_question": ("Quora questions and answers", "result"),
        "youtube_result": ("Search YouTube", "video"),
        "youtube_trending": ("Popular YouTube videos on a topic", "video"),
        "youtube_transcript": ("Text of a YouTube video", "video"),
        "youtube_channel_stats": ("YouTube channel numbers", "channel"),
        "youtube_comment": ("YouTube comments", "comment"),
        "creator_report": ("Report about a creator", "creator"),
        "review_site": ("Reviews on software review sites", "review"),
        "trustpilot_review": ("Trustpilot reviews", "review")}),
]

NEVER_ASKED_FOR = {"profile-enriched"}  # an extra that Citebase never turns on
SELDOM = {"article-full-text": "more with the full text", "serpapi-fallback-query": "more for a search that needs a second source"}


def _up(value: float, places: int) -> float:
    """Rounded up, so a price on the page is never lower than the real one."""
    return math.ceil(value * 10 ** places - 1e-6) / 10 ** places


def amount(usd: float) -> str:
    """'$28.24', '12.6 cents', '0.65 cents'. A price below a cent keeps two digits that say something."""
    cents = usd * 100
    if cents >= 100:
        return f"${_up(usd, 2):,.2f}"
    shown = _up(cents, 1 if cents >= 1 else 2)
    return f"{shown:g} cent{'' if shown == 1 else 's'}"


def start_fee() -> float:
    """The most that Apify's ordinary fee for starting a job comes to. One sentence above the price list covers it."""
    return PRICES["start_fee_usd"] * max(spec["start_events"] for spec in PRICES["jobs"].values())


def at_most(job: str, today: dt.date) -> tuple[float, float]:
    """The most one unit costs and the most one run adds, in dollars, without the ordinary start fee and the running cost."""
    spec = tools.job_pricing(job, today)
    each, run = spec.get("per_unit_worst", spec["per_unit"]), spec["per_request"]
    if "start_fee_usd" in spec:
        run += spec["start_fee_usd"] * spec["start_events"]
    for event in (*spec.get("extra_events", []), *spec.get("optional_events", [])):
        price = event["price_usd"] * event.get("count", 1)
        each, run = (each + price, run) if event["basis"] == "per_unit" else (each, run + price)
    return each, run


def most_for(quote: dict) -> float:
    """What all runs of a quote may cost together: every run has a limit of its own, and Apify stops it there."""
    return sum(run["max_cost_per_run_usd"] * run["runs"] for run in quote["run_caps"])


def row(job: str, today: dt.date) -> str:
    """One line of the price list, with the price in force today."""
    name, unit = next(jobs[job] for _, jobs in GROUPS if job in jobs)
    spec = tools.job_pricing(job, today)
    each, run = at_most(job, today)
    price = amount(each)
    more = [f"plus {amount(run)} each time it runs"] if run else []
    more += [f"{amount(event['price_usd'])} {SELDOM[event['event']]}" for event in spec.get("other_events", [])
             if event["event"] not in NEVER_ASKED_FOR]
    more += ["plus Apify’s running cost"] if spec["usage_paid_by_caller"] else []
    note = f"<small>{', '.join(more)}</small>" if more else ""
    return f"<tr><th scope=\"row\">{escape(name)}</th><td>{escape(unit)}</td><td>{price}{note}</td></tr>"


def price_list(today: dt.date) -> str:
    return "\n".join(
        f"<table><caption>{escape(title)}</caption><thead><tr><th scope=\"col\">Check</th><th scope=\"col\">For each</th>"
        f"<th scope=\"col\">Costs at most</th></tr></thead><tbody>\n" + "\n".join(row(job, today) for job in jobs)
        + "\n</tbody></table>" for title, jobs in GROUPS)


def fill(source: str, today: dt.date) -> str:
    """The page with today's prices in it."""
    pilot, full = (tools.quote_cost(pack=name, today=today) for name in ("ai_check_pilot", "ai_check"))
    reading = PRICES["inside"]["website_ai_reading"]
    whole = lambda usd: amount(math.ceil(usd * 100 - 1e-6) / 100)  # noqa: E731  ("up to 1 cent", not "0.51 cents")
    read_on = dt.date.fromisoformat(PRICES["read_on"])
    values = {"READ_ON": f"{read_on.day} {read_on:%B %Y}", "PRICE_LIST": price_list(today),
              "ANSWER": amount(at_most("ai_brand_check", today)[0]),
              "OVERVIEW": amount(at_most("ai_overview", today)[0]), "START": amount(start_fee()),
              "PILOT": amount(pilot["total_usd"]), "PILOT_MOST": amount(most_for(pilot)),
              "FULL": amount(full["total_usd"]), "FULL_MOST": amount(most_for(full)),
              "READING": whole(reading["per_unit"] + reading["start_fee_usd"]),
              "READING_FREE": whole(reading["free_plan"]["per_unit"] + reading["free_plan"]["start_fee_usd"])}
    for name, value in values.items():
        source = source.replace(f"__{name}__", value)
    return source
