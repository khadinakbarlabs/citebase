"""When a new project does not go smoothly: lost replies, two tabs, quick clicks, a full browser, an older service, and
the AI reading when the service cannot do it, answers late or says no.

Saving goes to the real service code with an in-memory account. What a website says is answered here, so this journey
does not depend on how the site reader words things. All brands are made up. Run by project_work_journey.py, or alone."""

import os
import re

from playwright.sync_api import expect

from setup_journey import AI_BOX, audit_website, no_money, section, setup_window
from walk_browser import unanswered

UNKNOWN = "Set 'operation' to one of: brief_get, brief_save."


def business(name, **more):
    offers = [{"name": n, "type": "product", "detail": "", "price": "", "url": "", "source": "page"}
              for n in ("Loft ladder", "Loft hatch", "Loft light", "Loft boards")]
    return {"name": name, "name_source": "site", "summary": "Everything for a loft.", "kind": "shop", "offers": offers,
            "country": {"code": "gb", "name": "United Kingdom", "why": ""}, "language": {"code": "en", "name": "English", "why": ""},
            "rivals": [{"name": "Attic Ark", "url": "", "why": "Named on the site"}],
            "questions": [{"prompt": "What is the best loft ladder?", "type": "consideration", "topic": "loft ladders"},
                          {"prompt": "How do I choose a loft hatch?", "type": "awareness", "topic": "loft hatches"}], **more}


def report(address, facts, pages=12, status="ok"):
    out = {"site": address, "headline": "Read.", "status": status, "pages_checked": pages, "health_score": 74,
           "subscores": {"technical": 74}, "counts": {"fail": 0, "warn": 1, "pass": 9}, "passed": ["HTTPS"], "limits": "",
           "problems": [{"level": "warn", "area": "technical", "check": "XML sitemap", "detail": "No sitemap.", "example_urls": [],
                         "money": False, "how_to_fix": "Add a sitemap."}], "key_pages": [], "saved": None, "next": ""}
    return out if facts is None else {**out, "business": facts}


class Replies:
    """Answers the calls named in `rules` itself and lets every other one through to the service."""
    def __init__(self, page, base):
        self.rules, self.held = {}, []
        page.route(base + "/run", self.handle)

    def handle(self, route):
        body = route.request.post_data_json
        args = body.get("arguments") or {}
        rule = self.rules.get(args.get("operation") if body["tool"] == "project_work" else body["tool"])
        if rule:
            rule(route, args)
        else:
            route.fallback()

    def reads(self, facts, **more):
        self.rules["audit_site"] = lambda route, args: ok(route, report(args["url"], facts, 1 if args["max_pages"] == 1 else 12, **more))


def ok(route, result):
    route.fulfill(json={"ok": True, "result": result})


def refuse(route, _):
    route.fulfill(status=400, json={"ok": False, "error": UNKNOWN})


def lose(route, _):
    route.abort()


def new_project(page, base, address):
    page.goto(base + "/app/#/")
    page.get_by_role("button", name="Add a project", exact=True).click()
    return audit_website(page, address)


def questions_of(call, project):
    state = call("project_work", {"project": project, "operation": "onboarding_get", "data": {}})["result"]
    return [q["prompt"] for q in state["questions"]]


def check_lost_reply(page, base, call, replies):
    """The project arrives, its reply does not. What is typed after that still reaches it, added or not."""
    replies.reads(business("Loft and Ladder"))
    dialog = new_project(page, base, "loft-and-ladder.example")

    def arrives_unheard(route, _):
        route.fetch()
        replies.rules["get_history"] = lose
        route.abort()

    replies.rules["save_results"] = arrives_unheard
    dialog.get_by_role("button", name="Save only").click()
    expect(dialog.get_by_role("alert").filter(has_text="your project is not saved yet")).to_be_visible()
    for name in ("save_results", "get_history"):
        del replies.rules[name]
    asked, rivals = section(dialog, "Buying questions"), section(dialog, "Competitors")
    asked.get_by_role("checkbox", name="How do I choose a loft hatch?").uncheck()
    # Typed and left there: a question that is too short stops the save and is pointed to.
    asked.get_by_role("textbox", name="Add a question").fill("Loft?")
    rivals.get_by_role("textbox", name="Add a competitor").fill("Roomy Roofs")
    section(dialog, "Your business")
    dialog.get_by_role("button", name="Edit in one line").click()
    dialog.get_by_role("textbox", name="In one line").fill("Ladders and hatches for every loft.")
    dialog.get_by_role("button", name="Save only").click()
    expect(asked.get_by_role("textbox", name="Add a question")).to_be_focused()
    expect(asked.get_by_role("alert").filter(has_text="Write a full question")).to_be_visible()
    expect(rivals.get_by_role("checkbox", name=re.compile("Roomy Roofs"))).to_be_checked()
    asked.get_by_role("textbox", name="Add a question").fill("Who fits loft ladders near me?")
    dialog.get_by_role("button", name="Save only").click()
    expect(page).to_have_url(base + "/app/#/p/loft-and-ladder-example/home")
    assert questions_of(call, "loft-and-ladder-example") == ["What is the best loft ladder?", "Who fits loft ladders near me?"]
    facts = call("project_work", {"project": "loft-and-ladder-example", "operation": "business_get", "data": {}})["result"]["business"]
    assert facts["summary"] == "Ladders and hatches for every loft." and [r["name"] for r in facts["rivals"]] == ["Roomy Roofs"], facts


def check_quick_changes(page, base, call):
    """Two rows removed before the first save is back, then one while another tab adds something."""
    project = {"project": "loft-and-ladder-example"}

    def facts():
        return call("project_work", {**project, "operation": "business_get", "data": {}})["result"]

    def offers():
        return [o["name"] for o in facts()["business"]["offers"]]

    page.goto(base + "/app/#/p/loft-and-ladder-example/settings/setup")
    about = page.get_by_role("region", name="About this website")
    expect(about.get_by_role("button", name="Remove Loft ladder")).to_be_visible()
    page.evaluate("names => names.forEach(n => document.querySelector(`[aria-label=\"Remove ${n}\"]`).click())", ["Loft ladder", "Loft hatch"])
    expect(about.get_by_role("button", name="Remove Loft hatch")).to_have_count(0)
    expect(about.get_by_role("button", name="Remove Loft ladder")).to_have_count(0)
    page.wait_for_function("() => document.querySelector('.bz-said').textContent.includes('Loft hatch')")
    assert offers() == ["Loft light", "Loft boards"], offers()
    now = facts()
    call("project_work", {**project, "operation": "business_save", "data": {"expected_revision": now["revision"], "source": "person",
         "business": {"offers": [*now["business"]["offers"], {"name": "Made in another tab", "type": "service"}]}}})
    about.get_by_role("button", name="Remove Loft light").click()
    expect(about.get_by_role("button", name="Remove Made in another tab")).to_be_visible()
    assert offers() == ["Loft boards", "Made in another tab"], offers()
    about.get_by_role("button", name="Undo").click()
    expect(about.get_by_role("button", name="Remove Loft light")).to_be_visible()
    assert sorted(offers()) == ["Loft boards", "Loft light", "Made in another tab"], offers()


def check_open_after_cancel(page, base, replies):
    """Cancel goes back to the address. A saved website then opens, and stays open."""
    replies.rules["audit_site"] = lambda route, _: replies.held.append(route)
    page.goto(base + "/app/#/")
    page.get_by_role("button", name="Add a project", exact=True).click()
    dialog = setup_window(page)
    # Every read can be asked whether it is still wanted, so a cancelled one is not sent again after a refusal.
    page.evaluate("""() => { window.stillWanted = []; const tool = CB.tool;
        CB.tool = (name, args, wanted) => { if (name === 'audit_site') stillWanted.push(wanted); return tool(name, args, wanted); }; }""")
    dialog.get_by_label("Website address").fill("another-loft.example")
    dialog.get_by_role("button", name="Audit my website").click()
    expect(dialog.get_by_role("heading", name="Reading another-loft.example")).to_be_visible()
    no_money(dialog)
    page.wait_for_function("stillWanted.length === 2")
    assert page.evaluate("stillWanted.map(wanted => wanted())") == [True, True]
    dialog.get_by_role("button", name="Cancel").click()
    assert page.evaluate("stillWanted.map(wanted => wanted())") == [False, False]
    dialog.get_by_label("Website address").fill("loft-and-ladder.example")
    dialog.get_by_role("button", name="Audit my website").click()
    dialog.get_by_role("button", name="Open it").click()
    expect(page.get_by_role("heading", name="Loft and Ladder", exact=True)).to_be_visible()
    page.wait_for_timeout(600)  # A late step back in the history would show by now.
    expect(page).to_have_url(base + "/app/#/p/loft-and-ladder-example/home")
    page.go_back()
    expect(page).to_have_url(base + "/app/#/")
    for route in replies.held:
        route.abort()
    replies.held.clear()


def check_two_tabs(page, base, call, other, replies, second):
    """One setup open in two tabs, saved in both: one project, and the second tab says so."""
    for each in (replies, second):
        each.reads(business("Attic Corner"))
    first = new_project(page, base, "attic-corner.example")
    expect(first.get_by_role("heading", name="Attic Corner", exact=True)).to_be_visible()
    other.goto(base + "/app/#/")
    other.get_by_role("region", name="Unfinished setup").get_by_role("button", name="Continue").click()
    late = setup_window(other)
    section(late, "Competitors").get_by_role("checkbox", name=re.compile("Attic Ark")).check()
    first.get_by_role("button", name="Save only").click()
    expect(page).to_have_url(base + "/app/#/p/attic-corner-example/home")
    late.get_by_role("button", name="Save only").click()
    expect(late.get_by_role("alert").filter(has_text="This website was saved in another tab.")).to_be_visible()
    saved = [p["project"] for p in call("get_history", {})["projects"] if "attic-corner" in p["project"]]
    assert saved == ["attic-corner-example"], saved
    late.get_by_role("button", name="Open the project").click()
    expect(other).to_have_url(base + "/app/#/p/attic-corner-example/home")
    assert not other.evaluate("Object.keys(localStorage).filter(k => k.startsWith('cb.setup.'))")


def check_shorter_read(page, base, replies):
    """Reading a cut-short report again, with less luck: the fuller report stays."""
    replies.rules["audit_site"] = lambda route, args: ok(route, report(args["url"], business("Rafter Room"),
        1 if args["max_pages"] == 1 else 9, "ok" if args["max_pages"] == 1 else "partial"))
    dialog = new_project(page, base, "rafter-room.example")
    expect(dialog.locator(".su-stand")).to_contain_text("Citebase read 9 pages")
    replies.rules["audit_site"] = lambda route, args: ok(route, report(args["url"], business("Rafter Room"), 1)
        if args["max_pages"] == 1 else {**report(args["url"], None, 0, "unreadable"), "health_score": None})
    dialog.get_by_role("button", name="Read it again").click()
    # Inside the window: it covers the whole page, so a toast would be hidden behind it.
    expect(dialog.get_by_text("Fewer pages could be read this time, so your report stays as it was.")).to_be_visible()
    expect(dialog.locator(".su-stand")).to_contain_text("Citebase read 9 pages")


def check_full_browser(page):
    """A kept draft reloads without a question. One that could not be stored makes the browser ask first."""
    asked = []
    page.on("dialog", lambda d: (asked.append(d.type), d.accept()))
    dialog = setup_window(page)
    section(dialog, "Competitors").get_by_role("checkbox").first.check()
    page.wait_for_timeout(200)
    page.reload()
    page.get_by_role("region", name="Unfinished setup").get_by_role("button", name="Continue").click()
    expect(section(dialog, "Competitors").get_by_role("checkbox").first).to_be_checked()
    assert asked == [], asked
    page.evaluate("() => { Storage.prototype.setItem = () => { throw new Error('QuotaExceededError'); }; }")
    section(dialog, "Competitors").get_by_role("checkbox").first.uncheck()
    page.reload()
    assert asked == ["beforeunload"], asked
    page.get_by_role("region", name="Unfinished setup").get_by_role("button", name="Discard").click()


def check_forwarded_address(page, base, call, replies):
    """The typed address opens another website: the report says so, the project gets the new one and both count. Whoever
    wants to stay with the typed one can."""
    def audit(route, args):
        facts = business("Rung Supply", site="https://www.rung-supply.example/", other_names=["Rungs"])
        ok(route, {**report("https://www.rung-supply.example", facts, 1 if args["max_pages"] == 1 else 12),
                   "key_pages": ["https://www.rung-supply.example/"]})

    def brand(project):
        saved = call("get_history", {"project": project})["brand"]
        return saved["site"], saved["domain"], saved["aliases"]

    replies.rules["audit_site"] = audit
    dialog = new_project(page, base, "rungs-uk.example")
    expect(dialog.get_by_text("rungs-uk.example forwards to rung-supply.example, so your project uses rung-supply.example. Both count as yours.")).to_be_visible()
    expect(dialog.get_by_role("link", name="rung-supply.example", exact=True)).to_have_attribute("href", "https://www.rung-supply.example/")
    about = section(dialog, "Your business")
    expect(about).to_contain_text("Rungs, rungs-uk.example")
    dialog.get_by_role("button", name="Keep rungs-uk.example").click()
    expect(dialog.get_by_role("heading", name="Rung Supply", exact=True)).to_be_focused()
    expect(dialog.get_by_text("Your project stays with rungs-uk.example.")).to_be_visible()
    expect(dialog.get_by_role("button", name="Keep rungs-uk.example")).to_have_count(0)
    expect(about).not_to_contain_text("rungs-uk.example")
    dialog.get_by_role("button", name="Save only").click()
    expect(page).to_have_url(base + "/app/#/p/rungs-uk-example/home")
    assert brand("rungs-uk-example") == ("https://rungs-uk.example/", "rungs-uk.example", ["Rungs"]), brand("rungs-uk-example")

    dialog = new_project(page, base, "old-rungs.example")
    dialog.get_by_role("button", name="Save only").click()
    expect(page).to_have_url(base + "/app/#/p/rung-supply-example/home")
    assert brand("rung-supply-example") == ("https://www.rung-supply.example/", "rung-supply.example", ["Rungs", "old-rungs.example"]), brand("rung-supply-example")


def check_older_service(page, base, call, replies):
    """No business facts in the service: the plain form, saved with the project, and names that can still be changed."""
    replies.reads(None)
    for name in ("business_get", "business_save"):
        replies.rules[name] = refuse
    page.goto(base + "/app/#/")
    page.get_by_role("button", name="Add a project", exact=True).click()
    dialog = setup_window(page)
    dialog.get_by_label("Website address").fill("gable-goods.example")
    dialog.get_by_role("button", name="Audit my website").click()
    about = section(dialog, "Your business")
    expect(about).to_contain_text("Citebase checked your site but could not list what you sell. Fill in these three yourself.")
    expect(dialog.get_by_role("heading", name="What you sell")).to_have_count(0)
    about.get_by_label("Business name").fill("")
    dialog.get_by_role("button", name="Save only").click()
    expect(about.get_by_label("Business name")).to_be_focused()
    about.get_by_label("Business name").fill("Gable Goods")
    about.get_by_label("Country").select_option(label="Ireland")
    about.get_by_label("Language").select_option(label="English")
    dialog.get_by_role("button", name="Save only").click()
    expect(page).to_have_url(base + "/app/#/p/gable-goods-example/home")
    saved = call("get_history", {"project": "gable-goods-example"})
    assert (saved["brand"]["name"], saved["settings"]["country"], saved["settings"]["language"]) == ("Gable Goods", "ie", "en"), saved
    page.goto(base + "/app/#/p/gable-goods-example/settings/setup")
    block = page.get_by_role("region", name="About this website")
    expect(block).to_contain_text("Citebase cannot list what you sell for this project yet.")
    block.get_by_role("button", name="Edit name").click()
    block.get_by_role("textbox", name="Name", exact=True).fill("Gable Goods Dublin")
    block.get_by_role("textbox", name="Name", exact=True).press("Enter")
    expect(page.get_by_role("heading", name="Gable Goods Dublin", exact=True).first).to_be_visible()
    assert call("get_history", {"project": "gable-goods-example"})["brand"]["name"] == "Gable Goods Dublin"


AI_FAILED = "The AI reading did not work this time, so this report uses Citebase\u2019s own reading."


def can_ai(route, _):
    ok(route, {"total_usd": 0.045, "suggested_cap_usd": 0.06})


def address_screen(page, base):
    """A new project in a tab that has not asked about AI yet and has no unfinished setup."""
    page.goto(base + "/privacy.html")  # Leaving altogether: a setup window that closes still steps back in the history for a moment.
    page.evaluate("Object.keys(localStorage).filter(k => k.startsWith('cb.setup.')).forEach(k => localStorage.removeItem(k))")
    page.goto(base + "/app/#/")
    page.get_by_role("button", name="Add a project", exact=True).click()
    return setup_window(page), setup_window(page).get_by_role("button", name="Audit my website")


def check_ai_offer(page, base, replies):
    """One press always gives an audit: with AI when the line under the button says so and the service can, else without."""
    asked = []

    def audit(route, args):
        asked.append(args)
        ok(route, report(args["url"], business("Dormer Den"), 1 if args["max_pages"] == 1 else 12))

    def wanted_ai():
        full = [args.get("ai_reading") for args in asked if args["max_pages"] == 15]
        assert len(asked) == 2 and len(full) == 1, asked
        assert not [args for args in asked if args["max_pages"] == 1 and "ai_reading" in args], "The quick read never uses AI"
        asked.clear()
        return full[0]

    replies.rules.clear()
    replies.rules["audit_site"] = audit
    # A service from before the AI reading: the line about AI goes away and the audit works as it always did.
    dialog, go = address_screen(page, base)
    line, doing = dialog.locator(".su-ai"), dialog.get_by_text("Let AI read those pages")
    turn_off, turn_on = (line.get_by_role("button", name=name, exact=True) for name in ("Turn off AI reading", "Turn on AI reading"))
    expect(dialog.get_by_role("checkbox")).to_have_count(0)
    expect(line).to_be_hidden()
    audit_website(page, "dormer-den.example")
    assert wanted_ai() is None
    expect(dialog.get_by_text(AI_FAILED)).to_have_count(0)

    # The service has not said yet whether it can: the line and "Turn off" are there from the start, the press goes on
    # at once, and AI still reads along. A slow answer is never a no.
    replies.rules["quote_cost"] = lambda route, _: replies.held.append(route)
    dialog, go = address_screen(page, base)
    expect(line).to_have_text("Citebase uses AI to read what you sell. Turn off")
    expect(turn_off).to_be_visible()
    dialog.get_by_label("Website address").fill("dormer-den.example")
    go.click()
    expect(dialog.get_by_role("heading", name="Reading dormer-den.example")).to_be_visible()
    expect(dialog.get_by_role("heading", name="Dormer Den")).to_be_visible()
    no_money(dialog)
    assert [args["max_pages"] for args in asked] == [1], asked
    can_ai(replies.held.pop(), None)
    expect(dialog.get_by_role("heading", name="What you sell")).to_be_visible()
    assert wanted_ai() is True

    # Whoever cancels in that moment sends nothing more, also when the answer comes later.
    dialog, go = address_screen(page, base)
    dialog.get_by_label("Website address").fill("dormer-den.example")
    go.click()
    dialog.get_by_role("button", name="Cancel").click()
    expect(turn_off).to_be_visible()
    can_ai(replies.held.pop(), None)
    page.wait_for_timeout(300)
    expect(turn_off).to_be_visible()
    assert [args["max_pages"] for args in asked] == [1], asked
    asked.clear()

    # No answer at all: after four seconds the audit goes on without AI, and the report says so in one line. That line
    # stands only where AI was asked for: the slow answer did not turn AI off for this website.
    dialog, go = address_screen(page, base)
    audit_website(page, "dormer-den.example")
    assert wanted_ai() is None
    expect(dialog.get_by_text(AI_FAILED)).to_have_count(1)
    replies.held.pop().abort()

    # Turned off before the service answers is off: the line says so, nothing is waited for, AI is not asked for, and it
    # is still off after going back to the address and after a late yes.
    replies.rules["audit_site"] = lambda route, args: (asked.append(args), replies.held.append(route))
    dialog, go = address_screen(page, base)
    # Safari does not move focus to a button that is clicked with the mouse, so there the press is by keyboard.
    turn_off.press("Enter") if os.environ.get("CITEBASE_BROWSER_CHANNEL") == "webkit" else turn_off.click()
    expect(line).to_have_text("AI reading is off for this website. Turn on")
    expect(turn_on).to_be_focused()
    unanswered = replies.held.pop()
    dialog.get_by_label("Website address").fill("dormer-den.example")
    go.click()
    expect(dialog.get_by_role("heading", name="Reading dormer-den.example")).to_be_visible()
    expect(doing).to_have_count(0)
    dialog.get_by_role("button", name="Cancel").click()
    expect(turn_on).to_be_visible()
    assert wanted_ai() is None
    can_ai(unanswered, None)
    page.wait_for_timeout(300)
    expect(line).to_have_text("AI reading is off for this website. Turn on")
    for route in replies.held:
        route.abort()
    replies.held.clear()


def check_ai_failed(page, base, replies):
    """The AI reading does not work: one quiet line without a word about money. Reading again lets AI try once more, and
    a lost read is not sent again."""
    asked = []

    def audit(pages, status, ai, lost=False):
        def answer(route, args):
            asked.append(args)
            if lost and args["max_pages"] == 15:
                route.abort()
                return
            quick = args["max_pages"] == 1
            facts = business("Skylight Shed", ai=None if quick else ai)
            ok(route, report(args["url"], facts, 1 if quick else pages, "ok" if quick else status))
        replies.rules["audit_site"] = answer

    def with_ai():
        return [args for args in asked if args.get("ai_reading")]

    replies.rules["quote_cost"] = can_ai
    audit(9, "partial", {"used": False, "note": "Your Apify account has no credit left for the AI reading, so this report uses Citebase's own reading.", "cost_usd": 0.0021})
    address_screen(page, base)
    dialog = audit_website(page, "skylight-shed.example")
    refused = dialog.get_by_text("Apify did not start the AI reading, so this report uses Citebase\u2019s own reading. Open your Apify account to see why.")
    expect(refused).to_have_count(1)
    account = refused.get_by_role("link", name="Open Apify")
    expect(account).to_have_attribute("href", "https://console.apify.com/billing")
    expect(account).to_have_attribute("rel", "noopener noreferrer")
    no_money(dialog)
    assert len(with_ai()) == 1
    # The same line after a reload, from the kept draft.
    page.reload()
    page.get_by_role("region", name="Unfinished setup").get_by_role("button", name="Continue").click()
    expect(refused).to_have_count(1)
    audit(12, "ok", {"used": False, "note": "The AI service is busy right now, so this report uses Citebase's own reading.", "cost_usd": None})
    dialog.get_by_role("button", name="Read it again").click()
    expect(dialog.locator(".su-stand")).to_contain_text("Citebase read 12 pages")
    expect(dialog.get_by_text("The AI service is busy right now, so this report uses Citebase's own reading.")).to_have_count(1)
    expect(dialog.get_by_role("button", name="Read it again")).to_have_count(0)  # The report is complete: only its AI part failed.
    assert len(with_ai()) == 2, "One press, one AI reading"

    # The connection drops while AI is reading: nobody knows whether it ran, so the page does not send it again.
    asked.clear()
    audit(12, "ok", None, lost=True)
    address_screen(page, base)
    dialog = audit_website(page, "skylight-shed.example")
    expect(dialog.get_by_text("Only your home page could be read this time, so this report is short.")).to_be_visible()
    page.wait_for_timeout(600)
    assert len(with_ai()) == 1 and len(asked) == 2, asked
    # Reading more after a short look uses AI again, as the first press did.
    audit(12, "ok", {"used": True, "note": "", "cost_usd": 0.0021})
    dialog.get_by_role("button", name="Read it again").click()
    expect(dialog.locator(".su-stand")).to_contain_text("Citebase read 12 pages")
    assert len(with_ai()) == 2 and len(asked) == 4, asked


def check_ai_in_settings(page, base, replies):
    """Settings: a ticked box that did not work says so in one line, and one tick is one try."""
    asked = []

    def audit(route, args):
        asked.append(args.get("ai_reading"))
        ok(route, report(args["url"], business("Loft and Ladder", ai={"used": False, "note": "No credit left.", "cost_usd": None})))

    replies.rules["audit_site"] = audit
    page.goto(base + "/app/#/p/loft-and-ladder-example/settings/setup")
    about = page.get_by_role("region", name="About this website")
    box = about.get_by_role("checkbox", name=AI_BOX, exact=True)
    expect(box).not_to_be_checked()
    box.check()
    about.get_by_role("button", name="Read my website again").click()
    line = about.get_by_text("Apify did not start the AI reading, so this report uses Citebase\u2019s own reading. Open your Apify account to see why.")
    expect(line.get_by_role("link", name="Open Apify")).to_be_visible()
    expect(box).not_to_be_checked()
    about.get_by_role("button", name="Read my website again").click()
    expect(line).to_have_count(0)
    expect(about.get_by_role("button", name="Read my website again")).to_be_enabled()
    assert asked == [True, None], asked


def check_setup_trouble(open_page, base, call):
    """open_page() gives a signed-in page of its own: the replies lost here on purpose are nobody else's errors."""
    page = open_page()
    broken = []
    page.on("pageerror", lambda error: None if unanswered(error) else broken.append(str(error)))
    replies = Replies(page, base)
    check_lost_reply(page, base, call, replies)
    check_quick_changes(page, base, call)
    check_open_after_cancel(page, base, replies)
    other = page.context.new_page()
    check_two_tabs(page, base, call, other, replies, Replies(other, base))
    other.close()
    check_shorter_read(page, base, replies)
    check_full_browser(page)
    check_forwarded_address(page, base, call, replies)
    check_older_service(page, base, call, replies)
    check_ai_offer(page, base, replies)
    check_ai_failed(page, base, replies)
    check_ai_in_settings(page, base, replies)
    assert not broken, broken
    page.context.close()
    print("PASS a new project through lost replies, two tabs, quick clicks, a full browser, a shorter second read and an "
          "older service: one project, nothing typed is lost")
    print("PASS an address that forwards: the report says so, both count, and the typed one can stay")
    print("PASS one press always gives an audit: AI reads along when the line under the button says so and the service can, "
          "never twice, \"Turn off\" is kept, and one quiet line without a word about money when it did not work")


if __name__ == "__main__":
    from functools import partial

    import project_work_journey as dashboard

    class JourneyComplete(Exception):
        pass

    def alone(browser, base, errors):
        # The dashboard's journey opens its own page only after this point.
        dashboard.check_portfolio = lambda page, base, call, ops: run(browser, base, call)

    def run(browser, base, call):
        check_setup_trouble(partial(dashboard.browser_page, browser, base, [], signed_in=True), base, call)
        raise JourneyComplete

    dashboard.check_account_billing = alone
    for name in ("check_public_journey", "check_signin", "check_demo_setup", "check_demo_queue", "check_full_view", "check_share_report"):
        setattr(dashboard, name, lambda *a, **k: None)  # covered by project_work_journey.py
    try:
        dashboard.main()
    except JourneyComplete:
        pass
