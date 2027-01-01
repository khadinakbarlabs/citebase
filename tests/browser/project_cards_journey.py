"""Projects page cards: rename and delete one project in place. A project with no questions starts from the editor."""

import re
from unittest import mock

from playwright.sync_api import expect

from public_ui_journey import fits_viewport

EMPTY, QUESTION = "lantern-shop", "Which shop sells paper lanterns?"
DRAFT = "beacon-shop"
WIDE, PHONE = {"width": 1440, "height": 900}, {"width": 375, "height": 812}
SMALL = {"width": 320, "height": 700}
ARROW = "e => getComputedStyle(e, '::before').content"


def check_directory_layout(page, name):
    """Cards line up with the bar above them and stand on the page itself, not in a box; the table fits too."""
    directory = page.get_by_role("region", name="Project directory")
    cards = directory.get_by_role("list", name="Saved projects")
    for size in (WIDE, PHONE, SMALL):
        page.set_viewport_size(size)
        directory.get_by_role("button", name="Cards", exact=True).click()
        expect(cards).to_be_visible()
        fits_viewport(page)
        panel, grid, bar = directory.bounding_box(), cards.bounding_box(), directory.locator(".portfolio-toolbar").bounding_box()
        expect(directory.locator(".portfolio-filter-bar")).to_have_count(0)  # the number tiles became one line of words
        assert abs(grid["x"] - bar["x"]) < 1.5, (name, size, grid, bar)
        assert abs(grid["x"] + grid["width"] - bar["x"] - bar["width"]) < 1.5, (name, size, grid, bar)
        assert abs(grid["x"] - panel["x"]) < 1.5, (name, size, "the list has no box, so nothing stands between it and the page")
        look = directory.evaluate("e => { const s = getComputedStyle(e); return [s.borderTopWidth, s.backgroundColor] }")
        assert look == ["0px", "rgba(0, 0, 0, 0)"], (name, size, look)
        directory.get_by_role("button", name="Table", exact=True).click()
        expect(directory.get_by_role("table", name="Saved projects")).to_be_visible()
        expect(cards).to_be_hidden()
        fits_viewport(page)
    directory.get_by_role("button", name="Cards", exact=True).click()
    page.set_viewport_size(WIDE)


def check_project_cards(page, base, call, ops, shots=None):
    call("save_results", {"project": EMPTY, "brand": {"name": "Lantern Shop", "site": "https://lantern.example/"}})
    call("save_results", {"project": "old-kiln", "brand": {"name": "Old Kiln"}})

    def shot(name, part=None):
        for size in (WIDE, PHONE):
            page.set_viewport_size(size)
            page.wait_for_timeout(700)
            fits_viewport(page)
            if name == "project-card-menu":
                button = page.locator(".pc-tools[open] > summary").bounding_box()
                gap = part.bounding_box()["y"] - button["y"] - button["height"]
                assert 0 <= gap < 12, f"the menu opens right under its button, not {gap}px away"
            if shots:
                if part is not None:
                    part.scroll_into_view_if_needed()
                page.screenshot(path=str(shots / f"{name}-{size['width']}.png"))
        page.set_viewport_size(WIDE)

    check_card_menu(page, base, ops, shot)
    check_empty_questions(page, base, call, ops, shot)
    check_draft_questions(page, base, call, ops, shot)


def check_card_menu(page, base, ops, shot):
    def work(operation):
        return [r["arguments"] for r in ops if r["tool"] == "project_work" and r["arguments"]["operation"] == operation
                and r["arguments"]["project"] == "old-kiln"]

    page.set_viewport_size(WIDE)
    page.goto(base + "/app/#/")
    directory = page.get_by_role("region", name="Project directory")
    directory.get_by_role("button", name="Cards", exact=True).click()
    cards = directory.get_by_role("list", name="Saved projects")

    def menu(name):
        card = cards.locator(".pc", has=page.get_by_role("heading", name=name, exact=True))
        card.get_by_label("Rename or delete " + name).click()
        return card.locator(".project-tool-list")

    check_directory_layout(page, "signed in")
    # Opening the menu does not open the project; Escape and a click elsewhere close it.
    items = menu("Old Kiln")
    expect(items.get_by_role("button")).to_have_text(["Rename", "Delete project"])
    assert page.url == base + "/app/#/"
    shot("project-card-menu", items)
    page.keyboard.press("Escape")
    expect(items).to_be_hidden()
    menu("Old Kiln")
    menu("Lantern Shop")
    expect(items).to_be_hidden()
    page.keyboard.press("Escape")

    menu("Old Kiln").get_by_role("button", name="Rename").click()
    dialog = page.get_by_role("dialog", name="Rename project")
    dialog.get_by_label("Project name").fill("New Kiln")
    dialog.get_by_role("button", name="Save", exact=True).click()
    expect(cards.get_by_role("heading", name="New Kiln", exact=True)).to_be_visible()
    expect(cards.get_by_role("heading", name="Old Kiln", exact=True)).to_have_count(0)
    assert [r["data"] for r in work("project_rename")] == [{"name": "New Kiln"}]

    menu("New Kiln").get_by_role("button", name="Delete project").click()
    dialog = page.get_by_role("dialog", name="Delete project")
    confirm = dialog.get_by_role("button", name="Delete project", exact=True)
    expect(confirm).to_be_disabled()
    dialog.get_by_role("textbox").fill("old-kiln")
    confirm.click()
    expect(dialog).to_have_count(0)
    expect(cards.get_by_role("heading", name="New Kiln", exact=True)).to_have_count(0)
    expect(cards.get_by_role("heading", name="Lantern Shop", exact=True)).to_be_visible()
    assert page.url == base + "/app/#/" and len(work("project_delete")) == 1

    # The sample keeps plain cards: there is nothing to rename or delete there.
    page.goto(base + "/app/?demo=1#/")
    expect(page.get_by_role("list", name="Saved projects")).to_be_visible()
    expect(page.locator(".pc-tools")).to_have_count(0)
    check_directory_layout(page, "sample")


def check_empty_questions(page, base, call, ops, shot):
    page.goto(base + f"/app/#/p/{EMPTY}/answers/questions")
    editor = page.get_by_role("region", name="Tracked questions")
    expect(editor).to_contain_text("No questions yet. Add your first one above.")
    expect(page.get_by_text("Add the questions your buyers ask AI")).to_have_count(0)
    shot("no-questions-editor")
    before = len(ops)
    editor.get_by_label("New question", exact=True).fill(QUESTION)
    editor.get_by_role("button", name="Add question", exact=True).click()
    expect(editor.get_by_role("status")).to_have_text("Saved")
    expect(editor.get_by_label("questions used", exact=False)).to_have_text("1 of 50")
    # The next step shows at once, and it starts nothing by itself.
    expect(page.get_by_role("heading", name="1 question saved")).to_be_visible()
    expect(page.get_by_role("button", name=re.compile("Run AI check")).last).to_be_visible()
    assert {r["arguments"]["operation"] for r in ops[before:] if r["tool"] == "project_work"} >= {"questions_update"}
    assert not [r for r in ops[before:] if r["tool"] in {"quote_cost", "import_ai_results"}]
    state = call("project_work", {"project": EMPTY, "operation": "onboarding_get", "data": {}})["result"]
    assert [q["prompt"] for q in state["questions"]] == [QUESTION]
    shot("first-question-added", page.get_by_role("heading", name="1 question saved"))
    call("project_work", {"project": EMPTY, "operation": "project_delete", "data": {"confirm": EMPTY}})


def check_draft_questions(page, base, call, ops, shot):
    """Questions setup drafted from the website are not tracked until the person keeps them, and the page says so."""
    import work_onboarding  # the caller puts connector/ on the path before this runs

    def setup(operation, data):
        return call("project_work", {"project": DRAFT, "operation": operation, "data": data})["result"]

    call("save_results", {"project": DRAFT, "brand": {"name": "Beacon Shop", "site": "https://beacon.example/"}})
    website = [{"url": "https://beacon.example/", "title": "Paper lanterns for shops", "h1": ["Paper lanterns"],
                "h2": [], "keywords": "paper lanterns, garden lanterns", "description": "Paper lanterns for shops."}]
    with mock.patch.object(work_onboarding, "site_pages", return_value=website):
        drafted = [q["prompt"] for q in setup("onboarding_suggest", {"revision": 0})["questions"]]
    assert drafted
    page.goto(base + f"/app/#/p/{DRAFT}/answers/questions")
    editor = page.get_by_role("region", name="Tracked questions")
    expect(editor).to_contain_text("Suggested from your website. Not saved yet.")
    expect(editor.get_by_label("questions used", exact=False)).to_have_text("0 of 50")
    expect(editor.get_by_role("list", name="Questions not saved yet").get_by_role("listitem")).to_have_count(len(drafted))
    expect(page.get_by_role("heading", name=re.compile("questions? saved"))).to_have_count(0)
    shot("draft-questions")
    before = len(ops)
    editor.get_by_role("button", name=re.compile("^Save th")).click()
    expect(editor.get_by_role("status")).to_have_text("Saved")
    expect(editor.locator(".qe-draft")).to_have_count(0)
    expect(editor.get_by_label("questions used", exact=False)).to_have_text(f"{len(drafted)} of 50")
    expect(page.get_by_role("heading", name=re.compile("questions? saved"))).to_be_visible()
    assert not [r for r in ops[before:] if r["tool"] in {"quote_cost", "import_ai_results"}]
    state = setup("onboarding_get", {})
    assert state["questions_saved"] is True and [q["prompt"] for q in state["questions"]] == drafted
    setup("project_delete", {"confirm": DRAFT})


def check_follow_up_retry(page, base, shots=None):
    """Outreach: follow-ups that cannot be read are named, with a retry. The sites stay on the page."""
    def refuse(route):
        body = route.request.post_data_json or {}
        if (body.get("arguments") or {}).get("operation") == "outreach_queue":
            route.fulfill(json={"ok": False, "error": "Storage did not answer."})
        else:
            route.fallback()

    page.route(base + "/run", refuse)
    page.goto(base + "/app/#/p/clinic/outreach")
    failed = page.get_by_role("alert").filter(has_text="Could not load your follow-ups")
    expect(failed).to_be_visible()
    mark = page.get_by_label("How sending works")
    for size in (WIDE, PHONE):
        page.set_viewport_size(size)
        page.wait_for_timeout(500)
        fits_viewport(page)
        # The round "?" is only a mark: no arrow above it, and a circle at every size.
        assert mark.evaluate(ARROW) == "none"
        box = mark.bounding_box()
        assert abs(box["width"] - box["height"]) < 1, (size, box)
        if shots:
            failed.scroll_into_view_if_needed()
            page.screenshot(path=str(shots / f"follow-ups-retry-{size['width']}.png"))
    page.set_viewport_size(WIDE)
    page.unroute(base + "/run", refuse)
    failed.get_by_role("button", name="Try again").click()
    expect(failed).to_have_count(0)


def check_replies_retry(page, base, shots=None):
    """Connections: replies that cannot be read are named, with a retry. They never read as "not used yet"."""
    def refuse(route):
        body = route.request.post_data_json or {}
        if (body.get("arguments") or {}).get("operation") == "prospects_list":
            route.fulfill(json={"ok": False, "error": "Storage did not answer."})
        else:
            route.fallback()

    # Every sign-in service is switched off here: only the replies card is under test.
    services = re.compile(re.escape(base) + r"/api/[a-z]+/(\?.*)?$")
    page.route(services, lambda route: route.fulfill(json={"configured": False}))
    page.route(base + "/run", refuse)
    page.goto(base + "/app/#/p/clinic/settings/connections")
    card = page.locator('[data-connection="replies"]')
    failed = card.get_by_role("alert")
    expect(failed).to_contain_text("Couldn’t load your replies.")
    expect(card.locator(".cn-badge")).to_have_attribute("aria-label", "Couldn’t check")
    for size in (WIDE, PHONE):
        page.set_viewport_size(size)
        page.wait_for_timeout(500)
        fits_viewport(page)
        if shots:
            failed.scroll_into_view_if_needed()
            page.screenshot(path=str(shots / f"connections-replies-retry-{size['width']}.png"))
    page.set_viewport_size(WIDE)
    page.unroute(base + "/run", refuse)
    failed.get_by_role("button", name="Try again").click()
    expect(failed).to_have_count(0)
    expect(card.locator(".cn-badge")).not_to_have_attribute("aria-label", "Couldn’t check")
    # A real fold on the same page keeps its arrow.
    fold = page.locator(".cn-detail details > summary").first
    assert fold.evaluate(ARROW) == '""'
    page.unroute(services)
