"""Reads a price the way the page writes it: '$19 / month', 'from £35', 'ab 1.290 €' (used by site_business.py, site_schema.py)."""
from __future__ import annotations

import re

SYMBOLS = {"USD": "$", "GBP": "£", "EUR": "€", "INR": "₹", "JPY": "¥", "CNY": "¥", "KRW": "₩", "AUD": "A$", "CAD": "C$",
           "NZD": "NZ$", "SGD": "S$", "HKD": "HK$",
           "BRL": "R$", "ILS": "₪", "TRY": "₺", "UAH": "₴", "VND": "₫", "PHP": "₱", "NGN": "₦", "MXN": "MX$",
           "ZAR": "R"}
CODES = ("USD|EUR|GBP|INR|AUD|CAD|NZD|SGD|HKD|CHF|SEK|NOK|DKK|PLN|CZK|HUF|RON|BGN|TRY|ILS|AED|SAR|QAR|KWD|BHD|OMR|EGP|"
         "MAD|ZAR|NGN|KES|GHS|PKR|BDT|LKR|IDR|MYR|THB|VND|PHP|"
         "JPY|CNY|KRW|TWD|BRL|MXN|ARS|CLP|COP|PEN|UAH|RUB")
_SIGN = r"(?:US\$|A\$|C\$|NZ\$|S\$|HK\$|R\$|MX\$|\$|£|€|₹|¥|₩|₪|₺|₴|₫|₱|₦|Rs\.?\s?|(?:" + CODES + r")\s?)"
_AFTER = r"(?:\s?(?:€|£|₽|₴|₺|₫|zł|Kč|kr\.?|лв\.?|грн|руб\.?|Ft|lei|円|元|원)|\s(?:" + CODES + r"))(?!\w)"
_NUMBER = r"\d{1,3}(?:[.,\s\u00a0\u202f'’]\d{3}){1,4}(?:[.,]\d{1,2})?|\d{1,7}(?:[.,]\d{1,2})?"
AMOUNT = re.compile(r"(?<![\w.,])(?:(?P<sign>" + _SIGN + r")\s?(?P<n1>" + _NUMBER + r")|(?P<n2>" + _NUMBER
                    + r")(?P<unit>" + _AFTER + r"))")
_FROM = re.compile(r"(from|starting at|starts at|starting from|ab|dès|à partir de|a partir de|desde|da|vanaf|od|från|"
                   r"fra|от|від)\s*:?\s*$", re.I)
_WHO = (r"(users?|seats?|members?|agents?|persons?|people|editors?|employees?|hosts?|sites?|locations?|contacts?|nutzer|"
        r"utilisateurs?|usuarios?|utenti?)")
_WHEN = (r"(mo(?:nth)?s?|monthly|yr|year(?:ly)?|annually|week(?:ly)?|day|night|hour|hr|session|class|"
         r"monat|jahr|mois|an|mes|mês|mese|anno|año|ano|maand|jaar|miesiąc|månad|måned)")
_EACH = r"(?:(?:per|a|an|each|pro|par|al|a la|por|/)\s*)"
_PERIOD = re.compile(r"^\W{0,4}" + _EACH + r"?(?:" + _WHO + r"\s*[/,]?\s*" + _EACH + r"?)?" + _WHEN + r"\b"
                     r"(?:\s*[/,]?\s*(?:per|/)\s*" + _WHO + r"\b)?", re.I)
# What some prices are counted in: '$0.75 per 1,000 results', '$2.50 / lookup', and '1 lookup $2.50' the other way round.
METERED = (r"(?:lookups?|results?|requests?|credits?|search(?:es)?|calls?|pages?|records?|rows?|leads?|messages?|emails?|"
           r"images?|tokens?|minutes?|comments?|posts?|profiles?|items?|events?|documents?|contacts?|runs?|queries|query|"
           r"downloads?|orders?|transactions?|words?|reviews?|videos?|places?)")
_UNIT = re.compile(r"^\W{0,3}(?:per|/|for|each|every|pro|par|por)\s*((?:\d[\d.,]*\s?(?:k|m|million|thousand)?\s+)?(?:[^\W\d_][\w-]*\s)"
                   r"{0,2}?" + METERED + r")\b", re.I)
_PLAIN_UNIT = re.compile(r"^\W{0,3}(?:per|/|each)\s*((?:\d[\d.,]*\s?k?\s+)?(?!k\b)[^\W\d_]{1,14})\b", re.I)
_UNIT_BEFORE = re.compile(r"(?<![\w.,])(\d[\d.,]*\s?k?)\s+(" + METERED + r")\s*[:=–—-]?\s*$", re.I)
_ONCE = re.compile(r"^\W{0,4}(?:one[- ]time|once|lifetime|one[- ]off|einmalig|une fois|pago único)\b", re.I)
PERIODS = {"mo": "month", "mos": "month", "months": "month", "monthly": "month", "yr": "year", "yearly": "year",
           "annually": "year", "weekly": "week", "hr": "hour"}
_UNIT_CODES = {"MON": "month", "ANN": "year", "WEE": "week", "DAY": "day", "HUR": "hour", "P1M": "month", "P1Y": "year",
               "P1W": "week"}
MAX_PRICE_TEXT = 40


_RATED = re.compile(r"^\W{0,3}(?:/|per)?\s*\d[\d.,]*\s*k?\s+(?:reviews?|ratings?|stars?|sold|left|orders)\b", re.I)


def _unit(before: str, after: str) -> tuple[str, int] | None:
    """(' / month' or what else the price is counted in, how far it reaches). None when the unit cannot be read."""
    if _RATED.match(after):  # '$150 / 7 reviews' is a price and a rating
        return "", 0
    period = _PERIOD.match(after)
    if period:
        who = (period[1] or period[3] or "").lower()
        who = who[:-1] if who.endswith("s") else {"people": "person"}.get(who, who)
        return (f" / {who}" if who else "") + f" / {PERIODS.get(period[2].lower(), period[2])}", period.end()
    counted = _UNIT.match(after) or _PLAIN_UNIT.match(after)
    if counted:
        return " / " + " ".join(counted[1].split()), counted.end()
    if once := _ONCE.match(after):
        return " once", once.end()
    if re.match(r"\s{0,2}(?:/|per\b)", after, re.I):
        return None
    number = _UNIT_BEFORE.search(before)
    if number and not number[2].lower().startswith("review"):
        return " / " + (number[2] if number[1] == "1" else f"{number[1]} {number[2]}"), 0
    return "", 0


def unit(text: str) -> str:
    """' / user / month' for 'per user per month', '' when the words name no unit."""
    found = _unit("", text or "")
    return found[0] if found and found[1] else ""


def with_payer(price: str, text: str) -> str:
    """'$12 / month' -> '$12 / user / month' when all prices written on the same page are per user."""
    if not re.fullmatch(r"[^/]+ / (?:month|year|week|day)", price):
        return price
    written = [found[0] for hit in AMOUNT.finditer(text or "") if (found := _unit("", text[hit.end():hit.end() + 60]))]
    timed = [u for u in written if re.search(r" / (?:month|year|week|day)$", u)]
    payers = [u.split(" / ")[1] for u in timed if u.count(" / ") == 2]
    if not payers or len(payers) < len(timed):
        return price
    amount, period = price.split(" / ")
    return f"{amount} / {payers[0]} / {period}"


def read(text: str) -> tuple[str, int, int]:
    """(price as shown, where it starts, where it ends), or ('', -1, -1). 'from' and what it is counted in are kept; a price
    counted in something that cannot be read is no price."""
    hit = AMOUNT.search(text or "")
    if not hit:
        return "", -1, -1
    number = (hit["n1"] or hit["n2"]).strip()
    shown = f"{hit['sign'].strip()}{' ' if hit['sign'].strip()[-1] in '.' or hit['sign'].strip()[-1].isalpha() else ''}{number}" if hit[
        "sign"] else f"{number}{hit['unit']}"
    shown = re.sub(r"(?<=\d)[.,]00(?!\d)", "", " ".join(shown.split()))
    before = text[max(0, hit.start() - 40):hit.start()]
    lead = _FROM.search(before[-18:])
    range_end = re.match(r"\s*[-–—]\s*", text[hit.end():])
    upper = AMOUNT.match(text[hit.end() + range_end.end():]) if range_end else None
    top = hit.end() + (range_end.end() + upper.end() if upper else 0)
    unit = _unit(before, text[top:top + 60])
    start = hit.start() - (len(lead[0]) if lead else 0)
    if unit is None:
        return "", start, top
    shown += unit[0]
    if upper and not lead:  # '$29-$42' is a range: it starts at the first amount
        shown = f"from {shown}"
    if lead:
        word = lead[1].lower()
        shown = f"{'from' if word.startswith('start') else word} {shown}"
    if before and not unit[1] and unit[0].startswith(" /"):  # the unit stood before the price: it is not part of the name
        start = hit.start() - len(before) + _UNIT_BEFORE.search(before).start()
    return shown[:MAX_PRICE_TEXT], start, top + unit[1]


def key(price: str) -> tuple[str, str]:
    """(currency, number) of a price, the same for '1290 €' and 'ab 1.290 €'. ('', '') when there is no amount."""
    hit = AMOUNT.search(price or "")
    if not hit:
        return "", ""
    sign = (hit["sign"] or hit["unit"]).strip().rstrip(".").upper().replace("US$", "$")
    number = re.sub(r"[\s'’]", "", hit["n1"] or hit["n2"])
    number = number if number.startswith("0") else re.sub(r"[.,](?=\d{3}(?!\d))", "", number)
    try:
        return SYMBOLS.get(sign, sign), f"{float(number.replace(',', '.')):.2f}"
    except ValueError:  # '$0,000,000' is a counter that has not started
        return "", ""


def written(text: str, most: int = 300) -> dict[tuple[str, str], list[str]]:
    """Every price in a text the way read() shows it, by its key."""
    found: dict[tuple[str, str], list[str]] = {}
    for _ in range(most):
        price, _, end = read(text)
        if end <= 0:
            break
        if price and price not in found.setdefault(key(price), []):
            found[key(price)].append(price)
        text = text[end:]
    return found


def shown(amount, currency, period="", low=False) -> str:
    """A price from page data ('6.50', 'GBP') written the way a page would show it. '' for anything that is not a plain amount."""
    if isinstance(amount, bool) or not isinstance(amount, (int, float, str)):
        return ""
    number = re.sub(r"[^\d.,]", "", str(amount))[:12]
    if not re.fullmatch(r"\d+(?:[.,]\d+)*", number) or not re.search(r"[1-9]", number):
        return ""
    number = re.sub(r"[.,]0+$", "", number) if re.search(r"[.,]\d{1,2}0*$", number) else number
    number = f"{int(number):,}" if re.fullmatch(r"\d{5,}", number) else number  # '42900' -> '42,900'
    code = currency.strip().upper() if isinstance(currency, str) and re.fullmatch(r"\s*[A-Za-z]{3}\s*",
        currency) else ""
    if not code:
        return ""
    price = f"{SYMBOLS[code]}{number}" if code in SYMBOLS else f"{number} {code}"
    word = _UNIT_CODES.get(str(period).strip().upper(), PERIODS.get(str(period).strip().lower(), ""))
    if not word and str(period).strip().lower() in ("month", "year", "week", "day", "hour", "night"):
        word = str(period).strip().lower()
    return ("from " if low else "") + price + (f" / {word}" if word else "")
