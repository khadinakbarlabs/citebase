"""One reading of a project for every question a page asks at the same moment.

Opening Home asks nine questions at once, and five of them need the whole project. Read five times, a big project fills
the engine's memory and keeps every other project waiting. So a question that comes while the project is being read, or
within a moment of that, gets the same reading. A question that comes after this process saved anything always reads
again. What another process saved can be read a moment later in any case (see turns.py), and MOMENT is not longer than that.
"""
from __future__ import annotations

import asyncio
from collections import OrderedDict
import hashlib
import pickle
from time import monotonic as clock

import big_work
import storage

MOMENT = 1.5  # seconds after a reading is done in which it still answers
LONGEST = 10  # seconds after it began in which a slow one can still be joined
ANSWERS = ("runs", "silent", "asked")  # the long part of a project


class Loaded(dict):
    """What one question got: its own copy of the project. `reading` is what it shares with the others."""
    reading = None


class Reading:
    def __init__(self, load):
        self.began, self.done, self.changes = clock(), None, storage.changes()
        self.project = asyncio.ensure_future(load())
        self.project.add_done_callback(self.finished)
        self.packed = self.trend = None
        self.known: dict = {}  # small facts that are the same for every question, such as which links can be shown

    def finished(self, _):
        self.done = clock()

    def fresh(self):
        if self.changes != storage.changes():
            return False
        return clock() - self.began < LONGEST if self.done is None else clock() - self.done < MOMENT

    def copy(self):
        """The answers are copied row by row, so their long texts exist once. Everything else is copied whole."""
        data, rows = self.project.result(), {}
        if self.packed is None:
            asked = (data.get("asked") or {}).get("panel")
            self.packed = pickle.dumps(({k: v for k, v in data.items() if k not in ANSWERS}, asked), pickle.HIGHEST_PROTOCOL)

        def own(found):
            return [rows.get(id(row)) or rows.setdefault(id(row), dict(row)) for row in found]
        rest, asked = pickle.loads(self.packed)
        mine = Loaded(rest)
        mine.update({key: own(data[key]) for key in ("runs", "silent") if key in data})
        if "asked" in data:
            mine["asked"] = {"runs": own(data["asked"]["runs"]), "panel": asked}
        mine.reading = self
        return mine


class Copied(Reading):
    """For something small: everybody gets a whole copy."""
    def copy(self):
        if self.packed is None:
            self.packed = pickle.dumps(self.project.result(), pickle.HIGHEST_PROTOCOL)
        return pickle.loads(self.packed)


_readings: dict[tuple, Reading] = {}


async def handed_out(reading):
    whole = reading.project.result()
    if type(reading) is Copied or big_work.size(whole) < big_work.BIG:
        return reading.copy()
    return await big_work.count(whole, reading.copy)


async def project(be, slug, load, kind=Reading):
    """`load()`, shared with the other questions of this moment. Never for a request that may save: it has to start from
    what is saved now, not from what was there a moment ago."""
    home = getattr(be, "project_store_id", None)
    if not home or not storage._read_only.get():
        return await load()
    loop = asyncio.get_running_loop()
    key = (id(loop), home, slug, kind)
    reading = _readings.get(key)
    if reading is not None and reading.fresh():
        # The one who asked first can be gone, and their connection with them: then this question reads for itself.
        await asyncio.wait([reading.project])
        if not reading.project.cancelled() and reading.project.exception() is None:
            return await handed_out(reading)
    reading = _readings[key] = kind(load)

    def forget():
        if _readings.get(key) is reading:
            del _readings[key]
    reading.project.add_done_callback(lambda _: loop.call_later(MOMENT, forget))
    await asyncio.shield(reading.project)
    return await handed_out(reading)


async def contacts(store, slug, load):
    return await project(store, slug, load, Copied)


PIECE = 500  # answers
KEPT_TRENDS = 24  # projects and their states whose trend stays known
_trends: OrderedDict[bytes, bytes] = OrderedDict()


def _trend(data, work_out):
    """The trend only depends on what is saved, so the same project gives the same one until something in it changes."""
    whole = data.get("asked") or data
    mark = hashlib.sha256(pickle.dumps((work_out.__qualname__, whole["panel"], data.get("no_answer"), data.get("meta")), pickle.HIGHEST_PROTOCOL))
    for start in range(0, len(whole["runs"]), PIECE):  # in pieces: a big project has more words than there is memory for twice
        mark.update(pickle.dumps(whole["runs"][start:start + PIECE], pickle.HIGHEST_PROTOCOL))
    mark = mark.digest()
    known = _trends.get(mark)
    if known is None:
        known = pickle.dumps(work_out(data), pickle.HIGHEST_PROTOCOL)
    _trends[mark] = known
    _trends.move_to_end(mark)
    while len(_trends) > KEPT_TRENDS:
        _trends.popitem(last=False)
    return known


def forget_all():
    """What a new instance of the Actor knows: nothing."""
    _readings.clear()
    _trends.clear()


async def trend(data, work_out):
    """`work_out(data)` in a thread, once for one state of a project. Only for one nobody changed since it was loaded."""
    reading = getattr(data, "reading", None)
    if reading is None:
        return await big_work.count(data, work_out, data)
    if reading.trend is None:
        whole = reading.project.result()
        reading.trend = asyncio.ensure_future(big_work.count(whole, _trend, whole, work_out))
    return pickle.loads(await asyncio.shield(reading.trend))
