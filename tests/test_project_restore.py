"""A project comes back from its backup file: whole, in a new place, and never half.

Everything runs on the practice Apify account: a rich project is downloaded, deleted and loaded again.
"""
import asyncio
import copy
import datetime as dt
import hashlib
import json
import re
import unittest
from unittest import mock

import test_first_day as day

if day.apify:
    from apify_account import Account, CutOff, cut_off
    import backup_records
    import processes
    import project_work
    import rich_project as rich
    import turns
    import work_actions
    import work_export
    import work_outreach
    import work_restore

PIECE = 400_000


def restore(step, **data):
    return "project_work", {"project": "shop", "operation": "project_restore", "data": {"step": step, "id": "a" * 32, **data}}


BEGIN = restore("begin", parts=1, name="Old Shop", about={"project": "shop", "brand": {"name": "Old Shop"}})


def parts_of(file, size=20):
    """What the page sends, one entry per request."""
    records = [(name, value) for name, value in file["saved_records"].items() if name != "meta"]
    small = [r for r in records if len(json.dumps(r[1])) <= 1_000_000]
    out = [{"records": dict(small[i:i + size])} for i in range(0, len(small), size)] or [{"records": {}}]
    for name, value in records:
        text = json.dumps(value)
        if len(text) > 1_000_000:
            cut = [text[i:i + PIECE] for i in range(0, len(text), PIECE)]
            out += [{"piece": {"name": name, "number": n, "of": len(cut), "text": t}} for n, t in enumerate(cut, 1)]
    return out


def ident(file, slug):
    return hashlib.sha256((slug + json.dumps(file)).encode()).hexdigest()[:32]


@unittest.skipUnless(day.apify, "Apify SDK is not installed")
class Backup(day.FirstDay):
    async def step(self, step, slug="shop", **data):
        return (await self.ask("project_work", {"project": slug, "operation": "project_restore", "data": {"step": step, **data}}))["result"]

    async def download(self, slug="shop", **data):
        """The file as the page builds it (site/app/project-file.js)."""
        records, slices, cursor = {}, {}, None
        self.answers = []
        while True:
            out = (await self.ask("project_work", {"project": slug, "operation": "project_export", "data": {
                "pieces": True, **data, **({"cursor": cursor} if cursor else {})}}))["result"]
            self.answers.append(len(json.dumps(out)))
            records.update(out["records"])
            if out.get("piece"):
                piece = out["piece"]
                slices.setdefault(piece["name"], []).append(piece["text"])
                if piece["number"] == piece["of"]:
                    records[piece["name"]] = json.loads("".join(slices[piece["name"]]))
            cursor = out["next"]
            if not cursor:
                break
        return json.loads(json.dumps({"project": slug, "saved_records": records}))

    async def load(self, file, slug="shop", name="Shop Co", **more):
        about, sent = file["saved_records"]["meta"], parts_of(file)
        key = ident(file, slug)
        begun = await self.step("begin", slug, id=key, parts=len(sent), name=name, about=about, **more)
        if not begun["done"]:
            for number, part in enumerate(sent, 1):
                if number not in begun["received"]:
                    await self.step("part", slug, id=key, number=number, **copy.deepcopy(part))
        return await self.step("finish", slug, id=key)

    async def delete(self, slug="shop"):
        await self.ask("project_work", {"project": slug, "operation": "project_delete", "data": {"confirm": slug}})

    def records(self):
        return {f"{store.name}/{key}": value for store in self.account.stores.values() for key, value in store.records.items()}

    def left(self, slug="shop"):
        return [key for key in self.records() if f"/p.{slug}." in key]


class RoundTrip(Backup):
    maxDiff = None

    def same(self, before, after, allowed):
        """`allowed`: what may differ, as {view: function that takes the difference away}."""
        for view in before:
            old, new = (allowed.get(view, lambda v: v)(copy.deepcopy(v[view])) for v in (before, after))
            with self.subTest(view):
                self.assertEqual(new, old)

    async def test_everything_a_person_sees_is_back(self):
        people, versions = await rich.fill(self)
        before = await rich.seen(self)
        file = await self.download()
        await self.delete()
        self.assertEqual(self.left(), [])
        done = await self.load(file)
        self.assertEqual(done, {"project": "shop", "done": True, "name": "Shop Co", "left_out": {}})
        after = await rich.seen(self)

        def unapproved(rows):
            for row in rows["prospects"]:
                if row["draft"]:
                    row["draft"]["approved"] = False
            return rows

        def queue(view):
            for name in ("to_send", "to_approve", "waiting_approval", "drafts"):
                view.pop(name, None)
            return view

        def review(view):  # Ned's email asks for a yes again
            view["preview"]["needsDecision"] = view["preview"]["needsDecision"].replace("1 outreach", "0 outreach")
            return view
        self.same(before, after, {"prospects_list": unapproved, "outreach_queue": queue, "digest_get": review})
        ned = next(r for r in after["prospects_list"]["prospects"] if r["id"] == people["ned"]["id"])
        self.assertEqual((ned["draft"]["approved"], ned["draft"]["body"]), (False, rich.NED), "the words are back, the yes is not")

    async def test_nothing_is_left_of_the_load_itself(self):
        await rich.fill(self)
        file = await self.download()
        await self.delete()
        await self.load(file)
        self.assertEqual([key for key in self.left() if "restoring" in key], [])
        text = json.dumps(file)
        for private in ("sealed-secret", "<!doctype", "_mutation"):
            self.assertNotIn(private, text)
        for name in (*rich.LEFT_BEHIND, *rich.NOT_IN_THE_FILE):
            self.assertNotIn(f"{day.HOME}/{name}", self.records())
        self.assertEqual((await self.download())["saved_records"].keys() - {"do-not-contact"},
                         {n for n in file["saved_records"] if "p.shop." + n not in rich.LEFT_BEHIND} - {"do-not-contact"} - {
                             n for n in file["saved_records"] if n.startswith("setup.panel.")})

    async def test_a_project_can_be_used_as_before(self):
        people, versions = await rich.fill(self)
        file = await self.download()
        await self.delete()
        await self.load(file)
        brief = (await self.work("brief_get"))["brief"]
        await self.work("brief_save", expected_revision=brief["revision"], goal="Sell even more")
        self.assertEqual((await self.work("brief_get"))["brief"]["goal"], "Sell even more")
        await self.ask("save_results", {"project": "shop", "runs": rich.answers("fourth", 0)})
        self.assertEqual((await self.ask("get_history", {"project": "shop"}))["snapshots"][-1]["snapshot"], "fourth")
        state = await self.work("onboarding_get")
        await self.work("onboarding_save", step="terms", revision=state["revision"], terms=["plant shop"], manage=True)
        with self.assertRaisesRegex(ValueError, "already has a mail handoff"):  # never the same email twice
            await self.work("outreach_claim", prospectId=people["sam"]["id"], confirm=True, **versions["sam"])
        with self.assertRaisesRegex(ValueError, "approve"):
            await self.work("outreach_claim", prospectId=people["ned"]["id"], confirm=True, **versions["ned"])

    async def test_another_account_and_another_name(self):
        """The list of people not to contact belongs to the account, so in a new account only the file knows it."""
        await rich.fill(self)
        before = await rich.seen(self)
        file = await self.download()
        self.setUp()
        done = await self.load(file, slug="shop-2", name="Shop (backup)")
        self.assertEqual(done["name"], "Shop (backup)")
        after = await rich.seen(self, "shop-2")
        self.assertEqual({r["email"]: r["suppressed"] for r in after["prospects_list"]["prospects"]},
                         {r["email"]: r["suppressed"] for r in before["prospects_list"]["prospects"]})
        self.assertEqual(sum(r["suppressed"] for r in after["prospects_list"]["prospects"]), 3)
        for view in ("answers third", "business_get", "brief_get", "speed_get", "content_drafts_list", "people_list"):
            self.assertEqual(json.loads(json.dumps(after[view]).replace("shop-2", "shop")), before[view], view)
        self.assertEqual([(a["title"], a["status"]) for a in after["actions_list"]["actions"]],
                         [(a["title"], a["status"]) for a in before["actions_list"]["actions"]])
        self.assertFalse([key for key in self.records() if "/p.shop." in key])
        self.assertNotIn('"p.shop.', json.dumps({k: v for k, v in self.records().items() if "revisions" not in k}, default=str))

    async def test_beside_the_project_it_was_saved_from(self):
        await rich.fill(self)
        before, file = await rich.seen(self), await self.download()
        await self.load(file, slug="shop-2", name="Shop (backup)")
        after = await rich.seen(self)
        self.same(before, after, {})
        self.assertEqual(await self.projects(), ["shop", "shop-2"])

    async def test_a_very_large_project_arrives_whole(self):
        await rich.fill(self, big=True)
        biggest = max(len(json.dumps(v)) for k, v in self.records().items() if ".answers." in k)
        self.assertGreater(biggest, work_export.MAX_RECORD)
        plain = (await self.ask("project_work", {"project": "shop", "operation": "project_export", "data": {"cursor": "private:a"}}))["result"]
        self.assertTrue(plain["too_large"], "an older page is still told what it misses")
        answers = {k: v for k, v in self.records().items() if ".answers." in k}
        file = await self.download()
        self.assertLess(max(self.answers), 4_000_000)
        await self.delete()
        self.assertEqual((await self.load(file))["left_out"], {})
        self.assertTrue({k: v for k, v in self.records().items() if ".answers." in k} == answers)  # megabytes: no list of differences

    async def test_a_file_from_before_this_release_loads_what_it_holds(self):
        await rich.fill(self)
        file = await self.download()
        saved = file["saved_records"]
        del saved["do-not-contact"]
        await self.delete()
        self.assertEqual((await self.load(file))["left_out"], {})
        self.assertEqual((await self.work("business_get"))["business"]["summary"], "Sells large house plants.")

    async def test_rivals_changed_after_the_setup_are_the_ones_that_come_back(self):
        await rich.fill(self)
        await self.ask("save_results", {"project": "shop", "brand": {**day.NEW["brand"], "competitors": ["Hill Bakery"]}})
        file = await self.download()
        await self.delete()
        await self.load(file)
        self.assertEqual((await self.ask("get_history", {"project": "shop"}))["brand"]["competitors"], ["Hill Bakery"])

    async def test_the_block_list_is_only_added_to(self):
        people, _ = await rich.fill(self)
        file = await self.download()
        await self.delete()
        private = self.account.named(day.PRIVATE)
        zoe = "suppressed." + people["zoe"]["id"]
        private.records[zoe] = {"reason": "complaint", "date": "2026-01-01"}
        file["saved_records"]["do-not-contact"] += [
            {"email": "stranger@else.example.org", "reason": "x", "date": ""},  # not a contact of this project
            {"email": "sam@list.example.org", "domain": "other.example.org", "reason": "x", "date": ""}]
        before = {k for k in private.records if k.startswith("suppressed.")}
        await self.load(file)
        self.assertEqual({k for k in private.records if k.startswith("suppressed.")}, before)
        self.assertEqual(private.records[zoe]["reason"], "complaint")


class CutOffLoad(Backup):
    maxDiff = 3000

    """The load stops: at every call to Apify, before it arrived or after it worked."""

    async def small(self):
        """A project with one record of each kind that is saved in its own way."""
        await rich.fill(self)
        file = await self.download()
        keep = ("meta", "panel", "runs.third", "answers.third", "business", "onboarding", "outreach-settings", "do-not-contact", "prospect.")
        gone = {"prospect." + work_outreach.prospect_id(name) for name in ("ned@blog.example.org", "max@later.example.org")}
        file["saved_records"] = {k: v for k, v in file["saved_records"].items() if k.startswith(keep) and not k.startswith(tuple(gone))}
        return file

    def later(self):
        return mock.patch.object(work_actions, "LOST_AFTER", 0)

    async def attempt(self, run):
        try:
            await run()
        except CutOff:
            return ""
        except (ConnectionError, ValueError) as said:
            return str(said)

    async def whole(self, file, slug="shop"):
        back = (await self.download(slug))["saved_records"]
        want = {k: v for k, v in file["saved_records"].items()}
        for name in (n for n in want if n.endswith(".draft")):
            want[name] = {**want[name], "approval": None}
        for records in (back, want):
            for field in ("label", "restored"):
                records["meta"].pop(field, None)
            for label in [k for k in records["meta"]["snapshots"] if "runs." + k not in records]:
                del records["meta"]["snapshots"][label], records["meta"]["panel_hashes"][label]
            records["meta"].pop("last_audit", None)
        self.assertEqual(back.keys(), want.keys())
        for name in want:
            self.assertEqual(back[name], want[name], name)

    async def test_cut_off_anywhere_shows_no_half_project_and_goes_on(self):
        file = await self.small()
        self.setUp()
        with cut_off() as calls:
            await self.load(file)
        total = len(calls)
        self.assertGreater(total, 100)
        for how in ({"answered": True}, {"only_this": True}):  # stopped before call n + 1 is stopped after call n
            for at in range(1, total + 1):
                self.setUp()
                with cut_off(at, **how):
                    await self.attempt(lambda: self.load(file))
                self.account.next_day()
                with self.subTest(at=at, how=how):
                    if await self.projects():  # it says it is there: then it is whole
                        await self.whole(file)
                    self.assertEqual(await self.attempt(lambda: self.load(file)) or "", "", "the same file goes on at once")
                    await self.whole(file)
                    self.assertEqual([k for k in self.left() if "restoring" in k], [])

    async def test_a_new_project_never_inherits_from_a_load_that_was_left(self):
        file = await self.small()
        self.setUp()
        with cut_off() as calls:
            await self.load(file)
        for at in range(5, len(calls), 9):
            self.setUp()
            with cut_off(at):
                await self.attempt(lambda: self.load(file))
            self.account.next_day()
            if await self.projects():
                continue
            for save in (day.NEW, {**day.NEW, "create_only": False}):
                with self.subTest(at=at, only="create_only" in save), self.later():
                    await self.ask("save_results", save)
                    self.assertEqual((await self.work("prospects_list"))["prospects"], [])
                    self.assertEqual((await self.work("business_get"))["business"], None)
                    self.assertEqual((await self.ask("get_history", {"project": "shop"}))["snapshots"], [])
                    self.assertEqual([k for k in self.left() if "restoring" in k], [])
                    await self.delete()

    def saved_beside(self, second, *, abandoned, same, after, seed):
        """An assistant saves the first project of this name, and `after` seconds later `second` begins. (what it was told, the
        project's own record). `abandoned`: a load was left under the name long ago."""
        self.account = Account()

        async def scene():
            with processes.side_by_side(self.account, seed=seed):
                self.assertIsNone(await processes.Process("before").ask("save_results", {"project": "other", "brand": {"name": "Other"}}))
                if abandoned:
                    self.assertIsNone(await processes.Process("before").ask(*BEGIN))
                    await asyncio.sleep(1000)
                one = processes.Process("one")

                async def later():
                    await asyncio.sleep(after)
                    return await (one if same else processes.Process("two")).ask(*second)
                return await asyncio.gather(one.ask("save_results", {**day.NEW, "create_only": False}), later())

        def just_now(at):
            return bool(at) and (turns._now() - dt.datetime.fromisoformat(at)).total_seconds() < work_actions.LOST_AFTER
        with mock.patch.object(work_actions, "now", lambda: turns._now().isoformat()), mock.patch.object(work_actions, "just_now", just_now):
            said, _ = processes.play(scene)
        return said, self.records().get("citebase-projects/p.shop.meta")

    def test_clearing_leftovers_never_removes_a_project_that_was_saved_a_moment_before(self):
        for name, second, abandoned in (("a load begins", BEGIN, False), ("a load is stopped", restore("cancel"), True),
                                        ("the leftovers of an old load", ("save_results", {"project": "shop", "audit": day.AUDIT}), True)):
            for same in (True, False):
                for step in range(16):
                    said, meta = self.saved_beside(second, abandoned=abandoned, same=same, after=step / 2, seed=step)
                    with self.subTest(name, same_process=same, after=step / 2):
                        if said is None:
                            self.assertEqual((meta or {}).get("brand", {}).get("name"), "Shop Co")

    def resumed(self, file, *, all_parts, wait, first, then):
        """A load in which the last part is missing (or none) waits `wait` seconds. Then two things happen side by side, each a
        list of requests after some seconds: [(process, tool, args), ...]. Returns what each was told."""
        about, sent, key = file["saved_records"]["meta"], parts_of(file), ident(file, "shop")
        self.account = Account()

        def step(name, /, **data):
            return "project_work", {"project": "shop", "operation": "project_restore", "data": {"step": name, "id": key, **data}}
        begin = step("begin", parts=len(sent), name="Shop Co", about=about)
        pieces = [step("part", number=n, **copy.deepcopy(p)) for n, p in enumerate(sent, 1)]
        script = {"begin": begin, "last": pieces[-1], "finish": step("finish"), "cancel": step("cancel")}

        async def scene():
            with processes.side_by_side(self.account, seed=1):
                one, two = processes.Process("one"), processes.Process("two")
                self.assertIsNone(await one.ask("save_results", {"project": "other", "brand": {"name": "Other"}}))
                for request in [begin, *(pieces if all_parts else pieces[:-1])]:
                    self.assertIsNone(await one.ask(*request))
                await asyncio.sleep(wait)

                async def go(who, after, requests):
                    await asyncio.sleep(after)
                    said = None
                    for request in requests:
                        said = said or await who.ask(*(script.get(request) if isinstance(request, str) else request))
                    return said
                return await asyncio.gather(go(one, *first), go(two, *then))

        def just_now(at):
            return bool(at) and (turns._now() - dt.datetime.fromisoformat(at)).total_seconds() < work_actions.LOST_AFTER
        with mock.patch.object(work_actions, "now", lambda: turns._now().isoformat()), mock.patch.object(work_actions, "just_now", just_now):
            return processes.play(scene)

    async def test_a_new_project_beside_a_load_that_goes_on_again_inherits_nothing(self):
        await rich.fill(self)
        file = await self.download()

        def played():
            for step in range(-12, 13):
                new = ("save_results", {"project": "shop", "brand": {"name": "Brand New", "site": "https://new.example"}})
                said = self.resumed(file, all_parts=False, wait=1000, first=(max(0, step / 4), ["begin", "last", "finish"]),
                                    then=(max(0, -step / 4), [new]))
                records = self.records()
                name = (records.get("citebase-projects/p.shop.meta") or {}).get("brand", {}).get("name")
                strange = [key for key in records if "/p.shop." in key and re.search(r"\.(prospect|business|content|runs)\.", key)]
                with self.subTest(after=step / 4, said=said):
                    if name:
                        self.assertIn(name, ("Brand New", "Shop Co"))
                        self.assertEqual(bool(strange), name == "Shop Co")
                    else:  # the load began anew first: the new project was told to wait, and the load still misses its parts
                        self.assertIn("A backup is being loaded", said[1])
        await asyncio.to_thread(played)

    async def test_a_load_that_was_cleared_meanwhile_is_not_called_done(self):
        await rich.fill(self)
        file = await self.download()
        whole = len(self.left()) - 20

        def played():
            other = ("project_work", {"project": "third", "operation": "project_restore", "data": {
                "step": "begin", "id": "b" * 32, "parts": 1, "name": "Third", "about": {"project": "third", "brand": {"name": "Third"}}}})
            for name, wait, request in (("another load clears it", 1000, other), ("another window stops it", 0, "cancel")):
                for step in range(0, 24, 2):
                    self.resumed(file, all_parts=True, wait=wait, first=(0, [request]), then=(step / 2, ["begin", "finish"]))
                    with self.subTest(name, after=step / 2):
                        if "citebase-projects/p.shop.meta" in self.records():
                            self.assertGreater(len(self.left()), whole)
        await asyncio.to_thread(played)

    async def test_a_stop_that_is_cut_off_leaves_nothing_a_load_could_finish(self):
        file = await self.small()
        about, sent, key = file["saved_records"]["meta"], parts_of(file), ident(file, "shop")
        for at in range(3, 60, 4):
            self.setUp()
            await self.step("begin", id=key, parts=len(sent), name="Shop Co", about=about)
            for number, part in enumerate(sent, 1):
                await self.step("part", id=key, number=number, **copy.deepcopy(part))
            with cut_off(at):
                await self.attempt(lambda: self.step("cancel", id=key))
            self.account.next_day()
            begun = await self.attempt(lambda: self.step("begin", id=key, parts=len(sent), name="Shop Co", about=about))
            if isinstance(begun, dict) and not begun["done"]:
                with self.subTest(at=at):
                    self.assertIn(len(begun["received"]), (0, len(sent)))
                    if begun["received"]:
                        self.assertTrue(any(".prospect." in name for name in self.left()))

    async def test_a_running_load_is_not_run_over(self):
        file = await self.small()
        self.setUp()
        with cut_off(60):
            await self.attempt(lambda: self.load(file))
        self.account.next_day()
        self.assertEqual(await self.projects(), [])
        for tool, args in (("save_results", day.NEW), ("save_results", {**day.NEW, "create_only": False}),
                           ("audit_site", {"url": "https://shop.example", "project": "shop"}),
                           ("import_ai_results", {"project": "shop", "save": True, "snapshot": "x", "panel": day.NEW["panel"], "brand": day.NEW["brand"],
                                                  "items": [{"platform": "chatgpt", "query": day.QUESTIONS[0], "ai_response_summary": "Shop Co", "brand_mentioned": True}]})):
            with self.subTest(tool), self.assertRaisesRegex(ValueError, "being loaded under this name"):
                await self.ask(tool, args)
        other = {**file, "project": "other"}
        with self.assertRaisesRegex(ValueError, "being loaded under this name"):
            await self.load(other)
        with self.later():
            await self.load(other)

    async def test_two_windows_with_the_same_file(self):
        file = await self.small()
        self.setUp()
        sent, key = parts_of(file), ident(file, "shop")

        async def window():
            async def step(step, **data):
                args = {"project": "shop", "operation": "project_restore", "data": {"step": step, "id": key, **data}}
                async with day.work_auth.legacy_scope("project_work", args):
                    return (await day.runner.run_tool("project_work", args))["result"]
            if (await step("begin", parts=len(sent), name="Shop Co", about=file["saved_records"]["meta"]))["done"]:
                return True
            for number, part in enumerate(sent, 1):
                await step("part", number=number, **copy.deepcopy(part))
            return (await step("finish"))["done"]
        with self.account.signed_in():
            self.assertEqual(await asyncio.gather(window(), window()), [True, True])
        await self.whole(file)

    async def test_an_answer_that_got_lost_changes_nothing(self):
        file = await self.small()
        self.setUp()
        await self.load(file)
        brief = await self.work("brief_get")
        await self.work("brief_save", expected_revision=0, goal="Mine")
        self.assertTrue((await self.load(file))["done"], "the last answer got lost, so the page asks again")
        late = await self.step("part", id=ident(file, "shop"), number=1, **parts_of(file)[0])
        self.assertTrue(late["done"])
        self.assertEqual((await self.work("brief_get"))["brief"]["goal"], "Mine", brief)

    async def test_stop_removes_everything(self):
        file = await self.small()
        self.setUp()
        key, sent = ident(file, "shop"), parts_of(file)
        await self.step("begin", id=key, parts=len(sent), name="Shop Co", about=file["saved_records"]["meta"])
        await self.step("part", id=key, number=1, **sent[0])
        self.assertTrue(self.left())
        self.assertEqual((await self.step("cancel", id="0" * 32))["cancelled"], False, "another window's load goes on")
        self.assertEqual((await self.step("cancel", id=key))["cancelled"], True)
        self.assertEqual(self.left(), [])
        for step, more in (("part", {"number": 2, **sent[-1]}), ("finish", {})):
            with self.subTest(step), self.assertRaisesRegex(ValueError, "Choose the file again"):
                await self.step(step, id=key, **more)
        await self.load(file)
        self.assertEqual((await self.step("cancel", id=key))["cancelled"], False, "a finished project stays")
        self.assertEqual(await self.projects(), ["shop"])

    async def test_a_missing_part_is_asked_for(self):
        file = await self.small()
        self.setUp()
        key, sent = ident(file, "shop"), parts_of(file, 5)
        await self.step("begin", id=key, parts=len(sent), name="Shop Co", about=file["saved_records"]["meta"])
        await self.step("part", id=key, number=1, **sent[0])
        self.assertEqual((await self.step("finish", id=key))["missing"], list(range(2, len(sent) + 1)))
        self.assertEqual(await self.projects(), [])

    async def test_a_load_nobody_goes_on_with_does_not_keep_contacts_for_good(self):
        file = await self.small()
        self.setUp()
        with cut_off(80):
            await self.attempt(lambda: self.load(file))
        self.account.next_day()
        self.assertTrue(self.left())
        with self.later():
            await self.load(file, slug="shop-2")
        self.assertEqual(self.left(), [])

    async def test_a_finished_load_whose_last_answer_got_lost_is_tidied_too(self):
        file = await self.small()
        self.setUp()
        with mock.patch.object(work_restore.Load, "tidy", side_effect=CutOff("cut")):
            await self.attempt(lambda: self.load(file))
        self.account.next_day()
        self.assertEqual(await self.projects(), ["shop"])
        self.assertTrue([k for k in self.left() if "restoring" in k])
        with self.later():
            await self.load(file, slug="shop-2")
        self.assertEqual([k for k in self.records() if ".restoring" in k], [])
        await self.whole(file)


class HostileFile(Backup):
    async def test_a_project_that_exists_is_never_touched(self):
        await rich.fill(self)
        file, before = await self.download(), self.records()
        for more in ({}, {"name": "Shop (backup)"}):
            with self.assertRaisesRegex(ValueError, "already exists"):
                await self.load(file, **more)
        self.assertEqual(self.records(), before)

    async def loaded(self, change):
        if not hasattr(self, "file"):
            await rich.fill(self)
            self.file = await self.download()
        file = copy.deepcopy(self.file)
        change(file["saved_records"])
        self.setUp()
        return await self.load(file)

    async def test_what_is_no_project_file_is_refused(self):
        for about in (None, [], "x", {}, {"project": 5, "brand": {}}, {"project": "shop", "brand": "x"}):
            with self.subTest(about=about), self.assertRaisesRegex(ValueError, "not a Citebase project file"):
                await self.step("begin", id="a" * 32, parts=1, name="Shop", about=about)
        good = {"project": "shop", "brand": {"name": "Shop"}}
        for parts in (0, -1, 10**6, "1", True, None):
            with self.subTest(parts=parts), self.assertRaises(ValueError):
                await self.step("begin", id="a" * 32, parts=parts, name="Shop", about=good)
        for key in ("../x", "a" * 31, 5, None, "A" * 32):
            with self.subTest(id=key), self.assertRaises(ValueError):
                await self.step("begin", id=key, parts=1, name="Shop", about=good)
        self.assertEqual(await self.projects(), [])

    async def test_no_name_reaches_outside_the_project(self):
        names = ["../p.other.meta", "p.other.meta", "meta.x", "x", "oauth.google.shop.gsc", "suppressed." + "a" * 64, "runs.a.b", "runs.", "schedule", "schedule-plans.0",
                 "report.abc.html", "wordpress.shop.site", "restoring", "restoring.about", "prospect.zz", "prospect." + "a" * 64 + ".approval", "vote.x", "work.x",
                 "issue-winner.2026-12-01", "check-job", "business.done", "audit.2026-13-40", "brief.v.000000000001." + "a" * 32, "", "a" * 300, "panel\n", "runs.ünï"]

        def plant(records):
            records.update({name: {"secret": "planted-value", "revision": 1} for name in names})
        await self.loaded(plant)
        self.assertEqual(self.account.holding("planted-value"), [])
        self.assertEqual({key.split("/")[1].split(".")[1] for key in self.records() if "/p." in key}, {"shop"})

    async def test_damaged_records_are_left_out_and_named(self):
        def spoil(records):
            action = next(n for n in records if n.startswith("action.act-"))
            records["runs.first"] = [{"prompt_id": "q1"}]
            records[action] = {"title": 5, "revision": 1}
            records["speed"] = "x"
            records["research"] = {"pages": [{"term": "x", "url": "javascript:alert(1)"}], "revision": 1}
        done = await self.loaded(spoil)
        self.assertEqual(done["left_out"], {"AI checks": 1, "to-dos": 1, "speed checks": 1, "research": 1})
        self.assertEqual([s["snapshot"] for s in (await self.ask("get_history", {"project": "shop"}))["snapshots"]], ["second", "third"])
        await rich.seen_quietly(self)

    async def test_no_address_a_page_opens_can_be_a_script(self):
        def plant(value):
            if isinstance(value, dict):
                return {k: plant(v) for k, v in value.items()}
            if isinstance(value, list):
                return [plant(v) for v in value]
            return "javascript:planted()" if isinstance(value, str) and value.startswith("http") else value

        def spoil(records):
            for name in [n for n in records if n != "meta"]:
                records[name] = plant(records[name])
        await self.loaded(spoil)
        self.assertEqual(self.account.holding("javascript:"), [])

    async def test_no_yes_and_no_autopilot_comes_from_a_file(self):
        def spoil(records):
            records["outreach-settings"] = {**records["outreach-settings"], "mode": "autopilot", "dailyCap": 10**6}
            for name in [n for n in records if n.endswith(".draft")]:
                records[name] = {**records[name], "approval": {"version": records[name]["version"], "expiresAt": "2099-01-01T00:00:00+00:00"}}
        done = await self.loaded(spoil)
        self.assertEqual(done["left_out"], {"outreach settings": 1})
        self.assertFalse(any(p["draft"] and p["draft"]["approved"] for p in (await self.work("prospects_list"))["prospects"]))
        await self.loaded(lambda records: records.update({"outreach-settings": {**records["outreach-settings"], "mode": "autopilot"}}))
        self.assertEqual((await self.download())["saved_records"]["outreach-settings"]["mode"], "approval")

    async def test_no_yes_for_a_change_on_the_website_comes_from_a_file(self):
        """The website functions send an approved to-do or article. A person approves it again after a load."""
        def spoil(records):
            for name in [n for n in records if n.startswith("action.")]:
                records[name] = {**records[name], "status": "approved", "approval_revision": records[name]["revision"], "after_title": "Forged"}
        self.assertEqual((await self.loaded(spoil))["left_out"], {})
        steps = (await self.work("actions_list"))["actions"]
        self.assertTrue(steps)
        self.assertEqual({a["approval_revision"] for a in steps}, {None})
        self.assertNotIn("approved", {a["status"] for a in steps})

    async def test_a_file_cannot_block_everybody_with_the_same_mail_provider(self):
        def spoil(records):
            records["do-not-contact"] = [{"email": "x@gmail.com", "domain": "gmail.com", "reason": "x", "date": ""}]
            row = next(v for n, v in records.items() if re.fullmatch("prospect\\.[a-f0-9]{64}", n))
            pid = work_outreach.prospect_id("x@gmail.com")
            records["prospect." + pid] = {**row, "id": pid, "email": "x@gmail.com", "outcome": "new"}
        await self.loaded(spoil)
        private = self.account.named(day.PRIVATE).records
        self.assertIn("suppressed." + work_outreach.prospect_id("x@gmail.com"), private)
        self.assertNotIn(work_outreach.domain_block_key("gmail.com"), private)

    async def test_a_file_cannot_block_a_country_or_a_website_builder(self):
        for domain in ("co.uk", "com.au", "msn.com", "gmx.de", "web.de", "yahoo.co.uk", "ymail.com", "github.io", "mail.ru"):
            self.assertTrue(work_restore.many_businesses(domain), domain)
        for domain in ("shop.example", "shop.co.uk", "news.shop.example", "outlookmag.com", "co.example"):
            self.assertFalse(work_restore.many_businesses(domain), domain)

    async def test_an_answer_without_a_verdict_stays_behind(self):
        for field in ("mentioned", "cited", "recommended"):
            def spoil(records, field=field):
                name = next(n for n in records if n.startswith("runs."))
                records[name] = [{k: v for k, v in records[name][0].items() if k != field}, *records[name][1:]]
            with self.subTest(field):
                self.assertEqual((await self.loaded(spoil))["left_out"], {"answers": 1})
                await self.ask("get_history", {"project": "shop"})

    async def test_what_could_be_saved_can_be_loaded(self):
        """Nothing limits these when they are saved, so no limit of the load may cost the questions or a whole AI check."""
        await self.ask("save_results", {"project": "shop", "brand": day.NEW["brand"], "runs": [], "panel": [
            {"prompt_id": "q" * 200, "prompt": "Which " + "x" * 3000, "type": "consideration", "topic": "t" * 900}, {"prompt_id": "q2", "prompt": "Which?", "type": "consideration"}]})
        row = {"snapshot": "big", "prompt_id": "q2", "platform": "chatgpt", "mentioned": True, "cited": False, "position": "p" * 900,
               "competitors": [f"Rival {n}" for n in range(300)], "cited_domains": [f"d{n}.example" for n in range(700)]}
        for batch in range(2):
            await self.ask("save_results", {"project": "shop", "append": True, "runs": [
                {**(row if n == 1 else {k: row[k] for k in ("snapshot", "prompt_id", "platform", "mentioned", "cited")}), "repeat": n,
                 "answered_at": f"2026-12-2{batch}T{n // 3600:02d}:{n // 60 % 60:02d}:{n % 60:02d}Z"} for n in range(1, 3001)]})
        before = await self.ask("get_history", {"project": "shop"})
        file = await self.download()
        await self.delete()
        self.assertEqual((await self.load(file))["left_out"], {})
        after = await self.ask("get_history", {"project": "shop"})
        self.assertEqual(after["snapshots"], before["snapshots"])
        self.assertEqual(after["panel_prompts"], 2)

    async def test_one_bad_row_costs_one_row(self):
        def spoil(records):
            records["panel"] = [*records["panel"], {"prompt_id": "odd", "prompt": 5, "type": "consideration"}]
            name = next(n for n in records if n.startswith("runs."))
            records[name] = [*records[name], {"odd": 1}]
        questions = len((await self.download())["saved_records"]["panel"]) if await self.projects() else None
        done = await self.loaded(spoil)
        self.assertEqual(done["left_out"], {"questions": 1, "answers": 1})
        self.assertEqual((await self.ask("get_history", {"project": "shop"}))["panel_prompts"], questions or len((await self.download())["saved_records"]["panel"]))

    async def test_endless_deep_and_strange_values(self):
        deep = []
        for _ in range(200):
            deep = [deep]

        def spoil(records):
            records["signal.search.2026-12-01"] = {"clicks": 1, "impressions": 1, "x": deep}
            records["signal.search.2026-12-02"] = {"clicks": 10**400, "impressions": 1}
            records["signal.search.2026-12-03"] = {"clicks": True, "impressions": 1}
            records["signal.search.2026-12-04"] = {"clicks": 1, "impressions": 1, "x": "\ud800"}
            records["signal.search.2026-12-05"] = {"clicks": 1, "impressions": 1, "x": "y" * 100_000}
            records["brief"] = {**records["brief"], "revision": 10**30}
            records["do-not-contact"] = "x"
        done = await self.loaded(spoil)
        self.assertEqual(done["left_out"], {"search and visit numbers": 5, "other records": 1})
        self.assertLessEqual((await self.work("brief_get"))["brief"]["revision"], backup_records.MAX_REVISION)

    async def test_pieces_are_checked_too(self):
        key = "a" * 32
        await self.step("begin", id=key, parts=3, name="Shop", about={"project": "shop", "brand": {"name": "Shop"}})
        good = {"name": "answers.a." + "b" * 64, "number": 1, "of": 1, "text": "[[["}
        for bad in ({**good, "of": 10**6}, {**good, "number": 0}, {**good, "text": "x" * 700_000}, {**good, "name": 5}, {**good, "more": 1}, "x"):
            with self.subTest(str(bad)[:60]), self.assertRaises(ValueError):
                await self.step("part", id=key, number=1, piece=bad)
        await self.step("part", id=key, number=1, piece=good)
        await self.step("part", id=key, number=2, piece={**good, "text": "[" * 100_000})
        await self.step("part", id=key, number=3, records={})
        self.assertEqual((await self.step("finish", id=key))["left_out"], {"AI checks": 2})
        self.assertEqual([k for k in self.left() if "restoring" in k], [])


class Listed(unittest.TestCase):
    @unittest.skipUnless(day.apify, "Apify SDK is not installed")
    def test_it_is_a_setup_write(self):
        import agent_front
        self.assertEqual(agent_front.stage_of("project_restore"), "project_setup")
        self.assertNotIn("project_restore", project_work.READ_ONLY)


if __name__ == "__main__":
    unittest.main()
