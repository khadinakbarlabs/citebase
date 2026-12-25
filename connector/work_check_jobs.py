"""The record of one started paid AI check, kept with its project in the caller's own Apify account.

The dashboard writes it before the first paid start and after every step, so a closed tab, another browser or another
device can show the same progress and finish the import. Nothing here starts, reads or imports a run: this is only the
receipt. Each write names the revision it was based on, and one atomic election decides between two writers, so a
second device can neither start a check while one is recorded nor wipe a newer record.
"""
from __future__ import annotations

import datetime as dt
import re
import uuid

import history
import storage
import work_actions
from scheduled_import import MAX_DATASETS

MAX_RUNS = MAX_DATASETS  # one import reads at most this many finished runs
MAX_CLOSED = 20  # finished checks remembered, so a tab left open cannot bring one back
CLOCK_SKEW = dt.timedelta(days=1)  # the start time comes from the visitor's own clock
FIELDS = {"at", "round", "append", "runs", "start_state", "import_state"}
START_STATES = ("starting", "uncertain", "partial", None)
IMPORT_STATES = (None, "submitted", "refused")  # in the order they can happen
RUN_ID = re.compile(r"[A-Za-z0-9]{10,40}")  # Apify makes 17 today
STARTED_AT = re.compile(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z")
EMPTY = {"revision": 0, "job": None, "saved_at": None, "closed": []}


def clean_at(value) -> str:
    message = "The check's start time must be a UTC time such as 2026-12-20T10:00:00Z."
    if not isinstance(value, str) or not STARTED_AT.fullmatch(value):
        raise ValueError(message)
    try:
        moment = dt.datetime.fromisoformat(value[:-1] + "+00:00")
    except ValueError:
        raise ValueError(message) from None
    if moment > dt.datetime.now(dt.timezone.utc) + CLOCK_SKEW:
        raise ValueError(message)
    return value


def clean_runs(value) -> list[str]:
    if not isinstance(value, list) or len(value) > MAX_RUNS:
        raise ValueError(f"The check's runs must be a list of at most {MAX_RUNS} Apify run ids.")
    if any(not isinstance(run, str) or not RUN_ID.fullmatch(run) for run in value) or len(set(value)) != len(value):
        raise ValueError("Each run must be a different Apify run id, letters and numbers only.")
    return list(value)


def clean_job(value) -> dict:
    if not isinstance(value, dict) or set(value) != FIELDS:
        raise ValueError(f"The check record needs exactly these fields: {', '.join(sorted(FIELDS))}.")
    label, start, imported = value["round"], value["start_state"], value["import_state"]
    if not isinstance(label, str) or storage.clean_part(label) != label:
        raise ValueError("The check's round name needs 1 to 40 letters, numbers or dashes.")
    if type(value["append"]) is not bool:
        raise ValueError("The check's append field must be true or false.")
    if not (start is None or isinstance(start, str)) or start not in START_STATES:
        raise ValueError("The check's start state must be starting, uncertain, partial or empty.")
    if not (imported is None or isinstance(imported, str)) or imported not in IMPORT_STATES:
        raise ValueError("The check's import state must be submitted, refused or empty.")
    runs = clean_runs(value["runs"])
    if start is None and not runs:
        raise ValueError("A check that has started needs its run ids.")
    if imported and start:
        raise ValueError("Only a check that has fully started can be imported.")
    return {"at": clean_at(value["at"]), "round": label, "append": value["append"], "runs": runs,
            "start_state": start, "import_state": imported}


def clean_revision(value, *, required: bool) -> int | None:
    if value is None and not required:
        return None
    if type(value) is not int or value < 0:
        raise ValueError("Send the revision you last read as expected_revision.")
    return value


def check_step(old: dict, new: dict) -> None:
    """A recorded check only moves forward: accepted runs and an attempted import are never forgotten."""
    kept_runs = new["runs"][:len(old["runs"])] == old["runs"]
    same_round = (new["round"], new["append"]) == (old["round"], old["append"])
    start_forward = old["start_state"] == "starting" or new["start_state"] == old["start_state"]
    import_forward = IMPORT_STATES.index(new["import_state"]) >= IMPORT_STATES.index(old["import_state"])
    if not (kept_runs and same_round and start_forward and import_forward):
        raise ValueError("This would drop a step that is already recorded for the check. Reload the project.")


def age_seconds(record: dict) -> int | None:
    if not record["job"] or not record["saved_at"]:
        return None
    saved = dt.datetime.fromisoformat(record["saved_at"])
    return max(0, int((dt.datetime.now(dt.timezone.utc) - saved).total_seconds()))


def shown(record: dict) -> dict:
    return {"job": record["job"], "revision": record["revision"], "age_s": age_seconds(record)}


async def _latest(store, key: str) -> dict:
    record = await store.get(key) if store else None
    return {**EMPTY, **work_actions.visible(record)} if record else EMPTY


async def _write(store, key: str, current: dict, job: dict | None, closed: list[str]) -> tuple[bool, dict]:
    """(True, new record) when this write won, (False, the winning record) when another device was first."""
    record = {"revision": current["revision"] + 1, "job": job, "closed": closed[-MAX_CLOSED:],
              "saved_at": dt.datetime.now(dt.timezone.utc).isoformat()}
    try:
        record = work_actions.visible(await store.set(key, record))
    except ValueError:
        winner = await _latest(store, key)
        if winner["revision"] < record["revision"]:
            raise  # the storage itself failed: nobody won
        return False, winner
    return True, record


def conflict(record: dict, at: str) -> str:
    job = record["job"]
    if job is None:
        return "finished" if at in record["closed"] else "changed"
    return "changed" if job["at"] == at else "other_job"


async def _save(store, key: str, data: dict) -> dict:
    work_actions.valid_keys(data, ("job", "expected_revision"))
    job = clean_job(data.get("job"))
    expected = clean_revision(data.get("expected_revision"), required=False)
    current = await _latest(store, key)
    recorded = current["job"]
    if recorded and recorded["at"] == job["at"] and expected == current["revision"]:
        check_step(recorded, job)
    elif recorded or job["at"] in current["closed"]:
        return {"saved": False, "reason": conflict(current, job["at"]), **shown(current)}
    won, record = await _write(store, key, current, job, current["closed"])
    return {"saved": True, **shown(record)} if won else {
        "saved": False, "reason": conflict(record, job["at"]), **shown(record)}


async def _clear(store, key: str, data: dict) -> dict:
    work_actions.valid_keys(data, ("at", "expected_revision"))
    at = clean_at(data.get("at"))
    expected = clean_revision(data.get("expected_revision"), required=True)
    current = await _latest(store, key)
    recorded = current["job"]
    if recorded is None and at in current["closed"]:
        return {"cleared": True, **shown(current)}
    if (recorded and recorded["at"] != at) or expected != current["revision"]:
        return {"cleared": False, "reason": conflict(current, at), **shown(current)}
    won, record = await _write(store, key, current, None, [*current["closed"], at])
    done = won or (record["job"] is None and at in record["closed"])
    return {"cleared": True, **shown(record)} if done else {
        "cleared": False, "reason": conflict(record, at), **shown(record)}


async def execute(project, operation, data):
    slug = storage.clean_slug(project)
    if not isinstance(data, dict):
        raise ValueError("Provide the operation fields as an object.")
    if operation not in ("check_job_get", "check_job_save", "check_job_clear"):
        raise ValueError("Select a supported check record operation.")
    be = await storage.get_backend()
    reading = operation == "check_job_get"
    if reading:
        work_actions.valid_keys(data, ())
    async with history.alone(be, slug):
        await history._require_project(slug)
        key = work_actions.prefix(be, slug) + ".check-job"
        private = await be.existing_private_store() if reading else await be.private_store()
        # Every request is its own writer: two devices sending the same step must not both be told they won.
        store = await work_actions.RevisionStore.open(be, private, uuid.uuid4().hex) if private is not None else None
        if reading:
            return shown(await _latest(store, key))
        return await (_save if operation == "check_job_save" else _clear)(store, key, data)
