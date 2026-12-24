"""Joins the finds of all pages into one short list: one row per offer, best first, and nothing half sure when enough is sure.

A page can hold hundreds of links and a site thousands, so exact repeats are joined through lookups first, and only the best
rows are compared letter by letter.
"""
from __future__ import annotations

import difflib
import re
import urllib.parse
from collections import Counter

from business_names import key_of

MAX_ROWS = 600  # rows kept after exact repeats are joined, best first
MAX_COMPARED = 200  # of those, how many are compared letter by letter
MAX_OFFERS = 12
ENOUGH = 3  # with this many strong finds, weak ones are not needed
SCHEMA, MENU, FOOTER, PRICED, CARD, HEADING = 5.0, 4.0, 3.6, 3.5, 3.2, 3.0
STRONG = FOOTER
QUOTA = {"category": 6, "product": 8, "service": 10, "feature": 6, "plan": 4}
ORDER = {"software": ("product", "service", "feature", "category", "plan"),
         "shop": ("category", "product", "service", "feature", "plan"),
         "": ("service", "product", "category", "feature", "plan")}


def path_of(url: str) -> str:
    return urllib.parse.urlsplit(url).path


def _counted(price: str) -> bool:
    return " / " in price or price.endswith(" once")


def _joined(kept: dict, row: dict) -> dict:
    """The more trusted find names the offer, the other fills in what it lacks."""
    name = kept["name"]
    if row["own"] and kept["weight"] < MENU and len(name.split()) == 1 and key_of(row["name"]).startswith(key_of(name) + " "):
        name = row["name"]  # 'Multiple' in a table is 'Multiple newsletters' everywhere else
    better = row["price"] and (not kept["price"] or _counted(row["price"]) and not _counted(kept["price"]))
    return {**kept, "name": name, "detail": kept["detail"] or row["detail"], "price": row["price"] if better else kept["price"],
            "seen": kept["seen"] | row["seen"], "own": kept["own"] or row["own"],
            "url": row["url"] if row["own"] and not kept["own"] else kept["url"] or row["url"]}


def _near(a: dict, b: dict) -> bool:
    """Two spellings of one offer: 'Sourdough loaf' and 'Sourdough loafs', or two names that share one page."""
    if (a["type"] == "plan") != (b["type"] == "plan"):
        return False
    ka, kb = a["key"], b["key"]
    if a["type"] != "plan" and a["url"] and a["url"] == b["url"] and path_of(a["url"]).strip("/") and (
            f"{kb} ".startswith(f"{ka} ") or f"{ka} ".startswith(f"{kb} ")):
        return True  # 'SEO' and 'SEO for manufacturers' that share one page are one service
    if min(len(ka), len(kb)) <= 5 or abs(len(ka) - len(kb)) > 3:
        return False
    return difflib.SequenceMatcher(None, ka, kb).ratio() >= 0.9


def _exact(rows: list[dict]) -> list[dict]:
    """One row per name and per page of its own, found by lookup."""
    out: dict[int, dict] = {}
    known: dict[tuple, int] = {}
    for row in sorted(rows, key=lambda r: -r["weight"]):
        plan, key = row["type"] == "plan", key_of(row["name"])
        marks = [(plan, "name", key)] + ([(plan, "page", row["url"].rstrip("/"))] if row["own"] and row["url"] else [])
        at = next((known[m] for m in marks if m in known), None)
        if at is None:
            at = len(out)
            out[at] = {**row, "key": key, "seen": {row["source"]}}
        else:
            out[at] = _joined(out[at], {**row, "seen": {row["source"]}})
        for mark in marks:
            known.setdefault(mark, at)
    return list(out.values())


def _one_per_colour(rows: list[dict]) -> list[dict]:
    """'Notebook - Fig', 'Notebook - Slate' and 'Notebook' are one notebook in three colours."""
    def base(row: dict) -> str:
        return row["name"].split(" - ")[0].strip() if row["type"] == "product" else ""
    count = Counter(key_of(name.split(" - ")[0]) for name in {r["name"] for r in rows if r["type"] == "product"})
    return [{**r, "name": base(r)} if base(r) and count[key_of(base(r))] > 1 else r for r in rows]


def merge(rows: list[dict]) -> list[dict]:
    """One row per offer, the most trusted finds first."""
    best = _exact(_one_per_colour(rows))[:MAX_ROWS]
    out: list[dict] = []
    for row in best[:MAX_COMPARED]:
        at = next((n for n, kept in enumerate(out) if _near(kept, row)), None)
        if at is None:
            out.append(row)
        else:
            out[at] = _joined(out[at], row)
    return out + best[MAX_COMPARED:]


def _enough(rows: list[dict], kind: str) -> list[dict]:
    """Drop what is only half sure once the site itself has given enough that is sure."""
    sold = [r for r in rows if r["type"] != "plan"]
    if sum(r["own"] and r["weight"] >= FOOTER - 0.3 for r in sold) >= ENOUGH:
        rows = [r for r in rows if r["own"] or r["source"] == "schema" or r["type"] == "plan" or r["price"]
                or r["weight"] >= MENU]
    if sum(r["weight"] >= STRONG for r in sold) >= ENOUGH:
        rows = [r for r in rows if r["weight"] >= PRICED or len(r["seen"]) > 1]
    if kind == "shop":  # a shop's 'Service' menu is help with an order
        rows = [r for r in rows if r["type"] != "service" or r["source"] == "schema" or r["price"]]
    elif kind:  # '/category/research' is a shelf of the blog here
        rows = [r for r in rows if not re.search(r"/(?:category|categories|topics?)/", path_of(r["url"]))]
    return rows


def choose(rows: list[dict], kind: str) -> list[dict]:
    kept = _enough(rows, kind)
    ranks = ORDER.get(kind, ORDER[""])
    # Within a type: things named in page data and menus first, then things with a price, in the site's own order.
    ordered = sorted(kept, key=lambda r: (ranks.index(r["type"]), -r["weight"]))
    ranges = sum(r["type"] == "category" for r in kept)
    quota = {**QUOTA, "product": 4} if ranges >= ENOUGH else QUOTA  # ranges say more about a shop than single things
    out, used = [], dict.fromkeys(QUOTA, 0)
    for row in ordered:
        if used[row["type"]] < quota[row["type"]]:
            used[row["type"]] += 1
            out.append({**row, "price": ""} if row["type"] == "feature" else row)  # a price beside a feature is a plan's
    plans = [r for r in out if r["type"] == "plan"]
    return [r for r in out if r["type"] != "plan"][:MAX_OFFERS - len(plans)] + plans


def same_thing_in_places(rows: list[dict]) -> tuple[list[dict], list[str]]:
    """'Plumber in Leeds', 'Plumber in York' and 'Plumber in Hull' are one offer in three places."""
    groups: dict[str, list[tuple[dict, str]]] = {}
    for row in rows:
        match = re.fullmatch(r"(.{3,60}?) (?:in|near|à|en|in der) ([^\W\d_][\w .'-]{1,40})", row["name"])
        if match and match[2][0].isupper():
            groups.setdefault(key_of(match[1]), []).append((row, match[2]))
    repeated = {k: v for k, v in groups.items() if len({place for _, place in v}) >= 3}
    gone = {id(row) for items in repeated.values() for row, _ in items[1:]}
    firsts = {id(items[0][0]): re.split(r" (?:in|near|à|en|in der) ", items[0][0]["name"])[0]
              for items in repeated.values()}
    kept = [{**r, "name": firsts.get(id(r), r["name"])} for r in rows if id(r) not in gone]
    return kept, [place for items in repeated.values() for _, place in items]
