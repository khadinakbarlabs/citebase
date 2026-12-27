"""Signed-in Connections page journey, run from project_work_journey.py.

Google replies are local fixtures: Search Console is connected with an import, Analytics is
signed in without a property, Gmail is not set up. A failed import must flip the card to
Needs action. Set CITEBASE_SCREENSHOTS to a folder to keep desktop, phone and dark captures.

check_connection_steps then walks the shared flow (Sign in, Choose, Connected) with a stand-in sign-in page:
the chooser opening by itself, one match picked and named, rows that do not match shown but closed, Change,
the Disconnect question, an ended sign-in, an account with nothing for this website, WordPress and the sample.
"""

import json
import os
import re
from pathlib import Path

from playwright.sync_api import expect

from public_ui_journey import fits_viewport

LAST_IMPORT = {"property": "sc-domain:example.com", "start_date": "2026-10-21", "end_date": "2026-11-17",
               "observed_at": "2026-11-18", "count": 12}
SHEET_URL = "https://docs.google.com/spreadsheets/d/" + "a" * 44 + "/edit"
REFUSED = ("Could not confirm this Google operation. Check project history before retrying an import, "
           "or reconnect Google.")


def check_connections(page, base, slug, errors):
    calls, sync_fails = [], []
    replies = {
        "gsc": {"configured": True, "connected": True, "property": "sc-domain:example.com", "last_import": LAST_IMPORT},
        "ga4": {"configured": True, "connected": True, "property": None, "last_import": None},
        "gmail": {"configured": True, "connected": False, "property": None, "last_import": None},
        "sheets": {"configured": True, "connected": True, "sheet": None},
        "docs": {"configured": True, "connected": False},
        "gbp": {"configured": False, "error": "Google Business Profile is not switched on for this Citebase website yet."},
    }

    def google(route):
        body = json.loads(route.request.post_data or "{}")
        calls.append(body)
        if body["action"] == "status":
            route.fulfill(json=replies[body["service"]])
        elif body["action"] == "export":
            replies["sheets"] = {**replies["sheets"], "sheet": {"url": SHEET_URL, "exported_at": "2026-11-19T09:00:00Z"}}
            route.fulfill(json={"url": SHEET_URL, "created": True, "exported_at": "2026-11-19T09:00:00Z"})
        elif body["action"] == "sync" and sync_fails:
            route.fulfill(status=400, json={"error": REFUSED})
        elif body["action"] == "sync":
            route.fulfill(json={"measure": "Google Search queries", "startDate": "2026-10-22", "endDate": "2026-11-18",
                                "count": 9, "saved": True, "property": "sc-domain:example.com"})
        else:
            route.fulfill(status=400, json={"error": "Unexpected Google action in this journey."})

    page.route("**/api/google/", google)
    # Webflow ships switched off until the owner registers the app: the card says Not available.
    page.route("**/api/webflow/", lambda route: route.fulfill(json={"configured": False}))
    page.route("**/api/wordpress/", lambda route: route.fulfill(json={"configured": True, "connected": False, "website": "example.com"}))
    # Bing, Outlook, GitHub, Slack and Shopify are switched off on this test website: each card says Not available.
    for name in ("bing", "microsoft", "github", "slack", "shopify"):
        page.route(re.compile(rf"/api/{name}/(\?.*)?$"), lambda route: route.fulfill(json={"configured": False}))
    left = re.search(r"#/p/([^/?]+)", page.url)  # the project open until now may still ask about itself once
    page.goto(base + "/app/#/p/" + slug + "/connections")
    # Connections is now a tab inside Settings; the old address moves there.
    expect(page).to_have_url(base + "/app/#/p/" + slug + "/settings/connections")
    nav = page.get_by_role("navigation", name="Project pages")
    expect(nav.get_by_role("link", name="Settings")).to_have_attribute("aria-current", "page")
    tabs = page.get_by_role("navigation", name="Settings sections")
    expect(tabs.get_by_role("link", name="Connections")).to_have_attribute("aria-current", "page")

    def card(key):
        return page.locator(f'[data-connection="{key}"]')

    def manage(tile):
        # A working connection folds into one Manage button; problems and the Connect button stay in view.
        button = tile.get_by_role("button", name="Manage", exact=True)
        if button.count():
            button.click()
        return tile

    gsc, ga4, gmail = card("gsc"), card("ga4"), card("gmail")
    expect(gsc.locator(".cn-badge")).to_have_attribute("aria-label", "Connected")
    expect(gsc.get_by_role("button", name="Import 28 days")).to_be_hidden()
    manage(gsc)
    expect(gsc).to_contain_text("Property: sc-domain:example.com")
    expect(gsc).to_contain_text("Last import Nov 18, 2026 · covers Oct 21, 2026 to Nov 17, 2026 · 12 rows")
    expect(gsc.get_by_role("button", name="Import 28 days")).to_be_visible()
    expect(gsc.get_by_role("button", name="Change", exact=True)).to_be_visible()
    expect(gsc.get_by_role("button", name="Disconnect", exact=True)).to_be_visible()
    expect(ga4.locator(".cn-badge")).to_have_attribute("aria-label", "Needs action")
    expect(ga4).to_contain_text("Choose property to pick the one that matches this website")
    expect(ga4.get_by_role("button", name="Choose property")).to_be_visible()
    expect(gmail.locator(".cn-badge")).to_have_attribute("aria-label", "Not set up")
    # Business Profile ships switched off until Google approves API access: no buttons, plain reason.
    expect(card("gbp").locator(".cn-badge")).to_have_attribute("aria-label", "Not available")
    expect(card("gbp").get_by_role("button")).to_have_count(0)
    expect(gmail.get_by_role("button", name="Connect Gmail")).to_be_visible()
    expect(card("bots").locator(".cn-badge")).to_have_attribute("aria-label", "Not set up")
    expect(card("bots")).to_contain_text("access log")
    expect(card("traffic")).to_contain_text("analytics tool")
    # Page speed already works (Site fixes), so it is no longer listed as coming soon.
    expect(card("speed")).to_have_count(0)
    for key in ("cloudflare",):
        expect(card(key).locator(".cn-badge")).to_have_attribute("aria-label", "Coming soon")
        expect(card(key).get_by_role("button")).to_have_count(0)
        expect(card(key)).to_have_attribute("aria-disabled", "true")
    for key in ("webflow", "bing", "outlook", "github", "slack", "shopify"):
        expect(card(key).locator(".cn-badge")).to_have_attribute("aria-label", "Not available")
        expect(card(key).get_by_role("button")).to_have_count(0)
    expect(card("docs").locator(".cn-badge")).to_have_attribute("aria-label", "Not set up")
    sheets = manage(card("sheets"))
    expect(sheets.locator(".cn-badge")).to_have_attribute("aria-label", "Connected")
    expect(sheets).to_contain_text("No export yet")
    expect(page.locator(".cn-summary")).to_have_text("2 ready · 1 needs action · 13 not set up")
    assert {c["service"] for c in calls} == {"gsc", "ga4", "gbp", "gmail", "sheets", "docs"}
    sheets.get_by_role("button", name="Export to Google Sheets").click()
    expect(sheets.get_by_role("link", name="Open your Google Sheet")).to_have_attribute("href", SHEET_URL)
    expect(sheets).to_contain_text("Last export Nov 19, 2026")
    late = {"action": "status", "project": left.group(1) if left else slug, "service": "gsc"}
    assert all(c["project"] == slug or c == late for c in calls), calls

    # A fresh import updates the card's date; Google refusing the saved sign-in flips it to Needs action.
    replies["gsc"] = {**replies["gsc"], "last_import": {**LAST_IMPORT, "start_date": "2026-10-22",
                                                        "end_date": "2026-11-18", "observed_at": "2026-11-19", "count": 9}}
    gsc.get_by_role("button", name="Import 28 days").click()
    expect(gsc).to_contain_text("Last import Nov 19, 2026 · covers Oct 22, 2026 to Nov 18, 2026 · 9 rows")
    sync_fails.append(True)
    gsc.get_by_role("button", name="Import 28 days").click()
    expect(gsc.locator(".cn-badge")).to_have_attribute("aria-label", "Needs action")
    # The refusal is shown once, in plain words, and never as the service wrote it.
    expect(gsc).to_contain_text("Google didn\u2019t finish that. Look at this project\u2019s history before importing again. "
                                "If it keeps happening, reconnect Google.")
    expect(gsc).not_to_contain_text("Could not confirm this Google operation")
    expect(gsc.get_by_role("button", name="Retry", exact=True)).to_be_visible()
    expect(gsc.get_by_role("button", name="Reconnect")).to_be_visible()
    expect(page.locator(".cn-summary")).to_have_text("1 ready · 2 need action · 13 not set up")
    # The refused import above is the only expected failure: one HTTP 400 and Chrome's matching console line.
    refused = [e for e in errors if "/api/google/" in e and ("HTTP 400 " in e or "status of 400" in e)]
    assert len(refused) == 2, errors
    errors[:] = [e for e in errors if e not in refused]

    shots = os.environ.get("CITEBASE_SCREENSHOTS")
    if shots:
        Path(shots).mkdir(parents=True, exist_ok=True)
        page.screenshot(path=str(Path(shots) / "connections-desktop.png"), full_page=True)
    page.set_viewport_size({"width": 360, "height": 780})
    fits_viewport(page)
    expect(gsc.get_by_role("button", name="Reconnect")).to_be_visible()
    if shots:
        page.screenshot(path=str(Path(shots) / "connections-phone.png"), full_page=True)
        page.evaluate("document.documentElement.dataset.theme = 'dark'")
        page.wait_for_timeout(600)  # let colour transitions finish; capture only
        page.screenshot(path=str(Path(shots) / "connections-phone-dark.png"), full_page=True)
        page.evaluate("delete document.documentElement.dataset.theme")
    page.set_viewport_size({"width": 1366, "height": 900})
    page.unroute("**/api/google/", google)
    check_connection_steps(page, base, slug, errors)


PICKED = "Picked for you: Clinic site (properties/12)"
ENDED = "Your Google sign-in ended. Sign in again."


def check_connection_steps(page, base, slug, errors):
    """One flow for every app: Sign in, Choose, Connected. Every provider reply here is a local stand-in."""
    home = base + "/app/#/p/" + slug + "/connections"
    back = "<!doctype html><meta charset=utf-8><title>Stand-in sign-in</title><script>location.replace(" + json.dumps(home) + ")</script>"
    calls, shots = [], os.environ.get("CITEBASE_SCREENSHOTS")
    google = {key: {"connected": False, "property": None, "label": None, "last": None, "ended": False} for key in ("gsc", "ga4")}
    lists = {
        "gsc": {"choices": [{"id": "sc-domain:example.com", "label": "sc-domain:example.com"},
                            {"id": "https://example.com/", "label": "https://example.com/"}],
                "website": "example.com", "checked": 4, "unverified": ["https://example.com/blog/"], "others": ["https://other-shop.test/"],
                "rest": [{"label": "https://example.com/blog/", "why": "unverified"}, {"label": "https://other-shop.test/", "why": "other"}]},
        "ga4": {"choices": [{"id": "properties/12", "label": "Clinic site (properties/12)"}], "website": "example.com", "checked": 2,
                "unverified": [], "others": [], "rest": [{"label": "Old shop", "why": "other"}]},
    }
    wordpress = {"connected": False}

    def shot(name, phone=False):
        if not shots:
            return
        Path(shots).mkdir(parents=True, exist_ok=True)
        page.wait_for_timeout(350)  # let the window finish opening; capture only
        page.screenshot(path=str(Path(shots) / (name + ".png")))
        if phone:
            page.set_viewport_size({"width": 375, "height": 812})
            page.wait_for_timeout(350)
            page.screenshot(path=str(Path(shots) / (name.replace("-desktop", "") + "-phone.png")))
            page.set_viewport_size({"width": 1440, "height": 900})

    def google_api(route):
        body = json.loads(route.request.post_data or "{}")
        calls.append(body)
        action, mine = body["action"], google.get(body["service"])
        if mine is None:
            return route.fulfill(json={"configured": False})
        if action == "status":
            return route.fulfill(json={"configured": True, "connected": mine["connected"], "property": mine["property"],
                                       "property_label": mine["label"], "last_import": mine["last"]})
        if action == "connect":
            return route.fulfill(json={"url": base + "/signin-stub/?service=" + body["service"]})
        if action == "disconnect":
            mine.update(connected=False, property=None, label=None, last=None)
            return route.fulfill(json={"disconnected": True, "googlePermissionRevoked": False})
        if mine["ended"]:
            return route.fulfill(status=409, json={"error": ENDED, "expired": True})
        found = lists[body["service"]]
        if action == "properties":
            return route.fulfill(json=found)
        chosen = next((c for c in found["choices"] if c["id"] == (body.get("property") or mine["property"])), None)
        if not chosen:
            return route.fulfill(status=409, json={"error": "Select an accessible property for this project."})
        if action == "select":
            mine.update(property=chosen["id"], label=chosen["label"], last=None)
            return route.fulfill(json={"property": chosen["id"]})
        if action == "sync":
            mine["last"] = {"property": chosen["id"], "start_date": "2026-11-20", "end_date": "2026-12-17", "observed_at": "2026-12-18", "count": 7}
            return route.fulfill(json={"measure": "Google Search queries", "startDate": "2026-11-20", "endDate": "2026-12-17",
                                       "count": 7, "saved": True, "property": chosen["id"]})
        return route.fulfill(status=400, json={"error": "Unexpected Google action in this journey."})

    def signin(route):
        # What the provider and the callback do together: the grant is saved, then the browser lands back on Connections.
        service = route.request.url.split("service=")[-1]
        google[service].update(connected=True, property=None, label=None, last=None, ended=False)
        route.fulfill(content_type="text/html", body=back)

    def wordpress_api(route):
        body = json.loads(route.request.post_data or "{}")
        calls.append({**body, "service": "wordpress"})
        if body["action"] == "status":
            site = {"name": "Clinic Blog", "url": "https://example.com", "user": "editor", "matches": True} if wordpress["connected"] else None
            return route.fulfill(json={"configured": True, "connected": wordpress["connected"], "website": "example.com",
                                       "address": "https://example.com", "site": site, "notice": None, "recent": []})
        if body["action"] == "connect":
            assert body["site"] == "https://example.com", body
            return route.fulfill(json={"url": "https://example.com/wp-admin/authorize-application.php?app_name=Citebase"})
        if body["action"] == "disconnect":
            wordpress["connected"] = False
            return route.fulfill(json={"disconnected": True, "revoked": True,
                                       "note": "Disconnected. Citebase also removed its application password from your WordPress site."})
        return route.fulfill(status=400, json={"error": "Unexpected WordPress action in this journey."})

    def wordpress_approval(route):
        wordpress["connected"] = True
        route.fulfill(content_type="text/html", body=back)

    page.route("**/api/google/", google_api)
    page.route("**/signin-stub/**", signin)
    page.route("**/api/wordpress/", wordpress_api)
    page.route("https://example.com/wp-admin/**", wordpress_approval)

    def card(key):
        return page.locator(f'[data-connection="{key}"]')

    def badge(key, label):
        expect(card(key).locator(".cn-badge")).to_have_attribute("aria-label", label)

    def opened(tile):
        button = tile.get_by_role("button", name="Manage", exact=True)
        if button.count() and button.is_visible():
            button.click()
        return tile

    def window(name):
        return page.get_by_role("dialog", name=name)

    def row(dialog, text):
        return dialog.locator(".cs-row", has_text=text)

    def sent(action, service):
        return [c for c in calls if c["action"] == action and c.get("service") == service]

    page.set_viewport_size({"width": 1440, "height": 900})
    page.reload()
    gsc, ga4, wp = card("gsc"), card("ga4"), card("wordpress")
    badge("gsc", "Not set up")
    badge("ga4", "Not set up")
    shot("steps-1-connections-page-desktop")

    # 1. Back from the sign-in with two matches: the chooser opens by itself, nothing is chosen for the person.
    gsc.get_by_role("button", name="Connect Search Console").click()
    choose = window("Choose property")
    expect(choose).to_be_visible()
    expect(page).to_have_url(base + "/app/#/p/" + slug + "/settings/connections")
    expect(choose.locator(".cs-step[aria-current=step]")).to_have_text("2Choose")
    expect(choose.get_by_role("listitem", name="Sign in, done")).to_be_visible()
    expect(choose).to_contain_text("For example.com")
    expect(choose.locator(".cs-row")).to_have_count(4)
    expect(choose.locator(".cs-row").nth(0)).to_contain_text("sc-domain:example.com")
    expect(choose.locator(".cs-row").nth(1)).to_contain_text("Matches your site")
    use = choose.get_by_role("button", name="Use this property")
    expect(use).to_be_disabled()
    assert not sent("select", "gsc"), calls
    # Rows that do not match this website are listed, say why, and cannot be picked.
    for text, why in (("https://example.com/blog/", "Not verified yet"), ("https://other-shop.test/", "Different website")):
        expect(row(choose, text)).to_contain_text(why)
        expect(row(choose, text).get_by_role("radio")).to_be_disabled()
        row(choose, text).click(force=True)
        expect(use).to_be_disabled()
    # Keyboard: the window holds focus, and the arrow keys move between the rows that can be picked.
    assert page.evaluate("document.activeElement.closest('dialog') !== null")
    row(choose, "sc-domain:example.com").get_by_role("radio").focus()
    page.keyboard.press("ArrowDown")
    expect(row(choose, "https://example.com/Matches").get_by_role("radio")).to_be_checked()
    expect(use).to_be_enabled()
    shot("steps-2-chooser-desktop")
    page.set_viewport_size({"width": 375, "height": 812})
    fits_viewport(page)
    shot("steps-2-chooser-phone")
    page.set_viewport_size({"width": 1440, "height": 900})
    use.click()
    expect(choose).to_have_count(0)
    badge("gsc", "Connected")
    assert sent("select", "gsc")[-1]["property"] == "https://example.com/", calls
    expect(opened(gsc)).to_contain_text("Property: https://example.com/")
    expect(gsc.get_by_role("button", name="Change", exact=True)).to_be_visible()
    expect(gsc.get_by_role("button", name="Disconnect", exact=True)).to_be_visible()
    shot("steps-4-connected-card-desktop", phone=True)

    # 2. Change re-opens the chooser on the current property; closing it keeps the connection as it was.
    gsc.get_by_role("button", name="Change", exact=True).click()
    expect(row(choose, "https://example.com/Matches").get_by_role("radio")).to_be_checked()
    page.keyboard.press("Escape")
    expect(choose).to_have_count(0)
    assert len(sent("select", "gsc")) == 1, calls
    gsc.get_by_role("button", name="Change", exact=True).click()
    row(choose, "sc-domain:example.com").click()
    use.click()
    expect(gsc).to_contain_text("Property: sc-domain:example.com")
    assert sent("select", "gsc")[-1]["property"] == "sc-domain:example.com", calls
    # The card was redrawn while the window was open: focus lands back inside the same card, not at the page top.
    page.wait_for_function("document.activeElement.closest('[data-connection]')?.dataset.connection === 'gsc'")

    # 3. Back from the sign-in with exactly one match: it is picked, named, and one tap changes it.
    ga4.get_by_role("button", name="Connect Google Analytics 4").click()
    badge("ga4", "Connected")
    expect(window("Choose property")).to_have_count(0)
    expect(ga4).to_contain_text(PICKED)
    expect(ga4).to_contain_text("Property: Clinic site (properties/12)")
    toast = page.locator(".toast2", has_text=PICKED)
    expect(toast).to_be_visible()
    assert sent("select", "ga4") == [{"action": "select", "project": slug, "service": "ga4", "property": "properties/12"}], calls
    shot("steps-3-picked-for-you-desktop", phone=True)
    toast.get_by_role("button", name="Change").click()
    expect(row(choose, "Clinic site (properties/12)").get_by_role("radio")).to_be_checked()
    expect(row(choose, "Old shop").get_by_role("radio")).to_be_disabled()
    choose.get_by_role("button", name="Cancel").click()

    # 4. Disconnect asks first. Cancel keeps the connection; the answer says what stays on Google's side.
    opened(ga4).get_by_role("button", name="Disconnect", exact=True).click()
    ask = window("Disconnect Google Analytics?")
    expect(ask).to_contain_text("Google Analytics imports stop.")
    expect(ask).to_contain_text("Citebase stays allowed in your Google Account until you remove it there.")
    expect(ask).to_contain_text("Only this project is affected.")
    shot("steps-5-disconnect-question-desktop")
    page.set_viewport_size({"width": 375, "height": 812})
    fits_viewport(page)
    shot("steps-5-disconnect-question-phone")
    page.set_viewport_size({"width": 1440, "height": 900})
    ask.get_by_role("button", name="Cancel").click()
    expect(ask).to_have_count(0)
    badge("ga4", "Connected")
    expect(ga4.get_by_role("button", name="Disconnect", exact=True)).to_be_focused()
    assert not sent("disconnect", "ga4"), calls
    opened(ga4).get_by_role("button", name="Disconnect", exact=True).click()
    ask.get_by_role("button", name="Disconnect", exact=True).click()
    expect(ask).to_have_count(0)
    badge("ga4", "Not set up")
    assert len(sent("disconnect", "ga4")) == 1, calls
    expect(ga4.get_by_role("button", name="Connect Google Analytics 4")).to_be_focused()

    # 5. A sign-in that ended: the chooser says so and offers Sign in again, which leads back to the chooser.
    google["gsc"]["ended"] = True
    opened(gsc).get_by_role("button", name="Change", exact=True).click()
    expect(choose.get_by_role("alert")).to_have_text(ENDED)
    expect(choose.locator(".cs-step[aria-current=step]")).to_have_text("1Sign in")
    expect(choose.get_by_role("button", name="Use this property")).to_be_hidden()
    shot("steps-6-sign-in-ended-desktop")
    # 6. The account has nothing for this website: plain words, another account, and the rest still listed but closed.
    lists["gsc"] = {**lists["gsc"], "choices": []}
    choose.get_by_role("button", name="Sign in again").click()
    expect(choose).to_contain_text("This Google account has no property for example.com.")
    expect(choose.get_by_role("button", name="Use another account")).to_be_visible()
    expect(choose.get_by_role("button", name="Check again")).to_be_visible()
    expect(choose.get_by_role("button", name="Use this property")).to_be_hidden()
    expect(choose.locator(".cs-row input:not([disabled])")).to_have_count(0)
    expect(choose.locator("details.cs-help")).to_contain_text("How to fix this")
    shot("steps-7-nothing-matches-desktop")
    choose.get_by_role("button", name="Cancel").click()
    badge("gsc", "Needs action")
    expect(gsc.locator(".cs-step[aria-current=step]")).to_have_text("2Choose")
    ended = [e for e in errors if "/api/google/" in e and ("HTTP 409 " in e or "status of 409" in e)]
    assert len(ended) == 2, errors
    errors[:] = [e for e in errors if e not in ended]

    # 7. WordPress: site address, approval on the site, then back here connected and named.
    wp.get_by_role("button", name="Connect WordPress").click()
    connect = window("Connect your WordPress site")
    expect(connect.locator(".cs-step[aria-current=step]")).to_have_text("1Site address")
    expect(connect.get_by_label("WordPress site address")).to_have_value("https://example.com")
    shot("steps-8-wordpress-connect-desktop")
    page.set_viewport_size({"width": 375, "height": 812})
    fits_viewport(page)
    shot("steps-8-wordpress-connect-phone")
    page.set_viewport_size({"width": 1440, "height": 900})
    connect.get_by_role("button", name="Continue to WordPress").click()
    badge("wordpress", "Connected")
    expect(wp).to_contain_text("Site: Clinic Blog (example.com) · editor")
    expect(wp).to_contain_text("Connected: Clinic Blog (example.com) · editor")
    expect(page.locator(".toast2", has_text="WordPress connected: example.com")).to_be_visible()
    expect(wp.get_by_role("button", name="Reconnect WordPress")).to_be_visible()
    shot("steps-9-wordpress-connected-desktop", phone=True)
    wp.get_by_role("button", name="Disconnect", exact=True).click()
    ask = window("Disconnect WordPress?")
    expect(ask).to_contain_text("Drafts and fixes stop going to WordPress.")
    expect(ask).to_contain_text("Citebase also tries to remove its password from your WordPress site.")
    ask.get_by_role("button", name="Cancel").click()
    badge("wordpress", "Connected")
    assert not sent("disconnect", "wordpress"), calls
    wp.get_by_role("button", name="Disconnect", exact=True).click()
    ask.get_by_role("button", name="Disconnect", exact=True).click()
    badge("wordpress", "Not set up")
    expect(wp).to_contain_text("Citebase also removed its application password from your WordPress site.")
    assert all(c["project"] == slug for c in calls), calls

    # Phone: the page with a card that needs a choice, and nothing wider than the screen.
    page.set_viewport_size({"width": 375, "height": 812})
    fits_viewport(page)
    shot("steps-1-needs-choice-phone")
    page.set_viewport_size({"width": 1366, "height": 900})
    check_store_problem(page, base, slug, errors, shot)

    # 8. The sample walks the same steps with stand-in data, says so, sends nothing and connects nothing.
    before = len(calls)
    page.goto(base + "/app/?demo=1#/p/acme-payroll/settings/connections")
    sample = page.locator('[data-connection="gsc"]')
    expect(sample.locator(".cn-badge")).to_have_attribute("aria-label", "Not set up")
    sample.get_by_role("button", name="Try connecting Google Search Console. Practice only.").click()
    practice = window("Practice: Google Search Console")
    expect(practice).to_contain_text("Practice only. Nothing gets connected.")
    expect(practice.locator(".cs-step[aria-current=step]")).to_have_text("1Sign in")
    practice.get_by_role("button", name="Next").click()
    expect(row(practice, "acmepayroll.example")).to_contain_text("Matches your site")
    expect(row(practice, "another-site.example").get_by_role("radio")).to_be_disabled()
    shot("steps-10-sample-practice-desktop")
    practice.get_by_role("button", name="Use this site").click()
    expect(practice.locator(".cs-step[aria-current=step]")).to_have_text("3Connected")
    expect(practice).to_contain_text("Sign in to do it for real.")
    practice.get_by_role("button", name="Close", exact=True).last.click()
    expect(sample.locator(".cn-badge")).to_have_attribute("aria-label", "Not set up")
    assert len(calls) == before, calls[before:]
    page.goto(base + "/app/#/p/" + slug + "/connections")
    page.reload()
    badge("wordpress", "Not set up")
    for pattern, handler in (("**/api/google/", google_api), ("**/signin-stub/**", signin), ("**/api/wordpress/", wordpress_api),
                             ("https://example.com/wp-admin/**", wordpress_approval)):
        page.unroute(pattern, handler)


STORE_CLOSED = "Citebase could not open this project in your Apify account. Try again in a minute."


def check_store_problem(page, base, slug, errors, shot):
    """The project's own storage cannot be opened: one line above the cards, no card that asks to reconnect, one way back."""
    apps, closed = re.compile(r"/api/(google|bing|microsoft|github|slack|shopify|webflow|wordpress)/(\?.*)?$"), [True]

    def refuse(route):
        if closed[0]:
            route.fulfill(status=403, json={"error": STORE_CLOSED, "store": "refused"})
        else:
            route.fulfill(json={"configured": True, "connected": False, "website": "example.com"})

    page.route(apps, refuse)
    page.goto(base + "/app/#/p/" + slug + "/settings/connections")
    page.reload()
    main = page.locator("main")
    cards = page.locator('.cn-card[data-tone="unread"]')
    expect(cards).to_have_count(13)
    expect(main.get_by_role("alert")).to_have_count(1)
    expect(main.get_by_role("alert")).to_contain_text(STORE_CLOSED)
    expect(main.get_by_role("button", name=re.compile("^(Reconnect|Connect|Add to Slack)"))).to_have_count(0)
    expect(page.locator(".cn-summary")).not_to_contain_text("Nothing connected yet")
    for width in (1366, 375):
        page.set_viewport_size({"width": width, "height": 812})
        fits_viewport(page)
        shot(f"store-problem-{width}")
    page.set_viewport_size({"width": 1366, "height": 900})
    # The Google page and Traffic say the same, with their own way to ask again, and never ask for a sign-in.
    for tab in ("google", "google/traffic", "outreach"):
        page.goto(base + "/app/#/p/" + slug + "/" + tab)
        page.reload()
        page.wait_for_load_state("networkidle")
        main.evaluate("m => m.querySelectorAll('details').forEach(d => { d.open = true; })")
        expect(main.get_by_text(STORE_CLOSED).first).to_be_visible()
        expect(main.get_by_text(re.compile("reconnect", re.I))).to_have_count(0)
    page.goto(base + "/app/#/p/" + slug + "/settings/connections")
    expect(main.get_by_role("alert")).to_contain_text(STORE_CLOSED)
    closed[0] = False
    main.get_by_role("alert").get_by_role("button", name="Try again").click()
    expect(main.get_by_role("alert")).to_have_count(0)
    expect(cards).to_have_count(0)
    expect(page.locator('[data-connection="gsc"]').get_by_role("button", name="Connect Search Console")).to_be_visible()
    page.unroute(apps, refuse)
    # Chrome writes one line for each refused request; nothing else may have gone wrong.
    errors[:] = [e for e in errors if not (re.search("HTTP 403 |status of 403", e) and "/api/" in e)]
