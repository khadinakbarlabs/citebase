"""What a business is, in the words its own pages use: 'scheduling software', 'content marketing agency', 'bakery'.

The answer goes into questions that cost money to ask, so a phrase only counts when it ends in a noun that names a kind of
business (business_vocab.HEADS), when the words in front of it belong to it, and when a strong place says so: the home
page's title, headline or description, or a sentence such as 'Acme is a ...'. No such phrase means no answer.
"""
from __future__ import annotations

import re

import tools  # noqa: F401  (puts the shared scripts folder on the import path)
import business_places as bp
import business_vocab as vocab
import site_words as sw

_IN_CAPITALS = {"api", "crm", "cms", "erp", "sdk"}
ENOUGH = 3.0  # points a phrase needs before it is used
MAX_BEFORE = 3  # words in front of the noun
TITLE, HEADLINE, DESCRIPTION, SAYS_IT_IS, TYPE, ELSEWHERE, PARAGRAPH = 4.0, 3.0, 3.0, 3.0, 4.0, 1.0, 1.5
PLURAL_COST = 1.5  # 'law firms' on a page mostly means the customers
_TOKEN = re.compile(r"[^\W_][\w&'’+-]*(?:\.[a-z]{2,3}\b)?|&|[^\w\s]", re.I)
_SAYS = re.compile(r"(?:\b(?:is|are|we're|as|call(?:ed)?)|’re)\s+(?:an?|the|one of the|your)\s+\W*$", re.I)
_PEOPLE = {"we", "who", "you", "they", "i"}
_CALLED = {"bakehouse": "bakery", "patisserie": "bakery", "boulangerie": "bakery"}  # names a bakery gives itself
_WORD = re.compile(r"(?=.*[^\W\d_])[\w+'’-]+")


def singular(word: str) -> str:
    low = word.lower().replace("’", "'")
    if low in vocab.HEADS or low.endswith(("ss", "us", "is", "ics")):
        return low
    for end, new in (("ies", "y"), ("ches", "ch"), ("shes", "sh"), ("sses", "ss"), ("xes", "x"), ("s", "")):
        if low.endswith(end) and len(low) > len(end) + 2:
            return low[:-len(end)] + new
    return low


def _tidy(word: str) -> str:
    return word.lower().strip("'’").replace("’", "'")


def _before(tokens: list[str], at: int, limit: int = MAX_BEFORE) -> tuple[list[str], int]:
    """(the words that belong to the noun at `at`, the place where they stop)."""
    words: list[str] = []
    place = at - 1
    while place >= 0 and len(words) < limit:
        word = _tidy(tokens[place])
        if not _WORD.fullmatch(tokens[place]) or word in vocab.SMALL_WORDS or word in vocab.PRAISE or word.endswith(
                ("'s", "est", "ly", "-style", "-like", "-based")) and word not in ("assembly", "supply", "family"):
            break
        words.insert(0, tokens[place])
        place -= 1
    return words, place


def _someone_elses(tokens: list[str], place: int) -> bool:
    """Whether the words before a phrase make it somebody else's: 'for small law firms', 'your booking app'."""
    while place >= 0 and _tidy(tokens[place]) in vocab.PRAISE | {","}:
        place -= 1
    return place >= 0 and _tidy(tokens[place]) in vocab.SOMEONE_ELSES


def _goes_on(tokens: list[str], at: int) -> bool:
    """Whether the noun is only the start of a longer name: 'restaurant marketing', 'app downloads'."""
    after = tokens[at + 1] if at + 1 < len(tokens) else ""
    low = _tidy(after)
    return bool(_WORD.fullmatch(after)) and low not in vocab.AFTER_OK and not low.endswith(("ing", "ed")) or low in (
        "marketing", "consulting", "advertising", "training", "pricing", "hosting", "engineering")


def _phrases(tokens: list[str], at: int) -> list[list[str]]:
    """The noun at `at` with its words. 'Email marketing and newsletter platform' is two kinds of platform."""
    words, stop = _before(tokens, at)
    if words and stop > 0 and tokens[stop].lower() in ("and", "&"):
        others, _ = _before(tokens, stop)
        if len(words) == 1 and len(others) == 1:
            return [[*others, "and", *words]]
        if others and singular(others[-1]) not in vocab.HEADS:
            return [words, others]
    return [words]


def _fits(words: list[str], noun: str) -> list[str]:
    """The words that belong in the phrase, or [] when they say nothing about the trade."""
    if noun == "alternative":  # 'Google Analytics alternative' says what it does, 'leather alternatives' are shoes
        return words if any(sw.fold(w) in vocab.OTHER_FIRMS for w in words) else []
    while len(words) > 1 and _tidy(words[0]) in vocab.LEFT_OUT:
        words = words[1:]  # 'online form builder' is a form builder
    if any(_tidy(w) in vocab.SEASONS for w in words):
        return []
    clear = [w for w in words if _tidy(w) not in vocab.WEAK and _tidy(w) != "and" and sw.fold(w) not in vocab.OTHER_FIRMS]
    left = [w for w in words if _tidy(w) not in vocab.LEFT_OUT]
    # 'digital product studio' is clear although neither word is on its own. 'Small business app' is not.
    firm = vocab.HEADS[noun] == "services" and noun not in vocab.TRADESPEOPLE
    return words if clear or firm and len(left) >= 2 else []


def _own_names(brand: str, label: str = "") -> re.Pattern | None:
    """The brand as it is written in a sentence: 'Acme Analytics', 'The Acme Company' and plain 'Acme' are all its name."""
    whole = re.sub(r"^the\s+", "", brand.strip(), flags=re.I)
    short = re.sub(r"\s+(?:company|co\.?|app|analytics|editor|software|hq|ai|labs?|technologies)$", "", whole, flags=re.I)
    names = [re.escape(n) for n in sorted({n for n in (whole, short) if len(n) > 2}, key=len, reverse=True)]
    if len(label) > 5:  # 'acmebooks' in the address is 'Acme Books' or 'Acme-Books' in the text
        names.append(r"[\s.'’&-]{0,2}".join(label))
    return re.compile(r"(?<!\w)(?:the\s+)?(?:" + "|".join(names) + r")(?:['’]s)?(?!\w)", re.I) if names else None


def in_text(text: str, brand: str, label: str = "") -> list[tuple[str, bool, bool]]:
    """[(phrase, whether the noun was plural, whether the sentence says 'is a ...')] for every kind of business named."""
    out, own = [], _own_names(brand, label)
    text = re.sub(r"\bstate[- ]of[- ]the[- ]art\b", "modern", sw.clean(text, 1500), flags=re.I)
    for part in re.split(r"[.!?]\s+|\s+[|•·]\s+|\n", own.sub(" § ", text) if own else text):
        tokens = _TOKEN.findall(part)[:120]
        for at, token in enumerate(tokens):
            noun = singular(token)
            if noun not in vocab.HEADS or _goes_on(tokens, at):
                continue
            for words in _phrases(tokens, at):
                start = at - len(words)
                if words and start and _tidy(tokens[start - 1]) in _PEOPLE:
                    words = words[1:]  # 'We craft brand and website projects' names no 'craft brand'
                kept = _fits(words, noun)
                if start and not words and _tidy(tokens[start - 1]) == "plus":
                    continue  # 'fresh bread, plus deli' is a bakery with something extra
                if not kept and noun not in vocab.ALONE or _someone_elses(tokens, start - 1):
                    continue
                said = _SAYS.search(" ".join(tokens[max(0, start - 6):start]) + " ")
                shown = kept if noun == "alternative" else [bp.phrase(w) for w in kept]
                several = _tidy(token) != noun and noun not in vocab.TRADESPEOPLE
                out.append((" ".join([*shown, noun.upper() if noun in _IN_CAPITALS else noun]), several, bool(said)))
    return out


def _spots(site: dict, owner: dict | None) -> list[tuple[str, float]]:
    home, pages = site["home"], site["pages"]
    about = next((p for p in pages if p["role"] == "about"), None)
    rows = [(home["title"], TITLE), *((h, HEADLINE) for h in home["h1"][:2]), (home["description"], DESCRIPTION),
            ((owner or {}).get("description", ""), DESCRIPTION), *((p, PARAGRAPH) for p in home["facts"]["paragraphs"][:4])]
    if home["facts"]["og_title"] != home["title"]:
        rows.append((home["facts"]["og_title"], DESCRIPTION))
    if about:
        rows += [(text, PARAGRAPH) for text in (about["title"], about["description"], *about["facts"]["paragraphs"][:2])]
    rows += [(b["text"], ELSEWHERE) for b in home["facts"]["blocks"][1:30]]
    return rows + [(p["title"], ELSEWHERE) for p in pages if p is not home and p is not about]


def find(site: dict, owner: dict | None, brand: str, *, english: bool = True) -> list[dict]:
    """[{phrase, kind}] best first, at most three. Only phrases in English are recognised."""
    if not english:
        return []
    points: dict[str, float] = {}
    shown: dict[str, str] = {}
    label = sw.site_label(site["host"])
    named = brand.split()[-1].lower() if brand else ""
    named = _CALLED.get(named, named)
    if named in vocab.ALONE and len(brand.split()) > 1:  # 'Maple Lane Bakery' says what it is
        points[named], shown[named] = ENOUGH, named
    for text, weight in _spots(site, owner):
        best: dict[str, float] = {}
        for phrase, plural, said in in_text(text, brand, label):
            key = sw.fold(phrase)
            shown.setdefault(key, phrase)
            best[key] = max(best.get(key, 0), weight + SAYS_IT_IS * said - PLURAL_COST * plural)
        for key, value in best.items():
            points[key] = points.get(key, 0) + (min(value, ELSEWHERE) if weight == ELSEWHERE else value)
    for kind in (owner or {}).get("types", []) if (owner or {}).get("local") else []:
        noun = vocab.TYPE_NOUNS.get(kind)
        if noun:
            shown.setdefault(sw.fold(noun), noun)
            points[sw.fold(noun)] = points.get(sw.fold(noun), 0) + TYPE
    # 'employment law firm' says more than 'lawyer'
    ranked = sorted((key for key, value in points.items() if value >= ENOUGH),
                    key=lambda k: (k in vocab.TRADESPEOPLE and k not in vocab.VISITED, -points[k], -len(k.split())))
    return [{"phrase": shown[key], "kind": _kind(shown[key])} for key in ranked[:3]]


def kind_said(categories: list[dict], brand: str) -> str:
    """The kind of business the best phrase names, or else the last word of the name: 'Acme App', 'Acme Studio'."""
    if categories or not brand:
        return categories[0]["kind"] if categories else ""
    last = singular(brand.split()[-1])
    return "local" if last in vocab.TRADE_NAMES else vocab.HEADS.get(last, "")


def _kind(phrase: str) -> str:
    words = phrase.lower().split()
    if words[-1] == "builder" and set(words[:-1]) & vocab.BUILDS_HOUSES:
        return "local"
    return vocab.HEADS.get(words[-1], "")


def plural(phrase: str) -> str:
    """'content marketing agency' -> 'content marketing agencies'. Software and analytics stay as they are."""
    low = phrase.lower()
    if low.endswith(("software", "analytics", "crm", "seo", "hosting")):
        return phrase
    if low.endswith("y") and low[-2:-1] not in "aeiou":
        return phrase[:-1] + "ies"
    return phrase + ("es" if low.endswith(("s", "x", "ch", "sh")) else "s")
