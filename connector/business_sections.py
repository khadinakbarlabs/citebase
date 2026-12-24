"""Offers read from the body of a page: its headline, the headings under 'Our services', price lists and price plans."""
from __future__ import annotations

import re

import tools  # noqa: F401  (puts the shared scripts folder on the import path)
import business_vocab as vocab
import site_prices
import site_words as sw
from business_merge import HEADING, MENU, PRICED, path_of
from business_places import is_audience
from business_names import PLAN_WORDS, borrowed, calm, row, tidy_name, usable
from site_business import COMPARE

TYPE_OF = {"product": "product", "category": "category", "service": "service", "solution": "service",
           "feature": "feature"}
ON_REQUEST = re.compile(r"\b(?:custom|contact|talk to|let'?s talk|get in touch|on request|tailored|quote|auf anfrage|"
                        r"sur devis|sur mesure)\b", re.I)
# Parts of a home page that talk about other things than what is sold.
_ASIDE = re.compile(r"\b(?:testimonials?|customers?|clients?|trusted|loved|stories|story|stud(?:y|ies)|news|blog|latest|"
                    r"articles?|insights|questions|faqs?|how it works|how we work|steps?|process|team|people|experts|partners?|"
                    r"integrat\w+|connect\w*|works with|awards?|press|results|numbers|stats|why|values|reviews?|said|says?|"
                    r"careers?|events?|offices?|locations?|resources|learn\w*|guides?|success|difference|community|"
                    r"industries|built for|who we|made for|designed for|for you|for every|"
                    r"get started|start(?:ed|ing)?|popular|featured|example\w*|templates?|use cases?)\b", re.I)
MIN_SECTIONS = 4
MIN_GROUP = 3


def from_listings(page: dict, brand: str, titles: dict[str, str]) -> list[dict]:
    """A page that lists four or more priced things is a range of a shop, whatever its address looks like."""
    facts = page["facts"]
    priced = {sw.fold(x["name"]) for x in facts["cards"] if x["price"]} | {sw.fold(x["text"]) for x in facts["blocks"]
                                                                           if x["price"]}
    if len(priced) < 4 or page["role"] == "plan" or page["depth"] == 0:
        return []
    name = tidy_name(titles.get(page["url"].rstrip("/")) or next(iter(page["h1"]), ""))
    return [row(name, "category", PRICED, "page", url=page["url"], own=True)] if usable(
        name, brand, words=4) and not is_shelf_label(name) and not sw.SEASON.match(name) else []


def is_shelf_label(name: str) -> bool:
    """'Brew format', 'Holiday' and 'Shop by size' sort the goods, they are not the goods."""
    words = sw.fold(name).split()
    return bool(words[-1] in vocab.FACETS or all(w in vocab.SEASONS | vocab.GENERIC for w in words))


def from_own_page(page: dict, brand: str) -> list[dict]:
    """The headline of a page that sits in a products, services or features folder."""
    path = path_of(page["url"])
    kind, below = sw.folder_kind(path)
    heading = next((b for b in page["facts"]["blocks"] if b["level"] == 1), None)
    if kind not in ("product", "category", "service", "feature") or not below or not heading or sw.ARTICLE_PATH.search(
            path) or COMPARE.search(path) or not usable(tidy_name(heading["text"]), brand, words=9 if kind in (
                "product", "category") else 5) or kind in ("service", "feature") and sw.CHATTY.search(heading["text"]):
        return []
    return [row(heading["text"], TYPE_OF[kind], HEADING, "page", detail=page["description"],
                price=page["facts"]["price"] or heading["price"], url=page["url"], own=True)]


def from_sections(page: dict, brand: str, software: bool) -> list[dict]:
    """Headings under 'Our services' (or on the services page itself). One lone heading is not a list, so it needs company."""
    if sw.ARTICLE_PATH.search(path_of(page["url"])):
        return []
    kind, below = sw.folder_kind(path_of(page["url"]))
    page_kind = kind if kind in sw.SELLING and not below else ""
    groups: dict[tuple, list[dict]] = {}
    lists = {r["section"] for r in page["facts"]["rows"]}  # 'Bread' above a price list is a heading, not something sold
    for block in page["facts"]["blocks"]:
        if block["text"] in lists:
            continue
        section = sw.group_of(block["section"])
        sold = section if section in sw.SELLING else page_kind if block["level"] >= 2 and not (section
            or sw.fold(block["section"]) in sw.NOISE or _ASIDE.search(block["section"])) else ""
        if software and sold != "feature" and not block["price"]:
            continue
        if sold and _reads_as_name(block, brand) and not (software and borrowed(tidy_name(block["text"]))):
            found = row(block["text"], "feature" if sold == "solution" and software else TYPE_OF[sold], PRICED
                        if block["price"] else HEADING, "page", detail=_first_sentence(block["after"]),
                        price=block["price"], url=block["url"] or page["url"], own=bool(block["url"]))
            groups.setdefault((block["section"], block["level"]), []).append(found)
    return [r for rows in groups.values() if len(rows) >= 2 for r in rows]


def _reads_as_name(block: dict, brand: str) -> bool:
    """A heading with a price or its own page can be longer. Without either it must be short and not a sentence."""
    backed, name = bool(block["price"] or block["url"]), tidy_name(block["text"])
    return usable(name, brand, words=8 if block["price"] else 5 if backed else 4) and (bool(block["price"])
        or not sw.CHATTY.search(name) and "," not in name)


def _first_sentence(text: str) -> str:
    sentence = re.split(r"(?<=[.!?])\s", text, maxsplit=1)[0]
    return sentence if len(sentence.split()) >= 3 and sentence[-1:] in ".!。" and not site_prices.read(
        sentence)[0] else ""


def from_home(page: dict, brand: str, kind: str, common: set[str]) -> list[dict]:
    """The main sections of a home page without a products or services menu: at least four short names, each explained in a line
    of its own, in groups of three or more. A group that mostly holds other things (people, slogans) is left out whole."""
    groups: dict[tuple, list[dict]] = {}
    for block in page["facts"]["blocks"]:
        groups.setdefault((block["section"], block["level"]), []).append(block)
    out: list[dict] = []
    for (section, level), blocks in groups.items():
        if level < 2 or len(blocks) < MIN_GROUP or _ASIDE.search(section) or sw.group_of(section) in ("compare", "audience",
                                                                                                        "place", "plan"):
            continue
        named = [b for b in blocks if _is_section_name(b, brand, common)]
        customers = sum(is_audience(tidy_name(b["text"])) for b in blocks)
        if len(named) >= MIN_GROUP and len(named) >= 0.7 * len(blocks) and customers < len(blocks) / 2:
            out += [row(calm(b["text"]), "feature" if kind == "software" else "service", HEADING + 0.1, "page",
                        detail=_first_sentence(b["after"]), url=b["url"] or page["url"], own=bool(b["url"])) for b in named
                    if not borrowed(tidy_name(b["text"]))]
    return out if len(out) >= MIN_SECTIONS else []


def _is_section_name(block: dict, brand: str, common: set[str]) -> bool:
    name = tidy_name(block["text"])
    words = [w for w in sw.fold(name).split() if len(w) > 2]
    known = [w for w in words if w in common or w + "s" in common or w.rstrip("s") in common]
    explained = len(block["after"].split()) >= 4 or bool(block["url"])
    # A single word the site never writes in small letters is a person or a customer, not something sold.
    return explained and len(name.split()) <= 4 and _reads_as_name({**block, "url": "", "price": ""}, brand) and (
        len(words) > 1 or bool(known))


def from_price_rows(page: dict, brand: str, kind: str) -> list[dict]:
    """Price-list lines. Delivery fees and plan limits are not offers, so pricing pages of software are read elsewhere."""
    rows = [r for r in page["facts"]["rows"] if usable(tidy_name(r["name"]), brand, words=8)]
    if len(rows) < 2 or kind == "software" or page["role"] == "plan" and kind == "shop":
        return []
    return [row(r["name"], "service" if sw.group_of(r["section"]) == "service" or kind == "services" else "product",
                PRICED, "page", price=r["price"], url=page["url"]) for r in rows]


def from_plans(page: dict, brand: str) -> list[dict]:
    """Named plans with a price beside them, on a pricing page or under a 'Pricing' heading."""
    found = []
    for block in page["facts"]["blocks"]:
        if page["role"] != "plan" and sw.group_of(block["section"]) != "plan":
            continue
        name, known = tidy_name(block["text"]), sw.fold(re.sub(r"\bplans?\b", "", block["text"],
                                                               flags=re.I)) in PLAN_WORDS
        asks = bool(ON_REQUEST.search(block["after"][:160]))
        if usable(name, brand, words=4, plan=True) and (block["price"] or known and asks):
            found.append((known, " / " in block["price"], row(name, "plan", MENU, "page", price=block["price"],
                                                              url=page["url"])))
    named = any(known for known, _, _ in found)
    return [r for known, repeated, r in found if known or repeated and (named or len(found) >= 2)]


def from_items(page: dict, brand: str) -> list[dict]:
    """On one maker's page of a shared site: headings with a price beside them."""
    return [row(b["text"], "product", PRICED, "page", price=b["price"], url=b["url"] or page["url"], own=bool(b["url"]))
            for b in page["facts"]["blocks"] if b["price"] and b["level"] > 1 and usable(tidy_name(b["text"]), brand,
                words=9)]
