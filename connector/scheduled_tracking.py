"""Weekly Google and Bing positions, backlinks and a monthly rival snapshot, started only from a confirmed Apify schedule.

The jobs are frozen into the approved schedule plan at preview time (terms, domain, rivals, market, caps), so a
scheduled run can only start exactly what the user confirmed. Results are kept as dated project signals
('ranks', 'backlinks' and 'rival_snapshot'); alerts are worked out from the last two saved signals. The rival
snapshot runs at most once per calendar month (UTC): later checks in the same month skip it and spend nothing on it.
"""
from __future__ import annotations

import asyncio
import datetime as dt
import math
import re
from collections import Counter
from decimal import Decimal

import history
import insights
import saved_records
import scheduled_import as si
import storage
import tools

SERP = "khadinakbar/scrape-google-serp"
BING = "khadinakbar/bing-rank-tracker"
BACKLINKS = "khadinakbar/website-backlink-checker"
TRAFFIC = "khadinakbar/similarweb-traffic-rank-scraper"
RANKED = "khadinakbar/semrush-alternative"
ACTOR_IDS = {SERP: "z0r97dqhtUQk2AXd8", BING: "rV7Dz9RPs9hkomoGm", BACKLINKS: "rCohK9eJbjiovPN6s",
             TRAFFIC: "tvDjWpBPQWhkckScI", RANKED: "Xgrnb0FF7Jn8g7WrL"}
KINDS = {"ranks": SERP, "bing_ranks": BING, "backlink_summary": BACKLINKS, "referring_domains": BACKLINKS,
         "rival_traffic": TRAFFIC, "rival_pages": RANKED, "rival_links": BACKLINKS}
LINK_KINDS = {"backlink_summary", "referring_domains"}
RIVAL_KINDS = {"rival_traffic", "rival_pages", "rival_links"}
MAX_TERMS = 30
BACKLINK_ROWS = (10, 100)
DEFAULT_BACKLINK_ROWS = 25
MAX_RIVALS = 3
RIVAL_ROWS = (5, 25)
DEFAULT_RIVAL_ROWS = 10
BING_DEPTH = 20
DROP_PLACES = 3  # a fall of this many places or more is an alert
MAX_CAP_USD = 25.0
NOT_STARTED = "not-started"  # receipt mark for a child Apify refused to start (nothing ran, nothing charged)
CHILD_TIMEOUT = 240
DOMAIN = re.compile(r"^(?=.{3,253}$)[a-z0-9-]+(\.[a-z0-9-]+)+$")
HOST = re.compile(r"^https?://([^/:?#]+)", re.I)


def _cap(job, units, requests=1):
    """Spending cap for ONE child run that makes `requests` paid lookups (for example one per site)."""
    quote = tools.quote_cost([{"job": job, "units": units, "requests": requests}])
    if not quote["run_caps"]:
        raise ValueError("This tracking check has no price yet. Try again after its price starts.")
    # quote_cost splits a multi-request job over several runs; here every request happens in the same run
    return quote["run_caps"][0]["max_cost_per_run_usd"] if requests == 1 else quote["suggested_cap_usd"]


def clean_terms(terms):
    out, seen = [], set()
    for term in terms or []:
        text = " ".join(str(term).split())[:120]
        if text and text.casefold() not in seen:
            seen.add(text.casefold())
            out.append(text)
    return out[:MAX_TERMS]


def clean_domain(value):
    domain = str(value or "").strip().lower()
    domain = HOST.match(domain)[1].lower() if HOST.match(domain) else domain.split("/")[0]
    return domain.removeprefix("www.")


def clean_rivals(rivals, own):
    out = []
    for value in rivals or []:
        domain = clean_domain(value)
        if not DOMAIN.fullmatch(domain):
            raise ValueError(f"'{value}' is not a website address. Give rival sites like rival.com.")
        if domain != own and domain not in out:
            out.append(domain)
    return out[:MAX_RIVALS]


def plan_jobs(terms, domain, market, *, ranks=False, backlinks=False, backlink_rows=DEFAULT_BACKLINK_ROWS,
              bing=False, rivals=None, rival_rows=DEFAULT_RIVAL_ROWS, location=None):
    """The tracking part of a schedule plan, or None when nothing is tracked."""
    if not (ranks or backlinks or bing or rivals is not None):
        return None
    domain = clean_domain(domain)
    if not DOMAIN.fullmatch(domain):
        raise ValueError("Save the brand's website in setup before tracking positions, backlinks or rivals.")
    country, language = str(market.get("country") or "us").lower(), str(market.get("language") or "en").lower()
    jobs = []
    if ranks or bing:
        terms = clean_terms(terms)
        if not terms:
            raise ValueError(f"Choose up to {MAX_TERMS} search terms to track (setup or research terms), then preview again.")
    if ranks:
        jobs.append({"kind": "ranks", "actor": SERP, "max_items": len(terms), "cap": _cap("serp_page", len(terms)),
                     "input": {"queries": terms, "maxResultsPages": 1, "countryCode": country.upper(),
                               "languageCode": language}})
    if bing:
        jobs.append({"kind": "bing_ranks", "actor": BING, "max_items": len(terms), "cap": _cap("bing_rank", len(terms)),
                     "input": {"targetDomain": domain, "keywords": terms, "country": country.upper(),
                               "language": language, "depth": BING_DEPTH, "includeSubdomains": True,
                               "includeCompetitors": False, "maxKeywords": len(terms)}})
    if backlinks:
        if type(backlink_rows) is not int or not BACKLINK_ROWS[0] <= backlink_rows <= BACKLINK_ROWS[1]:
            raise ValueError(f"Track from {BACKLINK_ROWS[0]} to {BACKLINK_ROWS[1]} linking sites.")
        shared = {"targets": [domain], "excludeLost": False, "excludeInternalBacklinks": True}
        jobs.append({"kind": "backlink_summary", "actor": BACKLINKS, "max_items": 1, "cap": _cap("backlinks", 1),
                     "input": {**shared, "mode": "summary", "maxResults": 1}})
        jobs.append({"kind": "referring_domains", "actor": BACKLINKS, "max_items": backlink_rows,
                     "cap": _cap("backlinks", backlink_rows),
                     "input": {**shared, "mode": "referring_domains", "maxResults": backlink_rows}})
    plan = {"domain": domain, "country": country, "jobs": jobs}
    if rivals is not None:
        rivals = clean_rivals(rivals, domain)
        if not rivals:
            raise ValueError("Add up to 3 rival websites (in setup or in rival_domains) for the monthly rival snapshot.")
        if type(rival_rows) is not int or not RIVAL_ROWS[0] <= rival_rows <= RIVAL_ROWS[1]:
            raise ValueError(f"Keep from {RIVAL_ROWS[0]} to {RIVAL_ROWS[1]} top searches per rival.")
        if not location:
            raise ValueError("The rival snapshot is not available for this project's country yet.")
        sites = [domain, *rivals]
        jobs.append({"kind": "rival_traffic", "actor": TRAFFIC, "max_items": len(sites),
                     "cap": _cap("traffic_rank", len(sites)),
                     "input": {"domains": sites, "mode": "free_tier", "countryName": location,
                               "languageCode": language, "includeSimilarweb": False}})
        jobs.append({"kind": "rival_links", "actor": BACKLINKS, "max_items": len(sites), "cap": _cap("backlinks", len(sites), requests=len(sites)),  # one link-index request per site
                     "input": {"targets": sites, "excludeLost": False, "excludeInternalBacklinks": True,
                               "mode": "summary", "maxResults": len(sites)}})
        for rival in rivals:
            jobs.append({"kind": "rival_pages", "actor": RANKED, "max_items": rival_rows,
                         "cap": _cap("domain_ranked_keywords", rival_rows),
                         "input": {"mode": "organic_keywords", "target": rival, "locationName": location,
                                   "languageCode": language, "maxResults": rival_rows,
                                   "sortBy": "estimatedTraffic"}})
        plan["rivals"] = rivals
    return plan


def job_key(job):
    """One key per job: the kind, plus the rival for a rival's top searches."""
    return job["kind"] + (":" + job["input"]["target"] if job["kind"] == "rival_pages" else "")


def _bad():
    return ValueError("The tracking plan is not one Citebase can run. Update the schedule.")


def validate(tracking):
    if (not isinstance(tracking, dict) or not {"domain", "country", "jobs"} <= set(tracking)
            or set(tracking) - {"domain", "country", "jobs", "rivals"}):
        raise ValueError("The tracking plan is incomplete. Update the schedule.")
    jobs, rivals = tracking["jobs"], tracking.get("rivals")
    if (not isinstance(jobs, list) or not 1 <= len(jobs) <= 4 + 2 + MAX_RIVALS
            or not DOMAIN.fullmatch(str(tracking["domain"]))):
        raise ValueError("The tracking plan is incomplete. Update the schedule.")
    if any(not isinstance(j, dict) or set(j) != {"kind", "actor", "max_items", "cap", "input"}
           or KINDS.get(j.get("kind")) != j.get("actor") or not isinstance(j.get("input"), dict) for j in jobs):
        raise _bad()
    counts = Counter(j["kind"] for j in jobs)
    if any(n > 1 for kind, n in counts.items() if kind != "rival_pages"):
        raise ValueError("The tracking plan repeats a check. Update the schedule.")
    if bool(counts.keys() & LINK_KINDS) and not LINK_KINDS <= counts.keys():
        raise _bad()
    if rivals is None:
        if counts.keys() & RIVAL_KINDS:
            raise _bad()
    else:
        sites = [tracking["domain"], *rivals] if isinstance(rivals, list) else []
        if (not isinstance(rivals, list) or not 1 <= len(rivals) <= MAX_RIVALS or len(set(sites)) != len(sites)
                or any(not isinstance(r, str) or not DOMAIN.fullmatch(r) for r in rivals)
                or not RIVAL_KINDS <= counts.keys() or counts["rival_pages"] != len(rivals)
                or [j["input"].get("target") for j in jobs if j["kind"] == "rival_pages"] != rivals):
            raise _bad()
    terms = None
    for job in jobs:
        cap, items = job["cap"], job["max_items"]
        if (type(cap) not in (int, float) or not math.isfinite(cap) or not 0 < cap <= MAX_CAP_USD
                or type(items) is not int or not 1 <= items <= BACKLINK_ROWS[1] or not valid_input(job, tracking)):
            raise _bad()
        if job["kind"] in ("ranks", "bing_ranks"):
            words = job["input"]["queries" if job["kind"] == "ranks" else "keywords"]
            if terms is not None and words != terms:
                raise _bad()
            terms = words
    return jobs


def valid_input(job, tracking):
    inp, kind, items, domain = job["input"], job["kind"], job["max_items"], tracking["domain"]
    sites = [domain, *(tracking.get("rivals") or [])]

    def words(value):
        return (isinstance(value, list) and 1 <= len(value) <= MAX_TERMS and len(value) == items
                and all(isinstance(q, str) and q.strip() for q in value))
    if kind == "ranks":
        return (words(inp.get("queries")) and isinstance(inp.get("countryCode"), str) and bool(inp["countryCode"]))
    if kind == "bing_ranks":
        return (set(inp) == {"targetDomain", "keywords", "country", "language", "depth", "includeSubdomains",
                             "includeCompetitors", "maxKeywords"}
                and words(inp.get("keywords")) and inp.get("targetDomain") == domain and inp.get("maxKeywords") == items
                and isinstance(inp.get("country"), str) and bool(inp["country"]) and isinstance(inp.get("language"), str)
                and inp.get("depth") == BING_DEPTH and inp.get("includeSubdomains") is True
                and inp.get("includeCompetitors") is False)
    if kind in LINK_KINDS:
        return inp.get("targets") == [domain] and inp.get("maxResults") == items
    if kind == "rival_traffic":
        return (set(inp) == {"domains", "mode", "countryName", "languageCode", "includeSimilarweb"}
                and inp.get("domains") == sites and items == len(sites) and inp.get("mode") == "free_tier"
                and isinstance(inp.get("countryName"), str) and isinstance(inp.get("languageCode"), str)
                and inp.get("includeSimilarweb") is False)
    if kind == "rival_links":
        return (set(inp) == {"targets", "excludeLost", "excludeInternalBacklinks", "mode", "maxResults"}
                and inp.get("targets") == sites and inp.get("mode") == "summary" and inp.get("excludeLost") is False
                and inp.get("excludeInternalBacklinks") is True and inp.get("maxResults") == items == len(sites))
    return (kind == "rival_pages" and set(inp) == {"mode", "target", "locationName", "languageCode", "maxResults", "sortBy"}
            and inp.get("mode") == "organic_keywords" and inp.get("sortBy") == "estimatedTraffic" and inp.get("target") in sites[1:]
            and RIVAL_ROWS[0] <= items <= RIVAL_ROWS[1] and inp.get("maxResults") == items
            and isinstance(inp.get("locationName"), str) and isinstance(inp.get("languageCode"), str))


def cost(tracking):
    return round(sum(j["cap"] for j in (tracking or {}).get("jobs", [])), 6)


async def start_and_wait(backend, project, jobs, *, reconcile_only=False):
    """Start each approved child once per schedule occurrence, keep a receipt, and wait for them. `reconcile_only`: start
    nothing, wait for those a check had started before Apify moved it."""
    run_id = si.scheduled_run_id()
    if not run_id or not re.fullmatch(r"[A-Za-z0-9-]{1,26}", run_id):
        raise ValueError("Tracking checks start only from an Apify schedule.")
    client = backend.client
    parent = await client.run(run_id).get() if client else None
    if (not parent or parent.meta.origin != "SCHEDULER" or not parent.meta.schedule_id
            or not parent.meta.scheduled_at):
        raise ValueError("Tracking checks start only from a verified Apify schedule occurrence.")
    minute = parent.meta.scheduled_at.astimezone(dt.timezone.utc).replace(second=0, microsecond=0)
    occurrence = [project, parent.meta.schedule_id, minute.isoformat()]
    receipt_key = storage.key(project, "scheduled-runs", "tracking-" + run_id)
    authorization = si.fingerprint(jobs)
    receipt = await backend.get(receipt_key) or {"authorization": authorization, "runs": []}
    if receipt.get("authorization") != authorization:
        raise ValueError("The approved tracking checks changed. Review the started runs in Activity.")
    ids = list(receipt["runs"])
    if reconcile_only:
        ids = [rid or NOT_STARTED for rid in ids] + [NOT_STARTED] * (len(jobs) - len(ids))
    real = [rid for rid in ids if rid != NOT_STARTED]
    if len(ids) > len(jobs) or any(rid is None for rid in ids) or len(real) != len(set(real)):
        raise ValueError("A previous tracking start could not be confirmed. Review Activity before starting it again.")
    try:
        async with asyncio.timeout(si.WAIT_SECONDS):
            if len(ids) < len(jobs):
                from work_schedules import Ledger, still_wanted
                ledger = await Ledger.open(backend)
                for job in jobs[len(ids):]:
                    try:
                        await still_wanted(backend, project, parent.meta.schedule_id)
                        claimed, _ = await ledger.claim(["tracking", *occurrence, len(ids)])
                        if not claimed:
                            raise ValueError("This tracking check was already reserved. Review Activity.")
                        await history.note(backend, project, receipt_key, {**receipt, "runs": [*ids, None]})
                    except Exception:
                        if not any(rid != NOT_STARTED for rid in ids):
                            raise
                        break  # what already started is paid for: wait for it and save it
                    try:
                        run = await backend.child_client.actor(ACTOR_IDS[job["actor"]]).start(
                            run_input=job["input"], max_total_charge_usd=Decimal(str(job["cap"])),
                            max_items=job["max_items"], run_timeout=dt.timedelta(seconds=CHILD_TIMEOUT),
                            restart_on_error=False, force_permission_level="LIMITED_PERMISSIONS",
                        )
                    except Exception as err:
                        status = getattr(err, "status_code", None)
                        if not (isinstance(status, int) and 400 <= status < 500):
                            break  # unknown whether it started: keep the None so no retry can start it twice
                        ids.append(NOT_STARTED)  # Apify refused it, so nothing ran or was charged; the rest go on
                    else:
                        ids.append(run.id)
                    await history.note(backend, project, receipt_key, {**receipt, "runs": list(ids)})
            started = [(job, rid) for job, rid in zip(jobs, ids) if rid and rid != NOT_STARTED]
            runs = await asyncio.gather(*(client.run(rid).wait_for_finish(
                wait_duration=dt.timedelta(seconds=si.WAIT_SECONDS)) for _, rid in started))
    except ValueError:
        raise
    except Exception:
        raise ValueError("Citebase could not confirm the tracking runs. Review Activity before retrying.") from None
    if any(r is None or r.id != rid or r.act_id != ACTOR_IDS[j["actor"]]
           or getattr(r.meta, "actor_run_id", None) != run_id for r, (j, rid) in zip(runs, started)):
        raise ValueError("A tracking run could not be linked to this Citebase run. Nothing was saved.")
    found = {job_key(job): None for job in jobs}  # a job that never started is shown as not measured
    for (job, _), run in zip(started, runs):
        if run.status != "SUCCEEDED" or not run.default_dataset_id:
            found[job_key(job)] = None
            continue
        try:
            found[job_key(job)] = list(await backend.dataset_items(run.default_dataset_id, limit=job["max_items"] + 5))
        except ValueError:
            found[job_key(job)] = None
    return found


def host_of(url):
    match = HOST.match(str(url or ""))
    return match[1].lower().removeprefix("www.") if match else ""


def rank_rows(items, job, domain):
    """Where the brand's own site shows on the first Google results page for each tracked term."""
    terms = job["input"]["queries"]
    country = job["input"]["countryCode"].lower()
    best = {}
    for item in items or []:
        if not isinstance(item, dict):
            continue
        term = item.get("search_query")
        if term not in terms or str(item.get("country_code") or "").lower() != country:
            continue
        if item.get("error") or not item.get("organic_results"):
            continue  # an empty or failed results page says nothing about the position: never a false drop
        hit = None
        for result in item.get("organic_results") or []:
            if not isinstance(result, dict):
                continue
            host = host_of(result.get("url"))
            position = result.get("position")
            if (host == domain or host.endswith("." + domain)) and type(position) is int and 1 <= position <= 100:
                hit = (position, str(result["url"]))
                break
        if best.get(term) is None:
            best[term] = hit
    if not best:
        return []
    return insights.clean_ranks([{"keyword": term, "engine": "google", "country": country,
                                  "position": hit[0] if hit else None, "url": hit[1] if hit else ""}
                                 for term, hit in best.items()])


def bing_rows(items, job, domain):
    """Where the brand's own site shows in Bing (first BING_DEPTH results) for each tracked term.
    A low-quality results page says nothing about the position, so it is left out rather than counted as a drop."""
    terms = {t.casefold(): t for t in job["input"]["keywords"]}
    country = job["input"]["country"].lower()
    best = {}
    for item in items or []:
        if not isinstance(item, dict) or item.get("serpQuality") != "ok":
            continue
        term = terms.get(str(item.get("keyword") or "").casefold())
        if term is None or clean_domain(item.get("targetDomain")) != domain:
            continue
        position, url = item.get("position"), item.get("rankingUrl")
        if item.get("checkStatus") == "ranked" and type(position) is int and 1 <= position <= 100:
            host = host_of(url)
            if host == domain or host.endswith("." + domain):
                best.setdefault(term, (position, str(url)))
        elif item.get("checkStatus") == "not_found":
            best.setdefault(term, None)
    if not best:
        return []
    return insights.clean_ranks([{"keyword": term, "engine": "bing", "country": country,
                                  "position": hit[0] if hit else None, "url": hit[1] if hit else ""}
                                 for term, hit in best.items()])


def _whole(value):
    return value if type(value) is int and value >= 0 else None


def _amount(value):
    return round(value) if type(value) in (int, float) and math.isfinite(value) and value >= 0 else None


def rival_snapshot(found, jobs, tracking):
    """Traffic and link counts for the site and each rival, with each rival's top searches and pages.
    Missing parts stay None (not measured), never zero."""
    domain, rivals = tracking["domain"], tracking["rivals"]
    sites = {d: {"domain": d, "traffic": None, "referring_domains": None, "backlinks": None, "domain_rank": None}
             for d in [domain, *rivals]}
    traffic_job = next(j for j in jobs if j["kind"] == "rival_traffic")
    for item in found.get("rival_traffic") or []:
        if (isinstance(item, dict) and item.get("domain") in sites and item.get("status") == "OK"
                and item.get("countryName") == traffic_job["input"]["countryName"]):
            sites[item["domain"]]["traffic"] = _amount(item.get("organicEtv"))
    for item in found.get("rival_links") or []:
        target = clean_domain(item.get("target")) if isinstance(item, dict) else ""
        if target in sites:
            for field, key in (("referring_domains", "referringDomains"), ("backlinks", "backlinks"),
                               ("domain_rank", "domainRank")):
                sites[target][field] = _whole(item.get(key))
    out_rivals = []
    for rival in rivals:
        job = next(j for j in jobs if j["kind"] == "rival_pages" and j["input"]["target"] == rival)
        rows = found.get(job_key(job))
        searches, pages = [], Counter()
        for item in rows or []:
            if not isinstance(item, dict) or item.get("target") != rival or item.get("mode") != "organic_keywords":
                continue
            url, host = str(item.get("rankingUrl") or ""), host_of(item.get("rankingUrl"))
            keyword, rank = " ".join(str(item.get("keyword") or "").split())[:120], item.get("rank")
            if not keyword or type(rank) is not int or not 1 <= rank <= 100 or not (host == rival or host.endswith("." + rival)):
                continue
            visits = _amount(item.get("estimatedTraffic"))
            searches.append({"keyword": keyword, "position": rank, "url": url[:300], "traffic": visits})
            if visits is not None:  # a page with no measured visits is not ranked as zero
                pages[url[:300]] += visits
        searches = sorted(searches, key=lambda r: (-(r["traffic"] or 0), r["position"]))[:job["max_items"]]
        out_rivals.append({**sites[rival], "measured_searches": rows is not None, "top_searches": searches,
                           "top_pages": [{"url": u, "traffic": v} for u, v in pages.most_common(5)]})
    return {"market": tracking["country"], "site": sites[domain], "rivals": out_rivals}


def _date(value):
    text = str(value or "")[:10]
    return text if re.fullmatch(r"\d{4}-\d{2}-\d{2}", text) else None


def backlink_summary(summary_items, domain_items, rows):
    """Counts from the link index plus the strongest linking sites, newest state only."""
    out = {"tracked_rows": rows, "referring_domains": None, "backlinks": None, "domain_rank": None, "sites": []}
    first = next((i for i in summary_items or [] if isinstance(i, dict)), None)
    if first:
        for field, key in (("referring_domains", "referringDomains"), ("backlinks", "backlinks"),
                           ("domain_rank", "domainRank")):
            value = first.get(key)
            out[field] = value if type(value) is int and value >= 0 else None
    seen = set()
    for item in domain_items or []:
        if not isinstance(item, dict):
            continue
        host = str(item.get("sourceDomain") or "").lower().removeprefix("www.")
        if DOMAIN.fullmatch(host) and host not in seen:
            seen.add(host)
            rank = item.get("domainRank")
            out["sites"].append({"domain": host, "rank": rank if type(rank) is int else None,
                                 "first_seen": _date(item.get("firstSeen")), "lost_on": _date(item.get("lostDate"))})
    out["sites"] = out["sites"][:BACKLINK_ROWS[1]]
    return out


def rank_alerts(records):
    """Falls of DROP_PLACES or more, falls off the first page, and new first-page entries since the last check."""
    records = [r for r in records if isinstance(r, dict) and "rows" in r]
    if len(records) < 2:
        return None
    drops, gains = [], []
    for move in insights.rank_changes(records[-2:]):
        if not move["checked_before"]:
            continue
        before, now = move["before"], move["now"]
        if before is not None and (now is None or now - before >= DROP_PLACES):
            drops.append({"keyword": move["keyword"], "engine": move.get("engine", "google"), "before": before, "now": now})
        elif now is not None and now <= 10 and (before is None or before > 10):
            gains.append({"keyword": move["keyword"], "engine": move.get("engine", "google"), "before": before, "now": now})
    if not drops and not gains:
        return None
    return {"since": records[-2]["date"], "checked_on": records[-1]["date"], "drops": drops, "gains": gains}


def backlink_alerts(records):
    """New and lost linking sites since the previous saved check, among the strongest sites tracked."""
    records = [r for r in records if isinstance(r, dict) and "sites" in r]
    if len(records) < 2:
        return None
    before, now = records[-2], records[-1]
    since = before["date"]
    earlier = {s["domain"] for s in before["sites"]}
    live_before = {s["domain"] for s in before["sites"] if not s.get("lost_on")}
    lost = {s["domain"] for s in now["sites"] if s.get("lost_on") and s["lost_on"] >= since and s["domain"] in live_before}
    new = {s["domain"] for s in now["sites"] if not s.get("lost_on") and s["domain"] not in earlier
           and (not s.get("first_seen") or s["first_seen"] >= since)}
    change = None
    if isinstance(now.get("referring_domains"), int) and isinstance(before.get("referring_domains"), int):
        change = now["referring_domains"] - before["referring_domains"]
    if not lost and not new and not change:
        return None
    return {"since": since, "checked_on": now["date"], "lost": sorted(lost)[:20], "new": sorted(new)[:20],
            "referring_domains_change": change, "tracked_rows": now.get("tracked_rows")}


async def signal_records(project, kind, limit=2):
    be = await storage.get_backend()
    keys = sorted(await be.keys(storage.key(project, "signal", kind) + "."))[-limit:]
    read = [saved_records.dated(await be.get(k), k, kind)[0] for k in keys]  # an odd record is left out, not the page
    return [r for r in read if r]


def _attempt_key(project):
    return storage.key(project, "rival-attempt", history.today()[:7])


async def rivals_due(project):
    """True when this run may buy the rival snapshot: one paid attempt per calendar month (Citebase's date, UTC
    on Apify). A retry of the run that made this month's attempt keeps its jobs, so its approved start receipt
    still matches and nothing is bought twice. A failed or partial attempt waits for next month."""
    be = await storage.get_backend()
    attempt = await be.get(_attempt_key(project))
    if attempt:
        return attempt.get("run_id") == si.scheduled_run_id()
    saved = await signal_records(project, "rival_snapshot", limit=1)
    return not saved or str(saved[-1].get("date", ""))[:7] != history.today()[:7]


async def save_ranks(project, rows):
    await history.save_signal(project, "ranks", insights.summarise_ranks(rows), create=False)


async def run(project, tracking, *, reconcile_only=False):
    """Run the approved tracking checks for this schedule occurrence and save what came back."""
    jobs = validate(tracking)
    out = {"status": "completed", "ranks": None, "backlinks": None}
    if tracking.get("rivals") is not None and not await rivals_due(project):
        jobs = [j for j in jobs if j["kind"] not in RIVAL_KINDS]  # this month's snapshot is already saved
        out["rivals"] = {"status": "skipped", "reason": "This month's rival snapshot is already saved."}
    if not jobs:
        return out
    be = await storage.get_backend()
    if any(j["kind"] in RIVAL_KINDS for j in jobs) and not await be.get(_attempt_key(project)):
        await be.set(_attempt_key(project), {"run_id": si.scheduled_run_id(), "date": history.today()})
    found = await start_and_wait(be, project, jobs, reconcile_only=reconcile_only)
    by_kind = {j["kind"]: j for j in jobs}
    if "rival_traffic" in by_kind:  # saved first: these are bought once a month, so nothing later may lose them
        parts = [found.get(job_key(j)) for j in jobs if j["kind"] in RIVAL_KINDS]
        if all(part is None for part in parts):
            out["status"] = "partial"
            out["rivals"] = {"status": "failed"}
        else:
            snapshot = rival_snapshot(found, jobs, tracking)
            await history.save_signal(project, "rival_snapshot", snapshot, create=False)
            out["rivals"] = {"status": "saved", "rivals": len(snapshot["rivals"])}
            if any(part is None for part in parts):
                out["status"] = "partial"
    wanted = [k for k in ("ranks", "bing_ranks") if k in by_kind]
    if wanted:
        measured = 0
        for kind in wanted:
            parse = rank_rows if kind == "ranks" else bing_rows
            rows = parse(found.get(kind), by_kind[kind], tracking["domain"])
            if rows:
                measured += 1
                await save_ranks(project, rows)
            if len(rows) < by_kind[kind]["max_items"]:
                out["status"] = "partial"
        if measured:
            records = await signal_records(project, "ranks")
            latest = records[-1]
            out["ranks"] = {"keywords": latest["keywords"], "top_3": latest["top_3"], "top_10": latest["top_10"],
                            "not_found": latest["not_found"], "alert": rank_alerts(records)}
    if "referring_domains" in by_kind:
        summary_items, domain_items = found.get("backlink_summary"), found.get("referring_domains")
        if summary_items is None and domain_items is None:
            out["status"] = "partial"
        else:
            summary = backlink_summary(summary_items, domain_items, by_kind["referring_domains"]["max_items"])
            await history.save_signal(project, "backlinks", summary, create=False)
            records = await signal_records(project, "backlinks")
            out["backlinks"] = {"referring_domains": summary["referring_domains"], "backlinks": summary["backlinks"],
                                "tracked_sites": len(summary["sites"]), "alert": backlink_alerts(records)}
            if summary_items is None or domain_items is None:
                out["status"] = "partial"
    if out["ranks"] is None and out["backlinks"] is None and (out.get("rivals") or {}).get("status") != "saved":
        out["status"] = "failed"
    return out
