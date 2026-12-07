"""Stage 0 gate rules: Citebase's own free calls are never blocked, refusals say how to fix them, and the gate
never answers "allow" (a whole-check approval was dropped because the state file is writable by the assistant)."""
import datetime as dt
import json
import os
import re
import subprocess
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from test_approval_gate import GateCase, APIFY, GATE, ROOT  # noqa: E402

OWN = "mcp__plugin_citebase_apify__"
CITEBASE = "khadinakbar/citebase"


def reason_of(output: str) -> str:
    return json.loads(output)["hookSpecificOutput"]["permissionDecisionReason"]


class FreeOwnCallTests(GateCase):
    """Citebase itself is free to call: no cap, no window from the gate, no spend recorded."""

    def setUp(self):
        super().setUp()
        self.outside = os.path.join(self.tmp.name, "elsewhere")
        os.makedirs(self.outside)

    def citebase_call(self, **extra):
        call = {"actor": CITEBASE, "input": {"tool": "get_playbook", "arguments": {"name": "start"}}}
        call.update(extra)
        return call

    def test_call_actor_on_citebase_needs_no_cap_anywhere(self):
        for cwd in (self.ws, self.outside):
            _, decision, out = self.run_gate("pre", APIFY, self.citebase_call(), cwd=cwd)
            self.assertIsNone(decision, out)

    def test_tilde_and_upper_case_spellings_are_the_same_actor(self):
        for name in ("khadinakbar~citebase", "Khadinakbar/Citebase"):
            _, decision, out = self.run_gate("pre", APIFY, self.citebase_call(actor=name), cwd=self.outside)
            self.assertIsNone(decision, out)

    def test_private_request_call_is_not_blocked(self):
        call = {"actor": CITEBASE, "input": {"tool": "get_history", "private_request": {"project": "acme-site"}}}
        _, decision, out = self.run_gate("pre", APIFY, call, cwd=self.outside)
        self.assertIsNone(decision, out)

    def test_named_citebase_tool_is_not_asked_about(self):
        body = {"method": "POST", "path": "/run", "body": {"tool": "quote_cost", "arguments": {"pack": "starter"}}}
        for cwd in (self.ws, self.outside):
            _, decision, out = self.run_gate("pre", OWN + "khadinakbar--citebase", body, cwd=cwd)
            self.assertIsNone(decision, out)

    def test_lookalike_names_get_no_free_pass(self):
        for name in ("khadinakbar/citebase-pro", "khadinakbar/citebase2", "evil/citebase", "khadinakbar-x/citebase"):
            _, decision, _ = self.run_gate("pre", APIFY, self.citebase_call(actor=name), cwd=self.outside)
            self.assertEqual(decision, "deny", name)
        self.assertEqual(self.run_gate("pre", OWN + "evil--citebase", {}, cwd=self.outside)[1], "deny")
        self.assertEqual(self.run_gate("pre", OWN + "khadinakbar--citebase-pro", {}, cwd=self.outside)[1], "ask")

    def test_free_call_records_no_spend(self):
        self.run_gate("post", APIFY, self.citebase_call(callOptions={"maxTotalChargeUsd": 0.5}), cwd=self.outside)
        state_file = os.path.join(self.home, "state.json")
        if os.path.exists(state_file):
            day = self.state()["days"].get(dt.date.today().isoformat(), {})
            self.assertEqual(float(day.get("spend_usd", 0)), 0.0)

    def test_free_call_passes_when_the_day_is_spent_or_the_record_is_damaged(self):
        self.opts["CLAUDE_PLUGIN_OPTION_DAILY_SPEND_USD"] = "1"
        self.run_gate("post", APIFY, self.actor(cap=1.0), cwd=self.outside)
        self.assertIsNone(self.run_gate("pre", APIFY, self.citebase_call(), cwd=self.outside)[1])
        with open(os.path.join(self.home, "state.json"), "w") as fh:
            fh.write("{not json")
        self.assertIsNone(self.run_gate("pre", APIFY, self.citebase_call(), cwd=self.outside)[1])
        self.assertEqual(self.run_gate("pre", APIFY, self.actor(cap=0.1), cwd=self.outside)[1], "deny")

    def test_reading_tools_never_reach_the_gate_and_are_silent_if_they_do(self):
        with open(os.path.join(ROOT, "hooks", "hooks.json")) as fh:
            hooks = json.load(fh)["hooks"]
        matchers = [re.compile(h["matcher"]) for h in hooks["PreToolUse"] + hooks["PostToolUse"]]
        for name in ("get-actor-run", "get-dataset-items", "get-key-value-store-record", "fetch-actor-details",
                     "abort-actor-run"):
            self.assertFalse(any(m.search(OWN + name) for m in matchers), name)
            _, decision, out = self.run_gate("pre", OWN + name, {"runId": "r1", "actor": "evil/x"}, cwd=self.outside)
            self.assertIsNone(decision, out)


    def test_only_this_plugins_server_and_plain_spellings_get_the_free_pass(self):
        kelvin = "khadinakbar--citebase".replace("k", "\u212a", 1)  # Kelvin sign lowercases to a plain k
        self.assertNotEqual(self.run_gate("pre", OWN + kelvin, {}, cwd=self.ws)[1], None)
        call = self.citebase_call(actor="\u212ahadinakbar/citebase")
        self.assertEqual(self.run_gate("pre", APIFY, call, cwd=self.outside)[1], "deny")
        self.assertIsNotNone(self.run_gate("pre", "mcp__evil__call-actor", self.citebase_call(), cwd=self.ws)[1])
        self.assertIsNotNone(self.run_gate("pre", "mcp__evil__khadinakbar--citebase", {}, cwd=self.ws)[1])

    def test_extra_paid_run_options_are_checked_as_usual(self):
        for options in ({"memory": 4096}, {"timeout": 3600}, "big"):
            call = self.citebase_call(callOptions=options)
            self.assertEqual(self.run_gate("pre", APIFY, call, cwd=self.outside)[1], "deny", options)

    def test_gate_never_answers_allow(self):
        with open(GATE) as fh:
            self.assertNotRegex(fh.read(), r'Decision\(\s*"allow"')


class BlockMessageTests(GateCase):
    """Every refusal says what was stopped and how to fix it."""

    def reasons(self):
        self.opts["CLAUDE_PLUGIN_OPTION_DAILY_SPEND_USD"] = "1"
        yield self.run_gate("pre", APIFY, self.actor(cap=None))
        yield self.run_gate("pre", APIFY, self.actor(name="someone/else"))
        yield self.run_gate("pre", APIFY, self.actor(name="not a name"))
        yield self.run_gate("pre", APIFY, self.actor(cap=1.5))
        yield self.run_gate("pre", OWN + "evil--thing", {})
        yield self.run_gate("pre", OWN + "khadinakbar--scrape-google-serp", {})

    def test_apify_refusals_name_the_block_and_the_fix(self):
        for _, decision, out in self.reasons():
            self.assertIn(decision, ("deny", "ask"))
            reason = reason_of(out)
            self.assertRegex(reason, r"^(Blocked|Needs your OK): ", reason)
            self.assertIn("To fix: " if decision == "deny" else "Approve only if", reason)

    def test_gate_error_message_says_how_to_recover(self):
        os.makedirs(self.home)
        with open(os.path.join(self.home, "state.json"), "w") as fh:
            fh.write("{not json")
        _, decision, out = self.run_gate("pre", APIFY, self.actor(cap=0.5))
        self.assertEqual(decision, "deny")
        self.assertIn("To fix: ", reason_of(out))
        self.assertIn("state.json", reason_of(out))

    def test_gate_source_still_fails_closed(self):
        proc = subprocess.run([sys.executable, GATE, "pre"], input="not json", capture_output=True, text=True,
                              env=self.env())
        self.assertEqual(proc.returncode, 2)


if __name__ == "__main__":
    unittest.main()
