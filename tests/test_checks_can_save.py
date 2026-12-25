"""Automatic checks on a practice account that refuses what Apify refuses, with every paid start counted.

Until 0.5.16 a scheduled check could pay for AI answers and only then find out that it may not save them, or throw them
away because a later step failed. It also went on starting paid checks for a project that was deleted while it ran, and
brought the project back.
"""
import asyncio
import contextlib
import contextvars
import copy
import datetime as dt
import json
from pathlib import Path
import sys
import unittest
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))

import test_first_day as day

if day.apify:
    from apify_account import ACTOR_ID, Client, PERSON, Refused, cut_off
    import rescore
    import runner
    import storage
    import tools
    import work_alerts
    import work_schedules

QUEUE_IDS = {"schedule_ledger_id", "schedule_lock_id"}
STORE_IDS = {"private_store_id", "revisions_queue_id"}
CHATGPT = {"include_ai": True, "platforms": ["chatgpt"], "repeats": 1}
MONEY = r"(?i)charge|cost|price|\bfee|paid|spend|bill|credit|usage|budget|allowance|\$"  # words no screen of the dashboard uses


class Says(Exception):
    """An answer of Apify other than yes."""

    def __init__(self, status):
        super().__init__(f"Apify answered {status}")
        self.status_code = status


async def elsewhere(work):
    """In another process, such as the dashboard while a check runs: it shares nothing with the run but the account."""
    return await asyncio.create_task(work, context=contextvars.Context())


def found(name, run_input):
    """What the started Actors find: an answer for every question, and one search position for every term."""
    if name.endswith("brand-monitor"):
        return [{"platform": p, "query": q, "brand_mentioned": True, "is_cited_as_source": False, "sentiment": "positive",
                 "competitor_mentions": [], "cited_urls": ["https://list.example/a"], "answer_truncated": False,
                 "ai_response_summary": "ZEBRA says Shop Co is good", "scraped_at": f"2026-12-25T01:{i:02d}:{j:02d}Z",
                 "model_used": "x"} for i, q in enumerate(run_input["customQueries"]) for j, p in enumerate(run_input["platforms"])]
    return [{"search_query": q, "country_code": run_input["countryCode"].lower(),
             "organic_results": [{"position": 1, "url": "https://shop.example/a"}]} for q in run_input["queries"]]


@unittest.skipUnless(day.apify, "Apify SDK is not installed")
class AutomaticChecks(day.FirstDay):
    def setUp(self):
        super().setUp()
        self.account.answer = found
        audit = mock.patch.object(tools, "run_audit", side_effect=lambda *a, **k: {**day.AUDIT, "headline": "Read."})
        self.read = audit.start()
        self.addCleanup(audit.stop)

    async def confirm(self, **options):
        """Preview and confirm in the dashboard. Returns (plan id, the schedule Apify holds, what it sends to a run)."""
        options = options or {"include_ai": True, "platforms": ["chatgpt"], "repeats": 1, "track_ranks": True, "rank_terms": ["plants"]}
        plan = (await self.work("schedule_preview", frequency="daily", timezone="UTC", **options))["plan_id"]
        await self.work("schedule_apply", plan_id=plan, confirmed=True)
        schedule = next(iter(self.account.schedules.values()))
        return plan, schedule, self.sent(schedule)

    def sent(self, schedule):
        return json.loads(schedule.actions[0]["runInput"]["body"])

    def morning(self, number):
        """The start of a daily check, so many days from today."""
        return dt.datetime.now(dt.timezone.utc).replace(hour=8, minute=0, second=0, microsecond=0) + dt.timedelta(days=number)

    def names_paid(self):
        return ["ai" if name.endswith("brand-monitor") else "ranks" for name in self.account.paid]

    async def events(self):
        store = self.account.named(day.SECOND) or self.account.named(day.HOME)
        return [v for k, v in sorted(store.records.items()) if ".schedule-events." in k]

    async def words(self):
        """The AI answers of the newest automatic check, as the dashboard shows them."""
        project = await self.ask("get_history", {"project": "shop"})
        rounds = [s["snapshot"] for s in project["snapshots"]]
        shown = await self.ask("get_history", {"project": "shop", "answer_review": {"snapshot": rounds[-1], "offset": 0}})
        return json.dumps(shown)

    async def older_account(self):
        """0.5.16 left stores the engine may not open, and a schedule that names only its two queues."""
        await self.ask("save_results", day.NEW)
        await self.work("brief_save", goal="Private", expected_revision=0)
        plan, schedule, _ = await self.confirm()
        self.person_made()
        return plan, schedule, self.sent(schedule)


class CanSave(AutomaticChecks):
    async def test_a_new_customers_check_is_paid_once_saved_and_readable(self):
        await self.ask("save_results", day.NEW)
        _, schedule, sent = await self.confirm()
        self.assertEqual({k for k in sent if k.endswith("_id")}, QUEUE_IDS | {"project_store_id"})
        error, result = await self.account.start(sent, schedule=schedule)
        self.assertEqual((error, result["ai_import"]["status"], result["tracking"]["status"]), (None, "imported", "completed"))
        self.assertEqual(self.account.paid, ["ai-search-brand-monitor", "scrape-google-serp"])
        self.assertIn("ZEBRA", await self.words())
        self.assertEqual({who for who, _, _ in self.account.made}, {day.ENGINE})

    async def test_an_older_accounts_check_stops_before_it_pays_and_says_why(self):
        _, schedule, sent = await self.older_account()
        error, _ = await self.account.start(sent, schedule=schedule)
        self.assertEqual((error, self.account.paid), (work_schedules.CANNOT_SAVE, []))
        self.assertLessEqual(len(error), 200, "Apify cuts a longer status message")
        event, = await self.events()
        self.assertEqual((event["status"], event["checks"], event["fix"]), ("blocked", 0, "confirm"))
        self.assertTrue(error.startswith(event["reason"]))
        shown, = (await self.work("schedule_list"))["schedules"]
        self.assertEqual(shown["monthly_reserved"], 0)
        alert = next(a for a in (await self.work("alerts_list"))["alerts"] if a["kind"] == "schedule_blocked")
        self.assertIn(event["reason"], alert["detail"])
        self.assertNotRegex(alert["detail"], r"(?i)paid|charge|cost|\$")

    async def test_confirming_the_schedule_again_repairs_it(self):
        plan, schedule, sent = await self.older_account()
        newer, schedule, body = await self.confirm()
        self.assertNotEqual(newer, plan)
        self.assertEqual({k for k in body if k.endswith("_id")}, QUEUE_IDS | STORE_IDS | {"project_store_id"})
        error, result = await self.account.start(body, schedule=schedule)
        self.assertEqual((error, result["ai_import"]["status"]), (None, "imported"))
        self.assertIn("ZEBRA", await self.words())

    async def test_listing_pausing_and_resuming_leave_an_older_schedule_as_it_was(self):
        plan, schedule, _ = await self.older_account()
        before = schedule.actions[0]["runInput"]["body"]
        known = {"plan_id": plan, "schedule_id": schedule.id, "confirmed": True}
        await self.work("schedule_list")
        await self.work("schedule_pause", **known)
        self.assertFalse(schedule.is_enabled)
        await self.work("schedule_resume", **known)
        self.assertTrue(schedule.is_enabled)
        self.assertEqual(schedule.actions[0]["runInput"]["body"], before)

    async def test_an_older_schedule_that_asks_no_ai_keeps_working(self):
        await self.ask("save_results", day.NEW)
        _, schedule, sent = await self.confirm(track_ranks=True, rank_terms=["plants"])
        self.person_made()
        error, result = await self.account.start(sent, schedule=schedule)
        self.assertEqual((error, result["tracking"]["status"]), (None, "completed"))

    async def test_a_store_that_opens_but_takes_nothing_stops_the_check_before_it_pays(self):
        await self.ask("save_results", day.NEW)
        _, schedule, sent = await self.confirm()

        def full(who, action, resource, key):
            if action == "write" and resource.name == day.PRIVATE:
                raise Refused("read only")
        self.account.before = full
        error, _ = await self.account.start(sent, schedule=schedule)
        self.assertEqual((error, self.account.paid), (work_schedules.CANNOT_SAVE, []))

    async def test_positions_alone_are_not_paid_either_when_they_cannot_be_saved(self):
        await self.ask("save_results", day.NEW)
        _, schedule, sent = await self.confirm(track_ranks=True, rank_terms=["plants"])

        def full(who, action, resource, key):
            if action == "write" and resource.name == day.HOME:
                raise Refused("read only")
        self.account.before = full
        await self.account.start(sent, schedule=schedule)
        self.assertEqual(self.account.paid, [])

    async def test_a_schedule_made_by_hand_is_not_paid_when_it_cannot_be_saved(self):
        await self.ask("save_results", day.NEW)
        await self.work("brief_save", goal="Private", expected_revision=0)
        _, schedule, sent = await self.confirm()
        home = self.account.named(day.HOME).records
        for key in [k for k in home if ".schedule" in k]:  # nobody confirmed anything in the dashboard
            del home[key]
        self.person_made()
        self.account.queues.clear()
        by_hand = {"tool": sent["tool"], "project_store_id": sent["project_store_id"],
                   "arguments": {k: v for k, v in sent["arguments"].items() if k in ("project", "url", "max_pages", "ai_import")}}
        error, _ = await self.account.start(by_hand, schedule=schedule)
        self.assertEqual(self.account.paid, [], error)

    async def test_an_id_that_nobody_confirmed_is_refused_before_anything_is_paid(self):
        await self.ask("save_results", day.NEW)
        _, schedule, sent = await self.confirm()
        error, _ = await self.account.start({**sent, "private_store_id": self.account.named(day.HOME).id}, schedule=schedule)
        self.assertTrue(error)
        self.assertEqual(self.account.paid, [])


class RunsWithoutTheSignIn(AutomaticChecks):
    async def test_they_never_make_a_second_or_a_nameless_store(self):
        await self.ask("save_results", day.NEW)
        await self.work("brief_save", goal="Private", expected_revision=0)
        self.person_made()
        made = list(self.account.made)
        error, _ = await self.account.start({"tool": "get_history", "arguments": {}})
        self.assertEqual((error, self.account.made), (storage.NEEDS_GRANT, made))

    async def test_the_stores_named_in_the_input_are_opened(self):
        await self.ask("save_results", day.NEW)
        self.person_made()
        home = self.account.named(day.HOME)
        error, result = await self.account.start({"tool": "get_history", "arguments": {}, "project_store_id": home.id})
        self.assertEqual((error, [p["project"] for p in result["projects"]]), (None, ["shop"]))

    async def test_another_store_cannot_be_passed_off_as_the_private_one(self):
        other = self.account.make("store", "somebody-elses", PERSON)
        with self.account.run(granted=[other.id]), storage.run_grants({"private_store_id": other.id}):
            be = await storage.get_backend()
            with self.assertRaisesRegex(ValueError, "older Citebase stores"):
                await be.private_store()


class DeletedMeanwhile(AutomaticChecks):
    async def deleted(self, moment, **options):
        """Delete the project at one moment of a running check. Returns what was paid for before and after it."""
        await self.ask("save_results", day.NEW)
        options = options or {"include_ai": True, "platforms": ["chatgpt", "perplexity"], "repeats": 2, "track_ranks": True, "rank_terms": ["plants"]}
        _, schedule, sent = await self.confirm(**options)
        before, seen = [], []

        async def gone():
            before.append(len(self.account.paid))
            await self.work("project_delete", confirm="shop")

        async def meanwhile(what):
            seen.append(what)
            if not before and moment == (what, seen.count(what)):
                await elsewhere(gone())
        self.account.meanwhile = meanwhile
        if moment == "site":
            loop = asyncio.get_running_loop()

            def reads(*_, **__):
                asyncio.run_coroutine_threadsafe(gone(), loop).result(20)
                return {**day.AUDIT, "headline": "Read."}
            self.read.side_effect = reads
        await self.account.start(sent, schedule=schedule)
        self.account.meanwhile = None
        self.assertEqual(len(before), 1, "the project was not deleted at that moment")
        self.assertEqual(await self.projects(), [], "the deleted project came back")
        self.assertEqual(self.account.holding("p.shop."), [], "something of the deleted project was saved")
        return len(self.account.paid) - before[0]

    async def test_while_the_site_is_read_nothing_is_paid_for_afterwards(self):
        self.assertEqual(await self.deleted("site"), 0)

    async def test_while_the_ai_answers_come_in_no_position_check_starts(self):
        self.assertEqual(await self.deleted(("wait", 1)), 0)

    async def test_while_the_positions_come_in_nothing_of_them_is_saved(self):
        self.assertEqual(await self.deleted(("wait", 1), track_ranks=True, rank_terms=["plants"]), 0)

    async def test_at_the_moment_of_a_start_only_that_one_is_paid(self):
        self.assertLessEqual(await self.deleted(("start", 1)), 1)

    async def test_a_delete_during_a_start_leaves_no_note_of_that_start(self):
        for options in ({"track_ranks": True, "rank_terms": ["plants"]}, CHATGPT):
            with self.subTest(options):
                self.setUp()
                self.assertLessEqual(await self.deleted(("start", 1), **options), 1)

    async def test_a_pause_lets_the_running_check_finish(self):
        await self.ask("save_results", day.NEW)
        plan, schedule, sent = await self.confirm()

        async def pause(what):
            if schedule.is_enabled:
                await elsewhere(self.work("schedule_pause", plan_id=plan, schedule_id=schedule.id, confirmed=True))
        self.account.meanwhile = pause
        error, result = await self.account.start(sent, schedule=schedule)
        self.assertEqual((error, result["ai_import"]["status"], schedule.is_enabled), (None, "imported", False))


class PaidIsKept(AutomaticChecks):
    """What was paid for is saved, whatever goes wrong after it."""

    async def confirmed(self, **options):
        await self.ask("save_results", day.NEW)
        _, schedule, sent = await self.confirm(**options)
        return schedule, sent

    async def rounds(self):
        return [s["prompts"] for s in (await self.ask("get_history", {"project": "shop"}))["snapshots"]]

    async def test_a_second_start_that_apify_refuses_leaves_the_first_answers_saved(self):
        for options in ({**CHATGPT, "platforms": ["chatgpt", "google-aio"]}, {**CHATGPT, "repeats": 2}):
            with self.subTest(options=options):
                day.FirstDay.setUp(self)
                self.account.answer = found
                schedule, sent = await self.confirmed(**options)

                async def refused(what):
                    if what == "start" and self.account.paid:
                        raise Says(402)
                self.account.meanwhile = refused
                error, result = await self.account.start(sent, schedule=schedule)
                self.assertEqual((error, len(self.account.paid), result["ai_import"]["status"]), (None, 1, "partial"))
                self.assertEqual(len(await self.rounds()), 1)
                self.assertIn("ZEBRA", await self.words())

    async def test_a_short_silence_of_apify_after_the_first_start_leaves_it_saved(self):
        positions = {"track_ranks": True, "rank_terms": ["plants"], "track_backlinks": True}
        for options in ({**CHATGPT, "repeats": 2}, positions):
            with self.subTest(options=options):
                day.FirstDay.setUp(self)
                self.account.answer = found
                schedule, sent = await self.confirmed(**options)
                silent = []

                def read(who, action, resource, key):  # twice when the start is noted, and when the next one is about to go
                    if self.account.paid and len(silent) < 3 and action == "read" and str(key).endswith("p.shop.meta"):
                        silent.append(key)
                        raise Says(503)
                self.account.before = read
                error, result = await self.account.start(sent, schedule=schedule)
                self.account.before = None
                self.assertEqual((error, len(silent), len(self.account.paid)), (None, 3, 1))
                if options is positions:
                    self.assertTrue([k for k in self.account.named(day.HOME).records if ".signal.ranks." in k])
                else:
                    self.assertEqual(len(await self.rounds()), 1)

    async def test_a_correction_while_the_answers_come_in_does_not_throw_them_away(self):
        for change in ({"name": "Shop Company"}, {"competitors": ["Rival", "Second Rival"]}):
            with self.subTest(change=change):
                day.FirstDay.setUp(self)
                self.account.answer = found
                schedule, sent = await self.confirmed(**CHATGPT)
                edits = []

                async def corrected(what):
                    if what == "wait" and not edits:
                        edits.append(await elsewhere(self.ask("save_results", {"project": "shop", "brand": {**day.NEW["brand"], **change}})))
                self.account.meanwhile = corrected
                error, result = await self.account.start(sent, schedule=schedule)
                self.assertEqual((error, len(edits), len(self.account.paid), result["ai_import"]["status"]), (None, 1, 1, "imported"))
                self.assertEqual(len(await self.rounds()), 1)

    async def renamed(self, earlier, during, judging=None):
        """What the person sees of every round when the name is corrected during, or right after, the last of the checks."""
        day.FirstDay.setUp(self)
        self.account.answer = found
        schedule, sent = await self.confirmed(**CHATGPT, monthly_allowance=60)

        async def rename():
            await self.ask("save_results", {"project": "shop", "brand": {**day.NEW["brand"], "name": "Green Leaf"}})
        for number in range(earlier + 1):
            edits = []

            async def meanwhile(what, last=number == earlier, edits=edits):
                if during and last and what == "wait" and not edits:
                    edits.append(await elsewhere(rename()))
            self.account.meanwhile = meanwhile
            with judging or contextlib.nullcontext():
                error, result = await self.account.start(sent, schedule=schedule, when=self.morning(number), name=f"parent0{number}")
            self.assertEqual((error, result["ai_import"]["status"], len(edits)), (None, "imported", int(during and number == earlier)))
        self.account.meanwhile = None
        await (self.ask("save_results", {"project": "shop", "brand": {"competitors": ["Rival"]}}) if during else rename())
        return [(s["recommendation_share"], s["mentioned_rate"]) for s in (await self.ask("get_history", {"project": "shop"}))["snapshots"]]

    async def test_a_new_name_during_the_check_gives_the_numbers_it_gives_after_it(self):
        """The answers were read for the old name. Taking that verdict over for the new one would show a perfect score."""
        for earlier in (0, 1):
            right = await self.renamed(earlier, during=False)
            self.assertLess(right[-1][0], 1)
            with self.subTest(earlier_rounds=earlier):
                self.assertEqual(await self.renamed(earlier, during=True), right)
            with self.subTest(earlier_rounds=earlier, judging="fails once"):  # the next save makes up for it
                real, calls = rescore.apply, []

                async def once(*args):
                    calls.append(args)
                    if len(calls) == earlier + 1:
                        raise Says(503)
                    return await real(*args)
                with self.assertLogs("history", "WARNING"):
                    self.assertEqual(await self.renamed(earlier, during=True, judging=mock.patch.object(rescore, "apply", once)), right)


class SaysWhy(AutomaticChecks):
    """A check that does not run says why in plain words, takes nothing off the month and can be put right."""

    async def seen(self):
        shown, = (await self.work("schedule_list"))["schedules"]
        alerts = [a for a in (await self.work("alerts_list"))["alerts"] if a["kind"].startswith("schedule_")]
        return shown, shown["last_occurrence"] or {}, alerts

    async def test_after_an_edit_only_the_ai_part_waits_for_one_more_confirmation(self):
        async def question():
            await self.work("questions_update", revision=await self.revision("onboarding_get"), add=["Which shop sells ferns?"])

        def save(**change):
            return lambda: self.ask("save_results", {"project": "shop", **change})
        edits = {"question": question, "rival": save(brand={**day.NEW["brand"], "competitors": ["Rival", "Second Rival"]}),
                 "name": save(brand={**day.NEW["brand"], "name": "Shop Company"}), "country": save(settings={"country": "gb", "language": "en"})}
        for name, edit in edits.items():
            with self.subTest(edit=name):
                day.FirstDay.setUp(self)
                self.account.answer = found
                await self.ask("save_results", day.NEW)
                choices = {**CHATGPT, "track_ranks": True, "rank_terms": ["plants"], "monthly_allowance": 60}
                _, schedule, sent = await self.confirm(**choices)
                await edit()
                error, result = await self.account.start(sent, schedule=schedule, when=self.morning(0))
                shown, last, alerts = await self.seen()
                self.assertEqual((error, result["health_score"], result["tracking"]["status"]), (None, 71, "completed"))
                self.assertEqual((self.names_paid(), shown["monthly_reserved"]), (["ranks"], 2), "the site and the positions, no more")
                self.assertEqual((last["status"], last["reason"], last["fix"]), ("partial", work_schedules.AI_LEFT_OUT, "confirm"))
                self.assertIn(work_schedules.AI_LEFT_OUT, alerts[0]["detail"])

                _, schedule, sent = await self.confirm(**choices)
                self.assertEqual((await self.seen())[2], [], "a schedule that was put right has no problem")
                error, result = await self.account.start(sent, schedule=schedule, when=self.morning(1), name="parent02")
                self.assertEqual((error, result["ai_import"]["status"], self.names_paid()), (None, "imported", ["ranks", "ai", "ranks"]))
                self.assertIsNone((await self.seen())[1].get("reason"))

    async def test_the_window_that_confirms_it_again_gets_back_what_was_chosen(self):
        """Without it the window offers today's list as if it had been picked, or a question that is gone and is refused."""
        await self.ask("save_results", day.NEW)
        picked = {**CHATGPT, "prompt_ids": ["q1", "q2"], "track_ranks": True, "rank_terms": ["large, healthy plants", "pots"],
                  "track_rivals": True, "rival_domains": ["hill.example"]}
        for options, gone, chosen in (
                (picked, "q2", {"prompt_ids": ["q1"], "rank_terms": ["large, healthy plants", "pots"], "rival_domains": ["hill.example"]}),
                (CHATGPT, "q1", {"prompt_ids": None, "rank_terms": None, "rival_domains": None})):
            await self.confirm(**options)
            await self.work("questions_update", revision=await self.revision("onboarding_get"), remove=[gone])
            shown, = (await self.work("schedule_list"))["schedules"]
            self.assertEqual(shown["chosen"], chosen)
            again = {k: v for k, v in {**options, **chosen}.items() if v is not None}
            await self.confirm(**again)

    async def test_an_edit_at_the_last_moment_is_said_in_the_same_words(self):
        await self.ask("save_results", day.NEW)
        _, schedule, sent = await self.confirm(**CHATGPT)

        def edited(*_, **__):  # while the website is read
            record = self.account.named(day.HOME).records
            record["p.shop.meta"] = {**record["p.shop.meta"], "brand": {**day.NEW["brand"], "name": "Shop Company"}}
            return {**day.AUDIT, "headline": "Read."}
        self.read.side_effect = edited
        await self.account.start(sent, schedule=schedule)
        _, last, _ = await self.seen()
        self.assertEqual((last["status"], last["reason"], last["fix"], self.account.paid), ("partial", work_schedules.AI_LEFT_OUT, "confirm", []))

    async def test_a_site_check_by_hand_is_not_an_edit(self):
        await self.ask("save_results", {**day.NEW, "brand": {k: v for k, v in day.NEW["brand"].items() if k != "site"}})
        _, schedule, sent = await self.confirm(**CHATGPT, url="https://shop.example")
        await self.ask("audit_site", {"url": "https://shop.example", "project": "shop"})
        error, result = await self.account.start(sent, schedule=schedule)
        self.assertEqual((error, result["ai_import"]["status"]), (None, "imported"))

    async def test_a_check_never_changes_the_brand_it_was_confirmed_with(self):
        await self.ask("save_results", {**day.NEW, "brand": {k: v for k, v in day.NEW["brand"].items() if k != "site"}})
        _, schedule, sent = await self.confirm(**CHATGPT, url="https://shop.example")
        for number in range(2):
            with mock.patch.object(work_schedules, "reserve", mock.AsyncMock(return_value=0)):  # the month is not the question here
                error, result = await self.account.start(sent, schedule=schedule, when=self.morning(number), name=f"parent0{number}")
            self.assertEqual((error, result["ai_import"]["status"]), (None, "imported"), f"check {number + 1}")

    async def test_a_used_up_month_is_said_without_a_word_about_money(self):
        await self.ask("save_results", day.NEW)
        _, schedule, sent = await self.confirm(track_ranks=True, rank_terms=["plants"])
        now = dt.datetime.now(dt.timezone.utc).replace(hour=8, minute=0, second=0, microsecond=0)
        await self.account.start(sent, schedule=schedule, when=now)
        error, _ = await self.account.start(sent, schedule=schedule, when=now + dt.timedelta(days=1), name="parent02")
        _, last, alerts = await self.seen()
        self.assertEqual((last["status"], last["reason"]), ("blocked", work_schedules.MONTH_USED))
        for words in (last["reason"], *(a["detail"] for a in alerts)):
            self.assertIn("It starts again next month.", words)
            self.assertNotRegex(words, MONEY)

    async def test_a_silent_apify_is_not_called_a_missing_right(self):
        for error, moment in ((Says(503), "open"), (TimeoutError(), "open"), (Says(503), "write")):
            with self.subTest(error=repr(error), moment=moment):
                day.FirstDay.setUp(self)
                self.account.answer = found
                await self.ask("save_results", day.NEW)
                await self.work("brief_save", goal="Private", expected_revision=0)
                _, schedule, sent = await self.confirm(**CHATGPT)

                def silent(who, action, resource, key):
                    if resource.name == day.PRIVATE and action == moment:
                        raise error
                self.account.before = silent
                said, _ = await self.account.start(sent, schedule=schedule)
                self.account.before = None
                _, last, _ = await self.seen()
                self.assertEqual((last["reason"], last.get("fix"), self.account.paid), (work_schedules.NO_ANSWER, None, []), said)
                tomorrow = dt.datetime.now(dt.timezone.utc).replace(hour=8, minute=0, second=0, microsecond=0) + dt.timedelta(days=1)
                said, result = await self.account.start(sent, schedule=schedule, when=tomorrow, name="parent02")
                self.assertEqual((said, result["ai_import"]["status"]), (None, "imported"), "the next check runs as planned")

    async def test_a_silence_after_the_answers_were_paid_leaves_the_positions_running(self):
        await self.ask("save_results", day.NEW)
        _, schedule, sent = await self.confirm(**CHATGPT, track_ranks=True, rank_terms=["plants"])

        def silent(who, action, resource, key):
            if resource.name == day.PRIVATE and self.names_paid() == ["ai"]:
                raise Says(503)
        self.account.before = silent
        with mock.patch.object(storage.ApifyBackend, "private_store", lambda be: be._open_restricted(storage.PRIVATE_STORE)):
            error, result = await self.account.start(sent, schedule=schedule)
        self.account.before = None
        _, last, _ = await self.seen()
        self.assertEqual((error, last["status"], result["tracking"]["status"]), (None, "partial", "completed"))

    async def test_a_check_that_finished_in_part_or_not_at_all_says_what_is_missing(self):
        async def refuse_second(what):
            if what == "start" and self.account.paid:
                raise Says(402)

        async def refuse_all(what):
            if what == "start":
                raise Says(503)
        unread = {**day.AUDIT, "headline": "The website did not answer.", "pages_checked": 0, "health_score": None}
        for status, start, audit, reason in (("partial", refuse_second, None, runner.SOME_MISSING),
                                             ("partial", refuse_all, None, "Citebase could not confirm the scheduled AI runs."),
                                             ("partial", None, unread, "The website did not answer.")):
            with self.subTest(status=status, reason=reason):
                self.setUp()
                if audit:
                    self.read.side_effect = lambda *a, **k: audit
                await self.ask("save_results", day.NEW)
                _, schedule, sent = await self.confirm(**{**CHATGPT, "repeats": 2})
                self.account.meanwhile = start
                await self.account.start(sent, schedule=schedule)
                self.account.meanwhile = None
                _, last, alerts = await self.seen()
                self.assertEqual(last["status"], status)
                self.assertIn(reason, last["reason"])
                self.assertIn(last["reason"], alerts[0]["detail"])
                self.assertNotRegex(alerts[0]["detail"], r"\d{4}-\d\d-\d\dT")
                self.assertNotRegex(last["reason"], MONEY)

    async def test_a_place_in_google_that_did_not_come_in_is_said_too(self):
        await self.ask("save_results", day.NEW)
        _, schedule, sent = await self.confirm(track_ranks=True, rank_terms=["plants", "pots"])
        self.account.answer = lambda name, run_input: found(name, run_input)[:1]
        await self.account.start(sent, schedule=schedule)
        _, last, _ = await self.seen()
        self.assertEqual((last["status"], last["tracking"], last["reason"]), ("partial", "partial", runner.SOME_MISSING))

    def test_every_reason_fits_in_apifys_status_line(self):
        for words in (work_schedules.CANNOT_SAVE, work_schedules.AI_LEFT_OUT, work_schedules.NO_ANSWER, work_schedules.MONTH_USED):
            self.assertLessEqual(len(words), 200, words)


class GoneForGood(AutomaticChecks):
    async def test_a_delete_that_was_sent_twice_gives_the_next_project_its_whole_month_too(self):
        """Apify does not answer one of the delete's calls. What the first try had not cleared, the second one still finds."""
        await self.ask("save_results", day.NEW)
        _, schedule, sent = await self.confirm(**CHATGPT, monthly_allowance=60)
        for number in range(3):
            await self.account.start(sent, schedule=schedule, when=self.morning(number), name=f"parent{number}")
        used = copy.deepcopy(self.account)
        with cut_off() as calls:
            await self.work("project_delete", confirm="shop")
        for at in [n for n, call in enumerate(calls, 1) if call in ("get_request", "delete_request")]:
            with self.subTest(call=at):
                self.account = copy.deepcopy(used)
                with cut_off(at, only_this=True), contextlib.suppress(ConnectionError, ValueError):
                    await self.work("project_delete", confirm="shop")
                if await self.projects():
                    await self.work("project_delete", confirm="shop")
                await self.ask("save_results", day.NEW)
                _, schedule, sent = await self.confirm(**CHATGPT, monthly_allowance=60)
                await self.account.start(sent, schedule=schedule, when=self.morning(5), name="parent5")
                shown, = (await self.work("schedule_list"))["schedules"]
                self.assertEqual((shown["last_occurrence"]["status"], shown["monthly_reserved"]), ("completed", shown["checks_per_occurrence"]))

    async def test_the_same_website_added_again_starts_with_its_whole_month(self):
        await self.ask("save_results", day.NEW)
        _, schedule, sent = await self.confirm(**CHATGPT)
        await self.account.start(sent, schedule=schedule)
        await self.work("project_delete", confirm="shop")
        await self.ask("save_results", day.NEW)
        await self.confirm(**CHATGPT)
        shown, = (await self.work("schedule_list"))["schedules"]
        self.assertEqual((shown["check_status"], shown["monthly_reserved"], shown["last_occurrence"]), ("active", 0, None))

    async def test_a_schedule_made_by_hand_stops_with_its_project_and_no_other_does(self):
        await self.ask("save_results", day.NEW)
        with self.account.signed_in():
            plan = await runner.run_tool("schedule_checks", {"project": "shop", "frequency": "weekly"})
        own = plan["free_site_check"]["input"]
        other = json.loads(json.dumps(own).replace('"shop"', '"cafe"'))
        self.assertNotEqual(own, other)
        mine = self.account.made_by_hand("weekly-shop", (ACTOR_ID, own))
        kept = [self.account.made_by_hand("weekly-cafe", (ACTOR_ID, other)), self.account.made_by_hand("mixed", (ACTOR_ID, own), ("somebodyElses", {}))]
        shared = self.account.made_by_hand("both-shops", (ACTOR_ID, own), (ACTOR_ID, other))
        reply = await self.work("project_delete", confirm="shop")
        self.assertEqual((mine.is_enabled, [s.is_enabled for s in kept]), (False, [True, True]))
        self.assertTrue(shared.is_enabled, "it also checks another project, so only the person can change it")
        self.assertEqual((reply["automatic_checks"], reply["schedules_removed"], reply["schedules_switched_off"]), ("stopped", 0, 1))
        self.assertEqual(reply["schedules_left"], ["both-shops", "mixed"])
        self.assertIn("both-shops, mixed", reply["note"])
        self.assertIn("weekly-shop", self.account.schedules, "switched off, not removed: it is the person's own")
        self.assertEqual(await self.projects(), [])

    async def test_a_schedule_made_by_hand_that_cannot_be_stopped_is_named_and_nothing_is_deleted(self):
        await self.ask("save_results", day.NEW)
        with self.account.signed_in():
            plan = await runner.run_tool("schedule_checks", {"project": "shop", "frequency": "weekly"})
        self.account.made_by_hand("weekly-shop", (ACTOR_ID, plan["free_site_check"]["input"]))
        found_at = Client.schedule

        def unavailable(client, ident):
            handle = found_at(client, ident)
            handle.update = mock.AsyncMock(side_effect=Says(503))
            return handle
        with mock.patch.object(Client, "schedule", unavailable), self.assertRaisesRegex(ValueError, "nothing was deleted.*'weekly-shop'"):
            await self.work("project_delete", confirm="shop")
        self.assertEqual(await self.projects(), ["shop"])


if __name__ == "__main__":
    unittest.main()
