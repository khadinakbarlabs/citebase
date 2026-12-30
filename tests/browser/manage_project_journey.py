"""Signed-in journey for managing a project from the dashboard: tracked questions on AI answers › Questions,
brand details in Settings › Project setup, and the AI tool picker in the Run AI check window. A second part
covers competitors on AI answers › Competitors, keywords on Google › Keywords and a failed to-do read.

Run through project_work_journey.py, which supplies the page, the in-memory account and the request log.
Nothing here reaches a real service: the start of a check is answered by a local fixture.
"""
import os
import re
from pathlib import Path

from playwright.sync_api import expect

from public_ui_journey import fits_viewport, press_ai_check

WIDE, PHONE = {"width": 1440, "height": 900}, {"width": 375, "height": 812}


def check_manage_project(page, base, call, ops, shots=None, errors=None):
    project = "bakery"
    first, second = "Which bakery delivers fresh bread?", "Where can I buy sourdough nearby?"
    panel = [{"prompt_id": f"q{i}", "prompt": text, "type": kind, "topic": topic}
             for i, (text, kind, topic) in enumerate([(first, "awareness", "Croissants"), (second, "consideration", "Sourdough")], 1)]
    call("save_results", {
        "project": project, "panel": panel, "settings": {"country": "gb", "language": "en", "device": "mobile"},
        "brand": {"name": "Bakery", "domain": "bakery.example", "site": "https://bakery.example/",
                  "competitors": ["Rival Bakes"], "aliases": ["Old Bakery"]},
        "runs": [{"snapshot": "baseline", "prompt_id": q["prompt_id"], "platform": engine, "recommended": False}
                 for q in panel for engine in ("chatgpt", "google-aio")]})

    def setup():
        return call("project_work", {"project": project, "operation": "onboarding_get", "data": {}})["result"]

    def sent(operation):
        return [req["arguments"]["data"] for req in ops if req["tool"] == "project_work"
                and req["arguments"]["project"] == project and req["arguments"]["operation"] == operation]

    def shot(name):
        if not shots:
            return
        for label, size in (("1440", WIDE), ("375", PHONE)):
            page.set_viewport_size(size)
            page.wait_for_timeout(250)
            page.screenshot(path=str(Path(shots) / f"{name}-{label}.png"), full_page=False)
        page.set_viewport_size(WIDE)

    page.set_viewport_size(WIDE)

    # ---- tracked questions on the Questions page ----
    page.goto(base + f"/app/#/p/{project}/answers/questions")
    editor = page.get_by_role("region", name="Tracked questions")
    rows = editor.get_by_role("list", name="Tracked questions").get_by_role("listitem")
    count = editor.get_by_label("questions used", exact=False)
    status = editor.get_by_role("status")
    new = editor.get_by_label("New question", exact=True)
    expect(count).to_have_text("2 of 50")
    expect(rows).to_have_text([first, second])

    # Add one: a short one is refused on the page, a full one is saved and the field is ready for the next.
    new.fill("short")
    editor.get_by_role("button", name="Add question", exact=True).click()
    expect(status).to_have_text("Write a full question of at least 8 characters.")
    added = "Who bakes gluten free bread?"
    new.fill(added)
    new.press("Enter")
    expect(status).to_have_text("Saved")
    expect(count).to_have_text("3 of 50")
    expect(rows).to_have_text([first, second, added])
    expect(new).to_be_focused()
    expect(new).to_have_value("")

    # Reword the first one: it stays first, keeps its type and topic, and gets a new ID.
    editor.get_by_role("button", name="Edit question: " + first, exact=True).click()
    wording = editor.get_by_label("New wording for: " + first, exact=True)
    expect(wording).to_be_focused()
    expect(editor.get_by_text("New wording starts fresh in reports.", exact=True)).to_be_visible()
    reworded = "Which bakery delivers fresh bread on Sundays?"
    wording.fill(reworded)
    shot("questions-editing")
    wording.press("Enter")
    expect(status).to_have_text("Saved")
    expect(rows).to_have_text([reworded, second, added])
    expect(editor.get_by_role("button", name="Edit question: " + reworded, exact=True)).to_be_focused()
    saved = setup()["questions"]
    assert [q["prompt"] for q in saved] == [reworded, second, added], saved
    assert (saved[0]["type"], saved[0]["topic"]) == ("awareness", "Croissants") and saved[0]["prompt_id"] != "q1", saved[0]
    assert sent("questions_update")[-1]["edit"] == [{"prompt_id": "q1", "prompt": reworded}]

    # Remove asks once, in the row; Keep changes nothing.
    editor.get_by_role("button", name="Remove question: " + added, exact=True).click()
    keep = editor.get_by_role("button", name="Keep", exact=True)
    expect(keep).to_be_focused()
    keep.click()
    expect(rows).to_have_count(3)
    editor.get_by_role("button", name="Remove question: " + added, exact=True).click()
    expect(editor.get_by_text("The next check leaves it out. Older results stay as they were.", exact=True)).to_be_visible()
    editor.get_by_role("button", name="Yes, remove: " + added, exact=True).click()
    expect(status).to_have_text("Saved")
    expect(count).to_have_text("2 of 50")
    expect(rows).to_have_text([reworded, second])

    # Paste several: copies and too-short lines are counted and left out.
    editor.get_by_role("button", name="Paste several", exact=True).click()
    pasted = editor.get_by_label("Questions, one per line", exact=True)
    expect(pasted).to_be_focused()
    extra = "Which bakery makes birthday cakes?"
    pasted.fill("\n".join([second.upper(), "tiny", extra, ""]))
    expect(editor.get_by_text("1 to add · 1 already tracked · 1 too short or long", exact=True)).to_be_visible()
    editor.get_by_role("button", name="Add 1", exact=True).click()
    expect(status).to_have_text("Saved 1. 1 line is still in the box, not added.")
    expect(pasted).to_have_value("tiny")
    pasted.fill("")
    expect(rows).to_have_text([reworded, second, extra])
    shot("questions")

    # A reload shows the saved list, not a remembered one.
    page.reload()
    expect(count).to_have_text("3 of 50")
    expect(rows).to_have_text([reworded, second, extra])

    # The list changed somewhere else (another tab or an assistant): the page reloads it and says so.
    elsewhere = "Which bakery opens before seven?"
    call("project_work", {"project": project, "operation": "questions_update",
                          "data": {"revision": setup()["revision"], "add": [elsewhere]}})
    late = "Which bakery sells rye bread?"
    new.fill(late)
    new.press("Enter")
    expect(status).to_have_text("This list changed somewhere else. It is up to date now. Your text is still here. Try again.")
    expect(rows).to_have_text([reworded, second, extra, elsewhere])
    expect(new).to_have_value(late)
    new.press("Enter")
    expect(status).to_have_text("Saved")
    expect(count).to_have_text("5 of 50")
    assert [q["prompt"] for q in setup()["questions"]] == [reworded, second, extra, elsewhere, late]
    page.set_viewport_size(PHONE)
    fits_viewport(page)
    page.set_viewport_size(WIDE)

    # Project setup shows the same editor with the same saved list.
    page.goto(base + f"/app/#/p/{project}/settings/setup?step=research")
    expect(page.get_by_role("region", name="Tracked questions").get_by_label("questions used", exact=False)).to_have_text("5 of 50")

    # ---- the business: name, other names, country and language, each corrected in place and saved at once ----
    about = page.get_by_role("region", name="About this website")
    fact = lambda key: about.locator(f'[data-fact="{key}"]')
    expect(fact("name")).to_contain_text("Bakery")
    expect(fact("country")).to_contain_text("United Kingdom")
    expect(fact("other_names")).to_contain_text("Old Bakery")
    about.get_by_role("button", name="Edit name").click()
    name = about.get_by_role("textbox", name="Name", exact=True)
    expect(name).to_be_focused()
    name.fill("")
    name.press("Enter")
    expect(about.get_by_role("alert").filter(has_text="Your business needs a name.")).to_be_visible()
    name.fill("Bakery and Co")
    shot("brand-details-editing")
    name.press("Enter")
    expect(fact("name")).to_contain_text("Bakery and Co")
    about.get_by_role("button", name="Edit other names").click()
    about.get_by_role("textbox", name="Other names").fill("The Bakery, Bakery Co, the bakery")
    about.get_by_role("textbox", name="Other names").press("Enter")
    expect(fact("other_names")).to_contain_text("The Bakery, Bakery Co")
    for key, label, choice in (("country", "Country", "Ireland"), ("language", "Language", "Irish")):
        about.get_by_role("button", name=f"Edit {key}").click()
        about.get_by_role("combobox", name=label).select_option(label=choice)
        fact(key).get_by_role("button", name="Save", exact=True).click()
        expect(fact(key).get_by_role("combobox")).to_have_count(0)
        expect(fact(key)).to_contain_text(choice)
    expect(fact("other_names")).not_to_contain_text("Old Bakery")
    shot("brand-details")
    page.reload()
    expect(fact("name")).to_contain_text("Bakery and Co")
    expect(fact("country")).to_contain_text("Ireland")
    expect(fact("other_names")).to_contain_text("Bakery Co")
    history = call("get_history", {"project": project})
    assert history["brand"] == {"name": "Bakery and Co", "domain": "bakery.example", "site": "https://bakery.example/",
                                "competitors": ["Rival Bakes"], "aliases": ["The Bakery", "Bakery Co"]}, history["brand"]
    assert history["settings"] == {"country": "ie", "language": "ga", "device": "mobile"}, history["settings"]
    # The first check keeps the number it had with both questions it asked; the project opens as before.
    assert history["panel_prompts"] == 5 and [(r["snapshot"], r["prompts"]) for r in history["snapshots"]] == [("baseline", 2)], history["snapshots"]
    page.set_viewport_size(PHONE)
    fits_viewport(page)
    page.set_viewport_size(WIDE)

    # ---- AI tool picker in the Run AI check window ----
    def quotes():
        return [req["arguments"] for req in ops if req["tool"] == "quote_cost" and req["arguments"].get("project") == project]

    page.goto(base + f"/app/#/p/{project}/home")
    press_ai_check(page)
    dialog = page.get_by_role("dialog", name="AI check")
    tools = dialog.get_by_role("group", name="AI tools to ask")
    start = dialog.get_by_role("button", name="Start the AI check")
    expect(start).to_be_enabled()
    # The first plan follows the project's first saved check, and the request names no tools.
    assert "platforms" not in quotes()[-1]
    for label, on in (("ChatGPT", True), ("Google AI Overviews", True), ("Perplexity", False), ("Claude", False)):
        box = tools.get_by_label(label, exact=True)
        expect(box).to_be_checked() if on else expect(box).not_to_be_checked()
    asked = len(quotes())
    tools.get_by_label("Perplexity", exact=True).check()
    # The old start button goes at once; the new plan is asked for with the ticked tools.
    expect(start).to_have_count(0)
    expect(start).to_be_enabled()
    assert len(quotes()) == asked + 1 and quotes()[-1]["platforms"] == ["chatgpt", "google-aio", "perplexity"], quotes()[-1]
    expect(dialog.get_by_text("Different AI tools than your first check. Totals may not compare.", exact=True)).to_be_visible()
    shot("ai-check-tools")
    for label in ("ChatGPT", "Google AI Overviews", "Perplexity"):
        tools.get_by_label(label, exact=True).uncheck()
    expect(dialog.get_by_text("Pick at least one AI tool.", exact=True)).to_be_visible()
    expect(start).to_have_count(0)
    tools.get_by_label("ChatGPT", exact=True).check()
    expect(start).to_be_enabled()
    assert quotes()[-1]["platforms"] == ["chatgpt"], quotes()[-1]
    quoted = call("quote_cost", {"pack": "ai_check_pilot", "project": project, "platforms": ["chatgpt"]})["ready_runs"]
    assert len(quoted) == 1 and quoted[0]["input"]["platforms"] == ["chatgpt"], quoted
    asks = quoted[0]["input"]["customQueries"]
    expect(dialog.locator(".check-questions li")).to_have_text(asks)
    expect(dialog.locator(".check-count")).to_have_text(f"Up to {len(asks)} answer{'' if len(asks) == 1 else 's'} from 1 AI tool")

    # The start sends exactly the runs that were planned last, each with its own cap.
    started = []

    def pretend_start(route):
        started.append((route.request.url, route.request.post_data_json))
        route.fulfill(json={"data": {"id": "toolsFixtureRun01"}})

    def still_running(route):
        route.fulfill(json={"data": {"id": "toolsFixtureRun01", "status": "RUNNING"}})

    page.context.route("https://api.apify.com/v2/acts/*/runs?*", pretend_start)
    page.context.route("https://api.apify.com/v2/actor-runs/toolsFixtureRun01", still_running)
    start.click()
    expect(dialog).to_have_count(0)
    assert len(started) == quoted[0]["times"] == 1, started
    url, body = started[0]
    assert body == quoted[0]["input"] and "maxTotalChargeUsd=" + str(quoted[0]["max_cost_per_run_usd"]) in url, (url, body)
    # Leave no half-finished check behind for the journeys that follow.
    page.goto(base + "/app/#/")
    page.evaluate("sessionStorage.removeItem('cb.pending')")
    saved = call("project_work", {"project": project, "operation": "check_job_get"})["result"]
    assert saved["job"]["runs"] == ["toolsFixtureRun01"] and saved["job"]["start_state"] is None, saved
    call("project_work", {"project": project, "operation": "check_job_clear",
                          "data": {"at": saved["job"]["at"], "expected_revision": saved["revision"]}})
    page.context.unroute("https://api.apify.com/v2/acts/*/runs?*", pretend_start)
    page.context.unroute("https://api.apify.com/v2/actor-runs/toolsFixtureRun01", still_running)

    # ---- the sample: suggestions add on screen only, and the page says nothing was saved ----
    before = len(ops)
    page.goto(base + "/app/?demo=1#/p/acme-payroll/answers/questions")
    sample = page.get_by_role("region", name="Tracked questions")
    total = sample.get_by_label("questions used", exact=False)
    expect(total).to_have_text("14 of 50")
    sample.get_by_role("list", name="Suggested questions").get_by_role("button").first.click()
    expect(sample.get_by_role("status")).to_have_text("Practice only. Sign in to save.")
    expect(total).to_have_text("15 of 50")
    page.goto(base + "/app/?demo=1#/p/acme-payroll/settings/setup")
    about = page.get_by_role("region", name="About this website")
    expect(about).to_contain_text("Sample: sign in to edit your own")
    expect(about.get_by_role("button")).to_have_count(0)
    assert len(ops) == before, "The sample must not call the service"
    if errors is not None:
        # The one refusal in this journey is the out-of-date list above. Nothing else may have failed.
        assert [e for e in errors if e.startswith("HTTP ")] == ["HTTP 400 " + base + "/run"], errors
        assert all("400" in e and "/run" in e for e in errors), errors
        errors.clear()
    page.goto(base + "/app/#/")


def check_rivals_keywords(page, base, call, ops, shots=None, errors=None):
    """Competitors and keywords are managed in place, load back after a reload and never change the tracked
    questions; a to-do list that cannot be read says so. Uses the bakery project made by check_manage_project."""
    project = "bakery"
    shots = shots or os.environ.get("CITEBASE_SCREENSHOTS")
    if shots:
        Path(shots).mkdir(parents=True, exist_ok=True)

    def work(operation, data=None):
        return call("project_work", {"project": project, "operation": operation, "data": data or {}})["result"]

    def setup():
        return work("onboarding_get")

    def sent(operation):
        return [req["arguments"]["data"] for req in ops if req["tool"] == "project_work"
                and req["arguments"]["project"] == project and req["arguments"]["operation"] == operation]

    def shot(name, part):
        if not shots:
            return
        for close in page.locator(".toast-x").all():
            close.click()
        for label, size in (("1440", WIDE), ("375", PHONE)):
            page.set_viewport_size(size)
            part.scroll_into_view_if_needed()
            page.wait_for_timeout(400)
            page.screenshot(path=str(Path(shots) / f"{name}-{label}.png"), full_page=False)
        page.set_viewport_size(WIDE)

    def tracked(state, key, field):
        return [row[field] for row in state[key] if row.get("selected")]

    page.set_viewport_size(WIDE)
    questions = setup()["questions"]
    assert len(questions) == 5, questions

    # ---- competitors ----
    page.goto(base + f"/app/#/p/{project}/answers/competitors")
    card = page.locator(".cx-list")
    rows = card.get_by_role("list", name="Your competitors").get_by_role("listitem")
    # The count is a small pill, "1 of 20", and its label says what is counted: "1 of 20 competitors tracked".
    count = card.get_by_label(re.compile(r"^\d+ of 20 competitors tracked$"))
    status = card.get_by_role("status")
    name = card.get_by_label("Competitor name", exact=True)
    site = card.get_by_label("Competitor website", exact=True)
    add = card.get_by_role("button", name="Add competitor", exact=True)
    expect(count).to_have_text("1 of 20")
    expect(rows).to_have_count(1)
    expect(rows.first).to_contain_text("Rival Bakes")
    # No rival has an AI share yet, so there is no ranking, no row marked as yours and no "You" mark above the list.
    expect(page.locator(".leaderboard")).to_have_count(0)
    expect(card.locator(".cx-you-head")).to_have_count(0)

    # Add: a one-letter name and a name already listed are refused on the page; a full one is saved with its website.
    name.fill("R")
    add.click()
    expect(card.get_by_role("alert")).to_have_text("Write the competitor’s name.")
    name.fill("rival bakes")
    add.click()
    expect(card.get_by_role("alert")).to_have_text("rival bakes is already on the list.")
    name.fill("Crust  & Co")
    site.fill("https://www.crustco.com/shop")
    site.press("Enter")
    expect(count).to_have_text("2 of 20")
    expect(rows).to_have_count(2)
    crust = rows.filter(has_text="Crust & Co")
    expect(crust.get_by_role("link", name="crustco.com")).to_have_attribute("href", "https://crustco.com")
    expect(name).to_be_focused()
    expect(name).to_have_value("")
    assert sent("onboarding_save")[-1]["competitors"] == ["Rival Bakes", "Crust & Co"]
    shot("competitors", card)

    # Rename and change the website in the row. Escape throws nothing away, Cancel does; Save keeps the row's place and focus.
    card.get_by_role("button", name="Edit competitor: Crust & Co", exact=True).click()
    new_name = card.get_by_label("Name for Crust & Co", exact=True)
    expect(new_name).to_be_focused()
    new_name.fill("Something else")
    new_name.press("Escape")
    expect(new_name).to_have_value("Something else")
    card.get_by_role("form", name="Edit Crust & Co").get_by_role("button", name="Cancel").click()
    expect(card.get_by_role("button", name="Edit competitor: Crust & Co", exact=True)).to_be_focused()
    expect(rows.filter(has_text="Something else")).to_have_count(0)
    card.get_by_role("button", name="Edit competitor: Crust & Co", exact=True).click()
    new_name.fill("Rival Bakes")
    new_name.press("Enter")
    expect(card.get_by_role("form", name="Edit Crust & Co").get_by_role("alert")).to_have_text("Rival Bakes is already on the list.")
    new_name.fill("Crust and Company")
    card.get_by_label("Website for Crust & Co", exact=True).fill("crustbakery.com")
    shot("competitors-renaming", card)
    card.get_by_role("button", name="Save", exact=True).click()
    renamed = rows.filter(has_text="Crust and Company")
    expect(renamed.get_by_role("link", name="crustbakery.com")).to_be_visible()
    expect(card.get_by_role("button", name="Edit competitor: Crust and Company", exact=True)).to_be_focused()
    assert sent("onboarding_save")[-1] == {
        "revision": sent("onboarding_save")[-1]["revision"], "step": "competitors",
        "rename": {"Crust & Co": "Crust and Company"}, "competitor_domains": {"Crust and Company": "crustbakery.com"}}

    # Pause keeps the row and takes it out of the count; remove asks once in the row and says what stays.
    card.get_by_role("switch", name="Track Rival Bakes in AI checks", exact=True).uncheck(force=True)
    expect(count).to_have_text("1 of 20")
    expect(rows).to_have_count(2)
    card.get_by_role("button", name="Remove competitor: Rival Bakes", exact=True).click()
    keep = card.get_by_role("button", name="Keep", exact=True)
    expect(keep).to_be_focused()
    expect(card.get_by_text("Past results stay saved.", exact=True)).to_be_visible()
    shot("competitors-removing", card)
    keep.click()
    expect(rows).to_have_count(2)
    card.get_by_role("button", name="Remove competitor: Rival Bakes", exact=True).click()
    card.get_by_role("button", name="Yes, remove: Rival Bakes", exact=True).click()
    expect(rows).to_have_count(1)
    expect(rows.first).to_contain_text("Crust and Company")
    assert sent("onboarding_save")[-1]["remove"] == ["Rival Bakes"]

    # A reload shows the saved list, and the project's own record has the same names.
    page.reload()
    expect(count).to_have_text("1 of 20")
    expect(rows).to_have_count(1)
    expect(rows.first).to_contain_text("Crust and Company")
    expect(rows.first.get_by_role("link", name="crustbakery.com")).to_be_visible()
    saved = setup()
    assert [(r["name"], r["domain"], r["selected"]) for r in saved["competitors"]] == [("Crust and Company", "crustbakery.com", True)], saved["competitors"]
    assert call("get_history", {"project": project})["brand"]["competitors"] == ["Crust and Company"]

    # The list changed somewhere else: the page shows the saved list, keeps what was typed and asks again.
    work("onboarding_save", {"revision": saved["revision"], "step": "competitors", "competitors": ["Crust and Company", "Elsewhere Bakes"]})
    name.fill("Late Loaf")
    add.click()
    expect(status).to_have_text("This list changed somewhere else. It is up to date now. Your text is still here. Try again.")
    expect(rows).to_have_count(2)
    expect(name).to_have_value("Late Loaf")
    add.click()
    expect(count).to_have_text("3 of 20")
    assert tracked(setup(), "competitors", "name") == ["Crust and Company", "Elsewhere Bakes", "Late Loaf"]
    page.set_viewport_size(PHONE)
    fits_viewport(page)
    page.set_viewport_size(WIDE)

    # ---- keywords ----
    stage = setup()["stage"]
    page.goto(base + f"/app/#/p/{project}/google/keywords")
    expect(page.get_by_role("navigation", name="Google sections").get_by_role("link", name="Keywords")).to_have_attribute("aria-current", "page")
    editor = page.get_by_role("region", name="Keywords", exact=True)
    words = editor.get_by_role("list", name="Keywords", exact=True).get_by_role("listitem")
    used = editor.get_by_label("keywords used", exact=False)
    said = editor.get_by_role("status")
    new = editor.get_by_label("New keyword", exact=True)
    expect(used).to_have_text("2 of 20")
    expect(words).to_have_text(["Croissants", "Sourdough"])

    new.fill("x")
    editor.get_by_role("button", name="Add keyword", exact=True).click()
    expect(said).to_have_text("Write a keyword of at least 2 characters.")
    new.fill("fresh bread  delivery")
    new.press("Enter")
    expect(said).to_have_text("Saved")
    expect(used).to_have_text("3 of 20")
    expect(words).to_have_text(["Croissants", "Sourdough", "fresh bread delivery"])
    expect(new).to_be_focused()
    assert sent("onboarding_save")[-1] == {"revision": sent("onboarding_save")[-1]["revision"], "step": "terms", "manage": True,
                                          "terms": ["Croissants", "Sourdough", "fresh bread delivery"]}

    # Paste several: copies and too-short lines are counted and left out.
    editor.get_by_role("button", name="Paste several", exact=True).click()
    pasted = editor.get_by_label("Keywords, one per line", exact=True)
    expect(pasted).to_be_focused()
    pasted.fill("rye bread\nSOURDOUGH\nx")
    expect(editor.get_by_text("1 to add · 1 already listed · 1 too short or long", exact=True)).to_be_visible()
    editor.get_by_role("button", name="Add 1", exact=True).click()
    expect(said).to_have_text("Saved 1. 1 line is still in the box, not added.")
    expect(pasted).to_have_value("x")
    pasted.fill("")
    expect(words).to_have_text(["Croissants", "Sourdough", "fresh bread delivery", "rye bread"])

    # Remove: a keyword the project found comes back as a suggestion with one-tap Add; a typed one just goes.
    editor.get_by_role("button", name="Remove keyword: Croissants", exact=True).click()
    expect(said).to_have_text("Saved")
    expect(words).to_have_text(["Sourdough", "fresh bread delivery", "rye bread"])
    ideas = editor.get_by_role("list", name="Suggested keywords").get_by_role("button")
    expect(ideas).to_have_text(["Croissants"])
    editor.get_by_role("button", name="Remove keyword: rye bread", exact=True).click()
    expect(words).to_have_text(["Sourdough", "fresh bread delivery"])
    expect(ideas).to_have_text(["Croissants"])
    shot("keywords", editor)
    ideas.first.click()
    expect(said).to_have_text("Saved")
    expect(words).to_have_text(["Croissants", "Sourdough", "fresh bread delivery"])
    expect(editor.get_by_role("list", name="Suggested keywords")).to_have_count(0)

    # A reload shows the saved keywords. The tracked questions and the guided setup step did not move.
    page.reload()
    expect(used).to_have_text("3 of 20")
    expect(words).to_have_text(["Croissants", "Sourdough", "fresh bread delivery"])
    after = setup()
    assert tracked(after, "terms", "term") == ["Croissants", "Sourdough", "fresh bread delivery"], after["terms"]
    assert after["questions"] == questions and after["stage"] == stage, (after["stage"], stage)
    assert call("get_history", {"project": project})["panel_prompts"] == 5
    assert work("research_get")["terms"] == ["Croissants", "Sourdough", "fresh bread delivery"]
    page.set_viewport_size(PHONE)
    fits_viewport(page)
    page.set_viewport_size(WIDE)

    # The Questions tile and the editor counter show the same number of tracked questions.
    page.goto(base + f"/app/#/p/{project}/answers/questions")
    expect(page.get_by_role("region", name="Tracked questions").get_by_label("questions used", exact=False)).to_have_text("5 of 50")
    expect(page.locator('[data-tile="questions"]')).to_contain_text("5")

    # ---- to-dos: one-click Reopen, and a failed read is an error with a retry, never an empty list ----
    todo = work("action_save", {"title": "Add opening hours to the home page"})["action"]
    work("action_save", {"id": todo["id"], "expected_revision": todo["revision"], "status": "done"})
    page.goto(base + f"/app/#/p/{project}/home/todo")
    item = page.locator("article.todo-item").filter(has_text="Add opening hours to the home page")
    page.locator("summary", has_text="Done and dismissed").click()
    item.get_by_role("button", name="Reopen", exact=True).click()
    expect(page.get_by_text("Back on the list", exact=True).last).to_be_visible()
    expect(item.get_by_role("button", name="Reopen", exact=True)).to_have_count(0)
    assert [a["status"] for a in work("actions_list")["actions"] if a["id"] == todo["id"]] == ["open"]

    def no_todos(route):
        body = route.request.post_data_json or {}
        if (body.get("arguments") or {}).get("operation") == "actions_list":
            route.fulfill(status=500, json={"error": {"message": "Storage did not answer."}})
        else:
            route.continue_()

    page.context.route(base + "/run", no_todos)
    page.reload()
    failed = page.get_by_role("alert").filter(has_text="Could not load your to-dos")
    expect(failed).to_be_visible()
    expect(page.get_by_text("Nothing is open", exact=False)).to_have_count(0)
    expect(page.locator(".p-verdict-text")).to_have_text("Your to-dos could not be loaded just now.")
    shot("todo-retry", failed)
    page.set_viewport_size(PHONE)
    fits_viewport(page)
    page.set_viewport_size(WIDE)
    page.context.unroute(base + "/run", no_todos)
    failed.get_by_role("button", name="Try again", exact=True).click()
    expect(item).to_be_visible()
    expect(failed).to_have_count(0)

    # ---- the sample: both lists change on screen only, and the page says nothing was saved ----
    before = len(ops)
    page.goto(base + "/app/?demo=1#/p/acme-payroll/google/keywords")
    sample = page.get_by_role("region", name="Keywords", exact=True)
    sample.get_by_label("New keyword", exact=True).fill("payroll for restaurants")
    sample.get_by_role("button", name="Add keyword", exact=True).click()
    expect(sample.get_by_role("status")).to_have_text("Practice only. Sign in to save.")
    expect(sample.get_by_role("list", name="Keywords", exact=True)).to_contain_text("payroll for restaurants")
    page.goto(base + "/app/?demo=1#/p/acme-payroll/answers/competitors")
    # The ranking shows, your own row is marked, every bar stands on the same scale and no bar, number or letter tile covers a name.
    # The ranking draws its bars on wide screens only; the list of rivals under it has a bar for every rival at every width.
    ranking = page.locator(".leaderboard")
    expect(ranking.get_by_role("row")).to_have_count(6)
    expect(ranking.locator("tr.is-you")).to_have_count(1)
    expect(ranking.locator("tr.is-you")).to_contain_text("Acme Payroll")
    for width in (1366, 375):
        page.set_viewport_size({"width": width, "height": 860})
        placed = page.evaluate("""() => { const box = el => el.getBoundingClientRect(), track = el => { const b = box(el); return [Math.round(b.left), Math.round(b.width)]; };
            const meet = (a, b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
            const words = el => { const r = document.createRange(); r.selectNodeContents(el); return r.getBoundingClientRect(); };
            const rows = [...document.querySelectorAll('.leaderboard tbody tr:not(.is-you)')], drawn = el => el.getClientRects().length > 0;
            const bars = rows.map(r => r.querySelector('.board-track')).filter(drawn), tiles = [...document.querySelectorAll('.cx-grid .cx-tile')];
            return {tracks: bars.map(track), widths: bars.map(b => box(b.querySelector('.board-bar')).width),
              list: [...document.querySelectorAll('.cx-grid .cx-bar-track')].map(track), fills: [...document.querySelectorAll('.cx-grid .cx-bar-fill')].map(f => box(f).width),
              covered: rows.filter(r => { const name = words(r.querySelector('th')); return [...r.querySelectorAll('.board-track, td.n, .board-val')].filter(drawn).some(n => meet(name, n.matches('.board-track') ? box(n) : words(n))); }).length
                + tiles.filter(t => box(t.querySelector('.jr-badge')).right > box(t.querySelector('.cx-name')).left).length}; }""")
        assert len(placed["tracks"]) == (4 if width > 640 else 0) and all(t == placed["tracks"][0] for t in placed["tracks"]) and not placed["covered"], (width, placed)
        assert len(placed["list"]) == 5 and all(t == placed["list"][0] for t in placed["list"]), (width, placed)
        assert len(placed["fills"]) == 4 and all(width > 2 for width in placed["widths"] + placed["fills"]), ("a bar is empty", width, placed)
    page.set_viewport_size(WIDE)
    sample = page.locator(".cx-list")
    sample.get_by_label("Competitor name", exact=True).fill("Practice Rival")
    sample.get_by_role("button", name="Add competitor", exact=True).click()
    expect(sample.get_by_role("status")).to_have_text("Practice only. Sign in to save.")
    expect(sample.get_by_role("list", name="Your competitors")).to_contain_text("Practice Rival")
    assert len(ops) == before, "The sample must not call the service"
    if errors is not None:
        # The refusals in this part are the out-of-date competitor list and the to-do reads that were made to fail.
        http = [e for e in errors if e.startswith("HTTP ")]
        assert http and http[0] == "HTTP 400 " + base + "/run" and set(http[1:]) == {"HTTP 500 " + base + "/run"}, errors
        assert all(("400" in e or "500" in e) and "/run" in e for e in errors), errors
        errors.clear()
    page.goto(base + "/app/#/")
