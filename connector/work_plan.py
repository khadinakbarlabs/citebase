"""One SEO plan per project: on-page, off-page and technical work, each with its evidence and guidelines.

Everything comes from results already saved in the project (site audit, AI answers, cited sites and search
reports). Building the plan never starts paid research."""
import asyncio
import re
from datetime import date, timedelta

import history
import drop_diagnosis
import insights
import keyword_map
import site_todos
import storage
import work_actions
import work_alerts
import work_insights
import work_research

GUIDELINES = {
    "on_page": [
        "Put the page's main search words at the start of the title, the address, the main heading and the first sentence.",
        "Write a short description for the home page and the pages that sell; other pages do not need one.",
        "Answer each tracked buyer question on a real page, with prices, limits and named sources an assistant can quote.",
        "Add a visible author and updated date to long pages, and valid structured data that matches the page.",
        "Link related pages to each other so no key page is more than three clicks from the home page.",
    ],
    "off_page": [
        "Start with the sites AI answers already cite for your competitors; they shape what assistants say.",
        "Read the actual article first and pitch only where your product genuinely fits its readers.",
        "Offer something useful: corrected facts, original data, a quote or a product to test. Never pay for links.",
        "Keep your name, description and prices identical across directories, reviews and profiles.",
    ],
    "technical": [
        "Let search engines and AI crawlers read your pages: check robots.txt, noindex tags and server errors first.",
        "Serve the main content in the HTML, not only after JavaScript runs.",
        "Use one canonical address per page, with HTTPS and no redirect chains.",
        "Keep pages light and fast on mobile, and list every important page in the XML sitemap.",
    ],
}
LABELS = {"on_page": "On-page SEO", "off_page": "Off-page SEO", "technical": "Technical SEO"}
PRIORITY = {"fail": "high", "warn": "medium"}


def _item(slug, bucket, title, why, how, *, source, observed_on=None, pages=None, url=None, priority="medium",
          next_step=None, ident=None, **same_job):
    return {"id": ident or work_insights.plan_id(slug, bucket, title, *(pages or [])), "title": title, "why": why,
            "how": how, "source": source, "observed_on": observed_on, "pages": pages or [], "evidence_url": url,
            "priority": priority, "next_step": next_step, **same_job}


def _audit_items(slug, audit):
    items = {"on_page": [], "technical": []}
    for p in audit.get("problems", []):
        bucket = "on_page" if p.get("area") in ("on-page", "ai-search", "content") else "technical"
        pages = sorted({work_insights._url(u) for u in p.get("example_urls") or []} - {""})
        check = p.get("check") or "Site finding"
        where = "Fix it on the pages listed here" if pages else "Fix it"
        items[bucket].append({**_item(
            slug, bucket, site_todos.title(check),
            site_todos.reason(check) or p.get("detail") or "Found in the latest site audit.",
            site_todos.advice(check, p.get("how_to_fix")) or f"{where}, then run the site audit again to confirm.",
            source="Site audit", observed_on=audit.get("date"), pages=pages, url=pages[0] if pages else None,
            priority=PRIORITY.get(p.get("level"), "low"), next_step="action_save", ident=site_todos.finding_id(check)),
            "check": check})
    return items


def _answer_items(slug, data, label):
    on_page, off_page = [], []
    gap = insights.citation_gap(data["runs"], data["panel"], data["meta"].get("brand"), label) or {}
    sites = [s for s in gap.get("sites", []) if re.fullmatch(r"(?:[a-z0-9-]+\.)+[a-z0-9-]{2,63}", s["site"])]
    proofs = work_insights._finding_proofs(data, label, {s["site"] for s in sites})
    for site in sites:
        url, observed = proofs["off_page", site["site"]]
        count = site["answers_for_rivals_without_you"]
        off_page.append(_item(
            slug, "off_page", work_insights.job_title("off_page", site["site"]),
            f"AI answers cited this site {count} time{'s' if count != 1 else ''} for competitors but not for you.",
            "Open the cited article, confirm it fits your product, find the author or editor, then review a short pitch.",
            source="Cited domains", observed_on=observed, url=url, priority="high" if count >= 3 else "medium",
            next_step="citation_contact", site=site["site"],
            finding_id=work_insights._id(slug, "off_page", "Review coverage on " + site["site"], None, None)))
    for q in insights.question_breakdown(data["runs"], data["panel"], label):
        judged = q["answers"] - q["unjudged"]
        if q["type"] in insights.BUYING and judged and not q["recommended"]:
            url, observed = proofs["answers", q["prompt_id"]]
            on_page.append(_item(
                slug, "on_page", work_insights.job_title("answers", q["question"]),
                f"No AI tool recommended you in {judged} saved answer{'s' if judged != 1 else ''}.",
                "Point one page at this question. State who it is for, prices and limits, with sources an AI tool can quote.",
                source="AI answers", observed_on=observed, url=url, priority="medium", next_step="action_save",
                prompt_id=q["prompt_id"], ident=work_insights.same_job(slug, "answers", q["question"])["plan_id"], finding_id=work_insights._id(slug, "answers", "Review a buyer question", None, q["question"])))
    return on_page, off_page


def _buying(term):
    return keyword_map._buying_like(term)


REFRESH_MIN_CLICKS = 20
REFRESH_LOSS = 0.3
THIN_REASONS = ("crawled - currently not indexed", "discovered - currently not indexed")


def content_queue(gsc, index):
    """Pages to refresh (lost 30%+ of clicks) and pages to improve, merge or remove (Google will not index them)."""
    prev = (gsc or {}).get("previous") or {}
    refresh = [p for p in drop_diagnosis._losers((gsc or {}).get("pages"), prev.get("pages"), "page")
               if p["clicks_before"] >= REFRESH_MIN_CLICKS and p["lost"] >= REFRESH_LOSS * p["clicks_before"]]
    prune = [r for r in (index or {}).get("not_indexed", []) if str(r.get("reason") or "").lower() in THIN_REASONS]
    return {"refresh": refresh, "prune": prune}


def build(slug, data, demand, gsc=None, index=None, rollout=None):
    plan = {bucket: [] for bucket in LABELS}
    audit = data["audits"][-1] if data["audits"] else None
    if audit:
        for bucket, rows in _audit_items(slug, audit).items():
            plan[bucket].extend(rows)
    rounds = work_insights._rounds(data)
    if rounds:
        on_page, off_page = _answer_items(slug, data, rounds[-1][0])
        plan["on_page"].extend(on_page)
        plan["off_page"].extend(off_page)
    for gap in (demand or {}).get("gaps", [])[:10]:
        plan["on_page"].append(_item(
            slug, "on_page", work_insights.job_title("search", gap["query"]),
            f"Shown {int(gap['impressions']):,} times in Google, with few clicks.",
            ("Add these exact words to the opening lines or a heading of the page that ranks for it, or build a "
             "page for it if that page is about something else. Change the title, the main heading and the first lines together, "
             "never the title alone."),
            source="Search Console", observed_on=demand.get("date"), priority="medium", next_step="action_save",
            finding_id=work_insights._id(slug, "search", "Review a low-click search", None, gap["query"])))
    brand = data["meta"].get("brand") or {}
    site = brand.get("site") or brand.get("domain") or ""
    kmap = keyword_map.build((gsc or {}).get("page_queries") or [], data["panel"], set(insights.BUYING),
                             keyword_map.brand_terms(brand.get("name"), site))
    for row in [r for r in kmap["rows"] if r["competing_pages"]][:10]:
        plan["on_page"].append(_item(
            slug, "on_page", "Pick one page for “" + row["term"] + "”",
            f"Google shows {1 + len(row['competing_pages'])} of your pages for this search, so they compete.",
            "Keep the page that gets the clicks. Merge the other into it, or point its wording and links at a "
            "different search.", source="Search Console", observed_on=(gsc or {}).get("end_date"),
            pages=[row["page"], *row["competing_pages"]], url=row["page"], priority="medium",
            next_step="action_save"))
    for row in kmap["to_build"][:10]:
        plan["on_page"].append(_item(
            slug, "on_page", "Build a page for “" + row["term"] + "”", row["why"],
            "One page for this search, with the words at the start of the title, address, main heading and first sentence, "
            "and the facts a buyer needs (who it is for, price, limits).",
            source="Tracked questions", priority="high" if _buying(row["term"]) else "medium",
            next_step="action_save"))
    queue = content_queue(gsc, index)
    for p in queue["refresh"]:
        plan["on_page"].append(_item(
            slug, "on_page", "Refresh " + p["page"],
            (f"Had {p['clicks_before']} clicks in the 28 days before; it is no longer among the pages in the latest report."
             if p["left_report"] else
             f"Clicks fell from {p['clicks_before']} to {p['clicks_now']} against the 28 days before."),
            (f"Wait: {rollout} is still rolling out. Change this page only after it ends and two weeks pass, then "
             "check it still lost clicks. " if rollout else "") +
            "Make a real change: new facts, a clearer answer to the search, an own example. Changing only the date "
            "is not a refresh.",
            source="Search Console", observed_on=(gsc or {}).get("end_date"), pages=[p["page"]], url=p["page"],
            priority="low" if rollout else "medium", next_step="action_save"))
    for r in queue["prune"]:
        plan["on_page"].append(_item(
            slug, "on_page", "Improve, merge or remove " + r["url"],
            f"Google crawled it but will not index it ({r['reason']}).",
            (f"Wait until {rollout} ends before merging or removing pages. " if rollout else "") +
            "Add what only you can say, or merge it into a stronger page and redirect, or remove it. Do not ask "
            "Google to index it again unchanged.", source="Search Console URL Inspection",
            observed_on=(index or {}).get("observed_at"), pages=[r["url"]], url=r["url"], priority="low",
            next_step="action_save"))
    order = {"high": 0, "medium": 1, "low": 2}
    sections = []
    for bucket, label in LABELS.items():
        rows = sorted(plan[bucket], key=lambda r: order[r["priority"]])
        missing = ("Run the site audit to find these." if bucket != "off_page" and not audit else
                   "Run an AI check to see which sites answers cite." if bucket == "off_page" and not rounds else "")
        sections.append({"area": bucket, "label": label, "items": rows[:25], "total": len(rows),
                         "guidelines": GUIDELINES[bucket], "missing_evidence": missing})
    return {"sections": sections, "keyword_map": kmap, "content_queue": queue,
            "sources": {"audit_date": audit.get("date") if audit else None, "ai_round": rounds[-1][0] if rounds else None,
                        "search_report": (demand or {}).get("date"),
                        "search_console": (gsc or {}).get("end_date")},
            "note": "Built from saved results only. Approve an item to turn it into a tracked action."}


async def execute(project, operation, data):
    if operation != "seo_plan":
        raise ValueError("Unknown SEO plan operation.")
    work_actions.valid_keys(data, ())
    slug = storage.clean_slug(project)
    be = await storage.get_backend()
    project_data = await history.load_project(slug)
    demand = await history.latest_signal(be, slug, "search")
    brand = project_data["meta"].get("brand") or {}
    site = brand.get("site") or brand.get("domain")
    gsc = await work_research.first_party_signal(be, slug, site, "gsc") if site else None
    index = await work_alerts.index_record(be, slug, site)
    rollout = None
    if gsc:
        updates = await asyncio.to_thread(drop_diagnosis.google_updates)
        today = date.today()
        rolling = [u for u in drop_diagnosis._updates_in(updates, today - timedelta(days=30), today)
                   if u["rolling_out"] is True]
        rollout = rolling[0]["name"] if rolling else None
    return {"project": slug, **build(slug, project_data, demand, gsc, index, rollout)}
