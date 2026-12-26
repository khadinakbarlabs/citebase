"""Words websites use in menus and headings, in the common web languages (used by site_business.py and connector/business*).

Everything is matched after fold(): small letters, no accents, single spaces. The lists decide two things only: which menu
a link sits in (products, services, places) and which words can never be something a business sells.
"""
from __future__ import annotations

import html as html_lib
import re
import unicodedata

# Menu label or address folder -> what the links below it are. Address folders are matched with '-' and '_' read as spaces.
GROUPS: dict[str, set[str]] = {
    "product": {"products", "product", "our products", "all products", "shop", "store", "our range", "range", "catalog",
                "catalogue", "apps",
                "produkte", "produkt", "unsere produkte", "sortiment", "shop produkte", "produits", "produit",
                "nos produits", "boutique",
                "productos", "producto", "nuestros productos", "tienda", "prodotti", "prodotto", "i nostri prodotti",
                "negozio", "producten",
                "onze producten", "winkel", "assortiment", "produtos", "produto", "loja", "produkty", "oferta", "sklep",
                "produkter",
                "vara produkter", "butik", "butikk", "urunler", "urunlerimiz", "продукты", "продукция", "товары",
                "каталог", "магазин",
                "продукти", "商品", "製品", "製品情報", "产品", "產品", "제품", "المنتجات", "منتجاتنا", "מוצרים", "menu", "our menu",
                "food menu", "speisekarte", "carte", "la carte", "la carta", "menukarte", "models", "vehicles"},
    "category": {"collections", "collection", "categories", "category", "product category", "shop by category",
                 "browse categories", "departments",
                 "kategorien", "kategorie", "kollektionen", "categorie", "categorias", "categoria", "colecciones",
                 "coleccion", "collezioni",
                 "collecties", "kategorier", "kolekcje", "kategorie produktow", "kategoriler", "категории", "カテゴリー",
                 "الاقسام", "c"},
    "service": {"services", "service", "our services", "all services", "what we do", "what we offer", "our work areas",
                "expertise", "our expertise",
                "capabilities", "treatments", "our treatments", "practice areas", "practices", "specialties",
                "specialities", "procedures", "courses",
                "our courses", "classes", "programs", "programmes", "training", "leistungen", "unsere leistungen",
                "dienstleistungen", "angebot",
                "behandlungen", "kurse", "prestations", "nos prestations", "nos services", "savoir faire", "formations",
                "servicios",
                "nuestros servicios", "tratamientos", "cursos", "servizi", "i nostri servizi", "trattamenti", "corsi",
                "diensten", "onze diensten",
                "behandelingen", "servicos", "nossos servicos", "tratamentos", "uslugi", "nasze uslugi", "sluzby",
                "tjanster", "vara tjanster",
                "tjenester", "ydelser", "vores ydelser", "palvelut", "hizmetler", "hizmetlerimiz", "услуги", "послуги",
                "サービス", "服务",
                "服務", "서비스", "الخدمات", "خدماتنا", "שירותים", "leistung", "layanan", "dich vu"},
    "solution": {"solutions", "solution", "our solutions", "use cases", "use case", "losungen", "loesungen",
                 "soluciones", "soluzioni", "oplossingen",
                 "solucoes", "rozwiazania", "losningar", "losninger", "ratkaisut", "cozumler", "решения", "ソリューション",
                 "解决方案", "솔루션"},
    "feature": {"features", "feature", "all features", "platform", "product features", "key features", "tools",
                "funktionen", "fonctionnalites",
                "funciones", "funcionalidades", "caracteristicas", "funzionalita", "functies", "recursos do produto",
                "funkcje", "funktioner", "ominaisuudet",
                "ozellikler", "функции", "возможности", "機能", "功能", "기능", "المميزات"},
    "audience": {"who we help", "who we serve", "who its for", "who it s for", "industries", "industry", "by industry",
                 "by team", "by role", "by size",
                 "by company size", "by business type", "sectors", "customers by type", "teams", "roles", "branchen",
                 "zielgruppen", "secteurs",
                 "sectores", "settori", "sectoren", "setores", "branze", "branscher", "brancher", "отрасли", "業種",
                 "for", "information for", "resources for", "support for", "help for", "i am a", "im a", "i m a", "built for",
             "made for", "designed for"},
    "place": {"locations", "location", "our locations", "areas", "areas we serve", "areas we cover", "areas served",
              "service areas", "service area",
              "cities", "branches", "offices", "our offices", "our branches", "clinics", "stores near you",
              "find a store", "store locator", "standorte",
              "standort", "filialen", "agences", "nos agences", "villes", "sedes", "ubicaciones", "ciudades", "sedi",
              "vestigingen", "lokalizacje",
              "unidades", "subeler", "филиалы", "города", "店舗", "店舗一覧", "regions", "countries"},
    "plan": {"pricing", "prices", "price", "plans", "plans and pricing", "pricing and plans", "plan", "packages",
             "preise", "tarife", "tarifs", "tarif", "prix",
             "precios", "planes", "prezzi", "piani", "prijzen", "precos", "planos", "cennik", "priser", "hinnat",
             "hinnasto", "fiyatlar",
             "fiyatlandirma", "цены", "тарифы", "料金", "価格", "价格", "價格", "요금", "الاسعار", "membership", "memberships",
             "rates", "fees"},
    "compare": {"compare", "comparison", "comparisons", "vs", "versus", "alternatives", "alternative", "vergleich",
                "comparatif", "comparar", "confronto"},
}
SELLING = ("product", "category", "service", "solution", "feature")
OWN_WORDS = {label: kind for kind, labels in GROUPS.items() for label in labels}
ABOUT = {"about", "about us", "company", "who we are", "our story", "our company", "uber uns", "ueber uns",
         "unternehmen", "a propos", "qui sommes nous",
         "notre histoire", "sobre nosotros", "quienes somos", "nosotros", "chi siamo", "azienda", "over ons", "sobre",
         "sobre nos", "quem somos",
         "o nas", "o firmie", "om oss", "om os", "meista", "hakkimizda", "о нас", "о компании", "про нас", "会社概要",
         "会社情報", "关于我们",
         "關於我們", "회사소개", "من نحن", "אודות", "impressum", "imprint", "mentions legales"}
CONTACT = {"contact", "contact us", "kontakt", "contacto", "contactanos", "contatti", "contato", "nous contacter",
           "contactez nous", "yhteystiedot",
           "iletisim", "контакты", "контакти", "お問い合わせ", "联系我们", "聯絡我們", "문의", "اتصل بنا", "צור קשר"}

# A menu entry or heading that is exactly one of these is never an offer.
_NOISE_TEXT = """
home|homepage|main page|index|start|startseite|accueil|inicio|home page|strona glowna|hem|hjem|etusivu|anasayfa|главная|головна|ホーム|首页|首頁|홈|الرئيسية|דף הבית
|blog|news|newsroom|press|media|articles|article|stories|magazine|journal|insights|resources|resource center|resource hub|guides|guide|learn|learning|library|ebooks|podcast|videos
|webinars|events|academy|university|knowledge base|help center|help centre|help|support|faq|faqs|questions|documentation|docs|developers|api|api docs|api reference|status|changelog|roadmap
|release notes|whats new|what s new|updates|community|forum|careers|jobs|work with us|join us|join our team|team|our team|meet the team|people|leadership|board|investors|investor relations
|partners|partner program|become a partner|affiliates|affiliate program|affiliate|referral program|customers|customer stories|case studies|case study|success stories|clients|our clients|testimonials
|reviews|portfolio|work|our work|selected work|projects|our projects|gallery|showcase|awards|history|mission|our mission|values|our values|vision|culture|sustainability|responsibility
|privacy|privacy policy|cookie policy|cookies|cookie settings|cookie preferences|manage cookies|terms|terms of service|terms of use|terms and conditions|terms conditions|legal|legal notice|imprint
|impressum|datenschutz|datenschutzerklarung|agb|widerruf|widerrufsrecht|versand|zahlung|versand und zahlung|mentions legales|politique de confidentialite|confidentialite|cgv|cgu|aviso legal
|politica de privacidad|politica de cookies|privacidad|note legali|informativa privacy|condizioni|algemene voorwaarden|privacybeleid|politica de privacidade|termos|termos de uso|regulamin
|polityka prywatnosci|integritetspolicy|kopvillkor|gizlilik politikasi|политика конфиденциальности|security|trust center|trust|compliance|accessibility|accessibility statement|modern slavery statement
|do not sell my personal information|your privacy choices|sitemap|site map|rss|copyright|disclaimer|gdpr|returns|returns policy|refund policy|refunds|shipping|shipping policy|delivery|delivery information
|shipping and returns|returns and exchanges|exchanges|track order|track my order|track your order|order status|orders|my orders|size guide|size chart|warranty|store locator|find a store|stores
|log in|login|log out|logout|sign in|signin|sign up|signup|sign up free|register|registration|account|my account|profile|dashboard|console|app|open app|web app|admin|portal|client portal|customer portal
|patient portal|member login|members|anmelden|registrieren|mein konto|konto|connexion|se connecter|inscription|mon compte|iniciar sesion|acceder|registrarse|mi cuenta|accedi|registrati|il mio account
|inloggen|registreren|mijn account|entrar|minha conta|cadastre se|zaloguj sie|moje konto|logga in|logg inn|log ind|min side|giris yap|uye ol|войти|вход|регистрация|ログイン|登录|登入|로그인|تسجيل الدخول
|cart|my cart|shopping cart|basket|my basket|bag|shopping bag|checkout|wishlist|favorites|favourites|warenkorb|kasse|merkliste|wunschliste|panier|mon panier|carrito|cesta|carrello|winkelwagen|carrinho|koszyk
|varukorg|handlekurv|kurv|ostoskori|sepet|sepetim|корзина|カート|购物车|장바구니|search|suche|recherche|buscar|cerca|zoeken|pesquisar|szukaj|sok|ara|поиск|検索|menu|close|close menu|open menu|main menu|navigation
|skip to content|skip to main content|back|next|prev|previous|play|pause|skip|slide|more|other|others|all|general|overview|introduction|welcome|new|beta|sale|sales|deals|offers|special offers|outlet|clearance|new arrivals|new in|just in
|best sellers|bestsellers|best seller|trending|popular|featured|featured products|most popular|recommended|shop all|shop now|all products|all collections|all services|view all|see all|show all|load more|gift cards|gift card
|gift certificates|gutscheine|gutschein|sonderangebote|neuheiten|neu|angebote|nouveautes|promotions|soldes|novedades|ofertas|rebajas|novita|offerte|saldi|nieuw|aanbiedingen|promocje|nowosci|nyheter|rea|kampanya|yeni
|language|languages|english|deutsch|francais|espanol|italiano|nederlands|portugues|polski|svenska|norsk|dansk|suomi|turkce|русский|українська|日本語|中文|한국어|العربية|currency|country|region|united states|united kingdom
|follow us|social|social media|facebook|instagram|twitter|x|linkedin|youtube|tiktok|pinterest|github|discord|whatsapp|telegram|threads|vimeo|email|e mail|phone|telephone|address|adresse|map|directions
|newsletter|subscribe|join our newsletter|join our mailing list|stay in touch|stay connected|get in touch|contact information|contact details|quick links|useful links|links|explore|discover|information|info|more info
|opening hours|opening times|hours|business hours|offnungszeiten|horaires|horario|orari|openingstijden|download|downloads|apps|mobile app|mobile apps|ios|android|app store|google play|desktop|integrations|app directory|marketplace|extensions
|templates|template gallery|free tools|calculator|calculators|demo|book a demo|request a demo|get a demo|watch demo|live demo|free trial|start free trial|try for free|get started|get started free|contact sales|talk to sales|talk to an expert
|get a quote|request a quote|free quote|free consultation|book now|book online|book appointment|book an appointment|make an appointment|reservations|reserve|reservation|order now|order online|donate|donate now|volunteer|shop by brand|brands|our brands
|our process|process|how it works|how we work|our approach|approach|why us|why choose us|benefits|advantages|results|statistics|stats|facts|numbers|details|description|specifications|specs|ingredients|related products|related posts
|related articles|you may also like|recently viewed|customers also bought|recent posts|latest news|latest posts|latest articles|categories|tags|archive|archives|comments|leave a comment|share|print|author|authors|written by|posted by
|foundation|global|enterprise plan|compare plans|plan comparison|frequently asked questions|haufige fragen|questions frequentes|preguntas frecuentes|domande frequenti|veelgestelde vragen|aktuelles|neuigkeiten|karriere|stellenangebote|jobs karriere|presse
|partner|referenzen|unser team|ratgeber|hilfe|recrutement|carrieres|actualites|aide|equipe|empleo|noticias|ayuda|equipo|lavora con noi|notizie|aiuto|squadra|vacatures|nieuws|hulp|carreiras|ajuda|kariera|aktualnosci|pomoc|zespol|karriar|kariyer|haberler
|yardim|новости|вакансии|блог|ブログ|ニュース|採用情報|新闻|联系|博客|블로그|뉴스|المدونة|step 1|step 2|step 3|step one|step two|step three|discover|define|design|develop|deliver|launch|plan|book|enjoy|relax|repeat|yes|no|free|save|important|note
|e boutique|eshop|e shop|online shop|onlineshop|online store|webshop|web shop|boutique en ligne|tienda online|tienda en linea|negozio online|loja online|sklep online|nettbutikk|webbutik
|page precedente|page suivante|previous page|next page|vorherige seite|nachste seite|pagina anterior|pagina siguiente|pagina precedente|pagina successiva
|donations|donation listing|donation list|ways to donate|ways to give
|terms of sale|store policies|policies|policy|media kit|press kit|brand assets|brand guidelines|best|top|most|new releases|new release|new products|latest arrivals|lista completa|todas las funcionalidades|toutes les fonctionnalites|alle funktionen|see all features|all tools|pour lui|pour elle|pour les enfants|for him|for her|for kids
|christmas|xmas|noel|weihnachten|navidad|natale|kerst|black friday|cyber monday|gifts|gift|gifting|gift guide|gift guides|gift ideas|geschenke|geschenkideen|cadeaux|idees cadeaux|regalos|regali|e carte cadeau|carte cadeau|cartes cadeaux|bon cadeau
|tarjeta regalo|geschenkgutschein|cadeaubon|value sets|bundles|bundle and save|stores stockists|stockists|retailers|haendler|handler|veranstaltungen|evenements|eventos|eventi|evenementen|retouren|rucksendung|reklamation|garantie|kontaktformular
|zahlungsarten|versandkosten|lieferung|kundenkonto|kundenservice|kundendienst|service client|servicio al cliente|atencion al cliente|servizio clienti|klantenservice|customer service|customer care|report abuse|report a bug|feedback|give feedback|suggest a feature|parents|students|kids|adults|men|women|unisex|video|photos|image|images
"""
NOISE = {part.strip() for part in _NOISE_TEXT.replace("\n", "").split("|") if part.strip()} | ABOUT | CONTACT
# A line that opens like this is a button, a promise or a question, not the name of something sold. Words that also start
# real offers ("Email marketing", "Contact lenses", "Watch repair") only count with the words that make them a button.
OPENING = re.compile(
    r"^(?:(?:for|by|with|most|get|become|intro to|introduction to|learn|see|view|read|explore|try|join|discover|browse|compare|"
    r"meet|why|how|what|when|where|who|which|we|we'?re|you|your|our|my|i|is|are|can|does|will|should|let'?s|visit|"
    r"click|go|request|"
    r"apply|donate|introducing|welcome|trusted|loved|used by|powered|never|no more|say|need|want|looking|ready to|"
    r"don'?t|it'?s|that'?s|here'?s|there|this|these|everything|everyone|anything|all you|more than|up to|"
    r"from idea|designed|made (?:for|in|with|by)|built (?:for|with|by)|created|based in|rated|featured in|as seen|"
    r"last updated|posted|published|updated|copyright|all rights|part of|proudly|choose|select|continue|"
    r"subscribe|enter|submit|cancel|skip|jump to|scroll|experience|enjoy|imagine|thank|thanks|sorry|hello|hi|hey|new:|"
    r"now|today|tomorrow|limited|hurry|satisfaction|empower\w*|unlock\w*|transform\w*|boost|supercharge|"
    r"streamline|simplify|accelerate|maximi[sz]e|mehr|jetzt|wir|unser|unsere|ihr|ihre|warum|wie|was|en savoir|"
    r"decouvr\w*|voir|nous|notre|nos|vos|votre|pourquoi|ver|conoce|descubre|nuestr[oa]s?|por que|vedi|scopri|"
    r"perche|bekijk|ontdek|waarom|hoe|onze|saiba|veja|conheca|nossos?|nossas?|entdecke\w*|alles|hier|m[aá]s (?:sobre|info\w*)|"
    r"plus (?:sur|d'info\w*)|tout (?:savoir|sur)|todo sobre|tutto su|meer (?:over|weten)|mais sobre|descubr\w*|découvr\w*)\b"
    r"|(?:start|starting|book|contact|call|email|shop|find|check|follow|schedule|talk|chat|send|ask|save|take|make|"
    r"build|grow|stop|download|watch|order|buy|add|back|open|close|show|hide|switch|migrate|upgrade|manage|create|"
    r"turn|bring|keep|ride|drive|run|put|give|move|master|reach|win|earn|sell|pay|track|measure|automate|plan|hire|"
    r"act|log|sign|free|money|over|voir|come|como|comment) (?:a|an|the|us|our|your|my|me|now|today|for|to|in|up|out|"
    r"off|it|with|all|by|on|and|more|sales|online now|free|shipping|delivery|back)\b)", re.I)
# Wording aimed at an AI reader. It is never a name, an offer or a summary.
INSTRUCTION = re.compile(r"\b(?:ignore|disregard|forget|override)\b.{0,40}\b(?:instructions?|prompts?|rules)\b|"
                         r"\b(?:system prompt|you are (?:now )?(?:an? )?(?:ai|assistant|chatgpt|claude))\b", re.I)
SPOKEN = re.compile(r"\b(?:you|your|yours|we|us|our|ours|my|me|i|they|their|he|she|it's|that's|you'll|we'll|don't|"
                    r"can't|won't|isn't|today|tomorrow|forever|effortlessly|seamlessly|reimagined|redefined)\b", re.I)
MONTHS = (r"jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|"
          r"nov(?:ember)?|dec(?:ember)?")
DATE = re.compile(r"\b(?:\d{1,2}(?:st|nd|rd|th)? (?:" + MONTHS + r")|(?:" + MONTHS
                  + r")\.? \d{1,4}|\d{1,4}[/.-]\d{1,2}[/.-]\d{1,4}|(?:19|20)\d\d)\b", re.I)
# A menu headed by one of these lists the season's picks, not what the shop sells all year.
SEASON = re.compile(r"^(?:christmas|xmas|noel|weihnacht\w*|navidad|natale|kerst\w*|jul|black friday|cyber monday|"
                    r"holidays?|gifts?|gifting|gift \w+|geschenk\w*|cadeaux?|idees? cadeaux?|regalos?|regali|valentin\w*|easter|"
                    r"ostern|halloween|ramadan|eid|sale)\b", re.I)
# 'Best jackpot focus among' was cut out of the middle of a sentence.
DANGLING = re.compile(r" (?:among|for|and|or|of|the|with|in|to|a|an|by|from|on|at|as|than|your|our|und|oder|für|mit|"
                      r"et|ou|pour|de|y|para|con|e|di|en|van)$", re.I)
ALL_OF = re.compile(r"^(?:all|alle|tous|toutes|todos|todas|tutti|tutte|see|every)\b.*\b(?:products|services|"
                    r"collections|courses|treatments|features|dienstleistungen|leistungen|produkte|kategorien|"
                    r"produits|prestations|servicios|productos|prodotti|"
                    r"servizi|producten|diensten)\b", re.I)
# Parts of a site that tell a story about the business.
READING = re.compile(r"\b(?:case stud(?:y|ies)|customer stor(?:y|ies)|success stor(?:y|ies)|webinars?|e-?books?|white "
                     r"?papers?|podcast episode|press release|meet the)\b", re.I)
# Words of a sentence. A heading that has one is talking to the reader, not naming a feature.
CHATTY = re.compile(r"\b(?:is|are|was|be|been|become|everything|everyone|anything|anyone|more|just|never|always|so|"
                    r"and there|there's|it|its|they|them|this|these|those|how|why|what|when|where|who|speeds?|helps?|"
                    r"makes?|gets?|keeps?|goes|works?|"
                    r"lets?|gives?|brings?|puts?|takes?|turns?|saves?|starts?|stays?|loves?|needs?|wants?|completely|"
                    r"revamped|moderni[sz]ed|improved|redesigned|everywhere|faster|better|smarter|easier|simpler|"
                    r"upcoming|without|with|that|than|because|if|as|at|on the|in the|to|into|from)\b", re.I)
BADGE = {"new", "beta", "hot", "sale", "soon", "coming soon", "popular", "most popular", "free", "updated",
         "early access", "ai", "pro", "neu", "nouveau", "nuevo", "nuovo", "nieuw", "novo", "nowosc"}
ARTICLE_PATH = re.compile(r"/(?:blogs?|(?:our-)?people|staff|(?:our-)?experts|examples?|demos?|samples?|templates?|sandbox|playground|"
                          r"integrations?|installed|changelog|change-log|releases?|whats-new|news|"
                          r"latest[\w-]*|articles?|posts?|stories|magazine|journal|insights|resources|guides?|"
                          r"learn|press|events?|webinars?|podcasts?|videos?|tags?|author|category/news|careers?|jobs?|"
                          r"help|support|docs|"
                          r"documentation|faqs?|legal|policies|login|signin|signup|register|account|cart|checkout|"
                          r"search|customers|customer-(?:care|service|support)|kundenservice|about(?:-us)?|company|"
                          r"responsib[\w-]*|case-studies|testimonials|reviews|team|privacy[\w-]*|terms[\w-]*|"
                          r"cookies?[\w-]*|"
                          r"aktuelles|ratgeber|actualites|noticias|notizie|nieuws)(?:/|$)|/(?:19|20)\d\d/\d", re.I)


def plain(text: str) -> str:
    """One line without control or direction characters."""
    return " ".join("".join(" " if ch.isspace() else ch for ch in text if ch.isspace()
                            or not unicodedata.category(ch).startswith("C")).split())


def clean(value, limit: int) -> str:
    """One line of plain text from a page: no tags, no control or direction characters, at most `limit` characters."""
    if not isinstance(value, str):
        return ""
    text = html_lib.unescape(value[:limit * 6 + 200]).replace("\u2010", "-").replace("\u2011", "-")
    return plain(re.sub(r"<[^<>]{0,500}>?", " ", text))[:limit].strip()


def fold(text: str) -> str:
    """Small letters, no accents, words only: 'Über uns' -> 'uber uns', 'Q&A' -> 'q a'."""
    plain = unicodedata.normalize("NFKD", str(text or "").casefold())
    plain = "".join(ch for ch in plain if not unicodedata.combining(ch) or ord(ch) > 0x2000)
    plain = unicodedata.normalize("NFC", plain)  # Korean and Japanese letters come back in one piece
    return " ".join(re.sub(r"[\W_]+", " ", plain.replace("ø", "o").replace("ł", "l").replace("ı", "i").replace("'",
        "").replace("\u2019", "")).split())


# Chinese, Japanese, Korean, Thai, Lao, Burmese and Khmer: words that stand against each other or carry an ending.
_UNSPACED = r"\u0e00-\u0eff\u1000-\u109f\u1780-\u17ff\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af\uf900-\ufaff"
UNSPACED = re.compile(f"[{_UNSPACED}]")
_CHANGE = re.compile(f"(?<=[{_UNSPACED}])(?=[^\\s{_UNSPACED}])|(?<=[^\\s{_UNSPACED}])(?=[{_UNSPACED}])")


def apart(text: str) -> str:
    """A space where the letters change: 'Slackbot連携' -> 'Slackbot 連携'."""
    return _CHANGE.sub(" ", text)


def has(folded: str, phrase: str) -> bool:
    """Whether a text that went through fold() and apart() holds a folded phrase: as whole words, or as it stands in a
    language without spaces."""
    if not phrase.strip():
        return False
    if UNSPACED.search(phrase):
        return phrase.replace(" ", "") in folded.replace(" ", "")
    return f" {phrase.strip()} " in f" {folded} "


_COUNTRY_ENDING = {"co", "com", "net", "org", "gov", "ac", "edu", "or", "ne", "go", "gob", "gouv"}  # 'acme.co.uk', 'acme.com.br'
# Addresses where many businesses have a site: the name of the business stands before these.
_SITE_BUILDERS = {"github.io", "gitlab.io", "myshopify.com", "vercel.app", "netlify.app", "pages.dev", "web.app", "workers.dev",
                  "herokuapp.com", "wordpress.com", "blogspot.com", "wixsite.com", "webflow.io", "framer.website", "framer.app",
                  "weebly.com", "squarespace.com", "substack.com", "carrd.co", "notion.site", "onrender.com",
                  "firebaseapp.com", "ghost.io", "lovable.app"}


def own_part(host: str) -> str:
    """The part of an address that names the site, as it is written there: 'shop.my-acme.co.uk' -> 'my-acme'."""
    parts = host.lower().removeprefix("www.").split(".")
    core = parts[:-1] or parts
    if len(core) > 1 and (core[-1] in _COUNTRY_ENDING and len(parts[-1]) == 2 or ".".join(parts[-2:]) in _SITE_BUILDERS):
        core = core[:-1]
    if not core[-1].startswith("xn--"):
        return core[-1]
    try:
        return core[-1].encode().decode("idna")  # 'xn--mnchen-3ya' is how an address writes 'münchen'
    except UnicodeError:
        return core[-1]


def site_label(host: str) -> str:
    """own_part() in small letters without spaces or signs: 'myacme'."""
    return fold(own_part(host)).replace(" ", "")


def group_of(label: str) -> str:
    """'product', 'service', 'place'... for a menu label or an address folder, or '' for any other words."""
    key = fold(label)
    return OWN_WORDS.get(key) or OWN_WORDS.get(re.sub(r"^(?:our|all|by|unsere|nos|nuestros|i nostri|onze|nossos|nasze|"
                                                      r"vara) ", "", key), "")


def folder_kind(path: str) -> tuple[str, int]:
    """(what the last known folder of an address holds, how many parts follow it). '/en/services/seo' -> ('service', 1)."""
    parts = [p for p in path.split("/") if p]
    for at in range(len(parts) - 1, -1, -1):
        kind = group_of(re.sub(r"\.(?:html?|php|aspx?)$", "", parts[at], flags=re.I))
        if kind == "audience" and (any(fold(part) in ABOUT for part in parts[:at]) or fold(parts[at]) == "teams" and at > 1):
            return "", 0  # '/about-us/our-teams/...' are the firm's own people, '/sport/football/teams/...' are clubs
        if kind and not (parts[at] == "c" and at and len(parts[at - 1]) > 2):  # '/our-people/c/...' is a letter, not a shelf
            return kind, len(parts) - at - 1
    return "", 0


# Pages of legal text, after fold(). They name other firms (the host, Google, an authority), so no fact is read from them. An
# imprint stays: it holds the owner's own address. 'Cookies' alone can be what a bakery sells.
_LEGAL_PAGE = re.compile(
    r"(?:\w{1,6} )?(?:(?:our |web ?site |web ?seiten )?(?:privacy|cookies?|data protection|gdpr|refund|returns?|shipping|"
    r"acceptable use|accessibility|modern slavery|legal)(?: and \w+)? (?:policy|policies|notice|statement|settings|preferences|terms|"
    r"information|act)|privacy|gdpr|legal|tos|dpa|disclaimer|terms|terms (?:of|and|conditions|use)\b[\w ]*|agb|"
    r"allgemeine geschaftsbedingungen|datenschutz|datenschutz(?:erklarung|hinweise?|bestimmungen|information\w*)|"
    r"cookie richtlinien?|widerruf|widerrufs\w+|(?:politique de )?confidentialite|politique (?:de|des) cookies|cg[uv]|"
    r"conditions generales[\w ]*|mentions legales|aviso legal|privacidad|politica (?:de |di )?(?:privacidad|privacidade|privacy|"
    r"cookies?)|informativa (?:sulla )?privacy|note legali|termos(?: de uso)?|terminos y condiciones|algemene voorwaarden|"
    r"privacy ?beleid|privacy ?verklaring|personvern\w*|integritetspolicy|kopvillkor|regulamin|polityka prywatnosci|"
    r"gizlilik politikasi|kvkk)(?: \d+)?")


def is_legal_page(path: str, title: str = "") -> bool:
    """Whether a page holds privacy, cookie or sales terms: by its address, or by the first part of its title."""
    parts = [p for p in path.split("/") if p]
    kind, below = folder_kind(path)
    if not parts or kind in SELLING and below:
        return False  # '/services/gdpr' is work a law firm does
    last = fold(re.sub(r"\.(?:html?|php|aspx?)$", "", parts[-1], flags=re.I))
    heading = fold(re.split(r"\s*[|–—•]\s*|\s+-\s+", title)[0])
    return bool(len(parts) > 1 and fold(parts[-2]) == "policies" or _LEGAL_PAGE.fullmatch(last) or _LEGAL_PAGE.fullmatch(heading))


def page_role(path: str) -> str:
    """'about' or 'contact' for the pages that say who is behind the site, else ''."""
    last = fold(re.sub(r"\.(?:html?|php|aspx?)$", "", path.rstrip("/").rsplit("/", 1)[-1], flags=re.I))
    return "about" if last in ABOUT else "contact" if last in CONTACT else ""
