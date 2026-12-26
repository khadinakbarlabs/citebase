"""What a person types ON a page stays until it is saved: when an AI check ends behind their back, when a save fails or
its answer is lost, when they press something else on the same page, and over another page, Back and a reload.

Run like project_work_journey.py. CITEBASE_BROWSER_CHANNEL=webkit walks through it in Safari's engine."""
import itertools
import os
from pathlib import Path
import re

from playwright.sync_api import expect

import project_work_journey as dashboard
from honest_home_journey import JourneyComplete, seed
from public_ui_journey import fits_viewport

WIDE, PHONE = {"width": 1366, "height": 800}, {"width": 375, "height": 812}
BACK = "Your unsaved text is back."
CHANGED = "The revision has changed. Reload the project."
HOURS = itertools.count(9)  # each AI check started at another time: one that is saved is never taken for new
# Nothing lies over the button at its middle.
IN_SIGHT = """(button) => { const r = button.getBoundingClientRect();
  return button.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)) }"""
RUN = "https://api.apify.com/v2/actor-runs/"


class Trouble:
    """Between the page and the service. rules: {operation: [what happens to the next request, ...]}, where 'fail' never
    reaches the service, 'lost' does and its answer does not come back, 'refuse' is a no in words."""
    def __init__(self, page, base):
        self.rules = {}
        page.route(base + "/run", self.handle)

    def handle(self, route):
        asked = route.request.post_data_json or {}
        name = asked["arguments"].get("operation") if asked["tool"] == "project_work" else asked["tool"]
        what = self.rules[name].pop(0) if self.rules.get(name) else None
        if what is None:
            return route.fallback()
        if what == "lost":
            route.fetch()
        if what == "refuse":
            return route.fulfill(json={"ok": False, "error": "This was refused for a plain reason."})
        if callable(what):
            return what(route)
        return route.abort()


def shot(page, name):
    if os.environ.get("CITEBASE_SCREENSHOTS"):
        page.wait_for_timeout(500)
        page.screenshot(path=str(Path(os.environ["CITEBASE_SCREENSHOTS"]) / f"kept-{name}-{page.viewport_size['width']}.png"))


def work(call, operation, **data):
    return call("project_work", {"project": "desk", "operation": operation, "data": data})["result"]


def questions(call):
    return [q["prompt"] for q in work(call, "onboarding_get")["questions"]]


def open_page(page, base, where, project="desk"):
    page.goto("about:blank")
    page.goto(f"{base}/app/#/p/{project}/{where}")


def check_failed_adds(page, base, call, trouble):
    """Questions and keywords: the text stays through every kind of trouble, and only what was not saved is left."""
    open_page(page, base, "answers/questions")
    card = page.get_by_role("region", name="Tracked questions")
    said, new = card.locator(".qe-note"), card.get_by_label("New question")
    pasted = card.get_by_label("Questions, one per line")
    before = questions(call)
    lines = [f"Which shared inbox suits a team of {n} people?" for n in range(5, 28)]
    card.get_by_role("button", name="Paste several").click()
    pasted.fill("\n".join(lines))
    trouble.rules["questions_update"] = ["fail"]
    card.get_by_role("button", name="Add 23", exact=True).click()
    expect(said).to_contain_text("was not saved")
    expect(said).to_contain_text("Your text is still here.")
    expect(pasted).to_have_value("\n".join(lines))
    shot(page, "failed-add")
    # 23 lines go in two saves. The second one fails: what is in the list has left the box, the rest waits.
    trouble.rules["questions_update"] = [lambda route: route.fallback(), "fail"]
    card.get_by_role("button", name="Add 23", exact=True).click()
    expect(said).to_contain_text("Saved 20 of 23.")
    expect(pasted).to_have_value("\n".join(lines[20:]))
    # The answer is lost, the save is not. Too short for a question: said, and left in the box.
    pasted.fill("\n".join([*lines[20:], "Why?"]))
    trouble.rules["questions_update"] = ["lost"]
    card.get_by_role("button", name="Add 3", exact=True).click()
    expect(said).to_have_text("Saved 3. 1 line is still in the box, not added.")
    expect(pasted).to_have_value("Why?")
    assert questions(call) == [*before, *lines]
    # A lost answer of the last line empties the box too, and nothing is added twice.
    pasted.fill("Which shared inbox do charities use?")
    trouble.rules["questions_update"] = ["lost"]
    card.get_by_role("button", name="Add 1", exact=True).click()
    expect(said).to_have_text("Saved")
    expect(pasted).to_be_hidden()
    assert questions(call).count("Which shared inbox do charities use?") == 1

    # A question typed in the small box outlives every other button of the card, another page and a reload.
    typed = "Which shared inbox do schools use?"
    new.fill(typed)
    card.get_by_role("button", name="Paste several").click()
    card.get_by_role("button", name="Edit question: " + lines[0]).click()
    card.get_by_label("New wording for: " + lines[0]).fill("Which shared inbox suits five people?")
    card.get_by_role("button", name="Remove question: " + lines[1]).click()
    card.get_by_role("button", name="Yes, remove: " + lines[1]).click()
    expect(said).to_have_text("Saved")
    expect(new).to_have_value(typed)
    card.get_by_role("button", name="Edit question: " + lines[0]).click()
    expect(card.get_by_label("New wording for: " + lines[0])).to_have_value("Which shared inbox suits five people?")
    page.reload()
    expect(new).to_have_value(typed)
    expect(card.get_by_text(BACK).first).to_be_visible()
    expect(card.get_by_label("New wording for: " + lines[0])).to_have_value("Which shared inbox suits five people?")
    shot(page, "back-after-reload")
    fits_viewport(page)
    # Another project has the same boxes and none of these words.
    open_page(page, base, "answers/questions", "other")
    expect(card).to_contain_text("20 of 50")
    page.wait_for_timeout(500)
    expect(new).to_have_value("")
    expect(page.get_by_text(BACK)).to_have_count(0)
    open_page(page, base, "answers/questions")
    expect(new).to_have_value(typed)
    # Somebody else removes the question that is being reworded: its words move to a box that is still there.
    state = work(call, "onboarding_get")
    work(call, "questions_update", revision=state["revision"], remove=[q["prompt_id"] for q in state["questions"] if q["prompt"] == lines[0]])
    card.get_by_role("button", name="Save", exact=True).click()
    expect(said).to_have_text("That question was removed somewhere else. Your wording is in the box above.")
    expect(pasted).to_have_value("Which shared inbox suits five people?")
    pasted.fill("")
    # The list changed in another tab: the typed question is not asked for a second time.
    state = work(call, "onboarding_get")
    work(call, "questions_update", revision=state["revision"], remove=[state["questions"][-1]["prompt_id"]])
    new.press("Enter")
    expect(said).to_have_text("This list changed somewhere else. It is up to date now. Your text is still here. Try again.")
    expect(new).to_have_value(typed)
    expect(new).to_be_focused()
    new.press("Enter")
    expect(said).to_have_text("Saved")
    expect(new).to_have_value("")
    page.reload()
    expect(card.get_by_text(typed)).to_be_visible()
    expect(new).to_have_value("")

    state = work(call, "onboarding_get")
    work(call, "onboarding_save", revision=state["revision"], step="terms", manage=True, terms=["shared inbox", "team email"])
    open_page(page, base, "google/keywords")
    card = page.get_by_role("region", name="Keywords", exact=True)
    said, new, pasted = card.locator(".qe-note"), card.get_by_label("New keyword"), card.get_by_label("Keywords, one per line")
    new.fill("shared inbox for schools")
    trouble.rules["onboarding_save"] = ["fail"]
    new.press("Enter")
    expect(said).to_contain_text("Your text is still here.")
    card.get_by_role("button", name="Paste several").click()
    pasted.fill("inbox price, inbox reviews\nx")
    trouble.rules["onboarding_save"] = ["refuse"]
    card.get_by_role("button", name="Add 2", exact=True).click()
    expect(said).to_have_text("This was refused for a plain reason. Your text is still here. Try again.")
    expect(pasted).to_have_value("inbox price, inbox reviews\nx")
    card.get_by_role("button", name="Add 2", exact=True).click()
    expect(said).to_have_text("Saved 2. 1 line is still in the box, not added.")
    expect(pasted).to_have_value("x")
    expect(new).to_have_value("shared inbox for schools")
    pasted.fill("")
    new.fill("")


def check_rivals(page, base, call, trouble):
    open_page(page, base, "answers/competitors")
    card = page.locator("section.cx-list")
    name, site = card.get_by_label("Competitor name"), card.get_by_label("Competitor website")
    name.fill("Letter Loft")
    site.fill("letterloft.com")
    card.get_by_role("button", name="Edit competitor: Deskly").click()
    card.get_by_label("Website for Deskly").fill("deskly.com")
    page.reload()
    expect(name).to_have_value("Letter Loft")
    expect(card.get_by_label("Website for Deskly")).to_have_value("deskly.com")
    trouble.rules["onboarding_save"] = ["fail"]
    card.get_by_role("button", name="Add competitor").click()
    expect(card.locator(".cx-status")).to_contain_text("Your text is still here.")
    expect(site).to_have_value("letterloft.com")
    expect(card.get_by_role("button", name="Throw it away").last).to_be_enabled()
    shot(page, "rival")
    trouble.rules["onboarding_save"] = ["lost"]
    card.get_by_role("button", name="Add competitor").click()
    expect(name).to_have_value("")
    expect(card.get_by_label("Website for Deskly")).to_have_value("deskly.com")
    card.get_by_role("button", name="Save", exact=True).click()
    expect(card.get_by_role("link", name="deskly.com")).to_be_visible()
    assert [(r["name"], r["domain"]) for r in work(call, "onboarding_get")["competitors"]] == [("Deskly", "deskly.com"), ("Letter Loft", "letterloft.com")]
    # Esc throws no new words away. An edit that was saved although nobody heard so does not open again at every visit.
    card.get_by_role("button", name="Edit competitor: Deskly").click()
    edited = card.get_by_label("Website for Deskly")
    edited.fill("deskly.example.org")
    edited.press("Escape")
    expect(edited).to_have_value("deskly.example.org")
    trouble.rules.update(onboarding_save=["lost"], onboarding_get=["fail"] * 4)
    card.get_by_role("button", name="Save", exact=True).click()
    expect(card.locator(".cx-status")).to_contain_text("Your text is still here.")
    trouble.rules.clear()
    page.reload()
    expect(card.get_by_role("link", name="deskly.example.org")).to_be_visible()
    page.wait_for_timeout(500)
    expect(edited).to_have_count(0)


def check_setup_page(page, base, call, trouble):
    open_page(page, base, "settings/setup?step=competitors")
    box = page.get_by_label("Additional competitors (one per line)")
    typed = "Payday Partners\nWages by Wendy"
    box.fill(typed)
    steps = page.get_by_role("navigation", name="Project setup steps")
    for name, leave in (("the next step", lambda: steps.get_by_role("button", name="Search terms").click()),
                        ("another page", lambda: page.evaluate("() => { location.hash = '#/p/desk/reports' }")),
                        ("a reload", page.reload)):
        leave()
        if name == "the next step":
            expect(box).to_have_count(0)
            steps.get_by_role("button", name="Competitors").click()
        elif name == "another page":
            expect(box).to_have_count(0)
            page.go_back()
        expect(box, name).to_have_value(typed)
        expect(page.locator(".setup-card").get_by_text(BACK)).to_be_visible()
    fits_viewport(page)
    # A fact saved higher up draws the whole page again. The words, the place on the page and another open fact stay.
    about = page.get_by_role("region", name="About this website")
    about.get_by_role("button", name="Add in one line").click()
    about.get_by_role("textbox", name="In one line").fill("One inbox for the whole team.")
    about.get_by_role("button", name="Edit country").click()
    about.get_by_role("combobox", name="Country").select_option(label="Ireland")
    page.evaluate("() => document.querySelector('[data-fact=country]').scrollIntoView()")
    at = page.evaluate("() => scrollY")
    about.locator("[data-fact=country]").get_by_role("button", name="Save").click()
    expect(about.locator("[data-fact=country]")).to_contain_text("Ireland")
    expect(box).to_have_value(typed)
    expect(about.get_by_role("textbox", name="In one line")).to_have_value("One inbox for the whole team.")
    assert at > 100, at
    page.wait_for_function("(at) => Math.abs(scrollY - at) < 60", arg=at)
    shot(page, "setup")
    about.locator("[data-fact=summary]").get_by_role("button", name="Save").click()
    expect(about.locator("[data-fact=summary]")).to_contain_text("One inbox for the whole team.")
    page.reload()
    expect(about.locator("[data-fact=summary]").get_by_role("button", name="Edit in one line")).to_be_visible()
    # More than a project keeps: said while typing, and nothing is sent.
    box.fill("\n".join(f"Rival number {n}" for n in range(1, 21)))
    total = page.locator("#setup-total")
    expect(total).to_have_text("22 chosen. Citebase keeps up to 20. Take out 2 to save.")
    page.get_by_role("button", name="Save and continue").click()
    expect(page.locator(".setup-work > [role=status]")).to_contain_text("Take out 2 to save.")
    assert len(work(call, "onboarding_get")["competitors"]) == 2
    # The project changed in another tab meanwhile: the words are filled in again and one more press saves them.
    box.fill(typed)
    state = work(call, "onboarding_get")
    work(call, "onboarding_save", revision=state["revision"], step="competitors", competitors=["Deskly", "Letter Loft", "From elsewhere"])
    page.get_by_role("button", name="Save and continue").click()
    expect(page.locator(".setup-work > [role=status]")).to_contain_text("your text is still here")
    expect(box).to_have_value(typed)
    page.get_by_role("button", name="Save and continue").click()
    expect(steps.get_by_role("button", name="Search terms")).to_have_attribute("aria-current", "page")
    steps.get_by_role("button", name="Competitors").click()
    expect(box).to_have_value("")
    assert {"Payday Partners", "Wages by Wendy"} <= {r["name"] for r in work(call, "onboarding_get")["competitors"] if r["selected"]}


def press_where_it_is(page, button):
    """Like a hand: click() would first scroll to where a line that sticks to the top edge started."""
    box = button.bounding_box()
    page.mouse.click(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)


def check_arrival(page, base, call, name, where, act, line):
    """An AI check ends while the page is open. `act` is what the person is doing at that moment; `line`: the page waits."""
    run, data = f"keptWords{name:0>8}"[:17], f"keptData{name}"
    dashboard.account.datasets[data] = [{"query": questions(call)[0], "platform": "chatgpt", "brand_mentioned": True, "sentiment": "positive",
                                         "scraped_at": "2026-12-24T10:00:00Z"}]
    work(call, "check_job_save", job={"at": f"2026-12-24T{next(HOURS):02}:00:00Z", "round": "check-" + name, "append": False, "runs": [run], "start_state": None, "import_state": None})
    held = []
    page.context.route(RUN + run + "*", lambda route: held.append(route))
    open_page(page, base, where)
    page.wait_for_function("() => document.querySelector('main .tabbody')")
    for _ in range(80):
        if held:
            break
        page.wait_for_timeout(100)
    before = act()
    held[0].fulfill(json={"data": {"id": run, "defaultDatasetId": data, "status": "SUCCEEDED"}})
    offer = page.locator(".news-line")
    if line:
        expect(offer).to_contain_text("New results are in", timeout=15000)
        show = offer.get_by_role("button", name="Show them")
        assert name == "window" or show.evaluate(IN_SIGHT), "the line is hidden behind something"
        fits_viewport(page)
        shot(page, "news-" + name)
    else:
        expect(page.locator(".livebox")).to_contain_text("AI check finished", timeout=15000)
        expect(page.locator(".livebox")).to_have_count(0, timeout=8000)
    assert "check-" + name in [s["snapshot"] for s in call("get_history", {"project": "desk"})["snapshots"]]
    return before, offer


def check_arrivals(page, base, call):
    box, typed = page.get_by_label("Questions, one per line"), "Which inbox is best for clubs?\nWhich inbox is best for farms?"

    def typing():
        page.get_by_role("button", name="Paste several").click()
        box.press_sequentially(typed.replace("\n", " "))
        box.fill(typed)

    _, offer = check_arrival(page, base, call, "typing", "answers/questions", typing, True)
    expect(box).to_have_value(typed)
    expect(box).to_be_focused()
    press_where_it_is(page, offer.get_by_role("button", name="Show them"))
    expect(offer).to_have_count(0)
    expect(page.get_by_text(BACK)).to_be_visible()
    expect(box).to_have_value(typed)
    box.fill("")

    def reading():
        page.get_by_role("button", name=re.compile("^Change|^Set")).count()
        page.locator("main .tabbody details").first.evaluate("(d) => { d.open = true; }")
        page.wait_for_timeout(600)
        page.mouse.move(600, 400)
        page.mouse.wheel(0, 500)
        page.wait_for_function("() => scrollY > 300")
        page.wait_for_function("""() => { const now = scrollY, before = window.wasAt; window.wasAt = now; return now === before; }""", polling=250)
        return page.evaluate("() => [scrollY, [...document.querySelectorAll('main .tabbody details')].filter(d => d.open).map(d => d.querySelector('summary').textContent)]")

    (at, folds), offer = check_arrival(page, base, call, "reading", "home", reading, True)
    assert page.evaluate("() => scrollY") > 200 and folds
    press_where_it_is(page, offer.get_by_role("button", name="Show them"))
    expect(offer).to_have_count(0)
    page.wait_for_function("([at, folds]) => Math.abs(scrollY - at) < 120 && [...document.querySelectorAll('main .tabbody details')].some(d => d.open && d.querySelector('summary').textContent === folds[0])", arg=[at, folds])

    # Nobody is in the middle of anything: the new results simply show, and an open fold stays open.
    def fold():
        page.locator("main .tabbody details").first.evaluate("(d) => { d.open = true; }")

    check_arrival(page, base, call, "idle", "home", fold, False)
    page.wait_for_function("() => document.querySelector('main .tabbody details')?.open")

    # An open window: the person is asked nothing and loses nothing.
    def window():
        page.get_by_role("button", name="Run AI check", exact=True).first.focus()
        page.locator("summary.project-tool-trigger").click()
        page.get_by_role("button", name="Rename", exact=True).click()
        page.get_by_role("dialog").get_by_role("textbox").fill("Desk with a new name")

    check_arrival(page, base, call, "window", "home", window, True)
    expect(page.get_by_role("dialog").get_by_role("textbox")).to_have_value("Desk with a new name")
    page.keyboard.press("Escape")


def check_offers(page, base):
    """What you sell: a half-filled form is open with its words after a reload, and gone after Cancel."""
    open_page(page, base, "settings/setup")
    about = page.get_by_role("region", name="About this website")
    about.locator(".bz-add").first.click()
    name = about.locator("form, .bz-form").get_by_role("textbox").first
    name.fill("Team inbox")
    page.reload()
    expect(name).to_have_value("Team inbox")
    about.get_by_role("button", name="Cancel").first.click()
    page.reload()
    expect(about.locator(".bz-add").first).to_be_visible()
    page.wait_for_timeout(500)
    expect(page.get_by_text(BACK)).to_have_count(0)


def check_other_fields(page, base, trouble):
    """The other places on a page where words are typed: a message to a person, a shop's address, the number of a run."""
    people = {"sites": [{"domain": "reviews.example", "company": "Reviews", "sourceUrl": "", "people": [
        {"name": n, "role": "Editor", "message": "Hello " + n, "profileUrl": "https://www.linkedin.com/in/" + n.lower()} for n in ("Ada", "Ben")]}], "not_searched": []}
    for where, label, typed, rules in (
            ("outreach", "Message to Ben", "Hello Ben, I read your inbox guide.", {"people_list": lambda route: route.fulfill(json={"ok": True, "result": {"result": people}})}),
            ("settings/connections?item=shopify", "Your store’s Shopify address", "mail-otter.myshopify.com", {}),
            ("site", "Apify run ID", "speedRun000000001", {"speed_plan": lambda route: route.fulfill(json={"ok": True, "result": {"result": {"pages": ["https://mailotter.example/"], "jobs": [{}]}}})})):
        trouble.rules.update({name: [rule] * 9 for name, rule in rules.items()})
        for visit in (1, 2):
            open_page(page, base, where)
            field = page.get_by_label(label, exact=True)
            if where == "site":
                page.get_by_text("Run a speed check", exact=True).click()
            expect(field, where).to_have_count(1)
            if visit == 1:
                # Typed without a cursor: the shop's address sits in a card that is folded until its button is pressed.
                field.evaluate("(f, words) => { f.value = words; f.dispatchEvent(new Event('input', { bubbles: true })); }", typed)
            else:
                expect(field, where).to_have_value(typed)
        if where == "outreach":
            expect(page.get_by_label("Message to Ada", exact=True)).to_have_value("Hello Ada")
    trouble.rules.clear()


def check_recount(page, base, trouble):
    """Answers of an old account are counted again once, by themselves, while the person is typing."""
    def due(route):
        answer = route.fetch()
        body = answer.json()
        body["result"]["recount_due"] = True
        route.fulfill(response=answer, json=body)

    held, typed = [], "Which shared inbox do hotels use?"
    new = page.get_by_label("New question")
    for moved in (True, False):
        held.clear()
        trouble.rules.update(get_history=[due] * 9, save_results=[held.append])
        open_page(page, base, "answers/questions")
        new.fill(typed)
        for _ in range(80):
            if held:
                break
            page.wait_for_timeout(100)
        if moved:
            answer = held[0].fetch()
            body = answer.json()
            body["result"]["rescored"] = {"answers": 40, "recommended_before": 20, "recommended_after": 12, "named_before": 20, "named_after": 20}
            held[0].fulfill(response=answer, json=body)
            show = page.locator(".news-line").get_by_role("button", name="Show them")
            expect(show).to_be_visible(timeout=10000)
            expect(new).to_have_value(typed)
            press_where_it_is(page, show)
        else:
            held[0].abort()
        expect(page.locator(".recounted")).to_contain_text("counted again" if moved else "older counting", timeout=10000)
        expect(new).to_have_value(typed)
        new.fill("")
    trouble.rules.clear()


def walk(page, base, call, ops):
    seed(call, "desk")
    seed(call, "other")
    call("save_results", {"project": "desk", "settings": {"country": "us", "language": "en"}})
    trouble = Trouble(page, base)
    page.set_viewport_size(WIDE)
    check_failed_adds(page, base, call, trouble)
    check_rivals(page, base, call, trouble)
    page.set_viewport_size(PHONE)
    check_setup_page(page, base, call, trouble)
    check_offers(page, base)
    check_arrivals(page, base, call)
    page.set_viewport_size(WIDE)
    check_recount(page, base, trouble)
    check_other_fields(page, base, trouble)
    raise JourneyComplete


if __name__ == "__main__":
    dashboard.check_portfolio = walk
    for skipped in ("check_public_journey", "check_signin", "check_demo_setup", "check_demo_queue", "check_full_view", "check_share_report"):
        setattr(dashboard, skipped, lambda *a, **k: None)  # covered by project_work_journey.py
    dashboard.check_account_billing = lambda *a, **k: None
    try:
        dashboard.main()
    except JourneyComplete:
        print("PASS words typed on a page stay through failed saves, other buttons, other pages, reloads and results that arrive by themselves")
