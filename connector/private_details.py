"""Hides email addresses and phone numbers in text that goes on a public page.

People type them into the changes, notes and questions they save. Prices, dates, percentages, web addresses, plain numbers
and order numbers stay as they are, so the page still says what it is about.
"""
from __future__ import annotations

import re

EMAIL_HIDDEN, PHONE_HIDDEN = "(email address hidden)", "(phone number hidden)"

_AT = r"(?:\s{0,2}[@＠]\s{0,2}|%40|\s?[(\[{]\s?(?:at|[@＠])\s?[)\]}]\s?)"
_DOT = r"(?:\.|\s?[(\[{]\s?dot\s?[)\]}]\s?)"
_END = r"(?:xn--[\w-]+|[^\W\d_]{2,})"
EMAIL = (rf"(?<![\w.+'~-])[\w.+'~-]+(?:{_AT}(?:[\w-]+{_DOT})+|\s{{1,2}}at\s{{1,2}}(?:[\w-]+\s{{1,2}}dot\s{{1,2}})+){_END}")  # also "sam at acme dot com"
# What may hold a run of digits and is no phone number. Each is matched before the digits are looked at.
KEPT = (
    r"(?:https?://|www\.)\S+",
    r"(?<![\w@.-])[\w-]+(?:\.[\w-]+)*\.[^\W\d_]{2,}/\S*",                                             # example.com/a/123
    r"(?<!\d)\d{4}([-/.])\d{1,2}\1\d{1,2}(?!\d|[-/.]\d)",                                            # 2026-11-03
    r"(?<!\d)\d{1,2}[-/.]\s?\d{1,2}[-/.]\s?(?:\d{4}|\d{2})(?!\d|[-/. ]\d{2}(?!\d))",                 # 03.11.2026
    r"(?<!\d)(?:19|20)\d{2}\s?[-/–]\s?(?:(?:19|20)\d{2}|\d{2})(?!\d|[-/. ]\d)",                      # 2025-2026
    r"(?<![\d.])\d{1,3}(?:\.\d{1,3}){3}(?!\d|\.\d)",                                                  # 192.0.2.10
    r"[$£€¥₹]\s?\d{1,3}(?:[., ']\d{3})+(?:[.,]\d{1,2})?(?!\d)|[$£€¥₹]\s?\d+(?:[.,]\d+)?",              # €1.234,56
    r"(?<!\d)(?<!\d[., '])\d{1,3}(?:[., ']\d{3})*(?:[.,]\d+)?\s?(?:[$£€¥₹%]|(?:EUR|USD|GBP|CHF)\b)",               # 1 234,56 €
)
_EXTENSION = r"\s?(?:x|ext\.?)\s?\d{1,5}"
_RUN = r"\d(?:[\s()./\-‑–]{0,3}\d){6,40}"
PHONE = (rf"(?:(?<![\w.,/&=#-])(?:\+\s?)?\(?{_RUN}|(?<=[^\W\d][,/.;])(?:\+\s?|(?=\(?0))\(?{_RUN}|(?<=[,/])\(?\d{{3}}\)?[-. ]\d{{3}}[-. ]\d{{4}})"  # Sam,415-555-0123
         rf"(?:{_EXTENSION})?(?!\w)")
FOUND = re.compile(rf"(?P<email>{EMAIL})|(?P<kept>{'|'.join(KEPT)})|(?P<phone>{PHONE})".replace(r"\1", "(?P=sep)")
                   .replace(r"\d{4}([-/.])", r"\d{4}(?P<sep>[-/.])"), re.IGNORECASE)
IN_LINK = re.compile(rf"(?P<email>{EMAIL})|(?P<phone>(?:(?<=wa\.me/)|(?<=[?&]phone=)|(?<=[?&]tel=))(?:\+|%2B)?\d{{7,15}})", re.IGNORECASE)

PHONE_WORD = (r"(?:tele?phone|tel|phone|call(?:ed)?|mobile|mobil|handy|cell|whats\s?app|sms|texted|fax|ring|rang|fon|telefon|anruf|"
              r"rufnummer|téléphone|portable|teléfono|telefono|telefone|móvil|cellulare|telemóvel|celular|telefoon|gebeld)")
SAID_PHONE = re.compile(rf"\b{PHONE_WORD}\b[^\d\n]{{0,15}}$", re.IGNORECASE)
SAID_PHONE_NUMBER = re.compile(rf"\b{PHONE_WORD}\W{{0,3}}(?:no|nr|number|nummer|num|número|numero)?\W{{0,4}}$", re.IGNORECASE)
SAID_REFERENCE = re.compile(
    r"(?:\b(?:order|invoice|ref|reference|ticket|case|sku|id|isbn|ean|gtin|item|article|artikel|property|account|version|customer|"
    r"bestellung|bestellnummer|rechnung|rechnungsnummer|auftrag|auftragsnummer|kundennummer|commande|facture|pedido|factura|ordine|"
    r"fattura|ordernummer|factuur|encomenda|no|nr)\b\W{0,3}(?:(?:number|no|nr|nummer|num|número|numero|n°)\b)?\W{0,4}|#)$", re.IGNORECASE)


def _is_phone(raw: str, before: str) -> bool:
    raw = re.sub(rf"{_EXTENSION}$", "", raw, flags=re.IGNORECASE)
    groups = re.findall(r"\d+", raw)
    digits = "".join(groups)
    sizes = [len(g) for g in groups]
    thousands = len(sizes) > 1 and sizes[0] <= 3 and set(sizes[1:]) == {3} and bool(re.fullmatch(r"\+?\s?[\d .]+", raw))
    if not 7 <= len(digits) <= 15:
        return False
    if raw.startswith("+"):
        return len(digits) >= 8 and not (thousands and len(digits) < 10)  # "+12 500 000 views" is a gain
    if SAID_PHONE_NUMBER.search(before):
        return True
    said, american = SAID_REFERENCE.search(before), sizes == [3, 3, 4]
    if said and american and re.match(r"n[or]\b", said[0], re.IGNORECASE):  # "No. 415-555-0123" says number, not order number
        return True
    if said or digits.startswith("000") or (len(digits) == 13 and digits[:3] in ("978", "979")):
        return False
    if (thousands and (sizes[0] == 1 or raw.endswith("000"))) or re.fullmatch(r"0\.\d+", raw):
        return False  # "Mobile traffic 1 250 000" is a count
    if SAID_PHONE.search(before):
        return True
    if digits.startswith("0"):
        return len(digits) >= (10 if digits.startswith("00") else 9)
    if thousands:  # 612 345 678 is how a Spanish number is written, and hardly ever a count in a report
        return " " in raw and len(digits) == 9 and digits[0] in "6789"
    if raw.startswith("("):
        return len(digits) >= 9 and not re.match(r"\((?:19|20)\d\d\)", raw)
    if sizes == [3, 3, 3]:  # 500-123-456 is a mobile number, 100-200-300 a range
        return digits[0] in "56789"
    return american or sizes in ([1, 3, 3, 4], [5, 5], [3, 4, 4], [3, 2, 2, 2])


def _numbers(raw: str, before: str) -> str:
    """One run of digits without the phone numbers in it. Two can stand next to each other, or something else behind one."""
    parts = re.split(r"(\s*/\s*)", raw)
    if len(parts) > 1 and sum(len(re.findall(r"\d", part)) >= 9 for part in parts) > 1:
        return "".join(part if n % 2 else _numbers(part, before) for n, part in enumerate(parts))
    opened = raw[:1] if raw.startswith("(") and ")" not in raw else ""  # "(0171 5551234)": the bracket is not the number's
    if _is_phone(raw[len(opened):], before):
        return opened + PHONE_HIDDEN
    if len(re.findall(r"\d", raw)) > 15 and (raw[0] in "+0(" or SAID_PHONE.search(before)):  # a phone number and something behind it
        cuts = [m for m in re.finditer(r"\s+(?:[-–]\s+)?", raw) if _is_phone(raw[:m.start()], before)]
        cut = next((m for m in cuts if raw[m.end()] in "+0(" or "\n" in m[0]), cuts[-1] if cuts else None)
        if cut:
            return PHONE_HIDDEN + cut[0] + _numbers(raw[cut.end():], "")
    first = re.match(r"(?:\(?\d{3}\)?[-.]\s?\d{3}[-.]|\(\d{3}\) \d{3}[-. ])\d{4}(?=[\s,;/])", raw)  # 415-555-0123 24/7
    return PHONE_HIDDEN + _numbers_after(raw[first.end():]) if first and _is_phone(first[0], before) else raw


def _numbers_after(rest: str) -> str:
    """What stands behind a hidden number, which can be another one."""
    gap = re.match(r"\W*", rest)[0]
    return gap + (_numbers(rest[len(gap):], "") if len(rest) > len(gap) else "")


def hide(text: str) -> str:
    """The text with every email address and phone number in it taken out."""
    def shown(found: re.Match) -> str:
        if found["email"]:
            return EMAIL_HIDDEN
        if found["kept"]:
            return IN_LINK.sub(lambda m: EMAIL_HIDDEN if m["email"] else PHONE_HIDDEN, found["kept"])
        return _numbers(found["phone"], text[max(0, found.start() - 40):found.start()])

    return FOUND.sub(shown, text)
