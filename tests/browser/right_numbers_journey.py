"""Offline browser journey: numbers that stay right when two AI checks differ, when an answer is in a language Citebase
cannot judge, when many rivals are named, and when a project has no country yet.

Run like project_work_journey.py. Set CITEBASE_SCREENSHOTS to a folder to keep pictures."""
import asyncio
import os
import re
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import project_work_journey as dashboard
import storage
from playwright.sync_api import expect
from public_ui_journey import fits_viewport

QUESTIONS = ["What is the best shared inbox for a small support team?", "Which shared inbox should a small shop choose?"]
RIVALS = [f"Desk{word}" for word in ("ly", "able", "ora", "ium", "wise", "peak", "loop", "nest", "port", "vine", "mark", "well",
                                      "gate", "path", "ford", "line", "dale")]
PICK = "My top recommendation is **Mail Otter**. It is simple."
OTHER = "My top recommendation is **Deskly**. Mail Otter exists too."
THAI = "Mail Otter เป็นกล่องจดหมายร่วมสำหรับทีมขนาดเล็ก และมีราคาไม่แพงสำหรับร้านค้า"
WIDTHS = (1440, 768, 375)


class JourneyComplete(Exception):
    pass


def answers(day, texts):
    """One answer per AI tool and question. texts: tool -> what it said."""
    return [{"platform": tool, "query": question, "brand_mentioned": "Mail Otter" in text, "sentiment": "",
             "competitor_mentions": RIVALS, "cited_urls": ["https://reviews.example/inbox"], "ai_response_summary": text,
             "answer_truncated": False, "scraped_at": day + "T08:00:00Z"}
            for tool, text in texts.items() for question in QUESTIONS]


def seed(call, project, rounds, settings=None):
    brand = {"name": "Mail Otter", "domain": "mail-otter.example", "competitors": RIVALS}
    panel = [{"prompt_id": f"q{i}", "prompt": q, "type": "consideration", "topic": "shared inbox"} for i, q in enumerate(QUESTIONS, 1)]
    for name, day, texts in rounds:
        call("import_ai_results", {"project": project, "snapshot": name, "items": answers(day, texts), "save": True, "panel": panel, "brand": brand})
    if settings:
        call("save_results", {"project": project, "settings": settings})


def run(coro):
    """Playwright keeps an event loop in this thread, so the service's own calls run in another one."""
    with ThreadPoolExecutor(1) as pool:
        return pool.submit(asyncio.run, coro).result()


def as_saved_before_this_rule(project):
    """What an older release left behind: every answer counted as a recommendation, under the older counting rule."""
    data = run(storage.get_backend()).data
    for key, value in list(data.items()):
        if key == f"p.{project}.meta":
            data[key] = {**value, "scored": {**value["scored"], "rule": 1}}
        elif key.startswith(f"p.{project}.runs."):
            data[key] = [{**row, "recommended": 1} for row in value]


def walk(page, base, call, ops):
    folder = os.environ.get("CITEBASE_SCREENSHOTS")

    def shot(name, target=None):
        if folder:
            page.wait_for_timeout(1500)  # entrance animations and count-ups end before the picture
            page.screenshot(path=str(Path(folder) / f"{name}-{page.viewport_size['width']}.png"))

    def at_each_width(name):
        for width in WIDTHS:
            page.set_viewport_size({"width": width, "height": 900})
            fits_viewport(page)
            shot(name)
        page.set_viewport_size({"width": 1440, "height": 900})

    main = page.locator("main")
    # Gemini never recommended this brand and gave no answers in the second check. Without it nothing changed.
    seed(call, "uneven", [("baseline", "2026-12-01", {"chatgpt": PICK, "gemini": OTHER}), ("2026-12-20", "2026-12-20", {"chatgpt": PICK})],
         {"country": "DE", "language": "de"})
    page.set_viewport_size({"width": 1440, "height": 900})
    page.goto(base + "/app/#/p/uneven/answers")
    expect(main).to_contain_text("Gemini has no answers in this check. The change compares only ChatGPT.")
    expect(main).to_contain_text(re.compile(r"You are \d+(st|nd|rd|th) of 18\."))
    expect(main).not_to_contain_text("▲ 50 pts")
    at_each_width("1-uneven-answers")
    page.goto(base + "/app/#/p/uneven/home")
    expect(main).to_contain_text("100%")
    expect(main).not_to_contain_text("▲ 50 pts")
    at_each_width("2-uneven-home")
    page.goto(base + "/app/#/p/uneven/answers/questions")
    expect(main).not_to_contain_text("new win")
    at_each_width("3-uneven-questions")
    page.get_by_role("button", name="Run AI check", exact=True).click()
    window = page.get_by_role("dialog", name="AI check")
    expect(window).to_contain_text("Asked from Germany")
    start = window.get_by_role("button", name="Start the AI check")
    expect(start).to_be_enabled()
    at_each_width("4-check-with-country")
    window.get_by_role("button", name="Change the country and language").click()
    expect(start).to_have_count(0)  # it would have started from the old country
    expect(window.get_by_label("Country")).to_be_focused()
    at_each_width("4b-check-change-country")
    window.get_by_role("button", name="Keep Germany").click()
    expect(start).to_be_enabled()
    window.get_by_role("button", name="Change the country and language").click()
    window.get_by_label("Country").select_option(label="Austria")
    window.get_by_role("button", name="Save", exact=True).click()
    expect(window).to_contain_text("ChatGPT and Gemini cannot be asked from Austria yet, so they are asked from the United States.")
    expect(start).to_be_enabled()
    expect(window.get_by_role("button", name="Change the country and language")).to_be_focused()
    page.keyboard.press("Escape")

    # Every answer is in a language nobody can judge: no score, never 0%.
    seed(call, "unread", [("baseline", "2026-12-20", {"chatgpt": THAI, "gemini": THAI})], {"country": "TH", "language": "th"})
    page.goto(base + "/app/#/p/unread/answers")
    expect(main).to_contain_text("Not judged")
    expect(main).to_contain_text("in a language Citebase cannot judge yet, so there is no score")
    at_each_width("5-unread-answers")
    page.goto(base + "/app/#/p/unread/home")
    expect(main).to_contain_text("Your last AI check has no score, because Citebase cannot judge the language of its answers yet.")
    expect(main).not_to_contain_text("AI tools do not recommend you yet")
    expect(main).not_to_contain_text(re.compile(r"recommend\w* you in 0%"))
    at_each_width("6-unread-home")

    # No country yet: the check asks for it once, and starts nothing before that.
    seed(call, "nowhere", [("baseline", "2026-12-20", {"chatgpt": PICK, "gemini": OTHER})])
    page.goto(base + "/app/#/p/nowhere/home")
    expect(main).to_contain_text("of 18 brands")
    page.get_by_role("button", name="Run AI check", exact=True).click()
    window = page.get_by_role("dialog", name="AI check")
    expect(window).to_contain_text("Where are your buyers?")
    expect(window).to_contain_text("Your earlier checks were asked from the United States, in English.")
    expect(window.get_by_role("button", name="Start the AI check")).to_have_count(0)
    at_each_width("7-check-asks-country")
    window.get_by_label("Country").select_option(label="France")
    window.get_by_label("Language").select_option(label="French")
    window.get_by_role("button", name="Save", exact=True).click()
    expect(window).to_contain_text("Asked from France")
    expect(window.get_by_role("button", name="Start the AI check")).to_be_enabled()
    saved = call("get_history", {"project": "nowhere"})["settings"]
    assert (saved.get("country"), saved.get("language")) == ("fr", "fr"), saved
    at_each_width("8-check-country-chosen")

    # Answers saved under the older counting are read again once, and the page says what changed until it is closed.
    seed(call, "older", [("baseline", "2026-12-20", {"chatgpt": PICK, "gemini": OTHER})], {"country": "US", "language": "en"})
    as_saved_before_this_rule("older")
    assert call("get_history", {"project": "older"})["recount_due"]
    before = len(ops)
    page.goto(base + "/app/#/p/older/answers")
    expect(main).to_contain_text("Your numbers were counted again")
    expect(main).to_contain_text(re.compile(r"Read 4 saved answers again\. 2 recommend you \(was 4\).*Nothing was asked again\."))
    expect(main).to_contain_text("50%")
    at_each_width("9-counted-again")
    page.goto(base + "/app/#/p/older/home")
    expect(main).to_contain_text("50%")
    page.get_by_role("button", name="Got it").click()
    expect(main).not_to_contain_text("Your numbers were counted again")
    page.reload()
    expect(main).to_contain_text("50%")
    expect(main).not_to_contain_text("Your numbers were counted again")
    saves = [r for r in ops[before:] if r["tool"] == "save_results" and r["arguments"].get("brand")]
    assert len(saves) == 1, saves
    raise JourneyComplete


if __name__ == "__main__":
    dashboard.check_portfolio = walk
    for name in ("check_public_journey", "check_signin", "check_demo_setup", "check_demo_queue", "check_full_view", "check_share_report"):
        setattr(dashboard, name, lambda *a, **k: None)  # covered by project_work_journey.py
    dashboard.check_account_billing = lambda *a, **k: None
    try:
        dashboard.main()
    except JourneyComplete:
        print("PASS uneven checks, 17 rivals, unread answers and a missing country show right numbers at 1440, 768 and 375px")
