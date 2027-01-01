"""Offline browser journey: a check saved under a wrong brand name is corrected in Settings and every page follows.

Run like project_work_journey.py. Set CITEBASE_SCREENSHOTS to a folder to keep pictures."""
import os
import re
from pathlib import Path

import project_work_journey as dashboard
from playwright.sync_api import expect
from public_ui_journey import fits_viewport

QUESTION = "What is the best shared inbox software for a small support team?"
ANSWER = ("For a small team, my top recommendation is **Mail Otter**. It is simple.\n\n**1. Mail Otter**\n\n(Best overall)\n\n"
          "**2. Deskly**\n\n(Best budget option)")


class JourneyComplete(Exception):
    pass


def seed(call):
    items = [{"platform": engine, "query": QUESTION, "brand_mentioned": False, "sentiment": "", "competitor_mentions": ["Deskly"],
              "cited_urls": ["https://reviews.example/inbox"], "ai_response_summary": text, "answer_truncated": False,
              "scraped_at": "2026-12-22T08:00:00Z"}
             for engine, text in (("chatgpt", ANSWER), ("perplexity", "Deskly and Mail Otter both have shared inboxes."))]
    call("import_ai_results", {"project": "desk", "snapshot": "baseline", "items": items, "save": True,
                               "panel": [{"prompt_id": "q1", "prompt": QUESTION, "type": "consideration", "topic": "shared inbox"}],
                               "brand": {"name": "MO Holdings", "domain": "mo-holdings.example", "competitors": ["Deskly"]}})
    call("save_results", {"project": "desk", "audit": {"site": "https://mo-holdings.example", "health_score": 100, "pages_checked": 1,
                                                       "status": "ok"}})


def walk(page, base, call, ops):
    seed(call)
    folder = os.environ.get("CITEBASE_SCREENSHOTS")

    def shot(name):
        if folder:
            page.wait_for_timeout(1500)  # entrance animations and count-ups end before the picture
            page.screenshot(path=str(Path(folder) / f"{name}-{page.viewport_size['width']}.png"))

    def brand_card():
        page.goto(base + "/app/#/p/desk/settings/setup")
        return page.get_by_role("region", name="About this website")

    page.set_viewport_size({"width": 1440, "height": 900})
    page.goto(base + "/app/#/p/desk/home")
    expect(page.locator("main")).to_contain_text("looked for \u201cMO Holdings\u201d")
    # The site score card says it next to the number: "First check · from 1 page".
    pages = page.get_by_role("region", name="Site health").locator(".home-delta-chip")
    expect(pages).to_be_visible()
    expect(pages).to_have_text(re.compile("from 1 page$"))
    shot("1-home-before")
    card = brand_card()
    card.get_by_role("button", name="Edit name").click()
    card.get_by_role("textbox", name="Name", exact=True).fill("Mail Otter")
    card.get_by_role("button", name="Try these names on saved answers").click()
    expect(card.locator(".bz-try [role=status]")).to_have_text(
        "With these names, 1 of 2 saved answers recommends you (now 0) and 2 name you (now 0).")
    for width in (1440, 375):
        page.set_viewport_size({"width": width, "height": 900})
        fits_viewport(page)
        shot("2-try-names")
    assert call("get_history", {"project": "desk"})["brand"]["name"] == "MO Holdings"  # trying saves nothing
    card.get_by_role("button", name="Save", exact=True).click()
    expect(page.get_by_text("Read 2 saved answers again. 1 recommends you (was 0) and 2 name you (was 0).")).to_be_visible()
    for width in (1440, 375):
        page.set_viewport_size({"width": width, "height": 900})
        page.goto(base + "/app/#/p/desk/home")
        expect(page.locator("main")).to_contain_text("50%")
        fits_viewport(page)
        shot("3-home-after")
        page.goto(base + "/app/#/p/desk/answers")
        # One row per question: opening it shows the answer of each AI tool.
        question = page.locator(".ag-row").filter(has_text=re.compile("recommends you in 1 of"))
        expect(question).to_have_count(1)
        question.click()
        row = page.get_by_role("button", name=re.compile("recommends you: "))
        expect(row).to_contain_text("Recommended")
        shot("4-answers")
        row.click()
        panel = page.get_by_role("dialog")
        expect(panel).to_contain_text("Recommends you")
        expect(panel).to_contain_text("Counted because it says: For a small team, my top recommendation is Mail Otter.")
        fits_viewport(page)
        shot("5-answer")
        page.keyboard.press("Escape")
        page.goto(base + "/app/#/")
        expect(page.locator("main")).to_contain_text("1 page read")
        fits_viewport(page)
        shot("6-projects")
    filtered(page, base, call)
    raise JourneyComplete


def filtered(page, base, call):
    """The filter row asks the real service, and the page shows what it answers (the slicer walk has sample data only)."""
    page.set_viewport_size({"width": 1440, "height": 900})
    page.goto(base + "/app/#/p/desk/answers")
    mine = page.locator(".c4-board tr.is-you")
    expect(mine).to_contain_text("Mail Otter")
    row = page.get_by_role("group", name="Filters", exact=True)
    for tool, name in (("chatgpt", "ChatGPT"), ("perplexity", "Perplexity")):
        row.get_by_role("button", name="All AI tools", exact=True).click()
        row.locator(f'.chip-btn[data-engine="{tool}"]').click()
        expect(row.get_by_role("status")).to_contain_text(f"AI tool: {name}.")
        seen = call("get_history", {"project": "desk", "view": {"engines": [tool]}})
        you = next(b for b in seen["rivals"]["brands"] if b["you"])
        assert seen["view"]["matched"] and seen["rivals"]["answers"] == 1, seen["view"]
        expect(mine.locator("td.n").first).to_have_text(str(you["answers"]))
        expect(page.locator(".ag-row .ag-mark")).to_have_count(1)
        cell = seen["questions"][0]["engines"][tool]
        expect(page.locator(".ag-row .ag-mark")).to_contain_text("Recommended" if cell["recommended"] else "Named")


if __name__ == "__main__":
    dashboard.check_portfolio = walk
    for name in ("check_public_journey", "check_signin", "check_demo_setup", "check_demo_queue", "check_full_view", "check_share_report"):
        setattr(dashboard, name, lambda *a, **k: None)  # covered by project_work_journey.py
    dashboard.check_account_billing = lambda *a, **k: None
    try:
        dashboard.main()
    except JourneyComplete:
        print("PASS a corrected brand name is tried, saved and shown on Home, AI answers and Projects at 1440 and 375px")
