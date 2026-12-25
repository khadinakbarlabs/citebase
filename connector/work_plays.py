"""Stage 1 link plays and contact finding through the owner's own Actors.

plays_plan lists the paid jobs to run (each with its spending limit). The user's assistant runs them on the
user's own Apify account. plays_import then reads one finished run: it must belong to the signed-in account,
use one of the listed Actors and stay inside this project's scope (brand, rivals, source pages, saved
contacts). Only then are its rows kept: new target pages, credited contacts and email checks.
"""
from __future__ import annotations

import datetime as dt
import re

import history
import storage
import tools
import work_actions
import work_offpage as offpage
import work_outreach as outreach
import work_people
import work_research
from work_focus import source_url

SERP = "khadinakbar/scrape-google-serp"
PROSPECTS = "khadinakbar/backlink-opportunity-finder"
BACKLINKS = "khadinakbar/website-backlink-checker"
BROKEN = "khadinakbar/broken-link-checker"
SITE = "khadinakbar/contact-details-scraper"
WORK = "khadinakbar/linkedin-email-finder"
CHECK = "khadinakbar/email-address-validator"
PEOPLE = work_people.PEOPLE  # decision makers on LinkedIn (people_plan)
ACTORS = (SERP, PROSPECTS, BACKLINKS, BROKEN, SITE, WORK, CHECK, PEOPLE)
OPPORTUNITY = {
    "resource_page": ("resource", "email", "Suggest your most useful guide for their resource list."),
    "guest_post": ("guest_post", "email", "Pitch one guest-post idea that fits their readers; follow their guidelines."),
    "listicle": ("listicle", "email", offpage.ACTIONS["listicle"][1]),
    "directory": ("directory", "hand", offpage.ACTIONS["directory"][1]),
    "podcast": ("podcast", "email", "Pitch yourself as a guest with one specific story their listeners would want."),
    "expert_roundup": ("roundup", "email", "Offer a short expert answer for their next roundup."),
}
LIMITS = {"rows": 600, "contacts": 400, "checks": 600, "runs": 200}
REPEAT_DAYS = 30  # a job already run and imported with the same input is not listed again for this long
DONE_LIMIT = 100
PLAN_LIMITS = {"terms": 3, "rivals": 3, "broken_pages": 3, "domains": 10, "people": 10, "emails": 50}
BROKEN_LINKS_PER_PAGE = 100
PERSON = re.compile(r"[^\W\d_][\w.'-]*(?:\s+[^\W\d_][\w.'-]*){1,3}")


def market(view):
    m = view["market"]
    return m["country"], m["language"]


def add_job(jobs, job, units, inputs, purpose):
    caps = tools.quote_cost([{"job": job, "units": units, "requests": 1}])["run_caps"]
    if not caps:  # the job is priced for a later date and cannot run yet
        return
    cap = caps[0]
    jobs.append({"actor": cap["actor"], "input": inputs, "maxTotalChargeUsd": cap["max_cost_per_run_usd"],
                 "purpose": purpose, "platform_usage_separate": tools.job_pricing(job, dt.date.today())["usage_paid_by_caller"]})


def link_jobs(view, sources, jobs):
    brand = view.get("brand") or {}
    domain, name = offpage.brand_site(view), brand.get("name")
    country, language = market(view)
    rivals = list(view.get("rival_domains") or {})[:PLAN_LIMITS["rivals"]]
    if name and domain:
        add_job(jobs, "serp_page", 1, {"queries": [f'"{name}" -site:{domain}'], "maxResultsPages": 1,
                                       "countryCode": country.upper(), "languageCode": language},
                "Find pages that name your brand without linking to you")
    terms = [t for t in view.get("terms", []) if len(t) <= 100][:PLAN_LIMITS["terms"]]
    if terms and domain:
        add_job(jobs, "backlink_prospects", 25 * len(terms), {
            "keywords": terms, "targetDomain": domain, "opportunityTypes": list(OPPORTUNITY),
            "excludeDomains": rivals, "countryCode": country.upper(), "languageCode": language,
            "maxResultsPerKeyword": 25}, "Find resource pages, guest posts, lists, directories, podcasts and roundups")
    if rivals:
        add_job(jobs, "backlinks", 50, {"targets": rivals, "mode": "backlinks", "maxResults": 50, "excludeLost": True,
                                        "excludeInternalBacklinks": True}, "Find pages that link to your competitors")
    pages = [s["url"] for s in sources if s["type"] in ("listicle", "article", "comparison") and s["priority"] != "low"]
    for url in pages[:PLAN_LIMITS["broken_pages"]]:
        add_job(jobs, "broken_links", BROKEN_LINKS_PER_PAGE, {
            "mode": "crawl", "startUrl": url, "maxPages": 1, "maxLinksToCheck": BROKEN_LINKS_PER_PAGE,
            "checkExternalLinks": True, "checkAssets": False, "onlyReportBroken": True},
            f"Find broken links on {offpage.host_of(url)} you could offer to replace")


def leads_from(people, sources):
    allowed = {s["domain"] for s in sources}
    leads = []
    for p in people or []:
        if not isinstance(p, dict) or not PERSON.fullmatch(str(p.get("name", "")).strip()):
            raise ValueError("Give each person as {name: 'Jane Doe', domain: 'site.com'} using an author you found.")
        domain = str(p.get("domain", "")).lower().removeprefix("www.")
        if domain not in allowed:
            raise ValueError(f"{domain or 'That site'} is not one of this project's source pages.")
        leads.append({"fullName": p["name"].strip(), "companyDomain": domain})
    return leads[:PLAN_LIMITS["people"]]


def contact_jobs(sources, prospects, plays, people, jobs):
    known = {c["domain"] for c in plays.get("contacts", [])}
    domains = list(dict.fromkeys(s["domain"] for s in sources if s["channel"] == "email" and not s["prospects"]
                                 and s["priority"] != "low" and s["domain"] not in known))[:PLAN_LIMITS["domains"]]
    if domains:
        add_job(jobs, "site_contacts", len(domains), {"startUrls": [{"url": "https://" + d} for d in domains],
                                                      "maxPagesPerDomain": 6, "maxDepth": 1, "maxResults": len(domains)},
                "Read published contact emails on the sites you want to reach")
    leads = leads_from(people, sources)
    if leads:
        add_job(jobs, "work_email", len(leads), {"directLeads": leads, "maxResults": len(leads), "includeUnverified": False},
                "Find and confirm the work email of the authors you named")
    checks = plays.get("checks", {})
    emails = [p["email"] for p in prospects if p["email"] not in checks and not p["suppressed"]][:PLAN_LIMITS["emails"]]
    if emails:
        add_job(jobs, "email_verify", len(emails), {"emails": emails}, "Check saved addresses before sending")


PLAN_KEYS = {
    SERP: {"queries", "maxResultsPages", "countryCode", "languageCode"},
    PROSPECTS: {"keywords", "targetDomain", "opportunityTypes", "excludeDomains", "countryCode", "languageCode",
                "maxResultsPerKeyword"},
    BACKLINKS: {"targets", "mode", "maxResults", "excludeLost", "excludeInternalBacklinks"},
    BROKEN: {"mode", "startUrl", "maxPages", "maxLinksToCheck", "checkExternalLinks", "checkAssets", "onlyReportBroken"},
    SITE: {"startUrls", "maxPagesPerDomain", "maxDepth", "maxResults"},
    WORK: {"directLeads", "maxResults", "includeUnverified"},
    CHECK: {"emails"},
    PEOPLE: work_people.PLAN_KEYS,
}


def in_scope(actor, actual, view, sources, plays, prospects):
    """True when a run's input stays inside this project's scope. Fields Citebase did not plan may only be
    harmless defaults that Apify stored with the input (switches and option words, no lists or addresses)."""
    if not isinstance(actual, dict) or not all(
            work_research.harmless(v, k) for k, v in actual.items() if k not in PLAN_KEYS[actor]):
        return False
    domain, name = offpage.brand_site(view), (view.get("brand") or {}).get("name")
    hosts = {s["domain"] for s in sources}
    if actor == SERP:
        return bool(name and domain) and actual.get("queries") == [f'"{name}" -site:{domain}']
    if actor == PROSPECTS:
        return actual.get("targetDomain") == domain and set(actual.get("keywords") or ["?"]) <= set(view.get("terms", []))
    if actor == BACKLINKS:
        return actual.get("mode") == "backlinks" and set(actual.get("targets") or ["?"]) <= set(view.get("rival_domains") or {})
    if actor == BROKEN:
        return actual.get("mode") == "crawl" and actual.get("maxPages") == 1 and actual.get("startUrl") in {s["url"] for s in sources}
    if actor == SITE:
        urls = [u.get("url") if isinstance(u, dict) else u for u in actual.get("startUrls") or ["?"]]
        return all(isinstance(u, str) and offpage.host_of(u) in hosts for u in urls)
    if actor == WORK:
        leads = actual.get("directLeads") or []
        return bool(leads) and not actual.get("linkedinUrls") and all(
            isinstance(x, dict) and str(x.get("companyDomain", "")).lower() in hosts for x in leads)
    saved = {p["email"] for p in prospects} | {c["email"] for c in plays.get("contacts", [])}
    return set(actual.get("emails") or ["?"]) <= saved


def clean_url(value):
    url = source_url(value) if isinstance(value, str) else ""
    return url[:1500] if url else ""


def play_row(url, play, kind, channel, action, detail):
    return {"url": url, "play": play, "type": kind, "channel": channel, "action": action, "detail": detail[:300]}


def page_rows(actor, items, skip):
    rows = []
    for item in items:
        if actor == SERP:
            for hit in item.get("organic_results", [])[:10]:
                url = clean_url(hit.get("url"))
                if url and not offpage.on_domain(offpage.host_of(url), skip):
                    rows.append(play_row(url, "unlinked_mention", offpage.page_type(url), "email",
                                         "This page names your brand. If it has no link to you, ask the author to add one.",
                                         str(hit.get("title") or "")))
        elif actor == PROSPECTS:
            url, kind = clean_url(item.get("url")), OPPORTUNITY.get(item.get("opportunityType"))
            if url and kind and not offpage.on_domain(offpage.host_of(url), skip):
                rows.append(play_row(url, item["opportunityType"], *kind, str(item.get("title") or "")))
        elif actor == BACKLINKS:
            url, target = clean_url(item.get("sourceUrl")), str(item.get("target") or "")
            if url and target and not offpage.on_domain(offpage.host_of(url), skip):
                rows.append(play_row(url, "competitor_backlink", offpage.page_type(url), "email",
                                     f"This page links to {target}. Ask to be included too, with one reason it helps their readers.",
                                     str(item.get("anchorText") or "")))
        elif actor == BROKEN:
            page, broken = clean_url(item.get("sourceUrl")), str(item.get("url") or "")[:300]
            if page and item.get("isBroken") is not False and broken:
                rows.append(play_row(page, "broken_link", offpage.page_type(page), "email",
                                     f"A link on this page is broken ({item.get('status') or 'error'}). Tell the author; "
                                     "suggest your page as the replacement only if it truly fits.", broken))
    return rows


def site_contacts(item):
    host = str(item.get("domain") or "").lower().removeprefix("www.")
    page = clean_url(item.get("source_url")) or ("https://" + host if host else "")
    found = []
    for address in (item.get("emails") or [])[:10]:
        try:
            address = outreach.email(address)
        except ValueError:
            continue
        mail_host = address.rsplit("@", 1)[1]
        if host and (mail_host == host or mail_host.endswith("." + host)):  # the site's own addresses only
            found.append({"domain": host, "email": address, "sourceUrl": page, "kind": "site", "quality": "published"})
    return found


def contact_rows(actor, items):
    """Only addresses the source returned. Never a guess: work emails must be confirmed mailboxes."""
    contacts, checks = [], {}
    for item in items:
        if actor == SITE:
            contacts.extend(site_contacts(item))
        elif actor == WORK and item.get("email") and item.get("emailQuality") == "confirmed":
            host = str(item.get("companyDomain") or "").lower().removeprefix("www.")
            try:
                address = outreach.email(item["email"])
            except ValueError:
                continue
            mail_host = address.rsplit("@", 1)[1]
            if host and (mail_host == host or mail_host.endswith("." + host)):  # the person's mailbox at that site only
                contacts.append({"domain": host, "email": address, "name": str(item.get("name") or "")[:160],
                                 "sourceUrl": "https://" + host, "kind": "work_email", "quality": "confirmed"})
        elif actor == CHECK:
            address = item.get("normalizedEmail") or item.get("email")
            if isinstance(address, str) and item.get("status") in ("valid", "invalid", "risky", "unknown"):
                checks[address.lower()] = {"status": item["status"], "score": item.get("score")}
    return contacts, checks


async def verified_items(be, run_id, actors, plan_name="plays_plan"):
    """Read a finished run of one of our Actors that belongs to the signed-in account."""
    if not isinstance(run_id, str) or not re.fullmatch(r"[A-Za-z0-9]{17}", run_id) or not hasattr(be, "selection"):
        raise ValueError("Choose a completed run owned by this account.")
    client, owner = be.selection.caller, be.selection.owner
    run = await client.run(run_id).get()
    if not run or run.id != run_id or run.user_id != owner or run.status != "SUCCEEDED":
        raise ValueError("Choose a successful run from your own account.")
    actor = None
    for name in actors:
        found = await client.actor(name.replace("/", "~")).get()
        if found and found.id == run.act_id:
            actor = name
            break
    if not actor:
        raise ValueError(f"This run is not one of the jobs {plan_name} lists.")
    record = await client.key_value_store(run.default_key_value_store_id).get_record("INPUT")
    data = client.dataset(run.default_dataset_id)
    info = await data.get()
    if (not info or info.user_id != owner or info.id != run.default_dataset_id
            or getattr(info, "act_run_id", run_id) not in (None, run_id)):
        raise ValueError("The run's results do not match the run.")
    items = (await data.list_items(limit=500)).items
    return actor, (record or {}).get("value") or {}, items, run.finished_at.date().isoformat()


def done_entry(actor, actual, day):
    """The planned fields of an imported run's input, kept so plays_plan does not list the same job again."""
    return {"actor": actor, "input": {k: actual[k] for k in sorted(PLAN_KEYS[actor]) if k in actual}, "day": day}


def recent_done(plays, today=None):
    cutoff = ((today or dt.date.today()) - dt.timedelta(days=REPEAT_DAYS)).isoformat()
    return [d for d in plays.get("done", []) if isinstance(d, dict) and str(d.get("day", "")) >= cutoff]


def already_run(job, done):
    planned = job["input"]
    return bool(planned) and any(d.get("actor") == job["actor"] and isinstance(d.get("input"), dict)
               and all(k in d["input"] and d["input"][k] == v for k, v in planned.items()) for d in done)


def merged(current, rows, contacts, checks, run_id, day, done=None, people=()):
    out = {k: list(current.get(k, [])) for k in ("rows", "contacts", "runs")}
    out["people"] = work_people.merge_people(current, people, run_id, day)
    out["checks"] = dict(current.get("checks", {}))
    seen = {(r["url"], r["play"]) for r in out["rows"]}
    for r in rows:
        if (r["url"], r["play"]) not in seen:
            seen.add((r["url"], r["play"]))
            out["rows"].append({**r, "run_id": run_id, "observed_at": day})
    have = {(c["email"], c["domain"]) for c in out["contacts"]}
    out["contacts"].extend({**c, "run_id": run_id, "observed_at": day} for c in contacts if (c["email"], c["domain"]) not in have)
    out["checks"].update({e: {**v, "run_id": run_id, "date": day} for e, v in checks.items()})
    out["runs"] = [*out["runs"], run_id][-LIMITS["runs"]:]  # only recent run ids are kept for the repeat check
    out["done"] = [*recent_done(current), *([done] if done else [])][-DONE_LIMIT:]
    for k, cap in LIMITS.items():
        if len(out[k]) > cap:
            raise ValueError("This project's link-play storage is full. Act on the current list first.")
    return out


async def load(store, base):
    return await store.read(base + ".plays") or {}


async def execute(project, operation, data):
    slug = storage.clean_slug(project)
    be = await storage.get_backend()
    if await be.get(storage.key(slug, "meta")) is None:
        raise ValueError("Choose an existing project.")
    if not isinstance(data, dict):
        raise ValueError("Provide the operation fields as an object.")
    base = work_actions.prefix(be, slug)
    store = await outreach.Records.open(be, operation, data)
    view = await offpage.research_view(slug)  # takes the project lock itself, so read it first
    prospects = await outreach.rows_for(store, base)
    plays = await load(store, base)
    sources, _ = offpage.build_sources(view, prospects, offpage.brand_site(view), list(view.get("rival_domains") or {}),
                                       plays.get("rows"))
    if operation == "plays_plan":
        work_actions.valid_keys(data, ("people",))
        jobs = []
        link_jobs(view, sources, jobs)
        contact_jobs(sources, prospects, plays, data.get("people"), jobs)
        done = recent_done(plays)
        fresh = [job for job in jobs if not already_run(job, done)]
        skipped, jobs = len(jobs) - len(fresh), fresh
        return {"jobs": jobs, "skipped_recent": skipped, "next": (
            "Tell the user these are paid checks on their own Apify account and wait for a yes. Run each job once with "
            "call-actor using its input and maxTotalChargeUsd, then send each finished run to plays_import with run_id."
            if jobs else
            f"Nothing new to run: these checks already ran with the same input in the last {REPEAT_DAYS} days. "
            "Work through sources_list and outreach_queue instead." if skipped else
            "Nothing to run yet. Run research first, or name authors in people to find their emails.")}
    if operation != "plays_import":
        raise ValueError("Select a supported link-play operation.")
    work_actions.valid_keys(data, ("run_id", "expected_revision"))
    if data.get("run_id") in plays.get("runs", []):
        return {"imported": 0, "already": True, "next": "This run was already imported."}
    actor, actual, items, day = await verified_items(be, data.get("run_id"), ACTORS)
    people = []
    if actor == PEOPLE:
        site = work_people.scope(actual, sources, offpage.brand_site(view), slug)
        if not site:
            raise ValueError("This run's input is outside this project's plan. Start it from people_plan.")
        people = work_people.people_rows(items, site, actual["currentCompany"])
    elif not in_scope(actor, actual, view, sources, plays, prospects):
        raise ValueError("This run's input is outside this project's plan (brand, rivals, source pages or saved contacts).")
    skip = [offpage.brand_site(view), *(view.get("rival_domains") or {})]
    rows = page_rows(actor, items, skip)
    contacts, checks = contact_rows(actor, items)
    async with history.saving(be, slug):
        current = await load(store, base)
        if data["run_id"] in current.get("runs", []):
            return {"imported": 0, "already": True, "next": "This run was already imported."}
        updated = merged(current, rows, contacts, checks, data["run_id"], day, done_entry(actor, actual, day), people)
        await store.write(base + ".plays", {"expected_revision": current.get("revision", 0)}, current or None, updated)
    if actor == PEOPLE:
        return {"imported": len(people), "people": len(people), "rows": 0, "contacts": 0, "checks": 0,
                "found_in_run": len(items), "next": "Read people_list for the decision makers and their messages."
                if people else "No public profile at this company had a fitting role. Try another site."}
    return {"imported": len(rows) + len(contacts) + len(checks), "rows": len(rows), "contacts": len(contacts),
            "checks": len(checks), "next": "Read sources_list and outreach_queue for the new targets and contacts."}
