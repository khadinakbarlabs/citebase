"""Offline browser journeys for the built landing page and signed-in dashboard.

From the repo root, install the connector dependencies and Playwright, then run
python tests/browser/project_work_journey.py. By default it launches the installed
Chrome channel. Set CITEBASE_BROWSER_CHANNEL=chromium to use Playwright Chromium.
The real /run endpoint and project storage run on the practice Apify account in tests/apify_account.py.
Public page fetches, Apify identity, AI check starts and the scheduler are local fixtures.
"""

import json
import logging
import os
import re
import sys
import tempfile
import threading
from contextlib import ExitStack
from datetime import date, timedelta
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from types import SimpleNamespace as NS
from unittest.mock import AsyncMock
from urllib.parse import parse_qs, quote, urlsplit

from playwright.sync_api import expect, sync_playwright
from starlette.testclient import TestClient

from public_ui_journey import check_public_journey, fits_viewport, press_ai_check
from demo_setup_journey import check_demo_queue, check_demo_setup, check_share_report, check_signin
from portfolio_journey import check_portfolio
from full_view_journey import check_full_view
from connections_journey import check_connections
from manage_project_journey import check_manage_project, check_rivals_keywords
from file_upload_journey import check_files
from saved_check_journey import check_saved_check, check_stopped_check
from setup_journey import asks_ai_price, audit_website, check_setup, section, setup_window
from setup_trouble_journey import check_setup_trouble
from project_cards_journey import check_follow_up_retry, check_project_cards, check_replies_retry
from walk_browser import open_browser, unanswered

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT / "connector"), str(ROOT / "scripts"), str(ROOT / "tests")]
from apify_account import ACTOR_ID, OWNER, Account
import build_site
import server as connector_server
import work_schedules
import work_actions
import work_insights

engine = None  # the running engine, for a walk that calls the service itself


def in_engine(work):
    """Run the service's own call beside the page's requests, in the engine, so that both keep to the same locks."""
    async def finish():
        return await work
    return engine.portal.call(finish)


def saved_project(call, slug, name, questions=(), engines=("chatgpt",), topics=()):
    brand = {"name": name, "domain": "example.com", "site": "https://example.com"}
    args = {"project": slug, "brand": brand}
    if questions:
        args["panel"] = [
            {"prompt_id": f"q{i}", "prompt": question, "type": "consideration"}
            for i, question in enumerate(questions, start=1)
        ]
        if topics:
            for item, topic in zip(args["panel"], topics, strict=True):
                item["topic"] = topic
        args["runs"] = [
            {"snapshot": "baseline", "prompt_id": q["prompt_id"], "platform": engine,
             "recommended": False}
            for q in args["panel"] for engine in engines
        ]
    call("save_results", args)


def check_project_focus(page, base, call, ops):
    project = "travel-clinic"
    saved_project(call, "new-clinic", "Unmeasured Clinic")
    questions = ["Which clinic checks travel vaccines?", "Who offers same-day travel advice?"]
    saved_project(call, project, "Travel Clinic", questions, topics=("Vaccines", "Travel advice"))

    def work(op, **data):
        return call("project_work", {"project": project, "operation": op, "data": data})["result"]

    urgent = work("action_save", title="Update the clinic directory", due_date="2000-01-01",
                  owner="Clara")["action"]
    other = work("action_save", title="Check opening hours", owner="Tariq")["action"]
    findings = work("opportunities_list")["opportunities"]
    target = next(item for item in findings if item["question"] == questions[1])
    # One list of work: the next step on top, then the to-dos, then the ideas from the checks.
    step = page.get_by_role("region", name="Your next step")
    mine = page.locator("article[data-record-id]")
    ideas = page.locator("article[data-idea]")
    numbers = page.get_by_role("group", name="Your work in numbers")
    show = page.get_by_role("combobox", name="Show", exact=True)
    selected = page.locator("article[data-selected-record]")
    root = f"#/p/{project}"

    def focus_requests(slug):
        return [
            req["arguments"]["data"] for req in ops if req["tool"] == "project_work"
            and req["arguments"]["project"] == slug and req["arguments"]["operation"] == "project_focus"
        ]

    # To-dos live in Home › To-do and findings in AI answers › Findings.
    pages = {"todo": "home/todo", "evidence": "answers/evidence"}

    def record_link(section, record):
        return f"{root}/{pages[section]}?record=" + quote(record["id"], safe="")

    first_op = len(ops)
    # The old Overview address opens Home; the next-steps queue moved to Home › To-do.
    page.goto(base + "/app/#/p/new-clinic/overview")
    expect(page).to_have_url(base + "/app/#/p/new-clinic/home")
    # Before any AI check, Home's first number says when it comes; the old snapshot tiles are gone from Home.
    expect(page.locator('[data-tile="ai"]')).to_contain_text("Shows up after your first AI check")
    expect(page.get_by_role("group", name="Visibility measures")).to_have_count(0)
    # One first-week card in the sidebar: website saved, and the follow-on steps that can be done now: no
    # email or fix is ready to approve, and Google is switched off here.
    setup = page.get_by_role("region", name="Your first week")
    expect(setup).to_contain_text("1 of 6 done")
    # The step it stands at is the one next step of the page: the "Finish setup" card names it and holds the page's one
    # strong button, and it is the first job under "Suggested next".
    finish = page.locator(".home-queue")
    expect(finish).to_contain_text("Next: Pick the questions buyers ask AI")
    expect(finish.locator(".btn:not(.ghost)")).to_have_text(["Continue"])
    expect(finish.get_by_role("link", name="Continue")).to_have_attribute("href", "#/p/new-clinic/settings")
    step = page.get_by_role("region", name="Suggested next").get_by_role("listitem").first
    expect(step.get_by_role("heading", name="Pick the questions buyers ask AI")).to_be_visible()
    expect(step.get_by_role("link", name="Pick questions")).to_have_attribute("href", "#/p/new-clinic/settings")
    page.get_by_role("navigation", name="Home sections").get_by_role("link", name="To-do").click()
    expect(page).to_have_url(base + "/app/#/p/new-clinic/home/todo")
    step = page.get_by_role("region", name="Do this first")
    # Nothing measured and nothing saved: the page says so, makes nothing up and offers no step.
    expect(page.locator(".p-verdict-text")).to_have_text("You have no open to-dos.")
    expect(page.get_by_text("Nothing is open. New ideas come with your next check, or write your own to-do.")).to_be_visible()
    expect(page.get_by_text("No new ideas. They come with your next site check or AI check.")).to_be_visible()
    expect(page.get_by_role("link", name="See all findings")).to_have_attribute("href", "#/p/new-clinic/answers/evidence")
    expect(step).to_have_count(0)

    def unavailable(route):
        payload = route.request.post_data_json or {}
        if payload.get("arguments", {}).get("operation") == "actions_list":
            route.fulfill(json={"ok": False, "error": "Temporary list fixture"})
        else:
            route.fallback()

    page.route(base + "/run", unavailable)
    page.goto(base + "/app/" + root + "/home/todo")
    # A list that could not be read is never called an empty list.
    expect(page.locator(".p-verdict-text")).to_have_text("Your to-dos could not be loaded just now.")
    retry = page.locator("#main").get_by_role("button", name="Try again")
    expect(retry).to_be_visible()
    expect(page.get_by_text("Nothing is open.")).to_have_count(0)
    expect(numbers).to_have_count(0)
    expect(ideas).to_have_count(2)
    page.unroute(base + "/run", unavailable)
    retry.press("Enter")
    expect(page.locator(".p-verdict-text")).to_contain_text("You have 2 open to-dos, 1 is late.")
    expect(numbers).to_have_text(re.compile("Open to-dos2.*Late1.*Ideas2.*Done0"))
    expect(step.get_by_role("heading", name=urgent["title"])).to_be_visible()
    expect(step).to_contain_text("It was due on")
    page.get_by_text("Search and filter", exact=True).click()  # a short list keeps them behind one line
    show.select_option("yes")
    expect(page.get_by_text("No to-do matches your search or filters.")).to_be_visible()
    expect(mine).to_have_count(0)
    show.select_option("all")
    expect(mine).to_have_count(2)
    assert len(focus_requests(project)) == 1, "A filter should not reread the account"
    step.get_by_role("button", name="Open this to-do").press("Enter")
    expect(selected).to_have_count(1)
    expect(selected).to_have_attribute("data-record-id", urgent["id"])
    expect(selected).to_be_focused()
    expect(mine.first).to_have_attribute("data-record-id", urgent["id"])
    expect(selected.get_by_role("heading", name=urgent["title"])).to_be_visible()
    selected.get_by_role("button", name="Review or edit").click()
    expect(page.get_by_label("Action", exact=True)).to_have_value(urgent["title"])
    page.get_by_role("button", name="Cancel", exact=True).click()

    search = page.get_by_role("searchbox", name="Search", exact=True)
    search.fill(other["owner"])
    expect(mine).to_have_count(1)
    expect(mine.get_by_role("heading", name=other["title"])).to_be_visible()
    expect(selected).to_have_count(0)
    show.select_option("done")
    expect(page.get_by_text("No to-do matches your search or filters.")).to_be_visible()
    page.get_by_role("button", name="Clear filters").click()
    expect(search).to_have_value("")
    expect(show).to_have_value("all")
    expect(mine).to_have_count(2)

    # A number opens its own list, and that list has an address of its own.
    numbers.get_by_role("link", name=re.compile("^Late")).press("Enter")
    expect(page).to_have_url(base + "/app/" + root + "/home/todo?show=late")
    expect(mine).to_have_count(1)
    expect(mine).to_have_attribute("data-record-id", urgent["id"])
    page.go_back()
    expect(page).to_have_url(base + "/app/" + root + "/home/todo")
    expect(mine).to_have_count(2)
    assert len(focus_requests(project)) == 1, "Returning to the same fresh list should reuse its result"
    # A lost question is read where its answers are; the finding itself keeps its own address.
    idea = page.locator(f'article[data-idea="{target["id"]}"]')
    expect(idea.get_by_role("heading")).to_have_text(f"Answer “{questions[1]}” on your website")
    expect(idea.get_by_role("link", name="Read the answers")).to_have_attribute(
        "href", root + "/answers?question=" + quote(target["prompt_id"], safe=""))
    evidence_op = len(ops)
    page.goto(base + "/app/" + record_link("evidence", target))
    expect(selected).to_have_count(1)
    expect(selected).to_have_attribute("data-record-id", target["id"])
    expect(selected).to_be_focused()
    expect(mine.first).to_have_attribute("data-record-id", target["id"])
    expect(selected.get_by_role("heading")).to_have_text(target["question"])

    def evidence_reads():
        return [
            req["arguments"]["operation"] for req in ops[evidence_op:] if req["tool"] == "project_work"
            and req["arguments"]["operation"] in {"opportunities_list", "changes_list", "runs_list"}
        ]

    assert evidence_reads() == ["opportunities_list"], "Opening one finding should only load Findings"
    page.reload()
    expect(selected).to_have_attribute("data-record-id", target["id"])
    expect(selected).to_be_focused()
    page.get_by_text("Filters", exact=True).click()
    page.get_by_label("Question", exact=True).fill("no matching buyer question")
    page.get_by_label("Question", exact=True).press("Enter")
    expect(page.get_by_text("No saved findings match these filters.")).to_be_visible()
    page.get_by_role("button", name="Clear filters").click()
    expect(page.get_by_label("Question", exact=True)).to_have_value("")
    expect(page.locator("article[data-record-id]")).to_have_count(2)

    # A view first loads on selection, stays cached on tab changes, and can be bookmarked.
    views = page.get_by_role("group", name="Findings view")
    views.get_by_role("button", name="Changes").press("Enter")
    expect(page).to_have_url(base + "/app/" + root + "/answers/evidence?view=changes")
    expect(page.get_by_role("heading", name=questions[0])).to_be_visible()
    views.get_by_role("button", name="Check history").press("Enter")
    expect(page).to_have_url(base + "/app/" + root + "/answers/evidence?view=runs")
    expect(page.get_by_role("heading", name="Starting point", exact=True)).to_be_visible()
    views.get_by_role("button", name="Changes").press("Enter")
    expect(page.get_by_role("heading", name=questions[0])).to_be_visible()
    assert evidence_reads().count("changes_list") == evidence_reads().count("runs_list") == 1
    evidence_op = len(ops)
    page.reload()
    expect(views.get_by_role("button", name="Changes")).to_have_attribute("aria-pressed", "true")
    expect(page.get_by_role("heading", name=questions[0])).to_be_visible()
    assert evidence_reads() == ["changes_list"]

    for section, noun, expected_count in (("todo", "to-do", 2), ("evidence", "finding", 2)):
        page.goto(base + "/app/" + root + "/" + section + "?record=missing-fixture")
        expect(page.get_by_text(f"This {noun} is no longer in this project.")).to_be_visible()
        expect(selected).to_have_count(0)
        expect(page.locator("article[data-record-id]")).to_have_count(expected_count)
    # A valid record from another project must not select or disclose it.
    page.goto(base + "/app/#/p/new-clinic/todo?record=" + urgent["id"])
    expect(page.get_by_text("This to-do is no longer in this project.")).to_be_visible()
    expect(page.get_by_text(urgent["title"], exact=True)).to_have_count(0)
    page.get_by_label("Switch project", exact=True).select_option(project)
    expect(page).to_have_url(base + "/app/" + root + "/home/todo")
    expect(page.locator("article[data-record-id]").get_by_role("heading", name=urgent["title"])).to_be_visible()
    expect(page.get_by_text("This to-do is no longer in this project.")).to_have_count(0)
    expect(selected).to_have_count(0)

    operations = [
        (req["arguments"]["project"], req["arguments"]["operation"])
        for req in ops[first_op:] if req["tool"] == "project_work"
    ]
    assert {(project, "project_focus"), ("new-clinic", "project_focus"),
            (project, "opportunities_list"), (project, "actions_list")} <= set(operations)
    assert all(req["tool"] in {"get_history", "project_work"} for req in ops[first_op:])
    # Only reads: Home also reads alerts, outreach, prospects and research; the outreach list reads saved drafts.
    assert all(op in {"project_focus", "actions_list", "opportunities_list", "brief_get",
                      "offers_list", "schedule_list", "changes_list", "runs_list", "seo_plan",
                      "alerts_list", "outreach_queue", "prospects_list", "research_get",
                      "content_drafts_list", "check_job_get"} for _, op in operations), \
        sorted({op for _, op in operations})
    assert {row["id"]: row["revision"] for row in work("actions_list")["actions"]} == {
        urgent["id"]: urgent["revision"], other["id"]: other["revision"]
    }

    # An edit shows in the list and in the next step at once.
    nav = page.get_by_role("navigation", name="Project pages")
    todo_tab = page.get_by_role("navigation", name="Home sections").get_by_role("link", name="To-do")
    nav.get_by_role("link", name="Home").press("Enter")
    expect(page).to_have_url(f"{base}/app/{root}/home")
    # The address changes before the page redraws. Wait for the redrawn tabs, or the key press lands on a
    # link from the old page that is about to be replaced.
    expect(todo_tab).to_be_visible()
    expect(todo_tab).not_to_have_attribute("aria-current", "page")
    todo_tab.press("Enter")
    expect(page).to_have_url(f"{base}/app/{root}/home/todo")
    expect(todo_tab).to_have_attribute("aria-current", "page")
    expect(step.get_by_role("heading", name=urgent["title"])).to_be_visible()
    before_edit = len(focus_requests(project))
    page.goto(base + "/app/" + record_link("todo", urgent))
    expect(selected).to_have_attribute("data-record-id", urgent["id"])
    expect(selected).to_be_focused()
    selected.get_by_role("button", name="Review or edit").click()
    updated_title = "Update the directory’s holiday hours"
    page.get_by_label("Action", exact=True).fill(updated_title)
    page.get_by_role("button", name="Save to-do").click()
    expect(selected.get_by_role("heading")).to_have_text(updated_title)
    todo_tab.press("Enter")
    expect(step.get_by_role("heading", name=updated_title)).to_be_visible()
    assert len(focus_requests(project)) == before_edit + 1

    # A busy account: ten rows first, the rest one press away, and the ideas are never crowded out by the to-dos.
    busy = "busy-clinic"
    busy_questions = ["Which practice books weekend visits?", "Which branch has extended evening hours?"]
    saved_project(call, busy, "Clinic Network", busy_questions, topics=("Appointments", "Opening hours"))
    call("save_results", {"project": busy, "todo": [
        {"step": f"Check clinic listing {i}", "status": "open"} for i in range(21)
    ]})
    page.goto(base + f"/app/#/p/{busy}/home/todo")
    expect(numbers).to_have_text(re.compile("Open to-dos21.*Ideas2"))
    expect(step.get_by_role("heading", name=re.compile("^Check clinic listing"))).to_be_visible()
    expect(mine).to_have_count(10)
    page.get_by_role("button", name="Show all 21").press("Enter")
    expect(mine).to_have_count(21)
    expect(ideas).to_have_count(2)
    show.select_option("ideas")
    expect(mine).to_have_count(0)
    expect(ideas).to_have_count(2)
    show.select_option("all")
    assert len(focus_requests(busy)) == 1, "A filter should not reread the account"

    nav.get_by_role("link", name="AI answers").press("Enter")
    page.get_by_role("navigation", name="AI answers sections").get_by_role("link", name="Questions").press("Enter")
    topic = page.get_by_label("Topic", exact=True)
    search_questions = page.get_by_label("Search questions", exact=True)
    topic.select_option(label="Appointments")
    search_questions.fill("weekend")
    # Topic and search filter the results table; the tracked list above it always shows every question.
    results = page.get_by_role("table")
    expect(results.get_by_text(busy_questions[0], exact=True)).to_be_visible()
    expect(results.get_by_text(busy_questions[1], exact=True)).to_have_count(0)
    page.get_by_label("Switch project", exact=True).select_option(project)
    expect(page).to_have_url(base + "/app/" + root + "/answers/questions")
    expect(topic).to_have_value("")
    expect(search_questions).to_have_value("")
    expect(topic.get_by_role("option", name="Appointments")).to_have_count(0)
    expect(topic.get_by_role("option", name="Vaccines")).to_have_count(1)
    for question in questions:
        expect(page.get_by_role("table").get_by_text(question, exact=True)).to_be_visible()


def browser_page(browser, base, errors, *, signed_in, interrupted_requests=()):
    ctx = browser.new_context(viewport={"width": 1366, "height": 900}, service_workers="block")
    if signed_in:
        ctx.add_init_script("sessionStorage.setItem('cb.t','fixture')")

    def network(route):
        req = route.request
        parts = urlsplit(req.url)
        if signed_in and req.method == "POST" and parts.path == "/run" and asks_ai_price(req.post_data_json):
            # What an AI reading costs depends on the account's Apify plan, which no local account has. Journeys that
            # need a price give one themselves (setup_journey.py, setup_trouble_journey.py).
            route.fulfill(json={"ok": False, "error": "Unknown job 'website_ai_reading'."})
        elif req.url.startswith(base + "/") and (
            req.method == "GET" or (signed_in and req.method == "POST" and parts.path == "/run")
        ):
            route.continue_()
        elif signed_in and req.method == "POST" and parts.path == "/api/slack/":
            # Project pages quietly flush queued Slack alerts; Slack is switched off on this test website.
            route.fulfill(json={"configured": False})
        elif (signed_in and req.method == "POST" and parts.path in {"/api/google/", "/api/microsoft/"}
              and (req.post_data_json or {}).get("action") == "status"
              and (req.post_data_json or {}).get("service") in {"gmail", "outlook", "gsc"}):
            # Home asks whether a mail account is connected when an approved email waits, and whether Search
            # Console is when no report answers that; both are switched off here.
            route.fulfill(json={"configured": False})
        elif (signed_in and req.method == "POST" and parts.path in {"/api/wordpress/", "/api/webflow/"}
              and (req.post_data_json or {}).get("action") == "status"):
            # To-do asks whether a publishing connection exists when a to-do has new page wording; both are off here.
            route.fulfill(json={"configured": False})
        elif req.method == "GET" and parts.netloc == "api.apify.com" and parts.path == "/v2/users/me":
            # Every window with a form asks whose words it keeps.
            route.fulfill(json={"data": {"username": "fixture"}})
        elif signed_in and req.method == "GET" and parts.netloc == "api.apify.com" and parts.path in {
            "/v2/users/me", "/v2/users/me/limits", "/v2/actor-runs"
        }:
            data = {
                "/v2/users/me": {"username": "fixture"},
                "/v2/users/me/limits": {"current": {"monthlyUsageUsd": 4}, "limits": {"maxMonthlyUsageUsd": 50}},
                "/v2/actor-runs": {"items": [], "total": 0},
            }[parts.path]
            route.fulfill(json={"data": data})
        else:
            errors.append(f"Unexpected {req.method} {req.url}")
            route.abort()

    ctx.route("**/*", network)
    page = ctx.new_page()
    page.set_default_timeout(6000)
    page.set_default_navigation_timeout(30_000)
    page.on("pageerror", lambda err: None if unanswered(err) else errors.append(f"Page exception on {page.url}: {err}"))
    page.on("response", lambda res: errors.append(f"HTTP {res.status} {res.url}") if res.status >= 400 else None)

    def console(message):
        url = message.location.get("url")
        if message.type == "error" and not (
            url in interrupted_requests and message.text.startswith("Failed to load resource: net::ERR_FAILED")
        ):
            errors.append(f"Browser console error on {url}: {message.text}")

    page.on("console", console)
    return page


# What a check costs is told on the glossary page only: no window or page of the dashboard speaks about it.
MONEY = re.compile(r"\b(charg\w*|costs?|fees?|paid|billing|credits?|spend\w*|budget|allowance|usage)\b|\$|on your Apify account", re.I)


def check_account_billing(browser, base, errors):
    """The Account page without amounts, and an account at its Apify limit: no check starts, in one plain sentence."""
    page = browser_page(browser, base, errors, signed_in=True)
    page.set_viewport_size({"width": 375, "height": 812})
    page.goto(base + "/app/#/account")
    main = page.locator("main")
    expect(main.get_by_text("fixture", exact=True)).to_be_visible()
    expect(main.get_by_role("button", name="Sign out")).to_be_visible()
    expect(main.get_by_role("link", name="Open your Apify account")).to_have_attribute("href", "https://console.apify.com/")
    expect(main.get_by_role("link", name="Glossary", exact=True)).to_have_attribute("href", "../glossary/")
    expect(main).not_to_contain_text(MONEY)
    account_menu = page.locator(".account-trigger")
    account_menu.click()
    expect(page.locator(".account-list").get_by_role("link")).to_have_text(["Account"])
    expect(page.locator(".account-list")).not_to_contain_text(MONEY)
    page.keyboard.press("Escape")
    fits_viewport(page)

    starts = []
    page.route("https://api.apify.com/v2/acts/*/runs?*", lambda route: (starts.append(route.request.url), route.abort()))
    page.route("https://api.apify.com/v2/users/me/limits", lambda route: route.fulfill(json={"data": {
        "current": {"monthlyUsageUsd": 9.999}, "limits": {"maxMonthlyUsageUsd": 10}}}))
    page.goto(base + "/app/#/p/clinic/overview")
    page.reload()
    press_ai_check(page)
    window = page.get_by_role("dialog", name="AI check")
    start = window.get_by_role("button", name="Start the AI check")
    expect(window).to_contain_text(re.compile(r"Up to \d+ answers from \d+ AI tools"))
    # This older project never chose a country, so the check asks for it before it can start.
    expect(start).to_have_count(0)
    fits_viewport(page)
    window.get_by_label("Country").select_option(label="Ireland")
    window.get_by_role("button", name="Save", exact=True).click()
    expect(window).to_contain_text("Asked from")
    about = window.get_by_role("link", name="About this check")
    expect(about).to_have_attribute("href", "../glossary/#checks")
    expect(about).to_have_attribute("target", "_blank")
    expect(window).not_to_contain_text(MONEY)
    # Told before the press, beside what makes the check smaller.
    note = window.locator(".apify-refused")
    expect(note).to_contain_text("Your Apify account has room for a smaller check only.")
    expect(note).not_to_contain_text("Nothing was started.")
    start.click()
    expect(window.get_by_text("Your Apify account has room for a smaller check only.", exact=True)).to_be_visible()
    expect(window.get_by_text("Nothing was started.", exact=True)).to_be_visible()
    expect(window.get_by_role("link", name="Open Apify", exact=True)).to_have_attribute("href", "https://console.apify.com/billing")
    expect(window).not_to_contain_text(MONEY)
    expect(start).to_be_enabled()
    assert not starts, starts
    fits_viewport(page)
    page.context.close()


def check_expired_session(browser, base, account):
    errors = []
    page = browser_page(browser, base, errors, signed_in=True)
    page.clock.install()
    page.goto(base + "/app/#/p/clinic/todo")
    actions = page.get_by_role("region", name="To-do for Clinic")
    # The focus queue on the same page repeats the title, so check the to-do list record.
    expect(actions.locator("article[data-record-id]").get_by_role("heading", name="Appointment page title")).to_be_visible()
    skip = page.get_by_role("link", name="Skip to content")
    expect(skip).to_be_hidden()
    skip.focus()
    expect(skip).to_be_visible()
    expect(skip).to_be_in_viewport()
    skip.press("Enter")
    expect(actions).to_be_focused()
    expect(skip).to_be_hidden()
    expect(page).to_have_url(base + "/app/#/p/clinic/home/todo")

    # Keep a previously authorized schedule read in flight while another operation detects expiry.
    page.clock.fast_forward(31_000)
    api_url = base + "/run"
    held = []

    def history_read(req):
        return (req.url == api_url and req.method == "POST"
                and req.post_data_json == {"tool": "get_history", "arguments": {"project": "clinic"}})

    def hold_history(route):
        if history_read(route.request) and not held:
            reply = route.fetch()
            assert reply.ok and reply.json()["result"]["brand"]["name"] == "Clinic"
            held.append((route, reply))
        else:
            route.fallback()

    page.route(api_url, hold_history)
    page.locator("summary", has_text="Project tools").click()
    with page.expect_request(history_read):
        page.get_by_role("button", name="Schedule", exact=True).click()
    actions.get_by_role("button", name="Review or edit").click()
    editor = page.get_by_role("dialog", name="Review to-do")
    expect(editor.get_by_label("Action", exact=True)).to_have_value("Appointment page title")
    assert len(held) == 1
    account.id = "revoked-fixture"
    with page.expect_response(lambda res: res.url == api_url and res.status == 401) as denied:
        editor.get_by_role("button", name="Read current page").click()
    assert denied.value.request.post_data_json["arguments"]["operation"] == "page_inspect"
    sign_in = page.get_by_role("button", name="Sign in with Apify", exact=True)
    expect(sign_in).to_be_focused()
    expect(page.locator("dialog")).to_have_count(0)
    with page.expect_request_finished(predicate=history_read):
        held[0][0].fulfill(response=held[0][1])
    page.evaluate("() => new Promise(resolve => requestAnimationFrame(resolve))")
    expect(sign_in).to_be_focused()
    expect(page.locator("dialog")).to_have_count(0)
    expect(page.get_by_role("navigation", name="Project pages")).to_have_count(0)
    expect(page.get_by_role("navigation", name="Workspace").get_by_role("link")).to_have_count(0)
    expect(page.get_by_text("Appointment page title", exact=True)).to_have_count(0)
    assert page.evaluate("sessionStorage.getItem('cb.t')") is None
    # Chrome also logs the expected denied request to its console. Require exactly one denied response.
    assert errors.count("HTTP 401 " + api_url) == 1, errors
    assert all(err == "HTTP 401 " + api_url or err.startswith(
        f"Browser console error on {api_url}: Failed to load resource: the server responded with a status of 401"
    ) for err in errors), errors
    page.context.close()


account = None  # the practice Apify account of this run (tests/apify_account.py)


def main():
    global account
    account = Account()
    # Exercise the treatment branch. Assignment stability and holdout behavior have unit coverage.
    work_insights._arm = lambda scope: "offer"
    items = {}

    async def create(**kw):
        it = NS(id="sch0001", **kw)
        items[it.id] = items["owner~" + it.name] = it
        return it

    def schedule(key):
        async def update(**kw):
            for k, v in kw.items():
                setattr(items[key], k, v)
            return items[key]

        async def delete():
            removed = items.pop(key, None)
            if removed is not None:
                items.pop(OWNER + "~" + removed.name, None)

        return NS(get=AsyncMock(side_effect=lambda: items.get(key)), update=update, delete=delete)

    async def iterate():
        for key, item in list(items.items()):
            if key == item.id:
                yield item

    client = NS(schedule=schedule, schedules=lambda: NS(create=create, iterate=iterate))
    work_schedules._account = AsyncMock(return_value=(client, OWNER, ACTOR_ID))
    observed_title = "Appointments"
    work_actions.sa.fetch = lambda url: {
        "status": 200,
        "headers": {"content-type": "text/html"},
        "body": (
            f"<html><head><title>{observed_title}</title></head><body>"
            + ("Public evidence text " * 60)
            + "</body></html>"
        ).encode(),
        "url": url,
    }
    ops = []

    class Handler(SimpleHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def do_POST(self):
            req = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            if self.path == "/run":  # a page that closes lets go of a sign-in check the browser was holding back
                ops.append(req)
            # Like the website's own relay (site/api/actor.js), this one says that the call is the dashboard's. Without
            # it every save of the page would count as an AI assistant's work and ask the person to check it.
            response = api.post(self.path, json=req, headers={"X-Citebase-Client": "dashboard", **{
                k: v for k, v in self.headers.items()
                if k.lower() in {"authorization", "x-apify-authorization", "x-citebase-authorization"}
            }})
            self.send_response(response.status_code)
            self.send_header("Content-type", "application/json")
            self.end_headers()
            self.wfile.write(response.content)

    global engine
    with account.serving("fixture"), TestClient(connector_server.build_app()) as api, tempfile.TemporaryDirectory() as tmp, ExitStack() as cleanup:
        engine = api

        def call(tool, args):
            # What a walk saves beforehand stands for the person's own work in the dashboard. A walk about an AI
            # assistant posts to `engine` itself and gives the assistant's name as "client".
            response = api.post("/run", json={"tool": tool, "arguments": args},
                                headers={"Authorization": "Bearer fixture", "X-Citebase-Client": "dashboard"})
            assert response.is_success, response.text
            return response.json()["result"]

        assert api.post("/run", json={"tool": "get_history", "arguments": {}}).status_code == 401
        saved_project(call, "clinic", "Clinic", ["Best local clinic?"], engines=("chatgpt", "google-aio"))
        # The app now loads many small files at once; a longer listen queue avoids reset connections on macOS.
        server = type("Server", (ThreadingHTTPServer,), {"request_queue_size": 128})(
            ("127.0.0.1", 0), partial(Handler, directory=tmp))
        cleanup.callback(server.server_close)
        base = f"http://127.0.0.1:{server.server_port}"
        build_site.build(base, Path(tmp), api=base, local_static=True)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        cleanup.callback(server.shutdown)
        with sync_playwright() as pw, open_browser(pw) as browser:
            errors = []
            public = browser_page(browser, base, errors, signed_in=False)
            check_public_journey(public, base)
            check_signin(public, base)
            check_demo_setup(public, base)
            check_demo_queue(public, base)
            check_full_view(public, base)
            check_share_report(public, base)
            public.context.close()
            assert not ops and not errors, (ops, errors)
            print("PASS public samples, keyboard switching, mobile project navigation, read-only actions and practice setup with the setup card")
            interrupted_requests = set()
            check_account_billing(browser, base, errors)
            page = browser_page(browser, base, errors, signed_in=True, interrupted_requests=interrupted_requests)
            check_portfolio(page, base, call, ops)
            check_setup(page, base, call, ops, os.environ.get("CITEBASE_SCREENSHOTS"), errors=errors)
            check_setup_trouble(partial(browser_page, browser, base, [], signed_in=True), base, call)
            check_project_focus(page, base, call, ops)
            check_connections(page, base, "clinic", errors)
            assert not errors, errors
            check_manage_project(page, base, call, ops, errors=errors)
            assert not errors, errors
            check_rivals_keywords(page, base, call, ops, errors=errors)
            assert not errors, errors
            print("PASS competitors added, renamed, paused and removed in place and reloaded; keywords managed without "
                  "moving the tracked questions; failed to-do read shows a retry")
            print("PASS tracked questions add, reword, remove, paste and stale reload; brand details saved and reloaded; "
                  "AI tool choice planned and started as planned; sample stays practice only")
            shots = Path(os.environ["CITEBASE_SCREENSHOTS"]) if os.environ.get("CITEBASE_SCREENSHOTS") else None
            check_saved_check(partial(browser_page, browser, base, errors, signed_in=True), base, call, ops, account, shots)
            check_stopped_check(partial(browser_page, browser, base, errors, signed_in=True), base, call, ops, account, shots)
            check_files(partial(browser_page, browser, base, refusals := [], signed_in=True), base, call, "stopped-tiles", refusals, shots)
            assert not errors, errors
            cards_page = browser_page(browser, base, errors, signed_in=True)
            check_project_cards(cards_page, base, call, ops, shots)
            check_follow_up_retry(cards_page, base, shots)
            check_replies_retry(cards_page, base, shots)
            assert not errors, errors
            cards_page.context.close()
            print("PASS rename and delete from a Projects card; a project with no questions starts in the editor; "
                  "follow-ups that cannot be read say so and load on retry")
            print("PASS an AI check whose tab was closed: progress, one import and no second start on another device")
            print("PASS signed-in empty project, exact action/finding links, queue retry, cached filters, "
                  "evidence subviews, project switch and isolation, connections page")

            def go(tab):
                page.goto(base + "/app/#/p/clinic/" + tab)

            def btn(name):
                return page.get_by_role("button", name=name, exact=True).last

            def label(name):
                return page.get_by_label(name, exact=True).last

            def wait(text):
                expect(page.get_by_text(text, exact=True).last).to_be_visible(
                    timeout=6000
                )

            def open_details():
                more = page.locator("details.c6-more")
                expect(more).to_be_visible(timeout=6000)
                if more.get_attribute("open") is None:
                    more.locator("> summary").click()

            def more_options():
                # "Plan a check" keeps the time zone, starting page, page count and limits under one fold.
                fold = page.locator("dialog[open] details.sched-options").last
                if fold.get_attribute("open") is None:
                    fold.locator("> summary").click()

            def planning():
                # Brief, schedules and reminders moved from Overview › Project planning to Settings › Schedules.
                expect(page).to_have_url(base + "/app/#/p/clinic/settings/schedules")
                expect(page.get_by_role("heading", name="Automatic checks", exact=True)).to_be_visible()
                # The full schedule details sit under the check cards; open them so their buttons can be used.
                open_details()
                expect(page.get_by_text("Next check", exact=True).first).to_be_visible()

            page.goto(base + "/app/#/")
            btn("Add a project").click()
            new_project_op = len(ops)
            new_project = setup_window(page)
            new_project.get_by_label("Website address").fill("https://name:password@weblog.example")
            btn("Audit my website").click()
            wait("Use a website address without a username or password.")
            assert not any(req["tool"] in {"save_results", "audit_site"} for req in ops[new_project_op:])
            audit_website(page, "weblog.example")
            # This made-up site says little: the name is corrected, a country and language picked and questions drafted from a topic.
            section(new_project, "Your business")  # open by itself here, as the site names no country
            new_project.get_by_role("button", name="Edit name").click()
            new_project.get_by_role("textbox", name="Name", exact=True).fill("Weblog")
            page.keyboard.press("Enter")
            new_project.get_by_role("combobox", name="Country").select_option(label="Pakistan")
            new_project.get_by_role("combobox", name="Language").select_option(label="English")
            for box in section(new_project, "Buying questions").get_by_role("checkbox").all():
                box.uncheck()
            btn("Draft from a topic").click()
            new_project.get_by_label("What do people search for when they need you?").fill("blog hosting")
            btn("Draft 5 questions").click()
            expect(new_project.get_by_role("checkbox", name="What is the best blog hosting in Pakistan?")).to_be_checked()
            new_project.get_by_role("checkbox", name="Which blog hosting has the best reviews?").uncheck()
            expect(new_project.get_by_text("4 questions and 0 competitors ticked", exact=True)).to_be_visible()
            btn("Save only").click()
            expect(page).to_have_url(base + "/app/#/p/weblog-example/home")
            expect(
                page.get_by_role("heading", name="Weblog", exact=True)
            ).to_be_visible()
            created = call("get_history", {"project": "weblog-example"})
            panels = [req["arguments"]["panel"] for req in ops[new_project_op:]
                      if req["tool"] == "save_results" and req["arguments"].get("panel")]
            assert len(panels) == 1 and len(panels[0]) == 4, panels
            assert panels[0][0] == {"prompt_id": "q1", "prompt": "What is the best blog hosting in Pakistan?",
                                    "type": "consideration", "topic": "blog hosting"}, panels[0][0]
            assert "Which blog hosting has the best reviews?" not in [row["prompt"] for row in panels[0]]
            assert created["brand"]["site"] == "https://weblog.example/"
            assert (created["settings"]["country"], created["settings"]["language"]) == ("pk", "en")
            audit_urls = [req["arguments"].get("url") for req in ops[new_project_op:] if req["tool"] == "audit_site"]
            assert audit_urls == ["https://weblog.example/"] * 2  # the home page at once, the whole site behind it
            go("schedules")
            planning()
            btn("Set project brief").click()
            label("Business goal").fill("Book appointments")
            btn("Save brief").click()
            wait("Book appointments")
            go("evidence")
            btn("Add to your To-do").click()
            label("Action").fill("Fix appointment title")
            label("Affected page URL").fill("https://example.com/appointments")
            btn("Read current page").click()
            btn("Keep observed title").click()
            expect(label("Current page title")).to_have_value("Appointments")
            expect(label("Expected page title")).to_have_value("Appointments")
            label("Expected page title").fill("Book an appointment")
            btn("Save to-do").click()
            wait("Fix appointment title")
            observed_title = "Book an appointment"
            fix_row = page.locator("article", has_text="Fix appointment title")
            # The page opens at the to-do that was just made.
            expect(fix_row.get_by_role("button", name="Details")).to_have_attribute("aria-expanded", "true")
            fix_row.get_by_role("button", name="Recheck page").click()
            btn("Check this page").click()
            # The answer stays in front of the person, in the row that was open.
            expect(fix_row.locator(".p-tag")).to_have_text("Seen on the page", timeout=5000)
            expect(fix_row.get_by_role("button", name="Details")).to_have_attribute("aria-expanded", "true")
            go("schedules")
            planning()
            btn("Preview page recheck").click()
            expect(label("Starting page (defaults to the project website)")).to_have_value(
                "https://example.com/appointments"
            )
            expect(label("Maximum pages per site check")).to_have_value("1")
            btn("Cancel").click()
            btn("Dismiss suggestion").click()
            expect(btn("Dismiss suggestion")).to_have_count(0)
            page.reload()
            planning()
            wait("Book appointments")
            expect(btn("Preview page recheck")).to_have_count(0)
            btn("One-time reminder").click()
            review_date = date.today() + timedelta(days=21)
            label("Review date").fill(review_date.isoformat())
            with page.expect_download() as pending_download:
                btn("Download reminder").click()
            assert (
                "DTSTART;VALUE=DATE:" + review_date.strftime("%Y%m%d")
                in pending_download.value.path().read_text()
            )
            # A change that was seen on the page is finished work: it stands under the finished ones, and can still be edited.
            go("todo")
            page.locator("summary", has_text="Done and dismissed (1)").click()
            btn("Review or edit").click()
            label("Action").fill("Appointment page title")
            btn("Save to-do").click()
            wait("Appointment page title")
            # Edited after it was seen: the old page check no longer counts, so it is an open to-do again.
            expect(page.locator(".p-verdict-text")).to_contain_text("You have 1 open to-do.")
            page.reload()
            wait("Appointment page title")
            go("outreach")
            btn("Add a site to contact").click()
            # C-08: email, source page and reader fit come first; the rest sit under "More details".
            page.get_by_text("More details", exact=True).last.click()
            label("Who is the recipient?").select_option("editor")
            for k, v in {
                "Recipient email": "editor@example.org",
                "Specific source page": "https://example.org/news",
                "Why this fits their readers": "Local health readers",
                "What you can offer": "Local data",
                "Where you found the contact": "Byline",
            }.items():
                label(k).fill(v)
            btn("Save site").click()
            wait("example.org")  # the address now sits under the row's More options
            page.get_by_role("button", name=re.compile(r"^Write draft( |$)")).last.click()  # C-19: row buttons also name the site
            label("Subject").fill("Local data")
            label("Exact message").fill(
                "We have survey data for your article. If this isn't relevant, just tell me and I won't write again.\n\nAli Example\nExample Research"
            )
            btn("Save draft").click()
            # C4: the draft opens in a side panel with both steps; approving keeps it open on the send step.
            page.get_by_role("button", name=re.compile(r"^Read and approve( |$)")).last.click()  # C-19: row buttons also name the site
            btn("Approve this exact draft").click()
            wait("Approved for this version")
            page.get_by_role("dialog").get_by_role("button", name="Close", exact=True).click()
            expect(page.get_by_role("dialog")).to_have_count(0)
            page.locator("summary", has_text="Weekly client summary").click()  # folded behind one tap on Outreach
            btn("Summary settings").click()
            label("Enable the weekly summary").check()
            label("Mute unchanged weeks").uncheck()
            label("Recipient emails, one per line").fill("client@example.org")
            btn("Save settings").click()
            wait("Weekly archive")
            page.locator("summary").filter(has_text=" – ").last.click()
            btn("Prepare email copies").click()
            btn("Prepare copies").click()
            wait("Prepared email copies")
            wait("client@example.org")
            btn("Close").click()
            go("schedules")
            planning()
            btn("Plan a check").click()
            expect(label("AI answers")).not_to_be_checked()
            expect(label("Day of the week")).to_be_hidden()
            label("How often").select_option("weekly")
            label("Day of the week").select_option("4")
            expect(label("Day of the month")).to_be_hidden()
            label("Time").fill("15:45")
            # A new plan opens short: the rest waits under "More options".
            expect(label("Time zone")).to_be_hidden()
            more_options()
            # A box the browser refuses inside the closed fold opens it. First as a person meets it, on "Preview schedule".
            fold = page.locator("dialog[open] details.sched-options").last
            pages_box = label("Maximum pages per site check")
            pages_box.fill("")
            fold.locator("> summary").click()
            expect(pages_box).to_be_hidden()
            btn("Preview schedule").click()
            expect(fold).to_have_attribute("open", "")
            expect(pages_box).to_be_visible()
            expect(page.get_by_role("dialog", name="Confirm schedule")).to_have_count(0)
            # Then the fold's own listener: the browser checks the box while nothing else opens the fold for it.
            fold.locator("> summary").click()
            expect(pages_box).to_be_hidden()
            pages_box.evaluate("box => box.reportValidity()")
            expect(fold).to_have_attribute("open", "")
            expect(pages_box).to_be_visible()
            pages_box.fill("15")
            label("Time zone").select_option("Asia/Karachi")  # D-20: a list, not free text
            expect(page.get_by_text("Times are in Asia/Karachi.", exact=True)).to_be_visible()
            label("AI answers").check()
            label("AI tools").select_option("custom")
            label("ChatGPT").check()
            label("Questions").select_option("custom")
            label("Best local clinic?").check()
            btn("Preview schedule").click()
            ai_preview = page.get_by_role("dialog", name="Confirm schedule")
            expect(ai_preview).to_contain_text("Every Friday at 15:45 · Asia/Karachi")
            expect(ai_preview).to_contain_text("One set of checks per local calendar day")
            expect(ai_preview).to_contain_text("1 question · ChatGPT")
            expect(ai_preview).to_contain_text("2 checks · 1 full set of checks")
            ai_enable = ai_preview.get_by_role("button", name="Enable this schedule")
            expect(ai_enable).to_be_enabled()
            expect(ai_preview.get_by_role("link", name="About this check")).to_have_attribute("href", "../glossary/#checks")
            expect(ai_preview).not_to_contain_text(MONEY)
            assert not items
            btn("Cancel").click()
            proposed = call("project_work", {"project":"clinic", "operation":"schedule_preview", "data":{
                "frequency":"weekly", "weekday":4, "local_time":"15:45", "timezone":"Asia/Karachi", "include_ai":True,
            }})["result"]
            page.goto(base + "/app/" + proposed["review_url"].split("/app/", 1)[1])
            btn("Review saved proposal").click()
            handoff = page.get_by_role("dialog", name="Confirm schedule")
            expect(handoff).to_contain_text("Every Friday at 15:45")
            expect(handoff).not_to_contain_text(MONEY)
            assert not items
            handoff.get_by_role("button", name="Cancel").click()
            go("schedules")
            planning()
            btn("Plan a check").click()
            # The choices of the plan that was cancelled above are still there. This one starts from new.
            expect(page.get_by_text("Your unsaved text is back.")).to_be_visible()
            btn("Throw it away").click()
            label("How often").select_option("weekly")
            label("Day of the week").select_option("4")
            label("Time").fill("15:45")
            more_options()
            label("Time zone").select_option("Asia/Karachi")  # D-20: a list, not free text
            btn("Preview schedule").click()
            wait("Confirm schedule")
            assert not items
            btn("Enable this schedule").click()
            # The page redraws with the new schedule: the header and cards say On, the details hold the full row.
            expect(page.locator("section[aria-label='Your schedule'] .c6-state")).to_have_text("On", timeout=6000)
            open_details()
            wait("Scheduled checks")
            expect(page.get_by_text("1 of 1 check remaining", exact=True)).to_be_visible()
            assert items["sch0001"].cron_expression == "45 15 * * 5"
            assert "ai_import" not in json.loads(items["sch0001"].actions[0]["runInput"]["body"])["arguments"]
            btn("Pause schedule").click()
            btn("Pause schedule").click()
            expect(page.locator("section[aria-label='Your schedule'] .c6-state")).to_have_text("Paused", timeout=6000)
            expect(page.get_by_role("button", name="Resume automatic checks")).to_be_visible()
            open_details()
            wait("Paused checks")
            page.set_viewport_size({"width": 390, "height": 844})
            go("evidence")
            btn("Changes").click()
            wait("Changes between saved AI checks")
            btn("Findings").click()
            fits_viewport(page)
            assert "[object Object]" not in page.locator("body").inner_text()
            # A run whose start is uncertain must not cause a repeated POST in the same tab after refresh.
            start_requests = []

            def pretend_start(route):
                req = route.request
                start_requests.append((req.method, req.url, req.post_data_json))
                if len(start_requests) == 1:
                    route.fulfill(json={"data": {"id": "acceptedFixture01"}})
                else:
                    interrupted_requests.add(route.request.url)
                    route.abort()

            quoted = call("quote_cost", {"pack": "ai_check_pilot", "project": "clinic"})
            starts = [item for item in quoted["ready_runs"] for _ in range(item["times"])]
            assert len(starts) >= 2, "The multi-engine fixture needs two distinct checks"
            page.context.route("https://api.apify.com/v2/acts/*/runs?*", pretend_start)
            press_ai_check(page)
            btn("Start the AI check").click()
            expect(page.get_by_text("Start interrupted.", exact=False)).to_be_visible()
            page.reload()
            press_ai_check(page)
            wait("Previous AI check")
            assert len(start_requests) == 2
            for (method, url, body), item in zip(start_requests, starts):
                parsed = urlsplit(url)
                assert method == "POST"
                assert parsed.path == "/v2/acts/" + item["actor"].replace("/", "~") + "/runs"
                assert float(parse_qs(parsed.query)["maxTotalChargeUsd"][0]) == item["max_cost_per_run_usd"]
                assert body == item["input"]
            assert not errors, errors
            check_expired_session(browser, base, account)
            print("PASS skip navigation and session expiry with an open private form and a delayed schedule reply")
            print(
                "PASS signed-in onboarding, verified action, rename/reload, project brief, approved outreach draft, "
                "digest, calendar reminder, preview/enable/pause schedule and interrupted start recovery.",
                flush=True,
            )
            print(
                "Shared operations exercised:",
                sorted(
                    {
                        q["arguments"].get("operation", "")
                        for q in ops
                        if q["tool"] == "project_work"
                    }
                ),
            )
            browser.close()


if __name__ == "__main__":
    # The script prints its verified journeys; keep warnings and failures from the server visible.
    logging.disable(logging.INFO)
    main()
