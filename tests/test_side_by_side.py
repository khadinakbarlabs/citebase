"""Two processes of the engine save the same project at the same moment. What either of them calls saved has to be there.

Until 0.5.17 the lock covered one process, so a check and a person's change made in the same second undid each other and
both said "saved". See connector/turns.py, and tests/processes.py for how two processes are played.
"""
import asyncio
import contextlib
import json
import os
import random
import unittest
from unittest import mock

import test_first_day as day

if day.apify:
    import apify_account
    import history
    import processes
    from processes import Process, play, side_by_side
    import turns
    import work_actions

ROUNDS = int(os.environ.get("CITEBASE_ROUNDS", 40))  # many more by hand: CITEBASE_ROUNDS=3000 python -m unittest ...
FIRST = {**{k: v for k, v in day.NEW.items() if k != "create_only"}, "todo": [{"step": "First", "status": "open"}],
         "runs": [{"snapshot": "first", "prompt_id": "q1", "platform": "chatgpt", "mentioned": True, "cited": False}]}


def answer(at, engine, text):
    return {"snapshot": "round", "prompt_id": "q1", "platform": engine, "mentioned": True, "cited": False, "answer_text": text,
            "answered_at": f"2026-12-25T01:{at:02d}:00Z", "date": "2026-12-25"}


def work(operation, **data):
    return "project_work", {"project": "shop", "operation": operation, "data": data}


def save(**sent):
    return "save_results", {"project": "shop", **sent}


class SideBySide(day.FirstDay):
    def records(self, name=day.HOME):
        store = self.account.named(name)
        return store.records if store else {}

    @property
    def meta(self):
        return self.records()["p.shop.meta"]

    def ops(self, n=1):
        """name -> (request, is it there afterwards). Two different ones never touch the same value on purpose."""
        home, meta = self.records, lambda: self.meta
        texts = lambda: json.dumps([r["answer_ref"] for r in home().get("p.shop.runs.round", [])])
        return {
            "name": (work("project_rename", name=f"List name {n}"), lambda: meta().get("label") == f"List name {n}"),
            "country": (save(settings={"country": "de"}), lambda: meta()["settings"]["country"] == "de"),
            "site check": (save(audit={**day.AUDIT, "health_score": n}), lambda: meta()["last_audit"]["health_score"] == n),
            "to-do": (save(todo=[{"step": f"Job {n}", "status": "open"}]), lambda: f"Job {n}" in [t["step"] for t in meta()["todo"]]),
            "change": (save(experiments=[{"action": f"Change {n}", "date": "2026-12-01"}]),
                       lambda: f"Change {n}" in [e["action"] for e in home().get("p.shop.experiments", [])]),
            "answers": (save(runs=[answer(n, "chatgpt", f"Answer {n}")], append=True),
                        lambda: "round" in meta()["snapshots"] and any(r["answered_at"] == f"2026-12-25T01:{n:02d}:00Z" for r in home()["p.shop.runs.round"])
                        and len(set(json.loads(texts()))) == len(json.loads(texts()))),
            "positions": (save(ranks=[{"keyword": f"word {n}", "engine": "google", "position": 3}]),
                          lambda: any(f"word {n}" in [r["keyword"] for r in v["rows"]] for k, v in home().items() if ".signal.ranks." in k)),
            "competitor": (work("business_save", expected_revision=0, source="person", business={"summary": "Plants.", "rivals": [{"name": "Hill"}]}),
                           lambda: "Hill" in meta()["brand"]["competitors"]),
            "questions": (work("questions_update", add=["Which shop is new?"], revision=0),
                          lambda: "Which shop is new?" in [q["prompt"] for q in home()["p.shop.panel"]]),
        }

    async def begin(self):
        self.assertIsNone(await Process("before").ask("save_results", FIRST))

    def played(self, act, **options):
        """A new account with one saved project; then `act(made)` in made-up time, with whatever processes it starts."""
        async def scene():
            with side_by_side(self.account, **options) as made:
                await self.begin()
                await asyncio.sleep(5)
                return await act(made)
        self.account = apify_account.Account()
        return play(scene)

    def pairs(self):
        first, second = self.ops(1), self.ops(2)
        for one in first:
            for two in second:
                if one < two or one == two and one in ("to-do", "change", "answers", "positions"):
                    yield one, two, first[one], second[two]


    def begin_at(self, call, one, two):
        """Another process sends `two` as the first one makes its `call`-th call for `one`. (both answers, the first's number of calls)"""
        async def act(_):
            first, started = Process("first"), asyncio.Event()
            first.before_call[call] = started.set

            async def mine():
                try:
                    return await first.ask(*one)
                finally:
                    started.set()  # it needed fewer calls this time

            async def other():
                await started.wait()
                return await Process("second").ask(*two)
            return *await asyncio.gather(mine(), other()), len(first.calls)
        return self.played(act, seed=call)


class NothingIsLost(SideBySide):
    def test_whatever_two_processes_save_in_the_same_second_is_there(self):
        for one, two, (asked, there), (also, too) in self.pairs():
            for gap in (0, 0.4, 1.1):
                with self.subTest(one, two=two, gap=gap):
                    async def act(_):
                        async def check():
                            await asyncio.sleep(gap)
                            return await Process("check", signed_in=False).ask(*also)
                        person = Process("person")
                        if also[0] == "project_work":  # an automatic check does not do these: a second dashboard process does
                            return await asyncio.gather(person.ask(*asked), Process("second").ask(*also))
                        return await asyncio.gather(person.ask(*asked), check())
                    self.assertEqual(self.played(act, seed=gap), [None, None])
                    self.assertTrue(there(), one)
                    self.assertTrue(too(), two)
                    self.assertIn("First", [t["step"] for t in self.meta["todo"]])

    def test_what_the_other_process_saved_a_moment_ago_is_not_overwritten(self):
        """Apify answers fast, and still hands out the record from before that save."""
        for one, two, (asked, there), (also, too) in self.pairs():
            async def act(_):
                first = asyncio.create_task(Process("first").ask(*asked))
                await asyncio.sleep(0.05)
                return await first, await Process("second").ask(*also)
            with self.subTest(one, two=two):
                self.assertEqual(self.played(act, latency=lambda _: 0.005, stale=1), (None, None))
                self.assertTrue(there(), one)
                self.assertTrue(too(), two)

    def test_the_second_save_may_begin_at_any_call_of_the_first(self):
        for one, two in (("country", "answers"), ("answers", "name"), ("site check", "competitor"), ("competitor", "to-do")):
            (asked, there), (also, too) = self.ops(1)[one], self.ops(2)[two]

            total = self.begin_at(1, asked, also)[2]
            for call in range(1, total + 1):
                with self.subTest(one, two=two, call=call):
                    self.assertEqual(self.begin_at(call, asked, also)[:2], (None, None))
                    self.assertTrue(there() and too())

    def test_a_process_that_dies_at_any_call_costs_the_next_save_nothing_but_a_moment(self):
        for one, two in (("country", "answers"), ("answers", "change")):
            (asked, _), (also, too) = self.ops(1)[one], self.ops(2)[two]

            def dies(at, answered=False):
                async def act(_):
                    first = Process("first", dies_at=at, answered=answered)
                    await first.ask(*asked)
                    began = asyncio.get_running_loop().time()
                    said = await Process("second").ask(*also)
                    return said, asyncio.get_running_loop().time() - began, len(first.calls)
                return self.played(act, seed=at or 0)
            for call in range(1, dies(None)[2] + 1):
                for answered in (False, True):
                    with self.subTest(one, two=two, call=call, answered=answered):
                        said, seconds, _ = dies(call, answered)
                        self.assertIsNone(said)
                        self.assertLess(seconds, turns.LEASE + 10)
                        self.assertTrue(too())
                        self.assertIn("First", [t["step"] for t in self.meta["todo"]])

    def test_of_two_first_saves_in_two_processes_one_project_comes_out_whole(self):
        new, other = day.NEW, {**day.NEW, "brand": {**day.NEW["brand"], "competitors": ["Other"]}, "panel": day.NEW["panel"][:2]}
        for seed in range(12):
            for gap in (0, 0.5, 2):
                with self.subTest(seed=seed, gap=gap):
                    self.account = apify_account.Account()

                    async def scene():
                        with side_by_side(self.account, seed=seed):
                            async def second():
                                await asyncio.sleep(gap)
                                return await Process("two").ask("save_results", other)
                            return await asyncio.gather(Process("one").ask("save_results", new), second())
                    said = play(scene)
                    self.assertEqual(sorted(s is None for s in said), [False, True], said)
                    won = (new, other)[said.index(None)]
                    self.assertEqual(self.meta["brand"]["competitors"], won["brand"]["competitors"])
                    self.assertEqual([q["prompt"] for q in self.records()["p.shop.panel"]], [q["prompt"] for q in won["panel"]])

    def test_saves_in_any_order_with_processes_that_die(self):
        """The long run. Everything that was called saved is there, once; what was refused is not."""
        for seed in range(ROUNDS):
            with self.subTest(seed=seed):
                chance, kinds = random.Random(seed), list(self.ops())
                requests, fields = [], set()
                for n in range(1, chance.randint(3, 7)):
                    kind = chance.choice([k for k in kinds if k not in fields])
                    if kind not in ("to-do", "change", "answers", "positions"):
                        fields.add(kind)  # a value has one writer, so it is clear what should be there
                    requests.append((kind, n))

                async def act(_):
                    crew = [Process(f"p{i}", dies_at=chance.randint(1, 60) if chance.random() < 0.25 else None, answered=chance.random() < 0.5)
                            for i in range(3)]
                    plan = [(chance.choice(crew), chance.uniform(0, 4), *request) for request in requests]

                    async def one(process, wait, kind, n):
                        await asyncio.sleep(wait)
                        return kind, n, await process.ask(*self.ops(n)[kind][0])
                    return await asyncio.gather(*(one(*each) for each in plan))
                for kind, n, said in self.played(act, seed=seed, latency=lambda c: c.uniform(1, 4) if c.random() < 0.02 else c.uniform(0.01, 0.2)):
                    if said is None:
                        self.assertTrue(self.ops(n)[kind][1](), (kind, n))
                    elif said:
                        self.assertEqual(said, turns.BUSY, (kind, n))
                        self.assertFalse(self.ops(n)[kind][1](), (kind, n))
                self.assertIn("First", [t["step"] for t in self.meta["todo"]])
                rows = self.records().get("p.shop.runs.round", [])
                self.assertEqual(len(rows), len({r["answered_at"] for r in rows}))


    def test_two_reviews_of_the_same_round_are_both_kept(self):
        async def act(_):
            self.assertIsNone(await Process("before").ask(*save(runs=[answer(1, "chatgpt", "Shop Co is old. Shop Co is red.")])))
            ref = self.records()["p.shop.runs.round"][0]["answer_ref"]
            reviews = [save(fact_checks={"snapshot": "round", "claims": [{"answer_id": ref, "quote": quote, "verdict": "unverified"}]})
                       for quote in ("Shop Co is old", "Shop Co is red")]
            return await asyncio.gather(*(Process(f"p{i}").ask(*review) for i, review in enumerate(reviews)))
        for seed in range(5):
            self.assertEqual(self.played(act, seed=seed), [None, None])
            kept = next(v for k, v in self.records(day.PRIVATE).items() if ".facts." in k)
            self.assertEqual({c["quote"] for c in kept}, {"Shop Co is old", "Shop Co is red"})


class TwoHalvesInTwoProcesses(SideBySide):
    """An account from before 0.5.17: the first request of every process brings its two stores together."""

    async def begin(self):
        await super().begin()
        first = list(self.account.stores.values())
        self.account.stores.clear()
        self.account.queues.clear()
        self.assertIsNone(await Process("later").ask("save_results", {**FIRST, "project": "cafe"}))
        for store in self.account.stores.values():
            store.name = {day.HOME: day.SECOND, day.PRIVATE: day.PRIVATE_SECOND}[store.name]
        self.account.stores.update({store.id: store for store in first})
        self.person_made()
        day.work_halves._finished.clear()

    def test_a_change_or_a_delete_is_not_undone_by_the_copy_of_another_process(self):
        look, name, gone = ("get_history", {}), self.ops()["name"][0], work("project_delete", confirm="shop")
        for change in (name, gone):
            for one, two in ((look, change), (change, look)):
                for call in range(1, self.begin_at(1, one, two)[2] + 1, 2):
                    with self.subTest(change[1]["operation"], first=one[0], call=call), \
                            mock.patch.object(day.work_halves, "together", lambda used, name: used.store_name == name), \
                            mock.patch.object(day.work_halves, "_finished", set()):
                        said = self.begin_at(call, one, two)[:2]
                        self.assertEqual(said, (None, None))
                        shop = {k for store in self.account.stores.values() for k in store.records if k.startswith("p.shop.")}
                        self.assertEqual(self.records(day.SECOND)["p.shop.meta"].get("label") if change is name else shop,
                                         "List name 1" if change is name else set())


    def test_a_slow_copy_does_not_undo_what_was_changed_or_deleted_meanwhile(self):
        copy = day.work_halves._copy

        async def slow(first, used, keys):
            if processes._where.get().name == "first":
                await asyncio.sleep(15)
            return await copy(first, used, keys)
        with mock.patch.object(day.work_halves, "together", lambda used, name: used.store_name == name), \
                mock.patch.object(day.work_halves, "_copy", slow):
            for change in (self.ops()["name"][0], work("project_delete", confirm="shop")):
                for call in range(1, 24):
                    with self.subTest(change[1]["operation"], call=call), mock.patch.object(day.work_halves, "_finished", set()):
                        self.assertEqual(self.begin_at(call, ("get_history", {}), change)[:2], (None, None))
                        shop = {k: v for store in self.account.stores.values() for k, v in store.records.items() if k.startswith("p.shop.")}
                        self.assertEqual("List name 1" if shop else None, self.records(day.SECOND).get("p.shop.meta", {}).get("label"))
                        self.assertEqual(bool(shop), change[1]["operation"] == "project_rename")


class ADeleteElsewhere(SideBySide):
    def left(self):
        return sorted(f"{store.name}: {key}" for store in self.account.stores.values() for key in store.records if ".shop." in key or key.startswith("p.shop"))

    def test_a_project_deleted_in_one_process_never_comes_back_from_another(self):
        """At whichever call of the save the delete begins, and at whichever call of the delete the save begins."""
        gone = work("project_delete", confirm="shop")
        private = {"goal": work("brief_save", goal="LATE", expected_revision=0), "job": work("action_save", title="LATE"),
                   "research": work("research_import", expected_revision=0, source="x", observed_at="2026-12-25", keywords=[{"term": "late", "search_volume": 5}]),
                   "check": work("check_job_save", job={"at": "2026-12-25T01:00:00.000Z", "round": "late", "append": False, "runs": [],
                                                           "start_state": "starting", "import_state": None})}
        for name in ("site check", "answers", "positions", "name", "competitor", "questions", *private):
            asked = private.get(name) or self.ops()[name][0]
            self.assertIsNone(self.played(lambda _: Process("alone").ask(*asked)), f"{name} is fine while the project is there")
            for one, two in ((asked, gone), (gone, asked)):
                for call in range(1, self.begin_at(1, one, two)[2] + 1, 1 if one is asked else 3):
                    with self.subTest(name, first="save" if one is asked else "delete", call=call):
                        said = self.begin_at(call, one, two)[:2]
                        deleted, saved = said if one is gone else reversed(said)
                        self.assertIsNone(deleted)
                        if saved is None and self.left():  # it came when the project was gone: a new one, with nothing of the old
                            self.assertNotIn("todo", self.meta)
                            self.assertNotIn("p.shop.panel", self.records())
                        else:
                            self.assertEqual(self.left(), [])


    def test_what_was_read_on_the_website_is_not_kept_for_a_project_deleted_meanwhile(self):
        import work_onboarding

        async def read(be, project, state, *_):
            await asyncio.sleep(2)  # a website takes a while, and nobody has to wait for that
            return {**state, "questions_edited": True}
        asked, gone = work("onboarding_suggest", revision=0), work("project_delete", confirm="shop")
        with mock.patch.object(work_onboarding, "suggest", read):
            self.assertIsNone(self.played(lambda _: Process("alone").ask(*asked)))
            for call in range(1, self.begin_at(1, asked, gone)[2] + 1):
                with self.subTest(call=call):
                    _, deleted, _ = self.begin_at(call, asked, gone)
                    self.assertEqual((deleted, self.left()), (None, []))

    def test_a_note_of_a_running_check_does_not_outlive_the_project(self):
        async def noted():
            processes._where.set(Process("check", signed_in=False))
            day.work_auth._request.set(None)
            be = await day.storage.get_backend()
            for n in range(6):
                await history.note(be, "shop", f"p.shop.scheduled-runs.{n}", {"run": n})
                await asyncio.sleep(1.1)
        gone = 0
        for seed in range(60):
            async def act(_):
                return await asyncio.gather(Process("person").ask(*work("project_delete", confirm="shop")), asyncio.create_task(noted()), return_exceptions=True)
            with self.subTest(seed=seed):
                deleted, stopped = self.played(act, seed=seed, latency=lambda c: c.uniform(0.01, 0.3), stale=0)
                if deleted is None:
                    gone += 1
                    self.assertIn(str(stopped), (history.DELETED, "None"), "it may have had its last note before the delete was done")
                    self.assertEqual(self.left(), [])
                else:  # a note came in at every look: said so, and the project is still there to delete again
                    self.assertIn("stays on your list", deleted)
                    self.assertIn("citebase-projects: p.shop.meta", self.left())
        self.assertGreater(gone, 40)


class Turns(SideBySide):
    def test_a_save_that_gets_no_turn_says_so_and_can_be_sent_again(self):
        async def act(_):
            begun, over = asyncio.Event(), asyncio.Event()

            async def long():
                processes._where.set(Process("long"))
                async with day.work_auth.legacy_scope("save_results", {}):
                    async with history.saving(await day.storage.get_backend(), "shop"):
                        begun.set()
                        await over.wait()
            running = asyncio.create_task(long())
            await begun.wait()
            person, (request, there) = Process("person"), self.ops()["to-do"]
            refused = await person.ask(*request)
            absent = not there()
            over.set()
            await running
            return refused, absent, await person.ask(*request), there()
        self.assertEqual(self.played(act), (turns.BUSY, True, None, True))
        self.assertNotRegex(turns.BUSY + turns.TOO_SLOW, "(?i)apify token|lock|queue|process|!")

    def alone(self, seconds, *, silent=False):
        """One process holds a turn for `seconds`; another one asks for one. (what the first was told, when each began and ended)"""
        async def act(_):
            log, loop, plain = [], asyncio.get_running_loop(), apify_account.Handle.add_request

            async def add(handle, request):
                if silent and ".beat." in request["uniqueKey"]:
                    raise ConnectionError("no answer")
                return await plain(handle, request)

            async def hold(name, wait, length):
                processes._where.set(Process(name))
                await asyncio.sleep(wait)
                async with day.work_auth.legacy_scope("save_results", {}):
                    be = await day.storage.get_backend()
                    try:
                        async with turns.turn(be, "shop", 500):
                            log.append((name, "began", loop.time()))
                            try:
                                await asyncio.sleep(length)
                            finally:
                                log.append((name, "ended", loop.time()))
                    except ValueError as said:
                        return str(said)
            with mock.patch.object(apify_account.Handle, "add_request", add):
                said = await asyncio.gather(hold("long", 0, seconds), hold("next", 5, 1))
            return said, log
        return self.played(act)

    def test_a_long_save_keeps_its_turn(self):
        said, log = self.alone(200)
        self.assertEqual((said, [entry[:2] for entry in log]),
                         ([None, None], [("long", "began"), ("long", "ended"), ("next", "began"), ("next", "ended")]))

    def test_signs_of_life_whose_answers_are_lost_do_not_let_two_save_at_once(self):
        """Apify has the sign, the process only hears so much later: counted from then, two would save at the same time."""
        async def act(_):
            log, loop, plain = [], asyncio.get_running_loop(), apify_account.Handle.add_request
            heard_from = loop.time() + 29

            async def add(handle, request):
                if ".beat." in request["uniqueKey"] and loop.time() > heard_from + 5:
                    raise ConnectionError("nothing arrives any more")
                reply = await plain(handle, request)
                if ".beat." in request["uniqueKey"] and loop.time() < heard_from:
                    raise ConnectionError("the answer was lost")
                return reply

            async def hold(name, wait, length):
                processes._where.set(Process(name))
                await asyncio.sleep(wait)
                async with day.work_auth.legacy_scope("save_results", {}):
                    be = await day.storage.get_backend()
                    with contextlib.suppress(ValueError):
                        async with turns.turn(be, "shop", 500):
                            log.append((name, "began"))
                            try:
                                await asyncio.sleep(length)
                            finally:
                                log.append((name, "ended"))
            with mock.patch.object(apify_account.Handle, "add_request", add), mock.patch.object(turns, "BEAT", 9.9):
                await asyncio.gather(hold("long", 0, 200), hold("next", 5, 1))
            return log
        self.assertEqual(self.played(act, latency=lambda _: 0.01), [("long", "began"), ("long", "ended"), ("next", "began"), ("next", "ended")])

    def test_a_turn_whose_answer_was_lost_is_used_all_the_same(self):
        for name in ("turn", "done"):
            async def act(_):
                plain, lost = apify_account.Handle.add_request, []

                async def add(handle, request):
                    reply = await plain(handle, request)
                    if f".{name}." in request["uniqueKey"] and not reply.was_already_present and not lost:
                        lost.append(1)
                        raise ConnectionError("the answer was lost")
                    return reply
                began = asyncio.get_running_loop().time()
                with mock.patch.object(apify_account.Handle, "add_request", add):
                    said = await Process("one").ask(*self.ops(1)["to-do"][0])
                return said, await Process("two").ask(*self.ops(2)["to-do"][0]), asyncio.get_running_loop().time() - began, lost
            with self.subTest(name):
                one, two, seconds, lost = self.played(act)
                self.assertEqual((one, two, lost), (None, None, [1]))
                self.assertLess(seconds, 20)

    def test_a_save_that_apify_does_not_hear_any_more_stops_before_anybody_else_begins(self):
        said, log = self.alone(200, silent=True)
        self.assertEqual(said, [turns.TOO_SLOW, None])
        self.assertEqual([entry[:2] for entry in log], [("long", "began"), ("long", "ended"), ("next", "began"), ("next", "ended")])
        self.assertGreaterEqual(log[2][2] - log[1][2], 10, "time for a write that was on its way")

    def test_an_older_engine_beside_it_never_makes_a_save_wait_or_fail(self):
        for seed in range(6):
            async def act(_):
                return await asyncio.gather(Process("old", older=True).ask(*self.ops(1)["to-do"][0]), Process("new").ask(*self.ops(2)["site check"][0]))
            self.assertEqual(self.played(act, seed=seed), [None, None])

    def test_what_a_save_costs(self):
        """Calls to Apify for the turn itself: three for a process's first one, two for the next ones."""
        async def act(made):
            person, counts = Process("person"), []
            for n in (1, 2, 3):
                start = len(made)
                self.assertIsNone(await person.ask(*self.ops(n)["to-do"][0]))
                counts.append([call for _, call in made[start:]])
            return counts
        with mock.patch.object(turns, "turn", lambda *_: processes.no_turn()):
            plain = self.played(act)
        with_turns = self.played(act)
        self.assertEqual(len(with_turns[1]) - len(plain[1]), 2)
        self.assertEqual(len(with_turns[2]) - len(plain[2]), 2)
        self.assertLess(len(with_turns[0]) - len(plain[0]), 35)

    def test_the_newest_turn_is_found_however_many_there_were(self):
        for taken in (0, 1, 2, 3, 11, 12, 13, 100, 2047, 2048, 2049, 5000):
            for known in {0, 1, taken // 2, taken}:
                if known > taken:
                    continue
                asked, rounds = [], []

                class Queue(turns.Turn):
                    def __init__(self):
                        pass

                    async def receipt(self, name):
                        asked.append(name)
                        await asyncio.sleep(0.1)
                        return int(name.split(".")[1]) <= taken

                async def scene():
                    found = await Queue().newest(known)
                    rounds.append(asyncio.get_running_loop().time() / 0.1)
                    return found
                self.assertEqual(play(scene), taken)
                self.assertLess(rounds[0], 9)

    def test_a_turn_that_apify_does_not_hand_out_yet_counts_as_going_on(self):
        """Apify says a turn is taken a moment before it can be read. The next save waits, and does not stop with an error."""
        asked = []

        class Queue(turns.Turn):
            def __init__(self):
                self.heard, self.process = (0, 0, None), None

            async def receipt(self, name):
                asked.append(name)
                return ("token", "process", turns._now().isoformat()) if name == "turn.4" and asked.count("turn.4") > 1 else None

        async def scene():
            queue = Queue()
            self.assertIsNone(await queue.end_of(4))
            self.assertIsNone(await queue.end_of(4))
            self.assertEqual(queue.heard[0], 4)
        play(scene)

    def test_a_queue_that_somebody_removed_in_apify_is_made_again(self):
        async def act(_):
            person = Process("person")
            self.assertIsNone(await person.ask(*self.ops(1)["to-do"][0]))
            self.account.queues.pop(self.account.named(day.TURNS).id)
            return await person.ask(*self.ops(2)["to-do"][0]), await Process("other").ask(*self.ops(3)["to-do"][0])
        self.assertEqual(self.played(act), (None, None))
        self.assertEqual([t["step"] for t in self.meta["todo"]], ["First", "Job 1", "Job 2", "Job 3"])

    def test_a_question_or_a_page_never_takes_a_turn(self):
        async def act(made):
            # The first look at the to-dos gives the older ones a record of their own. After that a page only reads.
            await Process("page").ask(*work("actions_list"))
            for request in (("get_history", {"project": "shop"}), ("get_history", {}), work("brief_get"), work("business_get"),
                            work("onboarding_get"), work("research_get"), work("actions_list"), work("digest_get"), work("prospects_list")):
                await Process("page").ask(*request)
            return [call for _, call in made if call == "add_request"]

        async def nothing(made):
            self.assertIsNone(await Process("page").ask(*work("actions_list")))
            return [call for _, call in made if call == "add_request"]
        before = self.played(nothing)
        self.assertEqual(self.played(act), before)

    def test_a_page_opens_while_a_save_waits_for_another_process(self):
        """A process died in the middle of a save, so the next save of the project waits for its turn to run out."""
        async def act(_):
            await Process("dies", dies_at=24).ask(*save(todo=[{"step": "Second", "status": "open"}]))
            page, began = Process("page"), asyncio.get_running_loop().time()
            saving = asyncio.create_task(page.ask(*save(todo=[{"step": "Third", "status": "open"}])))
            await asyncio.sleep(1)
            for name in ("actions_list", "digest_get", "onboarding_get", "business_get", "research_get", "prospects_list", "schedule_list"):
                self.assertIsNone(await page.ask(*work(name)))
            opened = asyncio.get_running_loop().time() - began
            self.assertFalse(saving.done(), "the save still waits")
            self.assertIsNone(await saving)
            return opened
        self.assertLess(self.played(act), 30)


if __name__ == "__main__":
    unittest.main()
