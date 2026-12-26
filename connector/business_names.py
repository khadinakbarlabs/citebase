"""Which words can be the name of something a business sells, and how such a name is written."""
from __future__ import annotations

import re

import tools  # noqa: F401  (puts the shared scripts folder on the import path)
import business_vocab as vocab
import site_prices
import site_words as sw

MAX_NAME = 80
MAX_DETAIL = 160
PLAN_WORDS = {"free", "starter", "start", "basic", "basics", "lite", "light", "standard", "plus", "pro", "professional",
              "premium", "team", "teams", "business", "enterprise", "growth", "scale", "hobby", "personal",
              "individual", "individuals", "solo", "agency", "advanced", "ultimate", "essential", "essentials", "unlimited",
              "core", "elite", "gold", "silver", "bronze", "platinum", "startup", "company", "organization", "organizations",
              "freelancer", "creator", "max", "family", "student", "developer", "developers", "economy", "deluxe",
              "launch", "small", "medium", "large", "beginner", "gratis", "kostenlos", "gratuit", "entreprise",
              "unternehmen"}
_FILLER = {"service", "services", "solution", "solutions", "software", "our", "the", "and", "a", "an", "for", "of",
           "online", "product", "products", "tool", "tools", "leistungen", "plan"}
_TAIL = re.compile(r"[\s→›»>+↗⟶▸▾▼*·•|:,–—-]+$")
_COUNT = re.compile(r"\s*\(\d{1,5}\)$|\s+\d{1,4}\s+(?:products?|items?)$", re.I)
_GLUED = re.compile(r"(?<=[a-z]{4})\d{1,4}$")  # 'Leads16': a counter that stood right behind the word
_WHOLE_SHELF = re.compile(r"^(?:all (?!in\b|over\b|day\b|the\b|inclusive|purpose|seasons?\b|weather|natural|terrain|star\b)"
                          r"(?=[^\W\d_]{3,}$)|shop (?:all )?(?=[^\W\d_]{3,}))", re.I)
_LABELS = re.compile(r"(?<=\w)(?:\s+|\s*-\s*)(?:New|NEW|Neu|NEU|Save|SAVE|Sale|SALE|Beta|BETA|Hot|HOT|Popular|Soon|"
                     r"Coming soon|Overview)$")
_SIZES = re.compile(r"^(?:TU|XXS|XS|XL|XXL|S M|S L|M L|S|M|L|S/M|M/L)(?: (?:XXS|XS|S|M|L|XL|XXL))*\s+(?=[A-Z][A-Z-]{3,}\s)")
_NOTE = re.compile(r"\s*\([^()]*\b(?:wip|draft|test|todo|copy|do not use)\b[^()]*\)", re.I)  # left behind by the site's editors
_GIFTS = re.compile(r"(?:cadeaux?|geschenke?|gifts?|regalos?|regali) (?:entre|under|over|unter|ab|bis|für|fuer|pour|"
                    r"for|para|per|moins|up)\b", re.I)
_CLAIM = re.compile(r"^(?:two|three|four|five|six|seven|eight|nine|ten|hundreds|thousands)\b|"
                    r"^\W*\d[\d.,]*\s*(?:\+|%|k\b|m\b|x\b|/(?:5|10)\b|years?|stores|customers|clients|users|reviews|"
                    r"stars?|countries|hours|days|minutes|projects|companies|teams|people|happy)", re.I)
_GIFT_CARD = re.compile(r"\be?-?gift (?:cards?|certificates?|vouchers?)\b", re.I)
_SEVERAL = re.compile(r"^\(|\bvs\b|\bversus\b|\bcompetitors?\b|\balternatives? to\b|"
                      r"[?!©@#{}\[\]<>|=_]|https?:|www\.|javascript:|\.\s|\.$|^[\"'“”‘’«„]|:$", re.I)
_STEP = re.compile(r"^(?:step\s*)?0?\d[.):]?\s+(?=[^\W\d_])", re.I)
_PERSONS = re.compile(r"[\w-]+['’]s? (?:contact|details|profile|bio|biography|story|email|number|experience)\b", re.I)
# '1,50 kg-Laib' or '500 g bag' is a size of something. '500 g coffee' names the thing as well.
_AMOUNT = re.compile(r"\W*(?:(?:ca|approx)\.? )?\d+(?:[.,]\d+)?(?:\s*x\s*\d+(?:[.,]\d+)?)?\s*-?(?:kg|gr?|mg|ml|cl|dl|l|oz|fl oz|lbs?|cm|mm|"
                     r"in|inch(?:es)?|stk|stück|pcs?|pieces?|pack|er|lit(?:re|er)s?)\b[\s-]*(?:laib|loaf|glas|dose|flasche|bottles?|"
                     r"bag|pack|pouch|box|jar|tin|tüte|beutel|karton|packung|piece|stück|size)?\W*", re.I)
_FILE = re.compile(r"\S+\.(?:c|h|cpp|py|sh|sed|awk|html?|php|txt|csv|xml|json|css|pdf|docx?|xlsx?|zip|tar|gz|tgz|exe|dmg|jpe?g|png|gif)|"
                   r"(?:makefile|readme|license|changelog)", re.I)
_BOOKING = re.compile(r"(?:pedir |reservar |solicitar )?citas? previas?(?: online)?|(?:online )?termin(?:e|vereinbarung|buchung)?(?: online)?"
                      r"(?: buchen| vereinbaren)?|(?:prendre |prise de )?rendez vous(?: en ligne)?|(?:prenota|prenotazioni)(?: online)?|"
                      r"online (?:bookings?|appointments?|reservations?|reservierung)|reserva(?:r|s)?(?: online)?")
# Buttons and stock notes that stand right beside a product's name.
_BUTTONS = re.compile(r"\b(?:add to (?:cart|basket|bag)|sold out|out of stock|in stock|quick (?:view|shop|buy|add)|buy now|in den warenkorb|"
                      r"ausverkauft|nicht vorrätig|ajouter au panier|épuisé|rupture de stock|añadir al carrito|agotado|aggiungi al "
                      r"carrello|esaurito|in winkelwagen|uitverkocht|adicionar ao carrinho|esgotado|dodaj do koszyka|lägg i "
                      r"varukorg(?:en)?|legg i handlekurv(?:en)?|læg i kurv(?:en)?|sepete ekle)\b|カートに入れる|在庫(?:なし|切れ|あり)|"
                      r"売り切れ|閉じる|加入购物车|加入購物車|售罄|장바구니(?:에 담기| 담기)?|품절|أضف إلى السلة|نفدت الكمية|в корзину|нет в наличии", re.I)
_SCHOOL_YEAR = re.compile(r"(?:year|grade|class|klasse|form|reception|nursery)(?: \d{1,2})? news|(?:year|grade|class|klasse|form) \d{1,2}")
_TIER = re.compile(r"\s+(?:features?|plans?|tier|package|edition|subscription|account|membership)$", re.I)


def calm(text: str) -> str:
    """'LEATHER ALTERNATIVES' -> 'Leather alternatives'. 'SEO', 'MVP' and names with small letters stay as they are."""
    letters = [ch for ch in text if ch.isalpha()]
    if len(letters) < 5 or not all(ch.isupper() for ch in letters):
        return text
    line = re.sub(r"[^\W\d_]+", lambda m: m[0] if m[0].lower() in vocab.ACRONYMS else m[0].lower(), text)
    return line[:1].upper() + line[1:]


def tidy_name(raw) -> str:
    name = re.sub(r"[™®℠]", "", sw.clean(raw, 200)).replace("’", "'")
    name = " ".join(_BUTTONS.sub(" ", name).split()) or name
    name = _GLUED.sub("", _COUNT.sub("", _TAIL.sub("", name))).strip(" \"'“”.")
    name = _NOTE.sub("", re.sub(r",\s*(?=\()", " ", _SIZES.sub("", name)))
    halves = name.split(" - ")
    name = halves[0] if len(halves) == 2 and sw.fold(halves[0]) == sw.fold(halves[1]) else name
    name = re.sub(r"^(?:upcoming|latest|recent|current)\s+(?=\w)", "", name, flags=re.I)
    name = _LABELS.sub("", name) or name  # 'Travel bags New' is 'Travel bags' with a badge on it
    name = name[:1].upper() + name[1:] if name.islower() else calm(name)
    name = _WHOLE_SHELF.sub("", name) or name  # 'All mugs' and 'Shop mugs' are links to the mugs
    name = name[:1].upper() + name[1:] if name.islower() else name
    return re.sub(r"^(?:our|unsere|nos|nuestros|i nostri|onze|nossos)\s+(?=\w)", "", name,
                  flags=re.I) if len(name.split()) > 2 else name


def plan_name(name: str) -> str:
    """'Standard Features' and 'Pro plan' name the plans Standard and Pro. '' when the words are not a plan's name."""
    bare = _TIER.sub("", name).strip()
    return bare if bare != name and sw.fold(bare) in PLAN_WORDS else ""


def row(name, kind: str, weight: float, source: str, *, detail="", price="", url="", own=False) -> dict:
    """One find. `own` means the address is the offer's own page."""
    line = sw.clean(detail, MAX_DETAIL)
    return {"name": tidy_name(name), "type": kind, "detail": "" if sw.INSTRUCTION.search(sw.clean(detail, 600)) else line,
            "price": price, "url": url, "source": source, "weight": weight, "own": own}


_LABELLED = re.compile(r"^(\w+): ")


def is_generic(name: str) -> bool:
    label = _LABELLED.match(name)
    if label and sw.fold(label[1]) in vocab.GENERIC:  # 'Content: gift banner' is a tile of the shop's own page
        return True
    return all(word in vocab.GENERIC or word.isdigit() for word in sw.fold(name).split())


def borrowed(name: str) -> bool:
    """'Chrome & Gmail' or 'Google Calendar': other firms' products, which software connects to but does not sell."""
    words = sw.fold(name).split()
    return any(w in vocab.OTHER_FIRMS for w in words) and all(
        w in vocab.OTHER_FIRMS | vocab.FIRM_PRODUCTS or w.isdigit() for w in words)


def is_gift_shelf(name: str) -> bool:
    """'Gifts under $50': a way to browse a shop, not something it sells."""
    return bool(_GIFTS.match(name))


def _is_sentence(name: str) -> bool:
    """A button, promise, instruction, date or story rather than a name."""
    first, rest = (name.casefold().split(" ", 1) + [""])[:2]
    states = first in vocab.STATES and rest and not rest.startswith(("&", "and ", "+", "/"))  # 'Covers & cases' are goods
    talks = first in vocab.VERBS_FIRST and len(name.split()) >= 4 or name.count("(") != name.count(")")
    return bool(talks or is_gift_shelf(name) or _STEP.match(name) or _PERSONS.search(name) or sw.DANGLING.search(name)
                or sw.ALL_OF.match(name) or sw.READING.search(name) or sw.OPENING.match(name) or sw.SPOKEN.search(name)
                or sw.DATE.search(name) or sw.INSTRUCTION.search(name) or states)


def usable(name: str, brand: str, *, words: int = 6, plan: bool = False) -> bool:
    """True when the words can be the name of something sold: not a button, slogan, date, claim, menu word or the brand itself."""
    key = sw.fold(name)
    if not 2 <= len(name) <= MAX_NAME or not re.search(r"[^\W\d_]{2}", name) or len(name.split()) > words:
        return False
    if plan and key in PLAN_WORDS:
        return True
    if key.removeprefix("the ") in sw.NOISE or sw.group_of(name) or key in sw.BADGE or is_generic(name):
        return False
    if _BUTTONS.search(name) or _AMOUNT.fullmatch(name) or _FILE.fullmatch(name) or _BOOKING.fullmatch(key) or (
            _SCHOOL_YEAR.fullmatch(key)) or all(sw.fold(part) in sw.NOISE for part in name.split("/")):
        return False
    if _GIFT_CARD.search(name) or _SEVERAL.search(name) or _CLAIM.match(name) or _is_sentence(name):
        return False
    if site_prices.read(name)[1] >= 0:
        return False
    own = sw.fold(brand)
    if not own or own not in key:
        return True
    rest = " ".join(w for w in key.replace(own, " ").split()
                    if w not in _FILLER)  # 'Acme app' is the brand, 'Acme Payroll' is an offer
    return bool(rest) and rest not in sw.NOISE and rest not in ("app", "official site", "official website", "vs")


def key_of(name: str) -> str:
    """The same thing written two ways gets one key: 'SEO Services' and 'SEO', 'Wedding Cake' and 'Wedding cakes'."""
    words = [w[:-1] if len(w) > 3 and w.endswith("s") and not w.endswith("ss") else w for w in sw.fold(name).split()]
    return " ".join(w for w in words if w not in _FILLER and w + "s" not in _FILLER) or " ".join(words)
