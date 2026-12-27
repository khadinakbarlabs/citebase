"""What the person does next to an automatic check, and what Apify does to it: an edit, a removal, a pause, a move to another
computer, no answer.

Each of these once cost money for nothing, went past the monthly limit the person had set, or left a schedule that could
never be confirmed again.
"""
import contextlib
import datetime as dt
from pathlib import Path
import sys
import unittest
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))

import test_checks_can_save as checks
import test_first_day as day

if day.apify:
    from apify_account import ENGINE, Client, CutOff
    import history
    import runner
    import work_schedules

CHATGPT = checks.CHATGPT
POSITIONS = {"track_ranks": True, "rank_terms": ["plants"]}
UNREAD = {**day.AUDIT, "status": "unreadable", "headline": "The website did not answer.", "pages_checked": 0, "health_score": None}


class GoesOn(checks.AutomaticChecks):
    async def confirmed(self, project=day.NEW, **options):
        await self.ask("save_results", project)
        _, schedule, sent = await self.confirm(**options)
        return schedule, sent

    async def add_a_rival(self):
        await self.ask("save_results", {"project": "shop", "brand": {**day.NEW["brand"], "competitors": ["Rival", "Second Rival"]}})

    async def check(self, number, schedule, **more):
        """The daily check of that day, with what Apify sends now. Returns (its message, its result)."""
        return await self.account.start(self.sent(schedule), schedule=schedule, when=self.morning(number), name=f"parent{number:02d}", **more)

    def latest(self):
        """The newest daily check that must have run by now. Its day depends on the hour: a later one that left nothing is missed."""
        return 0 if dt.datetime.now(dt.timezone.utc) - self.morning(0) >= dt.timedelta(hours=1) else -1

    async def shown(self):
        row, = (await self.work("schedule_list"))["schedules"]
        return row

    async def alerts(self):
        return [a["detail"] for a in (await self.work("alerts_list"))["alerts"] if a["kind"].startswith("schedule_")]

    def saved(self, part):
        return [k for k in self.account.named(day.HOME).records if part in k]


class TheMonth(GoesOn):
    async def test_after_an_edit_the_rest_stays_inside_the_months_limit_and_the_page_agrees(self):
        """The month's number is worked out from full sets. A rest that counts less than it can cost goes on buying."""
        many = {**day.NEW, "panel": [{"prompt_id": f"q{n}", "prompt": f"Which plant shop is number {n}?", "type": "consideration"} for n in range(20)]}
        links = {"track_backlinks": True, "backlink_rows": 100}
        for limit in ({"monthly_budget_usd": 1}, {}, {"monthly_allowance": 60}):  # in money, left blank, a number of checks
            with self.subTest(limit=limit):
                self.setUp()
                schedule, _ = await self.confirmed(many, **{**CHATGPT, "platforms": ["google-aio"]}, **links, **limit)
                most = (await self.shown())["max_month_usd"]
                await self.add_a_rival()
                started = 0
                for number in range(9):
                    said, before = (await self.shown())["check_status"], len(self.account.paid)
                    await self.check(number, schedule)
                    bought = len(self.account.paid) > before
                    self.assertEqual(said, "active" if bought else "allowance_reached", f"day {number + 1}")
                    started += bought
                self.assertGreaterEqual(started, 1)
                self.assertLessEqual(round(sum(self.account.limits), 6), most)
                last = (await self.shown())["last_occurrence"]
                self.assertEqual((last["fix"], last["reason"]), ("confirm", f"{work_schedules.MONTH_USED} {work_schedules.AI_LEFT_OUT}"),
                                 "next month the AI part would wait again, so the button stays")

    async def test_a_check_that_bought_nothing_takes_nothing_off_the_month(self):
        """With one full set a month, the button that puts it right would otherwise only work next month."""
        schedule, _ = await self.confirmed(**CHATGPT)
        await self.add_a_rival()
        await self.check(0, schedule)
        shown = await self.shown()
        self.assertEqual((shown["last_occurrence"]["fix"], shown["check_status"], shown["monthly_reserved"], self.account.paid), ("confirm", "active", 0, []))
        _, schedule, _ = await self.confirm(**CHATGPT)
        error, result = await self.check(1, schedule)
        self.assertEqual((error, result["ai_import"]["status"], self.names_paid()), (None, "imported", ["ai"]))
        shown = await self.shown()
        self.assertEqual((shown["check_status"], shown["checks_remaining"]), ("allowance_reached", 0))
        await self.add_a_rival()
        await self.ask("save_results", {"project": "shop", "brand": {**day.NEW["brand"], "name": "Shop Company"}})
        read = self.read.call_count
        await self.check(2, schedule)
        self.assertEqual(((await self.shown())["last_occurrence"]["status"], self.read.call_count), ("blocked", read), "used up is used up")


class TheConfirmedSchedule(GoesOn):
    async def works_again(self, **options):
        """One press on 'Confirm the schedule again', and the next check does everything."""
        plan, schedule, sent = await self.confirm(**CHATGPT, **options)
        self.assertEqual(((await self.shown())["plan_id"], len(self.account.schedules)), (plan, 1))
        error, result = await self.check(5, schedule)
        self.assertEqual((error, result["ai_import"]["status"]), (None, "imported"))

    async def test_a_schedule_removed_in_apify_is_gone_here_too_and_can_be_made_again(self):
        await self.confirmed(**CHATGPT)
        for options in ({}, {"monthly_allowance": 60}, {"monthly_allowance": 60}):
            with self.subTest(options=options):
                self.account.schedules.clear()  # in Apify Console, where the dashboard links to
                self.assertEqual((await self.shown())["health"]["state"], "gone")
                await self.confirm(**CHATGPT, **options)
                self.assertEqual(len(self.account.schedules), 1)
        await self.works_again(monthly_allowance=90)

    @contextlib.contextmanager
    def no_answer(self, made):
        """Apify answers the one change of the schedule with 503, or makes it and the answer is lost."""
        real = Client.schedule

        def schedule(client, ident):
            handle = real(client, ident)
            change = handle.update

            async def once(**changes):
                if made:
                    await change(**changes)
                raise checks.Says(503)
            handle.update = once
            return handle
        with mock.patch.object(Client, "schedule", schedule):
            yield

    async def test_a_change_without_an_answer_never_locks_the_schedule(self):
        async def nothing():
            pass
        for made in (False, True):
            for between in (nothing, self.add_a_rival, self.shown):
                with self.subTest(made=made, between=between.__name__):
                    self.setUp()
                    await self.confirmed(**CHATGPT, monthly_allowance=60)
                    with self.no_answer(made), self.assertRaises(checks.Says):
                        await self.confirm(**CHATGPT, monthly_allowance=70)
                    await between()
                    self.assertEqual((await self.shown())["monthly_allowance"], 70 if made else 60, "the page shows what Apify has")
                    await self.works_again(monthly_allowance=90)

    async def test_a_change_that_apify_made_counts_although_its_answer_was_lost(self):
        """The person closes the page. The next morning Apify starts the check they confirmed."""
        schedule, _ = await self.confirmed(**CHATGPT, monthly_allowance=60)
        with self.no_answer(made=True), self.assertRaises(checks.Says):
            await self.confirm(**CHATGPT, monthly_allowance=70)
        error, result = await self.check(1, schedule)
        self.assertEqual((error, result["ai_import"]["status"]), (None, "imported"))
        self.assertEqual((await self.shown())["monthly_allowance"], 70)

    async def test_a_page_that_is_open_during_a_delete_writes_nothing_back(self):
        """What the page saves by itself: a proposal, who may open its stores, and a link it puts right."""
        daily = {"frequency": "daily", "timezone": "UTC", **CHATGPT}

        async def propose():
            return "schedule_preview", daily

        async def confirm():
            return "schedule_apply", {"plan_id": (await self.work("schedule_preview", **daily))["plan_id"], "confirmed": True}

        async def look():
            await self.confirm(**CHATGPT, monthly_allowance=60)
            with self.no_answer(made=True), self.assertRaises(checks.Says):
                await self.confirm(**CHATGPT, monthly_allowance=70)
            return "schedule_list", {}
        real = history.note
        for prepare in (propose, confirm, look):
            with self.subTest(prepare.__name__):
                self.setUp()
                await self.ask("save_results", day.NEW)
                operation, data = await prepare()
                deleted = []

                async def note(*args):
                    if not deleted:
                        deleted.append(await checks.elsewhere(self.work("project_delete", confirm="shop")))
                    await real(*args)
                with mock.patch.object(history, "note", note), self.assertRaisesRegex(ValueError, history.DELETED):
                    await self.work(operation, **data)
                self.assertEqual((self.account.holding("p.shop."), self.account.schedules), ([], {}))

    async def test_a_schedule_changed_by_hand_says_the_way_out(self):
        schedule, _ = await self.confirmed(**CHATGPT)
        schedule.cron_expression = "0 9 * * *"
        health = (await self.shown())["health"]
        self.assertEqual((health["state"], health["fix"]), ("changed", "restore"))
        self.assertIn("Every day at 09:00", health["reason"])
        self.account.schedules.clear()
        await self.works_again(monthly_allowance=90)


class TheRun(GoesOn):
    async def cut(self, at, **options):
        """A check that Apify stops at one moment, such as the second wait of the check."""
        schedule, _ = await self.confirmed(**options)
        seen = []

        async def meanwhile(what):
            seen.append(what)
            if (what, seen.count(what)) == at:
                raise CutOff("gone")
        self.account.meanwhile = meanwhile
        with self.assertRaises(CutOff):
            await self.check(self.latest(), schedule)
        self.account.meanwhile = None
        self.account.next_day()
        return schedule

    async def test_a_moved_check_brings_in_the_positions_it_paid_for(self):
        for options, at, paid in ((POSITIONS, ("wait", 1), ["ranks"]), ({**CHATGPT, **POSITIONS}, ("wait", 2), ["ai", "ranks"])):
            with self.subTest(paid=paid):
                self.setUp()
                schedule = await self.cut(at, **options)
                error, _ = await self.check(self.latest(), schedule, moved=True)
                last = (await self.shown())["last_occurrence"]
                self.assertEqual((error, last["status"], last.get("reason"), self.names_paid()), (None, "completed", None, paid))
                self.assertTrue(self.saved(".signal.ranks."))

    async def test_a_moved_check_starts_nothing_new_once_it_has_paid_and_says_what_is_missing(self):
        schedule = await self.cut(("wait", 1), **CHATGPT, **POSITIONS)
        error, result = await self.check(self.latest(), schedule, moved=True)
        last = (await self.shown())["last_occurrence"]
        self.assertEqual((error, result["ai_import"]["status"], self.names_paid()), (None, "imported", ["ai"]))
        self.assertEqual((last["status"], last["reason"]), ("partial", work_schedules.MOVED))
        self.assertIn(work_schedules.MOVED, (await self.alerts())[0])

    async def test_a_check_moved_between_two_starts_keeps_the_first_and_starts_no_more(self):
        """What it is owed may be spent already, so the rest waits for the next check."""
        def answer(name, run_input):
            return [] if name.endswith("backlink-checker") else checks.found(name, run_input)
        self.account.answer = answer
        schedule = await self.cut(("start", 2), **POSITIONS, track_backlinks=True, backlink_rows=100)
        error, result = await self.check(self.latest(), schedule, moved=True)
        last = (await self.shown())["last_occurrence"]
        self.assertEqual((error, result["tracking"]["status"], self.names_paid()), (None, "partial", ["ranks"]))
        self.assertTrue(self.saved(".signal.ranks."))
        self.assertEqual((last["status"], last["reason"]), ("partial", runner.SOME_MISSING))

    async def test_a_check_that_comes_in_after_all_loses_its_old_reason(self):
        """The person starts the run again in Apify Console, once the trouble is over."""
        schedule, _ = await self.confirmed(**CHATGPT)
        with mock.patch.object(runner, "save_scheduled_round", side_effect=ValueError("Saving did not work.")):
            await self.check(0, schedule)
        last = (await self.shown())["last_occurrence"]
        self.assertEqual((last["status"], last["reason"]), ("partial", "Saving did not work."))
        self.account.next_day()
        await self.check(0, schedule, moved=True)
        last = (await self.shown())["last_occurrence"]
        self.assertEqual((last["status"], last.get("reason"), self.names_paid()), ("completed", None, ["ai"]))

    async def test_a_check_moved_before_it_paid_for_anything_simply_goes_on(self):
        self.read.side_effect = CutOff("gone")
        schedule, _ = await self.confirmed(**CHATGPT, **POSITIONS)
        with self.assertRaises(CutOff):
            await self.check(self.latest(), schedule)
        self.read.side_effect = lambda *a, **k: {**day.AUDIT, "headline": "Read."}
        self.account.next_day()
        error, result = await self.check(self.latest(), schedule, moved=True)
        self.assertEqual((error, result["ai_import"]["status"], result["tracking"]["status"]), (None, "imported", "completed"))
        self.assertEqual(((await self.shown())["last_occurrence"]["status"], self.names_paid()), ("completed", ["ai", "ranks"]))

    async def test_a_check_that_apify_stopped_for_good_is_not_running_for_ever(self):
        for options in (POSITIONS, CHATGPT, {**CHATGPT, **POSITIONS}):
            with self.subTest(options=options):
                self.setUp()
                await self.cut(("wait", 1), **options)
                last = (await self.shown())["last_occurrence"]
                self.assertEqual((last["status"], last["reason"]), ("partial", work_schedules.CUT_SHORT), "the site check was saved")
                self.assertIn(work_schedules.CUT_SHORT, (await self.alerts())[0])
                self.assertNotRegex(last["reason"], checks.MONEY)

    def test_a_check_that_is_running_right_now_is_left_alone(self):
        now = dt.datetime.now(dt.timezone.utc)
        for minutes, status in ((0, "running"), (20, "running"), (40, "failed")):
            event = {"scheduled_at": (now - dt.timedelta(minutes=minutes)).isoformat(), "status": "running"}
            self.assertEqual(work_schedules.settled(event)["status"], status, f"after {minutes} minutes")
        self.assertEqual(work_schedules.settled({**event, "status": "completed"})["status"], "completed")

    async def test_a_press_in_the_dashboard_never_costs_a_check_its_answers(self):
        for moment, when in enumerate(("it begins", "it saves the paid answers", "it notes its end"), 1):
            with self.subTest(when=when), mock.patch.object(work_schedules, "ASK_AGAIN", 0):
                self.setUp()
                schedule, _ = await self.confirmed(**CHATGPT)
                asked = []

                def busy(who, action, queue, key):
                    if who == ENGINE and action == "lock":
                        asked.append(action)
                        queue.lock = "the dashboard" if len(asked) in (moment, moment + 1) else None
                self.account.before = busy
                error, result = await self.check(0, schedule)
                self.account.before = None
                self.assertEqual((error, result["ai_import"]["status"], (await self.shown())["last_occurrence"]["status"]), (None, "imported", "completed"))


class ThePartsThatAreLeft(GoesOn):
    async def test_a_project_without_an_address_keeps_its_ai_check(self):
        """The first check fills the address in. Nobody edited anything."""
        nameless = {**day.NEW, "brand": {"name": "Shop Co", "competitors": ["Rival"]}}
        schedule, _ = await self.confirmed(nameless, **CHATGPT, url="https://shop.example", monthly_allowance=60)
        for number in range(3):
            self.account.next_day()
            error, result = await self.check(number, schedule)
            self.assertEqual((error, result["ai_import"]["status"], len(self.account.paid)), (None, "imported", number + 1))
        self.assertTrue((await self.ask("get_history", {"project": "shop"}))["brand"].get("site"))

    async def test_an_unreadable_website_does_not_stop_the_positions(self):
        self.read.side_effect = lambda *a, **k: dict(UNREAD)
        schedule, _ = await self.confirmed(**CHATGPT, **POSITIONS, monthly_allowance=60)
        await self.add_a_rival()
        error, _ = await self.check(0, schedule)
        last = (await self.shown())["last_occurrence"]
        self.assertEqual((error, self.names_paid(), last["status"], last["fix"]), (None, ["ranks"], "partial", "confirm"))
        self.assertTrue(self.saved(".signal.ranks."))
        self.assertEqual(last["reason"], UNREAD["headline"] + " " + work_schedules.AI_LEFT_OUT)


if __name__ == "__main__":
    unittest.main()
