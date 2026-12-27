"""Release 6: one reading of a project for a whole page, and saved versions that are not fetched twice."""
import asyncio
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "scripts"), str(ROOT / "connector")]

import history  # noqa: E402
import kept_records  # noqa: E402
import send_log  # noqa: E402
import shared_reads  # noqa: E402
import storage  # noqa: E402
import work_actions  # noqa: E402


class Slow(storage.MemoryBackend):
    """The memory store with a name of its own, like a real account's, that counts what is read."""
    def __init__(self, name="store-a"):
        super().__init__()
        self.project_store_id, self.reads = name, []

    async def get(self, key):
        self.reads.append(key)
        await asyncio.sleep(0.005)
        return await super().get(key)

    async def set(self, key, value, content_type=None):
        with storage.changing():
            await asyncio.sleep(0.005)
            await super().set(key, value)


ROW = {"snapshot": "june", "prompt_id": "q1", "platform": "chatgpt", "run": 1, "mentioned": 1, "answer": "Acme"}


def project():
    rows = [dict(ROW)]
    return {"slug": "acme", "meta": {"brand": {"name": "Acme"}}, "panel": [{"prompt_id": "q1"}], "runs": rows, "silent": [],
            "asked": {"runs": rows, "panel": [{"prompt_id": "q1"}]}, "audits": []}


class OneReading(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        shared_reads._readings.clear()
        shared_reads._trends.clear()
        self.be, self.loads = Slow(), 0
        token = storage._read_only.set(True)
        self.addCleanup(storage._read_only.reset, token)

    async def load(self):
        self.loads += 1
        await asyncio.sleep(0.02)
        return project()

    def ask(self):
        return shared_reads.project(self.be, "acme", self.load)

    async def test_nine_questions_read_once(self):
        found = await asyncio.gather(*(self.ask() for _ in range(9)))
        self.assertEqual(self.loads, 1)
        for one in found:
            self.assertEqual(one, project())
            self.assertIs(one["runs"][0], one["asked"]["runs"][0])

    async def test_nobody_sees_what_another_question_changed(self):
        first, second = await asyncio.gather(self.ask(), self.ask())
        first["runs"][0]["mentioned"] = 0
        first["meta"]["brand"]["name"] = "Changed"
        first["runs"].clear()
        self.assertEqual(second, project())
        self.assertEqual(await self.ask(), project())

    async def test_after_a_save_it_reads_again(self):
        await self.ask()
        storage._read_only.set(False)
        await self.be.set("p.acme.meta", {})
        storage._read_only.set(True)
        await self.ask()
        self.assertEqual(self.loads, 2)

    async def test_the_vote_that_makes_a_version_count_is_a_change_too(self):
        class Queue:
            async def add_request(queue, request):
                await asyncio.sleep(0.03)
                return type("Added", (), {"was_already_present": False})()
        saved = work_actions.RevisionStore.__new__(work_actions.RevisionStore)
        saved.queue = Queue()
        storage._read_only.set(False)
        vote = asyncio.ensure_future(saved.commit("slot", "a" * 32))
        await asyncio.sleep(0.005)
        storage._read_only.set(True)
        running = asyncio.ensure_future(self.ask())  # begins before the vote is counted
        await asyncio.gather(vote, running)
        await self.ask()
        self.assertEqual(self.loads, 2)

    async def test_a_save_that_ends_while_it_reads_counts_too(self):
        with storage.changing():
            running = asyncio.ensure_future(self.ask())
            await asyncio.sleep(0.005)
        await self.ask()
        await running
        self.assertEqual(self.loads, 2)

    async def test_a_moment_later_it_reads_again(self):
        await self.ask()
        next(iter(shared_reads._readings.values())).done -= shared_reads.MOMENT
        await self.ask()
        self.assertEqual(self.loads, 2)

    async def test_a_slow_reading_can_be_joined_but_not_for_ever(self):
        first = asyncio.ensure_future(self.ask())
        await asyncio.sleep(0.005)
        reading = next(iter(shared_reads._readings.values()))
        reading.began -= shared_reads.LONGEST - 1
        second = asyncio.ensure_future(self.ask())
        await asyncio.sleep(0)
        reading.began -= 1
        third = asyncio.ensure_future(self.ask())
        await asyncio.gather(first, second, third)
        self.assertEqual(self.loads, 2)

    async def test_contacts_are_shared_as_whole_copies(self):
        async def load():
            self.loads += 1
            await asyncio.sleep(0.01)
            return [{"id": 1, "notes": ["a"]}], []
        one, two = await asyncio.gather(*(shared_reads.contacts(self.be, "acme", load) for _ in range(2)))
        one[0][0]["notes"].append("b")
        self.assertEqual((self.loads, two), (1, ([{"id": 1, "notes": ["a"]}], [])))

    async def test_a_request_that_may_save_never_shares(self):
        await self.ask()
        storage._read_only.set(False)
        await self.ask()
        self.assertEqual(self.loads, 2)

    async def test_two_accounts_never_share(self):
        await self.ask()
        self.be = Slow("store-b")
        await self.ask()
        self.assertEqual(self.loads, 2)

    async def test_when_the_first_one_fails_the_others_read_for_themselves(self):
        calls = 0

        async def load():
            nonlocal calls
            calls += 1
            await asyncio.sleep(0.01)
            if calls == 1:
                raise RuntimeError("the connection of the first question ended")
            return project()
        found = await asyncio.gather(*(shared_reads.project(self.be, "acme", load) for _ in range(4)), return_exceptions=True)
        self.assertIsInstance(found[0], RuntimeError)
        self.assertEqual(found[1:], [project()] * 3)

    async def test_the_reading_goes_on_when_the_first_person_leaves(self):
        first = asyncio.ensure_future(self.ask())
        await asyncio.sleep(0.005)
        second = asyncio.ensure_future(self.ask())
        await asyncio.sleep(0)
        first.cancel()
        self.assertEqual(await second, project())
        self.assertEqual(self.loads, 1)

    async def test_the_trend_is_worked_out_once_and_given_as_copies(self):
        worked = []

        def work_out(data):
            worked.append(data)
            return [{"snapshot": "june", "context": {}}]
        one, two = await asyncio.gather(self.ask(), self.ask())
        a, b = await asyncio.gather(shared_reads.trend(one, work_out), shared_reads.trend(two, work_out))
        a[0]["context"]["x"] = 1
        self.assertEqual((len(worked), b), (1, [{"snapshot": "june", "context": {}}]))

    async def test_the_trend_is_kept_until_the_project_changes(self):
        worked, changed = [], False

        def work_out(data):
            worked.append(1)
            return [{"mentioned": data["runs"][0]["mentioned"]}]

        async def load():
            found = project()
            found["runs"][0]["mentioned"] = 0 if changed else 1
            return found

        async def open_page():
            shared_reads._readings.clear()
            return await shared_reads.trend(await shared_reads.project(self.be, "acme", load), work_out)
        first, again = await open_page(), await open_page()
        self.assertEqual((first, again, len(worked)), ([{"mentioned": 1}], [{"mentioned": 1}], 1))
        changed = True
        self.assertEqual((await open_page(), len(worked)), ([{"mentioned": 0}], 2))

    async def test_the_real_loader_goes_through_it(self):
        storage._read_only.set(False)
        await self.be.set("p.acme.meta", {"brand": {"name": "Acme"}, "snapshots": {}})
        storage._read_only.set(True)
        token = storage._caller_backend.set(self.be)
        self.addCleanup(storage._caller_backend.reset, token)
        self.be.reads.clear()
        await asyncio.gather(*(history.load_project("acme") for _ in range(5)))
        self.assertEqual(self.be.reads.count("p.acme.meta"), 1)


class KeptVersions(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.addCleanup(setattr, kept_records.kept, "size", 0)
        self.addCleanup(kept_records.kept.texts.clear)
        self.store = Slow()
        self.records = work_actions.RevisionStore(self.store, None, "m")
        for n in range(20):
            await self.records.set(f"acme.prospect.{n}", {"id": n, "revision": 1, "notes": ["a"]})
        self.store.reads.clear()

    def fresh(self):
        return work_actions.RevisionStore(self.store, None, "other")

    async def test_the_second_open_fetches_nothing(self):
        first = await self.fresh().records("acme.prospect.")
        self.assertEqual(len(self.store.reads), 20)
        first[0]["notes"].append("changed by one page")
        second = await self.fresh().records("acme.prospect.")
        self.assertEqual(len(self.store.reads), 20)
        self.assertEqual(second[0]["notes"], ["a"])

    async def test_two_pages_at_once_fetch_each_record_once(self):
        one, two = await asyncio.gather(self.fresh().records("acme.prospect."), self.fresh().records("acme.prospect."))
        self.assertEqual(one, two)
        self.assertEqual(len(self.store.reads), 20)

    async def test_an_edit_is_seen_at_once(self):
        await self.fresh().records("acme.prospect.")
        await self.fresh().set("acme.prospect.3", {"id": 3, "revision": 2, "notes": ["b"]})
        self.assertEqual((await self.fresh().get("acme.prospect.3"))["notes"], ["b"])
        found = {row["id"]: row["notes"] for row in await self.fresh().records("acme.prospect.")}
        self.assertEqual((len(found), found[3]), (20, ["b"]))

    async def test_a_version_that_never_won_is_not_kept(self):
        await self.store.set("acme.prospect.5.v.000000000002." + "e" * 32, {"id": 5, "revision": 2, "notes": ["staged"]})
        for _ in range(2):
            found = {row["id"]: row["notes"] for row in await self.fresh().records("acme.prospect.")}
            self.assertEqual(found[5], ["a"])

    async def test_a_deleted_record_is_gone(self):
        await self.fresh().records("acme.prospect.")
        for name in await self.store.keys("acme.prospect.7."):
            await self.store.delete(name)
        self.assertIsNone(await self.fresh().get("acme.prospect.7"))
        await self.fresh().forget(work_actions.tag("acme.prospect.7.v.000000000001"))
        self.assertFalse(any(key[0] == "store-a" for key in kept_records.kept.texts))

    async def test_another_account_with_the_same_names_gets_its_own(self):
        await self.fresh().records("acme.prospect.")
        other = Slow("store-b")
        theirs = work_actions.RevisionStore(other, None, "m")
        await theirs.set("acme.prospect.3", {"id": 3, "revision": 1, "notes": ["theirs"]})
        self.assertEqual((await theirs.get("acme.prospect.3"))["notes"], ["theirs"])

    async def test_memory_has_a_limit(self):
        shelf = kept_records.Kept()
        for n in range(1000):
            shelf.keep("s", str(n), {"text": "x" * 60_000})
        self.assertLessEqual(shelf.size, kept_records.ROOM)
        self.assertEqual(shelf.size, sum(map(len, shelf.texts.values())))
        shelf.keep("s", "large", {"text": "x" * kept_records.LARGEST})
        self.assertIsNone(shelf.find("s", ["large"]))

    async def test_a_name_that_is_not_in_the_list_costs_no_read(self):
        records = type("Records", (), {"__init__": lambda self, private, revisions: self.__dict__.update(private=private, revisions=revisions)})
        listed = await send_log.listed(records(self.store, self.fresh()), "acme.prospect.", "suppressed.")
        self.store.reads.clear()
        self.assertIsNone(await listed.private.get("acme.prospect.3.citation"))
        self.assertIsNone(await listed.private.get("suppressed.nobody"))
        self.assertEqual(self.store.reads, [])
        await listed.private.get("account.sending")  # outside the list: asked
        self.assertEqual(self.store.reads, ["account.sending"])


class Pooled(unittest.IsolatedAsyncioTestCase):
    async def test_order_width_and_errors(self):
        live = most = 0

        async def job(n):
            nonlocal live, most
            live += 1
            most = max(most, live)
            await asyncio.sleep(0.001 * (n % 3))
            live -= 1
            if n == 77:
                raise ValueError("broken")
            return n
        self.assertEqual(await kept_records.pooled([lambda n=n: job(n) for n in range(50)], 5), list(range(50)))
        self.assertEqual(most, 5)
        self.assertEqual(await kept_records.pooled([], 5), [])
        with self.assertRaisesRegex(ValueError, "broken"):
            await kept_records.pooled([lambda n=n: job(n) for n in range(70, 90)], 5)


if __name__ == "__main__":
    unittest.main()
