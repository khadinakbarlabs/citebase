"""Sample dashboard: the 3-step New project window as practice, and the setup card. Run by project_work_journey.py.

Nothing here may call the Actor: the caller asserts that no request reached the connector."""

import re

from playwright.sync_api import expect

from public_ui_journey import fits_viewport


def check_demo_setup(page, base):
    for width in (1280, 375):
        page.set_viewport_size({"width": width, "height": 860})
        page.goto(base + "/app/?demo=1#/")
        page.get_by_role("button", name="Try the setup steps").click()
        dialog = page.get_by_role("dialog", name="New project")
        expect(dialog).to_contain_text("Practice: this is the sample dashboard")
        expect(dialog.get_by_text("Step 1 of 3", exact=True)).to_be_visible()
        # No price and no paid button before the last step.
        expect(dialog.get_by_role("button", name="Create and check the site")).to_be_hidden()
        dialog.get_by_label("Website", exact=True).fill("bakery.example")
        dialog.get_by_role("button", name="Next").click()
        expect(dialog.get_by_role("heading", name="What do you sell?")).to_be_visible()
        expect(dialog).to_contain_text("about 5 buying questions")
        dialog.get_by_label("Add a topic").fill("birthday cakes")
        dialog.get_by_label("Add a topic").press("Enter")
        expect(dialog.get_by_text("5 buying questions ready from 1 topic.", exact=True)).to_be_visible()
        fits_viewport(page)
        dialog.get_by_role("button", name="Next").click()
        expect(dialog.get_by_role("heading", name="Who do buyers compare you with?")).to_be_visible()
        skip = dialog.get_by_role("button", name="Skip for now")
        check = dialog.get_by_role("button", name="Create and check the site")
        expect(skip).to_be_visible()
        expect(check).to_have_accessible_description(re.compile("Citebase charges no fee of its own"))
        # "Skip for now" is as big as the main button.
        skip_box, check_box = skip.bounding_box(), check.bounding_box()
        assert abs(skip_box["height"] - check_box["height"]) < 2, (skip_box, check_box)
        fits_viewport(page)
        check.click()
        wait = dialog.get_by_role("region", name="Setting up your project")
        expect(wait).to_contain_text(re.compile(r"Step \d of 3"))
        expect(wait).to_contain_text("Tip:")
        expect(dialog.get_by_role("heading", name="Practice finished")).to_be_visible(timeout=8000)
        expect(dialog).to_contain_text("nothing was saved and nothing was charged")
        dialog.get_by_role("button", name="Close", exact=True).last.click()

        page.goto(base + "/app/?demo=1#/p/acme-payroll/home")
        card = page.get_by_role("region", name="Project setup")
        expect(card).to_have_count(1)
        expect(card).to_contain_text("4 of 5 done")
        expect(card).to_contain_text("Next: Add your rivals")
        expect(card.get_by_role("link", name="Continue")).to_have_attribute("href", "#/p/acme-payroll/settings")
        if width == 375:
            # On phones the card is the first thing on Home.
            head = page.locator(".home-head").bounding_box()
            assert card.bounding_box()["y"] < head["y"], "The setup card should sit above the week summary on phones"
        fits_viewport(page)
        card.get_by_role("button", name="Hide the setup card for this project").click()
        expect(page.get_by_role("region", name="Project setup")).to_have_count(0)
        page.reload()
        expect(page.get_by_role("heading", name="Acme Payroll", exact=True)).to_be_visible()
        expect(page.get_by_role("region", name="Project setup")).to_have_count(0)
        # Hidden for this project only.
        page.goto(base + "/app/?demo=1#/p/northwind-cafe/home")
        expect(page.get_by_role("region", name="Project setup")).to_have_count(1)
        # Show the card again for the next width (same page, so reset the saved display choices in place).
        page.evaluate("() => window.CitebasePrefs.reset()")



def check_demo_queue(page, base):
    """Sample Home: the "Needs your yes" queue, its buttons and the menu counts. Read-only: nothing is approved or sent."""
    home = base + "/app/?demo=1#/p/acme-payroll/home"
    page.set_viewport_size({"width": 1280, "height": 900})
    page.goto(home)
    queue = page.locator(".home-queue")
    expect(queue.get_by_role("heading", name=re.compile("^Needs your yes"))).to_be_visible()
    expect(queue.get_by_label("5 things waiting for your yes")).to_have_text("5")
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
    dialog = page.get_by_role("dialog", name="Approve this exact draft?")
    expect(dialog).to_contain_text("Checklist for your payroll comparison")
    dialog.get_by_role("button", name="Close", exact=True).first.click()
    # The approved email opens on its own row (no window: the sample has no verified citation to send through).
    page.goto(home)
    queue.locator('[data-queue-item="send-sample-guide"]').get_by_role("link").click()
    expect(page.locator('[data-prospect-id="sample-guide"]')).to_be_focused()
    expect(page.get_by_role("dialog")).to_have_count(0)
    # A fix opens its own to-do record.
    page.goto(home)
    queue.get_by_role("link", name=re.compile("^Review and publish")).click()
    expect(page).to_have_url(base + "/app/?demo=1#/p/acme-payroll/home/todo?record=sample-5")
    expect(page.locator('[data-record-id="sample-5"]')).to_contain_text("Give the pricing and plans pages their own titles")
    # A connection opens Settings > Connections; the count stays on the menu away from Home.
    page.goto(home)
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

    # The café sample has one email and nothing else.
    page.set_viewport_size({"width": 1280, "height": 900})
    page.goto(base + "/app/?demo=1#/p/northwind-cafe/home")
    cafe = page.locator(".home-queue")
    expect(cafe.get_by_label("1 thing waiting for your yes")).to_have_text("1")
    expect(cafe.locator("[data-queue-group]")).to_have_count(1)
    expect(cafe.get_by_role("link", name=re.compile("^Review all"))).to_have_count(0)
