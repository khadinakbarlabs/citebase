"""Addresses, phone numbers, postcodes and public profiles found on a page (used by site_business.py and connector/business*).

Only http(s) addresses without sign-in details pass, and only profile pages on well-known sites count as profiles.
"""
from __future__ import annotations

import re
import unicodedata
import urllib.parse

from site_pages import ascii_host

PROFILE_HOSTS = {"linkedin.com": "linkedin", "x.com": "x", "twitter.com": "x", "facebook.com": "facebook",
                 "instagram.com": "instagram", "youtube.com": "youtube", "tiktok.com": "tiktok",
                 "github.com": "github", "pinterest.com": "pinterest", "threads.net": "threads",
                 "threads.com": "threads", "bsky.app": "bluesky", "crunchbase.com": "crunchbase", "g2.com": "g2",
                 "capterra.com": "capterra", "trustpilot.com": "trustpilot", "yelp.com": "yelp",
                 "tripadvisor.com": "tripadvisor", "wikipedia.org": "wikipedia", "wikidata.org": "wikidata",
                 "producthunt.com": "producthunt", "medium.com": "medium"}
NOT_A_PROFILE = re.compile(r"/(?:share\w*|sharer|intent|dialog|plugins|hashtag|search|watch|embed|p|reel|status|login|"
                           r"home|policies|legal|privacy|help|pin|tr|explore|posts|feed)(?:[/.?]|$)", re.I)
POSTCODES = {"gb": re.compile(r"\b(?:GIR ?0AA|[A-PR-UWYZ][A-HK-Y]?\d[A-Z\d]? ?\d[ABD-HJLNP-UW-Z]{2})\b"),
             "ca": re.compile(r"\b[ABCEGHJ-NPRSTVXY]\d[A-Z] ?\d[A-Z]\d\b"),
             "us": re.compile(r"\b(?:A[KLRZ]|C[AOT]|D[CE]|FL|GA|HI|I[ADLN]|K[SY]|LA|M[ADEINOST]|N[CDEHJMVY]|O[HKR]|PA|"
                              r"RI|S[CD]|T[NX]|UT|V[AT]|W[AIVY])\.?,? \d{5}(?:-\d{4})?\b"),
             "au": re.compile(r"\b(?:NSW|VIC|QLD|TAS|ACT|WA|SA|NT),? \d{4}\b"),
             "nl": re.compile(r"\b[1-9]\d{3} ?(?!SA|SD|SS)[A-Z]{2}\b(?= +[A-Z][a-z])"),
             "ie": re.compile(r"\b(?:[AC-FHKNPRTV-Y]\d{2}|D6W) ?[0-9AC-FHKNPRTV-Y]{4}\b")}
CALL = re.compile(r"\b(?:call|phone|tel|telephone|ring|telefon|tél|teléfono|"
                  r"telefono)\b\W{0,12}(?:us\W{0,3})?(?:on\W{0,3})?[+(]?\d[\d ().-]{6,16}\d", re.I)
PHONE = re.compile(r"(?<![\w+])\+\d{1,3}[ ().\d-]{6,18}\d")
US_PHONE = re.compile(r"(?<![\d+-])\(?[2-9]\d{2}(?:\) ?|[-. ])[2-9]\d{2}[-. ]\d{4}(?!\d)")


_LOCAL_NAME = {"local", "localhost", "localdomain", "internal", "intranet", "lan", "home", "corp", "private", "arpa"}


def public_host(host: str) -> bool:
    """True for a public host name such as 'cdn.acme.com': not a number, an IP address or a name inside a local network."""
    labels = (host or "").rstrip(".").lower().split(".")
    return len(labels) > 1 and all(labels) and labels[-1] not in _LOCAL_NAME and bool(
        re.fullmatch(r"[a-z]{2,24}|xn--[a-z0-9-]+", labels[-1]))


def address(base: str, href: str) -> str:
    """The one way an address from a page gets in: http(s), no sign-in details, no spaces, no hidden characters. '' for
    anything else, also for one that cannot be read at all."""
    try:
        # The parser drops tabs and line breaks inside an address without a word, so the raw text is checked first.
        if any(unicodedata.category(ch)[0] == "C" for ch in href.strip()):
            return ""
        url = ascii_host(urllib.parse.urldefrag(urllib.parse.urljoin(base, href.strip()))[0])
        parts = urllib.parse.urlsplit(url)
    except ValueError:
        return ""
    ok = parts.scheme in ("http", "https") and parts.hostname and not parts.username and not parts.password
    odd = re.search(r"[<>\"\\`{}|^]", url) or any(unicodedata.category(ch)[0] in "CZ" for ch in url)
    return url if ok and len(url) <= 500 and not odd else ""


def bare(host: str) -> str:
    return (host or "").lower().removeprefix("www.")


def profile(url: str) -> dict | None:
    """{kind, url} for a public profile address on a known site, or None (share buttons and posts are not profiles)."""
    if not address("", url):
        return None
    parts = urllib.parse.urlsplit(url)
    host = bare(parts.hostname or "")
    kind = next((k for h, k in PROFILE_HOSTS.items() if host == h or host.endswith("." + h)), "")
    path = parts.path.strip("/")
    if not kind or parts.scheme != "https" or not path or NOT_A_PROFILE.search("/" + path + "/") or len(path) > 120:
        return None
    return {"kind": kind, "url": f"https://{parts.netloc.lower()}/{path}"}


def contacts(parser, text: str) -> dict:
    phones = [l["href"][4:].strip()[:30] for l in parser.links if (l["href"] or "").lower().startswith("tel:")]
    codes = {code: len(rule.findall(text)) for code, rule in POSTCODES.items()}
    return {"calls": bool(phones or CALL.search(text)),
            "phones": list(dict.fromkeys([urllib.parse.unquote(p) for p in phones] + PHONE.findall(text)
                                         + US_PHONE.findall(text)))[:12], "postcodes": {k: min(v, 9) for k,
                                             v in codes.items() if v}}
