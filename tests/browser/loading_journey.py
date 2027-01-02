"""Loading that looks like the page: grey blocks in the shape of the page that is coming, from the first moment and
with a slow service; no wait that is only a sentence; nothing that jumps when the page arrives; no pulsing for somebody
who asked for less motion.

Run like first_load_journey.py. CITEBASE_ONLY=shapes,waits,jumps,motion runs some of it."""
from functools import partial
import os

import first_load_journey as first
import project_work_journey as dashboard
from honest_home_journey import JourneyComplete, seed
from playwright.sync_api import expect
from walk_browser import CHANNEL

SIZES = ({"width": 1440, "height": 900}, {"width": 390, "height": 844})
# The shape each address shows (site/app/loading.js, CB.bones.at; boot.js picks the same one before any script).
PROJECT = {"home": "home", "home/todo": "todo", "answers": "answers", "answers/questions": "questions", "answers/competitors": "competitors",
           "answers/evidence": "questions", "google": "search", "google/traffic": "traffic", "google/keywords": "keywords", "site": "site",
           "outreach": "outreach", "reports": "reports", "settings": "settings", "settings/setup": "settings", "settings/connections": "settings",
           "settings/schedules": "settings", "settings/assistants": "settings"}
WORKSPACE = {"#/": "projects", "#/activity": "activity", "#/schedules": "schedules", "#/account": "account"}
ADDRESSES = [(f"#/p/desk/{section}", shape, True) for section, shape in PROJECT.items()] + [(address, shape, False) for address, shape in WORKSPACE.items()]
# Every answer of the service is late, each by its own time, so a page is seen loading for a second or two.
SLOW = """(() => { const real = window.fetch, wait = text => 700 + [...text].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 997, 7) % 900;
  window.fetch = async (url, init) => { let asked = String(url);
    try { const b = JSON.parse(init.body); asked += (b.arguments && b.arguments.operation) || b.tool || b.action || ''; } catch {}
    await new Promise(done => setTimeout(done, wait(asked)));
    return real(url, init); }; })()"""
# Watches the page while it loads: which page shapes stood there, whether a turning wheel did, and every line that ends
# in "…" and can be seen (a sentence that says "wait"). Buttons may say "Saving…"; words for screen readers may too,
# and so may the small sentence beside the blocks of a whole page (.load-say): it never stands alone.
# It looks when a frame is drawn, so it sees what a person sees. It does not look in the middle of a change: index.html
# carries the blocks of the project list, and boot.js gives them the shape of the address in the same turn of the browser,
# before a frame. An observer made before boot.js would read the list's blocks there, though they are never painted.
WATCH = """(() => { const seen = window.seen = {shapes: [], wheels: 0, waits: []};
  const quiet = '.sr-only, .bones, .load-say, button, .btn, a, input, textarea, select, option, dialog, .toast2';
  const waits = () => [...document.querySelectorAll('#main *')].filter(e => !e.children.length && /…$/.test((e.textContent || '').trim())
    && !e.closest(quiet) && e.checkVisibility()).map(e => e.textContent.trim());
  window.waitsNow = waits;
  const look = () => { const main = document.querySelector('#main'); if (!main) return;
    for (const b of main.querySelectorAll('.loading2:not(.part) > .bones')) if (!seen.shapes.includes(b.className)) seen.shapes.push(b.className);
    seen.wheels += main.querySelectorAll('.spin').length;
    for (const text of waits()) if (!seen.waits.includes(text)) seen.waits.push(text); };
  const frame = () => { look(); requestAnimationFrame(frame); };
  requestAnimationFrame(frame); setInterval(look, 50); })()"""
# The page is there: no blocks of a page or of a part are left, and nothing says that it is busy.
LOADED = "() => !document.querySelector('#main .loading2, #main[aria-busy=true], #main [aria-busy=true]')"
# What stands in the page right now, for the message of a wait that failed.
SHOWN = """() => { const main = document.querySelector('#main'), name = e => e.tagName.toLowerCase() + '.' + String(e.className).trim().replace(/\\s+/g, '.');
  return {address: location.hash, loading: [...document.querySelectorAll('#main .loading2, #main .bones, #main [aria-busy=true]')].slice(0, 8).map(name),
    main_busy: main ? main.getAttribute('aria-busy') : 'no #main', text: ((main || document.body).innerText || '').trim().slice(0, 200)}; }"""
SEEN_WORDS = """() => [...document.querySelectorAll('#main *')].filter(e => !e.children.length && (e.textContent || '').trim()
  && !e.closest('.sr-only, noscript') && e.checkVisibility()).map(e => e.textContent.trim())"""


# The sentence and the blocks that can be seen do not cover each other.
SAY_CLEAR = """() => { const say = document.querySelector('#main .load-say').getBoundingClientRect();
  return [...document.querySelectorAll('#main .bones > i')].filter(e => e.checkVisibility()).map(e => e.getBoundingClientRect())
    .every(b => b.right <= say.left || b.left >= say.right || b.bottom <= say.top || b.top >= say.bottom); }"""


def classes(shape, framed):
    """The blocks of a whole page, and the ones inside a project whose name and tabs stand already."""
    return {f"bones is-{shape} in-project", f"bones is-{shape}"} if framed else {f"bones is-{shape}"}


def waited(page, what, where, check):
    """One wait. When it fails it says what it waited for, at which address and screen, and what the page showed instead."""
    try:
        return check()
    except Exception as error:
        raise AssertionError(f"waited for {what} at {where}; the page showed {page.evaluate(SHOWN)}") from error


def hold_script(page):
    """Keeps the first script of the dashboard back until the returned release() is called. The parts the dashboard
    fetches later have the same kind of name (bundle.<part>.<hash>.js): once released, they pass too."""
    held, gate = [], {"open": False}
    page.route("**/app/bundle.*.js", lambda route: route.continue_() if gate["open"] else held.append(route))

    def release():
        gate["open"] = True
        while held: held.pop(0).continue_()
    return release


def check_shapes_first(browser, base):
    """Before the script is here: the blocks of the page in the address, one small sentence, no turning wheel."""
    for size in SIZES:
        for address, shape, framed in ADDRESSES:
            with first.visitor(browser, base, **size) as page:
                where = (address, size["width"])
                release = hold_script(page)
                page.goto(base + "/app/" + address, wait_until="commit")
                blocks, wanted = page.locator("#main .bones"), f"bones is-{shape}" + (" in-project" if framed else "")
                waited(page, f"the blocks of this page ({wanted}) before any script", where,
                       lambda: expect(blocks).to_have_class(wanted))                                          # WATCH: boot.js picked the shape
                waited(page, "a block that can be seen", where,
                       lambda: expect(blocks.locator(":scope > i").filter(visible=True).first).to_be_visible())  # WATCH: the sheet shows blocks for it
                assert blocks.locator(":scope > i").filter(visible=True).count() >= 3, where
                waited(page, "the small sentence beside the blocks", where,
                       lambda: expect(page.locator("#main [role=status] .load-say")).to_have_text("Loading Citebase"))
                assert page.evaluate(SEEN_WORDS) == ["Loading Citebase"], (where, page.evaluate(SEEN_WORDS))   # WATCH: one small sentence, the rest is blocks
                assert page.evaluate(SAY_CLEAR), (where, "the sentence stands on a block")                    # WATCH: the sentence covers no block
                expect(page.locator("#main .spin")).to_have_count(0)
                box = blocks.bounding_box()
                assert box["height"] >= 120 and box["width"] <= size["width"], (where, box)  # a short page has a short shape                    # WATCH: fits the screen
                release()
                waited(page, "the finished page: no blocks and nothing busy left", where,
                       lambda: page.wait_for_function(LOADED, timeout=20_000))
    print("PASS before any script each address shows grey blocks in the shape of its page, on a computer and on a phone")


def check_no_sentence_waits(browser, base):
    """A slow service: the blocks of the right page all the way, never a turning wheel, never a wait that is a sentence."""
    for size in SIZES:
        for address, shape, framed in ADDRESSES:
            with first.visitor(browser, base, scripts=(SLOW, WATCH), **size) as page:
                page.goto(base + "/app/" + address)
                waited(page, "blocks of a page seen at least once, then the finished page", (address, size["width"]),
                       lambda: page.wait_for_function("() => window.seen && window.seen.shapes.length > 0 && " + LOADED[6:], timeout=30_000))
                first.settled(page)
                seen, still = page.evaluate("window.seen"), page.evaluate("window.waitsNow()")
                wanted = f"bones is-{shape}" + (" in-project" if framed else "")
                assert seen["shapes"][:1] == [wanted] and set(seen["shapes"]) <= classes(shape, framed), \
                    (address, size["width"], "shapes in the order they were seen", seen["shapes"], "the first must be", wanted)  # WATCH: one shape from first paint to the page
                assert seen["wheels"] == 0, (address, size, "a turning wheel showed")
                only_waiting = [text for text in seen["waits"] if text not in still]                           # words that end in "…" in the finished page are content
                assert not only_waiting, (address, size, only_waiting)                                         # WATCH: a sentence-only wait
    print("PASS with a slow service every page loads as grey blocks of its own shape, without a wheel or a sentence that says wait")


def check_jumps(browser, base):
    """What is on the page does not move when the content takes the place of the blocks."""
    if CHANNEL != "chrome":
        return  # only Chrome measures it
    found = {}
    for size in SIZES:
        for address, _, _ in ADDRESSES:
            with first.visitor(browser, base, scripts=(SLOW, first.JUMPS), **size) as page:
                page.goto(base + "/app/" + address)
                waited(page, "the finished page: no blocks and nothing busy left", (address, size["width"]),
                       lambda: page.wait_for_function(LOADED, timeout=30_000))
                first.settled(page)
                jumps = page.evaluate("window.jumps")
                found[size["width"], address] = (round(sum(jump[0] for jump in jumps), 3), sorted(jumps, reverse=True)[:3])
    if os.environ.get("CITEBASE_JUMPS"):
        for place, (total, worst) in found.items(): print(*place, total, *(worst if total > 0.02 else []), sep="\n    " if total > 0.02 else " ")
    too_much = {place: jumps for place, jumps in found.items() if jumps[0] >= first.JUMP_LIMIT}
    assert not too_much, too_much                                                                              # WATCH: layout shift under 0.1
    print("PASS nothing jumps when a slow page arrives; the most is", max(total for total, _ in found.values()))


def check_less_motion(browser, base):
    """The blocks pulse softly. For somebody who asked for less motion they stand still."""
    moving = "() => { const b = document.querySelector('#main .bones'); return [getComputedStyle(b).animationName, getComputedStyle(b.querySelector('i')).animationName]; }"
    for motion, wanted in (("no-preference", ["bone-pulse", "none"]), ("reduce", ["none", "none"])):
        with first.visitor(browser, base) as page:
            page.emulate_media(reduced_motion=motion)
            release = hold_script(page)
            page.goto(base + "/app/#/p/desk/home", wait_until="commit")
            waited(page, "a block that can be seen before any script", ("#/p/desk/home", motion),
                   lambda: expect(page.locator("#main .bones > i").filter(visible=True).first).to_be_visible())
            assert page.evaluate(moving) == wanted, (motion, page.evaluate(moving))                            # WATCH: no pulsing with less motion
            release()
            waited(page, "the name of the project, Mail Otter, as a heading", ("#/p/desk/home", motion),
                   lambda: expect(page.get_by_role("heading", name="Mail Otter").first).to_be_visible(timeout=10_000))
    print("PASS the blocks pulse softly, and stand still for somebody who asked for less motion")


def walk(page, base, call, ops):
    seed(call, "desk")
    browser = page.context.browser
    only = os.environ.get("CITEBASE_ONLY", "")
    for name, check in (("shapes", partial(check_shapes_first, browser, base)), ("waits", partial(check_no_sentence_waits, browser, base)),
                        ("jumps", partial(check_jumps, browser, base)), ("motion", partial(check_less_motion, browser, base))):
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
        print("PASS loading that looks like the page")
