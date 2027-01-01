"""Signed-in operations shared by the dashboard, HTTP clients and AI assistants."""
from difflib import get_close_matches
from importlib import import_module
from typing import Any, Literal, get_args

from pydantic import BaseModel, Field

import correct_shapes
import storage
import tools
import work_auth
import work_review

Operation = Literal[
    "project_focus", "business_get", "business_save",
    "onboarding_get", "onboarding_suggest", "onboarding_save", "questions_update", "seo_plan", "research_get", "research_plan", "research_import",
    "citation_contact", "citation_prospect_save", "outreach_prepare", "outreach_claim", "outreach_finish", "outreach_status",
    "outreach_release", "outreach_undo", "contact_confirm", "reply_decide",
    "sources_list", "outreach_queue", "waiting_counts", "outreach_settings", "link_check", "dnc_save", "plays_plan", "plays_import",
    "people_plan", "people_list", "people_message",
    "brief_get", "brief_save", "page_inspect", "actions_list", "action_save", "action_recheck",
    "opportunities_list", "changes_list", "runs_list", "offers_list", "offer_dismiss", "offer_measure_record",
    "schedule_preview", "schedule_apply", "schedule_list", "schedule_pause", "schedule_resume",
    "prospects_list", "prospect_save", "draft_save", "draft_approve", "digest_get", "digest_save", "digest_handoff",
    "alerts_list", "assistant_tasks", "drop_diagnosis", "speed_plan", "speed_import", "speed_get",
    "replies_to_check", "replies_import",
    "indexnow_status", "indexnow_setup", "indexnow_verify", "indexnow_submit",
    "content_drafts_list", "content_draft_save", "doc_draft_get", "doc_link_save", "doc_import_save", "doc_put_back",
    "outlook_replies_save",
    "check_job_get", "check_job_save", "check_job_clear",
    "project_rename", "project_delete", "names_preview",
    "share_get", "share_stop", "project_export", "project_restore", "review_done",
]
MODULES = {
    "work_onboarding": {"onboarding_get", "onboarding_suggest", "onboarding_save", "questions_update"},
    "work_business": {"business_get", "business_save"},
    "work_plan": {"seo_plan"},
    "work_research": {"research_get", "research_plan", "research_import"},
    "work_contact_steps": {"contact_confirm", "outreach_undo", "reply_decide"},
    "work_citation_outreach": {"citation_contact", "citation_prospect_save", "outreach_prepare", "outreach_claim",
                               "outreach_finish", "outreach_status", "outreach_release"},
    "work_offpage": {"sources_list", "outreach_queue", "outreach_settings", "link_check", "dnc_save"},
    "work_waiting": {"waiting_counts"},
    "work_plays": {"plays_plan", "plays_import"},
    "work_people": {"people_plan", "people_list", "people_message"},
    "work_focus": {"project_focus"},
    "work_actions": {"brief_get", "brief_save", "page_inspect", "actions_list", "action_save", "action_recheck"},
    "work_insights": {"opportunities_list", "changes_list", "runs_list", "offers_list", "offer_dismiss", "offer_measure_record"},
    "work_schedules": {"schedule_preview", "schedule_apply", "schedule_list", "schedule_pause", "schedule_resume"},
    "work_outreach": {"prospects_list", "prospect_save", "draft_save", "draft_approve", "digest_get", "digest_save", "digest_handoff"},
    "work_alerts": {"alerts_list", "assistant_tasks", "drop_diagnosis"},
    "work_speed": {"speed_plan", "speed_import", "speed_get"},
    "work_replies": {"replies_to_check", "replies_import"},
    "work_indexnow": {"indexnow_status", "indexnow_setup", "indexnow_verify", "indexnow_submit"},
    "work_docs": {"content_drafts_list", "content_draft_save", "doc_draft_get", "doc_link_save", "doc_import_save",
                  "doc_put_back"},
    "work_outlook_replies": {"outlook_replies_save"},
    "work_check_jobs": {"check_job_get", "check_job_save", "check_job_clear"},
    "work_project": {"project_rename", "project_delete", "names_preview"},
    "work_sharing": {"share_get", "share_stop"},
    "work_export": {"project_export"},
    "work_restore": {"project_restore"},
    "work_review": {"review_done"},
}


class WorkResult(BaseModel):
    project: str = Field(description="The selected project in the signed-in account.")
    operation: Operation = Field(description="The operation requested for this project.")
    result: dict[str, Any] = Field(description="The current record, result list or confirmation receipt for this operation.")


# Named GETs are always read-only. The POST/MCP lists for actions, digests and schedules also support
# legacy to-do migration, enabled weekly archives and expiry of a previously approved schedule.
READ_ONLY = {"onboarding_get", "research_get", "research_plan", "citation_contact", "outreach_prepare", "outreach_status",
             "project_focus", "business_get", "seo_plan", "brief_get", "page_inspect", "opportunities_list", "changes_list", "runs_list",
             "prospects_list", "offers_list", "digest_handoff", "sources_list", "outreach_queue", "waiting_counts", "plays_plan",
             "people_plan", "people_list",
             "alerts_list", "assistant_tasks", "drop_diagnosis", "speed_plan", "speed_get", "replies_to_check", "indexnow_status",
             "content_drafts_list", "doc_draft_get", "check_job_get", "names_preview", "share_get", "project_export"}


async def execute(project, operation, data=None, *, read_only=False):
    client = await work_auth.require_caller()
    if not isinstance(operation, str) or operation not in get_args(Operation):
        names = get_args(Operation)
        close = get_close_matches(operation, names, n=1) if isinstance(operation, str) else []
        hint = f" Did you mean '{close[0]}'?" if close else ""
        raise ValueError(f"Set 'operation' to one of: {', '.join(names)}.{hint}")
    if not isinstance(project, str) or storage.clean_slug(project) != project:
        raise ValueError("Select the exact saved project name, for example 'acme-site'.")
    if data is None:
        data = {}
    if not isinstance(data, dict):
        raise ValueError("Send the fields for the selected operation as a JSON object.")
    tools.reject_non_finite(data)
    reads_saved_proposal = operation == "schedule_preview" and set(data) == {"plan_id"}
    for module, names in MODULES.items():
        if operation in names:
            from work_storage import for_caller
            async with for_caller(client, read_only=read_only or reads_saved_proposal or operation in READ_ONLY):
                try:
                    result = await import_module(module).execute(project, operation, data)
                except (*correct_shapes.FAULTS, ValueError) as err:
                    # A fault with nothing wrong in the fields is ours: it stays one, so nobody reads it as "nothing was saved".
                    if not correct_shapes.is_fault(err) or not correct_shapes.sender_can_fix(operation, data, err):
                        raise
                    raise ValueError(correct_shapes.explain(operation, data, err)) from err
                if operation in work_review.SETUP_CHANGES:  # an assistant changed what the project is about
                    await work_review.mark(project)
            return {"project": project, "operation": operation, "result": result}
    raise ValueError("Unknown project work operation.")
