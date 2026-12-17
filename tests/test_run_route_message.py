"""A project-tied tool the private route refuses must point callers at the route that works."""
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "connector"))

import tools  # noqa: E402
import work_auth  # noqa: E402


class RunRouteMessageTests(unittest.IsolatedAsyncioTestCase):
    async def refusal(self, tool, args):
        with self.assertRaises(work_auth.CallerError) as caught:
            async with work_auth.legacy_scope(tool, args):
                pass
        return str(caught.exception)

    async def test_audit_site_with_project_names_the_arguments_route(self):
        message = await self.refusal("audit_site", {"project": "demo"})
        self.assertEqual(message, tools.RUN_ROUTE)
        self.assertIn('"arguments"', message[:200])
        self.assertIn("not private_request", message[:200])

    async def test_other_run_route_tools_name_the_arguments_route(self):
        for tool in ("next_steps", "measure_recommendation_share", "quote_cost"):
            self.assertEqual(await self.refusal(tool, {"project": "demo"}), tools.RUN_ROUTE)
        self.assertEqual(await self.refusal("schedule_checks", {}), tools.RUN_ROUTE)

    async def test_private_route_tools_keep_the_private_request_message(self):
        for tool in ("get_history", "what_next", "save_results", "make_report"):
            self.assertEqual(await self.refusal(tool, {"project": "demo"}), tools.SIGN_IN_ROUTE)

    def test_run_route_tools_are_not_accepted_by_the_private_route(self):
        import managed_project
        for tool in ("audit_site", "next_steps", "measure_recommendation_share", "quote_cost", "schedule_checks"):
            self.assertNotIn(tool, managed_project.PRIVATE_TOOLS)
            self.assertNotIn(tool, tools.PRIVATE_ROUTE_TOOLS)


if __name__ == "__main__":
    unittest.main()
