"""The new customer: before a release, somebody who has never used Citebase does their first day on the real Apify.

    APIFY_TOKEN=... python tests/robots/new_customer.py --actor <id of a private test Actor>

This folder is uploaded to that private Actor with store names nobody has used, so the account starts from nothing.
Then the robot sends what the dashboard sends, with a person's sign-in: it saves a project, reloads, fills in every
kind of private record, comes back the next day (a fresh server run), looks with a normal run, checks that the website
finds the same store, and deletes the project for good. It costs a trace of platform usage and starts no paid check.

It refuses a public Actor, and it only touches stores that carry its own name. At the end it takes the names off them,
and Apify removes unnamed storage by itself. `--keep` leaves them, to look at after a failure.
"""
from __future__ import annotations

import argparse
import base64
from concurrent.futures import ThreadPoolExecutor
import datetime as dt
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request

from apify_client import ApifyClient

ROOT = Path(__file__).resolve().parents[2]
LIVE = "Me1rsyfKhb634kVYr"  # the public Citebase Actor: never a target
SENT = (".actor/", ".claude-plugin/plugin.json", "connector/", "references/", "scripts/", "skills/")
NAMES = re.compile(r"citebase-(projects|prospect-reports|private-answers|work-revisions-v1|schedule-ledger|turns|lock-|mcp-results-)")
VERSION = "0.5"
QUESTIONS = ["Which plant shop is best?", "Where can I buy large house plants?", "Who delivers plants the next day?"]
PROJECT = "first-shop"
SAVE = {"project": PROJECT, "create_only": True,
        "brand": {"name": "Sample Plants", "domain": "example.com", "site": "https://example.com/",
                  "competitors": ["Sample Rival"]},
        "settings": {"country": "us", "language": "en"},
        "panel": [{"prompt_id": f"q{i}", "prompt": q, "type": "consideration"} for i, q in enumerate(QUESTIONS, 1)]}


class Failed(Exception):
    """A step that did not do what a customer expects."""


def copy_under(stem: str, actor_name: str) -> list[dict]:
    """The files of this folder as Apify source files, with fresh store names and a private title."""
    listed = subprocess.run(["git", "ls-files", "-co", "--exclude-standard"], cwd=ROOT, capture_output=True, text=True,
                            check=True).stdout.splitlines()
    files = []
    for name in sorted(n for n in listed if n.startswith(SENT) and (ROOT / n).is_file()):
        raw = (ROOT / name).read_bytes()
        try:
            text = raw.decode("utf-8")
        except UnicodeDecodeError:
            files.append({"name": name, "format": "BASE64", "content": base64.b64encode(raw).decode()})
            continue
        if name.startswith("connector/") and name.endswith(".py"):
            text = NAMES.sub(lambda m: f"{stem}-{m[1]}", text)
        if name == ".actor/actor.json":
            spec = {k: v for k, v in json.loads(text).items() if k not in ("seoTitle", "seoDescription")}
            text = json.dumps({**spec, "name": actor_name, "title": "Private test copy (not for customers)",
                               "description": "Private test copy of Citebase. Not for customers."}, indent=2)
        files.append({"name": name, "format": "TEXT", "content": text})
    return files


class Customer:
    """Sends what the dashboard sends, with the person's sign-in."""

    def __init__(self, client: ApifyClient, token: str, actor, stem: str):
        self.client, self.token, self.actor, self.stem = client, token, actor, stem
        self.me = client.user().get().username
        self.url = f"https://{self.me}--{actor.name}.apify.actor/run"

    def ask(self, tool: str, **arguments):
        sign_in = "Bearer " + self.token
        request = urllib.request.Request(
            self.url, data=json.dumps({"tool": tool, "arguments": arguments}).encode(), method="POST",
            headers={"Content-Type": "application/json", "Accept": "application/json",
                     "X-Apify-Authorization": sign_in, "X-Citebase-Authorization": sign_in})
        try:
            with urllib.request.urlopen(request, timeout=120) as reply:
                body = json.loads(reply.read())
        except urllib.error.HTTPError as error:
            body = json.loads(error.read() or b"{}")
        if not body.get("ok"):
            raise Failed(f"{tool}: {str(body.get('error'))[:300]}")
        return body["result"]

    def work(self, operation: str, **data):
        return self.ask("project_work", project=PROJECT, operation=operation, data=data)["result"]

    def projects(self) -> list[str]:
        return [p["project"] for p in self.ask("get_history")["projects"] or []]

    def storage(self) -> dict[str, list]:
        """The robot's own stores and queues, by kind."""
        found = {}
        for kind, listing in (("store", self.client.key_value_stores()), ("queue", self.client.request_queues())):
            found[kind] = sorted((i for i in listing.list(limit=1000, desc=True).items if (i.name or "").startswith(self.stem + "-")),
                                 key=lambda item: item.name)
        return found

    def records(self) -> dict[str, str]:
        """Every record of the robot's stores: 'store name: key' with its text."""
        found = {}
        for item in self.storage()["store"]:
            store = self.client.key_value_store(item.id)
            for row in store.list_keys(limit=1000).items:
                found[f"{item.name}: {row.key}"] = json.dumps((store.get_record(row.key) or {}).get("value"), default=str)
        return found

    def forget(self):
        """Take the names off the robot's own storage. Apify removes unnamed storage after the account's retention time."""
        for kind, path in (("store", "key-value-stores"), ("queue", "request-queues")):
            for item in self.storage()[kind]:
                request = urllib.request.Request(
                    f"https://api.apify.com/v2/{path}/{item.id}", data=b'{"name": null}', method="PUT",
                    headers={"Content-Type": "application/json", "Authorization": "Bearer " + self.token})
                urllib.request.urlopen(request, timeout=60).close()

    def next_day(self):
        """Stop this private Actor's server run. The next request starts a fresh one, as it would tomorrow."""
        for run in self.client.actor(self.actor.id).runs().list(limit=20, desc=True).items:
            if run.status in ("READY", "RUNNING"):
                self.client.run(run.id).abort()


def expect(condition, words: str):
    if not condition:
        raise Failed(words)


def filled_in(me: Customer) -> dict:
    """What a customer reads back after filling in a project."""
    brief, business = me.work("brief_get")["brief"], me.work("business_get")["business"]
    return {"projects": me.projects(), "questions": [q["prompt"] for q in me.work("onboarding_get")["questions"]],
            "goal": brief["goal"], "sells": business["summary"],
            "to-dos": [a["title"] for a in me.work("actions_list")["actions"]],
            "contacts": [p["email"] for p in me.work("prospects_list")["prospects"]]}


FILLED = {"projects": [PROJECT], "questions": QUESTIONS, "goal": "More orders", "sells": "Sells indoor plants.",
          "to-dos": ["Write a care guide"], "contacts": ["editor@example.org"]}


def first_look(me):
    expect(me.projects() == [], "The account should start empty.")
    expect(not any(me.storage().values()), "Looking at an empty account must not create storage.")


def save(me):
    me.ask("save_results", **SAVE)
    expect(me.projects() == [PROJECT], "The first project is gone on the next click.")


def fill(me):
    me.work("business_save", expected_revision=0, source="person", business={"summary": FILLED["sells"]})
    me.work("brief_save", expected_revision=0, goal=FILLED["goal"])
    me.work("action_save", title=FILLED["to-dos"][0])
    me.work("prospect_save", recipientType="editor", email=FILLED["contacts"][0], sourceUrl="https://example.org/plants",
            readerFit="Writes about plants", asset="Care guide", contactProvenance="Contact page")
    read_back(me)


def read_back(me):
    seen = filled_in(me)
    wrong = [name for name in FILLED if seen[name] != FILLED[name]]
    expect(not wrong, "Not there any more: " + ", ".join(f"{name} ({seen[name]!r})" for name in wrong))


def one_of_each(me):
    kinds = me.storage()
    names = [i.name[len(me.stem) + 1:] for i in [*kinds["store"], *kinds["queue"]]]
    turns = "turns-v2-" + me.actor.id.lower()  # who saves next: one queue of the engine's own
    expect(sorted(names) == ["private-answers", "projects", turns, "work-revisions-v1"], f"Expected one store of each kind, found {names}.")
    expect(all(i.general_access == "RESTRICTED" for i in kinds["store"]), "A store is not private.")


def website_agrees(me):
    """The website's own rule for connections, run as it is, must choose the store the engine uses."""
    code = """
const fs = require('fs'), Module = require('module'), path = process.argv[1], [stem, project] = process.argv.slice(2);
const load = Module._extensions['.js'];
Module._extensions['.js'] = (module, file) => file.includes('node_modules') ? load(module, file)
  : module._compile(fs.readFileSync(file, 'utf8').replace(/citebase-(projects)/g, stem + '-$1').replaceAll('me1rsyfkhb634kvyr', process.env.ACTOR_ID.toLowerCase()), file);
const site = require(path), token = fs.readFileSync(0, 'utf8');
site.projectStorage('dashboard_storage_review', {project}, (url, options) => site.apifyStorage(token, url, options))
  .then(store => console.log(JSON.stringify(store)), error => { console.log(JSON.stringify({error: error.message})); });
"""
    reply = subprocess.run(["node", "-e", code, str(ROOT / "site/api/actor.js"), me.stem, PROJECT], input=me.token, text=True,
                           capture_output=True, env={**os.environ, "ACTOR_ID": me.actor.id}, check=False)
    found = json.loads(reply.stdout or "{}")
    homes = [i.id for i in me.storage()["store"] if i.name.startswith(me.stem + "-projects")]
    expect(homes == [found.get("id")], f"The website looks in another store: {found.get('error') or reply.stderr[-300:]}")


def tomorrow(me):
    me.next_day()
    read_back(me)


def without_sign_in(me):
    run = me.client.actor(me.actor.id).call(run_input={"tool": "get_history", "arguments": {}}, memory_mbytes=512,
                                            run_timeout=dt.timedelta(seconds=120), logger=None)
    rows = me.client.dataset(run.default_dataset_id).list_items().items
    listed = [p["project"] for p in ((rows[0].get("result") or {}).get("projects") or [])] if rows else []
    expect(run.status == "SUCCEEDED" and listed == [PROJECT], f"A normal run does not see the project ({run.status}, {rows[:1]}).")
    one_of_each(me)


def side_by_side(me):
    """The dashboard saves without a break while two other runs save too: each in a process of its own, all in the
    project's main record. Every change must be in it afterwards."""
    def change(who, n):
        return {"project": PROJECT, "experiments": [{"date": "2026-12-01", "action": f"{who} change {n}", "mechanism": "side by side"}]}

    def other_run(n):
        return me.client.actor(me.actor.id).call(run_input={"tool": "save_results", "arguments": change("run", n)}, memory_mbytes=512,
                                                 run_timeout=dt.timedelta(seconds=180), logger=None).status

    sent = []
    with ThreadPoolExecutor(4) as pool:
        runs = [pool.submit(other_run, n) for n in (1, 2)]

        def dashboard(tab):
            while not all(run.done() for run in runs):
                n = len(sent)
                sent.append(f"tab {tab} change {n}")
                me.ask("save_results", **change(f"tab {tab}", n))
        tabs = [pool.submit(dashboard, tab) for tab in (1, 2)]
        for tab in tabs:
            tab.result()
        states = [run.result() for run in runs]
    expect(states == ["SUCCEEDED", "SUCCEEDED"], f"A run could not save: {states}")
    kept = {row["action"] for row in me.ask("get_history", project=PROJECT)["experiments"]}
    lost = [name for name in ["run change 1", "run change 2", *sent] if name not in kept]
    expect(not lost, f"{len(lost)} of {len(sent) + 2} saves are gone: {lost[:5]}")
    print(f"                {len(sent) + 2} saves, three processes, none lost", flush=True)


def delete(me):
    reply = me.work("project_delete", confirm=PROJECT)
    expect(reply["deleted"] and me.projects() == [], "The project is still listed after a delete.")
    left = [where for where, text in me.records().items() if PROJECT in where or PROJECT in text or "plants" in text]
    expect(not left, f"Left behind after a delete: {left[:5]}")


def again(me):
    """The same name can be used again, and nothing of the deleted project is in it."""
    save(me)
    expect(me.work("brief_get")["brief"]["goal"] == "", "The new project shows the deleted one's goal.")
    me.work("brief_save", expected_revision=0, goal="Second start")
    delete(me)


STEPS = [("Looks around an empty account", first_look), ("Saves the first project and still has it", save),
         ("Fills in what they sell, a goal, a to-do and a contact", fill), ("There is one private store of each kind", one_of_each),
         ("The website finds the same store for connections", website_agrees), ("Everything is there the next day", tomorrow),
         ("A normal run sees the same project", without_sign_in), ("Saves at the same moment are all kept", side_by_side),
         ("Delete for good leaves nothing", delete),
         ("The same name starts clean", again)]


def upload(client, actor, stem):
    version = client.actor(actor.id).version(VERSION)
    version.update(source_type="SOURCE_FILES", source_files=copy_under(stem, actor.name), build_tag="latest")
    build = client.actor(actor.id).build(version_number=VERSION, tag="latest", wait_for_finish=60)
    while build.status in ("READY", "RUNNING"):
        build = client.build(build.id).get(wait_for_finish=60)
    if build.status != "SUCCEEDED":
        raise SystemExit(f"The private copy did not build ({build.status}). See build {build.id} in Apify Console.")


def main() -> int:
    options = argparse.ArgumentParser(description=__doc__.split("\n", 1)[0])
    options.add_argument("--actor", default=os.environ.get("CITEBASE_TEST_ACTOR"), help="id of a private test Actor of yours")
    options.add_argument("--keep", action="store_true", help="leave the robot's stores named, to look at them")
    chosen = options.parse_args()
    token = os.environ.get("APIFY_TOKEN")
    if not token or not chosen.actor:
        options.error("set APIFY_TOKEN, and name a private test Actor with --actor or CITEBASE_TEST_ACTOR")
    client = ApifyClient(token)
    actor = client.actor(chosen.actor).get()
    if actor is None or actor.id == LIVE or actor.is_public or actor.user_id != client.user().get().id:
        raise SystemExit("Choose a private Actor of your own. The robot replaces its code.")
    stem = "cbrobot-" + time.strftime("%m%d%H%M%S")
    upload(client, actor, stem)
    me, failed = Customer(client, token, actor, stem), 0
    me.next_day()  # a server run of an earlier copy would answer with old code
    for words, step in STEPS:
        began = time.monotonic()
        try:
            step(me)
            print(f"ok      {time.monotonic() - began:5.1f}s  {words}", flush=True)
        except Exception as error:
            failed += 1
            print(f"FAILED  {time.monotonic() - began:5.1f}s  {words}\n                {type(error).__name__}: {error}", flush=True)
    me.next_day()
    if chosen.keep:
        print(f"Its stores are named {stem}-…")
    else:
        me.forget()
    print("The first day works." if not failed else f"{failed} of {len(STEPS)} steps failed. Do not release this.")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
