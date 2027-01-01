"""Offline Playwright regression for the Search tab: full sync, older query-only sync, no sync, phone width."""
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
from walk_browser import open_browser

ROOT = Path(__file__).resolve().parents[2]
ROWS = [{"term": "acme crm", "clicks": 30, "impressions": 100, "position": 1.2},
        {"term": "crm for teams", "clicks": 2, "impressions": 400, "position": 8},
        {"term": "best crm", "clicks": 1, "impressions": 900, "position": 12}] + \
       [{"term": f"crm idea {i}", "clicks": 0, "impressions": 10, "position": 30} for i in range(40)]
FULL = {"provenance": "google_sync", "property": "sc-domain:acme.test", "start_date": "2026-02-01", "end_date": "2026-02-28",
        "observed_at": "2026-03-03", "rows": ROWS,
        "daily": [{"date": f"2026-02-{d:02d}", "clicks": 10, "impressions": 200, "position": 5} for d in range(1, 29)],
        "pages": [{"page": f"https://acme.test/p{i}", "clicks": 20 - i, "impressions": 100, "position": 4} for i in range(14)],
        "countries": [{"country": "usa", "clicks": 200, "impressions": 3000, "position": 4}],
        "devices": [{"device": "MOBILE", "clicks": 210, "impressions": 4000, "position": 5}],
        "previous": {"start_date": "2026-01-04", "end_date": "2026-01-31",
                     "daily": [{"date": f"2026-01-{d:02d}", "clicks": 12, "impressions": 240, "position": 5} for d in range(4, 32)],
                     "rows": [{"term": "crm for teams", "clicks": 1, "impressions": 300, "position": 14}],
                     "pages": [{"page": "https://acme.test/p0", "clicks": 40, "impressions": 100, "position": 3}]}}
OLD = {"provenance": "google_sync", "property": "sc-domain:acme.test", "start_date": "2026-02-01", "end_date": "2026-02-28", "rows": ROWS[:3]}


# Google ended this sign-in: the import says so, and the page asks where to come back to.
ENDED = """() => { window.asked = []; CB.token = 't'; window.fetch = async (url, request) => {
    const {action, ...rest} = JSON.parse(request.body); asked.push([action, rest.return_to]);
    const [status, reply] = action === 'status' ? [200, {configured: true, connected: true, property: 'sc-domain:acme.test', last_import: {observed_at: '2026-02-01', start_date: '2026-01-04', end_date: '2026-01-31', count: 9}}]
      : action === 'sync' ? [409, {error: 'Your Google sign-in ended. Sign in again.', expired: true}] : [503, {error: 'Google did not answer.'}];
    return new Response(JSON.stringify(reply), {status}); }; }"""


def mount(page, report, failing=False, google=False):
    page.set_content('<html><body><div id="tip" hidden></div><header id="side"></header><div class="app-main"><main class="tabbody"></main></div></body></html>')
    page.add_style_tag(path=str(ROOT / "site/appearance.css"))
    # parts.js, parts.css and page-rows.css: the parts under the chart are closed rows on a phone (phoneFold), and the page asks for them.
    for css in ("app.css", "journey.css", "search.css", "parts.css", "page-rows.css"):
        page.add_style_tag(path=str(ROOT / "site/app" / css))
    for script in ("core.js", "charts.js", "icons.js", "parts.js", "usage.js", "loading.js", "feedback.js", "redraw.js", "retry.js", "days.js", "journey.js", "search-data.js", "search.js",
                   *(("connect-steps.js", "google.js") if google else ())):
        page.add_script_tag(path=str(ROOT / "site/app" / script))
    if google:
        page.evaluate(ENDED)
    page.evaluate("""([report, failing]) => {
      CB.demo = false; CB.hasProjectWork = true;
      CB.work = async (slug, op) => { if (failing) throw Error('down'); if (op !== 'research_get') throw Error(op); return {first_party: {gsc: report, ga4: null}}; };
      return CB.searchUI.render(document.querySelector('main'), {brand: {name: 'Acme', domain: 'acme.test'}}, 'acme');
    }""", [report, failing])


with sync_playwright() as runner, open_browser(runner) as browser:
    page = browser.new_page(viewport={"width": 1100, "height": 900})
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))

    mount(page, FULL)
    expect(page.get_by_role("heading", name="Google Search")).to_be_visible()
    says = page.locator(".sr-says li")
    expect(says.first).to_contain_text("▼ 17%")
    expect(says.first).to_have_attribute("title", "Clicks down 17% vs the previous 28 days (336 → 280).")
    expect(page.locator('.sr-says li[title="1 search moved into the top 10: “crm for teams”."]')).to_be_visible()
    kpis = page.locator(".sr-kpi")
    expect(kpis.first).to_contain_text("280")
    expect(page.locator(".sr-vsnote")).to_have_text("▲▼ vs previous 28 days")
    expect(kpis.first).to_have_attribute("aria-pressed", "true")
    page.get_by_role("group", name="Date range").get_by_role("button", name="Last 7 days").click()
    expect(kpis.first).to_contain_text("70")
    expect(kpis.first.locator(".sr-delta")).to_have_attribute("title", "Same as previous 7 days")
    expect(page.get_by_role("img", name="Clicks per day")).to_be_visible()
    page.locator('button.sr-kpi[data-metric="impressions"]').click()
    expect(page.get_by_role("img", name="Impressions per day")).to_be_visible()
    expect(page.locator('button.sr-kpi[data-metric="impressions"]')).to_have_attribute("aria-pressed", "true")
    page.locator('button.sr-kpi[data-metric="ctr"]').click()
    expect(page.get_by_role("img", name="Click rate per day")).to_be_visible()
    page.locator('button.sr-kpi[data-metric="position"]').click()
    expect(page.get_by_role("img", name="Average position per day (1 is the top result)")).to_be_visible()
    expect(page.get_by_role("group", name="Trend measure")).to_have_count(0)
    page.locator(".sr-fold summary", has_text="How this is counted").click()
    expect(page.get_by_text("Brand searches contain “acme”.")).to_be_visible()
    expect(page.locator(".sr-hidden")).to_have_text("Your 280 clicks include 247 from searches Google does not list, because they are very rare or personal. So the searches here add up to 33 clicks.")
    pages = page.locator(".sr-path")
    expect(pages).to_have_count(5)
    page.get_by_role("button", name="Show 5 more").first.click()
    expect(pages).to_have_count(10)
    page.get_by_role("button", name="Show 4 more").click()
    expect(pages).to_have_count(14)
    expect(page.locator("tr", has_text="/p0").get_by_text("−20")).to_be_visible()
    expect(page.get_by_text("5 of 43", exact=True)).to_be_visible()
    search = page.get_by_role("searchbox", name="Filter Google searches")
    search.fill("teams")
    expect(page.get_by_text("1 of 1", exact=True)).to_be_visible()
    expect(page.locator(".sr-table tbody tr").first).to_contain_text("▲ 6.0")
    search.fill("")
    page.get_by_role("group", name="Show searches").get_by_role("button", name="Brand", exact=True).click()
    expect(page.get_by_text("1 of 1", exact=True)).to_be_visible()
    page.get_by_role("group", name="Show searches").get_by_role("button", name="Not brand").click()
    expect(page.get_by_text("5 of 42", exact=True)).to_be_visible()
    page.locator(".sr-table").get_by_role("button", name="Position").click()
    expect(page.locator(".sr-table tbody tr").first).to_contain_text("crm for teams")
    assert "null" not in page.locator("main").inner_text()

    # A sign-in renewed in the fold comes back to Connections, where its card finishes the rest: here the fold is shut again.
    mount(page, FULL, google=True)
    page.get_by_text("Search Console connection and sync").click()
    page.get_by_role("button", name="Sign in again").click()
    expect(page.get_by_text("Google did not answer.")).to_be_visible()
    assert page.evaluate("asked").pop() == ["connect", "connections"], page.evaluate("asked")

    mount(page, OLD)
    expect(page.get_by_text("Sync again to add trend", exact=False)).to_be_visible()
    expect(page.get_by_text("Every day")).to_have_count(0)
    expect(page.get_by_role("button", name="Last 7 days")).to_have_count(0)
    expect(page.locator(".sr-kpi").first).to_contain_text("33")
    expect(page.locator(".sr-kpis")).not_to_contain_text("previous")
    expect(page.locator(".sr-insights")).not_to_contain_text("previous")
    expect(page.get_by_role("columnheader", name="Change")).to_have_count(0)
    expect(page.locator(".sr-hidden")).to_have_count(0)

    mount(page, None)
    expect(page.get_by_role("heading", name="Connect Search Console to fill this page")).to_be_visible()
    mount(page, FULL, failing=True)
    expect(page.get_by_text("Could not load your Google Search report", exact=False)).to_be_visible()

    page.set_viewport_size({"width": 360, "height": 780})
    page.emulate_media(color_scheme="dark")
    mount(page, FULL)
    width = page.evaluate("document.documentElement.scrollWidth")
    assert width <= 360, f"page scrolls sideways at 360px: {width}"
    assert not errors, errors
    browser.close()
print("search journey ok")
