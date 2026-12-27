"""Public landing workbench and read-only dashboard checks, run by project_work_journey.py."""

import datetime
import re
from urllib.parse import parse_qs, urlsplit
from playwright.sync_api import expect


def fits_viewport(page):
    assert page.locator("html").evaluate(
        "(el) => el.scrollWidth <= window.innerWidth"
    ), f"Horizontal overflow on {page.url}"


def press_ai_check(page):
    """Starts an AI check from the head of a project. On a phone the head is one line and holds it in the tools menu."""
    tools = page.locator(".project-tool-trigger")
    expect(tools).to_be_visible()
    if page.viewport_size["width"] <= 600:
        tools.click()
    page.get_by_role("button", name="Run AI check", exact=True).first.click()


def check_public_journey(page, base):
    page.goto(base)
    tour_link = page.get_by_role("link", name="Try the sample tour")
    expect(tour_link).to_be_visible()
    tour_link.click()
    tour = page.get_by_role("region", name="Guided dashboard tour")
    titles = ["Read your week at a glance", "Choose the competitors to track", "Follow a buyer question",
              "Inspect a website finding", "Choose the next to-do", "Review a schedule"]
    for step, title in enumerate(titles, 1):
        expect(tour.get_by_role("heading", name=title)).to_be_visible()
        expect(tour).to_contain_text(f"Step {step} of 6 · your turn")
        expect(page.locator("#main .tour-target")).to_have_count(1)
        if step == 1:
            # The visitor's own click on the highlighted control completes the step.
            page.locator("#main .tour-target").click()
            expect(page).to_have_url(re.compile("/p/acme-payroll/home$"))  # the tour stays on this page
        else:
            if step == 2:
                # A reload keeps the step; Back and Skip move between unfinished steps.
                page.reload()
                expect(tour).to_contain_text("Step 2 of 6 · your turn")
                tour.get_by_role("link", name="Back", exact=True).click()
                expect(tour).to_contain_text("Step 1 of 6")
                tour.get_by_role("link", name="Skip", exact=True).click()
                expect(tour).to_contain_text("Step 2 of 6")
            tour.get_by_role("button", name="Show me").click()
        expect(tour).to_contain_text(f"Step {step} of 6 · done")
        expect(page.locator("#main .tour-target")).to_have_count(0)
        if step < len(titles):
            tour.get_by_role("link", name="Next step", exact=True).click()
        else:
            # Sample dates follow today: the sample's next check is tomorrow, and it repeats on that weekday.
            tomorrow = datetime.date.today() + datetime.timedelta(days=1)
            # The page leads with one glance line (state, rule, next date, checks left); the full facts sit under Details, which the tour opened.
            glance = page.locator(".sched-glance")
            expect(glance).to_contain_text(f"Every {tomorrow.strftime('%A')} at 09:00")
            expect(glance).to_contain_text(tomorrow.strftime("%b ") + str(tomorrow.day))
            expect(page.get_by_text(f"Every {tomorrow.strftime('%A')} at 09:00 · UTC", exact=True).first).to_be_visible()
            expect(page.get_by_text(re.compile(tomorrow.strftime("%b ") + str(tomorrow.day) + tomorrow.strftime(", %Y"))).first).to_be_visible()
            expect(page.get_by_role("link", name="Manage in Console")).to_have_count(0)
    tour.get_by_role("button", name="Finish tour").click()
    expect(tour.get_by_role("link", name="Add my website")).to_have_attribute("href", "/api/session/?start")
    tour.get_by_role("button", name="Explore on my own").click()
    expect(tour).to_be_hidden()
    page.goto(base)
    expect(page.get_by_role("heading", level=1)).to_have_text("Does AI recommend your business?")
    expect(page.get_by_role("img", name=re.compile("Acme Payroll: AI recommends it in 31%")).first).to_be_visible()
    # Light only: there is no light/dark switch, and an old saved dark choice is cleared.
    expect(page.get_by_role("button", name="Dark appearance")).to_have_count(0)
    page.evaluate("localStorage.setItem('citebase.appearance', 'dark')")
    # The connector link is always visible; Claude's steps are open, the other assistants closed.
    expect(page.locator("#connector-address")).to_contain_text("/mcp")
    clients = page.locator("#connect details.client")
    expect(clients).to_have_count(5)
    expect(clients.first).to_have_attribute("open", "")
    expect(clients.nth(1)).not_to_have_attribute("open", "")
    page.goto(base + "/app/?demo=1#/p/northwind-cafe/answers")
    expect(page).to_have_url(base + "/app/?demo=1#/p/northwind-cafe/answers")
    expect(page.get_by_role("heading", name="Northwind Café", exact=True)).to_be_visible()
    expect(page.get_by_role("button", name="Dark appearance")).to_have_count(0)
    expect(page.locator("html")).to_have_attribute("data-theme", "light")
    assert page.evaluate("localStorage.getItem('citebase.appearance')") is None
    desktop_view = page.viewport_size
    page.set_viewport_size({"width": 320, "height": 740})
    fits_viewport(page)
    assert page.locator("#crumbs").evaluate("(nav) => nav.scrollWidth <= nav.clientWidth")
    page.set_viewport_size(desktop_view)
    sections = page.get_by_role("navigation", name="Project pages")
    # The old section picker is gone: every page is a plain link on desktop and phone.
    expect(page.get_by_label("Project section", exact=True)).to_have_count(0)
    expect(sections.get_by_role("link", name="AI answers")).to_have_attribute("aria-current", "page")
    answer_tabs = page.get_by_role("navigation", name="AI answers sections")
    expect(answer_tabs.get_by_role("link", name="AI answers")).to_have_attribute("aria-current", "page")
    questions = answer_tabs.get_by_role("link", name="Questions")
    questions.focus()
    page.keyboard.press("Enter")
    expect(page).to_have_url(base + "/app/?demo=1#/p/northwind-cafe/answers/questions")
    expect(questions).to_have_attribute("aria-current", "page")
    expect(sections.get_by_role("link", name="AI answers")).to_have_attribute("aria-current", "page")
    sections.get_by_role("link", name="Home").press("Enter")
    expect(page).to_have_url(base + "/app/?demo=1#/p/northwind-cafe/home")
    # Home shows each number once: the strip of four. The old "Visibility snapshot" tiles and trend are gone.
    health = page.locator('[data-tile="site"]')
    # The latest saved site check for the café sample scores 74.
    expect(health).to_contain_text("74")
    expect(page.get_by_role("group", name="Visibility measures")).to_have_count(0)
    expect(page.get_by_role("heading", name="Visibility snapshot")).to_have_count(0)
    page.locator("summary", has_text="Project tools").press("Enter")
    # The menu has one way to the work: the To-do page, with the café sample's own open to-dos (the menu fix is done).
    expect(page.get_by_role("button", name="Next steps", exact=True)).to_have_count(0)
    page.get_by_role("button", name="To-do list", exact=True).click()
    expect(page).to_have_url(base + "/app/?demo=1#/p/northwind-cafe/home/todo")
    steps = page.locator("#main")
    expect(steps.locator("article[data-record-id]").get_by_text("Pitch timeout.com for its brunch round-up", exact=True)).to_be_visible()
    expect(steps).not_to_contain_text("payroll")

    page.set_viewport_size({"width": 390, "height": 844})
    page.goto(base)
    expect(page.locator("html")).to_have_attribute("data-theme", "light")
    fits_viewport(page)
    page.goto(base + "/app/?demo=1#/p/acme-payroll/todo?record=sample-2")
    expect(page).to_have_url(base + "/app/?demo=1#/p/acme-payroll/home/todo?record=sample-2")
    expect(page.get_by_role("heading", name="Acme Payroll", exact=True)).to_be_visible()
    selected = page.locator("article[data-selected-record]")
    expect(selected).to_have_attribute("data-record-id", "sample-2")
    expect(selected.get_by_role("heading")).to_have_text("Pitch capterra.com for the payroll comparison")
    expect(selected).to_be_focused()
    expect(page.locator("article[data-record-id]").get_by_text("Fix the slow image on the home page", exact=True)).to_be_visible()
    fits_viewport(page)
    press_ai_check(page)
    expect(page.get_by_text("Sign in with Apify to save your own project or run a check.")).to_be_visible()
    expect(page.get_by_role("button", name="Start the AI check")).to_have_count(0)

    # An actual click path through the sample must leave fixture rows intact after a reload.
    page.get_by_role("button", name="New to-do", exact=True).click()
    page.get_by_label("Action", exact=True).fill("Private fixture write")
    # "Close and keep it" keeps its promise in the sample too, for this visit and without writing anything to the browser.
    page.keyboard.press("Escape")
    page.get_by_role("button", name="Close and keep it").click()
    page.get_by_role("button", name="New to-do", exact=True).click()
    expect(page.get_by_label("Action", exact=True)).to_have_value("Private fixture write")
    assert "Private fixture" not in page.evaluate("JSON.stringify([{...localStorage}, {...sessionStorage}])")
    page.get_by_role("button", name="Save to-do", exact=True).click()
    message = "Sign in with Apify to save changes to your own project. The sample is read-only."
    expect(page.get_by_role("alert").filter(has_text=message)).to_be_visible()
    page.reload()
    expect(page.locator("article[data-record-id]").get_by_text("Fix the slow image on the home page", exact=True)).to_be_visible()
    expect(page.get_by_text("Private fixture write", exact=True)).to_have_count(0)

    expect(page.get_by_label("Project section", exact=True)).to_have_count(0)
    sections.get_by_role("link", name="AI answers").click()
    questions_chip = page.get_by_role("navigation", name="AI answers sections").get_by_role("link", name="Questions")
    questions_chip.click()
    expect(page).to_have_url(base + "/app/?demo=1#/p/acme-payroll/answers/questions")
    expect(questions_chip).to_have_attribute("aria-current", "page")
    # The question shows twice now: in the tracked list (to manage it) and in the results table.
    expect(page.get_by_role("table").get_by_text("best payroll software for a 10 person company", exact=True)).to_be_visible()
    expect(page.get_by_role("region", name="Tracked questions")).to_be_visible()
    fits_viewport(page)
    sections.get_by_role("link", name="Home").click()
    page.get_by_role("navigation", name="Home sections").get_by_role("link", name="To-do").click()
    expect(page).to_have_url(base + "/app/?demo=1#/p/acme-payroll/home/todo")
    # A site problem opens at that problem, and the finding it came from keeps its own address.
    problem = page.locator('article[data-idea="Image alt text"]')
    problem.get_by_role("link", name="See the problem").click()
    expect(page).to_have_url(base + "/app/?demo=1#/p/acme-payroll/site?problem=Image%20alt%20text")
    expect(page.locator("#main").get_by_text("Some pictures have no description").first).to_be_in_viewport()
    finding_href = "#/p/acme-payroll/answers/evidence?record=sample%2Fsite%2FUnique%20title%20tags"
    page.goto(base + "/app/?demo=1" + finding_href)
    expect(page).to_have_url(base + "/app/?demo=1" + finding_href)
    expect(selected.get_by_role("heading")).to_have_text("Several pages share the same title")
    expect(selected).to_have_attribute("data-record-id", "sample/site/Unique title tags")
    expect(selected).to_be_focused()

    page.goto(base)
    page.route("https://console.apify.com/authorize/oauth**", lambda route: route.fulfill(
        content_type="text/html", body="<title>Apify authorization fixture</title>"
    ))
    sign_in = page.get_by_role("link", name="Sign in with Apify", exact=True).first
    sign_in.click()
    expect(page).to_have_title("Apify authorization fixture")
    query = parse_qs(urlsplit(page.url).query)
    assert query["redirect_uri"] == [base + "/app/"] and query["code_challenge_method"] == ["S256"]
