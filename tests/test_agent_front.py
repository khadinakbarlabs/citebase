"""The start tool (what_next) and the stage tools over project_work."""
import importlib.util
import pathlib
import sys
import unittest
from typing import get_args
from unittest.mock import AsyncMock, patch

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "connector"))
import agent_front  # noqa: E402
import history  # noqa: E402
import project_work  # noqa: E402
import runner  # noqa: E402
import storage  # noqa: E402
import tools  # noqa: E402

HAVE_MCP = importlib.util.find_spec("mcp") is not None


def state(**over):
    base = {"site": "example.org", "brand": "Example", "setup_stage": "research", "setup_done": True,
            "last_site_check": "2026-11-01", "health_score": 80, "ai_rounds": 1, "last_ai_round": "2026-11-02",
            "due": [], "high_alerts": [], "focus_counts": None, "focus_top": [], "first_steps": [], "skipped": []}
    return {**base, **over}


class StageMapTests(unittest.TestCase):
    def test_every_project_work_operation_is_in_exactly_one_stage(self):
        self.assertEqual(agent_front.unstaged_operations(), set(), "add new project_work operations to a stage")
        staged = [op for names in agent_front.STAGES.values() for op in names]
        self.assertEqual(len(staged), len(set(staged)), "an operation is listed in two stages")
        self.assertLessEqual(set(staged), set(get_args(project_work.Operation)), "a stage lists an unknown operation")

    def test_five_stage_tools_and_the_start_tool(self):
        self.assertEqual(agent_front.FRONT_TOOLS, ("what_next", "project_setup", "project_research",
                                                   "project_tracking", "project_content", "project_outreach"))

    def test_wrong_stage_names_the_right_one(self):
        with self.assertRaisesRegex(ValueError, "'outreach_queue' belongs to project_outreach"):
            agent_front.as_project_work("project_setup", {"project": "a", "operation": "outreach_queue"})
        with self.assertRaisesRegex(ValueError, "one of: project_focus"):
            agent_front.as_project_work("project_setup", {"project": "a", "operation": "nope"})

    def test_stage_call_maps_to_the_same_project_work_call(self):
        self.assertEqual(agent_front.as_project_work("project_research", {"project": "a", "operation": "research_get"}),
                         {"project": "a", "operation": "research_get", "data": None})


class BestActionTests(unittest.TestCase):
    def pick(self, **over):
        return agent_front.best_action("acme", state(**over))

    def test_order_of_choices(self):
        first = self.pick(last_site_check=None, setup_done=False, high_alerts=["x"])
        self.assertEqual((first["tool"], first["arguments"]), ("audit_site", {"project": "acme", "url": "example.org"}))
        alert = self.pick(high_alerts=["Lost a citation"], setup_done=False, ai_rounds=0)
        self.assertEqual((alert["tool"], alert["arguments"]["operation"]), ("project_tracking", "alerts_list"))
        setup = self.pick(setup_done=False, setup_stage="terms", ai_rounds=0)
        self.assertEqual((setup["tool"], setup["arguments"]["operation"]), ("project_setup", "onboarding_get"))
        measured = self.pick(setup_done=False, setup_stage="competitors", ai_rounds=2)
        self.assertNotEqual(measured["tool"], "project_setup", "a measured project is not sent back to setup")
        pilot = self.pick(ai_rounds=0)
        self.assertEqual((pilot["tool"], pilot["arguments"]["pack"], pilot["cost"]),
                         ("quote_cost", "ai_check_pilot", "paid"))
        due = self.pick(due=["AI recommendation check is due (last round 2026-10-01)."])
        self.assertEqual((due["tool"], due["arguments"]["pack"], due["cost"]), ("quote_cost", "ai_check", "paid"))
        site_due = self.pick(due=["Site check is due (last 2026-10-01)."])
        self.assertEqual((site_due["tool"], site_due["cost"]), ("audit_site", "no_fee"))
        focus = self.pick(focus_top=[{"title": "Fix the title"}])
        self.assertEqual(focus["arguments"]["operation"], "project_focus")
        self.assertEqual(self.pick()["tool"], "next_steps")

    def test_every_suggested_tool_and_argument_is_accepted(self):
        cases = [dict(last_site_check=None), dict(setup_done=False), dict(high_alerts=["x"]), dict(ai_rounds=0),
                 dict(due=["Site check is due."]), dict(due=["AI recommendation check is due."]),
                 dict(focus_top=[{"title": "t"}]), {}]
        for over in cases:
            action = self.pick(**over)
            self.assertIn(action["tool"], runner.TOOL_NAMES, over)
            self.assertLessEqual(set(action["arguments"]), runner.ALLOWED_ARGS[action["tool"]], over)
            if action["tool"] in agent_front.STAGE_TOOLS:
                self.assertIn(action["arguments"]["operation"], agent_front.STAGES[action["tool"]])

    def test_paid_steps_say_so_and_rules_carry_the_cost_line(self):
        self.assertIn("paid", self.pick(ai_rounds=0)["say"])
        self.assertTrue(any(tools.COST_LINE in rule for rule in agent_front.RULES))
        self.assertIn(tools.COST_LINE, tools.PRICE_RULE)


class WhatNextTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        storage.set_backend(storage.MemoryBackend())
        self.addCleanup(storage.set_backend, None)
        self.enterContext(patch("work_auth.require_caller", new_callable=AsyncMock))

    async def test_no_projects_suggests_a_site_check(self):
        out = await runner.run_tool("what_next", {})
        self.assertEqual((out["projects"], out["project"], out["state"]), ([], None, None))
        self.assertEqual(out["next_action"]["tool"], "audit_site")
        self.assertEqual(out["playbook"], "start")

    async def test_one_project_is_picked_and_read(self):
        await history.save_results("acme", [], brand={"domain": "example.org", "name": "Acme"})
        out = await runner.run_tool("what_next", {})
        self.assertEqual(out["project"], "acme")
        self.assertEqual(out["state"]["site"], "example.org")
        self.assertEqual(out["state"]["ai_rounds"], 0)
        self.assertEqual(out["next_action"]["tool"], "audit_site")  # no site check saved yet
        self.assertEqual(out["next_action"]["arguments"], {"project": "acme", "url": "example.org"})
        agent_front.WhatNextResult(**out)  # matches the served output schema

    async def test_several_projects_ask_which_one(self):
        await history.save_results("acme", [], brand={"domain": "example.org"})
        await history.save_results("bravo", [], brand={"domain": "example.com"})
        out = await runner.run_tool("what_next", {})
        self.assertIsNone(out["project"])
        self.assertEqual(out["next_action"]["tool"], "what_next")
        self.assertIn(out["next_action"]["arguments"]["project"], {"acme", "bravo"})
        chosen = await runner.run_tool("what_next", {"project": "bravo"})
        self.assertEqual(chosen["project"], "bravo")

    async def test_unknown_project_is_a_plain_error(self):
        with self.assertRaises(ValueError):
            await runner.run_tool("what_next", {"project": "nope"})

    async def test_stage_tool_returns_what_project_work_returns(self):
        await history.save_results("acme", [], brand={"domain": "example.org"})
        direct = await runner.run_tool("project_work", {"project": "acme", "operation": "project_focus"})
        staged = await runner.run_tool("project_setup", {"project": "acme", "operation": "project_focus"})
        self.assertEqual(staged, direct)
        with self.assertRaisesRegex(ValueError, "belongs to project_setup"):
            await runner.run_tool("project_outreach", {"project": "acme", "operation": "project_focus"})


@unittest.skipUnless(HAVE_MCP, "mcp is not installed")
class ServedStageToolTests(unittest.IsolatedAsyncioTestCase):
    async def test_each_stage_tool_lists_only_its_operations(self):
        from server import build_server
        served = {t.name: t for t in await build_server().list_tools()}
        for name, operations in agent_front.STAGES.items():
            schema = served[name].model_dump(by_alias=True, exclude_none=True)["inputSchema"]
            self.assertEqual(sorted(schema["required"]), ["operation", "project"])
            enum = schema["properties"]["operation"].get("enum") or next(
                d["enum"] for d in (schema.get("$defs") or {}).values() if "enum" in d)
            self.assertEqual(set(enum), set(operations), name)
        what_next = served["what_next"].model_dump(by_alias=True, exclude_none=True)
        self.assertTrue(what_next["annotations"]["readOnlyHint"])


if __name__ == "__main__":
    unittest.main()
