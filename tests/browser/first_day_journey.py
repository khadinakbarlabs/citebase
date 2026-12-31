"""A brand-new customer's first day in the browser, on a computer and on a phone, and the day after.

From signing in to a saved project and a connected app: the dashboard, the website's own functions (first_day_site.cjs)
and the engine are the real ones. The Apify account behind them is the practice one, which refuses what Apify refuses
(tests/apify_account.py), so a project that would be lost on the next click is lost here too. The customer's website,
both sign-in pages and Google's answers are made up.

From the repo root: python tests/browser/first_day_journey.py.
"""
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import logging
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import threading

from playwright.sync_api import expect, sync_playwright
from starlette.testclient import TestClient

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT / "connector"), str(ROOT / "scripts"), str(ROOT / "tests")]
from apify_account import ACTOR_ID, ENGINE, Account  # noqa: E402
from business_sites import PIGEON, serve  # noqa: E402
from public_ui_journey import fits_viewport, press_ai_check  # noqa: E402
import server as connector_server  # noqa: E402
from setup_journey import first_website  # noqa: E402
from walk_browser import CHANNEL, open_browser, unanswered  # noqa: E402

SITE, SLUG, NAME = "parcelpigeon.example", "parcelpigeon-example", "Parcel Pigeon"
DEVICES = {"a computer": {"viewport": {"width": 1366, "height": 768}},
           "a phone": {"viewport": {"width": 375, "height": 667}, "is_mobile": True, "has_touch": True, "device_scale_factor": 2}}
SHOTS = os.environ.get("CITEBASE_SCREENSHOTS")
GOAL, TODO, BUYERS = "Sell more labels to small shops", "Rewrite the pricing page", "Market sellers"
# Every field a person sees that is harder to use than it should be: its name, the size of its words, its height.
HARD_FIELDS = """(place, finger) => [...place.querySelectorAll('input:not([type=checkbox], [type=radio]), select:not(.project-switch), textarea')]
    .filter(field => field.checkVisibility() && field.offsetHeight > 2)
    .map(field => [field.getAttribute('aria-label') || field.id || field.className, parseFloat(getComputedStyle(field).fontSize), field.offsetHeight])
    .filter(([, words, height]) => (finger && words < 16) || height < (finger ? 44 : 34))"""
# What the page itself asks Apify for: who is signed in, and the account's runs and limits.
APIFY = {"/v2/users/me": {"username": "practice"}, "/v2/actor-runs": {"items": [], "total": 0},
         "/v2/users/me/limits": {"current": {"monthlyUsageUsd": 0}, "limits": {"maxMonthlyUsageUsd": 5}}}


@contextmanager
def citebase(account):
    """The website, and behind it the engine in this customer's own Apify account. Gives the website's address."""
    class Apify(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def answer(self):
            body = self.rfile.read(int(self.headers.get("Content-Length") or 0))
            if self.path == "/run":
                # Apify passes on what the website's relay says about itself, so the engine knows the dashboard's saves.
                said = {name: self.headers[name] for name in ("X-Citebase-Client",) if self.headers.get(name)}
                reply = engine.post("/run", content=body, headers={"Authorization": self.headers["X-Citebase-Authorization"],
                                                                   "Content-Type": "application/json", **said})
                status, data = reply.status_code, reply.content
            else:
                status, found = account.rest(self.command, self.path.removeprefix("/v2/"), json.loads(body) if body else None)
                data = json.dumps(found).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        do_GET = do_POST = do_PUT = answer

    class Server(ThreadingHTTPServer):
        request_queue_size = 128

    with account.serving(), TestClient(connector_server.build_app()) as engine, tempfile.TemporaryDirectory() as folder:
        apify = Server(("127.0.0.1", 0), Apify)
        threading.Thread(target=apify.serve_forever, daemon=True).start()
        website = subprocess.Popen(
            ["node", str(Path(__file__).with_name("first_day_site.cjs")), os.path.realpath(folder), f"http://127.0.0.1:{apify.server_port}", SITE],
            stdout=subprocess.PIPE, text=True, env={**os.environ, "PYTHON": sys.executable})
        try:
            yield website.stdout.readline().strip()
        finally:
            website.terminate()
            website.wait(timeout=5)
            apify.shutdown()
            apify.server_close()


def open_device(browser, base, device, errors):
    """One device of the customer. It remembers its sign-in, like any browser."""
    if CHANNEL == "firefox":  # it has no phone of its own: the small screen and the finger are what counts
        device = {name: value for name, value in device.items() if name != "is_mobile"}
    device = browser.new_context(**device, service_workers="block", ignore_https_errors=True)

    def network(route):
        url = route.request.url
        if url.startswith("https://api.apify.com/"):
            route.fulfill(json={"data": APIFY[url.split("api.apify.com")[1].split("?")[0]]}, headers={"Access-Control-Allow-Origin": base})
        elif url.startswith(base + "/"):
            route.continue_()
        else:
            errors.append("Unexpected request to " + url)
            route.abort()

    device.route("**/*", network)
    return device


def open_page(device, errors):
    page = device.new_page()
    page.set_default_timeout(8000)
    page.on("pageerror", lambda error: None if unanswered(error) else errors.append(f"{page.url}: {error}"))
    # Only Google is set up on this website. The Google page asks Bing for its report too and is told that it is off.
    page.on("response", lambda reply: errors.append(f"HTTP {reply.status} {reply.url} {reply.request.post_data}")
            if reply.status >= 400 and not (reply.status == 503 and reply.url.endswith("/api/bing/")) else None)
    return page


def button(place, name):
    return place.get_by_role("button", name=name, exact=True)


def easy_to_use(place, main_button=None):
    """An iPhone zooms the page in for a field whose words are under 16px and leaves it zoomed. Safari draws its own low
    drop-down unless told otherwise. A window shows its main button before anybody scrolls."""
    finger = place.page.evaluate("matchMedia('(pointer: coarse)').matches")
    hard = place.evaluate(HARD_FIELDS, finger)
    assert not hard, hard
    if main_button:
        expect(button(place, main_button)).to_be_in_viewport(ratio=1)


def open_project(page, base, where):
    page.goto(f"{base}/app/#/p/{SLUG}/{where}")


def in_directory(page, base):
    """The saved project on the Projects page, read again from the account. The page is left first: a new address and a reload
    at once throw the first request away, and Safari's engine on Linux calls that an error of the page."""
    page.goto("about:blank")
    page.goto(base + "/app/#/")
    return page.get_by_role("list", name="Saved projects").get_by_role("heading", name=NAME, exact=True)


def sign_in(page, base):
    page.goto(base + "/app/")
    button(page, "Sign in with Apify").click()
    page.get_by_role("link", name="Allow").click()
    expect(page.get_by_role("heading", name="Add your first website")).to_be_visible()


def new_project(page, base):
    main = page.locator("#main")
    expect(main.get_by_role("textbox")).to_have_count(1)  # one card, one field, one button
    expect(main.get_by_role("checkbox")).to_have_count(0)
    expect(main.locator(".su-ai")).to_have_count(1)  # the line about AI, shown or taken away by a service that cannot
    expect(main.get_by_role("button", name="+ New project")).to_have_count(0)
    easy_to_use(main, "Audit my website")
    if SHOTS:
        page.screenshot(path=str(Path(SHOTS) / f"first-website-{page.viewport_size['width']}.png"))
    dialog = first_website(page, SITE)
    easy_to_use(dialog, "Save only")
    button(dialog, "Save only").click()
    expect(page).to_have_url(f"{base}/app/#/p/{SLUG}/home")
    expect(page.get_by_role("heading", name=NAME, exact=True)).to_be_visible()


def search_console(page):
    return page.locator('[data-connection="gsc"]')


def connect_an_app(page, base):
    """Search Console: Google's own page and back. The one property that fits this website is picked and read at once."""
    open_project(page, base, "settings/connections")
    search_console(page).get_by_role("button", name="Connect Search Console").click()
    page.get_by_role("link", name="Allow").click()
    expect(search_console(page)).to_contain_text("Picked for you: sc-domain:" + SITE)
    expect(search_console(page)).to_have_attribute("data-tone", "good", timeout=15_000)


def fill_in(page, base):
    """The first goal, to-do, site to contact and correction of what the website says."""
    open_project(page, base, "settings/schedules")
    page.locator("details.c6-more > summary").click()
    button(page, "Set project brief").click()
    window = page.get_by_role("dialog", name="Edit project brief")
    easy_to_use(window, "Save brief")
    window.get_by_label("Business goal").fill(GOAL)
    button(window, "Save brief").click()
    expect(window).to_have_count(0)

    open_project(page, base, "todo")
    button(page, "New to-do").last.click()
    window = page.get_by_role("dialog", name="New to-do")
    easy_to_use(window, "Save to-do")
    window.get_by_label("Action", exact=True).fill(TODO)
    button(window, "Save to-do").click()
    expect(window).to_have_count(0)

    open_project(page, base, "outreach")
    button(page, "Add a site to contact").last.click()
    window = page.get_by_role("dialog", name="Add a site to contact")
    easy_to_use(window, "Save site")
    # Only what the short form asks for. The rest is under "More details" and can wait.
    window.get_by_label("Recipient email").fill("editor@shipping-news.example")
    window.get_by_label("Specific source page").fill("https://shipping-news.example/tools")
    window.get_by_label("Why this fits their readers").fill("Their readers run small shops.")
    button(window, "Save site").click()
    expect(window).to_have_count(0)

    open_project(page, base, "settings/setup")
    about = page.get_by_role("region", name="About this website")
    button(about, "Edit buyers").click()
    about.get_by_role("textbox", name="Buyers").fill(BUYERS)
    about.get_by_role("textbox", name="Buyers").press("Enter")
    expect(about.get_by_text("Buyers saved.", exact=True)).to_be_visible()


def look_at_the_ai_check(page, base):
    """The biggest window, opened and closed again: nothing is asked."""
    open_project(page, base, "home")
    press_ai_check(page)
    window = page.get_by_role("dialog", name="AI check")
    easy_to_use(window, "Start the AI check")
    button(window, "Change the country and language").click()
    easy_to_use(window, "Cancel")
    button(window, "Cancel").click()
    expect(window).to_have_count(0)


def windows_stay_still(page):
    """What a press in the button row says comes into sight. From the moment the person goes on in the window, nothing
    moves under their hands."""
    page.evaluate("""() => {
        const h = CB.h, says = h('p', {role: 'status'}), long = h('div'), box = h('input', {type: 'checkbox'});
        const say = words => () => { says.textContent = words; };
        long.style.height = '2000px';
        box.addEventListener('change', say('Ticked.'));
        CB.flows.dialog('A long window', h('div', {}, says, long, h('label', {}, box, 'Include it')),
            [{label: 'Check it', onclick: say('Checked.')}]);
    }""")
    window = page.get_by_role("dialog", name="A long window")
    box = window.get_by_role("checkbox", name="Include it")
    box.scroll_into_view_if_needed()
    button(window, "Check it").click()
    expect(window.get_by_text("Checked.", exact=True)).to_be_in_viewport()
    box.check()
    expect(window.get_by_text("Ticked.", exact=True)).not_to_be_in_viewport()
    expect(box).to_be_in_viewport()
    window.get_by_role("button", name="Close").click()


def lose_the_connection(page, device):
    """A browser can say "offline" while every save works, as an iPhone did. Only the silence of our own server counts."""
    notice = page.get_by_text("No connection. Changes will not save until it is back.", exact=True)
    with page.expect_response("**/favicon.svg"):
        page.evaluate("dispatchEvent(new Event('offline'))")
    expect(notice).to_have_count(0)
    device.set_offline(True)
    expect(notice).to_be_visible()
    device.set_offline(False)
    expect(notice).to_have_count(0)
    expect(page.get_by_text("Back online", exact=True)).to_be_visible()


def still_there(page, base):
    """All of it, each on its own page and read again from the account."""
    expect(in_directory(page, base)).to_be_visible()
    easy_to_use(page.locator("body"))
    open_project(page, base, "settings/schedules")
    page.locator("details.c6-more > summary").click()
    expect(page.get_by_text(GOAL, exact=True)).to_be_visible()
    open_project(page, base, "todo")
    expect(page.get_by_text(TODO, exact=True).first).to_be_visible()
    easy_to_use(page.locator("body"))
    open_project(page, base, "outreach")
    expect(page.get_by_text("shipping-news.example").first).to_be_visible()
    easy_to_use(page.locator("body"))
    open_project(page, base, "settings/setup")
    expect(page.get_by_role("region", name="About this website")).to_contain_text(BUYERS)
    easy_to_use(page.locator("body"))
    open_project(page, base, "settings/connections")
    expect(search_console(page)).to_have_attribute("data-tone", "good")
    open_project(page, base, "google")
    # In the list of searches: on a phone the parts above it are closed rows, and the list itself is never folded.
    expect(page.locator(".sr-queries").get_by_text("shipping labels").first).to_be_visible()
    fits_viewport(page)


def delete_for_good(page, base, account):
    check = {"tool": "scheduled_check", "arguments": {"project": SLUG, "url": "https://" + SLUG}}
    account.made_by_hand("monday-round", (ACTOR_ID, check), (ACTOR_ID, {**check, "arguments": {"project": "another-shop"}}))
    expect(in_directory(page, base)).to_be_visible()
    page.get_by_label("Rename or delete " + NAME).click()
    button(page, "Delete project").click()
    window = page.get_by_role("dialog", name="Delete project")
    window.get_by_role("textbox").fill(SLUG)
    button(window, "Delete project").click()
    expect(window).to_have_count(0)
    left_on = page.get_by_role("dialog", name="Still on in Apify")  # it checks another shop too, so only the person can change it
    expect(left_on).to_contain_text("monday-round")
    fits_viewport(page)
    left_on.get_by_text("Close", exact=True).click()
    expect(page.get_by_role("heading", name="Add your first website")).to_be_visible()
    left = account.holding(SLUG)
    assert not left, left


def walk(browser, name, options, shots=None):
    account, errors = Account(), []
    with citebase(account) as base, serve(SITE, PIGEON):
        device = open_device(browser, base, options, errors)
        page = open_page(device, errors)
        sign_in(page, base)
        new_project(page, base)
        expect(in_directory(page, base)).to_be_visible()
        connect_an_app(page, base)
        fill_in(page, base)
        look_at_the_ai_check(page, base)
        windows_stay_still(page)
        still_there(page, base)
        lose_the_connection(page, device)
        assert not errors, errors
        page.close()

        account.next_day()
        page = open_page(device, errors)
        still_there(page, base)
        if shots:
            in_directory(page, base)
            page.screenshot(path=str(Path(shots) / f"first-day-{name.split()[-1]}.png"))
        made = sorted(kind for who, kind, named in account.made if who == ENGINE)
        assert made == ["queue", "queue", "store", "store"], account.made  # the queues: revisions, and who saves next
        delete_for_good(page, base, account)
        new_project(page, base)
        expect(in_directory(page, base)).to_be_visible()
        assert not errors, errors
        device.close()
    print(f"PASS a new customer on {name}: signs in, saves the first project and connects Search Console; all of it is there "
          "at once and the next day; deleting leaves nothing behind and the same website can start again; no field zooms the "
          "page, every window shows its main button, and a lost connection is said only when it is lost")


def main():
    logging.disable(logging.INFO)
    with sync_playwright() as pw, open_browser(pw) as browser:
        for name, options in DEVICES.items():
            walk(browser, name, options, os.environ.get("CITEBASE_SCREENSHOTS"))


if __name__ == "__main__":
    main()
