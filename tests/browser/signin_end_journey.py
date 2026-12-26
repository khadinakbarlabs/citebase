"""A sign-in that ends, is renewed or is checked slowly: nobody loses a word, the page or the sign-in itself.

The real sign-in function and the real pages in a browser, with a made-up Apify whose renewal key works only once."""
import json
import re
import subprocess
import tempfile
from contextlib import contextmanager
from pathlib import Path
from urllib.parse import quote
from urllib.request import urlopen

from playwright.sync_api import expect, sync_playwright

from walk_browser import CHANNEL, pictures_on_failure

HOUR = 3600
KEPT = "Your sign-in ended. Sign in again to continue. Your text is kept. After you sign in, open “New to-do” again and your text is in it."
# A window with the keeper of unsaved words, as every window with a Save button has it.
OPEN_WINDOW = """() => { const h = CB.h;
  CB.flows.dialog('New to-do', h('div', {class: 'form'}, h('label', {}, h('span', {text: 'Action'}), h('input', {name: 'Action'}))), [
    {label: 'Cancel', ghost: true},
    {label: 'Save to-do', onclick: () => { CB.work('acme', 'action_save', {}).catch(() => {}); }}], {typed: 'acme/todo/new'}); }"""


class Lab:
    def __init__(self, base): self.base = base

    def set(self, **values):
        query = "&".join(f"{name}={quote(json.dumps(value))}" for name, value in values.items())
        with urlopen(f"{self.base}/fixture-lab?{query}", timeout=5) as answer: return json.load(answer)


@contextmanager
def person(browser, lab, opened, owner=1, **options):
    lab.set(over=False, shift=0, owner=owner, delay=0, lose=0, renewed=0, refused=0, lines=[])
    ctx = browser.new_context(ignore_https_errors=True, service_workers="block", **options)
    opened.append(ctx)
    page = ctx.new_page()
    page.set_default_timeout(8000)
    page.goto(lab.base + "/app/")
    sign_in(page)
    try: yield ctx, page
    finally: ctx.close()


def sign_in(page):
    page.get_by_role("button", name="Sign in with Apify").click()
    page.get_by_role("link", name="Allow fixture").click()
    signed_in(page)


def signed_in(page): expect(page.locator("summary.account-trigger")).to_be_visible(timeout=20_000)


def go(page, address):
    page.evaluate("address => { location.hash = address; }", address)
    page.wait_for_timeout(150)


def named(page, owner): expect(page.locator(f"summary[aria-label='Account menu for fixture-owner-{owner}']")).to_have_count(1)


def write_and_lose(page, lab, words):
    go(page, "#/account")
    page.evaluate(OPEN_WINDOW)
    page.get_by_label("Action").fill(words)
    lab.set(over=True, shift=HOUR + 60)
    page.get_by_role("button", name="Save to-do").click()


def kept_in_tab(page): return page.evaluate("Object.entries({...sessionStorage, ...localStorage}).flat().join(' ')")


def check_words(browser, lab, opened):
    with person(browser, lab, opened) as (_, page):
        named(page, 1)
        write_and_lose(page, lab, "Call the printer")
        expect(page.locator(".signin-notice")).to_have_text(KEPT)
        expect(page.get_by_role("dialog")).to_have_count(0)
        assert "#" not in page.url, "the next person at this computer does not read the address"
        assert not re.search("fixture-(owner|access|refresh)", kept_in_tab(page)), "no name and no key in the browser's storage"
        lines = lab.set()["lines"]
        assert len(lines) == 1 and re.fullmatch(r"citebase sign-in: ended, Apify refused the renewal: no reason given \(1 h old, renewed 0 times\)", lines[0]), lines
        # Turning back at Apify loses nothing either.
        page.get_by_role("button", name="Sign in with Apify").click()
        page.goto(lab.base + "/app/?error=access_denied&state=x")
        expect(page.locator(".signin-notice")).to_contain_text("Your text is kept. After you sign in it is there again.")
        lab.set(over=False)
        sign_in(page)
        expect(page).to_have_url(lab.base + "/app/#/account")
        expect(page.get_by_text("Your unsaved text is kept. Open the same window again and your text is in it.")).to_be_visible()
        page.evaluate(OPEN_WINDOW)
        expect(page.get_by_label("Action")).to_have_value("Call the printer")
    print("PASS a sign-in that ends while somebody types: the words and the page are there after signing in again")

    with person(browser, lab, opened) as (_, page):
        named(page, 1)
        write_and_lose(page, lab, "Not for others")
        expect(page.locator(".signin-notice")).to_have_text(KEPT)
        lab.set(over=False, owner=2)
        sign_in(page)
        named(page, 2)
        expect(page.get_by_role("heading", name="Add your first website")).to_be_visible()
        assert "account" not in page.url
        page.evaluate(OPEN_WINDOW)
        page.wait_for_timeout(300)
        expect(page.get_by_label("Action")).to_have_value("")
        assert "Not for others" not in kept_in_tab(page) and "#/account" not in kept_in_tab(page)
    print("PASS another account that signs in finds neither the page nor the words")

    with person(browser, lab, opened) as (ctx, page):
        named(page, 1)
        go(page, "#/account")
        page.evaluate(OPEN_WINDOW)
        page.get_by_label("Action").fill("Private")
        other = ctx.new_page()
        other.goto(lab.base + "/app/")
        signed_in(other)
        other.locator("summary.account-trigger").click()
        other.get_by_role("button", name="Sign out").click()
        for tab in (other, page):
            expect(tab.locator(".signin-notice")).to_have_text("You are signed out.")
            assert "Private" not in kept_in_tab(tab) and "#" not in tab.url
        assert lab.set()["lines"][-1].startswith("citebase sign-in: ended, signed out on purpose")
    print("PASS signing out on purpose leaves nothing, also in the other tab")


def check_named_window(browser, lab, opened):
    """The sentence names a window only when that window has the words."""
    with person(browser, lab, opened) as (_, page):
        named(page, 1)
        go(page, "#/account")
        page.evaluate(OPEN_WINDOW)
        page.get_by_label("Action").fill("Kept words")
        page.keyboard.press("Escape")
        page.get_by_role("button", name="Close and keep it").click()
        page.evaluate("CB.flows.deleteProject('acme', 'Acme')")
        page.get_by_role("dialog").get_by_role("textbox").fill("acm")
        lab.set(over=True, shift=HOUR + 60)
        page.evaluate("CB.work('acme', 'action_save', {}).catch(() => {})")
        expect(page.locator(".signin-notice")).to_have_text("Your sign-in ended. Sign in again to continue. Your text is kept. After you sign in it is there again.")
    print("PASS the sentence after a sign-in that ended names only a window that has kept words")


def session_cookies(ctx): return [cookie["name"] for cookie in ctx.cookies() if re.search("_(session|login)", cookie["name"])]


def check_sign_out_during_renewal(browser, lab, opened):
    """A renewal takes seconds. Signing out does not wait for it, and its late answer brings nobody back."""
    for closed in (True, False):
        with person(browser, lab, opened) as (ctx, page):
            named(page, 1)
            second = ctx.new_page()
            second.goto(lab.base + "/app/")
            named(second, 1)
            lab.set(shift=HOUR - 240, delay=5000)
            page.evaluate("() => dispatchEvent(new Event('focus'))")  # the answer brings the service's clock
            page.wait_for_timeout(500)
            page.evaluate("() => { CB.refresh(); CB.history().catch(() => {}); }")
            page.wait_for_timeout(400)
            assert lab.set()["renewed"] == 1, "no renewal is under way"
            page.evaluate("""() => { const real = window.fetch; window.fetch = async (url, init) => {
                if (init && String(init.body).includes('"logout"')) await new Promise(done => setTimeout(done, 400));
                return real(url, init); }; }""")
            page.locator("summary.account-trigger").click()
            page.get_by_role("button", name="Sign out").click()
            expect(page.get_by_role("button", name="Signing out…")).to_be_visible(timeout=1000)
            for tab in (page, second):
                expect(tab.locator(".signin-notice")).to_have_text("You are signed out.", timeout=2500)
            if closed:
                page.close()
                second.close()
            ctx.new_page().wait_for_timeout(5500)
            if not closed:
                assert session_cookies(ctx) == [], session_cookies(ctx)
            later = ctx.new_page()
            later.goto(lab.base + "/app/")
            expect(later.get_by_role("button", name="Sign in with Apify")).to_be_visible()
            later.wait_for_timeout(500)
            assert session_cookies(ctx) == [], session_cookies(ctx)
            assert lab.set()["lines"][-1].startswith("citebase sign-in: ended, signed out on purpose")
    print("PASS signing out during a renewal is done at once, and the late renewal leaves nothing for the next person")


def check_reload(browser, lab, opened):
    with person(browser, lab, opened) as (_, page):
        named(page, 1)
        go(page, "#/account")
        lab.set(shift=HOUR + 60, delay=3000)
        page.goto("about:blank")
        page.goto(lab.base + "/app/#/account", wait_until="domcontentloaded")
        for _ in range(3):
            expect(page.get_by_text("Checking your sign-in")).to_be_visible(timeout=500)
            page.wait_for_timeout(400)
            page.reload(wait_until="domcontentloaded")
        signed_in(page)
        expect(page).to_have_url(lab.base + "/app/#/account")
        state = lab.set()
        assert (state["renewed"], state["refused"]) == (1, 0), state
    print("PASS reloading three times while a slow renewal runs: always words on the page, one renewal, still signed in")


def check_renewals(browser, lab, opened):
    with person(browser, lab, opened) as (ctx, page):
        named(page, 1)
        sent = {"n": 0}

        def cut(route):
            sent["n"] += 1
            return route.abort("connectionreset") if sent["n"] % 5 == 0 else route.fallback()
        ctx.route("**/api/actor/", cut)
        for _ in range(12):
            for address in ("#/activity", "#/", "#/schedules"):
                page.evaluate("CB.refresh()")
                go(page, address)
        assert sent["n"] >= 36, sent
        state = lab.set()
        assert (state["renewed"], state["refused"]) == (0, 0), state
        signed_in(page)
    print("PASS one request in five cut off: no renewal before the hour is over, nobody signed out")

    clock = """(() => { const off = %d, D = Date; window.Date = class extends D {
        constructor(...a) { if (a.length) super(...a); else super(D.now() + off); } static now() { return D.now() + off; } }; })()"""
    for name, off in (("an hour fast", HOUR), ("two days fast", 48 * HOUR), ("two days slow", -48 * HOUR)):
        with person(browser, lab, opened) as (ctx, page):
            named(page, 1)
            ctx.add_init_script(clock % (off * 1000))
            page.reload()
            signed_in(page)
            for address in ("#/activity", "#/", "#/schedules", "#/account"):
                page.evaluate("CB.refresh()")
                go(page, address)
            assert lab.set()["renewed"] == 0, name
            # The service's clock is moved, so the page has to learn the new time first, as it does with every answer.
            lab.set(shift=HOUR + 60)
            page.evaluate("async () => { CB.refresh(); await CB.history(); }")
            state = lab.set()
            assert (state["renewed"], state["refused"]) == (1, 0), (name, state)
    print("PASS a computer clock that is wrong changes nothing: one renewal when the hour is over, none before")

    with person(browser, lab, opened) as (ctx, page):
        named(page, 1)
        second = ctx.new_page()
        second.goto(lab.base + "/app/")
        named(second, 1)
        lab.set(shift=HOUR + 60)
        for tab in (page, second):
            tab.evaluate("""() => { CB.refresh(); window.both = Promise.all([CB.history('', true), CB.apify('GET', 'users/me')])
                .then(() => 'fine', e => String(e)); }""")
        assert [tab.evaluate("window.both") for tab in (page, second)] == ["fine", "fine"]
        state = lab.set()
        assert (state["renewed"], state["refused"]) == (1, 0), state
    print("PASS two tabs at the end of the hour renew once")


def check_lost_renewal(browser, lab, opened):
    with person(browser, lab, opened) as (_, page):
        named(page, 1)
        # Four minutes before the hour is over the page asks for the next key. The answer never arrives, and the old
        # renewal key is worth nothing any more. The present key still works, so the person goes on with it.
        lab.set(shift=HOUR - 240, lose=1)
        page.reload()
        signed_in(page)
        page.wait_for_timeout(500)
        assert lab.set()["renewed"] == 1
        page.reload()
        signed_in(page)
        page.evaluate("async () => { CB.refresh(); await CB.history(); await CB.work('acme', 'action_save', {}); }")
        signed_in(page)
        assert not any("ended" in line for line in lab.set()["lines"])
    print("PASS an early renewal whose answer is lost ends nothing while the present key works")


def main():
    script = Path(__file__).with_name("site_session_fixture.cjs")
    with tempfile.TemporaryDirectory() as output:
        server = subprocess.Popen(["node", str(script), output], stdout=subprocess.PIPE, text=True)
        try:
            base, tls_port = json.loads(server.stdout.readline())
            opened = []
            with sync_playwright() as pw, pictures_on_failure(lambda: opened[-1:]):
                rules = (f"MAP console.apify.com 127.0.0.1:{tls_port}, MAP api.apify.com 127.0.0.1:{tls_port}, "
                         "MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost")
                browser = pw.chromium.launch(channel=CHANNEL, args=["--host-resolver-rules=" + rules, "--no-proxy-server"])
                for check in (check_words, check_named_window, check_sign_out_during_renewal, check_reload, check_renewals, check_lost_renewal): check(browser, Lab(base), opened)
                browser.close()
        finally:
            server.terminate()
            server.wait(timeout=5)


if __name__ == "__main__":
    main()
