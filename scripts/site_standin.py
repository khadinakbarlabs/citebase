"""Pages that stand in for a website: a robot check, a maintenance notice, a parked name, somebody's sign-in page or an empty
page, sent with status 200 as if it were the page.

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
EMPTY_WORDS = 25  # fewer words than this and no link: there is nothing to judge
SHELL_WORDS = 60  # what a cookie notice says on a page whose own text only scripts can bring
ROBOT_CHECK, MAINTENANCE, PARKED, SIGN_IN, EMPTY = "robot check", "maintenance", "parked", "sign in", "empty page"
REASONS = {ROBOT_CHECK: "the site showed a robot check instead of its page, so it does not let tools like this read it",
           MAINTENANCE: "the site is showing a maintenance page right now",
           PARKED: "there is no website at this address yet: the name is parked or for sale",
           SIGN_IN: "the address leads to a sign-in page, so there is no public page to check",
           EMPTY: "the page has almost no text until JavaScript has run, so AI tools that read only the page itself see nothing either"}
_PARKED_HOSTS = re.compile(r"(?:^|\.)(?:hugedomains|sedo|sedoparking|afternic|dan|bodis|parkingcrew|above|undeveloped|domainmarket|"
                           r"brandbucket|squadhelp|atom|uniregistry|buydomains|parklogic)\.(?:com|net)$", re.I)
BLANK = "the page has almost no text of its own yet, so there is nothing to check"
SHUT_OUT = "the site's robots file tells everyone not to read it, Google included, so search engines cannot show its pages"
CIRCLE = "the address keeps forwarding and never arrives at a page"
# 'Your domain is registered with us' is a sentence of somebody who sells names, so 'this domain' has to say it.
_PARKED = re.compile(r"\b(?:this |the )?domain(?: name)? (?:is|may be|could be|has been)(?: \w+){0,2} (?:for sale|parked)\b|"
                     r"\bthis domain(?: name)? (?:is|has been)(?: \w+){0,2} (?:registered|expired)\b|"
                     r"\bdomain(?: name)? [\w-]{1,63}(?:\.[\w-]{1,63}){1,3} (?:is|may be) for sale\b|"
                     r"\bbuy this domain\b|\bparked free,? courtesy of\b|\bdomain (?:is )?for sale\b|\bthis domain has expired\b|"
                     r"\bdomain steht zum verkauf\b|\bdomaine? est (?:à vendre|en vente)\b|\bdominio (?:está )?(?:en venta|in vendita)\b", re.I)
_TO_LANDER = re.compile(r"location(?:\.href)?\s*=\s*[\"']/lander", re.I)  # how a large registrar's parked names begin
_SIGN_IN = re.compile(r"(?:.{0,40}[:|–—-] ?)?(?:please )?(?:sign[- ]?in|log[- ]?in|log on|member login|customer login|anmelden|einloggen|connexion|"
                      r"se connecter|iniciar sesi[oó]n|acceder|accedi|inloggen|entrar|zaloguj si[eę]|logga in|logg inn|ログイン|登录|登入|로그인|"
                      r"تسجيل الدخول|لاگ ان|войти|вход)(?: (?:to|with|bei|zu|à|a|en|-|–|\|) .{1,60}| [-–|] .{1,60})?", re.I)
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


def _asks_to_sign_in(names: list[str], address: str) -> bool:
    return any(map(_SIGN_IN.fullmatch, names)) or bool(re.search(r"/(?:[\w-]*login|[\w-]*log-in|[\w-]*sign-?in)(?:/|\.\w+$|$)", address, re.I))


def no_page_kind(title: str, headings: list[str], text: str, words: int, *, links: int, password: bool, address: str, host: str,
                 body: str = "") -> str:
    """'parked', 'sign in', or '' for a page of the owner. Asked after kind_of()."""
    title = _plain(title)
    if _PARKED_HOSTS.search(host) or words <= MAX_WORDS and links <= MAX_LINKS and _PARKED.search(_plain(text)) \
            or words < EMPTY_WORDS and _TO_LANDER.search(body[:20_000]):
        return PARKED
    if password and _asks_to_sign_in([title, *map(_plain, headings)], address):
        return SIGN_IN
    return ""


def fills_itself(page: dict) -> bool:
    """Whether scripts are meant to bring the text of this page."""
    return bool(page.get("scripts") or page.get("empty_shell"))


def is_empty(page: dict) -> bool:
    """A page with no text of its own: blank, only frames, or waiting for its scripts. A short page is just a short page."""
    words = page.get("body_words", page.get("word_count", EMPTY_WORDS))
    if "word_count" not in page or page.get("internal_links"):
        return False
    return (words == 0 or words < EMPTY_WORDS and (fills_itself(page) or bool(page.get("frames")))
            or words < SHELL_WORDS and bool(page.get("empty_shell")))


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


def refusal(status, headers: dict) -> bool:
    """Whether an answer is a robot check or a refusal by the site's guard, not a page that is broken."""
    guarded = headers.get("cf-mitigated") == "challenge" or headers.get("x-amzn-waf-action") or headers.get("x-datadome")
    return status in (401, 403, 429) or bool(guarded) and status != 200


def unread(audit: dict) -> tuple[str, str] | None:
    """(kind, why in plain words) when no page of the site could be judged, or None when at least one was read.

    A site that answers 403, shows a bot check or forbids crawling gives no page to judge. Scoring it anyway would turn 'we
    saw nothing' into a confident number, so callers must report this instead of a score."""
    pages = audit.get("pages") or []
    first = pages[0] if pages else {}
    stand_in, status = first.get("stand_in"), first.get("status")
    if any("word_count" in p for p in pages) and stand_in not in (PARKED, SIGN_IN):
        return None
    if not pages:
        return "no_answer", "no page was read before the time limit"
    if stand_in:
        host = first.get("stand_in_host")
        if stand_in == EMPTY and not first.get("fills_itself", True):
            return "empty_page", BLANK
        why = f"the address leads to the sign-in page of {host}, so there is no public page to check" if host and stand_in == SIGN_IN else REASONS[stand_in]
        return stand_in.replace(" ", "_"), why
    if status == "blocked_by_robots":
        google = ((audit.get("signals") or {}).get("ai_crawler_access") or {}).get("Googlebot")
        return ("shut_out", SHUT_OUT) if google is False else ("robots_file", "the site's robots file tells crawlers not to read it")
    if status in (301, 302, 303, 307, 308) or first.get("leads_on"):
        return "circle", CIRCLE
    if status in (401, 403, 429):
        return "refused", f"the site refused the request (status {status}), which usually means a login or a bot check"
    if first.get("challenge") or status == 202:
        return "robot_check", REASONS[ROBOT_CHECK]
    if isinstance(status, int) and status >= 500:
        return "server_error", f"the site answered with a server error (status {status})"
    if isinstance(status, int) and status >= 400:
        return "not_found", f"the address answered 'not found' or an error (status {status})"
    if status == 0:
        return no_answer(first.get("error"))
    return "not_a_page", "the address did not return a web page (it may be a file or an app that needs JavaScript)"


def no_answer(error) -> tuple[str, str]:
    """(kind, why): a misspelt name, a broken certificate and a sleeping server each need another step."""
    said = str(error or "")
    if re.search(r"nodename nor servname|Name or service not known|getaddrinfo|No address associated|Name does not resolve", said, re.I):
        return "no_website", "the site did not answer: there is no website with this name. Check the spelling"
    if re.search(r"certificate|SSL|TLS", said, re.I):
        return "certificate", "the site did not answer over a secure connection: its certificate is not valid"
    if re.search(r"timed out|timeout|deadline", said, re.I):
        return "no_answer", "the site did not answer in time"
    return "no_answer", "the site did not answer"
