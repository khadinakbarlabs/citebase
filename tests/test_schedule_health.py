"""Automatic checks tell the truth: every row of schedule_list says whether the checks really run, and why not.

Until 0.5.22 a schedule that had stopped, hung, or was deleted or edited in Apify still showed a green "On", or left the
person without a way back. Each state is checked here, and so is the way out of it."""

import datetime as dt
import json
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace as NS
from unittest.mock import AsyncMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "connector"))
import runner
import schedule_health
import storage
import work_alerts
import work_schedules as ws

UTC = dt.timezone.utc


class Apify:
    """The scheduler of a made-up account: made, changed, deleted, or not answering."""

    def __init__(self):
        self.items, self.down, self.made, self.sent = {}, False, 0, []

    def schedules(self):
        async def create(**fields):
            self.made += 1
            item = NS(id=f"sched{self.made:03d}", user_id="owner", **fields)
            self.items[item.id] = item
            return item

        async def iterate():
            for item in list(self.items.values()):
                yield item
        return NS(create=create, iterate=iterate)

    def schedule(self, ident):
        async def get():
            if self.down:
                raise TimeoutError("no answer")
            return self.items.get(ident)

        async def update(**fields):
            self.sent.append(fields)
            vars(self.items[ident]).update(fields)
            return self.items[ident]
        return NS(get=get, update=update)


class HealthCase(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.be = storage.MemoryBackend()
        storage.set_backend(self.be)
        self.addCleanup(storage.set_backend, None)
        await runner.run_tool("save_results", {"project": "acme", "brand": {"name": "Acme", "domain": "example.com"}})
        self.apify = Apify()
        account = patch.object(ws, "_account", AsyncMock(return_value=(self.apify, "owner", "actorId")))
        account.start()
        self.addCleanup(account.stop)

    async def call(self, operation, **data):
        return await ws.execute("acme", operation, data)

    async def turn_on(self, days_ago=0, **options):
        plan = await self.call("schedule_preview", **{"frequency": "daily", "monthly_allowance": 90, **options})
        self.row = await self.call("schedule_apply", plan_id=plan["plan_id"], confirmed=True)
        self.item = self.apify.items[self.row["schedule_id"]]
        if days_ago:
            await self.confirmed(days_ago)
        return self.row

    async def confirmed(self, days_ago):
        key = storage.key("acme", "schedule")
        at = (dt.datetime.now(UTC) - dt.timedelta(days=days_ago)).isoformat()
        await self.be.set(key, {**await self.be.get(key), "confirmed_at": at})

    def planned(self, back=1):
        """The `back`th planned time before now that has had its hour of grace."""
        after, times = dt.datetime.now(UTC) - dt.timedelta(days=70), []
        while (after := ws.next_occurrence(self.row, after)) and after <= dt.datetime.now(UTC) - schedule_health.MARGIN:
            times.append(after)
        return times[-back]

    async def ran(self, when, status="completed", **more):
        await self.be.set(storage.key("acme", "schedule-events", when.strftime("%Y%m%dT%H%M%SZ") + "-x"), {
            "scheduled_at": when.isoformat(), "schedule_id": self.row["schedule_id"], "plan_id": self.row["plan_id"],
            "run_id": "run1", "status": status, "checks": 1, **more})

    async def shown(self):
        rows = (await self.call("schedule_list"))["schedules"]
        self.assertEqual(len(rows), 1)
        return rows[0]

    async def health(self):
        return (await self.shown())["health"]

    def says(self, when):
        return f"{when:%b} {when.day}"

    def assert_state(self, health, state, label, failures=0, fix=None):
        self.assertEqual((health["state"], health["label"], health["failures"], health["fix"]), (state, label, failures, fix))
        self.assertGreaterEqual(set(health), {"state", "since", "reason", "failures"})
        if state not in ("ok", "waiting", "paused"):
            self.assertTrue(health["reason"], "a problem always has its reason")


class StateTests(HealthCase):
    async def test_a_schedule_that_was_just_turned_on_waits_for_its_first_check(self):
        row = await self.turn_on()
        self.assert_state(row["health"], "waiting", "On")
        self.assert_state(await self.health(), "waiting", "On")

    async def test_a_schedule_whose_last_check_was_saved_is_on(self):
        await self.turn_on(9)
        await self.ran(self.planned())
        health = await self.health()
        self.assert_state(health, "ok", "On")
        self.assertEqual(health["since"], self.planned().isoformat())

    async def test_a_check_that_never_started_is_missed_on_its_day(self):
        await self.turn_on(9)
        await self.ran(self.planned(2))
        health = await self.health()
        self.assert_state(health, "missed", "Missed on " + self.says(self.planned()), 1, "confirm")
        self.assertEqual(health["since"], self.planned().isoformat())
        self.assertIn("did not start", health["reason"])

    async def test_five_quiet_weeks_say_since_when_and_how_many(self):
        await self.turn_on(60, frequency="weekly", weekday=2)
        await self.ran(self.planned(6))
        self.assert_state(await self.health(), "missed", "Missed 5 checks since " + self.says(self.planned(5)), 5, "confirm")

    async def test_a_schedule_that_never_ran_at_all_is_missed_too(self):
        await self.turn_on(3)
        self.assertEqual((await self.health())["state"], "missed")

    async def test_a_run_that_apify_started_but_left_no_record_says_so(self):
        await self.turn_on(9)
        await self.ran(self.planned(2))
        self.item.last_run_at = self.planned() + dt.timedelta(seconds=4)
        self.assertIn("Apify started", (await self.health())["reason"])

    async def test_a_check_that_is_only_a_little_late_is_not_missed(self):
        now = dt.datetime.now(UTC)
        soon = now - dt.timedelta(minutes=30)
        await self.turn_on(1, local_time=soon.strftime("%H:%M"))
        await self.ran((soon - dt.timedelta(days=1)).replace(second=0, microsecond=0))
        self.assertEqual((await self.health())["state"], "ok")

    async def test_a_check_that_began_and_never_ended_is_stuck(self):
        await self.turn_on(9)
        await self.ran(self.planned(2))
        await self.ran(self.planned(), "running")
        health = await self.health()
        self.assert_state(health, "stuck", "Did not finish on " + self.says(self.planned()), 1, "confirm")
        self.assertEqual(health["reason"], f"{ws.CUT_SHORT} {schedule_health.IF_AGAIN}", "why there is a button although nothing is lost")

    async def test_failures_in_a_row_are_counted_with_the_latest_reason(self):
        await self.turn_on(9)
        await self.ran(self.planned(4))
        for back, status in ((3, "failed"), (2, "blocked"), (1, "failed")):
            await self.ran(self.planned(back), status, reason=f"Reason {back}.")
        health = await self.health()
        self.assert_state(health, "failed", "Failed 3 times in a row", 3, "confirm")
        self.assertEqual((health["since"], health["reason"]), (self.planned(3).isoformat(), f"Reason 1. {schedule_health.IF_AGAIN}"))

    async def test_one_failure_names_its_day_and_a_missing_reason_is_said(self):
        await self.turn_on(9)
        await self.ran(self.planned(), "failed")
        health = await self.health()
        self.assert_state(health, "failed", "Failed on " + self.says(self.planned()), 1, "confirm")

    async def test_a_check_saved_in_part_is_on_unless_only_the_person_can_mend_it(self):
        await self.turn_on(9)
        await self.ran(self.planned(), "partial", reason="One AI tool did not answer.")
        health = await self.health()
        self.assert_state(health, "ok", "On")
        self.assertEqual(health["reason"], "One AI tool did not answer.")
        await self.ran(self.planned(), "partial", reason=ws.AI_LEFT_OUT, fix="confirm")
        health = await self.health()
        self.assert_state(health, "failed", "Partly finished on " + self.says(self.planned()), 1, "confirm")
        self.assertEqual(health["reason"], ws.AI_LEFT_OUT, "this reason names the button itself")

    async def test_an_older_plans_failure_is_not_the_new_ones(self):
        await self.turn_on(9)
        await self.ran(self.planned(), "failed", reason="Old.")
        await self.turn_on(frequency="weekly")
        self.assertEqual((await self.health())["state"], "waiting")

    async def test_paused_ended_and_used_up_are_never_missed(self):
        await self.turn_on(9)
        await self.call("schedule_pause", plan_id=self.row["plan_id"], schedule_id=self.row["schedule_id"], confirmed=True)
        self.assert_state(await self.health(), "paused", "Paused", 0, "resume")
        with patch.object(ws, "past_cutoff", return_value=True):
            self.assert_state(await self.health(), "paused", "Ended")

    async def test_after_the_last_check_it_is_ended_also_before_the_last_day(self):
        now = dt.datetime.now(UTC)
        first = now + dt.timedelta(days=2)
        await self.turn_on(frequency="weekly", weekday=first.weekday(), local_time="08:00", stop_date=(now + dt.timedelta(days=6)).date().isoformat())
        self.assert_state(await self.health(), "waiting", "On")
        with patch.object(ws, "next_occurrence", return_value=None):  # the only check has been
            for enabled in (True, False):
                self.item.is_enabled = enabled
                row = await self.shown()
                self.assert_state(row["health"], "paused", "Ended")
                self.assertEqual((row["check_status"], row["planned_next_check"]), ("ended", None))
                self.assertIn("No more checks are planned", row["health"]["reason"])

    async def test_a_month_that_is_used_up_waits_for_the_next_one(self):
        # The last minute of the day: a check of this month is still to come on any day, also the month's last.
        await self.turn_on(9, monthly_allowance=1, local_time="23:59")
        await ws.reserve(self.be, "acme", self.row["schedule_id"], self.planned(), 1, 1)
        await self.ran(self.planned(), "blocked", reason=ws.MONTH_USED)
        health = await self.health()
        self.assert_state(health, "paused", "Used up this month")
        self.assertIn("starts again on", health["reason"])

    async def test_a_monthly_check_that_did_its_one_check_is_simply_on(self):
        """One set a month is what a blank limit means, so after each good check nothing is left, and nothing is wrong."""
        now = dt.datetime.now(UTC)
        # Midnight on the 1st: this month's one check is behind us at any hour, also early on the 1st itself.
        await self.turn_on(frequency="monthly", month_day=1, monthly_allowance=1, local_time="00:00")
        await ws.reserve(self.be, "acme", self.row["schedule_id"], now, 1, 1)
        row = await self.shown()
        self.assertEqual((row["check_status"], row["health"]["state"], row["health"]["label"]), ("allowance_reached", "waiting", "On"))
        await self.ran(now.replace(second=0, microsecond=0) - dt.timedelta(hours=1), "failed", reason="It broke.")
        self.assertEqual((await self.health())["state"], "failed", "a full month never hides a failure")

    async def test_a_schedule_edited_in_apify_says_what_differs(self):
        cases = {"cron_expression": ("30 9 * * 3", "Every Wednesday at 09:30"), "timezone": ("Asia/Tokyo", "Asia/Tokyo"),
                 "is_exclusive": (False, "same time")}
        for field, (value, words) in cases.items():
            with self.subTest(field):
                await self.asyncSetUp()
                await self.turn_on()
                setattr(self.item, field, value)
                health = await self.health()
                self.assert_state(health, "changed", "Changed in Apify", 0, "restore")
                self.assertIn(words, health["reason"])

    async def test_an_edited_action_is_said_without_showing_code(self):
        await self.turn_on()
        step = self.item.actions[0]
        body = json.loads(step["runInput"]["body"])
        body["arguments"]["max_pages"] = 30
        edited = {**step, "runInput": {**step["runInput"], "body": json.dumps(body)}}
        for actions, words in (([edited], "What it checks"), ([step, {"type": "RUN_ACTOR_TASK", "actorTaskId": "t"}], "something else"),
                               ([], "no longer starts"), ([{**step, "actorId": "other"}], "no longer starts"),
                               ([{**step, "runInput": {**step["runInput"], "body": "not json"}}], "What it checks"),
                               ([{**step, "runOptions": {}}], "How each check")):
            with self.subTest(words):
                self.item.actions = actions
                health = await self.health()
                self.assertEqual(health["state"], "changed")
                self.assertIn(words, health["reason"])

    async def test_a_schedule_deleted_in_apify_keeps_its_choices_on_the_screen(self):
        await self.turn_on(local_time="09:15", max_pages=7)
        self.apify.items.clear()
        row = await self.shown()
        self.assert_state(row["health"], "gone", "Deleted in Apify", 0, "turn_on")
        self.assertEqual((row["enabled"], row["check_status"], row["planned_next_check"]), (False, "gone", None))
        self.assertEqual((row["local_time"], row["max_pages"], row["frequency"]), ("09:15", 7, "daily"))

    async def test_no_answer_from_apify_is_unknown_and_never_on_or_off(self):
        await self.turn_on()
        self.apify.down = True
        row = await self.shown()
        self.assert_state(row["health"], "unknown", "Could not check with Apify", 0, "retry")
        self.assertEqual((row["enabled"], row["check_status"], row["planned_next_check"]), (None, "unknown", None))
        self.apify.down = False
        self.assertEqual((await self.health())["state"], "waiting")

    async def test_reading_the_state_changes_nothing(self):
        await self.turn_on(9)
        for change in (lambda: None, lambda: setattr(self.item, "timezone", "Asia/Tokyo"), self.apify.items.clear):
            change()
            before = json.dumps(self.be.data, sort_keys=True, default=str)
            await self.health()
            self.assertEqual((json.dumps(self.be.data, sort_keys=True, default=str), self.apify.sent, self.apify.made), (before, [], 1))

    async def test_no_reason_speaks_of_money_or_code(self):
        words = [value for name, value in vars(schedule_health).items() if name.isupper() and isinstance(value, str)]
        self.assertTrue(words)
        for text in words:
            self.assertNotRegex(text, r"(?i)charge|cost|paid|\bfee\b|bill|credit|\$|_|cron|resource|!")


class OldRecordTests(HealthCase):
    """Schedules turned on before 0.5.22 have no note of when that was."""

    async def before(self, **remote):
        await self.turn_on()
        key = storage.key("acme", "schedule")
        await self.be.set(key, {k: (await self.be.get(key))[k] for k in ("plan_id", "schedule_id")})
        vars(self.item).update(remote)

    async def test_the_last_check_counts(self):
        await self.before()
        self.assertEqual((await self.health())["state"], "waiting", "nothing is known, so nothing is claimed")
        await self.ran(self.planned(3))
        self.assertEqual((await self.health())["failures"], 2)

    async def test_a_change_at_apify_since_the_last_check_starts_a_new_wait(self):
        now = dt.datetime.now(UTC)
        await self.before(created_at=now - dt.timedelta(days=40), modified_at=now)
        await self.ran(self.planned(20))
        self.assertEqual((await self.health())["state"], "ok", "it may have been paused in between")

    async def test_switched_off_and_on_again_in_apify_starts_a_new_wait(self):
        await self.turn_on(9)
        self.assertEqual((await self.health())["state"], "missed")
        self.item.modified_at = dt.datetime.now(UTC)
        self.assertEqual((await self.health())["state"], "waiting")

    async def test_a_schedule_that_never_ran_counts_from_the_day_it_was_made(self):
        now = dt.datetime.now(UTC)
        await self.before(created_at=now - dt.timedelta(days=5), modified_at=now - dt.timedelta(days=5))
        self.assertEqual((await self.health())["state"], "missed")

    async def test_pausing_and_resuming_still_work(self):
        await self.before()
        ids = {"plan_id": self.row["plan_id"], "schedule_id": self.row["schedule_id"], "confirmed": True}
        self.assertEqual((await self.call("schedule_pause", **ids))["health"]["state"], "paused")
        self.assertEqual((await self.call("schedule_resume", **ids))["health"]["state"], "waiting")


class WayBackTests(HealthCase):
    def ids(self, row=None):
        row = row or self.row
        return {"plan_id": row["plan_id"], "schedule_id": row["schedule_id"], "confirmed": True}

    async def pause_and_resume(self, row):
        self.assertFalse((await self.call("schedule_pause", **self.ids(row)))["enabled"])
        back = await self.call("schedule_resume", **self.ids(row))
        self.assertEqual((back["enabled"], back["health"]["state"]), (True, "waiting"))

    async def test_a_deleted_schedule_is_turned_on_again_after_a_yes(self):
        old = await self.turn_on(9, local_time="09:15")
        self.apify.items.clear()
        plan = await self.call("schedule_preview", frequency="daily", local_time="09:15", monthly_allowance=90)
        self.assertFalse(plan["revises_existing"], "there is nothing left to revise")
        self.assertEqual((await self.health())["state"], "gone", "a preview alone changes nothing")
        self.assertEqual(self.apify.made, 1)
        with self.assertRaises(ValueError):
            await self.call("schedule_apply", plan_id=plan["plan_id"])
        row = await self.call("schedule_apply", plan_id=plan["plan_id"], confirmed=True)
        self.assertNotEqual(row["schedule_id"], old["schedule_id"])
        self.assert_state(await self.health(), "waiting", "On")
        await self.call("schedule_apply", plan_id=plan["plan_id"], confirmed=True)
        self.assertEqual((self.apify.made, len(self.apify.items)), (2, 1), "a second press makes no second schedule")
        await self.pause_and_resume(row)
        revised = await self.call("schedule_preview", frequency="weekly")
        self.assertTrue(revised["revises_existing"])
        self.assertEqual((await self.call("schedule_apply", plan_id=revised["plan_id"], confirmed=True))["frequency"], "weekly")

    async def test_pausing_a_deleted_schedule_says_what_to_do(self):
        await self.turn_on()
        self.apify.items.clear()
        for operation in ("schedule_pause", "schedule_resume"):
            with self.subTest(operation), self.assertRaisesRegex(ValueError, "deleted in Apify.*[Tt]urn it on again"):
                await self.call(operation, **self.ids())
        with self.assertRaises(ValueError):  # the old yes is no yes for a new schedule
            await self.call("schedule_apply", plan_id=self.row["plan_id"], confirmed=True)
        self.assertEqual(self.apify.made, 1)

    async def test_citebases_plan_comes_back_after_a_yes(self):
        await self.turn_on(9)
        plan, hour = self.item.actions, self.item.cron_expression
        self.item.actions = [{**plan[0], "runInput": {"body": "{}"}}, {"type": "RUN_ACTOR_TASK", "actorTaskId": "t"}]
        self.item.cron_expression, self.item.timezone, self.item.is_exclusive = "0 1 * * *", "Asia/Tokyo", False
        with self.assertRaises(ValueError):
            await self.call("schedule_apply", plan_id=self.row["plan_id"])
        self.assertEqual(self.apify.sent, [])
        row = await self.call("schedule_apply", plan_id=self.row["plan_id"], confirmed=True)
        self.assert_state(row["health"], "waiting", "On")
        self.assertEqual((self.item.actions, self.item.cron_expression, self.item.timezone, self.item.is_exclusive), (plan, hour, "UTC", True))
        await self.pause_and_resume(row)

    async def test_putting_the_plan_back_never_switches_a_paused_schedule_on(self):
        await self.turn_on()
        await self.call("schedule_pause", **self.ids())
        self.item.timezone = "Asia/Tokyo"
        health = await self.health()
        self.assert_state(health, "paused", "Paused", 0, "resume")
        self.assertIn("changed in Apify", health["reason"])
        row = await self.call("schedule_apply", plan_id=self.row["plan_id"], confirmed=True)
        self.assertEqual((row["enabled"], row["health"]["state"], self.item.timezone), (False, "paused", "UTC"))

    async def test_a_changed_schedule_can_be_turned_off_and_back_on(self):
        await self.turn_on()
        self.item.cron_expression = "0 1 * * *"
        row = await self.call("schedule_pause", **self.ids())
        self.assertEqual((row["enabled"], row["health"]["state"], self.item.cron_expression), (False, "paused", "0 1 * * *"))
        back = await self.call("schedule_resume", **self.ids())
        self.assertEqual((back["enabled"], back["health"]["state"], self.item.cron_expression), (True, "waiting", "0 8 * * *"))

    async def test_a_changed_schedule_can_get_a_new_plan_that_says_what_it_replaces(self):
        await self.turn_on()
        self.item.timezone = "Asia/Tokyo"
        plan = await self.call("schedule_preview", frequency="weekly")
        self.assertIn("Asia/Tokyo", plan["changed_in_apify"])
        row = await self.call("schedule_apply", plan_id=plan["plan_id"], confirmed=True)
        self.assertEqual((row["frequency"], row["health"]["state"], self.item.timezone, self.apify.made), ("weekly", "waiting", "UTC", 1))

    async def test_apify_not_answering_changes_nothing(self):
        await self.turn_on()
        self.apify.down = True
        for operation, data in (("schedule_pause", self.ids()), ("schedule_resume", self.ids()),
                                ("schedule_apply", {"plan_id": self.row["plan_id"], "confirmed": True})):
            with self.subTest(operation), self.assertRaises(TimeoutError):
                await self.call(operation, **data)
        self.assertEqual((self.apify.sent, self.apify.made), ([], 1))
        self.assertEqual((await self.call("schedule_preview", frequency="weekly"))["frequency"], "weekly", "looking at a plan still works")

    async def test_a_missed_schedule_that_is_confirmed_again_or_resumed_starts_a_new_wait(self):
        await self.turn_on(9)
        self.assertEqual((await self.health())["state"], "missed")
        await self.pause_and_resume(self.row)
        for status in (None, "completed", "failed"):  # what the last check before the gap did, if there was one
            with self.subTest(status):
                await self.asyncSetUp()
                await self.turn_on(9)
                if status:
                    await self.ran(self.planned(4), status)
                self.assertEqual((await self.health())["state"], "missed")
                plan = await self.call("schedule_preview", frequency="daily", monthly_allowance=90)
                row = await self.call("schedule_apply", plan_id=plan["plan_id"], confirmed=True)
                self.assertEqual((row["health"]["state"], self.apify.made), ("waiting", 1))
                await self.confirmed(3)
                self.assertEqual((await self.health())["state"], "missed", "the new plan is watched just the same")


class AlertTests(HealthCase):
    async def alert(self):
        return next((a for a in (await work_alerts.alerts("acme"))["alerts"] if a["kind"].startswith("schedule_")), None)

    async def test_a_damaged_plan_takes_no_other_alert_away(self):
        await self.turn_on(9)
        with patch.object(ws, "load_plan", AsyncMock(side_effect=ValueError("This saved schedule proposal changed."))):
            self.assertIsNone(await self.alert())

    async def test_the_alert_uses_the_words_of_the_settings_page(self):
        await self.turn_on(9)
        self.assertEqual((await self.alert())["kind"], "schedule_missed")
        for back in (3, 2, 1):
            await self.ran(self.planned(back), "failed", reason="It broke.")
        alert, health = await self.alert(), await self.health()
        self.assertEqual((alert["kind"], alert["severity"]), ("schedule_failed", "high"))
        self.assertEqual(alert["title"], f"Automatic checks: {health['label']}.")
        self.assertIn(health["reason"], alert["detail"])

    async def test_no_alert_when_all_is_well_or_the_person_paused_it_in_apify(self):
        await self.turn_on(9)
        await self.ran(self.planned())
        self.assertIsNone(await self.alert())
        await self.confirmed(9)
        self.be.data = {k: v for k, v in self.be.data.items() if ".schedule-events." not in k}
        self.item.is_enabled = False
        self.assertIsNone(await self.alert(), "Settings says Paused, so no alert may say missed")

    async def test_a_deleted_schedule_is_told_once_a_check_did_not_come(self):
        await self.turn_on(9)
        self.apify.items.clear()
        alert = await self.alert()
        self.assertEqual((alert["kind"], alert["title"]), ("schedule_gone", "Automatic checks: Deleted in Apify."))

    async def test_a_healthy_schedule_costs_no_extra_question_to_apify(self):
        await self.turn_on(9)
        await self.ran(self.planned())
        with patch.object(ws, "_account", AsyncMock(side_effect=AssertionError("asked Apify"))):
            self.assertIsNone(await self.alert())

    async def test_without_a_signed_in_person_the_saved_record_still_tells(self):
        await self.turn_on(9)
        await self.ran(self.planned(), "running")
        with patch.object(ws, "_account", AsyncMock(side_effect=ValueError("Sign in."))):
            self.assertEqual((await self.alert())["kind"], "schedule_stuck")


if __name__ == "__main__":
    unittest.main()
