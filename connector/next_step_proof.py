"""Why a next step matters, in short lines from what is saved: the question you lose, who is named instead, the page AI quoted,
the pages a problem is on, the draft that waits. A line without something saved behind it is not made, and nothing is guessed.

A line is {"kind": "question" | "rival" | "page" | "seen" | "draft", "label": ..., "text": ..., "url"?: ...}."""
from __future__ import annotations

from collections import Counter, defaultdict
from urllib.parse import urlsplit

import fact_checks
import insights
from insights import brand_scope

MOST = 4  # lines for one next step
NAMED_PAGES = 2
EDITS = (("after_title", "title"), ("after_description", "description"))  # a technical check only looks: nothing is written for it


def line(kind: str, label: str, text: str, url: str = "") -> dict:
    return {"kind": kind, "label": label, "text": text, **({"url": url} if url else {})}


def _short(url: str) -> str:
    parts = urlsplit(url)
    return (parts.netloc.removeprefix("www.") + parts.path).rstrip("/")


def _path(url: str) -> str:
    return urlsplit(url).path or "/"


def _of(count: int, total: int) -> str:
    return f"in {count} of {total} answer{'s' if total != 1 else ''}"


def _named(rows: list[dict], mine: set[str]) -> dict | None:
    """The rival most of these answers name. Level: the first by name, so the line does not jump between two visits."""
    names = (insights._round_board(rows, mine) or {}).get("rivals") or {}
    if not names:
        return None
    name, count = min(names.values(), key=lambda entry: (-entry[1], entry[0].lower()))
    beside = any(insights._truthy(row.get("mentioned")) for row in rows)  # you were named too, only not recommended
    return line("rival", "Also named" if beside else "Named instead", f"{name}, {_of(count, len(rows))}.")


def _quoted(rows: list[dict], safe, wanted) -> tuple[str, int] | None:
    """The page most of these answers quote. `safe` drops a link with somebody's address or a sign-in in it."""
    pages = Counter(url for row in rows for url in set(fact_checks.safe_evidence_urls(row.get("cited_urls"))) if wanted(url))
    for url, count in sorted(pages.items(), key=lambda pair: (-pair[1], pair[0])):
        if safe(url):
            return url, count
    return None


def _question(finding, rows, safe, plain, is_own, mine) -> list[dict]:
    total = len(rows)
    page = _quoted(rows, safe, lambda url: not is_own(url))
    said = f"“{plain(finding['question'])}” 0 of {total} answer{'s recommend' if total != 1 else ' recommends'} you."
    return [line("question", "The question you lose", said), _named(rows, mine),
            line("page", "The page AI quotes", f"{_short(page[0])}, {_of(page[1], total)}.", page[0]) if page else None]


def _site(finding, rows, safe, mine) -> list[dict]:
    site, total = finding["site"], len(rows)
    page = _quoted(rows, safe, lambda url: insights._host(url) == site)
    said = f"{total} answers quote {site} and name a competitor, not you."
    return [line("seen", "Seen in the answers", said), _named(rows, mine),
            line("page", "The page AI quotes", _short(page[0]), page[0]) if page else None]


def of_findings(findings: list[dict], data: dict, safe, plain) -> list[dict]:
    """The findings of the newest AI check and of the search report with their proof. `plain` takes addresses and phone numbers out of a text. The answers are gone through once, not once per finding."""
    asked = {f["prompt_id"] for f in findings if f.get("prompt_id")}
    sites = {f["site"] for f in findings if f.get("site")}
    brand = data["meta"].get("brand") or {}
    is_own = brand_scope.own_links(brand)
    mine = {brand_scope.key(name) for name in (brand.get("name"), *(brand.get("aliases") or [])) if name}
    buying = {q["prompt_id"] for q in data["panel"] if q.get("type") in insights.BUYING}
    by_question, by_site = defaultdict(list), defaultdict(list)
    for row in data["runs"]:
        if row["prompt_id"] in asked and not insights._truthy(row.get("unjudged")):
            by_question[row["prompt_id"]].append(row)
        if (sites and row["prompt_id"] in buying and not insights._truthy(row.get("mentioned"))
                and not insights._truthy(row.get("recommended")) and insights.named_rivals(row.get("competitors"))):
            for site in sites & {insights._host(d) for d in insights._items(row.get("cited_domains"))}:
                by_site[site].append(row)

    def proof(finding):
        if finding["channel"] == "search":
            return [line("seen", "Seen in Google", f"Shown {finding['observations']:,} times for this search, with few clicks.")]
        if by_question.get(finding.get("prompt_id")):
            return _question(finding, by_question[finding["prompt_id"]], safe, plain, is_own, mine)
        return _site(finding, by_site[finding["site"]], safe, mine) if by_site.get(finding.get("site")) else []
    return [{**f, **with_lines(proof(f))} for f in findings]


def of_problem(problem: dict, pages: list[str]) -> list[dict]:
    """The pages a site problem is on. The check says how many there are; it names only the first ones."""
    if not pages:
        return []
    count = problem.get("pages") if type(problem.get("pages")) is int and problem["pages"] > len(pages) else len(pages)
    named = list(dict.fromkeys(_path(page) for page in pages))[:NAMED_PAGES]
    more = count - len(named)
    where = ", ".join(named) + (f" and {more} more" if more else "") if more or len(named) < 2 else " and ".join(named)
    return [line("page", "Where", f"{count} page{'s' if count != 1 else ''}: {where}.", pages[0] if count == 1 else "")]


def of_action(action: dict, noted: str, found: list[dict]) -> list[dict]:
    """A to-do: the wording that waits for a yes first, then why its finding was one, or what was noted with it."""
    ready = [name for key, name in EDITS if action.get(key)]
    draft = None
    if ready and action.get("page_url"):
        names = " and ".join(ready) if len(ready) < 3 else ", ".join(ready[:-1]) + " and " + ready[-1]
        draft = line("draft", "Draft", f"A new {names} for {_path(action['page_url'])} {'is' if len(ready) == 1 else 'are'} written.")
    noted = " ".join(noted.replace("[link]", " ").split())  # an address that was taken out leaves no mark
    label = "What you noted" if (action.get("finding_id") or "manual/").startswith("manual/") else "What was seen"
    return [draft, *(found or ([line("seen", label, noted)] if noted else []))]


def with_lines(lines: list[dict | None]) -> dict:
    """{"proof": [...]} to add to an item, or nothing: an item without proof has no such field."""
    kept = [row for row in lines if row][:MOST]
    return {"proof": kept} if kept else {}
