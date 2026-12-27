"""Saved versions this process read before, so opening a page again does not fetch them one by one from Apify again.

Only the elected version of a record is kept, under its full name "<record>.v.<number>.<token>". Such a version never
changes: an edit saves the next number under a new name. Whoever asks has just listed the names with their own access, so
a version that was deleted, or that belongs to somebody else, is never answered from here. What is asked for twice at the
same moment is fetched once. Kept as text, so nobody can change a kept record by changing the one they were given.
"""
from __future__ import annotations

import asyncio
from collections import OrderedDict
import json

ROOM = 24_000_000  # characters in all
LARGEST = 64_000  # one record. A bigger one (a project's research) is fetched each time.


class Kept:
    def __init__(self):
        self.texts: OrderedDict[tuple, str] = OrderedDict()
        self.size = 0
        self.under_way: dict[tuple, asyncio.Future] = {}

    def find(self, store_id, names):
        """The kept version among these names, or None."""
        for name in names:
            text = self.texts.get((store_id, name))
            if text is not None:
                self.texts.move_to_end((store_id, name))
                return json.loads(text)
        return None

    def keep(self, store_id, name, value):
        text = json.dumps(value, ensure_ascii=False)
        if len(text) > LARGEST or (store_id, name) in self.texts:
            return
        self.texts[(store_id, name)] = text
        self.size += len(text)
        while self.size > ROOM:
            self.size -= len(self.texts.popitem(last=False)[1])

    def drop(self, store_id):
        """Something of this store was removed: fetch all of it again."""
        for key in [key for key in self.texts if key[0] == store_id]:
            self.size -= len(self.texts.pop(key))

    async def together(self, key, find, load):
        """`load()`, unless somebody is already fetching the same record: then what they kept, if they kept any."""
        other = self.under_way.get(key)
        if other is not None and other.get_loop() is asyncio.get_running_loop():
            await asyncio.wait([other])
            found = find()
            if found is not None:
                return found
        mine = asyncio.get_running_loop().create_future()
        self.under_way[key] = mine
        try:
            return await load()
        finally:
            if self.under_way.get(key) is mine:
                del self.under_way[key]
            mine.set_result(None)


kept = Kept()


async def pooled(jobs, wide):
    """Many small reads, `wide` at a time: the next one starts as soon as one is done. Results in the order given."""
    jobs = list(jobs)
    out, turn = [None] * len(jobs), iter(range(len(jobs)))

    async def worker():
        for at in turn:
            out[at] = await jobs[at]()
    workers = [asyncio.ensure_future(worker()) for _ in range(min(wide, len(jobs)))]
    try:
        await asyncio.gather(*workers)
    finally:
        for task in workers:
            task.cancel()
    return out
