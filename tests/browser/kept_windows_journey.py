"""Every window with something to type in, when things go wrong: closed by accident, an answer that gets lost, somebody
else who was faster, a slow answer. The words must still be there, and what is saved must be what was typed last.

The dashboard, the website's own functions and the engine are the real ones, on the practice Apify account of
first_day_journey.py. From the repo root: python tests/browser/kept_windows_journey.py [names of the parts].
CITEBASE_SHOTS=<folder> keeps pictures of the windows.
"""
import json
import os
from pathlib import Path
import re
import sys
import time

from playwright.sync_api import expect, sync_playwright

from first_day_journey import (APIFY, DEVICES, PIGEON, SITE, SLUG, Account, button, citebase, new_project, open_device,
                               open_page, open_project, serve, sign_in)
from walk_browser import open_browser

LOST = {"ok": False, "error": "Could not confirm the Citebase response. Review Activity before repeating a change."}
QUESTION, BACK = "Close without saving?", "Your unsaved text is back."
CLASH = "This changed while you were writing. Your text is still here."
SHOTS = os.environ.get("CITEBASE_SHOTS")
APIFY["/v2/schedules"] = {"items": [], "total": 0}
ARTICLE = {"id": "a1", "version": "v1", "title": "Oats", "slug": "oats", "body": "As saved", "approved": False}


class Relay:
    """Stands between the page and the website's own function, and spoils the answers it is told to spoil."""

    def __init__(self, page):
        self.page, self.faults, self.asked, self.held = page, [], [], []
        page.route("**/api/actor/", self.handle)

    def handle(self, route):
        request = (route.request.post_data_json or {})
        name = (request.get("arguments") or {}).get("operation") or request.get("tool")
        self.asked.append(name)
        fault = next((f for f in self.faults if f["name"] == name and f["times"]), None)
        if not fault:
            return route.fallback()
        fault["times"] -= 1
        if fault["kind"] == "hold":  # the answer waits until let_go()
            self.held.append(route)
        elif fault["kind"] == "saved, answer lost":
            route.fetch()
            route.fulfill(status=502, json=LOST)
        else:
            route.fulfill(status=502, json=LOST)

    def spoil(self, name, kind="saved, answer lost", times=1):
        self.faults.append({"name": name, "kind": kind, "times": times})

    def let_go(self):
        held, self.held = self.held, []
        for route in held:
            route.fallback()

    def heal(self):
        self.faults = []


def work(page, operation, **data):
    """The same operation from another place: an assistant, a colleague or another tab."""
    return page.evaluate("([project, op, data]) => CB.work(project, op, data)", [SLUG, operation, data])


def picture(page, name):
    if SHOTS:
        page.wait_for_timeout(300)
        page.screenshot(path=str(Path(SHOTS) / f"{name}.png"))


def window_of(page, name):
    return page.get_by_role("dialog", name=name, exact=True)


def gone(window):
    expect(window).to_have_count(0)


def box(window, label):
    """A field by the first words of its label; some labels go on with a hint."""
    return window.get_by_label(re.compile("^" + re.escape(label))).first


def to_do(page):
    button(page, "New to-do").last.click()
    return window_of(page, "New to-do")


def edit_to_do(page):
    button(page, "Review or edit").first.click()
    return window_of(page, "Review to-do")


def brief(page):
    if not button(page, "Set project brief").or_(button(page, "Edit brief")).first.is_visible():
        page.locator("details.c6-more > summary").click()
    button(page, "Set project brief").or_(button(page, "Edit brief")).first.click()
    return window_of(page, "Edit project brief")


def contact(page):
    button(page, "Add a site to contact").last.click()
    return window_of(page, "Add a site to contact")


def content_draft(page):
    button(page, "New content draft").click()
    return window_of(page, "New content draft")


def reminder(page):
    if not window_of(page, "Project schedule").count():  # it stands under this window
        flow("CB.workUI.schedule(project)", "Project schedule")(page)
    button(window_of(page, "Project schedule"), "One-time reminder").click()
    return window_of(page, "One-time reminder")


# These windows are opened without the page they belong to, so the parts of the dashboard are asked for by hand.
PARTS = "CB.late.load(['setup', 'results', 'tools'])"


def flow(call, name):
    def opened(page):
        expect(page.get_by_role("heading", level=1).first).to_be_visible()
        page.evaluate(f"project => {PARTS}.then(() => ({call}))", SLUG)
        return window_of(page, name)
    return opened


def on_the_page(what, name, press):
    """A part of a page drawn on its own, and the window behind one of its buttons."""
    def opened(page):
        expect(button(page, "Ask your assistant")).to_be_visible()  # Home is drawn
        page.evaluate(f"project => {PARTS}.then(() => document.getElementById('main').prepend({what}))", SLUG)
        button(page, press).first.click()
        return window_of(page, name)
    return opened


RUNS = "[{id: 'abcdefghij1234567', defaultDatasetId: 'd'}]"
# Every window with something to type in: its page, how it opens, a field and what is typed there.
WINDOWS = {
    "to-do": ("todo", to_do, "Action", "Write a page about small teams"),
    "project brief": ("settings/schedules", brief, "Business goal", "Sell more labels"),
    "site to contact": ("outreach", contact, "Why this fits their readers", "They run small shops."),
    "content draft": ("todo", content_draft, "Draft text", "First line\nSecond line"),
    "schedule": ("todo", flow("CB.workUI.scheduleTools.editor(project, null, null, [])", "Plan a check"),
                 "Day of the month (1–28)", "12"),
    "reminder": ("home", reminder, "Review date", "2027-03-01"),
    "rename": ("home", flow("CB.flows.renameProject(project, 'Parcel Pigeon')", "Rename project"), "Project name", "Parcel Pigeon and sons"),
    "questions": ("home", flow("CB.flows.addQuestions(project)", "Add test questions"),
                  "Questions, one per line", "Which label printer is best?\nWhich is cheapest?"),
    "import": ("home", flow(f"CB.flows.importRuns({RUNS}, [{{project}}])", "Import results"), "Check name", "Before the summer"),
    "site audit": ("home", flow("CB.flows.checkSite(project, 'https://" + SITE + "')", "Site audit"), "Maximum pages", "7"),
    "email draft": ("outreach", flow("CB.workUI.kit.draftEditor(project, {id: 'p1', email: 'a@b.example'}, () => {})", "Edit outreach draft"),
                    "Exact message", "Hello,\n\nWould a label guide help your readers?"),
    "summary settings": ("home", on_the_page("CB.workUI.kit.digestBox(project)", "Summary settings", "Summary settings"),
                         "Recipient emails", "ann@shop.example"),
    "measurements": ("home", on_the_page("CB.researchCollection.panel(project, {jobs: []})", "Import a measurement export", "Import a measurement export"),
                     "Evidence rows", '{"keywords": []}'),
    "WordPress": ("home", flow("CB.wordpressUI.codeDialog(project, {website: ''})", "Connect with a code"),
                  "WordPress site address", "https://parcelpigeon.example/blog"),
}


def typed_words_stay(page, base, _relay):
    """Esc, the cross, Cancel and Back. Each of them asks or tells, and the words are there when the window opens again."""
    for name, (where, opened, label, words) in WINDOWS.items():
        open_project(page, base, "reports")
        open_project(page, base, where)
        window = opened(page)
        field = box(window, label)
        before = field.input_value()
        field.fill(words)
        for close in ("Escape", "cross"):
            if close == "Escape":
                page.keyboard.press("Escape")
            else:
                window.get_by_role("button", name="Close", exact=True).first.click()
            question = window.get_by_role("alertdialog", name=QUESTION)
            expect(question, name).to_be_in_viewport(ratio=1)
            button(question, "Keep writing").click()
            expect(field, name).to_have_value(words)
        window.locator(".dlg-foot > .btn.ghost").first.click()
        button(window, "Close and keep it").click()
        gone(window)
        window = opened(page)
        field = box(window, label)
        expect(field, name).to_have_value(words)
        expect(window.get_by_text(BACK), name).to_be_visible()
        page.go_back()
        gone(window)
        expect(page.locator(".toast2").last).to_contain_text("Your text is kept")
        page.go_forward()
        page.reload()
        open_project(page, base, where)
        window = opened(page)
        field = box(window, label)
        expect(field, name).to_have_value(words)
        button(window, "Throw it away").click()
        expect(field, name).to_have_value(before)
        page.keyboard.press("Escape")  # nothing is left to ask about
        gone(window)


def parts_of_the_walk():
    return {name: part for name, part in globals().items() if getattr(part, "part", False)}


def part(run):
    run.part = True
    return run


typed_words_stay = part(typed_words_stay)


@part
def an_article_stays(page, base, _relay):
    """The Webflow window has a form of its own inside."""
    answers = {"fixes": {"fixes": []}, "articles": {"articles": [ARTICLE]}, "article_get": {"article": ARTICLE}, "article_save": {"article": ARTICLE}}
    page.route("**/api/webflow/", lambda route: route.fulfill(json=answers[route.request.post_data_json["action"]]))
    open_project(page, base, "home")
    window = flow("CB.webflowUI.sendDialog(project)", "Send to Webflow")
    here = window(page)
    button(here, "Read or edit").click()
    text = box(here, "Article text")
    text.fill("As I want it")
    button(here, "New article").click()  # leaves the open one: it asks first
    question = here.get_by_role("alertdialog", name=QUESTION)
    button(question, "Close and keep it").click()
    expect(text).to_have_value("")
    text.fill("Another one")
    page.keyboard.press("Escape")
    button(question, "Keep writing").click()
    button(here, "Cancel").click()
    button(question, "Throw it away").click()
    expect(text).to_have_count(0)
    button(here, "Read or edit").click()
    expect(text).to_have_value("As I want it")
    button(here, "Save article").click()
    expect(text).to_have_count(0)
    button(here, "Read or edit").click()
    expect(text).to_have_value("As saved")
    page.keyboard.press("Escape")
    gone(here)


@part
def words_stay_with_their_record(page, base, _relay):
    """What was typed about one to-do never shows up in another one, and nothing is asked when nothing was typed."""
    for title in ("First job", "Second job"):
        work(page, "action_save", title=title, finding_id="manual/" + title)
    open_project(page, base, "reports")
    open_project(page, base, "todo")
    rows = page.locator("article.todo-item")
    rows.filter(has_text="First job").get_by_role("button", name="Details").click()
    rows.filter(has_text="First job").get_by_role("button", name="Review or edit").click()
    window = window_of(page, "Review to-do")
    window.get_by_label("Action", exact=True).fill("First job, longer")
    page.keyboard.press("Escape")
    button(window, "Close and keep it").click()
    rows.filter(has_text="Second job").get_by_role("button", name="Details").click()
    rows.filter(has_text="Second job").get_by_role("button", name="Review or edit").click()
    expect(window.get_by_label("Action", exact=True)).to_have_value("Second job")
    page.keyboard.press("Escape")
    gone(window)
    window = to_do(page)
    expect(window.get_by_label("Action", exact=True)).to_have_value("")
    page.keyboard.press("Escape")
    gone(window)


@part
def corrected_after_a_lost_answer(page, base, relay):
    """The save worked, its answer did not arrive, and neither did the look at what is saved. The person corrects the text
    and saves again: one record, with the last words."""
    cases = [
        ("todo", to_do, "Action", {}, "Save to-do", "action_save", "actions_list", "actions", "title"),
        ("settings/schedules", brief, "Business goal", {}, "Save brief", "brief_save", "brief_get", "brief", "goal"),
        ("outreach", contact, "Why this fits their readers",
         {"Recipient email": "Editor@shipping-news.example", "Specific source page": "https://shipping-news.example/tools"},
         "Save site", "prospect_save", "prospects_list", "prospects", "readerFit"),
        ("todo", content_draft, "Title", {"Draft text": "A first line."}, "Save draft", "content_draft_save", "content_drafts_list", "drafts", "title"),
    ]
    for where, opened, label, others, press, save, read, records, name in cases:
        open_project(page, base, "reports")
        open_project(page, base, where)
        window = opened(page)
        for field, words in others.items():
            window.get_by_label(field, exact=True).fill(words)
        window.get_by_label(label, exact=True).fill("Labels for smal teams")
        relay.spoil(save)
        relay.spoil(read, "lost")
        button(window, press).click()
        expect(window.get_by_role("alert").filter(has_text="Your text is still here")).to_be_visible()
        picture(page, f"lost-{save}")
        relay.heal()
        window.get_by_label(label, exact=True).fill("Labels for small teams")
        button(window, press).click()
        gone(window)
        found = work(page, read)[records]
        texts = [row[name] for row in (found if isinstance(found, list) else [found]) if "teams" in row[name]]
        assert texts == ["Labels for small teams"], (save, texts)


@part
def saved_although_the_answer_got_lost(page, base, relay):
    """The window looks for itself: what was typed is saved, so it closes like any other save."""
    open_project(page, base, "todo")
    window = to_do(page)
    window.get_by_label("Action", exact=True).fill("Saved without an answer")
    relay.spoil("action_save")
    button(window, "Save to-do").click()
    gone(window)
    expect(page.get_by_role("heading", name="Saved without an answer")).to_be_visible()
    # Nothing arrived at all: it says so, and the next press saves it once.
    window = to_do(page)
    window.get_by_label("Action", exact=True).fill("Never arrived")
    relay.spoil("action_save", "lost")
    button(window, "Save to-do").click()
    expect(window.get_by_text("This is not saved yet. Your text is still here.")).to_be_visible()
    button(window, "Save to-do").click()
    gone(window)
    titles = [row["title"] for row in work(page, "actions_list")["actions"]]
    assert titles.count("Never arrived") == titles.count("Saved without an answer") == 1, titles
    # The page was reloaded before anybody knew. The window does not offer words that are saved already.
    window = to_do(page)
    window.get_by_label("Action", exact=True).fill("Saved before the reload")
    relay.spoil("action_save")
    relay.spoil("actions_list", "lost")
    button(window, "Save to-do").click()
    expect(window.locator(".form-err")).to_contain_text("Your text is still here")
    relay.heal()
    page.reload()
    window = to_do(page)
    expect(window.get_by_text("Your last text was saved after all.")).to_be_visible()
    expect(window.get_by_label("Action", exact=True)).to_have_value("")
    window.get_by_label("Action", exact=True).fill("The next one")
    button(window, "Save to-do").click()
    gone(window)
    titles = [row["title"] for row in work(page, "actions_list")["actions"]]
    assert titles.count("Saved before the reload") == titles.count("The next one") == 1, titles


@part
def somebody_else_was_faster(page, base, _relay):
    saved = work(page, "action_save", title="Shared job", owner="Ann", finding_id="manual/shared")["action"]

    def elsewhere(**changes):
        nonlocal saved
        saved = work(page, "action_save", id=saved["id"], expected_revision=saved["revision"], **changes)["action"]

    def opened():
        open_project(page, base, "reports")
        open_project(page, base, "todo")
        row = page.locator("article.todo-item").filter(has_text="Shared job")
        row.get_by_role("button", name="Details").click()
        row.get_by_role("button", name="Review or edit").click()
        return window_of(page, "Review to-do")

    window = opened()
    window.get_by_label("Action", exact=True).fill("Shared job, in my words")
    elsewhere(title="Shared job, in Ann's words", owner="Bea")
    button(window, "Save to-do").click()
    expect(window.get_by_text(CLASH)).to_be_in_viewport(ratio=1)
    picture(page, "clash")
    button(window, "See the other version").click()
    other = window.get_by_role("region", name="The other version")
    expect(other).to_contain_text("Shared job, in Ann's words")
    expect(other).to_contain_text("Bea")
    picture(page, "clash-other")
    expect(window.get_by_label("Action", exact=True)).to_have_value("Shared job, in my words")
    # Once more, while the person was reading.
    elsewhere(due_date="2027-01-05")
    button(window, "Save mine").click()
    expect(window.get_by_text(CLASH)).to_be_visible()
    button(window, "Save mine").click()
    gone(window)
    saved = next(row for row in work(page, "actions_list")["actions"] if row["id"] == saved["id"])
    # My words, and what the others changed where I did not write anything.
    assert (saved["title"], saved["owner"], saved["due_date"]) == ("Shared job, in my words", "Bea", "2027-01-05"), saved
    # The other one changed nothing that stands in this window: nothing to ask.
    window = opened()
    window.get_by_label("Action", exact=True).fill("Shared job, last words")
    elsewhere(title="For a moment")
    elsewhere(title="Shared job, in my words")
    button(window, "Save to-do").click()
    gone(window)
    # A finding that somebody else put on the list a moment ago keeps the to-do they wrote.
    open_project(page, base, "answers/evidence")
    finding = page.locator("article[data-record-id]").filter(has=button(page, "Add to your To-do")).first
    expect(finding).to_be_visible()
    record = finding.get_attribute("data-record-id")
    finding = page.locator(f"article[data-record-id='{record}']")  # the list grows while it loads
    work(page, "action_save", title="Written by Ann", owner="Ann", finding_id=page.evaluate("""async record => {
        const found = await CB.work(location.hash.split('/')[2], 'opportunities_list');
        return CB.siteFindings.todoId(found.opportunities.find(o => o.id === record).title);
    }""", record))
    button(finding, "Add to your To-do").click()
    window = window_of(page, "New to-do")
    window.get_by_label("Action", exact=True).fill("Written by me")
    button(window, "Save to-do").click()
    expect(window.get_by_text("This is already on your list. Your text is still here.")).to_be_visible()
    page.keyboard.press("Escape")
    button(window, "Throw it away").click()
    gone(window)
    assert "Written by Ann" in [row["title"] for row in work(page, "actions_list")["actions"]]
    # Without a word of my own there is nothing to ask: it opens the to-do that is there.
    button(finding, "Add to your To-do").click()
    button(window, "Save to-do").click()
    gone(window)
    expect(page.locator("article[data-selected-record]")).to_contain_text("Written by Ann")


@part
def a_slow_answer(page, base, relay):
    open_project(page, base, "todo")
    window = to_do(page)
    window.get_by_label("Action", exact=True).fill("A slow one")
    relay.spoil("action_save", "hold")
    window.locator(".dlg-foot .btn").last.click()
    expect(window.locator(".dlg-foot .btn").last).to_have_text("Saving…", timeout=500)
    still = window.get_by_text("Still saving. Keep this window open.")
    expect(still).to_have_count(0)
    started = time.monotonic()
    expect(still).to_be_visible(timeout=7000)
    assert time.monotonic() - started > 4.5
    picture(page, "slow")
    for close in (lambda: page.keyboard.press("Escape"), lambda: button(window, "Cancel").click(),
                  lambda: window.get_by_role("button", name="Close", exact=True).click()):
        close()
        expect(window).to_be_visible()
    relay.let_go()
    gone(window)
    assert "A slow one" in [row["title"] for row in work(page, "actions_list")["actions"]]
    # Back while it is being saved: the person hears how it ended.
    window = to_do(page)
    window.get_by_label("Action", exact=True).fill("Left behind")
    relay.spoil("action_save", "hold")
    button(window, "Save to-do").click()
    page.wait_for_timeout(200)
    page.go_back()
    gone(window)
    expect(page.locator(".toast2").last).to_contain_text("Still saving")
    relay.let_go()
    expect(page.locator(".toast2").last).to_contain_text("is saved")
    # An answer that never comes: after a while the window can be closed, and the words are kept.
    open_project(page, base, "todo")
    page.clock.install()
    window = to_do(page)
    window.get_by_label("Action", exact=True).fill("No answer at all")
    relay.spoil("action_save", "hold")
    button(window, "Save to-do").click()
    page.wait_for_timeout(200)
    page.keyboard.press("Escape")
    expect(window.get_by_text("Still saving. Keep this window open.")).to_be_visible()
    page.clock.run_for(61_000)
    expect(window.get_by_text("No answer yet. You can close this window, your text is kept.")).to_be_visible()
    page.keyboard.press("Escape")
    gone(window)
    window = to_do(page)
    expect(window.get_by_label("Action", exact=True)).to_have_value("No answer at all")


def cursor_in(field, name=""):
    expect(field, name).to_be_focused()


@part
def esc_again_and_again(page, base, relay):
    """The question comes and goes with Esc, the cursor is back in the text, and the browser never closes the window itself."""
    open_project(page, base, "todo")
    window = to_do(page)
    field = window.get_by_label("Action", exact=True)
    field.fill("Esc words")
    question = window.get_by_role("alertdialog", name=QUESTION)
    for _ in range(3):
        page.keyboard.press("Escape")
        expect(question).to_be_visible()
        page.keyboard.press("Escape")
        expect(question).to_have_count(0)
        cursor_in(field)
        expect(window).to_be_visible()
    # A phone's Back gesture can close a window without asking it. The words are kept, the person hears it, and nothing of
    # the window stays behind.
    page.evaluate("() => document.querySelector('dialog[open]').close()")
    gone(page.locator("dialog.dlg"))
    expect(page.locator(".toast2").last).to_have_text(re.compile("“New to-do” was closed. Your text is kept"))
    window = to_do(page)
    expect(field).to_have_value("Esc words")
    relay.spoil("action_save", "hold")
    button(window, "Save to-do").click()
    for _ in range(4):
        page.keyboard.press("Escape")
        page.wait_for_timeout(100)
        expect(window).to_be_visible()
    expect(window.get_by_text("Still saving. Keep this window open.")).to_be_visible()
    notices = page.locator(".toast2").count()
    page.evaluate("() => document.querySelector('dialog[open]').close()")
    gone(page.locator("dialog.dlg"))
    expect(page.locator(".toast2").last).to_contain_text("Still saving “New to-do”")
    relay.let_go()
    expect(page.locator(".toast2").last).to_have_text("“New to-do” is saved.")
    # An hour later on another page nothing of the old windows is told.
    open_project(page, base, "reports")
    page.wait_for_timeout(500)
    expect(page.locator(".toast2").filter(has_text="was closed")).to_have_count(min(notices, 1))


@part
def rename_with_enter(page, base, relay):
    """Enter saves, but not behind the back of the question whether to close."""
    open_project(page, base, "home")
    window = flow("CB.flows.renameProject(project, 'Parcel Pigeon')", "Rename project")(page)
    field = window.get_by_role("textbox")
    field.fill("Pigeon Two")
    page.keyboard.press("Escape")
    question = window.get_by_role("alertdialog", name=QUESTION)
    expect(question).to_be_visible()
    field.click()
    relay.spoil("project_rename", "lost", times=9)
    page.keyboard.press("Enter")
    page.wait_for_timeout(300)
    assert "project_rename" not in relay.asked, "Enter saved while the question was open"
    expect(question.get_by_role("button")).to_have_text(["Throw it away", "Close and keep it", "Keep writing"])
    button(question, "Keep writing").click()
    cursor_in(field)
    page.keyboard.press("Enter")
    expect(window.get_by_role("alert").filter(has_text=re.compile("."))).to_be_visible()
    expect(window.locator(".dlg-foot .btn")).to_have_text(["Cancel", "Save"])
    relay.heal()
    page.keyboard.press("Enter")
    gone(window)
    expect(page.locator(".toast2").last).to_have_text("Renamed to Pigeon Two")
    work(page, "project_rename", name="Parcel Pigeon")


@part
def one_of_a_kind_goes_on(page, base, relay):
    """There is one summary. When its save turns out to be done after all, the window goes on from it, never from an empty one."""
    where, opened, label, _ = WINDOWS["summary settings"]
    open_project(page, base, "reports")
    open_project(page, base, where)
    window = opened(page)
    emails = box(window, label)
    emails.fill("ann@shop.example")
    relay.spoil("digest_save")
    relay.spoil("digest_get", "lost")
    button(window, "Save settings").click()
    expect(window.locator(".form-err")).to_contain_text("Your text is still here")
    relay.heal()
    page.keyboard.press("Escape")
    button(window, "Close and keep it").click()
    again = button(page, "Summary settings").first  # the page behind it still shows what it knew before
    again.click()
    expect(window.get_by_text("Your last text was saved after all. You can go on from here.")).to_be_visible()
    picture(page, "goes-on")
    expect(emails).to_have_value("ann@shop.example")
    expect(window.get_by_text(BACK)).to_have_count(0)
    page.keyboard.press("Escape")  # nothing is unsaved
    gone(window)
    again.click()  # the page behind it knows it too
    expect(emails).to_have_value("ann@shop.example")
    emails.fill("ann@shop.example\nbea@shop.example")
    button(window, "Save settings").click()
    gone(window)
    assert work(page, "digest_get")["recipients"] == ["ann@shop.example", "bea@shop.example"]


ABOUT = "About this website"


@part
def facts_while_saving(page, base, relay):
    """What the business is and sells: nothing can be typed into a form that is being saved, and after a failure the
    cursor is back where it was."""
    open_project(page, base, "settings/setup")
    about = page.get_by_role("region", name=ABOUT)
    row = about.locator("[data-fact=summary]")
    row.get_by_role("button").first.click()
    text = row.locator("textarea")
    text.fill("We sell labels")
    relay.spoil("business_save", "hold")
    button(row, "Save").click()
    expect(row.get_by_text("Saving…")).to_be_visible()
    middle = text.bounding_box()
    page.mouse.click(middle["x"] + middle["width"] / 2, middle["y"] + middle["height"] / 2)
    page.keyboard.type(" to small shops")
    expect(text).to_have_value("We sell labels")
    # Another fact can be written meanwhile, and the cursor stays there when the save is done.
    other = about.locator("[data-fact=audiences]")
    other.get_by_role("button").first.click()
    other.get_by_role("textbox").fill("Shops")
    relay.let_go()
    expect(row).to_contain_text("We sell labels")
    expect(text).to_have_count(0)
    cursor_in(other.get_by_role("textbox"))
    button(other, "Cancel").click()
    about.locator(".bz-add").first.click()
    form = about.locator("form.bz-form")
    form.get_by_label("Name").fill("Thermal labels")
    details = form.get_by_label("Details")
    details.fill("4x6")
    relay.spoil("business_save", "lost")
    details.press("Enter")
    expect(form.get_by_role("alert").filter(has_text=re.compile("."))).to_be_visible()
    cursor_in(details)
    page.keyboard.press("End")
    page.keyboard.type(", 500 on a roll")
    details.press("Enter")
    expect(about.locator(".bz-offers")).to_contain_text("4x6, 500 on a roll")
    expect(form).to_have_count(0)


@part
def a_saved_fact_rests(page, base, relay):
    """The answer to a save got lost and the page was reloaded. What is saved already does not open its form at every visit."""
    open_project(page, base, "settings/setup")
    about = page.get_by_role("region", name=ABOUT)
    about.locator(".bz-add").first.click()
    form = about.locator("form[aria-label='Add something you sell']")
    form.get_by_label("Name").fill("Box  labels")
    relay.spoil("business_save")
    button(form, "Add").click()
    expect(form.get_by_role("alert").filter(has_text=re.compile("."))).to_be_visible()
    page.reload()
    expect(about.locator(".bz-offers")).to_contain_text("Box labels")
    row = about.locator("[data-fact=audiences]")
    row.get_by_role("button").first.click()
    row.get_by_role("textbox").fill("market sellers,  Craft shops ,")
    relay.spoil("business_save")
    button(row, "Save").click()
    expect(row.get_by_role("alert").filter(has_text=re.compile("."))).to_be_visible()
    # This one was never sent: its words are not saved anywhere, so its form does open again.
    about.locator("[data-fact=places]").get_by_role("button").first.click()
    about.locator("[data-fact=places]").get_by_role("textbox").fill("Leeds")
    for reload in (True, False):
        if reload:
            page.reload()
        else:
            open_project(page, base, "reports")
            open_project(page, base, "settings/setup")
        expect(about.locator("[data-fact=places]").get_by_role("textbox")).to_have_value("Leeds")
        expect(row).to_contain_text("Market sellers, Craft shops")
        expect(row.locator("form")).to_have_count(0)
        expect(about.locator(".bz-offers")).to_contain_text("Box labels")
        expect(about.locator(".bz-offers form")).to_have_count(0)
    kept = page.evaluate("project => ['fact/audiences', 'offer-new', 'fact/places'].map(part => !!CB.typed.kept(project + '/business/' + part))", SLUG)
    assert kept == [False, False, True], kept
    button(about.locator("[data-fact=places]"), "Cancel").click()


@part
def esc_in_a_form_on_the_page(page, base, _relay):
    """Esc throws no words away. Cancel does, on purpose. Without new words Esc closes the form."""
    open_project(page, base, "settings/setup")
    about = page.get_by_role("region", name=ABOUT)
    about.locator(".bz-add").first.click()
    form = about.locator("form.bz-form")
    name = form.get_by_label("Name")
    name.fill("Label rolls")
    page.keyboard.press("Escape")
    expect(name).to_have_value("Label rolls")
    cursor_in(name)
    button(form, "Cancel").click()
    expect(form).to_have_count(0)
    about.locator(".bz-add").first.click()
    expect(name).to_have_value("")
    page.keyboard.press("Escape")
    expect(form).to_have_count(0)
    open_project(page, base, "answers/questions")
    card = page.get_by_role("region", name="Tracked questions", exact=True)
    card.get_by_role("button", name=re.compile("^Edit question")).first.click()
    wording = card.get_by_label(re.compile("^New wording for"))
    before = wording.input_value()
    wording.fill(before + " in Leeds")
    page.keyboard.press("Escape")
    expect(wording).to_have_value(before + " in Leeds")
    wording.fill(before)
    page.keyboard.press("Escape")
    expect(wording).to_have_count(0)


@part
def typed_and_reloaded_at_once(page, base, _relay):
    """Apify takes a while to say who this is. Words are kept from the first letter on, not only after that answer."""
    page.evaluate("""() => { const real = window.fetch; window.fetch = async (url, options) => {
        if (String(url).includes('/users/me')) await new Promise(done => setTimeout(done, 5000));
        return real(url, options); }; }""")
    page.evaluate("where => { location.hash = where; }", f"#/p/{SLUG}/answers/questions")
    question = page.get_by_role("region", name="Tracked questions", exact=True).get_by_label("New question")
    question.fill("Which labels stick to wet boxes?")
    page.reload()
    expect(question).to_have_value("Which labels stick to wet boxes?")


@part
def red_notices_stay(page, base, _relay):
    open_project(page, base, "home")
    page.evaluate("""() => { for (const n of [1, 2, 3]) CB.toast('Marked as done ' + n); CB.toast('Not saved', true); }""")
    notices = page.locator(".toast2")
    expect(notices).to_have_text(["Not saved", "Marked as done 2", "Marked as done 3"])
    page.evaluate("""() => { for (const n of [4, 5, 6]) CB.toast('Marked as done ' + n); CB.toast('Copied'); CB.toast('Copied'); }""")
    expect(notices.first).to_have_text("Not saved")
    expect(notices.filter(has_text="Copied")).to_have_count(1)


@part
def a_deleted_project_leaves_no_words(page, base, _relay):
    """A new project at the same address is a new project."""
    open_project(page, base, "settings/schedules")
    window = brief(page)
    window.get_by_label("Business goal").fill("Old shop words")
    page.keyboard.press("Escape")
    button(window, "Close and keep it").click()
    page.evaluate("CB.typed.keep('parcel-pigeon-two/brief', {'Business goal': {now: 'Its neighbour', was: ''}})")
    page.evaluate("project => CB.flows.deleteProject(project, 'Parcel Pigeon')", SLUG)
    window = window_of(page, "Delete project")
    window.get_by_role("textbox").fill(SLUG)
    button(window, "Delete project").click()
    gone(window)
    new_project(page, base)
    assert page.evaluate("CB.typed.kept('parcel-pigeon-two/brief')"), "the words of another project went too"
    open_project(page, base, "settings/schedules")
    window = brief(page)
    page.wait_for_timeout(300)
    expect(window.get_by_label("Business goal")).to_have_value("")
    expect(window.get_by_text(BACK)).to_have_count(0)


def walk(browser, name, options, parts):
    account, errors = Account(), []
    with citebase(account) as base, serve(SITE, PIGEON):
        device = open_device(browser, base, options, [])
        page = open_page(device, errors)
        sign_in(page, base)
        new_project(page, base)
        failed = []
        for title, run in parts_of_the_walk().items():
            if parts and title not in parts:
                continue
            page.close()
            page = open_page(device, errors)
            page.on("dialog", lambda asked: asked.accept())
            relay = Relay(page)
            page.goto(f"{base}/app/#/p/{SLUG}/home")
            expect(page.locator("summary.project-tool-trigger")).to_be_visible()
            try:
                run(page, base, relay)
            except Exception as error:
                if not os.environ.get("KEEP_GOING"):
                    raise
                failed.append(title)
                print("RED", name, title, str(error).split("\n\n")[0][:700].replace("\n", " | "), flush=True)
                continue
            print("ok", name, title, flush=True)
        faults = [error for error in errors if "HTTP 502" not in error and "HTTP 400" not in error]
        assert not faults, faults
        assert not failed, failed


if __name__ == "__main__":
    with sync_playwright() as playwright, open_browser(playwright) as browser:
        for name, options in DEVICES.items():
            walk(browser, name, options, sys.argv[1:])
    print("Kept words: ok")
