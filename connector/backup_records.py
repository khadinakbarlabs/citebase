"""What a backup file may bring back: every kind of record a project saves, and what each may hold.

A backup is a file from somebody's computer, so nothing in it is trusted. Each record is taken apart and built again from
the fields Citebase knows: unknown fields are dropped, a web address must be http(s), and a record that does not fit is
refused as a whole (`Damaged`). work_restore.py leaves that one out and says so.

Never brought back, whatever the file says: sign-ins and what connected apps left behind, automatic checks and paid checks
that were under way, public links, and any yes to send an email.
"""
from __future__ import annotations

import datetime as dt
import json
import re
from typing import NamedTuple

import business_fields
import fact_checks
import history
import storage
import tools
import who
import work_actions
import work_docs
import work_indexnow
import work_insights
import work_offpage
import work_onboarding
import work_outlook_replies
import work_outreach
import work_people
import work_replies
import work_research

cl = tools.cl
DAY = r"\d{4}-\d{2}-\d{2}"
HEX32, HEX64 = re.compile("[a-f0-9]{32}"), re.compile("[a-f0-9]{64}")
LINK_NAME = re.compile(r"(?:^|_)(?:url|urls|link|links|href)$|(?:Url|Urls|Link|Links)$")
CONTROL = re.compile(r"[\x00-\x1f\x7f]")
MAX_REVISION = 10**6
MAX_DEPTH, MAX_LIST, MAX_TEXT = 8, 6000, 60_000
MAX_ANSWERS = 100_000  # in one round: a round grows with every check that is added to it


class Damaged(ValueError):
    """A record that is not one Citebase wrote."""


def need(ok) -> None:
    if not ok:
        raise Damaged("This record is damaged.")


# ---------------------------------------------------------------- one value
def text(limit=2000, *, line=False, empty=True):
    def rule(value):
        need(isinstance(value, str) and len(value) <= limit and (empty or value.strip()) and not (line and CONTROL.search(value)))
        return value
    return rule


def like(pattern):
    shape = re.compile(pattern)

    def rule(value):
        need(isinstance(value, str) and shape.fullmatch(value))
        return value
    return rule


def one_of(*allowed):
    def rule(value):
        need(isinstance(value, (str, type(None))) and value in allowed)
        return value
    return rule


def number(value):
    need(type(value) in (int, float) and abs(value) <= 10**15)  # also refuses what is not a number
    return value


def whole(low=0, high=10**12):
    def rule(value):
        need(type(value) is int and low <= value <= high)
        return value
    return rule


def yes_no(value):
    need(type(value) is bool)
    return value


def flag(value):
    need(value in (0, 1, True, False) and type(value) in (int, bool))
    return value


def day(value):
    need(isinstance(value, str) and re.fullmatch(DAY, value))
    try:
        dt.date.fromisoformat(value)
    except ValueError:
        need(False)
    return value


def link(value):
    """A web address, or '' for anything a page must never open."""
    if not isinstance(value, str) or len(value) > 3000 or CONTROL.search(value):
        return ""
    return value if re.match(r"https?://[^\s/]", value, re.I) else ""


def address(value):
    need(isinstance(value, str))
    try:
        clean = work_outreach.email(value)
    except ValueError:
        raise Damaged("This record is damaged.") from None
    return clean


def maybe(rule):
    return lambda value: None if value is None else rule(value)


def either(*rules):
    def rule(value):
        for option in rules:
            try:
                return option(value)
            except Damaged:
                continue
        raise Damaged("This record is damaged.")
    return rule


# ---------------------------------------------------------------- lists and objects
def many(rule, limit=MAX_LIST):
    def every(value):
        need(isinstance(value, list) and len(value) <= limit)
        return [rule(item) for item in value]
    return every


def table(name, rule, limit=MAX_LIST):
    def every(value):
        need(isinstance(value, dict) and len(value) <= limit)
        return {name(key): rule(item) for key, item in value.items()}
    return every


def shape(required, optional=None, rest=None):
    """An object with these fields. Others are dropped, or read by `rest`. An optional field may be empty (None)."""
    known = {**required, **{name: maybe(rule) for name, rule in (optional or {}).items()}}

    def rule(value):
        need(isinstance(value, dict) and all(name in value for name in required))
        out = {}
        for name, item in value.items():
            if name in known:
                out[name] = known[name](item)
            elif rest and name[:1] != "_":
                out[name] = rest(item, name)
        return out
    return rule


def plain(value, name="", depth=0):
    """Measured numbers and wording that only pages show: any simple data, within bounds and without unsafe addresses."""
    need(depth <= MAX_DEPTH)
    if isinstance(value, str):
        need(len(value) <= MAX_TEXT)
        return link(value) if LINK_NAME.search(name) else value
    if value is None or type(value) is bool:
        return value
    if isinstance(value, list):
        need(len(value) <= MAX_LIST)
        rows = [plain(item, name, depth + 1) for item in value]
        return [row for row, before in zip(rows, value) if row != "" or before == ""]
    if isinstance(value, dict):
        need(len(value) <= MAX_LIST and all(len(key) <= 3100 for key in value))
        return {key: plain(item, key, depth + 1) for key, item in value.items() if key[:1] != "_"}
    return number(value)


def without_scripts(value):
    """Wherever an address may stand, a page could open it. One that runs something becomes empty."""
    if isinstance(value, str):
        start = re.sub(r"[\x00-\x20]", "", value[:200]).lower()
        return "" if start.startswith(("javascript:", "vbscript:", "data:text/", "data:image/svg")) else value
    if isinstance(value, list):
        return [without_scripts(item) for item in value]
    return {key: without_scripts(item) for key, item in value.items()} if isinstance(value, dict) else value


facts = shape({}, rest=plain)  # an object of such values


def checked(clean):
    """A rule of the module that saves this kind of record. What it refuses is damaged here."""
    def rule(value):
        try:
            return clean(value)
        except Damaged:
            raise
        except (ValueError, TypeError, KeyError, AttributeError, IndexError):
            raise Damaged("This record is damaged.") from None
    return rule


# ---------------------------------------------------------------- the project's own records
label, hex32, hex64 = like("[A-Za-z0-9_-]{1,40}"), like(HEX32.pattern), like(HEX64.pattern)
dataset = like(r"[A-Za-z0-9][A-Za-z0-9~._-]{4,79}")


def soft(rule, instead):
    """For parts of the main record: one bad part must not cost the whole project."""
    def read(value):
        try:
            return rule(value)
        except (ValueError, TypeError):
            return instead
    return read


def by(value):
    """Who did it, as who.py keeps it and as the loader of the file may say it. Anything else is no note at all."""
    said = who.from_a_file(value)
    need(said is not None)
    return said


def some(rule):
    """A table of notes: the ones that fit."""
    def read(value):
        need(isinstance(value, dict) and len(value) <= MAX_LIST)
        read_each = {key: soft(rule, None)(item) for key, item in value.items()}
        return {key: item for key, item in read_each.items() if item is not None}
    return read


META = shape({}, {
    "created": soft(day, None), "updated": soft(day, None),
    "by": soft(by, None), "snapshot_by": soft(some(by), None), "review": soft(shape({"by": by, "at": day}), None),
    "brand": soft(checked(history.clean_brand), {}), "settings": soft(checked(history.clean_settings), {}),
    "snapshots": soft(table(label, day, storage.MAX_SNAPSHOTS), {}), "panel_hashes": soft(table(label, text(80)), {}),
    "imports": soft(table(label, many(dataset, 1000)), {}),
    "todo": soft(many(shape({"step": text(200, empty=False), "status": one_of(*history.TODO_STATES)}, {"updated": text(40)}), history.MAX_TODO), []),
    "retired": soft(lambda value: sound(checked(QUESTION), value, 400)[0], None),  # questions only older checks asked
    "last_audit": soft(shape({"date": day}, {"health_score": whole(0, 100), "pages_checked": whole(), "score_version": whole()}), None),
    "scored": soft(shape({"rule": whole(0, 1000)}, {"names": many(text(200), 50), "domains": many(text(300), 50)}), None)})


def main_record(value):
    """The project's name, website, settings, to-dos and dates. None when this is no project's record."""
    if not isinstance(value, dict) or not isinstance(value.get("project"), str) or not isinstance(value.get("brand") or {}, dict):
        return None
    out = {name: part for name, part in META(value).items() if part is not None}
    return {"brand": {}, "snapshots": {}, "created": history.today(), "updated": history.today(), **out}


def sound(rule, value, limit):
    """(the rows that fit, how many do not). One bad row must not cost the questions or a whole AI check."""
    need(isinstance(value, list) and 0 < len(value) <= limit)
    good = []
    for row in value:
        try:
            good.append(rule(row))
        except Damaged:
            continue
    need(good)
    return good, len(value) - len(good)


# A save puts no limit on these, so neither does a load: MAX_TEXT only keeps out what no save could have made.
QUESTION = shape({"prompt_id": text(MAX_TEXT, empty=False), "prompt": text(MAX_TEXT, empty=False), "type": one_of(*cl.TYPES)},
                 {"topic": either(text(MAX_TEXT), number)})


def panel(value):
    rows, bad = sound(checked(QUESTION), value, 10 * tools.MAX_PANEL)
    rows = [{**row, "topic": row.get("topic") or ""} for row in {row["prompt_id"]: row for row in reversed(rows)}.values()][::-1]
    need(len(rows) <= tools.MAX_PANEL)
    return Partly(rows, bad) if bad else rows


COUNTED = {"mentioned": flag, "recommended": flag, "cited": flag}  # every number is made from these
VERDICT = {**COUNTED, "unjudged": flag, "sentiment": text(20)}
ANSWER = shape(
    {"prompt_id": text(MAX_TEXT, empty=False), "platform": text(MAX_TEXT, empty=False), "snapshot": label, "repeat": whole(1, 10**6),
     "date": text(40), **COUNTED},
    {"unjudged": flag, "in_full": flag, "by_words": flag, "no_answer": flag, "links_unknown": flag, "place": whole(1, 1000), "sentiment": text(20), "run_id": text(MAX_TEXT), "position": either(text(MAX_TEXT), number),
     "competitors": either(text(10 * MAX_TEXT), many(text(MAX_TEXT), MAX_LIST)),
     "cited_domains": either(text(10 * MAX_TEXT), many(text(MAX_TEXT), MAX_LIST)), "metric_version": whole(1, 1000),
     **{name: text(MAX_TEXT) for name in (*cl.PROVENANCE, "answered_at")}, "answer_truncated": yes_no,
     "answer_ref": hex64, "answer_record": text(300), "source_dataset_id": dataset,
     "cited_urls": lambda value: [url for url in many(link, 200)(value) if url],
     "check": shape({}, {**VERDICT, "in_full": flag, "names": many(text(MAX_TEXT), MAX_LIST)})})


def answers_of(value, match, into):
    rows, bad = sound(ANSWER, value, MAX_ANSWERS)
    need(all(row["snapshot"] == match[1] for row in rows))
    for row in rows:
        record = row.pop("answer_record", None)
        own = re.search(r"\.answers\.([^.]+)\.([a-f0-9]{64})$", record or "")
        if own and own[1] == match[1]:  # the wording lives under this project's own name now
            row["answer_record"] = storage.key(into.slug, "answers", own[1], own[2])
    return Partly(rows, bad, "answers") if bad else rows


def site_check(value, match, into):
    clean = checked(history.clean_audit)(value)
    if "passed" not in value:  # an older check did not keep that list, and the comparison says so
        clean.pop("passed")
    done_by = who.from_a_file(value.get("by"))
    return {"date": match[1], **clean, **({"by": done_by} if done_by else {})}


CHANGE = shape({"action": text(500, empty=False), "date": text(500)}, {**{name: text(500) for name in cl.EXP_COLS}, "by": soft(by, None)})
POSITION = shape({"keyword": text(400, empty=False), "engine": text(40), "position": maybe(whole(1, 1000))}, {"country": text(10)}, plain)
BOT = shape({"bot": text(200), "requests": whole(), "kind": text(40)}, rest=plain)
SITE = shape({"domain": text(300)}, rest=plain)
SIGNALS = {  # the parts the pages read without asking first
    "bots": shape({"bots": many(BOT), "answer_bot_requests": whole(), "period": shape({}, {"from": text(40), "to": text(40)})}, rest=plain),
    "traffic": shape({"ai_visits": number}, {"by_month": many(shape({"month": text(20), "ai_visits": number, "all_visits": number}, rest=plain))}, plain),
    "search": shape({"clicks": number, "impressions": number}, {"findings": many(text(1000))}, plain),
    "ranks": shape({"rows": many(POSITION, 1000), "keywords": whole(), "top_3": whole(), "top_10": whole(), "not_found": whole()}, rest=plain),
    "backlinks": shape({"sites": many(shape({"domain": text(300)}, {"lost_on": day, "first_seen": day}, plain))}, rest=plain),
    "rival_snapshot": shape({"site": SITE, "rivals": many(SITE, 100)}, rest=plain)}


def measured(value, match, into):
    clean, done_by = SIGNALS[match[1]](value), who.from_a_file(value.get("by"))
    return {**{name: part for name, part in clean.items() if name != "by"}, "date": match[2], **({"by": done_by} if done_by else {})}


SERVICE = shape({"website": text(1000)}, {"rows": many(facts)}, plain)
SPEED_ROW = shape({"url": text(600), "strategy": text(20), "date": day}, rest=plain)
SPEED = shape({"pages": table(like(r"[a-z]{1,20} https?://\S{1,3000}"), shape({"latest": SPEED_ROW}, {"history": many(shape({"date": day, "performance": maybe(number)}), 1000)}))},
              {"runs": many(text(80)), "updated": day})


def search_ping(value, match, into):
    """The key file on the person's website stays valid. Whether it is there is looked up again before the next send."""
    entry = shape({"at": text(60)}, {"source": text(20), "count": whole(), "skipped": whole(), "code": maybe(number),
                                    "message": text(600), "sample": many(link, 10)})
    return {**shape({"key": like(work_indexnow.KEY_PATTERN.pattern.strip("^$")), "host": like(r"[a-z0-9.-]{3,253}")},
                    {"created": text(60), "log": many(entry, work_indexnow.MAX_LOG)})(value), "check": {}}


# ---------------------------------------------------------------- private records
CLAIM = shape({"answer_id": hex64, "quote": text(600, empty=False), "verdict": one_of(*fact_checks.VERDICTS)},
              {"source_url": link, "evidence": text(600), "reviewed_on": day})
BRIEF = shape({}, {**{name: text() for name in work_actions.BRIEF_TEXT}, **{name: many(text(), 40) for name in work_actions.BRIEF_LISTS},
                   "updated_at": text(60)})
blank_or_day = either(one_of(""), day)
STEP = shape({"title": text(empty=False), "status": one_of(*work_actions.STATES)},
             {**{name: text() for name in work_actions.ACTION_FIELDS if name not in ("title", "status", "due_date", "page_url", "evidence_url")},
              "due_date": blank_or_day, "page_url": link, "evidence_url": link, "id": text(80), "revision": whole(0, MAX_REVISION),
              "updated_at": text(60), "legacy_step": text(200), "recheck": facts, "approval_revision": whole(0, MAX_REVISION)})


def to_do(value, match, into):
    """A to-do keeps its number inside this project: the same finding or older to-do must not come up a second time."""
    step = {**work_actions.initial_action(""), **STEP(value)}
    key, ident = into.base + ".action", match[1]
    if step.get("legacy_step"):
        ident = "legacy-" + work_actions.tag(key + "/" + step["legacy_step"].lower())
    elif step["finding_id"]:
        ident = "act-" + work_actions.tag(key + "/" + step["finding_id"])
    past = [{**row, "id": ident} for row in many(STEP, 40)(value.get("history") or [])]
    if step["status"] == "approved":  # the website functions send an approved change: the person says yes to it again
        step["status"] = "open"
    return Moved("action." + ident, {**step, "id": ident, "history": past, "approval_revision": None})


def business(value, match, into):
    """The project's brand and settings hold the same facts, so this save is finished: see work_business.unfinished()."""
    need(isinstance(value, dict))
    sent = {name: part for name, part in (value.get("business") or {}).items() if name in business_fields.RULES}
    known = checked(lambda sent: business_fields.clean(sent, business_fields.own_hosts(into.meta), "person"))(sent)
    return {"business": {**business_fields.EMPTY, **known}, "read_on": either(one_of(""), day)(value.get("read_on") or ""),
            "edited": sorted(set(many(one_of(*business_fields.RULES), 40)(value.get("edited") or []))),
            "saved_at": text(60)(value.get("saved_at") or ""), "_before": {}}


CHOICE = {"selected": yes_no, "source": text(200), "reason": text(1000)}
SETUP = shape({"stage": one_of("website", "competitors", "terms", "research"),
               "competitors": many(shape({"name": text(200, empty=False)}, CHOICE, plain), 400),
               "terms": many(shape({"term": text(400, empty=False)}, CHOICE, plain), 400)},
              {"questions": either(many(facts, 0), panel), "competitors_revision": whole(0, MAX_REVISION),
               "question_ideas": many(shape({"prompt": text(2000)}, rest=plain), 400), "website": text(1000), "brand": text(400)}, plain)


def evidence(kind):
    fields = {name: number if name in work_research.NUMBERS else text(3000) for name in work_research.FIELDS[kind]}
    return shape({"url": web_page} if fields.pop("url", None) else {}, fields, plain)


def web_page(value):
    need(link(value))
    return value


RESEARCH = shape({}, {kind: many(evidence(kind), 1500) for kind in work_research.FIELDS})
PLAYS = shape({}, {
    "rows": many(shape({"url": web_page, "play": text(60)}, {"type": text(60), "channel": text(20), "action": text(1000), "detail": text(600)}, plain)),
    "contacts": many(shape({"domain": text(300), "email": address, "sourceUrl": link, "kind": text(40)}, {"name": text(200)}, plain)),
    "people": many(shape({"domain": text(300), "company": text(200), "name": text(200, empty=False), "role": text(80),
                          "profileUrl": like(work_people.PROFILE.pattern)}, {"headline": text(400), "location": text(200), "message": text(2000)}, plain)),
    "checks": table(address, shape({"status": text(20)}, rest=plain)), "runs": many(text(80)),
    "done": many(shape({"actor": text(200), "input": facts, "day": day}))})


def contact(value, match, into):
    row = shape(
        {"email": address, "recipientType": one_of(*work_outreach.GUIDANCE), "outcome": one_of(*work_outreach.OUTCOMES), "sourceUrl": link},
        {"proofUrl": link, "lastContact": blank_or_day, "outcomeDate": day, "updated": day, "nextFollowUp": day,
         **{name: text(1500) for name in ("readerFit", "asset", "contactProvenance", "replyNote")}, "followUps": whole(0, 100),
         "closedDraftVersion": hex32, "linkCheck": shape({"date": day}, {"readable": yes_no, "link": link, "rel": many(text(100), 20), "mention": yes_no}),
         "lastReply": shape({"date": text(60)}, {"classification": text(40), "source": text(40), "observedOn": day}),
         "hold": shape({"reason": text(40)}, {"date": text(60), "reply": text(40), "people": many(like(r"[0-9a-f]{64}"), work_outreach.MAX_ASKED)}),
         "outcomeHistory": many(shape({"outcome": one_of(*work_outreach.OUTCOMES), "date": day}, {"proofUrl": link}), 100)})(value)
    need(work_outreach.prospect_id(row["email"]) == match[1])
    blank = {"proofUrl": "", "lastContact": "", "readerFit": "", "asset": "", "contactProvenance": "", "replyNote": "",
             "outcomeHistory": [], "closedDraftVersion": None, "nextFollowUp": None}
    today = history.today()
    return {**blank, "outcomeDate": today, "updated": today, **{k: v for k, v in row.items() if v is not None}, "id": match[1]}


def email_draft(value, match, into):
    """The words come back. A yes to send them does not: the person gives that again."""
    row = shape({"to": address, "subject": text(250, line=True, empty=False), "body": text(8000, empty=False), "version": hex32}, {"updated": day})(value)
    need(work_outreach.prospect_id(row["to"]) == match[1])
    return {**row, "approval": None}


MESSAGE = r"[A-Za-z0-9_-]{1,160}"
SENT = shape({"claimId": hex32, "status": one_of("claimed", "provider_accepted", "sent_by_person", "released")},
             {"messageId": like(MESSAGE), "followUp": whole(0, 100), "sentAt": text(40), "claimedAt": text(40), "releasedBy": text(20),
              "outcomeBefore": many(maybe(text(40)), 2)})
RECEIPT = shape({"provider": one_of("gmail", "outlook"), "prospectId": hex64, "version": hex32, "claimId": hex32,
                 "messageId": like(MESSAGE), "status": one_of("provider_accepted")},
                {"sentAt": text(60), "to": address, "conversationId": like(r"[A-Za-z0-9+/=_-]{1,512}"), "internetMessageId": like(r"<[^<>\s]{1,500}>")})


def receipt(value, match, into):
    row = RECEIPT(value)
    need((row["provider"], row["claimId"]) == (match[1], match[2]))
    return row


def credit(value, match, into):
    row = shape({"email": address}, {"sourceUrl": link, "url": link, "term": text(1500), "name": text(200), "kind": text(40)}, plain)(value)
    need(work_outreach.prospect_id(row["email"]) == match[1])
    return row


REPLY = {"from": address, "subject": text(400), "receivedDate": text(60), "snippet": text(400), "messageId": text(510),
         "classification": one_of(*work_replies.CLASSIFICATIONS)}
REPLIES = shape({"items": many(shape(REPLY, {"prospectId": hex64, "threadId": text(520), "source": text(40), "provider": text(20),
                                             "observedOn": day}), work_replies.MAX_PER_PROSPECT)})
OUTLOOK = shape({"replies": many(shape({**REPLY, "classification": one_of(*work_outlook_replies.CLASSIFICATIONS), "prospectId": hex64, "threadId": text(520)}, {"source": text(40)}), work_outlook_replies.MAX_STORED)})


def send_rules(value, match, into):
    """Limits come back as they were, but every email waits for a yes until the person switches that off again."""
    saved = {**work_offpage.DEFAULT_SETTINGS, **shape({}, {name: plain for name in work_offpage.DEFAULT_SETTINGS})(value), "mode": "approval"}
    return checked(lambda sent: work_offpage.settings_from(sent, work_offpage.DEFAULT_SETTINGS))(saved)


SENT_DAY = shape({"sends": many(shape({"prospectId": hex64, "followUp": whole(0, 100), "domain": text(300)}, {"claimId": hex32}), 100)})
ISSUE = shape({"week": day, "periodStart": day, "periodEnd": day, "createdOn": day, "status": one_of("muted", "delivered"), "version": hex64,
               "preview": shape({name: text() for name in ("whatChanged", "needsDecision", "nextCheck")})})


def article(value, match, into):
    row = shape({"type": one_of(*work_docs.TYPES), "title": text(work_docs.MAX_TITLE, line=True, empty=False),
                 "body": text(work_docs.MAX_BODY), "status": one_of(*work_docs.STATES)},
                {"target_search": text(200), "page_url": link, "edited_in": text(40), "checks": facts, "updated_at": text(60)})(value)
    return {**work_docs.blank_draft(match[1]), **row}


def google_doc(value, match, into):
    row = shape({"doc_id": like(work_docs.DOC_ID.pattern), "exported_revision": whole(0, MAX_REVISION)},
                {"exported_at": text(60), "imported_at": text(60), "imported_revision": whole(0, MAX_REVISION), "earlier_at": text(60),
                 "copied_text": hex64, "doc_format": whole(1, max(work_docs.DOC_FORMATS)), "doc_revision": like(work_docs.DOC_REVISION.pattern),
                 "doc_print": hex64})(value)
    return {**row, "url": work_docs.doc_url(row["doc_id"])}


EARLIER = shape({"title": text(250, line=True, empty=False), "body": text(work_docs.MAX_BODY, empty=False)}, {"from": text(20), "at": text(60)})


MEASURE = shape({"event": one_of("dismiss", *work_insights.EVENTS), "date": day}, {name: whole(0, 10**8) for name in work_insights.MONEY})
BLOCK = shape({"email": address}, {"reason": text(40), "date": text(40), "domain": like(r"(?:[a-z0-9-]+\.)+[a-z]{2,63}")})


# ---------------------------------------------------------------- which name holds what
class Into(NamedTuple):
    """The project the records go to: its name in keys, the folder of its private records and its cleaned main record."""
    slug: str
    base: str
    meta: dict


class Moved(NamedTuple):
    """A record that gets another name in this project."""
    name: str
    value: dict


class Partly(NamedTuple):
    """A list of which `bad` rows stayed behind. `part`: what a person calls them, when it is not the name of the whole."""
    value: list
    bad: int
    part: str = ""


class Kind(NamedTuple):
    place: str  # shared: the project's store. private: its private store. work, versions: the same, in this store's folder
    rule: object
    part: str  # what a person calls it


def simply(rule):
    return lambda value, match, into: rule(value)


LABEL, PERSON = r"([A-Za-z0-9_-]{1,40})", r"([a-f0-9]{64})"
KINDS = [(re.compile(pattern), Kind(place, rule, part)) for pattern, place, rule, part in (
    ("panel", "shared", simply(panel), "questions"),
    (rf"runs\.{LABEL}", "shared", answers_of, "AI checks"),
    (rf"answers\.{LABEL}\.[a-f0-9]{{64}}", "private", simply(table(hex64, text(20_000))), "AI checks"),
    (rf"facts\.{LABEL}", "private", simply(many(CLAIM, fact_checks.MAX_CLAIMS)), "fact checks"),
    ("experiments", "shared", simply(many(CHANGE, tools.MAX_EXPERIMENTS)), "logged changes"),
    (r"setup\.competitors\.\d{12}", "shared", simply(many(text(200), 40)), "rivals"),
    (rf"audit\.({DAY})", "shared", site_check, "site checks"),
    (rf"signal\.({'|'.join(SIGNALS)})\.({DAY})", "shared", measured, "search and visit numbers"),
    (rf"google\.(?:gsc|ga4|gbp|gsc-index)\.{DAY}", "shared", simply(SERVICE), "Google numbers"),
    (r"google\.gsc-month\.[a-f0-9]{12}\.\d{4}-\d{2}", "shared", simply(SERVICE), "Google numbers"),
    (rf"bing\.{DAY}", "shared", simply(SERVICE), "Bing numbers"),
    ("speed", "shared", simply(SPEED), "speed checks"),
    ("indexnow", "shared", search_ping, "search engine messages"),
    (r"(gmail|outlook)-receipt\.([a-f0-9]{32})", "shared", receipt, "sent emails"),
    ("brief", "versions", simply(BRIEF), "your notes about the business"),
    ("business", "versions", business, "what you sell"),
    ("onboarding", "versions", simply(SETUP), "rivals and keywords"),
    ("research", "versions", simply(RESEARCH), "research"),
    ("plays", "versions", simply(PLAYS), "outreach ideas"),
    (r"action\.((?:act|legacy)-[a-f0-9]{32})", "versions", to_do, "to-dos"),
    (rf"prospect\.{PERSON}", "versions", contact, "contacts"),
    (rf"prospect\.{PERSON}\.draft", "versions", email_draft, "email drafts"),
    (rf"prospect\.{PERSON}\.dispatch\.([a-f0-9]{{32}})", "versions", simply(SENT), "sent emails"),
    (rf"prospect\.{PERSON}\.citation", "work", credit, "contacts"),
    (rf"prospect\.{PERSON}\.replies", "work", simply(REPLIES), "replies"),
    ("outlook-replies", "work", simply(OUTLOOK), "replies"),
    ("outreach-settings", "versions", send_rules, "outreach settings"),
    (rf"sent-day\.{DAY}", "versions", simply(SENT_DAY), "sent emails"),
    ("weekly-digest", "versions", simply(checked(work_outreach.digest_settings)), "weekly summary"),
    (rf"issue\.({DAY})", "work", simply(ISSUE), "weekly summary"),
    (rf"content\.({work_docs.DRAFT_ID.pattern})", "versions", article, "articles"),
    (rf"gdoc\.(?:content\.{work_docs.DRAFT_ID.pattern}|outreach\.[a-f0-9]{{64}})", "work", google_doc, "Google Docs links"),
    (rf"gdoc-earlier\.(?:content\.{work_docs.DRAFT_ID.pattern}|outreach\.[a-f0-9]{{64}})", "work", simply(EARLIER), "Google Docs links"),
    (r"offer-metrics\.dismiss-[a-f0-9]{24}", "work", simply(MEASURE), "notes"),
    (r"offer-metrics\.event-[a-f0-9]{24}", "versions", simply(MEASURE), "notes"),
)]
PERSON_NAME = re.compile(rf"prospect\.{PERSON}")
# Known, and left behind on purpose. work_restore.py and the page say so in words.
LEFT_BEHIND = re.compile(
    r"schedule(?:-[a-z-]+)?(?:\..+)?|scheduled-runs\..+|rival-attempt\..+|check-job|slack-(?:state|outbox)(?:\..+)?|github-prs?(?:\..+)?|"
    r"(?:wordpress|webflow|shopify)\..+|sheets-export|(?:gmail|outlook)-refusal\..+|outlook-(?:attempt\..+|checked)|report(?:-stopped)?\..+|setup\.panel\..+|issue-winner\..+|business\.done|"
    rf"prospect\.{PERSON}\.approval|restoring.*|work\.[a-f0-9]{{32}}\..+")


def read(name, value, into):
    """(place, name, clean value, {part: how many rows of it stayed behind}) of one record, or None when it stays behind on
    purpose. `Damaged` when it does not fit."""
    need(isinstance(name, str) and len(name) <= 250)
    try:  # half a character cannot be saved
        json.dumps(value, ensure_ascii=False).encode()
    except UnicodeEncodeError:
        need(False)
    if LEFT_BEHIND.fullmatch(name):
        return None
    for pattern, kind in KINDS:
        match = pattern.fullmatch(name)
        if match:
            clean = checked(lambda sent: kind.rule(sent, match, into))(value)
            left = {clean.part or kind.part: clean.bad} if isinstance(clean, Partly) else {}
            name, clean = (clean.name, clean.value) if isinstance(clean, Moved) else (name, clean.value if left else clean)
            clean = without_scripts(clean)
            if kind.place == "versions":
                clean = {**clean, "revision": min(max(value.get("revision", 1), 0), MAX_REVISION) if type(value.get("revision", 1)) is int else 1}
            return kind.place, name, clean, left
    raise Damaged("This record is of a kind Citebase does not know.")


def part_of(name) -> str:
    """What to call a record that was left out."""
    kind = next((kind for pattern, kind in KINDS if isinstance(name, str) and pattern.fullmatch(name)), None)
    return kind.part if kind else "other records"


def people_to_leave_alone(value, rows=1000):
    return many(BLOCK, rows)(value)
