"""The careful publisher, second half: the customer's own website and documents. While Citebase sends a change, the owner
changes the same page by hand, an answer gets lost, a draft is edited in two places at once. After every step it looks at
the page, the store and the document themselves: nothing the owner typed is gone, and nothing is there twice.

The dashboard, the website's functions and the engine are the real ones; practice_sites.cjs plays WordPress, Shopify and
Google Docs. From the repo root: python tests/browser/careful_websites_journey.py.
"""
import os
import re

from playwright.sync_api import expect, sync_playwright

os.environ["CITEBASE_PRACTICE_APPS"] = "1"  # before the practice website starts

from first_day_journey import DEVICES, PIGEON, SITE, SLUG, Account, button, citebase, new_project, open_device, open_page, serve, sign_in  # noqa: E402
from kept_windows_journey import box, gone, picture, window_of, work  # noqa: E402
from walk_browser import open_browser  # noqa: E402

NEW, OLD = "Shipping label pricing for small shops", "Pricing | Parcel Pigeon"
WHO_KNOWS = re.compile("We don.t know if it arrived")
SETTLE = 800  # a window that shows new words ignores a click in its first moment (live-page.js)


class Places:
    """The website, the store and the documents as they really are, and what goes wrong next."""

    def __init__(self, page, base):
        self.page, self.base = page, base

    def ask(self, **what):
        return self.page.request.post(self.base + "/practice/", data=what).json()

    def spoil(self, app, kind, step="save"):
        self.ask(trouble={"app": app, "kind": kind, "step": step})


def go(page, base, where):
    page.goto("about:blank")
    page.goto(f"{base}/app/#/p/{SLUG}/{where}")


def card(page, base, app, *, connected=False):
    """The card of one app on Connections, opened when it is connected."""
    go(page, base, "settings/connections")
    place = page.locator(f'[data-connection="{app}"]')
    if connected:
        expect(place).to_have_attribute("data-tone", "good", timeout=15_000)
        toggle = place.get_by_role("button", name=re.compile("^(Manage|Close)"))  # an app that was just connected is open already
        expect(toggle).to_be_visible()
        if toggle.inner_text() == "Manage":
            toggle.click()
    return place


def allow(page):
    page.get_by_role("link", name="Allow").click()
    expect(page).to_have_url(re.compile("/app/#/.*connections"), timeout=15_000)
    page.wait_for_function("() => window.CB && CB.token")


def press(page, window, name):
    page.wait_for_timeout(SETTLE)
    button(window, name).click()


def approved_title(page, path):
    """A to-do with a new title for one page, approved, the way an assistant saves it."""
    todo = work(page, "action_save", title="New title for " + path, page_url=f"https://{SITE}{path}", before_title=OLD, after_title=NEW)["action"]
    work(page, "action_save", id=todo["id"], status="approved", expected_revision=todo["revision"])


def connect_wordpress(page, base):
    button(card(page, base, "wordpress"), "Connect WordPress").click()
    button(window_of(page, "Connect your WordPress site"), "Continue to WordPress").click()
    allow(page)


def wordpress(page, base, places):
    connect_wordpress(page, base)
    approved_title(page, "/pricing/")
    places.ask(page={"title": "Prices the owner typed today"})
    go(page, base, "todo")
    button(page, "Send to WordPress").click()
    window = window_of(page, "Change this page in WordPress?")
    expect(window).to_contain_text("Now: Prices the owner typed today")
    expect(window).to_contain_text("The title changed since you approved this fix.")
    expect(window).to_contain_text("Also change: Headline visitors see")  # not ticked
    picture(page, "wordpress-change")
    places.ask(page={"title": "Typed while the window was open"})
    press(page, window, "Send to WordPress")
    expect(window).to_contain_text("Now: Typed while the window was open")
    assert places.ask()["changes"]["wordpress"] == []
    places.spoil("wordpress", "lost")
    press(page, window, "Send to WordPress")
    expect(window).to_contain_text(WHO_KNOWS)
    picture(page, "wordpress-lost")
    button(window, "Look at the page").click()
    expect(window).to_contain_text("It arrived. The new words are on the page.")
    press(page, window, "Mark as done")
    gone(window)
    now = places.ask()
    assert now["page"] == {"headline": "Simple pricing", "title": NEW} and len(now["changes"]["wordpress"]) == 1, now

    # Undo puts back what the owner had typed, not what stood there when the audit ran.
    button(card(page, base, "wordpress", connected=True), "Undo").click()
    window = window_of(page, "Put the old words back?")
    expect(window).to_contain_text("Back to: Typed while the window was open")
    press(page, window, "Put the old words back")
    gone(window)
    assert places.ask()["page"]["title"] == "Typed while the window was open"


def one_draft(page, base, places):
    """The answer about a new post gets lost: it is looked for, and there is one draft."""
    if ONLY:  # on its own, without the part before it
        connect_wordpress(page, base)
    button(card(page, base, "wordpress", connected=True), "New WordPress draft").click()
    window = window_of(page, "Send a draft to WordPress")
    box(window, "Title").fill("Labels that survive rain")
    box(window, "Text (HTML)").fill("<p>We left 14 labels outside for a week.</p>")
    places.spoil("wordpress", "lost", "draft")
    button(window, "Send as draft").click()
    expect(window).to_contain_text(WHO_KNOWS)
    button(window, "Look in WordPress").click()
    gone(window)
    expect(page.get_by_text("It arrived as a draft.").first).to_be_visible()
    assert places.ask()["posts"] == ["Labels that survive rain"]


def shopify(page, base, places):
    store = card(page, base, "shopify")
    store.get_by_label("Your store’s Shopify address").fill("pigeon-labels")
    button(store, "Connect Shopify").click()
    allow(page)
    approved_title(page, "/products/label-kit")
    places.ask(product={"title": "Kit words the owner typed"})
    store = card(page, base, "shopify", connected=True)
    button(store, "Send to Shopify").click()
    button(store, "Send this fix").click()
    window = window_of(page, "Change this page in Shopify?")
    expect(window).to_contain_text("Now: Kit words the owner typed")
    places.spoil("shopify", "silent")
    press(page, window, "Send to Shopify")
    expect(window).to_contain_text(WHO_KNOWS)
    button(window, "Look at the page").click()
    expect(window).to_contain_text("It did not arrive. You can send it again.")
    assert places.ask()["product"]["title"] == "Kit words the owner typed"
    press(page, window, "Send to Shopify")
    gone(window)
    picture(page, "shopify-sent")
    assert places.ask()["product"] == {"title": NEW, "description": ""}
    button(store, "Undo").click()
    window = window_of(page, "Put the old words back?")
    press(page, window, "Put the old words back")
    gone(window)
    assert places.ask()["product"]["title"] == "Kit words the owner typed"


def documents(page, base, places):
    """One document for one draft, and never one text over the other without a question."""
    button(card(page, base, "docs"), "Connect Google Docs").click()
    allow(page)
    draft = work(page, "content_draft_save", type="answer_article", title="How to print a label",
                 body="# How to print a label\n\nPick a **sticky** sheet.\n\nPress print.")["draft"]
    go(page, base, "todo")
    places.spoil("docs", "busy", "write")  # the document is made, and then Google is busy
    button(page, "Open in Google Docs").click()
    place = page.locator(".gdoc").first
    expect(place).to_contain_text(re.compile("Your Google Doc is ready|not answering|Look again"), timeout=15_000)
    if button(place, "Update Google Doc").count():
        button(place, "Update Google Doc").click()
    expect(place).to_contain_text(re.compile("Your Google Doc (is ready|now matches|already matches)"), timeout=15_000)
    docs = places.ask()["docs"]
    assert len(docs) == 1 and "Pick a sticky sheet." in docs[0], docs

    places.ask(doc={"words": "Press print.", "instead": "Press print twice."})
    draft = work(page, "doc_draft_get", kind="content", id=draft["id"])["draft"]
    work(page, "content_draft_save", id=draft["id"], expected_revision=draft["revision"], body=draft["body"] + "\n\nTyped in Citebase.")
    go(page, base, "todo")
    button(page, "Bring back edits").click()
    window = window_of(page, "Which text do you want to keep?")
    expect(window).to_contain_text("Press print twice.")
    expect(window).to_contain_text("Typed in Citebase.")
    picture(page, "docs-which-text")
    button(window, "Cancel").click()
    expect(place).to_contain_text("Nothing was changed.")
    button(place, "Bring back edits").click()
    button(window, "Keep the Google Doc").click()
    expect(place).to_contain_text("Edits brought back")
    kept = work(page, "doc_draft_get", kind="content", id=draft["id"])
    assert "Press print twice." in kept["draft"]["body"] and "**sticky**" in kept["draft"]["body"], kept
    assert "Typed in Citebase." in kept["earlier"]["body"], kept
    expect(button(page, "Put back the earlier version")).to_be_visible()


PARTS, ONLY = (wordpress, one_draft, shopify, documents), os.environ.get("CITEBASE_PART", "")


def walk(browser):
    account, errors = Account(), []
    with citebase(account) as base, serve(SITE, PIGEON):
        page = open_page(open_device(browser, base, DEVICES["a computer"], errors), errors)
        places = Places(page, base)
        sign_in(page, base)
        new_project(page, base)
        for part in PARTS:
            if ONLY in ("", part.__name__):
                part(page, base, places)
        # A "no" or a "busy" is an answer of the website too. Anything else that went wrong is a fault.
        faults = [one for one in errors if not re.match(r"HTTP (409|50[234]) \S+/api/(google|wordpress|shopify)/ ", one)]
        assert not faults, faults


if __name__ == "__main__":
    with sync_playwright() as playwright, open_browser(playwright) as chrome:
        walk(chrome)
        print("PASS websites: words changed by hand are shown before anything is replaced, a lost answer is looked up and nothing is "
              "sent twice, Undo puts back the owner's words, and a draft edited in two places asks which text to keep")
