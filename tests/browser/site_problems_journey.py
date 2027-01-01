"""Offline browser journey: what a website check found, with its pages and proof, in the same words before and after saving;
a site that could not be read, an address that forwards, and scores that were counted in two ways.

The account and the service code are the real ones. The check itself is made up here, in the shape the service sends.
Run like project_work_journey.py. Set CITEBASE_SCREENSHOTS to a folder to keep pictures."""
import os
from pathlib import Path

import project_work_journey as dashboard
from playwright.sync_api import expect
from public_ui_journey import fits_viewport
from setup_journey import section

SITE = "https://oak-and-ember.example"
WIDTHS = (1440, 375, 320)
CODE = "<img src=x onerror=alert(1)>"
FIX_TITLES = "Give each page listed here its own title that names what only that page offers."
UNIQUE = "Several pages share the same title"


class JourneyComplete(Exception):
    pass


def problem(check, level, pages, fix, urls=(), found=(), **more):
    return {"check": check, "level": level, "area": "on-page", "detail": "", "money": False, "critical": False, "pages": pages,
            "how_to_fix": fix, "example_urls": [SITE + u for u in urls], "found": [{"url": SITE + u, "text": t} for u, t in found], **more}


AUDIT = {
    "site": SITE, "status": "ok", "headline": "", "health_score": 48, "score_version": 2, "pages_checked": 30,
    "subscores": {"technical": 52, "on-page": 41, "ai-search": 60}, "counts": {"fail": 2, "warn": 2, "pass": 9},
    "notes": [{"kind": "few_pages", "text": "Your site has only a few pages, so one problem moves this score a lot."}],
    "problems": [
        problem("Site hidden from search engines", "fail", None, "Turn off the setting that hides your site from search engines.", critical=True, area="technical"),
        problem("Unique title tags", "fail", 22, FIX_TITLES, [f"/stoves/model-{i}" for i in range(1, 16)],
                [("/stoves/model-1", "Stoves | Oak and Ember"), ("/stoves/model-2", CODE)], money=True),
        problem("About, contact, privacy and terms pages", "warn", None, "Add the missing page and link it at the bottom of your site.", names=["privacy"], area="technical"),
        problem("Image alt text", "warn", 1, "Describe each picture in a few plain words.", ["/kaminöfen"], [("/kaminöfen", "ofen.jpg")]),
    ],
    "passed": ["HTTP redirects to HTTPS", "XML sitemap reachable"],
}
BLOCKED = {"site": SITE, "status": "unreadable", "headline": "The site could not be read: it answered with a robot check (403).", "health_score": None, "score_version": 2,
           "unreadable_kind": "robot_check", "pages_checked": 0, "subscores": {}, "counts": {"fail": 1, "warn": 0, "pass": 0}, "notes": [], "passed": [],
           "problems": [problem("Site could not be read", "fail", None, "", area="technical")]}


class Checks:
    """The made-up check in the place of the real one: in the answer of a new check and in the saved project."""
    def __init__(self, page, base):
        self.audit, self.older = AUDIT, []
        page.route(base + "/run", self.handle)

    def handle(self, route):
        body = route.request.post_data_json or {}
        tool = body.get("tool")
        if tool == "audit_site":
            route.fulfill(json={"ok": True, "result": {**self.audit, "business": None}})
        elif tool == "get_history" and (body.get("arguments") or {}).get("project") == "oak":
            reply = route.fetch()
            answer = reply.json()
            seen = {**self.audit, "date": "2026-12-26"}
            answer["result"].update(latest_audit=seen, site_changes={"since": "2026-11-20", "fixed": [], "new": ["Unique title tags"], "still_open": []},
                                    audits=self.older + [{k: seen.get(k) for k in ("date", "health_score", "score_version", "subscores", "status")}])
            route.fulfill(response=reply, json=answer)
        else:
            route.fallback()


def walk(page, base, call, ops):
    folder = os.environ.get("CITEBASE_SCREENSHOTS")
    checks = Checks(page, base)
    main = page.locator("main")

    def at_each_width(name, target=None, full=True):
        for width in WIDTHS:
            page.set_viewport_size({"width": width, "height": 900})
            fits_viewport(page)
            if folder:
                page.wait_for_timeout(1300)
                path = str(Path(folder) / f"{name}-{width}.png")
                if target:
                    target.screenshot(path=path)
                else:
                    page.screenshot(path=path, full_page=full)
        page.set_viewport_size({"width": 1440, "height": 900})

    page.set_viewport_size({"width": 1440, "height": 900})

    # Before saving: the report of a new project.
    page.goto(base + "/app/#/new")
    dialog = page.get_by_role("dialog", name="New project")
    dialog.get_by_label("Website address").fill("oak-and-ember.example.")
    dialog.get_by_role("button", name="Audit my website").click()
    expect(dialog.get_by_role("button", name="Save and set up the AI check")).to_be_visible(timeout=15_000)
    first = section(dialog, "All fixes")  # the verdict shows three; the row holds them all, in the same order
    titles = first.locator(".su-problem h4")
    expect(titles.nth(0)).to_contain_text("Fix now", timeout=15_000)
    before = [t.split("Fix ")[0].strip() for t in titles.all_inner_texts()]
    assert before[1] == UNIQUE, before
    expect(first).to_contain_text("Your site has no privacy page")
    expect(first).to_contain_text(FIX_TITLES)
    first.locator("summary", has_text="22 pages").click()
    expect(first).to_contain_text("Stoves | Oak and Ember")
    expect(first).to_contain_text(CODE)
    expect(first).to_contain_text("Showing 15 of 22 pages.")
    expect(dialog).to_contain_text("so one problem moves this score a lot")
    at_each_width("1-setup-report", first)
    page.keyboard.press("Escape")

    # After saving: the same titles in the same order on Site fixes.
    call("save_results", {"project": "oak", "brand": {"name": "Oak and Ember", "site": SITE, "domain": "oak-and-ember.example"}})
    page.goto(base + "/app/#/p/oak/site")
    findings = page.get_by_role("region", name="Audit findings")
    rows = findings.locator("details.audit-finding")
    expect(rows).to_have_count(4)
    after = [t.replace("Buyer page", "").strip() for t in rows.locator("summary strong").all_inner_texts()]
    assert after == before, (before, after)
    expect(findings).to_contain_text("4 findings · 1 to fix now")
    unique = rows.nth(1)
    unique.locator("summary").click()
    expect(unique).to_contain_text(FIX_TITLES)
    expect(unique.locator(".sf-pages li")).to_have_count(15)
    expect(unique).to_contain_text(CODE)
    assert page.locator("main img[src=x]").count() == 0, "text from a website became a picture"
    rows.nth(3).locator("summary").click()
    expect(rows.nth(3).get_by_role("link", name="oak-and-ember.example/kaminöfen")).to_be_visible()
    at_each_width("2-site-fixes")

    # A problem becomes one to-do, under the same title, wherever it is asked for.
    unique.get_by_role("button", name="Add to your To-do").click()
    expect(unique.get_by_role("link", name="In your to-dos")).to_be_focused()
    saved = call("project_work", {"project": "oak", "operation": "actions_list"})["result"]["actions"]
    assert [(a["title"], a["finding_id"]) for a in saved] == [(UNIQUE, "audit/unique-title-tags")], saved
    call("project_work", {"project": "oak", "operation": "action_save", "data": {"id": saved[0]["id"], "expected_revision": saved[0]["revision"], "status": "done"}})
    page.reload()
    unique = findings.locator("details.audit-finding").nth(1)
    unique.locator("summary").click()
    expect(unique).to_contain_text("You marked this as done, but the last check still found it.")
    unique.get_by_role("button", name="Open the to-do again").click()
    expect(unique.get_by_role("link", name="In your to-dos")).to_be_visible()
    again = call("project_work", {"project": "oak", "operation": "actions_list"})["result"]["actions"]
    assert [(a["id"], a["status"]) for a in again] == [(saved[0]["id"], "open")], again
    # On the To-do page the job is there once, as a to-do, and its way back opens this very problem.
    page.goto(base + "/app/#/p/oak/home/todo")
    mine = page.locator(f'article[data-record-id="{saved[0]["id"]}"]')
    mine.get_by_role("button", name="Details").click()
    expect(page.locator("#main").get_by_role("heading", name=UNIQUE, level=3)).to_have_count(1)
    at_each_width("2-to-do")
    mine.get_by_role("link", name="Open original finding").click()
    expect(page).to_have_url(base + "/app/#/p/oak/site?problem=Unique%20title%20tags")
    unique = findings.locator("details.audit-finding").nth(1)
    expect(unique.locator("summary").first).to_be_focused()
    expect(unique.locator("summary").first).to_be_in_viewport()
    expect(unique).to_contain_text(FIX_TITLES)
    # An old link to a problem that is gone says so and keeps the page.
    page.goto(base + "/app/#/p/oak/site?problem=No%20such%20problem")
    expect(page.get_by_text("Your latest site check no longer finds this problem.")).to_be_visible()
    expect(findings.locator("details.audit-finding")).to_have_count(4)
    page.goto(base + "/app/#/p/oak/site")
    expect(page.get_by_text("Your latest site check no longer finds this problem.")).to_have_count(0)

    # An older check was counted another way: no arrow, no line, no list of what changed.
    checks.older = [{"date": "2026-11-20", "health_score": 84, "subscores": {"technical": 90, "on-page": 80}}]
    page.reload()
    expect(main).to_contain_text("Counted in a new way since Dec 26")
    expect(main).not_to_contain_text("Previous score")
    expect(main).not_to_contain_text("Changes since")
    at_each_width("3-two-ways-of-counting")
    page.goto(base + "/app/#/p/oak/home")
    expect(main).to_contain_text("Counted in a new way since Dec 26")
    expect(main).not_to_contain_text("36 pts")
    expect(main).to_contain_text(before[0])
    at_each_width("4-home")

    # The site could not be read: what was seen and what to do, and no score.
    checks.audit = BLOCKED
    page.goto(base + "/app/#/p/oak/site")
    page.reload()
    seen = page.get_by_role("region", name="Site could not be read")
    expect(seen.get_by_role("heading", name="A robot check stopped Citebase")).to_be_visible()
    expect(seen).to_contain_text("Ask your host or security service")
    expect(main.locator(".audit-score")).to_have_count(0)
    expect(main).not_to_contain_text("403")
    at_each_width("5-not-read")
    page.goto(base + "/app/#/p/oak/home")
    expect(main).to_contain_text("Not read")
    at_each_width("6-home-not-read")
    page.goto(base + "/app/#/new")
    dialog.get_by_label("Website address").fill("smoke-and-soot.example")
    dialog.get_by_role("button", name="Audit my website").click()
    dialog.get_by_role("button", name="Replace it").click()  # the report left open at the start is still kept
    expect(dialog.get_by_role("heading", name="A robot check stopped Citebase")).to_be_focused(timeout=15_000)
    expect(dialog).to_contain_text("smoke-and-soot.example")
    at_each_width("7-setup-not-read", full=False)
    print("PASS a website check says the same before and after saving, with its pages and proof; an unread site has no score; two ways of counting are never compared, at 1440, 375 and 320px")
    raise JourneyComplete


if __name__ == "__main__":
    dashboard.check_portfolio = walk
    for name in ("check_public_journey", "check_signin", "check_demo_setup", "check_demo_queue", "check_full_view", "check_share_report"):
        setattr(dashboard, name, lambda *a, **k: None)  # covered by project_work_journey.py
    dashboard.check_account_billing = lambda *a, **k: None
    try:
        dashboard.main()
    except JourneyComplete:
        pass
