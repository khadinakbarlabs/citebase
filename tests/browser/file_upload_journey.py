"""A visits file, an access log and a fact check, all done on the page with the real service behind it.

Part of project_work_journey.py: the practice server, its fake Apify account and the page come from there."""
from playwright.sync_api import expect

LOG = '203.0.113.7 - - [%02d/Dec/2026:10:00:00 +0000] "GET /pricing HTTP/1.1" %d 512 "-" "%s"\n'
FORMULA = '=HYPERLINK("http://sheet.example")'


def file(name, text, encoding="utf-8"):
    return {"name": name, "mimeType": "text/plain", "buffer": text.encode(encoding)}


def check_files(new_page, base, call, answered, errors, shots=None):
    """`answered` is a project whose last AI check kept its answers word for word."""
    project = "upload-tiles"
    call("save_results", {"project": project, "brand": {"name": "Tile Studio", "domain": "tiles.example"}})
    page = new_page()
    page.context.route("**/api/google/", lambda route: route.fulfill(json={"configured": False, "connected": False}))
    page.goto(base + f"/app/#/p/{project}/google/traffic")
    window = page.locator("dialog[open]")

    page.get_by_role("button", name="Choose a file", exact=True).first.click()
    expect(window).to_contain_text("The file itself is not kept.")
    window.locator("input[type=file]").set_input_files(file("visits.csv", "name,price\nfoo,3\n"))
    expect(window).to_contain_text("This does not look like an access log.")
    window.locator("input[type=file]").set_input_files(file("access.log", LOG % (18, 403, "GPTBot/1.1") + LOG % (20, 200, "OAI-SearchBot/1.0")))
    expect(window).to_contain_text("2 AI and search bots asked for your pages 2 times")
    saved = call("get_history", {"project": project})
    assert not saved["ai_bot_visits"], "nothing is saved before the press"
    window.get_by_role("button", name="Save these counts", exact=True).click()
    expect(window).to_have_count(0)
    expect(page.locator("main")).to_contain_text("From your server log")
    assert {b["bot"] for b in call("get_history", {"project": project})["ai_bot_visits"]["bots"]} == {"GPTBot", "OAI-SearchBot"}

    # Written by Excel (UTF-16, tabs), with a date that has two readings and a formula in a cell.
    page.get_by_role("button", name="Choose a file", exact=True).last.click()
    window.locator("input[type=file]").set_input_files(file("visits.csv",
        f"Session source\tDate\tSessions\nchatgpt.com\t03/04/2026\t12\n{FORMULA}\t05/04/2026\t9\ngoogle\t05/04/2026\t90\n", "utf-16"))
    expect(window).to_contain_text("What does “03/04/2026” mean in your file?")
    window.get_by_role("button", name="3 April 2026", exact=True).click()
    expect(window).to_contain_text("AI assistants sent 12 of the 111 visits in this file.")
    expect(window).to_contain_text(FORMULA)
    if shots:
        window.screenshot(path=str(shots / "file-upload.png"))
    window.get_by_role("button", name="Save these visits", exact=True).click()
    expect(window).to_have_count(0)
    traffic = call("get_history", {"project": project})["ai_traffic"]
    assert (traffic["ai_visits"], traffic["by_month"][0]["month"]) == (12, "2026-04"), traffic
    expect(page.get_by_role("button", name="Add a newer file", exact=True)).to_have_count(2)

    page.goto(base + f"/app/#/p/{answered}/answers")
    page.get_by_text("Is what AI says about you true?", exact=True).click()
    page.get_by_role("button", name="Check the answers", exact=True).click()
    window.locator("summary").first.click()
    window.get_by_role("button", name="Check a sentence", exact=True).first.click()
    window.get_by_label("False", exact=True).check()
    window.get_by_label("Page that shows it").fill("https://tiles.example/about")
    window.get_by_label("What that page says").fill("Open since 2015.")
    window.get_by_role("button", name="Save this check", exact=True).click()
    expect(window).to_contain_text("False · Tile Studio sells handmade tiles.")
    if shots:
        window.screenshot(path=str(shots / "fact-check.png"))
    window.get_by_role("button", name="Close", exact=True).last.click()
    expect(page.locator("main")).to_contain_text("0 true · 1 false · 0 not clear")
    page.context.close()
    # The service refuses two files here, once each: a table that is no log, and a date with two readings.
    refused = [e for e in errors if e.startswith("HTTP 400 ") and e.endswith("/run")]
    assert len(refused) == 2 and not [e for e in errors if "/run" not in e], errors
    print("PASS an access log and a visits file are checked, shown and saved on the page; a sentence AI said is marked false with its source")
