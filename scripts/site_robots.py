"""What a website tells search engines to leave alone, read the way Google reads it (used by site_audit.py).

Python's own reader takes the first rule that fits and knows no '*' or '$'. Google takes the longest rule, lets 'Allow' win a
tie, and follows only the group that names it. With the wrong reader a healthy site looks hidden and a hidden one looks healthy.
Rules: https://www.rfc-editor.org/rfc/rfc9309 and Google's robots.txt and robots meta tag documentation.
"""
from __future__ import annotations

import re
import urllib.parse

MAX_FILE = 512_000  # letters; Google reads no further either
MAX_RULE = 2_000
OWN_NAME = "CitebaseAudit"
GOOGLE = ("googlebot", "robots")
_WITH_VALUE = ("max-snippet", "max-image-preview", "max-video-preview", "unavailable_after")  # 'name: value', not 'robot: rule'
_NOINDEX = re.compile(r"(?<![\w-])noindex(?![\w-])")


def _same_spelling(text: str) -> str:
    """'/über' and '/%c3%bcber' are one address."""
    text = re.sub(r"%([0-9a-fA-F]{2})", lambda m: chr(int(m[1], 16)) if chr(int(m[1], 16)).isascii() and chr(int(m[1], 16)).isalnum()
                  else m[0].upper(), text)
    return urllib.parse.quote(text, safe="/%*$?&=:;,.!~'()+@#[]-_|{}^`\"<>\\ ")


class _Rule:
    def __init__(self, allow: bool, pattern: str) -> None:
        self.allow, self.length, self.to_the_end = allow, len(pattern), pattern.endswith("$")
        self.first, *self.rest = [_same_spelling(p) for p in pattern.removesuffix("$").split("*")]

    def fits(self, path: str) -> bool:
        if not path.startswith(self.first):
            return False
        at = len(self.first)
        for n, piece in enumerate(self.rest):
            if self.to_the_end and n == len(self.rest) - 1:
                return len(path) - len(piece) >= at and path.endswith(piece)
            found = path.find(piece, at)
            if found < 0:
                return False
            at = found + len(piece)
        return not self.to_the_end or at == len(path) or bool(self.rest)


class Robots:
    """The robots file of one website. can_fetch() is what urllib.robotparser offers under that name."""

    def __init__(self, text: str) -> None:
        self.groups: dict[str, list[_Rule]] = {}
        named: list[str] = []
        ruled = False
        for line in text[:MAX_FILE].lstrip("\ufeff").splitlines():
            key, colon, value = line.split("#", 1)[0].partition(":")
            key, value = key.strip().lower(), value.strip()
            if not colon:
                continue
            if key == "user-agent":
                if ruled:
                    named, ruled = [], False
                name = "*" if value.startswith("*") else (re.match(r"[\w-]*", value) or [""])[0].lower()
                named.append(name)
                self.groups.setdefault(name, [])
            elif key in ("allow", "disallow"):
                ruled = True
                if value and len(value) <= MAX_RULE:
                    rule = _Rule(key == "allow", value)
                    for name in set(named):
                        self.groups[name].append(rule)

    def can_fetch(self, robot: str, url: str) -> bool:
        rules = self.groups.get(robot.split("/")[0].lower())
        rules = self.groups.get("*", []) if rules is None else rules
        parts = urllib.parse.urlsplit(url)
        path = _same_spelling((parts.path or "/") + (f"?{parts.query}" if parts.query else ""))
        fitting = [(rule.length, rule.allow) for rule in rules if rule.fits(path)]
        return max(fitting)[1] if fitting else True


def spelled_out(directives: str) -> str:
    """'none' is short for 'noindex, nofollow'."""
    parts = [part.strip() for part in re.split(r"[,;]", directives.lower())]
    return ", ".join("noindex, nofollow" if part == "none" else part for part in parts if part)


def for_google(header: str) -> str:
    """The part of an X-Robots-Tag header that Google follows. A server may send several, one per line here, and may put the
    name of one robot in front of its rules."""
    kept = []
    for line in header.lower().split("\n"):
        ours = True
        for part in line.split(","):
            name, colon, rest = part.partition(":")
            if colon and re.fullmatch(r"\s*[\w-]+\s*", name) and name.strip() not in _WITH_VALUE:
                ours, part = name.strip() in GOOGLE, rest
            if ours:
                kept.append(part)
    return spelled_out(",".join(kept))


def hides(directives: str) -> bool:
    return bool(_NOINDEX.search(directives))
