"""Reads who the business is and what it offers from a page's JSON-LD (used by site_business.py).

Page data is untrusted text: every value is type-checked, cut short and stripped of tags and control characters, and the
walk stops after MAX_NODES, so a hostile block costs little and can only ever produce short plain strings.
"""
from __future__ import annotations

import json
from collections import deque

import site_prices
from site_contacts import address
from site_words import clean

MAX_BLOCK = 400_000
MAX_NODES = 4000
MAX_OFFERS = 40
MAX_OWNERS = 8
ORGANISATIONS = {"Organization", "Corporation", "OnlineBusiness", "OnlineStore", "NGO", "EducationalOrganization",
                 "CollegeOrUniversity", "School", "NewsMediaOrganization",
                 "MedicalOrganization", "ProfessionalService", "LocalBusiness", "Brand", "WebSite", "Person"}
# Common LocalBusiness kinds. Any other type counts as local when it has a street address and opening hours or a phone.
LOCAL = {"LocalBusiness", "Store", "Restaurant", "Bakery", "CafeOrCoffeeShop", "BarOrPub", "FoodEstablishment",
         "FastFoodRestaurant", "Hotel", "LodgingBusiness", "BedAndBreakfast",
         "Dentist", "Physician", "MedicalClinic", "MedicalBusiness", "Hospital", "Pharmacy", "Optician",
         "VeterinaryCare", "BeautySalon", "HairSalon", "NailSalon", "DaySpa",
         "HealthAndBeautyBusiness", "HealthClub", "ExerciseGym", "SportsActivityLocation",
         "HomeAndConstructionBusiness", "Plumber", "Electrician", "RoofingContractor",
         "GeneralContractor", "HVACBusiness", "HousePainter", "Locksmith", "MovingCompany", "AutoRepair", "AutoDealer",
         "AutomotiveBusiness", "LegalService", "Attorney", "Notary",
         "RealEstateAgent", "AccountingService", "InsuranceAgency", "FinancialService", "TravelAgency", "ChildCare",
         "Florist", "JewelryStore", "ClothingStore", "FurnitureStore",
         "PetStore", "BookStore", "GroceryStore", "HardwareStore", "EntertainmentBusiness", "EventVenue",
         "DryCleaningOrLaundry", "SelfStorage", "ProfessionalService"}
SOFTWARE = {"SoftwareApplication", "WebApplication", "MobileApplication", "VideoGame"}
SELLABLE = {"Product": "product", "ProductGroup": "product", "IndividualProduct": "product", "MenuItem": "product",
            "Vehicle": "product", "Car": "product",
            "Service": "service", "Course": "service", "FinancialProduct": "service", "LoanOrCredit": "service",
            "MedicalProcedure": "service", "TherapeuticProcedure": "service",
            **dict.fromkeys(SOFTWARE, "product")}
# Things mentioned on a page that are not the page's own business or offer.
NOT_OURS = {"author", "creator", "review", "reviews", "itemReviewed", "reviewedBy", "worksFor", "memberOf", "member",
            "employee", "founder", "founders", "sponsor", "funder", "alumniOf",
            "isRelatedTo", "isSimilarTo", "subjectOf", "mentions", "award", "parentOrganization", "subOrganization",
            "manufacturer", "brand", "comment", "competitor"}


def _types(node: dict) -> list[str]:
    raw = node.get("@type")
    values = raw if isinstance(raw, list) else [raw]
    return [v.rsplit("/", 1)[-1] for v in values[:6] if isinstance(v, str)]


def _list(value) -> list:
    return value if isinstance(value, list) else [] if value in (None, "") else [value]


def _names(value, limit: int = 8) -> list[str]:
    """Names out of plain strings or {"name": ...} objects."""
    found = [clean(v.get("name") if isinstance(v, dict) else v, 80) for v in _list(value)[:40]]
    return list(dict.fromkeys(n for n in found if n))[:limit]


def _links(value) -> list[str]:
    found = [address("", v) for v in _list(value)[:30] if isinstance(v, str)]
    return [url for url in found if url.startswith("https://")]


def _address(node: dict) -> dict:
    raw = next((a for a in _list(node.get("address")) if a), None)
    if isinstance(raw, str):
        return {"text": clean(raw, 200)}
    if not isinstance(raw, dict):
        return {}
    country = raw.get("addressCountry")
    fields = {"country": country.get("name") if isinstance(country, dict) else country,
              "locality": raw.get("addressLocality"),
              "region": raw.get("addressRegion"), "postcode": raw.get("postalCode"), "street": raw.get("streetAddress")}
    return {k: clean(str(v) if isinstance(v, int) else v, 80) for k, v in fields.items()
            if clean(str(v) if isinstance(v, int) else v, 80)}


def _price(offers) -> str:
    """The lowest plain price in an Offer, a list of Offers or an AggregateOffer."""
    rows = [o for o in _list(offers)[:30] if isinstance(o, dict)]
    if not rows:
        return ""
    first = rows[0]
    spec = next((s for s in _list(first.get("priceSpecification")) if isinstance(s, dict)), {})
    currency = first.get("priceCurrency") or spec.get("priceCurrency")
    unit = spec.get("unitText") or spec.get("unitCode") or spec.get("billingDuration") or ""
    if first.get("lowPrice") not in (None, ""):
        return site_prices.shown(first["lowPrice"], currency, unit, low=str(first.get("highPrice") or "") not in ("",
            str(first["lowPrice"])))
    amount = first.get("price") if first.get("price") not in (None, "") else spec.get("price")
    prices = {str(o.get("price")) for o in rows if o.get("price") not in (None, "")}
    return site_prices.shown(amount, currency, unit) if len(prices) <= 1 else ""


def _owner(node: dict, types: list[str], role: str) -> dict:
    address = _address(node)
    street = bool(address.get("street") or address.get("postcode"))
    local = bool(set(types) & LOCAL) or street and bool(node.get("openingHours")
                                                        or node.get("openingHoursSpecification"))
    return {"types": types, "role": role, "name": clean(node.get("name"), 120), "legal": clean(node.get("legalName"),
        120),
            "alternate": _names(node.get("alternateName"), 5), "description": clean(node.get("description"), 400),
            "url": (_links(node.get("url")) or [""])[0],
            "same_as": _links(node.get("sameAs")), "phone": clean(node.get("telephone"), 40), "address": address,
            "areas": _names(node.get("areaServed") or node.get("serviceArea")),
            "local": local, "audience": _audience(node)}


def _audience(node: dict) -> list[str]:
    rows = [a.get("audienceType") or a.get("name") if isinstance(a, dict) else a
            for a in _list(node.get("audience"))[:6]]
    return [name for name in (clean(r, 60) for r in rows) if name]


def _offer(node: dict, kind: str, price: str = "") -> dict | None:
    name = clean(node.get("name"), 120)
    if not name:
        return None
    return {"name": name, "type": kind, "detail": clean(node.get("description"), 300), "price": price
            or _price(node.get("offers")),
            "url": (_links(node.get("url")) or [""])[0], "audience": _audience(node),
            "areas": _names(node.get("areaServed"))}


def _nodes(blocks: list[str]):
    """(node, its types, the key it sits under, its parent's types), breadth first, at most MAX_NODES in all."""
    queue: deque = deque()
    for raw in blocks[:20]:
        try:
            queue.append((json.loads(raw) if len(raw) <= MAX_BLOCK else None, "", []))
        except (ValueError, RecursionError):
            continue
    seen = 0
    while queue and seen < MAX_NODES:
        node, role, parent = queue.popleft()
        seen += 1
        if isinstance(node, list):
            queue.extend((item, role, parent) for item in node[:500])
        elif isinstance(node, dict):
            types = _types(node)
            yield node, types, role, parent
            queue.extend((value, role if key in ("@graph", "item", "itemListElement", "mainEntity") else key, types
                          or parent)
                         for key, value in list(node.items())[:80] if isinstance(value, (dict, list))
                         and key not in NOT_OURS)


def _from_offer(node: dict, parent: list[str], role: str) -> dict | None:
    """An Offer that wraps the thing sold, or a named price plan of an app or service."""
    item = node.get("itemOffered")
    if isinstance(item, dict):
        kind = next((SELLABLE[t] for t in _types(item) if t in SELLABLE), "service")
        return _offer(item, kind, _price(node))
    if role in ("offers", "makesOffer") and set(parent) & (SOFTWARE | {"Service"}):
        return _offer({k: node.get(k) for k in ("name", "description", "url")}, "plan", _price(node))
    return None


def read(blocks: list[str]) -> dict:
    """{owners, offers, types}: who the page says it belongs to, what it says is for sale, and every type it names."""
    owners, offers, every = [], [], set()
    for node, types, role, parent in _nodes(blocks):
        every.update(types)
        if set(types) & (ORGANISATIONS | LOCAL) and len(owners) < MAX_OWNERS and node.get("name"):
            owners.append(_owner(node, types, role))
        if len(offers) >= MAX_OFFERS or role == "itemOffered":
            continue
        kind = next((SELLABLE[t] for t in types if t in SELLABLE), "")
        found = (_offer(node, kind) if kind else _from_offer(node, parent, role) if "Offer" in types
                 else _offer(node, "service") if "OfferCatalog" in types and role in ("hasOfferCatalog",
                     "itemListElement") and "OfferCatalog" in parent else None)
        if found:
            offers.append(found | {"software": bool(set(types) & SOFTWARE)})
    return {"owners": owners, "offers": offers, "types": sorted(every)[:40]}
