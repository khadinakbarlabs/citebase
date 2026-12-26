"""What sort of page a check looks at (used by site_audit.py, site_blockers.py and site_deep.py).

A fault only counts where it can hurt: nobody expects a writer under a privacy policy, or a price list from a charity. These
rules say which page is an article, which is a legal or account page nobody searches for, which address is the same page
written another way, and how long a line looks to a reader in any alphabet. Pure text rules, no network.
"""
from __future__ import annotations

import re
import unicodedata
import urllib.parse

from site_words import ABOUT, CONTACT, apart, fold, has

SKIP_QUERY = re.compile(r"[?&](?:add[-_]to[-_]cart|order(?:_?by)?|sort(?:_by|by)?|replytocom|filter[^=]*|print|download|export|i?cal|outlook-ical|"
                        r"controller|action|share|format)=", re.I)
# Parts of an address that never change the page: a visit counter, a cache number, a campaign name.
_TRACKING = re.compile(r"^(?:utm_\w+|fbclid|gclid|msclkid|mc_[ce]id|phpsessid|jsessionid|sid|v|ver|_|cb|nocache|timestamp)$", re.I)
_FILTERS = re.compile(r"^(?:colou?r|size|sort\w*|order\w*|dir|filter\w*|min\w*|max\w*|price\w*|brand|material|view|limit|per_?page)$", re.I)
_ACCOUNT = re.compile(r"/(?:log-?in|log-?on|sign-?in|sign-?on|account|my-?account|cart|basket|checkout|bag|wishlist|wp-login\.php|wp-admin|"
                      r"password[-_]?reset|lost-password|forgot-password)(?:/|\.\w+$|$)", re.I)
_LISTING = re.compile(r"/(?:category|categories|tag|tags|author|page|archive|archives|search|feed|kategorie|categoria|etiqueta)(?:/|$)", re.I)
_DATED = re.compile(r"/(?:19|20)\d\d/\d{1,2}/")
_PICTURE_PAGE = re.compile(r"/(?:19|20)\d\d/\d{1,2}/(?:\d{1,2}/)?[^/]+/[^/]+/?$|/attachment/", re.I)  # WordPress makes one for every picture
_ARTICLE_FOLDER = re.compile(r"/(?:blogs/[^/]+|blog|news|articles?|posts?|guides?|insights|stories|magazine|journal|learn|resources|aktuelles|ratgeber|"
                             r"actualites|noticias|notizie|nieuws|artikel|articulos)/(?:[^/]+/)*[^/]*[^/\d][^/]*/?$", re.I)
# 'Article' and 'BlogPosting' prove nothing: website builders put them on the home page and on the page about the company.
_ARTICLE_TYPES = {"newsarticle", "techarticle", "analysisnewsarticle", "reportagenewsarticle", "opinionnewsarticle", "reviewnewsarticle"}

PRIVACY = ("privacy", "privacy policy", "data protection", "datenschutz", "datenschutzerklarung", "confidentialite",
           "politique de confidentialite", "privacidad", "politica de privacidad", "proteccion de datos", "informativa privacy",
           "privacybeleid", "privacyverklaring", "privacidade", "prywatnosci", "integritetspolicy", "personvern", "persondatapolitik",
           "tietosuoja", "gizlilik", "kvkk", "конфиденциальности", "конфіденційності", "персональных данных", "プライバシー", "個人情報",
           "隐私", "隱私", "개인정보", "الخصوصية", "سياسة الخصوصية", "رازداری", "پرائیویسی", "פרטיות", "गोपनीयता", "निजता", "प्राइवेसी")
TERMS = ("terms", "terms of use", "terms of service", "conditions", "tos", "legal", "legal notice", "agb", "geschaftsbedingungen",
         "nutzungsbedingungen", "impressum", "cgv", "cgu", "conditions generales", "mentions legales", "aviso legal", "terminos",
         "condiciones", "condizioni", "termini", "note legali", "voorwaarden", "termos", "condicoes", "regulamin", "villkor", "vilkar",
         "vilkår", "ehdot", "kosullari", "условия", "соглашение", "правила", "умови", "利用規約", "特定商取引法", "条款", "條款", "약관",
         "الشروط", "شرائط", "شروط", "תקנון", "תנאי", "शर्तें", "शर्तों", "नियम", "terms and conditions", "terms conditions")
COOKIES = ("cookie", "cookies", "cookie policy", "disclaimer", "accessibility", "accessibility statement", "imprint", "refund policy",
           "returns policy", "shipping policy", "widerruf", "widerrufsrecht", "gdpr", "modern slavery statement", "copyright")
OUR_STORY = ("our story", "who we are", "about", "the company", "our company", "meet the team", "our team", "team", "das team", "unser team", "equipo", "nuestro equipo", "conoce al equipo", "equipe", "notre equipe", "unsere geschichte", "uber",
             "unternehmen", "qui sommes nous", "a propos", "notre histoire", "la maison", "quienes somos", "nosotros", "conocenos",
             "la clinica", "sobre", "chi siamo", "la nostra storia", "over ons", "o nas", "om oss", "om os", "hakkimizda", "о нас",
             "про нас", "会社概要", "会社案内", "企業情報", "について", "のこと", "关于", "關於", "회사소개", "من نحن", "عن الشركة", "نبذة",
             "تعارف", "ہمارے بارے میں", "درباره", "אודות", "हमारे बारे में", "के बारे में")
REACH_US = ("contact", "contacts", "get in touch", "contact form", "support", "help centre", "help center", "customer service", "kontakt",
            "kontaktformular", "contacto", "contactar", "cita", "contactez", "nous contacter", "contatti", "contato", "contacten",
            "yhteystiedot", "iletisim", "контакты", "контакти", "связаться", "お問い合わせ", "お問合せ", "联系", "聯絡", "문의",
            "اتصل", "تواصل", "رابطہ", "تماس", "צור קשר", "संपर्क", "संपर्क करें")
PRICES = ("pricing", "price", "prices", "price list", "plans", "fees", "our fees", "rates", "tariffs", "cost", "costs", "preise",
          "preisliste", "kosten", "tarife", "tarif", "tarifs", "prix", "nos tarifs", "precios", "precio", "tarifas", "prezzi", "listino",
          "tariffe", "prijzen", "tarieven", "precos", "planos", "cennik", "ceny", "priser", "prislista", "hinnat", "hinnasto",
          "fiyatlar", "fiyatlandirma", "цены", "тарифы", "ціни", "料金", "価格", "价格", "價格", "요금", "가격", "الأسعار", "اسعار",
          "الباقات", "قیمت", "قیمتیں", "מחירים", "मूल्य", "कीमत")
TRUST = {"about": (*sorted(ABOUT), *OUR_STORY), "contact": (*sorted(CONTACT), *REACH_US), "privacy": PRIVACY, "terms": TERMS}
_FOLDED = {name: tuple({fold(apart(w)) for w in words} - {""})
           for name, words in {**TRUST, "prices": PRICES, "cookies": COOKIES}.items()}
MAX_LABEL = 60  # a longer link is a sentence or a headline, not the name of a page


def says(text: str, what: str) -> bool:
    """Whether a menu label, or the last part of an address, names this kind of page."""
    folded = fold(apart(str(text or "")[:200]))
    return bool(folded) and len(folded) <= MAX_LABEL and any(has(folded, word) for word in _FOLDED[what])


def path_of(url: str) -> str:
    try:
        return urllib.parse.unquote(urllib.parse.urlsplit(url).path) or "/"
    except ValueError:
        return "/"


def names_kind(url: str, text: str, what: str) -> bool:
    """Whether a link leads to this kind of page, by its words or by its address."""
    parts = [re.sub(r"\.(?:html?|php|aspx?)$", "", p, flags=re.I) for p in path_of(url).split("/") if p]
    if what == "terms" and any(says(p, "privacy") for p in parts[-1:]):
        return says(text, what) and not says(text, "privacy")  # '/legal/privacy' is one page, not two
    return says(text, what) or any(says(p, what) for p in parts[-1:])


def trust_words(links: list[dict], limit: int = 60) -> list[list[str]]:
    """[kind, address] for each link of a page that leads to who is behind the site, how to reach them, or the small print."""
    found: list[list[str]] = []
    for link in links:
        text, href = link.get("text") or "", (link.get("href") or "").strip()
        if len(found) >= limit or not href or href.lower().startswith(("javascript:", "tel:")):
            continue
        if href.lower().startswith("mailto:"):
            found.append(["contact", href[:200]])
            continue
        place = href.split("#", 1)[1] if href.startswith("#") or "/#" in href else ""
        found += [[kind, href[:200]] for kind in (*TRUST, "prices")
                  if (names_kind(href, text, kind) if not place else says(text, kind) or says(place, kind))]
    return found[:limit]


def is_account(url: str) -> bool:
    return bool(_ACCOUNT.search(path_of(url)))


def is_legal(page: dict) -> bool:
    """A privacy, terms, cookie or legal page: nobody searches for it, so its headline and its date are no problem to solve."""
    last = path_of(page.get("final_url") or page["url"]).rstrip("/").rsplit("/", 1)[-1]
    title = re.split(r"\s[|\-–—:·]\s", str(page.get("title") or ""))[0]
    return any(says(last, kind) or says(title, kind) for kind in ("privacy", "terms", "cookies"))


def is_minor(page: dict) -> bool:
    """A page that is part of every website but that no buyer looks for: legal, account, basket, search and listing pages."""
    url = page.get("final_url") or page["url"]
    return is_account(url) or bool(_LISTING.search(path_of(url))) or is_legal(page)


def is_article(page: dict) -> bool:
    """In a blog, news or guides folder, under a date, or marked as a news article. A list of articles is not one."""
    if page.get("depth", 1) == 0 or is_minor(page):
        return False
    if {str(t).lower() for t in page.get("schema_types") or []} & _ARTICLE_TYPES:
        return True
    path = path_of(page.get("final_url") or page["url"])
    return bool(_ARTICLE_FOLDER.search(path) or _DATED.search(path))


def is_picture_page(url: str) -> bool:
    return bool(_PICTURE_PAGE.search(path_of(url)))


def ascii_name(host: str) -> str:
    """'münchen.de' as it goes over the line: 'xn--mnchen-3ya.de'. Raises UnicodeError for a name that cannot exist."""
    return host if host.isascii() else host.encode("idna").decode("ascii")


def ascii_host(url: str) -> str:
    """The address with the name of the website in that one spelling. An address that cannot be read stays as it is."""
    if url.isascii():
        return url
    try:
        parts = urllib.parse.urlsplit(url)
        name, port = ascii_name(parts.hostname or ""), parts.port
    except ValueError:  # UnicodeError is one too
        return url
    if not name or "@" in parts.netloc or parts.netloc.isascii():
        return url
    return urllib.parse.urlunsplit(parts._replace(netloc=name if port is None else f"{name}:{port}"))


def _tells_nothing(pair: str) -> bool:
    """A part of an address that never changes the page, also a bare moment in time: '?1766700000'."""
    name, _, value = pair.partition("=")
    return bool(_TRACKING.match(name)) or not value and bool(re.fullmatch(r"\d{9,}|=*", name))


def same_key(url: str) -> str:
    """One key for every way to write the same page: with or without www, https, a closing slash or a campaign name."""
    try:
        parts = urllib.parse.urlsplit(ascii_host(url))
        host = (parts.hostname or "").lower().removeprefix("www.").rstrip(".")
        port = "" if parts.port in (None, 80, 443) else f":{parts.port}"
    except ValueError:
        return url
    path = re.sub(r"/index\.(?:html?|php)$", "/", urllib.parse.unquote(parts.path) or "/", flags=re.I).rstrip("/")
    asked = [pair for pair in parts.query.split("&") if pair and not _tells_nothing(pair)]
    return host + port + path + ("?" + "&".join(sorted(asked)) if asked else "")


def only_filters(url: str) -> bool:
    """Whether everything after the '?' sorts or filters one list, so the address is a copy of that list."""
    try:
        names = [pair.split("=", 1)[0] for pair in urllib.parse.urlsplit(url).query.split("&") if pair]
    except ValueError:
        return False
    return bool(names) and all(_FILTERS.match(n) or _TRACKING.match(n) or n.isdigit() for n in names)


def seen_length(text: str) -> int:
    """How long a line looks: vowel signs above or below a letter take no room, a Chinese or Japanese letter takes two."""
    return sum(0 if unicodedata.category(ch) in ("Mn", "Mc", "Me", "Cf") else 2 if unicodedata.east_asian_width(ch) in "WF" else 1
               for ch in str(text or ""))


_MONTH = (r"jan\w*|feb\w*|m[aä]r\w*|apr\w*|ma[iy]o?|june?|july?|jun\w*|jul\w*|aug\w*|sept?\w*|o[ck]t\w*|nov\w*|de[cz]\w*|janvier|f[ée]vrier|"
          r"avril|juin|juillet|ao[uû]t|d[ée]cembre|enero|abril|agosto|gennaio|giugno|luglio|settembre|ottobre|dicembre")
_DATE_TEXT = re.compile(rf"\b(?:{_MONTH})\.?\s+(?:\d{{1,2}}(?:st|nd|rd|th)?,?\s+)?20\d\d\b|\b\d{{1,2}}(?:st|nd|rd|th|\.)?\s+(?:de\s+)?(?:{_MONTH})\.?,?\s+"
                        r"(?:de\s+)?20\d\d\b|\b20\d\d-\d\d-\d\d\b|\b\d{1,2}[./]\d{1,2}[./]20\d\d\b|20\d\d年\d{1,2}月", re.I)
_WRITER_TEXT = re.compile(r"(?:^|[\s|•·])(?:(?:[Ww]ritten |[Rr]eviewed |[Pp]osted )?[Bb]y|BY|[Vv]on|[Pp]ar|[Pp]or|[Dd]oor|[Aa]uthor:|[Aa]utor:)\s+"
                          r"[A-ZÀ-Þ][\w'’.-]+(?:\s+[A-ZÀ-Þ][\w'’.-]+){1,3}")


def shows_date(text: str) -> bool:
    return bool(_DATE_TEXT.search(text))


def shows_writer(text: str) -> bool:
    return bool(_WRITER_TEXT.search(text))


def is_own_page(url: str, scope: str) -> bool:
    """On a website many businesses share, whether an address is at or below the one that was typed. No scope: all are."""
    return not scope or (path_of(url).rstrip("/") + "/").startswith(urllib.parse.unquote(scope).rstrip("/") + "/")
