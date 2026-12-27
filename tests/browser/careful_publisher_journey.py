"""The careful publisher: a robot that sends emails while everything around it goes wrong. An address is typed in by hand, a
box is left empty, the mail app refuses, an answer gets lost, the same person stands in two projects, and people answer
"please stop". After every step it counts what really went out: nobody gets an email twice, and nobody who said stop gets
another one.

The dashboard, the website's own functions and the engine are the real ones, on the practice Apify account of
first_day_journey.py. The mail apps are played by practice_apps.cjs. From the repo root:
python tests/browser/careful_publisher_journey.py.
"""
from contextlib import contextmanager
import os
import re

from playwright.sync_api import expect, sync_playwright

os.environ["CITEBASE_PRACTICE_APPS"] = "1"  # before the practice website starts

from first_day_journey import (DEVICES, NAME, PIGEON, SITE, SLUG, Account, button, citebase, new_project, open_device,  # noqa: E402
                               open_page, open_project, serve, sign_in)
import work_citation_outreach as engine_mail  # noqa: E402
from kept_windows_journey import box, gone, window_of  # noqa: E402
from walk_browser import open_browser  # noqa: E402

ANNA, BEN, CARA, DAN = (f"{name}@{name}-reads.example" for name in ("anna", "ben", "cara", "dan"))
SECOND = "second-shop"
SUBJECT, GAP = "A label test for your guide", "Hello, we tested 14 shipping labels last month. The table is yours to use. Would it help your readers?"
END = " If this is not relevant, just tell me and I won't write again.\n\nSam Reed, Parcel Pigeon, 12 Harbour Street, Leeds LS1 4AB"
# Citebase refuses the same words for two people, so each of them gets their own.
WORDS = {ANNA: GAP, BEN: "Your page on packing tape stops before the label itself. Our notes on glue in cold rooms could fill that hole.",
         CARA: "Readers of your moving checklist ask how boxes should be marked. We drew a one-page plan for that, with sizes per room.",
         DAN: "You compared six scales for a post corner. We measured which stickers a scanner still reads after rain, and wrote it up."}
UNKNOWN = "We don’t know if this email went out."


@contextmanager
def two_minutes_later():
    """An email that was just handed over can still be on its way, so Citebase waits before it believes that it is not."""
    before, engine_mail.JUST_SENT = engine_mail.JUST_SENT, -1
    try:
        yield
    finally:
        engine_mail.JUST_SENT = before


class Mail:
    """What the mail apps really did, and what they should do wrong next."""

    def __init__(self, page, base):
        self.page, self.base = page, base

    def ask(self, **what):
        return self.page.request.post(self.base + "/practice/", data=what).json()

    def spoil(self, app, kind, step="send"):
        self.ask(trouble={"app": app, "kind": kind, "step": step})

    def sent_to(self, address):
        sent = self.ask()["mail"]
        return [one["subject"] for one in sent["gmail"] + sent["outlook"] if one["to"] == address]


def add_site(page, address):
    button(page, "Add a site to contact").last.click()
    window = window_of(page, "Add a site to contact")
    box(window, "Recipient email").fill(address)
    box(window, "Specific source page").fill(f"https://{address.split('@')[1]}/guide")
    button(window, "Save site").click()
    expect(window).to_contain_text("“Why this fits their readers” is needed.")  # the box is named, and nothing is lost
    box(window, "Why this fits their readers").fill("Their readers run small shops and ask about labels.")
    button(window, "Save site").click()
    gone(window)
    expect(page.get_by_text(address).first).to_be_visible()


def ready(page, address, *, project=SLUG):
    """A contact with an approved draft, saved the way an assistant does it. Gives the contact as it is saved."""
    return page.evaluate("""async ([project, email, subject, body]) => {
        const found = async () => (await CB.work(project, 'prospects_list', {})).prospects.find(p => p.email === email);
        let p = await found();
        if (!p) {
            await CB.work(project, 'prospect_save', {recipientType: 'editor', email, sourceUrl: 'https://' + email.split('@')[1] + '/guide',
                readerFit: 'Their readers ask about labels.', asset: 'A label test', expected_revision: 0});
            p = await found();
        }
        const {draft} = await CB.work(project, 'draft_save', {prospectId: p.id, subject, body, expected_revision: p.draft ? p.draft.revision : 0});
        await CB.work(project, 'draft_approve', {prospectId: p.id, version: draft.version, expected_revision: draft.revision});
        await CB.work(project, 'contact_confirm', {prospectId: p.id, email, confirm: true});
        return found();
    }""", [project, address, SUBJECT, WORDS[address] + END])


def saved(page, address, *, project=SLUG):
    return next(p for p in page.evaluate("project => CB.work(project, 'prospects_list', {})", project)["prospects"] if p["email"] == address)


def outreach(page, base, project=SLUG):
    page.goto("about:blank")
    page.goto(f"{base}/app/#/p/{project}/outreach")
    expect(button(page, "Add a site to contact").first).to_be_visible()


def send_window(page, base, address, *, project=SLUG):
    """The Send window of one contact, as its page opens it."""
    outreach(page, base, project)
    page.evaluate("""async ([project, email]) => {
        const p = (await CB.work(project, 'prospects_list', {})).prospects.find(one => one.email === email);
        CB.citationOutreach.review(project, p, () => dispatchEvent(new Event('hashchange')));
    }""", [project, address])
    window = page.locator("dialog.send-dlg[open]")
    expect(window).to_contain_text(address)
    return window


def press(window, name):
    window.get_by_role("button", name=re.compile("^" + re.escape(name))).first.click()


def by_hand(page, base, mail):
    """Typed in by hand, from an empty box to a sent email. Gmail refuses once: the reason is said and the draft stays."""
    outreach(page, base)
    add_site(page, ANNA)
    # What is missing from a draft is said when it is saved, not at the yes.
    button(page, "Write draft anna-reads.example").click()
    window = window_of(page, "Edit outreach draft")
    box(window, "Subject").fill(SUBJECT)
    box(window, "Exact message").fill(GAP)
    button(window, "Save draft").click()
    window = window_of(page, "Saved, but not ready to send")
    expect(window).to_contain_text("Add a simple way to say no")
    button(window, "Edit draft").click()
    window = window_of(page, "Edit outreach draft")
    box(window, "Exact message").fill(GAP + END)
    button(window, "Save draft").click()
    gone(window)
    button(page, "Read and approve anna-reads.example").click()
    panel = page.get_by_role("dialog").last
    if "just tell me" not in panel.inner_text():  # opened before the list knew the new words: close it and look again
        page.keyboard.press("Escape")
        gone(panel)
        page.reload()
        button(page, "Read and approve anna-reads.example").click()
        expect(panel).to_contain_text("just tell me")
    button(panel, "Approve this exact draft").click()
    expect(panel).to_contain_text("Approved for this version")
    expect(panel).to_contain_text("This address was added by hand. Read it once more: " + ANNA)
    button(panel, "Yes, this address is right").click()
    expect(button(panel, "Yes, this address is right")).to_have_count(0)
    assert saved(page, ANNA)["citationVerified"] is True

    window = send_window(page, base, ANNA)
    press(window, "Connect Gmail for this project")
    page.get_by_role("link", name="Allow").click()
    expect(button(page, "Add a site to contact").first).to_be_visible(timeout=15_000)
    window = send_window(page, base, ANNA)
    expect(window).to_contain_text("0 of 5 emails sent today, all your projects together.")
    mail.spoil("gmail", "refuse")
    press(window, "Send this email to " + ANNA)
    expect(window).to_contain_text("Nothing was sent. Gmail")
    expect(window).not_to_contain_text("know if")
    assert not mail.sent_to(ANNA) and saved(page, ANNA)["draft"]["approved"]
    press(window, "Go back to the email")
    expect(window).to_contain_text("0 of 5 emails sent today")
    press(window, "Send this email to " + ANNA)
    expect(window).to_contain_text("Sent")
    assert mail.sent_to(ANNA) == [SUBJECT] and saved(page, ANNA)["outcome"] == "contacted"


def lost_answers(page, base, mail):
    """Nobody knows whether it went out: one question, no second email. Outlook can look for itself."""
    ready(page, BEN)
    window = send_window(page, base, BEN)
    mail.spoil("gmail", "lost")
    press(window, "Send this email to " + BEN)
    expect(window).to_contain_text(UNKNOWN)
    expect(window.get_by_role("button", name=re.compile("^Send"))).to_have_count(0)
    window = send_window(page, base, BEN)  # the page was closed: the same question, no second send
    expect(window).to_contain_text(UNKNOWN)
    press(window, "Yes, it was sent")
    expect(window).to_contain_text("Marked as sent.")
    press(window, "It was not sent. Undo")
    expect(window).to_contain_text(UNKNOWN)  # a moment after it was handed over nobody can know that
    press(window, "No, it did not go out")
    expect(window).to_contain_text("Look again in two minutes.")
    with two_minutes_later():
        press(window, "No, it did not go out")
        expect(window.get_by_role("button", name=re.compile("^Send this email"))).to_be_visible()
    assert mail.sent_to(BEN) == [SUBJECT]
    window = send_window(page, base, BEN)
    press(window, "Connect Outlook for this project")
    page.get_by_role("link", name="Allow").click()
    expect(button(page, "Add a site to contact").first).to_be_visible(timeout=15_000)

    ready(page, CARA)
    window = send_window(page, base, CARA)
    expect(window).to_contain_text("Outlook sends from owner@contoso.example.")
    mail.spoil("outlook", "silent")  # it never went out, but in the first two minutes Outlook could still be sending it
    press(window, "Send from Outlook to " + CARA)
    expect(window).to_contain_text(UNKNOWN)
    press(window, "Look in Outlook")
    expect(window).to_contain_text("Look again in two minutes.")
    assert not mail.sent_to(CARA) and mail.ask()["drafts"] == 1
    with two_minutes_later():
        press(window, "Look in Outlook")
        expect(window).to_contain_text("Nothing was sent. It was still in your Drafts, unsent.")
    assert not mail.sent_to(CARA) and mail.ask()["drafts"] == 0
    mail.spoil("outlook", "lost")  # it went out and only the answer got lost: Outlook's Sent Items say so
    press(window, "Send from Outlook to " + CARA)
    expect(window).to_contain_text("Sent")
    expect(window).not_to_contain_text("know if")
    assert mail.sent_to(CARA) == [SUBJECT]


def please_stop(page, base, mail):
    """One person says stop, one may have said it. The first is never written to again, the second waits for an answer."""
    ready(page, DAN)
    window = send_window(page, base, DAN)
    press(window, "Send from Outlook to " + DAN)
    expect(window).to_contain_text("Sent")
    mail.ask(reply={"from": CARA, "body": "Please stop emailing me."})
    mail.ask(reply={"from": DAN, "body": "We do not need more emails about labels, but who made the test?"})
    outreach(page, base)
    mail.spoil("outlook", "busy", step="read")
    card = page.get_by_role("region", name="Replies in Outlook").or_(page.locator("section", has_text="Replies in Outlook")).last
    button(card, "Check Outlook for replies").click()
    expect(card).to_contain_text(re.compile("not read yet|not answering"))
    expect(card).not_to_contain_text(re.compile("sign-in ended|Reconnect"))
    button(card, "Check Outlook for replies").click()
    asks = page.get_by_role("button", name="Answer this first dan-reads.example")
    expect(asks).to_be_visible(timeout=15_000)
    assert saved(page, CARA)["suppressed"] is True and not saved(page, DAN).get("suppressed")
    for address in (CARA, DAN):  # neither of them gets another email, whoever asks for it
        refused = page.evaluate("""async ([project, email, subject, body]) => {
            const p = (await CB.work(project, 'prospects_list', {})).prospects.find(one => one.email === email);
            try {
                const {draft} = await CB.work(project, 'draft_save', {prospectId: p.id, subject, body, expected_revision: p.draft.revision});
                await CB.work(project, 'draft_approve', {prospectId: p.id, version: draft.version, expected_revision: draft.revision});
                await CB.work(project, 'outreach_claim', {prospectId: p.id, version: draft.version, to: email, subject, body, confirm: true});
                return '';
            } catch (error) { return error.message; }
        }""", [SLUG, address, SUBJECT, "One more thing about your page. " + WORDS[address] + END])
        assert refused, address
    outreach(page, base)
    asks.click()
    panel = page.get_by_role("dialog").last
    expect(panel).to_contain_text("Did they ask you to stop?")
    button(panel, "Yes, never write again").click()
    expect(panel).not_to_contain_text("Did they ask you to stop?")
    assert saved(page, DAN)["suppressed"] is True
    assert mail.sent_to(CARA) == [SUBJECT] and mail.sent_to(DAN) == [SUBJECT]


def two_projects(page, base, mail):
    """The same person stands in a second project: said before anything is sent, and the day's count is one count."""
    page.evaluate("""slug => CB.tool('save_results', {project: slug, brand: {name: 'Second Shop', domain: 'second-shop.example'}})""", SECOND)
    ready(page, ANNA, project=SECOND)
    window = send_window(page, base, ANNA, project=SECOND)
    expect(window).to_contain_text(f"You already emailed this person from your project {NAME} on")
    expect(window).to_contain_text("of 5 emails sent today, all your projects together.")
    expect(window.get_by_role("button", name=re.compile("^Send this email"))).to_have_count(0)
    refused = page.evaluate("""async ([project, id]) => {
        const {to, subject, body, version} = await CB.work(project, 'outreach_prepare', {prospectId: id, version: (await CB.work(project, 'prospects_list', {}))
            .prospects.find(p => p.id === id).draft.version});
        return CB.work(project, 'outreach_claim', {prospectId: id, version, to, subject, body, confirm: true}).then(() => '', error => error.message);
    }""", [SECOND, saved(page, ANNA, project=SECOND)["id"]])
    assert NAME in refused, refused  # an assistant is told the same
    assert mail.sent_to(ANNA) == [SUBJECT]


def walk(browser):
    account, errors = Account(), []
    with citebase(account) as base, serve(SITE, PIGEON):
        page = open_page(open_device(browser, base, DEVICES["a computer"], errors), errors)
        mail = Mail(page, base)
        sign_in(page, base)
        new_project(page, base)
        by_hand(page, base, mail)
        two_projects(page, base, mail)
        lost_answers(page, base, mail)
        please_stop(page, base, mail)
        # A "no" is an answer of the website too. Anything else that went wrong is a fault.
        faults = [one for one in errors if not re.match(r"HTTP (409|503) \S+/api/(google|microsoft)/ ", one)
                  and not re.match(r'HTTP 400 \S+/api/actor/ .*"operation":"(draft_save|draft_approve|outreach_claim|outreach_release)"', one)]
        assert not faults, faults


if __name__ == "__main__":
    with sync_playwright() as playwright, open_browser(playwright) as chrome:
        walk(chrome)
        print("PASS emails: a missing box is named, a typed address is confirmed, a refusal keeps the draft, a lost answer is "
              "asked or looked up and never sent twice, a person in two projects is named first, and whoever said stop gets nothing more")
