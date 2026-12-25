"""Decision makers on LinkedIn for outreach target sites, through the owner's own profile-search Actor.

people_plan lists one paid search per target site (its company name plus editor, content, SEO, marketing, founder
and partnership roles), each with its spending limit. The user's assistant or the dashboard runs it on the user's
own Apify account, then plays_import reads the finished run. Only public profiles whose company matches the site and
whose role fits are kept, in the link-play record next to the email contacts. people_list shows them with a personal
message; people_message saves an edited message.
Citebase never sends LinkedIn messages or connection requests and never signs in to LinkedIn: the user copies the
message, opens the profile and sends it himself.
"""
from __future__ import annotations

import asyncio
import datetime as dt
import hashlib
import re
from html.parser import HTMLParser
from urllib.parse import urlsplit

import history
import storage
import tools
import work_actions
import work_offpage as offpage
import work_outreach as outreach

PEOPLE = "khadinakbar/linkedin-profile-search-scraper"
JOB = "linkedin_people"
PER_SITE = 5
SITES_PER_PLAN = 5
LIMIT = 300  # people kept per project
MESSAGE_LIMIT = 1900  # LinkedIn's longest message (InMail); connection notes are 300 characters
NOTE_LIMIT = 300
# Role words added to the Google search for public profiles.
ROLE_QUERY = ('(editor OR "head of content" OR "content manager" OR SEO OR marketing OR founder OR "co-founder" '
              'OR partnerships OR publisher)')
ROLES = (  # label, words that show the role in a public headline (checked in this order)
    ("Editor", re.compile(r"\b(?:editor|editorial|publisher)\b", re.I)),
    ("Founder", re.compile(r"\b(?:founder|co-?founder|owner|ceo)\b", re.I)),
    ("Content", re.compile(r"\b(?:content|writer|blog)\b", re.I)),
    ("SEO", re.compile(r"\bseo\b", re.I)),
    ("Partnerships", re.compile(r"\b(?:partnerships?|affiliates?|business development)\b", re.I)),
    ("Marketing", re.compile(r"\b(?:marketing|cmo|growth|brand|communications)\b", re.I)),
)
ROLE_ORDER = [label for label, _ in ROLES]
PROFILE = re.compile(r"https://(?:[a-z]{2,3}\.)?linkedin\.com/in/([A-Za-z0-9_%\-]{2,100})/?")
PERSON = re.compile(r"[^\W\d_][\w.'\-]*(?:\s+[^\W\d_][\w.'\-]*){1,4}")
COMPANY = re.compile(r"[^\"\n\r()]{2,80}")
PLAN_KEYS = {"keywords", "currentCompany", "maxResults", "country", "compact", "enrich", "splitSearch",
             "onlyNewProfiles", "dedupeListName"}


def list_name(slug, domain):
    """A label that ties a run to this project and site. It only names the run: onlyNewProfiles stays off."""
    return "cb-" + hashlib.sha256(f"{slug}|{domain}".encode()).hexdigest()[:20]


def targets(sources, brand_domain):
    """Sites worth reaching, best first: the outreach list without competitors and the user's own site."""
    seen = []
    for s in sources:
        if s["type"] != "rival" and s["domain"] not in seen and not offpage.on_domain(s["domain"], [brand_domain]):
            seen.append(s["domain"])
    return seen


class SiteName(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.name = ""

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        key = (a.get("property") or a.get("name") or "").lower()
        if tag == "meta" and key in ("og:site_name", "application-name") and a.get("content") and not self.name:
            self.name = " ".join(a["content"].split())[:80]


def stem_name(domain):
    return domain.split(".")[0].replace("-", " ").title()


def clean_company(value):
    value = " ".join(value.split()) if isinstance(value, str) else ""
    return value if COMPANY.fullmatch(value) else ""


def company_name(domain, given=None):
    """The name people use for the site's company: the user's name, the homepage's own site name, else the domain."""
    if clean_company(given):
        return clean_company(given)
    try:
        import work_citation_outreach as citation
        page = citation.same_site_fetch("https://" + domain + "/")
        if page.get("status") == 200:
            parser = SiteName()
            parser.feed(tools.sa.decode(page["body"], page["headers"])[:300_000])
            name = clean_company(parser.name)
            if name and len(name) <= 40:
                return name
    except Exception:  # noqa: BLE001 - an unreadable homepage only means the domain name is used
        pass
    return stem_name(domain)


def job_for(slug, domain, company, country):
    caps = tools.quote_cost([{"job": JOB, "units": PER_SITE, "requests": 1}])["run_caps"]
    if not caps:  # priced for a later date only
        return None
    return {"actor": PEOPLE, "domain": domain, "company": company, "maxTotalChargeUsd": caps[0]["max_cost_per_run_usd"],
            "purpose": f"Find editors, content, SEO, marketing and founder roles at {company} ({domain})",
            "platform_usage_separate": tools.job_pricing(JOB, dt.date.today())["usage_paid_by_caller"],
            "input": {"keywords": ROLE_QUERY, "currentCompany": company, "maxResults": PER_SITE,
                      "country": country, "compact": True, "enrich": False, "splitSearch": False,
                      "onlyNewProfiles": False, "dedupeListName": list_name(slug, domain)}}


def scope(actual, sources, brand_domain, slug):
    """The target site a run was planned for, or None when its input is outside this project."""
    import work_research
    if not isinstance(actual, dict) or not all(work_research.harmless(v, k) for k, v in actual.items()
                                               if k not in PLAN_KEYS):
        return None
    if (actual.get("keywords") != ROLE_QUERY or actual.get("enrich") is True or actual.get("onlyNewProfiles") is True
            or type(actual.get("maxResults")) is not int or not 1 <= actual["maxResults"] <= PER_SITE
            or not clean_company(actual.get("currentCompany"))):
        return None
    for domain in targets(sources, brand_domain):
        if actual.get("dedupeListName") == list_name(slug, domain):
            return domain
    return None


def role_of(text):
    return next((label for label, words in ROLES if words.search(text)), None)


def matches_company(text, company, domain):
    """Short names like "G2" still match as a whole word; one letter never does."""
    words = text.casefold()
    names = {company.casefold(), stem_name(domain).casefold(), domain.casefold(), domain.split(".")[0].casefold()}
    return any(len(n) >= 2 and re.search(r"(?<!\w)" + re.escape(n) + r"(?!\w)", words) for n in names)


def people_rows(items, domain, company):
    """Real public profiles at this site's company in a fitting role. Everything else is dropped."""
    rows, seen = [], set()
    for item in items[:50]:
        if not isinstance(item, dict):
            continue
        match = PROFILE.fullmatch(str(item.get("profileUrl") or "").split("?", 1)[0])
        name = " ".join(str(item.get("fullName") or "").split())
        headline = " ".join(str(item.get("headline") or item.get("jobTitle") or "").split())[:220]
        where = " ".join(str(item.get("currentCompany") or "").split())[:120]
        if not match or len(name) > 80 or not PERSON.fullmatch(name):
            continue
        url = "https://www.linkedin.com/in/" + match.group(1) + "/"
        role = role_of(headline)
        if not role or url in seen or not matches_company(f"{where} {headline}", company, domain):
            continue
        seen.add(url)
        rows.append({"domain": domain, "company": company, "name": name, "headline": headline, "role": role,
                     "profileUrl": url, "location": " ".join(str(item.get("location") or "").split())[:120]})
    return rows


def merge_people(current, rows, run_id, day):
    people = list(current.get("people", []))
    have = {(p["profileUrl"], p["domain"]) for p in people}
    people.extend({**r, "run_id": run_id, "observed_at": day} for r in rows if (r["profileUrl"], r["domain"]) not in have)
    if len(people) > LIMIT:
        raise ValueError("This project already has the most saved decision makers. Reach out to the current list first.")
    return people


def default_message(person, source, brand, brand_domain):
    """A short, personal note for one person. It aims to fit a LinkedIn connection note (300 characters)."""
    hi = f"Hi {person['name'].split()[0]},"
    url = (source or {}).get("url") or ""
    page = url if urlsplit(url).path.strip("/") else person["domain"]
    plays = (source or {}).get("plays") or []
    who = f"{brand} ({brand_domain})" if brand and brand_domain else (brand or brand_domain or "our site")
    if "unlinked_mention" in plays:
        body = (f"thank you for mentioning {brand or 'us'} on {page}. Would you add a link to "
                f"{brand_domain or 'our site'} so readers can find us?")
    elif "broken_link" in plays:
        body = f"I noticed a broken link on {page}. Happy to share it, and a working page from {who} if it fits."
    elif (source or {}).get("ai_questions"):
        question = source["ai_questions"][0][:60]
        body = f'AI assistants cite {page} for "{question}". I work on {who} and could add something useful. Open to it?'
    else:
        body = f"I read {page}. I work on {who} and think it could help your readers. Open to a quick look?"
    text = f"{hi} {body} No worries if not."
    return text if len(text) <= NOTE_LIMIT else f"{hi} {body}"


def check_message(text):
    if not isinstance(text, str) or not 20 <= len(text.strip()) <= MESSAGE_LIMIT:
        raise ValueError(f"Write a message between 20 and {MESSAGE_LIMIT} characters.")
    if re.search(r"\[[^\]\n]{1,60}\]", text):
        raise ValueError("Fill the [brackets] with real details first.")
    hits = [w for w in tools.SPAM_WORDS if w in text.lower()]
    if hits:
        raise ValueError(f"Remove the spammy phrases: {', '.join(hits)}.")
    return text.strip()


def view_people(plays, sources, view):
    brand = (view.get("brand") or {}).get("name") or ""
    brand_domain = offpage.brand_site(view)
    by_domain = {}
    for s in sources:
        by_domain.setdefault(s["domain"], s)
    sites = {}
    for p in plays.get("people", []):
        source = by_domain.get(p["domain"])
        message = p.get("message") or default_message(p, source, brand, brand_domain)
        entry = sites.setdefault(p["domain"], {"domain": p["domain"], "company": p["company"],
                                               "sourceUrl": (source or {}).get("url"), "people": []})
        entry["people"].append({**{k: p.get(k) for k in ("name", "headline", "role", "profileUrl", "location", "observed_at")},
                                "message": message, "edited": bool(p.get("message")), "characters": len(message)})
    for entry in sites.values():
        entry["people"].sort(key=lambda x: ROLE_ORDER.index(x["role"]) if x["role"] in ROLE_ORDER else len(ROLE_ORDER))
    return list(sites.values())


def chosen_sites(data, allowed, found):
    asked = data.get("domains")
    if asked is None:
        return [d for d in allowed if d not in found][:SITES_PER_PLAN]
    if not isinstance(asked, list) or not all(isinstance(d, str) for d in asked):
        raise ValueError('Give domains as a list like ["site.com"].')
    asked = list(dict.fromkeys(d.strip().lower().removeprefix("www.") for d in asked))
    outside = [d for d in asked if d not in allowed]
    if outside:
        raise ValueError(f"{outside[0][:80]} is not one of this project's outreach target sites. Read sources_list.")
    return asked[:SITES_PER_PLAN]


async def plan(slug, view, sources, plays, data, plays_mod):
    work_actions.valid_keys(data, ("domains", "names"))
    names = data.get("names") or {}
    if not isinstance(names, dict):
        raise ValueError('Give names as {"site.com": "Company name"}.')
    found = {p["domain"] for p in plays.get("people", [])}
    chosen = chosen_sites(data, targets(sources, offpage.brand_site(view)), found)
    country = plays_mod.market(view)[0].lower()
    companies = await asyncio.gather(*(asyncio.to_thread(company_name, d, names.get(d)) for d in chosen))
    done = plays_mod.recent_done(plays)
    jobs, skipped = [], 0
    for domain, company in zip(chosen, companies):
        job = job_for(slug, domain, company, country)
        if job and plays_mod.already_run(job, done):
            skipped += 1
        elif job:
            jobs.append(job)
    return {"jobs": jobs, "skipped_recent": skipped, "next": (
        "Show the user each site, company name and cost cap: these are paid searches on their own Apify account. "
        "Wait for a yes. Run each job once with call-actor using its input and maxTotalChargeUsd, then send each "
        "finished run to plays_import with run_id, then read people_list. If a company name is wrong, call "
        "people_plan again with names." if jobs else
        "Nothing new to search: every target site already has saved people or ran recently. Read people_list."
        if found or skipped else "No target sites yet. Run research and plays_plan first, then read sources_list.")}


async def save_message(be, store, base, slug, data, plays_mod):
    work_actions.valid_keys(data, ("profileUrl", "domain", "message", "expected_revision"))
    message = check_message(data.get("message"))
    async with history.saving(be, slug):
        current = await plays_mod.load(store, base)
        people = list(current.get("people", []))
        index = next((i for i, p in enumerate(people) if p["profileUrl"] == data.get("profileUrl")
                      and p["domain"] == data.get("domain")), None)
        if index is None:
            raise ValueError("Choose a saved person from people_list.")
        people[index] = {**people[index], "message": message}
        updated = {k: v for k, v in current.items() if k not in ("revision", "_mutation")}
        await store.write(base + ".plays", {"expected_revision": current.get("revision", 0)}, current or None,
                          {**updated, "people": people})
    return {"saved": True, "profileUrl": people[index]["profileUrl"], "message": message, "characters": len(message)}


async def execute(project, operation, data):
    import work_plays as plays_mod  # work_plays imports this module for plays_import
    slug = storage.clean_slug(project)
    be = await storage.get_backend()
    if await be.get(storage.key(slug, "meta")) is None:
        raise ValueError("Choose an existing project.")
    if not isinstance(data, dict):
        raise ValueError("Provide the operation fields as an object.")
    base = work_actions.prefix(be, slug)
    store = await outreach.Records.open(be, operation, data)
    if operation == "people_message":
        return await save_message(be, store, base, slug, data, plays_mod)
    if operation not in ("people_plan", "people_list"):
        raise ValueError("Select a supported decision-maker operation.")
    view = await offpage.research_view(slug)  # takes the project lock itself, so read it first
    prospects = await outreach.rows_for(store, base)
    plays = await plays_mod.load(store, base)
    sources, _ = offpage.build_sources(view, prospects, offpage.brand_site(view), list(view.get("rival_domains") or {}),
                                       plays.get("rows"))
    if operation == "people_plan":
        return await plan(slug, view, sources, plays, data, plays_mod)
    work_actions.valid_keys(data, ())
    sites = view_people(plays, sources, view)
    found = {s["domain"] for s in sites}
    return {"sites": sites, "not_searched": [d for d in targets(sources, offpage.brand_site(view)) if d not in found][:20],
            "next": ("For each person show name, role and profile link with the message. The user copies the message, "
                     "opens the profile and sends it himself. Citebase never sends LinkedIn messages or connection "
                     "requests. Save edits with people_message. " + offpage.UNTRUSTED) if sites else
            "No decision makers saved yet. Call people_plan."}
