"""Reads up to four addresses of a site at the same time (used by site_audit.py).

The reads go in fixed rounds: a round is picked first, read together, and handled in the order it was picked, so the same
site gives the same result every time. It only decides what runs side by side. Every read still goes through the crawl's own
functions, with their address checks, size limits and timeouts.
"""
from __future__ import annotations

import time
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor

ROUND = 4
MAX_TIMED_ALONE = 3  # slow pages read once more, one by one


def together(jobs: list[Callable]) -> list:
    """The answer of each job, in the order given. At most ROUND run at once, and a round ends before the next begins."""
    if len(jobs) < 2:
        return [job() for job in jobs]
    answers: list = []
    with ThreadPoolExecutor(ROUND) as pool:
        for at in range(0, len(jobs), ROUND):
            answers += pool.map(lambda job: job(), jobs[at:at + ROUND])
    return answers


def next_round(queue, seen: set[str], room: int) -> list[tuple[str, bool]]:
    """[(address, whether it jumped the queue)] for the next round, never more than the page limit still allows."""
    batch: list[tuple[str, bool]] = []
    while queue and len(batch) < min(ROUND, room):
        url, priority = queue.next()
        if url not in seen:
            seen.add(url)
            batch.append((url, priority))
    return batch


def timed_alone(pages: list[dict], read: Callable, is_slow: Callable, deadline: float | None = None) -> list[dict]:
    """The pages with fair times. Four reads at once can make a quick server look slow, and that is not the site's fault.

    Pages that seemed slow are read once more on their own, three at most, and the shorter time counts. When all of those are
    quick on their own, the times of the other slow pages say nothing about the site and are left out."""
    slow = [p for p in pages[1:] if is_slow(p)]  # the first page was read on its own already
    fair: dict[str, dict] = {}
    for page in slow[:MAX_TIMED_ALONE]:
        if deadline is not None and time.monotonic() > deadline:
            break
        answer = read(page["final_url"])
        if answer.get("status") == page.get("status"):
            fair[page["url"]] = {k: min(page[k], answer[k]) for k in ("ms", "ttfb_ms")
                                 if isinstance(page.get(k), int) and isinstance(answer.get(k), int)}
    if fair and not any(is_slow(p | fair[p["url"]]) for p in slow if p["url"] in fair):
        fair |= {p["url"]: {"ms": None, "ttfb_ms": None} for p in slow if p["url"] not in fair}
    return [{**p, **fair.get(p["url"], {})} for p in pages]
