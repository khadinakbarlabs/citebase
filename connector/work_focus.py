"""Prioritized, read-only view of a signed-in project's saved actions and findings."""
from __future__ import annotations

import asyncio
from collections import defaultdict
from datetime import date
from functools import lru_cache
from itertools import chain, islice
import re
from urllib.parse import unquote

import history
import next_step_proof
import saved_records
import site_todos
import storage
import work_actions
import work_insights

PRIORITIES = ("review", "overdue", "open", "opportunity")
SEVERITY = {"fail": 0, "warn": 1}
CHANNELS = ("technical", "answers", "off_page", "search")
DEFAULT_LIMIT = 5
MAX_LIMIT = 20
FOCUS_BATCH = 12  # to-dos in memory at one time, before each is made short
NOT_NOW = "The saved to-dos could not be read just now. Try again."
EMAIL = re.compile(r"[\w.+%-]+@[\w.-]+\.[\w-]+")
PHONE = re.compile(r"(?<!\w)(?:\+?\d[ .()\-]*){9,15}\d(?!\w)")
INLINE_URL = re.compile(r"https?://\S+", re.IGNORECASE)
UNSAFE_PLAIN = re.compile(r"[?#\\\x00-\x1f]")
ENCODED = re.compile(r"%[a-fA-F0-9]{2}")
SUMMARY_FIELDS = ("id", "title", "status", "finding_id", "page_url", "evidence_url", "due_date", "owner", "evidence",
                  "rationale", "acceptance_condition", "updated_at")
EDIT_FIELDS = ("after_title", "after_description", "technical_check")


def options(data):
    work_actions.valid_keys(data, {"limit", "priority"})
    limit = data.get("limit", DEFAULT_LIMIT)
    if isinstance(limit, str) and re.fullmatch(r"[1-9][0-9]?", limit):
        limit = int(limit)
    if type(limit) is not int or not 1 <= limit <= MAX_LIMIT:
        raise ValueError(f"Choose a whole-number limit from 1 to {MAX_LIMIT}.")
    if "priority" in data and data["priority"] not in PRIORITIES:
        raise ValueError("Choose review, overdue, open, or opportunity for priority.")
    return limit, data.get("priority")


def decoded(value):
    return unquote(unquote(value))


def has_contact(value):
    return ("@" in value and EMAIL.search(value)) or PHONE.search(value)


def safe_word(word):
    if "%" not in word:
        return word
    plain = decoded(word)
    if has_contact(plain) or ENCODED.search(plain):
        return "[contact removed]"
    return "[link]" if INLINE_URL.search(plain) else word


def excerpt(value, limit=160):
    if not isinstance(value, str):
        return ""
    clean = INLINE_URL.sub("[link]", value)
    if "%" in clean:
        clean = " ".join(safe_word(word) for word in clean.split())
    if "@" in clean:
        clean = EMAIL.sub("[contact removed]", clean)
    text = " ".join(PHONE.sub("[contact removed]", clean).split())
    return text if len(text) <= limit else text[:limit - 1].rstrip() + "…"


def source_url(value):
    return _source_url(value) if isinstance(value, str) else ""


@lru_cache(maxsize=32768)  # the pages AI tools cite are the same ones on every open
def _source_url(value):
    url = work_insights._url(value)
    if not url:
        return ""
    plain = decoded(url)
    if has_contact(plain) or ENCODED.search(plain) or UNSAFE_PLAIN.search(plain):
        return ""
    return url


async def latest_dated(be, keys, sound, left_out):
    """The newest record that can be read. The ones passed over on the way are named."""
    for key in sorted(keys, reverse=True):
        record, bad = sound(await be.get(key), key)
        left_out += bad
        if record:
            return record
    return None


def site_check(saved, key):
    """A site check that found something out. One that could not read the site is no evidence about it."""
    record, bad = saved_records.audit(saved, key)
    if record and record.get("status") == "unreadable":
        return None, [f"site check of {record['date']}"]
    return record, bad


async def evidence(be, slug, meta, left_out=None):
    """Read the latest audit/export and keep only the newest observed answer round.

    Older projects index rounds by first save, which can differ from the actual answer date
    after a backfill. Inspect each round once, eight at a time, without opening answer wording.
    """
    left_out = [] if left_out is None else left_out
    prefix = storage.key(slug, "runs") + "."
    panel, run_keys, audit_keys, search_keys = await asyncio.gather(
        be.get(storage.key(slug, "panel")), be.keys(prefix), be.keys(storage.key(slug, "audit") + "."),
        be.keys(storage.key(slug, "signal", "search") + "."))
    panel, bad = saved_records.panel(panel)
    left_out += bad
    prompt_ids = {q["prompt_id"] for q in panel}
    indexed = meta.get("snapshots") or {}
    found = {k[len(prefix):] for k in run_keys}
    audit, demand = await asyncio.gather(
        latest_dated(be, audit_keys, site_check, left_out),
        latest_dated(be, search_keys, lambda r, k: saved_records.dated(r, k, "search report"), left_out))
    labels = [*indexed, *sorted(found - set(indexed))]
    latest, latest_day, latest_rows = None, None, []
    for i in range(0, len(labels), 8):
        batch = labels[i:i + 8]
        values = await asyncio.gather(*(be.get(prefix + label) for label in batch))
        for label, rows in zip(batch, values):
            await asyncio.sleep(0)  # the other requests get their turn between two checks
            rows, bad = saved_records.answers(rows, label)
            left_out += bad
            # Answers to questions that were since removed or reworded are left out, as everywhere else.
            # A search for which Google showed no AI answer is no answer.
            rows = [r for r in rows if r["prompt_id"] in prompt_ids and not history.cl.no_answer(r)]
            if not rows:
                continue
            day = max((day for r in rows if (day := work_insights._date(r.get("date")))), default=None)
            day = day or work_insights._date(indexed.get(label))
            if day is None:
                left_out.append(f"date of the AI check {label}")
                continue
            if latest_day is None or day >= latest_day:
                latest, latest_day, latest_rows = label, day, rows
    dates = {latest: latest_day.isoformat()} if latest else {}
    project = {"slug": slug, "meta": {**meta, "snapshots": dates}, "panel": panel, "runs": latest_rows,
               "audits": [audit] if audit else []}
    findings = next_step_proof.of_findings(work_insights._opportunities(project, demand, {}), project, source_url, excerpt)
    return with_problems(findings, audit, slug)


def with_problems(findings, audit, slug):
    """Site findings with the place, the advice and the ids of every page of their problem. A check that came in the order to show its problems
    (score_version 2) keeps it; in older ones the serious problems come first."""
    problems = (audit or {}).get("problems") or []
    if work_insights.counted_way(audit or {}) < 2:
        problems = sorted(problems, key=lambda p: SEVERITY.get(p.get("level"), 2))
    known = {}
    for place, problem in enumerate(problems):
        check, urls = problem.get("check"), problem.get("example_urls") or []
        pages = [page for page in map(work_insights._url, urls) if page]
        known.setdefault(check, {"place": place, "how_to_fix": problem.get("how_to_fix"),
                                 "page_ids": [work_insights.site_finding_id(slug, check, page) for page in pages],
                                 **next_step_proof.with_lines(next_step_proof.of_problem(problem, [p for p in pages if source_url(p)]))})
    return [{**f, **known.get(f["title"], {})} if f["channel"] == "technical" else f for f in findings]


def action_summary(row):
    # The inbox needs edit presence and the latest check outcome, never full edits or revision histories.
    summary = {field: row.get(field) for field in SUMMARY_FIELDS}
    summary.update({field: bool(row.get(field)) for field in EDIT_FIELDS})
    check = row.get("recheck") or {}
    summary["recheck"] = {"status": check.get("status"), "checked_at": check.get("checked_at")}
    return summary


async def actions(be, slug, meta, left_out):
    key = work_actions.prefix(be, slug) + ".action"
    legacy = work_actions.legacy_actions(meta, key)
    rows = dict(legacy)
    # Older projects can have to-dos without a private work store or election queue.
    private = await be.existing_private_store()
    candidates = await private.keys(key + ".") if private is not None else []
    if not candidates:
        return rows.values()
    queue = None
    if not isinstance(be, storage.MemoryBackend):
        queue = await be.revision_queue(work_actions.REVISION_QUEUE)
        if queue is None:
            raise ValueError(NOT_NOW)
    reader = work_actions.RevisionStore(private, queue, "read")
    versions = defaultdict(list)
    for candidate in candidates:
        versions[candidate.rpartition(".v.")[0]].append(candidate)
    groups = iter(versions.values())
    while batch := list(islice(groups, FOCUS_BATCH)):
        for saved_key, row in await reader.entries(chain.from_iterable(batch)):
            if row is None:  # a staged record has no effect until its revision wins
                continue
            ident = row.get("id")
            if (not isinstance(ident, str) or not re.fullmatch(r"(?:act|legacy)-[a-f0-9]{32}", ident)
                    or saved_key != key + "." + ident):
                left_out.append("one to-do")
                continue
            rows[ident] = action_summary(work_actions.effective_legacy_action(work_actions.whole(row), legacy.get(ident)))
    return rows.values()


def action_item(action, today, finding):
    status = action["status"] if action["status"] in work_actions.STATES else "open"
    title = excerpt(action["title"]) or "To-do without a title"
    checked = action.get("recheck") or {}
    outcome = checked.get("status")
    if status in {"done", "skipped"} or outcome == "verified":
        return None
    due = action.get("due_date") if saved_records.is_day(action.get("due_date")) else None  # an odd date has no place in the order
    changes = [name for key, name in (("after_title", "title"), ("after_description", "description"),
                                       ("technical_check", "technical change")) if action.get(key)]
    if changes and action.get("page_url"):
        priority = "review"
        change = changes[0] if len(changes) == 1 else "page edit"
        if outcome == "mismatch":
            reason = "At least one value on the published page differed from the saved expectations at the last check."
            step = "Compare the published page with the saved edit and recheck it after correcting the difference."
        elif outcome:
            reason = f"The last check could not verify the saved {change}."
            step = "Inspect the saved page, then recheck it when its public HTML is available."
        elif status == "approved":
            reason = f"The approved {change} has no saved page verification yet."
            step = "Confirm that the edit was published, then recheck the saved page."
        else:
            reason = f"The action has a proposed {change} and a page where it can be verified."
            step = "Review the proposed edit against the saved page and approve or dismiss it."
    else:
        priority = "overdue" if due and due < today else "open"
        reason = (f"This action was due {due} and is still {status.replace('_', ' ')}." if priority == "overdue"
                  else f"The saved action is {status.replace('_', ' ')}.")
        note = excerpt(action.get("evidence") or action.get("rationale") or finding.get("reason"), 140)
        if note:
            reason += " " + note
        step = (excerpt(action.get("acceptance_condition")) or finding.get("next_step")
                or "Open the action, complete the task and record its outcome.")
    ident = action["id"]
    item = {"id": ident, "record_id": ident, "kind": "action", "section": "todo", "title": title,
            "priority": priority, "status": status, "reason": reason, "next_step": step}
    url = source_url(action.get("page_url")) or source_url(action.get("evidence_url")) or finding.get("evidence_url")
    if url:
        item["evidence_url"] = url
    item.update({name: value for name, value in {"finding_id": action.get("finding_id"), "check": finding.get("check"),
                                                 "prompt_id": finding.get("prompt_id")}.items() if value})
    item.update(next_step_proof.with_lines(next_step_proof.of_action(
        action, excerpt(action.get("evidence") or action.get("rationale"), 140), finding.get("proof") or [])))
    if due:
        item["due_date"] = due
    owner = action.get("owner")
    if owner and not has_contact(decoded(owner)) and not INLINE_URL.search(decoded(owner)):
        item["owner"] = excerpt(owner, 80)
    if (day := work_insights._date(checked.get("checked_at"))):
        item["observed_on"] = day.isoformat()
    elif finding.get("observed_on"):
        item["observed_on"] = finding["observed_on"]
    return item


def site_item(finding, slug, pages):
    """One problem of the site check, however many pages it is on. A single page is linked, more are on the site page."""
    check, detail = finding["title"], finding["suggested_action"]
    seen = "" if detail == "Inspect the affected page." else detail
    url = source_url(finding["evidence_url"]) if pages == 1 else ""
    return {"id": finding["id"], "record_id": finding["id"], "kind": "opportunity", "section": "evidence",
            "title": excerpt(site_todos.title(check)), "priority": "opportunity", "check": check,
            "reason": excerpt(site_todos.reason(check) or seen or "The latest site check found this."),
            "next_step": excerpt(site_todos.advice(check, finding.get("how_to_fix")) or "Fix it, then run the site check again.", 300),
            **({"observed_on": finding["observed_on"]} if finding.get("observed_on") else {}),
            "evidence_url": url or f"#/p/{slug}/site", **({"proof": finding["proof"]} if finding.get("proof") else {})}


def opportunity_item(finding, slug):
    ident, channel = finding["id"], finding["channel"]
    if channel == "technical":
        return site_item(finding, slug, 1)
    # Answer findings carry only an exact dataset URL constructed from a validated Apify ID.
    url = (finding["evidence_url"] if channel in {"answers", "off_page"} else source_url(finding["evidence_url"]))
    if not url and channel == "search":
        url = f"#/p/{slug}/traffic"
    reason = finding["source"] + " · " + finding["coverage"]
    step = finding["suggested_action"]
    item = {"id": ident, "record_id": ident, "kind": "opportunity", "section": "evidence", "title": excerpt(finding["job"]),
            "priority": "opportunity", "reason": excerpt(reason), "next_step": excerpt(step)}
    if finding.get("observed_on"):
        item["observed_on"] = finding["observed_on"]
    if url:
        item["evidence_url"] = url
    item.update({name: finding[name] for name in ("prompt_id", "proof") if finding.get(name)})
    return item


def finding_order(finding):
    severity = finding.get("place", SEVERITY.get(finding.get("severity"), 2))
    day = work_insights._date(finding.get("observed_on")) or date.min
    return (CHANNELS.index(finding["channel"]), -day.toordinal(), severity, -(finding.get("observations") or 0),
            finding["title"].casefold(), finding["id"])


def same_jobs(findings, by_finding):
    """Every id a to-do can be saved under, with the finding it is about: the finding's own, the plan item's, the whole
    problem's and the one of each of its pages."""
    names = {}
    for finding in findings:
        item = by_finding.get(finding["id"])
        whole = site_todos.finding_id(finding["title"]) if finding["channel"] == "technical" else finding.get("plan_id")
        for ident in filter(None, (whole, question_id(finding), *finding.get("page_ids", ()))) if item else ():
            names.setdefault(ident, item)
    return {**names, **by_finding}


def question_id(finding) -> str:
    """The name under which the page of a question saves its to-do (site/app/page-answers.js)."""
    return "question/" + finding["prompt_id"] if finding["channel"] == "answers" and finding.get("prompt_id") else ""


def still_open(findings, by_finding, saved, slug):
    """The findings no saved to-do is about, one per site problem. A to-do of the whole problem covers it, also when it is
    done or skipped. So does an open one of a single page; a finished one takes away only its own page."""
    linked = {row["finding_id"]: site_todos.is_open(row) for row in saved if row.get("finding_id")}
    problems, items = defaultdict(list), []
    for finding in findings:
        if finding["id"] in by_finding:
            if finding["channel"] == "technical":
                problems[finding["title"]] += [finding["id"], *finding.get("page_ids", [])]
            elif not linked.keys() & {finding["id"], finding.get("plan_id"), question_id(finding)}:
                items.append(by_finding[finding["id"]])
    first = {f["id"]: f for f in reversed(findings)}
    site = []
    for check, ids in problems.items():
        ids = list(dict.fromkeys(ids))
        left = [ident for ident in ids if ident not in linked]
        if left and not any(linked.get(ident) for ident in ids) and not any(site_todos.covers(row, check) for row in saved):
            site.append(site_item(first[next((ident for ident in left if ident in first), ids[0])], slug, len(ids)))
    return site + items


async def execute(project, operation, data):
    if operation != "project_focus":
        raise ValueError("Choose the project focus operation.")
    limit, selected = options(data)
    be = await storage.get_backend()
    meta = await be.get(storage.key(project, "meta"))
    if meta is None:
        raise ValueError("Choose an existing project in this account.")
    meta, left_out = saved_records.meta(meta, project)
    today = history.today()
    # A read that fails raises here and stays an error: only a record that arrived and makes no sense is left out.
    saved, findings = await asyncio.gather(actions(be, project, meta, left_out), evidence(be, project, meta, left_out))
    by_finding, findings, saved = {}, sorted(findings, key=finding_order), list(saved)
    for finding in findings:
        if finding["id"] not in by_finding:
            item = opportunity_item(finding, project)
            if item["title"] and item["reason"] and item["next_step"]:
                by_finding[finding["id"]] = item
    names = same_jobs(findings, by_finding)
    assigned = {row["id"] for row in saved if row.get("owner")}
    items = [item for action in saved if (item := action_item(action, today, names.get(action.get("finding_id"), {})))]
    # Of two alike the one saved last comes first: the To-do page (page-todo.js) sorts by the same rule.
    changed = {row["id"]: str(row.get("updated_at") or "") for row in saved}
    items.sort(key=lambda item: changed.get(item["id"], ""), reverse=True)
    items.sort(key=lambda item: (PRIORITIES.index(item["priority"]), item.get("due_date", "9999-12-31"),
                                 item["id"] not in assigned))
    # A saved action consumes its finding, including when the action is complete or dismissed.
    items.extend(still_open(findings, by_finding, saved, project))
    counts = dict.fromkeys(PRIORITIES, 0)
    for item in items:
        counts[item["priority"]] += 1
    matched = [item for item in items if not selected or item["priority"] == selected]
    return {"items": matched[:limit], "counts": counts, "total": len(items), "matched_total": len(matched), "as_of": today,
            **({"left_out": saved_records.noted(left_out)} if left_out else {})}
