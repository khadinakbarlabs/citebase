"""Caller-owned recurring checks and a durable, append-only project allowance ledger."""

import asyncio
import datetime as dt
import secrets
from contextlib import asynccontextmanager, contextmanager, suppress
from contextvars import ContextVar
import json
import math
from decimal import ROUND_DOWN, ROUND_UP, Decimal
import re
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import history
import saved_records
import schedule_health
import scheduled_import as si
import site_address
import storage
import work_actions
import work_storage

OPERATIONS = {"schedule_preview", "schedule_list", "schedule_apply", "schedule_pause", "schedule_resume"}
PREVIEW = {
    "frequency",
    "timezone",
    "include_ai",
    "monthly_allowance",
    "stop_date",
    "platforms",
    "repeats",
    "max_pages",
    "url",
    "prompt_ids",
    "local_time",
    "weekday",
    "month_day",
    "track_ranks",
    "track_backlinks",
    "rank_terms",
    "backlink_rows",
    "monthly_budget_usd",
    "track_bing",
    "track_rivals",
    "rival_domains",
    "rival_rows",
}
CHANGE = ("plan_id", "schedule_id", "confirmed")
FIELDS = {"schedule_preview": {*PREVIEW, "plan_id"}, "schedule_list": (), "schedule_apply": ("plan_id", "confirmed"),
          "schedule_pause": CHANGE, "schedule_resume": CHANGE}
PLATFORM_COST = "Apify bills platform usage separately, including scheduler starts, stopped checks and retries."
WEEKDAYS = ("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday")
QUEUE_FIELDS = ("schedule_ledger_id", "schedule_lock_id")
DEFINITE_CREATE_REJECTIONS = {400, 401, 403, 404, 422}
_queue_grants = ContextVar("citebase_schedule_queues", default={})


STOP_POLICY = (
    "Checks stop after the last check date. Citebase requests an Apify pause at the final check "
    "and on your next signed-in schedule view. If permission is unavailable, Apify can charge for "
    "scheduled starts until you pause it."
)


def past_cutoff(summary):
    stop = summary.get("stop_date")
    return bool(stop and dt.datetime.now(ZoneInfo(summary["timezone"])).date().isoformat() > stop)


def has_remaining_occurrence(summary):
    return next_occurrence(summary, dt.datetime.now(dt.timezone.utc)) is not None


def clock_options(data, frequency):
    local_time = data.get("local_time", "08:00")
    if not isinstance(local_time, str) or not re.fullmatch(r"(?:[01][0-9]|2[0-3]):[0-5][0-9]", local_time):
        raise ValueError("Choose a local time in HH:MM format, such as 08:00.")
    weekday, month_day = data.get("weekday", 0), data.get("month_day", 1)
    if type(weekday) is not int or not 0 <= weekday <= 6 or ("weekday" in data and frequency != "weekly"):
        raise ValueError("Use a weekday from 0 (Monday) to 6 (Sunday) for a weekly schedule.")
    if type(month_day) is not int or not 1 <= month_day <= 28 or ("month_day" in data and frequency != "monthly"):
        raise ValueError("Choose a day from 1 to 28 for a check that runs every month.")
    hour, minute = map(int, local_time.split(":"))
    cron = f"{minute} {hour} {month_day if frequency == 'monthly' else '*'} * {(weekday + 1) % 7 if frequency == 'weekly' else '*'}"
    # Omitted and explicit defaults must still match previously approved plan fingerprints.
    settings = {}
    if local_time != "08:00":
        settings["local_time"] = local_time
    if weekday:
        settings["weekday"] = weekday
    if month_day != 1:
        settings["month_day"] = month_day
    return settings, cron


def scheduled_day(summary, day):
    return ((summary["frequency"] != "weekly" or day.weekday() == summary.get("weekday", 0))
            and (summary["frequency"] != "monthly" or day.day == summary.get("month_day", 1)))


def next_occurrence(summary, after):
    """First future local wall-clock occurrence inside the plan's inclusive stop date."""
    zone = ZoneInfo(summary["timezone"])
    day = after.astimezone(zone).date()
    instant = after.astimezone(dt.timezone.utc)
    wall_time = dt.time.fromisoformat(summary.get("local_time", "08:00"))
    # The selected monthly day occurs in every month. A DST gap may skip one occurrence.
    for _ in range(65):
        if summary.get("stop_date") and day.isoformat() > summary["stop_date"]:
            return None
        if scheduled_day(summary, day):
            local = dt.datetime.combine(day, wall_time, zone)
            utc = local.astimezone(dt.timezone.utc)
            if utc > instant and utc.astimezone(zone) == local:
                return utc
        day += dt.timedelta(days=1)
    return None


def cadence(summary):
    frequency = summary["frequency"]
    when = ("Every " + WEEKDAYS[summary.get("weekday", 0)] if frequency == "weekly" else
            f"Day {summary.get('month_day', 1)} of every month" if frequency == "monthly" else "Every day")
    return when + " at " + summary.get("local_time", "08:00")


@contextmanager
def queue_grants(data):
    ids = {key: data[key] for key in QUEUE_FIELDS if data.get(key) is not None}
    if ids and (set(ids) != set(QUEUE_FIELDS) or any(not isinstance(v, str) or not re.fullmatch(r"[A-Za-z0-9]{5,80}", v) for v in ids.values())):
        raise ValueError("Select the two Apify queues from the confirmed Citebase schedule.")
    token = _queue_grants.set(ids)
    try:
        yield
    finally:
        _queue_grants.reset(token)


def queue_name(field, project=None):
    base = "citebase-schedule-ledger" if field == "schedule_ledger_id" else "citebase-lock-" + si.fingerprint(project)[:12]
    name = storage.actor_owned_store_name(base)
    if not name:
        raise ValueError("The schedule requires a verified Citebase Actor identity.")
    return name


def restricted(info):
    effective = getattr(info, "effective_general_access", None) or getattr(info, "effectiveGeneralAccess", None)
    return getattr(info, "general_access", None) == "RESTRICTED" and effective in (None, "RESTRICTED")


async def caller_queue(be, name):
    """Create a private queue only if the exact name is unused. Existing sharing is never changed."""
    named = be.client.request_queue(be.selection.username + "~" + name)
    found = await named.get()
    if found is None:
        # A nameless POST always creates a new queue. Apply private access and its canonical name together.
        engine = be.selection.runtime  # what the engine makes, every later run may open, also without the id in its input
        fresh = be.selection.owned(await engine.request_queues().get_or_create())
        if fresh.name or fresh.total_request_count:
            raise ValueError("Citebase could not verify a new empty schedule queue.")
        own = engine.request_queue(fresh.id)
        try:
            await own.update(name=name, general_access="RESTRICTED")
        except Exception:
            winner = await named.get()
            if winner is None:
                raise
            if winner.id != fresh.id:
                # A concurrent creator won the canonical name. Delete only our known, still-unused scratch queue.
                scratch = await own.get()
                if (scratch and scratch.id == fresh.id and scratch.user_id == be.selection.owner and not scratch.name
                        and scratch.total_request_count == 0):
                    await own.delete()
        found = await named.get()
    resource = be.selection.owned(found)
    if resource.name != name:
        raise ValueError("Apify returned a different schedule queue.")
    return resource


async def queue_id(be, field, project=None):
    name = queue_name(field, project)
    granted = _queue_grants.get().get(field)
    if granted:
        try:
            info = await be.client.request_queue(granted).get()
        except Exception as err:
            if getattr(err, "status_code", None) == 403:
                raise ValueError("Apify denied the confirmed queue grant. Sign in and review this schedule's storage permissions.") from None
            raise
        if not info or info.id != granted or info.name != name:
            raise ValueError("The Apify queue differs from this project's confirmed schedule.")
        if not restricted(info):
            raise ValueError("Set the schedule queue's General access to Restricted in Apify before running this check.")
        return granted
    if hasattr(be, "selection"):
        return (await caller_queue(be, name)).id
    try:
        resource = await be.client.request_queues().get_or_create(name=name)
    except Exception as err:
        if getattr(err, "status_code", None) == 403:
            raise ValueError("Citebase cannot access this schedule queue. Sign in and confirm a revised schedule to grant access to its existing queues.") from None
        raise
    return resource.id


async def private_queue_grants(be, project, owner, existing, *, answers=False):
    # Decided once, when a plan is first confirmed. Later calls (a retry, a resume) keep exactly what was confirmed:
    # adding an id to a live schedule makes its saved input differ from Apify's copy.
    grants = {k: existing[k] for k in storage.RUN_GRANTS if k in existing}
    if answers and not existing:
        grants = await work_storage.store_grants(be)
    for field in QUEUE_FIELDS:
        ident = existing.get(field) or await queue_id(be, field, project)
        info = await be.client.request_queue(ident).get()
        name = queue_name(field, project)
        if not info or info.id != ident or info.name != name or info.user_id != owner or not restricted(info):
            raise ValueError(f"Set the existing Apify queue '{name}' to Restricted in its General access settings, then preview the schedule again.")
        grants[field] = ident
    return grants


HOLD = 90  # seconds a change may take
LEASE = dt.timedelta(seconds=HOLD + 10)  # then Apify frees the lock by itself, also when whoever held it is gone
ASK_AGAIN, PATIENCE = 2, 60  # seconds between two tries, and how many: longer than one lease


@asynccontextmanager
async def schedule_lock(be, project, tries=1):
    """One expiring platform lease per project, shared across dashboard and scheduler processes. A press in the dashboard
    hears at once that it is taken. A running check has PATIENCE, because it may have paid for what it wants to save."""
    if isinstance(be, storage.MemoryBackend):
        if not hasattr(be, "schedule_locks"):
            be.schedule_locks = {}
        async with be.schedule_locks.setdefault(project, asyncio.Lock()):
            yield
        return
    ident = await queue_id(be, "schedule_lock_id", project)
    queue = be.client.request_queue(ident, client_key=secrets.token_hex(8))
    mutex = await queue.add_request({"url": "https://example.invalid/", "uniqueKey": "project-schedule-mutex"})
    for left in reversed(range(tries)):
        head = await queue.list_and_lock_head(limit=1, lock_duration=LEASE)
        if head.items and head.items[0].id == mutex.request_id:
            break
        if not left:
            raise ValueError("Another schedule change is in progress. Retry this confirmation shortly.")
        await asyncio.sleep(ASK_AGAIN)
    try:
        async with asyncio.timeout(HOLD):
            yield
    finally:
        await queue.delete_request_lock(mutex.request_id)


async def _account():
    from apify import Actor
    from work_auth import require_caller, tenant_id

    client = await require_caller()
    owner = tenant_id()
    actor = Actor.configuration.actor_id
    if not owner or not actor:
        raise ValueError("Citebase could not confirm the scheduled Actor and account.")
    return client, owner, actor


class Ledger:
    def __init__(self, backend, queue):
        self.backend, self.queue = backend, queue

    @classmethod
    async def open(cls, backend):
        if isinstance(backend, storage.MemoryBackend):
            return cls(backend, None)
        # Only opaque hashes and counters are stored here. A distinct, named queue persists across runs.
        ident = await queue_id(backend, "schedule_ledger_id")
        return cls(backend, backend.client.request_queue(ident))

    async def amount(self, key):
        unique = si.fingerprint(key)
        if self.queue is None:
            return self.backend.data.get("schedule-ledger." + unique)
        from apify.storage_clients._apify._utils import unique_key_to_request_id
        rec = await self.queue.get_request(unique_key_to_request_id(unique))
        if not rec:
            return None
        value = getattr(rec.user_data, "amount", None)
        if rec.unique_key != unique or type(value) is not int or value < 1:
            raise ValueError("The monthly reservation could not be verified.")
        return value

    async def claim(self, key, amount=1):
        """Atomically insert or return the previous claimant's reservation size."""
        unique = si.fingerprint(key)
        if self.queue is None:
            record = "schedule-ledger." + unique
            if record in self.backend.data:
                return False, self.backend.data[record]
            self.backend.data[record] = amount
            return True, amount
        reply = await self.queue.add_request(
            {"url": "https://example.invalid/", "uniqueKey": unique, "userData": {"amount": amount}}
        )
        if not reply.was_already_present:
            return True, amount
        record = await self.queue.get_request(reply.request_id)
        previous = getattr(getattr(record, "user_data", None), "amount", None)
        if type(previous) is not int or previous < 1:
            raise ValueError("The schedule allowance could not be verified. Review Activity.")
        return False, previous


    async def forget(self, key):
        """Remove one claim. Only a project delete uses this."""
        unique = si.fingerprint(key)
        if self.queue is None:
            self.backend.data.pop("schedule-ledger." + unique, None)
            return
        from apify.storage_clients._apify._utils import unique_key_to_request_id
        await self.queue.delete_request(unique_key_to_request_id(unique))


class DuplicateOccurrence(ValueError):
    pass


def without_ai(args, summary):
    """What a check whose AI part waits for a new confirmation takes off the month: its share of what a full set may cost,
    because the month's number was worked out from full sets. Nothing when it buys nothing."""
    import scheduled_tracking

    rest = args.get("tracking") or {}
    cost = scheduled_tracking.cost(rest)
    share = math.ceil(summary["checks_per_occurrence"] * cost / summary["cap_per_occurrence_usd"]) if cost else 0
    return max(1 + len(rest["jobs"]), share) if cost else 0


async def reserve(be, project, schedule_id, when, checks, allowance, *, charged_at=None, timezone=None, full_set=None):
    """Take `checks` off the month. There must be room for a `full_set`: without it the page says that the month is used up."""
    ledger = await Ledger.open(be)
    utc = when.astimezone(dt.timezone.utc).replace(second=0, microsecond=0)
    month = (charged_at or dt.datetime.now(dt.timezone.utc)).astimezone(dt.timezone.utc).strftime("%Y-%m")
    claimed, _ = await ledger.claim(["occurrence", project, schedule_id, utc.isoformat()])
    if not claimed:
        raise DuplicateOccurrence("This schedule occurrence was already reserved. No further checks started.")
    if timezone:
        local_day = when.astimezone(ZoneInfo(timezone)).date().isoformat()
        claimed, _ = await ledger.claim(["local-date", project, schedule_id, timezone, local_day])
        if not claimed:
            raise DuplicateOccurrence("This local day's check was already reserved. No further checks started.")
    used = 0
    while used + (full_set or checks) <= allowance:
        slot = ["month", project, month, used]
        claimed, previous = await ledger.claim(slot, checks) if checks else (False, await ledger.amount(slot))
        if claimed or previous is None:
            return used + checks
        used += previous
    raise ValueError(MONTH_USED)


def plan_key(project, pid):
    if not isinstance(pid, str) or not si.FINGERPRINT.fullmatch(pid):
        raise ValueError("Select an exact previewed plan for this project.")
    return storage.key(project, "schedule-plans", pid)


def matches_plan_id(plan, project, pid):
    if not isinstance(plan, dict) or not isinstance(plan.get("summary"), dict) or plan["summary"].get("project") != project:
        return False
    # Grants are loaded from their own record only after the approved payload is verified.
    approved = {key: value for key, value in plan.items() if key != "options"}
    return si.fingerprint(approved) == pid


async def load_plan(be, project, pid):
    plan = await be.get(plan_key(project, pid))
    if not plan:
        return None
    if not matches_plan_id(plan, project, pid):
        raise ValueError("This saved schedule proposal changed. Review the settings and create a fresh preview.")
    # Queue grants are attached only by a confirmed change. An overlapping read-only preview
    # must never remove grants from the immutable plan by overwriting an older copy.
    grants = await be.get(storage.key(project, "schedule-queues", pid))
    return {**plan, "queue_grants": grants} if grants else plan


def rejection_key(project, plan):
    body = {k: v for k, v in plan.items() if k not in ("options", "queue_grants", "create_attempt")}
    return storage.key(project, "schedule-create-rejections", si.fingerprint(body))


async def preview(be, project, owner, actor, data):
    import runner

    if "plan_id" in data:
        raise ValueError("Send plan_id alone to open a saved plan again, or the options without plan_id to make a new one.")
    work_actions.valid_keys(data, PREVIEW)
    if project not in await history.list_projects():
        raise ValueError("Save the project before planning a schedule.")
    zone = data.get("timezone", "UTC")
    try:
        ZoneInfo(zone)
    except (TypeError, ValueError, ZoneInfoNotFoundError):
        raise ValueError("Select an IANA timezone such as Asia/Karachi.") from None
    stop = data.get("stop_date") or None
    if stop:
        try:
            stop = dt.date.fromisoformat(stop).isoformat()
        except (ValueError, TypeError):
            raise ValueError("Use a stop date in YYYY-MM-DD format.") from None
    include = data.get("include_ai", False)
    if type(include) is not bool:
        raise ValueError("Choose whether to include paid AI checks.")
    opts = {k: data[k] for k in ("frequency", "url", "repeats", "platforms", "max_pages") if k in data}
    panel = (await history.load_project(project))["panel"]
    ids = data.get("prompt_ids")
    if ids is not None:
        if (
            not include
            or not isinstance(ids, list)
            or not ids
            or any(not isinstance(i, str) for i in ids)
            or len(ids) != len(set(ids))
            or not set(ids) <= {p["prompt_id"] for p in panel}
        ):
            raise ValueError("Select saved question IDs for the paid check.")
        panel = [p for p in panel if p["prompt_id"] in ids]
    plan = await runner.schedule(project, panel=panel, **opts)
    custom_clock, cron = clock_options(data, plan["frequency"])
    ai = plan.get("ai_checks") or {}
    inp = ai.get("site_check_input") if include else plan["free_site_check"]["input"]
    if not inp:
        raise ValueError("Choose fewer AI checks or save a question panel and brand first.")
    if inp.get("project_store_id"):
        from work_storage import require_private_project_store, runtime_opens_project_store
        if await runtime_opens_project_store(be):
            inp.pop("project_store_id")
        else:
            await require_private_project_store(be)
    tracking = await tracking_plan(project, data)
    if tracking:
        inp["arguments"]["tracking"] = tracking
    checks = 1 + (ai["checks_per_round"] if include else 0) + len((tracking or {}).get("jobs", []))
    caps = inp["arguments"].get("ai_import", {}).get("managed_checks", {}).get("caps", [])
    import scheduled_tracking
    per_run = round(sum(caps) + scheduled_tracking.cost(tracking), 6)
    budget, allowance = budget_allowance(data, checks, per_run)
    if type(allowance) is not int or not checks <= allowance <= 100000:
        raise ValueError(f"Set a monthly allowance from {checks} to 100000 checks. One site check counts as one.")
    if ids is not None:
        inp["arguments"]["ai_import"]["managed_checks"]["prompt_ids"] = [p["prompt_id"] for p in panel]
    summary = {
        "project": project,
        "scope": "site_and_ai" if include else "site_only",
        "site": inp["arguments"]["url"],
        "max_pages": inp["arguments"]["max_pages"],
        "question_count": len(panel) if include else 0,
        "prompt_ids": [p["prompt_id"] for p in panel] if include else [],
        "frequency": plan["frequency"],
        "timezone": zone,
        "stop_date": stop,
        "stop_policy": STOP_POLICY if stop else None,
        "engines": ai["engines"] if include else [],
        "repeats": ai["repeats"] if include else 0,
        "checks_per_occurrence": checks,
        "monthly_allowance": allowance,
        "allowance_timezone": "UTC",
        "cap_per_occurrence_usd": per_run,
        "platform_usage": PLATFORM_COST,
        **custom_clock,
    }
    # New fields only when used, so an unchanged older schedule keeps its exact plan fingerprint.
    if budget is not None or tracking:
        summary["max_month_usd"] = round((allowance // checks) * per_run, 2)
    if budget is not None:
        summary["monthly_budget_usd"] = budget
    if tracking:
        jobs = {job["kind"]: job for job in tracking["jobs"]}
        summary["tracking"] = {"search_terms": jobs["ranks"]["input"]["queries"] if "ranks" in jobs else
                               jobs["bing_ranks"]["input"]["keywords"] if "bing_ranks" in jobs else [],
                               "linking_sites": jobs["referring_domains"]["max_items"] if "referring_domains" in jobs else 0,
                               "site": tracking["domain"], "country": tracking["country"]}
        # New fields only when used, so an unchanged older schedule keeps its exact plan fingerprint.
        if "bing_ranks" in jobs:
            summary["tracking"]["search_engines"] = [e for e, k in (("google", "ranks"), ("bing", "bing_ranks")) if k in jobs]
        if tracking.get("rivals"):
            summary["tracking"]["rivals"] = tracking["rivals"]
            summary["tracking"]["rival_searches"] = next(j["max_items"] for j in tracking["jobs"] if j["kind"] == "rival_pages")
            summary["tracking"]["rivals_cost_usd"] = round(sum(j["cap"] for j in tracking["jobs"]
                                                               if j["kind"] in scheduled_tracking.RIVAL_KINDS), 6)
            summary["tracking"]["rivals_note"] = ("The rival snapshot runs on the first check of each month only; "
                                                  "later checks that month skip it and spend nothing on it. If part of "
                                                  "it fails, the missing part shows as not measured until next month.")
    body = {"summary": summary, "owner": owner, "actor": actor, "input": inp, "cron": cron}
    bound = await be.get(storage.key(project, "schedule")) or {}
    body["replaces"] = bound.get("plan_id")
    if not bound:
        attempt = await be.get(rejection_key(project, body))
        if attempt:
            body["create_attempt"] = attempt
    pid = si.fingerprint(body)
    return pid, {**body, "options": data}


async def tracking_plan(project, data):
    """Google and Bing positions, backlinks and the monthly rival snapshot frozen into the plan: exact terms, site,
    rivals, market and caps. Every part is off unless the user turns it on."""
    import scheduled_tracking as st
    import work_offpage
    import work_research

    ranks, links = data.get("track_ranks", False), data.get("track_backlinks", False)
    bing, rivals = data.get("track_bing", False), data.get("track_rivals", False)
    if any(type(flag) is not bool for flag in (ranks, links, bing, rivals)):
        raise ValueError("Choose whether to track Google positions, Bing positions, backlinks and rivals.")
    if "rank_terms" in data and not (ranks or bing):
        raise ValueError("Turn on track_ranks or track_bing to choose search terms to track.")
    if "backlink_rows" in data and not links:
        raise ValueError("Turn on track_backlinks to choose how many linking sites to track.")
    if ("rival_domains" in data or "rival_rows" in data) and not rivals:
        raise ValueError("Turn on track_rivals to choose rivals for the monthly snapshot.")
    if not (ranks or links or bing or rivals):
        return None
    view = await work_research.execute(project, "research_get", {})
    terms = data.get("rank_terms")
    if terms is not None:
        if (not isinstance(terms, list) or not 1 <= len(terms) <= st.MAX_TERMS
                or any(not isinstance(term, str) or not term.strip() for term in terms)):
            raise ValueError(f"Give 1 to {st.MAX_TERMS} search terms in rank_terms.")
    else:
        terms = list(view.get("terms") or [])
        if not terms:
            saved = await st.signal_records(project, "ranks", limit=1)
            terms = list(dict.fromkeys(row["keyword"] for row in (saved[-1].get("rows") or []))) if saved else []
    rival_list, location = None, None
    if rivals:
        rival_list = data.get("rival_domains")
        if rival_list is not None:
            if (not isinstance(rival_list, list) or not 1 <= len(rival_list) <= st.MAX_RIVALS
                    or any(not isinstance(d, str) or not d.strip() for d in rival_list)):
                raise ValueError(f"Give 1 to {st.MAX_RIVALS} rival websites in rival_domains.")
        else:
            rival_list = list(view.get("rival_domains") or {})
        geo = work_research.MARKETS.get(str((view.get("market") or {}).get("country") or "us").lower())
        location = geo[1] if geo else None
    return st.plan_jobs(terms, work_offpage.brand_site(view), view.get("market") or {}, ranks=ranks, backlinks=links,
                        backlink_rows=data.get("backlink_rows", st.DEFAULT_BACKLINK_ROWS), bing=bing,
                        rivals=rival_list, rival_rows=data.get("rival_rows", st.DEFAULT_RIVAL_ROWS), location=location)


def budget_allowance(data, checks, cost):
    """A monthly spending limit becomes the number of checks it covers at the worst-case cost per run."""
    budget = data.get("monthly_budget_usd")
    if budget is None:
        return None, data.get("monthly_allowance", checks)
    if "monthly_allowance" in data:
        raise ValueError("Set either a monthly spending limit or a monthly check allowance, not both.")
    if type(budget) not in (int, float) or not math.isfinite(budget) or not 0 < budget <= 10000:
        raise ValueError("Set a monthly spending limit from $0.01 to $10,000.")
    if cost <= 0:
        raise ValueError("This schedule has no paid checks, so it needs no spending limit.")
    # Whole cents first, then whole runs at the worst-case cost: the runs allowed never cost more than the limit.
    limit = Decimal(str(budget)).quantize(Decimal("0.01"), rounding=ROUND_DOWN)
    runs = int(limit // Decimal(str(cost)).quantize(Decimal("0.000001"), rounding=ROUND_UP)) if limit > 0 else 0
    if runs < 1:
        raise ValueError(f"A spending limit of ${budget:.2f} a month is below one run's limit of ${cost:.2f}. "
                         "Raise it or track less.")
    return float(limit), runs * checks


def action(plan, pid):
    inp = plan["input"]
    guarded = {**inp, **plan.get("queue_grants", {}), "arguments": {**inp["arguments"], "schedule_plan_id": pid}}
    return {
        "type": "RUN_ACTOR",
        "actorId": plan["actor"],
        "runInput": {"body": json.dumps(guarded), "contentType": "application/json; charset=utf-8"},
        "runOptions": {"timeoutSecs": 600, "restartOnError": False, "forcePermissionLevel": "LIMITED_PERMISSIONS"},
    }


async def events(be, project, limit=100):
    prefix = storage.key(storage.clean_slug(project), "schedule-events") + "."
    keys = sorted(await be.keys(prefix), reverse=True)[:limit]
    rows = []
    for index in range(0, len(keys), 8):
        rows.extend(settled(r) for r in await asyncio.gather(*(be.get(k) for k in keys[index:index+8])) if r)
    return rows


def settled(event):
    """A check that Apify stopped can not note its own end. It may take ten minutes, so half an hour later it is over."""
    over = dt.datetime.fromisoformat(event["scheduled_at"]) + dt.timedelta(minutes=30) < dt.datetime.now(dt.timezone.utc)
    if event.get("status") != "running" or not over:
        return event
    return {**event, "status": "failed" if event.get("site_health_score") is None else "partial", "reason": CUT_SHORT, "unfinished": True}


async def reserved_this_month(be, project, plan, month, recent):
    """Follow immutable claims using GET, including reservations left by interrupted runs."""
    if isinstance(be, storage.MemoryBackend):
        ledger = Ledger(be, None)
    else:
        ident = plan.get("queue_grants", {}).get("schedule_ledger_id")
        if not ident:
            # Older confirmed actions may predate the queue-ID grant. Never create a ledger from this read.
            name = queue_name("schedule_ledger_id")
            resource = await be.client.request_queue(be.selection.username + "~" + name).get()
            if not resource or resource.user_id != be.selection.owner:
                return None
            ident = resource.id
        ledger = Ledger(be, be.client.request_queue(ident))
    # New events carry an offset from the actual queue reservation. Check the anchor against its immutable slot.
    used = 0
    for event in recent:
        end, count = event.get("reserved_after"), event.get("checks")
        if (event.get("allowance_month") == month and type(end) is int and type(count) is int and end >= count > 0
                and await ledger.amount(["month", project, month, end - count]) == count):
            used = end
            break
    for _ in range(64):
        count = await ledger.amount(["month", project, month, used])
        if count is None:
            return used
        used += count
    return None


async def chosen(be, project, plan):
    """What the person picked by hand, for the window that confirms a schedule again. None: it follows the project's own list.
    A question that was removed since is left out, because it can not be asked any more."""
    options = plan["options"]
    ids = options.get("prompt_ids")
    saved = {q["prompt_id"] for q in saved_records.panel(await be.get(storage.key(project, "panel")))[0]} if ids else ()
    return {"prompt_ids": [i for i in ids if i in saved] if ids else None,
            **{name: options.get(name) or None for name in ("rank_terms", "rival_domains")}}


async def schedule_status(be, project, pid, plan, remote, binding, *, answered=True):
    """One row of schedule_list. remote: the schedule in Apify, None when it is gone there or when Apify did not answer."""
    summary = plan["summary"]
    now = dt.datetime.now(dt.timezone.utc)
    month = now.strftime("%Y-%m")
    reset = (now.replace(day=28) + dt.timedelta(days=4)).replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    recent = await events(be, project, limit=12)
    ident = binding["schedule_id"]
    mine = [e for e in recent if e.get("schedule_id") == ident]
    last = mine[0] if mine else None
    try:
        reserved = await reserved_this_month(be, project, plan, month, recent)
    except Exception:
        # A bearer unable to read the allowance still needs the live pause control. Checks always use the ledger.
        reserved = None
    remaining = None if reserved is None else max(0, summary["monthly_allowance"] - reserved)
    enabled = remote.is_enabled if remote else (False if answered else None)
    upcoming = getattr(remote, "next_run_at", None) if enabled else None
    paused = bool(await be.get(storage.key(project, "schedule-paused", ident)))
    # Over is also when the last check has run and the last day is still to come: nothing starts any more.
    expired = past_cutoff(summary) or bool(summary.get("stop_date") and not next_occurrence(summary, now))
    found = [] if remote is None or matches(remote, action(plan, pid), plan) else schedule_health.differences(remote, action(plan, pid), plan)
    if remote is None:
        status = "gone" if answered else "unknown"
    elif found and enabled:
        status = "changed"
    elif expired:
        status = "ended"
    elif not enabled or paused:
        status = "paused"
    elif remaining is None:
        status = "allowance_unverified"
    elif remaining < summary["checks_per_occurrence"]:
        status = "allowance_reached"
    else:
        status = "active"
    planned = None
    if status == "allowance_reached":
        planned = next_occurrence(summary, reset - dt.timedelta(microseconds=1))
    elif status == "active":
        planned = upcoming or next_occurrence(summary, now)
        if (planned and summary.get("stop_date") and
                planned.astimezone(ZoneInfo(summary["timezone"])).date().isoformat() > summary["stop_date"]):
            planned = None
    return {
        **summary, "plan_id": pid, "schedule_id": ident, "enabled": enabled, "cadence": cadence(summary),
        "health": schedule_health.judge(plan, pid, binding, mine, status=status, remote=remote, found=found, resets=reset, now=now),
        "chosen": await chosen(be, project, plan),
        "check_status": status, "needs_manual_pause": bool(enabled and (expired or paused)),
        "last_outcome": last.get("status") if last else None, "last_occurrence": last,
        "next_run": upcoming.isoformat() if upcoming else None,
        "planned_next_check": planned.isoformat() if planned else None,
        "monthly_reserved": reserved, "checks_remaining": remaining, "allowance_month": month,
        "allowance_resets_at": reset.isoformat(),
    }


def matches(resource, expected, plan):
    actions = resource.actions
    if (
        len(actions) != 1
        or resource.timezone != plan["summary"]["timezone"]
        or resource.cron_expression != plan["cron"]
        or not resource.is_exclusive
    ):
        return False
    item = actions[0]
    if not isinstance(item, dict):
        item = item.model_dump(by_alias=True, exclude_none=True)
    return (
        item.get("type") == expected["type"]
        and item.get("actorId") == expected["actorId"]
        and schedule_health.sent(item) == json.loads(expected["runInput"]["body"])
        and all((item.get("runOptions") or {}).get(k) == v for k, v in expected["runOptions"].items())
    )


async def recover_creation(client, name, expected, plan):
    """The schedule that an earlier press already made, although its answer or our own note of it was lost.

    None when Apify never made it. It is safe to make it then: an account never holds two schedules of one name."""
    async for item in client.schedules().iterate():
        if item.name == name:
            existing = await client.schedule(item.id).get()
            if existing and matches(existing, expected, plan):
                return existing
            raise ValueError(f"Your Apify account already has a schedule called '{name}' with other settings. Delete it in "
                             "Apify Console, then confirm this one again.")
    return None


def _steps(resource):
    actions = getattr(resource, "actions", None) or []
    return [a if isinstance(a, dict) else a.model_dump(by_alias=True, exclude_none=True) for a in actions]


def runs_actor(resource, actor):
    steps = _steps(resource)
    return bool(steps) and all(step.get("actorId") == actor for step in steps)


def checks_project(step, actor, project):
    """True for a step the person put into Apify Console from schedule_checks, for this project."""
    try:
        sent = json.loads((step.get("runInput") or {}).get("body") or "{}")
        return (step.get("actorId") == actor and sent["tool"] == "scheduled_check"
                and storage.clean_slug(sent["arguments"]["project"]) == project)
    except (KeyError, TypeError, ValueError):
        return False


async def stop_for_delete(be, project):
    """Pause, then remove, this project's Apify schedule before its records are deleted.

    Returns how many schedules were removed, how many the person made by hand were switched off, and the names of those
    that also do something else and so were left on. Raises when a schedule could not be stopped, so a deleted project
    never keeps a schedule that starts paid checks."""
    client, _, actor = await _account()
    binding = await be.get(storage.key(project, "schedule")) or {}
    binding = binding if isinstance(binding, dict) else {}  # damaged: the schedule is still found by its name
    if not binding and not await be.get(storage.key(project, "schedule-create-intent")):
        return await _stop_schedules(be, project, client, actor, binding)
    async with schedule_lock(be, project):  # a schedule change in progress finishes or is refused first
        return await _stop_schedules(be, project, client, actor, binding)


async def _stop_schedules(be, project, client, actor, binding):
    name = at = "citebase-" + project
    try:
        ids = [binding["schedule_id"]] if binding.get("schedule_id") else []
        by_hand, left = [], []
        async for item in client.schedules().iterate():  # also finds one whose saved link was lost
            if item.name == name and item.id not in ids:
                ids.append(item.id)
            elif item.name != name and item.is_enabled and any(step.get("actorId") == actor for step in _steps(item)):
                # Apify's list leaves out what a step sends, so the schedule is read by its id.
                mine = [checks_project(step, actor, project) for step in _steps(await client.schedule(item.id).get())]
                if any(mine):
                    (by_hand if all(mine) else left).append(item)
        for item in by_hand:  # the person's own: switched off, never removed
            at = item.name
            if (await client.schedule(item.id).update(is_enabled=False)).is_enabled:
                raise LookupError("still enabled")
        at = name
        removed = 0
        for ident in ids:
            ref = client.schedule(ident)
            resource = await ref.get()
            if resource is None:
                continue  # already removed in Apify
            if resource.name != name or not runs_actor(resource, actor):
                if ident == binding.get("schedule_id"):
                    raise LookupError("changed")
                continue  # another schedule that only shares the name: never touched
            await be.set(storage.key(project, "schedule-paused", resource.id), DELETED)
            if resource.is_enabled and (await ref.update(is_enabled=False)).is_enabled:
                raise LookupError("still enabled")
            await ref.delete()
            if await ref.get() is not None:
                raise LookupError("still listed")
            removed += 1
        return removed, len(by_hand), sorted(item.name for item in left)
    except ValueError:
        raise
    except Exception:
        raise ValueError(f"Citebase could not stop this project's automatic checks, so nothing was deleted. Delete "
                         f"the schedule '{at}' in Apify Console, then delete the project again.") from None


async def forget_creations(be, project, keys):
    """Clear the one-time creation claims of this project's schedule plans, so the name can be scheduled again."""
    plans = storage.key(project, "schedule-plans") + "."
    attempted = {storage.key(project, "schedule"), storage.key(project, "schedule-create-intent")}
    rejected = storage.key(project, "schedule-create-rejections") + "."
    if not any(k in attempted or k.startswith(rejected) for k in keys):
        return  # no schedule was ever created for this project, so there is nothing to clear
    ledger = await Ledger.open(be)
    for key in keys:
        if key.startswith(plans):
            await ledger.forget(["schedule-create", project, key[len(plans):]])
    month, used, taken = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m"), 0, []
    while count := await ledger.amount(["month", project, month, used]):  # a new project starts with its own full month
        taken.append(used)
        used += count
    for at in reversed(taken):  # the last one first: a delete that is sent again finds the rest by counting from the start
        await ledger.forget(["month", project, month, at])


async def execute(project, operation, data):
    if operation not in OPERATIONS or not isinstance(data, dict):
        raise ValueError("Choose a schedule operation.")
    work_actions.valid_keys(data, FIELDS[operation])
    project = storage.clean_slug(project)
    client, owner, actor = await _account()
    be = await storage.get_backend()
    binding_key = storage.key(project, "schedule")
    if operation == "schedule_preview":
        return await manage(project, operation, data, client, owner, actor, be, binding_key)
    # Most list calls only read the saved record and live Apify resource. An expired plan
    # may pause the scheduler as agreed in its preview, so serialize that change.
    if operation == "schedule_list":
        if storage._read_only.get():
            return await manage(project, operation, data, client, owner, actor, be, binding_key, allow_expiry=False)
        existing = await be.get(binding_key) or {}
        stored = await be.get(plan_key(project, existing["plan_id"])) if existing else {}
        if not stored or not past_cutoff(stored["summary"]):
            return await manage(
                project, operation, data, client, owner, actor, be, binding_key, allow_expiry=False
            )
    async with schedule_lock(be, project):
        return await manage(project, operation, data, client, owner, actor, be, binding_key)


def link(pid, resource):
    """The saved note of which plan runs as which schedule. The time tells a check that is still to come from a missed one."""
    return {"plan_id": pid, "schedule_id": resource.id, "confirmed_at": dt.datetime.now(dt.timezone.utc).isoformat()}


def as_confirmed(plan, expected):
    """Everything of an Apify schedule that the person confirmed. Whether it is on is a yes of its own."""
    return {"actions": [expected], "timezone": plan["summary"]["timezone"], "cron_expression": plan["cron"], "is_exclusive": True}


async def caught_up(be, project, client, binding):
    """The saved link. A change the person confirmed counts as soon as Apify has it, also when its answer was lost."""
    sent = await be.get(storage.key(project, "schedule-revision", binding["plan_id"]))
    plan = await load_plan(be, project, sent) if sent else None
    resource = await client.schedule(binding["schedule_id"]).get() if plan else None
    if resource is None or not matches(resource, action(plan, sent), plan):
        return binding
    binding = link(sent, resource)
    if not storage._read_only.get():
        await history.note(be, project, storage.key(project, "schedule"), binding)
    return binding


async def first_schedule(be, project, client, pid, plan, expected):
    """Make the project's first schedule. A delete can not see it before its link is saved, so the two never overlap."""
    name = "citebase-" + project  # one deterministic name per account, so it also conflicts with legacy dashboard schedules
    binding_key, intent_key = storage.key(project, "schedule"), storage.key(project, "schedule-create-intent")
    async with history.saving(be, project):
        pending = await be.get(intent_key)
        if pending and pending != pid:
            earlier = await load_plan(be, project, pending)
            if not earlier or any(earlier[who] != plan[who] for who in ("owner", "actor")):
                raise ValueError("Review the earlier schedule creation in Apify Console before enabling a new plan.")
            declined = await be.get(rejection_key(project, earlier)) or 0
            if declined <= earlier.get("create_attempt", 0):
                prior = await recover_creation(client, name, action(earlier, pending), earlier)
                if prior:
                    await be.set(binding_key, link(pending, prior))
                    await be.delete(intent_key)
                    raise ValueError("The previously confirmed schedule was found. Refresh and preview a revision.")
        await be.set(intent_key, pid)
        resource = await recover_creation(client, name, expected, plan)
        if resource is None:
            try:
                resource = await client.schedules().create(
                    name=name, title="Citebase: " + project, is_enabled=True, **as_confirmed(plan, expected),
                )
            except Exception as err:
                if getattr(err, "status_code", None) in DEFINITE_CREATE_REJECTIONS:
                    await be.set(rejection_key(project, plan), plan.get("create_attempt", 0) + 1)
                    await be.delete(intent_key)
                raise
        binding = link(pid, resource)
        await be.set(binding_key, binding)
        await be.delete(intent_key)
        return resource, binding


async def starts_again(be, binding_key, binding):
    """Checks that were due while it was paused or changed in Apify were not missed."""
    binding = {**binding, "resumed_at": dt.datetime.now(dt.timezone.utc).isoformat()}
    await be.set(binding_key, binding)
    return binding


async def manage(project, operation, data, client, owner, actor, be, binding_key, allow_expiry=True):
    binding, resource, answered = await be.get(binding_key) or {}, None, True
    if binding:
        try:
            binding = await caught_up(be, project, client, binding)
            resource = await client.schedule(binding["schedule_id"]).get()
        except ValueError:
            raise
        except Exception:
            if operation not in ("schedule_list", "schedule_preview"):
                raise  # a change is never made on a guess
            answered = False
    if operation == "schedule_preview":
        if set(data) == {"plan_id"}:
            pid = data["plan_id"]
            plan = await load_plan(be, project, pid)
            if not plan or plan["owner"] != owner or plan["actor"] != actor:
                raise ValueError("This schedule proposal is unavailable in the signed-in project.")
        else:
            pid, plan = await preview(be, project, owner, actor, data)
            key = plan_key(project, pid)
            if not matches_plan_id(await be.get(key), project, pid):
                await history.note(be, project, key, plan)
        summary = plan["summary"]
        upcoming = next_occurrence(summary, dt.datetime.now(dt.timezone.utc))
        prior = None
        with suppress(ValueError):  # a damaged old plan must not stand in the way of a new one
            prior = await load_plan(be, project, binding["plan_id"]) if resource else None
        edited = schedule_health.differences(resource, action(prior, binding["plan_id"]), prior) if prior else []
        return {**summary, "plan_id": pid, "cadence": cadence(summary), "revises_existing": bool(plan.get("replaces") and (resource or not answered)),
                **({"changed_in_apify": schedule_health.changed_words(edited)} if edited else {}),
                "review_url": f"{site_address.SITE}/app/#/schedules?project={project}&plan={pid}",
                "planned_next_check": upcoming.isoformat() if upcoming else None}
    lost = binding if resource is None else {}
    if lost:
        binding = {}  # removed in Apify: only the person's next yes makes a new one, and that forgets this one
    if operation == "schedule_list":
        if not binding and not lost:
            return {"schedules": []}
        pid = (binding or lost)["plan_id"]
    else:
        allowed = {"plan_id", "confirmed"} | ({"schedule_id"} if operation != "schedule_apply" else set())
        if set(data) != allowed or data.get("confirmed") is not True:
            raise ValueError("Confirm the exact previewed plan before changing a schedule.")
        pid = data["plan_id"]
    plan = await load_plan(be, project, pid)
    if not plan or plan["owner"] != owner or plan["actor"] != actor:
        raise ValueError("Preview this schedule in the signed-in project first.")
    new_revision = operation == "schedule_apply" and binding.get("plan_id") != pid
    if operation == "schedule_resume" or new_revision:
        latest, fresh = await preview(be, project, owner, actor, plan["options"])
        # Resume validates the content of the active revision against the freshly derived plan.
        if operation == "schedule_resume":
            fresh["replaces"] = plan["replaces"]
            if plan.get("create_attempt"):
                fresh["create_attempt"] = plan["create_attempt"]
            old_store = plan["input"].get("project_store_id")
            if old_store and old_store == getattr(be, "project_store_id", None):
                fresh["input"]["project_store_id"] = old_store
            latest = si.fingerprint({k: v for k, v in fresh.items() if k != "options"})
        if latest != pid and fresh.get("create_attempt", 0) > plan.get("create_attempt", 0):
            raise ValueError("Apify declined that schedule creation. Preview and confirm it again after correcting the issue.")
        if latest != pid:
            raise ValueError("The project changed. Preview and confirm the new schedule.")
        if past_cutoff(plan["summary"]) or not has_remaining_occurrence(plan["summary"]):
            raise ValueError("No scheduled check remains before the last check date.")
    if operation == "schedule_list" and lost:
        return {"schedules": [await schedule_status(be, project, pid, plan, None, lost, answered=answered)]}
    if (new_revision or operation == "schedule_resume") and plan["input"].get("project_store_id"):
        from work_storage import require_private_project_store
        await require_private_project_store(be)
    if (new_revision or operation == "schedule_resume") and not isinstance(be, storage.MemoryBackend):
        if new_revision and binding and plan.get("replaces") != binding.get("plan_id"):
            raise ValueError("The active schedule changed. Preview again.")
        # Caller creates/opens the same named queues as the scheduler. Apify's resourcePicker
        # grants these exact IDs to the Limited run even when OAuth originally created them.
        if new_revision or plan.get("queue_grants"):
            grants = await private_queue_grants(be, project, owner, plan.get("queue_grants", {}),
                                                answers=bool(plan["input"]["arguments"].get("ai_import")))
            if grants != plan.get("queue_grants"):
                plan = {**plan, "queue_grants": grants}
                await history.note(be, project, storage.key(project, "schedule-queues", pid), grants)
    expected = action(plan, pid)
    if binding:
        revise = binding["plan_id"] != pid
        if revise and (operation != "schedule_apply" or plan["replaces"] != binding["plan_id"]):
            raise ValueError("The active schedule changed. Preview again.")
        if operation in ("schedule_pause", "schedule_resume") and binding["schedule_id"] != data["schedule_id"]:
            raise ValueError("Select this project's saved schedule.")
        prior = await load_plan(be, project, binding["plan_id"]) if revise else plan
        remote_already_revised = revise and matches(resource, expected, plan)
        # Edited in Apify: it is shown as it is, a pause still stops it, and only a yes to a whole plan writes that plan back.
        changed = not remote_already_revised and (not prior or not matches(resource, action(prior, binding["plan_id"]), prior))
        if revise:
            intent_key = storage.key(project, "schedule-revision", binding["plan_id"])
            if not remote_already_revised:
                await be.set(intent_key, pid)
                try:
                    resource = await client.schedule(resource.id).update(**as_confirmed(plan, expected))
                except Exception as err:
                    if getattr(err, "status_code", None) in (400, 401, 403, 404, 409, 422):
                        await be.delete(intent_key)
                    raise
            if not matches(resource, expected, plan):
                raise ValueError("Apify has not confirmed the revised schedule. Retry this exact plan.")
            binding = link(pid, resource)
            await be.set(binding_key, binding)
            await be.delete(intent_key)
        elif changed and operation == "schedule_apply":  # the plan they confirmed before, and never on when they paused it
            resource = await client.schedule(resource.id).update(**as_confirmed(plan, expected))
            if not matches(resource, expected, plan):
                raise ValueError("Apify has not confirmed the schedule. Try again.")
            binding = await starts_again(be, binding_key, binding)
        if (
            operation == "schedule_list"
            and allow_expiry
            and plan["summary"].get("stop_policy")
            and past_cutoff(plan["summary"])
            and resource.is_enabled
        ):
            try:
                resource = await client.schedule(resource.id).update(is_enabled=False)
            except Exception:
                # The signed-in reader can still see that outer starts remain enabled and pause in Console.
                pass
        if operation in ("schedule_pause", "schedule_resume"):
            enabled = operation == "schedule_resume"
            gate = storage.key(project, "schedule-paused", resource.id)
            if not enabled:
                await be.set(gate, True)
            was_on = resource.is_enabled
            if was_on != enabled or (enabled and changed):
                resource = await client.schedule(resource.id).update(
                    is_enabled=enabled, **(as_confirmed(plan, expected) if enabled and changed else {}))
            if enabled:
                if not matches(resource, expected, plan):
                    raise ValueError("Apify has not confirmed the schedule. Try again.")
                if not was_on or changed or await be.get(gate):
                    binding = await starts_again(be, binding_key, binding)
                await be.delete(gate)
    elif operation == "schedule_apply":
        resource, binding = await first_schedule(be, project, client, pid, plan, expected)
    elif lost:
        raise ValueError("This schedule was deleted in Apify. Turn it on again first.")
    else:
        raise ValueError("This project has no matching saved schedule.")
    row = await schedule_status(be, project, pid, plan, resource, binding)
    return {"schedules": [row]} if operation == "schedule_list" else row


async def pause_at_final_check(be, project, pid, plan, parent, local_time):
    summary = plan["summary"]
    if not summary.get("stop_policy") or not summary["stop_date"]:
        return None
    if not past_cutoff(summary) and next_occurrence(summary, local_time):
        return None
    try:
        async with schedule_lock(be, project):
            binding = await be.get(storage.key(project, "schedule")) or {}
            if binding.get("plan_id") != pid or binding.get("schedule_id") != parent.meta.schedule_id:
                return "schedule_changed"
            # This is the current verified scheduled run's client and its restricted grant. Only
            # disable its own exact action. A denied permission falls back to the signed-in view.
            ref = be.client.schedule(parent.meta.schedule_id)
            remote = await ref.get()
            if not remote or remote.user_id != parent.user_id or not matches(remote, action(plan, pid), plan):
                return "needs_signed_in_pause"
            if remote.is_enabled:
                remote = await ref.update(is_enabled=False)
            return "paused" if not remote.is_enabled else "needs_signed_in_pause"
    except Exception:
        return "needs_signed_in_pause"


CANNOT_SAVE_WHY = "Nothing was checked: Apify does not let this run save its results yet."
CANNOT_SAVE = CANNOT_SAVE_WHY + " Open Automatic checks in the Citebase dashboard and confirm the schedule again."
AI_LEFT_OUT = "The AI tools were not asked: the brand, the questions or the country changed after this schedule was confirmed."
MOVED = "Apify moved this check to another computer before the rest of it could start. The next check runs as planned."
CUT_SHORT = "Apify stopped this check before it was finished. What it had saved is kept, and the next check runs as planned."
NO_ANSWER = "Nothing was checked: Apify did not answer when this check started. The next check runs as planned."
MONTH_USED = "Nothing was checked: this schedule has used its monthly number of checks. It starts again next month."
DELETED = "deleted"  # a pause lets a running check finish; a delete stops what it has not paid for yet
STOPPED = "This project was deleted while its automatic check was running, so nothing more was started."
SAVE_TEST = "citebase-save-test"


async def ready_to_save(be, args):
    """Before a check pays for anything: write one small record to every store its results go to."""
    answers = (args.get("ai_import") or {}).get("managed_checks")
    if not answers and not (args.get("tracking") or {}).get("jobs"):
        return
    try:
        for store in (be, await be.private_store()) if answers else (be,):
            await store.set(SAVE_TEST, {"tested_at": dt.datetime.now(dt.timezone.utc).isoformat()})
    except Exception as err:
        cause = err.__cause__ if isinstance(err, ValueError) else err
        refused = cause is None or getattr(cause, "status_code", None) in (401, 403, 404)
        raise ValueError(CANNOT_SAVE if refused else NO_ANSWER) from None


async def still_wanted(be, project, schedule_id):
    """Asked right before every paid start, because one check can run for ten minutes."""
    binding, meta, gate = await asyncio.gather(*(be.get(storage.key(project, *part)) for part in (
        ("schedule",), ("meta",), ("schedule-paused", schedule_id))))
    planned = bool(_queue_grants.get())  # a hand-made Apify schedule has no saved plan to compare with
    if meta is None or gate == DELETED or (planned and (binding or {}).get("schedule_id") != schedule_id):
        raise ValueError(STOPPED)


async def begin(project, pid, args):
    """Compare the scheduled Actor input and platform-assigned occurrence to the confirmed project binding."""
    try:
        be = await storage.get_backend()
    except ValueError as err:
        raise ValueError(CANNOT_SAVE if str(err) == storage.NEEDS_GRANT else str(err)) from None
    binding = await be.get(storage.key(project, "schedule")) or {}
    plan = await load_plan(be, project, pid)
    if not plan or not binding or args != plan["input"]["arguments"]:
        raise ValueError("The scheduled input differs from the approved plan.")
    if plan.get("queue_grants", {}) != {**_queue_grants.get(), **storage._run_grants.get()}:
        raise ValueError("This run is missing the confirmed schedule's exact queue grants. Sign in and review the schedule in Citebase.")
    run_id = si.scheduled_run_id()
    parent = await be.client.run(run_id).get() if run_id else None
    if (
        not parent
        or parent.meta.origin != "SCHEDULER"
        or parent.meta.schedule_id != binding["schedule_id"]
        or not parent.meta.scheduled_at
        or parent.act_id != plan["actor"]
        or parent.user_id != plan["owner"]
    ):
        raise ValueError("This run does not match the approved Apify schedule.")
    when = parent.meta.scheduled_at.astimezone(dt.timezone.utc).replace(second=0, microsecond=0)
    summary = plan["summary"]
    key = storage.key(
        project,
        "schedule-events",
        when.strftime("%Y%m%dT%H%M%SZ") + "-" + si.fingerprint(binding["schedule_id"])[:10],
    )
    event = {
        "scheduled_at": when.isoformat(),
        "schedule_id": binding["schedule_id"],
        "plan_id": pid,
        "run_id": run_id,
        "status": "running",
        "checks": summary["checks_per_occurrence"],
    }
    previous = await be.get(key)
    stats = getattr(parent, "stats", None)
    resumed = any((getattr(stats, field, 0) or 0) > 0 for field in ("migration_count", "reboot_count", "restart_count", "resurrect_count"))
    managed = (args.get("ai_import") or {}).get("managed_checks")
    if (resumed and getattr(parent, "id", None) == run_id and previous
            and all(previous.get(k) == event[k] for k in ("plan_id", "schedule_id", "scheduled_at", "run_id"))):
        paid = await asyncio.gather(*(be.get(storage.key(project, "scheduled-runs", part + run_id)) for part in ("scheduled-", "tracking-")))
        if any(paid) and previous.get("status") in ("running", "partial", "failed", "completed"):
            return be, key, {**previous, "reconcile_only": True}
        if previous.get("status") == "running":
            return be, key, previous  # moved before it paid for anything: it simply goes on
    if binding.get("plan_id") != pid and await be.get(storage.key(project, "schedule-revision", binding["plan_id"])) == pid:
        # The person confirmed this change, and this very run shows that Apify made it: only its answer was lost.
        async with schedule_lock(be, project, PATIENCE):
            if await be.get(storage.key(project, "schedule")) == binding:
                binding = {**binding, "plan_id": pid}
                await be.set(storage.key(project, "schedule"), binding)
    if binding.get("plan_id") != pid:
        raise ValueError("The scheduled input differs from the approved plan.")
    if await be.get(storage.key(project, "schedule-paused", binding["schedule_id"])):
        raise ValueError("This project schedule is paused.")
    local_time = when.astimezone(ZoneInfo(summary["timezone"]))
    edited = False
    try:
        if not scheduled_day(summary, local_time.date()) or local_time.strftime("%H:%M") != summary.get("local_time", "08:00"):
            raise ValueError("This occurrence falls outside the approved schedule.")
        pause = await pause_at_final_check(be, project, pid, plan, parent, local_time)
        if pause:
            event["expiry_pause"] = pause
        if (
            summary["stop_date"]
            and max(local_time.date(), dt.datetime.now(local_time.tzinfo).date()).isoformat()
            > summary["stop_date"]
        ):
            raise ValueError("The approved stop date passed. No checks started.")
        await ready_to_save(be, args)
        if managed:
            import runner
            try:
                runner.confirmed_ai_checks(args["ai_import"], await history.load_project(project))
            except ValueError:  # an edit since then: the rest still runs, and only the rest is counted
                edited, event["checks"] = True, without_ai(args, summary)
        async with schedule_lock(be, project, PATIENCE):
            current = await be.get(storage.key(project, "schedule"))
            if current != binding or await be.get(storage.key(project, "schedule-paused", binding["schedule_id"])):
                raise ValueError("The schedule changed or paused before this check started.")
            now = dt.datetime.now(dt.timezone.utc)
            event["allowance_month"] = now.strftime("%Y-%m")
            event["reserved_after"] = await reserve(be, project, binding["schedule_id"], when, event["checks"],
                                                    summary["monthly_allowance"], charged_at=now, timezone=summary["timezone"],
                                                    full_set=summary["checks_per_occurrence"])
            await be.set(key, event)
    except DuplicateOccurrence:
        raise
    except ValueError as reason:
        # A duplicate cannot overwrite the original attempt's outcome.
        with suppress(Exception):  # a store that refuses this note too must not hide the reason
            if not await be.get(key):
                why = {"reason": CANNOT_SAVE_WHY, "fix": "confirm"} if str(reason) == CANNOT_SAVE else {
                    "reason": f"{reason} {AI_LEFT_OUT}", "fix": "confirm"} if edited else {"reason": str(reason)}
                await be.set(key, {**event, "status": "blocked", "checks": 0, **why})
        raise
    return be, key, event
