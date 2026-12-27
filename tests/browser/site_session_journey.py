"""Run the built site and real sign-in function through a browser restart using an offline Apify fixture."""
import os
import json
import re
import subprocess
import tempfile
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
from urllib.request import urlopen

from playwright.sync_api import expect, sync_playwright

from setup_journey import first_website
from walk_browser import CHANNEL, pictures_on_failure


def expect_signed_in(page):
    # Sign out now sits inside the closed Account menu: the menu shows, and the button is there once.
    expect(page.locator("summary.account-trigger")).to_be_visible()
    expect(page.get_by_role("button", name="Sign out", include_hidden=True)).to_have_count(1)


def sign_out(page):
    page.locator("summary.account-trigger").click()
    page.get_by_role("button", name="Sign out").click()


def choose_look(page):
    with page.expect_response(lambda r: r.request.method == "POST" and "dashboard_settings_save" in (r.request.post_data or "")) as saved:
        page.locator(".customize-open").click()
        panel = page.get_by_role("dialog", name="Customize")
        panel.get_by_role("radio", name="Teal").click()
        panel.get_by_role("radio", name="Compact").click()
        panel.get_by_role("button", name="Done").click()
    assert saved.value.json()["result"]["saved"] is True


def check_second_browser(pw, base, rules, cookies):
    """The same account in a browser that has never seen Citebase: only the sign-in is shared."""
    browser = pw.chromium.launch(channel=CHANNEL,
                                 args=["--host-resolver-rules=" + rules, "--no-proxy-server"])
    try:
        ctx = browser.new_context(ignore_https_errors=True, service_workers="block")
        ctx.add_cookies(cookies)
        page = ctx.new_page()
        settings_calls = []
        page.on("request", lambda r: settings_calls.append(r.url) if "dashboard_settings" in (r.post_data or "") else None)
        page.goto(base + "/app/?demo=1")
        expect(page.get_by_role("heading", name="Sample projects")).to_be_visible()
        page.goto(base)
        expect(page.locator("html")).to_have_attribute("data-accent", "violet")
        assert not settings_calls, "the sample and the landing page never load account settings"
        page.goto(base + "/app/")
        expect_signed_in(page)
        expect(page.locator("html")).to_have_attribute("data-accent", "teal")
        expect(page.locator("html")).to_have_attribute("data-density", "compact")
        page.reload()
        # Painted from this browser's copy before anything is asked.
        assert page.evaluate("document.documentElement.dataset.accent") == "teal"
        expect_signed_in(page)
    finally:
        browser.close()
    print("PASS look settings chosen in one browser appear in a second one, never in the sample or the landing page")


def check_opening_account(page):
    """Apify refuses a new sign-in's first requests for a while: the page says what it waits for, and goes on by itself."""
    opening = page.get_by_text("Apify is still opening your account. Trying again.", exact=True)
    expect(opening.filter(visible=True)).to_have_count(1)
    if os.environ.get("CITEBASE_SCREENSHOTS"):
        page.screenshot(path=str(Path(os.environ["CITEBASE_SCREENSHOTS"]) / "opening-account-projects.png"))
    expect(page.get_by_role("heading", name="Add your first website")).to_be_visible(timeout=15_000)
    expect(opening.filter(visible=True)).to_have_count(0)


def check_first_audit(page, base):
    """The first site audit of a new sign-in waits the same way, inside the New project window."""
    opening = page.get_by_text("Apify is still opening your account. Trying again.", exact=True)
    urlopen(base + "/fixture-refuse?tool=audit_site&times=2").read()
    card = page.get_by_role("region", name="Add your first website")
    card.get_by_label("Website address").fill("second-relay.example")
    card.get_by_role("button", name="Audit my website").click()
    form = page.get_by_role("dialog", name="New project")
    expect(opening.filter(visible=True)).to_have_count(1)
    if os.environ.get("CITEBASE_SCREENSHOTS"):
        page.screenshot(path=str(Path(os.environ["CITEBASE_SCREENSHOTS"]) / "opening-account.png"))
    expect(form.get_by_role("heading", name="What you sell")).to_be_visible(timeout=15_000)
    form.get_by_role("button", name="Close", exact=True).click()
    page.get_by_role("dialog", name="Leave this setup?").get_by_role("button", name="Discard it").click()
    expect(page.get_by_role("dialog")).to_have_count(0)
    # Closing the window steps back in the history; a reload in the same moment would be cancelled by that step.
    page.wait_for_function("() => !(history.state && history.state.cbSetup)")
    print("PASS a new sign-in that Apify refuses at first: the projects page and the first site audit wait, say so and go on")


def main():
    script = Path(__file__).with_name("site_session_fixture.cjs")
    with tempfile.TemporaryDirectory() as output, tempfile.TemporaryDirectory() as profile:
        server = subprocess.Popen(["node", str(script), output], stdout=subprocess.PIPE, text=True)
        try:
            base, tls_port = json.loads(server.stdout.readline())
            assert base.startswith("http://127.0.0.1:")
            opened = []
            with sync_playwright() as pw, pictures_on_failure(lambda: opened[-1:]):
                # Preserve the real 302 and hostnames, including the cross-site OAuth return.
                # Route both Apify hostnames to our local TLS fixture and disable all other DNS.
                rules = (f"MAP console.apify.com 127.0.0.1:{tls_port}, MAP api.apify.com 127.0.0.1:{tls_port}, "
                         "MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost")

                def open_browser(*, no_channel=False):
                    ctx = pw.chromium.launch_persistent_context(
                        profile, channel=CHANNEL, service_workers="block",
                        ignore_https_errors=True, args=["--host-resolver-rules=" + rules, "--no-proxy-server"]
                    )
                    opened.append(ctx)
                    if no_channel:
                        ctx.add_init_script("Object.defineProperty(window, 'BroadcastChannel', {value: undefined})")
                    tab = ctx.pages[0]
                    tab.set_default_timeout(6000)
                    tab.goto(base)
                    return ctx, tab

                ctx, page = open_browser()
                page.get_by_role("link", name="Sign in with Apify", exact=True).first.click()
                expect(page).to_have_url(re.compile(r"^https://console\.apify\.com/authorize/oauth\?"))
                query = parse_qs(urlsplit(page.url).query)
                assert query["code_challenge_method"] == ["S256"]
                assert query["redirect_uri"] == [base + "/app/"]
                assert query["client_id"] == [base + "/oauth-client.json"]
                page.get_by_role("link", name="Allow fixture").click()
                expect_signed_in(page)
                expect(page).to_have_url(base + "/app/")
                expect(page.get_by_text("fixture-owner-1", exact=True)).to_be_visible()
                # An account without projects has one thing to do: its first website. The assistant is one page further.
                expect(page.get_by_role("region", name="Add your first website")).to_be_visible()
                page.goto(base + "/app/#/assistants")
                expect(page.get_by_role("heading", name="Connect an AI assistant")).to_be_visible()
                for name in ["ChatGPT", "Hermes", "Codex", "Claude", "Claude Code", "Cursor", "Other"]:
                    page.get_by_label("Your assistant").select_option(label=name)
                    expect(page.get_by_role("region", name="Connection instructions")).to_contain_text(name)
                    # The button says what it copies, the same as on the Settings cards.
                    expect(page.get_by_role("button", name=re.compile("^Copy (address|command|setup)$"))).to_be_visible()
                expect(page.get_by_role("button", name="Copy first question")).to_be_visible()
                page.get_by_role("link", name="Back to projects").click()
                page.get_by_role("link", name="Account", exact=True).click()
                who = page.get_by_role("region", name="Apify account")
                expect(who.get_by_text("fixture-owner-1", exact=True)).to_be_visible()
                expect(who.get_by_role("button", name="Sign out")).to_be_visible()
                expect(page.get_by_role("link", name="Open your Apify account")).to_have_attribute("href", "https://console.apify.com/")
                expect(page.get_by_role("link", name="Glossary", exact=True)).to_have_attribute("href", "../glossary/")
                page.get_by_role("link", name="Projects", exact=True).click()
                desktop_size = page.viewport_size
                page.set_viewport_size({"width": 800, "height": 850})
                page.locator(".account-trigger").click()
                expect(page.locator(".account-list").get_by_role("link", name="Account", exact=True)).to_be_visible()
                page.keyboard.press("Escape")
                assert page.locator("#crumbs").evaluate("(nav) => nav.scrollWidth <= nav.clientWidth")
                page.set_viewport_size(desktop_size)
                # The browser itself keeps nothing about the sign-in, only that the dashboard was open here (shell.js).
                assert page.evaluate("!document.cookie && !sessionStorage.getItem('cb.t') && !sessionStorage.getItem('cb.r') && JSON.stringify({...localStorage}) === '{\"cb.frame\":\"1\"}'")
                cookies = ctx.cookies()
                assert any(c["httpOnly"] and c["expires"] > 0 and "_session_" in c["name"] for c in cookies)
                project_calls, remote_actor_calls = [], []

                def track_project_call(request):
                    if request.url == base + "/api/actor/" and request.method == "POST":
                        project_calls.append(request.post_data_json)
                    elif urlsplit(request.url).hostname == "khadinakbar--citebase.apify.actor":
                        remote_actor_calls.append(request.method)

                page.on("request", track_project_call)
                expect(page.get_by_role("heading", name="Add your first website")).to_be_visible()
                form = first_website(page, "first-relay.example")
                form.get_by_role("button", name="Save project").click()
                expect(page).to_have_url(base + "/app/#/p/first-relay-example/home")
                page.get_by_role("link", name="Projects", exact=True).first.click()
                expect(page.get_by_role("region", name="Project directory").get_by_role(
                    "heading", name="First Relay", exact=True)).to_be_visible()
                writes = [call for call in project_calls if call["tool"] in {"save_results", "audit_site"}]
                assert [call["tool"] for call in writes] == ["audit_site", "audit_site", "save_results"]
                assert writes[2]["arguments"]["project"] == "first-relay-example" and writes[2]["arguments"]["create_only"]
                assert any(call["tool"] == "get_history" for call in project_calls)
                assert not remote_actor_calls
                print("PASS signed-in first project and saved audit through the same-origin Actor function")
                choose_look(page)
                check_second_browser(pw, base, rules, ctx.cookies())
                page.goto(base)
                expect(page.locator("[data-account-link]").and_(page.get_by_role("link", name="Dashboard", exact=True))).to_have_count(3)
                ctx.close()

                ctx, page = open_browser(no_channel=True)
                expect(page.locator("[data-account-link]").and_(page.get_by_role("link", name="Dashboard", exact=True))).to_have_count(3)
                page.get_by_role("link", name="Dashboard", exact=True).first.click()
                expect_signed_in(page)
                expect(page).to_have_url(base + "/app/")
                other = ctx.new_page()
                other.goto(base + "/app/")
                expect_signed_in(other)
                # Simulate a suspended tab missing both cross-tab events and foreground checks.
                stale = ctx.new_page()
                stale.add_init_script("""for (const type of ['storage','focus','visibilitychange'])
                    window.addEventListener(type, e => e.stopImmediatePropagation(), true)""")
                stale.goto(base + "/app/")
                expect(stale.get_by_text("fixture-owner-1", exact=True)).to_be_visible()
                stale.wait_for_load_state("networkidle")  # A read still on its way would tell this tab about the sign-out.
                sign_out(page)
                expect(page.get_by_role("button", name="Sign in with Apify")).to_be_visible()
                expect(other.get_by_role("button", name="Sign in with Apify")).to_be_visible()
                page.goto(base)
                expect(page.get_by_role("link", name="Sign in with Apify").first).to_be_visible()
                page.get_by_role("link", name="Sign in with Apify").first.click()
                page.get_by_role("link", name="Allow fixture").click()
                expect(page.get_by_text("fixture-owner-2", exact=True)).to_be_visible()
                # The first account's look stays with that account.
                expect(page.locator("html")).to_have_attribute("data-accent", "violet")
                expect(stale.get_by_text("fixture-owner-1", exact=True)).to_be_visible()
                stale.evaluate("""() => { CB.apify('POST', 'acts/fixture~offline/runs', {}).catch(() => {}); }""")
                expect(stale.get_by_text("fixture-owner-2", exact=True)).to_be_visible()
                # A fresh, verified owner can perform the same simulated write exactly once.
                page.evaluate("""() => CB.apify('POST', 'acts/fixture~offline/runs', {})""")
                sign_out(page)
                expect(page.get_by_role("button", name="Sign in with Apify")).to_be_visible()
                ctx.close()

                # A signed-out visit never jumps to Apify on its own: Citebase explains first and offers the sample.
                ctx, page = open_browser()
                page.goto(base + "/app/")
                expect(page.get_by_role("heading", name="Do AI tools recommend your business?")).to_be_visible()
                expect(page.get_by_text("Apify is the service that runs your checks.", exact=True)).to_be_visible()
                expect(page.get_by_role("link", name="Try sample data")).to_have_attribute("href", "./?demo=1")
                expect(page.get_by_role("status")).to_have_count(0)
                page.wait_for_timeout(500)
                expect(page).to_have_url(base + "/app/")
                page.get_by_role("button", name="Sign in with Apify").click()
                expect(page).to_have_url(re.compile(r"^https://console\.apify\.com/authorize/oauth\?"))
                urlopen(base + "/fixture-refuse?tool=get_history&times=1").read()
                page.get_by_role("link", name="Allow fixture").click()
                check_opening_account(page)
                expect(page.get_by_text("fixture-owner-3", exact=True)).to_be_visible()
                check_first_audit(page, base)
                # A sign-in that can no longer be used (here: its saved session removed) says so plainly
                # on reload and stays on Citebase, instead of opening Apify's account picker.
                ctx.clear_cookies(name=re.compile(r"_session_"))
                page.reload()
                expect(page.get_by_role("status")).to_have_text("Your sign-in ended. Sign in again to continue.")
                expect(page.get_by_role("button", name="Sign in with Apify")).to_be_visible()
                page.wait_for_timeout(500)
                expect(page).to_have_url(base + "/app/")
                ctx.close()
                with urlopen(base + "/fixture-count", timeout=5) as count:
                    # Three deliberate Apify visits (first sign-in, re-sign-in, sign-in after restart); signing out
                    # or losing a sign-in never bounces a tab to Apify. Only the fresh owner's write starts a run.
                    assert json.load(count) == {"consents": 3, "starts": 1}
                print("PASS OAuth sign-in, dashboard CTA, browser restart, cross-tab sign-out without BroadcastChannel, stale request blocked, sign-in screen on restart and plain notice when a sign-in ended")
        finally:
            server.terminate()
            server.wait(timeout=5)


if __name__ == "__main__":
    main()
