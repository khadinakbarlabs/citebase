"""Several processes of the engine on one practice account, in made-up time.

On Apify the dashboard's process and an automatic check save side by side. Here each of them is a `Process`: it has its own
locks and its own memory, every call to the account takes a moment, a record that another process has just saved is still
read as it was before, and a process can die at any call. The clock jumps to the next thing that happens, so a minute of
waiting costs nothing, and the same seed always gives the same order.
"""
from __future__ import annotations

import asyncio
from contextlib import ExitStack, contextmanager
from contextvars import ContextVar
import copy
import datetime as dt
import functools
import random
from unittest.mock import patch

from apify_account import Client, CutOff, Handle
import history
import runner
import storage
import turns
import work_auth

STALE = 0.5  # seconds in which another process still reads the record from before a save
START = dt.datetime.now(dt.timezone.utc)
_where: ContextVar["Process"] = ContextVar("process")
CALLS = ("get", "update", "delete", "get_record", "set_record", "delete_record", "list_keys", "add_request", "get_request", "delete_request",
         "list_and_lock_head", "delete_request_lock")


class MadeUpTime(asyncio.SelectorEventLoop):
    """A loop that never waits: when nothing is ready, its clock moves to the next timer."""

    def __init__(self):
        super().__init__()
        self.moment, plain = 0.0, self._selector.select

        def select(timeout=None):
            found = plain(0 if timeout is not None else None)
            if not found and timeout:
                self.moment += timeout
            return found
        self._selector.select = select

    def time(self):
        return self.moment


class Process:
    """One process of the engine. `signed_in`: it answers a person's requests, else it is an automatic check."""

    def __init__(self, name, *, signed_in=True, dies_at=None, answered=False, older=False):
        self.name, self.signed_in, self.dies_at, self.answered, self.older = name, signed_in, dies_at, answered, older
        self.locks, self.memory, self.calls, self.dead = {}, turns.Process(), [], False
        self.before_call = {}  # number of a call -> what happens as it is made

    async def ask(self, tool, args):
        """One request. Returns None when it was answered as saved, the sentence when it was refused, '' without an answer."""
        async def request():
            _where.set(self)
            if self.signed_in:
                async with work_auth.legacy_scope(tool, args):
                    return await runner.run_tool(tool, copy.deepcopy(args))
            work_auth._request.set(None)
            return await runner.run_tool(tool, copy.deepcopy(args))
        try:
            await asyncio.create_task(request())
        except CutOff:
            return ""
        except ValueError as said:
            return str(said)


@contextmanager
def side_by_side(account, *, seed=0, latency=lambda chance: chance.uniform(0.02, 0.25), stale=STALE):
    """Requests of several `Process`es on this account. Call it inside MadeUpTime. Yields the calls made, with the process of each."""
    chance, made, before = random.Random(seed), [], {}
    loop = asyncio.get_running_loop()

    def slow(plain):
        @functools.wraps(plain)
        async def one(self, *args, **kwargs):
            process = _where.get()
            if process.dead:
                raise CutOff("gone")
            process.calls.append(plain.__name__)
            made.append((process.name, plain.__name__))
            process.before_call.get(len(process.calls), lambda: None)()
            last = len(process.calls) == process.dies_at
            process.dead = process.dead or last
            if last and not process.answered:
                raise CutOff("cut")
            await asyncio.sleep(latency(chance))
            reply = await plain(self, *args, **kwargs)
            if last:
                raise CutOff("cut")
            await asyncio.sleep(latency(chance))
            if process.dead:
                raise CutOff("gone")
            return reply
        return one

    def place(handle, key):
        return handle.find().id, key

    def written(plain):
        async def one(self, key, *args, **kwargs):
            old = self.need("read", key).records.get(key)
            await plain(self, key, *args, **kwargs)
            before[place(self, key)] = (loop.time(), _where.get(), copy.deepcopy(old))
        return functools.wraps(plain)(one)

    async def read(self, key):
        when, who, old = before.get(place(self, key), (-9, None, None))
        if loop.time() - when < stale and who is not _where.get():
            return {"key": key, "value": copy.deepcopy(old)} if old is not None else None
        return await plain_read(self, key)

    async def inline(work, *args, **kwargs):
        return work(*args, **kwargs)
    plain_read, plain_turn = Handle.get_record, turns.turn

    def turn(be, slug, *rest):
        return no_turn() if _where.get().older else plain_turn(be, slug, *rest)
    with ExitStack() as stack:
        stack.enter_context(patch.object(Handle, "set_record", written(Handle.set_record)))
        stack.enter_context(patch.object(Handle, "delete_record", written(Handle.delete_record)))
        stack.enter_context(patch.object(Handle, "get_record", functools.wraps(plain_read)(read)))
        for owner, names in ((Handle, CALLS), (Client, ("_get_or_create",))):
            for name in names:
                stack.enter_context(patch.object(owner, name, slow(getattr(owner, name))))
        for owner, name, stand_in in ((history, "lock_for", lambda slug: _where.get().locks.setdefault(slug, asyncio.Lock())),
                                      (turns, "here", lambda: _where.get().memory), (turns, "clock", loop.time), (turns, "turn", turn),
                                      (turns, "_now", lambda: START + dt.timedelta(seconds=loop.time())), (asyncio, "to_thread", inline)):
            stack.enter_context(patch.object(owner, name, stand_in))
        with account.signed_in():
            _where.set(Process("the test"))
            yield made


class no_turn:
    async def __aenter__(self):
        pass

    async def __aexit__(self, *_):
        pass


def play(scene):
    """Run `scene()`, a coroutine function, in made-up time."""
    with asyncio.Runner(loop_factory=MadeUpTime) as runner_:
        return runner_.run(scene())
