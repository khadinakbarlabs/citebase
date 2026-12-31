"""Full view on the sample dashboard: view switch, projects table, cross-project inbox, rival compare, density.
Run by project_work_journey.py. Nothing here may call the Actor: the caller asserts that no request reached the connector."""

import re

from playwright.sync_api import expect

from public_ui_journey import fits_viewport


def spacing(page, name):
    """Row spacing, chosen in the Customize panel."""
    page.locator(".customize-open").click()
    panel = page.get_by_role("dialog", name="Customize")
    panel.get_by_role("radio", name=name).click()
    panel.get_by_role("button", name="Done").click()
    expect(panel).to_have_count(0)


def check_full_view(page, base):
    for width in (1280, 375):
        page.set_viewport_size({"width": width, "height": 860})
        page.goto(base + "/app/?demo=1#/")
        page.evaluate("() => window.CitebasePrefs.reset()")
        page.reload()
        # Simple view stays as it was: the cards, no Inbox link.
        expect(page.get_by_role("heading", name="Sample projects")).to_be_visible()
        expect(page.get_by_role("region", name="Project directory")).to_be_visible()
        expect(page.get_by_role("link", name="Inbox")).to_have_count(0)
        page.get_by_role("button", name="Full view", exact=True).click()
        # The redrawn page: the table section replaces the directory.
        directory = page.get_by_role("region", name="Project directory")
        table = directory.get_by_role("table", name="All projects")
        expect(table).to_be_visible()
        assert page.evaluate("() => window.CitebasePrefs.get().view") == "full"
        expect(directory.get_by_role("rowheader")).to_have_count(2)
        acme = directory.locator("tr[data-project=acme-payroll]")
        # Values fill in from each project's saved data.
        expect(acme).to_contain_text("31%", timeout=6000)
        expect(acme).to_contain_text("2nd of 5")
        expect(acme).to_contain_text("88")
        expect(acme.get_by_role("link", name=re.compile("need"))).to_be_visible()
        fits_viewport(page)
        # Search and sort.
        directory.get_by_role("searchbox", name="Search projects").fill("northwind")
        expect(directory.get_by_role("rowheader")).to_have_count(1)
        directory.get_by_role("searchbox", name="Search projects").fill("")
        expect(directory.get_by_role("rowheader")).to_have_count(2)
        if width > 760:
            directory.get_by_role("button", name=re.compile("AI recommends you")).click()
            expect(directory.get_by_role("columnheader", name=re.compile("AI recommends you"))).to_have_attribute("aria-sort", "descending")
            expect(directory.get_by_role("rowheader").first).to_contain_text("Acme Payroll")
            directory.get_by_role("button", name=re.compile("AI recommends you")).click()
            expect(directory.get_by_role("rowheader").first).to_contain_text("Northwind")
            # Compact spacing tightens the rows.
            # The list has one control (Cards, Table, Full view): spacing is chosen in Customize.
            expect(directory.get_by_role("group", name="Show projects as").get_by_role("button")).to_have_text(["Cards", "Table", "Full view"])
            expect(directory.get_by_role("button", name="Compact", exact=True)).to_have_count(0)
            roomy = directory.locator("tbody tr").first.bounding_box()["height"]
            spacing(page, "Compact")
            expect(page.locator("html")).to_have_attribute("data-density", "compact")
            assert directory.locator("tbody tr").first.bounding_box()["height"] < roomy
            spacing(page, "Comfortable")
        # Inbox: one total in the sidebar, grouped by project, links into the project's own window.
        link = page.get_by_role("link", name=re.compile("^Inbox"))
        expect(link.first).to_be_visible()
        link.first.click()
        expect(page).to_have_url(re.compile(r"#/inbox$"))
        expect(page.get_by_role("heading", name="Inbox: needs your yes")).to_be_visible(timeout=6000)
        expect(page.locator(".fv-bignum")).to_have_text("7", timeout=6000)
        card = page.locator("[data-inbox-project=acme-payroll]")
        expect(card).to_be_visible()
        expect(card.get_by_role("link", name=re.compile("Read and approve"))).to_have_attribute("href", re.compile(r"#/p/acme-payroll/outreach\?open="))
        expect(page.locator("[data-inbox-project=northwind-cafe]")).to_be_visible()
        page.get_by_role("button", name=re.compile("^Fixes")).click()
        expect(card.get_by_role("link", name=re.compile("Review and publish"))).to_be_visible()
        expect(card.get_by_role("link", name=re.compile("Read and approve"))).to_have_count(0)
        fits_viewport(page)
        # Compare with a rival on the project Home.
        page.goto(base + "/app/?demo=1#/p/acme-payroll/home")
        select = page.get_by_role("combobox", name=re.compile("^Compare with"))
        expect(select).to_be_visible(timeout=6000)
        select.select_option("Gusto")
        expect(page.get_by_text("Gusto is ahead of you by 7 points.")).to_be_visible()
        expect(page.get_by_text("Since the check before: you +9 pts, Gusto")).to_be_visible()
        fits_viewport(page)
        # Back to the Simple view: the cards and no compare picker.
        page.goto(base + "/app/?demo=1#/")
        page.get_by_role("button", name="Cards", exact=True).click()
        expect(page.locator("[data-layout=cards][aria-pressed=true]")).to_be_visible()
        assert page.evaluate("() => window.CitebasePrefs.get().view") == "simple"
        expect(page.get_by_role("link", name="Inbox")).to_have_count(0)
    page.evaluate("() => window.CitebasePrefs.reset()")
