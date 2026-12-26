"""One saved record nobody can read (half saved, saved by an older version, edited by hand in Apify) must not close a page,
a project or the account. Every record of a small project is damaged in turn, and every page is read."""
import copy
import pathlib
import re
import sys
import unittest
from unittest.mock import AsyncMock, patch

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "connector"))
import history
import runner
import storage
import work_actions
import work_schedules

BAD = {"text": "x", "list": [1], "nothing in it": {}, "number": 7}
READS = ("project_focus", "research_get", "research_plan", "sources_list", "outreach_queue", "alerts_list", "actions_list",
         "opportunities_list", "seo_plan", "changes_list", "runs_list", "onboarding_get", "business_get", "prospects_list",
         "content_drafts_list", "people_list", "speed_get", "digest_get", "brief_get", "offers_list", "replies_to_check")
TOOLS = ("get_history", "what_next", "make_report", "next_steps", "measure_recommendation_share")
AUDIT = {"site": "https://acme.example", "health_score": 70, "subscores": {"content": 60}, "counts": {"fail": 1}, "pages_checked": 5,
         "status": "ok", "passed": ["Titles"], "key_pages": ["https://acme.example/plans"],
         "problems": [{"check": "Meta description", "detail": "Missing on 2 pages.", "level": "fail", "area": "content",
                       "example_urls": ["https://acme.example/plans"]}]}


class Damage(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.be = storage.MemoryBackend()
        storage.set_backend(self.be)
        self.addCleanup(storage.set_backend, None)
        self.enterContext(patch("work_auth.require_caller", new_callable=AsyncMock))
        self.enterContext(patch.dict(history._locks, {}, clear=True))
        self.enterContext(patch.object(work_schedules, "stop_for_delete", AsyncMock(return_value=(0, 0, []))))
        await self.tool("save_results", project="other", brand={"name": "Other", "domain": "other.example"})
        await self.tool("save_results", project="acme", brand={"name": "Acme", "domain": "acme.example", "competitors": ["Rival"]},
                        panel=[{"prompt_id": "q1", "type": "awareness", "prompt": "Best payroll tool?"},
                               {"prompt_id": "q2", "type": "consideration", "prompt": "Which payroll tool is easy?"}],
                        runs=[self.answer(r, q) for r in ("2026-11", "2026-12") for q in ("q1", "q2")],
                        experiments=[{"action": "Changed the title", "date": "2026-11-20"}],
                        todo=[{"step": "Write a page", "status": "open"}])
        for day in ("2026-11-02", "2026-12-02"):
            with patch.object(history, "today", return_value=day):
                await self.tool("save_results", project="acme", audit=AUDIT)
                await history.save_signal("acme", "ranks", {"rows": [{"keyword": "payroll", "engine": "google", "position": 4, "url": ""}],
                                                            "keywords": 1, "top_3": 0, "top_10": 1, "not_found": 0})
                await history.save_signal("acme", "traffic", {"ai_visits": 3, "all_visits": 9, "ai_share": 0.3, "assistants": [],
                                                              "by_month": [], "findings": []})
        for title in ("First draft", "Second draft"):
            await self.work("content_draft_save", type="answer_article", title=title, body="Words about payroll.")
        for title in ("Check the prices", "Check the plans"):
            await self.work("action_save", title=title, owner="Sam")
        for host in ("one", "two"):
            await self.work("prospect_save", recipientType="editor", email=f"ed@{host}.example", sourceUrl=f"https://{host}.example/review",
                            asset="Survey", readerFit="Readers asked", contactProvenance="Byline")
        self.whole = {"main": dict(self.be.data), "private": dict(self.be._private.data)}

    @staticmethod
    def answer(snapshot, prompt):
        return {"snapshot": snapshot, "prompt_id": prompt, "platform": "claude", "mentioned": True, "recommended": prompt == "q1",
                "date": snapshot + "-01", "competitors": "Rival", "cited_domains": "news.example",
                "cited_urls": ["https://news.example/list"], "answer_text": "1. Acme\n2. Rival"}

    async def tool(self, name, **args):
        return await runner.run_tool(name, args)

    async def work(self, operation, project="acme", **data):
        return (await self.tool("project_work", project=project, operation=operation, data=data))["result"]

    def restore(self):
        for store, saved in ((self.be, "main"), (self.be._private, "private")):
            store.data.clear()
            store.data.update(copy.deepcopy(self.whole[saved]))

    async def closed(self):
        """Every page that cannot be opened, with its reason."""
        out = {}
        for name in TOOLS:
            try:
                await self.tool(name, project="acme")
            except ValueError as err:
                out[name] = str(err)
        for name in READS:
            try:
                await self.work(name)
            except ValueError as err:
                out[name] = str(err)
        return out

    async def test_a_whole_project_opens_everywhere_and_names_nothing(self):
        self.assertEqual(await self.closed(), {})
        self.assertNotIn("unreadable", await self.tool("get_history", project="acme"))
        self.assertNotIn("left_out", await self.work("project_focus"))

    async def test_one_damaged_record_closes_no_page_and_never_the_account(self):
        found = []
        for store, saved in self.whole.items():
            for key in sorted(k for k in saved if ".acme." in k and not k.startswith("vote.") and k != "p.acme.meta"):
                for kind, bad in BAD.items():
                    self.restore()
                    (self.be if store == "main" else self.be._private).data[key] = copy.deepcopy(bad)
                    closed = await self.closed()
                    listed = [p["project"] for p in (await self.tool("get_history"))["projects"]]
                    self.assertEqual(sorted(listed), ["acme", "other"])
                    if closed:
                        found.append((re.sub("[0-9a-f]{32}", "#", key), kind, closed))
        # Without its questions a project has nothing to measure. That one answer says so and names what is missing.
        measure = "measure_recommendation_share"
        for key, kind, closed in found[:]:
            if key == "p.acme.panel" and set(closed) == {measure} and "could not be read" in closed[measure].lower():
                found.remove((key, kind, closed))
        self.assertEqual(found, [], "\n".join(map(str, found)))

    async def test_what_was_left_out_is_named(self):
        for key, bad, name in (("p.acme.runs.2026-11", "x", "AI check 2026-11"), ("p.acme.audit.2026-12-02", 7, "site check of 2026-12-02"),
                               ("p.acme.signal.ranks.2026-12-02", [1], "search positions of 2026-12-02"),
                               ("p.acme.panel", {}, "list of questions"), ("p.acme.experiments", "x", "logged changes")):
            self.restore()
            self.be.data[key] = bad
            result = await self.tool("get_history", project="acme")
            self.assertIn(name, result["unreadable"])
            self.assertIn(name, result["markdown"])
        self.assertEqual(self.be.data["p.acme.experiments"], "x")  # reading never rewrites it

    async def test_a_project_nobody_can_open_is_named_stays_listed_and_can_be_deleted(self):
        for bad in BAD.values():
            self.restore()
            self.be.data["p.acme.meta"] = copy.deepcopy(bad)
            rows = {p["project"]: p for p in (await self.tool("get_history"))["projects"]}
            self.assertEqual(set(rows), {"acme", "other"})
            self.assertIn("'acme' cannot be read", rows["acme"]["unreadable"])
            self.assertNotIn("unreadable", rows["other"])
            start = await self.tool("what_next")
            self.assertEqual(start["project"], "other")
            self.assertTrue(next(p for p in start["projects"] if p["project"] == "acme")["unreadable"])
            for reason in (await self.closed()).values():
                self.assertRegex(reason, "cannot be read|Choose an existing project")
            gone = await self.work("project_delete", confirm="acme")
            self.assertTrue(gone["deleted"])
            self.assertEqual([k for k in self.be.data if k.startswith("p.acme.")], [])
            self.assertEqual([p["project"] for p in (await self.tool("get_history"))["projects"]], ["other"])

    async def test_a_failed_read_is_an_error_and_never_a_damaged_project(self):
        with patch.object(self.be, "get", side_effect=ConnectionError("no connection")):
            for call in (self.tool("get_history"), self.tool("get_history", project="acme"), self.work("project_focus"),
                         self.work("content_drafts_list")):
                with self.assertRaises(ConnectionError):
                    await call
        with patch.object(self.be._private, "get", side_effect=ConnectionError("no connection")):
            for name in ("project_focus", "content_drafts_list", "actions_list", "prospects_list"):
                with self.assertRaises(ConnectionError):
                    await self.work(name)

    async def test_one_odd_value_costs_one_value(self):
        record = lambda part: next(k for k in self.be._private.data if part in k and ".v." in k)
        for field, value in (("title", ""), ("title", None), ("due_date", "next week"), ("due_date", {}), ("status", "paused"), ("status", {}),
                             ("owner", 4), ("history", "x"), ("recheck", "x"), ("priority", 7), ("page_url", 5)):
            self.restore()
            key = record(".action.")
            self.be._private.data[key] = {**self.be._private.data[key], field: value}
            self.assertEqual(await self.closed(), {}, (field, value))
            focus = await self.work("project_focus", limit=20)
            self.assertEqual(focus["counts"]["open"], 3, (field, value))
            self.assertTrue(all(i[k].strip() for i in focus["items"] for k in ("title", "reason", "next_step", "record_id")))
            self.assertEqual(len((await self.work("actions_list"))["actions"]), 3)
        for key, change in (("p.acme.runs.2026-12", lambda rows: [{**rows[0], "date": {"day": 1}}, *rows[1:]]),
                            ("p.acme.runs.2026-12", lambda rows: [{**rows[0], "cited_urls": 5, "competitors": {}}, *rows[1:]]),
                            ("p.acme.panel", lambda rows: [{**rows[0], "prompt": " "}, *rows[1:]]),
                            ("p.acme.audit.2026-12-02", lambda a: {**a, "problems": [{**a["problems"][0], "check": " ", "detail": None}]}),
                            ("p.acme.audit.2026-12-02", lambda a: {**a, "date": "soon", "health_score": "good"}),
                            ("p.acme.meta", lambda m: {**m, "todo": [{"step": "", "status": "open"}, {"step": "A page", "status": 3}]}),
                            ("p.acme.meta", lambda m: {**m, "snapshots": {**m["snapshots"], "2026-12": 5}, "last_audit": {"date": "soon"}}),
                            ("p.acme.meta", lambda m: {**m, "brand": {**m["brand"], "competitors": "Rival", "name": 5}})):
            self.restore()
            self.be.data[key] = change(self.be.data[key])
            self.assertEqual(await self.closed(), {}, key)

    async def test_a_half_saved_draft_hides_only_itself(self):
        private = self.be._private
        half = f"{work_actions.prefix(self.be, 'acme')}.content.cd-{'a' * 32}.v.000000000001.{'b' * 32}"
        private.data[half] = {"id": "cd-" + "a" * 32, "type": "answer_article", "title": "Cut off"}  # staged, never elected
        listed = await self.work("content_drafts_list")
        self.assertEqual({d["title"] for d in listed["drafts"]}, {"First draft", "Second draft"})
        self.assertEqual(listed["left_out"], 1)
        self.assertIn(half, private.data)
        self.restore()
        key = next(k for k in private.data if ".content." in k and ".v." in k)
        private.data[key] = {**private.data[key], "type": {}}
        self.assertEqual((await self.work("content_drafts_list"))["left_out"], 1)
        self.restore()
        self.assertNotIn("left_out", await self.work("content_drafts_list"))

    async def test_a_contact_without_its_address_hides_only_itself(self):
        listed = (await self.work("prospects_list"))["prospects"]
        key = next(k for k in self.be._private.data if f".prospect.{listed[0]['id']}.v." in k)
        for change in ({"email": None}, {"email": "no address"}, {"outcome": 3}, {"id": ""}):
            self.restore()
            self.be._private.data[key] = {**self.be._private.data[key], **change}
            self.assertEqual(await self.closed(), {}, change)
            reply = await self.work("prospects_list")
            self.assertEqual({p["id"] for p in reply["prospects"]}, {p["id"] for p in listed[1:]}, change)
            self.assertEqual(reply["left_out"], 1)

    async def test_long_lists_fit_in_one_answer(self):
        body = "é" * 60_000
        for n in range(40):
            await self.work("content_draft_save", type="answer_article", title=f"Long {n}", body=body)
        listed = await self.work("content_drafts_list")
        self.assertEqual(len(listed["drafts"]), 42)
        self.assertLess(work_actions.size(listed), 3_500_000)
        cut = [d for d in listed["drafts"] if "body" not in d]
        self.assertTrue(cut and all("revision" not in d for d in cut))
        with self.assertRaisesRegex(ValueError, "revision"):  # a page that shows an empty text cannot save it over the real one
            await self.work("content_draft_save", id=cut[0]["id"], title="Long", body="")
        whole = (await self.work("doc_draft_get", kind="content", id=cut[0]["id"]))["draft"]
        self.assertTrue(whole["body"] and whole["revision"])
        long = {name: "x" * 1900 for name in ("evidence", "rationale", "constraints", "before_title", "after_title", "before_description")}
        base = {**work_actions.initial_action("a"), **long, "title": "A job", "updated_at": "2026-12-01", "revision": 41}
        rows = [{**base, "id": str(n), "status": "done" if n % 2 else "open", "history": [base] * 40} for n in range(400)]
        few, none_left = work_actions.fitted(rows[:2])
        self.assertEqual((few, none_left), (rows[:2], 0))
        fit, left = work_actions.fitted(rows)
        self.assertLess(work_actions.size(fit), 3_100_000)
        self.assertEqual(len(fit) + left, 400)
        self.assertTrue(all(row["rationale"] == long["rationale"] for row in fit))
        self.assertGreater(sum(r["status"] == "open" for r in fit), sum(r["status"] == "done" for r in fit))

    async def test_an_odd_date_or_name_is_refused_when_it_is_saved(self):
        run, before = self.answer("2027-01", "q1"), copy.deepcopy(self.be.data)
        for said, fields in (("Run 1 has a date nobody can read.*YYYY-MM-DD", {"runs": [{**run, "date": "soon"}]}),
                             ("Run 2 has a date", {"runs": [run, {**run, "prompt_id": "q2", "date": "2026-02-31"}]}),
                             ("Run 1 has a date", {"runs": [{**run, "date": {"day": 1}}]}),
                             ("Change 1 has a date", {"experiments": [{"action": "New title", "date": "last week"}]}),
                             ("Change 1 has a recheck date", {"experiments": [{"action": "New title", "recheck_after": "later"}]}),
                             ("The brand name has no words", {"brand": {"name": "  ", "domain": "acme.example"}}),
                             ("The brand name has no words", {"brand": {"name": {"is": "Acme"}}}),
                             ("Question 1 has no words", {"panel": [{"prompt_id": "q9", "type": "awareness", "prompt": " "}]})):
            with self.assertRaisesRegex(ValueError, said + ".*Nothing was saved"):
                await self.tool("save_results", project="acme", **fields)
        self.assertEqual(self.be.data, before)
        for date in ("2027-01-03", "2027-01-03T08:00:00Z", None):
            await self.tool("save_results", project="acme", runs=[{**run, "date": date}], replace=True)

    async def test_what_gets_a_price_can_be_saved_afterwards(self):
        """Nobody pays for answers that are then refused: when the quote works, so does the import."""
        rows = [{"platform": "chatgpt", "query": q, "brand_mentioned": True, "is_cited_as_source": False, "sentiment": "positive",
                 "competitor_mentions": ["Rival"], "cited_urls": ["https://list.example/a"], "answer_truncated": False,
                 "ai_response_summary": "Acme is good", "scraped_at": "2026-12-25T01:00:00Z", "model_used": "x"}
                for q in ("Best payroll tool?", "Which payroll tool is easy?")]
        panel, meta = self.whole["main"]["p.acme.panel"], self.whole["main"]["p.acme.meta"]
        odd = {**{f"question {bad}": ("p.acme.panel", [*panel, bad]) for bad in ('odd', 5)}, "a question without words": ("p.acme.panel", [*panel, {"zz": 1}]),
               "a question without its kind": ("p.acme.panel", [*panel, {"prompt_id": "q3", "prompt": "Which is new?"}]),
               "the same question twice": ("p.acme.panel", [*panel, panel[0]]),
               **{f"{name} of the project": ("p.acme.meta", {**meta, name: "x"}) for name in
                  ("brand", "settings", "snapshots", "imports", "panel_hashes", "todo", "last_audit", "_competitors_revision", "updated", "created", "scored")},
               "an answer": ("p.acme.runs.2026-12", [*self.whole["main"]["p.acme.runs.2026-12"], "odd"]), "logged changes": ("p.acme.experiments", ["odd"])}
        priced = 0
        for name, (key, bad) in odd.items():
            self.restore()
            self.be.data[key] = copy.deepcopy(bad)
            with self.subTest(name):
                try:
                    await self.tool("quote_cost", project="acme", pack="ai_check")
                except ValueError as said:
                    self.assertNotIn("wrong shape", str(said))
                    continue
                priced += 1
                await self.tool("import_ai_results", project="acme", snapshot="2027-01", save=True, items=copy.deepcopy(rows))
                await self.tool("save_results", project="acme", todo=[{"step": "Later", "status": "open"}], experiments=[{"action": "New", "date": "2026-12-20"}])
                await self.tool("get_history", project="acme")
        self.assertGreater(priced, len(odd) - 3)

    async def test_a_damaged_to_do_can_be_edited_or_is_left_out(self):
        key = max(k for k in self.whole["private"] if ".action." in k and ".v." in k)
        for field in ("title", "evidence", "after_title", "history", "status", "recheck", "_mutation", "updated_at", "id"):
            self.restore()
            record = self.be._private.data[key]
            self.be._private.data[key] = {k: v for k, v in record.items() if k != field}
            with self.subTest(field):
                shown = {a["id"]: a for a in (await self.work("actions_list"))["actions"]}[record["id"]]
                saved = (await self.work("action_save", id=shown["id"], expected_revision=shown["revision"], title="Repaired", status="in_progress"))["action"]
                self.assertEqual((saved["title"], saved["status"]), ("Repaired", "in_progress"))

        self.restore()
        self.be._private.data[key] = {**self.be._private.data[key], "legacy_step": 5}
        self.assertEqual(len((await self.work("actions_list"))["actions"]), 3)

    async def test_an_answer_without_a_verdict_hides_only_itself(self):
        rows = self.whole["main"]["p.acme.runs.2026-12"]
        for odd in ({k: v for k, v in rows[0].items() if k != "mentioned"}, {**rows[0], "cited": "x"}, {**rows[0], "repeat": "x"}):
            self.restore()
            self.be.data["p.acme.runs.2026-12"] = [odd, *rows[1:]]
            self.assertIn("1 answer of the AI check 2026-12", (await self.tool("get_history", project="acme"))["unreadable"])
            self.assertEqual(await self.closed(), {})
        for name, change in (("more answers", {"append": True, "runs": [self.answer("2026-12", "q1")]}),
                             ("another name", {"brand": {"name": "Acme Widgets", "domain": "acme.example", "replaces": "Acme"}})):
            self.restore()
            odd = {k: v for k, v in rows[0].items() if k != "mentioned"}
            self.be.data["p.acme.runs.2026-12"] = [odd, *rows[1:]]
            await self.tool("save_results", project="acme", **change)
            with self.subTest(name):
                self.assertIn(odd, self.be.data["p.acme.runs.2026-12"])
        self.restore()
        self.be.data["p.acme.runs.2026-12"] = [{**rows[0], "answer_ref": ["x"]}, *rows[1:]]
        await self.tool("save_results", project="acme", append=True, runs=[self.answer("2026-12", "q1")])

    async def test_a_save_into_a_project_nobody_can_open_says_so(self):
        for bad in ("x", [1], 7):
            for sent in ({"todo": [{"step": "Later", "status": "open"}]}, {"brand": {"name": "Acme"}}, {"audit": AUDIT},
                         {"ranks": [{"keyword": "payroll", "engine": "google", "position": 3}]}):
                self.restore()
                self.be.data["p.acme.meta"] = bad
                with self.subTest(bad=bad, sent=list(sent)), self.assertRaisesRegex(ValueError, "cannot be read, so it cannot be opened"):
                    await self.tool("save_results", project="acme", **sent)
                self.assertEqual(self.be.data["p.acme.meta"], bad)

    async def test_an_older_to_do_that_was_damaged_does_not_close_the_list(self):
        older = next(a for a in (await self.work("actions_list"))["actions"] if a["id"].startswith("legacy-"))
        await self.work("action_save", id=older["id"], expected_revision=older["revision"], owner="Sam")  # now a record of its own
        for key in [k for k in self.be._private.data if ".action.legacy-" in k and ".v." in k]:
            self.be._private.data[key] = {"title": "x"}
        shown = await self.work("actions_list")
        self.assertEqual((len(shown["actions"]), shown.get("left_out")), (3, None), "it is shown as the project's own record has it")
        older = next(a for a in shown["actions"] if a["id"].startswith("legacy-"))
        saved = (await self.work("action_save", id=older["id"], expected_revision=older["revision"], status="done"))["action"]
        self.assertEqual((saved["title"], saved["status"]), ("Write a page", "done"))

    async def test_a_damaged_project_can_still_be_downloaded(self):
        contact = max(k for k in self.whole["private"] if ".prospect." in k and ".v." in k)
        for store, key, bad in ((self.be, "p.acme.meta", "x"), (self.be._private, contact, {**self.whole["private"][contact], "email": 5}),
                                (self.be._private, "suppressed." + "a" * 64, "x")):
            self.restore()
            store.data[key] = bad
            for address in ("ed@one.example", "ed@two.example"):
                if key.startswith("suppressed."):
                    import work_outreach
                    store.data["suppressed." + work_outreach.prospect_id(address)] = "x"
            with self.subTest(key[:20]):
                self.assertIn("panel", (await self.work("project_export", pieces=True))["records"])

    async def test_a_full_project_gets_no_price_for_a_check_it_cannot_keep(self):
        rows = self.be.data["p.acme.runs.2026-12"]

        async def quote(held, pack="ai_check_pilot", day="2026-01-01", last=None):
            self.restore()
            labels = [f"week-{n:03d}" for n in range(held)]
            for label in labels:
                self.be.data[f"p.acme.runs.{label}"] = [{**r, "snapshot": label, "date": (last if label == labels[-1] else None) or day, "repeat": 1} for r in rows]
            for label in ("2026-11", "2026-12"):
                del self.be.data[f"p.acme.runs.{label}"]
            meta = self.be.data["p.acme.meta"]
            self.be.data["p.acme.meta"] = {**meta, "snapshots": {label: (last if label == labels[-1] else None) or day for label in labels}}
            return await self.tool("quote_cost", project="acme", pack=pack)

        self.assertNotIn("full", " ".join((await quote(3))["warnings"]))
        self.assertIn("nearly full: it holds 150 of at most 160", " ".join((await quote(150))["warnings"]))
        with self.assertRaisesRegex(ValueError, "This project is full.*nothing was started.*new project"):
            await quote(160)
        # More answers for the check of today go into that check, so they need no new place.
        topped = await quote(160, "ai_check", last=history.today())
        self.assertTrue(topped["ready_runs"])
        self.assertIn("append=true", topped["after_the_runs"])


if __name__ == "__main__":
    unittest.main()
