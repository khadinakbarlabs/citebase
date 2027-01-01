"""Apify entry point: runs the Citebase MCP server in Standby mode."""
from __future__ import annotations

import asyncio
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import uvicorn  # noqa: E402
from apify import Actor  # noqa: E402

import big_work  # noqa: E402
import runner  # noqa: E402
import storage  # noqa: E402
import managed_project  # noqa: E402
import who  # noqa: E402
from server import build_app, setup_logging  # noqa: E402


PRIVATE_STORAGE_REQUIRED = (
    "Use the signed-in Citebase dashboard or MCP server for imported answers, private reviews and report links. "
    "Apify one-shot runs can expose inputs and outputs to anyone with a storage ID."
)
PRIVATE_REQUEST_REQUIRED = (
    "Send this again with call-actor: put the tool's arguments in the encrypted private_request field and leave "
    "arguments empty, then read the record the run names. Or use the signed-in Citebase dashboard. Plain run "
    "inputs and outputs can be seen with a storage ID."
)
IMPORT_REQUEST_REQUIRED = (
    "Send again with call-actor: arguments in private_request, the finished runs' dataset ids in "
    "source_dataset_ids, then read the record the run names. Or use the signed-in dashboard."
)
PROJECT_REQUEST_FAILED = (
    "Citebase could not finish this project request. Send it again with its arguments in private_request to get "
    "the exact reason privately, or check the signed-in dashboard for its history and Activity."
)


def uses_private_run_data(tool: str, args: dict) -> bool:
    if tool in runner.SERVER_ONLY:
        return True
    if tool == "get_history":
        return args.get("answer_review") is not None
    if tool in ("make_report", "import_ai_results"):
        return True  # signed links and imported review excerpts convey access to private data
    if tool == "save_results":
        runs = args.get("runs")
        return bool(args.get("fact_checks")) or (
            isinstance(runs, list) and any(isinstance(row, dict) and row.get("answer_text") for row in runs)
        )
    return False


def only_fields(source, fields):
    return {k: source[k] for k in fields if k in source}


def public_schedule_input(value):
    if isinstance(value, list):
        return [public_schedule_input(item) for item in value]
    if isinstance(value, dict):
        grants = {"project_store_id", "schedule_lock_id", "schedule_ledger_id", "schedule_plan_id",
                  "private_store_id", "revisions_queue_id", "queue_grants", "private_result"}
        return {key: public_schedule_input(item) for key, item in value.items() if key not in grants}
    return value


def protect_run_summary(result: dict, tool: str = "scheduled_check") -> dict:
    """Normal Actor runs may share default storage. Build their output from public fields only."""
    if tool == "schedule_checks":
        return public_schedule_input(result)
    if tool == "get_history":
        protected = only_fields(result, ("project", "panel_prompts"))
        if "projects" in result:
            fields = ("project", "site", "brand", "rounds", "last_round_saved", "last_site_check", "health_score",
                      "open_todos", "updated", "due")
            protected["projects"] = [only_fields(p, fields) for p in result["projects"]] if result["projects"] is not None else None
        if "audits" in result:
            protected["audits"] = [only_fields(a, ("date", "health_score", "score_version")) for a in result["audits"]]
        if "snapshots" in result:
            fields = ("saved_on", "prompts", "recommendation_share", "rs_low", "rs_high", "reputation_share",
                      "judged", "unjudged", "read_in_full")
            moved = ("before", "now", "change", "questions", "clear", "saved_part_only")
            protected["snapshots"] = [{**only_fields(s, fields), "since_last": only_fields(s["since_last"], moved)
                                       if isinstance(s.get("since_last"), dict) else None} for s in result["snapshots"]]
        if "markdown" in result:
            protected["markdown"] = "Open the signed-in project for its full history, questions and evidence."
        if "next" in result:
            protected["next"] = "Read the full history through the signed-in dashboard or encrypted private_request."
    else:
        protected = only_fields(result, ("project", "site", "health_score", "trend", "top_problems"))
        if "report_url" in result:
            protected["report_url"] = None
    alert_fields = ("lost_questions", "compared_questions", "compared_answers_per_round")
    if "scheduled_alert" in result:
        alert = result["scheduled_alert"]
        protected["scheduled_alert"] = only_fields(alert, alert_fields) if isinstance(alert, dict) else None
    if isinstance(result.get("ai_import"), dict):
        imported = result["ai_import"]
        safe = only_fields(imported, ("status", "saved_answers"))
        if isinstance(imported.get("alert"), dict):
            safe["alert"] = only_fields(imported["alert"], alert_fields)
        protected["ai_import"] = safe
    if isinstance(result.get("tracking"), dict):
        tracked = result["tracking"]
        safe = {"status": tracked.get("status")}
        if isinstance(tracked.get("ranks"), dict):
            alert = tracked["ranks"].get("alert") or {}
            safe["ranks"] = {**only_fields(tracked["ranks"], ("keywords", "top_3", "top_10", "not_found")),
                             "drops": len(alert.get("drops") or []), "gains": len(alert.get("gains") or [])}
        if isinstance(tracked.get("backlinks"), dict):
            alert = tracked["backlinks"].get("alert") or {}
            safe["backlinks"] = {**only_fields(tracked["backlinks"], ("referring_domains", "tracked_sites")),
                                 "lost": len(alert.get("lost") or []), "new": len(alert.get("new") or [])}
        if isinstance(tracked.get("rivals"), dict):  # status and count only: rival names stay in the private store
            safe["rivals"] = only_fields(tracked["rivals"], ("status", "rivals"))
        protected["tracking"] = safe
    return protected


def acting_as(tool: str, data: dict) -> dict:
    """Who a run works for. The dashboard never starts one: it talks to the server that is always on."""
    return who.on_actor_run(tool, data)


async def run_once() -> None:
    """Normal run: execute one Citebase tool and return its result (this is what mcp.apify.com calls)."""
    data = await Actor.get_input() or {}
    tool = str(data.get("tool") or "get_playbook")
    with who.acting(acting_as(tool, data)):
        await run_as_said(tool, data)


async def run_as_said(tool: str, data: dict) -> None:
    if tool == "project_work" or "private_request" in data:
        await managed_project.run_once(Actor, data)
        return
    args = data.get("arguments") if isinstance(data.get("arguments"), dict) else {}
    try:
        at_home = bool(os.environ.get("APIFY_IS_AT_HOME"))
        if at_home and uses_private_run_data(tool, args):
            raise ValueError(IMPORT_REQUEST_REQUIRED if tool == "import_ai_results" else
                             PRIVATE_REQUEST_REQUIRED if tool in managed_project.PRIVATE_TOOLS else PRIVATE_STORAGE_REQUIRED)
        await Actor.set_status_message(f"{tool}: working" if tool in runner.TOOL_NAMES else "Citebase is working")
        with (storage.project_store_grant(data.get("project_store_id")), storage.run_grants(data),
              runner.work_schedules.queue_grants(data)):
            result = await runner.run_tool(tool, args)
        if tool == "scheduled_check":
            if (result.get("health_score") is None and not (result.get("ai_import") or {}).get("saved_answers")
                    and (result.get("tracking") or {}).get("status") not in ("completed", "partial")):
                raise ValueError("The scheduled check could not save a site score or any AI answers. Review Activity.")
        if at_home and tool in ("scheduled_check", "schedule_checks", "get_history"):
            result = protect_run_summary(result, tool)
    except ValueError as err:  # bad input: say what to fix, and end the run honestly as failed
        message = str(err)
        if (at_home and tool in {"get_history", "schedule_checks", "scheduled_check"}
                and message not in (PRIVATE_STORAGE_REQUIRED, PRIVATE_REQUEST_REQUIRED, IMPORT_REQUEST_REQUIRED,
                                    storage.NEEDS_GRANT, runner.work_schedules.CANNOT_SAVE)):
            message = (PROJECT_REQUEST_FAILED if tool == "get_history" else
                       "Citebase could not finish this project request. Check the signed-in dashboard for its history and Activity.")
        await Actor.push_data({"tool": tool, "ok": False, "result": None, "error": message})
        await Actor.fail(status_message=message[:200])
        return
    except Exception as err:  # a fault in Citebase itself: say so plainly, keep the class for the run log
        Actor.log.error(f"{tool} failed unexpectedly: {type(err).__name__}")
        message = "Citebase could not finish this request. Check Activity for completed work and any platform or data charges before retrying."
        await Actor.push_data({"tool": tool, "ok": False, "result": None, "error": message})
        await Actor.fail(status_message=message)
        return
    await Actor.push_data({"tool": tool, "ok": True, "result": result, "error": None})
    await Actor.set_value("OUTPUT", result)
    await Actor.set_status_message(f"{tool}: done")


async def main() -> None:
    setup_logging()  # one safe line per call (tool, size, outcome, time); never the content
    async with Actor:
        if os.environ.get("APIFY_META_ORIGIN") != "STANDBY":
            await run_once()
            return
        port = int(os.environ.get("ACTOR_STANDBY_PORT") or os.environ.get("ACTOR_WEB_SERVER_PORT") or 8080)
        Actor.log.info(f"Citebase MCP server listening on port {port}")
        app = build_app()
        big_work.ready_to_share()
        server = uvicorn.Server(uvicorn.Config(app, host="0.0.0.0", port=port, log_level="info", access_log=False,
                                               timeout_graceful_shutdown=25))
        await server.serve()


if __name__ == "__main__":
    asyncio.run(main())
