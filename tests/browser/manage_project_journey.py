"""Signed-in journey for managing a project from the dashboard: tracked questions on AI answers › Questions,
brand details in Settings › Project setup, and the AI tool picker in the Run AI check window.

Run through project_work_journey.py, which supplies the page, the in-memory account and the request log.
Nothing here reaches a real service: the paid start is answered by a local fixture.
"""
from pathlib import Path

from playwright.sync_api import expect

from public_ui_journey import fits_viewport

WIDE, PHONE = {"width": 1440, "height": 900}, {"width": 375, "height": 812}


def check_manage_project(page, base, call, ops, shots=None, errors=None):
    project = "bakery"
    first, second = "Which bakery delivers fresh bread?", "Where can I buy sourdough nearby?"
    panel = [{"prompt_id": f"q{i}", "prompt": text, "type": kind, "topic": topic}
             for i, (text, kind, topic) in enumerate([(first, "awareness", "Delivery"), (second, "consideration", "Sourdough")], 1)]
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
    assert (saved[0]["type"], saved[0]["topic"]) == ("awareness", "Delivery") and saved[0]["prompt_id"] != "q1", saved[0]
    assert sent("questions_update")[-1]["edit"] == [{"prompt_id": "q1", "prompt": reworded}]

    # Remove asks once, in the row; Keep changes nothing.
    editor.get_by_role("button", name="Remove question: " + added, exact=True).click()
    keep = editor.get_by_role("button", name="Keep", exact=True)
    expect(keep).to_be_focused()
    keep.click()
    expect(rows).to_have_count(3)
    editor.get_by_role("button", name="Remove question: " + added, exact=True).click()
    expect(editor.get_by_text("Its past answers leave your reports.", exact=True)).to_be_visible()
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
    expect(status).to_have_text("Saved")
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
    expect(status).to_have_text("This list changed somewhere else. It is up to date now. Try again.")
    expect(rows).to_have_text([reworded, second, extra, elsewhere])
    new.fill(late)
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

    # ---- brand details ----
    brand = page.get_by_role("region", name="Brand details")
    expect(brand.get_by_role("heading", name="Bakery", exact=True)).to_be_visible()
    expect(brand).to_contain_text("United Kingdom")
    expect(brand).to_contain_text("Old Bakery")
    brand.get_by_role("button", name="Edit", exact=True).click()
    name = brand.get_by_label("Brand name", exact=True)
    expect(name).to_be_focused()
    name.fill("")
    brand.get_by_role("button", name="Save", exact=True).click()
    expect(brand.get_by_role("status")).to_have_text("Enter your brand name.")
    name.fill("Bakery and Co")
    brand.get_by_role("button", name="Remove name Old Bakery", exact=True).click()
    other = brand.get_by_label("Another name for the brand", exact=True)
    other.fill("The Bakery, Bakery Co")
    other.press("Enter")
    expect(brand.get_by_role("list", name="Other names for the brand").get_by_role("listitem")).to_have_count(2)
    brand.locator("select").select_option("ie")
    brand.get_by_label("Language code").fill("ga")
    shot("brand-details-editing")
    brand.get_by_role("button", name="Save", exact=True).click()
    expect(brand.get_by_role("heading", name="Bakery and Co", exact=True)).to_be_visible()
    expect(brand).to_contain_text("Ireland")
    expect(brand).to_contain_text("The Bakery")
    expect(brand).not_to_contain_text("Old Bakery")
    shot("brand-details")
    page.reload()
    expect(brand.get_by_role("heading", name="Bakery and Co", exact=True)).to_be_visible()
    expect(brand).to_contain_text("Ireland")
    expect(brand).to_contain_text("Bakery Co")
    history = call("get_history", {"project": project})
    assert history["brand"] == {"name": "Bakery and Co", "domain": "bakery.example", "site": "https://bakery.example/",
                                "competitors": ["Rival Bakes"], "aliases": ["The Bakery", "Bakery Co"]}, history["brand"]
    assert history["settings"] == {"country": "ie", "language": "ga", "device": "mobile"}, history["settings"]
    # The first check still shows the one question that was not reworded; the project opens as before.
    assert history["panel_prompts"] == 5 and [(r["snapshot"], r["prompts"]) for r in history["snapshots"]] == [("baseline", 1)]
    page.set_viewport_size(PHONE)
    fits_viewport(page)
    page.set_viewport_size(WIDE)

    # ---- AI tool picker in the Run AI check window ----
    def quotes():
        return [req["arguments"] for req in ops if req["tool"] == "quote_cost" and req["arguments"].get("project") == project]

    page.goto(base + f"/app/#/p/{project}/home")
    page.get_by_role("button", name="Run AI check", exact=True).last.click()
    dialog = page.get_by_role("dialog", name="AI check")
    tools = dialog.get_by_role("group", name="AI tools to ask")
    start = dialog.get_by_role("button", name="Yes, start the paid check")
    expect(start).to_be_enabled()
    # The first price follows the project's first saved check, and the request names no tools.
    assert "platforms" not in quotes()[-1]
    for label, on in (("ChatGPT", True), ("Google AI Overviews", True), ("Perplexity", False), ("Claude", False)):
        box = tools.get_by_label(label, exact=True)
        expect(box).to_be_checked() if on else expect(box).not_to_be_checked()
    asked = len(quotes())
    tools.get_by_label("Perplexity", exact=True).check()
    # The old start button goes at once; the new price is asked for with the ticked tools.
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
    expect(dialog.locator(".runlist li")).to_have_count(1)

    # The start sends exactly the runs that were priced last, each with its own spending cap.
    started = []

    def pretend_start(route):
        started.append((route.request.url, route.request.post_data_json))
        route.fulfill(json={"data": {"id": "tools-fixture"}})

    def still_running(route):
        route.fulfill(json={"data": {"id": "tools-fixture", "status": "RUNNING"}})

    page.context.route("https://api.apify.com/v2/acts/*/runs?*", pretend_start)
    page.context.route("https://api.apify.com/v2/actor-runs/tools-fixture", still_running)
    start.click()
    expect(dialog).to_have_count(0)
    assert len(started) == quoted[0]["times"] == 1, started
    url, body = started[0]
    assert body == quoted[0]["input"] and "maxTotalChargeUsd=" + str(quoted[0]["max_cost_per_run_usd"]) in url, (url, body)
    # Leave no half-finished check behind for the journeys that follow.
    page.goto(base + "/app/#/")
    page.evaluate("sessionStorage.removeItem('cb.pending')")
    page.context.unroute("https://api.apify.com/v2/acts/*/runs?*", pretend_start)
    page.context.unroute("https://api.apify.com/v2/actor-runs/tools-fixture", still_running)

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
    expect(page.get_by_role("region", name="Brand details")).to_contain_text("Sample: sign in to edit")
    expect(page.get_by_role("region", name="Brand details").get_by_role("button", name="Edit")).to_have_count(0)
    assert len(ops) == before, "The sample must not call the service"
    if errors is not None:
        # The one refusal in this journey is the out-of-date list above. Nothing else may have failed.
        assert [e for e in errors if e.startswith("HTTP ")] == ["HTTP 400 " + base + "/run"], errors
        assert all("400" in e and "/run" in e for e in errors), errors
        errors.clear()
    page.goto(base + "/app/#/")
