"""No refusal speaks of the code. A robot sends wrong kinds of values to every tool and every project operation, on the
road of the dashboard, of an assistant and of the plain JSON address, and reads what comes back."""
import asyncio
import copy
import re
import socket
import sys
import unittest
from pathlib import Path
from typing import get_args
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "connector"))
sys.path.insert(0, str(Path(__file__).resolve().parent))

import correct_shapes
import project_work
import rich_project
import runner
import test_first_day as day
import tools

WRONG = (None, 7, True, "wrong", [7], [None], {"x": 1})
CODE_WORDS = re.compile(r"\b\w+Error\b|validation error|pydantic|Input should be|object has no attribute|unhashable|subscriptable|not iterable|"
                        r"'(?:str|int|list|dict|bool|float|set|tuple|NoneType)'|\b(?:None|True|False)\b(?! [a-z])|\bNoneType\b|\bdict\b|real boolean|" + correct_shapes.PYTHON_WORDS.pattern)


def places(value, at=()):
    """Every place in an example, the first item of each list only."""
    yield at
    inside = value.items() if isinstance(value, dict) else list(enumerate(value))[:1] if isinstance(value, list) else ()
    for name, item in inside:
        yield from places(item, (*at, name))


def with_wrong(example, at, value):
    if not at:
        return value
    changed = copy.deepcopy(example)
    spot = changed
    for name in at[:-1]:
        spot = spot[name]
    spot[at[-1]] = value
    return changed


def wrong_calls(example):
    for at in places(example):
        if at:
            yield from ((at, value, with_wrong(example, at, value)) for value in WRONG)


def no_network(*_args, **_kwargs):
    raise OSError("no network in tests")


class TheWords(unittest.TestCase):
    def test_it_names_the_field_what_it_must_be_and_a_right_example(self):
        self.assertEqual(correct_shapes.wrong_field("plays_plan", {"people": {"name": "Sam"}}),
                         "For 'plays_plan', the field 'people' must be a list, but it is a set of named fields. "
                         'A correct example: {"people": [{"name": "Sam Example", "domain": "list.example"}]}')

    def test_it_finds_the_field_inside_a_list(self):
        self.assertIn("the field 'add[1]' must be a set of named fields, but it is text",
                      correct_shapes.wrong_field("questions_update", {"add": [{"prompt": "Which one?"}, "Which one?"]}))

    def test_a_right_request_is_not_blamed(self):
        for name, example in {**correct_shapes.TOOLS, **correct_shapes.OPERATIONS}.items():
            self.assertEqual(correct_shapes.wrong_field(name, example), "", name)

    def test_a_fault_of_our_own_is_not_the_senders(self):
        fault = KeyError("revision")
        self.assertFalse(correct_shapes.sender_can_fix("project_focus", {"limit": 5}, fault))
        self.assertIn("unexpected problem", correct_shapes.explain("project_focus", {"limit": 5}, fault))

    def test_a_name_that_looks_like_code_keeps_our_own_sentence(self):
        ours = ValueError("There is no project 'True North'.")
        self.assertEqual(correct_shapes.explain("get_history", {"project": "true-north"}, ours), str(ours))

    def test_none_of_them_is_english(self):
        self.assertFalse(correct_shapes.is_fault(ValueError("None of these questions is in the project.")))
        self.assertTrue(correct_shapes.is_fault(ValueError("Unknown AI engine: 'None'.")))

    def test_an_example_is_short_enough_to_read(self):
        for name in correct_shapes.TOOLS:
            self.assertLessEqual(len(correct_shapes.shown(correct_shapes.TOOLS[name])), correct_shapes.SHOWN, name)

    def test_there_is_an_example_for_every_tool_and_operation_with_fields(self):
        self.assertEqual(set(correct_shapes.TOOLS), set(runner.ALLOWED_ARGS))
        for name, example in correct_shapes.TOOLS.items():
            self.assertLessEqual(set(example), runner.ALLOWED_ARGS[name], name)
        self.assertLessEqual(set(correct_shapes.OPERATIONS), set(get_args(project_work.Operation)))


class Robot(day.FirstDay):
    maxDiff = None

    async def asyncSetUp(self):
        await rich_project.fill(self)
        for target in ("getaddrinfo", "create_connection"):
            patch = mock.patch.object(socket, target, no_network)
            patch.start()
            self.addCleanup(patch.stop)

    def bad(self, words):
        found = CODE_WORDS.search(words)
        return found and f"{found.group(0)!r} in: {words[:300]}"

    async def test_every_operation(self):
        said = {}
        for operation, example in correct_shapes.OPERATIONS.items():
            for at, value, data in wrong_calls(example):
                try:
                    await self.ask("project_work", {"project": "shop", "operation": operation, "data": data})
                except ValueError as err:
                    if self.bad(str(err)):
                        said.setdefault(f"{operation} {at}", (value, self.bad(str(err))))
                except Exception as err:  # noqa: BLE001 - a crash is a finding
                    said.setdefault(f"{operation} {at}", (value, f"crash {err!r}"))
        self.assertEqual(said, {})

    async def test_every_tool_on_the_plain_address(self):
        said = {}
        for tool, example in correct_shapes.TOOLS.items():
            for at, value, args in wrong_calls({**example, "project": "shop"} if "project" in example else example):
                try:
                    await self.ask(tool, args)
                except ValueError as err:
                    if self.bad(str(err)):
                        said.setdefault(f"{tool} {at}", (value, self.bad(str(err))))
                except Exception as err:  # noqa: BLE001
                    said.setdefault(f"{tool} {at}", (value, f"crash {err!r}"))
        self.assertEqual(said, {})

    async def test_every_tool_of_an_assistant(self):
        import server
        from mcp.server.mcpserver.exceptions import ToolError
        mcp, said = server.build_server(), {}
        names = {tool.name for tool in await mcp.list_tools()}
        for tool in sorted(names & set(correct_shapes.TOOLS)):
            example = correct_shapes.TOOLS[tool]
            for at, value, args in wrong_calls({**example, "project": "shop"} if "project" in example else example):
                try:
                    with self.account.signed_in():
                        await mcp.call_tool(tool, args)
                except ToolError as err:
                    if self.bad(str(err)) or str(err) == f"Error executing tool {tool}":
                        said.setdefault(f"{tool} {at}", (value, self.bad(str(err)) or "a crash"))
        self.assertEqual(said, {})


class PlainTools(unittest.TestCase):
    def test_every_tool_without_a_project(self):
        for tool in tools.DISPATCH:
            example = {name: value for name, value in correct_shapes.TOOLS[tool].items() if name in tools.ALLOWED_ARGS[tool]}
            for at, value, args in wrong_calls(example):
                with mock.patch.object(socket, "getaddrinfo", no_network), self.subTest(tool=tool, at=at, value=value):
                    try:
                        tools.dispatch(tool, args)
                    except ValueError as err:
                        self.assertNotRegex(str(err), CODE_WORDS)


if __name__ == "__main__":
    unittest.main()
