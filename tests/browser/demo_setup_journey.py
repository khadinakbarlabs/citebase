"""Sample dashboard: the sign-in screen, the New project steps as practice, the first result and the first-week card. Run by project_work_journey.py.

Nothing here may call the Actor: the caller asserts that no request reached the connector."""

import re

from playwright.sync_api import expect

from public_ui_journey import fits_viewport


def check_signin(page, base):
    """Signed-out gate: the promise, two doors of the same size, and a labelled example. No request leaves the page."""
    for width in (1280, 375):
        page.set_viewport_size({"width": width, "height": 860})
        page.goto(base + "/app/")
        expect(page.get_by_role("heading", name="Do AI tools recommend your business?")).to_be_visible()
        sign_in = page.get_by_role("button", name="Sign in with Apify")
        sample = page.get_by_role("link", name="Try sample data")
        expect(sample).to_have_attribute("href", "./?demo=1")
        a, b = sign_in.bounding_box(), sample.bounding_box()
        assert abs(a["height"] - b["height"]) < 2 and abs(a["width"] - b["width"]) < 2, (a, b)
        expect(page.get_by_text("Apify is the service that runs your checks. Creating an account is free. Citebase charges no fee of its own.", exact=True)).to_be_visible()
        example = page.get_by_role("complementary", name="Example of what Citebase checks")
        expect(example.get_by_text("Example", exact=True)).to_be_visible()
        expect(example).to_contain_text("A made-up answer about a made-up brand")
        expect(example).to_contain_text("Logos belong to their owners")
        fits_viewport(page)


def check_demo_setup(page, base):
    for width in (1280, 375):
        page.set_viewport_size({"width": width, "height": 860})
        page.goto(base + "/app/?demo=1#/")
        page.get_by_role("button", name="Try the setup steps").click()
        dialog = page.get_by_role("dialog", name="New project")
        expect(dialog).to_contain_text("Practice: this is the sample dashboard")
        expect(dialog.get_by_text("Step 1 of 4", exact=True)).to_be_visible()
        # The window fills the screen; wide screens show the step list, phones a progress bar.
        box = dialog.bounding_box()
        assert box["width"] >= width - 1 and box["height"] >= 859, box
        rail = dialog.get_by_role("complementary", name="Setup steps")
        if width == 375:
            expect(rail).to_be_hidden()
            expect(dialog.get_by_role("progressbar", name="Setup progress")).to_have_attribute("aria-valuenow", "20")
        else:
            expect(rail.locator("[aria-current=step]")).to_contain_text("Website")
            expect(rail).to_contain_text("Nothing changes on your site")
        # No price and no paid button before the last step.
        expect(dialog.get_by_role("button", name="Create and check the site")).to_be_hidden()
        expect(dialog.get_by_role("button", name="Back")).to_be_hidden()
        website = dialog.get_by_label("Website", exact=True)
        website.fill("bakery.example")
        # The address gives the site and a first guess at the brand name, shown for the person to correct.
        expect(dialog.locator(".wiz-found")).to_contain_text("bakery.example")
        expect(dialog.get_by_role("textbox", name=re.compile("^Brand name"))).to_have_value("Bakery")
        website.press("Enter")
        heading = dialog.get_by_role("heading", name="What do you sell?")
        expect(heading).to_be_focused()
        expect(dialog.get_by_text("Step 2 of 4", exact=True)).to_be_visible()
        expect(dialog).to_contain_text("about 5 buying questions")
        # Esc goes back one step instead of closing; Enter moves on again.
        page.keyboard.press("Escape")
        expect(dialog.get_by_role("heading", name="What is your website?")).to_be_visible()
        expect(website).to_have_value("bakery.example")
        page.keyboard.press("Enter")
        dialog.get_by_label("Add a topic").fill("birthday cakes")
        dialog.get_by_label("Add a topic").press("Enter")
        expect(dialog.get_by_text("5 buying questions ready from 1 topic.", exact=True)).to_be_visible()
        fits_viewport(page)
        nxt = dialog.get_by_role("button", name="Next")
        if width == 375:
            # The buttons stay at the bottom of the screen on phones.
            assert nxt.bounding_box()["y"] + nxt.bounding_box()["height"] > 860 - 40, nxt.bounding_box()
        nxt.click()
        expect(dialog.get_by_role("heading", name="Who do buyers compare you with?")).to_be_focused()
        expect(dialog.get_by_text("Step 3 of 4 \u00b7 Optional", exact=True)).to_be_visible()
        expect(dialog).to_contain_text("Citebase can also suggest rivals after it reads your site")
        dialog.get_by_role("button", name="Back").click()
        expect(dialog.get_by_role("heading", name="What do you sell?")).to_be_visible()
        nxt.click()
        nxt.click()
        # Google: informative only, two choices of the same size, nothing connects here.
        expect(dialog.get_by_role("heading", name="Add your Google numbers?")).to_be_focused()
        expect(nxt).to_be_hidden()
        later = dialog.get_by_role("button", name="Connect after setup")
        skip_step = dialog.get_by_role("button", name="Skip this step")
        a, b = later.bounding_box(), skip_step.bounding_box()
        assert abs(a["height"] - b["height"]) < 2, (a, b)
        expect(dialog.get_by_role("region", name="Google Search Console")).to_contain_text("Change anything in Search Console")
        fits_viewport(page)
        later.click()
        # Review: what was entered, each with Edit, and the price only here.
        expect(dialog.get_by_role("heading", name="Ready to create your project")).to_be_focused()
        review = dialog.locator(".wiz-review")
        expect(review.get_by_role("listitem")).to_have_count(4)
        expect(review).to_contain_text("bakery.example")
        expect(review).to_contain_text("5 buying questions from 1 topic: birthday cakes")
        expect(review).to_contain_text("None yet. Citebase can suggest some after it reads your site.")
        expect(review).to_contain_text("Connect Search Console right after setup")
        dialog.get_by_role("button", name="Edit Rivals").click()
        dialog.get_by_label("Competitors").fill("Sunrise Bakery")
        # After an Edit one button goes straight back to the review, and the earlier Google choice is kept.
        dialog.get_by_role("button", name="Save and back to review").click()
        expect(dialog.get_by_role("heading", name="Ready to create your project")).to_be_visible()
        expect(review).to_contain_text("Sunrise Bakery")
        expect(review).to_contain_text("Connect Search Console right after setup")
        skip = dialog.get_by_role("button", name="Save without checking")
        check = dialog.get_by_role("button", name="Create and check the site")
        expect(skip).to_be_visible()
        expect(check).to_have_accessible_description(re.compile("Citebase charges no fee of its own"))
        # "Save without checking" is as big as the main button.
        skip_box, check_box = skip.bounding_box(), check.bounding_box()
        assert abs(skip_box["height"] - check_box["height"]) < 2, (skip_box, check_box)
        fits_viewport(page)
        check.click()
        wait = dialog.get_by_role("region", name="Setting up your project")
        expect(wait).to_contain_text(re.compile(r"Step \d of 3"))
        expect(wait).to_contain_text("Tip:")
        expect(dialog.get_by_role("heading", name="Practice finished")).to_be_visible(timeout=8000)
        expect(dialog).to_contain_text("nothing was saved and nothing was charged")
        # Practice ends with a first result, filled with the sample project's numbers and labelled as practice.
        result = dialog.get_by_role("region", name=re.compile("^AI tools recommend you in 31% of buying questions"))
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
        expect(card).to_contain_text("Next: Approve your first email")
        card.get_by_text("See all 9 steps").click()
        for step in ("Approve your first email", "Publish your first fix", "Connect Search Console", "Turn on automatic checks"):
            expect(card.get_by_role("listitem").filter(has_text=step)).to_have_count(1)
        # The rivals step is ticked because rivals exist, and it would open Competitors.
        expect(card.locator("li.is-done").filter(has_text="Add your rivals")).to_have_count(1)
        if width == 375:
            # On phones: a short headline, then the queue, then the card. The card never pushes the queue down.
            expect(page.locator(".home-lede")).to_be_hidden()
            head = page.locator(".home-head").bounding_box()
            queue = page.locator(".home-queue").bounding_box()
            assert head["y"] < queue["y"] < card.bounding_box()["y"], "Phone Home order: headline, queue, first-week card"
            assert queue["y"] - (head["y"] + head["height"]) < 24, "The queue should come right after the headline"
            assert card.bounding_box()["y"] < page.locator(".home-scores").bounding_box()["y"]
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
        page.evaluate("() => window.CitebasePrefs.reset()")


def open_queue_groups(queue):
    """Groups with more than one row start folded; open them so their rows can be read and clicked."""
    expect(queue).to_have_attribute("aria-busy", "false")
    closed = queue.locator('.hq-toggle[aria-expanded="false"]')
    while closed.count():
        closed.first.click()


def check_demo_queue(page, base):
    """Sample Home: the "Needs your yes" queue, its buttons and the menu counts. Read-only: nothing is approved or sent."""
    home = base + "/app/?demo=1#/p/acme-payroll/home"
    page.set_viewport_size({"width": 1280, "height": 900})
    page.goto(home)
    queue = page.locator(".home-queue")
    expect(queue.get_by_role("heading", name=re.compile("^Needs your yes"))).to_be_visible()
    expect(queue.get_by_label("5 things waiting for your yes")).to_have_text("5")
    open_queue_groups(queue)
    counts = {}
    for key, label in (("emails", "Emails"), ("fixes", "Fixes"), ("connections", "Connections")):
        group = queue.locator(f'[data-queue-group="{key}"]')
        expect(group.get_by_role("heading", name=label, exact=True)).to_be_visible()
        counts[key] = group.get_by_role("listitem").count()
    assert counts == {"emails": 2, "fixes": 2, "connections": 1}, counts
    # One strong button; every other row button is quiet.
    expect(queue.locator("a.hq-go:not(.ghost)")).to_have_count(1)
    expect(queue.locator("a.hq-go:not(.ghost)")).to_have_text("Read and approve")
    expect(queue.get_by_text("Quoted in 6 AI answers", exact=True)).to_be_visible()
    # The menu counts match the queue.
    menu = page.get_by_role("navigation", name="Project pages")
    for name, key in (("Outreach", "emails"), ("Site fixes", "fixes"), ("Settings", "connections")):
        link = menu.get_by_role("link", name=name, exact=True)
        expect(link).to_have_accessible_description(f"{counts[key]} waiting for your yes")
        expect(link.locator(".nav-cnt")).to_have_text(str(counts[key]))
    expect(menu.get_by_role("link", name="Home", exact=True).locator(".nav-cnt")).to_have_count(0)
    # The old list is now the quiet "Suggested next"; it no longer repeats what the queue shows.
    expect(page.get_by_role("heading", name="Do this next")).to_have_count(0)
    nxt = page.locator(".home-next")
    expect(nxt.get_by_role("heading", name="Suggested next")).to_be_visible()
    expect(nxt.get_by_role("listitem")).to_have_count(3)
    expect(nxt).not_to_contain_text("Approve")
    expect(page.locator(".home-yard-text")).to_contain_text("points to catch up")
    worked = page.get_by_role("region", name="What worked")
    expect(worked).to_contain_text("AI recommendations rose 8 points by the next check")
    expect(worked).to_contain_text("does not prove the change caused it")
    expect(page.get_by_role("heading", name="This week", exact=True)).to_be_visible()
    fits_viewport(page)

    # "Review all" opens the first email; it never approves anything.
    first = queue.locator('[data-queue-item="approve-sample-editor"]').get_by_role("link")
    review_all = queue.get_by_role("link", name=re.compile("^Review all 2 emails"))
    assert review_all.get_attribute("href") == first.get_attribute("href") == "#/p/acme-payroll/outreach?open=sample-editor"
    first.click()
    # C4: the draft opens in the side panel with both steps (approve, then send).
    dialog = page.get_by_role("dialog", name="Email to teamfinance.example")
    expect(dialog).to_contain_text("Checklist for your payroll comparison")
    # A window opened from a link closes when the address moves to another page (Back here), not only on Close.
    page.go_back()
    expect(page).to_have_url(home)
    expect(page.get_by_role("dialog")).to_have_count(0)
    open_queue_groups(queue)
    first.click()
    expect(dialog).to_be_visible()
    page.evaluate("() => { location.hash = '#/p/acme-payroll/answers'; }")
    expect(page.get_by_role("dialog")).to_have_count(0)
    page.goto(home)
    open_queue_groups(queue)
    first.click()
    dialog.get_by_role("button", name="Close", exact=True).first.click()
    # C4: the approved email opens its own panel on the send step. Opening it sends nothing.
    page.goto(home)
    open_queue_groups(queue)
    queue.locator('[data-queue-item="send-sample-guide"]').get_by_role("link").click()
    approved = page.get_by_role("dialog", name="Email to smallbizguide.example")
    expect(approved).to_contain_text("Send it from your own email")
    expect(approved.get_by_role("button", name="Approve this exact draft")).to_have_count(0)
    approved.get_by_role("button", name="Close", exact=True).first.click()
    expect(page.get_by_role("dialog")).to_have_count(0)
    # A fix opens its own to-do record.
    page.goto(home)
    open_queue_groups(queue)
    queue.get_by_role("link", name=re.compile("^Review and publish")).click()
    expect(page).to_have_url(base + "/app/?demo=1#/p/acme-payroll/home/todo?record=sample-5")
    expect(page.locator('[data-record-id="sample-5"]')).to_contain_text("Give the pricing and plans pages their own titles")
    # A connection opens Settings > Connections; the count stays on the menu away from Home.
    page.goto(home)
    open_queue_groups(queue)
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

    # Phone: the queue sits above the numbers, nothing scrolls sideways, and the bottom bar carries the counts.
    page.set_viewport_size({"width": 375, "height": 812})
    page.goto(home)
    expect(queue).to_have_attribute("aria-busy", "false")
    assert queue.bounding_box()["y"] < page.locator(".home-scores").bounding_box()["y"], "The queue should sit above the scores on phones"
    bar = page.locator(".bottombar")
    expect(bar.get_by_role("link", name="Outreach").locator(".nav-cnt")).to_have_text("2")
    expect(bar.get_by_role("link", name="Site fixes").locator(".nav-cnt")).to_have_text("2")
    expect(bar.locator("summary .nav-cnt")).to_have_text("1")
    fits_viewport(page)

    # The café sample has one email, and (C4) no Search Console, so the queue also asks to connect it.
    page.set_viewport_size({"width": 1280, "height": 900})
    page.goto(base + "/app/?demo=1#/p/northwind-cafe/home")
    cafe = page.locator(".home-queue")
    expect(cafe.get_by_label("2 things waiting for your yes")).to_have_text("2")
    expect(cafe.locator("[data-queue-group]")).to_have_count(2)
    expect(cafe.get_by_label("1 email waiting")).to_be_visible()
    expect(cafe.get_by_label("1 connection waiting")).to_be_visible()
    expect(cafe.get_by_role("link", name=re.compile("^Review all"))).to_have_count(0)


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
