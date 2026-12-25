"""The record of a started paid AI check, kept with the project so a closed tab or another device can finish it."""
import asyncio
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "connector"))
import agent_front  # noqa: E402
import project_work  # noqa: E402
import runner  # noqa: E402
import storage  # noqa: E402
import work_check_jobs as jobs  # noqa: E402
import work_project  # noqa: E402
import work_schedules as ws  # noqa: E402

AT, LATER = "2026-12-20T10:00:00.000Z", "2026-12-21T09:30:00.000Z"
RUN_A, RUN_B = "aBcD1234efGh56781", "zYxW9876vuTs54321"


def job(at=AT, runs=(), start_state="starting", import_state=None, **over):
    return {"at": at, "round": "2026-12", "append": False, "runs": list(runs), "start_state": start_state,
            "import_state": import_state, **over}


class JobCase(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.be = storage.MemoryBackend()
        storage.set_backend(self.be)
        self.addCleanup(storage.set_backend, None)
        for slug in ("shop", "shop-two"):
            await runner.run_tool("save_results", {"project": slug, "brand": {"name": slug, "domain": slug + ".example"}})

    async def get(self, slug="shop"):
        return await jobs.execute(slug, "check_job_get", {})

    async def save(self, record, revision=None, slug="shop"):
        data = {"job": record} if revision is None else {"job": record, "expected_revision": revision}
        return await jobs.execute(slug, "check_job_save", data)

    async def clear(self, at=AT, revision=None, slug="shop"):
        return await jobs.execute(slug, "check_job_clear", {"at": at, "expected_revision": revision})


class LifeOfAJobTests(JobCase):
    async def test_every_step_is_kept_and_read_back_on_another_device(self):
        self.assertEqual(await self.get(), {"job": None, "revision": 0, "age_s": None})
        first = await self.save(job())
        self.assertEqual((first["saved"], first["revision"], first["job"]["runs"]), (True, 1, []))
        second = await self.save(job(runs=[RUN_A]), 1)
        third = await self.save(job(runs=[RUN_A, RUN_B], start_state=None), second["revision"])
        seen = await self.get()
        self.assertEqual((seen["revision"], seen["job"]), (3, job(runs=[RUN_A, RUN_B], start_state=None)))
        self.assertIsInstance(seen["age_s"], int)
        self.assertLess(seen["age_s"], 60)
        claimed = await self.save(job(runs=[RUN_A, RUN_B], start_state=None, import_state="submitted"), third["revision"])
        self.assertTrue(claimed["saved"])
        done = await self.clear(revision=claimed["revision"])
        self.assertTrue(done["cleared"])
        self.assertIsNone((await self.get())["job"])

    async def test_projects_never_see_each_others_check(self):
        await self.save(job())
        self.assertIsNone((await self.get("shop-two"))["job"])
        self.assertTrue((await self.save(job(at=LATER), slug="shop-two"))["saved"])
        self.assertEqual((await self.get())["job"]["at"], AT)

    async def test_the_record_lives_in_the_private_store_without_any_token(self):
        await self.save(job(runs=[RUN_A]))
        self.assertEqual([k for k in self.be.data if "check-job" in k], [])
        private = await self.be.private_store()
        kept = [v for k, v in private.data.items() if "check-job" in k and isinstance(v, dict)]
        self.assertEqual(len(kept), 1)
        self.assertEqual({k for k in kept[0] if not k.startswith("_")},
                         {"revision", "job", "saved_at", "closed"})
        self.assertNotIn("token", str(kept[0]).lower())


class TwoDevicesTests(JobCase):
    async def test_a_second_check_is_refused_while_one_is_recorded(self):
        await self.save(job(runs=[RUN_A]))
        other = await self.save(job(at=LATER))
        self.assertEqual((other["saved"], other["reason"], other["job"]["at"]), (False, "other_job", AT))
        self.assertEqual((await self.get())["job"]["runs"], [RUN_A])

    async def test_only_one_of_two_simultaneous_starts_is_recorded(self):
        # Both calls read "nothing recorded" before either writes, as two Actor instances can.
        read, reads = jobs._latest, []
        both = asyncio.Event()

        async def slow(*args):
            value = await read(*args)
            reads.append(1)
            if len(reads) == 2:
                both.set()
            if len(reads) <= 2:
                await both.wait()
            return value

        with patch.object(jobs, "_latest", slow), patch.object(jobs.history, "lock_for", lambda slug: _NoLock()):
            results = await asyncio.gather(self.save(job()), self.save(job(at=LATER)))
        self.assertEqual(sorted(r["saved"] for r in results), [False, True])
        winner = next(r for r in results if r["saved"])
        loser = next(r for r in results if not r["saved"])
        self.assertEqual(loser["reason"], "other_job")
        self.assertEqual((await self.get())["job"], winner["job"])

    async def test_the_import_can_be_claimed_once(self):
        ready = await self.save(job(runs=[RUN_A], start_state=None))
        claim = job(runs=[RUN_A], start_state=None, import_state="submitted")
        first, second = await self.save(claim, ready["revision"]), await self.save(claim, ready["revision"])
        self.assertTrue(first["saved"])
        self.assertEqual((second["saved"], second["reason"], second["revision"]), (False, "changed", first["revision"]))
        # A later device can take over an import that never finished, with the current revision.
        self.assertTrue((await self.save(claim, first["revision"]))["saved"])

    async def test_an_old_tab_cannot_wipe_a_newer_check(self):
        old = await self.save(job(runs=[RUN_A], start_state=None))
        await self.clear(revision=old["revision"])
        new = await self.save(job(at=LATER))
        for revision in (old["revision"], new["revision"]):
            stale = await self.clear(at=AT, revision=revision)
            self.assertFalse(stale["cleared"])
        self.assertEqual((await self.get())["job"]["at"], LATER)
        behind = await self.clear(at=LATER, revision=old["revision"])
        self.assertEqual((behind["cleared"], behind["reason"]), (False, "changed"))

    async def test_a_finished_check_cannot_come_back_from_a_stale_tab(self):
        done = await self.save(job(runs=[RUN_A], start_state=None))
        await self.clear(revision=done["revision"])
        again = await self.save(job(runs=[RUN_A], start_state=None))
        self.assertEqual((again["saved"], again["reason"], again["job"]), (False, "finished", None))
        self.assertIsNone((await self.get())["job"])

    async def test_clearing_twice_is_calm(self):
        done = await self.save(job())
        self.assertTrue((await self.clear(revision=done["revision"]))["cleared"])
        self.assertTrue((await self.clear(revision=done["revision"]))["cleared"])

    async def test_recorded_runs_and_import_states_are_never_lost(self):
        saved = await self.save(job(runs=[RUN_A, RUN_B], start_state=None, import_state="submitted"))
        for shrunk in (job(runs=[RUN_A], start_state=None, import_state="submitted"),
                       job(runs=[RUN_B, RUN_A], start_state=None, import_state="submitted"),
                       job(runs=[RUN_A, RUN_B], start_state=None),
                       job(runs=[RUN_A, RUN_B], start_state=None, import_state="submitted", round="2026-11"),
                       job(runs=[RUN_A, RUN_B], start_state=None, import_state="submitted", append=True)):
            with self.subTest(shrunk=shrunk), self.assertRaisesRegex(ValueError, "already recorded"):
                await self.save(shrunk, saved["revision"])


class InputTests(JobCase):
    async def test_bad_records_are_refused_and_nothing_is_kept(self):
        bad = [job(at="yesterday"), job(at="2026-13-40T10:00:00Z"), job(at="2999-01-01T00:00:00Z"), job(at=None),
               job(round="../meta"), job(round="x" * 41), job(round=""), job(round=7), job(append="yes"),
               job(runs=["short"]), job(runs=[RUN_A, RUN_A]), job(runs=["../../users/me/x"]), job(runs=RUN_A),
               job(runs=[f"{i:017d}" for i in range(jobs.MAX_RUNS + 1)]), job(runs=[None]),
               job(start_state="done"), job(import_state="imported"), job(start_state=["starting"]),
               job(import_state="submitted"), job(start_state=None, import_state="submitted"), job(start_state=None),
               {**job(), "token": "secret"}, "text", None, []]
        for record in bad:
            with self.subTest(record=record), self.assertRaises(ValueError):
                await self.save(record)
        for revision in (-1, "1", True, 1.0):
            with self.subTest(revision=revision), self.assertRaises(ValueError):
                await self.save(job(), revision)
        with self.assertRaises(ValueError):
            await jobs.execute("shop", "check_job_save", {"job": job(), "project": "shop-two"})
        with self.assertRaises(ValueError):
            await jobs.execute("shop", "check_job_get", {"project": "shop-two"})
        with self.assertRaises(ValueError):
            await jobs.execute("shop", "check_job_clear", {"at": AT})
        with self.assertRaises(ValueError):
            await jobs.execute("shop", "check_job_clear", {"at": "now", "expected_revision": 1})
        self.assertEqual((await self.get())["revision"], 0)

    async def test_an_unknown_project_gets_no_record(self):
        for operation, data in (("check_job_get", {}), ("check_job_save", {"job": job()}),
                                ("check_job_clear", {"at": AT, "expected_revision": 1})):
            with self.subTest(operation=operation), self.assertRaisesRegex(ValueError, "No saved project called 'nobody'"):
                await jobs.execute("nobody", operation, data)
        self.assertEqual([k for k in (await self.be.private_store()).data if "nobody" in k], [])

    async def test_a_check_with_more_runs_than_one_import_takes_is_refused(self):
        self.assertEqual(jobs.MAX_RUNS, runner.MAX_DATASETS)


class ProjectChangesTests(JobCase):
    async def test_rename_keeps_the_record_and_delete_removes_it(self):
        await self.save(job(runs=[RUN_A]))
        await self.save(job(at=LATER), slug="shop-two")
        await work_project.execute("shop", "project_rename", {"name": "New name"})
        self.assertEqual((await self.get())["job"]["runs"], [RUN_A])
        with patch.object(ws, "stop_for_delete", return_value=(0, 0, [])) as stop:
            async def none(*_):
                return 0, 0, []
            stop.side_effect = none
            await work_project.execute("shop", "project_delete", {"confirm": "shop"})
        private = await self.be.private_store()
        self.assertEqual([k for k in private.data if k.startswith("p.shop.")], [])
        self.assertEqual((await self.get("shop-two"))["job"]["at"], LATER)
        # The same name can be used again and starts with no check recorded.
        await runner.run_tool("save_results", {"project": "shop", "brand": {"name": "Shop", "domain": "shop.example"}})
        self.assertEqual((await self.get())["job"], None)
        self.assertTrue((await self.save(job()))["saved"])


class WiringTests(unittest.TestCase):
    def test_the_operations_are_reachable_and_only_the_read_is_read_only(self):
        for name in ("check_job_get", "check_job_save", "check_job_clear"):
            self.assertEqual(agent_front.stage_of(name), "project_tracking")
            self.assertIn(name, project_work.MODULES["work_check_jobs"])
        self.assertIn("check_job_get", project_work.READ_ONLY)
        self.assertFalse({"check_job_save", "check_job_clear"} & project_work.READ_ONLY)


class _NoLock:
    async def __aenter__(self):
        return self

    async def __aexit__(self, *_):
        return False


if __name__ == "__main__":
    unittest.main()
