"""Where a business is and which language its pages use, each with the reason why.

Both answers steer a paid AI check, so a country needs real proof: an address, a phone code, the web address, or the site
naming it as its home more than once. 'Ham, turkey and cheese' and 'made in Italy' are not proof.
"""
from __future__ import annotations

import re
from collections import Counter

import tools  # noqa: F401  (puts the shared scripts folder on the import path)
import site_words as sw

# code | name | phone code | single-country currency marks | other spellings used in addresses
_TABLE = """us|United States|1||usa,u s a,united states of america,u s,estados unidos,etats unis,vereinigte staaten
gb|United Kingdom|44|£,GBP|uk,u k,great britain,england,scotland,wales,northern ireland,royaume uni,grossbritannien
ca|Canada|1|C$,CAD|
au|Australia|61|A$,AUD|
nz|New Zealand|64|NZ$,NZD|
ie|Ireland|353||eire,republic of ireland
de|Germany|49||deutschland,allemagne,alemania
at|Austria|43||osterreich
ch|Switzerland|41|CHF|schweiz,suisse,svizzera
fr|France|33||frankreich,francia
es|Spain|34||espana,espagne,spanien
it|Italy|39||italia,italie,italien
pt|Portugal|351||
nl|Netherlands|31||nederland,the netherlands,holland,niederlande
be|Belgium|32||belgie,belgique,belgien
lu|Luxembourg|352||
se|Sweden|46|SEK|sverige
no|Norway|47|NOK|norge
dk|Denmark|45|DKK|danmark
fi|Finland|358||suomi
is|Iceland|354||island
pl|Poland|48|zł,PLN|polska
cz|Czechia|420|Kč,CZK|czech republic,cesko,ceska republika
sk|Slovakia|421||slovensko
hu|Hungary|36|HUF,Ft|magyarorszag
ro|Romania|40|RON,lei|
bg|Bulgaria|359|BGN|българия
gr|Greece|30||hellas,ελλαδα
tr|Turkey|90|₺,TRY|turkiye
ua|Ukraine|380|₴,UAH,грн|україна
ru|Russia|7|₽,RUB|россия
il|Israel|972|₪,ILS|ישראל
ae|United Arab Emirates|971|AED|uae,u a e,dubai
sa|Saudi Arabia|966|SAR|ksa,السعودية
qa|Qatar|974|QAR|
kw|Kuwait|965|KWD|
eg|Egypt|20|EGP|مصر
ma|Morocco|212|MAD|maroc
za|South Africa|27|ZAR|
ng|Nigeria|234|₦,NGN|
ke|Kenya|254|KES|
gh|Ghana|233|GHS|
in|India|91|₹,INR|bharat
pk|Pakistan|92|PKR|
bd|Bangladesh|880|BDT|
lk|Sri Lanka|94|LKR|
np|Nepal|977||
sg|Singapore|65|S$,SGD|
my|Malaysia|60|MYR|
id|Indonesia|62|IDR|
th|Thailand|66|THB|
vn|Vietnam|84|₫,VND|viet nam
ph|Philippines|63|₱,PHP|
hk|Hong Kong|852|HK$,HKD|
tw|Taiwan|886|TWD|
jp|Japan|81|JPY|日本
kr|South Korea|82|₩,KRW|대한민국,korea
cn|China|86|CNY|中国
br|Brazil|55|R$,BRL|brasil
mx|Mexico|52|MX$,MXN|
ar|Argentina|54|ARS|
cl|Chile|56|CLP|
co|Colombia|57|COP|
pe|Peru|51|PEN|"""
COUNTRIES = {row.split("|")[0]: row.split("|") for row in _TABLE.splitlines()}
NAMES = {code: row[1] for code, row in COUNTRIES.items()}
_SPELLINGS = {sw.fold(word): code for code, row in COUNTRIES.items() for word in (row[1], *row[4].split(","))
              if word} | {code: code for code in COUNTRIES} | {"uk": "gb"}
_PHONES = {row[2]: code for code, row in COUNTRIES.items() if row[2] != "1"}
# Country endings many businesses use for how they look, not for where they are.
_STYLE_ENDINGS = {"co", "io", "ai", "me", "tv", "ly", "gg", "to", "fm", "is", "so", "sh"}
LANGUAGES = {"en": "English", "de": "German", "fr": "French", "es": "Spanish", "it": "Italian", "pt": "Portuguese",
             "nl": "Dutch", "sv": "Swedish", "no": "Norwegian", "da": "Danish", "fi": "Finnish",
             "pl": "Polish", "cs": "Czech", "sk": "Slovak", "hu": "Hungarian", "ro": "Romanian", "bg": "Bulgarian",
             "el": "Greek", "tr": "Turkish", "ru": "Russian", "uk": "Ukrainian", "he": "Hebrew",
             "ar": "Arabic", "fa": "Persian", "ur": "Urdu", "hi": "Hindi", "bn": "Bengali", "id": "Indonesian",
             "ms": "Malay", "vi": "Vietnamese", "th": "Thai", "ja": "Japanese", "ko": "Korean",
             "zh": "Chinese", "ca": "Catalan", "hr": "Croatian", "sl": "Slovenian", "sr": "Serbian", "lt": "Lithuanian",
             "lv": "Latvian", "et": "Estonian", "is": "Icelandic", "ga": "Irish"}
_COMMON = {"en": "the and of to for with your is are our you from that this we",
           "de": "der die das und für mit ist wir ihre sie von auf ein eine nicht zu aus unsere unserer den im",
           "fr": "le la les des et pour avec est nous vous votre dans une un sur du au nos qui",
           "es": "el los las y para con es de una un en tu su por nuestros que del",
           "ca": "els les i per amb és de una un en la que del nostres als aquest més",
           "it": "il gli di e per con è la una un che nel della dei i nostri sono",
           "pt": "o os as e para com é uma um em seu sua não do da dos nossos que",
           "nl": "de het een en van voor met is wij uw onze op in zijn dat je",
           "sv": "och att det för med är vi på en ett av din som till från inte eller kan om efter nu",
           "da": "og at det for med er vi på en et af din som til den fra ikke eller kan om efter nu hvad mig dig meget",
           "no": "og å det for med er vi på en et av din som til den fra ikke eller kan om etter nå hva meg deg mye",
           "is": "og að er við fyrir með til sem ekki eða frá um þú",
           "pl": "i w z na do się jest dla nasze oraz że",
           "tr": "ve bir için ile bu en çok daha", "fi": "ja on ei että se ovat sekä",
           "ro": "și de la cu pentru este în",
           "cs": "a v na se je pro s to jsou že jako od ale který nebo naše jsme vám",
           "sk": "a v na sa je pre s to sú že ako od ale ktorý alebo naše sme vám",
           "hr": "i u na je za se su od s koji ili naše smo vam kao",
           "hu": "és a az hogy nem egy van vagy meg mint",
           "id": "dan yang untuk dengan di dari ini kami bisa karena adalah gratis perusahaan",
           "ms": "dan yang untuk dengan di dari ini kami boleh kerana ialah percuma syarikat",
           "vi": "và của cho các là với được"}
COMMON = {code: set(words.split()) for code, words in _COMMON.items()}
# Short words that are also English, or pieces of it ("men's" leaves an "s"). They never prove another language.
_SHARED = set("a i s t d o e to on in me no so do per pro men die den des con la le en el is it de un an at am be as by or us "
              "of for from with you your our all are not my he she we this that the and new top set over is was".split())
_SAME_TAG = {"nb": "no", "nn": "no", "iw": "he", "in": "id"}
# Languages whose words look alike. Some have no name in LANGUAGES: a site marked with one of those gets no answer.
_RELATED = ({"no", "da", "sv", "is", "fo"}, {"es", "ca", "pt", "gl", "it"}, {"cs", "sk", "pl", "hr", "sl", "sr", "bs"},
            {"id", "ms", "jv", "su"}, {"nl", "de", "af", "lb", "fy"}, {"tr", "az"}, {"fi", "et"}, {"ro", "mo"})
_SCRIPTS = {"han": re.compile(r"[\u4e00-\u9fff]"), "hangul": re.compile(r"[\uac00-\ud7af]"),
            "arabic": re.compile(r"[\u0600-\u06ff]"), "hebrew": re.compile(r"[\u0590-\u05ff]"),
            "cyrillic": re.compile(r"[\u0400-\u04ff]"), "greek": re.compile(r"[\u0370-\u03ff]"),
            "devanagari": re.compile(r"[\u0900-\u097f]"), "bengali": re.compile(r"[\u0980-\u09ff]"),
            "thai": re.compile(r"[\u0e00-\u0e7f]")}
# Who writes in an alphabet, the most common language first.
_WRITTEN_IN = {"han": "zh", "kana": "ja", "hangul": "ko", "arabic": "ar ur fa ps sd ug ku ckb", "hebrew": "he yi",
               "cyrillic": "ru uk bg sr mk be kk ky mn tg", "greek": "el", "devanagari": "hi mr ne sa", "bengali": "bn as",
               "thai": "th"}
# Letters only one language of an alphabet uses. The rarer languages stand first: Urdu has the letters of Persian as well.
_ONLY_IN = {"ps": "ټډړښځڅ", "sd": "ڄڃٻڀڌ", "ckb": "ڕڵێۆ", "ur": "ٹڈڑںےہھ", "fa": "پچژگ",
            "kk": "әғқңұһ", "be": "ў", "mk": "ѓќѕ", "sr": "ђћџљњј", "uk": "іїєґ", "bg": "ъ", "mr": "ळ"}
_SHARES_LETTERS = {"ur": ("fa",), "ps": ("fa",), "sd": ("fa", "ur"), "ug": ("fa", "ckb", "ur"), "ku": ("fa", "ckb"), "ckb": ("fa",),
                   "mk": ("sr",), "be": ("uk",), "kk": ("uk",), "ky": ("kk",), "mn": ("kk",), "tg": ("kk",), "ne": ("mr",)}
MOSTLY_SIGNS = 0.3  # one Chinese or Korean sign says as much as a few letters
OWN_LETTERS = 0.01  # of all letters: more than a name or a quotation in another language
CLEARLY_MORE = 1.5


def country_code(value: str) -> str:
    return _SPELLINGS.get(sw.fold(value), "")


# ---------------------------------------------------------------- country
SURE = 4  # proof that stands on its own: an address in the page data or a country's own web ending
ORIGIN = re.compile(r"\b(?:made|make|imported|import|sourced|source|roasted|grown|harvested|woven|crafted|produced|manufactured|"
                     r"shipped|ship|beans|wine|wines|cheese|coffee|tea|leather|cotton|wool|olive|fabric|trip|trips|travel|tours?|"
                     r"flights?|holidays?|vacation|customers?|clients?|from)\b[^.!?]{0,30}$", re.I)
_LIST = re.compile(r"^\s*(?:,|and\b|or\b|&|\+)\s*(?:the\s+)?([A-Z][a-z]+(?: [A-Z][a-z]+)?)")
_ALSO_A_WORD = {"Turkey", "China", "Chile", "Jersey"}  # on a menu or in a shop these are food and tableware


def country(pages: list[dict], host: str, owner: dict | None, *, scoped: bool = False) -> dict | None:
    """The country with the most proof behind it. Two equally likely countries, or offices in several, give no answer."""
    votes: dict[str, list[tuple[float, str]]] = {}

    def vote(code: str, weight: float, why: str) -> None:
        if code in NAMES and why not in [w for _, w in votes.get(code, [])]:
            votes.setdefault(code, []).append((weight, why))
    address = (owner or {}).get("address") or {}
    vote(country_code(address.get("country", "")), 5, "The address in the site's page data is in {name}.")
    ending = host.rsplit(".", 1)[-1]
    if not scoped and ending not in _STYLE_ENDINGS:
        vote("gb" if ending == "uk" else ending, SURE, f"The web address ends in .{ending}.")
    abroad = _phone_votes(pages, owner, vote)
    seen = Counter(code for page in pages for code in page["facts"]["postcodes"])
    postcodes = Counter(code for page in pages for code in page["facts"]["postcodes"] if seen[code] > 1 or _tells(page))
    for code in postcodes:
        vote(code, 3 if code in ("gb", "us", "ca", "au") else 1.5, "The site shows an address in {name}.")
    _written_clues(pages, vote)
    ranked = sorted(((sum(w for w, _ in proof), code) for code, proof in votes.items()), reverse=True)
    if not ranked or ranked[0][0] < 2 or len(ranked) > 1 and ranked[0][0] - ranked[1][0] < 0.5:
        return None
    code = ranked[0][1]
    if abroad and max(w for w, _ in votes[code]) < SURE and not (code in postcodes and len(postcodes) == 1):
        return None  # phone numbers in several countries and no address: an office is not the home
    return {"code": code, "name": NAMES[code], "why": max(votes[code])[1].format(name=_the(NAMES[code]))}


def _the(name: str) -> str:
    return "the " + name if name.startswith(("United", "Netherlands", "Philippines")) else name


def _tells(page: dict) -> bool:
    """Whether a page says where the business is. One product code or one number deep in the site proves nothing."""
    return page["depth"] == 0 or page["role"] in ("about", "contact", "place")


def _phone_country(phone: str) -> str:
    """The country of a number written with its country code. '1' is shared by the United States and Canada."""
    digits = re.sub(r"[^\d+]", "", phone or "")
    if not digits.startswith("+") or len(digits) < 9:
        return ""
    return next((_PHONES[digits[1:1 + n]] for n in (3, 2, 1) if digits[1:1 + n] in _PHONES), "1" if digits[1] == "1" else "")


def _phone_votes(pages: list[dict], owner: dict | None, vote) -> bool:
    """Votes for the countries of the phone numbers. True when the numbers belong to several countries."""
    # A number that only stands on a page of terms is mostly another firm's: the host, or an authority.
    often = Counter(p for page in pages for p in dict.fromkeys(page["facts"]["phones"]))
    phones = [p for page in pages for p in page["facts"]["phones"] if often[p] > 1 or _tells(page)]
    phones += [(owner or {}).get("phone", "")]
    codes = Counter(_phone_country(p) for p in dict.fromkeys(re.sub(r"[^\d+]", "", p) for p in phones))
    codes.pop("", None)
    for code, count in codes.items():
        vote(code, 3 + min(count - 1, 1) * 0.5, "The phone number has the country code for {name}.")
    if any(re.fullmatch(r"(?:1[-. ])?\(?[2-9]\d{2}\)?[-. ]{1,2}\d{3}[-. ]\d{4}", p.strip()) for p in phones):
        near = {code for page in pages for code in page["facts"]["postcodes"]}
        vote("ca" if "ca" in near and "us" not in near else "us", 2, "The phone number is written the way it is in "
                                                                     "{name}.")
    return len(codes) > 1


def _named_as_home(name: str, texts: list[str]) -> float:
    """2 when the site names the country as its place at least twice, or once behind a town and a number. 1 for one mention.

    Origins ('made in Italy'), travel, customers and lists of countries do not count."""
    places = r"\b(?:in|across|throughout|around|serving)\s+(?:the\s+)?"
    town = r"|(?-i:[A-Z][\w.'-]+)(?:\s+[A-Z]*\d[\w -]{2,8})?,\s*"
    rule = re.compile("(?:" + places + ("" if name in _ALSO_A_WORD else town) + ")" + re.escape(name) + r"\b")
    seen, sure = set(), False
    for text in texts:
        for match in rule.finditer(text):
            before, rest = text[max(0, match.start() - 60):match.start()], text[match.end():match.end() + 40]
            following = _LIST.match(rest)
            listed = following and country_code(following[1]) or any(
                re.search(r"\b" + re.escape(other) + r"\W+(?:and\s+|or\s+)?$", before + match[0][:-len(name)])
                for other in NAMES.values())
            if not listed and not ORIGIN.search(before + match[0][:-len(name)]):
                seen.add(before[-25:] + match[0])
                sure = sure or bool(re.search(r"\d", before[-40:])) and match[0][:1].isupper()
    return 2 if sure or len(seen) >= 2 else float(bool(seen))


def _written_clues(pages: list[dict], vote) -> None:
    """Weaker signs: a country named as the site's place, a currency only one country uses, a region in the language tag."""
    texts = [page["facts"]["text"] for page in pages[:8]]
    whole = " ".join(texts)
    prices = " ".join(o["price"] for page in pages
                      for o in page["facts"]["schema"]["offers"]) + " " + " ".join(x["price"] for page in pages
                          for x in (*page["facts"]["blocks"], *page["facts"]["rows"], *page["facts"]["cards"]))
    for code, row in COUNTRIES.items():
        names = [n for n in (row[1], *(w.title() for w in row[4].split(",") if len(w) > 4)) if n in whole]
        weight = max((_named_as_home(name, texts) for name in names), default=0)
        if weight:
            vote(code, weight, "The site names {name} as its place.")
        if any(re.search(r"(?<![A-Z$])" + re.escape(mark), prices) for mark in row[3].split(",") if mark):
            vote(code, 2, "Prices are shown in the money of {name}.")
    regions = Counter(m[1].lower() for page in pages
                      if (m := re.fullmatch(r"[a-z]{2}[-_]([A-Za-z]{2})", page["lang"].strip())))
    for code, _ in regions.most_common(1):
        if code != "us" or " $" in f" {prices}":
            vote(code, 1.5, "The site's language tag is set to {name}.")


# ---------------------------------------------------------------- language
def language(pages: list[dict]) -> dict | None:
    """The language the pages are marked with, unless their letters or words clearly show another one: the mark is then a
    leftover of the site builder. Without a mark only a clear answer counts."""
    tags = Counter(page["lang"].strip().lower().replace("_", "-").split("-")[0] for page in pages
                   if page["lang"].strip())
    tag = _SAME_TAG.get(tags.most_common(1)[0][0], tags.most_common(1)[0][0]) if tags else ""
    text = " ".join(page["title"] + " " + page["description"] + " " + page["facts"]["text"] for page in pages[:8])
    alphabet = _alphabet(text)
    if alphabet:
        spoken = _by_letters(alphabet, text, tag)
    else:
        spoken, sure = _by_words(text, tag)
        spoken = spoken if sure or not tag else tag
    if spoken not in LANGUAGES:
        return None
    seen = "The pages are marked as" if spoken == tag else "Most words on the pages are"
    return {"code": spoken, "name": LANGUAGES[spoken], "why": f"{seen} {LANGUAGES[spoken]}."}


def _alphabet(text: str) -> str:
    """The alphabet most of the text is written in, or '' for Latin letters."""
    letters = len(re.findall(r"[^\W\d_]", text)) or 1
    kana = len(re.findall(r"[\u3040-\u30ff]", text)) / letters
    for name, script in _SCRIPTS.items():
        share = len(script.findall(text)) / letters
        if name == "han" and kana > 0.05 and share + kana > MOSTLY_SIGNS:
            return "kana"
        if share > (MOSTLY_SIGNS if name in ("han", "hangul") else 0.5):
            return name
    return ""


def _by_letters(alphabet: str, text: str, tag: str) -> str:
    """Several languages share an alphabet. The mark decides between them, unless the text is full of letters its language
    does not have. Without a mark, letters that only one of them uses decide."""
    speakers = _WRITTEN_IN[alphabet].split()
    total = len(_SCRIPTS[alphabet].findall(text)) if alphabet in _SCRIPTS else 1

    def many(code: str) -> bool:
        return len(re.findall(f"[{_ONLY_IN[code]}]", text)) >= OWN_LETTERS * total
    named = next((code for code in _ONLY_IN if code in speakers and many(code)), speakers[0])
    if tag not in speakers:
        return named
    foreign = named != tag and named != speakers[0] and named not in _SHARES_LETTERS.get(tag, ())
    return named if foreign else tag


def _by_words(text: str, tag: str) -> tuple[str, bool]:
    """(language of the words, whether they are clear enough to overrule the mark). '' when two languages are about as likely."""
    words = Counter(re.findall(r"[^\W\d_]+", text.lower()))
    hits = {code: sum(words[w] for w in common) for code, common in COMMON.items()}
    best = max(hits, key=hits.get)

    def own(code: str, other: str) -> int:
        """How often words of one language stand on the pages that the other does not have."""
        return sum(words[w] for w in COMMON[code] - COMMON[other] if code == "en" or w not in _SHARED)
    rivals = [code for code in COMMON if code != best]
    telling = {w for w in COMMON[best] if words[w] and (best == "en" or w not in _SHARED)}
    clear = hits[best] >= 4 and len(telling) >= 2 and all(own(best, code) >= CLEARLY_MORE * max(1, own(code, best))
                                                          for code in rivals)
    if not clear:
        return "", False
    sure = hits[best] >= 8 and len(telling) >= 4
    if best == "en" and tag in hits and tag != "en":  # English buttons and notices are common on sites in other languages
        sure = sure and hits["en"] >= 4 * max(1, hits[tag])
    related = any(best in family and tag in family for family in _RELATED)
    return best, sure and not (related and tag not in COMMON)  # no word list for the mark's language: believe the mark
