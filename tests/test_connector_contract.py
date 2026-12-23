"""MCP pre-publish readiness checks (Apify Actor Builder checklist): descriptions, schemas, files, README.

Needs the `mcp` package for the served-schema checks; the file checks always run."""
import importlib.util
import json
import os
import re
import sys
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ACTOR = os.path.join(ROOT, ".actor")
sys.path.insert(0, os.path.join(ROOT, "connector"))
HAVE_MCP = importlib.util.find_spec("mcp") is not None
READ_TOOLS = {"get_playbook", "audit_site", "quote_cost", "measure_recommendation_share", "next_steps",
              "check_outreach_draft", "check_ai_content", "get_history", "schedule_checks"}
WRITE_TOOLS = {"save_results", "make_report", "import_ai_results"}  # store things in the caller's own account
TOOLS = READ_TOOLS | WRITE_TOOLS
# The start tool and the five stage tools (thin names over project_work) are signed-in, like project_work.
STAGE_TOOLS = {"project_setup", "project_research", "project_tracking", "project_content", "project_outreach"}
FRONT_TOOLS = {"what_next"} | STAGE_TOOLS
SERVER_ONLY = {"project_work", "get_account_usage"} | FRONT_TOOLS
ONE_SHOT_ONLY = {"scheduled_check"}  # for Apify Schedules; not an MCP tool


def load(*parts):
    with open(os.path.join(ROOT, *parts)) as fh:
        return json.load(fh)


class ActorFilesTests(unittest.TestCase):
    def setUp(self):
        self.actor = load(".actor", "actor.json")

    def test_actor_json_wires_every_schema(self):
        for key in ("input", "output", "dockerfile", "readme", "changelog", "webServerSchema"):
            path = os.path.join(ACTOR, self.actor[key])
            self.assertTrue(os.path.isfile(path), f"{key} -> {self.actor[key]}")
        self.assertTrue(os.path.isfile(os.path.join(ACTOR, self.actor["storages"]["dataset"])))
        self.assertTrue(os.path.isfile(os.path.join(ACTOR, self.actor["storages"]["keyValueStore"])))

    def test_listing_text_lengths_fit_apify_limits(self):
        self.assertLessEqual(len(self.actor["description"]), 300)  # Apify rejects longer descriptions
        self.assertGreaterEqual(len(self.actor["description"]), 150)
        self.assertLessEqual(len(self.actor["title"]), 60)

    def test_actor_json_follows_platform_rules(self):
        self.assertRegex(self.actor["version"], r"^\d+\.\d+$")  # MAJOR.MINOR, not semver
        self.assertNotIn("dataset", self.actor.get("output", ""))  # output is a file path at top level
        self.assertTrue(self.actor["usesStandbyMode"])
        self.assertEqual(self.actor["webServerMcpPath"], "/mcp")
        self.assertIn("defaultMemoryMbytes", self.actor)
        self.assertNotIn("isPublic", self.actor)

    def test_output_schema_points_at_dataset_and_output_record(self):
        out = load(".actor", "output_schema.json")
        self.assertEqual(out["actorOutputSchemaVersion"], 1)
        templates = {p["template"] for p in out["properties"].values()}
        self.assertIn("{{links.apiDefaultDatasetUrl}}/items", templates)
        for prop in out["properties"].values():
            self.assertGreater(len(prop["description"]), 20)

    def test_dataset_schema_describes_every_field_with_example(self):
        ds = load(".actor", "dataset_schema.json")
        props = ds["fields"]["properties"]
        self.assertEqual(set(props), {"tool", "ok", "result", "error"})
        for name, spec in props.items():
            for key in ("title", "description", "type"):
                self.assertIn(key, spec, f"{name}.{key}")
        self.assertIn("overview", ds["views"])
        self.assertEqual(set(ds["views"]["overview"]["transformation"]["fields"]), set(props))

    def test_dataset_schema_accepts_every_tool(self):
        text = json.dumps(load(".actor", "dataset_schema.json"))
        for name in TOOLS | ONE_SHOT_ONLY:
            self.assertIn(f'"{name}"', text)  # otherwise push_data rejects that tool's result in normal runs

    def test_key_value_store_schema_documents_the_output_record(self):
        kv = load(".actor", "key_value_store_schema.json")
        self.assertEqual(kv["actorKeyValueStoreSchemaVersion"], 1)
        self.assertEqual(kv["collections"]["output"]["key"], "OUTPUT")

    def test_input_schema_enum_and_required(self):
        schema = load(".actor", "input_schema.json")
        self.assertEqual(schema["required"], ["tool"])
        self.assertEqual(set(schema["properties"]["tool"]["enum"]), TOOLS | ONE_SHOT_ONLY | {"project_work"} | FRONT_TOOLS)

    def test_openapi_tool_list_matches_what_run_accepts(self):
        spec = load(".actor", "web_server_openapi.json")
        post = spec["paths"]["/run"]["post"]
        enum = post["requestBody"]["content"]["application/json"]["schema"]["properties"]["tool"]["enum"]
        self.assertEqual(set(enum), TOOLS | ONE_SHOT_ONLY | SERVER_ONLY)  # web agents only see this list
        for name in TOOLS | ONE_SHOT_ONLY:
            self.assertIn(name, post["description"])
        self.assertNotIn("Nothing is stored", post["description"])

    def test_openapi_lists_run_with_examples(self):
        spec = load(".actor", "web_server_openapi.json")
        self.assertTrue(spec["openapi"].startswith("3."))
        body = spec["paths"]["/run"]["post"]["requestBody"]["content"]["application/json"]
        self.assertIn("example", json.dumps(body) + json.dumps(spec["paths"]["/run"]["post"]))

    def test_changelog_has_current_version(self):
        text = open(os.path.join(ACTOR, self.actor["changelog"])).read()
        self.assertIn(f"## {self.actor['version']}", text)


class ReadmeTests(unittest.TestCase):
    def setUp(self):
        self.text = open(os.path.join(ACTOR, load(".actor", "actor.json")["readme"])).read()

    def test_store_readme_shape(self):
        self.assertFalse(re.search(r"(?m)^# ", self.text), "no H1: the Store shows the title")
        # Builder README standard (12 Dec 2026): search-phrase first heading, data table, cost and agent sections early.
        for heading in ("What does Citebase", "What data does Citebase return", "Why use Citebase", "Use cases",
                        "How much does it cost", "For AI agents", "How to use Citebase", "20 Citebase tools",
                        "Output example", "Integrations and API", "How Citebase compares", "Tips and limits", "FAQ",
                        "Related Actors", "Support", "Legal"):
            self.assertRegex(self.text, rf"(?mi)^## .*{heading}", heading)
        for banned in ("What is", "do not use", "Evidence and freshness"):
            self.assertNotRegex(self.text, rf"(?mi)^#+ .*{banned}", banned)

    def test_first_quarter_covers_what_when_output_price(self):
        head = self.text[: max(1200, len(self.text) // 4)].lower()
        for word in ("what", "use", "returns", "price"):
            self.assertIn(word, head)

    def test_every_tool_is_documented(self):
        for name in TOOLS | ONE_SHOT_ONLY:
            self.assertIn(f"`{name}`", self.text)

    def test_no_secrets_or_hype(self):
        for bad in ("#1", "best in the world", "api key:", "token:"):
            self.assertNotIn(bad, self.text.lower())


PROVIDER_NAMED = re.compile(r"(?i)dataforseo|scrappa")
ON_PLATFORM = ("apify.com", "mcp.apify.com", "docs.apify.com", "console.apify.com", "api.apify.com")
EXAMPLE_HOSTS = ("example.com", "example.org", "json-schema.org")  # IANA example domains used as sample input, not promotion


def fmt(x):
    s = f"{x:.5f}".rstrip("0")
    whole, _, frac = s.partition(".")
    return f"${whole}.{frac.ljust(2, '0')}"


class ComplianceTests(unittest.TestCase):
    """Apify Store integrity rules: no off-platform links, no third-party Actors, honest pricing wording, brand notices."""

    def setUp(self):
        self.readme = open(os.path.join(ACTOR, "ACTOR_README.md")).read()
        self.prices = load("connector", "prices.json")

    def urls_in(self, text):
        return re.findall(r"https?://[^\s)\"'`\]>\\]+", text)

    def host(self, url):
        return re.sub(r"^https?://", "", url).split("/")[0].split(":")[0].lower()

    def test_no_off_platform_links_in_store_readme(self):
        for url in self.urls_in(self.readme):
            self.assertTrue(self.host(url).endswith(ON_PLATFORM) or self.host(url) in EXAMPLE_HOSTS, url)
        for bad in ("github.com", "marketplace add", "claude plugin", "npm install", "pip install", "paypal", "stripe.com"):
            self.assertNotIn(bad, self.readme.lower())

    def test_no_off_platform_links_in_other_public_metadata(self):
        for name in ("actor.json", "input_schema.json", "dataset_schema.json", "output_schema.json",
                     "key_value_store_schema.json", "web_server_openapi.json"):
            for url in self.urls_in(open(os.path.join(ACTOR, name)).read()):
                self.assertTrue(self.host(url).endswith(ON_PLATFORM) or self.host(url) in EXAMPLE_HOSTS, f"{name}: {url}")

    def test_every_used_actor_is_listed_with_link_and_no_price(self):
        """The Store page links every Actor Citebase prices, and states no amounts (owner decision 2026-11-15)."""
        # Amounts are allowed only where test_prices_doc_sync recomputes them from prices.json (owner, 17 Dec 2026).
        for job, spec in self.prices["jobs"].items():
            slug = spec["actor"].split("/")[1]
            self.assertIn(f"`{job}`", self.readme, f"{job}: listed")
            if PROVIDER_NAMED.search(slug):
                continue  # the Actor's slug carries a provider name, which the Store page never shows
            self.assertIn(f"https://apify.com/khadinakbar/{slug})", self.readme, f"{job}: link to {slug}")
        self.assertNotRegex(self.readme, PROVIDER_NAMED)

    def test_only_own_actors_are_linked(self):
        for slug_owner in re.findall(r"https://apify\.com/([a-z0-9_.-]+)/[a-z0-9_.-]+\)", self.readme):
            self.assertEqual(slug_owner, "khadinakbar")

    def test_connector_starts_actors_only_in_the_managed_schedule_path(self):
        for name in os.listdir(os.path.join(ROOT, "connector")):
            if name.endswith(".py"):
                code = open(os.path.join(ROOT, "connector", name)).read()
                for banned in ("Actor.call", ".call_actor(", "metamorph", "Actor.start"):
                    self.assertNotIn(banned, code, f"{name}: {banned}")
                if name != "storage.py":
                    self.assertNotIn("ApifyClient", code, name)
                if name not in ("scheduled_import.py", "scheduled_tracking.py"):
                    self.assertNotRegex(code, r"\.actor\([^\n]*\)\.start\(", name)
        from scheduled_import import CHILD_ACTOR_IDS
        from scheduled_tracking import ACTOR_IDS

        self.assertTrue(all(name.startswith("khadinakbar/") for name in CHILD_ACTOR_IDS))
        self.assertTrue(all(name.startswith("khadinakbar/") for name in ACTOR_IDS))

    def test_pricing_wording_names_the_payer(self):
        low = self.readme.lower()
        self.assertIn("platform usage", low)
        self.assertRegex(low, r"paid by the (apify )?account that (starts|runs)")
        self.assertIn("no start fee", low)
        self.assertNotRegex(low, r"unlimited|free forever|margin|commission")

    def test_brand_notices_match_store_compliance_record(self):
        rec = load(".actor", "STORE_COMPLIANCE.json")
        self.assertEqual(rec["schemaVersion"], 1)
        if rec["publicContentReviewed"]:  # only a named human with a date may mark it reviewed
            self.assertTrue(rec["reviewer"] and rec["reviewedAt"], "reviewed needs a named reviewer and a date")
        self.assertGreaterEqual(len(rec["brands"]), 6)
        for brand in rec["brands"]:
            self.assertIn(brand["disclosure"], self.readme, brand["name"])
            self.assertIn("not affiliated with", brand["disclosure"])

    def test_no_secrets_in_any_input_name(self):
        schema = load(".actor", "input_schema.json")
        for key in schema["properties"]:
            self.assertNotRegex(key, r"(?i)token|password|secret|key|cookie")

    def test_run_outcomes_are_honest(self):
        text = open(os.path.join(ROOT, "connector", "main.py")).read()
        self.assertIn("Actor.fail", text)  # bad input ends FAILED, never a fake success
        self.assertNotIn("Actor.exit(", text)


SETUP_URL = ("https://mcp.apify.com/?actors=khadinakbar/citebase"
             "&tools=fetch-actor-details,call-actor,get-actor-run,get-dataset-items,get-key-value-store-record,abort-actor-run")
SETUP_DOCS = (("README.md",), (".actor", "ACTOR_README.md"))


def doc(parts):
    with open(os.path.join(ROOT, *parts), encoding="utf-8") as fh:
        return fh.read()


class SetupAddressTests(unittest.TestCase):
    """One setup address everywhere: it installs Citebase and the tools that run the paid data jobs the user approves."""

    def test_every_setup_address_is_the_full_one(self):
        # The Apify Store page may link only to Apify, so it keeps the direct address. Both reach the same tools.
        for parts, address in ((SETUP_DOCS[0], "https://citebase.dev/mcp"), (SETUP_DOCS[1], SETUP_URL)):
            found = re.findall(r"https://(?:mcp\.apify\.com|citebase\.dev/mcp)[^\s)\"'`\]>\\]*", doc(parts))
            self.assertGreaterEqual(len(found), 3, f"{parts[-1]}: copy block, Claude Code command and JSON block")
            for url in found:
                self.assertEqual(url, address, f"{parts[-1]}: {url}")
        relay = doc(("site", "api", "mcp.js")).replace("'\n  + '", "")
        self.assertIn(f"'{SETUP_URL}'", relay, "citebase.dev/mcp must lead to the same tools")

    def test_setup_address_adds_the_run_tools_and_sets_one_citebase_connector(self):
        self.assertIn("actors=khadinakbar/citebase", SETUP_URL)
        self.assertEqual(SETUP_URL.count("actors="), 1)
        for tool in ("fetch-actor-details", "call-actor", "get-actor-run", "get-dataset-items",
                     "get-key-value-store-record", "abort-actor-run"):
            self.assertIn(tool, SETUP_URL)

    def test_docs_explain_the_extra_tools_and_give_the_one_line_fallback(self):
        for parts in SETUP_DOCS:
            low = " ".join(doc(parts).lower().split())
            self.assertIn("run the paid data jobs you approve", low, parts[-1])
            self.assertIn("if your assistant cannot run data jobs, add the connector again using the setup address",
                          low, parts[-1])

    def test_check_that_it_works_is_a_plain_results_first_sentence(self):
        for parts in SETUP_DOCS:
            text = doc(parts)
            self.assertNotIn("start playbook", text.lower(), parts[-1])
            self.assertNotRegex(text, r"list 11 Citebase tools", parts[-1])
            self.assertRegex(text.lower(), r"paste your website address[^.]*quick health check", parts[-1])

    def test_docs_tell_a_newcomer_to_make_an_apify_account(self):
        for parts in SETUP_DOCS:
            self.assertRegex(doc(parts), r"(?i)create an apify account at apify\.com", parts[-1])

    def test_troubleshooting_points_at_the_setup_address(self):
        table = doc((".actor", "ACTOR_README.md")).split("| Symptom |")[1].split("\n\n", 1)[0]
        self.assertNotIn("mcp.apify.com` link", table)
        self.assertIn("setup address", table)


class StoreWordingTests(unittest.TestCase):
    """The Apify page never says free or open source; it says what Citebase charges (nothing) instead."""

    def test_no_free_or_open_source_wording_in_actor_files(self):
        for name in os.listdir(ACTOR):
            if name.endswith((".md", ".json")):
                text = doc((".actor", name))
                self.assertNotRegex(text, r"(?i)\bfree\b", name)
                self.assertNotRegex(text, r"(?i)open[- ]source", name)

    def test_changelog_names_the_packs_and_new_jobs_of_this_version(self):
        text = doc((".actor", "CHANGELOG.md"))
        # packs added since 0.4 are listed under Unreleased, above the 0.4 section
        section = (text.split("## 0.4")[0] + text.split("## 0.4")[1].split("\n## ", 1)[0]).lower()
        self.assertRegex(section, r"packs?")
        for pack in load("connector", "prices.json")["packs"]:
            self.assertIn(pack, section, f"pack {pack} missing from the 0.4 changelog")
        self.assertRegex(section, r"\b\d+ (new )?(priced )?jobs?")


@unittest.skipUnless(HAVE_MCP, "mcp is not installed")
class ServedSchemaTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        from server import build_server
        self.tools = {t.name: t for t in await build_server().list_tools()}

    def dump(self, tool):
        return tool.model_dump(by_alias=True, exclude_none=True)

    async def test_exactly_the_published_tools(self):
        self.assertEqual(set(self.tools), TOOLS | SERVER_ONLY)
        # 14 core tools + what_next + 5 stage tools. The stage tools split project_work's long operation list so
        # assistants find the right operation; raise this only with the same kind of reason.
        self.assertLessEqual(len(self.tools), 20)

    async def test_descriptions_follow_the_five_part_formula(self):
        for name, tool in self.tools.items():
            d = tool.description
            self.assertTrue(250 <= len(d) <= 520, f"{name}: {len(d)} chars")
            self.assertRegex(d, r"\bUse\b", name)  # when to use
            self.assertRegex(d, r"\bNot\b", name)  # negative scope
            self.assertRegex(d, r"\bReturns\b", name)  # return shape
            self.assertTrue(d.rstrip().endswith(("No Citebase fee.", "No Citebase fee; takes up to a minute.")), f"{name}: price signal")
            self.assertNotRegex(d, r"(?i)this (tool|actor) allows|best in|#1", name)

    async def test_every_input_property_is_described_with_an_example_or_bound(self):
        for name, tool in self.tools.items():
            props = self.dump(tool)["inputSchema"].get("properties", {})
            for key, spec in props.items():
                text = spec.get("description", "")
                self.assertGreaterEqual(len(text), 40, f"{name}.{key} needs a real description")
                self.assertTrue(re.search(r"(?i)for example|e\.g\.|defaults? to|between", text), f"{name}.{key}: no example/default")
                self.assertLess(len(text), 520, f"{name}.{key} too long")

    async def test_front_stays_small_and_simple(self):
        # Data sources stay behind quote_cost. The account lookup is a separate signed-in read.
        # 13 before the start tool and the 5 stage tools (which only regroup project_work's operations).
        self.assertLessEqual(len(set(self.tools) - {"get_account_usage"}), 19)
        self.assertEqual(self.dump(self.tools["get_account_usage"])["inputSchema"].get("properties", {}), {})
        quote = self.dump(self.tools["quote_cost"])["inputSchema"]
        self.assertEqual(quote.get("required", []), [])  # a beginner can say "starter" and nothing else
        self.assertIn("starter", json.dumps(quote))

    async def test_required_inputs_are_few(self):
        for name, tool in self.tools.items():
            required = self.dump(tool)["inputSchema"].get("required", [])
            self.assertLessEqual(len(required), 3, name)

    async def test_every_tool_has_a_typed_output_schema(self):
        for name, tool in self.tools.items():
            out = self.dump(tool).get("outputSchema")
            self.assertIsNotNone(out, f"{name} has no outputSchema")
            self.assertGreaterEqual(len(out.get("properties", {})), 2, name)
            for key, spec in out["properties"].items():
                self.assertTrue(spec.get("description"), f"{name}.{key} output field has no description")

    async def test_the_arguments_help_in_the_actor_files_names_every_served_argument(self):
        """The two tools whose arguments grew in 0.4 are documented with every argument the server takes ('?' = optional)."""
        texts = {"input_schema.json": load(".actor", "input_schema.json")["properties"]["arguments"]["description"],
                 "web_server_openapi.json": load(".actor", "web_server_openapi.json")["paths"]["/run"]["post"]["description"]}
        for tool in ("import_ai_results", "schedule_checks"):
            served = set(self.dump(self.tools[tool])["inputSchema"]["properties"])
            for name, text in texts.items():
                found = re.search(rf"\b{tool} \{{([^}}]*)\}}", text)
                self.assertIsNotNone(found, f"{name}: {tool} arguments are not listed")
                listed = {a.strip().rstrip("?") for a in found.group(1).split(",")}
                self.assertEqual(listed, served, f"{name}: {tool}")
                required = set(self.dump(self.tools[tool])["inputSchema"].get("required", []))
                self.assertEqual({a.strip() for a in found.group(1).split(",") if not a.strip().endswith("?")}, required,
                                 f"{name}: {tool} optional marks")

    async def test_job_names_are_a_closed_list(self):
        schema = json.dumps(self.dump(self.tools["quote_cost"])["inputSchema"])
        for job in ("serp_page", "ai_brand_check", "keyword_ideas"):
            self.assertIn(job, schema)

    async def test_annotations_and_titles(self):
        for name, tool in self.tools.items():
            d = self.dump(tool)
            self.assertEqual(d["annotations"]["readOnlyHint"], name in READ_TOOLS | {"get_account_usage", "what_next"}, name)
            if name in WRITE_TOOLS:
                self.assertIn("destructiveHint", d["annotations"], name)
            self.assertIn("openWorldHint", d["annotations"], name)
            self.assertTrue(d.get("title"), name)

    async def test_no_tool_accepts_secrets(self):
        for name, tool in self.tools.items():
            props = " ".join(self.dump(tool)["inputSchema"].get("properties", {}))
            self.assertNotRegex(props, r"(?i)token|password|secret|api_?key", name)


if __name__ == "__main__":
    unittest.main()
