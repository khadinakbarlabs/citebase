"""Offline browser journey: Home says what it could not read, a big fall comes first, content drafts open, and one
double-click never changes a Webflow page.

Run like project_work_journey.py. Set CITEBASE_SCREENSHOTS to a folder to keep pictures."""
import os
import re
from pathlib import Path

import project_work_journey as dashboard
import storage
import work_actions
import work_outreach
from playwright.sync_api import expect
from public_ui_journey import fits_viewport

WIDTHS = (1440, 375)
QUESTIONS = [f"Which shared inbox is best for team {n}?" for n in range(1, 21)]
PAGE = "https://mailotter.example/pricing"
QUEUE_READS = {"outreach_queue", "prospects_list", "actions_list", "research_get", "project_focus", "alerts_list"}


class JourneyComplete(Exception):
    pass


def seed(call, slug):
    """A project with every setup step done and two equal checks, so nothing but the test decides what Home says."""
    rows = [{"snapshot": s, "prompt_id": f"q{i}", "platform": "chatgpt", "recommended": i <= 10}
            for s in ("baseline", "2026-12") for i in range(1, 21)]
    call("save_results", {"project": slug, "runs": rows,
                          "brand": {"name": "Mail Otter", "domain": "mailotter.example", "site": "https://mailotter.example", "competitors": ["Deskly"]},
                          "panel": [{"prompt_id": f"q{i}", "prompt": q, "type": "consideration"} for i, q in enumerate(QUESTIONS, 1)],
                          "audit": {"site": "https://mailotter.example", "health_score": 97, "pages_checked": 20, "status": "ok"}})


async def waiting_email(slug):
    row = (await work_outreach.execute(slug, "prospect_save", {
        "email": "ali@reviews.example", "recipientType": "editor", "sourceUrl": "https://reviews.example/inbox",
        "readerFit": "Readers compare inbox tools", "asset": "Survey of 200 teams", "contactProvenance": "Byline"}))["prospect"]
    await work_outreach.execute(slug, "draft_save", {
        "prospectId": row["id"], "expected_revision": 0, "subject": "Survey for your inbox guide",
        "body": "Your guide compares five inbox tools. We asked 200 teams how they choose one. Would the numbers help your readers? "
                "If this isn't relevant, tell me and I won't write again.\n\nSam\nMail Otter"})


def fell(result):
    """The same project after a very bad week, as get_history would describe it."""
    before, now = result["snapshots"][-2:]
    before.update(recommendation_share=1.0, saved_on="2026-12-01")
    now.update(recommendation_share=0.06, saved_on="2026-12-22")
    before["by_engine"]["chatgpt"]["recommendation_share"], now["by_engine"]["chatgpt"]["recommendation_share"] = 1.0, 0.06
    now["since_last"] = {**now["since_last"], "before": 1.0, "now": 0.06, "clear": True}  # the service's own comparison of the two checks
    result["audits"] = [{"date": "2026-12-01", "health_score": 97, "pages_checked": 20}, {"date": "2026-12-22", "health_score": 8, "pages_checked": 20}]
    result["ranks"] = {"saved_on": "2026-12-22", "positions": [
        {"keyword": f"inbox tool {i}", "engine": "google", "before": i, "now": 40 + i, "checked_before": True, "moved_up_by": -40} for i in range(1, 6)]}


def slipped(result):
    """The same project after a small step back: one search left Google page one."""
    result["ranks"] = {"saved_on": "2026-12-22", "positions": [
        {"keyword": f"inbox tool {i}", "engine": "google", "before": i, "now": 14 if i == 5 else i, "checked_before": True, "moved_up_by": i - 14 if i == 5 else 0} for i in range(1, 6)]}


# Search Console is connected in every project here: a report with steady clicks, or one with a tenth of the clicks before.
STEADY, FELL = {"clicks": 4055, "impressions": 88000, "ctr": 0.05, "position": 5}, {"clicks": 412, "impressions": 20000, "ctr": 0.02, "position": 14}
GSC = {"service": "gsc", "provenance": "google_sync", "property": "sc-domain:mailotter.example", "website": "https://mailotter.example",
       "start_date": "2026-11-23", "end_date": "2026-12-20", "observed_at": "2026-12-22", "rows": [{"term": "shared inbox", "clicks": 90, "impressions": 4000, "position": 9}],
       "daily": [],
       "previous": {"start_date": "2026-10-26", "end_date": "2026-11-22", "totals": {"clicks": 4120, "impressions": 90000, "ctr": 0.05, "position": 5},
                    "daily": [], "rows": [], "pages": []}}


class Service:
    """The real local service with some reads turned off or changed on the way back."""

    def __init__(self, page, url):
        self.down, self.falling, self.slipping, self.reads = set(), False, False, []
        self.idle = False  # the engine has no job to offer
        self.unread = set()  # projects whose waiting work the engine could not read
        page.route(url, self.answer)

    def answer(self, route):
        asked = route.request.post_data_json or {}
        args = asked.get("arguments") or {}
        name = args.get("operation") if asked.get("tool") == "project_work" else asked.get("tool")
        self.reads.append(name)
        if name in self.down:
            route.fulfill(status=502, content_type="text/html", body="<h1>502 Bad Gateway</h1>")
        elif name == "project_focus" and self.idle:
            answer = route.fetch()
            body = answer.json()
            body["result"]["result"]["items"] = []
            route.fulfill(response=answer, json=body)
        elif name == "waiting_counts" and self.unread:
            answer = route.fetch()
            body = answer.json()
            found = body["result"]["result"]
            found["projects"] = [row for row in found["projects"] if row["project"] not in self.unread]
            route.fulfill(response=answer, json=body)
        elif name == "research_get" or ((self.falling or self.slipping) and name == "get_history" and args.get("project")):
            answer = route.fetch()
            body = answer.json()
            if name == "get_history":
                (fell if self.falling else slipped)(body["result"])
            else:
                body["result"]["result"]["first_party"]["gsc"] = {**GSC, "totals": FELL if self.falling else STEADY}
            route.fulfill(response=answer, json=body)
        else:
            route.fallback()


def walk(page, base, call, ops):
    folder = os.environ.get("CITEBASE_SCREENSHOTS")
    broken = []
    page.on("pageerror", lambda err: broken.append(str(err)))

    def shot(name, full=False):
        fits_viewport(page)
        if folder:
            page.wait_for_timeout(1300)  # entrance animations end before the picture
            page.screenshot(path=str(Path(folder) / f"{name}-{page.viewport_size['width']}.png"), full_page=full)

    for slug in ("desk", "calm"):
        seed(call, slug)
    dashboard.saved_project(call, "fresh", "Fresh Start")
    dashboard.in_engine(waiting_email("desk"))
    service = Service(page, base + "/run")
    # A big fall has a card of its own, drawn like the list of what waits: the two are told apart here.
    queue = page.locator(".home-queue:not(.home-falls)")
    falls = page.locator(".home-falls")

    def home(slug):
        page.goto(base + "/app/#/")
        page.reload()
        page.goto(base + f"/app/#/p/{slug}/home")
        expect(queue).to_have_attribute("aria-busy", "false", timeout=15000)

    for width in WIDTHS:
        page.set_viewport_size({"width": width, "height": 900})
        check_unread(page, service, home, queue, shot)
        check_slip(page, service, home, queue, falls, shot)
        check_falls(page, service, home, queue, falls, shot)
        print(f"PASS at {width}px: a failed read is said with Try again, a big fall comes first, and All done only when both are clear")
        check_drafts(page, base, call, shot, width)
        check_webflow(page, base, call, shot, width)
        print(f"PASS at {width}px: content drafts open and save; a double-click in Webflow changes nothing, mouse and keyboard can confirm")
    check_inbox(page, base, service, shot)
    for width in WIDTHS:
        page.set_viewport_size({"width": width, "height": 900})
        check_damaged(page, base, call, shot, width)
        print(f"PASS at {width}px: a damaged record hides only itself and is named; a project nobody can open can still be deleted")
    assert not broken, broken
    page.goto("about:blank")  # nothing is still loading when the browser closes
    raise JourneyComplete


async def damage():
    """What a cut-off save or a hand edit in Apify can leave behind."""
    be = await storage.get_backend()
    private, own = await be.private_store(), work_actions.prefix(be, "calm")
    await be.set("p.broken.meta", "not a project")
    await be.set("p.calm.runs.baseline", "not a list of answers")
    await private.set(f"{own}.content.cd-{'a' * 32}.v.000000000001.{'b' * 32}", {"title": "Cut off"})
    key = next(k for k in await private.keys(own + ".action.") if ".v." in k)
    await private.set(key, {**await private.get(key), "title": "", "due_date": "next week"})


def check_damaged(page, base, call, shot, width):
    call("project_work", {"project": "calm", "operation": "action_save", "data": {"title": "Ask for a review", "request_id": "review"}})
    dashboard.saved_project(call, "broken", "Broken Crate")
    dashboard.in_engine(damage())
    page.evaluate("() => window.CitebasePrefs.set({...window.CitebasePrefs.get(), view: 'simple'})")
    page.goto(base + "/app/#/")
    page.reload()
    note = page.locator(".livebox").filter(has_text="cannot be opened")
    expect(note).to_contain_text("“broken” cannot be opened", timeout=15000)
    expect(page.locator(".portfolio-directory")).to_contain_text("Fresh Start")
    expect(page.locator(".portfolio-directory")).not_to_contain_text("broken")
    shot("g1-broken-project")
    note.get_by_role("button", name="Delete project").click()
    page.get_by_role("dialog").get_by_role("textbox").fill("broken")
    page.get_by_role("dialog").get_by_role("button", name="Delete project").click()
    expect(note).to_have_count(0, timeout=15000)
    assert not [k for k in dashboard.in_engine(listed("p.broken.")) if k], "the damaged project left records behind"

    page.goto(base + "/app/#/p/calm/todo")
    drafts = page.get_by_role("region", name="Content drafts", exact=True)
    expect(drafts).to_contain_text("One draft could not be read.", timeout=15000)
    expect(page.locator(".livebox").filter(has_text="Some saved results cannot be read")).to_contain_text("AI check baseline")
    shot("g2-damaged-records", True)


async def listed(prefix):
    return await (await storage.get_backend()).keys(prefix)


def check_inbox(page, base, service, shot):
    """The Full view's inbox over all projects: a project whose queue could not be read is named, not counted as empty."""
    service.unread = {"desk"}
    page.evaluate("() => window.CitebasePrefs.set({...window.CitebasePrefs.get(), view: 'full'})")
    page.goto(base + "/app/#/inbox")
    page.reload()
    failed = page.locator(".fv-failed")
    expect(failed).to_contain_text(re.compile("Could not read .*Mail Otter"), timeout=15000)
    expect(page.get_by_text("All caught up")).to_have_count(0)
    shot("e1-inbox")
    service.unread = set()
    failed.get_by_role("button", name="Try again").click()
    expect(failed).to_have_count(0, timeout=15000)
    # No answer at all: said once, and never as an empty inbox.
    service.down = {"waiting_counts"}
    page.reload()
    expect(page.locator("main").get_by_role("alert").first).to_contain_text("Could not", timeout=15000)
    expect(page.get_by_text("All caught up")).to_have_count(0)
    service.down = set()
    page.evaluate("() => window.CitebasePrefs.reset()")


def check_unread(page, service, home, queue, shot):
    home("desk")
    expect(queue.get_by_role("heading", level=2)).to_have_text(re.compile("Waiting for you"))
    expect(queue.get_by_role("heading", name=re.compile(r"^Waiting for you \(\d+\)$"))).to_be_visible()  # the count is said in words too
    expect(queue).to_contain_text("Email to reviews.example")
    expect(queue.get_by_role("alert")).to_have_count(0)

    # The audit's case: every read of the saved work fails.
    service.down = set(QUEUE_READS)
    home("desk")
    expect(queue.get_by_role("heading", level=2)).to_have_text("Could not check everything")
    expect(queue.get_by_role("alert")).to_contain_text("Couldn’t load your saved work. Something may be waiting for you.")
    expect(page.get_by_text("All done")).to_have_count(0)
    shot("e1-all-unread")
    # Still down: the same sentence again, and the button is back.
    queue.get_by_role("button", name="Try again").click()
    expect(queue.get_by_role("button", name="Try again")).to_be_enabled(timeout=15000)
    expect(page.get_by_text("All done")).to_have_count(0)
    # Back up: the button reads again, by keyboard, and the email shows.
    service.down = set()
    queue.get_by_role("button", name="Try again").focus()
    page.keyboard.press("Enter")
    expect(queue).to_contain_text("Email to reviews.example", timeout=15000)
    expect(queue.get_by_role("alert")).to_have_count(0)
    assert queue.evaluate("el => el === document.activeElement"), "the keyboard stays in the card"

    # Half down: what was read shows, and the gap is named.
    service.down = {"actions_list", "alerts_list"}
    home("desk")
    expect(queue).to_contain_text("Email to reviews.example")
    expect(queue.get_by_role("alert")).to_contain_text("Couldn’t load your to-dos and alerts. Something may be waiting for you.")
    shot("e1-half-unread")

    # Nothing waiting in what was read, one next-step source down: it is not "All done".
    service.idle = True
    service.down = {"alerts_list"}
    home("calm")
    expect(queue.get_by_role("alert")).to_contain_text("Couldn’t load your alerts.")
    expect(page.get_by_text("All done")).to_have_count(0)
    service.down = set()
    queue.get_by_role("button", name="Try again").click()
    expect(queue.get_by_role("heading", level=2)).to_have_text("All done", timeout=15000)
    expect(page.get_by_text("No alerts.", exact=True)).to_be_visible()
    shot("e1-all-done")
    # A schedule is the one offer that may stand beside "All done". Any other job, and the page says only what is true.
    expect(suggested(page).first).to_have_text("Keep a regular check schedule")
    service.idle = False
    home("calm")
    expect(suggested(page).first).to_contain_text("Which shared inbox is best")
    nothing_waits(queue, "Nothing is waiting for your yes.")
    expect(page.get_by_text("All done")).to_have_count(0)
    # A new project reads fine: its one step is setup, and nothing else is said about waiting work.
    home("fresh")
    setup_step(page, queue)
    expect(queue).to_have_text(re.compile(r"^\s*Finish setup\s*Next: Pick the questions buyers ask AI\s*Continue\s*$"))
    one_strong_button(page, queue)
    service.down = set(QUEUE_READS)
    home("fresh")
    setup_step(page, queue)
    expect(queue.get_by_role("alert")).to_contain_text("Couldn’t load your saved work.")
    one_strong_button(page, queue)
    shot("e1-setup-unread")
    service.down = set()


def suggested(page):
    """The jobs under "Suggested next", in order. When nothing fell, the first one is the next step."""
    return page.get_by_role("region", name="Suggested next").get_by_role("heading", level=3)


def setup_step(page, queue):
    """A new project: the card names the one setup step, and the same step is the only job offered."""
    expect(queue.get_by_role("heading", level=2)).to_have_text("Finish setup")
    expect(queue).to_contain_text("Next: Pick the questions buyers ask AI")
    expect(suggested(page)).to_have_text(["Pick the questions buyers ask AI"])


def nothing_waits(queue, said):
    """Under its heading the card holds this one sentence: no button, no alert and nothing else."""
    expect(queue.get_by_role("heading", level=2)).to_have_text("Waiting for you")
    expect(queue.locator("p")).to_have_text([said])
    expect(queue.locator("a, button, [role=alert]")).to_have_count(0)


def one_strong_button(page, step):
    """The page has one strong button, and it is the one of the next step."""
    strong = page.locator("main :is(a, button)").evaluate_all("""(all, step) => {
        const colour = getComputedStyle(step.querySelector('.btn:not(.ghost)')).backgroundColor;
        return all.filter(e => e.checkVisibility() && getComputedStyle(e).backgroundColor === colour).map(e => [e.innerText.trim(), step.contains(e)]); }""",
                                                                    step.element_handle())
    assert len(strong) == 1 and strong[0][1], strong


def check_slip(page, service, home, queue, falls, shot):
    """One search left page one: no alarm, but also no "All done" and no "No alerts." under it."""
    service.slipping = True
    home("calm")
    nothing_waits(queue, "Nothing is waiting for your yes. 1 search dropped off Google page one.")
    expect(falls).to_have_count(0)
    expect(page.get_by_text(re.compile(" fell from "))).to_have_count(0)
    expect(page.get_by_text("All done")).to_have_count(0)
    expect(page.get_by_text("No other alerts.", exact=True)).to_be_visible()
    expect(page.get_by_text("No alerts.", exact=True)).to_have_count(0)
    shot("c6-slip")
    service.slipping = False


def check_falls(page, service, home, queue, falls, shot):
    """Four big falls: the biggest is the one next step, the others come right after it in the same card."""
    rows = falls.locator("[data-fall]")

    def fallen():
        expect(falls.get_by_role("heading", level=2)).to_have_text("4 big falls")
        expect(rows.locator(".hq-title")).to_have_text(["AI recommendations fell from 100% to 6%", "Google clicks fell from 4,120 to 412",
                                                        "Site health fell from 97 to 8", "Searches on Google page one fell from 5 to 0"])

    service.falling = True
    home("calm")
    fallen()
    # The step stands above everything that waits, above the other falls and above the numbers.
    assert rows.first.bounding_box()["y"] < rows.nth(1).bounding_box()["y"] < queue.bounding_box()["y"]
    assert falls.bounding_box()["y"] < page.locator(".home-score").first.bounding_box()["y"]  # on a phone the numbers have no box of their own
    expect(page.get_by_text("All done")).to_have_count(0)
    expect(queue).to_contain_text("Nothing is waiting for your yes.")
    expect(page.get_by_text("No alerts.", exact=True)).to_have_count(0)
    expect(page.get_by_text("No other alerts.", exact=True)).to_be_visible()
    one_strong_button(page, rows.first)
    shot("c6-falls")
    shot("c6-falls-page", full=True)
    # A waiting email comes after the fall, and its button is quiet.
    home("desk")
    fallen()
    expect(queue).to_contain_text("Email to reviews.example")
    one_strong_button(page, rows.first)
    shot("c6-falls-and-email")
    # A failed read next to a fall: both are said.
    service.down = {"outreach_queue"}
    home("calm")
    fallen()
    expect(queue.get_by_role("alert")).to_contain_text("Couldn’t load your outreach emails.")
    one_strong_button(page, rows.first)
    shot("c6-falls-unread")
    service.down = set()
    for n, address in enumerate(("answers", "google", "site", "google/traffic")):
        home("calm")
        rows.nth(n).get_by_role("link").click()
        expect(page).to_have_url(re.compile(rf"#/p/calm/{address}$"))
    service.falling = False


def check_drafts(page, base, call, shot, width):
    page.goto(base + "/app/#/p/calm/home/todo")
    page.get_by_role("button", name="New content draft").click()
    window = page.get_by_role("dialog", name="New content draft")
    expect(window).to_be_visible()
    title = f"Shared inbox guide {width}"
    window.get_by_label("Title", exact=True).last.fill(title)
    window.get_by_label("Draft text", exact=True).last.fill("Start with the team size.")
    shot("r2-new-draft")
    window.get_by_role("button", name="Save draft").click()
    expect(window).to_have_count(0)
    row = page.locator("article.todo-item", has=page.get_by_role("heading", name=title))
    expect(row).to_be_visible()
    row.get_by_role("button", name="Edit", exact=True).click()
    window = page.get_by_role("dialog", name="Edit content draft")
    expect(window.get_by_label("Draft text", exact=True).last).to_have_value("Start with the team size.")
    shot("r2-edit-draft")
    window.get_by_label("Draft text", exact=True).last.fill("Start with the team size, then the price.")
    window.get_by_role("button", name="Save draft").click()
    expect(window).to_have_count(0)
    saved = call("project_work", {"project": "calm", "operation": "content_drafts_list", "data": {}})["result"]["drafts"]
    assert next(d for d in saved if d["title"] == title)["body"].endswith("then the price."), saved


def check_webflow(page, base, call, shot, width):
    sent = []
    fix = {"id": "f1", "title": "New pricing title", "page_url": PAGE, "after_title": "Shared inbox pricing for small teams",
           "after_description": "See what each plan holds.", "page_found": True, "approval_revision": 2}
    look = {"action_id": "f1", "page_url": PAGE, "live": True, "notes": [], "already": False, "changed": "", "seen": "one", "fields": [
        {"key": "search_title", "label": "Search title", "now": "Pricing", "new": fix["after_title"], "same": False},
        {"key": "search_description", "label": "Search description", "now": "", "new": fix["after_description"], "same": False}]}
    article = {"id": "a1", "title": "How to choose a shared inbox", "slug": "choose-shared-inbox", "version": 1, "approved": False, "sent": None}
    fixes, article_state = [fix], dict(article)

    def webflow(route):
        asked = route.request.post_data_json
        action = asked["action"]
        if action not in {"status", "fixes", "articles", "fix_look"}:
            sent.append((action, asked.get("confirm")))
        if action == "send_fix":
            fixes.clear()
        if action == "article_approve":
            article_state["approved"] = True
        if action == "article_send":
            article_state["sent"] = {"status": "draft_in_webflow"}
        route.fulfill(json={"status": {"configured": True, "connected": True, "site": "Mail Otter", "collection": "Blog", "log": []},
                            "fixes": {"fixes": fixes, "sent": []}, "fix_look": look, "articles": {"articles": [article_state]},
                            "send_fix": {"next": "Saved in Webflow. Publish your site in Webflow to make it live."},
                            "article_approve": {}, "article_send": {"next": "Saved as a draft in Webflow. It is not live."}}[action])

    page.route("**/api/webflow/", webflow)
    page.goto(base + "/app/#/")
    page.reload()
    page.goto(base + "/app/#/p/calm/settings/connections")
    page.evaluate("() => CB.late.load(['tools']).then(() => { CB.webflowUI.sendDialog('calm'); })")
    window = page.get_by_role("dialog", name="Send to Webflow")
    steps = [("Send to Webflow", "Change this page in Webflow?", "Send to Webflow", "send_fix", "Saved in Webflow."),
             ("Approve", "Approve this article?", "I read it, approve", "article_approve", "Approved."),
             ("Send as draft", "Send this article to Webflow?", "Send as draft", "article_send", "Saved as a draft in Webflow.")]
    for n, (button, title, confirm, action, said) in enumerate(steps):
        opener = window.locator(".wf-row").get_by_role("button", name=button, exact=True)
        ask = page.get_by_role("dialog", name=title)
        # One double-click: the question opens and stays unanswered.
        opener.dblclick()
        expect(ask).to_be_visible()
        assert sent == [], sent
        expect(ask.get_by_role("button", name="Cancel")).to_be_focused()
        # Even when the second click lands exactly on the confirm button.
        page.keyboard.press("Escape")
        expect(ask).to_have_count(0)
        # Both clicks in one step of the page, so the second one is early on the slowest computer too.
        opener.evaluate("""opener => {
            opener.click();
            const asked = [...document.querySelectorAll('dialog[open]')].at(-1);
            [...asked.querySelectorAll('button')].at(-1).click();
        }""")
        page.wait_for_timeout(100)
        assert sent == [], sent
        expect(ask).to_be_visible()
        shot(f"2-02-{action}")
        # After a moment it can be answered: by keyboard for two of them, by mouse for the other.
        page.wait_for_timeout(700)
        if n == 1:
            ask.get_by_role("button", name=confirm, exact=True).click()
        else:
            ask.get_by_role("button", name="Cancel").focus()
            page.keyboard.press("Tab")
            expect(ask.get_by_role("button", name=confirm, exact=True)).to_be_focused()
            page.keyboard.press("Enter")
        expect(ask).to_have_count(0)
        expect(window.locator(".wf-msg")).to_contain_text(said)
        expect(window.locator(".wf-msg")).to_be_focused()
        assert sent == [(action, True)], sent
        sent.clear()
    shot("2-02-after")
    # The same question on the to-do itself.
    call("project_work", {"project": "desk", "operation": "action_save", "data": {
        "title": f"Clearer pricing title {width}", "page_url": PAGE, "after_title": fix["after_title"], "status": "approved"}})
    page.goto(base + "/app/#/p/desk/home/todo")
    page.reload()
    row = page.locator("article.todo-item", has=page.get_by_role("heading", name=f"Clearer pricing title {width}"))
    row.get_by_role("button", name="Send to Webflow").dblclick()
    ask = page.get_by_role("dialog", name="Change this page in Webflow?")
    expect(ask).to_contain_text(fix["after_title"])
    page.wait_for_timeout(800)
    assert sent == [], sent
    ask.get_by_role("button", name="Send to Webflow").click()
    expect(ask).to_have_count(0)
    expect(page.locator(".toast2").last).to_contain_text("Saved in Webflow.")
    assert sent == [("send_fix", True)], sent
    page.unroute("**/api/webflow/", webflow)
    page.goto(base + "/app/#/")
    page.reload()


if __name__ == "__main__":
    dashboard.check_portfolio = walk
    for name in ("check_public_journey", "check_signin", "check_demo_setup", "check_demo_queue", "check_full_view", "check_share_report"):
        setattr(dashboard, name, lambda *a, **k: None)  # covered by project_work_journey.py
    dashboard.check_account_billing = lambda *a, **k: None
    try:
        dashboard.main()
    except JourneyComplete:
        print("PASS honest Home, content drafts and Webflow questions at 1440 and 375px")
