"""Do a project's automatic checks really run? One answer for every page, alert and assistant.

`judge` compares the plan the person confirmed with what Apify holds now and with the checks that were saved. It only
reads: it never starts, pauses or repairs anything. `fix` names the one step that puts it right, and each of those steps
still asks the person first."""

import datetime as dt
import json
import re
from zoneinfo import ZoneInfo

import work_schedules as ws

MARGIN = dt.timedelta(hours=1)  # a check may wait in line; after this it did not come
MOST_COUNTED = 60  # planned times looked at, two months of a daily check
MANY = 10  # the last 12 checks are read, so a longer row of failures is not counted exactly

NOT_STARTED = "The check planned for that day did not start, so nothing was saved. Confirm the schedule again to set it up fresh."
NONE_STARTED = "The checks planned since then did not start, so nothing was saved. Confirm the schedule again to set it up fresh."
LEFT_NOTHING = "Apify started the check, but it ended before it could save anything. Confirm the schedule again to set it up fresh."
NO_REASON = "The check stopped with an error, and no reason was saved."
IF_AGAIN = "If this keeps happening, confirm the schedule again to set it up fresh."
GONE = "It was deleted in Apify, so nothing runs on its own now. Your choices are still here."
UNANSWERED = "Apify did not answer, so Citebase cannot tell whether your checks are on. Try again in a moment."
UNCOUNTED = "Citebase could not count the checks of this month, so it cannot promise the next one. Try again in a moment."
CHANGED = "Its settings were changed in Apify."
CHANGED_WHILE_PAUSED = "It was also changed in Apify. Resuming puts back the plan you confirmed here."
ENDED = "The last day you chose has passed."
NONE_LEFT = "No more checks are planned before the last day you chose."
OTHER_TIME = "It now runs at another time"
OTHER_ZONE = "It now follows another time zone"
TOGETHER = "Two checks may now run at the same time."
MORE_STEPS = "It now also starts something else."
NOT_OURS = "It no longer starts Citebase."
OTHER_INPUT = "What it checks was changed."
OTHER_LIMITS = "How each check may run was changed."


def health(state, label, reason=None, *, since=None, failures=0, fix=None):
    """state: ok, waiting, missed, failed, stuck, gone, changed, paused or unknown. label: the words every page shows.
    failures: checks in a row that did not come or went wrong. fix: confirm, turn_on, restore, resume, retry or None."""
    return {"state": state, "label": label, "since": since, "reason": reason, "failures": failures, "fix": fix}


def moment(value):
    if isinstance(value, dt.datetime):
        return value if value.tzinfo else value.replace(tzinfo=dt.timezone.utc)
    try:
        return moment(dt.datetime.fromisoformat(str(value)))
    except ValueError:
        return None


def day(summary, when):
    """Dec 3, by the clock of the schedule."""
    local = moment(when).astimezone(ZoneInfo(summary["timezone"]))
    return f"{local:%b} {local.day}"


def clock(cron):
    """'Every Monday at 09:00' for a plain rule of Apify, None for one that has no short words."""
    rule = re.fullmatch(r"(\d{1,2}) (\d{1,2}) (\*|\d{1,2}) \* (\*|[0-7])", str(cron).strip())
    if not rule or (rule[3] != "*" and rule[4] != "*") or int(rule[1]) > 59 or int(rule[2]) > 23:
        return None
    when = {"local_time": f"{int(rule[2]):02d}:{int(rule[1]):02d}"}
    if rule[4] != "*":
        return ws.cadence({**when, "frequency": "weekly", "weekday": (int(rule[4]) - 1) % 7})
    return ws.cadence({**when, "frequency": "monthly", "month_day": int(rule[3])} if rule[3] != "*" else {**when, "frequency": "daily"})


def sent(step):
    """What a step sends to the run, or None when it cannot be read."""
    try:
        return json.loads((step.get("runInput") or {}).get("body") or "{}")
    except (AttributeError, TypeError, ValueError):
        return None


def differences(resource, expected, plan):
    """How the schedule in Apify differs from the confirmed plan, one sentence each. Empty when it is the same."""
    found, steps = [], ws._steps(resource)
    if resource.cron_expression != plan["cron"]:
        words = clock(resource.cron_expression)
        found.append(f"{OTHER_TIME}: {words}." if words else OTHER_TIME + ".")
    if resource.timezone != plan["summary"]["timezone"]:
        found.append(f"{OTHER_ZONE}: {resource.timezone}.")
    if not resource.is_exclusive:
        found.append(TOGETHER)
    mine = [s for s in steps if s.get("type") == expected["type"] and s.get("actorId") == expected["actorId"]]
    if not mine:
        return [*found, NOT_OURS]
    if len(steps) > 1:
        found.append(MORE_STEPS)
    if sent(mine[0]) != json.loads(expected["runInput"]["body"]):
        found.append(OTHER_INPUT)
    if any((mine[0].get("runOptions") or {}).get(k) != v for k, v in expected["runOptions"].items()):
        found.append(OTHER_LIMITS)
    return found


def changed_words(found):
    return " ".join([CHANGED, *found])


def counted_from(binding, remote, events, pid):
    """The moment after which every planned check counts: a check of this plan, or whatever started a new wait.

    That is the yes to this plan, a resume, or a change in Apify itself, such as switching it off and on again there. Apify
    does not move modified_at when a schedule runs (seen on live schedules, 27 Dec 2026). None: nothing is known."""
    own = next((e for e in events if e.get("plan_id") == pid), None)
    marks = [moment(binding.get("resumed_at")), moment(own["scheduled_at"] if own else binding.get("confirmed_at")),
             moment(getattr(remote, "modified_at", None))]
    if not binding.get("confirmed_at") and not binding.get("resumed_at"):  # confirmed before 0.5.22, which made no note of it
        marks += [moment(getattr(remote, "created_at", None)), moment(events[0]["scheduled_at"]) if events else None]
    return max((m for m in marks if m), default=None)


def missed_since(summary, start, now):
    """The planned times after `start` whose hour of grace is over."""
    times = []
    while start and len(times) < MOST_COUNTED:
        start = ws.next_occurrence(summary, start)
        if not start or start > now - MARGIN:
            break
        times.append(start)
    return times


def wrong(event):
    """What kind of trouble a check had, or None."""
    status = event.get("status")
    if event.get("unfinished"):
        return "stuck"
    if status in ("failed", "blocked"):
        return "failed"
    return "partly" if status == "partial" and event.get("fix") == "confirm" else None


def after_checks(summary, pid, binding, events, remote, now):
    """ok, waiting, missed, stuck or failed, from the checks of this schedule, newest first."""
    missed = missed_since(summary, counted_from(binding, remote, events, pid), now)
    if missed:
        first, ran = missed[0], moment(getattr(remote, "last_run_at", None))
        label = (f"Missed on {day(summary, first)}" if len(missed) == 1 else
                 f"Missed {'more than ' if len(missed) == MOST_COUNTED else ''}{len(missed)} checks since {day(summary, first)}")
        reason = LEFT_NOTHING if ran and ran >= missed[-1] - dt.timedelta(minutes=1) else NOT_STARTED if len(missed) == 1 else NONE_STARTED
        return health("missed", label, reason, since=first.isoformat(), failures=len(missed), fix="confirm")
    # An older plan's problem is not this one's. A used-up month is no failure, and it is over when the next one starts.
    mine = [e for e in events if e.get("plan_id") == pid and e.get("reason") != ws.MONTH_USED]
    if not mine:
        return health("waiting", "On", since=binding.get("confirmed_at"))
    kind = wrong(mine[0])
    if not kind:
        return health("ok", "On", mine[0].get("reason"), since=mine[0]["scheduled_at"])
    row = next((mine[:n] for n, e in enumerate(mine) if wrong(e) != kind), mine)
    times = f"{'more than ' + str(MANY) if len(row) > MANY else len(row)} times in a row"
    began = day(summary, row[0]["scheduled_at"])
    label = {"stuck": f"Did not finish {times}" if len(row) > 1 else f"Did not finish on {began}",
             "failed": f"Failed {times}" if len(row) > 1 else f"Failed on {began}",
             "partly": f"Partly finished on {began}"}[kind]
    reason = row[0].get("reason") or NO_REASON
    return health("stuck" if kind == "stuck" else "failed", label, reason if row[0].get("fix") == "confirm" else f"{reason} {IF_AGAIN}",
                  since=row[-1]["scheduled_at"], failures=len(row), fix="confirm")


def judge(plan, pid, binding, events, *, status, remote=None, found=(), resets=None, now=None):
    """The one answer. status: check_status of the row. found: what differs in Apify. remote: Apify's schedule, when read."""
    summary, now = plan["summary"], now or dt.datetime.now(dt.timezone.utc)
    if status == "unknown":
        return health("unknown", "Could not check with Apify", UNANSWERED, fix="retry")
    if status == "gone":
        return health("gone", "Deleted in Apify", GONE, fix="turn_on")
    if status == "changed":
        at = moment(getattr(remote, "modified_at", None))
        return health("changed", "Changed in Apify", changed_words(found), since=at.isoformat() if at else None, fix="restore")
    if status == "ended":
        return health("paused", "Ended", ENDED if ws.past_cutoff(summary) else NONE_LEFT, since=summary.get("stop_date"))
    if status == "paused":
        return health("paused", "Paused", CHANGED_WHILE_PAUSED if found else None, fix="resume")
    seen = after_checks(summary, pid, binding, events, remote, now)
    upcoming = ws.next_occurrence(summary, now) if status == "allowance_reached" else None
    if upcoming and upcoming < resets and seen["state"] in ("ok", "waiting"):  # a check of this month will be left out
        return health("paused", "Used up this month", f"This month's checks are used up. It starts again on {day({'timezone': 'UTC'}, resets)}.")
    if status == "allowance_unverified" and seen["state"] in ("ok", "waiting"):
        return health("unknown", "Could not count this month", UNCOUNTED, fix="retry")
    return seen


async def noted(be, project):
    """The same answer from the saved records alone, without asking Apify. None when nothing is confirmed or it is paused.

    It cannot know what happened in Apify itself, so whoever finds trouble here asks Apify before saying it."""
    binding = await be.get(ws.storage.key(project, "schedule")) or {}
    if not binding.get("plan_id") or not binding.get("schedule_id"):
        return None
    plan = await ws.load_plan(be, project, binding["plan_id"])
    if not plan or ws.past_cutoff(plan["summary"]) or await be.get(ws.storage.key(project, "schedule-paused", binding["schedule_id"])):
        return None
    mine = [e for e in await ws.events(be, project, limit=12) if e.get("schedule_id") == binding["schedule_id"]]
    return {**after_checks(plan["summary"], binding["plan_id"], binding, mine, None, dt.datetime.now(dt.timezone.utc)),
            "last": mine[0] if mine else None}
