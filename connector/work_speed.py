"""Paid page-speed check through the owner's own PageSpeed Actor.

speed_plan lists one run of khadinakbar/google-pagespeed-insights for the project's home page and its pricing and
comparison pages (from the latest saved site check), with its spending limit. The user's assistant asks the user,
then runs it on the user's own Apify account. speed_import reads that finished run: it must belong to the signed-in
account, be this Actor, and test only this project's key pages. speed_get returns the saved results, worst first.
No other speed source is used: no direct Google API calls and no other creators' Actors.
"""
from __future__ import annotations

import datetime as dt

import history
import storage
import tools
import work_actions
from work_plays import verified_items

ACTOR = "khadinakbar/google-pagespeed-insights"
JOB = "page_speed"
STRATEGIES = ("mobile", "desktop")
MAX_PAGES = 10
HISTORY_POINTS = 30
MAX_RUNS = 5000  # every imported run id is kept, so an old run cannot be imported twice
# Inputs that would test pages outside the plan or send data elsewhere: a run that sets any of them is refused.
WIDENING = ("datasetId", "fileUrl", "sitemapUrls", "crawlStartUrls", "alertWebhookUrl")


def _num(value, low=0.0, high=10 ** 7):
    return value if isinstance(value, (int, float)) and not isinstance(value, bool) and low <= value <= high else None


def _text(value, limit=200):
    return value.strip()[:limit] if isinstance(value, str) and value.strip() else None


async def key_pages(slug: str) -> list[str]:
    latest = await history.latest_audit(slug) or {}
    pages = [u for u in latest.get("key_pages") or [] if isinstance(u, str)]
    if not pages:
        site = str(((await history.load_meta(slug)).get("brand") or {}).get("site") or "").strip()
        if site.startswith("https://"):
            pages = [site.rstrip("/") + "/"]
    return pages[:MAX_PAGES]


def plan(pages: list[str], strategies: list[str]) -> dict | None:
    units = len(pages) * len(strategies)
    caps = tools.quote_cost([{"job": JOB, "units": units, "requests": 1}])["run_caps"]
    if not caps:
        return None
    cap = caps[0]
    return {"actor": cap["actor"], "maxTotalChargeUsd": cap["max_cost_per_run_usd"],
            "platform_usage_separate": tools.job_pricing(JOB, dt.date.today())["usage_paid_by_caller"],
            "input": {"urls": pages, "strategies": strategies, "categories": ["performance", "seo"],
                      "maxAudits": units, "compareWithPreviousRun": True, "runsPerUrl": 1},
            "purpose": f"Test real loading speed and Core Web Vitals for {len(pages)} key pages"}


def chosen_strategies(data: dict) -> list[str]:
    value = data.get("strategies", ["mobile"])
    if (not isinstance(value, list) or not 1 <= len(value) <= 2 or len(set(value)) != len(value)
            or not all(v in STRATEGIES for v in value)):
        raise ValueError("Set strategies to ['mobile'], ['desktop'] or ['mobile', 'desktop'].")
    return value


def in_scope(actual: dict, pages: list[str]) -> bool:
    urls = actual.get("urls")
    if (not isinstance(urls, list) or not 1 <= len(urls) <= MAX_PAGES or not all(isinstance(u, str) for u in urls)
            or not set(urls) <= set(pages)):
        return False
    if actual.get("runsPerUrl", 1) not in (None, 1):
        return False
    categories = actual.get("categories", ["performance", "seo"])
    if not isinstance(categories, list) or not all(isinstance(c, str) for c in categories) \
            or not set(categories) <= {"performance", "seo"}:
        return False
    if any(actual.get(k) not in (None, "", []) for k in WIDENING):
        return False
    strategies = actual.get("strategies", ["mobile"])
    audits = actual.get("maxAudits", 20)
    return (isinstance(strategies, list) and all(isinstance(s, str) for s in strategies)
            and set(strategies) <= set(STRATEGIES)
            and isinstance(audits, int) and audits <= len(urls) * len(STRATEGIES))


def _fixes(item: dict) -> list[str]:
    fixes = [_text(f, 160) for f in item.get("fixFirst") or [] if _text(f, 160)][:3]
    if fixes:
        return fixes
    return [_text(o.get("title"), 160) for o in item.get("opportunities") or []
            if isinstance(o, dict) and _text(o.get("title"), 160)][:3]


def row(item: dict, day: str) -> dict | None:
    if not isinstance(item, dict) or item.get("strategy") not in STRATEGIES or not _text(item.get("url"), 500):
        return None
    field_data = item.get("fieldData") if isinstance(item.get("fieldData"), dict) else {}
    field = field_data.get("url") if isinstance(field_data.get("url"), dict) else {}
    verdict = item.get("coreWebVitalsVerdict")
    return {"url": item["url"].strip()[:500], "strategy": item["strategy"],
            "performance": _num(item.get("performanceScore"), 0, 100), "seo": _num(item.get("seoScore"), 0, 100),
            "lcp_ms": _num(item.get("lcpMs")), "cls": _num(item.get("cls"), 0, 100), "tbt_ms": _num(item.get("tbtMs")),
            "ttfb_ms": _num(item.get("ttfbMs")),
            "core_web_vitals": verdict if verdict in ("PASSED", "FAILED", "NO_DATA") else None,
            "field_category": _text(field.get("overallCategory"), 20),
            "fix_first": _fixes(item), "date": day}


def merged(current: dict, rows: list[dict], run_id: str) -> dict:
    pages = {k: dict(v) for k, v in (current.get("pages") or {}).items()}
    for r in rows:
        key = f"{r['strategy']} {r['url']}"
        old = pages.get(key, {})
        points = sorted([*old.get("history", []), {"date": r["date"], "performance": r["performance"]}],
                        key=lambda p: p["date"])[-HISTORY_POINTS:]
        latest = old.get("latest")
        # An older run imported later adds to the history but does not replace newer results.
        pages[key] = {"latest": r if not latest or r["date"] >= latest["date"] else latest, "history": points}
    return {"pages": pages, "runs": [*(current.get("runs") or []), run_id][-MAX_RUNS:],
            "updated": dt.date.today().isoformat()}


def summary(saved: dict) -> dict:
    latest = sorted((p["latest"] for p in (saved.get("pages") or {}).values()),
                    key=lambda r: (r.get("performance") is None, r.get("performance") or 0))
    scored = [r["performance"] for r in latest if r.get("performance") is not None]
    return {"pages": latest, "tested": len(latest), "updated": saved.get("updated"),
            "lowest_score": min(scored) if scored else None,
            "failing_core_web_vitals": sum(1 for r in latest if r.get("core_web_vitals") == "FAILED"),
            "history": {k: v.get("history", []) for k, v in (saved.get("pages") or {}).items()}}


async def _import(be, key: str, slug: str, run_id, pages: list[str]) -> dict:
    current = await be.get(key) or {}
    if run_id in (current.get("runs") or []):
        return {"imported": 0, "already": True, "next": "This run was already imported."}
    _, actual, items, day = await verified_items(be, run_id, (ACTOR,), "speed_plan")
    if not in_scope(actual, pages):
        raise ValueError("This run tested pages outside this project's key pages, or sent results elsewhere. Run the "
                         "job speed_plan lists.")
    asked = set(actual["urls"])
    rows = [r for r in (row(i, day) for i in items) if r and r["url"] in asked]
    async with history.saving(be, slug):
        current = await be.get(key) or {}
        if run_id in (current.get("runs") or []):
            return {"imported": 0, "already": True, "next": "This run was already imported."}
        await be.set(key, merged(current, rows, run_id))
    return {"imported": len(rows), "next": "Call speed_get to show the slowest pages and what to fix first."}


async def execute(project, operation, data):
    slug = storage.clean_slug(project)
    be = await storage.get_backend()
    if await be.get(storage.key(slug, "meta")) is None:
        raise ValueError("Choose an existing project.")
    if not isinstance(data, dict):
        raise ValueError("Provide the operation fields as an object.")
    key = storage.key(slug, "speed")
    if operation == "speed_get":
        work_actions.valid_keys(data, ())
        out = summary(await be.get(key) or {})
        out["next"] = ("Show the slowest pages and their fix_first lines." if out["tested"] else
                       "No speed results yet. Call speed_plan to offer a paid speed check.")
        return out
    pages = await key_pages(slug)
    if operation == "speed_plan":
        work_actions.valid_keys(data, ("strategies",))
        strategies = chosen_strategies(data)
        if not pages:
            return {"jobs": [], "pages": [], "next": "Run audit_site with this project name first, so Citebase knows "
                                                     "the home page and the pricing and comparison pages."}
        job = plan(pages, strategies)
        return {"jobs": [job] if job else [], "pages": pages, "next": (
            "Tell the user this is a paid speed check on their own Apify account (one audit per page and device) and "
            "wait for a yes. Run the job once with call-actor using its input and maxTotalChargeUsd, then send the "
            "finished run to speed_import with run_id." if job else "The speed check cannot be priced right now.")}
    if operation != "speed_import":
        raise ValueError("Select a supported speed operation.")
    work_actions.valid_keys(data, ("run_id",))
    return await _import(be, key, slug, data.get("run_id"), pages)
