"""Project comparison, saved audits and duplicate-safe creation through the dashboard."""

import json
import re

from playwright.sync_api import expect

from public_ui_journey import fits_viewport
from setup_journey import audit_website


def check_portfolio(page, base, call, ops):
    brand = {"name": "Harbor Studio", "site": "https://harbor.example"}
    audit = {
        "site": brand["site"], "status": "partial", "health_score": 61, "pages_checked": 3,
        "subscores": {"technical": 55, "on-page": 67}, "counts": {"fail": 1, "warn": 1, "pass": 3},
        "problems": [
            {"check": "Page titles", "level": "fail", "area": "on-page", "detail": "A page has no title.",
             "example_urls": ["https://harbor.example/services"]},
            {"check": "Slow HTML", "level": "warn", "area": "technical", "detail": "The home page was slow."},
        ],
        "passed": ["HTTPS"],
    }
    call("save_results", {"project": "harbor-example", "brand": brand, "audit": audit})
    call("save_results", {"project": "beacon-studio", "brand": {"name": "Beacon Studio"}})
    page.goto(base + "/app/#/")
    directory = page.get_by_role("region", name="Project directory")
    cards = directory.get_by_role("list", name="Saved projects")
    expect(cards.get_by_role("heading", name="Harbor Studio", exact=True)).to_be_visible()
    expect(cards.get_by_role("link", name=re.compile(r"^Open Harbor Studio\. Site health 61 of 100"))).to_be_visible()
    expect(cards.get_by_role("button", name="Add a new project")).to_be_visible()
    directory.get_by_role("button", name="Table", exact=True).click()
    search = directory.get_by_role("searchbox", name="Find a project")
    search.fill("Studio")
    projects = directory.get_by_role("rowheader")
    expect(projects).to_have_count(2)
    directory.get_by_label("Sort projects").select_option("name")
    expect(projects.first).to_contain_text("Beacon Studio")
    directory.get_by_label("Sort projects").select_option("health")
    expect(projects.first).to_contain_text("Harbor Studio")
    directory.get_by_role("button", name="No site audit", exact=False).click()
    expect(projects).to_have_count(1)
    expect(projects.first).to_contain_text("Beacon Studio")
    search.fill("no-matching-project")
    directory.get_by_role("button", name="Clear filters").click()
    expect(search).to_have_value("")
    harbor = directory.get_by_role("row").filter(has=page.get_by_role("link", name="Harbor Studio", exact=True))
    expect(harbor).to_contain_text("61")
    page.set_viewport_size({"width": 390, "height": 844})
    fits_viewport(page)
    harbor.get_by_role("link", name="Site audit", exact=True).press("Enter")
    expect(page).to_have_url(base + "/app/#/p/harbor-example/site")
    findings = page.get_by_role("region", name="Audit findings")
    expect(findings.get_by_text("Page titles", exact=True)).to_be_visible()
    findings.get_by_text("Page titles", exact=True).click()
    expect(findings.get_by_role("link", name="harbor.example/services")).to_have_attribute(
        "href", "https://harbor.example/services"
    )
    findings.get_by_label("Filter findings").select_option("warn")
    expect(findings.get_by_text("Page titles", exact=True)).to_have_count(0)
    expect(findings.get_by_text("Slow HTML", exact=True)).to_be_visible()
    expect(page.get_by_text("Partial coverage", exact=True)).to_be_visible()
    fits_viewport(page)

    offset = len(ops)
    page.get_by_role("button", name="Run site audit", exact=True).click()
    dialog = page.get_by_role("dialog", name="Site audit")
    dialog.get_by_role("spinbutton", name="Maximum pages", exact=True).fill("2")
    assert not any(req["tool"] == "audit_site" for req in ops[offset:])
    dialog.get_by_role("button", name="Start audit").press("Enter")
    expect(dialog.get_by_role("button", name="View site audit")).to_be_enabled()
    assert [req["arguments"] for req in ops[offset:] if req["tool"] == "audit_site"] == [
        {"project": "harbor-example", "url": "https://harbor.example/", "max_pages": 2}
    ]
    dialog.get_by_role("button", name="View site audit").click()
    page.goto(base + "/app/#/")
    page.get_by_role("button", name="+ New project", exact=True).click()
    form = page.get_by_role("dialog", name="New project")
    offset = len(ops)
    form.get_by_label("Website address").fill("harbor.example")
    form.get_by_label("Website address").press("Enter")
    # The website is saved already: say so before anything is read, and open that project.
    expect(form.get_by_text("harbor.example is already saved as Harbor Studio.", exact=True)).to_be_visible()
    expect(form.get_by_role("button", name="Add it again")).to_be_visible()
    assert not any(req["tool"] in {"save_results", "audit_site"} for req in ops[offset:])
    form.get_by_role("button", name="Open it").click()
    expect(page).to_have_url(base + "/app/#/p/harbor-example/home")
    expect(page.get_by_role("heading", name="Harbor Studio", exact=True)).to_be_visible()
    check_interrupted_creation(page, base, call, ops)
    check_rename_and_delete(page, base, call, ops)
    check_older_actor(page, base, ops)
    check_audit_billing(page.context, base)
    page.set_viewport_size({"width": 1366, "height": 900})


def check_rename_and_delete(page, base, call, ops):
    """Project tools: rename shows everywhere at once; delete needs the typed name, survives a failure, then leaves."""
    def work(operation):
        return [r["arguments"] for r in ops[offset:] if r["tool"] == "project_work"
                and r["arguments"]["operation"] == operation]

    def tool(label):
        page.locator("details.project-tools summary").click()
        page.locator("details.project-tools").get_by_role("button", name=label, exact=True).click()

    page.goto(base + "/app/#/p/beacon-studio/home")
    expect(page.get_by_role("heading", name="Beacon Studio", exact=True, level=1)).to_be_visible()
    offset = len(ops)
    tool("Rename")
    dialog = page.get_by_role("dialog", name="Rename project")
    name = dialog.get_by_label("Project name")
    expect(name).to_have_value("Beacon Studio")
    name.fill("   ")
    dialog.get_by_role("button", name="Save", exact=True).click()
    expect(dialog.get_by_role("alert")).to_have_text("Type a name.")
    assert not work("project_rename")
    name.fill("Beacon Lighthouse")
    name.press("Enter")
    expect(page.get_by_role("dialog")).to_have_count(0)
    expect(page.get_by_role("heading", name="Beacon Lighthouse", exact=True, level=1)).to_be_visible()
    expect(page.get_by_label("Switch project").locator("option", has_text="Beacon Lighthouse")).to_have_count(1)
    assert work("project_rename") == [{"project": "beacon-studio", "operation": "project_rename",
                                       "data": {"name": "Beacon Lighthouse"}}]
    assert page.url == base + "/app/#/p/beacon-studio/home", "the address keeps the same project name"

    api_url, failed = base + "/run", []

    def refuse_once(route):
        req = route.request.post_data_json
        if req["tool"] == "project_work" and req["arguments"]["operation"] == "project_delete" and not failed:
            failed.append(req)
            route.fulfill(json={"ok": False, "error": "Citebase could not stop this project's automatic checks, so "
                                "nothing was deleted. Delete the schedule 'citebase-beacon-studio' in Apify Console, "
                                "then delete the project again."})
        else:
            route.fallback()

    page.route(api_url, refuse_once)
    offset = len(ops)
    tool("Delete project")
    dialog = page.get_by_role("dialog", name="Delete project")
    for line in ("Results and history", "Questions and rivals", "To-dos and outreach drafts",
                 "Automatic checks are stopped", "App connections are removed", "Without a backup file this cannot be undone."):
        expect(dialog.get_by_text(line, exact=True)).to_be_visible()
    expect(dialog).to_contain_text("stay authorised on their side")
    confirm = dialog.get_by_role("button", name="Delete project", exact=True)
    expect(confirm).to_be_disabled()
    typed = dialog.get_by_role("textbox")
    typed.fill("beacon")
    expect(confirm).to_be_disabled()
    typed.fill("beacon-studio")
    expect(confirm).to_be_enabled()
    fits_viewport(page)
    confirm.click()
    expect(dialog.get_by_role("alert")).to_contain_text("nothing was deleted")
    expect(confirm).to_be_enabled()
    assert len(failed) == 1 and not work("project_delete"), "the refused delete never reached the service"
    assert "beacon-studio" in [p["project"] for p in call("get_history", {})["projects"]]
    confirm.click()
    expect(page).to_have_url(base + "/app/#/")
    expect(page.get_by_text("Beacon Lighthouse deleted", exact=True)).to_be_visible()
    assert work("project_delete") == [{"project": "beacon-studio", "operation": "project_delete",
                                       "data": {"confirm": "beacon-studio"}}]
    directory = page.get_by_role("region", name="Project directory")
    expect(directory.get_by_role("link", name="Harbor Studio", exact=True)).to_be_visible()  # the table view
    expect(directory.get_by_text("Beacon Lighthouse", exact=True)).to_have_count(0)
    saved = [p["project"] for p in call("get_history", {})["projects"]]
    assert "beacon-studio" not in saved and "harbor-example" in saved, saved
    page.unroute(api_url, refuse_once)


def check_interrupted_creation(page, base, call, ops):
    """A lost first reply can point to a real record. The project is never made twice, and its site check gets in."""
    api_url = base + "/run"
    slug = "saved-once-example"

    def lose_confirmation(route):
        req = route.request.post_data_json
        if req["tool"] == "save_results" and req["arguments"].get("create_only") and req["arguments"].get("project") == slug:
            response = route.fetch()
            assert response.ok and response.json()["result"]["created"]
            route.fulfill(json={"ok": False, "error": "The save confirmation was interrupted."})
        else:
            route.fallback()

    page.route(api_url, lose_confirmation)
    offset = len(ops)
    page.goto(base + "/app/#/new")
    dialog = page.get_by_role("dialog", name="New project")
    audit_website(page, "saved-once.example")
    # The project was saved but its confirmation got lost: it is found again and finished, never made twice.
    dialog.get_by_role("button", name="Save project").click()
    expect(page).to_have_url(base + f"/app/#/p/{slug}/home")
    expect(page.get_by_role("dialog")).to_have_count(0)
    writes = [r["arguments"] for r in ops[offset:] if r["tool"] == "save_results" or r["arguments"].get("operation") == "business_save"]
    # Made once. Nobody could know whether the site check got in, so it alone is sent again, and then the business facts.
    assert writes[0]["create_only"] is True and writes[0]["audit"], writes[0]
    assert writes[1] == {"project": slug, "audit": writes[0]["audit"]}, writes[1]
    assert writes[2:] and all(w.get("operation") == "business_save" for w in writes[2:]), writes[2:]
    assert len(call("get_history", {"project": slug})["audits"]) == 1
    # The route stays: it only touches this one save. Removing a page's last route while its reads are still in
    # flight lets the browser answer them first, and the shared handler then fails with "Route is already handled".


def check_older_actor(page, base, ops):
    """The history-only dashboard can use a pre-project_work Actor without a new input or detailed findings."""
    def old_config(route):
        original = route.fetch().text()
        config = json.loads(original.partition("=")[2].strip().rstrip(";"))
        config["projectWork"] = False
        route.fulfill(content_type="application/javascript", body="window.__CB=" + json.dumps(config) + ";")

    def old_history(route):
        req = route.request.post_data_json
        if req == {"tool": "get_history", "arguments": {"project": "harbor-example"}}:
            response = route.fetch()
            result = response.json()
            result["result"].pop("latest_audit", None)
            route.fulfill(json=result)
        else:
            route.fallback()

    config_url, api_url = base + "/app/config.js", base + "/run"
    page.route(config_url, old_config)
    page.route(api_url, old_history)
    page.goto(base + "/app/#/p/harbor-example/site")
    page.reload()
    # A check saved without its problems has one way on: the list of work.
    page.locator("#main").get_by_role("link", name="Open your to-dos").click()
    expect(page).to_have_url(base + "/app/#/p/harbor-example/home/todo")
    expect(page.locator("#main").get_by_role("navigation", name="Home sections")).to_be_visible()
    expect(page.locator("#main")).not_to_contain_text("could not")
    offset = len(ops)
    page.goto(base + "/app/#/new")
    dialog = page.get_by_role("dialog", name="New project")
    audit_website(page, "older-contract.example")
    dialog.get_by_role("button", name="Save project").click()
    expect(page).to_have_url(base + "/app/#/p/older-contract-example/home")
    saves = [r["arguments"] for r in ops[offset:] if r["tool"] == "save_results"]
    assert len(saves) == 1 and "create_only" not in saves[0]
    page.unroute(api_url, old_history)
    page.unroute(config_url, old_config)
    page.reload()


def check_audit_billing(context, base):
    """Both entry points keep the plain refusal and its link to Apify inside the active dialog."""
    page = context.new_page()
    errors, declined = [], []
    page.on("pageerror", lambda err: errors.append(str(err)))

    def limit(route):
        request = route.request.post_data_json
        if request["tool"] in {"save_results", "audit_site"}:
            declined.append(request["tool"])
            route.fulfill(status=403, json={"error": {"type": "limit-reached", "message": "Monthly usage limit reached."}})
        else:
            route.fallback()

    page.route(base + "/run", limit)
    page.goto(base + "/app/#/p/harbor-example/site")
    page.get_by_role("button", name="Run site audit").click()
    dialog = page.get_by_role("dialog", name="Site audit")
    dialog.get_by_role("button", name="Start audit").click()
    expect(dialog.get_by_role("link", name="Open Apify", exact=True)).to_have_attribute("href", "https://console.apify.com/billing")
    expect(dialog.get_by_text("Apify did not start this check. Open your Apify account to see why.", exact=True)).to_be_visible()
    dialog.press("Escape")
    page.goto(base + "/app/#/new")
    dialog = page.get_by_role("dialog", name="New project")
    dialog.get_by_label("Website address").fill("billing-fixture.example")
    dialog.get_by_role("button", name="Audit my website").click()
    expect(dialog.get_by_role("link", name="Open Apify", exact=True)).to_have_attribute("href", "https://console.apify.com/billing")
    expect(dialog.get_by_role("button", name="Try again")).to_be_enabled()
    assert declined == ["audit_site"] * 3 and not errors, (declined, errors)
    page.close()
