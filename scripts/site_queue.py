"""The order in which a site check reads pages (used by site_audit.py).

Pages that sell (pricing, comparison) and pages that explain the business (about, products, services) are read before the
rest, in turns, so a small page limit still covers both. It only changes the order: every page still passes the crawl's own
limits, robots rules and address checks.
"""
from __future__ import annotations

import heapq
import re
import urllib.parse
from collections import deque

from site_business import link_group
from site_words import ABOUT, ARTICLE_PATH, CONTACT, fold, folder_kind, page_role

MAX_MONEY = 10
MAX_BUSINESS = 12
LANGUAGE_HOME = re.compile(r"^/[a-z]{2}(?:[-_][a-z]{2})?(?:/[a-z]{2})?(?:/|$)", re.I)
_TRANSLATED = re.compile(r"^/(de|fr|es|nl|pt|pl|sv|da|nb|fi|tr|ja|ko|zh|ru|cs|ar|he|hu|ro|en)(?:[-_][a-z]{2})?(?:/|$)", re.I)
MAX_SINGLE_OFFERS = 6  # pages about one product or service: a few show the pattern, the rest wait their turn


def translated(url: str, lang: str) -> bool:
    """Whether the address is a copy in another language than the start page: '/de/preise' on a site in English."""
    found = _TRANSLATED.match(urllib.parse.urlsplit(url).path)
    return bool(found and re.match(r"[a-z]{2}\b", lang or "", re.I) and found[1].lower() != lang[:2].lower())


def explains_business(url: str, start: str) -> int:
    """1 to 3 for pages that say what the business is or sells (1 = read soonest), 0 for the rest."""
    parts, home = urllib.parse.urlsplit(url), urllib.parse.urlsplit(start)
    path = parts.path
    depth = len([p for p in path.split("/") if p])
    if home.path.strip("/") and LANGUAGE_HOME.match(home.path):  # '/en/' is the front page of the English site
        home = home._replace(path="/")
        depth = len([p for p in LANGUAGE_HOME.sub("/", path, count=1).split("/") if p])
    if home.path.strip("/") and path.startswith(home.path.rstrip("/") + "/"):
        return 1  # the check started on one page of a shared site: its own sub-pages come first
    if not depth:
        return int(bool(home.path.strip("/")))  # a check that started deeper still reads the home page
    if parts.query or depth > 4:
        return 0
    kind, below = folder_kind(path)
    if kind in ("product", "category", "service", "solution", "feature", "audience", "place") and not below:
        return 1
    if page_role(path):
        return 1 if fold(path.rsplit("/", 1)[-1]) in ABOUT | CONTACT and depth <= 2 else 2
    return 3 if kind in ("product", "category", "service", "feature") and below == 1 else 0


def offered_links(page: dict) -> set[str]:
    """Pages a menu lists under Products, Services or Features, whatever their address looks like."""
    menu = (page.get("business") or {}).get("menu") or []
    return {link["url"] for link in menu if link_group(link) in ("product", "category", "service", "feature")
            and not ARTICLE_PATH.search(urllib.parse.urlsplit(link["url"]).path)}


class ReadingOrder:
    def __init__(self, first: str) -> None:
        self.rest: deque[str] = deque([first])
        self.money: deque[str] = deque()
        self.business: list[tuple[int, int, str]] = []
        self.jumped = {"money": 0, "business": 0, "single": 0}
        self.turn = 0

    def __bool__(self) -> bool:
        return bool(self.rest or self.money or self.business)

    def add(self, url: str, *, money: bool, pricing: bool, explains: int) -> None:
        """`explains` is explains_business(): 1 to 3, 0 when the page says nothing about the business."""
        single = explains == 3
        if money and self.jumped["money"] < MAX_MONEY:
            self.jumped["money"] += 1
            (self.money.appendleft if pricing else self.money.append)(url)  # prices before comparisons
        elif explains and self.jumped["business"] < MAX_BUSINESS and not (single
                                                                          and self.jumped["single"] >= MAX_SINGLE_OFFERS):
            self.jumped["business"] += 1
            self.jumped["single"] += single
            heapq.heappush(self.business, (explains, self.jumped["business"], url))
        else:
            self.rest.append(url)

    def next(self) -> tuple[str, bool]:
        """(address, whether it jumped the queue)."""
        self.turn += 1
        if self.money and (self.turn % 2 == 0 or not self.business):
            return self.money.popleft(), True
        if self.business:
            return heapq.heappop(self.business)[2], True
        return self.rest.popleft(), False
