"""Website-first setup backed by the signed-in project's elected private revisions."""
import asyncio
import contextlib
import json
import re
from urllib.parse import unquote, urlsplit

import history
import business_vocab
import insights
import saved_records
import storage
import tools
import turns
import site_words as sw
import wording
import work_actions as work


def candidate(field, value, source, reason, **extra):
    row = {field: value, "source": source, "reason": reason, "selected": True, **extra}
    if field == "name":
        row.setdefault("domain", value if re.fullmatch(r"[a-z0-9.-]+\.[a-z]{2,}", value, re.I) else "")
    return row


def initial(meta, panel):
    brand = meta.get("brand", {})
    site = brand.get("site") or brand.get("domain") or ""
    return {"website": site, "brand": brand.get("name") or site, "revision": 0,
            "stage": "competitors" if site else "website",
            "competitors": [candidate("name", x, "project", "Saved project competitor.")
                            for x in brand.get("competitors", [])],
            "terms": unique([candidate("term", term, "panel", "Saved tracking question.")
                             for term in map(_searched, panel) if term], "term"), "questions": panel}


def is_search(term):
    """Whether people type these words to find something to buy. 'price', 'features' and 'small teams' only sort questions."""
    words = sw.fold(term).split()
    return bool(is_topic(term) and words) and not (
        " ".join(words) in sw.NOISE or sw.group_of(term) or all(w in business_vocab.GENERIC for w in words)
        or _ONLY_BUYERS.fullmatch(" ".join(words)))


def _searched(question):
    """The search a saved question is about: its topic, or else the thing it asks the best of. '' when it names none."""
    topic = question.get("topic") or ""
    if is_search(topic):
        return topic
    asked = _ASKS_BEST.search(question.get("prompt") or "")
    return asked[1] if asked and is_search(asked[1]) else ""


def tidy_terms(state):
    """An older setup saved one row per question, labels and repeats included. What the person chose or typed stays."""
    kept = {}
    for row in state.get("terms") or []:
        key = row["term"].casefold()
        if (row.get("source") != "panel" or state.get("terms_confirmed") or is_search(row["term"])) and (
                key not in kept or row.get("selected") and not kept[key].get("selected")):
            kept[key] = row
    return {**state, "terms": list(kept.values())}


def site_pages(site):
    try:
        crawl = tools.sa.crawl(tools._clean_url(site), 3, 0.2, 12)
    except (ValueError, SystemExit, OSError):
        return []
    return [{"url": p["url"], "title": p.get("title", "")[:220],
             "keywords": p.get("meta_keywords", "")[:500], "h2": p.get("h2", [])[:8], "description": p.get("meta_description", "")[:480], "h1": p.get("h1", [])[:3]}
            for p in crawl["pages"] if (p.get("title") or p.get("h1"))
            and urlsplit(p.get("final_url") or p["url"]).hostname == urlsplit(crawl["origin"]).hostname]


def unique(rows, field):
    result = {}
    for row in rows:
        result.setdefault(row[field].casefold(), row)
    return list(result.values())[:20]


GENERIC = {"about us", "the organization", "our organization", "our company", "our products", "our services",
           "get started", "learn more", "read more", "contact us", "our work", "our mission", "what we do",
           "our team", "how it works", "latest news", "our story", "key features", "core functions",
           "upcoming events", "success stories", "frequently asked questions", "all products"}
MARKETING = re.compile(r"^(?:welcome|about|home|discover|explore|meet|introducing|unlock|experience|empower|"
                       r"see|schedule|book a|manage|transform|built for|designed for|your|we|our|start|try|get|shop all|find out|"
                       r"learn more|sign up|join|why choose|switch from|alternative to)\b|"
                       r"\b(?:you|your|ours|today|future|reimagined|redefined|revolutionary|world.class|"
                       r"next.generation|all.in.one|effortlessly|seamlessly)\b", re.I)
CATEGORY = {"product", "products", "category", "categories", "services", "solutions", "collections", "shop"}


def site_topics(page, brand):
    signals = []
    segments = [unquote(s) for s in urlsplit(page["url"]).path.strip("/").split("/")]
    if len(segments) > 1 and any(s.casefold() in CATEGORY for s in segments[:-1]):
        signals.append((segments[-1].replace("-", " ").replace("_", " "), "product or service URL"))
    desc = page.get("description", "")
    visible = " ".join([page["title"], *page.get("h1", []), *page.get("h2", []), desc]).casefold()
    for keyword in page.get("keywords", "").split(",")[:12]:
        if keyword.strip() and keyword.strip().casefold() in visible:
            signals.append((keyword.strip(), "metadata and visible page text"))
    # Extract named offerings embedded within an otherwise promotional description.
    for match in re.finditer(r"\b((?:website|technical SEO|security|accessibility|content|energy) audits?|"
                             r"(?:search engine|conversion rate) optimi[sz]ation)\b", desc, re.I):
        signals.append((match[1], "site description"))
    for match in re.finditer(r"\b(?:is (?:an?|the) |speciali[sz](?:e|es|ing) in|offers?|provides?|manufactures?|sells?)\s*"
                             r"(.{4,100}?)(?=[.,;:!]|\s+(?:for|in|with|that|which|designed|built|to help)\b|$)", desc, re.I):
        signals.extend((x.strip(), "site description") for x in re.split(r",| and ", match[1]))
    signals.extend((x, "page heading") for x in page.get("h1", []))
    signals.extend((x, "page title") for x in re.split(r"\s*[|–—]\s*|\s+-\s+", page["title"]))
    for phrase, source in signals:
        phrase = " ".join(phrase.split()).strip(" .")
        low = phrase.casefold()
        nonbrand = low.replace(brand.casefold(), "").strip() if brand else low
        if nonbrand in {"home", "homepage", "functions", "organization", "official site", "official website",
                        "dashboard", "console", "website", "project", "welcome", "introduction", "foundation", "overview"}:
            continue
        if (not 2 <= len(phrase.split()) <= 7 or len(phrase) > 75 or low in GENERIC or MARKETING.search(phrase)
                or re.search(r"[?!:;|]|\bvs\.? |\bversus\b", low)
                or low == brand.casefold() or low.removesuffix(" homepage") == brand.casefold()):
            continue
        yield candidate("term", phrase, "website", f"Named in the {source}.", url=page["url"])


def comparison_names(page, brand):
    # Compare landing pages frequently name a rival only in their path or subheading.
    segments = [unquote(x) for x in urlsplit(page["url"]).path.strip("/").split("/")]
    if len(segments) >= 2 and segments[-2].lower() in {"compare", "vs", "alternatives"}:
        name = segments[-1].replace("-", " ")
        if re.fullmatch(r"[\w ]{2,50}", name) and name.casefold() != brand.casefold():
            yield name
    for text in [page["title"], *page["h1"], *page.get("h2", []), page.get("description", "")]:
        for match in re.finditer(r"\b(?i:alternative to|switch from|migrate from|compare " +
                                 re.escape(brand) + r" (?:to|with))\s+([A-Z][A-Za-z0-9.+-]*"
                                 r"(?: [A-Z][A-Za-z0-9.+-]*){0,2})", text, flags=0):
            name = match.group(1).rstrip(".")
            if name.casefold() != brand.casefold():
                yield name


def preserve_choices(previous, refreshed, field):
    old = {row[field].casefold(): row for row in previous}
    merged = {row[field].casefold(): {**row, "selected": old.get(row[field].casefold(), {}).get("selected", False)}
              for row in refreshed}
    for key, row in old.items():
        merged.setdefault(key, row)
        if row.get("domain_confirmed"):
            merged[key].update(domain=row["domain"], domain_confirmed=True)
    return list(merged.values())


async def suggest(be, project, state, meta, data, store):
    import onboarding_ai
    from work_research import first_party_signal
    brand = meta.get("brand") or {}
    website = brand.get("site") or brand.get("domain") or ""
    prior = []
    for row in state["terms"]:
        if row.get("source") in {"search", "Google Search Console", "Saved project export"}:
            if state.get("terms_confirmed", state["stage"] == "research") and row.get("selected"):
                prior.append(candidate("term", row["term"], "user", "Previously selected for this project."))
        else:
            prior.append(row)
    state = {**state, "website": website, "brand": brand.get("name") or website, "terms": prior}
    pages = await asyncio.to_thread(site_pages, website)
    retained = [r for r in prior if r.get("source") != "website" or state.get("terms_confirmed")]
    rivals = list(state["competitors"])
    signal = await first_party_signal(be, project, website, "gsc") or {}
    queries = sorted(signal.get("rows", []), key=lambda row: row.get("impressions") or 0, reverse=True)
    terms = []
    for row in queries:
        term = row.get("term")
        if isinstance(term, str) and term.strip():
            metrics = {field: row[field] for field in ("impressions", "clicks", "position") if row.get(field) is not None}
            terms.append(candidate("term", term, signal["source"], "Observed in the project's Search Console report.",
                                   provenance=signal.get("provenance"), **metrics))
            if len(terms) == 12:
                break
    terms.extend(retained)
    ranks = await history.latest_signal(be, project, "ranks") or {}
    terms.extend(candidate("term", row["keyword"], "ranks", "Observed in the saved search position report.")
                 for row in ranks.get("rows", []) if row.get("keyword"))
    snapshots = meta.get("snapshots") or {}
    if snapshots:
        label = max(snapshots, key=lambda k: str(snapshots[k]))
        for row in await be.get(storage.key(project, "runs", label)) or []:
            citations = [(url, (urlsplit(url).hostname or "").removeprefix("www."))
                         for url in tools.safe_evidence_urls(row.get("cited_urls"))]
            for name in insights._items(row.get("competitors")):
                normalized = re.sub(r"[^a-z0-9]", "", name)
                proof = next(((url, host) for url, host in citations if name == host or
                              normalized == re.sub(r"[^a-z0-9]", "", host.split(".")[0])), None)
                rivals.append(candidate("name", name, "ai_answers", "Named in a saved AI answer.",
                                        **({"domain": proof[1], "url": proof[0]} if proof else {})))
    research = await store.get(work.prefix(be, project) + ".research") or {}
    own_host = (urlsplit(tools._clean_url(state["website"])).hostname or "").removeprefix("www.")
    for page in research.get("pages", [])[:100]:
        domain = page.get("domain", "").lower().removeprefix("www.")
        if domain and domain != own_host and not domain.endswith("." + own_host):
            rivals.append(candidate("name", domain, "saved_search_results",
                                    f"Search competitor for {page.get('term', '')}; verify it offers a competing product.",
                                    url=page.get("url"), position=page.get("position"), selected=False))
    for page in pages:
        rivals.extend(candidate("name", name, "website", "Named on a comparison or migration page.", url=page["url"])
                      for name in comparison_names(page, state["brand"]))
        for phrase in [*page["h1"], *re.split(r"\s+[|–—-]\s+", page["title"])]:
            phrase = " ".join(phrase.split())
            comparison = re.fullmatch(r"(.{1,80}?)\s+(?:vs\.?|versus)\s+(.{1,80}?)", phrase, re.I)
            if comparison:
                left, right = comparison.groups()
                brand = state["brand"].casefold()
                rival = right if left.casefold() == brand else left if right.casefold() == brand else ""
                if rival:
                    rivals.append(candidate("name", rival, "website", "Compared directly with the brand on its website.",
                                            url=page["url"]))
        terms.extend(site_topics(page, state["brand"]))
    evidence = {**state, "language": meta.get("settings", {}).get("language", "en"),
                "pages": pages, "terms": unique(terms, "term"), "competitors": unique(rivals, "name")}
    review = await onboarding_ai.review(project, evidence, data)
    reviewed = review.get("terms", evidence["terms"])
    if any(row.get("ai_checked") for row in reviewed):
        reviewed = [{**row, "selected": bool(row.get("recommended") or row.get("source") == "panel")}
                    for row in reviewed]
    competitors = review.get("competitors", evidence["competitors"])
    if state.get("competitors_confirmed", state["stage"] in ("terms", "research")):
        competitors = preserve_choices(state["competitors"], competitors, "name")
    if state.get("terms_confirmed", state["stage"] == "research"):
        reviewed = preserve_choices(state["terms"], reviewed, "term")
    questions = state["questions"] or review.get("questions") or [
        tracking_question(row["term"]) for row in reviewed if row.get("selected")]
    context = profile(pages, meta, website)
    ideas = question_ideas([r["term"] for r in reviewed if r.get("selected")],
                           [r["name"] for r in competitors if r.get("selected")], context)
    tracked = {q.get("prompt", "").casefold() for q in questions}
    written = wording.name_on_page([text for p in pages for text in (p["title"], *p.get("h1", []), p.get("description", ""))],
                                   website)
    return {**state, "terms": reviewed, "profile": context,
            "brand_name_idea": written if written != (meta.get("brand") or {}).get("name") else "",
            "question_ideas": [q for q in ideas if q["prompt"].casefold() not in tracked],
            "competitors": competitors,
            "competitor_help": ("" if competitors else "No direct competitor was identified. Add a known rival or "
                                "ask your assistant for evidence from a public comparison. You can also preview "
                                "a Google results search to discover sites appearing for your terms."),
            "questions": questions,
            "pages_checked": len(pages)}


AUDIENCE_NOUNS = (r"businesses|companies|teams|startups|agencies|founders|freelancers|marketers|developers|engineers|"
                  r"retailers|restaurants|clinics|practices|schools|students|families|parents|homeowners|landlords|"
                  r"brands|creators|sellers|shops|stores|enterprises|nonprofits|organi[sz]ations|professionals|"
                  r"accountants|lawyers|recruiters|employers|employees|contractors|manufacturers|hotels|gyms")
AUDIENCE = re.compile(r"\bfor ((?:[a-z][\w&-]* ){0,3}(?:" + AUDIENCE_NOUNS + r"))\b", re.I)
_ONLY_BUYERS = re.compile(r"(?:(?:small|smaller|medium|mid|sized?|large|larger|big|growing|remote|busy|new|local|independent|solo|"
                          r"enterprise) )*(?:" + AUDIENCE_NOUNS + r")")
# 'What are the best booking tools for salons?' is about booking tools. 'The best way to ...' names nothing to buy.
_ASKS_BEST = re.compile(r"\bbest (?!ways?\b|alternatives?\b|time\b|place\b)([^?]+?)(?: (?:for|in|near|to|with|that|if|when|under) [^?]*)?\?", re.I)
COUNTRY_TLDS = {"uk": "United Kingdom", "us": "United States", "ca": "Canada", "au": "Australia", "de": "Germany",
                "fr": "France", "es": "Spain", "it": "Italy", "nl": "Netherlands", "ie": "Ireland", "in": "India",
                "nz": "New Zealand", "ae": "United Arab Emirates", "sg": "Singapore", "pk": "Pakistan", "br": "Brazil"}
COUNTRY_NAMES = re.compile(r"\b(?:in|across|throughout) (the (?:UK|US|USA|United States|United Kingdom)|Canada|Australia|"
                           r"Germany|France|Spain|Italy|Ireland|India|Europe|New Zealand|the UAE|Singapore|Pakistan|Brazil)\b")


def profile(pages, meta, website):
    """Product context read from the site's own pages. Every entry names the page it came from."""
    settings = meta.get("settings") or {}
    home = next((p for p in pages if urlsplit(p["url"]).path in ("", "/")), pages[0] if pages else None)
    summary = (home or {}).get("description") or ((home or {}).get("h1") or [""])[0]
    audiences, markets = {}, {}
    for page in pages:
        text = " ".join([page["title"], *page.get("h1", []), *page.get("h2", []), page.get("description", "")])
        for match in AUDIENCE.finditer(text):
            name = " ".join(match[1].split()).lower()
            if not MARKETING.search(name) and len(audiences) < 8:
                audiences.setdefault(name, {"name": name, "source": "website", "url": page["url"],
                                            "reason": "Named as a customer group on this page."})
        for match in COUNTRY_NAMES.finditer(text):
            name = match[1].removeprefix("the ")
            markets.setdefault(name.casefold(), {"name": name, "source": "website", "url": page["url"],
                                                 "reason": "Named as a place the business serves."})
    if settings.get("country"):
        markets.setdefault(str(settings["country"]).casefold(), {"name": settings["country"], "source": "project",
                                                                "reason": "Saved project country."})
    suffix = (urlsplit(tools._clean_url(website)).hostname or "").rsplit(".", 1)[-1] if website else ""
    if suffix in COUNTRY_TLDS:
        markets.setdefault(COUNTRY_TLDS[suffix].casefold(), {"name": COUNTRY_TLDS[suffix], "source": "domain",
                                                             "reason": f"The website uses the .{suffix} country domain."})
    return {"summary": " ".join(summary.split())[:300], "summary_url": (home or {}).get("url"),
            "audiences": list(audiences.values()), "markets": list(markets.values())[:6],
            "language": settings.get("language", "en")}


_NOT_ACTIVITY = re.compile(r"(?:clothing|bedding|flooring|lighting|ring|earring|wedding|building|painting|hosting)\Z", re.I)


def topic_parts(text):
    """How a search term reads in a question. Drops a stray "best" (the question adds its own), then sorts the
    term: place ("coffee shop in Leeds" already says where), activity ("invoicing": a job to get done) or thing
    (a product, singular or plural). Same rule as the sign-up steps in site/app/setup-wizard.js."""
    t = " ".join(str(text or "").split())
    t = re.sub(r"\s+best(?=\s|\Z)", "", re.sub(r"^(?:the\s+)?best\s+", "", t, flags=re.I), flags=re.I).strip() or t
    last = t.split(" ")[-1] if t else ""
    place = bool(re.search(r"\b(?:in|near|around|nearby)\s+\S", t, re.I))
    activity = (not place and last.lower().endswith("ing") and len(last) > 4 and len(t.split(" ")) <= 3
                and not _NOT_ACTIVITY.match(last))
    plural = (not place and not activity and last.lower().endswith("s")
              and not re.search(r"(?:ss|us|is|ics)\Z", last, re.I))
    return {"topic": t, "kind": "place" if place else "activity" if activity else "thing", "plural": plural}


_SENTENCE = re.compile(r"^(?:what|which|who|whom|whose|how|why|when|where|is|are|can|could|do|does|did|should|would|will|we|our|you|"
                       r"your|i)\b", re.I)
MAX_TOPIC_WORDS = 7


def is_topic(term):
    """A search such as "shared inbox software". A saved question or a line from the site cannot go inside a question."""
    text = " ".join(str(term or "").split())
    return bool(text) and not text.endswith(("?", ".", "!")) and len(text.split()) <= MAX_TOPIC_WORDS and not _SENTENCE.match(text)


def question_ideas(terms, competitors, context):
    """Buyer questions built from the product context. None of them names the brand, so they measure discovery."""
    audiences = [a["name"] for a in context.get("audiences", [])][:2]
    market = next((m["name"] for m in context.get("markets", [])), "")
    article = "the " if re.match(r"(?:United|Netherlands|Philippines|UAE|UK|US\b)", market) else ""
    market_where = f" in {article}{market}" if market else ""
    ideas = []
    terms = [term for term in terms if is_topic(term)]

    def add(prompt, kind, topic, reason):
        ideas.append({"prompt": prompt, "type": kind, "topic": topic, "reason": reason,
                      "prompt_id": "setup-" + work.tag(prompt)[:16]})
    for term in terms[:4]:
        p = topic_parts(term)
        t = p["topic"]
        where = "" if p["kind"] == "place" else market_where
        if p["kind"] == "activity":
            best = f"What is the best way to handle {t}{where}?"
        else:
            best = f"What {'are' if p['plural'] else 'is'} the best {t}{where}?"
        add(best, "consideration", term, "A buyer comparing options for this search term.")
        for audience in audiences:
            recommend = (f"What would you recommend for {t} for {audience}?" if p["kind"] == "activity"
                         else f"Which {t} would you recommend for {audience}?")
            add(recommend, "consideration", term, f"A buyer from the {audience} group named on your site.")
    for term in terms[:2]:
        t = topic_parts(term)
        how = (f"How do I choose the right tool or service for {t['topic']}?" if t["kind"] == "activity"
               else f"How do I choose a good {t['topic']}?" if t["kind"] == "place"
               else f"How do I choose the right {t['topic']}?")
        add(how, "awareness", term, "An early-stage buyer learning what matters.")
    for rival in competitors[:3]:
        add(f"What are the best alternatives to {rival}?", "consideration", rival,
            f"A buyer looking beyond {rival}, a competitor you selected.")
    return unique(ideas, "prompt")[:15]


MAX_QUESTIONS = 50


def question_wording(prompt):
    if not isinstance(prompt, str) or not 8 <= len(prompt.strip()) <= 300:
        raise ValueError("Write each question in 8 to 300 characters, with type awareness, consideration, brand or control.")
    return " ".join(prompt.split())


def reworded(questions, edit, remove):
    """The same list with new wording where asked. A reworded question keeps its place, type and topic and gets
    a new ID: reports compare only the questions two checks share, so the new wording starts fresh."""
    if not isinstance(edit, list) or len(edit) > 20:
        raise ValueError("Send up to 20 questions to reword, each with its question ID and the new wording.")
    known, wording = {q["prompt_id"] for q in questions}, {}
    for row in edit:
        ref = row.get("prompt_id") if isinstance(row, dict) and set(row) == {"prompt_id", "prompt"} else None
        if not isinstance(ref, str) or ref not in known or ref in remove or ref in wording:
            raise ValueError("Reword each question once, by its exact question ID in this project, with the new wording.")
        wording[ref] = question_wording(row["prompt"])
    out = []
    for q in questions:
        new = wording.get(q["prompt_id"])
        if new is None or new == q["prompt"]:
            out.append(q)
            continue
        # A topic that was only a copy of the old wording follows the new wording; a real topic stays.
        topic = new[:160] if q.get("topic") in (None, "", q["prompt"], q["prompt"][:160]) else q["topic"]
        out.append({**q, "prompt": new, "topic": topic, "prompt_id": "q-" + work.tag(new)[:16]})
    texts = [q["prompt"].casefold() for q in out if q["prompt_id"] not in remove]
    if wording and len(set(texts)) != len(texts):
        raise ValueError("That wording is already a tracked question. Change the wording or remove the other question.")
    return out


MAX_RETIRED = 400
QUESTION_FIELDS = ("revision", "add", "remove", "edit")
# Every field some step of the setup takes. choose() then refuses the ones that do not belong to the step that is sent.
SAVE_FIELDS = ("revision", "step", "competitors", "terms", "use_recommended", "remove", "competitor_domains", "rename", "manage")


def edit_questions(questions, data):
    """Add, remove or reword tracked questions. Reports compare only the questions both rounds share, so this stays fair."""
    work.valid_keys(data, QUESTION_FIELDS)
    add, remove, edit = data.get("add", []), data.get("remove", []), data.get("edit", [])
    if (not isinstance(add, list) or not isinstance(remove, list) or not (add or remove or edit)
            or len(add) > 20 or len(remove) > MAX_QUESTIONS):
        raise ValueError("Send up to 20 questions to add and the question IDs to remove.")
    known = {q["prompt_id"] for q in questions}
    if any(not isinstance(x, str) or x not in known for x in remove):
        raise ValueError("Remove questions by the exact question IDs in this project.")
    kept = [q for q in reworded(questions, edit, set(remove)) if q["prompt_id"] not in set(remove)]
    texts = {q["prompt"].casefold() for q in kept}
    for item in add:
        row = {"prompt": item} if isinstance(item, str) else item
        if not isinstance(row, dict):
            raise ValueError("Each added question needs its wording.")
        kind = row.get("type", "consideration")
        if kind not in ("awareness", "consideration", "brand", "control"):
            raise ValueError("Write each question in 8 to 300 characters, with type awareness, consideration, brand or control.")
        prompt = question_wording(row.get("prompt"))
        if prompt.casefold() in texts:
            continue
        texts.add(prompt.casefold())
        topic = row.get("topic") if isinstance(row.get("topic"), str) else prompt
        kept.append({"prompt": prompt, "type": kind, "topic": topic[:160], "prompt_id": "q-" + work.tag(prompt)[:16]})
    if not kept:
        raise ValueError("Keep at least one tracked question.")
    if len(kept) > MAX_QUESTIONS:
        raise ValueError(f"Track up to {MAX_QUESTIONS} questions.")
    return kept


def tracking_question(term, wording=None):
    return {"topic": term, "prompt_id": "setup-" + work.tag(term)[:16], "type": "consideration",
            "prompt": wording or (term if term.endswith("?") else f"What should I look for when comparing {term}?")}


def apply_domains(rows, domains, site):
    if not isinstance(domains, dict) or len(domains) > 20:
        raise ValueError("Supply up to 20 confirmed competitor names and public domains.")
    listed = {row["name"] for row in rows}
    if any(key not in listed for key in domains):
        raise ValueError("Supply domains only for competitors on the list, by their exact names.")
    own = (urlsplit(tools._clean_url(site)).hostname or "").lower().removeprefix("www.")
    normalized = {}
    for name, value in domains.items():
        if value == "":  # an empty value clears a wrong website, and a later suggestion does not bring it back
            normalized[name] = ""
            continue
        domain = value.lower().removeprefix("www.") if isinstance(value, str) else ""
        if (len(domain) > 253 or not re.fullmatch(r"(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}", domain)
                or domain.endswith((".invalid", ".localhost", ".local", ".internal", ".example", ".test", ".onion",
                                    ".home.arpa", ".arpa", ".lan", ".home", ".corp"))
                or domain in {"example.com", "example.net", "example.org"}
                or domain == own or domain.endswith("." + own) or own.endswith("." + domain)):
            raise ValueError("Enter the competitor's public domain without a protocol, path, port or credentials.")
        normalized[name] = domain
    return [{**row, "domain": normalized[row["name"]], "domain_confirmed": True} if row["name"] in normalized
            else row for row in rows]


def rename_rows(rows, rename):
    """The same competitors under new names. A renamed competitor keeps its website, source and tracking choice."""
    if not isinstance(rename, dict) or not rename or len(rename) > 20:
        raise ValueError("Rename up to 20 competitors, each by its exact name with the new name.")
    known, fresh = {row["name"].casefold() for row in rows}, {}
    for old, new in rename.items():
        name = " ".join(new.split()) if isinstance(new, str) else ""
        if old.casefold() not in known or not name or len(name) > 160:
            raise ValueError("Rename up to 20 competitors, each by its exact name with the new name.")
        fresh[old.casefold()] = name
    out = [{**row, "name": fresh.get(row["name"].casefold(), row["name"])} for row in rows]
    if len({row["name"].casefold() for row in out}) != len(out):
        raise ValueError("That competitor name is already on the list. Choose another name.")
    return out


def drop_rows(rows, field, remove):
    """The list without the named entries. Saved results that mention them are not touched."""
    if (not isinstance(remove, list) or not remove or len(remove) > 20
            or any(not isinstance(x, str) for x in remove)):
        raise ValueError("Remove up to 20 entries by their exact names in this project.")
    gone = {x.strip().casefold() for x in remove}
    if not gone <= {row[field].casefold() for row in rows}:
        raise ValueError("Remove up to 20 entries by their exact names in this project.")
    return [row for row in rows if row[field].casefold() not in gone]


def choose(state, data, panel):
    step = data.get("step")
    # manage: the person edits the search terms from the dashboard, outside the guided setup. It works at any
    # setup step, leaves the guided step where it is and never touches the tracked questions.
    manage = data.get("manage")
    if manage is not None and (manage is not True or step != "terms"):
        raise ValueError("Reload the project and finish the current setup step.")
    allowed = {"competitors": ("competitors", "terms") if manage else ("competitors",),
               "terms": ("terms", "competitors"), "research": ("terms", "competitors")}
    if step not in allowed.get(state["stage"], ()):
        raise ValueError("Reload the project and finish the current setup step.")
    fields = {"revision", "step", step, "use_recommended", "remove"}
    if step == "competitors":
        fields.update(("competitor_domains", "rename"))
    else:
        fields.add("manage")
    work.valid_keys(data, fields)
    field = "name" if step == "competitors" else "term"
    rows = state[step]
    if "rename" in data:
        rows = rename_rows(rows, data["rename"])
    if step in data:
        choices = data[step]
        if (data.get("use_recommended") or not isinstance(choices, list) or len(choices) > 20
                or any(not isinstance(x, str) or not x.strip() or len(x) > 160 for x in choices)):
            raise ValueError("Choose up to 20 names or terms, or use the recommended selection.")
        existing = {r[field].casefold(): r for r in rows}
        for value in choices:
            name = value.strip()
            existing.setdefault(name.casefold(), candidate(field, name, "user", "Added during project setup."))
        picked = {x.strip().casefold() for x in choices}
        rows = [{**row, "selected": k in picked} for k, row in existing.items()]
    elif data.get("use_recommended", True) is not True:
        raise ValueError("Select entries or use the recommended selection.")
    elif step == "terms" and data.get("use_recommended") and any(r.get("ai_checked") for r in rows):
        rows = [{**r, "selected": bool(r.get("recommended") or r.get("source") == "panel")} for r in rows]
    if "remove" in data:
        rows = drop_rows(rows, field, data["remove"])
    if "competitor_domains" in data:
        rows = apply_domains(rows, data["competitor_domains"], state["website"])
    selected = [r[field] for r in rows if r.get("selected")]
    stage = state["stage"] if manage else "research" if step == "terms" or state["stage"] == "research" else "terms"
    result = {**state, step: rows, f"{step}_confirmed": True, "stage": stage}
    if step == "terms":
        if not selected:
            raise ValueError("Choose at least one term for research.")
        if manage:
            return result
        proposals = {q.get("topic", q.get("term")): q.get("prompt", q.get("question"))
                     for q in state.get("questions", []) if isinstance(q, dict)}
        questions = panel or (state["questions"] if state.get("questions_edited") and state.get("questions") else
                              [tracking_question(t, proposals.get(t)) for t in selected])
        result["questions"] = questions
        result["tracking_note"] = ("Search research uses the selected terms. AI tracking keeps the existing comparison questions." if panel
                                   else "The selected terms now form the project's AI tracking questions.")
    return result


def outside_choices(state, meta):
    """A competitor list saved outside setup (with the project's brand) after the last setup save is the current
    one. Setup then shows it: those names are tracked, the others are paused, and nothing is lost."""
    if not state.get("competitors_revision") or meta.get("_competitors_revision", 0) < state["competitors_revision"]:
        return state
    names = [x for x in (meta.get("brand") or {}).get("competitors", []) if isinstance(x, str) and x.strip()]
    picked = {x.strip().casefold() for x in names}
    if picked == {r["name"].casefold() for r in state["competitors"] if r.get("selected")}:
        return state
    rows = {r["name"].casefold(): r for r in state["competitors"]}
    for name in names:
        rows.setdefault(name.strip().casefold(), candidate("name", name.strip(), "project", "Saved project competitor."))
    return {**state, "competitors": [{**row, "selected": key in picked} for key, row in rows.items()]}


async def project_choices(be, project, state):
    """Reapply elected choices after an interrupted write or lost response."""
    if state.get("competitors_revision"):
        names = [r["name"] for r in state["competitors"] if r.get("selected")]
        key = storage.key(project, "setup", "competitors", f"{state['competitors_revision']:012d}")
        await be.set(key, names)
    if state["stage"] == "research":
        baseline = await history.first_panel(be, project, state["questions"])
        return {**state, "questions": baseline}
    return state


async def publish_questions(be, project, panel, state):
    """After the edit is recorded, update the live list. Saved rounds keep their answers and
    comparisons use only the questions both rounds share. A retry reapplies the recorded list.
    A project with no saved list yet gets its first one here, so an AI check can run as soon as the
    person has picked questions, whichever setup step they did first."""
    questions = state["questions"]
    if not questions:
        return state
    if not panel:
        panel = await history.first_panel(be, project, questions)
    if panel != questions:
        await retire(be, project, panel, questions)
        await be.set(storage.key(project, "panel"), questions)
    return state


async def retire(be, project, panel, questions):
    """Remembers questions that are no longer asked, so an older check keeps the number it had with them."""
    meta = await history._require_project(project)
    asked = {q["prompt_id"] for q in questions}
    gone = {q["prompt_id"]: q for q in [*saved_records.panel(meta.get("retired"))[0], *panel] if q["prompt_id"] not in asked}
    retired = list(gone.values())[-MAX_RETIRED:]
    if retired != (meta.get("retired") or []):
        await be.set(storage.key(project, "meta"), {**meta, "retired": retired})


async def execute(project, operation, data):
    """The setup state. `questions_saved` says whether its questions are the project's saved list, the one an AI check
    asks, or still a draft from the website that nobody has kept yet."""
    state = await _execute(project, operation, data)
    be = await storage.get_backend()
    return {**state, "questions_saved": bool(await be.get(storage.key(project, "panel")))}


async def _execute(project, operation, data):
    reading = operation == "onboarding_get"
    if reading:
        work.valid_keys(data, ())
    elif operation == "onboarding_suggest":
        work.valid_keys(data, ("revision", "terms", "competitors"))
    elif operation in ("onboarding_save", "questions_update"):
        work.valid_keys(data, SAVE_FIELDS if operation == "onboarding_save" else QUESTION_FIELDS)
    else:
        raise ValueError("Unknown setup operation.")
    be = await storage.get_backend()
    suggesting = operation == "onboarding_suggest"  # reads the website first, and no other process has to wait for that
    async with history.lock_for(project) if suggesting else history.alone(be, project):
        meta = await history._require_project(project)
        # An odd record must not close the setup page. A change stops at a list in which nothing can be read.
        panel = (saved_records.panel(await be.get(storage.key(project, "panel")))[0] if reading
                 else await history.saved_panel(be, project))
        private = await be.existing_private_store() if reading else await be.private_store()
        state = initial(meta, panel)
        if private is None:
            return state
        key = work.prefix(be, project) + ".onboarding"
        mutation = work.tag(json.dumps([operation, data], sort_keys=True))
        store = await work.RevisionStore.open(be, private, mutation)
        saved = await store.get(key)
        if saved:
            state = tidy_terms(outside_choices(work.visible(saved), meta))
        if panel:
            state["questions"] = panel
        if reading:
            return state
        revision = data.get("revision", state["revision"] if operation == "onboarding_suggest" else None)
        if type(revision) is not int:
            raise ValueError("Supply the project setup revision.")
        if saved and saved.get("_mutation") == mutation and revision <= state["revision"]:
            if operation == "questions_update":
                return await publish_questions(be, project, panel, {**state, "questions": saved["questions"]})
            if state.get("competitors_revision") or operation == "onboarding_save":
                return await project_choices(be, project, state)
            return state
        work.validate_revision({"expected_revision": revision}, state["revision"])
        if operation == "onboarding_suggest":
            if not state["website"]:
                raise ValueError("Save a website before refreshing project suggestions.")
            updated = await suggest(be, project, state, meta, data, store)
        elif operation == "questions_update":
            questions = edit_questions(panel or state.get("questions") or [], data)
            updated = {**state, "questions": questions, "questions_edited": True,
                       "question_ideas": [q for q in state.get("question_ideas", [])
                                          if q["prompt"].casefold() not in {x["prompt"].casefold() for x in questions}]}
        else:
            updated = choose(state, data, panel)
            if data["step"] == "competitors":
                updated["competitors_revision"] = revision + 1
        async with turns.turn(be, project) if suggesting else contextlib.nullcontext():
            if suggesting:
                await history._require_project(project)
            result = work.visible(await store.set(key, {**updated, "revision": revision + 1}))
            if operation == "questions_update":
                return await publish_questions(be, project, panel, result)
            if result.get("competitors_revision") or operation == "onboarding_save":
                return await project_choices(be, project, result)
            return result
