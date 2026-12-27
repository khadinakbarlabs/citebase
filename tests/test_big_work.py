"""The counting of a big project takes turns, so a small one next to it is answered at once."""

import asyncio
import contextvars
import pathlib
import sys
import threading
import time
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "connector"))
import big_work  # noqa: E402

BIG, SMALL = ({"runs": [{}] * n} for n in (big_work.BIG, big_work.BIG - 1))


class BigWorkTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.lock, self.busy, self.most = threading.Lock(), 0, 0

    def work(self, answer):
        with self.lock:
            self.busy += 1
            self.most = max(self.most, self.busy)
        time.sleep(.03)
        with self.lock:
            self.busy -= 1
        return answer

    async def test_big_ones_take_turns(self):
        found = await asyncio.gather(*(big_work.count(BIG, self.work, n) for n in range(4)))
        self.assertEqual((found, self.most), ([0, 1, 2, 3], 1))

    async def test_a_small_one_waits_for_no_big_one(self):
        gate = threading.Event()
        held = asyncio.ensure_future(big_work.count(BIG, gate.wait, 5))
        self.assertEqual(await asyncio.wait_for(big_work.count(SMALL, self.work, "small"), 2), "small")
        self.assertFalse(held.done())
        gate.set()
        self.assertTrue(await held)

    async def test_answers_that_are_no_longer_tracked_count_too(self):
        self.assertEqual(big_work.size({"runs": [], "asked": {"runs": [{}] * 3}}), 3)

    async def test_the_work_knows_whose_request_it_is(self):
        whose = contextvars.ContextVar("whose")
        whose.set("mine")
        self.assertEqual(await big_work.count(BIG, whose.get), "mine")

    async def test_a_failure_reaches_the_one_who_asked_and_the_next_goes_on(self):
        with self.assertRaises(ZeroDivisionError):
            await big_work.count(BIG, lambda: 1 / 0)
        self.assertEqual(await big_work.count(BIG, self.work, "next"), "next")


if __name__ == "__main__":
    unittest.main()
