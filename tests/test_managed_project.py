"""Private project exercises through the signed-in Apify input interface."""
import json
import io
import logging
import pathlib
import sys
import unittest
from types import SimpleNamespace as Row
from unittest.mock import AsyncMock, Mock, patch

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "connector"))
import agent_front
import history
import main
import storage
import work_auth


class ManagedProjectTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        storage.set_backend(storage.MemoryBackend())
        self.addCleanup(storage.set_backend, None)
        self.actor = Mock()
        self.actor.configuration = Row(actor_run_id="run01", actor_id="actor01", user_id="owner",
                                       default_key_value_store_id="default1", input_key="INPUT", token="unit-token",
                                       api_base_url="https://api.apify.com")
        self.actor.is_at_home.return_value = True
        self.client = Mock()
        self.run = Row(id="run01", act_id="actor01", user_id="owner", default_key_value_store_id="default1",
                       meta=Row(origin="MCP"))
        self.client.run.return_value.get = AsyncMock(return_value=self.run)
        self.client.user.return_value.get = AsyncMock(return_value=Row(id="owner", username="account"))
        self.info = Row(id="private01", user_id="owner", name="citebase-mcp-results-actor01", general_access="RESTRICTED")
        self.client.key_value_stores.return_value.get_or_create = AsyncMock(return_value=self.info)
        self.store = self.client.key_value_store.return_value
        self.store.get = AsyncMock(return_value=self.info)
        self.store.update = AsyncMock(return_value=self.info)
        self.records = {}
        async def set_record(key, value):
            self.records[key] = value
        self.store.set_record = AsyncMock(side_effect=set_record)
        self.store.get_record = AsyncMock(side_effect=lambda key: {"value": self.records[key]} if key in self.records else None)
        self.actor.get_value = AsyncMock(return_value={"private_request": "ENCRYPTED_JSON:a:b"})
        self.actor.get_input = AsyncMock()
        for name in ("push_data", "fail", "set_value", "set_status_message"):
            setattr(self.actor, name, AsyncMock())
        self.enterContext(patch.object(main, "Actor", self.actor))
        self.enterContext(patch.object(work_auth, "new_client", return_value=self.client))

    async def run_tool(self, tool, request, **extra):
        self.actor.get_input.return_value = {"tool": tool, "private_request": request, **extra}
        await main.run_once()
        return self.actor

    def test_schema_encrypts_private_arguments_and_offers_project_work(self):
        properties = json.loads((ROOT / ".actor/input_schema.json").read_text())["properties"]
        self.assertEqual(properties["private_request"]["type"], "object")
        self.assertTrue(properties["private_request"]["isSecret"])
        self.assertIn("project_work", properties["tool"]["enum"])

    async def test_managed_read_and_write_use_normal_project_and_publish_only_locator(self):
        await history.save_results("demo-site", [], brand={"name": "Sample"})
        args = {"project": "demo-site", "operation": "brief_save",
                "data": {"goal": "Private fixture description", "expected_revision": 0}}
        actor = await self.run_tool("project_work", args)
        actor.fail.assert_not_awaited()
        locator = actor.set_value.await_args.args[1]["private_result"]
        self.assertEqual(locator, {"store_id": "private01", "key": "result.run01"})
        private = self.records[locator["key"]]
        self.assertTrue(private["ok"])
        self.assertEqual(private["result"]["result"]["brief"]["goal"], "Private fixture description")
        public_outputs = str(actor.push_data.await_args_list) + str(actor.set_value.await_args_list)
        self.assertNotIn("Private fixture", public_outputs)
        self.assertNotIn("demo-site", public_outputs)
        actor.get_value.assert_awaited_once_with("INPUT")
        self.assertIsNone(work_auth._request.get())
        actor.configuration.actor_run_id = self.run.id = "run02"
        await self.run_tool("project_work", {"project": "demo-site", "operation": "brief_get"})
        self.assertEqual(self.records["result.run02"]["result"]["result"]["brief"]["goal"], "Private fixture description")

    async def test_managed_created_project_is_editable_through_verified_dashboard_bearer(self):
        from server import build_app
        from starlette.testclient import TestClient
        await self.run_tool("save_results", {"project": "sample-site", "brand": {"name": "Sample", "domain": "sample.example"},
                                             "create_only": True})
        self.actor.fail.assert_not_awaited()
        headers = {"Authorization": "Bearer dashboard-unit", "X-Apify-Authorization": "Bearer platform-unit"}
        with patch.object(work_auth, "tenant_id", return_value="owner"), TestClient(build_app()) as dashboard:
            reply = dashboard.patch("/v1/projects/sample-site/brief", headers=headers,
                                    json={"expected_revision": 0, "goal":"Dashboard entry"})
            self.assertEqual(reply.status_code, 200, reply.text)
        self.actor.configuration.actor_run_id = self.run.id = "run02"
        await self.run_tool("project_work", {"project": "sample-site", "operation": "brief_get"})
        self.assertEqual(self.records["result.run02"]["result"]["result"]["brief"]["goal"], "Dashboard entry")
        self.actor.configuration.actor_run_id = self.run.id = "run03"
        await self.run_tool("get_history", {})
        self.assertEqual(self.records["result.run03"]["result"]["projects"][0]["project"], "sample-site")

    async def test_no_work_on_unverified_encryption_identity_or_result_store(self):
        args = {"project": "demo-site", "operation": "brief_save", "data": {"goal": "Private fixture"}}
        with patch("runner.run_tool", new_callable=AsyncMock) as dispatch:
            self.actor.get_value.return_value = {"private_request": args}
            await self.run_tool("project_work", args)
            self.actor.get_value.return_value = {"private_request": "ENCRYPTED_JSON:a:b"}
            self.run.user_id = "someone-else"
            await self.run_tool("project_work", args)
            self.run.user_id = "owner"
            self.run.meta.origin = "STANDBY"
            await self.run_tool("project_work", args)
            self.run.meta.origin = "API"
            self.info.general_access = "ANYONE_WITH_ID_CAN_READ"
            await self.run_tool("project_work", args)
            self.info.general_access = "RESTRICTED"
            self.info.user_id = "someone-else"
            await self.run_tool("project_work", args)
            self.assertEqual(self.actor.fail.await_count, 5)
            self.assertNotIn("Private fixture", str(self.actor.fail.await_args_list))
            self.store.set_record.assert_not_awaited()
            dispatch.assert_not_awaited()

    async def test_sensitive_error_is_available_only_in_the_private_record(self):
        with patch("runner.run_tool", new_callable=AsyncMock, side_effect=ValueError("Private fixture correction")):
            await self.run_tool("get_history", {"project": "private-site"})
        self.actor.fail.assert_awaited_once()
        self.assertFalse(self.records["result.run01"]["ok"])
        self.assertIn("Private fixture correction", self.records["result.run01"]["error"])
        outputs = str(self.actor.push_data.await_args_list) + str(self.actor.set_value.await_args_list) + str(self.actor.fail.await_args)
        self.assertNotIn("Private fixture", outputs)

    async def test_result_store_honors_explicit_sharing_and_only_initializes_the_default(self):
        from managed_project import result_store
        def restrict(**_):
            self.info.general_access = "RESTRICTED"
        self.store.update.side_effect = restrict
        for access in ("ANYONE_WITH_ID_CAN_READ", "ANYONE_WITH_NAME_CAN_READ", "UNKNOWN_POLICY"):
            self.info.general_access = access
            with self.subTest(access=access):
                with self.assertRaisesRegex(ValueError, "Restricted"):
                    await result_store(self.client, self.run)
                self.store.update.assert_not_awaited()
                self.store.set_record.assert_not_awaited()
        self.info.general_access = "FOLLOW_USER_SETTING"
        _, info = await result_store(self.client, self.run)
        self.assertEqual(info.general_access, "RESTRICTED")
        await result_store(self.client, self.run)
        self.store.update.assert_awaited_once_with(general_access="RESTRICTED")

    async def test_old_and_mixed_plaintext_inputs_never_authorize_project_work(self):
        self.actor.get_input.return_value = {"tool":"project_work","arguments":{"project":"demo-site","operation":"brief_get"}}
        with patch("runner.run_tool", new_callable=AsyncMock) as dispatch:
            await main.run_once()
            await self.run_tool("project_work", {"project":"demo-site"}, arguments={"operation":"brief_get"})
            self.assertEqual(self.actor.fail.await_count, 2)
            self.store.set_record.assert_not_awaited()
            dispatch.assert_not_awaited()

    async def test_privileged_schedules_point_back_to_the_dashboard(self):
        with patch("runner.run_tool", new_callable=AsyncMock) as dispatch:
            await self.run_tool("project_work", {"project":"demo-site","operation":"schedule_apply","data":{"confirmed":True}})
            dispatch.assert_not_awaited()
        self.assertIn("dashboard", self.records["result.run01"]["error"])

    async def test_restarted_run_reuses_its_receipt_and_preserves_indeterminate_work(self):
        args = {"project": "demo-site"}
        self.records["result.run01"] = {"ok": True, "result": {"private": True}}
        with patch("runner.run_tool", new_callable=AsyncMock) as dispatch:
            await self.run_tool("get_history", args)
            self.actor.fail.assert_not_awaited()
            self.records["result.run01"] = {"status": "started"}
            await self.run_tool("get_history", args)
            self.actor.fail.assert_awaited_once()
            dispatch.assert_not_awaited()

    def test_http_framework_logs_omit_customer_details(self):
        import server
        from starlette.testclient import TestClient
        stream = io.StringIO()
        observer = logging.StreamHandler(stream)
        root_log = logging.getLogger()
        root_log.addHandler(observer)
        self.addCleanup(root_log.removeHandler, observer)
        for name in ("httpx", "httpx2", "mcp.server.mcpserver.server"):
            framework_log = logging.getLogger(name)
            self.addCleanup(framework_log.setLevel, framework_log.level)
            framework_log.setLevel(logging.INFO)
        server.setup_logging()
        with patch("project_work.execute", side_effect=ValueError("PRIVATE-FIXTURE-CORRECTION")), TestClient(server.build_app()) as client:
            response = client.post("/mcp", headers={"Accept": "application/json, text/event-stream"},
                                   json={"jsonrpc": "2.0", "id": 1, "method": "tools/call",
                                         "params": {"name": "project_work", "arguments": {"project": "private-site", "operation": "brief_get"}}})
            self.assertTrue(response.json()["result"]["isError"])
            client.get("/v1/projects/PRIVATE-FIXTURE-PATH/brief")
        self.assertNotIn("PRIVATE-FIXTURE", stream.getvalue())

    # Stage 0: fewer assistant steps, and saving AI results and reports from every assistant.

    async def test_finished_run_tells_the_assistant_which_private_record_to_read(self):
        await history.save_results("demo-site", [], brand={"name": "Sample"})
        actor = await self.run_tool("project_work", {"project": "demo-site", "operation": "brief_get"})
        actor.fail.assert_not_awaited()
        messages = [call.args[0] for call in actor.set_status_message.await_args_list]
        self.assertIn("working", messages[0].lower())
        for part in ("private01", "result.run01", "get-key-value-store-record"):
            self.assertIn(part, messages[-1])
        self.assertNotIn("demo-site", str(messages))

    async def test_failed_private_request_names_the_record_that_holds_the_reason(self):
        with patch("runner.run_tool", new_callable=AsyncMock, side_effect=ValueError("Private fixture correction")):
            await self.run_tool("get_history", {"project": "private-site"})
        status = self.actor.fail.await_args.kwargs["status_message"]
        for part in ("private01", "result.run01", "get-key-value-store-record"):
            self.assertIn(part, status)
        self.assertLessEqual(len(status), 200)
        self.assertNotIn("Private fixture", status)
        self.assertNotIn("private-site", status)

    async def test_unexpected_failure_logs_only_the_failing_step(self):
        class Denied(Exception):
            status_code = 403
        with patch("runner.run_tool", new_callable=AsyncMock, side_effect=Denied("PRIVATE-FIXTURE store abc")):
            await self.run_tool("save_results", {"project": "private-site"})
        self.assertIn("project_store_id", self.records["result.run01"]["error"])
        line = self.actor.log.warning.call_args.args[0]
        self.assertIn("Denied status=403", line)
        self.assertIn("dispatch", line)
        self.assertNotIn("PRIVATE-FIXTURE", line)
        self.assertNotIn("private-site", line)

    async def test_reports_run_through_the_private_route_and_stay_out_of_public_output(self):
        link = "https://api.apify.com/v2/key-value-stores/x/records/r?signature=PRIVATE-FIXTURE"
        with patch("runner.run_tool", new_callable=AsyncMock, return_value={"report_url": link}) as dispatch:
            actor = await self.run_tool("make_report", {"project": "demo-site"})
        dispatch.assert_awaited_once_with("make_report", {"project": "demo-site"})
        actor.fail.assert_not_awaited()
        self.assertEqual(self.records["result.run01"], {"ok": True, "result": {"report_url": link}})
        public = (str(actor.push_data.await_args_list) + str(actor.set_value.await_args_list)
                  + str(actor.set_status_message.await_args_list))
        self.assertNotIn("PRIVATE-FIXTURE", public)

    async def test_import_reads_the_datasets_granted_in_the_run_input(self):
        args = {"project": "demo-site", "snapshot": "round-1", "save": True}
        granted = ["aBcD1234efGh5678X", "ZyXw9876vuTs5432Q"]
        with patch("runner.run_tool", new_callable=AsyncMock, return_value={"saved_answers": 2}) as dispatch:
            actor = await self.run_tool("import_ai_results", args, source_dataset_ids=granted)
        actor.fail.assert_not_awaited()
        dispatch.assert_awaited_once_with("import_ai_results", {**args, "dataset_ids": granted})
        self.assertTrue(self.records["result.run01"]["ok"])

    async def test_whole_ai_round_is_saved_reviewed_and_reported_through_the_private_route(self):
        backend = storage.MemoryBackend()
        storage.set_backend(backend)
        backend.datasets["dataset01"] = [{"query": "Best notebooks?", "platform": "chatgpt", "brand_mentioned": True,
                                          "brand_mention_count": 1, "sentiment": "positive",
                                          "ai_response_summary": "Acme makes notebooks in Canada."}]
        backend.dataset_sources["dataset01"] = "khadinakbar/ai-search-brand-monitor"
        panel = [{"prompt_id": "buy", "prompt": "Best notebooks?", "type": "awareness"}]
        actor = await self.run_tool("import_ai_results", {
            "project": "acme", "panel": panel, "brand": {"name": "Acme", "domain": "example.com"},
            "snapshot": "baseline", "save": True}, source_dataset_ids=["dataset01"])
        actor.fail.assert_not_awaited()
        self.assertTrue(self.records["result.run01"]["ok"], self.records["result.run01"])
        self.actor.configuration.actor_run_id = self.run.id = "run02"
        await self.run_tool("get_history", {"project": "acme", "answer_review": {"snapshot": "baseline"}})
        review = self.records["result.run02"]["result"]["answer_review"]
        self.assertIn("Acme makes notebooks", str(review))
        self.actor.configuration.actor_run_id = self.run.id = "run03"
        await self.run_tool("make_report", {"project": "acme"})
        self.assertTrue(self.records["result.run03"]["ok"], self.records["result.run03"])
        actor.fail.assert_not_awaited()
        public = (str(actor.push_data.await_args_list) + str(actor.set_value.await_args_list)
                  + str(actor.set_status_message.await_args_list))
        self.assertNotIn("Acme", public)
        self.assertNotIn("notebooks", public)

    async def test_import_never_reads_a_dataset_the_run_was_not_granted(self):
        cases = (
            ({"dataset_ids": ["aBcD1234efGh5678X"]}, {}),
            ({"dataset_ids": ["aBcD1234efGh5678X"]}, {"source_dataset_ids": ["ZyXw9876vuTs5432Q"]}),
        )
        for number, (request, extra) in enumerate(cases, start=1):
            with self.subTest(request=request, extra=extra):
                self.actor.configuration.actor_run_id = self.run.id = f"run1{number}"
                with patch("runner.run_tool", new_callable=AsyncMock) as dispatch:
                    await self.run_tool("import_ai_results", {"project": "demo-site", "snapshot": "r", **request}, **extra)
                dispatch.assert_not_awaited()
                record = self.records[f"result.run1{number}"]
                self.assertFalse(record["ok"])
                self.assertIn("source_dataset_ids", record["error"])

    async def test_grant_edge_shapes_are_handled_the_safe_way(self):
        granted = ["aBcD1234efGh5678X", "ZyXw9876vuTs5432Q"]
        base = {"project": "demo-site", "snapshot": "r"}
        passes = (
            ({**base, "dataset_ids": [granted[0]]}, granted, {**base, "dataset_ids": [granted[0]]}),  # strict subset
            ({**base, "dataset_ids": []}, granted, {**base, "dataset_ids": granted}),               # empty list: use the grant
            ({**base, "items": [{"a": 1}]}, granted, {**base, "items": [{"a": 1}]}),                  # items: grant unused
            ({**base, "items": [{"a": 1}]}, [], {**base, "items": [{"a": 1}]}),                       # untouched form list
        )
        for number, (request, grant, expected) in enumerate(passes, start=1):
            with self.subTest(request=request, grant=grant):
                self.actor.configuration.actor_run_id = self.run.id = f"run2{number}"
                with patch("runner.run_tool", new_callable=AsyncMock, return_value={}) as dispatch:
                    await self.run_tool("import_ai_results", request, source_dataset_ids=grant)
                dispatch.assert_awaited_once_with("import_ai_results", expected)
        refused = ([[granted[0]]], [17], [granted[0] + "x"], "aBcD1234efGh5678X", [granted[0], "NotGranted1234567"])
        for number, wanted in enumerate(refused, start=1):
            with self.subTest(wanted=wanted):
                self.actor.configuration.actor_run_id = self.run.id = f"run3{number}"
                with patch("runner.run_tool", new_callable=AsyncMock) as dispatch:
                    await self.run_tool("import_ai_results", {**base, "dataset_ids": wanted}, source_dataset_ids=granted)
                dispatch.assert_not_awaited()
                self.assertIn("source_dataset_ids", self.records[f"result.run3{number}"]["error"])

    async def test_an_empty_grant_list_does_not_break_other_private_tools(self):
        with patch("runner.run_tool", new_callable=AsyncMock, return_value={"projects": []}) as dispatch:
            actor = await self.run_tool("get_history", {}, source_dataset_ids=[])
        actor.fail.assert_not_awaited()
        dispatch.assert_awaited_once_with("get_history", {})

    async def test_granted_dataset_from_another_makers_actor_is_still_refused(self):
        backend = storage.MemoryBackend()
        storage.set_backend(backend)
        backend.datasets["otherData01"] = [{"query": "x", "platform": "chatgpt"}]
        backend.dataset_sources["otherData01"] = "someone/else-scraper"
        await self.run_tool("import_ai_results", {
            "project": "acme", "panel": [{"prompt_id": "buy", "prompt": "x", "type": "awareness"}],
            "brand": {"name": "Acme", "domain": "example.com"}, "snapshot": "baseline", "save": True},
            source_dataset_ids=["otherData01"])
        self.actor.fail.assert_awaited_once()
        record = self.records["result.run01"]
        self.assertFalse(record["ok"])
        self.assertIn("not one of Citebase's own Actors", record["error"])
        self.assertEqual(await backend.keys("p.acme"), [])

    async def test_resumed_import_or_report_never_runs_a_second_time(self):
        for number, tool in enumerate(("import_ai_results", "make_report"), start=1):
            with self.subTest(tool=tool):
                self.actor.configuration.actor_run_id = self.run.id = f"run4{number}"
                self.records[f"result.run4{number}"] = {"status": "started"}
                with patch("runner.run_tool", new_callable=AsyncMock) as dispatch:
                    await self.run_tool(tool, {"project": "demo-site", "snapshot": "r"})
                dispatch.assert_not_awaited()
                self.assertIn(f"result.run4{number}", self.actor.fail.await_args.kwargs["status_message"])

    async def test_unknown_tool_name_never_reaches_the_status_message(self):
        hostile = "PRIVATE-FIXTURE <script>"
        self.actor.get_input.return_value = {"tool": hostile, "arguments": {}}
        await main.run_once()
        public = str(self.actor.set_status_message.await_args_list)
        self.assertNotIn("PRIVATE-FIXTURE", public)

    def test_messages_that_can_be_cut_at_200_characters_keep_their_instruction(self):
        import managed_project
        import tools
        pointer = {"private_result": {"store_id": "S" * 17, "key": "result." + "R" * 17}}
        for ok in (True, False):
            self.assertLessEqual(len(managed_project.read_help(pointer, ok)), 200)
        self.assertLessEqual(len(main.IMPORT_REQUEST_REQUIRED), 200)
        self.assertIn("source_dataset_ids", main.IMPORT_REQUEST_REQUIRED)
        self.assertIn("then read the record the run names", main.PRIVATE_REQUEST_REQUIRED[:200])
        self.assertIn("status message names", tools.SIGN_IN_ROUTE[:200])
        self.assertIn("private_request", tools.SIGN_IN_ROUTE[:200])
        self.assertIn("dashboard", tools.SIGN_IN_ROUTE)

    async def test_dataset_grants_are_refused_for_other_tools_and_bad_shapes(self):
        cases = (
            ("get_history", ["aBcD1234efGh5678X"]),
            ("import_ai_results", "aBcD1234efGh5678X"),
            ("import_ai_results", ["https://example.com/x"]),
            ("import_ai_results", ["aBcD1234efGh5678X"] * 21),
        )
        with patch("runner.run_tool", new_callable=AsyncMock) as dispatch:
            for tool, grant in cases:
                await self.run_tool(tool, {"project": "demo-site"}, source_dataset_ids=grant)
            dispatch.assert_not_awaited()
        self.assertEqual(self.actor.fail.await_count, len(cases))
        self.store.set_record.assert_not_awaited()

    async def test_plain_arguments_for_a_private_tool_say_how_to_send_it_again(self):
        import os
        for tool in ("import_ai_results", "make_report"):
            with self.subTest(tool=tool), patch.dict(os.environ, {"APIFY_IS_AT_HOME": "1"}):
                self.actor.get_input.return_value = {"tool": tool, "arguments": {"project": "demo-site"}}
                with patch("runner.run_tool", new_callable=AsyncMock) as dispatch:
                    await main.run_once()
                dispatch.assert_not_awaited()
                status = self.actor.fail.await_args.kwargs["status_message"]
                self.assertIn("private_request", status)
                self.assertIn("call-actor", status)
                if tool == "import_ai_results":
                    self.assertIn("source_dataset_ids", status)

    def test_schema_offers_the_five_private_tools_and_a_read_only_dataset_grant(self):
        import managed_project
        properties = json.loads((ROOT / ".actor/input_schema.json").read_text())["properties"]
        self.assertEqual(managed_project.PRIVATE_TOOLS,
                         {"project_work", "get_history", "save_results", "import_ai_results", "make_report",
                          *agent_front.FRONT_TOOLS})
        for tool in managed_project.PRIVATE_TOOLS:
            self.assertIn(tool, properties["private_request"]["description"])
        grant = properties["source_dataset_ids"]
        self.assertEqual((grant["type"], grant["editor"], grant["resourceType"], grant["resourcePermissions"]),
                         ("array", "resourcePicker", "dataset", ["READ"]))
        self.assertIn("khadinakbar--citebase", properties["tool"]["description"])


class OwnActorDatasetTests(unittest.IsolatedAsyncioTestCase):
    async def test_known_own_actor_is_recognised_without_reading_its_actor_record(self):
        client = Mock()
        client.dataset.return_value.get = AsyncMock(return_value=Row(act_id="BZdaMdtW2S4K6w4t9"))
        client.actor.return_value.get = AsyncMock(side_effect=AssertionError("no Actor lookup is needed"))
        backend = storage.ApifyBackend(None, client)
        self.assertEqual(await backend.dataset_source("aBcD1234efGh5678X"), "khadinakbar/ai-search-brand-monitor")

    async def test_unknown_maker_is_still_looked_up_and_refused_when_unreadable(self):
        client = Mock()
        client.dataset.return_value.get = AsyncMock(return_value=Row(act_id="SomeOtherActor1234"))
        client.actor.return_value.get = AsyncMock(return_value=Row(username="Someone", name="Thing"))
        backend = storage.ApifyBackend(None, client)
        self.assertEqual(await backend.dataset_source("aBcD1234efGh5678X"), "someone/thing")
        client.actor.return_value.get = AsyncMock(side_effect=RuntimeError("403"))
        self.assertIsNone(await backend.dataset_source("aBcD1234efGh5678X"))


class ProjectWorkHelpTests(unittest.IsolatedAsyncioTestCase):
    async def test_wrong_operation_lists_the_real_ones(self):
        import project_work
        with patch.object(work_auth, "require_caller", new_callable=AsyncMock):
            with self.assertRaises(ValueError) as caught:
                await project_work.execute("demo-site", "brief_read")
        message = str(caught.exception)
        for name in ("project_focus", "brief_get", "digest_handoff"):
            self.assertIn(name, message)
        self.assertIn("brief_get", message.split("Did you mean", 1)[-1][:60])
