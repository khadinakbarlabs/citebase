/* The setup report as plain data: what two reads of a website found, what the person changed on top of it, the draft
   kept in the browser, and exactly what is sent when the project is saved. Every function returns a new draft.
   No page needed: Node tests run this file as it is. Load after business-model.js, question-drafts.js,
   site-findings.js and host-name.js. */
(function () {
  'use strict';
  var CB = window.CB = window.CB || {};
  var B = CB.businessModel, Q = CB.questionDrafts;
  var VERSION = 1, KEEP_DAYS = 30, MAX_QUESTIONS = 50, MIN_QUESTION = 8, MAX_QUESTION = 300, MAX_NAME = 40, MAX_ADDRESS = 200, QUICK_PAGES = 1, FULL_PAGES = 15;
  var PROJECT = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;
  // Facts every service keeps, with the project's brand and settings.
  var ALWAYS_KEPT = ['name', 'other_names', 'country', 'language'];
  // Fields kept with the project. rivals are saved apart: only the ones a person ticked are competitors.
  var FIELDS = ['name', 'other_names', 'summary', 'kind', 'offers', 'audiences', 'places', 'country', 'language', 'profiles', 'topics'];

  function hostOf(address) { try { return new URL(address).hostname.toLowerCase().replace(/\.$/, '').replace(/^www\./, ''); } catch (_) { return ''; } }
  function shownHost(address) { return CB.hostName.shown(hostOf(address)); }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }
  function put(draft, change) { return Object.assign({}, draft, change); }

  /* ---------- reading ---------- */
  // ai: whether the person wants the optional AI reading; null while nobody asked. byAi: the facts below came from one.
  function start(address) {
    return { v: VERSION, address: address, at: 0, scope: '', audit: null, business: B.clean(null), edits: {}, questions: [], rivals: [], project: '', known: null, ai: null, byAi: false, keep: false };
  }
  function wantAi(draft, choice) { return choice === true || choice === false ? put(draft, { ai: choice }) : draft; }
  // What one read asks the service for. withAi: AI reads along. The quick read of the home page never has it, so one
  // press asks for one AI reading.
  function readArgs(address, pages, withAi) {
    var args = { url: address, max_pages: pages };
    return withAi && pages === FULL_PAGES ? Object.assign(args, { ai_reading: true }) : args;
  }
  function readable(audit) { return !!audit && audit.status !== 'unreadable'; }
  // The full read wins; the quick one (home page only) fills what the full one left empty. When only the home page
  // could be read, that is the report. Null: nothing could be read at all.
  function reading(quick, full) {
    var best = readable(full) ? full : readable(quick) ? quick : null;
    if (!best) return null;
    return { audit: best, business: filled(B.clean(best.business), B.clean(readable(quick) ? quick.business : null)), scope: best === full ? 'site' : 'home' };
  }
  // The facts, with what is empty in them taken from other ones.
  function filled(facts, more) {
    return FIELDS.concat(['summary_url', 'questions', 'rivals', 'host', 'site', 'name_source', 'pages']).reduce(function (all, field) {
      if (B.isEmpty(all[field])) all[field] = more[field];
      return all;
    }, Object.assign({}, facts));
  }
  // The front page of a website, also in one language (the service's own rule, _LOCALE in connector/business.py), and a
  // sign-in page.
  var FRONT = /^\/(?:[a-z]{2}(?:[-_][a-z]{2})?|global|intl?|index\.\w+|home)?\/?$|^\/[a-z]{2}\/[a-z]{2}\/?$/i, SIGN_IN = /^(?:accounts?|auth|login|signin|sso)\./;
  function inside(host, other) { return host === other || host.slice(-other.length - 1) === '.' + other; }
  // The website this project is about, once the service has followed the typed address: {address, host, old, led}.
  // "www." or https is the same website; the typed folder stays. Another domain is the website from now on, and old is
  // the domain that leads to it. An address that leads to one page inside another website, or to a sign-in page, stays
  // as it was typed, and so does one the person chose to keep. led: the host the read ended on.
  function website(draft) {
    var audit = readable(draft.audit) ? draft.audit : {}, typed = draft.address, url = new URL(typed), from = hostOf(typed);
    // The service says so itself when an address forwards; checks from before that only name the website they ended on.
    var told = (CB.siteFindings.notes(audit).filter(function (n) { return n.kind === 'forwarded' && n.to; })[0] || {}).to || '';
    var end = told ? new URL(told).origin : B.link(audit.site), led = hostOf(end), stay = { address: typed, host: from, old: '', led: led };
    if (draft.keep || !led || SIGN_IN.test(led)) return stay;
    if (led === from) {
      var same = new URL(end).origin + url.pathname + url.search;
      return same.length > MAX_ADDRESS ? stay : { address: same, host: from, old: '', led: led };
    }
    // business.site carries the business's own folder on a website many share. That website never becomes its domain.
    var part = B.link((audit.business || {}).site), first = told || B.link((audit.key_pages || [])[0]);
    var folder = hostOf(part) === led && new URL(part).pathname !== '/' ? part : '';
    if (!folder && !(hostOf(first) === led && FRONT.test(new URL(first).pathname))) return stay;
    return { address: folder || B.link(end), host: folder || inside(led, from) ? from : led, old: inside(led, from) || inside(from, led) || !FRONT.test(url.pathname) ? '' : from, led: led };
  }
  // Some websites send visitors from one country elsewhere: the person can stay with the address they typed.
  function keepTyped(draft) {
    var old = website(draft).old, names = draft.business.other_names.filter(function (n) { return !B.same(n, old); });
    return put(draft, { keep: true, business: Object.assign({}, draft.business, { other_names: names }) });
  }
  function pagesOf(audit) { return (audit && audit.pages_checked) || 0; }
  function aiOf(audit) { return B.aiReading(audit && audit.business); }
  // Reading again must not lose anything: a cut-short read that covers less than the report leaves the report as it is,
  // and a read without AI only fills the gaps in what an AI reading already found.
  function withRead(draft, read) {
    if (!read) return draft;
    var finished = read.scope === 'site' && read.audit.status === 'ok', ai = aiOf(read.audit), byAi = !!ai && ai.used;
    if (draft.audit && !finished && pagesOf(read.audit) < pagesOf(draft.audit)) return draft;
    var next = put(draft, { audit: read.audit, business: draft.byAi && !byAi ? filled(draft.business, read.business) : read.business, byAi: draft.byAi || byAi, scope: read.scope,
      questions: mergeQuestions(draft.questions, read.business.questions), rivals: mergeRivals(draft.rivals, read.business.rivals) });
    // Answers still name and link the old domain, so it counts as one of the names. The person sees it and can drop it.
    var old = website(next).old, names = next.business.other_names;
    if (!old || names.some(function (n) { return B.same(n, old); })) return next;
    return put(next, { business: Object.assign({}, next.business, { other_names: names.slice(0, B.MAX.other_names - 1).concat(old) }) });
  }
  // One quiet sentence when the AI reading was wanted and did not work, or was left out because the service did not say in
  // time that it can: {text, refused}, else null. A read of only the home page never has AI, and says so itself.
  function aiNote(draft) {
    if (draft.ai !== true || draft.scope !== 'site' || !draft.audit.business) return null;
    var ai = B.aiReading(draft.audit.business, true);
    return ai.used ? null : { text: draft.byAi ? B.aiNote(ai.refused, 'what it found before stays as it was') : ai.note, refused: ai.refused };
  }
  // The facts to show: what was read, with the person's own words on top.
  function view(draft) {
    var shown = Object.assign({}, draft.business, draft.edits);
    if (!shown.name && !('name' in draft.edits)) {
      var guess = Q.brandFrom(shownHost(draft.address));
      shown.name = guess ? guess.name : ''; shown.name_source = 'address';
    }
    return shown;
  }
  function edit(draft, field, value) {
    var edits = Object.assign({}, draft.edits);
    // An emptied name stays an edit: without it the page would fill in its guess from the address again.
    if (JSON.stringify(value) === JSON.stringify(draft.business[field]) && !(field === 'name' && !value)) delete edits[field]; else edits[field] = value;
    return put(draft, { edits: edits });
  }

  /* ---------- questions ---------- */
  function text(q) { return B.tidy(typeof q === 'string' ? q : q && q.prompt, MAX_QUESTION + 1); }
  // `from` remembers the first wording, so a reworded question is not offered again by the next read.
  function mergeQuestions(old, fresh) {
    var seen = new Set();
    old.forEach(function (q) { seen.add(q.prompt.toLowerCase()); if (q.from) seen.add(q.from.toLowerCase()); });
    return old.concat((fresh || []).filter(function (q) { return !seen.has(q.prompt.toLowerCase()); })
      .map(function (q) { return { prompt: q.prompt, type: q.type, topic: q.topic, on: true, own: false, from: '' }; })).slice(0, MAX_QUESTIONS);
  }
  function setQuestion(draft, index, change) {
    return put(draft, { questions: draft.questions.map(function (q, i) {
      if (i !== index) return q;
      return Object.assign({}, q, change, change.prompt && change.prompt !== q.prompt ? { from: q.from || q.prompt } : null);
    }) });
  }
  function dropQuestion(draft, index) { return put(draft, { questions: draft.questions.filter(function (_, i) { return i !== index; }) }); }
  function lengthError(value) {
    var n = text(value).length;
    return n < MIN_QUESTION ? 'Write a full question of at least ' + MIN_QUESTION + ' characters.' : n > MAX_QUESTION ? 'Keep the question under ' + MAX_QUESTION + ' characters.' : '';
  }
  function questionError(draft, value, index) {
    var clean = text(value), wrong = lengthError(clean);
    if (wrong) return wrong;
    if (draft.questions.some(function (q, i) { return i !== index && B.same(q.prompt, clean); })) return 'This question is already in the list.';
    if (index == null && draft.questions.length >= MAX_QUESTIONS) return 'You can keep up to ' + MAX_QUESTIONS + ' questions.';
    return '';
  }
  // Adds the ones that can be added and leaves the rest out.
  function addQuestions(draft, list) {
    return list.reduce(function (now, item) {
      if (questionError(now, item, null)) return now;
      return put(now, { questions: now.questions.concat({ prompt: text(item), type: item.type === 'awareness' ? 'awareness' : 'consideration',
        topic: B.tidy(item.topic, B.MAX.short), on: true, own: true, from: '' }) });
    }, draft);
  }
  function picked(draft) { return draft.questions.filter(function (q) { return q.on; }); }
  function questionGroups(draft) {
    var topics = [], groups = new Map();
    draft.questions.forEach(function (q, i) {
      var key = q.topic.toLowerCase();
      if (!groups.has(key)) { groups.set(key, { topic: q.topic, items: [] }); topics.push(key); }
      groups.get(key).items.push({ question: q, index: i });
    });
    return topics.map(function (key) { return groups.get(key); });
  }
  function namesBusiness(draft, prompt) {
    var shown = view(draft), said = ' ' + String(prompt).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim() + ' ';
    return [shown.name].concat(shown.other_names).some(function (name) {
      var plain = String(name).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
      return plain.length > 2 && said.indexOf(' ' + plain + ' ') >= 0;
    });
  }

  /* ---------- competitors ---------- */
  function mergeRivals(old, fresh) {
    return old.concat((fresh || []).filter(function (r) { return !old.some(function (x) { return B.same(x.name, r.name); }); })
      .map(function (r) { return { name: r.name, url: r.url, why: r.why, on: false, own: false }; }));
  }
  function rivalLimit(draft) { return pickedRivals(draft).length < B.MAX.rivals ? '' : 'You picked ' + B.MAX.rivals + ' competitors, the most a project keeps. Untick one to pick another.'; }
  // At the limit nothing more can be ticked: the same draft comes back.
  function setRival(draft, index, on) { return on && rivalLimit(draft) && !draft.rivals[index].on ? draft : put(draft, { rivals: draft.rivals.map(function (r, i) { return i === index ? Object.assign({}, r, { on: !!on }) : r; }) }); }
  function dropRival(draft, index) { return put(draft, { rivals: draft.rivals.filter(function (_, i) { return i !== index; }) }); }
  function addRival(draft, value) {
    var name = B.tidy(value, B.MAX.short), mine = view(draft);
    var error = !name ? 'Type a competitor’s name.' : draft.rivals.some(function (r) { return B.same(r.name, name); }) ? '“' + name + '” is already in the list.'
      : [mine.name].concat(mine.other_names).some(function (n) { return B.same(n, name); }) ? 'That is your own name.'
      : rivalLimit(draft) ? 'You can pick up to ' + B.MAX.rivals + ' competitors. Untick one first.' : '';
    return { error: error, draft: error ? draft : put(draft, { rivals: draft.rivals.concat({ name: name, url: '', why: '', on: true, own: true }) }) };
  }
  function pickedRivals(draft) { return draft.rivals.filter(function (r) { return r.on; }).slice(0, B.MAX.rivals); }

  /* ---------- the numbers ---------- */
  var AREAS = [['ai-search', 'AI search'], ['on-page', 'On the page'], ['technical', 'Technical'], ['content', 'Content']];
  function isScore(v) { return typeof v === 'number' && v >= 0 && v <= 100; }
  function tone(v) { return v >= 80 ? 'good' : v >= 60 ? 'warn' : 'bad'; }
  function scores(audit) {
    var sub = (audit && audit.subscores) || {}, known = AREAS.map(function (a) { return a[0]; });
    return AREAS.concat(Object.keys(sub).filter(function (k) { return known.indexOf(k) < 0; }).map(function (k) {
      var words = k.replace(/[-_]+/g, ' '); return [k, words.charAt(0).toUpperCase() + words.slice(1)];
    })).filter(function (a) { return isScore(sub[a[0]]); }).map(function (a) { return { key: a[0], label: a[1], value: Math.round(sub[a[0]]), tone: tone(sub[a[0]]) }; });
  }
  // The problems in the order of the service, each with its pages. The counts are the service's own when it sent them.
  function problems(audit) {
    var list = CB.siteFindings.list(readable(audit) ? audit : null), counts = (readable(audit) && audit.counts) || {};
    function count(given, first) { return Number.isInteger(given) ? given : list.filter(function (p) { return p.first === first; }).length; }
    return { list: list, critical: list.filter(function (p) { return p.critical; }).length, fail: count(counts.fail, true), warn: count(counts.warn, false) };
  }
  /* ---------- the verdict and the rows under it ---------- */
  var TOP_FIXES = 3, NEEDED = ['name', 'country', 'language'], ASKED = ['name', 'other_names', 'summary', 'kind', 'audiences', 'country', 'language', 'places'];
  // Where the site stands, in one sentence made of the check's own counts. '' when nothing was read.
  function standing(draft) {
    if (!readable(draft.audit)) return '';
    var p = problems(draft.audit), first = Math.max(0, p.fail - p.critical), pages = pagesOf(draft.audit);
    var found = [[p.critical, 'now'], [first, 'first'], [p.warn, 'soon']].filter(function (c) { return c[0] > 0; })
      .map(function (c, i) { return (i ? c[0] : plural(c[0], 'thing', 'things')) + ' to fix ' + c[1]; });
    var said = !found.length ? 'nothing to fix' : p.critical || first ? found.slice(0, -1).join(', ') + (found.length > 1 ? ' and ' : '') + found[found.length - 1] : 'nothing urgent, only ' + found[0];
    return 'Citebase read ' + (draft.scope === 'home' ? 'your home page' : pages ? plural(pages, 'page', 'pages') : 'your site') + ' and found ' + said + '.';
  }
  // What the report opens with: {score or null, tone, sentence, fixes: the first three in the service's order}.
  function verdict(draft) {
    var audit = readable(draft.audit) ? draft.audit : null, score = audit && isScore(audit.health_score) ? audit.health_score : null;
    return { score: score, tone: score === null ? '' : tone(score), sentence: standing(draft), fixes: problems(audit).list.slice(0, TOP_FIXES) };
  }
  function ticked(picked, all) { return all ? picked + ' of ' + all + ' ticked' : '0'; }
  // The closed rows under the verdict: [{id, title, count, open}]. open: the row needs the person, so it starts open:
  // nothing was found for it, the site was not read, a fact every project needs is missing or guessed from the address,
  // or a question names the business.
  function rows(draft) {
    var shown = view(draft), plain = plainOnly(draft), facts = plain ? NEEDED : ASKED;
    var known = facts.filter(function (field) { return !B.isEmpty(shown[field]); }).length;
    var unsure = !draft.audit || plain || (shown.name_source === 'address' && !('name' in draft.edits)) || NEEDED.some(function (field) { return B.isEmpty(shown[field]); });
    var named = picked(draft).some(function (q) { return namesBusiness(draft, q.prompt); });
    return [plain ? null : { id: 'offers', title: 'What you sell', count: String(shown.offers.length), open: !shown.offers.length },
      { id: 'business', title: 'Your business', count: known + ' of ' + facts.length + ' filled in', open: unsure },
      draft.audit ? { id: 'fixes', title: 'All fixes', count: String(problems(draft.audit).list.length), open: false } : null,
      { id: 'rivals', title: 'Competitors', count: ticked(pickedRivals(draft).length, draft.rivals.length), open: !draft.rivals.length },
      { id: 'questions', title: 'Buying questions', count: ticked(picked(draft).length, draft.questions.length), open: !draft.questions.length || named }].filter(Boolean);
  }

  // What the waiting screen may tick: a step is done only when its own data has arrived. withAi: AI reads the pages too.
  function steps(address, quick, full, withAi) {
    var all = readable(full), some = all || readable(quick), read = reading(quick, full), offers = read ? read.business.offers.length : 0, ai = all ? aiOf(full) : null;
    function row(key, label, done, doing, found) { return { key: key, label: label, state: done ? 'done' : doing ? 'doing' : 'waiting', found: found || '' }; }
    return [row('open', 'Open ' + shownHost(address), some, true),
      row('pages', 'Read up to ' + FULL_PAGES + ' pages', all, some, all ? plural(full.pages_checked || 0, 'page read', 'pages read') : '')
    ].concat(withAi ? row('ai', 'Let AI read those pages', !!ai && ai.used, false, all && !(ai && ai.used) ? 'Did not work' : '') : [],
      row('offers', 'Find what you sell', all, false, all ? (offers ? plural(offers, 'thing found', 'things found') : 'None found') : offers ? offers + ' so far' : ''),
      row('health', 'Check site health', all, false, all && isScore(full.health_score) ? full.health_score + '/100' : ''),
      row('questions', 'Draft buying questions', all, false, all ? (read.business.questions.length ? read.business.questions.length + ' drafted' : 'None drafted') : ''));
  }

  /* ---------- the draft kept in this browser ---------- */
  function pack(draft, now) { return JSON.stringify(Object.assign({}, draft, { v: VERSION, at: now })); }
  function keptEdits(raw) {
    var edits = raw && typeof raw === 'object' ? raw : {}, clean = B.clean(edits);
    return FIELDS.reduce(function (out, field) {
      var given = field in edits, lost = given && B.isEmpty(clean[field]) && !B.isEmpty(edits[field]);
      if (given && !lost) out[field] = clean[field];
      return out;
    }, {});
  }
  function unpack(saved, now) {
    var raw;
    try { raw = JSON.parse(saved); } catch (_) { return null; }
    if (!raw || raw.v !== VERSION || typeof raw.at !== 'number' || now - raw.at > KEEP_DAYS * 864e5 || !B.link(raw.address)) return null;
    var list = function (rows) { return Array.isArray(rows) ? rows : []; };
    return { v: VERSION, address: B.link(raw.address), at: raw.at, scope: raw.scope === 'home' ? 'home' : raw.audit ? 'site' : '',
      audit: raw.audit && typeof raw.audit === 'object' ? raw.audit : null, business: B.clean(raw.business), edits: keptEdits(raw.edits),
      questions: list(raw.questions).filter(function (q) { return q && typeof q.prompt === 'string' && text(q).length >= MIN_QUESTION; }).slice(0, MAX_QUESTIONS).map(function (q) {
        return { prompt: text(q), type: q.type === 'awareness' ? 'awareness' : 'consideration', topic: B.tidy(q.topic, B.MAX.short), on: q.on === true, own: q.own === true, from: B.tidy(q.from, MAX_QUESTION) };
      }),
      rivals: list(raw.rivals).filter(function (r) { return r && B.tidy(r.name); }).map(function (r) {
        return { name: B.tidy(r.name, B.MAX.short), url: B.link(r.url), why: B.tidy(r.why, B.MAX.why), on: r.on === true, own: r.own === true };
      }),
      known: Array.isArray(raw.known) ? raw.known.filter(function (p) { return PROJECT.test(p); }) : null,
      project: PROJECT.test(raw.project || '') ? raw.project : '', ai: typeof raw.ai === 'boolean' ? raw.ai : null, byAi: raw.byAi === true, keep: raw.keep === true };
  }

  /* ---------- saving ---------- */
  function saveProblem(draft) { return B.tidy(view(draft).name) ? null : { field: 'name', message: 'Add your business name first.' }; }
  function saveArgs(draft, project, createOnly) {
    var shown = view(draft), site = website(draft), settings = {}, args = { project: project };
    if (createOnly) args.create_only = true;
    args.brand = { name: B.tidy(shown.name, B.MAX.name), domain: site.host, site: site.address, aliases: shown.other_names.slice(),
      competitors: pickedRivals(draft).map(function (r) { return r.name; }) };
    if (shown.country) settings.country = shown.country.code;
    if (shown.language) settings.language = shown.language.code;
    if (Object.keys(settings).length) args.settings = settings;
    var panel = picked(draft).map(function (q, i) { return { prompt_id: 'q' + (i + 1), prompt: q.prompt, type: q.type, topic: q.topic }; });
    if (panel.length) args.panel = panel;
    if (readable(draft.audit)) args.audit = draft.audit;
    return args;
  }
  // What was read on the site is saved first: the service then knows which project details are the site's own words. The
  // person's own words follow and are marked as theirs, so a later read of the site never replaces them.
  // Empty facts are left out, except where a person emptied one. Competitors are always the person's choice: exactly the
  // ticked and typed ones, also when that is none, so a name found on the site never becomes one by itself.
  function businessParts(draft) {
    var shown = view(draft), read = {};
    var mine = { rivals: pickedRivals(draft).map(function (r) { return { name: r.name, url: r.url, why: r.why }; }) };
    FIELDS.forEach(function (field) {
      // The person typed the old domain, so the names with it in are theirs: a later read of the new site keeps them.
      if (field in draft.edits || (field === 'other_names' && website(draft).old)) mine[field] = shown[field];
      else if (!B.isEmpty(shown[field])) read[field] = shown[field];
    });
    return [{ source: 'site', business: read }, { source: 'person', business: mine }].filter(function (part) { return Object.keys(part.business).length; });
  }

  // A service from before business facts sends none and has no place for them: only the plain form makes sense then.
  function plainOnly(draft) {
    return !!draft.audit && !draft.audit.business && FIELDS.every(function (field) { return B.isEmpty(draft.business[field]); });
  }
  // What a person typed that such a service cannot keep, in the words of the page.
  function leftOut(draft) {
    return FIELDS.filter(function (field) { return field in draft.edits && ALWAYS_KEPT.indexOf(field) < 0 && !B.isEmpty(draft.edits[field]); })
      .map(function (field) { return B.LABELS[field] || field; });
  }
  // The change that turns a saved question list into the ticked ones, or null when it says the same already.
  function questionChange(saved, draft) {
    var want = picked(draft), has = function (list, prompt) { return list.some(function (q) { return B.same(q.prompt, prompt); }); };
    var add = want.filter(function (q) { return !has(saved, q.prompt); }).map(function (q) { return { prompt: q.prompt, type: q.type, topic: q.topic }; });
    var remove = saved.filter(function (q) { return !has(want, q.prompt); }).map(function (q) { return q.prompt_id; });
    return add.length || remove.length ? { add: add, remove: remove } : null;
  }

  /* ---------- a website that is already saved ---------- */
  function folderOf(address) { return new URL(address).pathname.replace(/\/+$/, '').toLowerCase(); }
  // places: a whole website ("oat.example"), or one folder of a website that many businesses share ("etsy.com/shop/oat").
  function ofSite(projects, places) {
    return (projects || []).filter(function (p) {
      var site = p.site ? B.link(p.site) || 'https://' + p.site : '', host = hostOf(site);
      return !!host && (places.indexOf(host) >= 0 || places.indexOf(host + folderOf(site)) >= 0);
    });
  }
  // A project of this website can be saved under the typed address or under the one it leads to. The typed one counts as a
  // whole. Two domains can lead to two shops on one website, so where it leads counts with its folder.
  function placesOf(draft) {
    var typed = hostOf(draft.address), site = website(draft).address;
    return [typed].concat(hostOf(site) === typed ? [] : hostOf(site) + folderOf(site));
  }
  // The saved project of a typed address. draft: what this browser kept of the same address, which knows where it leads.
  function findSite(projects, address, draft) { return ofSite(projects, draft ? placesOf(draft) : [hostOf(address)])[0] || null; }
  // Notes which projects of this website exist when a setup starts: a new one that turns up later is another tab's.
  function knowing(draft, projects) {
    var known = ofSite(projects, placesOf(draft)).map(function (p) { return p.project; });
    return put(draft, { known: known, project: known.indexOf(draft.project) < 0 ? draft.project : '' });
  }
  // Where this report goes when it is saved: {create: name}, {finish: name} for the project this setup already made, or
  // {elsewhere: project} when another tab saved the website. kept: the draft in this browser now; the tab that finishes
  // a setup clears it. tried: the name this window sent before.
  function placeFor(draft, kept, projects, tried) {
    var mine = ofSite(projects, placesOf(draft)), own = mine.filter(function (p) { return !!draft.project && p.project === draft.project; })[0];
    if (own) return tried === own.project || (kept && kept.project === own.project) ? { finish: own.project } : { elsewhere: own, sure: true };
    var other = mine.filter(function (p) { return (draft.known || []).indexOf(p.project) < 0; })[0];
    if (other) return { elsewhere: other, sure: !!draft.known && !!findSite([other], draft.address) };
    var free = draft.project && !(projects || []).some(function (p) { return p.project === draft.project; });
    return { create: free ? draft.project : freeName(projects, website(draft).address) };
  }
  // The short name in the project's address: letters, numbers and dashes, 3 to 40 long, and not taken yet.
  function freeName(projects, address) {
    var base = hostOf(address).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, MAX_NAME).replace(/-+$/, '');
    if (base.length < 3) base = (base + '-site').replace(/^-/, '');
    var taken = new Set((projects || []).map(function (p) { return p.project; })), name = base;
    for (var n = 2; taken.has(name); n++) name = base.slice(0, MAX_NAME - String(n).length - 1).replace(/-+$/, '') + '-' + n;
    return name;
  }

  // Why a website could not be opened, in plain words. The service names the technical cause ("no such host"). '' when the
  // message is about something else. A slow secure connection also says "ssl", so slowness is looked for first.
  function noAnswer(error) {
    var text = String((error && (error.raw || error.message)) || '');
    if (!/^Cannot reach /.test(text)) return '';
    if (/timed? ?out|deadline/i.test(text)) return 'The website took too long to answer. Try again in a minute.';
    if (/certificate/i.test(text)) return 'The website answered, but its security certificate is not valid. Fix that first, then try again.';
    if (/no such host|nodename|name or service|no address assoc/i.test(text)) return 'No website answered at this address. Check the spelling, then try again.';
    return 'The website did not answer. Check the address, or try again in a minute.';
  }

  CB.setupModel = { QUICK_PAGES: QUICK_PAGES, FULL_PAGES: FULL_PAGES, MAX_QUESTIONS: MAX_QUESTIONS, KEEP_DAYS: KEEP_DAYS, hostOf: hostOf, shownHost: shownHost, website: website, keepTyped: keepTyped, start: start, readable: readable, reading: reading, withRead: withRead,
    wantAi: wantAi, readArgs: readArgs, aiNote: aiNote, verdict: verdict, rows: rows,
    view: view, edit: edit, setQuestion: setQuestion, dropQuestion: dropQuestion, questionError: questionError, lengthError: lengthError, addQuestions: addQuestions, picked: picked,
    questionGroups: questionGroups, namesBusiness: namesBusiness, setRival: setRival, dropRival: dropRival, addRival: addRival, pickedRivals: pickedRivals,
    scores: scores, tone: tone, isScore: isScore, problems: problems, steps: steps, pack: pack, unpack: unpack, saveProblem: saveProblem, saveArgs: saveArgs, businessParts: businessParts,
    findSite: findSite, knowing: knowing, placeFor: placeFor, questionChange: questionChange, plainOnly: plainOnly, leftOut: leftOut, rivalLimit: rivalLimit, freeName: freeName, noAnswer: noAnswer, plural: plural };
})();
