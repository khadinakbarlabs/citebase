"""A save that is cut off: the connection drops, Apify fails, or the server stops in the middle of it.

Whatever the moment, nothing stays locked, and nothing is missing from a project that says it is saved. Every test cuts at
each call to Apify in turn, on the practice account of tests/apify_account.py.
"""
import ast
import asyncio
import contextlib
import copy
import datetime as dt
import json
from pathlib import Path
import re
import time
import unittest
from unittest import mock

import test_first_day as day

if day.apify:
    from apify_account import CutOff, cut_off
    import history
    import turns
    import work_actions
    import work_halves

CHANGED = {**day.NEW, "brand": {**day.NEW["brand"], "competitors": ["Rival", "Hill Bakery"]}, "panel": day.NEW["panel"][:2]}
BY_ASSISTANT = {key: value for key, value in day.NEW.items() if key != "create_only"}
WITHOUT_QUESTIONS = {key: value for key, value in CHANGED.items() if key != "panel"}
READ = {**day.AUDIT, "headline": "Read."}


def older_engine():
    """Two processes of which one is the engine from before 0.5.18: it takes no turns, so neither waits for the other."""
    return mock.patch.object(history, "alone", lambda *_: contextlib.nullcontext())


class CutOffSave(day.FirstDay):
    """The practice account, with requests that stop half-way."""

    def setUp(self):
        super().setUp()
        if not hasattr(self, "waited"):  # waiting for a turn takes no time here
            self.waited, now = [0.0], turns._now

            async def sleep(seconds):
                self.waited[0] += seconds
                await asyncio.sleep(0)
            later = {"_now": lambda: now() + dt.timedelta(seconds=self.waited[0]), "clock": lambda: time.monotonic() + self.waited[0]}
            for name, stand_in in {**later, "sleep": sleep}.items():
                patched = mock.patch.object(turns, name, stand_in)
                patched.start()
                self.addCleanup(patched.stop)

    def later(self, when=True):
        """More than two minutes on: whatever was running then has ended."""
        return mock.patch.object(work_actions, "LOST_AFTER", 0 if when else 120)

    async def test_a_page_opens_when_nothing_can_be_saved(self):
        """The to-do list and the weekly summary would also put something away. They open without that."""
        await self.ask("save_results", {**BY_ASSISTANT, "todo": [{"step": "Write to the baker", "status": "open"}]})
        self.account.next_day()
        for what in ("no writes", "no turns"):
            def refuse(who, action, resource, key, what=what):
                if action in ("write", "add") if what == "no writes" else resource.kind == "queue" and "turns" in resource.name:
                    raise RuntimeError("Monthly usage hard limit exceeded")
            self.account.before = refuse
            with self.subTest(what), self.assertLogs("history", "WARNING") as said:
                self.assertEqual([a["title"] for a in (await self.work("actions_list"))["actions"]], ["Write to the baker"])
                self.assertIn("preview", await self.work("digest_get"))
            self.assertEqual(len(said.output), 2, "both had something to put away")
            self.account.before = None

    async def request(self, tool, args):
        """One request on a practice account that is open already: several of them can run side by side."""
        async with day.work_auth.legacy_scope(tool, args):
            return await day.runner.run_tool(tool, args)

    async def attempt(self, tool, args, ask=None):
        """What the person is told: None when it was saved, otherwise the sentence, or '' when no answer came."""
        try:
            await (ask or self.ask)(tool, copy.deepcopy(args))
        except CutOff:
            return ""
        except ConnectionError:
            return "Citebase could not finish this request."
        except ValueError as said:
            return str(said)

    async def steps(self, tool, args):
        """How many calls to Apify this request makes on a new account."""
        self.setUp()
        with cut_off() as calls:
            self.assertIsNone(await self.attempt(tool, args))
        return len(calls)

    async def cuts(self, tool, args):
        """A new account for every way to cut this request off. The server has forgotten everything afterwards."""
        for at in range(1, await self.steps(tool, args) + 1):
            for how in ({}, {"answered": True}, {"only_this": True}):
                self.setUp()
                with cut_off(at, **how):
                    said = await self.attempt(tool, args)
                self.account.next_day()
                yield f"call {at} {how}", said


class ANewProject(CutOffSave):
    async def test_a_first_save_cut_off_anywhere_never_locks_the_website_out(self):
        for first in (day.NEW, BY_ASSISTANT):
            async for where, _ in self.cuts("save_results", first):
                with self.subTest(where, create_only="create_only" in first), self.later():
                    if await self.projects():  # it did arrive: the dashboard finds it on the list and goes on with it
                        continue
                    self.assertIsNone(await self.attempt("save_results", {**CHANGED, **({} if "create_only" in first else {"create_only": False})}))
                    self.assertEqual(await self.projects(), ["shop"])
                    self.assertEqual(await self.questions(), day.QUESTIONS[:2])
                    saved = await self.ask("get_history", {"project": "shop"})
                    self.assertEqual(saved["brand"]["competitors"], ["Rival", "Hill Bakery"])

    async def test_the_same_save_again_works_at_once(self):
        async for where, _ in self.cuts("save_results", day.NEW):
            with self.subTest(where):
                if not await self.projects():
                    self.assertIsNone(await self.attempt("save_results", day.NEW))
                self.assertEqual(await self.questions(), day.QUESTIONS)

    async def test_a_save_that_may_still_run_is_waited_for_and_says_so(self):
        with mock.patch.object(history, "first_panel", side_effect=CutOff("cut")):
            self.assertEqual(await self.attempt("save_results", day.NEW), "")
        self.account.next_day()
        self.assertEqual(await self.attempt("save_results", CHANGED), work_actions.JUST_SAVED)
        self.assertEqual(await self.projects(), [])
        with self.later():
            self.assertIsNone(await self.attempt("save_results", CHANGED))
            self.assertRegex(await self.attempt("save_results", day.NEW), "already exists")

    async def test_an_assistant_is_told_the_same_as_the_dashboard(self):
        # A question list that no project has yet is not a frozen list: a new name would only hide the cut-off project.
        other, left = {**CHANGED, "create_only": False}, 0
        async for where, _ in self.cuts("save_results", BY_ASSISTANT):
            home = self.account.named(day.HOME)
            if home is None or "p.shop.panel" not in home.records or await self.projects():
                continue
            left += 1
            with self.subTest(where):
                self.assertIsNone(await self.attempt("save_results", {**other, "check_only": True}))
                self.assertEqual(await self.attempt("save_results", other), work_actions.JUST_SAVED)
                with self.later():
                    self.assertIsNone(await self.attempt("save_results", other))
                for more in ({}, {"check_only": True}):
                    self.assertRegex(await self.attempt("save_results", {**BY_ASSISTANT, **more}), "question list is frozen")
        self.assertGreater(left, 2, "the list was there without its project")

    async def seen(self):
        """Every page that shows something a first save can leave behind."""
        pages = [("get_history", {"project": "shop"}), ("measure_recommendation_share", {"project": "shop"}), ("next_steps", {"project": "shop"}),
                 *(("project_work", {"project": "shop", "operation": page, "data": {}}) for page in ("onboarding_get", "research_get", "brief_get"))]
        shown = []
        for tool, args in pages:
            try:
                shown.append(await self.ask(tool, args))
            except ValueError as said:
                shown.append(str(said))
        return re.sub(r"[0-9a-f]{24,}", "#", json.dumps(shown, sort_keys=True, default=str))

    async def left_by(self, tool, args):
        """Everything this first save can leave behind when it is cut off: (where, the account), each state once."""
        states = set()
        for at in range(1, await self.steps(tool, args) + 1):
            self.setUp()
            with cut_off(at):
                await self.attempt(tool, args)
            self.account.next_day()
            holds = sorted(f"{r.name}: {key}" for r in [*self.account.stores.values(), *self.account.queues.values()] for key in r.records)
            if holds and str(holds) not in states and not await self.projects():
                states.add(str(holds))
                yield at, self.account

    async def test_nothing_of_a_cut_off_save_turns_up_in_the_next_project_of_that_name(self):
        """Later the person starts again, with other questions or none, and sees what they would see without the first try."""
        def answers(list_of, text):
            return "import_ai_results", {"project": "shop", "items": day.answers(text)[:len(list_of["panel"])], "snapshot": "first", "save": True,
                                         "panel": list_of["panel"], "brand": list_of["brand"]}
        check, places = ("audit_site", {"project": "shop", "url": "https://shop.example"}), [{"keyword": "zebra", "engine": "google", "position": 3}]
        cut = {"the setup": ("save_results", {**day.NEW, "audit": day.AUDIT}), "a site check": check, "answers": answers(day.NEW, "ZEBRA"),
               "a change": ("save_results", {"project": "shop", "brand": day.NEW["brand"], "experiments": [{"action": "ZEBRA", "date": "2026-12-01"}]}),
               "positions": ("save_results", {"project": "shop", "ranks": places})}
        after = {"no questions": ("save_results", WITHOUT_QUESTIONS), "other questions": ("save_results", CHANGED), "a site check": check,
                 "other answers": answers(CHANGED, "LION"), "positions": ("save_results", {"project": "shop", "ranks": [{**places[0], "keyword": "lion"}]})}
        with mock.patch.object(day.runner.tools, "run_audit", lambda *_, **__: copy.deepcopy(READ)):
            clean = {}
            for name, (tool, args) in after.items():
                self.setUp()
                self.assertIsNone(await self.attempt(tool, args))
                clean[name] = await self.seen()
            for first, request in cut.items():
                tried = 0
                async for at, left in self.left_by(*request):
                    tried += 1
                    for name, (tool, args) in after.items():
                        self.account = copy.deepcopy(left)
                        with self.subTest(first=first, cut=at, then=name), self.later():
                            self.assertIsNone(await self.attempt(tool, args))
                            self.assertEqual(await self.seen(), clean[name])
                            if "panel" not in args:  # the person's own list can still be saved
                                self.assertIsNone(await self.attempt("save_results", {"project": "shop", "panel": CHANGED["panel"]}))
                                self.assertEqual(await self.questions(), day.QUESTIONS[:2])
                self.assertGreater(tried, 0, first)

    async def test_what_another_save_is_writing_right_now_is_left_alone(self):
        with mock.patch.object(history, "setup_competitors", side_effect=CutOff("cut")):
            await self.attempt("save_results", BY_ASSISTANT)
        self.account.next_day()
        self.assertEqual(await self.projects(), [])
        self.assertIsNone(await self.attempt("save_results", {"project": "shop", "brand": day.NEW["brand"]}))
        self.assertEqual(await self.questions(), day.QUESTIONS, "it may be the same person's, and still under way")

    async def test_a_project_that_another_process_made_meanwhile_is_never_cleared(self):
        real, made = history.drop_leftovers, []

        async def after_the_other(*args):
            if not made:
                made.append(1)
                await self.ask("save_results", BY_ASSISTANT)
            await real(*args)
        saves = {"name": ("save_results", {"project": "shop", "brand": {"name": "Shop"}}), "check": ("audit_site", {"project": "shop", "url": "https://shop.example"}),
                 "positions": ("save_results", {"project": "shop", "ranks": [{"keyword": "late", "engine": "google", "position": 3}]})}
        for name, (tool, args) in saves.items():
            self.setUp()
            made.clear()
            with self.subTest(name), older_engine(), \
                    mock.patch.object(history, "drop_leftovers", after_the_other), \
                    mock.patch.object(day.runner.tools, "run_audit", lambda *_, **__: copy.deepcopy(READ)):
                self.assertEqual(await self.attempt(tool, args), work_actions.JUST_SAVED)
                saved = await self.ask("get_history", {"project": "shop"})
                self.assertEqual((saved["brand"]["competitors"], await self.questions()), (["Rival"], day.QUESTIONS))

    async def test_the_old_save_does_not_write_over_a_project_that_an_assistant_made_meanwhile(self):
        with mock.patch.object(history, "setup_competitors", side_effect=CutOff("cut")):
            await self.attempt("save_results", day.NEW)
        self.account.next_day()
        panel, assistant = history.first_panel, []

        async def overtaken(*args, **kwargs):  # the old save waits here while the assistant's save runs to its end
            if not assistant:
                assistant.append("started")
                assistant.append(await self.attempt("save_results", {**CHANGED, "create_only": False}))
            return await panel(*args, **kwargs)
        old, real = {r.user_data.at for r in self.account.named(day.QUEUE).records.values()}, work_actions.just_now
        with mock.patch.object(work_actions, "just_now", lambda at: at not in old and real(at)), mock.patch.object(history, "first_panel", overtaken), \
                older_engine():
            self.assertEqual(await self.attempt("save_results", day.NEW), work_actions.JUST_SAVED)
        saved = await self.ask("get_history", {"project": "shop"})
        self.assertEqual((assistant, saved["brand"]["competitors"], await self.questions()), (["started", None], ["Rival", "Hill Bakery"], day.QUESTIONS[:2]))

    async def in_the_middle_of(self, step, tool, args, other):
        """One save waits at `step`, in one process of the engine, while `other` runs to its end in another. (its answer, the other's)
        What the account holds already is long over."""
        queue, now = self.account.named(day.QUEUE), work_actions.just_now
        old = {r.user_data.at for r in queue.records.values()} if queue else ()
        real, said = getattr(history, step), []

        async def overtaken(*rest, **options):
            if not said:
                said.append("running")
                said.append(await self.attempt(*other))
            return await real(*rest, **options)
        with mock.patch.object(history, step, overtaken), older_engine(), \
                mock.patch.object(work_actions, "just_now", lambda at: at not in old and now(at)):
            return await self.attempt(tool, args), said[1]

    async def test_what_an_assistant_was_told_is_saved_stays_when_the_dashboard_makes_the_same_project_at_that_moment(self):
        answers = {"project": "shop", "items": day.answers("ZEBRA"), "snapshot": "first", "save": True, "panel": day.NEW["panel"], "brand": day.NEW["brand"]}
        self.assertEqual(await self.in_the_middle_of("setup_competitors", "import_ai_results", answers, ("save_results", day.NEW)), (None, None))
        saved = await self.ask("get_history", {"project": "shop"})
        self.assertEqual(([s["snapshot"] for s in saved["snapshots"]], await self.questions()), (["first"], day.QUESTIONS))
        self.assertIn("ZEBRA", json.dumps([record for store in self.account.stores.values() for record in store.records.values()], default=str))
        self.assertTrue(any(key.startswith("p.shop.runs.") for key in self.account.named(day.HOME).records))

    async def test_the_save_that_was_cut_off_and_a_changed_one_never_both_win(self):
        for mine, other in ((day.NEW, CHANGED), (CHANGED, day.NEW)):
            self.setUp()
            with mock.patch.object(history, "setup_competitors", side_effect=CutOff("cut")):
                await self.attempt("save_results", day.NEW)
            self.account.next_day()
            said = await self.in_the_middle_of("setup_competitors", "save_results", mine, ("save_results", other))
            self.assertEqual(said, (None, work_actions.JUST_SAVED))
            saved = await self.ask("get_history", {"project": "shop"})
            self.assertEqual((saved["brand"]["competitors"], await self.questions()), (mine["brand"]["competitors"], [q["prompt"] for q in mine["panel"]]))

    async def test_a_save_that_comes_too_late_writes_its_questions_into_nobody_elses_project(self):
        said = await self.in_the_middle_of("first_panel", "save_results", BY_ASSISTANT, ("save_results", WITHOUT_QUESTIONS))
        self.assertEqual((said, await self.questions()), ((work_actions.JUST_SAVED, None), []))

    async def test_of_two_windows_after_a_cut_off_save_one_wins_whole(self):
        for cut, pair in [(cut, pair) for cut in ("first_panel", "setup_competitors") for pair in ((0, 1), (0, 2), (2, 0))]:
            self.setUp()
            with mock.patch.object(history, cut, side_effect=CutOff("cut")):
                await self.attempt("save_results", day.NEW)
            self.account.next_day()
            self.assertEqual(await self.projects(), [])
            real, old = work_actions.just_now, {r.user_data.at for r in self.account.named(day.QUEUE).records.values()}
            others = [{**CHANGED, "brand": {**CHANGED["brand"], "competitors": [name]}, "panel": [{**day.NEW["panel"][i], "prompt_id": "q1"}]}
                      for i, name in enumerate(("One", "Two"))]
            others = [[*others, day.NEW][i] for i in pair]  # the third one is the window whose save was cut off, unchanged
            with mock.patch.object(work_actions, "just_now", lambda at: at not in old and real(at)), \
                    older_engine(), self.account.signed_in():
                said = await asyncio.gather(*(self.attempt("save_results", o, self.request) for o in others))
            self.assertEqual(sorted(s is None for s in said), [False, True], (cut, pair, said))
            won = others[said.index(None)]
            saved = await self.ask("get_history", {"project": "shop"})
            self.assertEqual((saved["brand"]["competitors"], await self.questions()), (won["brand"]["competitors"], [q["prompt"] for q in won["panel"]]))


class JoiningTwoHalves(CutOffSave):
    """An account from before 0.5.17: the first project and its paid answers in the first two stores, a later project in the
    two that were used after them. The first request after the update brings them together."""
    FIRST_REQUESTS = {"open a goal": ("project_work", {"project": "cafe", "operation": "brief_get", "data": {}}),
                      "save a goal": ("project_work", {"project": "cafe", "operation": "brief_save", "data": {"goal": "New", "expected_revision": 1}}),
                      "open a project": ("get_history", {"project": "cafe"}), "open the list": ("get_history", {})}

    async def older_account(self):
        self.setUp()
        await self.ask("save_results", day.NEW)
        await self.ask("import_ai_results", {"project": "shop", "items": day.answers("ZEBRA"), "snapshot": "first", "save": True})
        first = list(self.account.stores.values())
        day.FirstDay.setUp(self)  # the next visit could not open them and made its own
        await self.ask("save_results", {**day.NEW, "project": "cafe"})
        await self.ask("project_work", {"project": "cafe", "operation": "brief_save", "data": {"goal": "Goal", "expected_revision": 0}})
        for store in self.account.stores.values():
            store.name = {day.HOME: day.SECOND, day.PRIVATE: day.PRIVATE_SECOND}[store.name]
        self.account.stores.update({store.id: store for store in first})
        self.person_made()
        self.account.next_day()

    async def whole(self):
        """Both projects, and the first one's paid answers in the words the dashboard shows."""
        listed = sorted(await self.projects())
        shown = await self.ask("get_history", {"project": "shop", "answer_review": {"snapshot": "first", "offset": 0}}) if "shop" in listed else ""
        return listed, "ZEBRA" in str(shown)

    async def test_one_failed_call_hides_nothing_for_good(self):
        for name, (tool, args) in self.FIRST_REQUESTS.items():
            await self.older_account()
            with cut_off() as calls:
                self.assertIsNone(await self.attempt(tool, args))
            self.assertEqual(await self.whole(), (["cafe", "shop"], True), name)
            for at in range(1, len(calls) + 1):
                for how in ({}, {"answered": True}, {"only_this": True}):
                    with self.subTest(name, call=at, how=how):
                        await self.older_account()
                        with cut_off(at, **how):
                            await self.attempt(tool, args)
                        work_halves._wait_until.clear()  # half a minute on
                        await self.projects()
                        self.account.next_day()
                        self.assertEqual(await self.whole(), (["cafe", "shop"], True))


class AfterADelete(CutOffSave):
    """A save that has to wait while somebody deletes the project, or that reads a website meanwhile, writes nothing back."""
    CONTACT = {"email": "late@reviews.example", "recipientType": "editor", "sourceUrl": "https://reviews.example/a",
               "readerFit": "Readers compare shops", "asset": "Survey", "contactProvenance": "Byline"}

    async def asyncSetUp(self):
        await self.ask("save_results", day.NEW)
        await self.work("brief_save", goal="First goal", expected_revision=0)

    async def behind_a_delete(self, tool, args):
        """Both arrive while the project is busy, the delete first. Returns what the later one is told."""
        async def settle():
            for _ in range(400):
                await asyncio.sleep(0)
        with self.account.signed_in():
            async with history.lock_for("shop"):
                gone = asyncio.create_task(self.request("project_work", {"project": "shop", "operation": "project_delete", "data": {"confirm": "shop"}}))
                await settle()
                late = asyncio.create_task(self.request(tool, args))
                await settle()
                self.assertFalse(late.done() or gone.done(), "both wait")
            self.assertTrue((await gone)["result"]["deleted"])
            try:
                await late
            except ValueError as said:
                return str(said)

    def left(self):
        """Everything in the account that carries the project's name."""
        return sorted(f"{store.name}: {key}" for store in self.account.stores.values() for key in store.records if ".shop." in key or key.startswith("p.shop"))

    async def test_nothing_is_written_back(self):
        saves = {"content_draft_save": {"type": "answer_article", "title": "LATE", "body": "LATE words"},
                 "prospect_save": self.CONTACT, "outreach_settings": {"dailyLimit": 10, "expected_revision": 0},
                 "digest_save": {"enabled": True, "recipients": ["late@example.org"], "muteUnchanged": True},
                 "outlook_replies_save": {"replies": []}, "brief_save": {"goal": "LATE", "expected_revision": 1},
                 "action_save": {"title": "LATE"}, "questions_update": {"add": ["Which LATE shop?"], "revision": 0},
                 "business_save": {"expected_revision": 0, "source": "person", "business": {"summary": "LATE"}},
                 "research_import": {"expected_revision": 0, "source": "x", "observed_at": "2026-12-25", "keywords": [{"term": "late", "search_volume": 5}]},
                 "indexnow_setup": {}}
        for operation, data in saves.items():
            with self.subTest(operation), mock.patch("work_indexnow.canonical_host", side_effect=lambda host: host):
                self.setUp()
                await self.asyncSetUp()
                await self.work(operation, **data)  # the same save is fine while the project is there
                self.setUp()
                await self.asyncSetUp()
                said = await self.behind_a_delete("project_work", {"project": "shop", "operation": operation, "data": data})
                self.assertIsNotNone(said)
                self.assertEqual(self.left(), [], said)

    async def test_results_and_site_checks_do_not_make_the_project_again(self):
        saves = {"to-do": {"todo": [{"step": "LATE", "status": "done"}]}, "name": {"brand": {"name": "LATE"}}, "site check": {"audit": day.AUDIT},
                 "positions": {"ranks": [{"keyword": "late", "engine": "google", "position": 3}]}, "log": {"traffic_csv": "Source,Sessions\nchatgpt.com,3"},
                 "answers": {"items": day.answers("LATE"), "snapshot": "late", "save": True, "panel": day.NEW["panel"], "brand": day.NEW["brand"]},
                 "round": {"runs": [{"snapshot": "late", "prompt_id": "q1", "platform": "chatgpt", "mentioned": True, "cited": False}]}}
        for what, sent in saves.items():
            with self.subTest(what):
                self.setUp()
                await self.asyncSetUp()
                tool = "import_ai_results" if "items" in sent else "save_results"
                self.assertIsNone(await self.attempt(tool, {"project": "shop", **sent}), "fine while the project is there")
                self.setUp()
                await self.asyncSetUp()
                said = await self.behind_a_delete(tool, {"project": "shop", **sent})
                self.assertEqual((said, self.left()), (history.DELETED, []))

    async def test_a_website_added_behind_the_delete_of_the_old_one_is_saved(self):
        self.assertIsNone(await self.behind_a_delete("save_results", CHANGED))
        self.assertEqual((await self.projects(), await self.questions()), (["shop"], day.QUESTIONS[:2]))

    async def test_a_project_that_is_deleted_while_its_website_is_read_is_not_made_again(self):
        loop = asyncio.get_running_loop()

        def read(*_, **__):
            asyncio.run_coroutine_threadsafe(self.request("project_work", {"project": "shop", "operation": "project_delete", "data": {"confirm": "shop"}}), loop).result(20)
            return copy.deepcopy(READ)
        with mock.patch.object(day.runner.tools, "run_audit", read), self.account.signed_in(), self.assertRaisesRegex(ValueError, history.DELETED):
            await self.request("audit_site", {"project": "shop", "url": "https://shop.example"})
        self.assertEqual((await self.projects(), self.left()), ([], []))

    async def test_a_save_of_two_things_makes_no_project_of_the_second(self):
        real, loop = history.save_results, asyncio.get_running_loop()
        delete = lambda: self.request("project_work", {"project": "shop", "operation": "project_delete", "data": {"confirm": "shop"}})
        visits = day.runner.signals.summarise_traffic

        async def deleted_after(*args, **kwargs):
            saved = await real(*args, **kwargs)
            await delete()
            return saved

        def deleted_while_counting(rows, *style):
            asyncio.run_coroutine_threadsafe(delete(), loop).result(20)
            return visits(rows, *style)
        both = {"project": "shop", "brand": {"name": "LATE"}, "traffic_csv": "Source,Sessions\nchatgpt.com,3"}
        for place, name, then, there in ((history, "save_results", deleted_after, True), (history, "save_results", deleted_after, False),
                                         (day.runner.signals, "summarise_traffic", deleted_while_counting, True)):
            self.setUp()
            if there:
                await self.asyncSetUp()
            with self.subTest(name, there=there), self.account.signed_in(), mock.patch.object(place, name, then), self.assertRaisesRegex(ValueError, history.DELETED):
                await self.request("save_results", both)
            self.assertEqual((await self.projects(), self.left()), ([], []))

    async def test_automatic_checks_turned_on_behind_a_delete_leave_no_schedule_in_apify(self):
        """Nobody would see it: the project is gone, and the same website added again could not turn its checks on."""
        plan = await self.work("schedule_preview", frequency="weekly", timezone="UTC")
        said = await self.behind_a_delete("project_work", {"project": "shop", "operation": "schedule_apply", "data": {"plan_id": plan["plan_id"], "confirmed": True}})
        self.assertEqual((said, self.account.schedules, self.left()), (history.DELETED, {}, []))

    async def test_a_wish_not_to_be_contacted_is_kept_all_the_same(self):
        self.assertIsNone(await self.behind_a_delete("project_work", {"project": "shop", "operation": "dnc_save", "data": {"entry": "no@mail.example", "reason": "unsubscribed"}}))
        self.assertEqual(self.left(), [])
        self.assertTrue(any(key.startswith("suppressed.") for store in self.account.stores.values() for key in store.records))

    async def test_the_same_name_starts_empty_after_it(self):
        await self.behind_a_delete("project_work", {"project": "shop", "operation": "prospect_save", "data": self.CONTACT})
        self.assertIsNone(await self.attempt("save_results", CHANGED))
        self.assertEqual((await self.work("prospects_list"))["prospects"], [])
        self.assertEqual(await self.questions(), day.QUESTIONS[:2])

    def test_every_save_looks_for_the_project_once_it_is_its_turn(self):
        """`lock_for` or `alone` is for code that reads the project inside the lock, for reads, and for the delete itself."""
        reads_inside = {
            "history.py": {"alone", "turn", "saving", "in_passing"}, "runner.py": {"save"},
            "sharing.py": {"publish", "refresh"}, "work_sharing.py": {"share_stop"},  # a page without a project removes itself
            "work_actions.py": {"execute"}, "work_business.py": {"execute"}, "work_check_jobs.py": {"execute"},
            "work_onboarding.py": {"_execute"}, "work_research.py": {"execute"}, "work_project.py": {"rename", "delete", "clear_leftovers"},
            "work_restore.py": {"begin", "part", "finish", "cancel"},  # it makes a project, so there is none to look for
            "work_halves.py": {"join", "projects"}, "work_offpage.py": {"execute"}}  # a do-not-contact wish belongs to the whole account
        for file in sorted((Path(__file__).resolve().parents[1] / "connector").glob("*.py")):
            for function in ast.walk(ast.parse(file.read_text(encoding="utf-8"))):
                if isinstance(function, (ast.AsyncFunctionDef, ast.FunctionDef)):
                    used = [n for n in ast.walk(function) if isinstance(n, ast.Call) and getattr(n.func, "attr", getattr(n.func, "id", "")) in ("lock_for", "alone")]
                    if used:
                        self.assertIn(function.name, reads_inside.get(file.name, ()), f"{file.name}:{used[0].lineno} should use history.saving")


if __name__ == "__main__":
    unittest.main()
