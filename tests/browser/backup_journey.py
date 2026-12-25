"""Delete a project after downloading its backup, and load it again: on a computer and on a phone.

The dashboard, the website's functions (with their limits for one request and one answer) and the engine are the real ones.
The Apify account behind them is the practice one, with a rich made-up project of several megabytes.

From the repo root: python tests/browser/backup_journey.py.
"""
import asyncio
from concurrent.futures import ThreadPoolExecutor
import json
import logging
import os
from pathlib import Path
import re
import tempfile

from first_day_journey import DEVICES, button, citebase, easy_to_use, open_device, open_page
from playwright.sync_api import expect, sync_playwright
from public_ui_journey import fits_viewport
import rich_project as rich
import test_first_day as day
from walk_browser import open_browser

LONG = "The Shop Co of large house plants, pots, soil and everything else that grows indoors"


class Practice(day.FirstDay):
    """The practice account of the engine's own tests."""

    async def runTest(self):
        pass


def engine(work):
    """The engine without a browser. Playwright keeps this thread's own loop busy."""
    with ThreadPoolExecutor(1) as other:
        return other.submit(asyncio.run, work).result()


def picture(page, name):
    if os.environ.get("CITEBASE_SCREENSHOTS"):
        page.screenshot(path=str(Path(os.environ["CITEBASE_SCREENSHOTS"]) / f"backup-{name}.png"))


def both_looks(page, name):
    for look in ("light", "dark"):
        page.evaluate("look => { document.documentElement.dataset.theme = look; }", look)
        page.wait_for_timeout(300)  # the colours fade over
        picture(page, f"{name}-{look}")
    page.evaluate("document.documentElement.dataset.theme = 'light'")
    fits_viewport(page)


def projects(page, base):
    page.goto("about:blank")
    page.goto(base + "/app/#/")
    expect(page.get_by_role("heading", name="Your projects")).to_be_visible()


def fingers(page, place):
    """Everything a finger presses here is large enough."""
    if page.evaluate("matchMedia('(pointer: coarse)').matches"):
        small = place.evaluate("place => [...place.querySelectorAll('button')].filter(b => b.checkVisibility() && b.offsetHeight < 44 && !b.closest('.dlg-head')).map(b => b.textContent + b.offsetHeight)")
        assert not small, small


class Between:
    """What happens to a request on its way to the engine: `act(route, words)` says True when it took care of it. The browser's
    interception stays on all the time, because taking it off trips over requests that are under way."""

    def __init__(self, page):
        self.act = None
        page.route("**/api/actor/", self.pass_on)

    def pass_on(self, route):
        words = (route.request.post_data or "").replace(" ", "")
        if not (self.act and self.act(route, words)):
            route.fallback()


def delete_window(page, base):
    projects(page, base)
    page.get_by_label("Rename or delete Shop Co").click()
    button(page, "Delete project").click()
    return page.get_by_role("dialog", name="Delete project")


def back_up_and_delete(page, between, base, folder, name):
    window = delete_window(page, base)
    expect(window).to_contain_text("It does not hold app connections, automatic checks or public report links.")
    backup, delete = button(window, "Download a backup first"), button(window, "Delete project")
    asked = []

    def broken(route, words):
        asked.append("project_delete" if "project_delete" in words else "project_export" if "project_export" in words else "")
        if asked.count("project_export") > 1 and asked[-1]:
            route.abort()
            return True
        return False
    between.act = broken
    window.get_by_role("textbox").fill("shop")
    expect(delete).to_be_enabled()
    backup.click()
    expect(delete).to_be_disabled()
    expect(window.get_by_role("alert")).to_contain_text("there is no backup file. Nothing was deleted.", timeout=30_000)
    expect(delete).to_be_enabled()
    both_looks(page, name + "-delete-failed")
    fingers(page, window.locator(".del-backup"))
    assert "project_delete" not in asked, "a failed download started the delete"
    between.act = None

    with page.expect_download(timeout=60_000) as got:
        backup.click()
    file = Path(folder) / got.value.suggested_filename
    got.value.save_as(file)
    assert file.name == "shop-citebase.json", file
    expect(window).to_contain_text("Your browser saved shop-citebase.json. Check that it is in your downloads before you delete.")
    easy_to_use(window)
    both_looks(page, name + "-delete-saved")
    delete.click()
    expect(window).to_have_count(0, timeout=60_000)
    expect(page.get_by_role("heading", name="Add your first website")).to_be_visible()
    return file


def load_window(page):
    button(page, "Load a backup").click()
    return page.get_by_role("dialog", name="Load a backup")


def choose(page, window, file, name="Choose a file"):
    with page.expect_file_chooser() as chooser:
        button(window, name).click()
    chooser.value.set_files(str(file) if isinstance(file, Path) else file)


def wrong_files(page, window, file, name):
    whole = file.read_text(encoding="utf-8")
    for given, says in ((("holiday.json", b"{}"), "not a Citebase project file"), (("x.json", whole[:len(whole) // 2].encode()), "or it is damaged"),
                        (("x.json", b""), "This file is empty"), (("photo.png", bytes(range(256)) * 9), "not a Citebase project file"),
                        (("x.json", whole.replace('"backup_version": 2', '"backup_version": 9').encode()), "made by a newer version")):
        choose(page, window, {"name": given[0], "mimeType": "application/json", "buffer": given[1]})
        expect(window.get_by_role("alert")).to_contain_text(says)
        expect(button(window, "Choose a file")).to_be_enabled()
    both_looks(page, name + "-wrong-file")
    fingers(page, window)


def stopped_too_late(page, between, base, file):
    """Stop is pressed when the service has just finished, or when nobody can ask it: the page says what is true."""
    held = []

    def finished(route, words):
        if '"finish"' in words and not held:
            held.append(route.fetch())  # done; its answer is still on its way
            return True
        return False

    def finished_and_silent(route, words):
        if '"cancel"' in words:
            route.abort()
            return True
        return finished(route, words)
    for act, says in ((finished, "The project was already added."), (finished_and_silent, "It is not known whether the project was added.")):
        held.clear()
        between.act = act
        window = load_window(page)
        choose(page, window, file)
        button(window, "Load project").click()
        wait_until(page, lambda: held)
        button(window, "Stop loading").click()
        button(window, "Yes, stop loading").click()
        expect(window).to_have_count(0)
        expect(page.locator(".toast2").last).to_contain_text(says, timeout=20_000)
        expect(page.get_by_text("No project was added")).to_have_count(0)
        between.act = None
        if act is finished:  # the list shows it without a reload
            expect(page.get_by_role("list", name="Saved projects").get_by_role("heading")).to_have_text(["Shop Co"])
        projects(page, base)
        page.get_by_label("Rename or delete Shop Co").click()
        button(page, "Delete project").click()
        window = page.get_by_role("dialog", name="Delete project")
        window.get_by_role("textbox").fill("shop")
        button(window, "Delete project").click()
        expect(window).to_have_count(0, timeout=60_000)
        expect(page.get_by_role("heading", name="Add your first website")).to_be_visible()


def wait_until(page, true):
    for _ in range(600):
        if true():
            return
        page.wait_for_timeout(100)
    raise AssertionError("it did not come")


def load(page, between, base, file, name):
    both_looks(page, name + "-empty-account")
    window = load_window(page)
    both_looks(page, name + "-choose")
    window.locator("input[type=file]").evaluate("input => input.dispatchEvent(new Event('cancel', {bubbles: true}))")
    expect(window).to_be_visible()  # no file chosen: the window stays
    wrong_files(page, window, file, name)
    choose(page, window, file)
    expect(window).to_contain_text(re.compile(r"Shop Co\s*3 questions, 3 AI checks, saved on "))
    expect(window.locator(".form-err")).to_have_count(0)
    easy_to_use(window, "Load project")
    both_looks(page, name + "-preview")
    fingers(page, window)

    # Stopped half-way: nothing of it stays.
    held = []

    def slow(route, words):
        if '"number":3' in words:
            held.append(route)
            return True
        return False
    between.act = slow
    button(window, "Load project").click()
    expect(window.get_by_role("progressbar")).not_to_have_attribute("aria-valuenow", "0", timeout=30_000)
    both_looks(page, name + "-loading")
    button(window, "Stop loading").click()
    expect(window).to_contain_text("Stop loading? What was loaded so far is removed.")
    button(window, "Yes, stop loading").click()
    expect(window).to_have_count(0)
    for route in held:
        route.abort()
    expect(page.get_by_text("Loading stopped. No project was added.")).to_be_visible()
    projects(page, base)
    expect(page.get_by_role("heading", name="Add your first website")).to_be_visible()

    stopped_too_late(page, between, base, file)
    between.act = slow

    # Another page opened half-way: the same.
    window = load_window(page)
    choose(page, window, file)
    button(window, "Load project").click()
    expect(window.get_by_role("progressbar")).not_to_have_attribute("aria-valuenow", "0", timeout=30_000)
    with page.expect_response(lambda reply: '"cancel"' in (reply.request.post_data or "")):
        page.evaluate("location.hash = '#/account'")
    expect(window).to_have_count(0)
    for route in held[1:]:
        route.abort()
    projects(page, base)
    expect(page.get_by_role("heading", name="Add your first website")).to_be_visible()

    # The line drops in the middle: the page asks again by itself.
    lost = []

    def drops(route, words):
        if '"number":2' not in words or lost:
            return False
        lost.append(route.fetch())  # it arrived, but its answer got lost
        route.abort()
        return True
    between.act = drops
    window = load_window(page)
    choose(page, window, file)
    button(window, "Load project").click()
    expect(page).to_have_url(base + "/app/#/p/shop/home", timeout=90_000)
    between.act = None
    assert lost
    expect(window).to_have_count(0)
    expect(page.get_by_role("heading", name="Shop Co", exact=True)).to_be_visible()
    page.goto(base + "/app/#/p/shop/outreach")
    expect(page.get_by_text("max@later.example.org").or_(page.get_by_text("later.example.org")).first).to_be_visible(timeout=20_000)


def load_beside(page, base, file, name):
    """The project is still there, and the name is as long as a name can be."""
    projects(page, base)
    both_looks(page, name + "-projects")
    window = load_window(page)
    changed = json.loads(file.read_text(encoding="utf-8"))
    changed["saved_records"]["meta"]["label"] = LONG[:80]
    changed["saved_records"]["speed"] = "damaged"
    choose(page, window, {"name": "x.json", "mimeType": "application/json", "buffer": json.dumps(changed).encode()})
    expect(window).to_contain_text("This project is still on your list. The backup is added beside it as a second project.")
    both_looks(page, name + "-long-name")
    field = window.get_by_label("Project name")
    field.fill("  ")
    button(window, "Load project").click()
    expect(window.get_by_role("alert")).to_contain_text("Give the project a name.")
    field.fill(LONG[:80])
    button(window, "Load project").click()
    expect(window).to_contain_text("were left out: speed checks (1).", timeout=90_000)
    both_looks(page, name + "-left-out")
    button(window, "Open the project").click()
    expect(page).to_have_url(base + "/app/#/p/shop-2/home")
    projects(page, base)
    expect(page.get_by_role("list", name="Saved projects").get_by_role("heading")).to_have_count(2)


def walk(browser, name, options):
    practice, errors = Practice(), []
    practice.setUp()
    engine(rich.fill(practice, big=True))
    before = engine(rich.seen(practice))
    with citebase(practice.account) as base, tempfile.TemporaryDirectory() as folder:
        device = open_device(browser, base, options, errors)
        page = open_page(device, errors)
        page.goto(base + "/app/")
        button(page, "Sign in with Apify").click()
        page.get_by_role("link", name="Allow").click()
        expect(page.get_by_role("heading", name="Your projects")).to_be_visible()
        short = name.split()[-1]
        between = Between(page)
        file = back_up_and_delete(page, between, base, folder, short)
        assert file.stat().st_size > 4_000_000, "larger than one answer can be"
        load(page, between, base, file, short)
        load_beside(page, base, file, short)
        assert not errors, errors
        device.close()
    after = engine(rich.seen(practice))
    for view in ("answers first", "answers third", "business_get", "speed_get", "content_drafts_list", "actions_list", "measured"):
        assert after[view] == before[view], view
    print(f"PASS on {name}: a failed download never deletes; the backup of a large project is saved, the project deleted and loaded again; "
          "wrong files, a stop, a lost answer, a project that is still there and damaged parts are all said and handled")


def main():
    logging.disable(logging.INFO)
    with sync_playwright() as pw, open_browser(pw) as browser:
        for name, options in DEVICES.items():
            walk(browser, name, options)


if __name__ == "__main__":
    main()
