"""With an AI assistant: the sign-in page offers the assistants beside the sign-in; a project an assistant set up
says so in its header and on its card until the person says it looks right; Activity says who started each check;
"Copy for AI" gives the page as plain text; and every control on sign-in, setup, Home and Activity has a name.

Run like loading_journey.py. CITEBASE_ONLY=signin,names,line,activity,copy,handoff,done runs some of it
("done" needs nothing before it; "activity" and "line" must run before "done")."""
from functools import partial
import os
from typing import Callable

import first_load_journey as first
import project_work_journey as dashboard
from honest_home_journey import JourneyComplete, seed
from playwright.sync_api import Browser, Page, expect
from public_ui_journey import fits_viewport

OTTER = {"name": "Paper Otter", "domain": "paperotter.example", "site": "https://paperotter.example"}
ASSISTANTS = ["Connect ChatGPT", "Connect Claude", "Connect Claude Code", "Connect another AI assistant"]
# Every button, link, field and list that can be seen and has no name a screen reader can say.
NAMELESS = """() => {
  const text = el => (el.textContent || '').replace(/\\s+/g, ' ').trim();
  const named = el => {
    const label = (el.getAttribute('aria-label') || '').trim();
    if (label) return label;
    const said = (el.getAttribute('aria-labelledby') || '').split(/\\s+/).filter(Boolean)
      .map(id => { const n = document.getElementById(id); return n ? text(n) : ''; }).join(' ').trim();
    if (said) return said;
    const labels = el.labels ? [...el.labels].map(text).join(' ').trim() : '';
    if (labels) return labels;
    if (!el.matches('input, select, textarea') && text(el)) return text(el);
    const picture = el.querySelector('img[alt], svg[aria-label], [role=img][aria-label]');
    return ((picture && (picture.getAttribute('alt') || picture.getAttribute('aria-label'))) || el.getAttribute('title') || '').trim();
  };
  return [...document.querySelectorAll('button, a[href], input:not([type=hidden]), select, textarea, summary, [role=button], [role=link]')]
    .filter(el => el.checkVisibility() && !el.closest('[aria-hidden=true]') && !named(el))
    .map(el => el.outerHTML.slice(0, 140));
}"""


def as_claude(tool: str, args: dict) -> dict:
    """A call to the engine from an AI assistant that gives its name, as Claude's app does."""
    reply = dashboard.engine.post("/run", json={"tool": tool, "arguments": args, "client": "Claude"},
                                  headers={"Authorization": "Bearer fixture"})
    assert reply.is_success, reply.text
    return reply.json()["result"]


def assistant_project(call: Callable[[str, dict], dict]) -> None:
    """Claude makes the project "otter" through the engine. The engine asks the person to check it."""
    panel = [{"prompt_id": "q1", "prompt": "Best paper planner for a small team?", "type": "consideration"}]
    as_claude("save_results", {"project": "otter", "brand": OTTER, "panel": panel,
                               "runs": [{"snapshot": "baseline", "prompt_id": "q1", "platform": "chatgpt", "recommended": True}]})
    review = call("get_history", {"project": "otter"})["review"]
    assert review and review["by"] == {"kind": "assistant", "name": "Claude"}, review                         # WATCH: the engine marks it
    assert call("get_history", {"project": "desk"}).get("review") is None, "a project the person made asks for no check"


def check_signin(browser: Browser, base: str) -> None:
    """Signed out: one sentence, one main button, the assistants with their steps, then the example."""
    for size in ({"width": 1280, "height": 860}, {"width": 320, "height": 640}):
        with first.visitor(browser, base, signed_in=False, **size) as page:
            page.goto(base + "/app/")
            expect(page.get_by_role("heading", name="Do AI tools recommend your business?")).to_be_visible()
            expect(page.locator("main .btn.big:not(.ghost)")).to_have_text(["Sign in with Apify"])            # WATCH: one main button
            expect(page.get_by_role("link", name="Try sample data")).to_have_attribute("href", "./?demo=1")
            expect(page.locator(".signin-points")).to_have_count(0)
            expect(page.get_by_text("What does signing in allow?")).to_be_visible()
            ways = page.get_by_role("region", name="Or use it in your AI assistant")
            assert [b.get_attribute("aria-label") for b in ways.get_by_role("button").all()] == ASSISTANTS
            example = page.get_by_role("complementary", name="Example of what Citebase checks")
            assert example.bounding_box()["y"] > ways.bounding_box()["y"], "the example stands below the two ways in"  # WATCH
            fits_viewport(page)
            ways.get_by_role("button", name="Connect ChatGPT", exact=True).click()
            steps = page.get_by_role("dialog", name="Connect ChatGPT")
            expect(steps.locator("ol.connection-steps li").first).to_be_visible()                             # WATCH: works signed out
            fits_viewport(page)
            steps.get_by_role("button", name="Close", exact=True).last.click()
            ways.get_by_role("button", name="Connect another AI assistant", exact=True).click()
            more = page.get_by_role("dialog", name="Connect an AI assistant")
            expect(more.get_by_label("Your assistant")).to_be_visible()
            assert not page.evaluate(NAMELESS), page.evaluate(NAMELESS)
    print("PASS sign-in: one main button, four assistants that open their steps signed out, the example below them")


def check_names(page: Page, base: str) -> None:
    """Every control on setup, the list of projects, a project's Home and Activity has a name."""
    places = (("#/new", lambda: page.get_by_label("Website address")), ("#/", lambda: page.get_by_role("link", name="Mail Otter").first),
              ("#/p/desk/home", lambda: page.get_by_role("heading", name="Mail Otter").first),
              ("#/activity", lambda: page.get_by_role("heading", name="Activity").first))
    for width in (1366, 375):
        page.set_viewport_size({"width": width, "height": 812})
        for address, arrived in places:
            page.goto(base + "/app/#/")
            page.goto(base + "/app/" + address)
            expect(arrived()).to_be_visible(timeout=15_000)
            page.wait_for_timeout(600)  # the parts that come a moment later
            assert not page.evaluate(NAMELESS), (address, width, page.evaluate(NAMELESS))                     # WATCH: names for screen readers
            if address == "#/new": page.keyboard.press("Escape")
    page.set_viewport_size({"width": 1366, "height": 900})
    print("PASS every button, link and field on setup, Projects, Home and Activity has a name")


def check_line(page: Page, base: str) -> None:
    """The header and the card of the project Claude made say so, with a way to check it. The person's own project is silent."""
    for width in (1366, 375, 320):
        page.set_viewport_size({"width": width, "height": 812})
        page.goto(base + "/app/#/")
        page.goto(base + "/app/#/p/otter/home")
        note = page.get_by_role("group", name="Set up by an AI assistant")
        expect(note).to_contain_text("Claude set this up on ")                                                # WATCH: the name and the day
        expect(note).to_contain_text("Check what it found.")
        expect(note.get_by_role("link", name="Check it", exact=True)).to_have_attribute("href", "#/p/otter/settings")
        expect(note.get_by_role("button", name="Looks right", exact=True)).to_be_enabled()
        fits_viewport(page)
        page.wait_for_function("() => !document.querySelector('#main').getAnimations().some(a => a.playState === 'running')")  # the page has come to rest
        if width <= 375:  # a short row on a phone: "Claude set this up." and the two ways on, each a finger high to press
            assert note.bounding_box()["height"] <= 64, (width, note.bounding_box())                          # WATCH: at most 64px on a phone
            low = [b.bounding_box() for b in note.locator("a, button").all() if b.bounding_box()["height"] < 44]
            assert not low, (width, low)
        # Only Home and the page that "Check it" opens carry the line. Every other page is as it was.
        for where, shown in (("answers", False), ("google", False), ("home/todo", False), ("settings", True)):
            page.goto(f"{base}/app/#/p/otter/{where}")
            expect(page.locator("#main[data-project-tab]")).not_to_have_attribute("data-project-tab", "home")
            if shown: expect(note).to_be_visible()
            else: expect(note).to_be_hidden()                                                                 # WATCH: nothing new above other pages
        page.goto(base + "/app/#/p/desk/home")
        expect(page.get_by_role("heading", name="Mail Otter").first).to_be_visible()
        expect(page.get_by_role("group", name="Set up by an AI assistant")).to_have_count(0)
    page.set_viewport_size({"width": 1366, "height": 900})
    page.goto(base + "/app/#/")
    cards = page.locator(".pc")
    expect(cards.filter(has_text="Paper Otter").get_by_role("group", name="Set up by an AI assistant")).to_contain_text("Claude set this up on ")
    expect(cards.filter(has_text="Mail Otter").locator(".as-note")).to_have_count(0)
    cards.filter(has_text="Paper Otter").get_by_role("link", name="Check it", exact=True).click()             # WATCH: not covered by the card's link
    expect(page).to_have_url(base + "/app/#/p/otter/settings")
    print("PASS the header and the card of a project an assistant set up say so; the person's own project says nothing")


def check_activity(page: Page, base: str) -> None:
    """Who started each check, the chips that filter by it, and the line about projects that wait."""
    def run(n: int, origin: str) -> dict:
        return {"id": f"asstRun0000000000{n}", "actId": "monitor", "status": "SUCCEEDED", "meta": {"origin": origin},
                "startedAt": f"2026-12-2{n}T09:00:00.000Z", "finishedAt": f"2026-12-2{n}T09:07:00.000Z"}
    runs = [run(3, "API"), run(2, "MCP"), run(1, "SCHEDULER")]

    def answer(route):
        item = {"items": runs} if "actor-runs" in route.request.url else {"id": "monitor", "username": "khadinakbar",
                "name": "ai-search-brand-monitor", "title": "AI Search Brand Monitor for brands, rivals and sources"}
        route.fulfill(json={"data": item}, headers={"access-control-allow-origin": "*"})
    sources = ("https://api.apify.com/v2/actor-runs?*", "https://api.apify.com/v2/acts/monitor")
    for source in sources:
        page.context.route(source, answer)
    who = page.locator(".as-by").filter(visible=True)
    for width in (1366, 375):
        page.set_viewport_size({"width": width, "height": 812})
        page.goto(base + "/app/#/")
        page.goto(base + "/app/#/activity")
        waits = page.get_by_text("Set up by an AI assistant and waiting for your check:")
        expect(waits.get_by_role("link", name="Paper Otter")).to_have_attribute("href", "#/p/otter/home")     # WATCH: the line on top
        # The dashboard leaves no mark on the runs it starts, so a run with the account's own key is "Your account", never "You".
        expect(who).to_have_text(["Your account", "Your AI assistant", "Automatic check"])                    # WATCH: who started it
        chips = page.get_by_role("group", name="Show checks started by")
        for chip, shown in (("AI assistant", ["Your AI assistant"]), ("Automatic", ["Automatic check"]), ("Your account", ["Your account"])):
            chips.get_by_role("button", name=chip, exact=True).click()
            expect(chips.get_by_role("button", name=chip, exact=True)).to_have_attribute("aria-pressed", "true")
            expect(who).to_have_text(shown)
        chips.get_by_role("button", name="All", exact=True).click()
        expect(who).to_have_count(3)
        fits_viewport(page)
    for source in sources:
        page.context.unroute(source, answer)
    page.set_viewport_size({"width": 1366, "height": 900})
    print("PASS Activity says who started each check, filters by it and links to the project that waits")


def copied(page: Page, window: str) -> str:
    """The words that were copied: from the clipboard, or from the window that shows them when the browser refuses."""
    box = page.get_by_role("dialog", name=window).get_by_label("Text to copy")
    expect(page.get_by_text("Copied", exact=True).or_(box).first).to_be_visible()
    if box.is_visible():
        words = box.input_value()
        page.get_by_role("dialog", name=window).get_by_role("button", name="Close", exact=True).last.click()
        return words
    return page.evaluate("navigator.clipboard.readText()")


def check_copy(page: Page, base: str, ops: list) -> None:
    """"Copy for AI" in the project tools: the page as plain text, with nothing asked from the service."""
    try: page.context.grant_permissions(["clipboard-read", "clipboard-write"])
    except Exception: pass  # only Chrome knows these; elsewhere the words come in a window
    page.goto(base + "/app/#/")
    page.goto(base + "/app/#/p/otter/home")
    expect(page.get_by_role("heading", name="Paper Otter").first).to_be_visible()
    page.wait_for_timeout(800)
    offset = len(ops)
    page.locator("summary.project-tool-trigger").click()
    page.get_by_role("button", name="Copy for AI", exact=True).click()
    words = copied(page, "Copy for AI")
    lines = words.split("\n")
    assert lines[0] == "Paper Otter: Home", lines[:4]                                                         # WATCH: the copied text
    assert "Website: paperotter.example" in lines and any(line.startswith("Last AI check: ") for line in lines), lines[:5]
    assert any(line.startswith("Dashboard: ") and line.endswith("#/p/otter/home") for line in lines), lines[:5]
    assert "$" not in words and "Looks right" not in words, "no price and no buttons in the copied text"
    assert not ops[offset:], ("Copy for AI asks the service for nothing", ops[offset:])
    print("PASS Copy for AI gives the page as plain text and asks the service for nothing")


def check_handoff(page: Page, base: str) -> None:
    """The part that stands in the header after a project is saved from setup. Setup's own save is in setup_journey.py;
    here the page is told that the project was just saved, as setup-flow.js tells it."""
    for slug, name, line in (("otter", "Paper Otter", "Claude last worked on it on "), ("desk", "Mail Otter", "No AI assistant has worked on this project yet.")):
        page.goto(base + "/app/#/")
        page.evaluate("slug => window.CB.assistant.saved(slug)", slug)
        page.goto(f"{base}/app/#/p/{slug}/home")
        part = page.get_by_role("region", name="Hand it to your assistant")
        expect(part).to_contain_text(line)                                                                    # WATCH: the truthful line
        expect(part.get_by_role("link", name="Connect an AI assistant")).to_be_visible()
        part.get_by_role("button", name="Copy the first question", exact=True).click()
        assert slug in copied(page, "Copy the first question"), "the first question names the project"
        expect(page.get_by_role("heading", name=name).first).to_be_visible()  # the page stands behind it, nothing is blocked
        fits_viewport(page)
        part.get_by_role("button", name="Hide “Hand it to your assistant”", exact=True).click()
        expect(part).to_have_count(0)
    print("PASS the hand-over after setup: one Copy button, a link to connect, and a true line about the assistant")


def check_done(page: Page, base: str, call: Callable[[str, dict], dict], ops: list) -> None:
    """"Looks right": a failure is said in plain words with Try again; then the line goes, here and on the card, for good."""
    failed = []

    def fail_once(route):
        asked = route.request.post_data_json or {}
        if not failed and (asked.get("arguments") or {}).get("operation") == "review_done":
            failed.append(1)
            return route.fulfill(json={"ok": False, "error": "The service is busy."})
        route.fallback()
    page.route("**/run", fail_once)
    page.goto(base + "/app/#/")
    page.goto(base + "/app/#/p/otter/home")
    note = page.get_by_role("group", name="Set up by an AI assistant")
    note.get_by_role("button", name="Looks right", exact=True).click()
    expect(note.get_by_role("alert")).to_contain_text("That did not save.")                                   # WATCH: the failed state
    offset = len(ops)
    note.get_by_role("button", name="Try again", exact=True).click()
    expect(note).to_have_count(0)                                                                             # WATCH: the line goes
    page.unroute("**/run", fail_once)
    sent = [r for r in ops[offset:] if (r.get("arguments") or {}).get("operation") == "review_done"]
    assert len(sent) == 1 and sent[0]["arguments"]["project"] == "otter", ops[offset:]
    assert call("get_history", {"project": "otter"})["review"] is None
    page.reload()
    expect(page.get_by_role("heading", name="Paper Otter").first).to_be_visible()
    expect(page.get_by_role("group", name="Set up by an AI assistant")).to_have_count(0)
    page.goto(base + "/app/#/")
    expect(page.locator(".pc").filter(has_text="Paper Otter")).to_be_visible()
    expect(page.locator(".as-note")).to_have_count(0)
    print("PASS Looks right: a failure says so with Try again, then the line is gone for good")


def walk(page: Page, base: str, call: Callable[[str, dict], dict], ops: list) -> None:
    seed(call, "desk")
    assistant_project(call)
    browser = page.context.browser
    only = os.environ.get("CITEBASE_ONLY", "")
    for name, check in (("signin", partial(check_signin, browser, base)), ("names", partial(check_names, page, base)),
                        ("line", partial(check_line, page, base)), ("activity", partial(check_activity, page, base)),
                        ("copy", partial(check_copy, page, base, ops)), ("handoff", partial(check_handoff, page, base)),
                        ("done", partial(check_done, page, base, call, ops))):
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
        print("PASS with an AI assistant: sign-in, the line to check, Activity, Copy for AI and names for screen readers")
