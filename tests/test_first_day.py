"""A brand-new customer's first day, on a practice account that refuses what Apify refuses (tests/apify_account.py).

Until 0.5.16 the first store was made with the person's sign-in. Apify then refused it to the engine, the engine opened
a second, empty store, and the first project was gone on the next click.
"""
import asyncio
import datetime as dt
import json
from pathlib import Path
import shutil
import subprocess
import sys
import unittest
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))

try:
    import apify  # noqa: F401
except ImportError:  # the connector's packages are not installed
    apify = None
    ACTOR_ID = "none"
else:  # a mistake in one of our own files is an error here, never a reason to skip
    from apify_account import ACTOR_ID, ENGINE, OWNER, PERSON, Account, Handle
    import runner
    import storage
    import work_auth
    import work_halves

QUESTIONS = ["Which plant shop is best?", "Where can I buy large house plants?", "Who delivers plants the next day?"]
NEW = {"project": "shop", "create_only": True,
       "brand": {"name": "Shop Co", "domain": "shop.example", "site": "https://shop.example", "competitors": ["Rival"]},
       "settings": {"country": "us", "language": "en"},
       "panel": [{"prompt_id": f"q{i}", "prompt": q, "type": "consideration"} for i, q in enumerate(QUESTIONS, 1)]}
AGAIN = {"project": "shop", "brand": NEW["brand"], "settings": NEW["settings"]}  # "Save project" pressed once more
AUDIT = {"site": "https://shop.example", "health_score": 71, "subscores": {}, "counts": {"fail": 1}, "pages_checked": 5,
         "status": "ok", "problems": [{"check": "Title", "detail": "x", "level": "fail", "area": "technical",
                                       "example_urls": []}], "passed": [], "key_pages": []}
HOME, SECOND = "citebase-projects", f"citebase-projects-v2-{ACTOR_ID}"
PRIVATE, PRIVATE_SECOND = "citebase-private-answers", f"citebase-private-answers-v2-{ACTOR_ID}"
TURNS = f"citebase-turns-v2-{ACTOR_ID}"
QUEUE, QUEUE_SECOND = "citebase-work-revisions-v1", f"citebase-work-revisions-v1-v2-{ACTOR_ID}"


def answers(text):
    return [{"platform": "chatgpt", "query": q, "brand_mentioned": True, "is_cited_as_source": False, "sentiment": "positive",
             "competitor_mentions": ["Rival"], "cited_urls": ["https://list.example/a"], "answer_truncated": False,
             "ai_response_summary": f"{text} says Shop Co is good", "scraped_at": f"2026-12-25T01:0{i}:00Z",
             "model_used": "x"} for i, q in enumerate(QUESTIONS)]


@unittest.skipUnless(apify, "Apify SDK is not installed")
class FirstDay(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.account = Account()

    async def ask(self, tool, args):
        """One request of the signed-in dashboard."""
        with self.account.signed_in():
            async with work_auth.legacy_scope(tool, args):
                return await runner.run_tool(tool, args)

    async def work(self, operation, **data):
        reply = await self.ask("project_work", {"project": "shop", "operation": operation, "data": data})
        return reply["result"]

    async def revision(self, operation, part=None):
        reply = await self.work(operation)
        return ((reply.get(part) or {}) if part else reply).get("revision", 0)

    async def projects(self):
        return [p["project"] for p in (await self.ask("get_history", {}))["projects"] or []]

    async def questions(self):
        return [q["prompt"] for q in (await self.work("onboarding_get"))["questions"]]

    def person_made(self):
        """An account from before 0.5.17: everything was made with the person's sign-in. Nobody took turns yet."""
        for ident in [ident for ident, queue in self.account.queues.items() if queue.name == TURNS]:
            del self.account.queues[ident]
        for resource in [*self.account.stores.values(), *self.account.queues.values()]:
            resource.maker = PERSON


class NewAccount(FirstDay):
    async def test_the_first_project_is_still_there_on_the_next_click(self):
        await self.ask("save_results", NEW)
        self.assertEqual(await self.projects(), ["shop"])
        self.assertEqual((await self.ask("get_history", {"project": "shop"}))["project"], "shop")
        self.assertEqual(await self.questions(), QUESTIONS)

    async def test_there_is_one_store_of_each_kind_and_the_engine_made_it(self):
        await self.ask("get_history", {})
        self.assertEqual(self.account.made, [], "looking must not create anything")
        await self.ask("save_results", NEW)
        await self.work("business_save", expected_revision=0, source="person", business={"summary": "Sells plants."})
        self.assertEqual(self.account.names("store"), [PRIVATE, HOME])
        self.assertEqual(self.account.names("queue"), [TURNS, QUEUE])
        self.assertEqual({who for who, _, _ in self.account.made}, {ENGINE})
        for store in self.account.stores.values():
            self.assertEqual(store.general_access, "RESTRICTED", store.name)

    async def test_two_first_saves_at_the_same_moment_share_one_store(self):
        other = {**NEW, "project": "cafe", "brand": {**NEW["brand"], "name": "Cafe Co"}}
        with self.account.signed_in():
            async def save(args):
                async with work_auth.legacy_scope("save_results", args):
                    return await runner.run_tool("save_results", args)
            await asyncio.gather(save(NEW), save(other))
        self.assertEqual(sorted(await self.projects()), ["cafe", "shop"])
        self.assertEqual(self.account.names("store"), [HOME])

    async def test_pages_that_load_during_the_first_private_save_are_never_refused(self):
        """The private store used to be open for a moment after it was made, and reading it in that moment failed."""
        await self.ask("save_results", NEW)
        update = Handle.update

        async def slowly(handle, **change):
            await asyncio.sleep(0.02)
            return await update(handle, **change)

        async def call(wait, operation, **data):
            await asyncio.sleep(wait)
            args = {"project": "shop", "operation": operation, "data": data}
            async with work_auth.legacy_scope("project_work", args):
                return await runner.run_tool("project_work", args)
        save = {"expected_revision": 0, "source": "person", "business": {"summary": "Sells plants."}}
        with self.account.signed_in(), mock.patch.object(Handle, "update", slowly):
            await asyncio.gather(call(0, "business_save", **save), *(call(n / 500, "outreach_queue") for n in range(20)))
        self.assertEqual((await self.work("business_get"))["business"]["summary"], "Sells plants.")

    async def test_a_run_without_the_persons_sign_in_opens_the_same_project(self):
        await self.ask("save_results", NEW)
        made = list(self.account.made)
        with self.account.run():
            reply = await runner.run_tool("get_history", {})
        self.assertEqual([p["project"] for p in reply["projects"]], ["shop"])
        self.assertEqual(self.account.made, made)

    async def test_a_project_first_saved_by_a_run_is_there_after_signing_in(self):
        with self.account.run():
            await runner.run_tool("save_results", {**NEW, "create_only": False})
        self.assertEqual(await self.projects(), ["shop"])
        self.assertEqual(await self.questions(), QUESTIONS)


class EveryFirstRecord(FirstDay):
    """The first private record of every kind used to vanish, and goals and "what you sell" stayed locked for good."""

    async def kept(self, save, read):
        await self.ask("save_results", NEW)
        for word in ("ZEBRA", "OKAPI"):
            await save(word)
            self.assertIn(word.lower(), json.dumps(await read()).lower())
        self.assertLessEqual(set(self.account.names("store")), {PRIVATE, HOME})

    async def test_what_you_sell(self):
        async def save(text):
            await self.work("business_save", expected_revision=await self.revision("business_get"), source="person",
                            business={"summary": text})
        await self.kept(save, lambda: self.work("business_get"))

    async def test_goals(self):
        async def save(text):
            await self.work("brief_save", expected_revision=await self.revision("brief_get", "brief"), goal=text)
        await self.kept(save, lambda: self.work("brief_get"))

    async def test_to_do(self):
        await self.kept(lambda text: self.work("action_save", title=text), lambda: self.work("actions_list"))

    async def test_contact(self):
        def save(text):
            word = text.lower()
            return self.work("prospect_save", recipientType="editor", email=f"{word}@example.org", asset="x",
                             sourceUrl=f"https://example.org/{word}", readerFit=text, contactProvenance="x")
        await self.kept(save, lambda: self.work("prospects_list"))

    async def test_do_not_contact(self):
        """The first address someone must not write to is the one that matters most."""
        await self.ask("save_results", NEW)
        await self.work("dnc_save", entry="zebra@example.org", reason="unsubscribed")
        await self.work("prospect_save", recipientType="editor", email="zebra@example.org", asset="x",
                        sourceUrl="https://example.org/zebra", readerFit="x", contactProvenance="x")
        contact, = (await self.work("prospects_list"))["prospects"]
        self.assertTrue(contact["suppressed"])

    async def test_draft(self):
        await self.kept(lambda text: self.work("content_draft_save", type="answer_article", title=text, body=text),
                        lambda: self.work("content_drafts_list"))

    async def test_question(self):
        async def save(text):
            await self.work("questions_update", revision=await self.revision("onboarding_get"), add=[f"Which {text} shop?"])
        await self.kept(save, self.questions)

    async def test_keyword(self):
        async def save(text):
            await self.work("research_import", expected_revision=await self.revision("research_get"), source="x",
                            observed_at="2026-12-25", keywords=[{"term": text.lower(), "search_volume": 5}])
        await self.kept(save, lambda: self.work("research_get"))

    async def test_paid_answers(self):
        async def save(text):
            await self.ask("import_ai_results", {"project": "shop", "items": answers(text), "snapshot": text, "save": True})

        async def read():
            return [await self.ask("get_history", {"project": "shop", "answer_review": {"snapshot": s, "offset": 0}})
                    for s in ("ZEBRA", "OKAPI") if f"p.shop.runs.{s}" in self.account.named(HOME).records]
        await self.kept(save, read)


class AccountTheEngineMayNotOpen(FirstDay):
    """An account from before this release: its stores were made with the person's sign-in."""

    async def asyncSetUp(self):
        await self.ask("save_results", NEW)
        await self.work("business_save", expected_revision=0, source="person", business={"summary": "Sells plants."})
        self.person_made()
        self.made = list(self.account.made)

    async def test_it_stays_on_its_own_stores(self):
        self.assertEqual(await self.projects(), ["shop"])
        self.assertEqual(await self.questions(), QUESTIONS)
        self.assertIn("Sells plants.", json.dumps(await self.work("business_get")))
        await self.work("action_save", title="A job")
        self.assertIn("A job", json.dumps(await self.work("actions_list")))
        self.assertEqual(self.account.made, [*self.made, (ENGINE, "queue", TURNS)], "only the queue in which saves take turns")

    async def test_a_run_without_the_sign_in_says_so_and_never_starts_a_second_store(self):
        with self.account.run():
            for tool, args in (("get_history", {}), ("save_results", AGAIN)):
                with self.subTest(tool=tool), self.assertRaisesRegex(ValueError, "project_store_id"):
                    await runner.run_tool(tool, args)
        self.assertEqual(self.account.made, self.made)

    async def test_a_run_that_was_given_the_store_opens_it(self):
        home = self.account.named(HOME).id
        with self.account.run(granted=[home]):
            self.assertEqual([p["project"] for p in (await runner.run_tool("get_history", {}))["projects"]], ["shop"])
            with storage.project_store_grant(home):
                self.assertEqual([p["project"] for p in (await runner.run_tool("get_history", {}))["projects"]], ["shop"])
        self.assertEqual(self.account.made, self.made)


class LostRecord(FirstDay):
    """A saved record can be lost: it went to a store this account no longer uses, or somebody cleaned up in Apify.
    Its receipt stays behind, and until 0.5.16 that locked the box for good."""

    async def asyncSetUp(self):
        await self.ask("save_results", NEW)
        sleep, self.pauses, self.meanwhile = asyncio.sleep, [], lambda: None

        async def pause(seconds):
            if seconds:
                self.pauses.append(seconds)
                self.meanwhile()
            await sleep(0)
        patched = mock.patch("asyncio.sleep", new=pause)
        patched.start()
        self.addCleanup(patched.stop)

    def private(self):
        return self.account.named(PRIVATE).records

    def lose(self):
        """Every private record is gone, and has been for a while."""
        self.private().clear()
        for queue in self.account.queues.values():
            for receipt in queue.records.values():
                receipt.user_data.at = "2026-01-01T00:00:00+00:00"

    async def goal(self, text, expected):
        return (await self.work("brief_save", goal=text, expected_revision=expected))["brief"]

    async def test_the_box_opens_empty_and_saves_again(self):
        await self.goal("First", 0)
        await self.goal("Second", 1)
        self.lose()
        self.assertEqual((await self.work("brief_get"))["brief"]["goal"], "")
        saved = await self.goal("Third", 0)
        self.assertEqual((saved["goal"], saved["revision"]), ("Third", 3))
        self.assertEqual((await self.work("brief_get"))["brief"]["goal"], "Third")
        self.assertEqual((await self.goal("Fourth", 3))["revision"], 4)

    async def test_sending_the_same_save_again_changes_nothing(self):
        await self.goal("First", 0)
        contact = {"email": "editor@shipping-news.example", "recipientType": "customer",
                   "sourceUrl": "https://shipping-news.example/tools", "readerFit": "Small shops"}
        await self.work("prospect_save", **contact)
        await self.work("onboarding_save", revision=0, step="competitors", competitors=["Labelwise"])
        self.lose()
        one, two = await self.goal("Second", 0), await self.goal("Second", 0)
        self.assertEqual(one, two)
        for operation, data in (("prospect_save", contact),
                                ("onboarding_save", {"revision": 0, "step": "competitors", "competitors": ["Postmark"]})):
            one, two = await self.work(operation, **data), await self.work(operation, **data)
            self.assertEqual(one, two)
        self.assertEqual(len(self.private()), 3)

    async def test_many_lost_versions_are_stepped_over_quickly(self):
        for number in range(40):
            await self.goal(f"Goal {number}", number)
        self.lose()
        reads = []
        self.account.before = lambda who, action, *_: reads.append(action)
        self.assertEqual((await self.goal("Now", 0))["revision"], 41)
        self.assertLess(reads.count("read vote"), 150)

    async def test_of_two_people_saving_at_once_only_one_wins(self):
        await self.goal("First", 0)
        self.lose()
        await self.goal("Second", 0)
        with self.assertRaisesRegex(ValueError, "changed|Another edit"):
            await self.goal("Third", 0)
        self.assertEqual((await self.work("brief_get"))["brief"]["goal"], "Second")

    async def test_a_record_that_only_shows_up_late_is_not_lost(self):
        await self.goal("First", 0)
        name, value = next((k, v) for k, v in self.private().items() if ".brief.v." in k)
        self.private()[name] = None  # listed, but its text is not there yet
        self.meanwhile = lambda: self.private().update({name: value})
        self.assertEqual((await self.work("brief_get"))["brief"]["goal"], "First")
        self.assertEqual(len(self.pauses), 1)

    async def test_what_somebody_saved_a_moment_ago_is_never_stepped_over(self):
        await self.goal("First", 0)
        name = next(k for k in self.private() if ".brief.v." in k)
        value, self.private()[name] = self.private()[name], None  # listed, but Apify does not hand out its text yet
        for attempt in (self.goal("Second", 0), self.work("brief_get")):
            with self.assertRaisesRegex(ValueError, "a moment ago"):
                await attempt
        self.private()[name] = value
        self.assertEqual((await self.work("brief_get"))["brief"]["goal"], "First")
        self.assertEqual(len([k for k in self.private() if ".brief.v." in k]), 1)

    async def test_a_status_that_names_its_revision_follows_the_number(self):
        saved = (await self.work("action_save", title="A job", finding_id="audit-title"))["action"]
        self.lose()
        again = (await self.work("action_save", title="A job", finding_id="audit-title", status="approved"))["action"]
        self.assertEqual((again["id"], again["revision"], again["approval_revision"]), (saved["id"], 2, 2))

    async def test_every_save_names_the_number_it_was_saved_under(self):
        row = {"source": "x", "observed_at": "2026-12-25"}

        def job(number):
            return {"at": f"2026-12-25T01:00:0{number}.000Z", "round": "2026-12-25", "append": False, "runs": [],
                    "start_state": "starting", "import_state": None}
        await self.work("research_import", expected_revision=0, keywords=[{"term": "one", "search_volume": 5}], **row)
        await self.work("check_job_save", job=job(1))
        self.lose()
        said = await self.work("research_import", expected_revision=0, keywords=[{"term": "two", "search_volume": 5}], **row)
        await self.work("research_import", expected_revision=said["revision"], keywords=[{"term": "three", "search_volume": 5}], **row)
        said = await self.work("check_job_save", job=job(2))
        self.assertEqual((said["revision"], (await self.work("check_job_get"))["revision"]), (2, 2))

    async def test_the_same_draft_sent_twice_after_a_loss_is_one_save(self):
        contact = {"recipientType": "editor", "email": "zebra@example.org", "asset": "x", "sourceUrl": "https://example.org/zebra",
                   "readerFit": "x", "contactProvenance": "x"}
        draft = {"prospectId": (await self.work("prospect_save", **contact))["prospect"]["id"], "subject": "Survey", "expected_revision": 0,
                 "body": "We have survey data for your article. If this is not relevant, just tell me and I will not write again."
                         "\n\nAli Example\nExample Research"}
        await self.work("draft_save", **draft)
        self.lose()
        await self.work("prospect_save", **contact)
        one, two = await self.work("draft_save", **draft), await self.work("draft_save", **draft)
        self.assertEqual(one, two)

    async def test_an_email_that_may_have_gone_out_is_never_claimed_twice(self):
        import work_outreach
        account, slot = storage.MemoryBackend(), "p.shop.work.x.prospect.y.dispatch.z"
        store = await work_outreach.Records.open(account, "outreach_claim", {})
        await store.write(slot, {}, None, {"claimId": "one"}, lost="It may have gone out.")
        for name in [k for k in store.private.data if not k.startswith("vote.")]:
            del store.private.data[name]
        with self.assertRaisesRegex(ValueError, "It may have gone out."):
            await store.write(slot, {}, None, {"claimId": "two"}, lost="It may have gone out.")
        self.assertIsNone(await store.read(slot))


class TwoHalves(FirstDay):
    """What 0.5.16 and earlier left behind: the first project in one store, and a second store that was used after it."""

    def setUp(self):
        super().setUp()
        work_halves._finished.clear()
        work_halves._wait_until.clear()

    async def split(self, *, second=()):
        """Save the first project, then put a second store beside it, as the older versions did on the next visit."""
        await self.ask("save_results", {**NEW, "audit": AUDIT})
        self.person_made()
        first = self.account.named(HOME)
        newer = self.account.make("store", SECOND, PERSON)
        newer.general_access = "RESTRICTED"
        for args in second:
            await self.save_in_second(args)
        return first, newer

    async def save_in_second(self, args):
        """A save of an older version after the split: it only ever saw the second store."""
        hidden = self.account.stores.pop(self.account.named(HOME).id)
        self.account.named(SECOND).maker = ENGINE
        try:
            await self.ask("save_results", args)
        finally:
            self.account.stores[hidden.id] = hidden
            self.account.named(SECOND).maker = PERSON
            work_halves._finished.clear()

    async def lose_first(self, *words):
        """Move private records that hold one of these words to a first private store the engine may not open."""
        used = self.account.named(PRIVATE)
        used.name = PRIVATE_SECOND
        first = self.account.make("store", PRIVATE, PERSON)
        first.general_access = "RESTRICTED"
        for key, value in list(used.records.items()):
            if any(word in json.dumps(value) for word in words):
                first.records[key] = used.records.pop(key)
        return first, used

    async def test_the_lost_first_project_is_back_with_its_questions_and_site_check(self):
        first, newer = await self.split()
        before = dict(first.records)
        self.assertEqual(await self.projects(), ["shop"])
        self.assertEqual({k: v for k, v in newer.records.items() if k.startswith("p.")},
                         {k: v for k, v in before.items() if k.startswith("p.")})
        self.assertEqual(await self.questions(), QUESTIONS)
        shown = await self.ask("get_history", {"project": "shop"})
        self.assertEqual(shown["audits"][0]["health_score"], 71)
        await self.work("business_save", expected_revision=0, source="person", business={"summary": "Sells plants."})
        self.assertEqual(first.records, before, "the first store is only read")
        self.assertIn("Sells plants.", json.dumps(await self.work("business_get")))

    async def test_a_project_made_again_keeps_its_newer_records_and_gets_its_questions(self):
        _, newer = await self.split(second=[{**AGAIN, "brand": {**NEW["brand"], "competitors": ["Newer Rival"]}}])
        self.assertNotIn("p.shop.panel", newer.records)
        self.assertEqual(await self.projects(), ["shop"])
        self.assertEqual(await self.questions(), QUESTIONS)
        self.assertEqual((await self.ask("get_history", {"project": "shop"}))["brand"]["competitors"], ["Newer Rival"])

    async def test_projects_of_both_stores_are_listed(self):
        await self.split(second=[{**NEW, "project": "cafe", "brand": {**NEW["brand"], "name": "Cafe Co"}}])
        self.assertEqual(sorted(await self.projects()), ["cafe", "shop"])

    async def test_it_happens_once_and_a_deleted_project_stays_deleted(self):
        first, newer = await self.split()
        await self.projects()
        await self.work("project_delete", confirm="shop")
        work_halves._finished.clear()  # another day, another instance
        self.assertEqual(await self.projects(), [])
        first.records["p.late.meta"] = {"project": "late"}
        self.account.next_day()
        self.assertEqual(await self.projects(), [])
        self.assertIn(work_halves.JOINED + first.id, newer.records)

    async def test_public_report_pages_stay_where_their_links_lead(self):
        first, newer = await self.split()
        first.records["p.shop.report.abc123"] = "<html>shared</html>"
        self.assertEqual(await self.projects(), ["shop"])
        self.assertEqual([k for k in newer.records if ".report." in k], [])

    async def test_an_outage_halfway_shows_no_half_project_and_the_next_try_completes_it(self):
        first, _ = await self.split()

        def outage(who, action, resource, key):
            if resource is first and action == "read" and key.endswith(".panel"):
                raise ConnectionError("Apify is away")
        self.account.before = outage
        self.assertEqual(await self.projects(), [])
        self.account.before = None
        self.assertEqual(await self.projects(), [], "a failed copy waits a few minutes")
        work_halves._wait_until.clear()
        self.assertEqual(await self.projects(), ["shop"])
        self.assertEqual(await self.questions(), QUESTIONS)

    async def test_the_first_private_record_of_every_kind_is_back(self):
        await self.ask("save_results", NEW)
        await self.work("brief_save", goal="ZEBRA goal", expected_revision=0)
        await self.work("dnc_save", entry="zebra@example.org", reason="unsubscribed")
        blocked = next(k for k in self.account.named(PRIVATE).records if k.startswith("suppressed."))
        await self.ask("import_ai_results", {"project": "shop", "items": answers("ZEBRA"), "snapshot": "first", "save": True})
        self.person_made()
        first, used = await self.lose_first("ZEBRA", "unsubscribed")
        self.assertEqual((used.records, len(first.records)), ({}, 3))
        self.assertEqual((await self.work("brief_get"))["brief"]["goal"], "ZEBRA goal")
        self.assertIn(blocked, used.records)
        self.assertEqual((await self.work("brief_save", goal="Next", expected_revision=1))["brief"]["revision"], 2)
        shown = await self.ask("get_history", {"project": "shop", "answer_review": {"snapshot": "first", "offset": 0}})
        self.assertIn("ZEBRA", json.dumps(shown))

    async def test_records_of_another_time_are_left_where_they_are(self):
        await self.ask("save_results", NEW)
        await self.work("brief_save", goal="Today", expected_revision=0)
        self.person_made()
        first, used = await self.lose_first("nothing")
        name = next(k for k in used.records if ".brief.v." in k)
        first.records[name.rsplit(".", 1)[0] + "." + "a" * 32] = {"goal": "Never elected", "revision": 1}
        first.records["p.gone.answers.x." + "b" * 64] = {"a": "of a deleted project"}
        first.records["p.shop.work." + "c" * 32 + ".gdoc.content.x"] = {"doc_id": "of an older store"}
        before = set(used.records)
        self.assertEqual((await self.work("brief_get"))["brief"]["goal"], "Today")
        self.assertEqual({k for k in used.records if not k.startswith(work_halves.JOINED)}, before)

    async def test_a_deleted_projects_first_record_does_not_enter_a_new_one_of_the_same_name(self):
        await self.ask("save_results", NEW)
        await self.work("brief_save", goal="ZEBRA of the deleted one", expected_revision=0)
        self.person_made()
        first, used = await self.lose_first("ZEBRA")
        first.modified_at -= dt.timedelta(days=3)
        self.assertEqual((await self.work("brief_get"))["brief"]["goal"], "")

    async def test_the_second_store_stays_in_use_when_the_first_one_is_removed_in_apify(self):
        first, newer = await self.split()
        await self.projects()
        del self.account.stores[first.id]
        self.assertEqual(await self.projects(), ["shop"])
        await self.ask("save_results", {**NEW, "project": "cafe"})
        self.assertEqual(self.account.names("store"), [SECOND])

    async def test_a_run_without_the_sign_in_leaves_the_halves_alone(self):
        first, newer = await self.split()
        with self.account.run(granted=[newer.id]):
            with storage.project_store_grant(newer.id):
                self.assertEqual((await runner.run_tool("get_history", {}))["projects"], [])
        self.assertEqual(newer.records, {})


@unittest.skipUnless(apify and shutil.which("node"), "The Apify SDK or Node is not installed")
class TheWebsiteOpensTheSameStore(FirstDay):
    """App connections are kept by the website's own functions. In every account they must open the store the engine uses,
    or every app says it has to be connected again."""

    ROOT = Path(__file__).resolve().parents[1]
    ASK = """
const stores = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
const api = async path => {
  if (path === 'users/me') return stores.me;
  const [, name, id, key] = /^key-value-stores[/](?:practice~([^/]+)|([^/]+)[/]records[/](.+))$/.exec(path);
  const store = stores.all.find(s => name ? s.name === name : s.id === id);
  return name ? store || null : store.records[key] || null;
};
require('./site/api/actor.js').projectStorage('dashboard_storage_review', {project: 'shop'}, api)
  .then(store => store.id, error => error.store).then(said => process.stdout.write(said));"""

    def website(self):
        """The real site/api/actor.js, with this account answering in place of Apify. A store's id, or why there is none."""
        stores = [{"id": r.id, "userId": OWNER, "name": r.name, "generalAccess": r.general_access,
                   "records": {k: v for k, v in r.records.items() if k.endswith(".meta")}} for r in self.account.stores.values()]
        reply = subprocess.run(["node", "-e", self.ASK], input=json.dumps({"me": {"id": OWNER, "username": "practice"}, "all": stores}),
                               cwd=self.ROOT, capture_output=True, text=True, timeout=30)
        return reply.stdout or reply.stderr

    async def both(self, name):
        """The dashboard shows the project, and both sides open the store of this name."""
        self.assertEqual(await self.projects(), ["shop"])
        with self.account.signed_in():
            async with work_auth.legacy_scope("get_history", {"project": "shop"}):
                used = (await storage.get_backend()).project_store_id
        self.assertEqual((used, self.website()), (self.account.named(name).id,) * 2)

    def second_store(self, records=()):
        store = self.account.make("store", SECOND, PERSON)
        store.general_access = "RESTRICTED"
        store.records.update(records)
        work_halves._finished.clear()
        return store

    async def test_a_new_account(self):
        self.assertEqual(self.website(), "missing")
        await self.ask("save_results", NEW)
        await self.both(HOME)

    async def test_an_account_with_two_stores_wherever_the_project_was(self):
        for where in ("the first", "both", "the second, the first was removed"):
            with self.subTest(where=where):
                self.account = Account()
                await self.ask("save_results", NEW)
                self.person_made()
                first = self.account.named(HOME)
                self.second_store(first.records if where != "the first" else ())
                if where.endswith("removed"):
                    del self.account.stores[first.id]
                await self.both(SECOND)

    async def test_a_second_store_the_engine_does_not_need(self):
        await self.ask("save_results", NEW)  # the engine made the first store, so it opens
        self.second_store()
        await self.both(HOME)


class DeleteForGood(FirstDay):
    """Everything of the project goes, in every store the account has, and a delete that is not complete says so."""

    async def fill(self):
        await self.ask("save_results", {**NEW, "audit": AUDIT})
        await self.work("brief_save", goal="A goal", expected_revision=0)
        await self.work("action_save", title="A job")
        await self.work("prospect_save", recipientType="editor", email="zebra@example.org", asset="x",
                        sourceUrl="https://example.org/zebra", readerFit="x", contactProvenance="x")
        await self.ask("import_ai_results", {"project": "shop", "items": answers("ZEBRA"), "snapshot": "first", "save": True})

    async def test_nothing_of_the_project_is_left_and_its_name_can_be_used_again(self):
        await self.fill()
        self.assertTrue(self.account.holding("ZEBRA"))
        reply = await self.work("project_delete", confirm="shop")
        self.assertTrue(reply["deleted"])
        self.assertEqual(self.account.holding("p.shop."), [])
        self.assertEqual(self.account.holding("ZEBRA"), [])
        await self.ask("save_results", NEW)
        self.assertEqual((await self.work("brief_save", goal="New goal", expected_revision=0))["brief"]["revision"], 1)

    async def test_both_halves_are_cleared(self):
        await self.fill()
        for name, second in ((HOME, SECOND), (PRIVATE, PRIVATE_SECOND)):
            used = self.account.named(name)
            used.name = second
            other = self.account.make("store", name, PERSON)
            other.general_access = "RESTRICTED"
            other.records.update({k: v for k, v in used.records.items() if k.startswith("p.shop.")})
            other.records["p.other.meta"] = {"project": "other"}
        for name in (HOME, SECOND):
            self.account.named(name).records["oauth.google.shop.gsc"] = "sealed"
        self.person_made()
        await self.work("project_delete", confirm="shop")
        self.assertEqual(self.account.holding("p.shop."), [])
        self.assertEqual(self.account.holding("oauth.google.shop"), [])
        self.assertEqual(self.account.holding("p.other."), sorted(f"{name}: p.other.meta" for name in (HOME, SECOND, PRIVATE)))

    async def test_a_record_that_will_not_go_keeps_the_project_on_the_list(self):
        await self.fill()
        private = self.account.named(PRIVATE)
        stuck = next(k for k in private.records if ".brief.v." in k)
        remove = private.records.pop
        private.records = Stubborn(private.records, stuck)
        with self.assertRaisesRegex(ValueError, "still there"):
            await self.work("project_delete", confirm="shop")
        self.assertEqual(await self.projects(), ["shop"])
        private.records.stuck = None
        self.assertTrue((await self.work("project_delete", confirm="shop"))["deleted"])
        self.assertEqual(self.account.holding("p.shop."), [])
        self.assertTrue(remove)


class Stubborn(dict):
    """Records of a store in which one stays, whatever is asked."""

    def __init__(self, records, stuck):
        super().__init__(records)
        self.stuck = stuck

    def pop(self, key, *default):
        return None if key == self.stuck else super().pop(key, *default)


if __name__ == "__main__":
    unittest.main()
