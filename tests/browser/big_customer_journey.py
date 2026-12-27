"""Offline browser journey of a big customer: 50 questions asked 24 times, 300 contacts and more than forty clients.

Every call to the practice Apify account takes as long as a real one, so waiting in line shows here. It checks how long
Home takes, that a small project does not wait for the big one, and that the Inbox finds the last client's email with a
few requests. Run like project_work_journey.py."""
import os
import time

import project_work_journey as dashboard  # first: it puts the other folders on the path
import apify_account
from playwright.sync_api import expect
from public_ui_journey import fits_viewport

QUESTIONS, CHECKS, CONTACTS, CLIENTS = 50, 24, 300, 45
TOOLS = ("chatgpt", "perplexity", "gemini", "google-aio", "claude")
RIVALS = ["Deskly", "Deskora", "Deskpeak", "Desknest", "Deskport", "Deskwell", "Deskford", "Deskline"]
CALL_SECONDS = 0.04     # one call to Apify, measured from the engine
HOME_SECONDS = 10       # everything on Home of the big project is there
SMALL_SECONDS = 1.5     # any answer for a small project while the big one is being opened
USUAL_WORK = 0.12       # seconds that work() takes on a computer that does nothing else
INBOX_REQUESTS = 10
READY = """() => { const main = document.querySelector('main');
    return !!main.querySelector('.home-queue[aria-busy=false]') && !!main.querySelector('.home-next-list[aria-busy=false]')
        && !main.querySelector('[aria-busy=true], .spin, .bones') && main.getAttribute('aria-busy') !== 'true'; }"""


class JourneyComplete(Exception):
    pass


def work():
    """A fixed piece of work, in seconds."""
    start = time.perf_counter()
    sum(n * n for n in range(2_000_000))
    return time.perf_counter() - start


def times_slower():
    """How much slower this computer is right now than an idle one. The limits below grow with it, never shrink."""
    return max(1.0, sorted(work() for _ in range(5))[2] / USUAL_WORK)


def month(back):
    whole = 2026 * 12 + 11 - back
    return f"{whole // 12}-{whole % 12 + 1:02d}-01"


def answer(question, tool, check):
    seed = question * 7 + check * 3 + len(tool)
    first, second = RIVALS[seed % 8], RIVALS[(seed + 3) % 8]
    told = f"For question {question} we compared the shared inboxes that small support teams use most in round {check}. "
    text = (f"My top recommendation is **{'Mail Otter' if seed % 3 else first}**. {second} is a good second choice. " + told * 14)
    return {"platform": tool, "query": f"Which shared inbox is best for team number {question}?", "brand_mentioned": bool(seed % 3),
            "competitor_mentions": [first, second], "sentiment": "", "ai_response_summary": text, "answer_truncated": False,
            "cited_urls": [f"https://reviews-{(seed + n * 11) % 400}.example/best-inbox-{n}" for n in range(8)], "scraped_at": month(CHECKS - 1 - check) + "T08:00:00Z"}


def seed(call):
    brand = {"name": "Mail Otter", "domain": "mail-otter.example", "site": "https://mail-otter.example", "competitors": RIVALS}
    panel = [{"prompt_id": f"q{n}", "prompt": f"Which shared inbox is best for team number {n}?", "type": "consideration", "topic": f"topic {n % 6}"} for n in range(QUESTIONS)]
    for check in range(CHECKS):
        call("import_ai_results", {"project": "big", "snapshot": month(CHECKS - 1 - check)[:7], "save": True, "panel": panel, "brand": brand,
                                   "items": [answer(q, tool, check) for q in range(QUESTIONS) for tool in TOOLS]})
        call("save_results", {"project": "big", "audit": {"site": brand["site"], "health_score": 50 + check, "pages_checked": 20, "status": "ok",
                                                          "problems": [{"check": f"Title {n}", "detail": "missing"} for n in range(12)], "passed": ["Sitemap"], "counts": {"fail": 12}}})
    for n in range(CONTACTS):
        write_to(call, "big", f"writer{n}@magazine-{n}.example", draft=n % 20 == 0)
    for n in range(CLIENTS):
        call("save_results", {"project": f"client-{n:02d}", "brand": {"name": f"Client {n:02d}", "domain": f"client{n}.example", "site": f"https://client{n}.example"}})
    # The list shows the newest project first, so the first one made is the last one on it.
    write_to(call, "client-00", "last@paper.example", draft=True)


def write_to(call, project, email, draft):
    def work(operation, **data):
        return call("project_work", {"project": project, "operation": operation, "data": data})["result"]
    host = email.split("@")[1]
    row = work("prospect_save", email=email, recipientType="editor", sourceUrl=f"https://{host}/best", readerFit="Readers compare inboxes",
               asset="Survey", contactProvenance="Byline")["prospect"]
    if draft:
        code = row["id"]
        work("draft_save", prospectId=code, subject=f"Survey for {host}", body=f"Your page {code[:9]} at {host} compares {code[9:18]}. "
             f"We asked support teams about {code[18:30]}. If this isn't relevant, just tell me and I won't write again.\n\nAli Example\nMail Otter")


def walk(page, base, call, ops):
    began = time.time()
    seed(call)
    print(f"seeded in {time.time() - began:.0f} s", flush=True)
    slow = os.environ.get("CITEBASE_ONLY_MEASURE")

    def home(address):
        # A new instance of the engine, which knows nothing yet.
        dashboard.account.next_day()
        start = time.time()
        page.goto(base + address)
        page.reload()
        page.wait_for_function(READY, timeout=60_000)
        return time.time() - start

    apify_account.DISTANCE = CALL_SECONDS
    busy = times_slower()
    seconds = home("/app/#/p/big/home")
    busy = max(busy, times_slower())
    expect(page.locator("main")).to_contain_text("Mail Otter")
    print(f"PASS Home of the big project is complete after {seconds:.1f} s, on a computer {busy:.1f} times slower than an idle one", flush=True)
    assert slow or seconds < HOME_SECONDS * busy, (seconds, busy)
    fits_viewport(page)

    # A small project next to it, in another tab, while the big one is being opened.
    other = page.context.new_page()
    small = []
    other.on("requestfinished", lambda request: small.append(request) if request.url.endswith("/run") else None)
    other.goto(base + "/app/#/")
    expect(other.locator("main")).to_contain_text("Client 44")
    small.clear()
    busy = times_slower()
    dashboard.account.next_day()
    page.goto(base + "/app/#/p/big/home", wait_until="commit")
    page.reload(wait_until="commit")
    page.wait_for_timeout(700)
    other.evaluate("location.hash = '#/p/client-44/home'")
    other.wait_for_function(READY, timeout=60_000)
    still_busy = not page.evaluate(READY)
    waits = sorted((request.timing["responseEnd"] / 1000 for request in small), reverse=True)
    other.close()
    print(f"PASS the small project's slowest answer took {waits[0]:.1f} s while the big one was {'still loading' if still_busy else 'done'}", flush=True)
    page.wait_for_function(READY, timeout=60_000)
    busy = max(busy, times_slower())
    assert slow or waits[0] < SMALL_SECONDS * busy, (waits, busy)

    # The Inbox of an agency: the last client's email is there, and a few requests found it.
    page.evaluate("window.CitebasePrefs.set({...window.CitebasePrefs.get(), view: 'full', viewAsked: true})")
    page.goto(base + "/app/#/")
    expect(page.get_by_role("table", name="All projects")).to_be_visible()
    before = len(ops)
    page.goto(base + "/app/#/inbox")
    page.reload()
    expect(page.locator("[data-inbox-project=client-00]")).to_contain_text("Email to paper.example", timeout=20_000)
    expect(page.locator("[data-inbox-project=big]")).to_be_visible()
    asked = [request for request in ops[before:]]
    expect(page.locator(".fv-failed")).to_have_count(0)
    assert len(asked) <= INBOX_REQUESTS, [(r["tool"], r["arguments"].get("operation")) for r in asked]
    print(f"PASS the Inbox read {CLIENTS + 1} projects with {len(asked)} requests", flush=True)
    for width in (1440, 390):
        page.set_viewport_size({"width": width, "height": 900})
        fits_viewport(page)
    raise JourneyComplete


if __name__ == "__main__":
    dashboard.check_portfolio = walk
    for name in ("check_public_journey", "check_signin", "check_demo_setup", "check_demo_queue", "check_full_view", "check_share_report"):
        setattr(dashboard, name, lambda *a, **k: None)  # covered by project_work_journey.py
    dashboard.check_account_billing = lambda *a, **k: None
    try:
        dashboard.main()
    except JourneyComplete:
        print("PASS a big customer: Home, a neighbour and the Inbox")
