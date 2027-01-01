"""What right fields look like, and the plain sentence for a request whose fields cannot be read.

Whoever sends a list where text belongs must hear which field is wrong and see a right one, never the name of a fault in
the code. The examples are made up; tests/test_error_words.py checks that Citebase accepts their fields.
"""
from __future__ import annotations

import json
import logging
import re
from typing import Any

HEX = "0123456789abcdef0123456789abcdef"
RUN_ID, DATASET_ID = "aBcD1234eFgH5678x", "aBcD1234efGh5678"
DAY = "2026-12-01"
RUN = {"snapshot": "baseline", "prompt_id": "p001", "platform": "chatgpt", "repeat": 1, "recommended": True, "mentioned": True,
       "cited": False, "date": DAY, "answer_text": "Acme is a good choice."}
QUESTION = {"prompt_id": "p001", "prompt": "best payroll software for small teams", "type": "consideration", "topic": "payroll"}
BRAND = {"name": "Acme", "domain": "acme.example", "site": "https://acme.example", "aliases": ["Acme Payroll"], "competitors": ["Rival"]}
CHANGE = {"action": "Rewrote the pricing page", "mechanism": "onpage", "target_prompt_ids": "p001,p002", "date": DAY}
AUDIT = {"site": "https://acme.example", "health_score": 71, "problems": [{"check": "Title", "detail": "missing"}], "passed": ["Sitemap"],
         "pages_checked": 5, "counts": {"fail": 1}, "status": "ok"}
PROJECT = "acme-site"
MARKET = {"country": "US", "language": "en", "device": "desktop"}

TOOLS: dict[str, dict[str, Any]] = {
    "get_playbook": {"name": "start"},
    "get_account_usage": {},
    "what_next": {"project": PROJECT},
    "audit_site": {"url": "https://acme.example", "max_pages": 15, "project": PROJECT, "ai_reading": False},
    "quote_cost": {"pack": "starter", "items": [{"job": "serp_page", "units": 15, "requests": 1}], "project": PROJECT, "platforms": ["chatgpt"], "repeats": 3},
    "measure_recommendation_share": {"panel": [QUESTION], "runs": [RUN], "baseline": "baseline", "current": "2026-12",
                                     "experiments": [CHANGE], "brand": BRAND, "project": PROJECT},
    "save_results": {"project": PROJECT, "runs": [RUN], "panel": [QUESTION], "experiments": [CHANGE], "brand": BRAND, "audit": AUDIT,
                     "replace": False, "append": False, "check_only": False, "create_only": False,
                     "settings": {"country": "us", "language": "en", "frequency": "monthly"}, "todo": [{"step": "Add a sitemap", "status": "done"}],
                     "server_log": '1.2.3.4 - - [20/Dec/2026:10:00:00 +0000] "GET / HTTP/1.1" 200 1 "-" "OAI-SearchBot/1.0"',
                     "traffic": [{"source": "chatgpt.com", "sessions": 12, "date": DAY}], "traffic_csv": "Session source,Sessions\nchatgpt.com,12",
                     "gsc_csv": "Top queries,Clicks,Impressions\npayroll software,8,100", "file_style": {"decimal": "comma", "dates": "day first"},
                     "ranks": [{"keyword": "payroll software", "engine": "google", "position": 4, "url": "https://acme.example/payroll"}],
                     "fact_checks": {"snapshot": "baseline", "claims": [{"answer_id": HEX, "quote": "Acme costs $5.", "verdict": "false",
                                                                        "source_url": "https://acme.example/pricing", "evidence": "Acme costs $6."}]}},
    "get_history": {"project": PROJECT, "answer_review": {"snapshot": "baseline", "offset": 0},
                    "view": {"first": "baseline", "last": "2026-12", "topic": "payroll", "engines": ["chatgpt"]}},
    "make_report": {"project": PROJECT, "prospect": False, "show": ["ai", "site"]},
    "import_ai_results": {"project": PROJECT, "snapshot": "baseline", "dataset_ids": [DATASET_ID], "items": [{"query": "best payroll software", "platform": "chatgpt"}],
                          "save": True, "append": False, "replace": False, "panel": [QUESTION], "brand": BRAND, "context": MARKET},
    "schedule_checks": {"project": PROJECT, "url": "https://acme.example", "frequency": "weekly", "max_pages": 15, "platforms": ["chatgpt"], "repeats": 3},
    "scheduled_check": {"project": PROJECT, "url": "https://acme.example", "max_pages": 15, "ai_import": {}, "tracking": {}, "schedule_plan_id": HEX},
    "next_steps": {"project": PROJECT, "audit": AUDIT, "report": {"summary": {"all": {"recommendation_share": 0.4}}}, "max_steps": 5},
    "check_outreach_draft": {"to": ["sam@list.example"], "subject": "Payroll data for your list", "body": "Hi Sam, I read your list of payroll tools.",
                             "suppressed": ["@blocked.example"], "sent_today": 4, "daily_cap": 25, "others": ["Hi Kim, I read your guide."]},
    "check_ai_content": {"text": "Payroll takes an hour a month.", "threshold": 5.0, "target_search": "payroll software"},
}
_OPERATION = {"project": PROJECT, "operation": "project_focus", "data": {"limit": 5}}
STAGED = ("project_work", "project_setup", "project_research", "project_tracking", "project_content", "project_outreach")
TOOLS.update({name: _OPERATION for name in STAGED})

_PLAN = {"plan_id": HEX, "schedule_id": "aBcD1234", "confirmed": True}
_EMAIL = {"subject": "Payroll data for your list", "body": "Hi Sam, I read your list of payroll tools."}
OPERATIONS: dict[str, dict[str, Any]] = {
    "project_focus": {"limit": 5, "priority": "overdue"},
    "business_save": {"expected_revision": 0, "source": "person", "business": {
        "name": "Acme", "other_names": ["Acme Payroll"], "summary": "Sells payroll software.", "kind": "software",
        "offers": [{"name": "Payroll", "type": "product", "price": "39", "url": "https://acme.example/payroll"}],
        "audiences": [{"name": "Small teams"}], "places": [{"name": "Berlin"}], "country": "us", "language": "en", "rivals": [{"name": "Rival"}], "topics": ["Payroll"]}},
    "onboarding_suggest": {"revision": 1, "terms": [{"term": "payroll software", "source_url": "https://acme.example"}],
                           "competitors": [{"name": "Rival", "domain": "rival.example", "source_url": "https://rival.example"}]},
    "onboarding_save": {"revision": 1, "step": "competitors", "competitors": ["Rival"], "terms": ["payroll software"], "use_recommended": True,
                        "remove": ["Rival"], "competitor_domains": {"Rival": "rival.example"}, "rename": {"Rival": "Rival Inc"}, "manage": True},
    "questions_update": {"revision": 1, "add": [{"prompt": "Which payroll software is best?", "type": "consideration"}], "remove": ["p001"],
                         "edit": [{"prompt_id": "p001", "prompt": "Which payroll app is best?"}]},
    "research_get": {"lists": ["ai"], "offset": 0, "limit": 100},
    "research_import": {"expected_revision": 0, "source": "My keyword sheet", "observed_at": DAY, "run_id": RUN_ID,
                        "keywords": [{"term": "payroll software", "search_volume": 900, "country": "us", "language": "en"}],
                        "competitors": [{"name": "Rival", "domain": "rival.example"}],
                        "pages": [{"term": "payroll software", "domain": "rival.example", "url": "https://rival.example/a", "position": 2}],
                        "ai": [{"term": "payroll software", "engine": "chatgpt", "brand": "Acme", "mentions": 1, "answers": 3}],
                        "citations": [{"term": "payroll software", "engine": "chatgpt", "url": "https://list.example/a"}]},
    "citation_contact": {"url": "https://list.example/best", "term": "payroll software"},
    "citation_prospect_save": {"url": "https://list.example/best", "term": "payroll software", "email": "sam@list.example"},
    "outreach_prepare": {"prospectId": HEX},
    "outreach_claim": {"prospectId": HEX, "version": HEX, "to": "sam@list.example", **_EMAIL, "confirm": True},
    "outreach_finish": {"prospectId": HEX, "version": HEX, "claimId": HEX, "messageId": "18c2f0a1"},
    "outreach_status": {"prospectId": HEX, "version": HEX},
    "outreach_release": {"prospectId": HEX, "version": HEX, "claimId": HEX, "notSent": True},
    "outreach_undo": {"prospectId": HEX, "version": HEX},
    "contact_confirm": {"prospectId": HEX, "email": "sam@list.example", "confirm": True},
    "reply_decide": {"prospectId": HEX, "stop": False, "reply": "9f3c60085afb46f5"},
    "outreach_settings": {"expected_revision": 0, "mode": "approval", "dailyCap": 10, "followUps": 1, "ramp": True, "confirmed": True},
    "link_check": {"prospectId": HEX},
    "dnc_save": {"entry": "@blocked.example", "reason": "They asked", "confirmed": True},
    "plays_plan": {"people": [{"name": "Sam Example", "domain": "list.example"}]},
    "plays_import": {"run_id": RUN_ID, "expected_revision": 0},
    "people_plan": {"domains": ["list.example"], "names": {"list.example": "List"}},
    "people_message": {"profileUrl": "https://www.linkedin.com/in/sam-example/", "domain": "list.example", "message": "Hi Sam", "expected_revision": 0},
    "brief_save": {"expected_revision": 0, "goal": "Sell more", "market": "US", "language": "en", "business_type": "software", "audience": "Small teams",
                   "offer": "Payroll", "editorial_rules": "Short sentences", "buyer_vocabulary": "payroll", "key_pages": ["https://acme.example/payroll"],
                   "confirmed_facts": ["Support answers within a day"], "inferred_facts": ["Popular with bakeries"]},
    "page_inspect": {"page_url": "https://acme.example/payroll"},
    "action_save": {"title": "Rewrite the payroll page", "finding_id": HEX, "evidence": "No clear price", "evidence_url": "https://acme.example/payroll",
                    "page_url": "https://acme.example/payroll", "owner": "Sam", "due_date": DAY, "outcome": "More signups", "question": "Which payroll app is best?",
                    "rationale": "Buyers ask for the price", "constraints": "Keep the title", "before_title": "Payroll", "after_title": "Payroll for small teams",
                    "before_description": "Payroll", "after_description": "Payroll in an hour a month", "status": "open",
                    "acceptance_condition": "The price is on the page", "technical_check": "canonical", "before_value": "", "expected_value": "https://acme.example/payroll",
                    "id": HEX, "expected_revision": 0, "request_id": "request-0001"},
    "action_recheck": {"id": HEX, "expected_revision": 1, "request_id": "request-0001"},
    "opportunities_list": {"channel": "ai", "page": "https://acme.example/payroll", "question": "payroll", "since": DAY},
    "changes_list": {"since": DAY},
    "runs_list": {"run_id": RUN_ID},
    "offer_dismiss": {"id": HEX},
    "offer_measure_record": {"event_id": "receipt-0001", "event": "financial_receipt", "date": DAY, "owner_receipts_cents": 1000, "provider_cost_cents": 100,
                             "owner_compute_cents": 10, "failed_retry_cost_cents": 0, "delivery_cost_cents": 0, "customer_platform_usage_cents": 0},
    "schedule_preview": {"plan_id": HEX, "frequency": "weekly", "timezone": "Europe/Berlin", "include_ai": False, "monthly_allowance": 10, "stop_date": "2027-12-01",
                         "platforms": ["chatgpt"], "repeats": 3, "max_pages": 15, "url": "https://acme.example", "prompt_ids": ["p001"], "local_time": "09:00",
                         "weekday": 0, "month_day": 1, "track_ranks": True, "track_backlinks": False, "rank_terms": ["payroll software"], "backlink_rows": 25,
                         "monthly_budget_usd": 10, "track_bing": False, "track_rivals": False, "rival_domains": ["rival.example"], "rival_rows": 10},
    "schedule_apply": {"plan_id": HEX, "confirmed": True},
    "schedule_pause": _PLAN, "schedule_resume": _PLAN,
    "prospect_save": {"id": HEX, "expected_revision": 0, "email": "sam@list.example", "recipientType": "editor", "sourceUrl": "https://list.example/best",
                      "readerFit": "Readers compare payroll tools", "asset": "Survey of 200 teams", "contactProvenance": "Byline", "outcome": "replied", "replyNote": "Said yes"},
    "draft_save": {"prospectId": HEX, "expected_revision": 0, **_EMAIL},
    "draft_approve": {"prospectId": HEX, "version": HEX, "expected_revision": 1, "confirmed": True},
    "digest_save": {"expected_revision": 0, "enabled": True, "recipients": ["sam@acme.example"], "muteUnchanged": True},
    "digest_handoff": {"week": "2026-W49", "version": HEX, "recipients": ["sam@acme.example"], "confirmed": True},
    "assistant_tasks": {"assistant": "claude", "weekday": 0, "time": "09:00"},
    "speed_plan": {"strategies": ["mobile"]},
    "speed_import": {"run_id": RUN_ID},
    "replies_import": {"provider": "gmail", "replies": [{"prospectId": HEX, "from": "sam@list.example", "subject": "Re: Payroll data", "receivedDate": DAY,
                                                          "snippet": "Send it over.", "messageId": "18c2f0a1", "classification": "interested"}]},
    "outlook_replies_save": {"replies": [{"from": "sam@list.example", "subject": "Re: Payroll data", "receivedDate": DAY, "snippet": "Send it over.", "messageId": "18c2f0a1"}]},
    "indexnow_submit": {"source": "urls", "urls": ["https://acme.example/payroll"]},
    "content_draft_save": {"id": HEX, "type": "answer_article", "title": "Payroll for small teams", "body": "Payroll takes an hour a month.", "status": "open",
                           "target_search": "payroll software", "page_url": "https://acme.example/payroll", "expected_revision": 0},
    "doc_draft_get": {"kind": "content", "id": HEX},
    "doc_link_save": {"kind": "content", "id": HEX, "doc_id": "d" * 44, "exported_revision": 1},
    "doc_import_save": {"kind": "content", "id": HEX, "doc_id": "d" * 44, "title": "Payroll for small teams", "text": "Payroll takes an hour a month.", "expected_revision": 1},
    "doc_put_back": {"kind": "content", "id": HEX, "expected_revision": 2},
    "check_job_save": {"job": {"at": "2026-12-01T09:00:00.000Z"}, "expected_revision": 0},
    "check_job_clear": {"at": "2026-12-01T09:00:00.000Z", "expected_revision": 1},
    "project_rename": {"name": "Acme Payroll"},
    "names_preview": {"name": "Acme", "aliases": ["Acme Payroll"]},
    "project_delete": {"confirm": PROJECT},
    "review_done": {},
    "project_export": {"cursor": "", "pieces": True},
    "project_restore": {"step": "begin", "id": HEX, "parts": 1, "name": "Acme", "about": {"brand": {"name": "Acme"}}, "number": 1, "records": {}, "piece": {}},
    "share_get": {"preview": True, "prospect": False},
    "share_stop": {"id": f"p.{PROJECT}.report.0123456789abcdef01234567.html"},
}

FAULTS = (TypeError, AttributeError, KeyError, IndexError)
# What Python itself says about a value it cannot read. True, but nobody who sent the field can use it.
PYTHON_WORDS = re.compile(r"invalid literal for|isoformat|could not convert|not enough values|too many values|substring not found|"
                          r"is not in (?:list|deque)|must be in 1\.\.|out of range for month|out of range\b.*(?:month|day|year)|^year .*out of range|"
                          r"Expecting value|codec can't|not supported between|argument must be|NoneType|object has no attribute|"
                          r"Exceeds the limit \(\d+ digits\)|cannot convert float|validation error|time data .* does not match|embedded null")
PYTHON_VALUES = re.compile(r"\b(?:None|True|False)\b(?! [a-z])")  # what was sent, repeated in a sentence of ours; "None of ..." is English
UNEXPECTED = ("Citebase hit an unexpected problem with '{name}'. Try again; if it keeps happening, report it on the Actor's Issues tab.")
SHOWN = 400  # characters of an example


def is_fault(err: Exception) -> bool:
    """Is this Python talking about our code or a raw value, rather than Citebase explaining what to change?"""
    return isinstance(err, FAULTS) or (isinstance(err, ValueError)
                                       and bool(PYTHON_WORDS.search(str(err)) or PYTHON_VALUES.search(str(err))))


def must_be(example: Any) -> str:
    if isinstance(example, bool):
        return "true or false"
    return ("a whole number" if isinstance(example, int) else "a number" if isinstance(example, float) else "text" if isinstance(example, str)
            else "a list" if isinstance(example, list) else "a set of named fields")


def was(sent: Any) -> str:
    return ("empty" if sent is None else "true or false" if isinstance(sent, bool) else "a number" if isinstance(sent, (int, float))
            else "text" if isinstance(sent, str) else "a list" if isinstance(sent, list) else "a set of named fields")


def alike(sent: Any, example: Any) -> bool:
    if isinstance(example, bool) or isinstance(sent, bool):
        return isinstance(example, bool) and isinstance(sent, bool)
    if isinstance(example, float):
        return isinstance(sent, (int, float))
    return isinstance(sent, type(example))


def first_wrong(sent: Any, example: Any, path: str = "", *, empty: bool = False) -> tuple[str, Any, Any] | None:
    """(where, right value, sent value) of the first field that is another kind of thing than in the example."""
    if sent is None and not empty:
        return None
    if not alike(sent, example):
        return path, example, sent
    if isinstance(example, list) and example:
        parts = ((item, example[0], f"{path}[{at}]", True) for at, item in enumerate(sent))
    elif isinstance(example, dict):
        parts = ((sent[name], right, f"{path}.{name}" if path else name, empty) for name, right in example.items() if name in sent)
    else:
        return None
    return next((found for item, right, where, none in parts if (found := first_wrong(item, right, where, empty=none))), None)


def shown(example: dict[str, Any], where: str = "") -> str:
    """A right example: of the one field that was wrong, else of the fields that fit in a sentence."""
    top = re.split(r"[.\[]", where)[0]
    if top in example:
        return json.dumps({top: example[top]}, ensure_ascii=False)
    fields: dict[str, Any] = {}
    for field, value in example.items():
        if len(json.dumps({**fields, field: value}, ensure_ascii=False)) <= SHOWN:
            fields[field] = value
    return json.dumps(fields, ensure_ascii=False)


def example_for(name: str) -> dict[str, Any]:
    return OPERATIONS.get(name) or TOOLS.get(name) or {}


def wrong_field(name: str, sent: Any) -> str:
    """The sentence about the first field of the wrong kind, or nothing."""
    example = example_for(name)
    found = example and (first_wrong(sent, example) or first_wrong(sent, example, empty=True))
    if not found:
        return ""
    where, right, got = found
    field = f"the field '{where}'" if where else "what you send"
    return (f"For '{name}', {field} must be {must_be(right)}, but it is {was(got)}. "
            f"A correct example: {shown(example, where)}")


def sender_can_fix(name: str, sent: Any, err: Exception) -> bool:
    return not isinstance(err, FAULTS) or bool(wrong_field(name, sent))


def explain(name: str, sent: Any, err: Exception) -> str:
    """The sentence for a request that ended in a fault: which field, what it must be and a right example."""
    if name in STAGED and isinstance(sent, dict) and sent.get("operation") in OPERATIONS and not wrong_field(name, sent):
        name, sent = sent["operation"], sent.get("data") or {}
    # The kind of fault only, never what was sent.
    logging.getLogger("citebase").info(json.dumps({"event": "fields_not_read", "of": name, "error_class": type(err).__name__}))
    said = wrong_field(name, sent)
    if said:
        return said
    if isinstance(err, ValueError) and not PYTHON_WORDS.search(str(err)):
        return str(err)  # our own sentence about a name such as "True"
    start = UNEXPECTED if isinstance(err, FAULTS) else "Citebase could not read the fields of '{name}'."
    example = example_for(name)
    return start.format(name=name) + (f" A correct example: {shown(example)}" if example else "")


def path_of(loc: tuple) -> str:
    return "".join(f"[{part}]" if isinstance(part, int) else f".{part}" if at else str(part) for at, part in enumerate(loc))


def _rule(error: dict[str, Any]) -> str:
    """What the declared field allows, from the check that refused it."""
    limits = error.get("ctx") or {}
    if "expected" in limits:
        return f"must be {limits['expected']}"
    if error.get("type") == "value_error" and "error" in limits:
        return f"is not right: {limits['error']}"
    size = {"too_long": "items", "too_short": "items", "string_too_long": "characters", "string_too_short": "characters"}
    for key, words in (("max_length", "can hold at most"), ("min_length", "needs at least"), ("le", "can be at most"),
                       ("ge", "must be at least"), ("lt", "must be below"), ("gt", "must be above")):
        if key in limits:
            return f"{words} {limits[key]} {size.get(error.get('type'), '')}".rstrip()
    return "holds a value it cannot take"


def explain_arguments(name: str, sent: Any, errors: list[dict[str, Any]]) -> str:
    """The same sentence for arguments that the declared shape of a tool refused."""
    error = errors[0] if errors else {}
    example, where = example_for(name), path_of(error.get("loc") or ())
    if error.get("type") == "missing":
        said = f"'{name}' needs the field '{where}'."
    elif error.get("type") == "extra_forbidden":
        said = f"There is no field '{where[:80]}' in '{name}'."
    else:
        kind = wrong_field(name, sent)
        if kind:
            return kind
        said = f"For '{name}', the field '{where}' {_rule(error)}."
    return f"{said} A correct example: {shown(example, where)}"
