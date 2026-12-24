"""Reads one AI answer: is the brand named, does the answer itself recommend it, and which words show that.

Pure text rules, no AI and no network. The rules are strict on purpose: only wording that clearly picks the brand
("my top recommendation is X", "X is the best option", "X (Best overall)") counts. A place in a list, a budget pick or
a plain mention does not, and neither does a pick with a condition attached or one next to a pick of another brand. A miss
is cheap (the answer goes to the review list); a false recommendation is not. Other languages have their own, stricter
rules (wording_languages.py); an answer nobody could read is "not judged" and never counts as a no.
"""
from __future__ import annotations

import os
import re
import sys

import wording_languages

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "scripts"))
import brand_scope  # noqa: E402

NAME_LIMIT = 200
QUOTE_LIMIT = 240
MIN_NAME = 3  # a shorter name must match letter for letter
MIN_LABEL = brand_scope.MIN_LABEL
SUMMARY_CUT = range(950, 1006)  # older results were cut near 1,000 characters without saying so
BRAND, OTHER = "\u00a7", "\u00b6"  # stand-ins for the brand, and for "X alternatives", while the rules are read

# An allow-list, not a block-list: a sentence counts only when all of it is one plain pick of the brand, with nothing
# attached that could turn it around. Anything else is left for a person.
_NOT = re.compile(r"\b(?:not|never|no longer|hardly|nobody|avoid|cannot|without|but|though|although|however|unless|only|"
                  r"worst|overpriced|unreliable)\b|n't\b", re.I)
_B = r"[\"'(]?" + BRAND + r"[\"')]?"
_IS = r"(?:is|are|would be|remains|has to be|stands out as)(?: (?:probably|clearly|still|definitely|easily|simply|likely))?"
_WHO = (r"(?:you|this|that|(?:(?!(?:no|few|some|other|bad|lazy|tiny|very|large|huge|enterprise|certain|hobby\w*)\b)[\w'-]+ ){0,6}"
        r"(?:teams?|business(?:es)?|compan(?:y|ies)|people|users|startups?|agency|agencies|offices?|needs|use cases?|"
        r"question|situation))")
_FOR = r"(?: for " + _WHO + r")?"
_TOP = r"(?:(?:overall|single|very) )?(?:best|top|number one|no\. 1|#1|strongest|first|favou?rite)(?: overall)?"
_PICK = r"(?:pick|choice|option|recommendation|suggestion|answer)"
_THING = (r"(?: (?!(?:budget|cheap\w*|free|value|low-cost|affordable|known|alternatives?|worst|second|next)\b)[\w'/-]+){0,4}? "
          r"(?:pick|choice|option|recommendation|suggestion|answer|fit|tool|app|software|platform|service|solution|product|"
          r"provider|inbox|system|brand|company)")
_LABEL = (r"(?:best overall|overall (?:best|winner|pick)|(?:(?:our|my|the) )?(?:top|best|first|#1) (?:overall )?" + _PICK
          + r"|(?:our|my) (?:pick|recommendation)|editor'?s'? choice)")
_LEAD = (r"^\W*(?:\d+[.)] )?(?:(?:(?:overall|however|so|but|and|still|then|personally|honestly|generally|in (?:short|general)|"
         r"in my (?:opinion|view|experience)|for " + _WHO + r"|if i had to (?:pick|choose)(?: just)?(?: one)?|"
         r"there are (?:many|several|a few|plenty of)(?: \w+){1,4}(?=, but| but)),? )|"
         r"(?:(?:the )?bottom line|(?:the )?short answer|(?:final )?verdict|my take|conclusion|recommendation) ?[:\u2013\u2014-] ){0,3}")
_REASON = r"(?:,? (?:because|since|as) (?:it|they)\b(?P<why>[^?]{1,160})|,? (?:thanks to|for) its (?P<its>[^?]{1,120}))?"
_OVER = r"(?:(?: over|, not|, ahead of|, followed by) (?-i:[A-Z])[\w.-]+(?: (?-i:[A-Z])[\w.-]+)?)?"
_END = r"(?: here| overall)?" + _FOR + r"(?: as your (?:main|first|primary|go-to|default)(?: \w+){1,2})?" + _OVER + _REASON + r"\W*$"
_CLAIMS = [re.compile(_LEAD + core + _END, re.I) for core in (
    # "I'd highly recommend X"
    r"(?:i|we)(?:'d| would|'ll| will)?(?: (?:also|still|highly|strongly|definitely|personally|probably))? "
    r"(?:recommend|suggest|go with|choose|pick|start with)(?: (?:using|trying|choosing|going with|starting with))? " + _B,
    # "the best tool for small teams is X"
    r"(?:the|my|our) " + _TOP + _THING + _FOR + " " + _IS + " " + _B,
    # "my recommendation for you is X"
    r"(?:my|our) " + _PICK + _FOR + " " + _IS + " " + _B,
    # "X is the best option"
    _B + " " + _IS + r" (?:my|our|the) (?:" + _TOP + _THING + r"|best overall)",
    # "Best overall: X"
    r"(?:" + _LABEL + r"|recommended) ?[:\u2013\u2014-] ?" + _B,
    # "X (Best overall)"
    _B + r" ?[^\w\s]\W*" + _LABEL,
)]
_ITEM_LINE = re.compile(r"^\W*(?:\d+[.)]\s*)?" + BRAND + r"\W*$")
_LABEL_LINE = re.compile(r"^\W*" + _LABEL + _FOR + r"\W*$", re.I)
# "For hobbyists:" or "Avoid these:" on the line above gives the pick below it another meaning.
_HEADING = re.compile(r"^\W*(?:for|if|when)\b.*:$|\b(?:avoid|worst|claims?|says?|according|skip)\b.*:$", re.I)
_HEADING_REACH = 3
# Another brand picked elsewhere in the same answer. "If you need calls, choose Y" and budget picks are side notes.
_NAME = r"(?<!\w)[\"'(]?(?-i:[A-Z])\w{1,40}\b"
_OTHER_PICK = re.compile(
    r"\b(?:go(?:ing)? with|choose|pick|opt for|recommend|suggest|start with|switch to|use|try|should (?:buy|get)) "
    r"(?:using |trying )?" + _NAME
    + r"|" + _NAME + r" (?:wins|(?:is|would be|works) (?:\w+ )?better)\b|\bwinner(?: is|:) " + _NAME
    + r"|" + _NAME + r"(?: (?-i:[A-Z])\w+)? (?:is|would be|remains) (?:\w+ly )?(?:my|our|the) (?:overall )?(?:best|top|better|strongest)\b"
    + r"|\b(?:best|top|better|my|our) (?:[\w-]+ ){0,6}(?:is|would be) " + _NAME
    + r"|^\W*(?:" + _LABEL + r"|recommended) ?[:\u2013\u2014-] ?" + _NAME
    + r"|" + _NAME + r"[^:.?!]{0,40}[^\w\s]\W*" + _LABEL + r"\W*$", re.I)
_SIDE_NOTE = re.compile(r"\bif\b|\b(?:budget|cheap\w*|free|low-cost|affordable|alternatives?)\b", re.I)
# Words about the brand elsewhere in the answer that take a pick back.
_TAKEN_BACK = re.compile(
    r"\b(?:avoid|skip|steer clear of|stay away from) (?:it|" + BRAND + r")|\b(?:myths?|misconceptions?|discontinued|disagree)\b"
    r"|" + BRAND + r"[\"')]?\?|\bterrible\b|\b(?:it|" + BRAND + r") (?:\w+ ){0,5}(?:closed|shut)\b"
    r"|\bshut(?:ting)? down\b|\bno longer (?:available|sold|exists|supported|recommended?)\b"
    r"|(?:\bnot|n't|\bnever) (?:\w+ ){0,2}(?:recommend|suggest|use|choose|pick) (?:it|" + BRAND + r")"
    r"|" + BRAND + r" (?:is|was)(?:n't| not| no longer) (?:\w+ ){0,3}(?:best|good|right|top)", re.I)
_SOURCES = re.compile(r"^\W*(?:sources?|references|citations)\s*:", re.I)
_SITE_PREFIX = re.compile(r"^(?:get|try|use|join|go|hello|my)(?=[a-z]{4})")
_SENTENCE_END = re.compile(r"(?<=[.!?])\s+(?=\D)")


# ---------------------------------------------------------------- the brand's names
_key = brand_scope.key


def _domain(value) -> str:
    return brand_scope.split_address(value)[0]


def names(brand: dict | None) -> dict[str, tuple[str, str]]:
    """{comparable key: (kind, name)}: the name, other names, web address and the address's main word. The address of a
    page on a shared site counts in full only: the site's own name is never the brand's."""
    brand = brand if isinstance(brand, dict) else {}
    found: dict[str, tuple[str, str]] = {}
    aliases = brand.get("aliases") if isinstance(brand.get("aliases"), (list, tuple)) else []
    given = [" ".join(str(raw or "").split())[:NAME_LIMIT] for raw in (brand.get("name"), *aliases)]
    for name in given:
        if len(name) >= 2 and _key(name) and not _domain(name):
            found.setdefault(_key(name), ("name" if len(name) >= MIN_NAME else "exact", name))
    for about in (*({"site": name} for name in given if _domain(name)), brand):
        for term in brand_scope.address_terms(about):
            found.setdefault(term, ("address" if "." in term else "label", term))
    return found


def host_words(brand: dict | None) -> set[str]:
    """Words of the address that older results may have counted as the brand, though they are not its name."""
    host = brand_scope.own(brand)[0]
    return {host, _key(host.split(".")[0]), brand_scope.label(host)} - {"", *names(brand)} if host else set()


def _spaced(key: str) -> str:
    return r"[ -]?".join(map(re.escape, key))


def _pattern(kind: str, name: str) -> str:
    if kind == "label" or name.isalnum() and kind == "name":
        return _spaced(_key(name))
    return r"[\s-]*".join(re.escape(part) for part in name.split())


def _is_name(hit: str, kind: str, name: str) -> bool:
    """"Mail Otter" is a name; "front desk", "together" and "linear" can be ordinary words, so capitals decide.
    A brand the user writes in small letters counts in small letters too."""
    if kind == "address":
        return True
    if kind == "exact":
        return hit == name
    if kind == "name" and name == name.lower():
        return True
    parts = [p for p in re.split(r"[\s-]+", hit) if p]
    if kind == "name" and len(parts) == len(name.split()):
        return not any(p[0].islower() and n[0].isupper() for p, n in zip(parts, name.split()))
    return not any(p[0].islower() for p in parts)


def _finder(brand_names: dict[str, tuple[str, str]]):
    """A function that puts BRAND in place of every name it finds."""
    rules = [(kind, name, re.compile(r"(?<![A-Za-z0-9])(?:" + _pattern(kind, name) + r")(?![A-Za-z0-9])", re.I))
             for kind, name in sorted(brand_names.values(), key=lambda v: -len(v[1]))]

    def mark(text: str) -> str:
        for kind, name, rule in rules:
            text = rule.sub(lambda m: BRAND if _is_name(m[0], kind, name) else m[0], text)
        return text
    return mark


def name_on_page(texts: list[str], site: str) -> str:
    """The brand as the site itself writes it ("Mail Otter" for mailotter.com), or '' when the pages do not show it."""
    host, folder = brand_scope.own({"site": site})
    label = _key(re.split(r"[/=]", folder)[-1]) if folder else brand_scope.label(host) or _key(host.split(".")[0])
    for key in dict.fromkeys((label, _SITE_PREFIX.sub("", label))):
        if len(key) < MIN_LABEL:
            continue
        rule = re.compile(r"(?<![A-Za-z0-9.])" + _spaced(key) + r"(?![A-Za-z0-9]|\.[a-z])", re.I)
        for hit in (m[0] for text in texts for m in rule.finditer(str(text or ""))):
            if _is_name(hit, "label", key):
                return hit
    return ""


# ---------------------------------------------------------------- the answer
def _plain_lines(text) -> list[str]:
    """The answer's lines without Markdown marks, links' addresses or its list of sources."""
    clean = str(text or "").replace("\u2019", "'").replace(BRAND, "").replace(OTHER, "")
    clean = re.sub(r"\\([^\w\s])", r"\1", clean)
    clean = re.sub(r"!?\[([^\]\n]{0,300})\]\([^)\s]{0,2000}\)", r"\1", clean)
    clean = re.sub(r"(?m)^[ \t>]*(?:#{1,6}[ \t]+)?", "", clean)
    clean = re.sub(r"[*`_]+", " ", clean)
    lines = (" ".join(line.split()) for line in clean.splitlines())
    return [re.sub(r"\s+([.,;:!?])", r"\1", line) for line in lines if line and not _SOURCES.match(line)]


def _claims(sentence: str) -> bool:
    """True when the whole sentence is one plain pick of the brand."""
    if sentence.count(BRAND) != 1:
        return False
    for rule in _CLAIMS:
        hit = rule.match(sentence)
        if hit and not _NOT.search(hit["why"] or hit["its"] or ""):
            return True
    return False


def _disputed(marked: list[str]) -> bool:
    """True when the answer also picks another brand, or takes its words about this one back."""
    for at, line in enumerate(marked):
        if _TAKEN_BACK.search(line):
            return True
        if BRAND not in line and at + 1 < len(marked) and _LABEL_LINE.match(marked[at + 1]) and re.match(r"^\W*(?:\d+[.)]\s*)?[A-Z]", line):
            return True
        for sentence in _SENTENCE_END.split(line):
            if BRAND not in sentence and _OTHER_PICK.search(sentence) and not _SIDE_NOTE.search(sentence):
                return True
    return False


def _proof(lines: list[str], marked: list[str]) -> str:
    """The words that recommend the brand, or ''."""
    for at, line in enumerate(marked):
        if BRAND not in line or any(map(_HEADING.search, marked[max(0, at - _HEADING_REACH):at])):
            continue
        sentences, written = _SENTENCE_END.split(line), _SENTENCE_END.split(lines[at])
        for n, sentence in enumerate(sentences):
            if BRAND in sentence and _claims(sentence):
                return written[n] if len(written) == len(sentences) else lines[at]
        if _ITEM_LINE.match(line) and at + 1 < len(marked) and _LABEL_LINE.match(marked[at + 1]):
            return f"{lines[at]} {lines[at + 1]}"
    return ""


def read(text, brand: dict | None) -> dict:
    """{named, recommended, quote, judged}: `quote` is the wording that recommends the brand, '' when there is none.
    `judged` is False when the answer is in a language whose wording could not be read either way."""
    mark = _finder(names(brand))
    lines = _plain_lines(text)
    marked = [re.sub(BRAND + r"(?=(?:'s)?\s+(?:alternatives?|competitors?|rivals?|replacements?)\b)", OTHER, mark(line),
                     flags=re.I) for line in lines]
    quote = "" if _disputed(marked) else _proof(lines, marked)
    named = any(BRAND in line or OTHER in line for line in marked)
    spoken = wording_languages.ENGLISH if quote else wording_languages.language(" ".join(lines))
    if named and spoken != wording_languages.ENGLISH:
        quote = wording_languages.pick(lines, marked, spoken)
    return {"named": named, "recommended": bool(quote), "quote": quote[:QUOTE_LIMIT],
            "judged": bool(quote) or spoken == wording_languages.ENGLISH}


# ---------------------------------------------------------------- the verdict on a row
NOT_JUDGED = "not judged"
OWN_VERDICT = ("positive", "negative", "mixed")  # what a check can say about the wording that settles it


def counted_as(row: dict) -> str:
    if row.get("recommended"):
        return "recommended"
    if not row.get("mentioned"):
        return "not named"
    return NOT_JUDGED if row.get("unjudged") else "named"


def is_cut(row: dict, text: str) -> bool:
    """True when the saved text may stop before the end of the answer, so a missing name proves nothing."""
    return bool(row.get("answer_truncated")) or len(text) in SUMMARY_CUT


def _uses(key: str, text: str) -> bool:
    return bool(re.search(r"(?<![A-Za-z0-9])" + _spaced(key) + r"(?![A-Za-z0-9])", " ".join(_plain_lines(text)), re.I))


def verdict(check: dict, checked_as: list[str], text: str, cut: bool, brand: dict | None) -> dict:
    """How one answer counts for `brand`: {mentioned, recommended, sentiment, unread, unjudged}.

    `check` is what the check itself said, about the names in `checked_as`. What it said is kept while it is still
    about the same brand, so adding a name can never take a score away. When a name was removed and the answer uses it,
    what the check said may have been about that name, so only the wording counts. Clear wording can add a
    recommendation, never against negative wording. `unjudged`: the answer names the brand in a language Citebase
    cannot judge and the check gave no verdict of its own, so it is left out of the share instead of counted as a no."""
    found = read(text, brand)
    out = {"mentioned": False, "recommended": False, "sentiment": "", "unread": False,
           **_decide(check, checked_as, text, cut, brand, found)}
    out["unjudged"] = (out["mentioned"] and not out["recommended"] and not found["judged"]
                       and out["sentiment"] not in OWN_VERDICT)
    return out


def _decide(check: dict, checked_as: list[str], text: str, cut: bool, brand: dict | None, found: dict) -> dict:
    now, not_a_name = names(brand), host_words(brand)
    said = {"mentioned": bool(check.get("mentioned")), "recommended": bool(check.get("recommended")),
            "sentiment": check.get("sentiment") or ""}
    shared = {key: name for key, name in now.items() if key in checked_as}
    # A site's own name was once counted as the brand's. No check was ever asked about it, so what the check said still
    # stands, unless a whole answer uses only the site's name.
    hosts = [key for key in checked_as if key in not_a_name]
    if hosts and not cut and not found["named"] and any(_uses(key, text) for key in hosts):
        return {}
    removed = [key for key in checked_as if key not in now and key not in not_a_name]
    still_about_us = not removed or bool(shared) and not any(_uses(key, text) for key in removed) and any(
        BRAND in line for line in map(_finder(shared), _plain_lines(text)))
    if found["recommended"] and not (still_about_us and said["sentiment"] == "negative"):
        return {"mentioned": True, "recommended": True, "sentiment": "positive"}
    if still_about_us:
        return {**said, "mentioned": said["mentioned"] or found["named"]}
    if found["named"]:
        return {"mentioned": True}
    return {**said, "unread": True} if cut else {}
