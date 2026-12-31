"""The design check, the part that measures drawn pages. It opens the sample dashboard at five screen sizes and reads what the
browser really drew: text sizes and weights, spaces, corners, colours of buttons, cards inside cards, sideways scrolling.
On every page it also counts the strong buttons of each layer (the page, and a window over it), looks for a box inside a box,
and reads every transition and animation, once as usual and once with less motion.

The rebuilt page (To-do) must keep every rule. The older pages may not get worse: their number of faults is in design-limits.json
and may only go down. Run with one argument, `--count`, to print the numbers of today for that file.

CITEBASE_SCREENSHOTS keeps a picture of every page. CITEBASE_BROWSER_CHANNEL chooses the browser (walk_browser.py)."""
import concurrent.futures
import functools
import http.server
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import threading

from playwright.sync_api import TimeoutError, sync_playwright
from walk_browser import open_browser

ROOT = Path(__file__).resolve().parents[2]
LIMITS = ROOT / "tests" / "design-limits.json"
SCREENS = ((1440, 900), (1366, 657), (768, 1024), (375, 812), (320, 568))
FIRST_LOOK = ((1366, 657), (375, 812))  # the result is in sight here without scrolling
REBUILT = ("home/todo",)
# Home, AI answers and Competitors are drawn the way they were in 0.5.22 (home-cards.js, answers-classic.js, competitors-classic.js).
OLDER = ("home", "answers", "answers/competitors", "answers/questions", "answers/evidence", "google", "google/traffic", "google/keywords", "site", "outreach", "reports",
         "settings/all", "settings/setup", "settings/connections", "settings/schedules")

MEASURE = """(rebuilt) => {
  const SIZES = [12, 14, 16, 20, 24, 32], WEIGHTS = ['400', '500', '600'], CORNERS = [0, 8, 12], SPACES = [0, 1, 2, 3, 4, 8, 12, 16, 24, 32, 48];
  const main = document.querySelector('#main'), found = [];
  const root = rebuilt ? main.querySelector('.p-page') : main;
  if (!root) return { faults: ['the page has no .p-page column'], main: [], look: null };
  const name = e => e.tagName.toLowerCase() + (typeof e.className === 'string' && e.className ? '.' + e.className.trim().split(/\\s+/).slice(0, 2).join('.') : '');
  const drawn = e => e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && !e.closest('.sr-only, [hidden]') && e.getClientRects().length > 0;
  const add = (rule, e, value) => found.push(rule + ' ' + value + ' on ' + name(e));
  const near = (list, v) => list.some(x => Math.abs(x - v) < 0.6);
  const card = s => s.borderTopWidth !== '0px' && s.borderBottomWidth !== '0px' && s.borderLeftWidth !== '0px' && parseFloat(s.borderTopLeftRadius) >= 10 && s.borderTopStyle !== 'none';
  for (const e of root.querySelectorAll('*')) {
    if (e.closest('svg') && e.tagName !== 'text' || !drawn(e)) continue;
    const s = getComputedStyle(e), box = e.getBoundingClientRect();
    if ([...e.childNodes].some(n => n.nodeType === 3 && n.data.trim()) && box.width > 1) {
      if (!near(SIZES, parseFloat(s.fontSize))) add('text size', e, s.fontSize);
      if (!WEIGHTS.includes(s.fontWeight)) add('text weight', e, s.fontWeight);
    }
    if (e.closest('svg')) continue;
    const corner = parseFloat(s.borderTopLeftRadius);
    if ((s.borderTopWidth !== '0px' || s.backgroundColor !== 'rgba(0, 0, 0, 0)') && !s.borderTopLeftRadius.includes('%') && corner < Math.min(box.height, box.width) / 2 - 1 && !near(CORNERS, corner)) add('corner', e, s.borderTopLeftRadius);
    for (const side of ['paddingTop', 'paddingLeft', 'marginBottom', 'marginTop', 'rowGap', 'columnGap']) {
      const v = Math.abs(parseFloat(s[side]));
      if (v && !near(SPACES, v) && v < 64) add('space ' + side, e, s[side]);
    }
    if (s.boxShadow !== 'none' && !e.matches(':focus-visible')) add('shadow', e, '');
    if (card(s)) { const outer = e.parentElement.closest('.p-card, .p-strip, .card'); if (outer && root.contains(outer) && !e.matches('button, a, input, select, textarea, .p-tag')) add('card in card', e, ''); }
    if (e.scrollWidth > e.clientWidth + 1 && s.textOverflow === 'clip' && ['hidden', 'clip'].includes(s.overflowX) && e.clientWidth > 40 && e.textContent.trim()) add('cut off', e, '');
  }
  // WATCH: the strong button is ink (--main) since "A quieter look"; one that is still violet (--solid) counts as well.
  // A pressed choice (Cards, a tab) is ink too: it shows a state, so it is not counted.
  const tone = v => { const probe = document.createElement('i'); probe.style.color = v; main.append(probe); const c = getComputedStyle(probe).color; probe.remove(); return c; };
  const accents = [tone('var(--main)'), tone('var(--solid)')], state = e => ['aria-pressed', 'aria-checked', 'aria-current', 'aria-selected'].some(a => e.hasAttribute(a));
  const strong = [...main.querySelectorAll('button, a')].filter(e => drawn(e) && !state(e) && accents.includes(getComputedStyle(e).backgroundColor) && e.getBoundingClientRect().height >= 28).map(e => e.textContent.trim().slice(0, 40));
  const look = [root.querySelector('.p-verdict-text'), root.querySelector('.p-tile-value')].map(e => e && { text: e.textContent.trim().slice(0, 120), bottom: Math.round(e.getBoundingClientRect().bottom + scrollY) });
  const bar = document.querySelector('#bottombar'), low = bar && drawn(bar) ? bar.getBoundingClientRect().height : 0;
  return { faults: found, main: strong, look, sight: innerHeight - low, wide: document.documentElement.scrollWidth - innerWidth };
}"""

# One strong button for each layer (the page, and each window over it), and no box inside a box.
LOOK = """() => {
  const main = document.querySelector('#main'), CLEAR = 'rgba(0, 0, 0, 0)';
  const name = e => e.tagName.toLowerCase() + (typeof e.className === 'string' && e.className ? '.' + e.className.trim().split(/\\s+/).slice(0, 2).join('.') : '');
  const drawn = e => e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && !e.closest('.sr-only, [hidden]') && e.getClientRects().length > 0;
  const tone = v => { const p = document.createElement('i'); p.style.color = v; document.body.append(p); const c = getComputedStyle(p).color; p.remove(); return c; };
  const STRONG = [tone('var(--main)'), tone('var(--solid)')];
  // A pressed choice (Cards, a tab, the page you are on) is ink too, and it is a state, not the thing to do next.
  const state = e => ['aria-pressed', 'aria-checked', 'aria-current', 'aria-selected'].some(a => e.hasAttribute(a));
  const windows = [...document.querySelectorAll('dialog[open]')];
  const strong = (root, win) => [...root.querySelectorAll('button, a')].filter(e => drawn(e) && !state(e) && (e.closest('dialog[open]') || null) === win
    && STRONG.includes(getComputedStyle(e).backgroundColor) && e.getBoundingClientRect().height >= 28).map(e => e.textContent.trim().slice(0, 40));
  const layers = [['the page', strong(main, null)]].concat(windows.map(w => ['the window ' + (w.getAttribute('aria-label') || (w.querySelector('h2') || w).textContent.trim().slice(0, 30)), strong(w, w)]));
  // A box: a part with a line all around it, or with a fill that is not the fill it stands on. Controls, groups of choices, tags and table cells are not boxes.
  const SKIP = 'button, a, input, select, textarea, label, summary, svg, svg *, img, table, thead, tbody, tr, th, td, code, kbd, mark, progress, meter, .p-tag, .pill, .sr-only, .seg, [role=radiogroup], [role=tablist]';
  const under = e => { for (let x = e; x; x = x.parentElement) { const c = getComputedStyle(x).backgroundColor; if (c !== CLEAR) return c; } return CLEAR; };
  const box = e => {
    if (e.matches(SKIP) || !drawn(e)) return false;
    const r = e.getBoundingClientRect(), s = getComputedStyle(e);
    if (r.height < 40 || r.width < 120) return false;
    const line = ['Top', 'Right', 'Bottom', 'Left'].every(k => s['border' + k + 'Width'] !== '0px' && s['border' + k + 'Style'] !== 'none' && s['border' + k + 'Color'] !== CLEAR);
    return line || (s.backgroundColor !== CLEAR && s.backgroundColor !== under(e.parentElement));
  };
  const boxes = [];
  for (const root of [main].concat(windows)) {
    const all = new Set([...root.querySelectorAll('*')].filter(e => (e.closest('dialog[open]') || null) === (root === main ? null : root) && box(e)));
    for (const e of all) for (let x = e.parentElement; x && x !== root; x = x.parentElement) if (all.has(x)) { boxes.push(name(e) + ' in ' + name(x)); break; }
  }
  return { layers, boxes };
}"""

# Every transition and animation the browser would run: one of the three speeds, the one curve, nothing of the layout.
# With less motion (still) nothing may move at all.
MOTION = """(still) => {
  const root = getComputedStyle(document.documentElement), ms = v => { v = String(v).trim(); return v.endsWith('ms') ? parseFloat(v) : parseFloat(v) * 1000; };
  const SPEEDS = ['--t-quick', '--t-move', '--t-page'].map(n => ms(root.getPropertyValue(n)));
  const probe = document.createElement('i'); probe.style.transition = 'opacity 1s var(--ease)'; document.body.append(probe);
  const EASE = getComputedStyle(probe).transitionTimingFunction; probe.remove();
  const LAYOUT = /^(all|width|height|(min|max)-(width|height)|top|left|right|bottom|inset.*|margin.*|padding.*|grid-template.*|flex-basis|font-size|border.*width|gap)$/;
  const LOOPS = ['sp', 'bone-pulse', 'tour-pulse'], TIMERS = ['load-lost'];
  const name = e => e.tagName.toLowerCase() + (typeof e.className === 'string' && e.className ? '.' + e.className.trim().split(/\\s+/).slice(0, 2).join('.') : '');
  const list = v => v.split(/,(?![^(]*\\))/).map(x => x.trim()), at = (l, i) => l[i % l.length], found = new Set();
  const ok = t => SPEEDS.some(s => Math.abs(s - t) < 1);
  const read = (e, pseudo) => {
    const s = getComputedStyle(e, pseudo), who = name(e) + (pseudo || '');
    const props = list(s.transitionProperty), times = list(s.transitionDuration).map(ms), curves = list(s.transitionTimingFunction);
    props.forEach((p, i) => { const t = at(times, i); if (!t) return;
      if (still) return found.add('moves with less motion: transition of ' + p + ' on ' + who);
      if (!ok(t)) found.add('speed ' + t + 'ms for ' + p + ' on ' + who);
      if (at(curves, i) !== EASE) found.add('curve ' + at(curves, i) + ' for ' + p + ' on ' + who);
      if (LAYOUT.test(p)) found.add('layout moves: ' + p + ' on ' + who); });
    const names = list(s.animationName), spans = list(s.animationDuration).map(ms), paces = list(s.animationTimingFunction), turns = list(s.animationIterationCount);
    names.forEach((n, i) => { if (n === 'none' || TIMERS.includes(n)) return;
      if (still) return found.add('moves with less motion: ' + n + ' on ' + who);
      if (at(turns, i) === 'infinite') { if (!LOOPS.includes(n) || at(paces, i) !== 'linear') found.add('loop ' + n + ' ' + at(paces, i) + ' on ' + who); return; }
      if (!ok(at(spans, i))) found.add('speed ' + at(spans, i) + 'ms for ' + n + ' on ' + who);
      if (at(paces, i) !== EASE) found.add('curve ' + at(paces, i) + ' for ' + n + ' on ' + who); });
  };
  for (const e of document.querySelectorAll('body, body *')) { read(e); read(e, '::before'); read(e, '::after'); }
  return [...found];
}"""
# Pages outside a project, read for the look and the motion only.  WATCH: new routes in this walk
WORKSPACE = ("", "activity", "schedules", "account")


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


class Server(http.server.ThreadingHTTPServer):
    request_queue_size = 128  # three browsers ask for many files at once; the usual queue of 5 turns some away


def settled(page):
    """The page stands still: nothing says that it is loading and its height stays the same for a moment."""
    page.wait_for_function("""() => { const m = document.querySelector('#main'); if (!m || !m.textContent.trim() || m.querySelector('[aria-busy="true"]')) { window._h = 0; return false }
      const h = m.scrollHeight, still = window._h === h; window._h = h; return still }""", polling=350, timeout=15_000)


def short(faults):
    """Each fault once, with how often it is there."""
    count = {}
    for fault in faults:
        count[fault] = count.get(fault, 0) + 1
    return [f"{text} ({n})" if n > 1 else text for text, n in sorted(count.items(), key=lambda x: -x[1])]


def rebuilt_faults(seen, screen):
    out = short(seen["faults"])
    if len(seen["main"]) > 1:
        out.append(f"{len(seen['main'])} purple buttons: {', '.join(seen['main'])}")
    if seen.get("wide", 0) > 0:
        out.append(f"{seen['wide']}px wider than the screen")
    if screen in FIRST_LOOK:
        for part, what in zip(seen["look"] or (None, None), ("the sentence with the result", "the first number")):
            if not part or not part["text"]:
                out.append(f"{what} is missing")
            elif part["bottom"] > seen["sight"]:
                out.append(f"{what} ends at {part['bottom']}px, the screen at {seen['sight']}px")
    return out


def look_faults(page, still):
    """What LOOK and MOTION find on the page as it stands."""
    seen, out = page.evaluate(LOOK), []
    for layer, buttons in seen["layers"]:
        if len(buttons) > 1:
            out.append(f"{len(buttons)} strong buttons on {layer}: {', '.join(buttons)}")
    out += [f"a box inside a box: {box}" for box in short(seen["boxes"])]
    return out + page.evaluate(MOTION, still)


def layers_and_motion(base, screen, still):
    """Every route, as usual or with less motion; on the Projects page also with a window open."""
    wrong = []
    with sync_playwright() as playwright, open_browser(playwright) as browser:
        page = browser.new_context(viewport={"width": screen[0], "height": screen[1]}, reduced_motion="reduce" if still else "no-preference").new_page()
        routes = [f"#/{where}" for where in WORKSPACE] + [f"#/p/northwind-cafe/{where}" for where in (*REBUILT, *OLDER)]
        for route in routes:
            page.goto("about:blank")
            page.goto(f"{base}/app/?demo=1{route}")
            settled(page)
            page.wait_for_timeout(600)  # WATCH: entrance motion is over (the longest is two times --t-page), so what is read is what stays
            wrong += [f"{route} at {screen[0]}x{screen[1]}{' with less motion' if still else ''}: {fault}" for fault in look_faults(page, still)]
        # A window over the page is a layer of its own: one strong button there, and one on the page under it.
        page.goto("about:blank")
        page.goto(f"{base}/app/?demo=1#/")
        settled(page)
        page.locator(".portfolio-more > summary").click()
        page.get_by_role("button", name="Try practice setup", exact=True).click()
        page.get_by_role("dialog").first.wait_for()
        page.wait_for_timeout(600)
        wrong += [f"the practice window at {screen[0]}x{screen[1]}{' with less motion' if still else ''}: {fault}" for fault in look_faults(page, still)]
    return wrong


def measure(base, screen):
    """One screen size, in a browser of its own."""
    pictures, wrong, counts = os.environ.get("CITEBASE_SCREENSHOTS"), [], {}
    with sync_playwright() as playwright, open_browser(playwright) as browser:
        page = browser.new_context(viewport={"width": screen[0], "height": screen[1]}, reduced_motion="reduce").new_page()
        for where in (*REBUILT, *(OLDER if screen in ((1440, 900), (375, 812)) else ())):
            page.goto("about:blank")
            page.goto(f"{base}/app/?demo=1#/p/northwind-cafe/{where}")
            try:
                settled(page)
            except TimeoutError as slow:
                raise AssertionError(f"{where} at {screen[0]}x{screen[1]} never came to rest") from slow
            seen = page.evaluate(MEASURE, where in REBUILT)
            if pictures:
                page.screenshot(path=f"{pictures}/{screen[0]}-{where.replace('/', '-')}.png", full_page=True)
            if where in REBUILT:
                wrong += [f"{where} at {screen[0]}x{screen[1]}: {fault}" for fault in rebuilt_faults(seen, screen)]
            else:
                counts[f"{where}@{screen[0]}"] = len(seen["faults"]) + max(0, len(seen["main"]) - 1)
    return wrong, counts


def main():
    with tempfile.TemporaryDirectory() as folder:
        subprocess.run([sys.executable, str(ROOT / "scripts/build_site.py"), "--site", "https://citebase.example", "--out", folder + "/site"], check=True, stdout=subprocess.DEVNULL)
        server = Server(("127.0.0.1", 0), functools.partial(Quiet, directory=folder + "/site"))
        threading.Thread(target=server.serve_forever, daemon=True).start()
        with concurrent.futures.ProcessPoolExecutor(3) as pool:
            parts = list(pool.map(functools.partial(measure, f"http://127.0.0.1:{server.server_port}"), SCREENS))
            # WATCH: new. A wide and a narrow screen, each as usual and with less motion.
            more = list(pool.map(functools.partial(layers_and_motion, f"http://127.0.0.1:{server.server_port}"), ((1440, 900), (375, 812), (1440, 900), (375, 812)), (False, False, True, True)))
        wrong, counts = [w for part in parts for w in part[0]], {k: n for part in parts for k, n in part[1].items()}
        wrong += [w for part in more for w in part]
        server.shutdown()
    if "--count" in sys.argv:
        print(json.dumps(counts, indent=1))
    limits = json.loads(LIMITS.read_text())["pages"]
    wrong += [f"{page}: {n} faults, the limit is {limits.get(page, 0)}" for page, n in counts.items() if n > limits.get(page, 0)]
    print("\n".join(wrong))
    assert not wrong, f"{len(wrong)} design faults"
    print(f"PASS design check: {len(REBUILT)} rebuilt pages at {len(SCREENS)} sizes keep every rule, {len(OLDER)} older pages did not get worse; "
          "one strong button a layer, no box inside a box and one motion language on every page, also with less motion")


if __name__ == "__main__":
    main()
