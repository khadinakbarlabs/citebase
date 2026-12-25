# AGENTS.md

Guide for AI agents. Two parts: using the tools for a user, and changing this repository.

## Using the tools for a user

1. **Call `what_next` first** in every chat, and again after each finished step. It has no Citebase fee. It lists the user's saved
   projects and returns `next_action`: the one best next step, with the exact tool, its arguments, and whether it is
   paid. With no saved project it suggests a first site check.
2. **Saved-project work** goes through five stage tools, each `{project, operation, data?}`:
   `project_setup`, `project_research`, `project_tracking`, `project_content`, `project_outreach`.
   `project_work` still accepts every operation if you prefer one tool.
3. **Before any paid run**, call `quote_cost` and show its `cost_line` word for word
   ("This will cost up to $<total> on your Apify account. OK?"). Run only after a clear yes, and set the run's
   spending cap from `run_caps`. Never quote prices from memory.
4. **Never send, post or publish** on the user's behalf without their yes. Outreach tools draft and check only;
   the daily send cap defaults to 25 recipients.
5. **Playbooks**: `get_playbook {"name": "start"}` explains the guided first run. Every playbook lives in
   [`skills/`](skills/) (one folder per job, each with a `SKILL.md`). Plain-language rules are in
   [`references/plain-language.md`](references/plain-language.md), the tool list in
   [`references/tools-and-apis.md`](references/tools-and-apis.md).

## Changing this repository

- MCP server: [`connector/`](connector/) (Python 3.11+). Start tool and stage tools: `connector/agent_front.py`.
  Each new `project_work` operation must be added to one stage in `agent_front.STAGES` (a test checks this).
- Tests: `python -m unittest discover tests`, `node --test tests/*.test.cjs tests/api/*.test.cjs tests/browser/*.test.cjs` and
  every `python tests/browser/<name>_journey.py` named in `.github/workflows/ci.yml` (needs Chrome and `tests/browser/requirements.txt`).
- Release: `python .github/ready_to_release.py <commit> <new folder>` makes the folder to push from, only when every check of that commit passed.
- Version: `.claude-plugin/plugin.json` is the source of truth. Bump it, then the other manifests, `connector/server.py`
  `VERSION`, the OpenAPI `info.version`, the README update steps, and add a top entry to `.actor/CHANGELOG.md`.
  `tests/test_version_consistency.py` fails if any drift. `.actor/actor.json` keeps MAJOR.MINOR only.
- Tool descriptions have length and wording rules enforced by `tests/test_connector_contract.py`.
- No dashboard changes from the connector side: `site/` is a separate Vercel app.
