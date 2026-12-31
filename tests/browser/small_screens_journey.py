"""The dashboard on small screens: fields an iPhone does not zoom into, the last button of every window in sight and in
reach of the keyboard, Close never covered by what scrolls below it, drop-downs of one height, a "No connection" strip only
while our own server is silent, and no confetti over 0%.

Run like project_work_journey.py. CITEBASE_BROWSER_CHANNEL=webkit walks through it in Safari's engine."""
import project_work_journey as dashboard
from honest_home_journey import JourneyComplete, seed
from playwright.sync_api import expect
from public_ui_journey import fits_viewport, press_ai_check
from walk_browser import CHANNEL

SCREENS = ((375, 812), (320, 568), (1366, 657), (683, 328))  # the last one is a laptop at 200% zoom
FIELDS = """(least) => [...document.querySelectorAll('input:not([type=checkbox], [type=radio]), select, textarea')]
  .filter(e => e.checkVisibility() && parseFloat(getComputedStyle(e).fontSize) < least)
  .map(e => e.outerHTML.slice(0, 90))"""
LOW = """(least) => [...document.querySelectorAll('select:not(.project-switch)')]
  .filter(e => e.checkVisibility() && Math.round(e.getBoundingClientRect().height) < least)
  .map(e => Math.round(e.getBoundingClientRect().height) + 'px ' + e.outerHTML.slice(0, 90))"""
IN_SIGHT = """(button) => { const r = button.getBoundingClientRect(), top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return r.top >= 0 && r.bottom <= innerHeight && button.contains(top) }"""
COVERED = """(button) => { const box = button.closest('dialog'), covered = [];
  for (let y = 0; y <= box.scrollHeight - box.clientHeight; y += 8) {
    box.scrollTop = y;
    const r = button.getBoundingClientRect(), top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    if (!button.contains(top)) covered.push(y + ': ' + top.outerHTML.slice(0, 60));
  }
  box.scrollTop = 0;
  return covered }"""


def windows(page, base):
    """Every kind of window, long and short: (address, what to press, its name, its last button)."""
    def press(name):
        return lambda: page.get_by_role("button", name=name, exact=True).locator("visible=true").first.click()

    def brief():
        page.locator("details.c6-more > summary").click()
        press("Set project brief")()

    return (("home", lambda: press_ai_check(page), "AI check", "Start the AI check"),
            ("todo", press("New to-do"), "New to-do", "Save to-do"),
            ("todo", press("New content draft"), "New content draft", "Save draft"),
            ("settings/schedules", brief, "Edit project brief", "Save brief"),
            ("outreach", press("Add a site to contact"), "Add a site to contact", "Save site"),
            ("reports", press("Make a share link"), "Share a report", "Create public link"))


def check_windows(page, base):
    for width, height in SCREENS:
        page.set_viewport_size({"width": width, "height": height})
        for where, press, name, last in windows(page, base):
            page.goto(base + "/app/#/")
            page.goto(f"{base}/app/#/p/desk/{where}")
            press()
            window = page.get_by_role("dialog", name=name, exact=True)
            button = window.get_by_role("button", name=last, exact=True)
            expect(button).to_be_enabled()
            page.wait_for_timeout(300)  # the window's own small movement ends
            assert button.evaluate(IN_SIGHT), f"{last} is out of sight at {width}x{height}"
            if width == 375:
                assert not page.evaluate(FIELDS, 16), (name, page.evaluate(FIELDS, 16))
            if name == "AI check" and CHANNEL != "webkit":
                for _ in range(40):  # Safari's own setting decides whether Tab stops at buttons
                    page.keyboard.press("Tab")
                    if button.evaluate("(b) => b === document.activeElement"):
                        break
                expect(button).to_be_focused()
            close = window.get_by_role("button", name="Close", exact=True).first
            assert not close.evaluate(COVERED), (name, width, close.evaluate(COVERED))
            close.click()


def check_fields(page, base):
    for width, least, low in ((375, 16, 44), (768, 16, 44), (1366, 0, 40)):
        page.set_viewport_size({"width": width, "height": 800})
        for where in ("", "p/desk/home", "p/desk/todo", "p/desk/answers/questions", "p/desk/answers", "p/desk/site", "p/desk/google",
                      "p/desk/outreach", "p/desk/settings", "schedules", "account"):
            page.goto(f"{base}/app/#/{where}")
            page.wait_for_timeout(500)
            page.locator("main details").evaluate_all("(all) => all.forEach(d => { d.open = true })")
            assert not page.evaluate(FIELDS, least), (width, where, page.evaluate(FIELDS, least))
            assert not page.evaluate(LOW, low), (width, where, page.evaluate(LOW, low))
            if width == 375:
                assert not page.evaluate(WIDE), (where, page.evaluate(WIDE))
            page.locator("main details").evaluate_all("(all) => all.forEach(d => { d.open = false })")
            fits_viewport(page)


def check_activity(page, base):
    """Every check shows its status, its start and how long it took without scrolling sideways."""
    runs = [{"id": "actFixtureRun00001", "actId": "monitor", "status": "SUCCEEDED", "meta": {"origin": "API"},
             "startedAt": "2026-12-20T09:00:00.000Z", "finishedAt": "2026-12-20T09:07:00.000Z"}]
    def answer(route):
        item = {"items": runs} if "actor-runs" in route.request.url else {"id": "monitor", "username": "khadinakbar",
                "name": "ai-search-brand-monitor", "title": "AI Search Brand Monitor for brands, rivals and sources"}
        route.fulfill(json={"data": item}, headers={"access-control-allow-origin": "*"})
    sources = ("https://api.apify.com/v2/actor-runs?*", "https://api.apify.com/v2/acts/monitor")
    for source in sources:
        page.context.route(source, answer)
    for width in (390, 320):
        page.set_viewport_size({"width": width, "height": 800})
        page.goto(base + "/app/#/")
        page.goto(base + "/app/#/activity")
        took = page.get_by_text("took 7 min")
        expect(took).to_be_visible()
        box = took.bounding_box()
        assert box["x"] >= 0 and box["x"] + box["width"] <= width, (width, box)
        fits_viewport(page)
    for source in sources:
        page.context.unroute(source, answer)


def check_connection(page, base):
    page.set_viewport_size({"width": 375, "height": 812})
    strip = page.get_by_text("No connection. Changes will not save until it is back.", exact=True)
    page.goto(base + "/app/#/p/desk/home")
    page.evaluate("() => { Object.defineProperty(Navigator.prototype, 'onLine', { configurable: true, get: () => false }); dispatchEvent(new Event('offline')); }")
    page.wait_for_timeout(2500)
    expect(strip).to_have_count(0)  # the browser says offline, our server answers
    page.context.set_offline(True)
    page.evaluate("() => dispatchEvent(new Event('offline'))")
    expect(strip).to_be_visible(timeout=6000)
    page.evaluate("() => scrollTo(0, 300)")
    page.wait_for_timeout(300)
    box, bar = strip.bounding_box(), page.locator("#side").bounding_box()
    assert box["y"] >= bar["y"] + bar["height"] - 1, (box, bar)  # below the top bar, not over it and not under it
    page.context.set_offline(False)
    expect(strip).to_have_count(0, timeout=8000)


PLACES = """() => { const at = e => { const r = e && e.getBoundingClientRect(); return r && {top: Math.round(r.top), bottom: Math.round(r.bottom)}; };
  const bar = document.querySelector('#bottombar');
  return {bar: at(document.querySelector('#side')), card: at(document.querySelector('#workspace-guide')),
    target: at(document.querySelector('#main .tour-target')), end: bar && bar.offsetHeight ? at(bar.firstElementChild).top : innerHeight}; }"""


def check_tour(browser, base):
    """The tour on a phone: the whole card stands under the top bar, and the control it talks about under the card."""
    context = browser.new_context(viewport={"width": 390, "height": 844}, service_workers="block")
    page = context.new_page()
    for width, height in ((390, 844), (375, 667), (320, 568)):
        page.set_viewport_size({"width": width, "height": height})
        page.goto("about:blank")
        page.goto(base + "/app/?demo=1&tour=1#/p/acme-payroll/home")
        card = page.get_by_role("region", name="Guided dashboard tour")
        for step in range(1, 7):
            expect(card).to_contain_text(f"Step {step} of 6")
            expect(page.locator("#main .tour-target")).to_have_count(1)
            page.wait_for_timeout(1800)  # the page scrolls to the control, and looks once more when it is quiet
            seen = page.evaluate(PLACES)
            assert seen["target"]["bottom"] - seen["target"]["top"] >= 16, (width, step, seen)  # something that can be seen
            assert seen["bar"]["bottom"] <= seen["card"]["top"] and seen["card"]["bottom"] < seen["end"], (width, step, seen)
            assert seen["card"]["bottom"] <= seen["target"]["top"] and seen["target"]["top"] + 24 <= seen["end"], (width, step, seen)
            fits_viewport(page)
            if step < 6:
                card.get_by_role("link", name="Skip", exact=True).click()
    context.close()


TABS = ("home", "home/todo", "answers", "answers/questions", "answers/competitors", "answers/evidence", "google", "google/traffic", "google/keywords",
        "site", "outreach", "reports", "settings/all", "settings/setup", "settings/connections", "settings/schedules", "settings/assistants")
WIDE = """() => [...document.querySelectorAll('main table, main .scroll')].filter(e => e.checkVisibility())
  .filter(e => e.matches('table') ? e.scrollWidth > e.parentElement.clientWidth + 2 || e.getBoundingClientRect().right > innerWidth + 2 : e.scrollWidth > e.clientWidth + 2)
  .map(e => e.tagName + ' ' + e.scrollWidth + '/' + (e.matches('table') ? e.parentElement.clientWidth : e.clientWidth) + ' ' + (e.closest('section, .card') || e).textContent.slice(0, 40))"""
OPEN = """() => { document.querySelectorAll('main details').forEach(d => { d.open = true });
  document.querySelectorAll('main .p-pfold-btn[aria-expanded="false"]').forEach(b => b.click()); }"""
# Home on a phone: the AI score comes before what waits for a yes for the eye AND in the page itself (the Tab key, a screen reader).
HOME_ORDER = """() => { const ai = document.querySelector('.home-score[data-tile="ai"]'), queue = document.querySelector('.home-queue');
  return {before: !!(ai.compareDocumentPosition(queue) & Node.DOCUMENT_POSITION_FOLLOWING), above: ai.getBoundingClientRect().top < queue.getBoundingClientRect().top,
    scores: document.querySelector('.home-scores').getBoundingClientRect().height > 0}; }"""
# Activity keeps its own two lines for every check: the name with who started it, then status, start and how long it took.
# The shared rows step aside: no name of a column before a cell, no "Sort by", no "Show all", every check in sight.
ACTIVITY = """() => { const box = document.querySelector('.act-table'), rows = [...box.querySelectorAll('tbody tr')], top = e => e.getBoundingClientRect().top;
  const seen = e => e.checkVisibility(), row = rows[0].children;
  return {rows: rows.length > 0 && rows.every(seen), name: top(row[1]) < top(row[2]) && Math.abs(top(row[2]) - top(row[4])) < 12,
    plain: [...row].every(cell => getComputedStyle(cell, '::before').content === 'none'), who: [...box.querySelectorAll('.as-by')].every(seen),
    own: ![...box.querySelectorAll('.t-sort, .t-more')].some(seen), fits: box.scrollWidth <= box.clientWidth + 2}; }"""
# An opened row keeps its own title above its part, and the part does not say that title a second time.
FOLDS = """() => [...document.querySelectorAll('main .p-pfold')].map(f => { const name = f.querySelector('.p-pfold-btn').textContent.trim(),
    head = f.querySelector('.p-pfold-head'), body = f.querySelector('.p-pfold-body');
  const again = [...body.querySelectorAll('h1,h2,h3,h4,[aria-label]')].filter(e => e.checkVisibility() && (e.matches('[aria-label]') ? e.getAttribute('aria-label') : e.textContent).trim() === name);
  return !name || !head.checkVisibility() || head.getBoundingClientRect().bottom > body.getBoundingClientRect().top + 1 || again.length ? name || '(no name)' : null; }).filter(Boolean)"""


def check_rows(browser, base):
    """On a phone no table runs off the edge, on any tab of the sample project: a table is drawn as rows there. Home starts
    with the AI score, and Google Search is short, with its four numbers and its chart starting on the first screen."""
    context = browser.new_context(viewport={"width": 375, "height": 812}, service_workers="block")
    page = context.new_page()
    for width, height in ((375, 812), (320, 568)):
        page.set_viewport_size({"width": width, "height": height})
        for tab in TABS:
            page.goto("about:blank")
            page.goto(f"{base}/app/?demo=1#/p/acme-payroll/{tab}")
            expect(page.locator("#main[data-project-tab]")).to_be_visible()
            page.wait_for_timeout(1500)  # the saved results of the sample are drawn
            if (width, tab) == (375, "home"):
                top = page.locator('.home-score[data-tile="ai"]').bounding_box()["y"]
                assert top < 400, f"the AI score starts {top}px down on Home"
            if tab == "home":
                order = page.evaluate(HOME_ORDER)
                assert order == {"before": True, "above": True, "scores": True}, (width, order)
            if (width, tab) == (375, "google"):
                tall = page.evaluate("() => document.documentElement.scrollHeight")
                assert tall < 4 * 812, f"Google Search is {tall}px tall on a phone"
                # The numbers and the chart of the first card: the folded parts below hold numbers of their own.
                for part in (page.locator(".sr-overview .sr-kpi").last, page.locator(".sr-overview .sr-trend svg.chart")):
                    assert part.bounding_box()["y"] < 812, (tab, part.bounding_box())
                expect(page.locator(".sr-queries .sr-table")).to_be_visible()  # the list of searches is never folded
            page.evaluate(OPEN)  # what is folded is measured too
            page.wait_for_timeout(300)
            if tab == "google":
                assert page.locator("main .p-pfold").count() >= 5 and not page.evaluate(FOLDS), (width, page.evaluate(FOLDS))
            assert not page.evaluate(WIDE), (width, tab, page.evaluate(WIDE))
            fits_viewport(page)
        page.goto("about:blank")
        page.goto(f"{base}/app/?demo=1#/activity")
        expect(page.locator(".act-table tbody tr").first).to_be_visible()
        activity = page.evaluate(ACTIVITY)
        assert all(activity.values()), (width, activity)
        fits_viewport(page)
    context.close()


def check_rail(page, base):
    """Between a phone and a computer the menu is narrow: every word in it is whole."""
    for width in (768, 1000):
        page.set_viewport_size({"width": width, "height": 1024})
        for where in ("", "p/desk/home"):
            page.goto(f"{base}/app/#/{where}")
            page.wait_for_timeout(600)
            cut = page.locator("#side .nav-l").evaluate_all("(all) => all.filter(e => e.checkVisibility() && e.scrollWidth > e.clientWidth).map(e => e.textContent)")
            assert not cut, (width, where, cut)


def walk(page, base, call, ops):
    seed(call, "desk")
    call("save_results", {"project": "desk", "settings": {"country": "us", "language": "en"}})  # or the AI check asks where the buyers are
    dashboard.saved_project(call, "zero", "Zero Percent", ["Which shared inbox is best?"])
    check_rail(page, base)
    check_tour(page.context.browser, base)
    check_rows(page.context.browser, base)
    check_windows(page, base)
    check_fields(page, base)
    check_activity(page, base)
    page.goto(base + "/app/#/p/zero/home")
    first = page.get_by_role("region", name="AI tools do not recommend you yet.")
    expect(first).to_be_visible()
    expect(first.locator(".fr-confetti")).to_have_count(0)
    check_connection(page, base)
    raise JourneyComplete


if __name__ == "__main__":
    dashboard.check_portfolio = walk
    for name in ("check_public_journey", "check_signin", "check_demo_setup", "check_demo_queue", "check_full_view", "check_share_report"):
        setattr(dashboard, name, lambda *a, **k: None)  # covered by project_work_journey.py
    dashboard.check_account_billing = lambda *a, **k: None
    try:
        dashboard.main()
    except JourneyComplete:
        print("PASS small screens: fields, windows, drop-downs, tables as rows, the connection strip and the first result")
