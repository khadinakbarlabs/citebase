"""Sending the same finished runs to import_ai_results again can never count an answer twice.

The dashboard finishes an import that was cut off (closed tab, lost reply) by sending exactly the same request again,
so this has to hold wherever the first request stopped: before anything was stored, between the answers and the
project record, or after everything was stored but before the reply arrived."""
import asyncio
import copy
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "connector"))
import history  # noqa: E402
import runner  # noqa: E402
import storage  # noqa: E402

PANEL = [{"prompt_id": f"q{i}", "prompt": f"Which shop sells boot {i}?", "type": "consideration"} for i in (1, 2)]
SETS = ["dataset000001", "dataset000002"]


def answers(stamp):
    """Two repeats of each question. stamp=None is a result without an exact time, which times alone cannot tell apart."""
    rows = [{"query": q["prompt"], "platform": "chatgpt", "brand_mentioned": True, "sentiment": "positive"}
            for q in PANEL]
    return [{**row, "scraped_at": f"{stamp}:0{i}Z"} if stamp else row for i, row in enumerate(rows)]


class Stopped(Exception):
    """The place where the first request was cut off."""


class CopyingBackend(storage.MemoryBackend):
    """Reads return copies, as Apify's storage does: an unsaved change must not leak into the stored record."""

    async def get(self, key):
        return copy.deepcopy(await super().get(key))


class ImportAgainTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.be = CopyingBackend()
        storage.set_backend(self.be)
        self.addCleanup(storage.set_backend, None)

    async def project(self, slug, stamp):
        await runner.run_tool("save_results", {"project": slug, "panel": PANEL,
                                               "brand": {"name": "Boot Shop", "domain": "boots.example"}})
        for n, ident in enumerate(SETS):
            self.be.datasets[ident] = answers(stamp and f"2026-12-20T1{n}:00")

    async def send(self, slug, *, append=False, sets=SETS):
        return await runner.run_tool("import_ai_results", {"project": slug, "dataset_ids": sets, "save": True,
                                                           "snapshot": "baseline", "append": append})

    async def stored(self, slug):
        meta = await self.be.get(storage.key(slug, "meta"))
        rows = await self.be.get(storage.key(slug, "runs", "baseline")) or []
        return rows, meta

    def assert_once(self, rows, meta):
        self.assertEqual(len(rows), 4)
        self.assertEqual(sorted((r["prompt_id"], r["repeat"]) for r in rows),
                         [("q1", 1), ("q1", 2), ("q2", 1), ("q2", 2)])
        self.assertEqual(meta["imports"]["baseline"], SETS)
        self.assertIn("baseline", meta["snapshots"])
        self.assertIn("baseline", meta["panel_hashes"])

    async def test_a_new_round_cut_off_between_the_answers_and_the_project_record_is_repaired_once(self):
        for stamp in ("2026-12-20", None):
            for append in (False, True):
                slug = f"shop-{'timed' if stamp else 'untimed'}-{'add' if append else 'new'}"
                with self.subTest(slug=slug):
                    await self.project(slug, stamp)
                    whole, meta_key = self.be.set, storage.key(slug, "meta")

                    async def cut(key, value, content_type=None, meta_key=meta_key):
                        if key == meta_key:
                            raise Stopped
                        await whole(key, value, content_type)

                    with patch.object(self.be, "set", cut), self.assertRaises(Stopped):
                        await self.send(slug, append=append)
                    rows, meta = await self.stored(slug)
                    self.assertEqual(len(rows), 4)
                    self.assertNotIn("baseline", meta["snapshots"])
                    out = await self.send(slug, append=append)
                    self.assertEqual(out["saved"]["snapshots_saved"], {})
                    self.assert_once(*await self.stored(slug))

    async def test_a_request_cut_off_before_anything_was_stored_simply_imports(self):
        await self.project("shop", None)

        async def cut(*_):
            raise Stopped

        with patch.object(self.be, "set", cut), self.assertRaises(Stopped):
            await self.send("shop")
        await self.send("shop")
        self.assert_once(*await self.stored("shop"))

    async def test_a_lost_reply_after_everything_was_stored_is_refused_and_changes_nothing(self):
        for append in (False, True):
            slug = "shop-add" if append else "shop-new"
            with self.subTest(append=append):
                await self.project(slug, None)
                await self.send(slug, append=append)
                before = await self.stored(slug)
                # The dashboard reads this exact sentence as "already saved".
                with self.assertRaisesRegex(ValueError, "^These results are already in this round"):
                    await self.send(slug, append=append)
                self.assertEqual(await self.stored(slug), before)
                self.assert_once(*before)

    async def test_two_devices_importing_at_the_same_moment_store_the_answers_once(self):
        await self.project("shop", None)
        read, waiting, gate = self.be.get, [], asyncio.Event()
        runs_key = storage.key("shop", "runs", "baseline")

        async def together(key):
            value = await read(key)
            if key == runs_key and len(waiting) < 2:  # both read "no answers yet" before either one writes
                waiting.append(1)
                if len(waiting) == 2:
                    gate.set()
                await gate.wait()
            return value

        class NoLock:
            async def __aenter__(self):
                return self

            async def __aexit__(self, *_):
                return False

        with patch.object(self.be, "get", together), patch.object(history, "lock_for", lambda slug: NoLock()):
            await asyncio.gather(self.send("shop"), self.send("shop"))
        self.assert_once(*await self.stored("shop"))

    async def test_another_checks_answers_in_the_same_round_still_stop_a_new_round(self):
        await self.project("shop", None)
        self.be.datasets["dataset000009"] = answers("2026-12-01T09:00")
        await self.send("shop", sets=["dataset000009"])
        before = await self.stored("shop")
        with self.assertRaisesRegex(ValueError, "already has saved results"):
            await self.send("shop")
        self.assertEqual(await self.stored("shop"), before)

    async def test_more_answers_from_a_new_run_are_still_added(self):
        await self.project("shop", None)
        await self.send("shop", sets=SETS[:1])
        await self.send("shop", sets=SETS[1:], append=True)
        self.assert_once(*await self.stored("shop"))


if __name__ == "__main__":
    unittest.main()
