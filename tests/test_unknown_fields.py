"""Every operation refuses a field it does not know, and says which one, the likely right one and the ones it takes.

A field that is silently ignored looks saved: a person set a daily limit under a misspelled name and more emails went out."""
import sys
import unittest
from pathlib import Path
from typing import get_args

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "connector"))
sys.path.insert(0, str(Path(__file__).resolve().parent))

import project_work
import rich_project
import test_first_day as day
import work_actions

MADE_UP = "made_up_field"
# Built by the part of the release that owns the sending of emails. A test that starts to pass is taken off this list.
WAITING = {"sources_list", "outreach_queue", "outreach_settings", "link_check", "dnc_save",
           "citation_contact", "citation_prospect_save", "outreach_prepare", "outreach_claim", "outreach_finish", "outreach_status",
           "prospects_list", "prospect_save", "draft_save", "draft_approve", "digest_get", "digest_save", "digest_handoff",
           "outlook_replies_save"}


class TheWords(unittest.TestCase):
    def said(self, data, allowed):
        with self.assertRaises(ValueError) as refused:
            work_actions.valid_keys(data, allowed)
        return str(refused.exception)

    def test_it_names_the_field_the_likely_right_one_and_the_ones_it_takes(self):
        self.assertEqual(self.said({"daily_cap": 5, "followUps": 1}, ("dailyCap", "followUps", "ramp")),
                         "There is no field 'daily_cap' here. Did you mean 'dailyCap'? Use only the supported fields: dailyCap, followUps, ramp.")
        self.assertEqual(self.said({"expected_revison": 1}, {"title", "expected_revision"}),
                         "There is no field 'expected_revison' here. Did you mean 'expected_revision'? Use only the supported fields: expected_revision, title.")

    def test_more_than_one_and_none_alike(self):
        self.assertEqual(self.said({"zebra": 1, "colour": 2}, ("title",)),
                         "There are no fields 'colour', 'zebra' here. Use only the supported fields: title.")

    def test_an_operation_without_fields(self):
        self.assertEqual(self.said({"limit": 1}, ()), "There is no field 'limit' here. Use only the supported fields: this one takes none, so send {}.")

    def test_something_else_than_fields(self):
        for data in ("text", None, [1]):
            self.assertIn("Send the fields by name, for example {\"title\": ...}", self.said(data, ("title",)))

    def test_older_dashboards_still_recognise_the_refusal(self):
        """The dashboard knows an engine that was not updated yet by these words."""
        for allowed in ((), ("title",)):
            self.assertRegex(self.said({"x": 1}, allowed), "(?i)only the supported fields")

    def test_a_right_call_passes(self):
        work_actions.valid_keys({"title": 1}, ("title", "url"))
        work_actions.valid_keys({}, ())

    def test_a_long_or_odd_name_is_cut(self):
        self.assertLess(len(self.said({"x" * 5000: 1}, ("title",))), 200)


class BusinessFacts(unittest.TestCase):
    def test_a_made_up_fact_is_named(self):
        import business_fields
        with self.assertRaises(ValueError) as refused:
            business_fields.clean({"sumary": "Sells plants."}, {"shop.example"}, "person")
        self.assertIn("There is no business field 'sumary'. Did you mean 'summary'? Use only the supported business fields: name,", str(refused.exception))


class EveryOperation(day.FirstDay):
    maxDiff = None

    async def refusals(self):
        said = {}
        for operation in get_args(project_work.Operation):
            try:
                await self.ask("project_work", {"project": "shop", "operation": operation, "data": {MADE_UP: 1}})
                said[operation] = "it went through"
            except Exception as err:  # noqa: BLE001 - what it says is what is tested
                said[operation] = str(err)
        return said

    async def test_a_made_up_field_is_refused_by_name(self):
        await rich_project.fill(self)
        before = {store.name: dict(store.records) for store in self.account.stores.values()}
        said = await self.refusals()
        silent = {name: words for name, words in said.items() if f"'{MADE_UP}'" not in words}
        self.assertEqual({k: v for k, v in silent.items() if k not in WAITING}, {})
        self.assertEqual(sorted(WAITING - set(silent)), [], "these refuse it now: take them off the list")
        for name, words in said.items():
            if name not in silent:
                self.assertRegex(words, "Use only the supported fields: ", name)
        after = {store.name: dict(store.records) for store in self.account.stores.values()}
        self.assertEqual([k for name in before for k in before[name] if after[name].get(k) is None], [], "nothing was removed")


if __name__ == "__main__":
    unittest.main()
