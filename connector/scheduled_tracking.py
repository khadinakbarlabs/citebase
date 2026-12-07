"""Weekly Google positions and backlink tracking, started only from a confirmed Apify schedule.

The jobs are frozen into the approved schedule plan at preview time (terms, domain, market, caps), so a
scheduled run can only start exactly what the user confirmed. Results are kept as dated project signals
('ranks' and 'backlinks'); alerts are worked out from the last two saved signals.
"""
from __future__ import annotations

import asyncio
import datetime as dt
import math
import re
from decimal import Decimal

import history
import insights
import scheduled_import as si
import storage
import tools

SERP = "khadinakbar/scrape-google-serp"
BACKLINKS = "khadinakbar/website-backlink-checker"
ACTOR_IDS = {SERP: "z0r97dqhtUQk2AXd8", BACKLINKS: "rCohK9eJbjiovPN6s"}
KINDS = {"ranks": SERP, "backlink_summary": BACKLINKS, "referring_domains": BACKLINKS}
KIND_SETS = ({"ranks"}, {"backlink_summary", "referring_domains"}, {"ranks", "backlink_summary", "referring_domains"})
MAX_TERMS = 10
BACKLINK_ROWS = (10, 100)
DEFAULT_BACKLINK_ROWS = 25
DROP_PLACES = 3  # a fall of this many places or more is an alert
MAX_CAP_USD = 25.0
CHILD_TIMEOUT = 240
DOMAIN = re.compile(r"^(?=.{3,253}$)[a-z0-9-]+(\.[a-z0-9-]+)+$")
HOST = re.compile(r"^https?://([^/:?#]+)", re.I)


def _cap(job, units):
    caps = tools.quote_cost([{"job": job, "units": units, "requests": 1}])["run_caps"]
    if not caps:
        raise ValueError("This tracking check has no price yet. Try again after its price starts.")
    return caps[0]["max_cost_per_run_usd"]


def clean_terms(terms):
    out, seen = [], set()
    for term in terms or []:
        text = " ".join(str(term).split())[:120]
        if text and text.casefold() not in seen:
            seen.add(text.casefold())
            out.append(text)
    return out[:MAX_TERMS]


def plan_jobs(terms, domain, market, *, ranks=False, backlinks=False, backlink_rows=DEFAULT_BACKLINK_ROWS):
    """The tracking part of a schedule plan, or None when nothing is tracked."""
    if not ranks and not backlinks:
        return None
    domain = str(domain or "").lower().removeprefix("www.")
    if not DOMAIN.fullmatch(domain):
        raise ValueError("Save the brand's website in setup before tracking Google positions or backlinks.")
    country, language = str(market.get("country") or "us").lower(), str(market.get("language") or "en").lower()
    jobs = []
    if ranks:
        terms = clean_terms(terms)
        if not terms:
            raise ValueError("Choose up to 10 search terms to track (setup or research terms), then preview again.")
        jobs.append({"kind": "ranks", "actor": SERP, "max_items": len(terms), "cap": _cap("serp_page", len(terms)),
                     "input": {"queries": terms, "maxResultsPages": 1, "countryCode": country.upper(),
                               "languageCode": language}})
    if backlinks:
        if type(backlink_rows) is not int or not BACKLINK_ROWS[0] <= backlink_rows <= BACKLINK_ROWS[1]:
            raise ValueError(f"Track from {BACKLINK_ROWS[0]} to {BACKLINK_ROWS[1]} linking sites.")
        shared = {"targets": [domain], "excludeLost": False, "excludeInternalBacklinks": True}
        jobs.append({"kind": "backlink_summary", "actor": BACKLINKS, "max_items": 1, "cap": _cap("backlinks", 1),
                     "input": {**shared, "mode": "summary", "maxResults": 1}})
        jobs.append({"kind": "referring_domains", "actor": BACKLINKS, "max_items": backlink_rows,
                     "cap": _cap("backlinks", backlink_rows),
                     "input": {**shared, "mode": "referring_domains", "maxResults": backlink_rows}})
    return {"domain": domain, "country": country, "jobs": jobs}


def validate(tracking):
    if not isinstance(tracking, dict) or set(tracking) != {"domain", "country", "jobs"}:
        raise ValueError("The tracking plan is incomplete. Update the schedule.")
    jobs = tracking["jobs"]
    if not isinstance(jobs, list) or not 1 <= len(jobs) <= 3 or not DOMAIN.fullmatch(str(tracking["domain"])):
        raise ValueError("The tracking plan is incomplete. Update the schedule.")
    kinds = [j.get("kind") if isinstance(j, dict) else None for j in jobs]
    if len(set(kinds)) != len(kinds):
        raise ValueError("The tracking plan repeats a check. Update the schedule.")
    if set(kinds) not in KIND_SETS:
        raise ValueError("The tracking plan is not one Citebase can run. Update the schedule.")
    for job in jobs:
        cap, items = job.get("cap"), job.get("max_items")
        if (set(job) != {"kind", "actor", "max_items", "cap", "input"} or KINDS.get(job["kind"]) != job["actor"]
                or type(cap) not in (int, float) or not math.isfinite(cap) or not 0 < cap <= MAX_CAP_USD
                or type(items) is not int or not 1 <= items <= BACKLINK_ROWS[1] or not isinstance(job["input"], dict)):
            raise ValueError("The tracking plan is not one Citebase can run. Update the schedule.")
        if not valid_input(job) or (job["kind"] != "ranks" and job["input"]["targets"] != [tracking["domain"]]):
            raise ValueError("The tracking plan is not one Citebase can run. Update the schedule.")
    return jobs


def valid_input(job):
    inp = job["input"]
    if job["kind"] == "ranks":
        queries = inp.get("queries")
        return (isinstance(queries, list) and 1 <= len(queries) <= MAX_TERMS
                and all(isinstance(q, str) and q.strip() for q in queries) and len(queries) == job["max_items"]
                and isinstance(inp.get("countryCode"), str) and bool(inp["countryCode"]))
    return isinstance(inp.get("targets"), list) and len(inp["targets"]) == 1 and isinstance(inp["targets"][0], str)


def cost(tracking):
    return round(sum(j["cap"] for j in (tracking or {}).get("jobs", [])), 6)


async def start_and_wait(backend, project, jobs):
    """Start each approved child once per schedule occurrence, keep a receipt, and wait for them."""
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
    if len(ids) > len(jobs) or any(rid is None for rid in ids) or len(ids) != len(set(ids)):
        raise ValueError("A previous tracking start could not be confirmed. Review Activity before starting it again.")
    try:
        async with asyncio.timeout(si.WAIT_SECONDS):
            if len(ids) < len(jobs):
                from work_schedules import Ledger
                ledger = await Ledger.open(backend)
                for job in jobs[len(ids):]:
                    claimed, _ = await ledger.claim(["tracking", *occurrence, len(ids)])
                    if not claimed:
                        raise ValueError("This tracking check was already reserved. Review Activity.")
                    await backend.set(receipt_key, {**receipt, "runs": [*ids, None]})
                    run = await backend.child_client.actor(ACTOR_IDS[job["actor"]]).start(
                        run_input=job["input"], max_total_charge_usd=Decimal(str(job["cap"])),
                        max_items=job["max_items"], run_timeout=dt.timedelta(seconds=CHILD_TIMEOUT),
                        restart_on_error=False, force_permission_level="LIMITED_PERMISSIONS",
                    )
                    ids.append(run.id)
                    await backend.set(receipt_key, {**receipt, "runs": list(ids)})
            runs = await asyncio.gather(*(client.run(rid).wait_for_finish(
                wait_duration=dt.timedelta(seconds=si.WAIT_SECONDS)) for rid in ids))
    except ValueError:
        raise
    except Exception:
        raise ValueError("Citebase could not confirm the tracking runs. Review Activity before retrying.") from None
    if any(r is None or r.id != rid or r.act_id != ACTOR_IDS[j["actor"]]
           or getattr(r.meta, "actor_run_id", None) != run_id for r, rid, j in zip(runs, ids, jobs)):
        raise ValueError("A tracking run could not be linked to this Citebase run. Nothing was saved.")
    found = {}
    for job, run in zip(jobs, runs):
        if run.status != "SUCCEEDED" or not run.default_dataset_id:
            found[job["kind"]] = None
            continue
        try:
            found[job["kind"]] = list(await backend.dataset_items(run.default_dataset_id, limit=job["max_items"] + 5))
        except ValueError:
            found[job["kind"]] = None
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
            drops.append({"keyword": move["keyword"], "before": before, "now": now})
        elif now is not None and now <= 10 and (before is None or before > 10):
            gains.append({"keyword": move["keyword"], "before": before, "now": now})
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
    return [r for r in [await be.get(k) for k in keys] if r]


async def run(project, tracking):
    """Run the approved tracking checks for this schedule occurrence and save what came back."""
    jobs = validate(tracking)
    be = await storage.get_backend()
    found = await start_and_wait(be, project, jobs)
    by_kind = {j["kind"]: j for j in jobs}
    out = {"status": "completed", "ranks": None, "backlinks": None}
    if "ranks" in by_kind:
        rows = rank_rows(found.get("ranks"), by_kind["ranks"], tracking["domain"])
        if rows:
            if len(rows) < len(by_kind["ranks"]["input"]["queries"]):
                out["status"] = "partial"
            await history.save_signal(project, "ranks", insights.summarise_ranks(rows))
            records = await signal_records(project, "ranks")
            latest = records[-1]
            out["ranks"] = {"keywords": latest["keywords"], "top_3": latest["top_3"], "top_10": latest["top_10"],
                            "not_found": latest["not_found"], "alert": rank_alerts(records)}
        else:
            out["status"] = "partial"
    if "referring_domains" in by_kind:
        summary_items, domain_items = found.get("backlink_summary"), found.get("referring_domains")
        if summary_items is None and domain_items is None:
            out["status"] = "partial"
        else:
            summary = backlink_summary(summary_items, domain_items, by_kind["referring_domains"]["max_items"])
            await history.save_signal(project, "backlinks", summary)
            records = await signal_records(project, "backlinks")
            out["backlinks"] = {"referring_domains": summary["referring_domains"], "backlinks": summary["backlinks"],
                                "tracked_sites": len(summary["sites"]), "alert": backlink_alerts(records)}
            if summary_items is None or domain_items is None:
                out["status"] = "partial"
    if out["ranks"] is None and out["backlinks"] is None:
        out["status"] = "failed"
    return out
