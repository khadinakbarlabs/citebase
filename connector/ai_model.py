"""One question to an AI model, through Apify's own Actor apify/openrouter, on the account of the person who runs Citebase.

This is the only outside Actor Citebase calls (owner's exception, 24 Dec 2026), and only for the website reading that a
person asked for after seeing its price. The Actor answers only calls made from inside an Actor run. What one question can
cost is fixed by three limits sent with it: the size of the text (business_ai.MAX_BYTES), the longest answer and the
highest price per token. A question is never asked twice, because the first one may already have been charged.
"""
from __future__ import annotations

import json
import logging
import os
import time
import urllib.error
import urllib.request

import tools  # noqa: F401  (puts the shared scripts folder on the import path)
import site_audit as sa

URL = "https://openrouter.apify.actor/api/v1/chat/completions"
MODELS = ["anthropic/claude-haiku-5.5", "openai/gpt-6-luna"]  # the second answers when the first is down
MAX_PRICE = {"prompt": 0.11, "completion": 0.55}  # dollars per million tokens
MAX_TOKENS, MAX_TOKENS_FREE = 3000, 2000  # Apify's free plan gets answers of at most 2,048 tokens
FREE_PLAN_FACTOR = 10  # what Apify's free plan pays compared with a paying account
TIMEOUT_S, TOTAL_S = 35, 40  # seconds for one silence, and for the whole answer: the service sends blanks while it thinks
FAILED = "The AI reading did not work this time"
_REFUSED = "Apify did not allow the AI reading for this account"
_REASONS = {401: _REFUSED, 402: "Your Apify account has no credit left for the AI reading", 403: _REFUSED,
            429: "The AI service is busy right now"}
_log = logging.getLogger("citebase")


class Unavailable(Exception):
    """Why there is no answer, as the first half of a plain sentence for the person."""


def on_paying_plan() -> bool:
    """Whether Apify says this account pays. Unknown counts as no, so a quote is never too low."""
    return os.environ.get("APIFY_USER_IS_PAYING", "").strip().lower() in ("1", "true")


def _open(request: urllib.request.Request):
    return sa._OPENER.open(request, timeout=TIMEOUT_S)  # no redirects, so the token never travels on


def _request(system: str, sent: str, schema: dict, token: str) -> urllib.request.Request:
    body = {"models": MODELS, "messages": [{"role": "system", "content": system}, {"role": "user", "content": sent}],
            "response_format": {"type": "json_schema", "json_schema": {"name": "website", "strict": True, "schema": schema}},
            "max_tokens": MAX_TOKENS if on_paying_plan() else MAX_TOKENS_FREE, "reasoning": {"enabled": False},
            "usage": {"include": True},
            "provider": {"require_parameters": True, "data_collection": "deny", "max_price": MAX_PRICE}}
    return urllib.request.Request(URL, json.dumps(body, ensure_ascii=False).encode(), method="POST", headers={
        "Content-Type": "application/json", "Accept": "application/json", "Authorization": f"Bearer {token}"})


def _still_open(part: str) -> str:
    """The brackets that would close a JSON text that stops here."""
    closing, quoted, escaped = [], False, False
    for ch in part:
        if escaped:
            escaped = False
        elif quoted:
            escaped, quoted = ch == "\\", ch != '"'
        elif ch == '"':
            quoted = True
        elif ch in "{[":
            closing.append("}" if ch == "{" else "]")
        elif ch in "}]" and closing:
            closing.pop()
    return "".join(reversed(closing))


def _whole_part(text: str):
    """A JSON answer that was cut off, up to its last complete entry. None when there is none."""
    for end in [at + 1 for at, ch in enumerate(text) if ch == "}"][::-1][:40]:
        try:
            return json.loads(text[:end] + _still_open(text[:end]))
        except ValueError:
            continue
    return None


def _answer(raw: bytes) -> tuple[dict, float | None]:
    data = json.loads(raw)
    choice = data["choices"][0]
    finish, text = choice.get("finish_reason"), choice["message"]["content"]
    if finish not in ("stop", "length"):
        raise ValueError("stopped early")
    reply = _whole_part(text) if finish == "length" else json.loads(text)
    if not isinstance(reply, dict):
        raise ValueError("no usable answer")
    cost = (data.get("usage") or {}).get("cost")
    known = isinstance(cost, (int, float)) and not isinstance(cost, bool) and 0 <= cost < 10
    return reply, round(cost * (1 if on_paying_plan() else FREE_PLAN_FACTOR), 5) if known else None


def ask(system: str, sent: str, schema: dict) -> tuple[dict, float | None]:
    """(the answer as an object, what it cost in dollars or None). Raises Unavailable when there is no answer."""
    token = os.environ.get("APIFY_TOKEN", "").strip()
    if not token:
        raise Unavailable("The AI reading is not available here")
    deadline = time.monotonic() + TOTAL_S
    try:
        with _open(_request(system, sent, schema, token)) as reply:
            return _answer(sa.read_body(reply, {}, deadline)[0])
    except urllib.error.HTTPError as err:
        _log.warning("AI reading refused: status %s", err.code)
        err.close()
        raise Unavailable(_REASONS.get(err.code, FAILED)) from None
    except (OSError, ValueError, LookupError, TypeError, AttributeError) as err:
        _log.warning("AI reading failed: %s", type(err).__name__)
        slow = isinstance(err, TimeoutError) or isinstance(getattr(err, "reason", None), TimeoutError)
        raise Unavailable("The AI reading took too long" if slow else FAILED) from None
