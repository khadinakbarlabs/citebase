"""Content drafts and their Google Docs copies.

A content draft is an answer article, a comparison page or a page refresh the user is writing. Each draft
(and each saved outreach email draft) can be opened in Google Docs: the dashboard's Google function writes
the doc with the user's own `drive.file` grant and records the doc here. "Bring back edits" reads the doc
text back, replaces the draft text, marks it "edited in Google Docs" and re-runs the content checks.

A draft that was edited in Citebase since the copy is not replaced until the caller says which text to keep. The text
that loses stays as the draft's earlier version, one step back, and `doc_put_back` swaps the two.

Doc text is treated as data only: it is stored and checked, never followed as instructions.
"""
from __future__ import annotations

import datetime as dt
import hashlib
import json
import re

import fact_checks
import history
import saved_records
import storage
import tools
import work_actions
import work_outreach

TYPES = {"answer_article": "Answer article", "comparison_page": "Comparison page", "refresh": "Page refresh"}
STATES = ("in_progress", "approved")
KINDS = ("content", "outreach")
KEEP = ("google_doc", "draft")
MAX_BODY = 60_000
MAX_TITLE = 200
MAX_DRAFTS = 200
LIST_TEXT = 2_500_000  # bytes of draft text in one list: the dashboard's relay carries 4 MB per answer
OUTREACH_BODY = 8000
DOC_ID = re.compile(r"[A-Za-z0-9_-]{20,128}")
DRAFT_ID = re.compile(r"cd-[0-9a-f]{32}")
PROSPECT_ID = re.compile(r"[0-9a-f]{64}")
DOC_FORMATS = (1, 2)  # how the doc was written: 1 = marks typed out as text, 2 = real formatting
DOC_REVISION = re.compile(r"[\x21-\x7e]{1,400}")
DOC_PRINT = re.compile(r"[0-9a-f]{64}")
STAMP = {"doc_format": lambda v: type(v) is int and v in DOC_FORMATS,
         "doc_revision": lambda v: isinstance(v, str) and bool(DOC_REVISION.fullmatch(v)),
         "doc_print": lambda v: isinstance(v, str) and bool(DOC_PRINT.fullmatch(v))}
CONTROL = re.compile(r"[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]")


def now() -> str:
    return dt.datetime.now(dt.timezone.utc).isoformat()


def doc_url(doc_id: str) -> str:
    return "https://docs.google.com/document/d/" + doc_id + "/edit"


def clean_text(value, name: str, limit: int, required: bool = False) -> str:
    """Plain text from a form or a Google Doc: no control characters, Unix line ends, bounded length."""
    if value is None:
        value = ""
    if not isinstance(value, str):
        raise ValueError(f"Send the {name} as text.")
    text = CONTROL.sub("", value.replace("\r\n", "\n").replace("\r", "\n")).strip()
    if required and not text:
        raise ValueError(f"Add the {name} first.")
    if len(text) > limit:
        raise ValueError(f"The {name} is too long (limit {limit:,} characters). Shorten it and try again.")
    return text


def checks_for(text: str, target_search: str = "") -> dict:
    """Run the existing local checks: the AI-writing style lint and, with a target search, the publish gate."""
    if not text.strip():
        return {"ready": False, "ai_style_pass": False, "problems": ["The draft is empty."], "checked_at": now()}
    result = tools.check_ai_content(text, target_search=target_search or None)
    page = result.get("page_check") or {}
    problems = list(page.get("problems") or [])
    if not result["pass"]:
        problems.insert(0, "Parts of the text read like AI writing. Rewrite the flagged phrases, then check again.")
    return {"ready": bool(result["pass"] and not problems), "ai_style_pass": result["pass"],
            "words": result["words"], "density_per_1000_words": result["density_per_1000_words"],
            "top_patterns": result["by_pattern"][:3], "problems": problems[:10], "checked_at": now()}


def doc_key(base: str, kind: str, ident: str) -> str:
    return f"{base}.gdoc.{kind}.{ident}"


def earlier_key(base: str, kind: str, ident: str) -> str:
    return f"{base}.gdoc-earlier.{kind}.{ident}"


def text_hash(source: dict) -> str:
    return hashlib.sha256(f"{source['title']}\n{source['body']}".encode()).hexdigest()


def stamp_of(data: dict) -> dict:
    """What the dashboard noted about the doc as it stood when it was last written or read."""
    given = {name: data[name] for name in STAMP if name in data}
    if not all(STAMP[name](value) for name, value in given.items()):
        raise ValueError("That Google Doc could not be recognised. Open the draft in Google Docs again.")
    return given


def draft_changed(link: dict | None, source: dict) -> bool:
    """Was the draft edited in Citebase since it was last copied or brought back? An approval gives it a new revision too,
    so where the link knows the text that was copied, the text decides."""
    if not link:
        return False
    known = link.get("imported_revision")
    if source["revision"] == (link.get("exported_revision") if known is None else known):
        return False
    return link.get("copied_text") != text_hash(source)


def kind_and_id(data: dict) -> tuple[str, str]:
    kind, ident = data.get("kind"), data.get("id")
    if kind not in KINDS or not isinstance(ident, str):
        raise ValueError("Choose a saved draft to open in Google Docs.")
    if kind == "content" and not DRAFT_ID.fullmatch(ident):
        raise ValueError("Choose a saved content draft.")
    if kind == "outreach" and not PROSPECT_ID.fullmatch(ident):
        raise ValueError("Choose a saved outreach draft.")
    return kind, ident


def doc_id_of(data: dict) -> str:
    value = data.get("doc_id")
    if not isinstance(value, str) or not DOC_ID.fullmatch(value):
        raise ValueError("That Google Doc could not be recognised. Open the draft in Google Docs again.")
    return value


def present(draft: dict, link: dict | None) -> dict:
    return {**work_actions.visible(draft), "label": TYPES[draft["type"]], "google_doc": link}


def readable(draft) -> bool:
    return (isinstance(draft, dict) and type(draft.get("revision")) is int and str(draft.get("type")) in TYPES
            and all(isinstance(draft.get(name), str) for name in ("id", "title", "body", "status")))


def listed(drafts: list[dict], links: dict) -> dict:
    """The drafts for the list, newest first. 200 long texts do not fit in one answer, so past LIST_TEXT the older ones
    come without `body`, and without `revision` so that nothing can be saved over a text the page never had."""
    rows, size = [], 0
    for draft in drafts:
        row = present(draft, links.get("content." + draft["id"]))
        size += len(json.dumps(draft["body"], ensure_ascii=False).encode())
        if size > LIST_TEXT:
            row = {k: v for k, v in row.items() if k not in ("body", "revision")}
        rows.append(row)
    if size <= LIST_TEXT:
        return {"drafts": rows}
    return {"drafts": rows, "note": "Older drafts are listed without their text. Read one with doc_draft_get, kind "
                                    "'content' and its id."}


def blank_draft(ident: str) -> dict:
    return {"id": ident, "type": "answer_article", "title": "", "body": "", "status": "in_progress",
            "target_search": "", "page_url": "", "edited_in": "", "checks": None, "revision": 0}


def apply_fields(current: dict, data: dict, meta: dict) -> dict:
    result = dict(current)
    if "type" in data:
        if data["type"] not in TYPES:
            raise ValueError("Choose answer article, comparison page or page refresh.")
        result["type"] = data["type"]
    for name, limit in (("title", MAX_TITLE), ("body", MAX_BODY), ("target_search", 200)):
        if name in data:
            result[name] = clean_text(data[name], name.replace("_", " "), limit)
    if "page_url" in data:
        result["page_url"] = work_actions.check_page(fact_checks.field(data, "page_url", 2000), meta)
    if not result["title"]:
        raise ValueError("Give the draft a title.")
    if "\n" in result["title"]:
        raise ValueError("The title must fit on one line.")
    return result


async def content_save(store, base, data, meta):
    work_actions.valid_keys(data, ("id", "type", "title", "body", "status", "target_search", "page_url",
                                   "expected_revision"))
    supplied = data.get("id")
    if supplied is not None and (not isinstance(supplied, str) or not DRAFT_ID.fullmatch(supplied)):
        raise ValueError("Choose a saved content draft.")
    ident = supplied or "cd-" + work_actions.tag(base + "/" + store.mutation)
    key = base + ".content." + ident
    receipt = await store.replay(key, data)
    if receipt:
        return receipt
    saved = await store.get(key)
    if supplied and not saved:
        raise ValueError("Choose a saved content draft.")
    if not saved and sum(d is not None for d in await store.records(base + ".content.")) >= MAX_DRAFTS:
        raise ValueError(f"This project already has {MAX_DRAFTS} content drafts.")
    current = saved or blank_draft(ident)
    work_actions.validate_revision(data, current["revision"])
    result = apply_fields(current, data, meta)
    status = data.get("status", result["status"])
    if status not in STATES:
        raise ValueError("Choose in progress or approved.")
    if (result["title"], result["body"]) != (current["title"], current["body"]):
        result.update(edited_in="", checks=None)
        if "status" not in data:
            status = "in_progress"  # changed text needs a fresh approval
    if status == "approved":
        checks = checks_for(result["body"], result["target_search"])
        result["checks"] = checks
        if not checks["ready"]:
            raise ValueError("Not ready to approve yet. " + " ".join(checks["problems"][:3]))
    result["status"] = status
    if saved and result == current:
        return current
    result.update(revision=current["revision"] + 1, updated_at=now())
    return await store.set(key, result)


async def links_for(store, base) -> dict:
    links = {}
    for key in await store.store.keys(base + ".gdoc."):
        value = await store.store.get(key)
        if isinstance(value, dict) and value:
            links[key[len(base) + len(".gdoc."):]] = value
    return links


async def source_for(slug, store, base, kind, ident) -> dict:
    """The exportable text of one draft, with its current revision."""
    if kind == "content":
        draft = await store.get(base + ".content." + ident)
        if not draft or draft["status"] not in STATES:
            raise ValueError("Choose a saved content draft that is in progress or approved.")
        return {"kind": kind, "id": ident, "label": TYPES[draft["type"]], "title": draft["title"],
                "body": draft["body"], "status": draft["status"], "revision": draft["revision"],
                "target_search": draft["target_search"]}
    rows = (await work_outreach.execute(slug, "prospects_list", {}))["prospects"]
    row = next((r for r in rows if r["id"] == ident), None)
    draft = row and row.get("draft")
    if not draft:
        raise ValueError("Choose a prospect with a saved outreach draft.")
    if row.get("suppressed") or row.get("outcome") == "declined" or row.get("closedDraftVersion") == draft["version"]:
        raise ValueError("This outreach draft is closed. Write a new draft first.")
    return {"kind": kind, "id": ident, "label": "Outreach email", "title": draft["subject"], "body": draft["body"],
            "status": "approved" if draft.get("approved") else "in_progress", "revision": draft["revision"],
            "target_search": ""}


async def keep_earlier(store, base, source, title, body, origin) -> str:
    """The text that is about to lose. One per draft: the next one takes its place."""
    at = now()
    await store.store.set(earlier_key(base, source["kind"], source["id"]),
                          {"title": title, "body": body, "from": origin, "at": at})
    return at


async def link_save(store, base, data, source) -> dict:
    doc_id = doc_id_of(data)
    revision = data.get("exported_revision")
    if type(revision) is not int or revision != source["revision"]:
        raise ValueError("The draft changed while it was being copied. Open it in Google Docs again.")
    stamp = stamp_of(data)
    replaced = clean_text(data.get("replaced_text"), "document text", MAX_BODY)
    title = clean_text(data.get("replaced_title"), "title", MAX_TITLE) or source["title"]
    key = doc_key(base, source["kind"], source["id"])
    previous = await store.store.get(key) or {}
    earlier_at = previous.get("earlier_at")
    if replaced:
        earlier_at = await keep_earlier(store, base, source, title, replaced, "google_doc")
    link = {"doc_id": doc_id, "url": doc_url(doc_id), "exported_at": now(), "exported_revision": revision,
            "copied_text": text_hash(source), **stamp, **({"earlier_at": earlier_at} if earlier_at else {}),
            "imported_at": previous.get("imported_at") if previous.get("doc_id") == doc_id else None}
    await store.store.set(key, link)
    return link


def fields_of(data, source) -> tuple[str, str]:
    """The title and the text that came in, cleaned the way the draft's kind needs."""
    email = source["kind"] == "outreach"
    title = clean_text(data.get("title"), "subject" if email else "title", 250 if email else MAX_TITLE) or source["title"]
    body = clean_text(data.get("text"), "email text" if email else "document text", OUTREACH_BODY if email else MAX_BODY, required=True)
    return title.split("\n", 1)[0], body


async def replace_draft(be, slug, store, base, source, revision, title, body, edited_in) -> dict:
    """The draft with another text. It needs a fresh approval. An email goes through work_outreach, which takes the
    project's turn itself, so this must not be called while it is held."""
    if source["kind"] == "outreach":
        return (await work_outreach.execute(slug, "draft_save", {"prospectId": source["id"], "subject": title, "body": body,
                                                                 "expected_revision": revision}))["draft"]
    async with history.saving(be, slug):
        key = base + ".content." + source["id"]
        current = await store.get(key)
        work_actions.validate_revision({"expected_revision": revision}, current["revision"])
        return await store.set(key, {**current, "title": title, "body": body, "status": "in_progress", "edited_in": edited_in,
                                     "checks": checks_for(body, current["target_search"]), "revision": current["revision"] + 1,
                                     "updated_at": now()})


async def swap_text(be, slug, store, base, source, revision, title, body, edited_in) -> tuple[dict, str]:
    """Keeps the present text as the earlier version, then replaces it. When that is refused the earlier version stays
    what it was."""
    key = earlier_key(base, source["kind"], source["id"])
    before = await store.store.get(key)
    async with history.saving(be, slug):
        at = await keep_earlier(store, base, source, source["title"], source["body"], "citebase")
    try:
        return await replace_draft(be, slug, store, base, source, revision, title, body, edited_in), at
    except ValueError:
        async with history.saving(be, slug):
            await store.store.set(key, before)
        raise


async def update_link(be, slug, store, key, **fields) -> dict | None:
    async with history.saving(be, slug):
        link = await store.store.get(key)
        if link:
            link = {**link, **fields}
            await store.store.set(key, link)
        return link


async def answer(store, base, source, saved, link) -> dict:
    """A changed draft as the dashboard shows it, with the checks on its text."""
    if source["kind"] == "content":
        return {"draft": present(saved, link), "checks": saved.get("checks") or checks_for(saved["body"], saved["target_search"])}
    return {"draft": saved, "checks": checks_for(saved["body"]), "google_doc": link}


async def saved_draft(slug, store, base, source) -> dict:
    if source["kind"] == "content":
        return await store.get(base + ".content." + source["id"])
    rows = (await work_outreach.execute(slug, "prospects_list", {}))["prospects"]
    return next(r for r in rows if r["id"] == source["id"])["draft"]


async def doc_import(be, slug, store, base, data):
    work_actions.valid_keys(data, ("kind", "id", "doc_id", "title", "text", "expected_revision", "keep", *STAMP))
    kind, ident = kind_and_id(data)
    doc_id, stamp, keep = doc_id_of(data), stamp_of(data), data.get("keep")
    if "keep" in data and keep not in KEEP:
        raise ValueError("Choose which text to keep: 'google_doc' or 'draft'.")
    source = await source_for(slug, store, base, kind, ident)
    key = doc_key(base, kind, ident)
    link = await store.store.get(key)
    if not link or link.get("doc_id") != doc_id:
        raise ValueError("This Google Doc is not the one Citebase made for this draft. Open the draft in Google Docs again.")
    title, body = fields_of(data, source)
    work_actions.validate_revision(data, source["revision"])
    if (title, body) == (source["title"], source["body"]):
        link = await update_link(be, slug, store, key, **stamp, imported_revision=source["revision"], copied_text=text_hash(source))
        return await answer(store, base, source, await saved_draft(slug, store, base, source), link)
    if keep is None and draft_changed(link, source):
        raise ValueError("This draft was edited in Citebase after it was copied to Google Docs. Nothing was saved. Read both "
                         "texts, then say which one to keep: 'google_doc' or 'draft'. The other one stays as the earlier version.")
    if keep == "draft":
        # The link still says that the draft changed: bringing the doc back later is asked about again.
        async with history.saving(be, slug):
            at = await keep_earlier(store, base, source, title, body, "google_doc")
        link = await update_link(be, slug, store, key, **stamp, earlier_at=at)
        return await answer(store, base, source, await saved_draft(slug, store, base, source), link)
    saved, at = await swap_text(be, slug, store, base, source, data["expected_revision"], title, body, "google_docs")
    link = await update_link(be, slug, store, key, **stamp, imported_at=now(), imported_revision=saved["revision"], earlier_at=at,
                             copied_text=text_hash({"title": title, "body": body}))
    if kind == "outreach":
        saved = {**saved, "edited_in": "google_docs"}
    return {**await answer(store, base, source, saved, link), "edited_in": "google_docs"}


async def put_back(be, slug, store, base, data):
    """Swaps the draft with its earlier version, so pressing it twice changes nothing."""
    work_actions.valid_keys(data, ("kind", "id", "expected_revision"))
    kind, ident = kind_and_id(data)
    source = await source_for(slug, store, base, kind, ident)
    earlier = await store.store.get(earlier_key(base, kind, ident))
    if not earlier:
        raise ValueError("There is no earlier version of this draft.")
    work_actions.validate_revision(data, source["revision"])
    title, body = fields_of({"title": earlier["title"], "text": earlier["body"]}, source)
    saved, at = await swap_text(be, slug, store, base, source, data["expected_revision"], title, body, "")
    link = await update_link(be, slug, store, doc_key(base, kind, ident), earlier_at=at)
    return await answer(store, base, source, saved, link)


async def execute(project, operation, data):
    slug = storage.clean_slug(project)
    if operation not in {"content_drafts_list", "content_draft_save", "doc_draft_get", "doc_link_save",
                         "doc_import_save", "doc_put_back"}:
        raise ValueError("Unknown project work operation.")
    if not isinstance(data, dict):
        raise ValueError("Send project work fields as an object.")
    be = await storage.get_backend()
    meta = await be.get(storage.key(slug, "meta"))
    if meta is None:
        raise ValueError("Choose an existing project.")
    meta, _ = saved_records.meta(meta, slug)
    base = work_actions.prefix(be, slug)
    mutation = work_actions.tag(json.dumps([operation, data], sort_keys=True, ensure_ascii=True))
    store = await work_actions.RevisionStore.open(be, await be.private_store(), mutation)
    if operation == "content_drafts_list":
        work_actions.valid_keys(data, ())
        saved = await store.records(base + ".content.")
        drafts = sorted(filter(readable, saved), key=lambda d: str(d.get("updated_at") or ""), reverse=True)
        links = await links_for(store, base)
        left_out = len(saved) - len(drafts)  # half saved or damaged: the others are still shown
        return {**listed(drafts, links), "types": TYPES, **({"left_out": left_out} if left_out else {}),
                "outreach_docs": {k.split(".", 1)[1]: v for k, v in links.items() if k.startswith("outreach.")}}
    if operation == "content_draft_save":
        async with history.saving(be, slug):
            saved = await content_save(store, base, data, meta)
            link = await store.store.get(doc_key(base, "content", saved["id"]))
        return {"draft": present(saved, link)}
    if operation == "doc_draft_get":
        work_actions.valid_keys(data, ("kind", "id"))
        kind, ident = kind_and_id(data)
        source = await source_for(slug, store, base, kind, ident)
        link = await store.store.get(doc_key(base, kind, ident))
        return {"draft": source, "google_doc": link, "draft_changed": draft_changed(link, source),
                "earlier": await store.store.get(earlier_key(base, kind, ident))}
    if operation == "doc_link_save":
        work_actions.valid_keys(data, ("kind", "id", "doc_id", "exported_revision", "replaced_title", "replaced_text", *STAMP))
        kind, ident = kind_and_id(data)
        source = await source_for(slug, store, base, kind, ident)
        async with history.saving(be, slug):
            return {"google_doc": await link_save(store, base, data, source)}
    if operation == "doc_put_back":
        return await put_back(be, slug, store, base, data)
    return await doc_import(be, slug, store, base, data)
