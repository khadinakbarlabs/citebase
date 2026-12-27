"""A bad day: every page of the dashboard while the answers go wrong in eight ways, and then the trouble is over.

On each page: a click on the menu answers at once, what could not be read says one plain sentence with one "Try again",
nothing that saves or starts a check is ever repeated, and the page repairs itself without a reload.

The dashboard, the website's own functions and the engine are the real ones, on the practice Apify account of
first_day_journey.py. The page's clock is moved by hand, so nobody waits here for a slow answer.
From the repo root: python tests/browser/bad_day_journey.py [names of the troubles].
"""
import logging
import os
import re
import sys
import time

from playwright.sync_api import expect, sync_playwright

from first_day_journey import (APIFY, DEVICES, NAME, PIGEON, SITE, SLUG, Account, button, citebase, new_project, open_device,
                               open_page, serve, sign_in)
from walk_browser import open_browser, times_slower

APIFY["/v2/schedules"] = {"items": [], "total": 0}
HOME = f"#/p/{SLUG}/"
# The 21 pages: their address and whether they read anything. "Account" and "All settings" are only links and words.
PAGES = {
    "Projects": ("#/", True), "Inbox": ("#/inbox", True), "Activity": ("#/activity", True), "Schedules": ("#/schedules", True),
    "Account": ("#/account", False), "Home": (HOME + "home", True), "To-do": (HOME + "home/todo", True),
    "AI answers": (HOME + "answers", True), "Questions": (HOME + "answers/questions", True),
    "Competitors": (HOME + "answers/competitors", True), "Findings": (HOME + "answers/evidence", True),
    "Google": (HOME + "google", True), "Traffic": (HOME + "google/traffic", True), "Keywords": (HOME + "google/keywords", True),
    "Site fixes": (HOME + "site", True), "Outreach": (HOME + "outreach", True), "Reports": (HOME + "reports", True),
    "Settings": (HOME + "settings/all", False), "Connections": (HOME + "settings/connections", True),
    "Automatic checks": (HOME + "settings/schedules", True), "Project setup": (HOME + "settings", True),
}
TROUBLES = {
    "line cut": None, "502": (502, "<html><body>Bad gateway</body></html>"), "500": (500, '{"error": {}}'),
    "too many": (429, '{"error": {"type": "rate-limit-exceeded", "message": "You have exceeded the rate limit"}}'),
    "not allowed": (403, '{"error": {"type": "insufficient-permissions", "message": "Insufficient permissions for the API token"}}'),
    "not JSON": (200, "<!doctype html><title>Maintenance</title>"), "no answer": "hold", "no answer inside": "hold",
}
# On these days the saved results of a project do arrive, and every part that a page reads for itself fails.
QUIET = {"Projects", "AI answers"}  # what they show then comes with the saved results
INSIDE = {"502", "too many", "not allowed", "not JSON", "no answer inside"}
# What only a programmer can read.
RAW = re.compile(r"Failed to fetch|Load failed|NetworkError|TypeError|SyntaxError|Unexpected token|undefined|\[object|\bNaN\b|JSON (?:at|input)|valid JSON"
                 r"|HTTP|\b(?:429|403|500|502)\b|rate-limit|insufficient|<!doctype|Bad gateway", re.I)
UNSURE = re.compile(r"Connect Search Console to fill|Connect Google to see|nothing yet|No competitors yet|All done|not connected", re.I)
# Everything on the page that says that it could not be read: its sentence and its "Try again" buttons.
CARDS = """() => [...document.querySelectorAll('.read-failed, .err2, .fv-failed, .home-row[role=alert]')].filter(card => card.checkVisibility()).map(card => {
    const words = card.querySelector('p'), again = [...card.querySelectorAll('button')].filter(b => /^(Try|Trying) again/.test(b.textContent));
    return {words: words ? words.textContent.trim() : '', again: again.length};
})"""
WORDS = "() => document.getElementById('main').innerText.replace(/\\s+/g, ' ').trim()"
BUSY = "() => !!document.querySelector('#main .loading2, #main .loading, #main .load-slow, #main[aria-busy=true], #main [aria-busy=true]')"
# The ways a page reads: its own functions and Apify itself. The sign-in is another story (signin_end_journey.py), and
# /api/problem/ only counts the errors that were shown.
ANSWERS = re.compile(r"^https://api\.apify\.com/|/api/(?!session|auth|problem)[a-z]+/$")


class Weather:
    def __init__(self, page, base):
        self.page, self.trouble, self.asked, self.held = page, None, [], []
        page.route(ANSWERS, self.handle)

    def handle(self, route):
        sent = route.request.post_data_json if route.request.method == "POST" and route.request.post_data else {}
        name = (sent.get("arguments") or {}).get("operation") or sent.get("tool") or sent.get("action") or route.request.method
        self.asked.append(name)
        if not self.trouble or (self.trouble in INSIDE and name == "get_history"):
            return route.fallback()
        answer = TROUBLES[self.trouble]
        if answer is None:
            return route.abort("connectionreset")
        if answer == "hold":
            self.held.append(route)
            return None
        return route.fulfill(status=answer[0], body=answer[1], headers={"Access-Control-Allow-Origin": "*"},
                             content_type="text/html" if answer[1].startswith("<") else "application/json")

    def over(self):
        self.trouble = None

    def drop(self):
        """The questions that were never answered. Only a new page forgets them."""
        held, self.held = self.held, []
        for route in held:
            try:
                route.abort()
            except Exception:
                pass  # the page gave it up already


def until(page, what, why, limit=8.0, step=0):
    """Real time passes for the network; `step` milliseconds of the page's own clock pass each time too."""
    end = time.monotonic() + limit
    while not what():
        if time.monotonic() > end:
            raise AssertionError(why() if callable(why) else why)
        if step:
            page.clock.run_for(step)
        page.wait_for_timeout(15)


def quiet(page, weather):
    """The page asks nothing any more and says that nothing is loading."""
    seen = [len(weather.asked), 0]

    def still():
        if page.evaluate(BUSY) or len(weather.asked) != seen[0]:
            seen[:] = [len(weather.asked), 0]
            return False
        seen[1] += 1
        return seen[1] > 6
    until(page, still, lambda: "still loading: " + page.evaluate(WORDS)[:400], limit=15, step=150)


def go(page, address):
    """As a click on a link does it. Gives the milliseconds until another page is on the screen."""
    return page.evaluate("""async address => {
        const main = document.getElementById('main'), before = [document.title, main.dataset.projectTab].join();
        const old = main.innerText, begun = performance.now(); location.hash = address;
        while ([document.title, main.dataset.projectTab].join() === before && main.innerText === old && performance.now() - begun < 3000)
            await new Promise(done => { const line = new MessageChannel(); line.port1.onmessage = done; line.port2.postMessage(0); });
        return performance.now() - begun;
    }""", address)


def check_cards(page, reads):
    cards, words = page.evaluate(CARDS), page.evaluate(WORDS)
    assert not RAW.search(words), (RAW.search(words).group(0), words[:600])
    assert not UNSURE.search(words), (UNSURE.search(words).group(0), words[:600])
    assert cards or not reads, "nothing about the trouble: " + words[:600]
    for card in cards:
        assert card["again"] == 1 and card["words"].endswith(".") and len(card["words"]) < 160, card


def comes(page, words):
    """A part of the page begins its 6 and 30 seconds when it is asked, which on a busy computer is a little after the click."""
    for _ in range(8):
        if words.is_visible():
            return
        page.clock.run_for(1000)
        page.wait_for_timeout(60)
    expect(words).to_be_visible()


def bad_visit(page, weather, trouble, title, good, fine):
    """One page on a bad day. Gives how long the click took to show another page."""
    address, reads = PAGES[title]
    reads = reads and not (trouble in INSIDE and title in QUIET)
    weather.over()
    weather.drop()
    # From a page of the same project, as with a click on its menu. On one of the days the project is not open yet.
    inside = address.startswith(HOME) and trouble != "500"
    go(page, HOME + "settings/all" if inside and title != "Settings" else "#/account" if title == "Projects" else "#/")
    quiet(page, weather)
    page.evaluate("CB.refresh()")
    weather.asked.clear()
    weather.trouble = trouble
    took = go(page, address)
    if TROUBLES[trouble] == "hold":
        page.wait_for_timeout(60)
        page.clock.run_for(6500)
        if reads:
            comes(page, page.locator("#main").get_by_text("Still working.").first)
        page.clock.run_for(25_000)
        if reads:
            comes(page, page.locator("#main").get_by_role("button", name="Try again").first)
        words = page.evaluate(WORDS)
        assert not RAW.search(words), (RAW.search(words).group(0), words[:600])
    else:
        quiet(page, weather)
        check_cards(page, reads)
        if trouble == "not allowed":  # it lasts a minute, so two questions of the page itself fail as well
            page.clock.run_for(60_000)
            quiet(page, weather)
            check_cards(page, reads)
    weather.over()
    if TROUBLES[trouble] == "hold":
        page.evaluate("() => [...document.querySelectorAll('#main button')].filter(b => b.textContent === 'Try again').forEach(b => b.click())")

    def repaired():
        return not page.evaluate(CARDS) and not page.evaluate(BUSY) and page.evaluate(WORDS) == good[title]
    until(page, repaired, lambda: "it did not repair itself.\nNow: " + difference(page.evaluate(WORDS), good[title]), limit=8, step=5000)
    # Whatever else was asked meanwhile is what the menu and the watcher of a running check read on every page.
    strange = [name for name in weather.asked if name not in fine[title] | {"check_job_get", "flush"}]
    assert not strange, ("it asked for something that it never asks for", strange)
    return took


def busy_hands(page, base):
    """The page repairs itself, and never under the hands of somebody who presses or types."""
    held, down = [], [True]

    def apps(route):
        sent = route.request.post_data_json or {}
        if sent.get("action") == "connect":
            held.append(route)
        elif sent.get("service") == "docs" and down[0]:
            route.fulfill(status=502, json={"error": "Google did not answer."})
        else:
            route.fallback()

    page.route("**/api/google/", apps)
    go(page, "#/")
    go(page, HOME + "settings/connections")
    docs, gsc = (page.locator(f'[data-connection="{key}"]') for key in ("docs", "gsc"))
    expect(docs.get_by_role("button", name="Try again")).to_be_visible()
    gsc.evaluate("card => { card.mine = true; }")
    down[0] = False
    gsc.get_by_role("button", name=re.compile("^Connect")).click()
    until(page, lambda: held, "Connect asked nothing")
    for _ in range(3):
        page.clock.run_for(12_000)
        page.wait_for_timeout(60)
    assert gsc.evaluate("card => card.mine === true"), "the page was drawn again while a sign-in was starting"
    held.pop().fulfill(status=503, json={"error": "Google did not answer."})
    until(page, lambda: not docs.get_by_role("button", name="Try again").count(), "it did not repair itself afterwards", step=5000)

    # An open card stays open. Once it is closed the page is drawn again, and the keyboard is still on the same button.
    down[0] = True
    go(page, "#/")
    go(page, HOME + "settings/connections")
    expect(docs.get_by_role("button", name="Try again")).to_be_visible()
    more = page.locator(".cn-toggle:visible").first
    more.click()
    card = more.get_attribute("aria-controls")
    down[0] = False
    for _ in range(3):
        page.clock.run_for(12_000)
        page.wait_for_timeout(60)
    toggle = page.locator(f'[aria-controls="{card}"]')
    expect(toggle).to_have_attribute("aria-expanded", "true")
    expect(docs.get_by_role("button", name="Try again")).to_be_visible()
    toggle.press("Enter")
    until(page, lambda: not docs.get_by_role("button", name="Try again").count(), "it did not repair itself after the card was closed", step=5000)
    until(page, lambda: page.evaluate("document.activeElement.getAttribute('aria-controls')") == card,
          lambda: "the keyboard lost its place: " + page.evaluate("document.activeElement.outerHTML.slice(0, 200)"))

    page.unroute("**/api/google/", apps)

    # The saved results could not be read again. The second question is on its way when the person begins to write.
    go(page, HOME + "settings?step=competitors")
    field = page.locator('main input[type="text"]:visible, main textarea:visible').first
    expect(field).to_be_visible()
    state = ["fail"]

    def history(route):
        if (route.request.post_data_json or {}).get("tool") != "get_history" or not state[0]:
            return route.fallback()
        if state[0] == "hold":
            held.append(route)
            return None
        return route.fulfill(status=502, body="")

    page.route(ANSWERS, history)
    page.evaluate("CB.refresh(); window.dispatchEvent(new HashChangeEvent('hashchange'))")
    expect(page.locator("main .read-failed").first).to_be_visible()
    state[0] = "hold"
    until(page, lambda: held, "it did not ask again", step=2000)
    field.click()
    page.keyboard.type("Boxly and Sons")
    state[0] = None
    for route in held:
        route.fallback()
    page.wait_for_timeout(400)
    assert page.evaluate("document.activeElement.value") == "Boxly and Sons", "the page was drawn again under the hands"
    field.fill("")
    field.blur()
    until(page, lambda: not page.evaluate(CARDS), "it did not repair itself after the typing", step=5000)
    page.unroute(ANSWERS, history)
    print("ok nothing is drawn again while somebody presses or types", flush=True)


def difference(now, good):
    same = len(os.path.commonprefix([now, good]))
    return f"...{now[max(0, same - 80):same + 500]}\nGood: ...{good[max(0, same - 80):same + 500]}"


def bad_day(page, weather, trouble, good, fine):
    begun, slowest, failed = time.monotonic(), (0, ""), []
    for title in PAGES:
        try:
            slowest = max(slowest, (bad_visit(page, weather, trouble, title, good, fine), title))
        except Exception as error:
            if not os.environ.get("KEEP_GOING"):
                raise AssertionError(f"{title}, {trouble}: {error}") from error
            failed.append(title)
            print("RED", trouble, "|", title, "|", str(error)[:1300], flush=True)
    print(f"ok {trouble}: slowest click {slowest[1]} {slowest[0]:.0f} ms ({time.monotonic() - begun:.0f} s)", flush=True)
    assert slowest[0] < 200 * times_slower(), slowest
    assert not failed, failed


def seed(page):
    """A to-do, a site to contact and one saved AI check, so the pages have something to show."""
    items = [{"platform": engine, "brand_mentioned": True, "sentiment": "", "competitor_mentions": ["Boxly"],
              "cited_urls": ["https://reviews.example/labels"], "ai_response_summary": text, "answer_truncated": False,
              "scraped_at": "2026-12-22T08:00:00Z"}
             for engine, text in (("chatgpt", "For a small shop I recommend Parcel Pigeon. Boxly is good too."), ("perplexity", "Boxly has labels."))]
    page.evaluate("""async ([slug, results]) => {
        await CB.work(slug, 'action_save', {title: 'Rewrite the pricing page', status: 'open'});
        await CB.work(slug, 'prospect_save', {email: 'editor@shipping-news.example', sourceUrl: 'https://shipping-news.example/tools',
            readerFit: 'Their readers run small shops.', recipientType: 'editor'});
        const asked = (await CB.work(slug, 'onboarding_get')).questions[0];
        results.items.forEach(item => { item.query = asked.prompt; });
        await CB.tool('import_ai_results', results);
    }""", [SLUG, {"project": SLUG, "snapshot": "baseline", "items": items, "save": True}])


def walk(browser, troubles):
    account, errors = Account(), []
    with citebase(account) as base, serve(SITE, PIGEON):
        device = open_device(browser, base, DEVICES["a computer"], [])
        page = open_page(device, errors)
        sign_in(page, base)
        new_project(page, base)
        seed(page)
        page.close()
        page = open_page(device, errors)
        page.clock.install()
        weather = Weather(page, base)
        page.goto(base + "/app/#/")
        expect(page.get_by_role("heading", name=NAME, exact=True)).to_be_visible()
        go(page, HOME + "home")  # the first result shows once, and is gone after the button under it
        button(page, "Go to my dashboard").click()
        good, fine, begun = {}, {}, time.monotonic()
        for title, (address, _) in PAGES.items():
            go(page, "#/account" if title == "Projects" else "#/")
            quiet(page, weather)
            page.evaluate("CB.refresh()")
            weather.asked.clear()
            go(page, address)
            quiet(page, weather)
            good[title], fine[title] = page.evaluate(WORDS), set(weather.asked)
            assert not page.evaluate(CARDS), (title, page.evaluate(CARDS))
        print(f"ok every page on a good day ({time.monotonic() - begun:.0f} s)", flush=True)
        failed = []
        for trouble in [name for name in troubles if name in TROUBLES] if troubles else TROUBLES:
            try:
                bad_day(page, weather, trouble, good, fine)
            except Exception as error:
                if not os.environ.get("KEEP_GOING"):
                    raise
                failed.append(trouble + ": " + str(error)[:300])
        if not troubles or "busy hands" in troubles:
            weather.over()
            weather.drop()
            busy_hands(page, base)
        faults = [error for error in errors if "HTTP " not in error]
        assert not faults, faults
        assert not failed, failed


if __name__ == "__main__":
    logging.disable(logging.INFO)
    with sync_playwright() as playwright, open_browser(playwright) as chosen:
        walk(chosen, sys.argv[1:])
    print("PASS every page repairs itself after a bad day")
