"""The browser of a walk-through, and a picture of every open page when a walk-through fails.

CITEBASE_BROWSER_CHANNEL chooses the browser: the installed Chrome by default, firefox, or webkit for Safari's engine, which
is in every browser on an iPhone (CITEBASE_BROWSER_PATH: another copy of it than Playwright's own). CITEBASE_FAILURES names
the folder for the pictures; GitHub keeps that folder when a walk-through is red, and its log says what each page showed.
"""
from contextlib import contextmanager
import os
from pathlib import Path
import sys
import time

CHANNEL = os.environ.get("CITEBASE_BROWSER_CHANNEL", "chrome")
USUAL_WORK = 0.12  # seconds that _work() takes on a computer that does nothing else
IN_THE_LOG = 1500  # characters of a page's words that the log of a red walk-through shows


def _work():
    """A fixed piece of work, in seconds."""
    start = time.perf_counter()
    sum(n * n for n in range(2_000_000))
    return time.perf_counter() - start


def times_slower():
    """How much slower this computer is right now than an idle one. The limits for a time grow with it, never shrink."""
    return max(1.0, sorted(_work() for _ in range(5))[2] / USUAL_WORK)


def _keep_pictures(contexts):
    folder, walk = Path(os.environ["CITEBASE_FAILURES"]), Path(sys.argv[0]).stem.removesuffix("_journey")
    folder.mkdir(parents=True, exist_ok=True)
    for number, page in enumerate((page for context in contexts for page in context.pages), 1):
        try:
            page.screenshot(path=str(folder / f"{walk}-{number}.png"), full_page=True, timeout=10_000)
            shown = page.inner_text("body", timeout=3000)
            (folder / f"{walk}-{number}.txt").write_text(page.url + "\n\n" + shown, encoding="utf-8")
            print(f"Page {number} was {page.url} and showed: {' | '.join(shown.split(chr(10)))[:IN_THE_LOG]}", flush=True)
        except Exception as error:  # a page that cannot be drawn must never hide the real failure
            print(f"No picture of page {number}: {error}")


@contextmanager
def pictures_on_failure(contexts):
    """`contexts()` gives the browser contexts that are open when it fails."""
    try:
        yield
    except Exception as error:
        # JourneyComplete is how a walk-through that covers one part says that it is done.
        if os.environ.get("CITEBASE_FAILURES") and type(error).__name__ != "JourneyComplete":
            _keep_pictures(contexts())
        raise


@contextmanager
def open_browser(playwright):
    if CHANNEL in ("webkit", "firefox"):
        browser = getattr(playwright, CHANNEL).launch(executable_path=os.environ.get("CITEBASE_BROWSER_PATH"))
    else:
        browser = playwright.chromium.launch(channel=CHANNEL)
    with pictures_on_failure(lambda: browser.contexts):
        yield browser


def unanswered(error):
    """Safari's engine on Linux calls every question that gets no answer an error of the page, also when a walk cut the line
    or left the page. The website only asks itself, so no other website ever refuses an answer here."""
    return CHANNEL == "webkit" and str(error).endswith(" due to access control checks.")
