"""A practice Apify account that refuses what the real one refuses. Nothing here reaches Apify.

The rules were measured on the platform on 25 December 2026 with a private Actor under Limited permissions:

- a store or queue made with the person's own sign-in answers 403 to the engine (the Actor's run token): by name, by
  id, and when the engine asks to create that name again;
- a store or queue made by the engine opens for every later run of that Actor, in server mode and in normal runs;
- an id sent in a resourcePicker input field opens for that one run, by id and by name;
- a name nobody has used answers None, and `act_id` is empty on every named store, whoever made it.

Two ways in, as on Apify: `signed_in()` is a dashboard or MCP request with the person's sign-in, `run()` is a normal
or scheduled run that has only the engine's token. `start()` is a whole run of the Actor, with its input and its
schedule. Every other Actor it starts costs money, so each start is counted in `paid`.
"""
from __future__ import annotations

import asyncio
from contextlib import ExitStack, contextmanager
import copy
import datetime as dt
import functools
import itertools
import json
import os
from pathlib import Path
import re
import sys
import time
from types import SimpleNamespace as Row
from unittest.mock import patch
from urllib.parse import unquote

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "connector"))

import tools  # noqa: E402, F401  (first: it puts scripts/ on the path for the others)
import shared_reads  # noqa: E402
import turns  # noqa: E402
import history  # noqa: E402
import scheduled_import  # noqa: E402
import scheduled_tracking  # noqa: E402
import storage  # noqa: E402
import work_auth  # noqa: E402
import work_halves  # noqa: E402
import work_storage  # noqa: E402

OWNER, USERNAME = "owner0001", "practice"
ACTOR_ID = "me1rsyfkhb634kvyr"  # the live one, because the website's functions know the second store by its name
PERSON, ENGINE = "person", "engine"
SCHEMA = json.loads((Path(__file__).resolve().parents[1] / ".actor" / "input_schema.json").read_text(encoding="utf-8"))
PICKERS = [field for field, about in SCHEMA["properties"].items() if about.get("editor") == "resourcePicker"]
_ids = itertools.count(1)  # across accounts, so nothing the connector remembers by id fits two of them


DISTANCE = 0  # seconds each call to Apify takes. A walk that measures how long a customer waits sets a real one.


class Refused(Exception):
    """Apify's answer when a token may not open a store."""
    status_code = 403


class Taken(Exception):
    """Apify's answer when a name is already in use."""
    status_code = 409


class Missing(LookupError):
    """Apify's answer when a store or queue is not there any more."""
    status_code = 404


class CutOff(BaseException):
    """The server stopped in the middle of a request. No handler of the code sees this as an ordinary error."""


@contextmanager
def cut_off(at=None, *, answered=False, only_this=False):
    """Stop at the `at`-th call to the account: before the call arrived, or (`answered`) after it worked and before its
    answer came. Nothing runs after it, or with `only_this` that one call fails and the server goes on.

    Yields the calls made, so a test can first count them and then cut at every one."""
    calls, gone = [], []

    def counted(plain):
        @functools.wraps(plain)
        async def one(self, *args, **kwargs):
            if gone:
                raise CutOff("gone")
            calls.append(plain.__name__)
            here = len(calls) == at
            if not (here and not answered):
                reply = await plain(self, *args, **kwargs)
            if not here:
                return reply
            if only_this:
                raise ConnectionError("Apify did not answer")
            gone.append(at)
            raise CutOff("cut")
        return one
    with ExitStack() as stack:
        for owner, names in ((Handle, ("get", "update", "delete", "get_record", "set_record", "delete_record", "list_keys",
                                       "add_request", "get_request", "delete_request")), (Client, ("_get_or_create",))):
            for name in names:
                stack.enter_context(patch.object(owner, name, counted(getattr(owner, name))))
        yield calls


class Account:
    """Every store and queue of one Apify account, with who made each of them."""

    def __init__(self):
        self.id = OWNER  # whose sign-in the person's token is; tests change it to play a sign-in that ended
        self.stores: dict[str, Row] = {}
        self.queues: dict[str, Row] = {}
        self.schedules: dict[str, Row] = {}
        self.runs: dict[str, Row] = {}
        self.datasets: dict[str, list] = {}
        self.paid: list[str] = []  # the Actors an automatic check started, in order
        self.limits: list[float] = []  # what each of those starts may cost at most
        self.answer = lambda name, run_input: []  # tests: what a started Actor finds
        self.meanwhile = None  # tests: awaited as meanwhile("start" or "wait"), to do something while a check runs
        self.granted: set[str] = set()
        self.made: list[tuple[str, str, str]] = []  # (who, kind, name) in the order of creation
        self.before = None  # tests: called as before(who, action, resource, key), may raise to play an outage

    def make(self, kind: str, name: str | None, who: str) -> Row:
        table = self.stores if kind == "store" else self.queues
        ident = f"{kind}{next(_ids):05d}"
        table[ident] = Row(id=ident, name=name, user_id=OWNER, act_id=None, general_access="FOLLOW_USER_SETTING",
                           effective_general_access=None, total_request_count=0, records={}, kind=kind, maker=who, lock=None,
                           modified_at=dt.datetime.now(dt.timezone.utc))
        self.made.append((who, kind, name or ""))
        return table[ident]

    def named(self, name: str) -> Row | None:
        return next((r for r in [*self.stores.values(), *self.queues.values()] if r.name == name), None)

    def opens(self, who: str, resource: Row) -> bool:
        return who == PERSON or resource.maker == ENGINE or resource.id in self.granted

    def names(self, kind: str) -> list[str]:
        table = self.stores if kind == "store" else self.queues
        return sorted(r.name for r in table.values() if r.name)

    def holding(self, text: str) -> list[str]:
        """Where a word still sits, in a key or in a record: the check after a delete."""
        found = []
        for resource in [*self.stores.values(), *self.queues.values()]:
            for key, value in resource.records.items():
                raw = value if isinstance(value, str) else json.dumps(value, default=lambda v: getattr(v, "__dict__", str(v)))
                if text in key or text in raw:
                    found.append(f"{resource.name}: {key}")
        return sorted(found)

    @contextmanager
    def signed_in(self):
        """A dashboard or MCP request: content goes through the person's token, the engine only answers for itself."""
        person, engine = Client(self, PERSON), Client(self, ENGINE)
        request = work_auth._request.set({"token": "practice", "client": person})
        try:
            with self._engine(engine), patch.object(work_storage, "runtime_identity", return_value=(OWNER, engine)):
                yield person
        finally:
            work_auth._request.reset(request)

    @contextmanager
    def serving(self, token="practice"):
        """The Actor in server mode, as the dashboard reaches it: every request brings the person's `token`."""
        person, engine = Client(self, PERSON), Client(self, ENGINE)

        def new_client(given, **_):
            assert given == token, "Only the sign-in of this practice account may reach it"
            return person
        with self._engine(engine), patch.object(work_storage, "runtime_identity", return_value=(OWNER, engine)), \
                patch.object(work_auth, "new_client", new_client):
            yield

    def rest(self, method: str, path: str, body=None) -> tuple[int, object]:
        """Apify's own web address, as the website's functions call it with the person's sign-in: (status, answer)."""
        if path == "users/me":
            return 200, {"data": {"id": self.id, "username": USERNAME}}
        if (method, path) == ("POST", "key-value-stores"):
            return 201, {"data": as_sent(self.make("store", None, PERSON))}
        ref, record, prefix = re.fullmatch(r"key-value-stores/([^/?]+)(?:/records/([^?]+)|/keys(?:[?].*prefix=([^&]*).*)?)?", path).groups()
        store = self.named(ref.split("~")[1]) if "~" in ref else self.stores.get(ref)
        if store is None:
            return 404, {}
        if record and method == "PUT":
            store.records[record] = body
            return 201, {}
        if record:
            return (200, store.records[record]) if record in store.records else (404, {})
        if "/keys" in path:
            return 200, {"data": {"items": [{"key": k} for k in sorted(store.records) if k.startswith(unquote(prefix or ""))]}}
        if method == "PUT":
            store.name, store.general_access = body.get("name") or store.name, body.get("generalAccess") or store.general_access
        return 200, {"data": as_sent(store)}

    def made_by_hand(self, name, *steps):
        """A schedule the person made in Apify Console. `steps`: (Actor id, what it sends to a run)."""
        actions = [{"type": "RUN_ACTOR", "actorId": actor, "runInput": {"body": json.dumps(sent), "contentType": "application/json"}}
                   for actor, sent in steps]
        self.schedules[name] = Row(id=name, user_id=OWNER, name=name, is_enabled=True, cron_expression="0 8 * * 1",
                                   timezone="UTC", actions=actions)
        return self.schedules[name]

    def next_day(self):
        """Another day, another instance of the Actor: it remembers nothing of the last one."""
        storage.set_backend(None)
        for memory in (history._locks, work_halves._finished, work_halves._wait_until):
            memory.clear()
        for queue in self.queues.values():
            queue.lock = None  # Apify frees a lock by itself, long before
            if storage.TURNS_QUEUE in (queue.name or ""):  # and the turn of a save that was cut off has run out
                for receipt in queue.records.values():
                    receipt.user_data.at = (dt.datetime.fromisoformat(receipt.user_data.at) - dt.timedelta(days=1)).isoformat()
        shared_reads.forget_all()
        turns._process = turns.Process()

    @contextmanager
    def run(self, granted=()):
        """A normal or scheduled run: only the engine's token, plus the ids its input names."""
        engine, before = Client(self, ENGINE), self.granted
        self.granted = set(granted)
        try:
            with self._engine(engine), patch.object(work_storage, "runtime_identity", return_value=(OWNER, engine)):
                yield engine
        finally:
            self.granted = before

    async def start(self, data, *, schedule=None, when=None, name="parent01", moved=False):
        """One whole run of the Actor as Apify starts it: main.run_once with only the engine's token. Returns what a
        person sees of it afterwards: (its message when it failed or None, its result). `moved`: Apify starts the same
        run once more on another computer."""
        import main

        seen = Row(error=None, result=None)
        when = when or dt.datetime.now(dt.timezone.utc).replace(hour=8, minute=0, second=0, microsecond=0)  # a schedule's usual time
        self.runs[name] = Row(id=name, act_id=ACTOR_ID, user_id=OWNER, stats=Row(migration_count=int(moved)),
                              meta=Row(origin="SCHEDULER" if schedule else "API", schedule_id=schedule and schedule.id,
                                       scheduled_at=when if schedule else None))

        async def push(row):
            seen.error, seen.result = row["error"], row["result"]

        async def nothing(*_, **__):
            pass

        async def given():
            return copy.deepcopy(data)
        pickers = [data.get(field) for field in PICKERS]
        started = {"ACTOR_RUN_ID": name, "APIFY_META_ORIGIN": self.runs[name].meta.origin}  # what Apify tells the run
        with patch.dict(os.environ, started), self.run([i for i in pickers if isinstance(i, str)]):
            import apify

            for field, value in {"get_input": given, "push_data": push, "fail": nothing, "set_value": nothing,
                                 "set_status_message": nothing, "is_at_home": lambda: True,
                                 "log": Row(error=print, warning=print)}.items():
                setattr(apify.Actor, field, value)
            with patch.object(main, "Actor", apify.Actor):
                await main.run_once()
        return seen.error, seen.result

    @contextmanager
    def _engine(self, client):
        import apify

        actor = Row(apify_client=client, open_key_value_store=client.open_key_value_store,
                    configuration=Row(user_id=OWNER, actor_id=ACTOR_ID, token="practice", api_base_url="https://api.apify.com"))
        storage.set_backend(None)
        history._locks.clear()
        try:
            # No key of whoever runs the tests: with one, reading a website would start a real, paid AI reading.
            with patch.dict(os.environ, {"ACTOR_ID": ACTOR_ID, "APIFY_IS_AT_HOME": "1", "APIFY_TOKEN": "", "TZ": "UTC"}), patch.object(apify, "Actor", actor), \
                    patch.object(work_auth, "Actor", actor), patch.object(storage, "account_client", return_value=client):
                time.tzset()  # the clock of Apify's computers, wherever these tests run
                yield
                # Two that overlap would put each other's stand-ins back, and later tests would meet this account.
                assert apify.Actor is actor, "Open the practice account once around requests that run side by side"
        finally:
            time.tzset()
            storage.set_backend(None)
            history._locks.clear()


def as_sent(store: Row) -> dict:
    return {"id": store.id, "name": store.name, "userId": store.user_id, "generalAccess": store.general_access}


class Client:
    """The part of ApifyClientAsync that Citebase uses, for one of the two tokens."""

    def __init__(self, account: Account, who: str):
        self.account, self.who = account, who

    def user(self, *_):
        async def get():
            return Row(id=self.account.id, username=USERNAME)
        return Row(get=get)

    def key_value_store(self, ref):
        return Handle(self, "store", ref)

    def request_queue(self, ref, client_key=None):
        return Handle(self, "queue", ref, client_key)

    def key_value_stores(self):
        return Row(get_or_create=lambda name=None: self._get_or_create("store", name))

    def request_queues(self):
        return Row(get_or_create=lambda name=None: self._get_or_create("queue", name))

    def schedules(self):
        async def iterate():
            for item in list(self.account.schedules.values()):  # Apify's list leaves out what each step sends
                yield Row(**{**vars(item), "actions": [{k: step[k] for k in ("type", "actorId")} for step in item.actions]})

        async def create(**fields):
            ident = f"schedule{next(_ids):05d}"
            self.account.schedules[ident] = Row(id=ident, user_id=OWNER, **fields)
            return self.account.schedules[ident]
        return Row(iterate=iterate, create=create)

    def schedule(self, ident):
        async def get():
            return self.account.schedules.get(ident)

        async def update(**changes):
            vars(self.account.schedules[ident]).update(changes)
            return self.account.schedules[ident]

        async def delete():
            self.account.schedules.pop(ident, None)
        return Row(get=get, update=update, delete=delete)

    def run(self, ident):
        async def get():
            return self.account.runs.get(ident)

        async def wait_for_finish(wait_duration=None):
            if self.account.meanwhile:
                await self.account.meanwhile("wait")
            return self.account.runs.get(ident)
        return Row(get=get, wait_for_finish=wait_for_finish)

    def actor(self, ident):
        async def start(run_input, max_total_charge_usd=0, **_):
            account = self.account
            if account.meanwhile:
                await account.meanwhile("start")
            name = next(n for n, known in {**scheduled_import.CHILD_ACTOR_IDS, **scheduled_tracking.ACTOR_IDS}.items() if known == ident)
            number = len(account.paid) + 1
            account.paid.append(name.split("/")[1])
            account.limits.append(float(max_total_charge_usd))
            account.datasets[f"dataset{number:02d}"] = account.answer(name, run_input)
            started = Row(id=f"child{number:02d}", status="SUCCEEDED", default_dataset_id=f"dataset{number:02d}", act_id=ident,
                          user_id=OWNER, started_at=None, finished_at=None,
                          meta=Row(origin="ACTOR", actor_run_id=os.environ.get("ACTOR_RUN_ID")))
            account.runs[started.id] = started
            return started
        return Row(start=start)

    def dataset(self, ident):
        async def get():
            return Row(id=ident, act_id=None)

        async def list_items(limit=None, clean=True):
            return Row(items=copy.deepcopy(self.account.datasets[ident])[:limit])
        return Row(get=get, list_items=list_items)

    async def _get_or_create(self, kind, name):
        await asyncio.sleep(DISTANCE)
        table = self.account.stores if kind == "store" else self.account.queues
        found = next((r for r in table.values() if name and r.name == name), None)
        if found is None:
            found = self.account.make(kind, name, self.who)
        elif not self.account.opens(self.who, found):
            raise Refused(f"Insufficient permissions for {name}")
        return public(found)

    async def open_key_value_store(self, *, id=None, name=None):
        handle = Handle(self, "store", id or "~" + name)
        return RunStore(handle, handle.need("open").id)


def public(resource: Row) -> Row:
    return Row(**{k: v for k, v in vars(resource).items() if k not in ("records", "maker", "lock")})


class Handle:
    """One store or queue, looked up on every call as the API does."""

    def __init__(self, client: Client, kind: str, ref: str, client_key: str | None = None):
        self.client, self.kind, self.ref, self.client_key = client, kind, ref, client_key

    def find(self) -> Row | None:
        account = self.client.account
        table = account.stores if self.kind == "store" else account.queues
        if "~" in self.ref:
            name = self.ref.split("~", 1)[1]
            found = next((r for r in table.values() if r.name == name), None)
        else:
            found = table.get(self.ref)
        if found is not None and not account.opens(self.client.who, found):
            raise Refused(f"Insufficient permissions for {found.name}")
        return found

    def need(self, action: str, key: str = "") -> Row:
        found = self.find()
        if found is None:
            raise Missing(f"No such {self.kind}: {self.ref}")
        if self.client.account.before:
            self.client.account.before(self.client.who, action, found, key)
        return found

    async def get(self):
        await asyncio.sleep(DISTANCE)
        found = self.find()
        return public(found) if found else None

    async def update(self, *, name=None, general_access=None):
        await asyncio.sleep(DISTANCE)
        found = self.need("update")
        table = self.client.account.stores if self.kind == "store" else self.client.account.queues
        if name and any(r.name == name and r is not found for r in table.values()):
            raise Taken(name)
        found.name, found.general_access = name or found.name, general_access or found.general_access
        return public(found)

    async def delete(self):
        found = self.need("remove")
        (self.client.account.stores if self.kind == "store" else self.client.account.queues).pop(found.id)

    # Key-value records.
    async def get_record(self, key):
        await asyncio.sleep(DISTANCE)
        records = self.need("read", key).records
        return {"key": key, "value": copy.deepcopy(records[key])} if key in records else None

    async def set_record(self, key, value, content_type=None):
        await asyncio.sleep(DISTANCE)
        found = self.need("write", key)
        found.records[key], found.modified_at = copy.deepcopy(value), dt.datetime.now(dt.timezone.utc)

    async def delete_record(self, key):
        await asyncio.sleep(DISTANCE)
        self.need("delete", key).records.pop(key, None)

    async def list_keys(self, limit=1000, exclusive_start_key=None, prefix=None):
        await asyncio.sleep(DISTANCE)
        keys = sorted(k for k in self.need("list").records
                      if k.startswith(prefix or "") and (exclusive_start_key is None or k > exclusive_start_key))
        more = len(keys) > limit
        return Row(items=[Row(key=k) for k in keys[:limit]], is_truncated=more,
                   next_exclusive_start_key=keys[limit - 1] if more else None)

    async def get_record_public_url(self, key):
        return f"https://api.apify.com/v2/key-value-stores/{self.need('link').id}/records/{key}?signature=practice"

    # Request queue: one receipt per unique key, first writer wins.
    async def add_request(self, request):
        from apify.storage_clients._apify._utils import unique_key_to_request_id

        await asyncio.sleep(DISTANCE)
        records, ident = self.need("vote", request["uniqueKey"]).records, unique_key_to_request_id(request["uniqueKey"])
        if ident in records:
            return Row(was_already_present=True, request_id=ident)
        records[ident] = Row(id=ident, url=request["url"], unique_key=request["uniqueKey"],
                             user_data=Row(**request.get("userData", {})))
        return Row(was_already_present=False, request_id=ident)

    async def get_request(self, ident):
        await asyncio.sleep(DISTANCE)
        return self.need("read vote", ident).records.get(ident)

    async def delete_request(self, ident):
        self.need("delete vote", ident).records.pop(ident, None)

    async def list_and_lock_head(self, *, limit=1, lock_duration=None):
        found = self.need("lock")
        if found.lock not in (None, self.client_key):
            return Row(items=[])  # somebody else holds it
        found.lock = self.client_key
        return Row(items=[Row(id=ident) for ident in list(found.records)[:limit]])

    async def delete_request_lock(self, ident):
        found = self.need("unlock", ident)
        if found.lock != self.client_key:
            raise Refused("Locked by another client")
        found.lock = None


class RunStore:
    """What Actor.open_key_value_store gives a normal run."""

    def __init__(self, handle: Handle, ident: str):
        self.handle, self.id = Handle(handle.client, "store", ident), ident

    async def get_value(self, key):
        record = await self.handle.get_record(key)
        return record["value"] if record else None

    async def set_value(self, key, value, content_type=None):
        if value is None:
            await self.handle.delete_record(key)
        else:
            await self.handle.set_record(key, value, content_type)

    async def list_keys(self, exclusive_start_key=None, limit=1000):
        return (await self.handle.list_keys(limit=limit, exclusive_start_key=exclusive_start_key)).items

    async def get_public_url(self, key):
        return await self.handle.get_record_public_url(key)


def plain_key(key: str) -> str:
    """A key without its random parts, to compare two halves in a test."""
    return re.sub(r"[0-9a-f]{24,}", "#", key)
