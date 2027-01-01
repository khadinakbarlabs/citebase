"""Sample dashboard: the sign-in screen, the new project setup as practice, the first result and the first-week card. Run by project_work_journey.py.

Nothing here may call the Actor: the caller asserts that no request reached the connector."""

import re

from playwright.sync_api import expect

from public_ui_journey import fits_viewport
from setup_journey import PHONE, ROWS, row_button, section, small_taps

# A report with its rows closed is at most one and a half phone screens tall: 1.5 x 812.
CLOSED_REPORT_MAX = 1220


# Each "Fix first" / "Fix soon" tag of the three top fixes: how many lines it takes, whether it stands under its title,
# and how far its right end is from the right edge of the rows below.
TAGS = """root => [...root.querySelectorAll('.su-top-what')].map(line => {
  const tag = line.querySelector('.su-when'), box = tag.getBoundingClientRect(), title = line.querySelector('b').getBoundingClientRect();
  return {oneLine: box.height < 1.5 * parseFloat(getComputedStyle(tag).lineHeight), under: box.top >= title.bottom - 1,
    fromEdge: Math.round(root.querySelector('.su-row').getBoundingClientRect().right - box.right)};
})"""


def check_tags(dialog, phone):
    """A tag never breaks inside itself. On a phone it has its own line under the title; on a wide screen it ends at the
    right edge of the rows."""
    tags = dialog.locator(".su-report").evaluate(TAGS)
    assert len(tags) == 3 and all(t["oneLine"] for t in tags), tags
    assert all(t["under"] for t in tags) if phone else all(abs(t["fromEdge"]) <= 1 and not t["under"] for t in tags), tags


def check_closed_report(page, dialog):
    """The practice bakery on a phone: the verdict, five closed rows, and no more than a screen and a half to scroll."""
    page.set_viewport_size(PHONE)
    for title in ROWS:
        expect(row_button(dialog, title)).to_have_attribute("aria-expanded", "false")
    expect(dialog.locator(".su-stand")).to_have_text("Citebase read 12 pages and found 2 things to fix first and 4 to fix soon.")
    expect(dialog.get_by_role("region", name="Fix these first").get_by_role("listitem")).to_have_count(3)
    tall = dialog.locator(".su-scroll").evaluate("el => el.scrollHeight")
    assert tall <= CLOSED_REPORT_MAX, f"The closed report is {tall}px tall on a phone, the limit is {CLOSED_REPORT_MAX}px"
    assert not small_taps(dialog), small_taps(dialog)
    host = dialog.locator("a.su-host").bounding_box()
    assert host["height"] >= 43.5 and host["width"] >= 43.5, host  # the address under the name, without the area around it
    for width in (375, 320):
        page.set_viewport_size({"width": width, "height": PHONE["height"]})
        check_tags(dialog, True)
    print(f"NOTE the closed practice report is {tall}px tall on a {PHONE['width']}x{PHONE['height']} phone (limit {CLOSED_REPORT_MAX}px)")
    page.set_viewport_size({"width": 375, "height": 860})


def check_signin(page, base):
    """Signed-out gate: the promise, one main button and a quiet one, the AI assistants, then a labelled example."""
    for width in (1280, 375):
        page.set_viewport_size({"width": width, "height": 860})
        page.goto(base + "/app/")
        expect(page.get_by_role("heading", name="Do AI tools recommend your business?")).to_be_visible()
        sign_in = page.get_by_role("button", name="Sign in with Apify")
        sample = page.get_by_role("link", name="Try sample data")
        expect(sample).to_have_attribute("href", "./?demo=1")
        page.wait_for_function("() => !document.querySelector('#main').getAnimations().some(a => a.playState === 'running')")  # the page has come to rest
        a, b = sign_in.bounding_box(), sample.bounding_box()
        assert abs(a["height"] - b["height"]) < 2, (a, b)  # two buttons of one height, the main one first
        assert (a["y"], a["x"]) < (b["y"], b["x"]), (a, b)
        expect(page.get_by_text("Apify is the service that runs your checks.", exact=True)).to_be_visible()
        expect(page.locator(".signin-points")).to_have_count(0)  # the three ticked lines are gone
        ways = page.get_by_role("region", name="Or use it in your AI assistant")
        expect(ways.get_by_role("button")).to_have_count(4)
        example = page.get_by_role("complementary", name="Example of what Citebase checks")
        expect(example.get_by_text("Example", exact=True)).to_be_visible()
        expect(example).to_contain_text("A made-up answer about a made-up brand")
        expect(example).to_contain_text("Logos belong to their owners")
        assert example.bounding_box()["y"] > ways.bounding_box()["y"], "the example stands below the two ways in"
        fits_viewport(page)


def check_demo_setup(page, base):
    for width in (1280, 375):
        page.set_viewport_size({"width": width, "height": 860})
        page.goto(base + "/app/?demo=1#/")
        # One main button in the head: the practice and the tour wait in one quiet menu.
        page.locator(".portfolio-more > summary").click()
        expect(page.locator(".portfolio-more .project-tool-list button")).to_have_text(["Try practice setup", "Take the tour"])  # WATCH: new menu
        expect(page.locator(".portfolio-head .btn")).to_have_text(["Add your own project"])  # the one main button of the head
        page.get_by_role("button", name="Try practice setup", exact=True).click()
        dialog = page.get_by_role("dialog", name="New project: practice")
        expect(dialog).to_contain_text("Practice with a made-up bakery. Nothing is read or saved.")
        box = dialog.bounding_box()
        assert box["width"] >= width - 1 and box["height"] >= 859, box
        # One field and one button. The made-up address cannot be changed, so nobody waits for a real audit here.
        expect(dialog.get_by_label("Website address")).to_have_value("maplelane.example")
        expect(dialog.get_by_label("Website address")).not_to_be_editable()
        fits_viewport(page)
        dialog.get_by_role("button", name="Audit my website").click()
        # Only finished steps are ticked, and the home page shows before the whole site is read.
        steps = dialog.get_by_role("list", name="Progress")
        expect(steps.get_by_role("listitem")).to_have_count(5)
        expect(dialog.get_by_role("heading", name="Maple Lane Bakery")).to_be_visible()
        expect(dialog.get_by_role("heading", name="Reading maplelane.example")).to_be_visible()
        expect(dialog.get_by_role("heading", name="What you sell")).to_be_visible(timeout=8000)
        fits_viewport(page)
        # The verdict first: the score, where things stand and what to fix. The rest waits in closed rows.
        expect(dialog.locator(".su-big")).to_have_text("72/100")
        expect(dialog.get_by_text("How to fix it:").first).to_be_visible()
        if width == 375:
            check_closed_report(page, dialog)
        else:
            check_tags(dialog, False)
        expect(section(dialog, "What you sell").get_by_role("listitem").filter(has_text="Sourdough loaf")).to_contain_text("\u00a34.20")
        rival = section(dialog, "Competitors").get_by_role("checkbox", name=re.compile("^Crumb and Co"))
        expect(rival).not_to_be_checked()
        rival.check()
        expect(row_button(dialog, "Competitors")).to_have_text(re.compile("1 of 2 ticked"))
        expect(section(dialog, "Buying questions").get_by_role("checkbox", name="How do I choose a wedding cake maker?")).to_be_checked()
        section(dialog, "All fixes")
        section(dialog, "Your business")
        if width == 375:
            assert not small_taps(dialog), small_taps(dialog)  # every row is open now
        # Facts are corrected in place; Esc throws no words away and never closes the window; Cancel leaves the small form.
        dialog.get_by_role("button", name="Edit name").click()
        name = dialog.get_by_role("textbox", name="Name", exact=True)
        name.fill("Maple Lane")
        page.keyboard.press("Escape")
        expect(name).to_have_value("Maple Lane")
        dialog.get_by_role("form", name="Edit name").get_by_role("button", name="Cancel").click()
        expect(dialog.get_by_role("heading", name="Maple Lane Bakery", exact=True)).to_be_visible()
        dialog.get_by_role("button", name="Edit name").click()
        name.fill("Maple Lane")
        name.press("Enter")
        expect(dialog.get_by_role("heading", name="Maple Lane", exact=True)).to_be_visible()
        # Words in the report are not lost by one Esc or by the browser's Back: practice asks like a real setup.
        ask = page.get_by_role("dialog", name="Leave this setup?")
        for leave in (lambda: page.keyboard.press("Escape"), page.go_back):
            dialog.get_by_label("Add a question").fill("Who bakes rye bread?")
            dialog.get_by_role("heading", name="Maple Lane", exact=True).click()
            leave()
            expect(ask).to_contain_text("This is practice, so nothing is saved.")
            expect(ask.get_by_role("button", name="Keep it for later")).to_have_count(0)
            ask.get_by_role("button", name="Stay here").click()
            expect(ask).to_have_count(0)
            expect(dialog.get_by_label("Add a question")).to_have_value("Who bakes rye bread?")
        dialog.get_by_label("Add a question").fill("")
        # Two ways to finish, both at the bottom of the screen.
        both, only = dialog.get_by_role("button", name="Save and set up the AI check"), dialog.get_by_role("button", name="Save only")
        for button in (both, only):
            place = button.bounding_box()
            assert place["y"] + place["height"] <= 860 and (width > 640 or round(place["height"]) >= 44), place
        fits_viewport(page)
        only.click()
        expect(dialog.get_by_role("heading", name="Practice finished")).to_be_focused()
        expect(dialog).to_contain_text("Nothing was saved.")
        assert not page.evaluate("Object.keys(localStorage).filter(k => k.startsWith('cb.setup.'))")
        # Practice ends with a first result, filled with the sample project's numbers and labelled as practice.
        result = dialog.get_by_role("region", name=re.compile("^AI tools recommend you in 31% of their answers to buying questions"))
        expect(result).to_contain_text("Practice \u00b7 sample numbers")
        expect(result).to_contain_text("Gusto is 1st. You are 2nd of")
        expect(result.get_by_role("list", name="You and your rivals").get_by_role("listitem")).to_have_count(4)
        expect(result.get_by_role("link", name="Sign in with Apify")).to_have_attribute("href", "./?signin=1#/new")
        fits_viewport(page)
        result.get_by_role("button", name="Go to the sample dashboard").click()
        expect(page.get_by_role("dialog")).to_have_count(0)
        expect(page).to_have_url(base + "/app/?demo=1#/p/acme-payroll/home")
        # The sample project has many checks, so its Home never shows a first result.
        expect(page.locator(".home-queue")).to_have_attribute("aria-busy", "false")
        expect(page.locator(".fr")).to_have_count(0)

        # "Your first week": the 5 setup steps plus the follow-on steps the sample data can answer.
        # Acme has real rivals (measured and named in answers), so the rivals step ticks and nothing is left to do.
        card = page.get_by_role("region", name="Your first week")
        expect(page.locator(".home-queue")).to_have_attribute("aria-busy", "false")
        expect(card).to_have_count(0)
        page.goto(base + "/app/?demo=1#/p/northwind-cafe/home")
        expect(page.get_by_role("heading", name="Northwind Caf\u00e9", exact=True)).to_be_visible()
        expect(page.locator(".home-queue")).to_have_attribute("aria-busy", "false")
        expect(card).to_have_count(1)
        expect(card).to_contain_text("6 of 9 done")
        # On Home the card shows how far the week is, without a "Next" or a button of its own. What to do next is
        # said once: it is the first job under "Suggested next".
        expect(card.get_by_text("Next:").filter(visible=True)).to_have_count(0)
        expect(card.get_by_role("button", name="Continue")).to_have_count(0)
        expect(card.get_by_role("link", name="Continue")).to_have_count(0)
        expect(suggested(page).first).to_have_text("Your next AI check is due")
        card.get_by_text("See all 9 steps").click()
        for step in ("Approve your first email", "Publish your first fix", "Connect Search Console", "Turn on automatic checks"):
            expect(card.get_by_role("listitem").filter(has_text=step)).to_have_count(1)
        # The rivals step is ticked because rivals exist, and it would open Competitors.
        expect(card.get_by_role("listitem").filter(has_text="Add your rivals (done)")).to_have_count(1)
        if width == 375:
            # On phones: the date of the checks, the AI score, what needs a yes, the card, then the other numbers.
            # The card never pushes the list down, and the AI score starts on the first half of the screen.
            scores = page.locator(".home-score")
            tops = [page.locator(part).bounding_box()["y"] for part in (".home-head", '.home-score[data-tile="ai"]', ".home-queue")]
            tops += [card.bounding_box()["y"], scores.nth(1).bounding_box()["y"]]
            assert tops == sorted(tops) and tops[1] < 400, tops
        fits_viewport(page)
        card.get_by_role("button", name="Hide the first week card for this project").click()
        expect(page.get_by_role("region", name="Your first week")).to_have_count(0)
        page.reload()
        expect(page.get_by_role("heading", name="Northwind Caf\u00e9", exact=True)).to_be_visible()
        expect(page.locator(".home-queue")).to_have_attribute("aria-busy", "false")
        expect(page.get_by_role("region", name="Your first week")).to_have_count(0)
        # Show the card again for the next width (same page, so reset the saved display choices in place).
        page.evaluate("() => window.CitebasePrefs.reset()")
        page.reload()
        expect(page.get_by_role("region", name="Your first week")).to_have_count(1)
        # Away from Home the card stays in the sidebar on wide screens.
        if width == 1280:
            page.goto(base + "/app/?demo=1#/p/northwind-cafe/answers")
            expect(page.get_by_role("region", name="Your first week")).to_have_count(1)
            expect(card.locator(".cb-setup-next")).to_have_text("Next: Approve your first email")
            expect(card.locator(".cb-setup-next")).to_be_visible()
        page.evaluate("() => window.CitebasePrefs.reset()")


def suggested(page):
    """The jobs under "Suggested next", in order. The first one is the next step."""
    return page.get_by_role("region", name="Suggested next").get_by_role("heading", level=3)


STRONG = """() => { const colour = getComputedStyle(document.querySelector('.home-queue .btn.hq-go:not(.ghost)')).backgroundColor;
    return [...document.querySelectorAll('main :is(a, button)')].filter(e => e.checkVisibility() && getComputedStyle(e).backgroundColor === colour).map(e => e.innerText.trim()); }"""


def one_strong_button(page, words):
    """One button of the whole page is filled with the main colour, and it says `words`. A button that just went quiet fades for a moment."""
    try:
        page.wait_for_function("words => { const strong = (" + STRONG + ")(); return strong.length === 1 && strong[0] === words; }", arg=words, timeout=5000)
    except Exception:
        raise AssertionError(f"Strong buttons on the page: {page.evaluate(STRONG)}, expected only {words!r}") from None


def check_demo_queue(page, base):
    """Sample Home: the "Waiting for you" list, its buttons and the menu counts. Read-only: nothing is approved or sent."""
    home = base + "/app/?demo=1#/p/acme-payroll/home"
    page.set_viewport_size({"width": 1280, "height": 900})
    page.goto(home)
    queue = page.locator(".home-queue")
    rows = queue.locator("[data-queue-item]")

    def ready():
        """Every row can be read and pressed: a group with more than one row starts folded, and its arrow opens it."""
        expect(queue).to_have_attribute("aria-busy", "false")
        closed = queue.locator('.hq-toggle[aria-expanded="false"]')
        while closed.count():
            closed.first.click()

    expect(queue.get_by_role("heading", name="Waiting for you (5)", exact=True)).to_be_visible()
    ready()
    expect(rows).to_have_count(5)
    expect(rows.filter(visible=True)).to_have_count(5)
    # One strong button on the whole page: the first row here. Every other button is quiet, the one in the header too.
    expect(queue.locator(".btn.hq-go:not(.ghost)")).to_have_text(["Read and approve"])
    one_strong_button(page, "Read and approve")
    expect(queue).to_contain_text("Quoted in 6 AI answers")
    # The menu counts match the list.
    counts = {"emails": 2, "fixes": 2, "connections": 1}
    menu = page.get_by_role("navigation", name="Project pages")
    for name, key in (("Outreach", "emails"), ("Site fixes", "fixes"), ("Settings", "connections")):
        link = menu.get_by_role("link", name=name, exact=True)
        expect(link).to_have_accessible_description(f"{counts[key]} waiting for your yes")
        expect(link.locator(".nav-cnt")).to_have_text(str(counts[key]))
    expect(menu.get_by_role("link", name="Home", exact=True).locator(".nav-cnt")).to_have_count(0)
    # The suggested jobs, three at most, do not repeat what waits for a yes.
    later = page.get_by_role("region", name="Suggested next")
    assert 1 <= suggested(page).count() <= 3
    expect(later).not_to_contain_text("Approve")
    # What explains the result, and what moved. A small move and a change before it are never called proof.
    expect(page.get_by_role("list", name="Recommended by each AI tool").get_by_role("listitem")).to_have_count(4)
    expect(page.get_by_role("heading", name="How often AI names you and your rivals", exact=True)).to_be_visible()
    since = page.locator(".home-worked")
    expect(since).to_contain_text("AI recommendations rose 8 points by the next check")
    expect(since).to_contain_text("A move this small can be chance.")
    proof = since.locator(".home-worked-note")
    expect(proof).to_be_hidden()
    since.get_by_label("Is this proof?").click()
    expect(proof).to_be_visible()
    expect(proof).to_contain_text("does not prove the change caused it")
    fits_viewport(page)

    # The first email opens its draft; nothing is approved by that.
    first = queue.locator('[data-queue-item="approve-sample-editor"]').get_by_role("link")
    assert first.get_attribute("href") == "#/p/acme-payroll/outreach?open=sample-editor"
    first.click()
    # C4: the draft opens in the side panel with both steps (approve, then send).
    dialog = page.get_by_role("dialog", name="Email to teamfinance.example")
    expect(dialog).to_contain_text("Checklist for your payroll comparison")
    # A window opened from a link closes when the address moves to another page (Back here), not only on Close.
    page.go_back()
    expect(page).to_have_url(home)
    expect(page.get_by_role("dialog")).to_have_count(0)
    ready()
    first.click()
    expect(dialog).to_be_visible()
    page.evaluate("() => { location.hash = '#/p/acme-payroll/answers'; }")
    expect(page.get_by_role("dialog")).to_have_count(0)
    page.goto(home)
    ready()
    first.click()
    dialog.get_by_role("button", name="Close", exact=True).first.click()
    # C4: the approved email opens its own panel on the send step. Opening it sends nothing.
    page.goto(home)
    ready()
    queue.locator('[data-queue-item="send-sample-guide"]').get_by_role("link").click()
    approved = page.get_by_role("dialog", name="Email to smallbizguide.example")
    expect(approved).to_contain_text("Send it from your own email")
    expect(approved.get_by_role("button", name="Approve this exact draft")).to_have_count(0)
    approved.get_by_role("button", name="Close", exact=True).first.click()
    expect(page.get_by_role("dialog")).to_have_count(0)
    # A fix opens its own to-do record.
    page.goto(home)
    ready()
    queue.get_by_role("link", name=re.compile("^Review and publish")).click()
    expect(page).to_have_url(base + "/app/?demo=1#/p/acme-payroll/home/todo?record=sample-5")
    expect(page.locator('[data-record-id="sample-5"]')).to_contain_text("Give the pricing and plans pages their own titles")
    # A connection opens Settings > Connections; the count stays on the menu away from Home.
    page.goto(home)
    ready()
    queue.get_by_role("link", name=re.compile("^Connect")).click()
    expect(page).to_have_url(base + "/app/?demo=1#/p/acme-payroll/settings/connections")
    expect(menu.get_by_role("link", name="Outreach", exact=True)).to_have_accessible_description("2 waiting for your yes")

    # "Ask your assistant": ready prompts built from what is waiting; one click copies.
    page.context.grant_permissions(["clipboard-read", "clipboard-write"], origin=base)
    page.goto(home)
    expect(queue).to_have_attribute("aria-busy", "false")
    page.get_by_role("button", name="Ask your assistant").click()
    sheet = page.get_by_role("dialog", name="Ask your assistant")
    expect(sheet.locator(".home-ask-row")).to_have_count(4)
    sheet.get_by_role("button", name=re.compile("Shorten the email to teamfinance.example")).click()
    expect(page.get_by_text("Copied. Paste it into your AI assistant.", exact=True)).to_be_visible()
    assert "Do not send it." in page.evaluate("() => navigator.clipboard.readText()")
    sheet.get_by_role("button", name="Close", exact=True).first.click()

    # Phone: what waits for a yes stands above the bottom bar and above the numbers, nothing scrolls sideways, and the bar carries the counts.
    page.set_viewport_size({"width": 375, "height": 812})
    page.goto(home)
    expect(queue).to_have_attribute("aria-busy", "false")
    bar = page.locator(".bottombar")
    title = queue.get_by_role("heading", level=2).bounding_box()
    assert page.locator(".home-head").bounding_box()["y"] < title["y"] < bar.bounding_box()["y"] - title["height"], title
    scores = page.locator(".home-score")  # the AI score first, then the list, then the other numbers
    assert scores.first.bounding_box()["y"] < 400, "The AI score should start on the first half of a phone screen"
    assert scores.first.bounding_box()["y"] < queue.bounding_box()["y"] < scores.nth(1).bounding_box()["y"], "The list should stand between the AI score and the other numbers on phones"
    expect(bar.get_by_role("link", name="Outreach").locator(".nav-cnt")).to_have_text("2")
    expect(bar.get_by_role("link", name="Site fixes").locator(".nav-cnt")).to_have_text("2")
    expect(bar.locator("summary .nav-cnt")).to_have_text("1")
    fits_viewport(page)

    # The café sample has one email, and (C4) no Search Console, so the list also asks to connect it.
    page.set_viewport_size({"width": 1280, "height": 900})
    page.goto(base + "/app/?demo=1#/p/northwind-cafe/home")
    expect(queue.get_by_role("heading", name="Waiting for you (2)", exact=True)).to_be_visible()
    expect(rows).to_have_count(2)
    expect(queue.get_by_role("link", name=re.compile("^Connect"))).to_have_count(1)
    one_strong_button(page, "Read and approve")


def check_share_report(page, base):
    """Nothing public is made until the clear button is pressed. The sample only says it is a sample.
    Signed-in behaviour is reached by switching the sample page's flag and recording every tool call: no network."""
    page.set_viewport_size({"width": 1280, "height": 860})
    page.goto(base + "/app/?demo=1#/p/acme-payroll/reports")
    expect(page.get_by_role("heading", name="Reports", exact=True)).to_be_visible()
    # The card no longer promises a preview before the link exists.
    expect(page.get_by_text("you can preview it first")).to_have_count(0)
    page.evaluate("() => { window.__calls = []; const real = window.CB.tool; window.CB.tool = (name, args) => { window.__calls.push(name); return real(name, args); }; }")
    calls = lambda: page.evaluate("() => window.__calls.filter(n => n === 'make_report')")

    # Sample: one honest line, no create button, no call.
    page.get_by_role("button", name="Make a share link").click()
    sample = page.get_by_role("dialog", name="Share a report")
    expect(sample).to_contain_text("This is a sample. Sign in with Apify to make a link anyone can open.")
    expect(sample.get_by_role("button", name="Create public link")).to_have_count(0)
    expect(sample).not_to_contain_text("was saved")
    sample.get_by_role("button", name="Close", exact=True).first.click()
    assert calls() == [], calls()

    # Rename and Delete show in the sample too, but only point to sign-in: no window, nothing saved.
    tools = page.locator("details.project-tools")
    for label in ("Rename", "Delete project"):
        tools.locator("summary").click()
        tools.get_by_role("button", name=label, exact=True).click()
        expect(page.get_by_text("Sign in with Apify to save your own project or run a check.").last).to_be_visible()
        expect(page.get_by_role("dialog")).to_have_count(0)
        expect(page.get_by_role("heading", name="Reports", exact=True)).to_be_visible()

    # The signed-in windows, with a stand-in for the service. share_journey.py runs them against the real one.
    page.evaluate("""() => { window.CB.demo = false; window.CB.hasProjectWork = true; let links = [];
      window.CB.work = (project, op) => Promise.resolve(op === 'share_get' ? { links, default: ['ai'], prospects_checked: true,
        parts: [{ key: 'ai', label: 'AI results', saved: true }, { key: 'visits', label: 'Visits and AI bots', saved: true }],
        html: '<style>:root{--a:1}</style><main><section data-part="ai">AI part</section><section data-part="visits">Visits part</section></main>' } : {});
      window.CB.tool = (name, args) => { window.__calls.push(name); window.__show = args.show || null;
        links = [{ id: 'x', kind: 'report', url: 'https://example.com/r/sample', shows: args.show || ['ai'], older: false }];
        return Promise.resolve({ share_url: 'https://example.com/r/sample', note: '' }); }; }""")

    def open_window(opener):
        opener()
        dialog = page.get_by_role("dialog", name=re.compile("Share a report|Report for a prospect"))
        expect(dialog).to_contain_text("Anyone with the link can open")
        expect(dialog).to_contain_text("Acme Payroll")
        expect(dialog.get_by_role("button", name="Create public link")).to_be_enabled()
        assert calls() == [], "make_report was called before the confirm button: %r" % calls()
        return dialog

    reports_button = lambda: page.get_by_role("button", name="Make a share link")
    # Escape, the X and Close all make nothing.
    open_window(lambda: reports_button().click())
    page.keyboard.press("Escape")
    expect(page.get_by_role("dialog")).to_have_count(0)
    for button in (0, 1):
        open_window(lambda: reports_button().click()).get_by_role("button", name="Close", exact=True).nth(button).click()
        expect(page.get_by_role("dialog")).to_have_count(0)
    assert calls() == [], calls()

    # Only the named button creates the link, once, and only AI results are switched on.
    dialog = open_window(lambda: reports_button().click())
    dialog.get_by_role("button", name="Create public link").click()
    expect(dialog).to_contain_text("https://example.com/r/sample")
    assert calls() == ["make_report"] and page.evaluate("() => window.__show") == ["ai"], calls()
    dialog.get_by_role("button", name="Close", exact=True).first.click()

    # The prospect report in the Project tools menu follows the same rule.
    page.evaluate("() => { window.__calls.length = 0; }")
    page.locator("details.project-tools summary").click()
    prospect = page.get_by_role("button", name="Report for a prospect", exact=True)
    if prospect.count():
        dialog = open_window(prospect.click)
        expect(dialog).to_have_accessible_name("Report for a prospect")
        page.keyboard.press("Escape")
        expect(page.get_by_role("dialog")).to_have_count(0)
        assert calls() == [], calls()
