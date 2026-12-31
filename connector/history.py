"""Project history: save results and audits, load them back, show trends.

All data goes through storage.get_backend(), i.e. into the running account's own store. Nothing here talks to
any other account. Rows are saved already normalised, so later reports reuse the same maths as fresh input.

Write order matters: everything is validated first, round records are written next and `meta` last. `meta` only
holds names, dates and brand details; the list of rounds is also read back from the `runs.*` keys, so a save that
stops half way never hides data that was written.
"""
from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
import datetime as dt
import difflib
import hashlib
import json
import logging
import re
from typing import Any
import urllib.parse

import big_work
import engine_report
import fact_checks
import history_view
import insights
import like_for_like
import open_todos
import rescore
import same_business
import saved_records
import scheduled_import
import shared_reads
import site_address
import storage as stg
import tools
import turns
import who
import wording
import brand_scope  # in scripts/, which `tools` above puts on the path
import site_verdict as sv

cl = tools.cl  # tools puts the shared scripts folder on the import path

log = logging.getLogger(__name__)
MAX_AUDIT_PROBLEMS = 40  # every problem a site check returns, so the next check can say what was fixed
MAX_AUDITS = 90
SCHEDULE_NAMES = ("Automatic checks still use the old brand details, so their next results will not be saved. Open Automatic "
                  "checks and save them again with the new details.")
SCORE_AGAIN = "The saved answers could not be scored again with these names yet. Save the brand once more to retry."
MAX_TEXT = 300
RECHECK_DAYS = 30
BRAND_KEYS = ("name", "domain", "competitors", "aliases", "site")
SETTINGS_KEYS = ("country", "language", "device", "frequency")  # asked once, then reused by every later check
# These values become Actor input and plan text, so only plain codes are accepted (never free text from a page).
SETTINGS_RULES = {"country": (r"[a-z]{2}", "a two-letter country code, for example 'gb'"),
                  "language": (r"[a-z]{2,3}(-[a-z0-9]{2,4})?", "a language code, for example 'en' or 'pt-br'"),
                  "device": (r"desktop|mobile|tablet", "'desktop', 'mobile' or 'tablet'")}
TODO_STATES = ("open", "done", "skipped")
MAX_TODO = 40
MOMENT = 3  # seconds a page may wait to put something away
_locks: dict[str, asyncio.Lock] = {}


def lock_for(slug: str) -> asyncio.Lock:
    """One at a time per project inside this process. A save needs `alone`, `saving` or `turn`: they cover every process."""
    return _locks.setdefault(slug, asyncio.Lock())


@asynccontextmanager
async def alone(be, slug: str, patience: float = turns.PATIENCE):
    """One save at a time per project, here and in every other process of the engine. A request that only reads waits for none."""
    if getattr(be, "read_only", False):
        yield
        return
    async with lock_for(slug), turns.turn(be, slug, patience):
        yield


DELETED = "This project was deleted, so nothing was saved."


@asynccontextmanager
async def saving(be, slug: str, patience: float = turns.PATIENCE):
    """The project's lock for a save that looked the project up before it had to wait. When the project was deleted in the
    meantime nothing is written: a record left behind would turn up in a new project of the same name."""
    async with alone(be, slug, patience):
        if not getattr(be, "read_only", False) and await be.get(stg.key(slug, "meta")) is None:
            raise ValueError(DELETED)
        yield


async def in_passing(be, slug: str, work):
    """(True, what `work()` returns) when the project's turn is to be had within a moment, else (False, None). For a page that
    would also put something away, and has to open either way."""
    if getattr(be, "read_only", False) or stg._read_only.get() or lock_for(slug).locked():
        return False, None
    try:
        async with saving(be, slug, MOMENT):
            return True, await work()
    except Exception as error:  # a busy project, an account that takes no more writes, Apify out of reach: the page still reads
        if str(error) not in (turns.BUSY, turns.TOO_SLOW, DELETED):
            log.warning("A page could not put something away: %s", type(error).__name__)
        return False, None


@asynccontextmanager
async def turn(slug: str, create: bool = True):
    """The project's lock for a save that may also make the project, with the main record as it is now. `create`: False when
    the project was there as the request came in, so one that was deleted since is not made again."""
    be = await stg.get_backend()
    async with alone(be, slug):
        meta = await be.get(stg.key(slug, "meta"))
        if meta is None and not create:
            raise ValueError(DELETED)
        yield be, meta if meta is None else saved_records.meta(meta, slug)[0]


async def note(be, slug: str, key: str, value) -> None:
    """A running check's own note. A project that was deleted in the meantime keeps none, and the check ends here. Silence is
    not a delete: what the note is about may be paid for already, so then it is kept."""
    async def gone() -> bool:
        try:
            return await be.get(stg.key(slug, "meta")) is None
        except Exception as err:
            log.warning("Could not look up the project of a note: %s", type(err).__name__)
            return False
    if await gone():
        raise ValueError(DELETED)
    await be.set(key, value)
    if await gone():  # deleted while the note was on its way
        await be.delete(key)
        raise ValueError(DELETED)


def today() -> str:
    return dt.date.today().isoformat()


def _by_id(panel: list[dict]) -> dict[str, dict]:
    return {p["prompt_id"]: p for p in panel}


def _text(value: Any, limit: int = MAX_TEXT) -> str:
    return str(value if value is not None else "")[:limit]


MAX_BRAND_LIST = 20  # competitors, and other names of the brand
BRAND_LISTS = {"competitors": "competitors", "aliases": "other names for the brand"}


def clean_brand(brand: dict | None) -> dict:
    """The brand as it is stored. What a too long list loses here is named by brand_left_out()."""
    out: dict[str, Any] = {}
    for key in BRAND_KEYS:
        value = (brand or {}).get(key)
        if key in BRAND_LISTS:
            if isinstance(value, list):
                out[key] = [_text(v, 80) for v in value if v][:MAX_BRAND_LIST]
        elif value:
            out[key] = _text(value, 200)
    return out


def brand_left_out(brand: dict | None) -> list[str]:
    """One sentence for each list of the brand that is longer than a project keeps, naming what was not saved."""
    said = []
    for key, words in BRAND_LISTS.items():
        value = (brand or {}).get(key)
        rest = [_text(v, 80) for v in value if v][MAX_BRAND_LIST:] if isinstance(value, list) else []
        if rest:
            more = f" and {len(rest) - MAX_BRAND_LIST} more" if len(rest) > MAX_BRAND_LIST else ""
            said.append(f"A project keeps up to {MAX_BRAND_LIST} {words}. Not saved: {', '.join(rest[:MAX_BRAND_LIST])}{more}. "
                        "To keep one of these, take another off the list and save again.")
    return said


def clean_settings(settings: dict | None) -> dict:
    """Country, language, device and check frequency as short plain text. Unknown keys are dropped."""
    if not isinstance(settings, dict):
        return {}
    out = {key: _text(settings[key], 40).strip().lower() for key in SETTINGS_KEYS if settings.get(key)}
    for key, (pattern, example) in SETTINGS_RULES.items():
        if key in out and not re.fullmatch(pattern, out[key]):
            raise ValueError(f"settings.{key} must look like {example}.")
    if out.get("frequency") and out["frequency"] not in tools.FREQUENCIES:
        raise ValueError(f"settings.frequency must be one of: {', '.join(tools.FREQUENCIES)}. Example: 'monthly'.")
    return out


def clean_todo(todo: list[dict] | None) -> list[dict]:
    """To-do updates: [{step, status}] with status open, done or skipped. Raises ValueError for anything else."""
    if not todo:
        return []
    if not isinstance(todo, list) or len(todo) > MAX_TODO:
        raise ValueError(f"Send at most {MAX_TODO} to-do items, each like {{\"step\": \"Add a sitemap\", \"status\": \"done\"}}.")
    out = []
    for n, raw in enumerate(todo, 1):
        step = _text((raw or {}).get("step") if isinstance(raw, dict) else "", 200).strip()
        status = str((raw or {}).get("status") or "open").strip().lower() if isinstance(raw, dict) else ""
        if not step or status not in TODO_STATES:
            raise ValueError(f"To-do item {n} needs a 'step' (plain words) and a 'status' of {', '.join(TODO_STATES)}.")
        out.append({"step": step, "status": status, "updated": today()})
    return out


def merge_todo(current: list[dict], updates: list[dict]) -> list[dict]:
    """Updates replace the item with the same step text; new steps are added; the newest MAX_TODO are kept."""
    merged = {item["step"].lower(): item for item in current if isinstance(item, dict) and item.get("step")}
    for item in updates:
        merged[item["step"].lower()] = item
    return list(merged.values())[-MAX_TODO:]


def similar_names(slug: str, known: list[str]) -> list[str]:
    """Saved project names that look like a misspelling of `slug` (never `slug` itself)."""
    return difflib.get_close_matches(slug, [k for k in known if k != slug], n=3, cutoff=0.8)


def has_time(stamp: Any) -> bool:
    """True for a full timestamp such as '2026-11-06T10:00:00Z'. A bare date is not enough to tell two repeats apart."""
    text = str(stamp or "")
    return len(text) > 10 and (":" in text)


def answer_key(row: dict) -> tuple:
    """What makes two saved answers the same answer: question, engine, exact time and where it was asked from."""
    return (row["prompt_id"], row["platform"], row.get("answered_at"), row.get("country") or "",
            row.get("language") or "", row.get("device") or "")


def resent_sources(existing: list[dict], new_rows: list[dict]) -> set[str]:
    """Finished runs whose answers this round already holds. A round's rows are stored in one write, so a run is either
    fully there or not there at all: seeing one of its answers means a repeated import has nothing left to add."""
    held = {r.get("source_dataset_id") for r in existing} - {None}
    return held & {r.get("source_dataset_id") for r in new_rows}


def clean_experiments(experiments: list[dict] | None) -> list[dict]:
    if not experiments:
        return []
    if len(experiments) > tools.MAX_EXPERIMENTS:
        raise ValueError(f"Send at most {tools.MAX_EXPERIMENTS} changes at a time.")
    out = []
    for n, raw in enumerate(experiments, 1):
        if not isinstance(raw, dict) or not str(raw.get("action") or "").strip():
            raise ValueError(f"Change {n} needs an 'action' (what you changed, in plain words).")
        row = {k: _text(raw.get(k), 500) for k in cl.EXP_COLS if raw.get(k) is not None}
        row["date"] = row.get("date") or today()
        if not row.get("recheck_after") and (shipped := cl.parse_date(row["date"])):
            row["recheck_after"] = (shipped + dt.timedelta(days=RECHECK_DAYS)).isoformat()  # same default as the CLI
        out.append(row)
    return out


TRUST_NAMES = ("about", "contact", "privacy", "terms")


def _whole(value: Any) -> int | None:
    return value if isinstance(value, int) and not isinstance(value, bool) and value >= 0 else None


# The parts of an address that tell two pages apart. Everything else after the '?' may be somebody's key, so it is not kept.
_PAGE_PART = re.compile(r"(?:page|p|pg|paged|page_id|id|pid|cat|category|product|product_id|post|lang|hl|locale|section|topic|tag|sort|colou?r|size)=[\w.+-]{1,20}", re.I)
_ADDRESS = re.compile(r"https?://[^\s\"'<>]+", re.I)


def _bare_address(value: str) -> str:
    """The address without sign-in details, without what follows '#', and with only the known parts after '?'."""
    url = urllib.parse.urlsplit(value)
    kept = "&".join(part for part in url.query.split("&") if _PAGE_PART.fullmatch(part))
    return urllib.parse.urlunsplit((url.scheme, url.netloc.rpartition("@")[2], url.path, kept, ""))


def _bare_text(value: Any, limit: int) -> str:
    """Text of a check. An address inside it is kept like any other address."""
    def bare(hit: re.Match) -> str:
        try:
            return _bare_address(hit[0]) if re.search(r"[?#@]", hit[0]) else hit[0]
        except ValueError:
            return ""
    return _text(_ADDRESS.sub(bare, str(value)) if isinstance(value, str) else value, limit)


def _page_urls(values: Any, limit: int) -> list[str]:
    """Addresses of the checked website, as they were read. Unlike a source link, such a page may have no secure version or
    an address with a question mark."""
    out: list[str] = []
    for value in (values if isinstance(values, list) else [])[:60]:
        if not isinstance(value, str) or len(value) > 500 or any(c.isspace() or c == "\\" or ord(c) < 32 for c in value):
            continue
        try:
            url = urllib.parse.urlsplit(value)
            safe = url.scheme in ("http", "https") and "." in (url.hostname or "") and not url.username and not url.password
            bare = _bare_address(value)
        except ValueError:
            continue
        if safe and bare not in out:
            out.append(bare)
        if len(out) == limit:
            break
    return out


def _rows(value: Any) -> list:
    return value if isinstance(value, list) else []


def _found(rows: Any) -> list[dict]:
    """What a check saw on a page: {url, text}. A row without a safe address or without text is left out."""
    good = [r for r in (rows if isinstance(rows, list) else [])[:sv.MAX_FOUND] if isinstance(r, dict)]
    pairs = [(_page_urls([r.get("url")], 1), _bare_text(r.get("text"), sv.MAX_FOUND_TEXT)) for r in good]
    return [{"url": urls[0], "text": text} for urls, text in pairs if urls and text]


def same_scale(one: dict | None, other: dict | None) -> bool:
    """Whether two site checks counted their score the same way. Checks saved before the versions were named are version 1."""
    return one is not None and other is not None and (one.get("score_version") or 1) == (other.get("score_version") or 1)


def clean_audit(audit: Any) -> dict:
    """Keeps only the fields reports use, with safe types and sizes. Raises ValueError for anything else."""
    if not isinstance(audit, dict):
        raise ValueError("audit must be the result object returned by audit_site, passed as is.")
    score = audit.get("health_score")
    if score is not None:
        if isinstance(score, bool) or not isinstance(score, (int, float)) or not 0 <= score <= 100:
            raise ValueError("audit.health_score must be a number from 0 to 100. Pass the audit_site result unchanged.")
        score = int(round(score))

    def numbers(value: Any, limit: int) -> dict[str, int | None]:
        if not isinstance(value, dict):
            return {}
        return {_text(k, 40): (int(v) if isinstance(v, (int, float)) and not isinstance(v, bool) else None)
                for k, v in list(value.items())[:limit]}

    problems = []
    for p in _rows(audit.get("problems"))[:MAX_AUDIT_PROBLEMS]:
        if isinstance(p, dict):
            problems.append({"check": _text(p.get("check"), 120), "detail": _bare_text(p.get("detail"), MAX_TEXT),
                             "level": _text(p.get("level"), 10), "area": _text(p.get("area"), 30),
                             "example_urls": _page_urls(p.get("example_urls"), sv.MAX_URLS),
                             "money": p.get("money") is True, "critical": p.get("critical") is True,
                             # None is the whole site. A check from before 0.5.20 never said, so nothing is written for it.
                             **({"pages": p["pages"]} if "pages" in p and (p["pages"] is None or _whole(p["pages"]) is not None) else {}),
                             "found": _found(p.get("found")),
                             **({"names": names} if (names := [n for n in _rows(p.get("names")) if n in TRUST_NAMES]) else {}),
                             **({"how_to_fix": _text(p["how_to_fix"])} if p.get("how_to_fix") else {})})
    pages = audit.get("pages_checked")
    passed = audit.get("passed") if isinstance(audit.get("passed"), list) else []
    return {"site": _text(audit.get("site"), 200), "health_score": score, "subscores": numbers(audit.get("subscores"), 10),
            "counts": numbers(audit.get("counts"), 5),
            "pages_checked": int(pages) if isinstance(pages, (int, float)) and not isinstance(pages, bool) else None,
            "status": _text(audit.get("status") or "ok", 12), "score_version": _whole(audit.get("score_version")) or 1,
            "notes": [{"kind": _text(n.get("kind"), 30), "text": _bare_text(n.get("text"), 300), **({"to": _bare_text(n["to"], 300)} if n.get("to") else {})}
                      for n in _rows(audit.get("notes"))[:6] if isinstance(n, dict)],
            "problems": problems, "passed": [_text(name, 120) for name in passed[:120]],
            "key_pages": _page_urls(audit.get("key_pages"), 10)}


def compare_audits(previous: dict | None, record: dict) -> dict | None:
    """What changed since the last site check: problems that are gone, new ones, and ones still open.

    A problem counts as fixed only when the newer check ran that check and it passed. A check that simply did not
    run this time (fewer pages read, or an older record without a pass list) is left out instead of being called fixed."""
    if not previous:
        return None
    before = [p["check"] for p in previous.get("problems") or [] if p.get("check")]
    now = [p["check"] for p in record.get("problems") or [] if p.get("check")]
    passed = set(record.get("passed") or [])
    out = {"since": previous.get("date"),
           "fixed": [c for c in before if c in passed],
           "new": [c for c in now if c not in before],
           "still_open": [c for c in now if c in before]}
    if not same_scale(previous, record):
        return {**out, "fixed": [], "new": [], "note": "The checks themselves changed since the earlier one, so what is new or fixed "
                                                       "cannot be told apart this time. The next check will show it."}
    if "passed" not in previous:
        # Checks saved by older versions kept only their first ten problems, so a problem missing from that list
        # may simply not have been stored. Say so instead of calling it new.
        out["new"] = []
        out["note"] = ("The earlier check was saved in a shorter form, so new problems cannot be told apart this "
                       "time. The next check will show them.")
    return out


def project_names(keys: list[str]) -> list[str]:
    """Names of the saved projects. Its main record makes a project: records without one are left over from a delete or
    belong to a copy that has not finished."""
    return sorted(k[len(stg.KEY_PREFIX):-len(".meta")] for k in keys if k.endswith(".meta") and k.count(".") == 2)


async def list_projects() -> list[str]:
    be = await stg.get_backend()
    return project_names(await be.keys(stg.KEY_PREFIX))


def unknown_project(slug: str, known: list[str]) -> str:
    """One plain sentence for a project name that is not saved, with the closest saved names first."""
    close = similar_names(slug, known)
    listed = close + [k for k in known if k not in close]
    hint = f"Did you mean '{close[0]}'? " if close else ""
    return (f"No saved project called '{slug}'. {hint}" + (f"Saved projects: {', '.join(listed[:10])}. " if listed else "")
            + "Save results first with save_results, or check the name.")


async def setup_competitors(be, slug):
    prefix = stg.key(slug, "setup", "competitors") + "."
    keys = await be.keys(prefix)
    if not keys:
        return 0, []
    latest = max(keys)
    return int(latest[len(prefix):]), await be.get(latest)


async def with_setup_competitors(be, slug, meta):
    revision, names = await setup_competitors(be, slug)
    known = meta.get("_competitors_revision")
    if revision > (known if type(known) is int else 0):
        brand = meta.get("brand") if isinstance(meta.get("brand"), dict) else {}
        return {**meta, "brand": {**brand, "competitors": names}}
    return meta


async def first_panel(be, slug, proposed, *, created=False):
    """Elect a single immutable baseline before writing rounds or exposing it to older readers.

    A new project (`created`) has no questions yet: a list that is there was left by a first save that was cut off."""
    from work_actions import JUST_SAVED, RevisionStore, prefix, tag
    key = stg.key(slug, "panel")
    existing = None if created else await be.get(key)
    if existing:
        return existing
    token = tag(json.dumps(proposed, ensure_ascii=True, sort_keys=True))
    candidate = stg.key(slug, "setup", "panel", token)
    await be.set(candidate, proposed)
    if isinstance(be, stg.ApifyBackend) and not hasattr(be, "revision_queue"):
        from work_storage import run_revision_queue
        revisions = RevisionStore(be, await run_revision_queue(be, "citebase-work-revisions-v1"), token)
    else:
        revisions = await RevisionStore.open(be, be, token)

    async def unfinished():
        return await be.get(stg.key(slug, "meta") if created else key) is None
    winner = await revisions.elect(prefix(be, slug) + ".first-panel", token, unfinished)
    if created and not await unfinished():
        raise ValueError(JUST_SAVED)  # another process made the project meanwhile: these are not its questions
    baseline = proposed if winner == token else await be.get(stg.key(slug, "setup", "panel", winner))
    if not baseline:
        raise ValueError("The elected comparison questions could not be read. Retry the save.")
    await be.set(key, baseline)
    return baseline


async def drop_leftovers(be, slug, made_meanwhile=None):
    """A first save that was cut off can have left records under this name. None of them belongs to the project that is made
    now, so they go before it takes its turn. A first save that began just now may still be running in another process: it
    keeps what it wrote."""
    from work_actions import JUST_SAVED, RevisionStore, prefix
    from work_halves import in_batches
    from work_restore import nothing_loads
    await nothing_loads(be, slug)
    lists, old = stg.key(slug, "setup", "panel") + ".", await be.keys(stg.key(slug, ""))
    if stg.key(slug, "meta") in old:
        raise ValueError(made_meanwhile or JUST_SAVED)  # another process made the project: its records are not left over
    left = [key for key in old if not key.startswith(lists)]
    if left:
        receipts = await RevisionStore.open(be, be, "leftover")
        if not any([await receipts.under_way(prefix(be, slug) + name) for name in (".create", ".first-panel")]):
            await in_batches(left, be.delete)


async def _require_project(slug: str) -> dict:
    """The project's own record, every part in its right shape."""
    return saved_records.meta(await _saved_project(slug), slug)[0]


async def saved_panel(be, slug: str) -> list[dict]:
    """The questions the project tracks, as every page and every price reads them: one nobody can read does not count.
    Stops when there is a list and nothing in it can be read, because nobody could compare anything with it."""
    raw = await be.get(stg.key(slug, "panel"))
    good, _ = saved_records.panel(raw)
    if raw and not good:
        raise ValueError(NO_QUESTIONS_READ)
    return good


NO_QUESTIONS_READ = ("The saved questions of this project cannot be read, so nothing was saved. Load a backup of the project under "
                     "another name, or start a new project with the same questions.")


async def _saved_project(slug: str) -> dict:
    be = await stg.get_backend()
    meta = await be.get(stg.key(slug, "meta"))
    if meta is None:
        raise ValueError(unknown_project(slug, await list_projects()))
    if not isinstance(meta, dict) or not meta:
        raise saved_records.Unreadable(slug)
    return await with_setup_competitors(be, slug, meta)


def check_frozen(stored_panel: list[dict] | None, panel_rows: dict[str, dict]) -> None:
    """Refuses a question list that differs from the one already saved for the project."""
    if stored_panel and cl.panel_hash(_by_id(stored_panel)) != cl.panel_hash(panel_rows):
        raise ValueError("This project's question list is frozen: results are only comparable while the "
                         "questions stay identical. Use a new project name for a different list.")


async def save_results(project: str, runs: list[dict], panel: list[dict] | None = None,
                       experiments: list[dict] | None = None, brand: dict | None = None,
                       replace: bool = False, append: bool = False, settings: dict | None = None,
                       todo: list[dict] | None = None, source_ids: list[str] | None = None, *, create_only: bool = False,
                       create: bool = True, imported: bool = False, asked: dict | None = None) -> dict:
    """`create`: False when the project was there as the request came in, so one that was deleted since is not made again.
    `asked`: the brand the answers were asked for, when it was edited while an automatic check waited for them."""
    slug = stg.clean_slug(project)
    async with turn(slug, create):
        return await _save_results(slug, runs, panel, experiments, brand, replace, append, settings, todo,
                                   source_ids, create_only, imported, asked, project)


async def _save_results(slug: str, runs: list[dict], panel: list[dict] | None, experiments: list[dict] | None,
                        brand: dict | None, replace: bool, append: bool, settings: dict | None = None,
                        todo: list[dict] | None = None, source_ids: list[str] | None = None, create_only: bool = False,
                        imported: bool = False, asked: dict | None = None, project: str | None = None) -> dict:
    """`project`: its name as the caller wrote it."""
    be = await stg.get_backend()
    meta = await be.get(stg.key(slug, "meta"))
    created = meta is None
    exists_message = f"Project '{slug}' already exists. Open it or choose a different project name."
    if create_only and not created:
        raise ValueError(exists_message)
    if not created:
        meta, _ = saved_records.meta(meta, slug)
        same_business.check(slug, project or slug, meta.get("brand"), brand)
    others = [p for p in await list_projects() if p != slug] if created else []
    if created and len(others) >= stg.MAX_PROJECTS:
        raise ValueError(f"You already have {stg.MAX_PROJECTS} saved projects. Reuse one of them.")
    # Only a save of questions or answers needs a list that can be read.
    stored_panel = (None if created else await saved_panel(be, slug) if panel or runs
                    else saved_records.panel(await be.get(stg.key(slug, "panel")))[0])
    if panel:
        panel_rows = tools.normalise_panel(panel)
        check_frozen(stored_panel, panel_rows)
    elif stored_panel:
        panel_rows = _by_id(stored_panel)
    elif runs:
        raise ValueError("Send the question list (panel) the first time you save results for a project. It can also be "
                         "saved on its own, before any results, so the first round can be imported instead of retyped.")
    else:
        panel_rows = {}
    # clean round names BEFORE checking for repeats, so '2026 12' and '2026-12' cannot sneak in as two rounds
    cleaned = [{**r, "snapshot": stg.clean_part(r.get("snapshot"))} for r in runs]
    rows = tools.normalise_runs(cleaned, panel_rows) if runs else []
    if imported:
        for row, raw in zip(rows, cleaned):
            if raw.get("said"):
                row["said"] = raw["said"]
    if source_ids:
        for row, raw in zip(rows, cleaned):
            if raw.get("source_dataset_id") in source_ids:
                row["source_dataset_id"] = raw["source_dataset_id"]
    new_experiments = clean_experiments(experiments)
    new_brand = clean_brand(brand)
    new_settings = clean_settings(settings)
    new_todo = clean_todo(todo)
    if not (rows or panel or new_experiments or new_brand or new_settings or new_todo):
        raise ValueError("Nothing to save: send results (runs), the question list (panel), brand details, settings, "
                         "to-do updates or logged changes.")

    groups: dict[str, list[dict]] = {}
    for r in rows:
        groups.setdefault(r["snapshot"], []).append(r)
    by = who.current()
    meta = meta or {"project": slug, "created": today(), "brand": {}, "snapshots": {}, "by": by}
    known = set(meta["snapshots"]) | {k[len(stg.key(slug, "runs")) + 1:] for k in await be.keys(stg.key(slug, "runs") + ".")}
    if len(known | set(groups)) > stg.MAX_SNAPSHOTS:
        raise ValueError(f"A project can hold {stg.MAX_SNAPSHOTS} rounds and this one is full. Nothing was saved. "
                         "Start a new project with the same question list and brand (for example the same name with "
                         "the year added); the old one stays readable for comparison.")

    known_brand = same_business.after(meta.get("brand", {}), new_brand, {**meta.get("brand", {}), **new_brand})
    judged_as = rescore.signature(asked or known_brand)  # what the answers in this save were judged with
    had_rounds = bool(meta["snapshots"])

    # 1) validate every round and build what will be written; nothing is stored yet
    to_write: dict[str, list[dict]] = {}
    notes: list[str] = []
    answer_records: dict[str, tuple[str, dict]] = {}
    unread: dict[str, list] = {}  # answers nobody can read stay where they are
    resent: dict[str, set[str]] = {}  # rounds that already hold every answer sent: only the project record may need them
    for label, new_rows in groups.items():
        existing = None if created else await be.get(stg.key(slug, "runs", label))  # a new project has none: see drop_leftovers
        unread[label] = [] if replace else saved_records.unread(existing, label)
        existing, _ = saved_records.answers(existing, label)
        held = resent_sources(existing, new_rows) if not replace else set()
        if held and all(r.get("source_dataset_id") in held for r in new_rows):
            # The same finished runs again, for example after an import that was cut off between the two writes below.
            notes.append(f"Round '{label}': {len(new_rows)} answers were already saved and were not added again.")
            resent[label] = held
            continue
        # A round left with answers only to questions that were since removed or reworded reads as empty everywhere,
        # so new answers join it. Refusing them here would fail after the paid check has already run.
        retired_only = bool(existing) and not any(r.get("prompt_id") in panel_rows for r in existing)
        if existing and not (append or replace or retired_only):
            raise ValueError(f"Round '{label}' already has saved results. Pass append=true to add more repeats, or "
                             "replace=true to overwrite it. Nothing was saved.")
        if existing and (append or retired_only) and not replace:
            top: dict[tuple[str, str], int] = {}
            for r in existing:
                k = (r["prompt_id"], r["platform"])
                top[k] = max(top.get(k, 0), int(r["repeat"]))
            # The same answers sent twice (a retry after a slow save) must not count twice: an answer already saved
            # for this question and engine at the same moment is left out.
            seen = {answer_key(r) for r in existing if has_time(r.get("answered_at"))}
            fresh = [r for r in new_rows if r.get("source_dataset_id") not in held
                     and not (has_time(r.get("answered_at")) and answer_key(r) in seen)]
            if len(fresh) < len(new_rows):
                notes.append(f"Round '{label}': {len(new_rows) - len(fresh)} answers were already saved and were not "
                             "added again.")
            if not fresh:
                continue
            notes += [f"Round '{label}': {w}" for w in cl.context_warnings(
                cl.round_context(existing, label), cl.round_context(fresh, label), "saved", "new",
                "between the saved answers and these new ones", "the saved answers", "the new answers")]
            if any(r.get("prompt_id") not in panel_rows for r in existing) and any(r.get("prompt_id") in panel_rows for r in fresh):
                notes.append(f"Round '{label}' also holds answers to questions that are no longer asked. Its number counts "
                             "both. Use a new round name to keep the older number as it was.")
            new_rows = existing + [{**r, "repeat": int(r["repeat"]) + top.get((r["prompt_id"], r["platform"]), 0)}
                                   for r in fresh]
        if any(r.get("answer_text") for r in new_rows):
            # Write each batch under its own key so readers of earlier rows still see the matching wording.
            text: dict[str, str] = {}
            saved_rows = []
            for row in new_rows:
                if row.get("answer_text"):
                    row = dict(row)
                    ref = fact_checks.answer_id(row)
                    text[ref] = row.pop("answer_text")
                    row["answer_ref"] = ref
                    if row.get("quote"):  # wording, so it is kept with the answer and not in the row
                        text[fact_checks.quote_ref(ref)] = row["quote"]
                    if imported or row.get("source_dataset_id"):  # judged by Citebase, not by a person
                        # `said` is the check's own verdict, before the wording of the answer was read.
                        said = row.get("said") or row
                        row["check"] = {**{f: said.get(f) for f in rescore.FIELDS}, "names": judged_as["names"],
                                        **({"in_full": 1} if cl.read_in_full(row) else {}),
                                        **({"cited": int(said["cited"])} if said.get("cited", row["cited"]) != row["cited"] else {})}
                saved_rows.append(row)
            encoded = json.dumps(text).encode()
            if len(encoded) > 8_000_000:
                raise ValueError("This batch is too large to store with the answer text. Import fewer datasets at once.")
            record = stg.key(slug, "answers", label, hashlib.sha256(encoded).hexdigest())
            answer_records[label] = (record, text)
            new_rows = [{**row, "answer_record": record} if row.get("answer_ref") in text else row
                        for row in saved_rows]
        to_write[label] = [{k: v for k, v in row.items() if k not in ("said", "quote")} for row in new_rows]

    # 2) write rounds, then the question list, then meta last
    from work_actions import JUST_SAVED, RevisionStore, prefix, tag  # that module imports this one
    if created:
        await drop_leftovers(be, slug, exists_message if create_only else None)
    if create_only:
        # Two dashboard or agent instances can create the same name simultaneously.
        # Elect one set of validated details. An interrupted first write can resume with the same details at once, and
        # with other ones as soon as it cannot be running any more.
        details = [new_brand, new_settings, *([list(panel_rows.values())] if panel_rows else [])]
        token = tag(json.dumps(details, sort_keys=True))
        revisions = await RevisionStore.open(be, be, token)

        async def unfinished():
            return await be.get(stg.key(slug, "meta")) is None
        won = await revisions.elect(prefix(be, slug) + ".create", token, unfinished) == token
        if not await unfinished():
            raise ValueError(exists_message)
        if not won:
            raise ValueError(JUST_SAVED)
    if not stored_panel and panel_rows:
        baseline = await first_panel(be, slug, list(panel_rows.values()), created=created)
        if created and cl.panel_hash(_by_id(baseline)) != cl.panel_hash(panel_rows):
            raise ValueError(JUST_SAVED)  # another first save of this name is running, or was cut off just now
        check_frozen(baseline, panel_rows)
    imports = meta.setdefault("imports", {})
    for label, new_rows in to_write.items():
        if label in answer_records:
            private = await be.private_store()
            record, text = answer_records[label]
            await private.set(record, text)
        await be.set(stg.key(slug, "runs", label), [*new_rows, *unread[label]])
        meta.setdefault("panel_hashes", {}).setdefault(label, cl.panel_hash(panel_rows))
        if replace or label not in meta["snapshots"]:  # like its date: who adds to a round later is not who saved it
            meta["snapshot_by"] = {**(meta.get("snapshot_by") or {}), label: by}
        meta["snapshots"].setdefault(label, today())  # first save date; appending never moves a round in time
        kept = [] if replace else list(imports.get(label) or [])  # a replaced round holds none of its old datasets
        if source_ids or replace:
            imports[label] = list(dict.fromkeys([*kept, *(source_ids or [])]))
    for label, held in resent.items():
        meta.setdefault("panel_hashes", {}).setdefault(label, cl.panel_hash(panel_rows))
        meta["snapshots"].setdefault(label, today())
        linked = list(imports.get(label) or [])
        imports[label] = [*linked, *(ds for ds in source_ids or [] if ds in held and ds not in linked)]
    if new_experiments:
        current, _ = saved_records.changes(await be.get(stg.key(slug, "experiments")))
        for e in new_experiments:
            if not any(x["action"] == e["action"] and x.get("date") == e["date"] for x in current):
                if len(current) >= tools.MAX_EXPERIMENTS:
                    raise ValueError(f"A project can log {tools.MAX_EXPERIMENTS} changes. The rounds were saved; "
                                     "start a new project to log more.")
                current.append({**e, "exp_id": f"e{len(current) + 1:03d}", "by": by})
        await be.set(stg.key(slug, "experiments"), current)
    if "competitors" in new_brand:
        meta["_competitors_revision"], _ = await setup_competitors(be, slug)
    rescored = None
    if had_rounds:  # rounds saved before `scored` existed: note whose name they were judged with, even if this try fails
        meta.setdefault("scored", {"rule": 0, "names": sorted(wording.names(meta.get("brand")))})
    outdated = judged_as != rescore.signature(known_brand)
    if outdated:
        meta["scored"] = judged_as
    if (had_rounds or outdated) and rescore.is_due(meta, known_brand):
        try:
            rescored = await rescore.apply(be, slug, meta, known_brand)
            meta["scored"] = rescore.signature(known_brand)
        except Exception as error:  # the results are saved already; the next save tries again, as `scored` is not set
            log.warning("Saved answers of a project could not be scored again: %s", type(error).__name__)
            notes.append(SCORE_AGAIN)
    elif not had_rounds:
        meta["scored"] = rescore.signature(known_brand)
    if new_brand and wording.names(known_brand).keys() != wording.names(meta.get("brand")).keys() \
            and await be.get(stg.key(slug, "schedule")):
        notes.append(SCHEDULE_NAMES)
    # Its setup changed, not: a new measurement came, or the same details were sent along once more.
    setup_changed = (created or (panel and not stored_panel) or (new_brand and known_brand != (meta.get("brand") or {}))
                     or any(meta.get("settings", {}).get(name) != value for name, value in new_settings.items()))
    if new_brand:
        meta["brand"] = known_brand
    if new_settings:
        meta["settings"] = {**meta.get("settings", {}), **new_settings}
    if new_todo:
        meta["todo"] = merge_todo(meta.get("todo") or [], new_todo)
    if setup_changed:
        meta = who.to_check(meta, by, today())
    meta["updated"] = today()
    await be.set(stg.key(slug, "meta"), meta)
    meta = await with_setup_competitors(be, slug, meta)
    return {"project": slug, "snapshots_saved": {k: len(v) for k, v in to_write.items()},
            "panel_prompts": len(panel_rows), "snapshots_in_project": sorted(meta["snapshots"]),
            "brand": meta.get("brand", {}), "settings": meta.get("settings", {}), "todo": meta.get("todo", []),
            "rescored": rescored, "created": created, "stored_in": "your own Apify account (key-value store 'citebase-projects')",
            "warnings": [*new_project_warnings(slug, created, others), *brand_left_out(brand), *cl.panel_warnings(panel_rows, meta.get("brand")),
                         *notes]}


def new_project_warnings(slug: str, created: bool, others: list[str]) -> list[str]:
    """Says so when a save started a NEW project whose name looks like a misspelling of a saved one."""
    close = similar_names(slug, others) if created else []
    if not close:
        return []
    return [f"This started a NEW project called '{slug}'. You already have '{close[0]}'. If you meant that one, say so "
            "and save again under its name."]


async def clear_settings(slug: str, keys: tuple[str, ...]) -> None:
    """Take a country or language out of the project. A normal save only adds or changes them. Call inside alone(be, slug)."""
    be = await stg.get_backend()
    meta = await be.get(stg.key(slug, "meta"))
    settings = (meta or {}).get("settings") or {}
    if any(key in settings for key in keys):
        kept = {key: value for key, value in settings.items() if key not in keys}
        await be.set(stg.key(slug, "meta"), {**meta, "settings": kept, "updated": today()})


def checked_audit(audit: Any) -> dict:
    """A site check ready to store, dated today. Raises ValueError for a wrong shape or a check that read nothing."""
    record = {"date": today(), **clean_audit(audit)}
    if record["health_score"] is None and record["status"] == "unreadable":
        raise ValueError("That site check could not read the site, so there is nothing to save. Fix the address or let "
                         "crawlers in, then check again.")
    return record


async def note_unread(project: str, audit: dict) -> None:
    """Remembers why the newest site check could not read the site. It is no point on the trend, and the last check that did
    read the site stays: the next one that reads it takes this note away."""
    slug = stg.clean_slug(project)
    async with turn(slug, create=False) as (be, meta):
        note = {"date": today(), "unreadable_kind": _text(audit.get("unreadable_kind"), 40), "headline": _text(audit.get("headline"), 400)}
        await be.set(stg.key(slug, "meta"), {**meta, "site_unread": note, "updated": today()})


def own_address(site: str, business) -> str:
    """The website a project made by a site check is about. On one that many businesses share it is the brand's own folder.
    On the brand's own website it is the whole of it, also when only one page was asked for."""
    business = business if isinstance(business, dict) else {}
    part = _text(business.get("site"), 200)
    name = business.get("name") or part.rsplit("/", 1)[-1]
    return part if part.startswith(site + "/") and brand_scope.own({"site": part, "name": name})[1] else site


async def save_audit(project: str, audit: dict, *, create: bool = True, asked: str | None = None, trusted: bool = False) -> dict:
    """`asked`: the address the check was asked for, when it may have led to another one. `trusted`: the address needs no
    comparing, because a person confirmed it for this project."""
    slug = stg.clean_slug(project)
    by = who.current()
    record = {**checked_audit(audit), "by": by}  # validate before anything is stored
    async with turn(slug, create) as (be, meta):
        created = meta is None
        others = [p for p in await list_projects() if p != slug] if created else []
        if created and len(others) >= stg.MAX_PROJECTS:
            raise ValueError(f"You already have {stg.MAX_PROJECTS} saved projects. Reuse one of them.")
        if not created and not trusted:
            same_business.check(slug, project, meta.get("brand"), None, record["site"], asked)
        meta = meta or who.to_check({"project": slug, "created": today(), "brand": {}, "snapshots": {}, "by": by}, by, today())
        if created:
            await drop_leftovers(be, slug)
        keys = await be.keys(stg.key(slug, "audit") + ".")  # dated keys, oldest first
        previous = None
        earlier = [k for k in keys if not k.endswith("." + record["date"])]
        if earlier:
            previous, _ = saved_records.audit(await be.get(earlier[-1]), earlier[-1])
        trend = None
        if same_scale(previous, record) and previous.get("health_score") is not None and record["health_score"] is not None:
            trend = {"previous_date": previous.get("date"), "previous_score": previous["health_score"],
                     "change": record["health_score"] - previous["health_score"]}
        today_key = stg.key(slug, "audit", record["date"])
        # An earlier check from the same day.
        replaced = saved_records.audit(await be.get(today_key), today_key)[0] if today_key in keys else None
        await be.set(today_key, record)
        keys = sorted(set(keys) | {today_key})
        for old in keys[:-MAX_AUDITS]:  # keep the newest MAX_AUDITS checks
            await be.delete(old)
        meta.setdefault("brand", {}).setdefault("site", own_address(record["site"], audit.get("business")))
        meta["last_audit"] = {"date": record["date"], "health_score": record["health_score"],
                              "pages_checked": record["pages_checked"], "score_version": record["score_version"]}
        meta.pop("site_unread", None)
        meta["updated"] = today()
        await be.set(stg.key(slug, "meta"), meta)
    return {"project": slug, "saved_on": record["date"], "trend": trend, "created": created,
            "changes": compare_audits(replaced or previous, record),
            "warnings": new_project_warnings(slug, created, others)}


MAX_QUESTION_VIEW = 200  # as many as a project can hold
SIGNAL_KINDS = ("bots", "traffic", "ranks", "search", "backlinks", "rival_snapshot")
MAX_SIGNALS = 24  # per kind: two years of monthly pastes
KEEP_SIGNALS = {"ranks": 104, "rival_snapshot": 36}  # two years of weekly positions, three years of monthly snapshots
RANK_HISTORY_CHECKS = 8


async def save_signal(project: str, kind: str, summary: dict, *, create: bool = True) -> dict:
    """Keeps one dated summary of a pasted server log ('bots') or analytics export ('traffic') with the project.
    Only the counts are stored: the pasted text itself is never kept."""
    if kind not in SIGNAL_KINDS:
        raise ValueError(f"Unknown signal '{kind}'.")
    slug = stg.clean_slug(project)
    async with turn(slug, create) as (be, meta):
        created = meta is None
        others = [p for p in await list_projects() if p != slug] if created else []
        if created and len(others) >= stg.MAX_PROJECTS:
            raise ValueError(f"You already have {stg.MAX_PROJECTS} saved projects. Reuse one of them.")
        by = who.current()
        meta = meta or who.to_check({"project": slug, "created": today(), "brand": {}, "snapshots": {}, "by": by}, by, today())
        if created:
            await drop_leftovers(be, slug)
        prefix = stg.key(slug, "signal", kind) + "."
        keys = await be.keys(prefix)
        earlier = [k for k in keys if not k.endswith("." + today())]
        previous = saved_records.dated(await be.get(earlier[-1]), earlier[-1], SIGNAL_NAMES[kind])[0] if earlier else None
        record = {"date": today(), **summary, "by": by}
        same_day = saved_records.dated(await be.get(prefix + today()), prefix + today(), SIGNAL_NAMES[kind])[0] if kind == "ranks" else None
        if same_day and same_day.get("rows"):
            # a second save today adds to the first (Google rows, then Bing rows); a repeated keyword is replaced
            merged = {(r["keyword"], r["engine"], r.get("country", "")): r for r in same_day["rows"]}
            merged.update({(r["keyword"], r["engine"], r.get("country", "")): r for r in summary["rows"]})
            record = {"date": today(), **insights.summarise_ranks(list(merged.values())), "by": by}
        await be.set(prefix + today(), record)
        for old in sorted(set(keys) | {prefix + today()})[:-KEEP_SIGNALS.get(kind, MAX_SIGNALS)]:
            await be.delete(old)
        meta["updated"] = today()
        await be.set(stg.key(slug, "meta"), meta)
    return {"saved_on": record["date"], "previous": previous, "created": created, "record": record,
            "warnings": new_project_warnings(slug, created, others)}


SIGNAL_NAMES = {"bots": "server log", "traffic": "visits report", "ranks": "search positions", "search": "search report",
                "backlinks": "link check", "rival_snapshot": "rival check"}


async def read_signals(slug: str) -> tuple[dict[str, list[dict]], list[str]]:
    """Every saved summary per kind, oldest first, and the names of those that cannot be read."""
    be = await stg.get_backend()
    out: dict[str, list[dict]] = {}
    bad: list[str] = []
    for kind in SIGNAL_KINDS:
        keys = await be.keys(stg.key(slug, "signal", kind) + ".")
        records = zip(keys, await asyncio.gather(*[be.get(k) for k in keys]))
        read = [saved_records.dated(r, k, SIGNAL_NAMES[kind]) for k, r in records if r is not None]
        out[kind] = [record for record, _ in read if record]
        bad += [name for _, names in read for name in names]
    return out, bad


async def latest_signal(be, slug: str, kind: str) -> dict | None:
    """The newest saved summary of one kind that can be read, or None."""
    for key in sorted(await be.keys(stg.key(slug, "signal", kind) + "."), reverse=True):
        record, _ = saved_records.dated(await be.get(key), key, SIGNAL_NAMES[kind])
        if record:
            return record
    return None


async def latest_signals(slug: str) -> dict[str, list[dict]]:
    """Every saved summary per kind, oldest first: {'bots': [...], 'traffic': [...]}."""
    return (await read_signals(slug))[0]


def signal_lines(signals: dict[str, list[dict]]) -> list[str]:
    """Short history lines for the newest bot log and traffic export, with the change since the one before."""
    lines: list[str] = []
    bots = signals.get("bots") or []
    if bots and "bots" in bots[-1]:
        now = bots[-1]
        names = ", ".join(f"{b['bot']} ({b['requests']})" for b in now["bots"] if b["kind"] == "answer")[:300]
        lines += ["", f"AI bot visits (server log read {now['date']}, covering {now['period']['from']} to "
                      f"{now['period']['to']}): {now['answer_bot_requests']} requests from answer bots"
                      + (f": {names}." if names else ".")]
        lines += [f"- {finding}" for finding in now.get("findings", [])[:4]]
    traffic = signals.get("traffic") or []
    if traffic and "ai_visits" in traffic[-1]:
        now = traffic[-1]
        share = f" ({100 * now['ai_share']:.1f}% of all visits)" if now.get("ai_share") is not None else ""
        line = f"Visits from AI assistants (export read {now['date']}): {now['ai_visits']}{share}."
        if len(traffic) > 1 and "ai_visits" in traffic[-2]:
            line += f" The export before that ({traffic[-2]['date']}) showed {traffic[-2]['ai_visits']}."
        lines += ["", line]
        if now.get("by_month"):
            lines += ["", "| Month | Visits from AI | All visits |", "|---|---|---|"]
            lines += [f"| {m['month']} | {m['ai_visits']} | {m['all_visits']} |" for m in now["by_month"][-12:]]
    search = (signals.get("search") or [])
    if search and "impressions" in search[-1]:
        now = search[-1]
        lines += ["", f"Google searches (Search Console export read {now['date']}): {now['clicks']} clicks, "
                      f"{now['impressions']} views."]
        lines += [f"- {finding}" for finding in now.get("findings", [])[:3]]
    ranks = [r for r in signals.get("ranks") or [] if "rows" in r]
    if ranks:
        moves = insights.rank_changes(ranks)
        lines += ["", f"Search positions (saved {ranks[-1]['date']}): {ranks[-1]['top_10']} of {ranks[-1]['keywords']} "
                      f"keywords in the top 10, {ranks[-1]['not_found']} not found.",
                  "", "| Keyword | Where | Now | Before |", "|---|---|---|---|"]
        lines += [f"| {m['keyword'].replace('|', '/')} | {m['engine']} | {m['now'] if m['now'] is not None else 'not found'} | "
                  f"{(m['before'] if m['before'] is not None else 'not found') if m['checked_before'] else 'new'} |"
                  for m in moves[:20]]
    return lines


def backlinks_view(records: list[dict]) -> dict | None:
    """The newest scheduled backlink check with what changed since the one before, or None when none are saved."""
    import scheduled_tracking
    records = [r for r in records if "sites" in r]
    if not records:
        return None
    now = records[-1]
    return {"saved_on": now["date"], "previous_date": records[-2]["date"] if len(records) > 1 else None,
            "referring_domains": now.get("referring_domains"), "backlinks": now.get("backlinks"),
            "domain_rank": now.get("domain_rank"), "tracked_sites": len(now["sites"]),
            "strongest_sites": [s["domain"] for s in now["sites"] if not s.get("lost_on")][:10],
            "changes": scheduled_tracking.backlink_alerts(records)}


def ranks_view(records: list[dict]) -> dict | None:
    """The newest saved search positions with the move since the ones before, or None when none are saved.
    history: the last RANK_HISTORY_CHECKS checks, oldest first, with each search's position per engine."""
    records = [r for r in records if "rows" in r]
    if not records:
        return None
    now = records[-1]
    recent = records[-RANK_HISTORY_CHECKS:]
    lines = {}
    for i, record in enumerate(recent):
        for row in record["rows"]:
            key = (row["keyword"], row["engine"], row.get("country", ""))
            line = lines.setdefault(key, {"keyword": row["keyword"], "engine": row["engine"],
                                          "positions": [None] * len(recent), "checked": [False] * len(recent)})
            line["positions"][i], line["checked"][i] = row["position"], True
    order = {(m["keyword"], m["engine"]): n for n, m in enumerate(insights.rank_changes(records))}
    history_lines = sorted(lines.values(), key=lambda x: (order.get((x["keyword"], x["engine"]), len(order)), x["keyword"]))
    return {"saved_on": now["date"], "previous_date": records[-2]["date"] if len(records) > 1 else None,
            "keywords": now["keywords"], "top_3": now["top_3"], "top_10": now["top_10"], "not_found": now["not_found"],
            "engines": sorted({r["engine"] for r in now["rows"]}),
            "positions": insights.rank_changes(records),
            "history": {"dates": [r["date"] for r in recent], "lines": history_lines}}


def rival_snapshot_view(records: list[dict]) -> dict | None:
    """The newest monthly rival snapshot, with traffic and linking sites per month for each site."""
    records = [r for r in records if isinstance(r.get("rivals"), list) and isinstance(r.get("site"), dict)]
    if not records:
        return None
    now = records[-1]
    domains = [now["site"]["domain"], *[r["domain"] for r in now["rivals"]]]
    trend = []
    for domain in domains:
        points = []
        for record in records[-13:]:
            found = record["site"] if record["site"].get("domain") == domain else next(
                (r for r in record["rivals"] if r.get("domain") == domain), None)
            points.append({"month": record["date"][:7], "traffic": (found or {}).get("traffic"),
                           "referring_domains": (found or {}).get("referring_domains")})
        trend.append({"domain": domain, "points": points})
    return {"saved_on": now["date"], "market": now.get("market"), "site": now["site"], "rivals": now["rivals"],
            "previous_date": records[-2]["date"] if len(records) > 1 else None, "trend": trend}


async def load_meta(project: str) -> dict:
    """A saved project's details (brand, settings, to-dos, round dates). Raises ValueError when it is not saved."""
    slug = stg.clean_slug(project)
    return await _require_project(slug)


async def latest_audit(project: str) -> dict | None:
    """The newest saved site check of a project, or None. Raises ValueError when the project is not saved."""
    slug = stg.clean_slug(project)
    await _require_project(slug)
    be = await stg.get_backend()
    keys = await be.keys(stg.key(slug, "audit") + ".")
    for key in reversed(keys):  # one that cannot be read must not hide the check before it
        record, _ = saved_records.audit(await be.get(key), key)
        if record:
            return record
    return None


async def load_project(project: str) -> dict[str, Any]:
    """Everything the project's pages read. `unreadable` names the saved records that were left out."""
    be = await stg.get_backend()
    slug = stg.clean_slug(project)
    return await shared_reads.project(be, slug, lambda: _load_project(be, slug))


async def _load_project(be, slug: str) -> dict[str, Any]:
    meta, bad = saved_records.meta(await _saved_project(slug), slug)
    runs_prefix = stg.key(slug, "runs")
    in_meta = list(meta.get("snapshots") or {})  # save order
    found = {k[len(runs_prefix) + 1:] for k in await be.keys(runs_prefix + ".")}
    labels = in_meta + sorted(found - set(in_meta))  # rounds meta lost track of come last
    audit_keys = await be.keys(stg.key(slug, "audit") + ".")
    panel, exps, *fetched = await asyncio.gather(
        be.get(stg.key(slug, "panel")), be.get(stg.key(slug, "experiments")),
        *[be.get(stg.key(slug, "runs", label)) for label in labels], *[be.get(k) for k in audit_keys])
    panel, broken = saved_records.panel(panel)
    bad += broken
    exps, broken = saved_records.changes(exps)
    bad += broken
    run_rows: list[dict] = []
    silent: list[dict] = []
    no_answer: dict[str, dict] = {}  # searches for which Google showed no AI answer: said on the page, never counted
    answered: dict[str, str] = {}
    # Answers to a question that was since removed or reworded stay stored, but every view and comparison reads
    # only the questions the project tracks now. Without this, one removed question would break the whole project.
    tracked = {q["prompt_id"] for q in panel}
    # The number of a check is the one it had with the questions it asked: see `asked`.
    retired = [q for q in saved_records.panel(meta.get("retired"))[0] if q["prompt_id"] not in tracked]
    known, once = tracked | {q["prompt_id"] for q in retired}, []
    for label, rows in zip(labels, fetched[:len(labels)]):
        await asyncio.sleep(0)  # the other requests get their turn between two checks
        rows, broken = saved_records.answers(rows, label)
        bad += broken
        in_check = [r for r in rows if r["prompt_id"] in known]
        once += [r for r in in_check if not cl.no_answer(r)]
        run_rows += [r for r in in_check if r["prompt_id"] in tracked and not cl.no_answer(r)]
        if none := [r for r in in_check if cl.no_answer(r)]:
            silent += [r for r in none if r["prompt_id"] in tracked]
            no_answer[label] = {"searches": sum(r["platform"] == "google-aio" for r in in_check), "without": len(none)}
        answered[label] = max((str(r.get("date") or "") for r in rows), default="")
    # A round that `meta` lost track of (a save that stopped half way) is dated by its own answers. Falling back to
    # the project's creation date would sort the newest round first and make an old one look current.
    snapshots = {label: (meta.get("snapshots") or {}).get(label) or answered[label] or today() for label in labels}
    audits = [saved_records.audit(a, k) for k, a in zip(audit_keys, fetched[len(labels):]) if a is not None]
    bad += [name for _, names in audits for name in names]
    return {"slug": slug, "meta": {**meta, "snapshots": snapshots}, "panel": panel, "runs": run_rows, "no_answer": no_answer, "silent": silent,
            "asked": {"runs": once, "panel": [*panel, *retired]},
            "experiments": exps, "audits": [a for a, _ in audits if a], "unreadable": saved_records.noted(bad)}


def _share_text(snap: dict) -> str:
    if snap["recommendation_share"] is None:
        return "not judged (a language Citebase cannot judge yet)"
    return f"{100 * snap['recommendation_share']:.1f}% ({100 * snap['rs_low']:.1f} to {100 * snap['rs_high']:.1f})"


def asked(data: dict) -> tuple[list[dict], list[dict]]:
    """(answers, questions) with those since removed from tracking, for every number of a whole check. Taking out the
    questions you lose must not turn an old 50% into 100%."""
    whole = data.get("asked") or data
    return whole["runs"], whole["panel"]


def snapshot_trend(data: dict) -> list[dict]:
    runs, questions = asked(data)
    panel = _by_id(questions)
    rounds: dict[str, list[dict]] = {}
    for row in runs:
        rounds.setdefault(row["snapshot"], []).append(row)
    saved_by = data["meta"].get("snapshot_by") or {}
    out, last = [], {}  # last: the newest earlier round of each way of counting
    # oldest first by first-save date; rounds first saved on the same day keep the order they were saved in
    for label, saved_on in sorted(data["meta"].get("snapshots", {}).items(), key=lambda kv: kv[1]):
        rows = rounds.get(label, [])
        s = cl.snapshot_summary(rows, panel, label, None)
        if s:
            earlier = last.get(s["metric_version"])
            if s["judged"] or not earlier:
                last[s["metric_version"]] = label  # a round without a share is nothing to compare the next one with
            silent = (data.get("no_answer") or {}).get(label)
            context = cl.compact_context(cl.round_context(rows, label))
            recorded = any(len(entry) > 1 for entry in context.values())
            out.append({"snapshot": label, "saved_on": saved_on, "by": who.shown(saved_by.get(label)), "prompts": s["prompts"],
                        "engines": sorted({*context, *(["google-aio"] if silent else [])}), "context": context if recorded else {},
                        "recommendation_share": s["recommendation_share"], "rs_low": s["rs_low"], "rs_high": s["rs_high"],
                        "mentioned_rate": s["mentioned_rate"], "cited_rate": s["cited_rate"],
                        "reputation_share": s["reputation_share"], "reputation_prompts": s["reputation_prompts"],
                        "metric_version": s["metric_version"], "older_metric": s["older_metric"],
                        "judged": s["judged"], "unjudged": s["unjudged"], "read_in_full": s["read_in_full"],
                        "asked_times": s["min_repeats_checked"], "no_ai_answer": silent,
                        "since_last": like_for_like.since(rounds[earlier], rows, panel, (earlier, label)) if earlier else None,
                        "by_engine": _by_engine(rows, panel, label, sorted(context))})
    return out


def _by_engine(runs: list[dict], panel: dict, label: str, engines: list[str]) -> dict:
    """The same headline numbers for each engine on its own, so a chart can show which engine moved."""
    out = {}
    for name in engines:
        s = cl.snapshot_summary(runs, panel, label, name)
        if s:
            out[name] = {"prompts": s["prompts"], "recommendation_share": s["recommendation_share"], "rs_low": s["rs_low"],
                         "rs_high": s["rs_high"], "mentioned_rate": s["mentioned_rate"], "cited_rate": s["cited_rate"],
                         "judged": s["judged"], "unjudged": s["unjudged"], "read_in_full": s["read_in_full"]}
    return out


def question_view(data: dict, snaps: list[dict]) -> list[dict]:
    """Each test question in the latest round, with how many answers recommended the brand there and in the round
    before. Lets a page show which questions were won, lost or never won. `before` counts only the AI tools both rounds
    asked, with the matching numbers of the latest round as now_answers and now_recommended. `without_you` says which
    tools name a rival there and not the brand."""
    if not snaps:
        return []
    latest = snaps[-1]["snapshot"]
    now = insights.question_breakdown(data["runs"], data["panel"], latest)
    previous = (snaps[-1].get("since_last") or {}).get("previous")
    judged = [[r for r in data["runs"] if r["snapshot"] == label and not cl.not_judged(r)] for label in (previous, latest)]
    old, new = cl.same_way(*like_for_like.shared_rows(*judged))
    old, new = ([r for r in rows if not cl.not_judged(r)] for rows in (old, new))
    before, again = ({q["prompt_id"]: q for q in insights.question_breakdown(rows, data["panel"], label)}
                     for rows, label in ((old, previous), (new, latest)))
    missed = insights.without_you(data["runs"], data["panel"], data["meta"].get("brand"), latest)
    out = []
    for q in now[:MAX_QUESTION_VIEW]:
        prev, same = before.get(q["prompt_id"]), again.get(q["prompt_id"])
        out.append({**q, "without_you": missed.get(q["prompt_id"]), "before": {"answers": prev["answers"], "recommended": prev["recommended"],
                                    "now_answers": same["answers"], "now_recommended": same["recommended"]}
                    if prev and same else None})
    return out


def _due(last: str | None, days: int = RECHECK_DAYS) -> str | None:
    """The date a re-check is due, `days` after the last one, or None when there is no usable date."""
    then = cl.parse_date(last or "")
    return (then + dt.timedelta(days=days)).isoformat() if then else None


def due_lines(meta: dict) -> list[str]:
    """Plain lines for checks that are due today or overdue, so a returning user is told what to do first."""
    out = []
    audit_due = _due((meta.get("last_audit") or {}).get("date"))
    if audit_due and audit_due <= today():
        out.append(f"Site check is due (last one {meta['last_audit']['date']}).")
    rounds = [d for d in (meta.get("snapshots") or {}).values() if d]
    round_due = _due(max(rounds)) if rounds else None
    if round_due and round_due <= today():
        out.append(f"AI recommendation check is due (last round saved {max(rounds)}).")
    return out


async def overview() -> dict:
    """Every saved project in one call: what it is, when it was last checked and what is due.

    This is the 'where am I' answer for a user who comes back in a new chat and does not remember the project name."""
    be = await stg.get_backend()
    keys = await be.keys(stg.KEY_PREFIX)
    names = project_names(keys)
    metas = await asyncio.gather(*[be.get(stg.key(n, "meta")) for n in names])
    projects, read = [], {}
    for name, meta in zip(names, metas):
        try:
            read[name] = None, saved_records.meta(meta, name)[0] if meta is not None else {}
        except saved_records.Unreadable as err:
            read[name] = err, {}
    todos = await open_todos.counted(be, {name: meta for name, (err, meta) in read.items() if not err})
    for name, (err, meta) in read.items():
        if err:  # it stays on the list under its own name, so it can be deleted
            projects.append({"project": name, "site": None, "brand": None, "label": None, "rounds": 0, "updated": None,
                             "due": [], "imported_dataset_ids": [], "attributed_runs": {}, "last_round_saved": None,
                             "last_site_check": None, "health_score": None, "pages_checked": None, "open_todos": 0,
                             "by": None, "review": None, "dashboard_url": None, "unreadable": str(err)})
            continue
        rounds = meta.get("snapshots") or {}
        if not meta.get("last_audit"):  # projects saved before the last check was kept in meta: read it from the keys
            prefix = stg.key(name, "audit") + "."
            dates = sorted(k[len(prefix):] for k in keys if k.startswith(prefix))
            meta["last_audit"] = {"date": dates[-1]} if dates else {}
        last_audit = meta["last_audit"]
        receipt_prefix = stg.key(name, "scheduled-runs", "scheduled-")
        parent_ids = {k[len(receipt_prefix):]: "managed" for k in keys if k.startswith(receipt_prefix)}
        imported_ids = sorted({ds for values in (meta.get("imports") or {}).values() for ds in values
                               if isinstance(ds, str) and stg.DATASET_ID.fullmatch(ds)})
        projects.append({"imported_dataset_ids": imported_ids, "attributed_runs": parent_ids, "project": name, "site": (meta.get("brand") or {}).get("site") or (meta.get("brand") or {}).get("domain"),
                         "brand": (meta.get("brand") or {}).get("name"), "label": meta.get("label"), "rounds": len(rounds),
                         "last_round_saved": max(rounds.values()) if any(rounds.values()) else None,
                         "last_site_check": last_audit.get("date"), "health_score": last_audit.get("health_score"),
                         "pages_checked": last_audit.get("pages_checked"),
                         "open_todos": todos[name],
                         "by": who.shown(meta.get("by")), "review": who.shown_review(meta.get("review")),
                         "dashboard_url": site_address.project_home(name),
                         "updated": meta.get("updated") or meta.get("created"), "due": due_lines(meta),
                         "scheduled": stg.key(name, "schedule") in keys})  # its automatic checks are worth a question to Apify
    projects.sort(key=lambda p: p["updated"] or "", reverse=True)
    broken = [p["project"] for p in projects if p.get("unreadable")]
    lines = ["# Your saved projects"]
    if projects:
        lines += ["", "| Project | Site | AI rounds | Last AI round | Last site check | Health | Due now |", "|---|---|---|---|---|---|---|"]
        lines += [f"| {p['project']} | {p['site'] or 'not set'} | {p['rounds']} | {p['last_round_saved'] or 'none'} | "
                  f"{p['last_site_check'] or 'none'} | {p['health_score'] if p['health_score'] is not None else 'n/a'} | "
                  f"{' '.join(p['due']) or 'nothing'} |" for p in projects]
        lines += ["", *(p["unreadable"] for p in projects if p.get("unreadable"))] if broken else []
        nxt = ("Ask which project to continue, then call get_history with that name. Mention anything due now.")
    else:
        lines += ["", "Nothing saved yet."]
        nxt = ("No projects yet. Start with audit_site and pass a project name (for example the site's name) so the "
               "check is saved.")
    return {"project": None, "by": None, "review": None, "dashboard_url": None,
            "brand": {}, "panel_prompts": 0, "snapshots": [], "audits": [], "experiments": [],
            "ai_bot_visits": None, "ai_traffic": None, "search_demand": None, "ranks": None, "backlinks": None, "rival_snapshot": None, "questions": [], "engine_report": None, "rivals": None,
            "citation_gap": None, "projects": projects, "markdown": "\n".join(lines), "next": nxt}


def answer_views(data: dict, snaps: list[dict]) -> dict:
    """The parts of a project's page that are counted from all its saved answers."""
    brand = data["meta"].get("brand")
    return {"questions": question_view(data, snaps), "engine_report": engine_report.engine_report(asked(data)[0], snaps, brand),
            "rivals": insights.rivals(*asked(data), brand, [s["snapshot"] for s in snaps]),
            "citation_gap": insights.citation_gap(data["runs"], data["panel"], brand, snaps[-1]["snapshot"] if snaps else None)}


async def history(project: str | None = None, answer_review: dict | None = None, view: dict | None = None) -> dict:
    if not str(project or "").strip():
        if answer_review is not None:
            raise ValueError("Send a project name to review its saved answers.")
        if view is not None:
            raise ValueError("Send a project name to filter its AI checks.")
        return await overview()
    wanted = history_view.clean(view) if view is not None else None
    data = await load_project(project)
    be = await stg.get_backend()
    review = None
    if answer_review is not None:
        if not isinstance(answer_review, dict):
            raise ValueError("Send answer_review with a snapshot and optional offset.")
        snapshot = stg.clean_part(answer_review.get("snapshot"))
        review = await fact_checks.review_page(be, data, snapshot, answer_review.get("offset", 0),
                                               answer_review.get("question"), answer_review.get("engine"))
    snaps = await shared_reads.trend(data, snapshot_trend)
    rounds = data["meta"]["snapshots"]
    latest_round = sorted(rounds, key=rounds.get)[-1] if rounds else None
    seen = None
    if wanted:
        seen = await big_work.count(data, history_view.counted, data, wanted, [s["snapshot"] for s in snaps], snapshot_trend, answer_views)
        latest_round = wanted["last"] or latest_round
    try:
        facts = await fact_checks.summary(be, data, latest_round) if latest_round else None
    except Exception:
        # History and alerts remain readable if the optional private store is unavailable.
        facts = None
    audits = [{"date": a["date"], "health_score": a.get("health_score"), "subscores": a.get("subscores", {}),
               "pages_checked": a.get("pages_checked"), "score_version": a.get("score_version") or 1, "by": who.shown(a.get("by"))}
              for a in data["audits"]]
    lines = [f"# History: {data['slug']}"]
    if snaps:
        lines += ["", "| Round | Saved | Recommendation Share, buying questions (95% range) | Brand-name questions | Answered by |",
                  "|---|---|---|---|---|"]
        lines += [f"| {s['snapshot']}{' (older counting)' if s['older_metric'] else ''} | {s['saved_on']} | "
                  f"{_share_text(s)} | "
                  f"{'n/a' if s['reputation_share'] is None else format(100 * s['reputation_share'], '.1f') + '%'} | "
                  f"{cl.describe_context(s['context']) if s['context'] else ', '.join(cl.engine_name(e) for e in s['engines'])} |"
                  for s in snaps]
        if any(s["older_metric"] for s in snaps):
            lines += ["", "Rounds marked 'older counting' were saved before Citebase stopped counting every plain mention "
                          "as a recommendation. Do not compare them with newer rounds."]
        if any(not like_for_like.counted_alike(a, b) for a, b in zip(snaps, snaps[1:])):
            whole = ", ".join(f"{s['snapshot']} {s['read_in_full']} of {s['judged']}" for s in snaps if s["judged"])
            lines += ["", f"Answers read in full: {whole}. Other answers were read only at their start, which shows fewer "
                          "recommendations. Do not subtract these shares: the change to state is `since_last`."]
    if audits:
        lines += ["", "| Site check | Health score |", "|---|---|"] + [f"| {a['date']} | {a['health_score']} |" for a in audits]
    if any(not same_scale(a, b) for a, b in zip(audits, audits[1:])):
        lines += ["", "The way the health score is counted changed between these checks. Do not compare the scores before and after."]
    if not snaps and not audits:
        lines += ["", "Nothing saved yet."]
    alert = await scheduled_import.checked_alert(be, data, snaps, cl.DISCOVERY_TYPES)
    if alert:
        lines += ["", alert["message"]]
    meta = data["meta"]
    stored = data["audits"]
    latest_audit = None
    if stored:
        latest_audit = clean_audit(stored[-1])
        latest_audit.pop("site", None)
        latest_audit["date"] = stored[-1].get("date")
        latest_audit["by"] = who.shown(stored[-1].get("by"))
    changes = compare_audits(stored[-2], stored[-1]) if len(stored) > 1 else None
    if changes and (changes["fixed"] or changes["new"]):
        lines += ["", f"Since the site check on {changes['since']}: {len(changes['fixed'])} fixed, {len(changes['new'])} "
                      f"new, {len(changes['still_open'])} still open."]
    signals, broken = await read_signals(data["slug"])
    bad, part = [*data["unreadable"], *broken], saved_records.attempt
    for kind in ("bots", "traffic", "search", "ranks"):
        lines += part(bad, SIGNAL_NAMES[kind], signal_lines, {kind: signals[kind]}, instead=[])
    todo = meta.get("todo") or []
    open_items = [t["step"] for t in todo if t.get("status") == "open"]
    if open_items:
        lines += ["", "Open to-dos: " + "; ".join(open_items[:10]) + "."]
    due = due_lines({**meta, "last_audit": meta.get("last_audit") or ({"date": audits[-1]["date"]} if audits else {})})
    if due:
        nxt = (" ".join(due) + " Offer to run it now. If it is a paid check, show quote_cost's cost_line "
               "and wait for a yes. " + tools.RECHECK_OFFER)
    elif not snaps:
        nxt = ("No AI recommendation round saved yet. Offer a paid AI recommend check (say it is paid; quote_cost "
               "first for the caps).")
    else:
        nxt = "Nothing is due. Offer next_steps with this project name to pick one thing to work on."
    ranks = part(bad, SIGNAL_NAMES["ranks"], ranks_view, signals["ranks"])
    backlinks = part(bad, SIGNAL_NAMES["backlinks"], backlinks_view, signals["backlinks"])
    rival_snapshot = part(bad, SIGNAL_NAMES["rival_snapshot"], rival_snapshot_view, signals["rival_snapshot"])
    left_out = saved_records.noted(bad)
    if left_out:
        lines += ["", saved_records.left_out_line(left_out)]
    counted = seen or {"snapshots": snaps, **await big_work.count(data, answer_views, data, snaps)}
    return {"project": data["slug"], "label": meta.get("label"), "brand": meta.get("brand", {}), "panel_prompts": len(data["panel"]),
            "by": who.shown(meta.get("by")), "review": who.shown_review(meta.get("review")),
            "dashboard_url": site_address.project_home(data["slug"]),
            "audits": audits, "latest_audit": latest_audit,
            "site_unread": site_unread(meta),
            "experiments": [{**e, "by": who.shown(e["by"])} if "by" in e else e for e in data["experiments"]],
            "settings": meta.get("settings", {}), "todo": todo, "site_changes": changes, "due": due,
            "recount_due": rescore.is_due(meta, meta.get("brand")),
            "ai_bot_visits": signals["bots"][-1] if signals["bots"] else None,
            "ai_traffic": signals["traffic"][-1] if signals["traffic"] else None,
            "search_demand": signals["search"][-1] if signals["search"] else None,
            "ranks": ranks, "backlinks": backlinks, "rival_snapshot": rival_snapshot,
            "view": None, **counted,
            "scheduled_alert": alert,
            "answer_review": review,
            "fact_check_summary": facts,
            **({"unreadable": left_out} if left_out else {}),
            "projects": None, "markdown": "\n".join(lines), "next": nxt}


def site_unread(meta: dict) -> dict | None:
    """Why the newest site check could not read the site. An older engine keeps the note when a later check did read it."""
    note, read = meta.get("site_unread") or None, (meta.get("last_audit") or {}).get("date")
    return None if note and str(note.get("date") or "") < str(read or "") else note


def measure_loaded(data: dict, baseline: str = "", current: str = "") -> dict:
    """Recommendation Share report from an already loaded project (CPU work: call from a thread)."""
    if not asked(data)[0] and data.get("unreadable"):
        raise ValueError(saved_records.left_out_line(data["unreadable"]) + " So there is nothing to measure.")
    runs, questions = asked(data)
    if not runs:
        raise ValueError("This project has no saved AI-answer results yet. Save some with save_results first.")
    exp_rows = tools.normalise_experiments(data["experiments"])
    order = [s["snapshot"] for s in snapshot_trend(data)]  # save order, not alphabetical
    base = stg.clean_part(baseline) if baseline else (order[0] if order else "")
    cur = stg.clean_part(current) if current else (order[-1] if order else "")
    result = tools.measure_rows(_by_id(questions), runs, exp_rows, base, cur)
    extra = cl.panel_warnings(data["panel"], data["meta"].get("brand"))
    if extra:
        result["warnings"] = [*result["warnings"], *extra]
        result["markdown"] = cl.render(result)
    return result


async def measure_project(project: str, baseline: str = "", current: str = "") -> dict:
    data = await load_project(project)
    return await asyncio.to_thread(measure_loaded, data, baseline, current)
