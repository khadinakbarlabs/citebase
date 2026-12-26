"""Slack alerts: the dashboard function (node suites) and the connector's outbox (connector/slack_outbox.py)."""
import asyncio
import os
import subprocess
import sys
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "connector"))
import slack_outbox as so  # noqa: E402
import storage  # noqa: E402

HERE = Path(__file__).parent
CONNECTED = {"oauth.slack.acme.alerts": {"ciphertext": "sealed"}}


def outbox(be):
    return {k: v for k, v in be.data.items() if k.startswith("p.acme.slack-outbox.")}


class NodeSuites(unittest.TestCase):
    def test_api_and_ui(self):
        for suite in (HERE / "api" / "slack.test.cjs", HERE / "browser" / "slack_ui.test.cjs"):
            result = subprocess.run(["node", "--test", str(suite)], capture_output=True, text=True, timeout=60)
            self.assertEqual(result.returncode, 0, result.stdout + result.stderr)


class OutboxTests(unittest.TestCase):
    def setUp(self):
        self.be = storage.MemoryBackend()
        storage.set_backend(self.be)

    def tearDown(self):
        storage.set_backend(None)

    def test_nothing_queued_without_slack(self):
        self.assertEqual(asyncio.run(so.queue_reply("acme", "blog.example", "ann@example.test", "interested")), 0)
        self.assertEqual(outbox(self.be), {})

    def test_reply_has_no_body_and_is_queued_once(self):
        self.be.data.update(CONNECTED)
        for _ in range(2):
            asyncio.run(so.queue_reply("acme", "blog.example", "Ann <ann@example.test>", "Out of office"))
        queued = list(outbox(self.be).values())
        self.assertEqual(len(queued), 1)
        self.assertEqual(queued[0]["classification"], "out_of_office")
        self.assertEqual(set(queued[0]), {"v", "kind", "prospect", "from", "classification", "id", "created_at"})
        self.assertEqual(so.reply_message("x", "y", "something odd")["classification"], "other")

    def test_after_check_queues_summary_and_alerts(self):
        self.be.data.update(CONNECTED)
        found = [{"kind": "rank_drop", "severity": "high", "title": "1 Google position dropped",
                  "items": ["a", "b", "c", "d"], "checked_on": "2027-01-10"}]
        snaps = [{"snapshot": "a"}, {"snapshot": "b", "since_last": {
            "previous": "a", "mentioned": {"before": 0.2, "now": 0.3, "clear": True}, "cited": {"before": 0.1, "now": 0.1}}}]
        with mock.patch("work_alerts.alerts", mock.AsyncMock(return_value={"alerts": found})), \
                mock.patch("history.load_project", mock.AsyncMock(return_value={"runs": [1], "panel": []})), \
                mock.patch("history.snapshot_trend", return_value=snaps):
            added = asyncio.run(so.queue_after_check("acme", {"health_score": 77}, "completed"))
            again = asyncio.run(so.queue_after_check("acme", {"health_score": 77}, "completed"))
        self.assertEqual((added, again), (3, 0))
        kinds = sorted((m["kind"], m.get("alert_kind")) for m in outbox(self.be).values())
        self.assertEqual(kinds, [("alert", "ai_won"), ("alert", "rank_drop"), ("weekly", None)])
        drop = next(m for m in outbox(self.be).values() if m.get("alert_kind") == "rank_drop")
        self.assertEqual(len(drop["items"]), 3)
        weekly = next(m for m in outbox(self.be).values() if m["kind"] == "weekly")
        self.assertEqual((weekly["health_score"], weekly["high"]), (77, 1))

    def test_after_check_never_raises(self):
        self.be.data.update(CONNECTED)
        with mock.patch("work_alerts.alerts", mock.AsyncMock(side_effect=RuntimeError("boom"))):
            self.assertEqual(asyncio.run(so.queue_after_check("acme", {}, "failed")), 0)

    def test_outbox_is_capped(self):
        self.be.data.update(CONNECTED)
        messages = [so.reply_message(f"site{i}", "a@b.test", "replied") for i in range(so.MAX_OUTBOX + 5)]
        asyncio.run(so.enqueue(self.be, "acme", messages))
        self.assertEqual(len(outbox(self.be)), so.MAX_OUTBOX)

    def test_ai_change_needs_same_metric(self):
        # The history gives no comparison when the round before was counted another way.
        self.assertIsNone(so.ai_change([{"mentioned_rate": 0.1}, {"mentioned_rate": 0.5, "since_last": None}]))
        self.assertIsNone(so.ai_change([]))
        self.assertIsNone(so.ai_won({"cited": {"before": 0.1, "now": 0.12, "clear": True}}))
        self.assertIsNone(so.ai_won({"cited": {"before": 0.1, "now": 0.2, "clear": False}}))  # a move that can be chance is no news


if __name__ == "__main__":
    unittest.main()
