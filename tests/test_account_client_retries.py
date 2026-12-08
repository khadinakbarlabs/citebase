"""The account client retries slow reads but sends writes and Actor starts exactly once."""
import asyncio
import datetime as dt
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "connector"))

try:
    import impit
    import apify_client  # noqa: F401
except ImportError:  # the API client is only installed where the connector runs
    impit = None

import storage


class _Reply:
    status_code = 200
    headers = {"content-type": "application/json"}
    content = b'{"data": {"id": "abc"}}'
    text = content.decode()

    def json(self):
        return {"data": {"id": "abc"}}

    async def aread(self):
        return self.content

    async def aclose(self):
        return None


def _client_with(fail_first):
    client = storage.account_client("test-token", min_delay_between_retries=dt.timedelta(0))
    http = client.http_client
    sent = []

    async def send_request(**kwargs):
        sent.append(kwargs["method"])
        if fail_first and len(sent) == 1:
            raise impit.TimeoutException("slow reply")
        return _Reply()

    http.send_request = send_request
    return client, sent


@unittest.skipIf(impit is None, "the Apify API client is not installed")
class AccountClientRetries(unittest.TestCase):
    def test_a_slow_read_is_retried_and_succeeds(self):
        client, sent = _client_with(fail_first=True)
        response = asyncio.run(client.http_client.call(method="GET", url="https://api.apify.com/v2/users/me",
                                                        timeout="short"))
        self.assertEqual(response.status_code, 200)
        self.assertEqual(sent, ["GET", "GET"])

    def test_a_slow_write_or_start_is_sent_once(self):
        for method in ("POST", "PUT", "DELETE"):
            client, sent = _client_with(fail_first=True)
            with self.assertRaises(Exception):
                asyncio.run(client.http_client.call(method=method, url="https://api.apify.com/v2/acts/x/runs",
                                                    timeout="short"))
            self.assertEqual(sent, [method], method)

    def test_a_server_error_on_a_write_is_not_retried(self):
        client, sent = _client_with(fail_first=False)

        class _ServerError(_Reply):
            status_code = 500

        async def send_request(**kwargs):
            sent.append(kwargs["method"])
            return _ServerError()

        client.http_client.send_request = send_request
        with self.assertRaises(Exception):
            asyncio.run(client.http_client.call(method="POST", url="https://api.apify.com/v2/acts/x/runs"))
        self.assertEqual(sent, ["POST"])


if __name__ == "__main__":
    unittest.main()
