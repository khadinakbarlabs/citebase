"""Offline browser journey: choose what a public page shows, see it first, stop it, and record an email as sent.

Run like project_work_journey.py. Set CITEBASE_SCREENSHOTS to a folder to keep pictures."""
import json
import os
import re
from pathlib import Path

import project_work_journey as dashboard
import storage
import work_actions
import work_outreach
from playwright.sync_api import expect
from public_ui_journey import fits_viewport

QUESTION = "What is the best shared inbox software for a small support team?"
PRIVATE = (QUESTION, "Missing sitemap", "Rewrote the pricing page", "shared inbox software", "What to do next")
WIDTHS = (1440, 768, 375)


class JourneyComplete(Exception):
    pass


def seed(call):
    rows = [{"snapshot": s, "prompt_id": "q1", "platform": "chatgpt", "repeat": n, "recommended": n <= hits}
            for s, hits in (("baseline", 1), ("2026-12", 3)) for n in (1, 2, 3)]
    call("save_results", {"project": "desk", "runs": rows, "brand": {"name": "Mail Otter", "domain": "mailotter.example"},
                          "panel": [{"prompt_id": "q1", "prompt": QUESTION, "type": "consideration"}],
                          "experiments": [{"action": "Rewrote the pricing page for ali@reviews.example, 0171 5551234"}],
                          "ranks": [{"keyword": "shared inbox software", "engine": "google", "position": 4}],
                          "audit": {"site": "https://mailotter.example", "health_score": 70, "pages_checked": 5, "status": "ok",
                                    "problems": [{"check": "Missing sitemap", "detail": "none found", "level": "fail"}]}})


async def approved_email():
    """A site to contact with a verified address and an approved draft, already handed to the person's own mail."""
    import work_citation_outreach as citation
    be = await storage.get_backend()
    row = (await work_outreach.execute("desk", "prospect_save", {
        "email": "ali@reviews.example", "recipientType": "editor", "sourceUrl": "https://reviews.example/inbox",
        "readerFit": "Readers compare inbox tools", "asset": "Survey of 200 teams", "contactProvenance": "Byline"}))["prospect"]
    key = work_outreach.prospect_key(work_actions.prefix(be, "desk"), row["id"]) + ".citation"
    await (await be.private_store()).set(key, {"email": "ali@reviews.example"})
    draft = (await work_outreach.execute("desk", "draft_save", {
        "prospectId": row["id"], "expected_revision": 0, "subject": "Survey for your inbox guide",
        "body": "Your guide compares five inbox tools. We asked 200 teams how they choose one. Would the numbers help your readers? "
                "If this isn't relevant, tell me and I won't write again.\n\nSam\nMail Otter"}))["draft"]
    return row["id"], draft, citation


def walk(page, base, call, ops):
    seed(call)
    folder = os.environ.get("CITEBASE_SCREENSHOTS")
    store = dashboard.account.named(storage.STORE_NAME)
    pages = lambda: {k: v for k, v in store.records.items() if k.startswith("p.desk.report.")}

    def shot(name):
        if folder:
            page.wait_for_timeout(600)
            page.screenshot(path=str(Path(folder) / f"{name}-{page.viewport_size['width']}.png"))

    def each_width(name):
        for width in WIDTHS:
            page.set_viewport_size({"width": width, "height": 900})
            fits_viewport(page)
            shot(name)
        page.set_viewport_size({"width": 1440, "height": 900})

    broken = []
    page.on("pageerror", lambda err: broken.append(str(err)))
    page.set_viewport_size({"width": 1440, "height": 900})
    page.goto(base + "/app/#/p/desk/reports")
    links = page.get_by_role("region", name="Live links")
    expect(links).to_contain_text("No live links. Nothing in this project is public.")

    # The window: only AI results on, and the preview shows exactly that.
    page.get_by_role("button", name="Make a share link").click()
    window = page.get_by_role("dialog", name="Share a report")
    preview = window.get_by_role("region", name="Preview of the public page")
    expect(preview.get_by_role("heading", name="Mail Otter: AI visibility report")).to_be_visible()
    expect(window.get_by_role("switch", checked=True)).to_have_count(1)
    expect(window.get_by_role("switch", name=re.compile("^AI results"))).to_be_checked()
    expect(window.get_by_role("switch", name=re.compile("^Visits"))).to_be_disabled()
    for text in PRIVATE:
        assert not preview.get_by_text(text).filter(visible=True).count(), text
    assert preview.locator("h1").evaluate("e => getComputedStyle(e).marginBottom") == "4px", "the preview lost the page's own style"
    each_width("1-share-window")
    window.get_by_role("switch", name=re.compile("^Search positions")).click()
    expect(preview.get_by_role("heading", name="Search positions")).to_be_visible()
    window.get_by_role("switch", name=re.compile("^Changes")).click()
    expect(preview).to_contain_text("Rewrote the pricing page for (email address hidden), (phone number hidden)")
    window.get_by_role("switch", name=re.compile("^Changes")).click()
    window.get_by_role("switch", name=re.compile("^AI results")).click()
    window.get_by_role("switch", name=re.compile("^Search positions")).click()
    expect(preview).to_contain_text("Nothing is switched on")
    expect(window.get_by_role("button", name="Create public link")).to_be_disabled()
    window.get_by_role("switch", name=re.compile("^AI results")).click()
    window.get_by_role("switch", name=re.compile("^Site health")).click()
    assert pages() == {}, "nothing is public before the button"
    # While the page is being made nothing can be switched or pressed again.
    page.evaluate('''() => { const real = window.CB.tool; window.__made = 0;
      window.CB.tool = async (name, args) => { if (name === 'make_report') window.__made++; await new Promise(r => { window.__go = r; }); return real(name, args); }; }''')
    window.get_by_role("button", name="Create public link").click()
    expect(window.get_by_role("button", name="Creating…")).to_be_disabled()
    expect(window.get_by_role("switch", name=re.compile("^Questions"))).to_be_disabled()
    page.evaluate("window.__go()")
    expect(window).to_contain_text("Your public link is ready.")
    assert page.evaluate("window.__made") == 1
    expect(window.get_by_role("button", name="Update the page")).to_be_enabled()
    expect(window.get_by_role("switch", name=re.compile("^Questions"))).to_be_enabled()
    expect(window.get_by_role("switch", name=re.compile("^Visits"))).to_be_disabled()
    expect(window.get_by_role("button", name="Copy", exact=True)).to_be_focused()
    page.evaluate('''() => { const held = window.CB.tool; window.CB.tool = (name, args) => { const reply = held(name, args); setTimeout(() => window.__go(), 0); return reply; }; }''')
    each_width("2-link-ready")
    (first, html), = pages().items()
    assert "70/100" in html and "Missing sitemap" in html
    assert not [t for t in (QUESTION, "Rewrote the pricing page", "Search positions", "What to do next", "desk") if t in html], "a private part is public"
    # The public page itself, opened as a visitor would: same words as the preview.
    visitor = page.context.browser.new_page(viewport={"width": 375, "height": 800})
    visitor.set_content(html)
    assert visitor.locator("main").inner_text().split() == preview.locator("main").inner_text().split()
    assert visitor.evaluate("document.documentElement.scrollWidth <= innerWidth")
    if folder:
        visitor.screenshot(path=str(Path(folder) / "3-public-page-375.png"), full_page=True)
    visitor.close()

    # Fewer parts, same link.
    window.get_by_role("switch", name=re.compile("^Site health")).click()
    window.get_by_role("button", name="Update the page").click()
    expect(window).to_contain_text("The page is updated. The link stays the same.")
    assert list(pages()) == [first] and "70/100" not in pages()[first]
    window.get_by_role("button", name="Close", exact=True).first.click()
    page.get_by_role("button", name="Make a report", exact=True).click()
    prospect = page.get_by_role("dialog", name="Report for a prospect")
    seen = prospect.get_by_role("region", name="Preview of the public page")
    expect(seen.get_by_role("heading", name="How AI sees Mail Otter")).to_be_visible()
    words = seen.locator("main").inner_text().split()
    each_width("3-prospect-window")
    others = lambda: {k: v for row in dashboard.account.stores.values() for k, v in row.records.items() if k.startswith("prospect-")}
    assert others() == {}, "nothing is public before the button"
    prospect.get_by_role("button", name="Create public link").click()
    expect(prospect).to_contain_text("Your public link is ready.")
    (html,), visitor = others().values(), page.context.browser.new_page()
    visitor.set_content(html)
    assert visitor.locator("main").inner_text().split() == words, "the public page is not what the window showed"
    visitor.close()
    prospect.get_by_role("button", name="Close", exact=True).first.click()
    expect(links.locator(".share-link")).to_have_count(2)
    expect(links).to_contain_text("Shows: AI results")
    links.scroll_into_view_if_needed()
    each_width("4-live-links")

    # Keep sharing keeps it; Stop sharing removes it; a new link has a new address.
    stop = lambda name: links.get_by_role("button", name="Stop sharing: " + name, exact=True).click()
    ask = page.get_by_role("dialog", name="Stop sharing")
    stop("Report")
    each_width("5-stop")
    ask.get_by_role("button", name="Keep sharing").click()
    assert list(pages()) == [first]
    stop("Report")
    ask.get_by_role("button", name="Stop sharing").click()
    expect(links.locator(".share-link")).to_have_count(1)
    assert pages() == {}
    stop("Prospect report")
    ask.get_by_role("button", name="Stop sharing").click()
    expect(links).to_contain_text("No live links")
    # An older link says it shows everything, and updating it starts from the private choice.
    store.records["p.desk.report.html"] = "<html>older page</html>"
    page.reload()
    expect(links).to_contain_text("Everything, because it was made before you could choose")
    links.get_by_role("button", name="Change what the report shows").click()
    expect(window).to_contain_text("This link is live and shows everything")
    expect(window.get_by_role("switch", checked=True)).to_have_count(1)
    each_width("6-older-link")
    window.get_by_role("button", name="Stop sharing").click()
    ask.get_by_role("button", name="Stop sharing").click()
    expect(window.get_by_role("button", name="Create public link")).to_be_enabled()
    assert pages() == {}
    # The page is made but the answer gets lost: the window and the list still say it is public.
    page.evaluate('''() => { const real = window.CB.tool; window.CB.tool = async (name, args) => { await real(name, args); window.CB.tool = real; throw new Error('The connection was lost.'); }; }''')
    window.get_by_role("button", name="Create public link").click()
    expect(window).to_contain_text("The connection was lost.")
    expect(window.get_by_role("button", name="Update the page")).to_be_enabled()
    expect(links.locator(".share-link")).to_have_count(1)
    assert len(pages()) == 1
    window.get_by_role("button", name="Stop sharing").click()
    ask.get_by_role("button", name="Stop sharing").click()
    expect(window.get_by_role("button", name="Create public link")).to_be_enabled()
    window.get_by_role("button", name="Close", exact=True).first.click()

    # Everything (JSON) holds the outreach sites and drafts too.
    pid, draft, citation = dashboard.in_engine(approved_email())
    with page.expect_download() as got:
        page.get_by_role("button", name="Everything (JSON)").click()
    file = json.loads(Path(got.value.path()).read_text())
    assert file["sites_to_contact"][0]["draft"]["subject"] == draft["subject"] and file["project"] == "desk"
    assert file["saved_records"]["panel"][0]["prompt"] == QUESTION

    # Approving says it is the last yes. An email handed to Gmail is marked Sent when the person says so.
    page.goto(base + "/app/#/p/desk/outreach")
    page.get_by_role("button", name="Read and approve").click()
    panel = page.get_by_role("dialog", name=re.compile("^Email to"))
    expect(panel).to_contain_text("this is your last yes")
    each_width("7-approve")
    panel.get_by_role("button", name="Approve this exact draft").click()
    expect(panel).to_contain_text("Approved for this version")
    page.keyboard.press("Escape")
    dashboard.in_engine(citation.execute("desk", "outreach_claim", {
        "prospectId": pid, "confirm": True, **{k: draft[k] for k in ("version", "to", "subject", "body")}}))
    page.evaluate("""([project, id]) => window.CB.work(project, 'prospects_list', {}).then(r =>
      window.CB.citationOutreach.review(project, r.prospects.find(p => p.id === id), () => { window.__refreshed = true; }))""", ["desk", pid])
    review = page.locator("dialog.dlg")
    expect(review).to_contain_text("We don’t know if this email went out.")
    each_width("8-did-it-go-out")
    review.get_by_role("button", name="Yes, it was sent").click()
    expect(review).to_contain_text("Marked as sent. Follow up on")
    assert page.evaluate("window.__refreshed")
    page.reload()
    expect(page.get_by_role("button", name="Sent: 1. Show only these.")).to_be_visible()
    page.goto(base + "/app/#/p/desk/settings/setup")
    card = page.get_by_role("region", name="About this website")
    expect(card).to_contain_text("Mail Otter")
    expect(card).not_to_contain_text("null")
    assert not broken, broken
    raise JourneyComplete


if __name__ == "__main__":
    dashboard.check_portfolio = walk
    for name in ("check_public_journey", "check_signin", "check_demo_setup", "check_demo_queue", "check_full_view", "check_share_report"):
        setattr(dashboard, name, lambda *a, **k: None)  # covered by project_work_journey.py
    dashboard.check_account_billing = lambda *a, **k: None
    try:
        dashboard.main()
    except JourneyComplete:
        print("PASS a public page shows only the chosen parts, matches its preview, can be stopped, and a sent email is recorded")
