"""One save at a time per project, in every process of the engine.

Two processes really run side by side on Apify: the one that answers the dashboard and assistants, and an automatic check.
A record there cannot be saved "only if nobody changed it", so a save that reads a record, changes it and writes it back has
to be alone while it does. A request queue tells every process who was first to add a key. So the saves of a project take
numbers: whoever adds "turn 8" first has turn 8, once turn 7 is over, and says so when it is done.

- Nothing is ever removed or changed in the queue, so there is no moment in which two can hold the same number.
- A process that dies says nothing any more. Its turn is over LEASE seconds after its last sign of life.
- A save that lives gives a sign every BEAT seconds. When none gets through for HOLD seconds it stops by itself, well before
  anybody else may start.
- A record can be read a moment after it was saved. A turn that follows one of another process waits for that moment.

The queue holds only hashed names, numbers and times. The engine makes it, so every run may open it (see work_storage.py).
A version of the engine from before 0.5.18 takes no turns: beside one of those, a save is as safe as it was until then.
"""
from __future__ import annotations

import asyncio
from asyncio import sleep, sleep as pause
from contextlib import asynccontextmanager, suppress
import datetime as dt
import hashlib
import logging
from time import monotonic as clock
import uuid

import storage

log = logging.getLogger("citebase")
BEAT, HOLD, LEASE = 10, 30, 45  # seconds; the time between HOLD and LEASE is for a write that is still on its way
PATIENCE = 60  # longer than a lease, so a process that died never costs somebody a save
LOOK = 0.5  # seconds between two looks at a turn that is still going on
SETTLE = 1.5  # seconds after which what another process saved can be read
WIDE = 12  # the same bound the private reads use, so Apify is never sent a burst
BUSY = "Something else is being saved in this project right now, so this was not saved. Try again in a minute."
TOO_SLOW = "Apify answered too slowly, so this save was stopped. Open the project to see what was saved, then save the rest again."


class Process:
    """What one process of the engine remembers between two saves."""
    def __init__(self):
        self.id = uuid.uuid4().hex
        self.queues: dict[str, str] = {}  # project store -> its queue
        self.last: dict[tuple, int] = {}  # (queue, project) -> the last turn this process had, and ended


_process = Process()


def here() -> Process:
    return _process


def _now() -> dt.datetime:
    return dt.datetime.now(dt.timezone.utc)


def _age(at: str) -> float:
    return (_now() - dt.datetime.fromisoformat(at)).total_seconds()


class Turn:
    def __init__(self, be, slug: str):
        self.be, self.process = be, here()
        self.store = str(be.project_store_id)
        self.key = hashlib.sha256(f"{self.store}/{slug}".encode()).hexdigest()[:32]
        self.token, self.number, self.queue, self.place = uuid.uuid4().hex, 0, None, None
        self.heard: tuple = (0, 0, None)  # (turn, its signs of life so far, the newest one)

    async def open(self) -> int:
        """Open the queue. Returns the last turn of this project that this process knows of."""
        ident = self.process.queues.get(self.store)
        if ident is None:
            ident = self.process.queues[self.store] = await self.be.turns_queue_id()
        self.queue, self.place = self.be.client.request_queue(ident), (ident, self.key)
        return self.process.last.get(self.place, 0)

    async def receipt(self, name: str) -> tuple[str, str, str] | None:
        """(the token it was added with, the process, when), or None when nobody added it."""
        from apify.storage_clients._apify._utils import unique_key_to_request_id
        record = await self.queue.get_request(unique_key_to_request_id(f"{self.key}.{name}"))
        return record and (str(record.url).rsplit("/", 1)[-1], record.user_data.by, record.user_data.at)

    async def add(self, name: str) -> bool:
        """Was this turn the first to add it? Also right when the answer to the first try was lost."""
        request = {"uniqueKey": f"{self.key}.{name}", "url": "https://example.invalid/" + self.token,
                   "userData": {"by": self.process.id, "at": _now().isoformat()}}
        try:
            return not (await self.queue.add_request(request)).was_already_present
        except Exception as error:
            if getattr(error, "status_code", None) == 404:
                raise
        if not (await self.queue.add_request(request)).was_already_present:
            return True
        kept = await self.receipt(name)
        return kept is not None and kept[0] == self.token

    async def newest(self, low: int) -> int:
        """The newest turn anybody took, from one that is known to be taken. Numbers follow each other without a gap."""
        high = None
        while high is None or high - low > 1:
            ahead = [low + 2 ** i for i in range(WIDE)] if high is None else range(low + 1, high, -(-(high - low) // WIDE))
            for number, taken in zip(ahead, await asyncio.gather(*(self.receipt(f"turn.{n}") for n in ahead))):
                if not taken:
                    high = number
                    break
                low = number
        return low

    async def end_of(self, number: int):
        """The receipt with which this turn ended, or its last sign of life when that is too long ago. None while it runs."""
        if done := await self.receipt(f"done.{number}"):
            return done
        turn, signs, last = self.heard
        if turn != number:
            signs, last = 0, await self.receipt(f"turn.{number}")
        while sign := await self.receipt(f"beat.{number}.{signs + 1}"):
            signs, last = signs + 1, sign
        if last is None:  # Apify said this turn is taken and does not hand it out yet: it counts as going on
            return None
        self.heard = (number, signs, last)
        return last if _age(last[2]) >= LEASE else None

    async def take(self, patience: float) -> float:
        """Wait for a turn. Returns the moment, on the loop's clock, from which it counts."""
        moment = asyncio.get_running_loop().time
        number, give_up, before, removed = await self.open(), clock() + patience, None, False
        while True:
            began = moment()
            try:
                if await self.add(f"turn.{number + 1}"):
                    break
            except Exception as error:
                if getattr(error, "status_code", None) != 404 or removed:
                    raise
                removed = True  # by somebody in Apify: a new queue starts with turn 1
                self.process.queues.pop(self.store, None)
                number = await self.open()
                continue
            if clock() >= give_up:
                raise ValueError(BUSY)
            number = await self.newest(number + 1)
            while (before := await self.end_of(number)) is None:
                if clock() >= give_up:
                    raise ValueError(BUSY)
                await sleep(LOOK)
        self.number = number + 1
        if before and before[1] != self.process.id:
            await sleep(max(0.0, SETTLE - _age(before[2])))
        return began

    async def live(self, limit):
        """Give a sign of life every BEAT seconds. Each one that Apify has moves the moment on which this save must stop."""
        moment, signs, sent = asyncio.get_running_loop().time, 0, None
        while True:
            await pause(BEAT)
            sent = sent or moment()  # of the first try: Apify may have it since then, although no answer came
            with suppress(Exception):  # no answer: the next try is a moment away, and without any the save stops
                await self.add(f"beat.{self.number}.{signs + 1}")
                if not limit.expired():
                    limit.reschedule(sent + HOLD)
                signs, sent = signs + 1, None

    async def end(self):
        try:
            await self.add(f"done.{self.number}")
            self.process.last[self.place] = self.number
        except Exception as error:  # what was saved is saved; the next save waits until this turn runs out
            log.warning("The end of a save could not be noted: %s", type(error).__name__)


@asynccontextmanager
async def turn(be, slug: str, patience: float = PATIENCE):
    """Alone with this project's records, in every process. Call it inside the project's lock of this process."""
    if getattr(be, "read_only", False) or not isinstance(be, storage.ApifyBackend) or be.client is None:
        yield  # a request that only reads, or a store in memory that no other process can see
        return
    mine = Turn(be, slug)
    limit = living = None
    try:
        limit = asyncio.timeout_at(await mine.take(patience) + HOLD)
        async with limit:
            living = asyncio.create_task(mine.live(limit))
            yield
    except TimeoutError:
        if limit and limit.expired():
            raise ValueError(TOO_SLOW) from None
        raise
    finally:
        if living:
            living.cancel()
        # A save that was stopped may have a write on its way: then its turn runs out by itself.
        if mine.number and not (limit and limit.expired()):
            await mine.end()
