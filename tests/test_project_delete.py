"""Renaming a project's display name and permanently deleting one project."""
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace as NS
from unittest.mock import AsyncMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "connector"))
import agent_front
import history
import project_work
import runner
import storage
import work_actions
import work_project
import work_schedules as ws

ACTION = {"type": "RUN_ACTOR", "actorId": "actorId"}


class FakeSchedules:
    """The account's Apify schedules: enough of the client to pause, remove and list them."""

    def __init__(self):
        self.items, self.calls, self.fail = {}, [], None

    def add(self, ident, name, *, enabled=True, actor="actorId"):
        self.items[ident] = NS(id=ident, name=name, is_enabled=enabled, actions=[{**ACTION, "actorId": actor}])

    def client(self):
        async def iterate():
            for item in list(self.items.values()):
                yield item

        def schedule(ident):
            async def get():
                return self.items.get(ident)

            async def update(**changes):
                self.calls.append(("update", ident))
                if self.fail == "update":
                    raise RuntimeError("Apify said no")
                for key, value in changes.items():
                    setattr(self.items[ident], key, value)
                return self.items[ident]

            async def delete():
                self.calls.append(("delete", ident))
                if self.fail == "delete":
                    raise RuntimeError("Apify said no")
                self.items.pop(ident, None)

            return NS(get=get, update=update, delete=delete)

        return NS(schedules=lambda: NS(iterate=iterate), schedule=schedule)


class ProjectCase(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.be = storage.MemoryBackend()
        storage.set_backend(self.be)
        self.addCleanup(storage.set_backend, None)
        self.remote = FakeSchedules()
        account = patch.object(ws, "_account", AsyncMock(return_value=(self.remote.client(), "owner", "actorId")))
        account.start()
        self.addCleanup(account.stop)
        for slug, name in (("shop", "Shop"), ("shop-two", "Shop Two")):
            await self.fill(slug, name)

    async def fill(self, slug, name):
        await runner.run_tool("save_results", {"project": slug, "brand": {"name": name, "domain": slug + ".example.com",
                                                                      "competitors": ["Rival"]},
                                               "panel": [{"prompt_id": "q1", "prompt": "Best boots?", "type": "consideration"}]})
        await work_actions.execute(slug, "brief_save", {"expected_revision": 0, "goal": "Sell more " + slug})
        private = await self.be.private_store()
        await private.set(storage.key(slug, "answers", "baseline", "abc"), {"a": "text"})
        for key in (storage.key(slug, "runs", "baseline"), storage.key(slug, "audit", "2026-12-01"),
                    storage.key(slug, "schedule-plans", "plan1"), "oauth.google." + slug + ".gsc",
                    "oauth.google." + slug + ".gsc.property.abc", "oauth.slack." + slug + ".alerts",
                    "wordpress." + slug + ".site"):
            await self.be.set(key, {"saved": slug})

    def keys_of(self, slug):
        return sorted(k for k in self.be.data if k.startswith("p." + slug + ".") or "." + slug + "." in k)

    async def private_keys(self, slug):
        return await (await self.be.private_store()).keys("p." + slug + ".")


class RenameTests(ProjectCase):
    async def test_rename_changes_only_the_display_name(self):
        before = await self.be.get(storage.key("shop", "meta"))
        result = await work_project.execute("shop", "project_rename", {"name": "  The   Boot Shop "})
        after = await self.be.get(storage.key("shop", "meta"))
        self.assertEqual(result["name"], "The Boot Shop")
        self.assertEqual(after["brand"], {**before["brand"], "name": "The Boot Shop"})
        self.assertEqual({k: v for k, v in after.items() if k not in ("brand", "updated")},
                         {k: v for k, v in before.items() if k not in ("brand", "updated")})
        self.assertEqual((await self.be.get(storage.key("shop-two", "meta")))["brand"]["name"], "Shop Two")
        self.assertEqual(await history.list_projects(), ["shop", "shop-two"])

    async def test_rename_refuses_bad_names_and_unknown_projects(self):
        for bad in ("", "   ", "x" * 81, "Two\nlines", "Bell\x07", None, 7, ["Shop"]):
            with self.subTest(name=bad), self.assertRaisesRegex(ValueError, "1 to 80 characters"):
                await work_project.execute("shop", "project_rename", {"name": bad})
        with self.assertRaisesRegex(ValueError, "supported fields"):
            await work_project.execute("shop", "project_rename", {"name": "Ok", "domain": "evil.example"})
        with self.assertRaisesRegex(ValueError, "No saved project called 'nobody'"):
            await work_project.execute("nobody", "project_rename", {"name": "Ok"})
        self.assertNotIn("p.nobody.meta", self.be.data)
        self.assertEqual((await self.be.get(storage.key("shop", "meta")))["brand"]["name"], "Shop")

    async def test_an_eighty_character_name_is_accepted(self):
        self.assertEqual((await work_project.execute("shop", "project_rename", {"name": "n" * 80}))["name"], "n" * 80)


class DeleteTests(ProjectCase):
    async def test_wrong_or_missing_confirmation_deletes_nothing(self):
        before, private = dict(self.be.data), await self.private_keys("shop")
        for data in ({}, {"confirm": "shop-two"}, {"confirm": "Shop"}, {"confirm": True}, {"confirm": " shop"}):
            with self.subTest(data=data), self.assertRaisesRegex(ValueError, "Nothing was deleted"):
                await work_project.execute("shop", "project_delete", data)
        with self.assertRaisesRegex(ValueError, "supported fields"):
            await work_project.execute("shop", "project_delete", {"confirm": "shop", "force": True})
        self.assertEqual(self.be.data, before)
        self.assertEqual(await self.private_keys("shop"), private)

    async def test_delete_removes_every_record_of_that_project_only(self):
        other, other_private = self.keys_of("shop-two"), await self.private_keys("shop-two")
        other_values = {k: self.be.data[k] for k in other}
        self.assertTrue(await self.private_keys("shop"))
        result = await work_project.execute("shop", "project_delete", {"confirm": "shop"})
        self.assertEqual(await self.be.keys("p.shop."), [])
        self.assertEqual([k for k in self.be.data if ".shop." in k], [])
        self.assertEqual(await self.private_keys("shop"), [])
        self.assertEqual(self.keys_of("shop-two"), other)
        self.assertEqual({k: self.be.data[k] for k in other}, other_values)
        self.assertEqual(await self.private_keys("shop-two"), other_private)
        self.assertEqual(await history.list_projects(), ["shop-two"])
        self.assertEqual((await work_actions.execute("shop-two", "brief_get", {}))["brief"]["goal"], "Sell more shop-two")
        self.assertTrue(result["deleted"])
        self.assertEqual(result["name"], "Shop")
        self.assertEqual(result["connections_removed"], ["google", "slack", "wordpress"])
        self.assertEqual(result["automatic_checks"], "none")
        self.assertFalse(result["app_permissions_revoked"])
        self.assertGreaterEqual(result["records_removed"], 5)
        self.assertGreaterEqual(result["private_records_removed"], 2)

    async def test_a_second_call_reports_already_removed(self):
        await work_project.execute("shop", "project_delete", {"confirm": "shop"})
        again = await work_project.execute("shop", "project_delete", {"confirm": "shop"})
        self.assertEqual((again["deleted"], again["already_removed"], again["records_removed"]), (False, True, 0))
        self.assertEqual(await history.list_projects(), ["shop-two"])

    async def test_the_same_name_can_be_saved_again_after_a_delete(self):
        await work_project.execute("shop", "project_delete", {"confirm": "shop"})
        await history.save_results("shop", [], brand={"name": "New Shop", "domain": "new.example.com"}, create_only=True)
        saved = await work_actions.execute("shop", "brief_save", {"expected_revision": 0, "goal": "Fresh start"})
        self.assertEqual(saved["brief"]["goal"], "Fresh start")
        self.assertEqual((await work_actions.execute("shop", "brief_get", {}))["brief"]["goal"], "Fresh start")

    async def test_bound_schedule_is_paused_then_removed_before_any_record(self):
        self.remote.add("sch1", "citebase-shop")
        self.remote.add("sch2", "citebase-shop-two")
        await self.be.set(storage.key("shop", "schedule"), {"plan_id": "plan1", "schedule_id": "sch1"})
        await ws.Ledger(self.be, None).claim(["schedule-create", "shop", "plan1"])
        seen = []
        delete = self.be.delete

        async def watched(key):
            seen.append(list(self.remote.calls))
            await delete(key)

        with patch.object(self.be, "delete", side_effect=watched):
            result = await work_project.execute("shop", "project_delete", {"confirm": "shop"})
        self.assertEqual(self.remote.calls, [("update", "sch1"), ("delete", "sch1")])
        self.assertTrue(seen and all(calls == self.remote.calls for calls in seen), "records went after the schedule")
        self.assertEqual(sorted(self.remote.items), ["sch2"])
        self.assertTrue(self.remote.items["sch2"].is_enabled)
        self.assertEqual((result["automatic_checks"], result["schedules_removed"]), ("stopped", 1))
        self.assertTrue((await ws.Ledger(self.be, None).claim(["schedule-create", "shop", "plan1"]))[0])

    async def test_a_schedule_that_cannot_be_stopped_aborts_with_nothing_removed(self):
        self.remote.add("sch1", "citebase-shop")
        await self.be.set(storage.key("shop", "schedule"), {"plan_id": "plan1", "schedule_id": "sch1"})
        for failure in ("update", "delete"):
            self.remote.fail = failure
            before = [k for k in self.keys_of("shop") if "schedule-paused" not in k]
            private = await self.private_keys("shop")
            with self.subTest(failure=failure), self.assertRaisesRegex(ValueError, "nothing was deleted"):
                await work_project.execute("shop", "project_delete", {"confirm": "shop"})
            self.assertEqual([k for k in self.keys_of("shop") if "schedule-paused" not in k], before)
            self.assertEqual(await self.private_keys("shop"), private)
            self.assertIn("sch1", self.remote.items)
        self.assertFalse(self.remote.items["sch1"].is_enabled, "the checks stay paused after a failed removal")
        self.remote.fail = None
        self.assertEqual((await work_project.execute("shop", "project_delete", {"confirm": "shop"}))["schedules_removed"], 1)
        self.assertEqual(self.remote.items, {})

    async def test_an_unlinked_schedule_with_the_project_name_is_removed_but_a_foreign_one_is_left(self):
        self.remote.add("lost", "citebase-shop")
        await work_project.execute("shop", "project_delete", {"confirm": "shop"})
        self.assertEqual(self.remote.items, {})
        self.remote.add("theirs", "citebase-shop-two", actor="someone-else")
        result = await work_project.execute("shop-two", "project_delete", {"confirm": "shop-two"})
        self.assertEqual(result["automatic_checks"], "none")
        self.assertIn("theirs", self.remote.items)

    async def test_an_interrupted_delete_keeps_the_project_listed_and_can_be_retried(self):
        delete, count = self.be.delete, {"n": 0}

        async def flaky(key):
            count["n"] += 1
            if count["n"] == 3:
                raise RuntimeError("storage dropped the request")
            await delete(key)

        with patch.object(self.be, "delete", side_effect=flaky), self.assertRaises(RuntimeError):
            await work_project.execute("shop", "project_delete", {"confirm": "shop"})
        self.assertIsNotNone(await self.be.get(storage.key("shop", "meta")), "meta goes last")
        self.assertIn("shop", await history.list_projects())
        result = await work_project.execute("shop", "project_delete", {"confirm": "shop"})
        self.assertTrue(result["deleted"])
        self.assertEqual(self.keys_of("shop"), [])
        self.assertEqual(await history.list_projects(), ["shop-two"])


class RoutingTests(ProjectCase):
    def test_both_operations_are_setup_stage_writes(self):
        for operation in ("project_rename", "project_delete"):
            self.assertEqual(agent_front.stage_of(operation), "project_setup")
            self.assertNotIn(operation, project_work.READ_ONLY)
            self.assertIn(operation, project_work.MODULES["work_project"])


if __name__ == "__main__":
    unittest.main()
