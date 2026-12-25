"""A save that is cut off: the connection drops, Apify fails, or the server stops in the middle of it.

Whatever the moment, nothing stays locked, and nothing is missing from a project that says it is saved. Every test cuts at
each call to Apify in turn, on the practice account of tests/apify_account.py.
"""
import ast
import asyncio
import copy
from pathlib import Path
import unittest
from unittest import mock

import test_first_day as day

if day.apify:
    from apify_account import CutOff, cut_off
    import history
    import work_actions
    import work_halves

CHANGED = {**day.NEW, "brand": {**day.NEW["brand"], "competitors": ["Rival", "Hill Bakery"]}, "panel": day.NEW["panel"][:2]}
BY_ASSISTANT = {key: value for key, value in day.NEW.items() if key != "create_only"}


class CutOffSave(day.FirstDay):
    """The practice account, with requests that stop half-way."""

    def later(self, when=True):
        """More than two minutes on: whatever was running then has ended."""
        return mock.patch.object(work_actions, "LOST_AFTER", 0 if when else 120)

    async def attempt(self, tool, args):
        """What the person is told: None when it was saved, otherwise the sentence, or '' when no answer came."""
        try:
            await self.ask(tool, copy.deepcopy(args))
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

    async def test_of_two_windows_after_a_cut_off_save_one_wins_whole(self):
        for cut in ("first_panel", "with_setup_competitors"):
            self.setUp()
            with mock.patch.object(history, cut, side_effect=CutOff("cut")):
                await self.attempt("save_results", day.NEW)
            self.account.next_day()
            if await self.projects():
                continue
            real, elected = work_actions.just_now, set()

            def only_the_old_one_is_old(at):
                return at in elected or real(at) and at != self.first_receipt()
            others = [{**CHANGED, "brand": {**CHANGED["brand"], "competitors": [name]}, "panel": [{**day.NEW["panel"][i], "prompt_id": "q1"}]}
                      for i, name in enumerate(("One", "Two"))]
            with mock.patch.object(work_actions, "just_now", only_the_old_one_is_old), mock.patch.object(history, "lock_for", lambda slug: asyncio.Lock()):
                self.first = self.first_receipt(find=True)
                said = await asyncio.gather(*(self.attempt("save_results", o) for o in others))
            self.assertEqual(sorted(s is None for s in said), [False, True], said)
            winner = said.index(None)
            saved = await self.ask("get_history", {"project": "shop"})
            self.assertEqual((saved["brand"]["competitors"], await self.questions()), ([("One", "Two")[winner]], [day.QUESTIONS[winner]]))

    first = None

    def first_receipt(self, find=False):
        if not find:
            return self.first
        queue = self.account.named(day.QUEUE)
        return next(r.user_data.at for r in queue.records.values())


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

    async def request(self, tool, args):
        async with day.work_auth.legacy_scope(tool, args):
            return await day.runner.run_tool(tool, args)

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
        """`lock_for` alone is for code that reads the project inside the lock, for reads, and for the delete itself."""
        reads_inside = {
            "history.py": {"save_results", "save_audit", "save_signal", "saving"}, "runner.py": {"save"},
            "sharing.py": {"publish", "refresh"}, "work_sharing.py": {"share_stop"},  # a page without a project removes itself
            "work_actions.py": {"execute"}, "work_business.py": {"execute"}, "work_check_jobs.py": {"execute"},
            "work_onboarding.py": {"_execute"}, "work_research.py": {"execute"}, "work_project.py": {"rename", "delete"},
            "work_halves.py": {"join"}, "work_offpage.py": {"execute"}}  # a do-not-contact wish belongs to the whole account
        for file in sorted((Path(__file__).resolve().parents[1] / "connector").glob("*.py")):
            for function in ast.walk(ast.parse(file.read_text(encoding="utf-8"))):
                if isinstance(function, (ast.AsyncFunctionDef, ast.FunctionDef)):
                    used = [n for n in ast.walk(function) if isinstance(n, ast.Call) and getattr(n.func, "attr", getattr(n.func, "id", "")) == "lock_for"]
                    if used:
                        self.assertIn(function.name, reads_inside.get(file.name, ()), f"{file.name}:{used[0].lineno} should use history.saving")


if __name__ == "__main__":
    unittest.main()
