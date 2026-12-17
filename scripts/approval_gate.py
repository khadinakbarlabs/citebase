#!/usr/bin/env python3
"""Citebase approval gate (PreToolUse / PostToolUse hook).

pre  : decides before outreach sends, paid vendor actions and Apify runs.
         deny -> blocked (missing price cap, unapproved draft, suppressed recipient,
                 daily limits, paused sending, actor not on the allowlist)
         ask  -> a human must approve this exact action
         none -> normal permissions apply
post : records recipients sent and the spend cap of Apify runs that actually ran.

Citebase's own Actor (khadinakbar/citebase) is free to call through this plugin's Apify server: those calls need
no cap, are never asked about by the gate and record no spend. Extra paid run options (memory, timeout) on such a
call send it through the normal checks.

No "allow". An earlier draft let later runs of an approved check pass without a window. It was dropped: the state
file is writable by the assistant's own shell, so a forged record could have waved paid runs through unseen.

Scope. The plugin's own Apify tools (mcp__plugin_citebase_apify__*) are always gated: a valid spending cap, an
allowlisted Actor and the daily ceiling are required in any folder, with state in ~/.citebase (CITEBASE_HOME).
The generic name heuristics for sends, campaigns, purchases and other servers' Apify tools only run inside a
project that has a seo-workspace/ folder, so unrelated projects never see a prompt.

Guardrails, not a security boundary: it only runs where the host supports hooks (Claude Code). It never
returns "allow", so a human prompt or the normal permissions always remain the final gate.
Fails closed: an unreadable payload or state file blocks the call instead of waving it through.
Known limit: two gated calls issued in the same turn can both pass the pre check before either
post hook records its effect. Standard library only.
"""
from __future__ import annotations

import json
import math
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import cb_state as st  # noqa: E402

READ_ONLY = re.compile(r"(get|list|search|read|prepare|fetch|find|count|check|create_draft|update_draft|delete|"
                       r"mark|label|unlabel|trash|untrash|unmark)_")
CAMPAIGN = re.compile(r"(start|resume|activate|launch)_campaign")
SEND_STRONG = re.compile(r"send_(e?mail|draft|reply)s?(_|$)|reply_all")
SEND_REPLY_FORWARD = re.compile(r"(^|_)(reply|forward)(_|$)")
SEND_MESSAGE = re.compile(r"send_message")
PAID = re.compile(r"add_.*to_cart|(^|_)(checkout|purchase|buy)(_|$)")
DEDICATED_ACTOR = re.compile(r"[\w.]+--[\w.-]+")
ACTOR_NAME = re.compile(r"^[a-z0-9][a-z0-9._-]*/[a-z0-9][a-z0-9._-]*$")
IPV4 = re.compile(r"\d{1,3}(?:\.\d{1,3}){3}")
MAX_ACTOR_CHARS = 140  # Apify owner (30) + name (63) are far shorter
OWNER_ALLOWLIST = ("khadinakbar/",)
# Citebase's own Actor has no price: calling it is how every guide, saved project and quote is read.
FREE_OWN_ACTORS = frozenset({"khadinakbar/citebase"})
# Claude Code registers a plugin's MCP server as mcp__plugin_<plugin name>_<server name>__<tool>.
# Plugin "citebase" + server "apify" (.mcp.json) gives this prefix; tests/test_gate_scope.py ties it to the manifests.
OWN_APIFY_PREFIX = "mcp__plugin_citebase_apify__"
DEFAULT_MAX_RUN_USD = 2.0
DEFAULT_DAILY_SPEND_USD = st.DEFAULT_DAILY_SPEND_USD
DEFAULT_SEND_CAP = 25  # keep in step with connector/work_offpage.py DEFAULT_SETTINGS dailyCap
SHOWN_ITEMS = 8
LEDGER = "${CLAUDE_PLUGIN_ROOT}/scripts/outreach_ledger.py"


class Decision(Exception):
    def __init__(self, verdict: str, reason: str):
        super().__init__(reason)
        self.verdict, self.reason = verdict, reason


def emit(verdict: str, reason: str) -> None:
    print(json.dumps({"hookSpecificOutput": {"hookEventName": "PreToolUse",
                                             "permissionDecision": verdict,
                                             "permissionDecisionReason": reason}}))


def classify(tool: str, tool_input: dict) -> str | None:
    """Maps a tool name to apify | dedicated | campaign | send | paid, or None when it is not ours.

    Names are matched case-, camelCase- and hyphen-insensitively (sendEmail, send-email, send_email)."""
    if not tool.startswith("mcp__"):
        return None
    last = tool.rsplit("__", 1)[-1]
    snake = re.sub(r"(?<=[a-z0-9])(?=[A-Z])", "_", last).lower().replace("-", "_").replace(".", "_")
    if snake == "call_actor":
        return "apify"
    if DEDICATED_ACTOR.fullmatch(last):
        return "dedicated"
    if "send" in snake.split("_") and st.recipients(tool_input):
        return "send"  # check_and_send_email, gmail_send, send_bulk ...: a recipient plus a send word is a send
    if READ_ONLY.match(snake):
        return None
    if CAMPAIGN.search(snake):
        return "campaign"
    if SEND_STRONG.search(snake) or SEND_REPLY_FORWARD.search(snake):
        return "send"
    if SEND_MESSAGE.search(snake) and st.recipients(tool_input):
        return "send"  # chat tools with no email recipient (Slack etc.) are none of our business
    if PAID.search(snake):
        return "paid"
    return None


def is_own_actor_tool(tool: str, kind: str | None) -> bool:
    """True for Actor-running tools of this plugin's own Apify server: gated in every folder."""
    return kind in ("apify", "dedicated") and tool.startswith(OWN_APIFY_PREFIX)


def allowed_extra() -> list[str]:
    raw = os.environ.get("CLAUDE_PLUGIN_OPTION_ALLOWED_ACTORS", "")
    return [x.strip().lower().replace("~", "/") for x in re.split(r"[,\s]+", raw) if x.strip()]


def actor_allowed(actor: str) -> bool:
    if any(actor.startswith(p) for p in OWNER_ALLOWLIST):
        return True
    for rule in allowed_extra():
        if rule == actor or (rule.endswith("/*") and actor.startswith(rule[:-1])):
            return True
    return False


def actor_name(tool_input: dict) -> str:
    return str(tool_input.get("actor") or "").strip().lower().replace("~", "/")


def dedicated_actor(tool: str) -> str:
    owner, _, name = tool.rsplit("__", 1)[-1].lower().partition("--")
    return f"{owner}/{name}"


FREE_CALL_OPTIONS = frozenset({"maxTotalChargeUsd"})  # memory or timeout can cost platform usage: checked as usual


def is_free_own_call(kind: str | None, tool: str, tool_input: dict) -> bool:
    """Only this plugin's own Apify server, only exact ASCII spellings of the free Actor, no extra paid options."""
    if not tool.startswith(OWN_APIFY_PREFIX) or not tool.isascii():
        return False
    if kind == "apify":
        raw = tool_input.get("actor")
        options = tool_input.get("callOptions")
        if not isinstance(raw, str) or not raw.isascii():
            return False
        if options is not None and (not isinstance(options, dict) or set(options) - FREE_CALL_OPTIONS):
            return False
        return actor_name(tool_input) in FREE_OWN_ACTORS
    return kind == "dedicated" and dedicated_actor(tool) in FREE_OWN_ACTORS


def run_cap(tool_input: dict) -> float:
    """The only cap the Apify platform enforces is callOptions.maxTotalChargeUsd."""
    options = tool_input.get("callOptions")
    value = options.get("maxTotalChargeUsd") if isinstance(options, dict) else None
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or value <= 0:
        raise Decision("deny", "Blocked: this Apify run has no valid spending cap, so its cost has no upper limit. "
                               "To fix: call call-actor again with callOptions.maxTotalChargeUsd set to the price "
                               "from quote_cost x 1.3 (a cap placed inside the Actor input is not enforced by Apify).")
    return float(value)


def spent_today(state: dict) -> float:
    spent = float(st.day_record(state)["spend_usd"])
    if not math.isfinite(spent) or spent < 0:
        raise Decision("deny", f"Blocked: the spend record in {st.state_path()} looks damaged, so today's spending "
                               "cannot be checked. To fix: correct or delete that file, then try again.")
    return spent


def daily_ceiling() -> float:
    return st.option_float("DAILY_SPEND_USD", DEFAULT_DAILY_SPEND_USD, 0.01)


def decide_apify(tool_input: dict, state: dict) -> None:
    actor = actor_name(tool_input)
    if len(actor) > MAX_ACTOR_CHARS or not ACTOR_NAME.match(actor):
        raise Decision("deny", f"Blocked: the Actor name '{actor[:80] or 'missing'}' is not a readable owner/name, so "
                               "its owner and price cannot be checked. To fix: use the Actor's public owner/name, "
                               "for example khadinakbar/scrape-google-serp.")
    if not actor_allowed(actor):
        raise Decision("deny", f"Blocked: {actor} is not on the Citebase allowlist (khadinakbar/*). Citebase only "
                               "runs its own Actors. To fix: use the khadinakbar/* Actor that quote_cost names. If "
                               "you trust this Actor and have checked its pricing, add it to the allowed_actors "
                               "plugin setting. This check covers the plugin's own Apify server in every folder.")
    cap = run_cap(tool_input)
    ceiling = daily_ceiling()
    spent = spent_today(state)
    if spent + cap > ceiling:
        raise Decision("deny", f"Blocked: daily spend ceiling. ${spent:.2f} is already committed today and this "
                               f"run's ${cap:.2f} cap would pass ${ceiling:.2f}. To fix: raise daily_spend_usd in "
                               "the plugin settings, or continue tomorrow.")
    limit = st.option_float("MAX_RUN_USD", DEFAULT_MAX_RUN_USD, 0.01)
    if cap > limit:
        raise Decision("ask", f"Needs your OK: one Apify run of {actor} with a spending cap of ${cap:.2f}, above "
                              f"your ${limit:.2f} per-run limit. Approve only if you accept a cost of up to "
                              f"${cap:.2f} for this single run.")


def decide_dedicated(tool: str) -> None:
    last = tool.rsplit("__", 1)[-1].lower()
    if not actor_allowed(dedicated_actor(tool)):
        raise Decision("deny", f"Blocked: the Actor tool {last} is not on the Citebase allowlist (khadinakbar/*). "
                               "To fix: use call-actor with a khadinakbar/* Actor, or add the owner to the "
                               "allowed_actors plugin setting if you trust it.")
    raise Decision("ask", f"Needs your OK: {last} runs an Actor directly, and this kind of tool cannot carry a "
                          "spending cap. Approve only if you accept the estimated cost. Safer: use call-actor with "
                          "callOptions.maxTotalChargeUsd instead.")


def summarize(tool_input: dict) -> str:
    parts = []
    for key in ("to", "cc", "bcc", "subject", "campaign_id", "campaignId", "domain", "url", "price", "quantity"):
        val = tool_input.get(key)
        if val not in (None, "", []):
            parts.append(f"{key}={(val if isinstance(val, str) else json.dumps(val))[:100]}")
    return "; ".join(parts) or "see tool input"


def _listing(items: list[str]) -> str:
    more = f" (+{len(items) - SHOWN_ITEMS} more)" if len(items) > SHOWN_ITEMS else ""
    return ", ".join(items[:SHOWN_ITEMS]) + more


def link_notes(domains: list[str], truncated: bool, brand: set[str], to: list[str]) -> list[str]:
    """Plain-language warnings about where a message links to."""
    notes = []
    foreign = st.foreign_domains(domains, brand, to)
    if foreign:
        if not brand:
            notes.append("brand domain unknown (no seo-workspace/<domain>/ folder and no sender address), "
                         "so check every link yourself.")
        notes.append(f"links to domains that are neither yours nor the recipient's: {_listing(foreign)}.")
    puny = [d for d in domains if "xn--" in d]
    if puny:
        notes.append(f"an internationalised (xn--) domain can imitate a familiar site: {_listing(puny)}.")
    raw_ip = [d for d in domains if d.startswith("[") or IPV4.fullmatch(d)]
    if raw_ip:
        notes.append(f"a link goes to a raw IP address: {_listing(raw_ip)}.")
    if truncated:
        notes.append(f"the message is very long, so links after the first {st.SCAN_LIMIT:,} characters were not checked.")
    return notes


def send_details(count: int, excerpt: str, more: bool, domains: list[str], total: int, truncated: bool,
                 brand: set[str], to: list[str], registered: bool = False) -> str:
    """What the person is about to approve: recipient count, the start of the text, link domains, warnings.

    registered=True marks details the assistant typed in earlier: the gate never saw the real draft."""
    parts = [f"{count} recipient{'s' if count != 1 else ''}"]
    if excerpt:
        parts.append("body starts " + json.dumps(excerpt, ensure_ascii=False)
                     + (" (more characters follow)" if more else ""))
    else:
        parts.append("no message text visible to the gate")
    if registered:
        parts.append("links in the registered text: " + (_listing(domains) if domains else "none listed"))
    else:
        parts.append("links: " + (_listing(domains) if domains else
                                  "none found (a link written without http:// on a rare ending may be missed)"))
    notes = link_notes(domains, truncated, brand, to)
    if total > len(domains):
        notes.append(f"{total} different link domains in total.")
    text = "; ".join(parts)
    return text + (". WARNING: " + " ".join(notes) if notes else ".")


def draft_unseen_message(tool_input: dict, sent: int, count: int, cap: int) -> str:
    ident = st.draft_id(tool_input)
    if not ident:
        return (f"Outreach send ({sent + count}/{cap} today), recipient or body not visible to the "
                f"gate: {summarize(tool_input)}. Open the draft and read it before approving.")
    return (f"Outreach send ({sent + count}/{cap} today) by draft id {ident[:60]}: this draft is not registered, so the "
            "gate cannot see its recipients or text and cannot check it against the do-not-contact list. Open the "
            "draft and read it before approving. To get those checks, register what you reviewed first: "
            f"python3 \"{LEDGER}\" approve --args '{{\"draft_id\": \"{ident[:60]}\", \"to\": \"...\", "
            "\"subject\": \"...\", \"body\": \"...\"}'.")


def decide_send(tool_input: dict, state: dict, workspace: str | None) -> None:
    if state.get("paused"):
        raise Decision("deny", f"Blocked: outreach is paused ({state.get('pause_reason') or 'no reason given'}), "
                               f"so nothing is sent. To fix: sort out the cause, then run: python3 \"{LEDGER}\" resume")
    if st.unparsed_recipients(tool_input):
        raise Decision("deny", "Blocked: not every recipient address could be read (unusual format), so the "
                               "do-not-contact list, daily cap and approval cannot be checked. To fix: use plain "
                               "name@domain addresses.")
    to = st.recipients(tool_input)
    draft = None if to else st.draft_approval(state, tool_input)  # a send by draft id is judged by its registration
    if draft:
        to = list(draft["to"])
    rules = st.suppression_rules(workspace)
    hit = [a for a in to if st.is_suppressed(a, rules)]
    if hit:
        raise Decision("deny", f"Blocked: recipient on the suppression (do-not-contact) list: {', '.join(hit)}. "
                               "To fix: remove them from this message. Do not contact them.")
    count = max(1, len(to))
    sent, cap = int(st.day_record(state)["sent"]), int(st.option_float("DAILY_SEND_CAP", DEFAULT_SEND_CAP, 1))
    if sent + count > cap:
        raise Decision("deny", f"Blocked: daily send cap. {sent} sent today + {count} now exceeds {cap}. "
                               "To fix: raise daily_send_cap in the plugin settings, or continue tomorrow.")
    if draft:
        brand = st.brand_domains(workspace) | set(draft.get("senders") or [])
        details = send_details(len(to), str(draft.get("excerpt") or ""), bool(draft.get("excerpt_more")),
                               list(draft.get("domains") or []), int(draft.get("domains_total") or 0),
                               bool(draft.get("scan_truncated")), brand, to, registered=True)
        raise Decision("ask", f"UNVERIFIED send ({sent + count}/{cap} today) of draft {draft['draft_id'][:60]}. The gate "
                              "cannot see the real draft in the mail account. What follows is only what the assistant "
                              "registered earlier, not checked against the draft: "
                              f"to={_listing(to)}; subject={str(draft.get('subject') or '')[:100]}; {details} "
                              "Open the draft yourself and confirm the recipients, text and every link before approving.")
    if not (to and st.body_text(tool_input)):
        raise Decision("ask", draft_unseen_message(tool_input, sent, count, cap))
    if not st.approval_ok(state, st.draft_hash(tool_input)):
        raise Decision("deny", "Blocked: this exact message was not approved (or the approval expired or was "
                               "already used). To fix: show the user the final draft, and after they say yes run: "
                               f"python3 \"{LEDGER}\" approve --args '<the exact tool arguments as JSON>'. "
                               "Any edit after approval needs approval again.")
    excerpt, more = st.body_preview(tool_input)
    domains, truncated = st.link_scan(tool_input)
    details = send_details(len(to), excerpt, more, domains[:st.MAX_DOMAINS_KEPT], len(domains), truncated,
                           st.brand_domains(workspace, tool_input), to)
    raise Decision("ask", f"Outreach send ({sent + count}/{cap} today), matches the approved draft: "
                          f"{summarize(tool_input)}; {details} Approve only if this recipient, text and every link are right.")


def pre(kind: str, tool: str, tool_input: dict, workspace: str | None) -> None:
    if is_free_own_call(kind, tool, tool_input):
        return  # no price, so no cap, no spend record and nothing to approve
    state = st.load_state()
    if kind == "apify":
        decide_apify(tool_input, state)
    elif kind == "dedicated":
        decide_dedicated(tool)
    elif kind == "campaign":
        raise Decision("ask", f"Campaign start/resume: {summarize(tool_input)}. The campaign sends on its own schedule; "
                              "Citebase cannot count or cap those sends. Confirm list, copy, schedule and daily limit.")
    elif kind == "send":
        decide_send(tool_input, state, workspace)
    else:
        raise Decision("ask", f"Paid action: {summarize(tool_input)}. Approve only after confirming item, price and total.")


def record_send(state: dict, tool_input: dict) -> None:
    rec = st.day_record(state)
    to = st.recipients(tool_input)
    if to:
        rec["sent"] = int(rec["sent"]) + len(to)
        state["approvals"].pop(st.draft_hash(tool_input), None)
        return
    try:
        draft = st.draft_approval(state, tool_input)
    except st.StateError:
        draft = None  # the send already happened: count it as one rather than lose the record
    rec["sent"] = int(rec["sent"]) + (len(draft["to"]) if draft else 1)
    state["approvals"].pop(st.draft_hash(tool_input), None)
    if st.draft_id(tool_input):
        st.drop_draft_approvals(state, st.draft_id(tool_input))


def post(kind: str, tool: str, tool_input: dict) -> None:
    if kind not in ("send", "apify") or is_free_own_call(kind, tool, tool_input):
        return
    with st.locked():
        state = st.load_state()
        rec = st.day_record(state)
        if kind == "send":
            record_send(state, tool_input)
        else:
            try:
                cap = run_cap(tool_input)
            except Decision:
                return
            rec["spend_usd"] = round(float(rec["spend_usd"]) + cap, 4)
        st.save_state(state)


def _reject_constant(name: str):
    raise ValueError(f"unsupported JSON constant {name}")


def main() -> int:
    mode = sys.argv[1] if len(sys.argv) > 1 else "pre"
    try:
        payload = json.load(sys.stdin, parse_constant=_reject_constant)
        if not isinstance(payload, dict):
            raise ValueError("payload is not an object")
        if not isinstance(payload.get("tool_name"), str):
            raise ValueError("payload has no tool name")
    except (ValueError, RecursionError) as err:
        print(f"Citebase gate: unreadable hook payload ({type(err).__name__}); blocking.", file=sys.stderr)
        return 2
    tool = payload["tool_name"]
    tool_input = payload.get("tool_input") if isinstance(payload.get("tool_input"), dict) else {}
    try:
        kind = classify(tool, tool_input)
        if kind is None:
            return 0
        workspace = st.find_workspace(payload.get("cwd"))
        if workspace is None and os.environ.get("CITEBASE_GATE") != "always" and not is_own_actor_tool(tool, kind):
            return 0
        if mode == "post":
            post(kind, tool, tool_input)
        else:
            pre(kind, tool, tool_input, workspace)
    except Decision as d:
        emit(d.verdict, d.reason)
    except Exception as err:  # fail closed (includes RecursionError from hostile input)
        if mode == "post":
            print(f"Citebase gate: could not record the action ({type(err).__name__}).", file=sys.stderr)
        else:
            emit("deny", f"Blocked: the Citebase safety check could not run ({type(err).__name__}), so the action "
                         f"was stopped rather than guessed at. To fix: make sure {st.state_path()} is readable JSON "
                         "(or delete it to start a clean record), then try again.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
