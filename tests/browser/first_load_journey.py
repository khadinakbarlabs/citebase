"""What a customer sees while the dashboard loads: words at once, a sentence and a button when a file does not arrive, every
page complete when it is the first one opened, nothing that jumps, and a line when a newer version is live.

Run like project_work_journey.py. CITEBASE_BROWSER_CHANNEL=webkit walks through it in Safari's engine."""
from contextlib import contextmanager
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import tempfile
import threading

import project_work_journey as dashboard
import build_site
from honest_home_journey import JourneyComplete, seed
from playwright.sync_api import expect
from walk_browser import CHANNEL

LOST = "The dashboard did not load. Reload the page."
SECTIONS = ("home", "home/todo", "answers", "answers/questions", "answers/competitors", "answers/evidence", "google", "google/traffic",
            "google/keywords", "site", "outreach", "reports", "settings", "settings/setup", "settings/connections", "settings/schedules",
            "settings/assistants")
WORKSPACE = ("#/", "#/activity", "#/schedules", "#/account", "#/assistants?project=desk", "#/inbox")
JUMP_LIMIT = 0.1
# Every answer of the service takes its own time, always the same one, so the parts of a page arrive one after another.
UNEVEN = """(() => { const real = window.fetch, wait = text => 120 + [...text].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 997, 7) % 600;
  window.fetch = async (url, init) => { let asked = String(url);
    try { const b = JSON.parse(init.body); asked += (b.arguments && b.arguments.operation) || b.tool || b.action || ''; } catch {}
    await new Promise(done => setTimeout(done, wait(asked)));
    return real(url, init); }; })()"""
JUMPS = """(() => { window.loops = []; addEventListener('error', e => { if (/ResizeObserver loop/.test(e.message)) window.loops.push(location.hash); });
  window.jumps = []; new PerformanceObserver(list => list.getEntries().forEach(e => { if (!e.hadRecentInput) window.jumps.push([e.value,
    ...e.sources.slice(0, 3).map(s => { const n = s.node && (s.node.nodeType === 1 ? s.node : s.node.parentElement);
      return (n ? n.tagName + '.' + n.className + ' "' + (n.innerText || '').trim().slice(0, 30) + '"' : '?') + ' y ' + Math.round(s.previousRect.y) + '>' + Math.round(s.currentRect.y)
        + ' h ' + Math.round(s.previousRect.height) + '>' + Math.round(s.currentRect.height); })]); })).observe({type: 'layout-shift', buffered: true}); })()"""


@contextmanager
def visitor(browser, base, *, signed_in=True, scripts=(), **size):
    errors = []
    page = dashboard.browser_page(browser, base, errors, signed_in=signed_in)
    if size: page.set_viewport_size(size)
    for script in scripts: page.context.add_init_script(script)
    try:
        yield page
        broken = [error for error in errors if error.startswith("Page exception") and "about:blank" not in error]
        assert not broken, broken
    finally: page.context.close()


def files(page, base):
    """The files the page asks for before it can show anything, and the file of each late part."""
    html = page.request.get(base + "/app/").text()
    first = re.findall(r'<script src="([^"]+)"', html) + re.findall(r'<link rel="stylesheet" href="([^"]+)"', html)
    return [name.rsplit("/", 1)[-1] for name in first], dict(re.findall(r'<meta name="late-(\w+)" content="([^"]+)"', html))


def arrived(page):
    expect(page.get_by_role("heading", name="Your projects", exact=True)).to_be_visible(timeout=10_000)


def check_words_first(browser, base, first):
    """While the script is still on its way the page has its frame, its words and grey placeholders."""
    for size in ({"width": 1440, "height": 900}, {"width": 390, "height": 844}):
        with visitor(browser, base, **size) as page:
            held = []
            page.route("**/app/bundle.*.js", lambda route: held.append(route))
            page.goto(base + "/app/", wait_until="commit")
            expect(page.locator("#main [role=status]")).to_contain_text("Loading your projects")  # for a screen reader; the eye gets the blocks
            expect(page.locator(".side .brand")).to_be_visible()
            expect(page.locator(".bones.is-projects > i").filter(visible=True).first).to_be_visible()
            page.wait_for_timeout(200)
            held.pop(0).continue_()
            arrived(page)
    print("PASS the frame, the words and the placeholders are there before the script")


def check_missing_files(browser, base, first):
    """Each file of the first page in turn: cut off, answered with 404, or empty."""
    def cut(route): route.abort()
    def gone(route): route.fulfill(status=404, body="Not found")
    def empty(route): route.fulfill(status=200, body="", content_type="text/javascript")
    for name in first:
        for how in (cut, gone, empty):
            if how is empty and name.endswith(".css") or how is empty and name == "appearance.js":
                continue  # an empty style sheet is a style sheet
            with visitor(browser, base) as page:
                page.route("**/" + name, how)
                page.goto(base + "/app/#/p/desk/home")
                if name == "boot.js":  # only the watchman itself is missing: everything else still works
                    expect(page.get_by_role("heading", name="Mail Otter").first).to_be_visible(timeout=10_000)
                    continue
                expect(page.get_by_role("heading", name=LOST)).to_be_visible(timeout=10_000)
                page.wait_for_timeout(400)
                shown = page.inner_text("body")
                assert not re.search(r"sample|removed|cannot find|Northwind|Payroll", shown, re.I), (name, shown)
                page.unroute("**/" + name)
                page.get_by_role("button", name="Reload", exact=True).click()
                expect(page.get_by_role("heading", name="Mail Otter").first).to_be_visible(timeout=10_000)
    print("PASS each file of the first page missing in turn: one sentence, Reload, and never the sample projects")


def check_late_parts(browser, base, late):
    """A part that does not arrive: the page says so, Try again brings it, and the rest of the dashboard goes on working."""
    where = {"tools": "home/todo", "results": "answers/questions", "setup": "settings/setup"}
    for part, address in where.items():
        with visitor(browser, base) as page:
            page.route("**/" + late[part], lambda route: route.abort())
            page.goto(f"{base}/app/#/p/desk/{address}")
            again = page.locator("main").get_by_role("button", name="Try again", exact=True)
            expect(again).to_be_visible(timeout=10_000)
            page.unroute("**/" + late[part])
            again.click()
            expect(again).to_have_count(0, timeout=10_000)
            expect(page.locator("main .tabbody")).not_to_contain_text("Opening this page")
    with visitor(browser, base) as page:
        page.route("**/" + late["setup"], lambda route: route.abort())
        page.goto(base + "/app/#/")
        page.get_by_role("button", name="+ New project", exact=True).click()
        expect(page.get_by_text("This window did not load. Check your connection.")).to_be_visible()
        page.unroute("**/" + late["setup"])
        page.locator(".toast2").get_by_role("button", name="Try again", exact=True).click()
        expect(page.get_by_role("dialog")).to_be_visible()
    # A slow line: the press is answered at once, and the window comes when its part is there.
    with visitor(browser, base) as page:
        held = []
        page.route("**/" + late["tools"], lambda route: held.append(route))
        page.goto(base + "/app/#/p/desk/home")
        page.get_by_text("tools", exact=True).first.click()
        page.get_by_role("button", name="Share report", exact=True).click()
        expect(page.get_by_text("Opening…", exact=True)).to_be_visible()
        held.pop(0).continue_()
        expect(page.get_by_role("dialog", name="Share a report")).to_be_visible()
        expect(page.get_by_text("Opening…", exact=True)).to_have_count(0)
    print("PASS a late part that does not arrive: a sentence, Try again, and the page or the window is there")


def settled(page):
    """The words of the page once they stop changing."""
    before, same = None, 0
    for _ in range(60):
        page.wait_for_timeout(150)
        now = page.evaluate("() => document.querySelector('main').innerText + '|' + document.querySelector('.side').innerText")
        same = same + 1 if now == before and "…" not in now[:200] else 0
        before = now
        if same == 5: return now
    return before


def check_first_or_later(browser, base):
    """Every page shows the same when it is the first one opened and when every part was there already."""
    for address in [f"#/p/desk/{section}" for section in SECTIONS] + list(WORKSPACE):
        shown = []
        for everything_first in (False, True):
            with visitor(browser, base) as page:
                if everything_first:
                    page.goto(base + "/app/#/activity")
                    page.evaluate("() => CB.late.load(['setup', 'results', 'tools'])")
                    page.evaluate("address => { location.hash = address; }", address)
                else:
                    page.goto(base + "/app/" + address)
                shown.append(settled(page))
        assert len(shown[0]) > 80 and shown[0] == shown[1], (address, shown)
        assert not re.search(r"\bLoading\b", shown[0]), (address, shown[0])
    print("PASS every page is complete when it is the first one that is opened")


def check_waiting(browser, base):
    """A slow service, or a sign-in that is being renewed: the page somebody goes to says that it is loading."""
    hold = """(() => { const real = window.fetch; window.fetch = (url, init) =>
      window.held && /project_work/.test((init || {}).body) ? new Promise(() => {}) : real(url, init); })()"""
    with visitor(browser, base, scripts=(hold,)) as page:
        silent = []
        for section in SECTIONS:
            page.goto("about:blank")
            page.goto(base + "/app/#/p/desk/" + ("home" if section != "home" else "answers"))
            settled(page)
            page.evaluate("section => { window.held = true; CB.refresh(); location.hash = '#/p/desk/' + section; }", section)
            page.wait_for_timeout(500)
            empty = page.locator("main .tabbody").evaluate("""body => [...body.querySelectorAll('*')].filter(e => {
              const box = e.getBoundingClientRect(); return box.height > 100 && !e.innerText?.trim() && !e.closest('svg, .bones') && !e.querySelector('svg, img') && e.checkVisibility(); })
              .map(e => e.outerHTML.slice(0, 80))""")
            if empty or len(page.locator("main .tabbody").inner_text().strip()) < 8: silent.append((section, empty))
        assert not silent, silent
    print("PASS a page whose answers are late has words, never an empty place")


def check_jumps(browser, base):
    if CHANNEL != "chrome":
        return  # only Chrome measures it
    found = {}
    for width, height in ((1440, 900), (390, 844)):
        for address in ["#/"] + [f"#/p/desk/{section}" for section in SECTIONS] + list(WORKSPACE[1:]):
            with visitor(browser, base, width=width, height=height, scripts=(UNEVEN, JUMPS)) as page:
                page.goto(base + "/app/" + address)
                settled(page)
                jumps = page.evaluate("window.jumps")
                assert not page.evaluate("window.loops"), ("something on this page changes its own size while it is measured", width, address)
                found[width, address] = (round(sum(jump[0] for jump in jumps), 3), sorted(jumps, reverse=True)[:3])
    if os.environ.get("CITEBASE_JUMPS"):
        for (width, address), (total, worst) in found.items(): print(width, address, total, *(worst if total > 0.02 else []), sep="\n    " if total > 0.02 else " ")
    too_much = {place: jumps for place, jumps in found.items() if jumps[0] > JUMP_LIMIT}
    assert not too_much, too_much
    print("PASS nothing jumps while a page loads, on a computer and on a phone; the most is", max(total for total, _ in found.values()))


def check_visitor(browser, base):
    """Somebody who is not signed in: the frame of the dashboard gives way to the sign-in page without a jump."""
    for width, height in ((1440, 900), (768, 1024), (390, 844)):
        with visitor(browser, base, signed_in=False, width=width, height=height, scripts=(UNEVEN, JUMPS)) as page:
            page.goto(base + "/app/")
            expect(page.get_by_role("button", name="Sign in with Apify")).to_be_visible(timeout=10_000)
            expect(page).to_have_title("Sign in · Citebase")
            page.wait_for_timeout(600)
            jumps = page.evaluate("window.jumps")
            assert sum(jump[0] for jump in jumps) <= JUMP_LIMIT, (width, jumps)
    print("PASS the sign-in page arrives without a jump")


SLOW_PROJECT = """(() => { const real = window.fetch; window.fetch = async (url, init) => {
  if (/get_history/.test((init || {}).body) && /"project"/.test(init.body)) await new Promise(done => setTimeout(done, 3000));
  return real(url, init); }; })()"""


def check_opening(browser, base):
    """A project that takes three seconds: at once its menu with the right entry, its name and the title of the tab."""
    for width, height in ((1440, 900), (390, 844)):
        with visitor(browser, base, width=width, height=height, scripts=(SLOW_PROJECT,)) as page:
            page.goto(base + "/app/#/")
            arrived(page)
            page.evaluate("() => { location.hash = '#/p/desk/site'; }")
            page.wait_for_timeout(300)
            here = page.locator(".project-navigation [aria-current=page], .bottombar [aria-current=page]").filter(visible=True)
            expect(here).to_have_count(1)
            expect(here).to_contain_text(re.compile("Site|Fixes"))
            expect(page).to_have_title(re.compile(r"Mail Otter · Citebase$"))
            expect(page.locator("main")).to_contain_text("Opening Mail Otter")
            assert not re.search(r"\bdesk\b", page.inner_text("body")), page.inner_text("body")
            expect(page.get_by_role("heading", name="Mail Otter", exact=True, level=1)).to_be_visible(timeout=10_000)
            # The head says the name once. On a phone it is one line: the name and the tools.
            head = page.locator(".project-masthead")
            expect(page.get_by_role("heading", level=1)).to_have_count(1)
            assert head.inner_text().count("Mail Otter") == 1, head.inner_text()
            if width < 600:
                assert head.bounding_box()["height"] <= 72, head.bounding_box()
                expect(head.get_by_role("link")).to_have_count(0)  # the address stands on wide screens
                expect(head.get_by_role("button", name="Run AI check", exact=True)).to_have_count(0)  # in the tools
        # A bookmark: nobody knows the name yet, so the page says so and shows no internal one.
        with visitor(browser, base, width=width, height=height, scripts=(SLOW_PROJECT,)) as page:
            page.goto(base + "/app/#/p/desk/site")
            expect(page.locator("main")).to_contain_text("Opening your project")
            assert not re.search(r"\bdesk\b", page.inner_text("body")), page.inner_text("body")
            expect(page.locator(".project-navigation [aria-current=page], .bottombar [aria-current=page]").filter(visible=True)).to_have_count(1)
    # The project cannot be read: the title and the menu are the ones of the page that was asked for.
    with visitor(browser, base) as page:
        page.goto(base + "/app/#/")
        arrived(page)
        page.route("**/run", lambda route: route.abort() if '"project"' in (route.request.post_data or "") else route.fallback())
        page.evaluate("() => { location.hash = '#/p/desk/site'; }")
        expect(page.locator("main .err2")).to_be_visible(timeout=15_000)
        expect(page).to_have_title(re.compile(r"Mail Otter · Citebase$"))
        expect(page.locator(".project-navigation [aria-current=page]")).to_have_count(1)
    print("PASS a project that is slow or cannot be read: the right menu entry, its name and its title from the first moment")


def check_nothing_runs(browser, base, first):
    """The watchman and the main file both missing: what stands on the page itself says what to do."""
    with visitor(browser, base) as page:
        for name in first:
            if name.endswith(".js"):
                page.route("**/" + name, lambda route: route.abort())
        page.goto(base + "/app/")
        again = page.locator("#main").get_by_role("link", name="Reload", exact=True)
        expect(again).to_be_hidden()
        expect(again).to_be_visible(timeout=20_000)
        expect(page.locator("#main")).to_contain_text("The dashboard did not load")
    # On an ordinary visit nobody ever sees it.
    with visitor(browser, base) as page:
        page.goto(base + "/app/")
        arrived(page)
        expect(page.get_by_text("The dashboard did not load")).to_have_count(0)
    print("PASS no script at all: a sentence and a button")


def check_new_version(browser, base):
    with visitor(browser, base) as page:
        page.goto(base + "/app/#/p/desk/home/todo")
        page.get_by_role("button", name="New to-do", exact=True).first.wait_for()
        line, back = page.locator(".version-line"), "() => { document.dispatchEvent(new Event('visibilitychange')); }"
        page.clock.install()
        page.clock.fast_forward(61_000)
        page.evaluate(back)
        page.wait_for_timeout(500)
        expect(line).to_have_count(0)  # the same version
        page.route("**/app/version.json", lambda route: route.fulfill(json={"version": "000000000000"}))
        page.get_by_role("button", name="New to-do", exact=True).first.click()
        field = page.get_by_role("dialog").get_by_label("Action", exact=False).first
        field.fill("Call the printer")
        page.clock.fast_forward(61_000)
        page.evaluate(back)
        page.wait_for_timeout(500)
        expect(line).to_have_count(0)  # a window is open
        page.keyboard.press("Escape")
        page.get_by_role("button", name="Close and keep it").click()
        page.clock.fast_forward(4000)
        expect(line).to_contain_text("A new version is ready")
        page.unroute("**/app/version.json")
        line.get_by_role("button", name="Reload", exact=True).click()
        page.get_by_role("button", name="New to-do", exact=True).first.click()
        expect(page.get_by_role("dialog").get_by_label("Action", exact=False).first).to_have_value("Call the printer")
    print("PASS an open tab hears of a new version, never over an open window, and a reload keeps the kept words")


def check_cookies(browser):
    """The website as it is live, where the sign-in is a cookie."""
    class Quiet(SimpleHTTPRequestHandler):
        def log_message(self, *_): pass

    with tempfile.TemporaryDirectory() as folder:
        server = ThreadingHTTPServer(("127.0.0.1", 0), partial(Quiet, directory=folder))
        base = f"http://127.0.0.1:{server.server_port}"
        build_site.build(base, Path(folder))
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            context = browser.new_context(service_workers="block")
            context.add_init_script("Object.defineProperty(Navigator.prototype, 'cookieEnabled', {get: () => false})")
            page = context.new_page()
            page.goto(base + "/app/")
            expect(page.get_by_role("heading", name="Citebase needs cookies to keep you signed in")).to_be_visible()
            expect(page.get_by_text("Safari on an iPhone")).to_be_visible()
            page.get_by_role("link", name="See a sample project").click()
            expect(page.get_by_role("heading", name="Sample projects")).to_be_visible()
            context.close()
        finally:
            server.shutdown()
            server.server_close()
    print("PASS cookies switched off: the page says what is needed and how, and the sample still opens")


def walk(page, base, call, ops):
    seed(call, "desk")
    dashboard.saved_project(call, "zero", "Zero Percent", ["Which shared inbox is best?"])
    browser = page.context.browser
    first, late = files(page, base)
    only = os.environ.get("CITEBASE_ONLY", "")
    for name, check in (("words", partial(check_words_first, browser, base, first)), ("missing", partial(check_missing_files, browser, base, first)),
                        ("late", partial(check_late_parts, browser, base, late)), ("same", partial(check_first_or_later, browser, base)),
                        ("waiting", partial(check_waiting, browser, base)), ("jumps", partial(check_jumps, browser, base)), ("version", partial(check_new_version, browser, base)),
                        ("visitor", partial(check_visitor, browser, base)), ("opening", partial(check_opening, browser, base)), ("nothing", partial(check_nothing_runs, browser, base, first)),
                        ("cookies", partial(check_cookies, browser))):
        if not only or name in only.split(","): check()
    raise JourneyComplete


if __name__ == "__main__":
    dashboard.check_portfolio = walk
    for name in ("check_public_journey", "check_signin", "check_demo_setup", "check_demo_queue", "check_full_view", "check_share_report"):
        setattr(dashboard, name, lambda *a, **k: None)  # covered by project_work_journey.py
    dashboard.check_account_billing = lambda *a, **k: None
    try:
        dashboard.main()
    except JourneyComplete:
        print("PASS the first load")
