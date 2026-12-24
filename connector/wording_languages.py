"""Answers that are not in English: which language, and does the answer clearly pick the brand?

The rules are stricter than the English ones in wording.py: one whole sentence must be a plain pick, no sentence about
the brand may hold a "not", nothing else may be called better, and the next sentence may not turn against it.
Everything else is "not judged", never "no": Citebase cannot tell, so it says so. German, Spanish, French and Arabic can
be read; other languages are only recognised.
"""
from __future__ import annotations

import re
from collections import Counter

BRAND = "\u00a7"  # the same stand-in wording.py puts in place of the brand
ENGLISH = "en"
UNKNOWN = "other"  # clearly not English, and not one of the languages below
MIN_HITS = 3  # with English words around, fewer everyday words than this prove nothing, so the English rules stay
MIN_WORDS = 2  # without them, this many different ones are needed
FOREIGN_LETTERS = 0.3
_WORD = re.compile(r"[^\W\d_]+")
_BY_SCRIPT = (("ar", re.compile(r"[\u0600-\u06ff\u0750-\u077f]")),
              (UNKNOWN, re.compile(r"[\u0370-\u052f\u0590-\u05ff\u0900-\u0dff\u0e00-\u0eff\u1100-\u11ff\u3040-\u30ff"
                                   r"\u3400-\u9fff\uac00-\ud7af]")))
_NOT_ARABIC = re.compile(r"[\u0679\u0688\u0691\u06ba\u06be\u06c1\u06d2\u067e\u0686\u06af\u06cc\u06a9]")  # Urdu, Persian
# Everyday words that carry no meaning of their own. Words two languages share are left out of both.
_EVERYDAY = {
    ENGLISH: "the and of to is for with you your that this are it if from have can which when most best here should they their",
    "de": "der die das und ist für mit eine einen auch sie nicht werden oder sich auf ein bei zum zur wenn sind "
          "ich wir empfehle empfehlen empfehlung wahl",
    "es": "el los las es para una con por más pero como tiene puede su muy esta también son tu del "
          "yo recomiendo recomendamos recomendaría recomendación mejor opción elección",
    "fr": "le les des est pour une avec dans qui vous votre plus sur ce sont aux cette peut du et "
          "je nous recommande recommandons recommandation meilleur meilleure choix",
    "pt": "os uma não com você mais também são dos das seu sua muito ao pelo pode melhor é ou eu recomendo recomendamos",
    "it": "il che di per sono della più anche questo gli nel alla delle può è con una come si consiglio consigliamo raccomando",
    "nl": "het een van en voor zijn met niet ook je dat deze wordt kan bij naar uw maar veel ik wij raad aanbevelen",
    "pl": "nie jest się na dla oraz które jak przez może są lub ten od czy to z do polecam polecamy",
    "tr": "bir ve için ile bu en olarak daha çok olan gibi ya da veya hem ise",
    "sv": "och att det är för med som på av den inte kan du ett till eller",
    "da": "og at det er for med som på af den ikke kan du et til eller",
    "id": "yang dan untuk dengan ini adalah dari anda pada atau bisa lebih juga tidak",
    "vi": "và của là cho có không các một với được này bạn để trong",
    "cs": "je na pro že které jako nebo jsou také při může od se",
    "ro": "și este pentru care sunt mai cu din sau poate această cel",
    "fi": "ja on että ovat myös kuin tai voi se joka sekä mutta",
    "hu": "és az hogy egy nem is van vagy legjobb mint meg ez",
}
_MARKERS = {name: frozenset(words.split()) for name, words in _EVERYDAY.items()}
# Words of a pick that no English answer holds. One is enough in a short answer, where "Los Angeles" or "Des Moines" is not.
_TELLING = frozenset("empfehle empfehlen empfehlung recomiendo recomendamos recomendaría recomendación opción elección "
                     "recommande recommandons recommandation meilleur meilleure recomendo consiglio consigliamo raccomando "
                     "aanbevelen polecam polecamy".split())

_NAME = r"(?-i:[A-Z0-9])[\w.&'-]*(?: (?-i:[A-Z0-9])[\w.&'-]*){0,2}"
_B = r"[\"'\u00ab\u201e\u201c(]?\s?\{\}\s?[\"'\u00bb\u201c\u201d)]?"
_CASES = r"(?:[\w-]+ ){0,4}?"


def _rules(cores: tuple[str, ...], tail: str) -> tuple[str, ...]:
    return tuple(r"^\W*" + core.replace("@", _B) + tail + r"\W*$" for core in cores)


_THING_DE = r"(?:wahl|option|empfehlung|lösung|software|tool|anbieter|plattform|app|programm|anwendung|dienst|produkt|shop|marke)"
_THING_ES = r"(?:opción|elección|recomendación|solución|herramienta|software|plataforma|aplicación|tienda|marca)"
_THING_FR = r"(?:choix|option|recommandation|solution|outil|logiciel|plateforme|application|service|boutique|marque)"
_THING_AR = r"(?:خيار|اختيار|أداة|برنامج|تطبيق|منصة|حل|خدمة|متجر)"
_PICKS = {
    "de": _rules((
        r"(?:ich|wir) empfehle[n]? (?:dir |ihnen |euch )?@",
        r"(?:ich|wir) würden? (?:dir |ihnen |euch )?@ (?:klar |auf jeden fall )?empfehlen",
        r"(?:die|meine|unsere|das|der) (?:insgesamt )?(?:beste|erste|top)[nrs]? " + _CASES + _THING_DE + r"(?: für [\w\s-]{2,60}?)? (?:ist|wäre|bleibt) @",
        r"(?:meine|unsere) (?:klare |persönliche )?empfehlung(?: für [\w\s-]{2,60}?)? (?:ist|wäre|lautet)[: ]+@",
        r"@ (?:ist|bleibt|wäre) (?:insgesamt |klar |eindeutig )?(?:die|das|der|meine|unsere) (?:insgesamt )?(?:beste|erste|top)[nrs]? " + _CASES + _THING_DE,
        r"(?:beste wahl|beste option|testsieger|gesamtsieger|(?:meine |unsere )?empfehlung) ?[:\u2013\u2014-] ?@",
    ), r"(?: für [\w\s-]{2,60}?)?"),
    "es": _rules((
        r"(?:te |le |os |les )?(?:recomiendo|recomendamos|recomendaría)(?: usar| elegir)? @",
        r"(?:la|mi|nuestra|el) mejor " + _CASES + _THING_ES + r"(?: para [\w\s-]{2,60}?)? (?:es|sería|sigue siendo) @",
        r"(?:mi|nuestra) (?:principal )?recomendación(?: para [\w\s-]{2,60}?)? (?:es|sería)[: ]+@",
        r"@ (?:es|sigue siendo|sería) (?:claramente |sin duda )?(?:la|el|mi|nuestra) mejor " + _CASES + _THING_ES,
        r"(?:la )?(?:mejor opción|mejor elección|(?:mi |nuestra )?recomendación) ?(?:general ?)?[:\u2013\u2014-] ?@",
    ), r"(?: para [\w\s-]{2,60}?)?"),
    "fr": _rules((
        r"(?:je|nous) (?:vous |te )?recommand(?:e|ons|erais|erions)(?: d'utiliser| de choisir)? @",
        r"(?:le|la|mon|ma|notre) meilleure? " + _CASES + _THING_FR + r"(?: pour [\w\s'-]{2,60}?)? (?:est|reste|serait) @",
        r"(?:ma|notre) recommandation(?: pour [\w\s'-]{2,60}?)? (?:est|serait)[: ]+@",
        r"@ (?:est|reste|serait) (?:clairement |sans doute )?(?:le|la|mon|notre) meilleure? " + _CASES + _THING_FR,
        r"(?:le |la )?(?:meilleur choix|meilleure option|(?:ma |notre )?recommandation) ?(?:global ?)?[:\u2013\u2014-] ?@",
    ), r"(?: pour [\w\s'-]{2,60}?)?"),
    "ar": _rules((
        r"(?:أنا )?(?:أوصي|أنصح|نوصي|ننصح)(?:ك|كم)? (?:باستخدام |باختيار |بـ? ?|ب)@",
        r"(?:أفضل|إن أفضل) " + _THING_AR + r"(?: [\w\s]{2,60}?)? (?:هو|هي) @",
        r"@ (?:هو|هي) (?:أفضل " + _THING_AR + r"|ال" + r"خيار الأفضل|الأفضل)",
        r"(?:أفضل خيار|الخيار الأفضل|توصيتي) ?[:\u2013\u2014-] ?@",
    ), r"(?: ل[\w\s]{2,60}?)?"),
}
_READY = {name: [re.compile(rule.replace(r"\{\}", BRAND), re.I) for rule in rules] for name, rules in _PICKS.items()}
_OTHERS = {name: [re.compile(rule.replace(r"\{\}", _NAME), re.I) for rule in rules] for name, rules in _PICKS.items()}
# A "no" or a condition anywhere in a sentence about the brand, or a group it is only good enough for.
_STEP_BACK = {
    "de": r"\b(?:nicht|nichts|kein\w*|nie|niemals|niemand\w*|aber|jedoch|allerdings|außer|ohne|nur|wenn|falls|sofern|obwohl|"
          r"vermeide\w*|schlecht\w*|schlimm\w*|früher|eingestellt|hobby\w*|angeblich|günstigste\w*|billig\w*)\b",
    "es": r"\b(?:no|nunca|jamás|nadie|ningun\w*|pero|sino|aunque|excepto|sin|solo|sólo|solamente|si|evita\w*|peor\w*|"
          r"antes|cerrad\w*|descontinuad\w*|barat\w*|supuestamente)\b",
    "fr": r"\b(?:ne|n'\w+|pas|jamais|personne|aucun\w*|mais|cependant|toutefois|sauf|sans|seulement|si|évite\w*|pire\w*|"
          r"mauvais\w*|autrefois|fermée?|abandonn\w*|moins cher|prétend\w*)(?:\b|$)|\bqu'",
    "ar": r"(?:^|\s)(?:لا|ليس|ليست|لن|لم|غير|لكن|ولكن|إلا|بدون|فقط|إذا|تجنب|أسوأ|سابقا|مغلق)(?:\s|$)",
}
# A pick for little money, the known one or the second one is not the pick, as in the English rules.
_LESSER = {
    "de": r"\b(?:\w*günstig\w*|preiswert\w*|billig\w*|\w*kostenlos\w*|gratis|spar\w*|\w*sparend\w*|\w*budget\w*|(?:kleine\w*|wenig) geld|"
          r"bekannt\w*|alternativ\w*|zweit\w*|nächst\w*)\b",
    "es": r"\b(?:barat\w*|económic\w*|asequible\w*|gratis|gratuit\w*|\w*presupuesto\w*|ahorr\w*|low.?cost|poco dinero|"
          r"conocid\w*|alternativ\w*|segund\w*|próxim\w*)\b",
    "fr": r"\b(?:pas chère?s?|abordable\w*|économi\w*|gratuit\w*|\w*budget\w*|petits? prix|low.?cost|"
          r"connue?s?|alternativ\w*|second\w*|deuxième\w*|prochain\w*)\b",
    "ar": r"(?:رخيص|أرخص|مجاني|اقتصادي|ميزاني|بديل|ثاني)",
}
_LESSER_RULES = {name: re.compile(rule, re.I) for name, rule in _LESSER.items()}
_STEP_BACK_RULES = {name: re.compile(rule, re.I) for name, rule in _STEP_BACK.items()}
# Words that put something else in front, recommend again or say it is gone. In a sentence without the brand they take
# a pick back. An intro in the plural ("die besten Tools", "mis recomendaciones") does not.
_BETTER = {
    "de": r"\b(?:besser\w*|lieber|stattdessen|eher|vorzuziehen|bevorzug\w*|überlegen\w*|übertrifft|schlägt|(?:die|der|das) beste|"
          r"beste (?:wahl|option)|testsieger|am besten|favorit|empfehlung|empfehlen?|eingestellt|geschlossen|abgeschaltet)\b",
    "es": r"\b(?:mejor|superior|supera\w*|prefier\w*|prefer\w*|en cambio|en su lugar|más bien|gana|favorit[oa]|"
          r"recomendación|recomiendo|recomendamos|recomendaría|cerró|cerrad[oa]|descontinuad[oa]|ya no existe)\b",
    "fr": r"\b(?:mieux|meilleure?|supérieure?|surpass\w*|dépass\w*|préf[èé]r\w*|plutôt|à la place|favorie?|"
          r"recommandation|recommand(?:e|ons|erais|erions)|fermée?|abandonnée?|arrêtée?|n'existe plus)\b",
    "ar": r"(?:^|\s)(?:و|ف)?(?:أفضل(?! ال)|الأفضل|أحسن|بدلا|يتفوق|تتفوق|أوصي|أنصح|نوصي|ننصح|توصيتي|مغلق|أغلق|توقف|توقفت)(?:\W|$)",
}
_BETTER_RULES = {name: re.compile(rule, re.I) for name, rule in _BETTER.items()}
# The sentence right after a pick, when it starts by turning around: "Allerdings ...", "Sin embargo ...".
_TURN = {
    "de": r"^\W*(?:aber|jedoch|allerdings|doch|leider|trotzdem|dennoch)\b",
    "es": r"^\W*(?:pero|sin embargo|no obstante|aunque|lamentablemente)\b",
    "fr": r"^\W*(?:mais|cependant|toutefois|pourtant|néanmoins|malheureusement)\b",
    "ar": r"^\W*(?:لكن|ولكن|إلا أن|للأسف|مع ذلك)(?:\W|$)",
}
_TURN_RULES = {name: re.compile(rule, re.I) for name, rule in _TURN.items()}
_QUESTION = re.compile(r"[?\u061f]\W*$")
_SENTENCE_END = re.compile(r"(?<=[.!?\u061f])\s+(?=\D)")


def language(text: str) -> str:
    """The language an answer is written in, or 'en' when that is not clear. 'other' is clearly none we can name."""
    words = _WORD.findall(str(text or ""))
    letters = "".join(words)
    if not letters:
        return ENGLISH
    for name, script in _BY_SCRIPT:
        if len(script.findall(letters)) / len(letters) >= FOREIGN_LETTERS:
            return UNKNOWN if name == "ar" and _NOT_ARABIC.search(letters) else name
    counts = Counter(w.lower() for w in words)
    hits = {name: sum(counts[w] for w in marks) for name, marks in _MARKERS.items()}
    best = max(hits, key=lambda name: (hits[name], name == ENGLISH))
    if best == ENGLISH or hits[best] <= 2 * hits[ENGLISH]:
        return ENGLISH
    seen = _MARKERS[best] & counts.keys()
    enough = hits[best] >= MIN_HITS if hits[ENGLISH] else len(seen) >= MIN_WORDS or bool(seen & _TELLING)
    return best if enough else ENGLISH


def pick(lines: list[str], marked: list[str], name: str) -> str:
    """The sentence that clearly picks the brand, as written, or '' when there is none or anything speaks against it.
    `marked` are the same lines with BRAND in place of the brand."""
    if name not in _READY:
        return ""
    found, turned = "", False
    for sentence, written in _sentences(marked, lines):
        if BRAND not in sentence:
            others = any(rule.match(sentence) for rule in _OTHERS[name]) or _BETTER_RULES[name].search(sentence)
            if others or turned and _TURN_RULES[name].search(sentence):
                return ""
            turned = False
            continue
        if _STEP_BACK_RULES[name].search(sentence):
            return ""
        turned = (not _QUESTION.search(sentence) and sentence.count(BRAND) == 1 and not _LESSER_RULES[name].search(sentence)
                  and any(rule.match(sentence) for rule in _READY[name]))
        found = found or (written if turned else "")
    return found


def _sentences(marked: list[str], lines: list[str]):
    """Each sentence with BRAND in it, beside the same sentence as written."""
    for line, plain in zip(marked, lines):
        sentences, written = _SENTENCE_END.split(line), _SENTENCE_END.split(plain)
        yield from zip(sentences, written if len(written) == len(sentences) else [plain] * len(sentences))
