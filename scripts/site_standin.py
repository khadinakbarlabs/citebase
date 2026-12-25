"""Pages that stand in for a website: a robot check or a maintenance notice sent with status 200, as if it were the page.

They are not the owner's page, so they get no score, no findings and no paid reading. A wrong hit is worse than a miss: it
would call a real website unreadable. So only a short page that leads nowhere can be one, and only when its title, its
heading or one whole sentence says that the website itself is down. 'Your one-stop shop for maintenance' says no such thing.
"""
from __future__ import annotations

import re

MAX_WORDS = 250  # a real page about these subjects says more than this, or does not use these exact words
MAX_LINKS = 5  # a real page has a menu
BARE_WORDS = 40  # nothing on the page but the notice
MAX_LETTERS = 20_000  # a notice is far shorter; a hostile page can hold megabytes that count as a few words
ROBOT_CHECK, MAINTENANCE = "robot check", "maintenance"
REASONS = {ROBOT_CHECK: "the site showed a robot check instead of its page, so it does not let tools like this read it",
           MAINTENANCE: "the site is showing a maintenance page right now"}
_ROBOT_TITLE = re.compile(
    r"(?:client challenge|just a moment|one moment,? please|attention required!?(?: \| cloudflare)?|access denied|"
    r"access to this page has been denied|pardon our interruption|are you (?:a )?(?:robot|human)|robot check|"
    r"(?:bot|human) verification|verif(?:y|ying)(?: that)? you are (?:a )?human|security checkpoint|"
    r"vercel security checkpoint|checking your browser(?: before accessing .{1,100})?|ddos-guard)[\s.?!…]*", re.I)
_ROBOT_TEXT = re.compile(
    r"enable javascript and cookies to continue|verify(?:ing)? (?:that )?you are (?:a )?human by completing|"
    r"checking your browser before accessing|complete the security check to (?:access|continue|proceed)", re.I)

_WORK = (r"(?:(?:scheduled|planned|routine|essential|important|necessary|emergency|brief|quick|some|system|site|website|server) )"
         r"{0,3}maintenance(?: works?| mode)?")
_SITE = r"(?:(?:our|the|this) )?(?:(?:web ?)?site|web ?page|page|system|server|app|(?:web ?|online )?(?:shop|store))"
_NOW = r"(?: (?:currently|temporarily|briefly|presently|now))*"
_DOWN = r"(?:under|undergoing|down for|offline for|unavailable (?:for|due to))"
_MORE = r"(?:,? (?:and|but|so|to|while|until|at|right|today|now|as|please)\b.{0,120})?"
_CLOSED = re.compile("|".join((
    rf"{_SITE}(?: is| are)?{_NOW} (?:{_DOWN}|in|closed for) {_WORK}{_MORE}",
    rf"(?:we are |we're )?(?:(?:currently|temporarily|briefly|now) )*{_DOWN} {_WORK}{_MORE}",
    rf"(?:scheduled|planned|system|site|website|server) maintenance (?:is )?(?:currently )?(?:in progress|under ?way){_MORE}")), re.I)
# Only as the title or heading of a page with nothing else on it: a tea room that is closed for the holidays says this too.
_BARE = re.compile(r"(?:we'll|we will) be (?:right )?back(?: soon| shortly)?|(?:we'll )?be right back|(?:site |website )?maintenance"
                   r"(?: mode| in progress)?|(?:we are |we're )?closed for maintenance|wartung|wartungsarbeiten", re.I)
_BARE_ROBOT = re.compile(r"security check", re.I)
# The same whole sentence or heading in the other languages Citebase reads most.
_ABROAD = re.compile("|".join((
    r"(?:(?:diese|unsere|die) )?(?:website|webseite|seite|homepage)?(?: ?(?:ist|befindet sich|wird))?"
    r"(?: (?:derzeit|gerade|momentan|zurzeit|aktuell))* ?(?:im )?(?:wartungsmodus|in wartung|gewartet)",
    r"wir führen (?:derzeit|gerade|momentan|zurzeit|aktuell) wartungsarbeiten durch",
    r"(?:(?:nuestr[oa]|est[ea]|el|la|[oa]|noss[oa]|il|questo|nostro|le|notre|ce|de|onze|deze) ){0,2}"
    r"(?:(?:sitio|página|web|tienda|site|loja|sito|negozio|website|webshop)(?: web| internet)? )?"
    r"(?:(?:está|esta|est|è|é|is|estamos|actualmente|temporalmente|atualmente|actuellement|temporairement|attualmente|"
    r"momentaneamente|momenteel|tijdelijk) ){0,3}(?:en|em|in) (?:mantenimiento|manutenção|manutenzione|maintenance|onderhoud)",
    r".{0,20}(?:サイト|ページ|システム|ただいま|只今|現在).{0,12}メンテナンス中.{0,12}",
    r".{0,20}(?:사이트|시스템|서비스|서버|홈페이지).{0,12}점검 ?중.{0,12}",
    r"(?:الموقع )?(?:تحت|قيد) الصيانة")), re.I)
_ENDS = " .!?…。！\t\n"


def _plain(text: str) -> str:
    return re.sub(r"\s+", " ", text.replace("’", "'")).strip()


def _sentences(text: str) -> list[str]:
    """Every sentence, both line by line and across lines: a word in bold may stand on a line of its own."""
    return [part.strip(_ENDS) for line in (*text.split("\n"), text) for part in re.split(r"(?<=[.!?。！])\s*", _plain(line))]


def kind_of(title: str, headings: list[str], text: str, words: int, links: int = 0) -> str:
    """'robot check', 'maintenance', or '' for a page of the site itself. `links`: how many other pages of the site it names."""
    if words > MAX_WORDS or links > MAX_LINKS:
        return ""
    title = _plain(title)
    named = [part.strip(_ENDS) for line in (title, *map(_plain, headings)) for part in (line, *re.split(r" [|–—-] |: ", line))]
    bare = words <= BARE_WORDS and not links
    if _ROBOT_TITLE.fullmatch(title) or _ROBOT_TEXT.search(_plain(text)) or bare and any(map(_BARE_ROBOT.fullmatch, named)):
        return ROBOT_CHECK
    if bare and any(map(_BARE.fullmatch, named)):
        return MAINTENANCE
    said = (*named, *_sentences(text[:MAX_LETTERS]))
    return MAINTENANCE if any(_CLOSED.fullmatch(line) or _ABROAD.fullmatch(line) for line in said) else ""
