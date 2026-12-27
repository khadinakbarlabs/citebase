"""Release 7: "open to-dos" is one number. The project card and the Inbox say what the To-do page says, and asking for it for
sixty projects stays cheap."""
import os
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(__file__)), "connector"))

import history  # noqa: E402
import open_todos  # noqa: E402
import storage  # noqa: E402
import work_actions  # noqa: E402

PAGE = "https://acme.example/pricing"


class Counting(storage.MemoryBackend):
    calls = 0

    async def private_store(self):
        self._private = self._private or Counting()
        return self._private

    async def get(self, key):
        Counting.calls += 1
        return await super().get(key)

    async def keys(self, prefix=""):
        Counting.calls += 1
        return await super().keys(prefix)


class OpenTodos(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.be = Counting()
        storage.set_backend(self.be)
        self.addCleanup(storage.set_backend, None)

    async def make(self, slug, **more):
        await self.be.set(storage.key(slug, "meta"), {"project": slug, "brand": {"name": slug, "site": "https://acme.example"}, "snapshots": {}, **more})

    async def save(self, slug, title="", **more):
        return (await work_actions.execute(slug, "action_save", {**({"title": title} if title else {}), **more}))["action"]

    async def counts(self):
        return {p["project"]: p["open_todos"] for p in (await history.overview())["projects"]}

    async def forget(self, slug):
        """The project as an engine before this release left it: to-dos, but no count."""
        meta = {k: v for k, v in self.be.data[storage.key(slug, "meta")].items() if k != open_todos.FIELD}
        await self.be.set(storage.key(slug, "meta"), meta)

    async def test_the_card_counts_what_the_to_do_page_shows_as_open(self):
        await self.make("shop", todo=[{"step": "Older one", "status": "open"}, {"step": "Older and done", "status": "done"}])
        first = await self.save("shop", "New title", request_id="a", page_url=PAGE, after_title="Prices")
        await self.save("shop", "Call the editor", request_id="b", status="in_progress")
        await self.save("shop", "Not now", request_id="c", status="skipped")
        self.assertEqual(await self.counts(), {"shop": 3})
        await self.save("shop", id=first["id"], expected_revision=1, status="approved")
        self.assertEqual(await self.counts(), {"shop": 3})
        response = {"status": 200, "body": b"<title>Prices</title>", "headers": {"content-type": "text/html"}}
        with patch.object(work_actions.sa, "fetch", return_value=response):  # seen live on the page: finished work
            await work_actions.execute("shop", "action_recheck", {"id": first["id"], "expected_revision": 2})
        self.assertEqual(await self.counts(), {"shop": 2})

    async def test_an_older_to_do_counts_once_wherever_it_was_changed(self):
        await self.make("shop", todo=[{"step": "Older one", "status": "open"}, {"step": "Second", "status": "open"}])
        self.assertEqual(await self.counts(), {"shop": 2})
        rows = (await work_actions.execute("shop", "actions_list", {}))["actions"]
        self.assertEqual(await self.counts(), {"shop": 2})
        mine = next(r for r in rows if r["title"] == "Older one")
        await self.save("shop", id=mine["id"], expected_revision=mine["revision"], status="done")
        self.assertEqual(await self.counts(), {"shop": 1})
        await history.save_results("shop", [], todo=[{"step": "Second", "status": "done"}, {"step": "Third", "status": "open"}])
        self.assertEqual(await self.counts(), {"shop": 1})

    async def test_a_project_saved_before_the_count_was_kept_is_read_once_more(self):
        await self.make("shop", todo=[{"step": "Older one", "status": "open"}])
        for word in ("a", "b"):
            await self.save("shop", word, request_id=word)
        await self.forget("shop")
        self.assertEqual(await self.counts(), {"shop": 3})
        await work_actions.execute("shop", "actions_list", {})  # opening the list puts the count away
        self.assertIn(open_todos.FIELD, self.be.data[storage.key("shop", "meta")])
        self.assertEqual(await self.counts(), {"shop": 3})

    async def test_sixty_projects_need_no_more_reads_than_without_to_dos(self):
        for n in range(60):
            await self.make(f"shop-{n:02d}")
        Counting.calls = 0
        await self.counts()
        empty = Counting.calls
        for n in range(60):
            for word in "abc":
                await self.save(f"shop-{n:02d}", word, request_id=word)
        Counting.calls = 0
        self.assertEqual(set((await self.counts()).values()), {3})
        self.assertLessEqual(Counting.calls, empty)
        await self.forget("shop-07")  # one older project: its own to-dos are read, nobody else's
        Counting.calls = 0
        self.assertEqual(set((await self.counts()).values()), {3})
        self.assertLessEqual(Counting.calls, empty + 1 + 3)

    async def test_to_dos_that_cannot_be_read_are_not_a_zero(self):
        await self.make("shop")
        await self.save("shop", "a", request_id="a")
        await self.forget("shop")
        with patch.object(self.be._private, "keys", side_effect=OSError("away")), self.assertLogs("citebase", "WARNING"):
            self.assertEqual(await self.counts(), {"shop": None})

    async def test_a_saved_to_do_stays_saved_when_the_count_is_not(self):
        await self.make("shop")
        with patch.object(open_todos, "of", side_effect=OSError("away")), self.assertLogs("citebase", "WARNING"):
            await self.save("shop", "a", request_id="a")
        self.assertEqual(await self.counts(), {"shop": 1})

    async def test_an_odd_count_in_an_old_record_is_read_again(self):
        await self.make("shop", **{open_todos.FIELD: {"open": "many"}})
        await self.be.private_store()
        self.assertEqual(await self.counts(), {"shop": 0})

    async def test_older_to_dos_that_newer_ones_pushed_out_still_count(self):
        await self.make("shop", todo=[{"step": f"Older {n}", "status": "open"} for n in range(5)])
        await work_actions.execute("shop", "actions_list", {})  # each gets a record of its own
        meta = self.be.data[storage.key("shop", "meta")]
        await self.be.set(storage.key("shop", "meta"), {**meta, "todo": [{"step": f"Newer {n}", "status": "open"} for n in range(40)]})
        rows = (await work_actions.execute("shop", "actions_list", {}))["actions"]
        self.assertEqual((await self.counts(), len(rows)), ({"shop": 45}, 45))

    async def test_a_project_without_to_dos_gets_its_zero_once(self):
        await self.make("shop")
        await work_actions.execute("shop", "actions_list", {})
        self.assertEqual(self.be.data[storage.key("shop", "meta")][open_todos.FIELD], {"open": 0})
        Counting.calls = 0
        self.assertEqual(await self.counts(), {"shop": 0})
        self.assertLessEqual(Counting.calls, 3)


if __name__ == "__main__":
    unittest.main()
