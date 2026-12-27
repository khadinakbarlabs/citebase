"""An AI check whose tab is closed: another device shows it running, saves its results once and starts nothing.
And a running check that a person stops: only its own runs end, and the answers that came back are saved."""

import re

from playwright.sync_api import expect

from public_ui_journey import fits_viewport

PROJECT = "tile-studio"
QUESTIONS = ["Which studio sells handmade tiles?", "Where can I order terracotta tiles?"]
RUNS = "https://api.apify.com/v2/actor-runs/"


def answers(hour=10):
    return [{"query": question, "platform": "chatgpt", "brand_mentioned": True, "sentiment": "positive", "ai_response_summary": "Tile Studio sells handmade tiles. It opened in 2019.",
             "scraped_at": f"2026-12-20T{hour}:0{i}:00Z"} for i, question in enumerate(QUESTIONS)]


def check_saved_check(new_page, base, call, ops, be, shots=None):
    call("save_results", {"project": PROJECT, "brand": {"name": "Tile Studio", "domain": "tiles.example"},
                          "settings": {"country": "gb", "language": "en"},
                          "panel": [{"prompt_id": f"q{i}", "prompt": q, "type": "consideration"}
                                    for i, q in enumerate(QUESTIONS, start=1)]})
    started, status = [], ["RUNNING"]

    def start(route):
        saved = call("project_work", {"project": PROJECT, "operation": "check_job_get"})["result"]
        assert saved["job"]["runs"] == [run["id"] for run in started], "each accepted run is saved before the next start"
        run = {"id": f"closedTabRun{len(started):05d}", "defaultDatasetId": f"closedTabData{len(started):04d}"}
        started.append(run)
        route.fulfill(json={"data": run})

    def state(route):
        ident = route.request.url.rsplit("/", 1)[-1]
        route.fulfill(json={"data": {**next(r for r in started if r["id"] == ident), "status": status[0]}})

    def device():
        page = new_page()
        page.context.route("https://api.apify.com/v2/acts/*/runs?*", start)
        page.context.route(RUNS + "closedTabRun*", state)
        return page

    def imports():
        return [req["arguments"] for req in ops if req["tool"] == "import_ai_results"
                and req["arguments"]["project"] == PROJECT]

    first = device()
    first.goto(base + f"/app/#/p/{PROJECT}/home")
    first.get_by_role("button", name="Run AI check", exact=True).last.click()
    dialog = first.get_by_role("dialog", name="AI check")
    dialog.get_by_role("button", name="Start the AI check").click()
    expect(dialog).to_have_count(0)
    expect(first.get_by_text("Checking AI tools", exact=False).first).to_be_visible()
    first.context.close()   # the tab and everything it remembered are gone
    first = len(started)
    assert first >= 1

    second = device()
    second.goto(base + f"/app/#/p/{PROJECT}/home")
    box = second.locator(".livebox")
    expect(box).to_contain_text("Checking AI tools")
    assert not imports()
    for width, height in ((1440, 900), (375, 812)):
        second.set_viewport_size({"width": width, "height": height})
        fits_viewport(second)
        # Nothing is saved while no dashboard is open, and the page says so.
        expect(box).to_contain_text("the results are saved while this project is open")
        if shots:
            second.wait_for_timeout(1200)
            second.screenshot(path=str(shots / f"check-other-device-{width}.png"))
    # A check that is already recorded cannot be started again from this device.
    second.get_by_role("button", name="Run AI check", exact=True).last.click()
    prior = second.get_by_role("dialog", name="Previous AI check")
    expect(prior).to_contain_text("This project already has a check in progress.")
    expect(prior.get_by_role("link", name=started[0]["id"])).to_be_visible()
    prior.get_by_role("button", name="Close").last.click()

    status[0] = "SUCCEEDED"
    for run in started:
        be.datasets[run["defaultDatasetId"]] = answers()
    second.reload()
    expect(second.locator(".livebox")).to_contain_text("AI check finished")
    expect(second.get_by_text(re.compile("Saved as AI check"))).to_have_count(0, timeout=6000)
    third = device()
    third.goto(base + f"/app/#/p/{PROJECT}/home")
    expect(third.get_by_role("region", name="AI recommends you")).not_to_contain_text("Not yet")
    expect(third.locator(".livebox")).to_have_count(0)
    assert len(started) == first, "no second start"
    assert [sorted(r["dataset_ids"]) for r in imports()] == [sorted(r["defaultDatasetId"] for r in started)]
    assert call("project_work", {"project": PROJECT, "operation": "check_job_get"})["result"]["job"] is None
    history = call("get_history", {"project": PROJECT})
    assert [r["snapshot"] for r in history["snapshots"]] == ["baseline"], history["snapshots"]
    second.context.close()
    third.context.close()


def check_stopped_check(new_page, base, call, ops, be, shots=None):
    project = "stopped-tiles"
    call("save_results", {"project": project, "brand": {"name": "Tile Studio", "domain": "tiles.example"},
                          "settings": {"country": "gb", "language": "en"},
                          "panel": [{"prompt_id": f"q{i}", "prompt": q, "type": "consideration"}
                                    for i, q in enumerate(QUESTIONS, start=1)]})
    started, stopped = [], []

    def start(route):
        run = {"id": f"stoppedRun{len(started):07d}", "defaultDatasetId": f"stoppedData{len(started):06d}", "status": "RUNNING"}
        started.append(run)
        route.fulfill(json={"data": run})

    def state(route):
        parts = route.request.url.split("?")[0].split("/actor-runs/")[1].split("/")
        run = next(r for r in started if r["id"] == parts[0])
        if len(parts) > 1:
            assert route.request.method == "POST" and parts[1] == "abort", route.request.url
            stopped.append(run["id"])
            run["status"] = "ABORTING"
        route.fulfill(json={"data": run})

    page = new_page()
    page.context.route("https://api.apify.com/v2/acts/*/runs?*", start)
    page.context.route(RUNS + "stoppedRun*", state)
    page.context.route(RUNS + "stoppedRun*/abort*", state)
    page.goto(base + f"/app/#/p/{project}/home")
    page.get_by_role("button", name="Run AI check", exact=True).last.click()
    dialog = page.get_by_role("dialog", name="AI check")
    dialog.get_by_role("radio", name="3 times").check()
    expect(dialog).to_contain_text("Each question is asked 3 times.")
    dialog.get_by_role("button", name="Start the AI check").click()
    box = page.locator(".livebox")
    expect(box).to_contain_text("Checking AI tools")
    expect(box.get_by_role("link", name="check your own website")).to_have_attribute("href", f"#/p/{project}/site")
    assert len(started) >= 3, started
    # The first run is finished, the second was half way, the others have nothing yet.
    started[0]["status"] = "SUCCEEDED"
    for run, found in zip(started, [answers(), answers(11)[:1]] + [[]] * len(started)):
        be.datasets[run["defaultDatasetId"]] = found
    for width, height in ((1440, 900), (375, 812)):
        page.set_viewport_size({"width": width, "height": height})
        fits_viewport(page)
        if shots:
            page.screenshot(path=str(shots / f"check-running-{width}.png"))
    box.get_by_role("button", name="Stop this check").click()
    ask = page.get_by_role("dialog", name="Stop this AI check?")
    expect(ask).to_contain_text("Answers that already came back are kept and saved.")
    if shots:
        page.screenshot(path=str(shots / "check-stop.png"))
    assert not stopped, "the first press only asks"
    ask.get_by_role("button", name="Stop this check").click()
    expect(ask).to_have_count(0)
    expect(box).to_contain_text("Stopping the AI check")
    assert sorted(stopped) == sorted(r["id"] for r in started[1:]), "only its own runs that still go"
    for run in started[1:]:
        run["status"] = "ABORTED"
    page.reload()
    expect(page.locator(".livebox")).to_contain_text("The answers that came back are saved as AI check")
    history = call("get_history", {"project": project})
    assert [r["snapshot"] for r in history["snapshots"]] == ["baseline"], history["snapshots"]
    asked = call("get_history", {"project": project, "answer_review": {"snapshot": "baseline", "offset": 0}})["answer_review"]
    assert asked["answers_with_text"] + asked["missing_text"] == 3, asked  # two from the finished run and the one the stopped run already had
    assert call("project_work", {"project": project, "operation": "check_job_get"})["result"]["job"] is None
    page.context.close()
