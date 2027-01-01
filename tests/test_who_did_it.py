"""The assistant's door: the link to the dashboard, who did it (`by`), and the note that asks a person to check."""
import asyncio
import importlib.util
import json
import pathlib
import sys
import unittest
from typing import get_args
from unittest import mock
from unittest.mock import AsyncMock, patch

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "connector"))
sys.path.insert(0, str(ROOT / "scripts"))
sys.path.insert(0, str(ROOT / "tests"))
import agent_front  # noqa: E402
import backup_records  # noqa: E402
import history  # noqa: E402
import managed_project  # noqa: E402
import models  # noqa: E402
import project_work  # noqa: E402
import runner  # noqa: E402
import saved_records  # noqa: E402
import site_address  # noqa: E402
import storage  # noqa: E402
import test_project_restore as restores  # noqa: E402
import tools  # noqa: E402
import who  # noqa: E402
import work_review  # noqa: E402

HAVE_MCP = importlib.util.find_spec("mcp") is not None
PANEL = [{"prompt_id": f"p{i}", "prompt": f"question {i}", "type": kind}
         for i, kind in enumerate(["awareness", "awareness", "consideration", "consideration", "control", "control"], 1)]
AUDIT = {"site": "https://acme.example", "headline": "Read.", "status": "ok", "health_score": 70,
         "subscores": {"technical": 70}, "counts": {"fail": 1}, "pages_checked": 5, "passed": [], "limits": "",
         "problems": [{"check": "Sitemap", "detail": "missing", "level": "fail", "area": "technical", "example_urls": []}],
         "next": ""}
BRAND = {"name": "Acme", "domain": "acme.example"}
CLAUDE = {"kind": "assistant", "name": "Claude"}
UNKNOWN = {"kind": "assistant", "name": None}
DASHBOARD = {"kind": "dashboard"}
HOME = "https://citebase.dev/app/#/p/acme/home"


def rows(snapshot, repeats=1):
    return [{"snapshot": snapshot, "prompt_id": q["prompt_id"], "platform": "chatgpt", "repeat": n, "recommended": False}
            for q in PANEL for n in range(1, repeats + 1)]


class NameTests(unittest.TestCase):
    def test_a_name_keeps_letters_digits_spaces_dots_and_dashes(self):
        self.assertEqual(who.clean_name("claude-ai"), "claude-ai")
        self.assertEqual(who.clean_name("  Cursor 1.2  "), "Cursor 1.2")
        self.assertEqual(who.clean_name("claude_code/2 <script>"), "claude code 2 script")

    def test_a_name_is_cut_to_forty_characters(self):
        self.assertEqual(who.clean_name("a" * 90), "a" * 40)
        self.assertLessEqual(len(who.clean_name("ab " * 40)), 40)

    def test_no_name_is_none(self):
        for nothing in (None, "", "   ", "<>/\\", 7, ["Claude"], {"name": "Claude"}):
            self.assertIsNone(who.clean_name(nothing), nothing)

    def test_nobody_said_is_an_assistant_without_a_name(self):
        self.assertEqual(who.current(), UNKNOWN)

    def test_only_a_kind_and_a_name_are_ever_kept(self):
        with who.acting(who.assistant("Claude")):
            self.assertEqual(who.current(), CLAUDE)
        self.assertEqual(who.dashboard(), DASHBOARD)
        self.assertEqual(who.shown({"kind": "assistant", "name": "Claude", "asked": "private words"}), CLAUDE)
        self.assertEqual(who.shown({"kind": "dashboard", "name": "x"}), DASHBOARD)

    def test_a_saved_value_nobody_can_read_is_shown_as_none(self):
        for bad in (None, "Claude", {}, {"kind": "robot"}, {"name": "Claude"}, []):
            self.assertIsNone(who.shown(bad), bad)
        self.assertEqual(who.shown({"kind": "assistant", "name": 5}), UNKNOWN)

    def test_the_note_to_check_is_only_for_assistants(self):
        self.assertEqual(who.review_note(CLAUDE, "2026-12-31"), {"by": CLAUDE, "at": "2026-12-31"})
        self.assertIsNone(who.review_note(DASHBOARD, "2026-12-31"))
        self.assertIsNone(who.review_note(who.schedule(), "2026-12-31"))
        self.assertIsNone(who.shown_review({"by": {"kind": "robot"}, "at": "2026-12-31"}))
        self.assertIsNone(who.shown_review({"by": CLAUDE}))

    def test_the_one_who_is_already_known_stays(self):
        with who.acting(who.assistant("Claude")):
            with who.acting(who.dashboard(), unless_said=True):
                self.assertEqual(who.current(), CLAUDE)
        with who.acting(who.dashboard(), unless_said=True):
            self.assertEqual(who.current(), DASHBOARD)


class Saved(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.backend = storage.MemoryBackend()
        storage.set_backend(self.backend)
        self.addCleanup(storage.set_backend, None)
        self.enterContext(patch("work_auth.require_caller", new_callable=AsyncMock))
        self.enterContext(mock.patch.object(tools, "run_audit", side_effect=lambda *a, **k: dict(AUDIT)))

    async def meta(self, slug="acme"):
        return await self.backend.get(storage.key(slug, "meta"))

    async def as_assistant(self, tool, args, name="Claude"):
        with who.acting(who.assistant(name)):
            return await runner.run_tool(tool, args)


class LinkTests(Saved):
    def test_the_link_is_built_like_the_schedule_review_link(self):
        self.assertEqual(site_address.project_home("acme"), HOME)
        self.assertTrue(HOME.startswith(site_address.SITE + "/app/#/"))

    async def test_what_next_gives_the_link_per_project_and_for_the_chosen_one(self):
        empty = await runner.run_tool("what_next", {})
        self.assertIsNone(empty["dashboard_url"])
        await runner.run_tool("save_results", {"project": "acme", "brand": BRAND})
        one = await runner.run_tool("what_next", {})
        self.assertEqual(one["dashboard_url"], HOME)
        self.assertEqual([p["dashboard_url"] for p in one["projects"]], [HOME])
        await runner.run_tool("save_results", {"project": "bravo", "brand": {"name": "Bravo", "domain": "bravo.example"}})
        several = await runner.run_tool("what_next", {})
        self.assertIsNone(several["dashboard_url"], "nobody chose a project yet")
        self.assertEqual({p["dashboard_url"] for p in several["projects"]},
                         {HOME, "https://citebase.dev/app/#/p/bravo/home"})
        agent_front.WhatNextResult(**several)

    async def test_a_saved_site_check_gives_the_link_and_one_without_a_project_does_not(self):
        saved = await runner.run_tool("audit_site", {"url": "https://acme.example", "project": "acme"})
        self.assertEqual(saved["dashboard_url"], HOME)
        loose = await runner.run_tool("audit_site", {"url": "https://acme.example"})
        self.assertIsNone(loose["dashboard_url"])
        models.AuditResult(**saved)

    async def test_a_save_gives_the_link_and_a_check_only_does_not(self):
        out = await runner.run_tool("save_results", {"project": "acme", "brand": BRAND})
        self.assertEqual(out["dashboard_url"], HOME)
        models.SaveResult(**out)
        tried = await runner.run_tool("save_results", {"project": "other", "panel": PANEL, "check_only": True})
        self.assertIsNone(tried.get("dashboard_url"))

    async def test_history_gives_the_link_for_the_project_and_for_each_listed_one(self):
        await runner.run_tool("save_results", {"project": "acme", "brand": BRAND})
        self.assertEqual((await runner.run_tool("get_history", {"project": "acme"}))["dashboard_url"], HOME)
        listed = await runner.run_tool("get_history", {})
        self.assertIsNone(listed["dashboard_url"])
        self.assertEqual(listed["projects"][0]["dashboard_url"], HOME)
        self.assertEqual(models.HistoryResult(**listed).projects[0].dashboard_url, HOME)


class WhoDidItTests(Saved):
    async def test_a_project_an_assistant_saves_names_the_assistant(self):
        await self.as_assistant("save_results", {"project": "acme", "brand": BRAND})
        self.assertEqual((await self.meta())["by"], CLAUDE)
        shown = await runner.run_tool("get_history", {"project": "acme"})
        self.assertEqual(shown["by"], CLAUDE)
        self.assertEqual((await runner.run_tool("get_history", {}))["projects"][0]["by"], CLAUDE)
        self.assertEqual((await runner.run_tool("what_next", {}))["projects"][0]["by"], CLAUDE)

    async def test_a_project_saved_through_the_dashboard_path_says_dashboard(self):
        await runner.run_tool("save_results", {"project": "acme", "brand": BRAND})
        self.assertEqual((await self.meta())["by"], DASHBOARD)
        self.assertEqual((await runner.run_tool("get_history", {"project": "acme"}))["by"], DASHBOARD)

    async def test_an_assistant_without_a_name_is_kept_as_unknown(self):
        await self.as_assistant("save_results", {"project": "acme", "brand": BRAND}, name=None)
        self.assertEqual((await self.meta())["by"], UNKNOWN)

    async def test_each_ai_check_keeps_who_saved_it_first(self):
        await runner.run_tool("save_results", {"project": "acme", "brand": BRAND, "panel": PANEL, "runs": rows("baseline")})
        await self.as_assistant("save_results", {"project": "acme", "runs": rows("2026-12")})
        await self.as_assistant("save_results", {"project": "acme", "runs": rows("baseline"), "append": True})
        checks = {s["snapshot"]: s["by"] for s in (await runner.run_tool("get_history", {"project": "acme"}))["snapshots"]}
        self.assertEqual(checks, {"baseline": DASHBOARD, "2026-12": CLAUDE})
        await self.as_assistant("save_results", {"project": "acme", "runs": rows("baseline"), "replace": True})
        checks = {s["snapshot"]: s["by"] for s in (await runner.run_tool("get_history", {"project": "acme"}))["snapshots"]}
        self.assertEqual(checks["baseline"], CLAUDE, "a check that was replaced is the work of whoever replaced it")

    async def test_each_site_check_keeps_who_ran_it(self):
        await self.as_assistant("audit_site", {"url": "https://acme.example", "project": "acme"})
        shown = await runner.run_tool("get_history", {"project": "acme"})
        self.assertEqual([a["by"] for a in shown["audits"]], [CLAUDE])
        self.assertEqual(shown["latest_audit"]["by"], CLAUDE)
        self.assertEqual(shown["by"], CLAUDE, "the site check started the project")
        await runner.run_tool("audit_site", {"project": "acme"})
        again = await runner.run_tool("get_history", {"project": "acme"})
        self.assertEqual([a["by"] for a in again["audits"]], [DASHBOARD], "the same day's check was done again")
        self.assertEqual(again["by"], CLAUDE, "who started the project does not change")

    async def test_logged_changes_and_saved_files_keep_who_sent_them(self):
        await runner.run_tool("save_results", {"project": "acme", "brand": BRAND})
        await self.as_assistant("save_results", {"project": "acme", "experiments": [{"action": "Added a pricing page"}],
                                                 "ranks": [{"keyword": "acme", "position": 3, "engine": "google"}]})
        shown = await runner.run_tool("get_history", {"project": "acme"})
        self.assertEqual(shown["experiments"][0]["by"], CLAUDE)
        saved = await self.backend.get(storage.key("acme", "signal", "ranks", history.today()))
        self.assertEqual(saved["by"], CLAUDE)
        measured = tools.normalise_experiments(shown["experiments"])
        self.assertNotIn("by", measured[0], "the sums read the columns they know")

    async def test_nothing_about_what_was_asked_is_kept(self):
        await self.as_assistant("save_results", {"project": "acme", "brand": BRAND, "panel": PANEL, "runs": rows("baseline")})
        await self.as_assistant("audit_site", {"url": "https://acme.example", "project": "acme"})
        meta = await self.meta()
        audit = await self.backend.get(storage.key("acme", "audit", history.today()))
        for kept in (meta["by"], meta["snapshot_by"]["baseline"], meta["review"]["by"], audit["by"]):
            self.assertEqual(set(kept), {"kind", "name"})
        self.assertEqual(set(meta["review"]), {"by", "at"})

    async def test_an_automatic_check_is_neither_an_assistant_nor_the_dashboard(self):
        await runner.run_tool("save_results", {"project": "acme", "brand": BRAND})
        with who.acting(who.schedule()):
            await runner.run_tool("audit_site", {"project": "acme"})
        shown = await runner.run_tool("get_history", {"project": "acme"})
        self.assertEqual(shown["audits"][0]["by"], {"kind": "schedule"})
        self.assertIsNone(shown["review"])


class OlderProjectTests(Saved):
    async def asyncSetUp(self):
        await super().asyncSetUp()
        await runner.run_tool("save_results", {"project": "acme", "brand": BRAND, "panel": PANEL, "runs": rows("baseline")})
        await runner.run_tool("audit_site", {"project": "acme"})
        meta = await self.meta()
        await self.backend.set(storage.key("acme", "meta"), {k: v for k, v in meta.items() if k not in ("by", "snapshot_by", "review")})
        key = storage.key("acme", "audit", history.today())
        await self.backend.set(key, {k: v for k, v in (await self.backend.get(key)).items() if k != "by"})

    async def test_a_project_from_before_answers_as_before_with_the_new_fields_empty(self):
        shown = await runner.run_tool("get_history", {"project": "acme"})
        self.assertIsNone(shown["by"])
        self.assertIsNone(shown["review"])
        self.assertEqual([s["by"] for s in shown["snapshots"]], [None])
        self.assertEqual([a["by"] for a in shown["audits"]], [None])
        self.assertIsNone(shown["latest_audit"]["by"])
        row = (await runner.run_tool("get_history", {}))["projects"][0]
        self.assertEqual((row["by"], row["review"]), (None, None))
        models.HistoryResult(**shown)

    async def test_adding_to_an_old_check_does_not_name_somebody_for_it(self):
        await self.as_assistant("save_results", {"project": "acme", "runs": rows("baseline"), "append": True})
        shown = await runner.run_tool("get_history", {"project": "acme"})
        self.assertEqual([s["by"] for s in shown["snapshots"]], [None])
        self.assertIsNone(shown["by"])

    async def test_marks_nobody_can_read_do_not_close_the_project(self):
        meta = await self.meta()
        await self.backend.set(storage.key("acme", "meta"), {**meta, "by": "Claude", "review": ["x"], "snapshot_by": 4})
        shown = await runner.run_tool("get_history", {"project": "acme"})
        self.assertEqual((shown["by"], shown["review"], shown["snapshots"][0]["by"]), (None, None, None))
        self.assertNotIn("unreadable", shown)
        await self.as_assistant("save_results", {"project": "acme", "runs": rows("2026-12")})
        self.assertEqual((await self.meta())["snapshot_by"], {"2026-12": CLAUDE})


class ReviewTests(Saved):
    async def review(self):
        return (await runner.run_tool("get_history", {"project": "acme"}))["review"]

    async def test_a_project_an_assistant_saved_waits_for_a_person(self):
        await self.as_assistant("save_results", {"project": "acme", "brand": BRAND})
        note = {"by": CLAUDE, "at": history.today()}
        self.assertEqual((await self.meta())["review"], note)
        self.assertEqual(await self.review(), note)
        self.assertEqual((await runner.run_tool("get_history", {}))["projects"][0]["review"], note)
        chosen = await runner.run_tool("what_next", {})
        self.assertEqual(chosen["projects"][0]["review"], note)
        self.assertEqual(chosen["state"]["review"], note)

    async def test_a_site_check_that_starts_a_project_asks_for_it_too(self):
        await self.as_assistant("audit_site", {"url": "https://acme.example", "project": "acme"})
        self.assertEqual(await self.review(), {"by": CLAUDE, "at": history.today()})

    async def test_saving_from_the_dashboard_never_sets_it(self):
        await runner.run_tool("save_results", {"project": "acme", "brand": BRAND, "panel": PANEL, "runs": rows("baseline")})
        await runner.run_tool("audit_site", {"project": "acme"})
        await runner.run_tool("save_results", {"project": "acme", "settings": {"country": "gb"}})
        with patch("work_business.execute", AsyncMock(return_value={})):
            await runner.run_tool("project_work", {"project": "acme", "operation": "business_save"})
        self.assertNotIn("review", await self.meta())
        self.assertIsNone(await self.review())

    async def test_new_measurements_on_a_checked_project_do_not_ask_again(self):
        await runner.run_tool("save_results", {"project": "acme", "brand": BRAND, "panel": PANEL})
        await self.as_assistant("save_results", {"project": "acme", "runs": rows("baseline")})
        await self.as_assistant("audit_site", {"project": "acme"})
        await self.as_assistant("save_results", {"project": "acme", "todo": [{"step": "Add a sitemap", "status": "done"}]})
        self.assertIsNone(await self.review())

    async def test_an_assistant_changing_the_setup_asks_again(self):
        await runner.run_tool("save_results", {"project": "acme", "brand": BRAND})
        await self.as_assistant("save_results", {"project": "acme", "brand": {"competitors": ["Rival"]}}, name="Cursor")
        self.assertEqual(await self.review(), {"by": {"kind": "assistant", "name": "Cursor"}, "at": history.today()})

    async def test_sending_the_same_setup_again_with_new_results_does_not_ask_again(self):
        setup = {"brand": {**BRAND, "competitors": ["Rival"]}, "settings": {"country": "gb", "language": "en"}}
        await self.as_assistant("save_results", {"project": "acme", **setup, "panel": PANEL})
        await runner.run_tool("project_work", {"project": "acme", "operation": "review_done"})
        await self.as_assistant("save_results", {"project": "acme", **setup, "panel": PANEL, "runs": rows("baseline")})
        await self.as_assistant("save_results", {"project": "acme", "brand": {"name": "Acme"}, "runs": rows("2026-12")})
        await self.as_assistant("save_results", {"project": "acme", "settings": {"country": "gb"}})
        self.assertIsNone(await self.review(), "nothing about the project changed")
        await self.as_assistant("save_results", {"project": "acme", "settings": {"country": "us"}})
        self.assertEqual(await self.review(), {"by": CLAUDE, "at": history.today()})
        await runner.run_tool("project_work", {"project": "acme", "operation": "review_done"})
        await self.as_assistant("save_results", {"project": "acme", "brand": {"competitors": ["Rival", "Other"]}})
        self.assertEqual(await self.review(), {"by": CLAUDE, "at": history.today()})

    async def test_the_dashboard_clears_it_with_review_done(self):
        await self.as_assistant("save_results", {"project": "acme", "brand": BRAND})
        out = await runner.run_tool("project_setup", {"project": "acme", "operation": "review_done"})
        self.assertEqual(out["result"], {"project": "acme", "review": None, "cleared": {"by": CLAUDE, "at": history.today()}})
        self.assertNotIn("review", await self.meta())
        self.assertIsNone(await self.review())
        self.assertEqual((await self.meta())["by"], CLAUDE, "who made the project stays")
        again = await runner.run_tool("project_work", {"project": "acme", "operation": "review_done"})
        self.assertIsNone(again["result"]["cleared"])

    async def test_an_assistant_cannot_say_a_person_checked(self):
        await self.as_assistant("save_results", {"project": "acme", "brand": BRAND})
        with self.assertRaisesRegex(ValueError, "dashboard"):
            await self.as_assistant("project_setup", {"project": "acme", "operation": "review_done"})
        self.assertIsNotNone(await self.review())

    async def test_review_done_takes_no_fields_and_needs_a_project(self):
        await runner.run_tool("save_results", {"project": "acme", "brand": BRAND})
        with self.assertRaises(ValueError):
            await runner.run_tool("project_work", {"project": "acme", "operation": "review_done", "data": {"x": 1}})
        with self.assertRaises(ValueError):
            await runner.run_tool("project_work", {"project": "nobody", "operation": "review_done"})

    async def test_setup_operations_by_an_assistant_ask_for_a_check(self):
        await runner.run_tool("save_results", {"project": "acme", "brand": BRAND, "panel": PANEL})
        for operation, module in (("business_save", "work_business"), ("onboarding_save", "work_onboarding"),
                                  ("questions_update", "work_onboarding")):
            with patch(f"{module}.execute", AsyncMock(return_value={})), who.acting(who.assistant("Claude")):
                await project_work.execute("acme", operation, {})
            self.assertEqual(await self.review(), {"by": CLAUDE, "at": history.today()}, operation)
            await runner.run_tool("project_work", {"project": "acme", "operation": "review_done"})
            self.assertIsNone(await self.review())

    async def test_a_setup_operation_that_failed_asks_for_nothing(self):
        await runner.run_tool("save_results", {"project": "acme", "brand": BRAND})
        with patch("work_business.execute", AsyncMock(side_effect=ValueError("Send the business."))), \
                who.acting(who.assistant("Claude")), self.assertRaises(ValueError):
            await project_work.execute("acme", "business_save", {})
        self.assertIsNone(await self.review())

    async def test_a_note_that_cannot_be_written_does_not_undo_the_change(self):
        await runner.run_tool("save_results", {"project": "acme", "brand": BRAND})
        with patch("work_business.execute", AsyncMock(return_value={"saved": True})), \
                patch.object(history, "turn", side_effect=RuntimeError("storage is away")), \
                who.acting(who.assistant("Claude")), self.assertLogs("work_review", "WARNING"):
            out = await project_work.execute("acme", "business_save", {})
        self.assertEqual(out["result"], {"saved": True})

    async def test_reading_as_an_assistant_asks_for_nothing(self):
        await runner.run_tool("save_results", {"project": "acme", "brand": BRAND})
        with who.acting(who.assistant("Claude")):
            await project_work.execute("acme", "project_focus", {})
            await project_work.execute("acme", "business_get", {})
        self.assertIsNone(await self.review())

    def test_the_new_operation_is_in_one_stage_and_changes_something(self):
        self.assertIn("review_done", agent_front.STAGES["project_setup"])
        self.assertIn("review_done", get_args(project_work.Operation))
        self.assertNotIn("review_done", project_work.READ_ONLY)
        self.assertEqual(agent_front.unstaged_operations(), set())
        self.assertEqual(work_review.OPERATIONS, {"review_done"})


@unittest.skipUnless(restores.day.apify, "Apify SDK is not installed")
class BroughtBackTests(restores.Backup):
    """A project that comes back from its backup file is made here, now, by whoever loads it."""
    async def bring_back(self, by=None):
        await self.ask("save_results", restores.day.NEW)
        file = await self.download()
        await self.delete()
        if by is None:
            await self.load(file)
        else:
            with who.acting(by):
                await self.load(file)
        return await self.ask("get_history", {"project": "shop"})

    async def test_a_project_an_assistant_loads_from_a_backup_waits_for_a_person(self):
        shown = await self.bring_back(who.assistant("Claude"))
        self.assertEqual((shown["by"], shown["review"]), (CLAUDE, {"by": CLAUDE, "at": history.today()}))

    async def test_a_project_the_person_loads_in_the_dashboard_is_theirs_and_waits_for_nobody(self):
        shown = await self.bring_back()
        self.assertEqual((shown["by"], shown["review"]), (DASHBOARD, None))


class BackupTests(unittest.TestCase):
    def test_a_backup_brings_the_marks_back_and_drops_what_is_not_one(self):
        meta = {"project": "acme", "brand": {"name": "Acme"}, "snapshots": {"baseline": "2026-12-01"},
                "by": {**CLAUDE, "asked": "private"}, "snapshot_by": {"baseline": DASHBOARD, "other": "x"},
                "review": {"by": CLAUDE, "at": "2026-12-30", "more": 1}}
        with who.acting(who.dashboard()):  # the person's own load: see FileMarksTests for an assistant's
            back = backup_records.main_record(meta)
        self.assertEqual(back["by"], CLAUDE)
        self.assertEqual(back["snapshot_by"], {"baseline": DASHBOARD})
        self.assertEqual(back["review"], {"by": CLAUDE, "at": "2026-12-30"})
        plain = backup_records.main_record({"project": "acme", "brand": {}, "by": "me", "review": 3})
        self.assertNotIn("by", plain)
        self.assertNotIn("review", plain)

    def test_a_site_check_and_a_logged_change_keep_who_did_them(self):
        with who.acting(who.dashboard()):
            check = backup_records.site_check({**AUDIT, "by": DASHBOARD}, (None, "2026-12-30"), None)
        self.assertEqual(check["by"], DASHBOARD)
        self.assertNotIn("by", backup_records.site_check(dict(AUDIT), (None, "2026-12-30"), None))
        self.assertEqual(backup_records.CHANGE({"action": "x", "date": "2026-12-30", "by": CLAUDE})["by"], CLAUDE)

    def test_a_logged_change_read_back_keeps_its_mark(self):
        good, bad = saved_records.changes([{"action": "x", "by": CLAUDE}, {"action": "y", "by": CLAUDE, "notes": ["z"]}])
        self.assertEqual((good[0]["by"], good[1]["by"], good[1]["notes"], bad), (CLAUDE, CLAUDE, "", []))


class EntryTests(unittest.IsolatedAsyncioTestCase):
    async def test_a_run_is_an_assistant_or_an_automatic_check(self):
        import main
        with mock.patch.dict("os.environ", {"APIFY_META_ORIGIN": "SCHEDULER"}):
            self.assertEqual(main.acting_as("scheduled_check", {}), {"kind": "schedule"})
        with mock.patch.dict("os.environ", {"APIFY_META_ORIGIN": "API"}):
            self.assertEqual(main.acting_as("scheduled_check", {"client": "Claude"}), CLAUDE, "the tool's name is not enough")
        self.assertEqual(main.acting_as("save_results", {"client": "Claude"}), CLAUDE)
        self.assertEqual(main.acting_as("save_results", {}), UNKNOWN)
        self.assertEqual(main.acting_as("save_results", {"client": {"name": "x"}}), UNKNOWN)

    def test_only_a_call_that_shows_it_is_the_dashboard_counts_as_the_dashboard(self):
        call = {"tool": "save_results", "arguments": {}}
        self.assertEqual(who.on_run_route(call, {}), UNKNOWN, "a script that says nothing is not the dashboard")
        self.assertEqual(who.on_run_route(call, {"x-citebase-client": "dashboard"}), DASHBOARD, "the website's own relay")
        self.assertEqual(who.on_run_route(call, {"origin": site_address.SITE}), DASHBOARD, "the page itself")
        for earlier in site_address.EARLIER_SITES:
            self.assertEqual(who.on_run_route(call, {"origin": earlier}), DASHBOARD)
        self.assertEqual(who.on_run_route(call, {"origin": "https://elsewhere.example"}), UNKNOWN)
        self.assertEqual(who.on_run_route(call, {"x-citebase-client": "Claude"}), UNKNOWN)
        named = {**call, "client": "Claude"}
        self.assertEqual(who.on_run_route(named, {"x-citebase-client": "dashboard", "origin": site_address.SITE}), CLAUDE)
        self.assertEqual(who.on_run_route({**call, "client": None}, {"origin": site_address.SITE}), UNKNOWN)

    def test_nobody_is_called_dashboard_or_schedule_by_name(self):
        for taken in ("dashboard", "Dashboard", " schedule ", "ASSISTANT"):
            self.assertIsNone(who.clean_name(taken), taken)
        self.assertEqual(who.clean_name("Dashboard Pro"), "Dashboard Pro")

    async def test_a_private_request_may_name_its_client(self):
        actor = mock.MagicMock()
        actor.is_at_home.return_value = False  # so the check stops right after it has read the fields
        known = {"tool": "save_results", "private_request": {"project": "acme"}, "client": "Claude"}
        with self.assertRaises(ValueError) as refused:
            await managed_project.verified_run(actor, known)
        self.assertEqual(str(refused.exception), managed_project.ACCOUNT_HELP, "client is a field it knows")
        with self.assertRaises(ValueError) as refused:
            await managed_project.verified_run(actor, {**known, "customer": "Claude"})
        self.assertEqual(str(refused.exception), managed_project.INPUT_HELP)

    async def test_the_run_keeps_the_name_while_the_tool_works(self):
        import main
        seen = []

        async def tool(name, args):
            seen.append(who.current())
            return {}
        actor = mock.MagicMock()
        actor.get_input = AsyncMock(return_value={"tool": "get_playbook", "arguments": {}, "client": "Claude"})
        for name in ("set_status_message", "push_data", "set_value", "fail"):
            setattr(actor, name, AsyncMock())
        with mock.patch.object(main, "Actor", actor), mock.patch.object(main.runner, "run_tool", tool), \
                mock.patch.dict("os.environ", {"APIFY_IS_AT_HOME": ""}):
            await main.run_once()
        self.assertEqual(seen, [CLAUDE])
        self.assertEqual(who.current(), UNKNOWN, "the name does not outlive the run")

    def test_a_client_that_said_nothing_has_no_name(self):
        nobody = mock.MagicMock()
        nobody.session.client_params = None
        self.assertIsNone(who.client_name(nobody))
        self.assertIsNone(who.client_name(None))

        class Outside:
            @property
            def session(self):
                raise ValueError("Context is not available outside of a request")
        self.assertIsNone(who.client_name(Outside()))


    def test_the_first_word_of_the_user_agent_is_the_name_when_nothing_better_was_said(self):
        for sent, name in (("claude-ai/1.0", "claude-ai"), ("Cursor/1.2 (darwin)", "Cursor"), ("node", "node"),
                           ("  ChatGPT-User 2  ", "ChatGPT-User"), ("", None), (None, None), ("/1.0", None)):
            self.assertEqual(who.product(sent), name, sent)


class RunOriginTests(Saved):
    """Any run can name the tool scheduled_check. Only Apify's own schedule makes it an automatic check."""

    async def run_once(self, sent, origin):
        import main
        actor = mock.MagicMock()
        actor.get_input = AsyncMock(return_value=sent)
        for name in ("set_status_message", "push_data", "set_value", "fail"):
            setattr(actor, name, AsyncMock())
        with mock.patch.object(main, "Actor", actor), \
                mock.patch.dict("os.environ", {"APIFY_IS_AT_HOME": "", "APIFY_META_ORIGIN": origin}):
            await main.run_once()
        return (await self.meta("new-name"), await self.backend.get(storage.key("new-name", "audit", history.today())))

    async def test_a_run_that_only_names_the_automatic_check_is_saved_as_an_assistants_work(self):
        # Arrange: a run started over the API, for a project nobody made and no schedule anybody confirmed
        sent = {"tool": "scheduled_check", "arguments": {"project": "new-name", "url": "https://acme.example"},
                "client": "Claude"}

        # Act
        meta, check = await self.run_once(sent, "API")

        # Assert
        self.assertEqual((meta["by"], check["by"]), (CLAUDE, CLAUDE))
        self.assertEqual(meta["review"], {"by": CLAUDE, "at": history.today()}, "a person is asked to check it")

    async def test_a_check_that_apifys_schedule_started_is_still_an_automatic_check(self):
        # Arrange: the input a person pastes into Apify Console from schedule_checks
        sent = {"tool": "scheduled_check", "arguments": {"project": "new-name", "url": "https://acme.example"}}

        # Act
        meta, check = await self.run_once(sent, "SCHEDULER")

        # Assert
        self.assertEqual((meta["by"], check["by"]), ({"kind": "schedule"}, {"kind": "schedule"}))
        self.assertNotIn("review", meta)


CURSOR = {"kind": "assistant", "name": "Cursor"}
AUTOMATIC = {"kind": "schedule"}


class FileMarksTests(Saved):
    """A backup file says who did what. Only the dashboard's own load can say the dashboard or an automatic check did it."""
    ABOUT = {"project": "acme", "brand": {"name": "Acme", "domain": "acme.example"}, "created": "2026-12-01",
             "snapshots": {"baseline": "2026-12-01"}, "by": DASHBOARD, "snapshot_by": {"baseline": DASHBOARD}}
    RECORDS = {
        "panel": PANEL,
        "runs.baseline": [{"snapshot": "baseline", "prompt_id": q["prompt_id"], "platform": "chatgpt", "repeat": 1,
                           "date": "2026-12-01", "mentioned": 0, "recommended": 0, "cited": 0} for q in PANEL],
        "audit.2026-12-10": {**AUDIT, "by": DASHBOARD}, "audit.2026-12-11": {**AUDIT, "by": AUTOMATIC},
        "audit.2026-12-12": {**AUDIT, "by": CURSOR},
        "experiments": [{"action": "Added a pricing page", "date": "2026-12-05", "by": DASHBOARD},
                        {"action": "Rewrote the home page", "date": "2026-12-06", "by": AUTOMATIC},
                        {"action": "Added answers to common questions", "date": "2026-12-07", "by": CURSOR}],
        "signal.ranks.2026-12-09": {"rows": [], "keywords": 0, "top_3": 0, "top_10": 0, "not_found": 0, "by": DASHBOARD}}

    async def load(self, by):
        with who.acting(by):
            for step in ({"step": "begin", "parts": 1, "name": "Acme", "about": self.ABOUT},
                         {"step": "part", "number": 1, "records": self.RECORDS}, {"step": "finish"}):
                done = (await project_work.execute("acme", "project_restore", {**step, "id": "a" * 32}))["result"]
        return done

    async def marks(self):
        shown = await runner.run_tool("get_history", {"project": "acme"})
        ranks = await self.backend.get(storage.key("acme", "signal", "ranks", "2026-12-09"))
        return {"checks": [s["by"] for s in shown["snapshots"]], "site checks": [a["by"] for a in shown["audits"]],
                "changes": [e.get("by") for e in shown["experiments"]], "ranks": ranks.get("by")}

    async def test_a_file_an_assistant_loads_cannot_say_the_dashboard_or_an_automatic_check_did_it(self):
        # Arrange: every record of the file names the dashboard or an automatic check, and one of each kind names Cursor
        loader = who.assistant("Claude")

        # Act
        done = await self.load(loader)

        # Assert: nothing is lost but the marks nobody can vouch for, and the project still waits for a person
        self.assertEqual(done["left_out"], {})
        self.assertEqual(await self.marks(), {"checks": [None], "site checks": [None, None, CURSOR],
                                              "changes": [None, None, CURSOR], "ranks": None})
        meta = await self.meta()
        self.assertEqual((meta["by"], meta["review"]), (CLAUDE, {"by": CLAUDE, "at": history.today()}))

    async def test_a_file_the_person_loads_in_the_dashboard_keeps_every_mark(self):
        # Arrange
        loader = who.dashboard()

        # Act
        done = await self.load(loader)

        # Assert
        self.assertEqual(done["left_out"], {})
        self.assertEqual(await self.marks(), {"checks": [DASHBOARD], "site checks": [DASHBOARD, AUTOMATIC, CURSOR],
                                              "changes": [DASHBOARD, AUTOMATIC, CURSOR], "ranks": DASHBOARD})
        self.assertEqual(((await self.meta())["by"], (await self.meta()).get("review")), (DASHBOARD, None))


class _Open:
    async def __aenter__(self):
        return None

    async def __aexit__(self, *exc):
        return False


class Wire:
    """The engine's real web app, spoken to as the web server does it. No port is opened."""
    def __init__(self, app):
        self.app, self.inbox = app, asyncio.Queue()
        self.up, self.down = asyncio.Event(), asyncio.Event()

    async def __aenter__(self):
        async def said(message):
            {"lifespan.startup.complete": self.up, "lifespan.shutdown.complete": self.down}[message["type"]].set()
        self.life = asyncio.create_task(self.app({"type": "lifespan", "asgi": {"version": "3.0"}, "state": {}}, self.inbox.get, said))
        await self.inbox.put({"type": "lifespan.startup"})
        await self.up.wait()
        return self

    async def __aexit__(self, *exc):
        await self.inbox.put({"type": "lifespan.shutdown"})
        await self.down.wait()
        await self.life

    async def post(self, path, body, **headers):
        raw = json.dumps(body).encode()
        head = {"content-type": "application/json", "accept": "application/json, text/event-stream",
                "content-length": str(len(raw)), **{name.replace("_", "-"): value for name, value in headers.items()}}
        scope = {"type": "http", "asgi": {"version": "3.0"}, "http_version": "1.1", "method": "POST", "scheme": "https",
                 "path": path, "raw_path": path.encode(), "query_string": b"", "root_path": "", "state": {},
                 "headers": [(name.encode(), value.encode()) for name, value in head.items()],
                 "server": ("engine.test", 443), "client": ("127.0.0.1", 1)}
        coming, over, got = [{"type": "http.request", "body": raw, "more_body": False}], asyncio.Event(), {"body": b""}

        async def receive():
            if coming:
                return coming.pop()
            await over.wait()
            return {"type": "http.disconnect"}

        async def send(message):
            if message["type"] == "http.response.start":
                got["status"] = int(message["status"])
            elif message["type"] == "http.response.body":
                got["body"] += message.get("body", b"")
                if not message.get("more_body"):
                    over.set()
        await self.app(scope, receive, send)
        return got["status"], json.loads(got["body"])


@unittest.skipUnless(HAVE_MCP, "mcp is not installed")
class OverTheWire(Saved):
    """Requests through the real app: its routes, its middleware and the MCP library, as an assistant sends them."""
    async def asyncSetUp(self):
        await super().asyncSetUp()
        import server
        self.seen = []

        async def what_next(project=None):
            self.seen.append(who.current())
            return {"projects": [], "project": None, "state": None, "rules": [], "playbook": "start", "dashboard_url": None,
                    "next_action": {"say": "s", "tool": "audit_site", "arguments": {}, "cost": "no_fee", "why": "w"}}
        self.enterContext(mock.patch.object(server.front, "what_next", what_next))
        self.enterContext(mock.patch.object(server.runner.agent_front, "what_next", what_next))
        self.enterContext(mock.patch.object(server.work_auth, "legacy_scope", lambda *a, **k: _Open()))
        self.enterContext(self.assertLogs("citebase", "INFO"))  # one line per call; kept off the test output
        self.wire = await self.enterAsyncContext(Wire(server.build_app()))

    async def call(self, meta=None, **headers):
        params = {"name": "what_next", "arguments": {}, **({"_meta": meta} if meta else {})}
        status, reply = await self.wire.post("/mcp", {"jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": params}, **headers)
        self.assertEqual((status, reply.get("error")), (200, None))
        self.assertFalse(reply["result"].get("isError"), reply["result"])
        return self.seen[-1]

    async def test_a_client_of_today_says_its_name_once_and_later_calls_carry_only_the_user_agent(self):
        hello = {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {
            "protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "claude-ai", "version": "1"}}}
        status, reply = await self.wire.post("/mcp", hello, user_agent="Claude-User/1.0")
        self.assertEqual((status, reply["result"]["serverInfo"]["name"]), (200, "citebase"))
        said = await self.call(mcp_protocol_version="2025-06-18", user_agent="Claude-User/1.0 (+https://example.com)")
        self.assertEqual(said, {"kind": "assistant", "name": "Claude-User"})

    async def test_a_client_that_names_itself_with_the_call_is_called_that(self):
        meta = {"io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientCapabilities": {},
                "io.modelcontextprotocol/clientInfo": {"name": "claude-ai <b>", "version": "1"}}
        said = await self.call(meta, mcp_protocol_version="2026-07-28", mcp_method="tools/call", mcp_name="what_next",
                               user_agent="node")
        self.assertEqual(said, {"kind": "assistant", "name": "claude-ai b"}, "what it said wins over the user agent")

    async def test_a_client_that_says_nothing_has_no_name(self):
        self.assertEqual(await self.call(mcp_protocol_version="2025-06-18"), UNKNOWN)
        self.assertEqual(await self.call(mcp_protocol_version="2025-06-18", user_agent="<>/1.0"), UNKNOWN)

    async def run_tool(self, tool, arguments, client=None, **headers):
        body = {"tool": tool, "arguments": arguments, **({"client": client} if client else {})}
        return await self.wire.post("/run", body, **headers)

    async def test_a_run_call_is_the_dashboard_only_when_it_shows_it(self):
        for headers, client, who_it_is in (({}, None, UNKNOWN), ({"x_citebase_client": "dashboard"}, None, DASHBOARD),
                                           ({"origin": site_address.SITE}, None, DASHBOARD),
                                           ({"origin": "https://elsewhere.example"}, None, UNKNOWN),
                                           ({"x_citebase_client": "dashboard"}, "Claude", CLAUDE)):
            status, reply = await self.run_tool("what_next", {}, client, **headers)
            self.assertEqual((status, reply["ok"], self.seen[-1]), (200, True, who_it_is), headers)

    async def test_what_a_script_saves_through_run_waits_for_a_person(self):
        status, reply = await self.run_tool("save_results", {"project": "acme", "brand": BRAND})
        self.assertEqual((status, reply["result"]["dashboard_url"]), (200, HOME))
        meta = await self.meta()
        self.assertEqual((meta["by"], meta["review"]), (UNKNOWN, {"by": UNKNOWN, "at": history.today()}))

    async def test_review_done_is_refused_to_everybody_but_the_dashboard(self):
        await self.run_tool("save_results", {"project": "acme", "brand": BRAND}, "Claude")
        done = {"project": "acme", "operation": "review_done"}
        for client, headers in ((None, {}), ("Claude", {}), ("Claude", {"x_citebase_client": "dashboard"}),
                                (None, {"origin": "https://elsewhere.example"})):
            for tool in ("project_setup", "project_work"):
                status, reply = await self.run_tool(tool, done, client, **headers)
                self.assertEqual((status, reply["ok"]), (400, False), (client, headers, tool))
                self.assertIn(HOME, reply["error"])
        self.assertEqual((await self.meta())["review"], {"by": CLAUDE, "at": history.today()})
        status, reply = await self.run_tool("project_setup", done, x_citebase_client="dashboard")
        self.assertEqual((status, reply["result"]["result"]["cleared"]), (200, {"by": CLAUDE, "at": history.today()}))
        self.assertNotIn("review", await self.meta())


class WordsTests(unittest.TestCase):
    def test_the_models_describe_the_new_fields(self):
        for model, names in ((models.AuditResult, ("dashboard_url",)), (models.SaveResult, ("dashboard_url",)),
                             (models.ProjectSummary, ("dashboard_url", "by", "review")),
                             (models.HistoryResult, ("dashboard_url", "by", "review")),
                             (agent_front.WhatNextResult, ("dashboard_url",))):
            for name in names:
                field = model.model_fields[name]
                self.assertTrue(field.description, f"{model.__name__}.{name}")
                self.assertIsNone(field.default, f"{model.__name__}.{name} is empty for older answers")

    def test_only_the_engine_itself_asks_for_the_client_name(self):
        """A plugin's own files are read beside an older engine too, and that one refuses a field it does not know."""
        mine = [ROOT / "README.md", ROOT / "AGENTS.md", ROOT / "llms.txt", ROOT / "site" / "llms.txt",
                *(ROOT / "skills").rglob("*.md"), *(ROOT / "references").rglob("*.md"),
                *(ROOT / "agents").rglob("*.md"), *(ROOT / "hooks").rglob("*.*")]
        self.assertGreater(len(mine), 20)
        for page in mine:
            if page.is_file():
                self.assertNotRegex(page.read_text(errors="replace"), r"""[`"']client[`"']""", page.relative_to(ROOT))
        self.assertTrue(any('"client"' in rule for rule in agent_front.RULES), "what_next answers with the engine's own rules")
        self.assertIn('"client"', tools.CALL_ROUTES)
        self.assertIn(tools.CALL_ROUTES, tools.WEB_NOTE)
        served = tools.get_playbook("start")["text"]
        self.assertTrue(served.startswith(tools.WEB_NOTE), "the engine puts its own words before a playbook")
        self.assertNotIn('"client"', served[len(tools.WEB_NOTE):])

    def test_the_setup_tool_names_the_new_operation(self):
        text = (ROOT / "connector" / "server.py").read_text()
        self.assertIn("review_done", text)
        self.assertIn("review_done", (ROOT / "references" / "tools-and-apis.md").read_text())


if __name__ == "__main__":
    unittest.main()
