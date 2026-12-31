"""A new project from one address: the audit, the report that is corrected in place, the draft kept in this browser,
saving, and the same facts under Settings. Run by project_work_journey.py, or alone.

The service code and storage are the real ones with an in-memory account; the websites are made up."""

import os
import re
import sys
from pathlib import Path

from playwright.sync_api import expect

from public_ui_journey import fits_viewport

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from business_sites import PIGEON, serve  # noqa: E402

READ_MS = 15_000
AI_BOX = "Let AI read what you sell"  # the tick box under Settings, for a later read
AI_LINE = "Citebase uses AI to read what you sell."  # the line under the button of both first screens, with "Turn off"
PHONE = {"width": 375, "height": 812}
TAP = 44  # the least room a finger gets on a phone, in CSS pixels
ROWS = ("What you sell", "Your business", "All fixes", "Competitors", "Buying questions")
# What a check costs is told on the glossary page only. Prices a website shows for its own goods stay.
MONEY = re.compile(r"\b(charg\w*|costs?|fees?|usage|cents?|paid|billing|credits?|spend\w*|budget)\b|on your Apify account", re.I)
AI_WHY = "Suggested by AI (tapeturtle.example). Your site does not mention it."


def setup_window(page):
    return page.get_by_role("dialog", name="New project")


def asks_ai_price(body):
    items = ((body or {}).get("arguments") or {}).get("items") or []
    return (body or {}).get("tool") == "quote_cost" and [i.get("job") for i in items] == ["website_ai_reading"]


def no_money(place):
    found = MONEY.search(place.inner_text())
    assert not found, (found.group(0), place.inner_text())


class AiReading:
    """Stands in for the AI part of a site audit: the service says it can, and what AI adds to the answer.

    The audit itself is the real one. `asked` lists the calls that asked for the AI reading."""
    def __init__(self, page, base):
        self.asked = []
        page.route(base + "/run", self.handle)

    def handle(self, route):
        body = route.request.post_data_json
        args = body.get("arguments") or {}
        if asks_ai_price(body):
            route.fulfill(json={"ok": True, "result": {"total_usd": 0.0045, "suggested_cap_usd": 0.01}})
        elif "ai_reading" in args:
            self.asked.append(args)
            reply = route.fetch(post_data={**body, "arguments": {k: v for k, v in args.items() if k != "ai_reading"}})
            answer = reply.json()
            facts = (answer.get("result") or {}).get("business")
            if facts:
                facts["ai"] = {"used": True, "note": "", "cost_usd": 0.0021}
                facts["rivals"].append({"name": "Tape Turtle", "url": "", "why": AI_WHY})
            route.fulfill(response=reply, json=answer)
        else:
            route.fallback()


def audit_website(page, address):
    """Types the address in the open New project window, presses the one button and waits for the report."""
    dialog = setup_window(page)
    dialog.get_by_label("Website address").fill(address)
    dialog.get_by_role("button", name="Audit my website").click()
    expect(dialog.get_by_role("heading", name="What you sell")).to_be_visible(timeout=READ_MS)
    return dialog


def first_website(page, address):
    """The same from the empty Projects page: one field and one press there, and the reading starts by itself."""
    card = page.locator("#main").get_by_role("region", name="Add your first website")
    card.get_by_label("Website address").fill(address)
    card.get_by_role("button", name="Audit my website", exact=True).click()
    dialog = setup_window(page)
    expect(dialog.get_by_role("heading", name="What you sell")).to_be_visible(timeout=READ_MS)
    return dialog


def row_button(dialog, title):
    """The button of one row of the report. Its name is the title and the count, such as "Competitors: 0 of 2 ticked"."""
    return dialog.get_by_role("button", name=re.compile("^" + re.escape(title) + ": "))


def section(dialog, title):
    """One row of the report, opened when it is closed: only an open row shows its parts."""
    button = row_button(dialog, title)
    if button.get_attribute("aria-expanded") != "true":
        button.click()
    return dialog.get_by_role("region", name=title, exact=True)


def small_taps(dialog):
    """Every link, button, tick box and field that is drawn in the setup window and gives a finger less than 44px.

    Counts what a tap really hits: a tick box with its label, and a link with the wider area drawn around it."""
    return dialog.locator(".su").evaluate("""(root, least) => {
      const small = [];
      for (const el of root.querySelectorAll('a[href], button, input, select, textarea, summary')) {
        let box = el.getBoundingClientRect();
        if (!box.width || !box.height || getComputedStyle(el).visibility === 'hidden') continue;
        if (el.matches('input[type="checkbox"]') && el.closest('label')) box = el.closest('label').getBoundingClientRect();
        let width = box.width, height = box.height;
        const around = getComputedStyle(el, '::after');
        if (around.content !== 'none' && around.position === 'absolute') {
          width = Math.max(width, parseFloat(around.width) || 0);
          height = Math.max(height, parseFloat(around.height) || 0);
        }
        if (width < least - 0.5 || height < least - 0.5)
          small.push(el.tagName.toLowerCase() + ' "' + (el.getAttribute('aria-label') || el.textContent || el.placeholder || '').trim().slice(0, 40) + '" ' + Math.round(width) + 'x' + Math.round(height));
      }
      return small;
    }""", TAP)


def check_phone(page, dialog, shot):
    """On a phone every control of the report is big enough for a finger, with every row open and with every row closed."""
    page.set_viewport_size(PHONE)
    for title in ROWS:
        section(dialog, title)
    assert not small_taps(dialog), small_taps(dialog)
    shot("report-open")
    for title in ROWS:
        row_button(dialog, title).click()
        expect(row_button(dialog, title)).to_have_attribute("aria-expanded", "false")
    assert not small_taps(dialog), small_taps(dialog)
    page.set_viewport_size({"width": 1366, "height": 900})


def check_report(page, base, ops, ai, shot):
    """One address, two reads, no form and no tick box: the report opens with the verdict, its rows are closed, and
    nothing is saved yet. One line under the button says that AI reads along, with "Turn off" beside it and no price,
    and only the full read asks for AI."""
    offset = len(ops)
    page.goto(base + "/app/#/")
    page.get_by_role("button", name="+ New project", exact=True).click()
    dialog = setup_window(page)
    address = dialog.get_by_label("Website address")
    expect(address).to_be_focused()
    expect(dialog.get_by_role("checkbox")).to_have_count(0)
    expect(dialog.locator("form.su-start").get_by_role("button")).to_have_text(["Audit my website", "Turn off"])
    line = dialog.locator(".su-ai")
    expect(line).to_have_text(AI_LINE + " Turn off")
    # Off and on again, in words: the read below goes out with AI.
    line.get_by_role("button", name="Turn off AI reading", exact=True).click()
    expect(line).to_have_text("AI reading is off for this website. Turn on")
    line.get_by_role("button", name="Turn on AI reading", exact=True).click()
    expect(line).to_have_text(AI_LINE + " Turn off")
    address.focus()
    expect(dialog.get_by_text("Competitors to compare yourself with", exact=True)).to_be_visible()
    expect(dialog.get_by_text("Reads up to 15 public pages.", exact=True)).to_be_visible()
    no_money(dialog)
    for width in (1366, 768, 375, 320):
        page.set_viewport_size({"width": width, "height": 860})
        fits_viewport(page)
        assert width > 640 or not small_taps(dialog), small_taps(dialog)
        shot("address")
    page.set_viewport_size({"width": 1366, "height": 900})
    address.fill("https://name:password@parcelpigeon.example")
    address.press("Enter")
    expect(dialog.get_by_role("alert").filter(has_text="without a username or password")).to_be_visible()
    assert not [r for r in ops[offset:] if r["tool"] == "audit_site"]
    audit_website(page, "parcelpigeon.example")
    reads = [r["arguments"] for r in ops[offset:] if r["tool"] == "audit_site"]
    assert sorted(r["max_pages"] for r in reads) == [1, 15] and {r["url"] for r in reads} == {"https://parcelpigeon.example/"}, reads
    assert ai.asked == [{"url": "https://parcelpigeon.example/", "max_pages": 15, "ai_reading": True}], ai.asked
    assert not [r for r in ops[offset:] if r["tool"] in {"save_results", "project_work"}], "Nothing is saved before the person says so"
    expect(dialog.get_by_text("The AI reading did not work this time", exact=False)).to_have_count(0)
    expect(dialog.get_by_role("heading", name="Parcel Pigeon", exact=True)).to_be_focused()
    # The verdict comes first: the score, one sentence made of the check's own counts, and at most three fixes.
    expect(dialog.locator(".su-big")).to_have_text(re.compile(r"^\d+/100$"))
    expect(dialog.locator(".su-stand")).to_have_text(re.compile(r"^Citebase read \d+ pages and found .+\.$"))
    first = dialog.get_by_role("region", name=re.compile("^Fix (this|these) first$")).get_by_role("listitem")
    assert 1 <= first.count() <= 3, first.count()
    expect(first.first).to_contain_text("How to fix it:")
    expect(dialog.get_by_role("navigation")).to_have_count(0)
    # Everything else waits in rows. The site gave something for each, so each one is closed and says how much it holds.
    expect(dialog.locator(".su-row-btn .su-row-title")).to_have_text(list(ROWS))
    for title in ROWS:
        expect(row_button(dialog, title)).to_have_attribute("aria-expanded", "false")
        expect(dialog.get_by_role("region", name=title, exact=True)).to_have_count(0)
    expect(row_button(dialog, "Competitors")).to_have_text(re.compile(r"0 of \d+ ticked"))
    no_money(dialog.locator(".su-head"))
    for width in (1366, 375):
        page.set_viewport_size({"width": width, "height": 860})
        shot("verdict")
    page.set_viewport_size({"width": 1366, "height": 900})
    sells = section(dialog, "What you sell")
    starter = sells.get_by_role("listitem").filter(has_text="Starter")
    expect(starter).to_contain_text("$19 / month")
    expect(starter.get_by_role("link", name="See Starter on your site")).to_have_attribute("href", "https://parcelpigeon.example/pricing")
    expect(section(dialog, "Your business")).to_contain_text("United States")
    expect(section(dialog, "All fixes").get_by_text("How to fix it:").first).to_be_visible()
    rivals = section(dialog, "Competitors")
    expect(rivals.get_by_role("checkbox", name=re.compile("Boxferry"))).not_to_be_checked()
    expect(rivals.get_by_role("checkbox", name="Tape Turtle " + AI_WHY)).not_to_be_checked()
    for part in ("Your business", "All fixes", "Competitors"):
        no_money(section(dialog, part))
    no_money(dialog.locator(".su-foot"))
    expect(dialog.locator(".su-foot").get_by_role("button")).to_have_text(["Save only", "Save and set up the AI check"])
    asked = section(dialog, "Buying questions").get_by_role("checkbox")
    assert asked.count() >= 5 and all(asked.nth(i).is_checked() for i in range(asked.count()))
    for width in (1366, 768, 375, 320):
        page.set_viewport_size({"width": width, "height": 860})
        fits_viewport(page)
        assert dialog.locator(".su-scroll").evaluate("el => el.scrollWidth <= el.clientWidth"), f"The report slides sideways at {width}"
        shot("report")
    check_phone(page, dialog, shot)
    return dialog


def correct_report(page, dialog):
    """Every fact is corrected where it stands, in a row that started closed. Enter saves, Esc goes back to the row and
    never closes the window. check_saved() proves that these corrections reach the saved project."""
    for title in ROWS:  # check_phone() left every row closed
        expect(row_button(dialog, title)).to_have_attribute("aria-expanded", "false")
    section(dialog, "Your business")
    dialog.get_by_role("button", name="Edit in one line").click()
    line = dialog.get_by_role("textbox", name="In one line")
    expect(line).to_be_focused()
    line.fill("Labels and tracking for small shops.")
    line.press("Enter")
    expect(dialog.locator(".su-summary")).to_have_text("Labels and tracking for small shops.")
    section(dialog, "What you sell")
    dialog.get_by_role("button", name="Edit Growth").click()
    page.keyboard.press("Escape")
    expect(dialog.get_by_role("button", name="Edit Growth")).to_be_focused()
    dialog.get_by_role("button", name="Remove Enterprise").click()
    expect(dialog.get_by_role("button", name="Edit Enterprise")).to_have_count(0)
    dialog.get_by_role("button", name="Undo").click()
    expect(dialog.get_by_role("button", name="Edit Enterprise")).to_have_count(1)
    dialog.get_by_role("button", name="Remove Enterprise").click()
    rivals = section(dialog, "Competitors")
    rivals.get_by_role("checkbox", name=re.compile("Boxferry")).check()
    rivals.get_by_role("textbox", name="Add a competitor").fill("Mail Otter")
    rivals.get_by_role("textbox", name="Add a competitor").press("Enter")
    expect(rivals.get_by_role("checkbox", name=re.compile("Mail Otter"))).to_be_checked()
    expect(row_button(dialog, "Competitors")).to_have_text(re.compile(r"2 of \d+ ticked"))
    questions = section(dialog, "Buying questions")
    questions.get_by_role("checkbox").first.uncheck()
    questions.get_by_role("textbox", name="Add a question").fill("Who prints shipping labels for tiny shops?")
    questions.get_by_role("textbox", name="Add a question").press("Enter")
    expect(questions.get_by_role("checkbox", name="Who prints shipping labels for tiny shops?")).to_be_checked()


def check_draft(page, dialog):
    """Esc, X and the browser's Back button all ask first; a kept report comes back with its corrections."""
    ask = page.get_by_role("dialog", name="Leave this setup?")
    page.keyboard.press("Escape")
    expect(ask.get_by_role("button", name="Stay here")).to_be_focused()
    ask.get_by_role("button", name="Stay here").click()
    expect(dialog.get_by_role("heading", name="What you sell")).to_be_visible()
    page.go_back()
    expect(ask).to_be_visible()
    ask.get_by_role("button", name="Stay here").click()
    dialog.get_by_role("button", name="Close", exact=True).click()
    ask.get_by_role("button", name="Keep it for later").click()
    expect(page.get_by_role("dialog")).to_have_count(0)
    # Closing takes the window's extra step out of the browser's history again. That happens a moment later.
    page.wait_for_function("() => !(history.state && history.state.cbSetup)")
    page.reload()
    waiting = page.get_by_role("region", name="Unfinished setup")
    expect(waiting).to_contain_text("parcelpigeon.example")
    kept = page.evaluate("Object.keys(localStorage).filter(k => k.startsWith('cb.setup.'))")
    assert len(kept) == 1 and re.fullmatch(r"cb\.setup\.[0-9a-f]{64}", kept[0]), "One draft, and the account name is not written down"
    waiting.get_by_role("button", name="Continue").click()
    expect(dialog.locator(".su-summary")).to_have_text("Labels and tracking for small shops.")
    expect(section(dialog, "Competitors").get_by_role("checkbox", name=re.compile("Boxferry"))).to_be_checked()


def check_saved(page, base, call, ops, offset):
    """One new project with its questions and audit, then the facts: the site's first, the person's marked as theirs."""
    writes = [r for r in ops[offset:] if r["tool"] == "save_results" or r["arguments"].get("operation") == "business_save"]
    assert [r["tool"] for r in writes] == ["save_results", "project_work", "project_work"], writes
    made = writes[0]["arguments"]
    assert made["create_only"] and made["project"] == "parcelpigeon-example"
    assert made["brand"]["competitors"] == ["Boxferry", "Mail Otter"] and made["settings"] == {"country": "us", "language": "en"}, made
    assert made["panel"][-1]["prompt"] == "Who prints shipping labels for tiny shops?"
    assert [w["arguments"]["data"]["source"] for w in writes[1:]] == ["site", "person"]
    project = {"project": "parcelpigeon-example"}
    known = call("project_work", {**project, "operation": "business_get", "data": {}})["result"]
    assert known["business"]["summary"] == "Labels and tracking for small shops."
    assert [o["name"] for o in known["business"]["offers"]].count("Enterprise") == 0
    assert [r["name"] for r in known["business"]["rivals"]] == ["Boxferry", "Mail Otter"]
    assert set(known["edited"]) >= {"summary", "offers", "rivals"} and not {"name", "language", "country"} & set(known["edited"]), known["edited"]
    saved = call("get_history", project)
    assert saved["panel_prompts"] == len(made["panel"]) and saved["latest_audit"]["pages_checked"] > 1
    assert not page.evaluate("Object.keys(localStorage).filter(k => k.startsWith('cb.setup.'))"), "The finished draft is gone"


def check_settings(page, base, call, ops, ai, shot):
    """Settings shows the same facts. One correction saves at once; a new read of the site only suggests, and AI reads
    along only when its box is ticked: once for each tick."""
    page.goto(base + "/app/#/p/parcelpigeon-example/settings/setup")
    about = page.get_by_role("region", name="About this website")
    expect(about).to_contain_text("Labels and tracking for small shops.")
    about.get_by_role("button", name="Edit buyers").click()
    about.get_by_role("textbox", name="Buyers").fill("Small shops, Market sellers")
    about.get_by_role("textbox", name="Buyers").press("Enter")
    expect(about.get_by_text("Buyers saved.", exact=True)).to_be_visible()
    get = lambda: call("project_work", {"project": "parcelpigeon-example", "operation": "business_get", "data": {}})["result"]
    assert [a["name"] for a in get()["business"]["audiences"]] == ["Small shops", "Market sellers"]
    before, earlier = len(ops), len(ai.asked)
    box = about.get_by_role("checkbox", name=AI_BOX, exact=True)
    expect(box).not_to_be_checked()
    no_money(about.locator(".bz-top"))
    about.get_by_role("button", name="Read my website again").click()
    found = about.get_by_role("region", name="Suggestions from your website")
    expect(found.get_by_role("listitem").filter(has_text="In one line")).to_contain_text("Now: Labels and tracking for small shops.", timeout=READ_MS)
    assert not [r for r in ops[before:] if r["arguments"].get("operation") == "business_save"], "Reading again saves nothing"
    assert len(ai.asked) == earlier, "An unticked box means no AI"
    box.check()
    about.get_by_role("button", name="Read my website again").click()
    expect(found.get_by_role("listitem").filter(has_text="Competitors")).to_contain_text("Tape Turtle: " + AI_WHY, timeout=READ_MS)
    expect(found.get_by_role("heading", name="Suggestions from this reading")).to_be_visible()
    assert ai.asked[earlier:] == [{"project": "parcelpigeon-example", "url": "https://parcelpigeon.example/", "max_pages": 15, "ai_reading": True}]
    expect(box).not_to_be_checked()
    for width in (1366, 375):
        page.set_viewport_size({"width": width, "height": 860})
        fits_viewport(page)
        shot("settings")
    page.set_viewport_size({"width": 1366, "height": 900})
    found.get_by_role("button", name=re.compile("^Use for in one line")).click()
    expect(about.locator('[data-fact="summary"]')).to_contain_text("Shipping software for online stores.")
    assert get()["business"]["summary"].startswith("Shipping software for online stores.")


def check_setup(page, base, call, ops, shots=None, errors=None):
    def shot(name):
        if shots:
            page.screenshot(path=str(Path(shots) / f"setup-{name}-{page.viewport_size['width']}.png"))

    ai = AiReading(page, base)
    with serve("parcelpigeon.example", PIGEON):
        dialog = check_report(page, base, ops, ai, shot)
        correct_report(page, dialog)
        check_draft(page, dialog)
        offset = len(ops)
        dialog.get_by_role("button", name="Save and set up the AI check").click()
        expect(page.get_by_role("dialog", name="AI check")).to_be_visible()
        expect(page).to_have_url(base + "/app/#/p/parcelpigeon-example/home")
        assert not [r for r in ops[offset:] if r["tool"] in {"start_check", "run_actor"}], "Opening the window starts nothing"
        page.keyboard.press("Escape")
        check_saved(page, base, call, ops, offset)
        check_settings(page, base, call, ops, ai, shot)

        # The same website again: the saved project is offered before anything is read.
        offset = len(ops)
        page.goto(base + "/app/#/new")
        dialog.get_by_label("Website address").fill("www.parcelpigeon.example")
        dialog.get_by_role("button", name="Audit my website").click()
        expect(dialog.get_by_text("parcelpigeon.example is already saved as Parcel Pigeon.")).to_be_visible()
        assert not [r for r in ops[offset:] if r["tool"] == "audit_site"]
        dialog.get_by_role("button", name="Open it").click()
        expect(page).to_have_url(base + "/app/#/p/parcelpigeon-example/home")

        # A website that does not answer: say so, and let the person go on without it.
        page.goto(base + "/app/#/new")
        dialog.get_by_label("Website address").fill("nobody-home.example")
        dialog.get_by_role("button", name="Audit my website").click()
        expect(dialog.get_by_role("heading", name="No website answered at this address")).to_be_focused(timeout=READ_MS)
        expect(dialog.get_by_text("Check the spelling, then try again.", exact=True)).to_be_visible()
        expect(dialog.locator(".su-host")).to_have_text("nobody-home.example")
        shot("unreadable")
        dialog.get_by_label("Business name").fill("Nobody Home")
        dialog.get_by_label("What you do, in one line").fill("House sitting in Leeds.")
        dialog.get_by_label("Country").select_option(label="United Kingdom")
        dialog.get_by_role("button", name="Continue").click()
        expect(section(dialog, "Your business")).to_contain_text("House sitting in Leeds.")
        dialog.get_by_role("button", name="Save only").click()
        expect(page).to_have_url(base + "/app/#/p/nobody-home-example/home")
        expect(page.get_by_role("heading", name="Nobody Home", exact=True)).to_be_visible()
        saved = call("get_history", {"project": "nobody-home-example"})
        assert saved["settings"]["country"] == "gb" and not saved.get("latest_audit"), saved
    page.unroute(base + "/run", ai.handle)
    if errors is not None:
        assert not errors, errors  # a website that does not exist is an answer too, no failed request
    print("PASS one address and one button become a report that opens with the verdict; its closed rows are corrected in "
          "place, kept as a draft, saved with their questions and facts, and corrected again under Settings; every control "
          "of the first screen and the report gives a finger 44px on a phone; a line under the button says that AI reads "
          "along and turns it off, it runs once for each read, and no screen names a price; an unreadable site can still "
          "be set up")


if __name__ == "__main__":
    import project_work_journey as dashboard

    class JourneyComplete(Exception):
        pass

    def alone(page, base, call, ops):
        check_setup(page, base, call, ops, os.environ.get("CITEBASE_SCREENSHOTS"))
        raise JourneyComplete

    dashboard.check_portfolio = alone
    for name in ("check_public_journey", "check_signin", "check_demo_setup", "check_demo_queue", "check_full_view", "check_share_report"):
        setattr(dashboard, name, lambda *a, **k: None)  # covered by project_work_journey.py
    dashboard.check_account_billing = lambda *a, **k: None
    try:
        dashboard.main()
    except JourneyComplete:
        pass
