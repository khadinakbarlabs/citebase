"""The clumsy customer: a robot that types in the dashboard and then does what people do by accident. It presses Esc, goes
back, reloads, opens another page, loses the connection, gets no answer to a save, or finds its sign-in ended. After every
visit its words must still stand where they were typed, or be saved. If not, it raises the alarm and names the visit.

A visit is chosen by its number alone, so a visit that went wrong can be repeated exactly:
  python tests/browser/clumsy_customer_journey.py               the visits every change goes through
  CITEBASE_VISITS=72 python tests/browser/...                   more of them (CITEBASE_FIRST_VISIT=100: from that number on)
  python tests/browser/clumsy_customer_journey.py 17 42         only these

The dashboard, the website's own functions and the engine are the real ones, on the practice Apify account of
first_day_journey.py.
"""
import os
import random
import re
import sys
import time

from playwright.sync_api import Error, expect, sync_playwright

from first_day_journey import DEVICES, PIGEON, SITE, SLUG, Account, button, citebase, new_project, open_device, open_page, serve, sign_in
from kept_windows_journey import WINDOWS, Relay, box, work
from walk_browser import open_browser

VISITS = int(os.environ.get("CITEBASE_VISITS", 24))
FIRST = int(os.environ.get("CITEBASE_FIRST_VISIT", 1))
PATIENCE = 20_000
WORDS = ["Which label printer is best {n}?", "Zoë & Søn “{n}” <b>labels</b>", "ما هو أفضل ملصق {n}؟", "Fresh labels {n} 🏷️",
         "Labels {n} " + "for a customer who keeps on typing " * 12]


def region(page, name):
    return page.get_by_role("region", name=name, exact=True)


# Places where somebody types ON a page: the page, how the box is reached, and what is saved there.
def new_question(page):
    return region(page, "Tracked questions").get_by_label("New question")


def pasted_questions(page):
    card = region(page, "Tracked questions")
    words = card.get_by_label("Questions, one per line")
    try:
        words.wait_for(timeout=800)  # the page opens it by itself when words were kept: a press right then would close it
    except Error:
        button(card, "Paste several").click()
    return words


def competitor(page):
    return page.locator("section.cx-list").get_by_label("Competitor name")


PAGES = {"new question": ("answers/questions", new_question), "pasted questions": ("answers/questions", pasted_questions),
         "competitor": ("answers/competitors", competitor)}
# Windows whose text may be any words, and the button and the operation that save them.
SAVED_BY = {"to-do": ("Save to-do", "action_save", "actions_list"), "project brief": ("Save brief", "brief_save", "brief_get"),
            "content draft": ("Save draft", "content_draft_save", "content_drafts_list"), "rename": ("Save", "project_rename", None),
            "questions": (None, None, None), "import": (None, None, None), "email draft": (None, None, None), "site to contact": (None, None, None)}


class Visit:
    def __init__(self, page, base, relay, number):
        self.page, self.base, self.relay, self.dice, self.told = page, base, relay, random.Random(f"clumsy {number}"), []
        self.number, self.place = number, self.dice.choice([*PAGES, *SAVED_BY])
        self.in_window = self.place in SAVED_BY
        self.where = WINDOWS[self.place][0] if self.in_window else PAGES[self.place][0]
        self.words = self.dice.choice(WORDS).format(n=number)
        if self.place == "pasted questions":
            self.words += f"\nWhich label is cheapest {number}?"
        if self.place in ("rename", "competitor", "import"):  # these fields are shorter
            self.words = self.words[:60].strip()

    def tell(self, what):
        self.told.append(what)

    def go(self):
        """Opens the page like somebody who presses a link, and waits until it can be used."""
        for left in (3, 2, 1, 0):
            try:
                if "/app/" not in self.page.url:  # Back led to the sign-in page of Apify: people open Citebase again
                    self.page.goto(self.base + "/app/")
                self.page.evaluate("where => { location.hash = where; }", f"#/p/{SLUG}/{self.where}")
                self.page.get_by_role("heading", level=1).first.wait_for(timeout=PATIENCE)
                return
            except Error:  # the page was just being left, after Back or a reload
                if not left or ("/app/" in self.page.url and self.page.locator("h1").count()):
                    raise
                self.page.wait_for_timeout(500)

    def field(self):
        """The field, in a window that is opened when it is not there."""
        if not self.in_window:
            return PAGES[self.place][1](self.page)
        _, opened, label, _ = WINDOWS[self.place]
        window = self.page.locator("dialog[open]")
        return box(window.last if window.count() else opened(self.page), label)

    def type(self):
        self.go()
        field = self.field()
        field.fill(self.words)
        self.words = field.input_value()  # what the field itself took
        self.tell(f"typed in {self.place}")

    # ---------- accidents ----------
    def esc(self):
        self.page.keyboard.press("Escape")
        question = self.page.get_by_role("alertdialog", name="Close without saving?")
        answer = self.dice.choice(["Keep writing", "Close and keep it"]) if question.count() else None
        if answer:
            try:
                button(question, answer).click()
            except Error:  # the page behind the window was just being left, and that closed the window first
                if question.count():
                    raise

    def back(self):
        self.page.evaluate("() => history.back()")
        self.page.wait_for_timeout(self.dice.choice([0, 300]))

    def reload(self):
        self.page.reload()

    def another_page(self):
        self.page.evaluate("where => { location.hash = where; }", f"#/p/{SLUG}/{self.dice.choice(['reports', 'home', 'google/keywords'])}")
        self.page.wait_for_timeout(self.dice.choice([0, 400]))

    def be_there(self):
        if not self.page.url.endswith(f"#/p/{SLUG}/{self.where}"):
            self.go()

    def press_save(self):
        press = SAVED_BY.get(self.place, (None,))[0] or {"new question": "Add", "competitor": "Add competitor"}.get(self.place)
        if self.place == "new question":
            self.field().press("Enter")
        elif press:
            self.field()
            button(self.page.locator("dialog[open]").last if self.in_window else self.page.locator("section.cx-list"), press).click()

    def no_connection(self):
        self.be_there()
        self.field().wait_for()  # the line drops while somebody writes, not while the page is still being read
        self.page.context.set_offline(True)
        try:
            self.press_save()
            self.page.wait_for_timeout(500)
        finally:
            self.page.context.set_offline(False)

    def answer_lost(self):
        self.be_there()
        operation = SAVED_BY.get(self.place, (None, None))[1] or {"new question": "questions_update", "competitor": "onboarding_save"}.get(self.place)
        if operation:
            self.relay.spoil(operation, self.dice.choice(["lost", "saved, answer lost"]))
        self.press_save()
        self.page.wait_for_timeout(self.dice.choice([100, 900]))
        self.relay.heal()

    def sign_in_ends(self):
        self.be_there()
        self.page.context.clear_cookies(name=re.compile("session_"))
        if self.dice.random() < .5:
            try:
                self.press_save()
            except Error:
                # Something else on the page found out first. After a page that was left in the middle of a question, session.js
                # first looks 12 seconds for a sign-in that was just being renewed.
                button(self.page, "Sign in with Apify").wait_for(timeout=15_000)
            self.page.wait_for_timeout(300)
        else:
            self.page.reload()
        try:
            button(self.page, "Sign in with Apify").wait_for(timeout=4000)
        except Error:  # nothing was asked of the service since: the end shows at the next page
            if "/app/" in self.page.url:
                self.page.reload()
            else:  # Back was slow and has left Citebase by now
                self.go()
        self.sign_in_again()

    def sign_in_again(self):
        button(self.page, "Sign in with Apify").click(timeout=PATIENCE)
        self.page.get_by_role("link", name="Allow").click()
        expect(self.page.locator(".account-menu")).to_be_visible()
        self.page.wait_for_load_state()

    ACCIDENTS = [esc, back, reload, another_page, no_connection, answer_lost, sign_in_ends]

    # ---------- afterwards ----------
    def saved(self):
        """Everything of this project that the service holds, as one text."""
        found = [work(self.page, name) for name in ("actions_list", "brief_get", "content_drafts_list", "onboarding_get", "business_get")]
        return "\n".join(self.texts([*found, self.page.evaluate("project => CB.history(project)", SLUG)]))

    def texts(self, value):
        if isinstance(value, dict):
            return [text for one in value.values() for text in self.texts(one)]
        if isinstance(value, list):
            return [text for one in value for text in self.texts(one)]
        return [value] if isinstance(value, str) else []

    def still_there(self):
        """The words stand in their field again, or all of them are saved."""
        self.page.keyboard.press("Escape")
        question = self.page.get_by_role("alertdialog", name="Close without saving?")
        if question.count():
            button(question, "Close and keep it").click()
        self.page.evaluate("() => { location.hash = '#/'; }")
        self.go()
        end, shown = time.time() + PATIENCE / 1000, None
        while time.time() < end:
            field = self.field()
            shown = field.input_value() if field.is_visible() else None
            if shown == self.words:
                return True
            saved = self.saved()
            if all(line.strip() in saved or line.strip() in (shown or "").split("\n") for line in self.words.split("\n") if line.strip()):
                return True
            self.page.wait_for_timeout(500)
        self.tell(f"typed {self.words[:80]!r}, now " + ("the field is hidden" if shown is None else f"shows {shown[:80]!r}"))
        return False

    def run(self):
        self.type()
        for accident in self.dice.choices(self.ACCIDENTS, k=self.dice.choice([1, 2, 2, 3])):
            self.tell(accident.__name__.replace("_", " "))
            accident(self)
            if accident is not self.ACCIDENTS[0] and self.dice.random() < .3:
                self.tell("went on typing")
                self.go()
                field = self.field()
                if field.input_value() == self.words:  # else it was saved: these words are done
                    self.words = self.words.split("\n")[0][:50].strip() + " and more"
                    field.fill(self.words)
                    self.words = field.input_value()
        return self.still_there()

    def tidy(self):
        """The next visit starts with empty fields: it is another customer."""
        self.relay.heal()
        self.page.evaluate("() => { CB.typed.forget(); }")


def visit(device, base, errors, number):
    page = open_page(device, errors)
    page.on("dialog", lambda asked: asked.accept())
    one = Visit(page, base, Relay(page), number)
    try:
        page.goto(f"{base}/app/#/p/{SLUG}/home")
        expect(page.locator("summary.project-tool-trigger").or_(button(page, "Sign in with Apify")).first).to_be_visible()
        if button(page, "Sign in with Apify").is_visible():  # the visit before broke off here
            one.sign_in_again()
        fine, why = one.run(), ""
    except Exception as error:
        fine, why = None, str(error).split("\n\n")[0][:300].replace("\n", " | ")
        try:
            why += f" | {page.url.removeprefix(base)} shows: " + re.sub(r"\s+", " ", page.inner_text("body", timeout=3000))[:300]
        except Error:
            pass
    said = f"visit {number}: {', '.join(one.told)}"
    print(("ok    " if fine else "LOST  " if fine is False else "STUCK ") + said + (f" [{why}]" if why else ""), flush=True)
    if fine:
        one.tidy()
        page.close()
    return None if fine else said


def walk(browser, name, options, numbers):
    account, errors = Account(), []
    with citebase(account) as base, serve(SITE, PIGEON):
        device = open_device(browser, base, options, [])
        page = open_page(device, errors)
        sign_in(page, base)
        new_project(page, base)
        page.close()
        lost = [said for said in (visit(device, base, errors, number) for number in numbers) if said]
        assert not lost, f"{name}: {len(lost)} of {len(numbers)} visits went wrong:\n" + "\n".join(lost)
        faults = [error for error in errors if not re.search(r"HTTP (50[24]|40[019])|Failed to fetch|Load failed|NetworkError", error)]
        assert not faults, faults


if __name__ == "__main__":
    expect.set_options(timeout=PATIENCE)
    chosen = [int(number) for number in sys.argv[1:]] or list(range(FIRST, FIRST + VISITS))
    with sync_playwright() as playwright, open_browser(playwright) as browser:
        for which, (name, options) in enumerate(DEVICES.items()):
            walk(browser, name, options, chosen if sys.argv[1:] else chosen[which::len(DEVICES)])
    print(f"The clumsy customer: {len(chosen)} visits, no words lost")
