"""An AI check whose tab is closed: another device shows it running, saves its results once and starts nothing."""

import re

from playwright.sync_api import expect

from public_ui_journey import fits_viewport

PROJECT = "tile-studio"
QUESTIONS = ["Which studio sells handmade tiles?", "Where can I order terracotta tiles?"]
RUNS = "https://api.apify.com/v2/actor-runs/"


def answers():
    return [{"query": question, "platform": "chatgpt", "brand_mentioned": True, "sentiment": "positive",
             "scraped_at": f"2026-12-20T10:0{i}:00Z"} for i, question in enumerate(QUESTIONS)]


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
