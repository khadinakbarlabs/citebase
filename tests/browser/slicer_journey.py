"""A person who filters everything: dates, topics and AI tools on AI answers, Questions and Competitors of both samples.

Every number on the screen is counted again here, from the rows of each AI check and without the page's help. The walk also
opens a copied address, goes back and forward, types a competitor while the filter changes, and checks that no filter gives
the page as it was. It asks nobody: the sample dashboard has no service behind it. CITEBASE_SCREENSHOTS keeps pictures."""
from datetime import date, timedelta
import functools
import math
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import threading

from playwright.sync_api import expect, sync_playwright
from design_check_journey import Quiet, Server, settled
from walk_browser import open_browser

ROOT = Path(__file__).resolve().parents[2]
TOOLS = {"chatgpt": "ChatGPT", "google-aio": "Google AI Overviews", "perplexity": "Perplexity", "gemini": "Gemini"}
NO_ANSWERS = "has no answers for this choice."
WIDTHS = (320, 375, 768, 1024, 1440)
SAMPLE = """(name) => { const ask = view => CB_DEMO.call('get_history', { project: name, view }), whole = ask({});
  return { today: CB.days.today(), brand: whole.brand.name, trend: whole.rivals.trend, topics: [...new Set(whole.questions.map(q => q.topic))],
    checks: whole.snapshots.map(s => ({ ...s, rows: ask({ last: s.snapshot }).questions })) } }"""
READ = """(brand) => {
  const main = document.querySelector('#main'), text = e => e ? e.textContent.trim() : null, seen = s => [...main.querySelectorAll(s)];
  const mine = seen('.slice-part tbody tr, .cx-ai tbody tr').map(r => r.innerText.replace(/\\s+/g, ' ')).find(t => t.includes(brand + ' You')) || '';
  return { big: text(main.querySelector('.c4-big')), move: text(main.querySelector('.c4-score-row .c4-chg')), since: text(main.querySelector('.c4-score-row .p-note')),
    bars: Object.fromEntries(seen('.c4-bar').map(b => [b.dataset.engine, text(b.querySelector('.c4-bar-val b'))])),
    you: (/You (\\d+)% (\\d+)/.exec(mine) || []).slice(1).map(Number),
    questions: Object.fromEntries(seen('.q-table tbody tr').map(r => [text(r.querySelector('.q-open')), text(r.querySelector('.meter b'))])),
    latest: seen('.ag-row .ag-q').map(text), hero: seen('.cx-hero .cx-stat').map(e => e.innerText.replace(/\\s+/g, ' ')).find(t => t.includes('AI names you')) || null,
    status: text(main.querySelector('.slice [role=status]')), empty: seen('.empty').map(text).join(' ') } }"""


def percent(share):
    """A share as the page writes it: three decimals in the data, then whole points, halves up."""
    return math.floor(math.floor(share * 1000 + 0.5) / 1000 * 100 + 0.5)


def in_view(sample, dates):
    kind, first, last = dates
    if kind in ("30", "90"):
        last = sample["today"]
        first = (date.fromisoformat(last) - timedelta(days=int(kind))).isoformat()
    return [c for c in sample["checks"] if (not first or c["saved_on"] >= first) and (not last or c["saved_on"] <= last)]


def total(check, key, topic, tools):
    return sum(q["engines"].get(tool, {}).get(key, 0) for q in check["rows"] if not topic or q["topic"] == topic for tool in tools)


def expected(sample, dates, topic, tools):
    """What the three pages must show, or the reason that they show no number."""
    seen = in_view(sample, dates)
    if not seen:
        return {"none": "No AI check in these dates."}
    last, every = seen[-1], seen[-1]["engines"]
    chosen = [t for t in tools or every if t in every]
    answers = total(last, "answers", topic, chosen)
    if not answers:
        return {"none": NO_ANSWERS}

    def rate(check, tool=None):
        if not topic:
            return percent((check["by_engine"][tool] if tool else check)["recommendation_share"])
        some = [tool] if tool else every
        return percent(total(check, "recommended", topic, some) / total(check, "answers", topic, some))

    asked = [c for c in seen if total(c, "answers", topic, every)]
    dated = len(seen) < len(sample["checks"])
    before = None if len(asked) < 2 else asked[0] if dated and dates[0] != "all" else asked[-2]
    split = bool(topic) or bool(tools) and set(tools) != set(every)
    named = total(last, "named", topic, chosen)
    share = named / answers if split else next(line["you"] for line in sample["trend"] if line["round"] == last["snapshot"])
    rows = [q for q in last["rows"] if (not topic or q["topic"] == topic) and any(t in q["engines"] for t in chosen)]
    return {"big": rate(last), "move": None if before is None else rate(last) - rate(before), "dated": dated and dates[0] != "all",
            "bars": {tool: f"{rate(last, tool)}%" for tool in every}, "you": percent(share), "named": named if split else None,
            "questions": {q["question"]: f"{sum(q['engines'][t]['recommended'] for t in chosen)}/{sum(q['engines'][t]['answers'] for t in chosen)}" for q in rows}}


def compare(page_name, shown, wanted, says):
    if "none" in wanted:
        assert wanted["none"] in shown["empty"] and not shown["big"] and not shown["bars"] and not shown["you"] and not shown["questions"], (says, shown)
        assert wanted["none"] in shown["status"], (says, shown["status"])
        return
    if page_name == "answers":
        assert shown["big"] == f"{wanted['big']}%" and shown["bars"] == wanted["bars"], (says, shown, wanted)
        if wanted["move"]:
            assert re.search(rf"{'▲' if wanted['move'] > 0 else '▼'} {abs(wanted['move'])} pts", shown["move"] or ""), (says, shown["move"], wanted["move"])
            assert bool(shown["since"]) == wanted["dated"], (says, shown["since"])
        assert shown["latest"] == list(wanted["questions"])[:6], (says, shown["latest"])
    if page_name == "questions":
        assert shown["questions"] == wanted["questions"], (says, shown["questions"], wanted["questions"])
    if page_name in ("answers", "competitors"):
        assert shown["you"] and shown["you"][0] == wanted["you"], (says, shown["you"], wanted["you"])
        assert wanted["named"] is None or shown["you"][1] == wanted["named"], (says, shown["you"], wanted["named"])
    if page_name == "competitors":
        assert f"{wanted['you']}%" in shown["hero"], (says, shown["hero"], wanted["you"])


def filters(page):
    return page.get_by_role("group", name="Filters", exact=True)


def choose(page, dates=None, topic=None, tools=None):
    """Sets the row like a person: a list, a date, a press."""
    row = filters(page)
    pressed = row.locator('.chip-btn[aria-pressed="true"]').evaluate_all("all => all.map(b => b.dataset.engine).filter(Boolean)")
    if dates:
        row.get_by_label("Dates", exact=True).select_option(dates[0])
        if dates[0] == "custom":
            for name, value in (("From", dates[1]), ("To", dates[2])):
                box = row.get_by_label(name, exact=True)
                if box.input_value() == (value or ""):
                    continue  # a browser takes only so many new addresses in half a minute
                box.fill(value or "")
                box.blur()  # leaving the box counts at once; Tab only goes from the month to the day
    if topic is not None:
        row.get_by_label("Topic", exact=True).select_option(topic)
    if tools is not None and set(tools) != set(pressed):
        row.get_by_role("button", name="All AI tools", exact=True).click()
        for tool in tools:
            row.locator(f'.chip-btn[data-engine="{tool}"]').click()
    settled(page)


def mixes(sample):
    """Filter mixes: each kind alone, some together, one that has no check and one that a check never asked."""
    days, topics, tools = [c["saved_on"] for c in sample["checks"]], sample["topics"], sample["checks"][-1]["engines"]
    every, after = ("all", "", ""), (date.fromisoformat(days[-1]) + timedelta(days=1)).isoformat()
    yield every, "", []
    for tool in tools:
        yield every, "", [tool]
    for topic in topics:
        yield every, topic, []
    yield every, "", tools[:2]
    yield every, "", tools
    yield ("30", "", ""), "", []
    yield ("90", "", ""), topics[0], []
    yield ("custom", days[-1], days[-1]), "", []
    for day in days[:-1]:
        yield ("custom", "", day), "", []
        yield ("custom", day, ""), "", [tools[-1]]
        yield ("custom", day, day), topics[0], [tools[0]]
        yield ("custom", "", day), topics[-1], []
    yield ("custom", after, ""), "", []
    for check in sample["checks"][:-1]:
        for topic in topics:
            if not total(check, "answers", topic, tools):
                yield ("custom", "", check["saved_on"]), topic, tools[:1]


def every_mix(page, base, name):
    sample, done = None, 0
    for section, page_name in (("answers", "answers"), ("answers/questions", "questions"), ("answers/competitors", "competitors")):
        page.goto("about:blank")
        page.goto(f"{base}/app/?demo=1#/p/{name}/{section}")
        expect(filters(page)).to_be_visible()
        settled(page)
        sample = sample or page.evaluate(SAMPLE, name)
        first = page.locator("#main").inner_text()
        for dates, topic, tools in mixes(sample):
            says = f"{name} {page_name}: {dates} {topic or 'every topic'} {tools or 'every AI tool'}"
            choose(page, dates, topic, tools)
            compare(page_name, page.evaluate(READ, sample["brand"]), expected(sample, dates, topic, tools), says)
            done += 1
        choose(page, ("all", "", ""), "", [])
        assert page.locator("#main").inner_text() == first, f"{name} {page_name}: without a filter the page is not as it was"
        assert page.url.endswith(f"#/p/{name}/{section}"), page.url
    return sample, done


def address_and_back(page, base, name, sample):
    """The address can be kept and opened again, a filter is no step for Back, and the choice goes along between the pages."""
    day, topic = sample["checks"][1]["saved_on"], sample["topics"][0]
    wanted = expected(sample, ("custom", "", day), topic, ["chatgpt"])
    page.goto("about:blank")
    page.goto(f"{base}/app/?demo=1#/p/{name}/home")
    page.get_by_role("navigation", name="Project pages").get_by_role("link", name="AI answers").click()
    expect(filters(page)).to_be_visible()
    choose(page, ("custom", "", day), topic, ["chatgpt"])
    kept = page.url
    assert f"to={day}" in kept and "tool=chatgpt" in kept, kept
    tabs = page.get_by_role("navigation", name="AI answers sections")
    for link, page_name in (("Questions", "questions"), ("Competitors", "competitors")):
        tabs.get_by_role("link", name=link).click()
        expect(page).to_have_title(re.compile(f"^{link}"))  # the page before has the same filters
        expect(filters(page).get_by_label("To", exact=True)).to_have_value(day)
        settled(page)
        compare(page_name, page.evaluate(READ, sample["brand"]), wanted, f"{name}: the choice goes along to {link}")
    page.go_back()
    page.go_back()
    expect(page).to_have_url(kept)
    settled(page)
    compare("answers", page.evaluate(READ, sample["brand"]), wanted, f"{name}: back on AI answers")
    page.go_back()
    expect(page).to_have_url(re.compile("/home$"))

    copy = page.context.new_page()
    copy.goto(kept)
    expect(filters(copy).get_by_label("Topic", exact=True)).to_have_value(topic)
    settled(copy)
    compare("answers", copy.evaluate(READ, sample["brand"]), wanted, f"{name}: a copied address")
    # The links of Home, and an address somebody broke.
    copy.goto("about:blank")
    copy.goto(f"{base}/app/?demo=1#/p/{name}/answers?tool=chatgpt")
    expect(filters(copy).locator('.chip-btn[data-engine="chatgpt"]')).to_have_attribute("aria-pressed", "true")
    copy.goto("about:blank")
    copy.goto(f"{base}/app/?demo=1#/p/{name}/answers?tool=clippy&dates=7&from=soon&topic=none")
    settled(copy)
    compare("answers", copy.evaluate(READ, sample["brand"]), expected(sample, ("all", "", ""), "", []), f"{name}: a broken address")
    copy.close()


def keyboard_and_words(page, base):
    """The focus stays on the control that was used, words typed in the competitor list stay, and the ways out work."""
    page.goto("about:blank")
    page.goto(f"{base}/app/?demo=1#/p/acme-payroll/answers/competitors")
    page.get_by_label("Competitor name", exact=True).fill("Half a na")
    page.get_by_role("button", name="Edit competitor: Gusto").click()
    page.get_by_label("Name for Gusto", exact=True).fill("Gusto payr")
    row = filters(page)
    chip = row.locator('.chip-btn[data-engine="gemini"]')
    chip.focus()
    page.keyboard.press("Enter")
    settled(page)
    expect(chip).to_be_focused()
    expect(chip).to_have_attribute("aria-pressed", "true")
    expect(page.get_by_label("Competitor name", exact=True)).to_have_value("Half a na")
    expect(page.get_by_label("Name for Gusto", exact=True)).to_have_value("Gusto payr")
    page.get_by_role("button", name="Cancel", exact=True).click()
    page.get_by_label("Competitor name", exact=True).fill("")

    page.goto(f"{base}/app/?demo=1#/p/acme-payroll/answers")
    choose(page, ("custom", "2020-01-01", "2020-01-02"))
    page.get_by_role("button", name="Show all dates", exact=True).click()
    expect(row.get_by_label("Dates", exact=True)).to_be_focused()
    expect(page.locator(".c4-big")).to_be_visible()
    # A question opens under its row, and an answer in it opens the side panel.
    choose(page, ("all", "", ""), "", [])
    page.locator(".ag-row").first.click()
    page.locator(".ag-answer").first.click()
    expect(page.get_by_role("dialog")).to_be_visible()
    page.keyboard.press("Escape")


def slim_line(page, section, width):
    """On a phone the topic and the AI tools wait behind one button; on a wider screen there is no such button."""
    row, says = filters(page), f"{section} at {width}px"
    button, topic = row.locator(".slice-toggle"), row.get_by_label("Topic", exact=True)
    if width > 480:
        expect(button).to_be_hidden()
        expect(topic).to_be_visible()
        return
    expect(button).to_have_text("Filters (3)")
    expect(topic).to_be_hidden()
    page.mouse.move(0, 0)  # a button under the pointer lifts by a pixel
    tops = row.evaluate("row => ['.slice-field select', '.slice-toggle'].map(s => Math.round(row.querySelector(s).getBoundingClientRect().top))")
    assert tops[0] == tops[1], f"{says}: the dates and the button are not on one line {tops}"
    button.click()
    expect(topic).to_be_visible()
    settled(page)
    assert page.evaluate("document.documentElement.scrollWidth - innerWidth") <= 0, f"{says}: wider than the screen with the filters open"
    small = row.evaluate("row => [...row.querySelectorAll('select, input, button')].filter(e => e.offsetWidth && e.getBoundingClientRect().height < 44).length")
    assert not small, f"{says}: {small} controls are lower than 44px with the filters open"
    button.click()
    expect(topic).to_be_hidden()


def near_the_top(page, base):
    """The score is what a person came for: on a phone it starts in the upper half of the screen."""
    page.set_viewport_size({"width": 375, "height": 812})
    page.goto("about:blank")
    page.goto(f"{base}/app/?demo=1#/p/acme-payroll/answers?dates=90&tool=chatgpt")
    settled(page)
    top = page.evaluate("document.querySelector('.c4-big').getBoundingClientRect().top + scrollY")
    assert top <= 406, f"the score starts {top:.0f}px down on a phone"
    page.set_viewport_size({"width": 1440, "height": 900})


def every_width(page, base):
    folder = os.environ.get("CITEBASE_SCREENSHOTS")
    for section in ("answers", "answers/questions", "answers/competitors"):
        page.goto("about:blank")
        page.goto(f"{base}/app/?demo=1#/p/acme-payroll/{section}?from=2020-01-01&topic=small%20teams&tool=chatgpt,gemini")
        expect(filters(page)).to_be_visible()
        for scheme in ("light", "dark"):
            page.emulate_media(color_scheme=scheme)
            for width in WIDTHS:
                page.set_viewport_size({"width": width, "height": 900})
                settled(page)
                wide = page.evaluate("document.documentElement.scrollWidth - innerWidth")
                assert wide <= 0, f"{section} is {wide}px wider than a screen of {width}px"
                if width <= 768:
                    small = filters(page).evaluate("row => [...row.querySelectorAll('select, input, button')].filter(e => e.offsetWidth && e.getBoundingClientRect().height < 44).length")
                    assert not small, f"{section} at {width}px: {small} controls are lower than 44px"
                slim_line(page, section, width)
                if folder:
                    page.screenshot(path=f"{folder}/slicer-{section.replace('/', '-')}-{scheme}-{width}.png", full_page=True)
    page.emulate_media(color_scheme="light")
    page.set_viewport_size({"width": 1440, "height": 900})


def main():
    with tempfile.TemporaryDirectory() as folder:
        subprocess.run([sys.executable, str(ROOT / "scripts/build_site.py"), "--site", "https://citebase.example", "--out", folder + "/site"], check=True, stdout=subprocess.DEVNULL)
        server = Server(("127.0.0.1", 0), functools.partial(Quiet, directory=folder + "/site"))
        threading.Thread(target=server.serve_forever, daemon=True).start()
        base, errors, done = f"http://127.0.0.1:{server.server_port}", [], 0
        with sync_playwright() as playwright, open_browser(playwright) as browser:
            page = browser.new_context(viewport={"width": 1440, "height": 900}, reduced_motion="reduce").new_page()
            page.on("pageerror", lambda error: errors.append(str(error)))
            for name in ("acme-payroll", "northwind-cafe"):
                sample, count = every_mix(page, base, name)
                done += count
                address_and_back(page, base, name, sample)
            keyboard_and_words(page, base)
            every_width(page, base)
            near_the_top(page, base)
        server.shutdown()
    assert not errors, errors
    print(f"PASS slicer: {done} filter mixes on 3 pages of 2 projects show the numbers of their own rows")


if __name__ == "__main__":
    main()
