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

