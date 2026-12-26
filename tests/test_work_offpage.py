import datetime as dt
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "connector"))
import storage  # noqa: E402
import work_citation_outreach as citation  # noqa: E402
import work_offpage as offpage  # noqa: E402
import work_outreach as outreach  # noqa: E402
from test_work_outreach import DRAFT, PROSPECT  # noqa: E402

DAY = dt.date(2026, 12, 7)


def body(extra):
    """A different email that still ends with the sender's signature."""
    text, signature = DRAFT["body"].split("\n\n", 1)
    return text + "\n\n" + extra + "\n\n" + signature


class PageTypeTests(unittest.TestCase):
    def test_types(self):
        cases = {
            "https://www.youtube.com/watch": "video", "https://reddit.com/r/seo/comments/x/y/": "forum",
            "https://www.g2.com/products/x/reviews": "review", "https://clutch.co/agencies": "directory",
            "https://blog.example.com/best-crm-tools": "listicle", "https://example.com/top-10-crm": "listicle",
            "https://example.com/hubspot-vs-salesforce": "comparison", "https://example.com/crm-alternatives/": "comparison",
            "https://techcrunch.com/2026/01/01/story/": "news", "https://example.com/news/launch/": "news",
            "https://example.com/how-to-pick-a-crm": "article", "https://example.com/acme-review": "review",
            "https://uk.linkedin.com/in/someone": "social", "https://x.com/someone": "social",
        }
        for url, kind in cases.items():
            self.assertEqual(offpage.page_type(url), kind, url)

    def test_build_sources_joins_and_sorts(self):
        view = {"pages": [{"term": "crm", "url": "https://a.com/best-crm", "position": 3},
                          {"term": "crm tools", "url": "https://a.com/best-crm", "position": 7},
                          {"term": "crm", "url": "https://acme.io/pricing", "position": 1},
                          {"term": "crm", "url": "https://rival.com/crm", "position": 2},
                          {"term": "crm", "url": "https://c.com/old", "position": 40}],
                "citations": [{"term": "Best CRM?", "engine": "ChatGPT", "url": "https://a.com/best-crm"},
                              {"term": "Best CRM?", "engine": "Gemini", "url": "https://b.com/guide"}]}
        prospects = [{"id": "p1", "outcome": "contacted", "sourceUrl": "https://b.com/guide"}]
        found, own = offpage.build_sources(view, prospects, "acme.io", ["rival.com"])
        self.assertEqual(own, 1)
        by_url = {s["url"]: s for s in found}
        self.assertEqual(found[0]["url"], "https://a.com/best-crm")
        best = by_url["https://a.com/best-crm"]
        self.assertEqual((best["priority"], best["google_best_position"], best["type"]), ("high", 3, "listicle"))
        self.assertEqual(by_url["https://b.com/guide"]["priority"], "medium")
        self.assertEqual(by_url["https://b.com/guide"]["prospects"], [{"id": "p1", "outcome": "contacted"}])
        rival = by_url["https://rival.com/crm"]
        self.assertEqual((rival["type"], rival["channel"], rival["priority"]), ("rival", "none", "low"))
        self.assertEqual(by_url["https://c.com/old"]["priority"], "low")


    def test_an_old_address_that_counts_as_yours_is_nobody_to_write_to(self):
        view = {"brand": {"name": "Acme", "aliases": ["oldacme.example"]}, "pages": [{"term": "crm", "url": "https://oldacme.example/story", "position": 3}],
                "citations": [{"term": "Best CRM?", "engine": "ChatGPT", "url": "https://b.com/guide"}]}
        plays = [{"url": u, "play": "unlinked-mention", "type": "article", "channel": "email", "action": "Ask for a link"} for u in ("https://www.oldacme.example/about", "https://c.com/post")]
        found, own = offpage.build_sources(view, [], "acme.io", [], plays)
        self.assertEqual((sorted(s["url"] for s in found), own), (["https://b.com/guide", "https://c.com/post"], 1))


    def test_of_a_website_many_share_only_the_brands_own_page_is_ours(self):
        shop = {"name": "Oat", "domain": "oat.example", "site": "https://www.etsy.com/shop/oat"}
        for url, ours in (("https://www.etsy.com/shop/oat", True), ("https://oat.example/a", True), ("https://www.etsy.com/listing/77/board", False)):
            self.assertEqual(offpage.is_ours(url, shop, "oat.example"), ours, url)
        self.assertFalse(offpage.is_ours("https://linktr.ee/jane", {"name": "Oat", "domain": "linktr.ee"}, "linktr.ee"))


class LimitTests(unittest.TestCase):
    def test_ramp(self):
        settings = dict(offpage.DEFAULT_SETTINGS)
        self.assertEqual([offpage.cap_for(settings, DAY, DAY + dt.timedelta(days=d)) for d in (0, 1, 6, 7, 30)],
                         [5, 8, 23, 25, 25])
        self.assertEqual(offpage.cap_for(settings, None, DAY), 5)
        self.assertEqual(offpage.cap_for({**settings, "ramp": False}, None, DAY), 25)
        self.assertEqual(offpage.cap_for({**settings, "dailyCap": 6}, DAY, DAY + dt.timedelta(days=3)), 6)

    def test_settings_rules(self):
        current = dict(offpage.DEFAULT_SETTINGS)
        with self.assertRaisesRegex(ValueError, "confirmed"):
            offpage.settings_from({"mode": "autopilot"}, current)
        self.assertEqual(offpage.settings_from({"mode": "autopilot", "confirmed": True}, current)["mode"], "autopilot")
        for bad in ({"dailyCap": 0}, {"dailyCap": 51}, {"dailyCap": 2.5}, {"followUps": 3}, {"ramp": "yes"}, {"mode": "x"}):
            with self.assertRaises(ValueError):
                offpage.settings_from(bad, current)

    def test_follow_up_gate(self):
        row = {"outcome": "contacted", "followUps": 0, "nextFollowUp": "2026-12-07"}
        self.assertEqual(offpage.follow_up_gate(row, offpage.DEFAULT_SETTINGS, DAY), 1)
        self.assertEqual(offpage.follow_up_gate({"outcome": "new"}, offpage.DEFAULT_SETTINGS, DAY), 0)
        for stopped in ("paid_offer", "later", "declined", "placement_verified"):
            with self.assertRaisesRegex(ValueError, "answered or stopped"):
                offpage.follow_up_gate({**row, "outcome": stopped}, offpage.DEFAULT_SETTINGS, DAY)
        with self.assertRaisesRegex(ValueError, "limit"):
            offpage.follow_up_gate({**row, "followUps": 1}, {**offpage.DEFAULT_SETTINGS, "followUps": 1}, DAY)

    def test_buckets(self):
        base = {"suppressed": False, "outcome": "new", "draft": None, "closedDraftVersion": None}
        draft = {"version": "v1", "approved": False}
        self.assertEqual(offpage.bucket(base, DAY), "to_write")
        self.assertEqual(offpage.bucket({**base, "draft": draft}, DAY), "to_approve")
        self.assertEqual(offpage.bucket({**base, "draft": {**draft, "approved": True}}, DAY), "to_send")
        self.assertEqual(offpage.bucket({**base, "draft": {**draft, "handoff": "unconfirmed"}}, DAY), "waiting_mail_app")
        sent = {**base, "outcome": "contacted", "draft": draft, "closedDraftVersion": "v1"}
        self.assertEqual(offpage.bucket({**sent, "nextFollowUp": "2026-12-08"}, DAY), "waiting_reply")
        self.assertEqual(offpage.bucket({**sent, "nextFollowUp": "2026-12-07"}, DAY), "follow_up_due")
        self.assertEqual(offpage.bucket({**base, "outcome": "replied"}, DAY), "to_reply")
        self.assertEqual(offpage.bucket({**base, "outcome": "paid_offer"}, DAY), "paid_offers")
        self.assertIsNone(offpage.bucket({**base, "suppressed": True}, DAY))
        self.assertIsNone(offpage.bucket({**base, "outcome": "placement_verified"}, DAY))


def fake_site(pages):
    def fetch(link):
        return {"status": 200, "body": pages[link.removeprefix("https://example.org")].encode(), "headers": {}}
    return patch.object(citation.tools.sa, "fetch", fetch)


class PitchRuleTests(unittest.TestCase):
    PITCH = ("Hi Sam, your list of payroll tools is one of the pages AI assistants cite for small-team payroll. "
             "It covers six tools but not Acme, which runs payroll in 14 countries. If you think it earns a spot, "
             "here is a one-liner. If this isn't relevant, just tell me and I won't write again.\n\nAli Example\nAcme")

    def test_near_copies_are_refused(self):
        twin = self.PITCH.replace("Hi Sam", "Hi Jo")
        got = offpage.tools.check_outreach_draft(["sam@a.com"], "Addition for your list", self.PITCH, others=[twin])
        self.assertFalse(got["ready"])
        self.assertTrue(any("% the same as another pitch" in p for p in got["problems"]))
        fresh = ("Hi Jo, your guide on hiring abroad says contractor payroll is the hardest part. We surveyed 300 "
                 "founders last month and found most pay late fees in their first year. The chart may help your readers. "
                 "If this isn't relevant, just tell me and I won't write again.\n\nAli Example\nAcme")
        got = offpage.tools.check_outreach_draft(["sam@a.com"], "Addition for your list", self.PITCH, others=[fresh])
        self.assertFalse(any("the same as another pitch" in p for p in got["problems"]))

    def test_signature_and_opt_out_do_not_count(self):
        self.assertNotIn("relevant", offpage.tools.pitch_core(self.PITCH))
        self.assertNotIn("acme", offpage.tools.pitch_core(self.PITCH)[-1:])


class ArticleTests(unittest.TestCase):
    def test_bylines_forms_and_profiles(self):
        html = ('<script type="application/ld+json">{"@graph":[{"@type":"Article","author":{"name":"Sam Writer"}}]}</script>'
                '<span class="post-author">By Jane Doe</span>'
                '<a href="/contact-us">Contact</a><a href="/write-for-us">Write for us</a>'
                '<a href="https://other.org/contact">Elsewhere</a>'
                '<a href="https://x.com/janedoe">X</a><a href="https://twitter.com/intent/tweet?u=1">Share</a>'
                '<a href="https://www.linkedin.com/in/jane-doe/">LinkedIn</a>')
        with fake_site({"/robots.txt": "", "/story": html}):
            got = citation.inspect_article("https://example.org/story")
        self.assertIn("Sam Writer", got["authors"])
        self.assertIn("Jane Doe", got["authors"])
        self.assertEqual(got["contact_forms"], ["https://example.org/contact-us", "https://example.org/write-for-us"])
        self.assertEqual(got["social"], {"x": ["https://x.com/janedoe"], "linkedin": ["https://www.linkedin.com/in/jane-doe/"]})

    def test_same_site_redirects_are_followed_and_others_are_not(self):
        html = '<a href="mailto:tips@example.org">Tips</a>'
        seen = []

        def fetch(link):
            seen.append(link)
            if link.startswith("https://example.org"):
                return {"status": 308, "headers": {"location": link.replace("https://", "https://www.")}, "body": b""}
            if link == "https://www.example.org/away":
                return {"status": 301, "headers": {"location": "https://elsewhere.net/"}, "body": b""}
            return {"status": 200, "headers": {}, "body": ("" if link.endswith("robots.txt") else html).encode()}
        with patch.object(citation.tools.sa, "fetch", fetch):
            got = citation.inspect_article("https://example.org/")
            self.assertEqual(got["contacts"][0]["email"], "tips@example.org")
            self.assertEqual(citation.same_site_fetch("https://www.example.org/away")["status"], 301)
        self.assertNotIn("https://elsewhere.net/", seen)

    def test_bad_json_ld_and_long_bylines_are_ignored(self):
        html = ('<script type="application/ld+json">{not json</script>'
                '<div class="author-bio">Jane writes about many things every single week for us</div>')
        with fake_site({"/robots.txt": "", "/story": html}):
            self.assertEqual(citation.inspect_article("https://example.org/story")["authors"], [])

    def test_link_status(self):
        pages = {"/robots.txt": "", "/linked": '<p>Try <a rel="nofollow" href="https://www.acme.io/">Acme</a></p>',
                 "/named": "<p>We also like Acme for small teams.</p>", "/none": "<p>Nothing here. Acmeville.</p>"}
        def ours(url):
            return offpage.is_ours(url, {"name": "Acme", "site": "https://acme.io"}, "acme.io")
        with fake_site(pages):
            linked = citation.link_status("https://example.org/linked", ours, ["Acme"])
            named = citation.link_status("https://example.org/named", ours, ["Acme"])
            none = citation.link_status("https://example.org/none", ours, ["Acme"])
        self.assertEqual((linked["link"], linked["rel"]), ("https://www.acme.io/", ["nofollow"]))
        self.assertEqual((named["link"], named["mention"]), (None, True))
        self.assertEqual((none["readable"], none["mention"]), (True, False))


class SendFlowTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.backend = storage.MemoryBackend()
        storage.set_backend(self.backend)
        self.addCleanup(storage.set_backend, None)
        await self.backend.set(storage.key("alpha", "meta"), {"project": "alpha"})
        self.base = outreach.work_actions.prefix(self.backend, "alpha")
        self.private = await self.backend.private_store()
        self.day = DAY
        clock = patch.object(outreach, "today_utc", lambda: self.day)
        clock.start()
        self.addCleanup(clock.stop)

    async def work(self, op, data):
        return await outreach.execute("alpha", op, data)

    async def row(self, pid):
        return next(r for r in (await self.work("prospects_list", {}))["prospects"] if r["id"] == pid)

    async def ready(self, address="ali@example.org"):
        row = (await self.work("prospect_save", {**PROSPECT, "email": address}))["prospect"]
        await self.private.set(outreach.prospect_key(self.base, row["id"]) + ".citation", {"email": address})
        return row["id"]

    async def approve(self, pid, body=None):
        previous = (await self.row(pid))["draft"]
        if body is None:  # every pitch differs: open with something from this person's page
            body = DRAFT["body"].replace("We have survey data", f"Your page {pid[:12]} cites {pid[12:20]}. We have survey data", 1)
        draft = (await self.work("draft_save", {"prospectId": pid, "subject": DRAFT["subject"], "body": body,
                                                "expected_revision": previous["revision"] if previous else 0}))["draft"]
        await self.work("draft_approve", {"prospectId": pid, "version": draft["version"], "expected_revision": draft["revision"]})
        return draft

    async def send(self, pid, draft):
        args = {"prospectId": pid, "confirm": True, **{k: draft[k] for k in ("version", "to", "subject", "body")}}
        claim = await citation.execute("alpha", "outreach_claim", args)
        return await citation.execute("alpha", "outreach_finish", {**args, "claimId": claim["claimId"],
                                                                     "messageId": "m" + draft["version"][:8]})

    async def test_first_send_then_two_follow_ups_then_stop(self):
        pid = await self.ready()
        done = await self.send(pid, await self.approve(pid))
        self.assertEqual((done["followUps"], done["nextFollowUp"]), (0, "2026-12-11"))
        row = await self.row(pid)
        self.assertEqual((row["outcome"], row["lastContact"], row["draft"]["approved"]), ("contacted", "2026-12-07", False))
        early = await self.approve(pid, body("One new stat: 42% of buyers asked."))
        with self.assertRaisesRegex(ValueError, "due on 2026-12-11"):
            await self.send(pid, early)
        self.day = dt.date(2026, 12, 11)
        done = await self.send(pid, await self.approve(pid, body("A new screenshot of the fix.")))
        self.assertEqual((done["followUps"], done["nextFollowUp"]), (1, "2026-12-16"))
        self.day = dt.date(2026, 12, 16)
        done = await self.send(pid, await self.approve(pid, body("Last note, door open.")))
        self.assertEqual((done["followUps"], done["nextFollowUp"]), (2, None))
        self.day = dt.date(2026, 12, 30)
        with self.assertRaisesRegex(ValueError, "limit"):
            await self.send(pid, await self.approve(pid, body("Another one.")))

    async def test_finish_twice_counts_once(self):
        pid = await self.ready()
        draft = await self.approve(pid)
        args = {"prospectId": pid, "confirm": True, **{k: draft[k] for k in ("version", "to", "subject", "body")}}
        claim = await citation.execute("alpha", "outreach_claim", args)
        finish = {**args, "claimId": claim["claimId"], "messageId": "abc"}
        first = await citation.execute("alpha", "outreach_finish", finish)
        again = await citation.execute("alpha", "outreach_finish", finish)
        self.assertEqual(first, again)
        state = await offpage.execute("alpha", "outreach_settings", {})
        self.assertEqual((state["sent_today"], state["left_today"]), (1, 4))

    async def claimed(self, address="ali@example.org"):
        pid = await self.ready(address)
        draft = await self.approve(pid)
        args = {"prospectId": pid, "version": draft["version"]}
        claim = await citation.execute("alpha", "outreach_claim", {
            **args, "confirm": True, **{k: draft[k] for k in ("to", "subject", "body")}})
        return pid, args, claim["claimId"]

    async def test_status_says_whether_a_sent_email_was_recorded(self):
        pid, args, claim = await self.claimed()
        open_one = await citation.execute("alpha", "outreach_status", args)
        self.assertTrue(open_one.pop("handedOverAt"))
        self.assertEqual(open_one, {"status": "claimed", "claimId": claim, "recorded": False, "onItsWay": True})
        await self.backend.set(storage.key("alpha", "gmail-receipt", claim), {
            "provider": "gmail", "prospectId": pid, "claimId": claim, "version": args["version"],
            "status": "provider_accepted", "messageId": "gm1", "sentAt": "2026-12-07T09:00:00.000Z"})
        found = await citation.execute("alpha", "outreach_status", args)
        self.assertEqual(found, {"status": "provider_accepted", "messageId": "gm1", "claimId": claim, "recorded": False})
        self.day = dt.date(2026, 12, 9)  # recorded two days late: the follow-up still counts from the day it went out
        await citation.execute("alpha", "outreach_finish", {**args, "claimId": claim, "messageId": "gm1"})
        row = await self.row(pid)
        self.assertEqual((row["outcome"], row["lastContact"], row["nextFollowUp"]), ("contacted", "2026-12-07", "2026-12-11"))
        self.assertTrue((await citation.execute("alpha", "outreach_status", args))["recorded"])

    async def test_a_person_can_say_the_email_went_out_from_their_own_mail(self):
        pid, args, claim = await self.claimed()
        for bad in ({}, {"sentByMe": False}, {"sentByMe": "yes"}):
            with self.subTest(data=bad), self.assertRaisesRegex(ValueError, "receipt"):
                await citation.execute("alpha", "outreach_finish", {**args, "claimId": claim, **bad})
        with self.assertRaisesRegex(ValueError, "receipt"):
            await citation.execute("alpha", "outreach_finish", {**args, "claimId": "f" * 32, "sentByMe": True})
        done = await citation.execute("alpha", "outreach_finish", {**args, "claimId": claim, "sentByMe": True})
        self.assertEqual((done["status"], done["nextFollowUp"]), ("sent_by_person", "2026-12-11"))
        self.assertEqual((await self.row(pid))["outcome"], "contacted")
        again = await citation.execute("alpha", "outreach_finish", {**args, "claimId": claim, "sentByMe": True})
        self.assertEqual(done, again)
        self.assertEqual((await offpage.execute("alpha", "outreach_settings", {}))["sent_today"], 1)

    async def test_a_late_record_never_undoes_a_reply(self):
        pid, args, claim = await self.claimed()
        self.day = dt.date(2026, 12, 9)
        await self.work("prospect_save", {"id": pid, "outcome": "replied", "expected_revision": (await self.row(pid))["revision"]})
        await citation.execute("alpha", "outreach_finish", {**args, "claimId": claim, "messageId": "gm1"})
        row = await self.row(pid)
        self.assertEqual((row["outcome"], row["lastContact"], row["closedDraftVersion"]), ("replied", "2026-12-07", args["version"]))

    async def test_a_reply_on_the_same_day_is_kept_too(self):
        for outcome in ("replied", "later"):
            with self.subTest(outcome=outcome):
                pid, args, claim = await self.claimed({"replied": "ali@example.org", "later": "bo@other.org"}[outcome])
                await self.work("prospect_save", {"id": pid, "outcome": outcome, "expected_revision": (await self.row(pid))["revision"]})
                await citation.execute("alpha", "outreach_finish", {**args, "claimId": claim, "messageId": "gm1"})
                row = await self.row(pid)
                self.assertEqual((row["outcome"], row["closedDraftVersion"]), (outcome, args["version"]))

    async def test_an_answer_to_a_reply_is_recorded_as_a_new_contact(self):
        pid = await self.ready()
        await self.work("prospect_save", {"id": pid, "outcome": "replied", "expected_revision": (await self.row(pid))["revision"]})
        await self.send(pid, await self.approve(pid))
        self.assertEqual((await self.row(pid))["outcome"], "contacted")

    async def test_recording_an_old_version_again_changes_nothing(self):
        pid = await self.ready()
        first = await self.approve(pid)
        await self.send(pid, first)
        self.day = dt.date(2026, 12, 11)
        await self.send(pid, await self.approve(pid, body("A new screenshot of the fix.")))
        before = await self.row(pid)
        status = await citation.execute("alpha", "outreach_status", {"prospectId": pid, "version": first["version"]})
        await citation.execute("alpha", "outreach_finish", {"prospectId": pid, "version": first["version"],
                                                            "claimId": status["claimId"], "messageId": status["messageId"]})
        self.assertEqual(await self.row(pid), before)

    async def test_a_receipt_date_in_the_future_or_unreadable_is_ignored(self):
        for sent in ("2027-01-01T00:00:00Z", "soon", None, 5):
            self.assertIsNone(citation.sent_day({"sentAt": sent}, dt.date(2026, 12, 9)))
        self.assertEqual(citation.sent_day({"sentAt": "2026-12-07T09:00:00Z"}, dt.date(2026, 12, 9)), dt.date(2026, 12, 7))

    async def test_daily_cap_and_same_site_guard(self):
        await offpage.execute("alpha", "outreach_settings", {"dailyCap": 1, "ramp": False})
        first = await self.ready("ali@example.org")
        await self.send(first, await self.approve(first))
        other = await self.ready("bo@other.org")
        with self.assertRaisesRegex(ValueError, "limit \\(1\\)"):
            await self.send(other, await self.approve(other))
        self.day = dt.date(2026, 12, 8)
        same = await self.ready("cy@example.org")
        with self.assertRaisesRegex(ValueError, "example.org was emailed"):
            await self.send(same, await self.approve(same))
        await self.send(other, await self.approve(other, body("Thanks.")))

    async def test_same_site_guard_holds_before_finish_and_cannot_be_reset(self):
        first = await self.ready("ali@example.org")
        draft = await self.approve(first)
        args = {"prospectId": first, "confirm": True, **{k: draft[k] for k in ("version", "to", "subject", "body")}}
        claim = await citation.execute("alpha", "outreach_claim", args)  # claimed, not finished yet
        same = await self.ready("cy@example.org")
        with self.assertRaisesRegex(ValueError, "example.org was emailed"):
            await self.send(same, await self.approve(same))
        await citation.execute("alpha", "outreach_finish", {**args, "claimId": claim["claimId"], "messageId": "m1"})
        row = await self.row(first)
        with self.assertRaisesRegex(ValueError, "back to new"):
            await self.work("prospect_save", {"id": first, "outcome": "new", "expected_revision": row["revision"]})
        with self.assertRaisesRegex(ValueError, "cannot be earlier"):
            await self.work("prospect_save", {"id": first, "lastContact": "2026-01-01", "expected_revision": row["revision"]})
        self.assertEqual((await self.row(first))["lastContact"], "2026-12-07")  # callers cannot backdate a send

    async def test_finish_retry_completes_an_interrupted_record(self):
        pid = await self.ready()
        draft = await self.approve(pid)
        args = {"prospectId": pid, "confirm": True, **{k: draft[k] for k in ("version", "to", "subject", "body")}}
        claim = await citation.execute("alpha", "outreach_claim", args)
        finish = {**args, "claimId": claim["claimId"], "messageId": "m1"}
        with patch.object(offpage, "record_sent", side_effect=RuntimeError("lost connection")):
            with self.assertRaises(RuntimeError):
                await citation.execute("alpha", "outreach_finish", finish)
        done = await citation.execute("alpha", "outreach_finish", finish)
        self.assertEqual(((await self.row(pid))["outcome"], done["nextFollowUp"]), ("contacted", "2026-12-11"))

    async def test_link_check_skips_the_brands_own_pages(self):
        pid = await self.ready()
        await self.send(pid, await self.approve(pid))
        store = await outreach.Records.open(self.backend, "link_check", {})
        view = {"brand": {"name": "Acme", "site": "https://" + offpage.host_of(PROSPECT["sourceUrl"])}}
        self.assertEqual((await offpage.link_check(view, store, self.base, {"prospectId": pid}, "alpha"))["checked"], [])

    async def test_a_link_to_the_old_address_is_a_won_link(self):
        pid = await self.ready()
        await self.send(pid, await self.approve(pid))
        store = await outreach.Records.open(self.backend, "link_check", {})
        view = {"brand": {"name": "Acme", "site": "https://acme.io", "aliases": ["oldacme.example"]}}
        with fake_site({"/robots.txt": "", "/review": '<a href="https://www.oldacme.example/story">Acme</a>'}):
            checked = (await offpage.link_check(view, store, self.base, {"prospectId": pid}, "alpha"))["checked"]
        self.assertEqual([(c["won"], c["link"]) for c in checked], [(True, "https://www.oldacme.example/story")])

    async def test_ramp_counts_from_first_send(self):
        ids = [await self.ready(f"p{i}@site{i}.org") for i in range(6)]
        for pid in ids[:5]:
            await self.send(pid, await self.approve(pid))
        with self.assertRaisesRegex(ValueError, "limit \\(5\\)"):
            await self.send(ids[5], await self.approve(ids[5]))

    async def test_settings_need_revision_and_confirmation(self):
        saved = await offpage.execute("alpha", "outreach_settings", {"dailyCap": 10})
        with self.assertRaises(ValueError):
            await offpage.execute("alpha", "outreach_settings", {"dailyCap": 12})  # stale: no expected_revision
        with self.assertRaisesRegex(ValueError, "confirmed"):
            await offpage.execute("alpha", "outreach_settings", {"mode": "autopilot", "expected_revision": saved["settings"]["revision"]})
        on = await offpage.execute("alpha", "outreach_settings", {"mode": "autopilot", "confirmed": True,
                                                                  "expected_revision": saved["settings"]["revision"]})
        self.assertEqual((on["settings"]["mode"], on["settings"]["dailyCap"], on["cap_today"]), ("autopilot", 10, 5))

    async def test_domain_block_and_reply_outcomes(self):
        pid = await self.ready("ali@example.org")
        await offpage.execute("alpha", "dnc_save", {"entry": "@Example.org", "reason": "customer"})
        with self.assertRaisesRegex(ValueError, "Contact has stopped"):
            await self.approve(pid)
        with self.assertRaises(ValueError):
            await offpage.execute("alpha", "dnc_save", {"entry": "not an address"})
        other = await self.ready("bo@other.org")
        await self.send(other, await self.approve(other))
        current = await self.row(other)
        saved = (await self.work("prospect_save", {"id": other, "outcome": "paid_offer", "replyNote": "Asks $200 for a link",
                                                   "expected_revision": current["revision"]}))["prospect"]
        self.assertEqual((saved["outcome"], saved["nextFollowUp"], saved["replyNote"]), ("paid_offer", None, "Asks $200 for a link"))

    async def test_approval_refuses_a_copy_of_another_pitch(self):
        first = await self.ready("ali@example.org")
        other = await self.ready("bo@other.org")
        await self.approve(first, PitchRuleTests.PITCH)
        with self.assertRaisesRegex(ValueError, "the same as another pitch"):
            await self.approve(other, PitchRuleTests.PITCH.replace("Hi Sam", "Hi Bo"))

    async def test_callers_cannot_set_follow_up_counters(self):
        pid = await self.ready()
        await self.send(pid, await self.approve(pid))
        row = await self.row(pid)
        with self.assertRaisesRegex(ValueError, "Citebase keeps 'nextFollowUp' itself"):
            await self.work("prospect_save", {"id": pid, "nextFollowUp": "2026-12-07", "expected_revision": row["revision"]})
        saved = (await self.work("prospect_save", {**row, "asset": "New data", "expected_revision": row["revision"]}))["prospect"]
        self.assertEqual((saved["followUps"], saved["nextFollowUp"], saved["asset"]), (0, "2026-12-11", "New data"))

    async def test_link_check_marks_won_and_records_mentions(self):
        won = await self.ready("ali@example.org")
        named = await self.ready("bo@other.org")
        for pid in (won, named):
            await self.send(pid, await self.approve(pid))
        view = {"brand": {"name": "Acme", "site": "https://acme.io"}}
        replies = [{"readable": True, "link": "https://acme.io/", "rel": [], "mention": True},
                   {"readable": True, "link": None, "rel": [], "mention": True}]

        def status(url, ours, names):
            self.assertEqual((url, ours("https://acme.io/a"), ours("https://rival.example/"), names), (PROSPECT["sourceUrl"], True, False, ["Acme"]))
            return replies.pop(0)
        store = await outreach.Records.open(self.backend, "link_check", {})
        with patch.object(citation, "link_status", status):
            first = await offpage.link_check(view, store, self.base, {"prospectId": won}, "alpha")
            second = await offpage.link_check(view, store, self.base, {"prospectId": named}, "alpha")
        self.assertTrue(first["checked"][0]["won"])
        after = await outreach.require_prospect(store, self.base, won)
        self.assertEqual((after["outcome"], after["proofUrl"], after["linkCheck"]["date"]),
                         ("placement_verified", PROSPECT["sourceUrl"], "2026-12-07"))
        self.assertEqual((second["checked"][0]["won"], second["checked"][0]["next"]),
                         (False, "Named without a link: ask politely to add the link."))
        self.assertEqual((await outreach.require_prospect(store, self.base, named))["outcome"], "contacted")
        self.assertEqual((await offpage.link_check(view, store, self.base, {}, "alpha"))["checked"], [])  # both done this week
        with self.assertRaisesRegex(ValueError, "website"):
            await offpage.link_check({"brand": {}}, store, self.base, {}, "alpha")

    async def test_queue_lists(self):
        pid = await self.ready()
        await self.approve(pid)
        view = {"brand": {"name": "Acme", "site": "https://acme.io"}, "rival_domains": {},
                "pages": [{"term": "crm", "url": "https://list.com/best-crm", "position": 2},
                          {"term": "crm", "url": "https://www.g2.com/categories/crm", "position": 4}],
                "citations": [{"term": "Best CRM?", "engine": "ChatGPT", "url": "https://list.com/best-crm"}]}
        store = await outreach.Records.open(self.backend, "outreach_queue", {})
        q = await offpage.queue(view, store, self.base)
        self.assertEqual([i["prospectId"] for i in q["to_send"]], [pid])
        self.assertEqual([i["url"] for i in q["to_find_contact"]], ["https://list.com/best-crm"])
        self.assertEqual([i["url"] for i in q["hand_actions"]], ["https://www.g2.com/categories/crm"])
        self.assertEqual((q["limits"]["cap_today"], q["limits"]["settings"]["mode"]), (5, "approval"))
        self.assertIn("wait for a clear yes", q["next"])


if __name__ == "__main__":
    unittest.main()
