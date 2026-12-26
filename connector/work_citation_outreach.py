"""Evidence-bound editorial contacts and single-use mail handoffs."""
import asyncio
import datetime as dt
import json
import re
import uuid
from html.parser import HTMLParser
from urllib.parse import urljoin, urlsplit
from urllib.robotparser import RobotFileParser

import fact_checks
import history
import send_log
import storage
import tools
import work_actions
import work_offpage as offpage
import work_outreach as outreach


TEXT_LIMIT = 200_000
BYLINE_CLASS = re.compile(r"(?:^|[\s_-])(?:author|byline)(?:[\s_-]|$|name)", re.I)
NAME_SHAPE = re.compile(r"[^\W\d_][\w.'-]*(?:\s+[^\W\d_][\w.'-]*){1,3}")


def ld_authors(raw):
    """Author names from schema.org JSON-LD (Article, NewsArticle, BlogPosting)."""
    try:
        data = json.loads(raw)
    except ValueError:
        return []
    found, stack = [], [data]
    while stack and len(found) < 6:
        item = stack.pop()
        if isinstance(item, list):
            stack.extend(item[:20])
        elif isinstance(item, dict):
            author = item.get("author")
            for person in author if isinstance(author, list) else [author]:
                name = person.get("name") if isinstance(person, dict) else person
                if isinstance(name, str) and NAME_SHAPE.fullmatch(name.strip()):
                    found.append(name.strip()[:160])
            stack.extend(v for k, v in item.items() if k in ("@graph", "mainEntity") and isinstance(v, (list, dict)))
    return found


class Article(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.links = []
        self.names = []
        self.anchor = None
        self.hidden = False
        self.json_ld = None
        self.byline = None
        self.text = []
        self.size = 0

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == "script" and (a.get("type") or "").lower() == "application/ld+json":
            self.json_ld = []
        if tag in ("script", "style", "template"):
            self.hidden = True
        if self.hidden:
            return
        if tag == "meta" and (a.get("name") or "").lower() == "author" and a.get("content"):
            self.names.append(a["content"][:160])
        if tag == "a":
            self.anchor = (a.get("href") or "", (a.get("rel") or "").lower().split(), [])
        if self.byline is None and tag in ("span", "div", "p", "a", "address") and BYLINE_CLASS.search(a.get("class") or ""):
            self.byline = (tag, [])

    def handle_data(self, data):
        if self.json_ld is not None:
            self.json_ld.append(data)
        if self.hidden:
            return
        if self.size < TEXT_LIMIT:
            self.text.append(data)
            self.size += len(data)
        if self.byline:
            self.byline[1].append(data)
        if self.anchor:
            self.anchor[2].append(data)
        elif len(data) <= 320 and "@" in data:
            # Only short publisher contact lines with an explicit email label are evidence.
            if re.search(r"\b(?:e-?mail|contact|editorial|newsroom)\b", data, re.I):
                addresses = re.findall(r"[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}", data)
                if len(addresses) == 1:
                    self.links.append(("mailto:" + addresses[0], [], data.strip()))

    def handle_endtag(self, tag):
        if tag == "script" and self.json_ld is not None:
            self.names.extend(ld_authors("".join(self.json_ld)[:100_000]))
            self.json_ld = None
        if tag in ("script", "style", "template"):
            self.hidden = False
        if tag == "a" and self.anchor:
            href, rel, chunks = self.anchor
            self.links.append((href, rel, " ".join("".join(chunks).split())[:160]))
            self.anchor = None
        if self.byline and tag == self.byline[0]:
            name = re.sub(r"^\s*(?:by|written by|author:?)\s+", "", " ".join("".join(self.byline[1]).split()), flags=re.I)
            if NAME_SHAPE.fullmatch(name):
                self.names.append(name[:160])
            self.byline = None

    def page_text(self):
        return " ".join(" ".join(self.text).split())


def verify_citation(project, term, url, imported=()):
    if url and any(r.get("term") == term and r.get("url") == url for r in imported):
        return
    ids = {q['prompt_id'] for q in project['panel'] if term in (q['prompt_id'], q['prompt'])}
    if not url or not any(r.get('prompt_id') in ids and url in fact_checks.safe_evidence_urls(r.get('cited_urls'), 60)
                          for r in project['runs']):
        raise ValueError("Select a saved question and its exact cited article.")


CONTACT_WORDS = re.compile(r"\b(?:contact|write for us|contribute|submit (?:a )?(?:tip|story|guest)|pitch us|get in touch|tips)\b", re.I)
SOCIAL = {"x": re.compile(r"^https?://(?:www\.)?(?:x|twitter)\.com/([A-Za-z0-9_]{1,15})/?$"),
          "linkedin": re.compile(r"^https?://(?:[a-z]{2,3}\.)?linkedin\.com/in/[A-Za-z0-9_%-]{2,100}/?$")}
SOCIAL_SKIP = {"share", "intent", "home", "login", "search", "hashtag", "i"}


def site_of(url):
    return (urlsplit(url).hostname or '').lower().removeprefix('www.')


def same_site_fetch(address):
    """Fetch a page, following up to 3 redirects that stay on the same site (for example example.com to
    www.example.com or http to https). Each hop goes through the safe fetcher; a redirect elsewhere stops."""
    reply = tools.sa.fetch(address)
    for _ in range(3):
        if reply.get('status') not in (301, 302, 303, 307, 308):
            break
        try:
            target = urljoin(address, reply['headers'].get('location', ''))
        except ValueError:
            break
        if site_of(target) != site_of(address) or urlsplit(target).scheme not in ('http', 'https'):
            break  # never follow a redirect to another site
        address, reply = target, tools.sa.fetch(target)
    return reply


def page_reader(url):
    """Return a robots-aware page reader for one publisher, or raise when permissions are unknown."""
    sa = tools.sa
    robots = same_site_fetch(urljoin(url, '/robots.txt'))
    policy = RobotFileParser()
    if robots['status'] == 200 and not robots.get('truncated'):
        policy.parse(sa.decode(robots['body'], robots['headers']).splitlines())
    elif robots['status'] in (404, 410):
        policy.parse([])
    else:
        raise ValueError("The publisher's crawl permissions could not be verified.")

    def page(address):
        if not policy.can_fetch(sa.UA, address):
            return None
        reply = same_site_fetch(address)
        if reply['status'] != 200 or 'html' not in reply['headers'].get('content-type', 'text/html').lower():
            return None
        parser = Article()
        parser.feed(sa.decode(reply['body'], reply['headers']))
        return parser
    return page


def other_routes(url, parsed):
    """Contact-form pages on the publisher's own site, and public X / LinkedIn profiles linked from the page."""
    host = (urlsplit(url).hostname or '').lower().removeprefix('www.')
    forms, social = [], {"x": [], "linkedin": []}
    for href, _, label in parsed.links:
        target = urljoin(url, href)
        target_host = (urlsplit(target).hostname or '').lower().removeprefix('www.')
        if target_host == host and (CONTACT_WORDS.search(label) or CONTACT_WORDS.search(urlsplit(target).path.replace('-', ' '))):
            try:
                clean = fact_checks.clean_source(target)
            except ValueError:
                continue
            if clean and clean not in forms:
                forms.append(clean)
        for kind, shape in SOCIAL.items():
            match = shape.match(target.split('?', 1)[0])
            if match and target not in social[kind] and (kind != "x" or match.group(1).lower() not in SOCIAL_SKIP):
                social[kind].append(target.split('?', 1)[0])
    return {'contact_forms': forms[:5], 'social': {k: v[:5] for k, v in social.items()}}


def link_status(url, is_ours, brand_names):
    """Re-read a target page: does it now link to the brand, or only name it?"""
    page = page_reader(url)(url)
    if not page:
        return {'readable': False, 'link': None, 'rel': [], 'mention': False}
    for href, rel, _ in page.links:
        if is_ours(urljoin(url, href)):
            return {'readable': True, 'link': urljoin(url, href)[:1500], 'rel': rel[:5], 'mention': True}
    text = page.page_text().casefold()
    mention = any(len(n) >= 3 and re.search(r'(?<!\w)' + re.escape(n.casefold()) + r'(?!\w)', text)
                  for n in brand_names if isinstance(n, str))
    return {'readable': True, 'link': None, 'rel': [], 'mention': bool(mention)}


def on_site(domain, host):
    return bool(domain) and (host == domain or host.endswith("." + domain) or domain.endswith("." + host))


def play_contact(plays, url, address):
    """A contact a link-play job found for this page's site (published on the site, or a confirmed work email)."""
    host = (urlsplit(url).hostname or '').lower().removeprefix('www.')
    for c in plays.get('contacts', []):
        if isinstance(address, str) and c['email'] == address.strip().lower() and on_site(c['domain'], host):
            label = c.get('name') or ('Published on ' + c['domain'] if c['kind'] == 'site' else c['domain'])
            return {'email': c['email'], 'sourceUrl': c['sourceUrl'], 'kind': c['kind'], 'name': label}
    return None


def inspect_article(url):
    origin = urlsplit(url).netloc
    page = page_reader(url)
    article = page(url)
    if not article:
        raise ValueError("The cited article could not be inspected.")
    authors = list(article.names)
    profiles = {}
    for href, rel, name in article.links:
        if 'author' in rel and name:
            authors.append(name)
            target = urljoin(url, href)
            try:
                if href and target != url and urlsplit(target).netloc == origin and fact_checks.clean_source(target):
                    profiles.setdefault(target, set()).add(name)
            except ValueError:
                continue
    authors = list(dict.fromkeys(authors))[:12]
    contacts = {}
    def collect(parsed, source, names):
        for href, _, label in parsed.links:
            if not href.lower().startswith('mailto:'):
                continue
            try:
                email = outreach.email(href[7:])
            except ValueError:
                continue
            role = email.split('@')[0] in {'editor', 'editors', 'editorial', 'newsroom', 'tips', 'press'}
            if role:
                publisher = (urlsplit(url).hostname or '').lower().removeprefix('www.')
                email_domain = email.rsplit('@', 1)[1].lower()
                if email_domain != publisher and not email_domain.endswith('.' + publisher):
                    continue
            matched = [n for n in names if n.casefold() in label.casefold()]
            if not role and len(matched) != 1:
                continue
            contacts[email] = {'email': email, 'sourceUrl': source, 'kind': 'editorial' if role else 'author',
                               'name': 'Editorial inbox' if role else matched[0]}
    collect(article, url, authors)
    for target, names in list(profiles.items())[:2]:
        parsed = page(target)
        if parsed:
            collect(parsed, target, names)
    return {'authors': authors, 'contacts': list(contacts.values())[:20], **other_routes(url, article)}


PROVIDERS = ("gmail", "outlook")
PROVIDER_NAMES = {"gmail": "Gmail", "outlook": "Outlook"}
JUST_SENT = 120  # seconds in which an email that was handed over can still be on its way
MESSAGE_ID = re.compile(r"[A-Za-z0-9_-]{1,160}")


async def provider_receipt(backend, project, pid, version, claim):
    """The Google and Microsoft endpoints write this record in the caller's selected Restricted project store,
    only after Gmail or Outlook accepts the message."""
    for provider in PROVIDERS:
        receipt = await backend.get(storage.key(project, provider + '-receipt', claim))
        expected = {'provider': provider, 'prospectId': pid, 'claimId': claim, 'version': version,
                    'status': 'provider_accepted'}
        if (isinstance(receipt, dict) and all(receipt.get(k) == v for k, v in expected.items())
                and isinstance(receipt.get('messageId'), str) and MESSAGE_ID.fullmatch(receipt['messageId'])):
            return receipt
    return None


async def provider_refusal(backend, project, pid, version, claim):
    """The same endpoints write this one when the mail service said no, so the email certainly did not go out."""
    for provider in PROVIDERS:
        refusal = await backend.get(storage.key(project, provider + '-refusal', claim))
        expected = {'provider': provider, 'prospectId': pid, 'claimId': claim, 'version': version, 'status': 'refused'}
        if isinstance(refusal, dict) and all(refusal.get(k) == v for k, v in expected.items()):
            return refusal
    return None


async def put_back(store, base, slot, current, by, *, uncount):
    """This version did not go out: it can be sent again. `uncount` when that is certain, so it does not use up the day."""
    if uncount:
        await send_log.take_back(store, base, current['claimId'], current.get('sentAt') or outreach.today_utc().isoformat())
    await store.write(slot, {'expected_revision': current['revision']}, current,
                      {**work_actions.visible(current), 'status': 'released', 'releasedBy': by})


def age(current):
    """Seconds since the handoff, or None for one from before the time was kept."""
    try:
        return (dt.datetime.now(dt.timezone.utc) - dt.datetime.fromisoformat(current['claimedAt'])).total_seconds()
    except (KeyError, TypeError, ValueError):
        return None


def on_its_way(current):
    """Handed over so short ago that the mail service can still be sending it."""
    seconds = age(current)
    return seconds is not None and seconds < JUST_SENT


async def release(backend, store, base, project, slot, current, data):
    """The email did not go out: because the mail service refused it, or on the person's own word (then it stays counted)."""
    pid, version = data.get('prospectId'), data.get('version')
    if not current or current['claimId'] != data.get('claimId'):
        raise ValueError("This email is not waiting for an answer. Open it again to see where it stands.")
    if current.get('status') == 'released':
        return {'status': 'unclaimed'}
    if current.get('messageId') or await provider_receipt(backend, project, pid, version, current['claimId']):
        raise ValueError("This email did go out: your mail service gave a receipt for it.")
    if current.get('status') != outreach.OPEN_HANDOFF:
        raise ValueError("You already said this email went out. Take that back first.")
    if await provider_refusal(backend, project, pid, version, current['claimId']):
        await put_back(store, base, slot, current, 'provider', uncount=True)
        return {'status': 'unclaimed', 'counted': False}
    if data.get('notSent') is not True:
        raise ValueError("Look in your Sent folder first. Send notSent: true only when the email is not there.")
    if on_its_way(current):
        raise ValueError("This email was handed over a moment ago and can still be on its way. Look again in two minutes.")
    await put_back(store, base, slot, current, 'person', uncount=False)
    return {'status': 'unclaimed', 'counted': True}


def sent_day(receipt, today):
    """The day on a receipt or a claim, or None when it has none or it cannot be right."""
    try:
        day = dt.date.fromisoformat(receipt['sentAt'][:10])
    except (KeyError, TypeError, ValueError):
        return None
    return day if day <= today else None


def answered_since(row, claim, day):
    """Did this contact answer, or ask to stop, after the email was handed over? Then that newer news is kept."""
    if row['outcome'] in ('new', 'contacted'):
        return False
    if 'outcomeBefore' in claim:
        return [row['outcome'], row.get('outcomeDate')] != claim['outcomeBefore']
    return (row.get('outcomeDate') or '') >= day.isoformat()  # handed over before the claim kept the outcome


async def finish(backend, store, base, project, slot, current, data):
    """Record that a claimed email went out: with the mail app's message id, or on the person's own word."""
    pid, version, message = data.get('prospectId'), data.get('version'), data.get('messageId')
    by_person = message is None and data.get('sentByMe') is True
    if (not current or current['claimId'] != data.get('claimId')
            or not (by_person or (isinstance(message, str) and MESSAGE_ID.fullmatch(message)))):
        raise ValueError("A verified provider receipt and matching claim are required.")
    if by_person and current.get('status') == 'released':
        raise ValueError("You said this email did not go out, so it can be sent again. Open it to send it.")
    status = 'sent_by_person' if by_person and not current.get('messageId') else 'provider_accepted'
    if by_person:
        message = current.get('messageId')
    if current.get('messageId') and current['messageId'] != message:
        raise ValueError("This handoff already has a different receipt.")
    if current.get('status') != status or current.get('messageId') != message:
        await store.write(slot, {'expected_revision': current['revision']}, current,
                          {**current, **({'messageId': message} if message else {}), 'status': status})
    row = await outreach.require_prospect(store, base, pid)
    if row.get('closedDraftVersion') != version:  # also completes a retry after an interrupted finish
        receipt = await provider_receipt(backend, project, pid, version, current['claimId'])
        day = (sent_day(receipt or {}, outreach.today_utc()) or sent_day(current, outreach.today_utc())
               or await offpage.send_date(store, base, pid) or outreach.today_utc())
        newer = (row.get('lastContact') or '') > day.isoformat()
        draft = await store.read(outreach.prospect_key(base, pid) + '.draft') or {}
        if not newer or draft.get('version') == version:  # an old version of a contact written to again is left alone
            await offpage.record_sent(store, base, pid, version, current.get('followUp', 0), day,
                                      close_only=newer or answered_since(row, current, day), by_person=not message)
        row = await outreach.require_prospect(store, base, pid)
    return {'status': status, **({'messageId': message} if message else {}),
            'followUps': row.get('followUps') or 0, 'nextFollowUp': row.get('nextFollowUp')}


async def handoff_status(backend, store, base, project, current, pid, version):
    if not current or (current.get('status') == 'released'
                       and not await provider_receipt(backend, project, pid, version, current['claimId'])):
        return {'status': 'unclaimed'}
    row = await store.read(outreach.prospect_key(base, pid)) or {}
    known = {'claimId': current['claimId'], 'recorded': row.get('closedDraftVersion') == version}
    receipt = await provider_receipt(backend, project, pid, version, current['claimId'])
    message = receipt['messageId'] if receipt else current.get('messageId')
    if message:
        return {'status': 'provider_accepted', 'messageId': message, **known}
    if current.get('status') == 'sent_by_person':
        return {'status': 'sent_by_person', **known}
    if refusal := await provider_refusal(backend, project, pid, version, current['claimId']):
        return {'status': 'refused', **known, 'reason': str(refusal.get('reason') or '')[:300]}
    return {'status': 'claimed', **known, 'onItsWay': on_its_way(current),
            **({'handedOverAt': current['claimedAt']} if current.get('claimedAt') else {})}


def stopped(row, draft, evidence, version):
    """Why this draft cannot be sent now, in words the person can act on, or None."""
    if row['suppressed']:
        return "This person is on your do-not-contact list. Citebase does not write to them again."
    if row['outcome'] == 'declined':
        return "This person said no. Citebase does not write to them again."
    if not draft:
        return "There is no draft for this person yet. Write one first."
    if draft.get('version') != version:
        return "This draft was changed after you opened it. Open it again and read the new text."
    if row.get('closedDraftVersion') == version:
        return "This email already went out. Write a new draft to follow up."
    if not evidence or evidence.get('email') != row['email']:
        return "Confirm that this address is right before the first email. Then it can be sent."
    if not draft.get('approved'):
        return "Your yes for this draft is missing, or it is more than two days old. Read the draft and approve it again."
    return None


async def name_of(backend, slug):
    """The name the person gave a project, for a sentence they read."""
    meta = await backend.get(storage.key(slug, 'meta'))
    brand = meta.get('brand') if isinstance(meta, dict) else None
    return (isinstance(meta, dict) and meta.get('label')) or (isinstance(brand, dict) and brand.get('name')) or slug


async def prepare(backend, store, base, project, row, payload, evidence):
    """The exact email, and what the person should know before they press Send: the limit, and other mail to this person."""
    raw = await outreach.require_prospect(store, base, row['id'])
    try:
        _, state, elsewhere = await offpage.send_check(store, base, raw, project)
        hold = None
    except ValueError as reason:
        state, elsewhere, hold = await offpage.send_state(store, base), None, str(reason)
    if elsewhere:
        elsewhere = {**elsewhere, 'name': await name_of(backend, elsewhere['project'])}
    return {**payload, 'source': evidence, 'hold': hold, 'emailedElsewhere': elsewhere,
            'limits': {k: state[k] for k in ('cap_today', 'sent_today', 'left_today')}}


FIELDS = {'citation_contact': ('url', 'term'), 'citation_prospect_save': ('url', 'term', 'email', 'asset'),
          'outreach_status': ('prospectId', 'version'), 'outreach_prepare': ('prospectId', 'version'),
          'outreach_claim': ('prospectId', 'version', 'to', 'subject', 'body', 'confirm', 'anyway'),
          # The email itself may come along: callers often send the same object to claim and to finish.
          'outreach_finish': ('prospectId', 'version', 'claimId', 'messageId', 'sentByMe', 'to', 'subject', 'body', 'confirm'),
          'outreach_release': ('prospectId', 'version', 'claimId', 'notSent')}


async def execute(project, operation, data):
    backend = await storage.get_backend()
    base = work_actions.prefix(backend, project)
    if not await backend.get(storage.key(project, 'meta')):
        raise ValueError("Choose an existing project.")
    work_actions.valid_keys(data, FIELDS.get(operation, ()))
    attempt = uuid.uuid4().hex
    store = await outreach.Records.open(backend, operation, {**data, '_attempt': attempt})
    if operation in ('citation_contact', 'citation_prospect_save'):
        url = fact_checks.clean_source(data.get('url'))
        term = outreach.text(data, 'term', 1500)
        project_data = await history.load_project(project)
        plays = await store.read(base + ".plays") or {}
        try:
            verify_citation(project_data, term, url)
        except ValueError:
            research = await store.read(base + ".research") or {}
            # A page Google ranks for a saved search term is a source too (Stage 1 source hunt), and so is a
            # page found by an imported link-play run.
            verify_citation(project_data, term, url, [*research.get("citations", []), *research.get("pages", []),
                                                      *({"term": term, "url": r["url"]} for r in plays.get("rows", []))])
        credited = play_contact(plays, url, data.get('email')) if operation == 'citation_prospect_save' else None
        found = None if credited else await asyncio.to_thread(inspect_article, url)
        if operation == 'citation_contact':
            host = (urlsplit(url).hostname or '').lower().removeprefix('www.')
            saved = [{k: c.get(k) for k in ('email', 'name', 'kind', 'quality', 'sourceUrl')}
                     for c in plays.get('contacts', []) if on_site(c['domain'], host)][:10]
            return {**found, 'found_by_jobs': saved, 'url': url, 'term': term}
        contact = credited or next((c for c in found['contacts'] if c['email'] == data.get('email')), None)
        if not contact:
            raise ValueError("Select an address explicitly credited by the publisher.")
        async with history.saving(backend, project):
            pid = outreach.prospect_id(contact['email'])
            key = outreach.prospect_key(base, pid)
            previous = await store.read(key)
            result = ({'prospect': await outreach.view(store, base, previous)} if previous else
                      await outreach.save_prospect(store, base, {'email': contact['email'], 'recipientType': 'editor',
                        'sourceUrl': url, 'readerFit': term, 'asset': outreach.text(data, 'asset'),
                        'contactProvenance': contact['name'] + ' · ' + contact['sourceUrl']}))
            await store.private.set(key + '.citation', {**contact, 'url': url, 'term': term})
            return result

    pid = data.get('prospectId')
    key = outreach.prospect_key(base, pid)
    async with history.saving(backend, project):
        version = data.get('version')
        if not isinstance(version, str) or not re.fullmatch('[0-9a-f]{32}', version):
            raise ValueError("Select the exact saved draft version.")
        slot = key + '.dispatch.' + version
        current = await store.read(slot)
        if operation == 'outreach_status':
            state = await handoff_status(backend, store, base, project, current, pid, version)
            row = await store.read(key)
            earlier = await outreach.open_handoff(store, key, row, {'version': version}) if row and state['status'] == 'unclaimed' else None
            if not earlier:
                return state
            slot = await store.read(key + '.dispatch.' + earlier)
            return {**await handoff_status(backend, store, base, project, slot, pid, earlier), 'version': earlier}
        if operation == 'outreach_finish':
            return await finish(backend, store, base, project, slot, current, data)
        if operation == 'outreach_release':
            return await release(backend, store, base, project, slot, current, data)
        if operation not in ('outreach_prepare', 'outreach_claim'):
            raise ValueError("Unknown citation outreach operation.")
        if current and current.get('status') != 'released':
            raise ValueError("This email was handed to your mail before. Look in your Sent folder, then say here if it went out.")
        row = await outreach.view(store, base, await outreach.require_prospect(store, base, pid))
        draft = row.get('draft') or {}
        if await outreach.open_handoff(store, key, row, draft):
            raise ValueError("An earlier email to this person may have gone out. Look in your Sent folder, then say here if it did.")
        evidence = await store.private.get(key + '.citation')
        if reason := stopped(row, draft, evidence, version):
            raise ValueError(reason)
        check = ((await store.read(base + ".plays") or {}).get('checks') or {}).get(row['email'])
        if check and check.get('status') == 'invalid':
            raise ValueError("The email check marked this address invalid. Find another contact.")
        payload = {k: draft[k] for k in ('to', 'subject', 'body', 'version')}
        if operation == 'outreach_prepare':
            return await prepare(backend, store, base, project, row, payload, evidence)
        if data.get('confirm') is not True or any(data.get(k) != v for k, v in payload.items()):
            raise ValueError("Confirm the exact recipient, subject, body and version.")
        # Daily limit, first-week ramp, same-site guard, other projects and follow-up timing; counts this send.
        follow_up = await offpage.reserve_send(store, base, await outreach.require_prospect(store, base, pid), project, attempt,
                                               anyway=data.get('anyway') is True, name_of=lambda slug: name_of(backend, slug))
        claimed = await store.write(slot, {'expected_revision': (current or {}).get('revision', 0)}, current, {
            'claimId': attempt, 'status': outreach.OPEN_HANDOFF, 'followUp': follow_up,
            'sentAt': outreach.today_utc().isoformat(), 'claimedAt': dt.datetime.now(dt.timezone.utc).isoformat(),
            'outcomeBefore': [row['outcome'], row.get('outcomeDate')]},
            lost="This version may have gone out already. Check the sender's Sent folder.")
        # Repeat suppression and approval checks after election, before releasing the send payload.
        final = await outreach.view(store, base, await outreach.require_prospect(store, base, pid))
        if reason := stopped(final, final['draft'] or {}, evidence, version) or (offpage.MAYBE_STOP if final.get('hold') else None):
            await put_back(store, base, slot, claimed, 'citebase', uncount=True)  # nothing left this machine
            raise ValueError(reason)
        return {**payload, 'claimId': attempt, 'status': 'claimed'}
