"""What a saved project knows about the business, field by field, and whether the website or a person said it.

One private, revisioned record per project. A field a person set stays as it is when the site is read again. The name,
other names, competitors, country and language also live in the project's brand and settings, where the AI check reads
them: a save writes them there too, and a change made there (for example under Project settings) shows here.
"""
from __future__ import annotations

import json
import re

import business_fields as rules
import history
import storage
import work_actions as work

OPERATIONS = {"business_get", "business_save"}
DONE = ".done"  # after the record's key: the newest version the project's brand and settings already show
# Facts that also live in the project's own record: field -> (part of the record, key).
LINKED = {"name": ("brand", "name"), "other_names": ("brand", "aliases"), "rivals": ("brand", "competitors"),
          "country": ("settings", "country"), "language": ("settings", "language")}


def in_project(meta: dict) -> dict:
    """The linked facts as the project's brand and settings hold them now."""
    out = {field: (meta.get(part) or {}).get(key) or ([] if field in ("other_names", "rivals") else "") for field,
           (part, key) in LINKED.items()}
    plain_codes = {field: out[field] if re.fullmatch(history.SETTINGS_RULES[field][0], str(out[field])) else ""
                   for field in ("country", "language")}
    return {**out, **plain_codes, "name": "" if _is_address(out["name"], meta) else out["name"]}


def _is_address(name: str, meta: dict) -> bool:
    """A project named after its web address has no name yet."""
    return name.lower().removeprefix("https://").removeprefix("http://").removeprefix("www.").strip(
        "/ ") in rules.own_hosts(meta)


def as_project(facts: dict) -> dict:
    """The linked facts of a record, in the form the brand and settings use."""
    return {"name": facts["name"], "other_names": facts["other_names"], "rivals": [r["name"] for r in facts["rivals"]],
            "country": (facts["country"] or {}).get("code", ""), "language": (facts["language"] or {}).get("code", "")}


def _alike(a, b) -> bool:
    return sorted(x.casefold() for x in a) == sorted(x.casefold() for x in b) if isinstance(a,
        list) else a.casefold() == b.casefold()


def from_project(field: str, value, facts: dict):
    if field == "rivals":
        known = {r["name"].casefold(): r for r in facts["rivals"]}
        return [known.get(name.casefold(), {"name": name, "url": "", "why": ""}) for name in value]
    if field in ("country", "language"):
        return rules.coded(field, value, "Set in this project's settings.")
    return value


def outside(record: dict | None, meta: dict) -> tuple[dict, list[str]]:
    """(facts, fields set by a person), with changes made in the project's settings since the last save on top.

    Before the first save, what the project already says about itself was typed by a person or chosen with their assistant."""
    facts, edited = (record["business"], record["edited"]) if record else (rules.EMPTY, [])
    saved = as_project(facts)
    changed = {field: value for field, value in in_project(meta).items() if value != saved[field]
               and (value or record and field != "name")}
    return ({**facts, **{field: from_project(field, value, facts) for field, value in changed.items()}},
            [*edited, *(field for field in changed if field not in edited)])


def view(record: dict | None, meta: dict, warnings: list[str] | None = None, settled: bool = True) -> dict:
    if not record:
        return {"business": None, "revision": 0, "read_on": "", "edited": []}
    facts, edited = outside(record, meta) if settled else (record["business"], record["edited"])
    return {"business": facts, "revision": record["revision"], "read_on": record["read_on"],
            "edited": [f for f in rules.RULES if f in edited], **({"warnings": warnings} if warnings else {})}


def merged(record: dict | None, meta: dict, sent: dict, source: str) -> dict:
    """The next version: a person's fields win over the site's, and the site never overwrites a person's.

    A reading only adds. What it did not find stays as it was, and the names it met are ideas: competitors steer the
    AI check, so only a person picks them."""
    facts, edited = outside(record, meta)
    if source == "person":
        edited, used = [*edited, *(field for field in sent if field not in edited)], sent
    else:
        # Before the first save, project details that match the website are the website's own, not somebody's correction.
        agreed = set() if record else {field for field in LINKED if field in sent
                                       and _alike(as_project({**facts, field: sent[field]})[field],
                                                  in_project(meta)[field])}
        edited = [field for field in edited if field not in agreed]
        used = {field: value for field, value in sent.items() if field not in edited and value
                and (field != "rivals" or field in agreed)}
    facts = {**facts, **used}
    names = [name for name in facts["other_names"] if name.casefold() != facts["name"].casefold()]
    return {"business": {**facts, "other_names": names}, "edited": sorted(edited), "read_on": history.today()
            if source == "site" else (record or {}).get("read_on", "")}


async def publish(project: str, meta: dict, record: dict) -> tuple[dict, list[str]]:
    """Give the project's brand and settings the saved facts, through the same save that scores old answers again."""
    now, wanted = in_project(meta), as_project(record["business"])
    changed = {field: value for field, value in wanted.items() if value != now[field]}
    brand = {LINKED[field][1]: value for field, value in changed.items() if LINKED[field][0] == "brand"
             and (value or field != "name")}
    settings = {field: value for field, value in changed.items() if field in ("country", "language") and value}
    warnings: list[str] = []
    if brand or settings:
        saved = await history._save_results(project, [], None, None, brand, False, False, settings)
        warnings = [w for w in saved["warnings"] if w in (history.SCHEDULE_NAMES, history.SCORE_AGAIN)]
    cleared = tuple(field for field, value in changed.items() if field in ("country", "language") and not value)
    if cleared:
        await history.clear_settings(project, cleared)
    return await history._require_project(project), warnings


async def unfinished(store, key: str, record: dict | None, meta: dict) -> bool:
    """True when the newest version never reached the project: its save was cut off between the two writes.

    The note left after a finished save tells this apart from somebody setting the old value again later."""
    if not record or (await store.store.get(key + DONE) or {}).get("revision") == record["revision"]:
        return False
    now, wanted = in_project(meta), as_project(record["business"])
    return any(now[field] == before != wanted[field] for field, before in record["_before"].items())


async def finish(project: str, store, key: str, record: dict, meta: dict) -> tuple[dict, list[str]]:
    published = await publish(project, meta, record)
    await store.store.set(key + DONE, {"revision": record["revision"]})
    return published


async def save(project: str, store, key: str, record: dict | None, meta: dict, data: dict) -> dict:
    work.valid_keys(data, ("expected_revision", "business", "source"))
    source = data.get("source")
    if source not in ("site", "person"):
        raise ValueError("Set source to 'site' for facts read from the website, or 'person' for facts someone typed "
                         "or confirmed.")
    sent = rules.clean(data.get("business"), rules.own_hosts(meta), source)
    if source == "site" and data["business"].get("name_source") == "address":
        sent = {field: value for field, value in sent.items() if field != "name"}  # a guess, never better than a name
    warnings: list[str] = []
    if await unfinished(store, key, record, meta):  # before anything else, or its values look like somebody's edits
        meta, warnings = await finish(project, store, key, record, meta)
    if await store.replay(key, data):
        return view(record, meta, warnings)
    work.validate_revision(data, record["revision"] if record else 0)
    updated = merged(record, meta, sent, source)
    if record and all(updated[part] == record[part] for part in ("business", "edited", "read_on")):
        return view(record, meta)
    saved = await store.set(key, {**updated, "revision": (record["revision"] if record else 0) + 1,
                                  "saved_at": work.now(), "_before": in_project(meta)})
    meta, warnings = await finish(project, store, key, saved, meta)
    return view(saved, meta, warnings)


async def execute(project: str, operation: str, data: dict) -> dict:
    if operation not in OPERATIONS:
        raise ValueError("Unknown business operation.")
    be = await storage.get_backend()
    reading = operation == "business_get"
    if reading:
        work.valid_keys(data, ())
    async with history.alone(be, project):
        meta = await history._require_project(project)
        private = await be.existing_private_store() if reading else await be.private_store()
        if private is None:
            return view(None, meta)
        store = await work.RevisionStore.open(be, private, work.tag(json.dumps([operation, data], sort_keys=True)))
        key = work.prefix(be, project) + ".business"
        record = await store.get(key)
        if reading:
            return view(record, meta, settled=not await unfinished(store, key, record, meta))
        return await save(project, store, key, record, meta, data)
