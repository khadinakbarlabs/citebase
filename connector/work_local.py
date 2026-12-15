"""Google Business Profile evidence for local businesses, read from the dashboard's dated imports.

The dashboard (site/api/google.js with site/api/_lib/google-business.js) saves one record per import at
p.<project>.google.gbp.<end date>, with source 'Google Business Profile'. research_get adds the latest one that
matches the project's website under "local". Reviews still waiting for a reply are listed so the user's
assistant can draft replies for the owner to approve; Citebase itself never posts a reply.
"""
import re

import storage

SOURCE = "Google Business Profile"
RECENT = 32
WAITING_LIMIT = 10
KEYWORD_LIMIT = 15
TEXT_LIMIT = 1000
DAY = re.compile(r"\d{4}-\d{2}-\d{2}")
TOTALS = ("views", "search_views", "maps_views", "calls", "website_clicks", "direction_requests")
PROFILE = ("name", "category", "address", "phone", "website", "description", "maps_url", "open_status")
REPLY_GUIDE = ("Draft a short, warm reply for each waiting review: thank the person by first name, mention one detail "
               "they wrote, and for a low rating apologise and offer a direct contact. No discounts or promises the "
               "owner has not approved. Show the drafts to the user; Citebase does not post replies. The owner pastes "
               "each approved reply in Google Business Profile.")


def _count(value):
    return value if isinstance(value, int) and not isinstance(value, bool) and value >= 0 else None


def _text(value, limit=TEXT_LIMIT):
    return value.strip()[:limit] if isinstance(value, str) else ""


def _review(row):
    rating = row.get("rating")
    return {"id": _text(row.get("id"), 200), "rating": rating if rating in (1, 2, 3, 4, 5) and not isinstance(rating, bool) else None,
            "author": _text(row.get("author"), 100), "text": _text(row.get("text")), "created": _text(row.get("created"), 40)}


def _reviews(raw):
    if not isinstance(raw, dict):
        return None
    average = raw.get("average")
    waiting = [_review(r) for r in raw.get("waiting") or [] if isinstance(r, dict)][:WAITING_LIMIT]
    good_average = isinstance(average, (int, float)) and not isinstance(average, bool) and 1 <= average <= 5
    return {"average": average if good_average else None, "total": _count(raw.get("total")),
            "unanswered": _count(raw.get("unanswered")), "waiting": waiting}


def summary(record):
    """The parts of a saved import the assistant needs, cleaned of anything unexpected."""
    profile = record.get("profile") if isinstance(record.get("profile"), dict) else {}
    totals = record.get("totals") if isinstance(record.get("totals"), dict) else {}
    check = record.get("completeness") if isinstance(record.get("completeness"), dict) else {}
    missing = [{"field": _text(m.get("field"), 40), "fix": _text(m.get("fix"), 300)}
               for m in check.get("missing") or [] if isinstance(m, dict)]
    keywords = [{"term": _text(k.get("term"), 200), "views": _count(k.get("views")), "under": _count(k.get("under"))}
                for k in record.get("keywords") or [] if isinstance(k, dict) and _text(k.get("term"))][:KEYWORD_LIMIT]
    reviews = _reviews(record.get("reviews"))
    out = {"service": "gbp", "source": SOURCE, "provenance": "google_sync", "website": record.get("website"),
           "location": record.get("property"), "start_date": record.get("start_date"), "end_date": record.get("end_date"),
           "observed_at": record.get("observed_at"),
           "profile": {k: _text(profile.get(k)) for k in PROFILE},
           "totals": {k: _count(totals.get(k)) for k in TOTALS},
           "completeness": {"score": _count(check.get("score")), "missing": missing},
           "keywords": keywords, "reviews": reviews}
    if reviews and reviews["waiting"]:
        out["reply_drafts"] = REPLY_GUIDE
    return out


async def local_signal(be, slug, site):
    """Latest Business Profile import for this exact website among recent ones, or None."""
    if not site:
        return None
    prefix = storage.key(slug, "google", "gbp") + "."
    for key in sorted(await be.keys(prefix), reverse=True)[:RECENT]:
        record = await be.get(key)
        if not isinstance(record, dict) or record.get("service") != "gbp" or record.get("source") != SOURCE:
            continue
        end = record.get("end_date")
        if record.get("website") != site or not isinstance(end, str) or not DAY.fullmatch(end) or key != prefix + end:
            continue
        if not isinstance(record.get("property"), str):
            continue
        return summary(record)
    return None
