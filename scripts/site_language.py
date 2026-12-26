"""Whether a page's own language mark fits its text (used by site_checks.py).

Browsers, translators and search engines trust the mark. It only speaks when the text is clearly in one other language, so
a page with a few borrowed words is left alone.
"""
from __future__ import annotations

import re
from collections import Counter

NAMES = {"en": "English", "de": "German", "fr": "French", "es": "Spanish", "it": "Italian", "nl": "Dutch", "pt": "Portuguese", "pl": "Polish",
         "ja": "Japanese", "ko": "Korean", "zh": "Chinese", "ar": "Arabic", "ru": "Russian", "he": "Hebrew", "el": "Greek", "th": "Thai",
         "hi": "Hindi"}
# Small words each language cannot do without and the others here do not have.
_SMALL = {"en": "the and of with your for this that are from our", "de": "und der das ist mit für nicht sie auf ein wir",
          "fr": "les des et vous pour avec une dans est nous sur", "es": "los las para con una por del más su nuestro que",
          "it": "della per con sono gli una più nel che dei alla", "nl": "het een voor met van zijn niet ons op aan wij",
          "pt": "para com uma não dos mais seu nossa são você em", "pl": "nie się jest dla oraz do przez od które nasze na"}
_WORDS = {word: [lang for lang, words in _SMALL.items() if word in words.split()] for words in _SMALL.values() for word in words.split()}
_LETTERS = {"ja": r"[\u3040-\u30ff]", "ko": r"[\uac00-\ud7af]", "th": r"[\u0e00-\u0e7f]", "he": r"[\u0590-\u05ff]", "el": r"[\u0370-\u03ff]"}
_SCRIPTS = {"latin": r"[a-zà-ÿ]", "arabic": r"[\u0600-\u06ff]", "cyrillic": r"[\u0400-\u04ff]", "han": r"[\u4e00-\u9fff]",
            "devanagari": r"[\u0900-\u097f]", **_LETTERS}
_OF_SCRIPT = {"arabic": {"ar", "ur", "fa", "ps", "sd", "ckb", "ug"}, "cyrillic": {"ru", "uk", "bg", "sr", "mk", "be", "kk", "ky", "mn", "tg"},
              "han": {"zh", "ja", "yue"}, "devanagari": {"hi", "mr", "ne", "sa"}, "ja": {"ja"}, "ko": {"ko"}, "th": {"th"}, "he": {"he", "iw", "yi"},
              "el": {"el"}}
MIN_WORDS = 25  # small words needed before a language is said
MIN_LETTERS = 400


def words_seen(text: str) -> dict:
    """What is needed to tell the language, small enough to keep: how often each language's small words and letters occur."""
    text = text[:60_000].lower()
    small = Counter(lang for word in re.findall(r"[^\W\d_]+", text) for lang in (_WORDS.get(word) or ()) if len(_WORDS[word]) == 1)
    return {"small": dict(small), "letters": {name: len(re.findall(rule, text)) for name, rule in _SCRIPTS.items()}}


def wrong_mark(page: dict) -> str:
    """'Marked as German, but the text is English', or '' when the mark fits, is absent, or the text is not clear enough."""
    mark = str(page.get("lang") or "").lower().replace("_", "-").split("-")[0]
    seen = page.get("words_seen") or {}
    if not re.fullmatch(r"[a-z]{2,3}", mark) or not seen:
        return ""
    letters, small = seen["letters"], seen["small"]
    total = sum(letters.values())
    if total < MIN_LETTERS:
        return ""
    script = max(letters, key=letters.get)
    if script != "latin":
        fits = mark in _OF_SCRIPT[script] or script == "han" and letters["ja"] > 0 and mark == "ja"
        if fits or letters[script] < total * 0.7:
            return ""
        return f"Marked as {_name(mark)}, but the text is written in other letters"
    if mark not in _SMALL and mark not in ("ar", "ja", "ko", "zh", "ru", "he", "th", "hi", "el", "ur", "fa"):
        return ""  # Latin letters, and a language this module does not know
    best = max(small, key=small.get, default="")
    if not best or best == mark or small[best] < MIN_WORDS or small[best] < 4 * max((n for lang, n in small.items() if lang != best), default=0):
        return ""
    return f"Marked as {_name(mark)}, but the text is {_name(best)}"


def _name(code: str) -> str:
    return NAMES.get(code, f"“{code}”")
