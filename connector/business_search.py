"""The searches and questions of a buyer who does not know the business yet.

These questions go into a check that costs money, so a wrong one is worse than a missing one. They are built from what the
business is (business_category.py) together with its customers, place and competitors. The name of an offer is only used
when people shop for that thing itself: a service of a service business, a range of a shop, or software that ends in a
word such as 'builder'. A product's own name, a plan, a slogan or a general word never becomes a question.
"""
from __future__ import annotations

import re

import tools  # noqa: F401  (puts the shared scripts folder on the import path)
import business_category as category
import business_places as bp
import business_vocab as vocab
import site_words as sw
import work_onboarding as setup
from business_names import borrowed, is_generic, key_of

MAX_TOPICS = MAX_QUESTIONS = 10
MAX_OFFER_QUESTIONS = 5
MAX_WORDS = 5
_ODD = re.compile(r"[?!\"/|()\[\]{}<>:;+=#*@]|\d|\.\s|,")


def _in_a_sentence(name: str, proper: set[str] = frozenset()) -> str:
    """'Marmalades & Curds' -> 'marmalades and curds'. Names the site always writes with a capital keep it."""
    words = re.sub(r"\s*&\s*", " and ", re.sub(r"\s*\([^)]*\)", "", name)).split()
    return " ".join(w if sw.fold(w) in proper else bp.phrase(w) for w in words)


def _for_group(name: str) -> str:
    """'public sector' -> 'the public sector'."""
    return re.sub(r"^(?=[\w -]* (?:sector|industry|trade)$)(?!the )", "the ", _in_a_sentence(name))


def _stems(text: str) -> set[str]:
    return set(key_of(text).split()) - {"and"}


def _is_broad(name: str) -> bool:
    """'Travel', 'Corporate services' or 'Product & technical': whole fields, not something to look for by name."""
    return all(sw.fold(p) in vocab.BROAD or is_generic(p) for p in re.split(r"\s+and\s+|\s*&\s*", name) if p)


def _is_common(name: str, common: set[str]) -> bool:
    """True when the site writes every word in small letters somewhere, so none of them is a name it made up."""
    def known(word: str) -> bool:
        stem = word[:-1] if word.endswith("s") else word
        return len(word) < 3 or bool({word, stem, word + "s", stem[:-1] + "y" if stem.endswith("ie") else word} & common)
    return all(known(part) for word in name.split() for part in sw.fold(word.replace("-", " ").replace("'s", "")).split())


def _is_a_heap(name: str) -> bool:
    words = [w for w in name.split() if not w.endswith(("'s", "s'"))]
    return len(words) > 1 and "&" not in name and " and " not in name and all(w.endswith("s") for w in words)


def _shopped_for(offer: dict, kind: str, words_of: dict[str, set[str]]) -> bool:
    """Whether people look for this kind of thing by this name."""
    name, common = offer["name"], words_of["common"]
    words = sw.fold(name).split()
    if _ODD.search(re.sub(r"\([^)]*\)", "", name)) or not 1 <= len(name.split()) <= MAX_WORDS or is_generic(name) or borrowed(
            name) or _is_broad(name) or words[0] in vocab.COMMANDS - {"design", "plan", "call"} and len(words) > 1:
        return False
    if words[-1] in vocab.LINE_NAMES | vocab.FACETS or name.startswith("The ") or sw.CHATTY.search(name) or (
            offer["type"] != "service" and "of" in words):  # 'Gifts of making', 'Best of 2020'
        return False
    if kind not in ("software", "shop", "services", "local"):
        return False  # without knowing the kind of business, a menu of dishes and a price list look the same
    if kind == "software":
        last = category.singular(name.split()[-1])
        if "&" in name or "and" in words:
            return False  # two things at once: 'time reporting and analytics'
        return offer["type"] in ("feature", "product", "service") and len(words) > 1 and vocab.HEADS.get(last) == "software" \
            and not set(words[:-1]) & vocab.VERBS_FIRST and not set(words) & (vocab.SMALL_WORDS - vocab.COMMANDS) \
            and any(w not in vocab.WEAK for w in words[:-1]) and _is_common(name.rsplit(" ", 1)[0], common | vocab.OTHER_FIRMS)
    if offer["type"] == "service":
        return kind != "shop" and not (set(words) & words_of["proper"]) - vocab.OTHER_FIRMS  # a name the firm made up
    halves = re.split(r"\s*&\s*|\s+and\s+", name)
    if len(words) == 1 and not words[0].endswith("s") or _is_a_heap(name) or len(halves) > 1 and not all(
            half.endswith("s") for half in halves):  # 'planners and calendar' fits neither 'is' nor 'are'
        return False  # 'Coffee' is a whole field, 'Chutneys pickles relishes' a list
    plural = words[-1].endswith("s") and not words[-1].endswith("ss")
    if offer["type"] == "category" or offer["type"] == "product" and plural and not offer["price"].count(" / "):
        return _is_common(name, common)
    return False


def topics(offers: list[dict], kind: str, categories: list[dict], names: list[str], words: dict[str, set[str]], *,
           english: bool) -> list[str]:
    """What the business is, then the things people shop for by name. Short phrases, never the brand."""
    if english:
        named = [_search_words(o["name"], kind, words) for o in offers if _shopped_for(o, kind, words)]
    else:  # the word lists above are English, so only services and ranges count, and no product's own name
        named = [o["name"] for o in offers if o["type"] in ("service", "category") and len(o["name"].split()) <= MAX_WORDS]
        named = named or [o["name"] for o in offers if o["type"] == "product" and len(o["name"].split()) < 3
                          and not _ODD.search(o["name"])]
    found: dict[str, str] = {}
    for text in [c["phrase"] for c in categories] + named:
        if not _names_brand(text, names):
            found.setdefault(key_of(text), text)
    return list(found.values())[:MAX_TOPICS]


def _search_words(name: str, kind: str, words: dict[str, set[str]]) -> str:
    """An offer as people type it: 'Free Online Grammar Checker' -> 'grammar checker'."""
    parts = _in_a_sentence(name, words["proper"]).split()
    while len(parts) > 2 and parts[0].lower() in vocab.PRAISE | (vocab.LEFT_OUT if kind == "software" else frozenset()) and (
            parts[1].lower() != "and"):
        parts = parts[1:]
    return " ".join(parts)


def own_names(brand: str, others: list[str], host: str) -> list[str]:
    """Every way a question could name the business itself, small letters and no spaces last ('' when the address names
    another company, such as the platform the page is on)."""
    core = re.sub(r"\s+(?:app|analytics|editor|software|hq|ai|labs?|cloud|pro|technologies)$", "", brand, flags=re.I)
    return [n for n in (sw.fold(x) for x in (brand, *others, *([core] if len(core) >= 5 else []))) if len(n) > 2 or n and sw.UNSPACED.search(n)
            ] + [sw.site_label(host) if host else ""]


def _names_brand(text: str, names: list[str]) -> bool:
    folded, label = sw.apart(sw.fold(text)), names[-1]
    return any(sw.has(folded, n) for n in names) or len(label) > 6 and label in folded.replace(" ", "")


# ---------------------------------------------------------------- questions
def _the(place: str) -> str:
    return "the " + place if re.match(r"(?:United|Netherlands|Philippines|UAE|UK|US\b)", place) or re.search(
        r" (?:Area|Islands|Midlands|Highlands|District|Coast|Valley|Peninsula|Region|County Area)$", place) else place


def _where(business: dict) -> str:
    """' in Leeds' for a business people visit, ' in the United Kingdom' for one that serves a country, '' for the rest."""
    if business["kind"] in ("local", "school") and business["places"]:
        return f" in {_the(business['places'][0]['name'])}"
    if business["kind"] == "services" and business["country"]:
        return f" in {_the(business['country']['name'])}"
    return ""


def _from_category(phrases: list[str], business: dict, where: str) -> list[tuple[str, str, str]]:
    """Questions that name only the kind of business: who is best, for whom, and how to choose."""
    main = phrases[0]
    choose = (f"How do I choose the right {main}?", "awareness", main)
    if not where and {"local", "school"} & {business["kind"], vocab.HEADS.get(main.split()[-1].lower())}:
        return [choose]  # nobody looks for the best bakery of a whole country
    groups = [a["name"] for a in business["audiences"] if len(a["name"].split()) <= 3
              and not _stems(a["name"]) & _stems(main)][:2]
    rows = [(f"What is the best {main}{where}?", "consideration", main)]
    rows += [(f"Which {main} would you recommend for {_for_group(group)}?", "consideration", main) for group in groups]
    # A second phrase only when it says something new: 'scheduling system' next to 'scheduling software' does not.
    second = [p for p in phrases[1:] if p.rsplit(" ", 1)[0] != main.rsplit(" ", 1)[0] or " " not in main][:1]
    rows += [(f"What are the best {category.plural(other)}{where}?" if category.plural(other) != other
              else f"What is the best {other}{where}?", "consideration", other) for other in second]
    return [*rows, choose]


def _from_offers(named: list[tuple[str, str]], main: str, where: str) -> list[tuple[str, str, str]]:
    """Questions about one thing people shop for, worded so that singular and plural both read well."""
    rows = []
    for name, kind in named:
        last = category.singular(name.split()[-1])
        if kind == "service" and vocab.HEADS.get(last) in ("services", "local"):  # 'car accident lawyer'
            text = f"What {'is' if last == name.split()[-1].lower() else 'are'} the best {name}{where}?"
        elif kind == "service":
            if main and _stems(name) <= _stems(main):
                continue  # a GEO agency does GEO
            text = f"Which {main}{where} would you recommend for {name}?" if main else (
                f"Who would you recommend for {name}{where}?")
        elif setup.topic_parts(name)["plural"] or " and " in name:
            text = f"What are the best {name}{where}?"
        else:
            text = f"What is the best {name}{where}?"
        rows.append((text, "consideration", name))
    return rows


def _alone_reads_well(name: str) -> bool:
    """'web design' and 'boiler repair' say what is needed. One general word needs the kind of business beside it."""
    words = sw.fold(name).split()
    return len(words) > 1 or words[0] in vocab.TRADES and words[0] not in vocab.BROAD


def _how_to_choose(name: str, kind: str, business_kind: str) -> str:
    if business_kind == "software":
        return f"How do I choose the right {name}?"
    if kind == "service":
        return f"How do I choose the right person or company for {name}?"
    return f"What should I look for when buying {name}?"


def _best_known(named: list[tuple[str, str]]) -> list[tuple[str, str]]:
    """Work that people hire someone for comes first: 'web design' before 'shaping sprints'."""
    return sorted(named, key=lambda row: row[1] == "service" and sw.fold(row[0]).split()[-1] not in vocab.TRADES)


def questions(phrases: list[str], business: dict, categories: list[dict], names: list[str],
              words: dict[str, set[str]]) -> list[dict]:
    """Buyer questions in English that never name the brand. Fewer than asked for, or none, when too little is certain."""
    if (business["language"] or {}).get("code") != "en":
        return []
    where, kind = _where(business), business["kind"]
    mains = [c["phrase"] for c in categories if c["phrase"] in phrases]
    main = mains[0] if mains else ""
    sold = {_search_words(o["name"], kind, words): o["type"] for o in business["offers"]
            if _shopped_for(o, kind, words)}
    named = [(name, sold[name]) for name in phrases if name in sold]
    named = [(name, what) for name, what in named if what != "service" or where and (main or _alone_reads_well(name))
             or main and kind != "local"]
    first = _from_category(mains, business, where) if main else []
    if kind == "local" and not where:
        named = []  # a dish or a treatment is only looked for near by
    if main and main.split()[-1] in vocab.NOT_HIRED:
        named = []
    about = _from_offers(_best_known(named), main, "" if kind == "software" else where)
    rivals = [(f"What are the best alternatives to {r['name']}?", "consideration", r["name"]) for r in business["rivals"][:3]
              if sw.fold(r["name"]) not in sw.fold(main)]
    if named and not main:
        about.append((_how_to_choose(*named[0], kind), "awareness", named[0][0]))
    out: dict[str, dict] = {}
    for text, kind_of_question, topic in [*first, *about[:MAX_OFFER_QUESTIONS], *rivals]:
        if not _names_brand(text, names) and len(text) <= 160:
            out.setdefault(text.casefold(), {"prompt": text, "type": kind_of_question, "topic": topic})
    return list(out.values())[:MAX_QUESTIONS]
