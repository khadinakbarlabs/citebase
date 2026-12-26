"""Word lists behind the business facts: words that name nothing, other firms' names, and nouns that say what a business is."""
from __future__ import annotations


def _words(text: str) -> frozenset[str]:
    return frozenset(text.split())


# A name made only of these words says nothing about what is sold: 'Pricing plans', 'Latest updates', 'Installed apps'.
GENERIC = _words("""
    a all an and any app application apps best browse buy by catalog catalogue center centre change collection collections
    complete contact core custom customisation customization daily default detail details discover each essentials everyday
    everything explore extra extras faq feature features find first for free full general get getting go good great guide
    guides help here home how in info information install installed integration integrations item items it its join key kit
    last latest launch learn list lists main maintenance manage menu merch merchandise mobile monthly more most my new
    newest news next now of off offer offers on one online only open option options order orders other our out over
    overview packages page pages plan planning plans platform plugins popular preview price prices pricing product products
    program programs project projects quick range ranges ready recent recommendations recommended release releases resource
    resources sale section see select selection service services set settings setup shop shopping show shows signup single
    site solution solutions special specials standard start started status store stores style styles subscription summary
    support system team teams the their this to today tool tools top training try tutorials type types update updates upgrade use
    user users version video videos view web website welcome what with work works workspace you your activity account
    accounts dashboard dashboards testing demo demos example examples sample samples test tests notifications profile profiles inbox
    featured deal deals cyberdeals cyber monday friday clearance outlet call bestseller bestsellers seller sellers arrival
    arrivals drop drops exclusive exclusives limited international prev previous
    restock restocks restocked treatment treatments procedures conditions specialties specialities areas area practice
    content wip draft
    alle alles tarif tarife preise preis vergleich im ubersicht funktionen losungen leistung mehr uber weitere unsere
    tous toutes nos notre tarifs offres offre fonctionnalites solutions voir plus tout
    todos todas nuestros nuestras precios precio funciones funcionalidades soluciones productos servicios ver mas
    tutti tutte prezzi funzioni soluzioni prodotti servizi prijzen functies oplossingen producten diensten
    precos recursos solucoes produtos servicos
    typical activities outcomes outcome deliverables process benefits approach method methods specialty speciality
    appointment appointments same day bundle bundles save gift gifts
    hub secure safe fast easy private simple powerful reliable flexible smart two three four five six seven
    ai recently added favourites favorites filter filters sort results search kunden produkte leistungen angebote
    """) - _words("inbox")
# Names of other companies' products. On a software site a name made only of these is something it connects to.
OTHER_FIRMS = _words("""
    google gmail chrome outlook microsoft windows mac macos apple ios android iphone ipad safari firefox slack zoom
    zapier n8n notion airtable asana trello
    clickup jira github gitlab bitbucket figma canva adobe photoshop shopify woocommerce wordpress webflow wix squarespace
    magento bigcommerce stripe paypal square klarna quickbooks xero sage hubspot salesforce pipedrive zendesk intercom
    freshdesk mailchimp klaviyo activecampaign sendgrid twilio facebook instagram whatsapp messenger linkedin twitter x
    tiktok youtube pinterest reddit discord telegram amazon ebay etsy walmart aws azure snowflake databricks postgres
    postgresql mysql mongodb openai chatgpt claude gemini perplexity grok cursor codex siri alexa dropbox
    okta amplitude mixpanel tableau looker docusign calendly loom spotify
    """)
FIRM_PRODUCTS = _words("""
    calendar sheets drive docs meet ads maps office excel word teams 365 search console analytics cloud business workspace
    play store shop pay marketplace pages reels shorts edge app apps extension desktop mobile and with for the via
    """)
# Verbs that open a feature written as a sentence: 'Requires confirmation', 'Create beautiful forms'.
STATES = _words("""
    requires includes supports allows needs helps offers provides makes gives gets keeps lets turns works comes runs shows
    tracks sends saves adds creates builds manages connects syncs integrates automates handles covers uses accepts
    """)
COMMANDS = _words("""
    create build manage track collect grow sell send convert automate monitor analyze analyse connect integrate generate
    capture engage optimize optimise improve increase reduce launch publish share deliver find get make start try see learn
    discover explore invite import export sync schedule organize organise plan write edit add set choose pick save stop
    keep turn bring take give run win close reach earn accept simplify streamline boost scale unify protect secure
    prevent detect understand know ask answer respond reply resolve measure compare customize customise embed preview
    download upload install switch upgrade join follow visit contact call book request view read watch open review
    """)
# A name of four or more words that opens with one of these talks to the reader: 'Mute never-ending conversations'.
VERBS_FIRST = (COMMANDS | _words("""avoid pin mute stay enjoy experience say focus spend cut drive power move work put let never
    replace personalise personalize subscribe pair fill help
    always easily quickly automatically simply go drag click type speak listen""")) - _words("""design plan call
    contact book view request watch monitor report open secure sync export import share schedule compare review embed""")
# The noun that says what a business is -> the kind of business it is.
_HEADS = {
    "software": """software app application tool platform builder editor tracker planner scheduler generator calculator
        checker converter plugin extension crm cms erp api sdk library framework database marketplace directory chatbot
        assistant toolkit suite analytics engine system manager organizer scraper crawler connector monitor helpdesk
        autoresponder visualizer transcriber recorder simulator alternative hosting""",
    "services": """agency firm consultancy consultant studio contractor accountant bookkeeper architect photographer
        designer developer lawyer solicitor attorney notary recruiter translator copywriter freelancer advisor adviser
        broker insurer surveyor auditor installer printer caterer mover""",
    "local": """bakery restaurant cafe café pizzeria deli delicatessen hotel hostel spa salon barbershop barber clinic
        practice dentist orthodontist hospital pharmacy optician vet gym school academy nursery college florist butcher
        plumber electrician roofer landscaper gardener cleaner locksmith garage mechanic dealership dealer museum gallery
        farm winery roastery steakhouse bistro diner chiropractor physiotherapist osteopath dermatologist
        decorator painter plasterer carpenter joiner handyman tutor""",
    "shop": """shop store boutique retailer brand manufacturer maker supplier distributor wholesaler roaster webshop
        bookshop bookstore publisher producer""",
    "publisher": "magazine newspaper blog newsletter podcast journal publication wiki",
    "": "company service business provider charity foundation nonprofit organisation organization community network"}
HEADS = {word: kind for kind, words in _HEADS.items() for word in words.split()}
# Specific enough with no word in front: 'What is the best bakery in Leeds?'
ALONE = _words("""
    bakery restaurant cafe café pizzeria deli delicatessen dentist orthodontist optician vet gym florist butcher plumber
    electrician roofer landscaper locksmith pharmacy bookshop bookstore accountant architect photographer lawyer solicitor
    attorney notary bookkeeper chiropractor physiotherapist osteopath dermatologist crm hotel hostel roastery winery bistro
    """)
# These say how a business is run, so they are left out when a better word follows: 'online form builder', 'local bakery'.
LEFT_OUT = _words("""
    online nearby near local regional independent national international global single whole entire parent holding sister
    partner our own uk us usa british american specialist
    certified licensed insured qualified busy dynamic successful remote artisan small
    """)
# People named by their trade. 'Smith Solicitors' and 'plumbers in Leeds' are the business itself, not its customers.
TRADESPEOPLE = _words("""
    accountant bookkeeper architect photographer designer developer lawyer solicitor attorney recruiter translator
    copywriter consultant dentist orthodontist plumber electrician roofer landscaper gardener cleaner locksmith optician
    decorator painter plasterer carpenter joiner caterer mover surveyor chiropractor physiotherapist osteopath
    """)
# Nobody hires these for a job, so their services make no question of their own.
NOT_HIRED = _words("charity foundation nonprofit museum school academy college hospital community network "
                    "organisation organization")
# On its own such a word tells one make of a thing from another: 'Steel' is a steel something.
VARIANTS = _words("""original classic steel walnut wood glass black white silver gold copper mini large small medium xl lite
    premium standard plus pro basic deluxe""")
# 'Dale Plumbing' and 'Hill Dental' are visited or come to the house, although the word names the trade and not the firm.
TRADE_NAMES = _words("plumbing heating roofing landscaping flooring joinery carpentry plastering dental orthodontic veterinary")
VISITED = _words("dentist orthodontist plumber electrician roofer locksmith optician osteopath chiropractor physiotherapist")
BUILDS_HOUSES = _words("house houses home homes custom deck kitchen boat pool garden extension loft new-build")
# On their own in front of such a noun these still leave it wide open: 'mobile app', 'online platform', 'new company'.
WEAK = _words("""
    online digital web mobile small business customer professional integrated custom global local family single whole
    entire open-source open source cloud cloud-based desktop native internal external private public corporate commercial
    international national regional independent b2b b2c saas ai ai-powered ai-driven ai-native data smart virtual personal
    product products service services client clients team teams parent holding our own sister partner nearby near artisan
    certified licensed insured qualified specialist expert senior junior remote dynamic busy successful operations
    management work professional
    """)
PRAISE = _words("""
    best leading top great greatest simple easy powerful beautiful modern new smart trusted reliable affordable free
    favorite favourite largest biggest complete all-in-one intuitive flexible lightweight award-winning full-service
    family-run family-owned veteran-owned woman-owned women-owned independent creative friendly creator-first customer-first
    privacy-first privacy-friendly human-first mobile-first ready-to-run ready-to-use easy-to-use professional premium
    ultimate perfect right only first last next number original official proven innovative unique boutique passionate
    dedicated experienced better faster smarter easier simpler cheaper calm fresh real true world-class
    highest-rated top-rated best-in-class high-quality quality fast-growing globally growing popular famous amazing
    highly regarded respected recognised recognized affordable dedicated
    awesome incredible unified robust seamless effortless enterprise-grade next-generation cutting-edge
    state-of-the-art purpose-built well-known renowned acclaimed beloved lovely fun kind
    """)
SMALL_WORDS = _words("""
    a an the this that these those your our my their his her its and or but nor so of for to in on at by from with without
    as is are was were be been being am do does did has have had can could will would should may might must not no yes
    if than then when while where who whom whose which what why how i you we they he she it us them me one two three all
    any every each some most many more less few several other another such same very too also just only even still ever
    never always here there now today up down out off over under into onto across through about after before between
    using building making creating providing offering helping finding getting running including being having choosing
    looking bringing giving taking delivering managing leading winning selling buying powering replacing comparing
    introducing meet via per plus vs versus like unlike both either thousands hundreds millions dozens lots
    """) | COMMANDS | STATES
# Right before the noun these mean somebody else: 'for law firms', 'your CRM', 'other booking tools'.
SOMEONE_ELSES = _words("""
    your their other any another every these those most like unlike than vs versus with without for to by of many multiple
    several existing traditional legacy old third-party no some all between into replace replaces via using from my his her
    """)
AFTER_OK = _words("""
    for that which who in from with and or to by of is are on at near based serving since where you your we our the a
    everyone people everybody loved used made as so but it when if not of
    """)
# What a page-data type says in plain words.
TYPE_NOUNS = {"Bakery": "bakery", "Restaurant": "restaurant", "CafeOrCoffeeShop": "cafe", "Hotel": "hotel",
              "Dentist": "dentist", "Pharmacy": "pharmacy", "Optician": "optician", "VeterinaryCare": "vet",
              "BeautySalon": "beauty salon", "HairSalon": "hair salon", "NailSalon": "nail salon", "DaySpa": "day spa",
              "ExerciseGym": "gym", "HealthClub": "gym", "Plumber": "plumber", "Electrician": "electrician",
              "RoofingContractor": "roofing contractor", "GeneralContractor": "building contractor",
              "HousePainter": "house painter", "Locksmith": "locksmith", "MovingCompany": "moving company",
              "AutoRepair": "car repair garage", "AutoDealer": "car dealer", "Attorney": "law firm", "Notary": "notary",
              "RealEstateAgent": "real estate agency", "AccountingService": "accounting firm",
              "InsuranceAgency": "insurance agency", "TravelAgency": "travel agency", "Florist": "florist",
              "BookStore": "bookshop", "JewelryStore": "jewelry store", "FurnitureStore": "furniture store",
              "PetStore": "pet store", "HardwareStore": "hardware store", "MedicalClinic": "medical clinic"}
# Work people hire someone for. A plain menu entry that ends in one of these is a service wherever it sits.
TRADES = _words("""
    repair repairs cleaning installation installations fitting plumbing heating roofing painting decorating landscaping
    gardening rewiring rendering plastering tiling flooring carpentry joinery masonry paving fencing removal removals
    design development marketing advertising branding consulting coaching consultancy training photography videography
    copywriting translation accounting bookkeeping payroll auditing audits audit conveyancing litigation mediation
    therapy massage physiotherapy orthodontics dentistry implants whitening extensions renovation renovations remodeling
    restoration servicing inspection inspections maintenance surveys surveying testing hosting engineering architecture
    catering delivery hire rental rentals storage tuition lessons classes grooming boarding walking treatment treatments
    surgery optimization optimisation seo ppc strategy law injury negligence divorce immigration planning advice staffing
    recruitment printing embroidery engraving framing upholstery detailing valeting towing insulation glazing drainage
    """)
# A label for choosing between goods, not the goods: 'Brew format', 'Shoe size'.
FACETS = _words("""
    format formats type types size sizes color colors colour colours material materials occasion occasions flavor flavour
    price prices brand brands style styles gender fit season activity interest room recipient theme
    """)
LINE_NAMES = _words("""range ranges collection collections line lines edit edits edition editions series capsule selection
    favourites favorites picks essentials campaign bottoms tops separates basics""")
# One word that names a whole field. Nobody searches for "the best travel".
BROAD = frozenset("""travel|accessories|tech|technology|work|home|outdoor|outdoors|health|beauty|sport|sports|garden|office|
kitchen|education|business|living|lifestyle|fashion|food|drink|drinks|campus|lite|digital|media|residential|commercial|industrial|
private|personal|homme|femme|enfant|damen|herren|kinder|hombre|mujer|uomo|donna|dames|mens|womens|men|women|man|woman|
ladies|heren|
kids|baby|standard|classic|basic|residential products|commercial products|mobile|maintenance|mvp|support|training|consulting|
strategy|design|development|research|delivery|hire|testing|planning|advice|treatments|corporate|individuals|private client|
business services|personal services|other services|specialty care|company|general|apparel|clothing|gear|decor|toys|books|
wellness|services|products|security|integration|automation|
technical|product|creative|organic|brand|web|experience|data|innovation|transformation|legal|medical|financial|content""".replace("\n", "").split("|"))
SEASONS = _words("holiday holidays winter summer spring autumn fall christmas xmas easter halloween seasonal")
# Written in capitals even in a calm sentence.
ACRONYMS = _words("""
    seo sem ppc geo aeo crm erp cms api sdk usb led lcd tv hr it ai ux ui b2b b2c pdf sms vpn gps hvac mvp pos nfc qr rfid
    diy cbd adhd mot vat uk us usa eu nhs pr 3d 2d pc bbq ev suv mri ct cbt emdr abs pvc upvc nz dvd cd iot saas roi kpi
    crispr gdpr hipaa soc sso scim aws gcp php css html sql
    """)
