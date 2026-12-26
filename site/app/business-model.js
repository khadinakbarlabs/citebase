/* What a business is, as plain data: its name, what it sells, who buys, where. The service reads these facts from the
   website (audit_site) and keeps them with the project (business_get, business_save). Everything that arrives here
   came from somebody's website, so clean() keeps only known fields, plain text and web links.
   No page needed: Node tests run this file as it is. Used by business-card.js, setup-report.js and about-website.js. */
(function () {
  'use strict';
  var CB = window.CB = window.CB || {};
  // The service's own limits. A longer list would be refused, so the page stops there and says so.
  var MAX = { name: 200, other_names: 20, short: 80, summary: 240, detail: 160, price: 60, why: 160, offers: 12, audiences: 6, places: 6,
    rivals: 20, profiles: 10, topics: 10, questions: 10, pages: 8 };
  var KINDS = [['software', 'Software'], ['shop', 'Online shop'], ['local', 'Local business'], ['services', 'Services'], ['publisher', 'Publisher'],
    ['school', 'School'], ['charity', 'Charity'], ['public', 'Public body']];
  var OFFER_TYPES = [['product', 'Product', 'Products'], ['plan', 'Plan', 'Plans'], ['service', 'Service', 'Services'],
    ['category', 'Range', 'Ranges'], ['feature', 'Feature', 'Features']];
  var COUNTRY_CODES = ('ad ae af ag ai al am ao ar at au aw az ba bb bd be bf bg bh bi bj bm bn bo br bs bt bw by bz ca cd cf cg ch ci cl cm cn co cr cu cv cw cy cz ' +
    'de dj dk dm do dz ec ee eg er es et fi fj fm fo fr ga gb gd ge gg gh gi gl gm gn gq gr gt gu gw gy hk hn hr ht hu id ie il im in iq ir is it je jm jo jp ' +
    'ke kg kh ki km kn kr kw ky kz la lb lc li lk lr ls lt lu lv ly ma mc md me mg mh mk ml mm mn mo mr mt mu mv mw mx my mz na ne ng ni nl no np nr nz om ' +
    'pa pe pf pg ph pk pl pr ps pt pw py qa ro rs ru rw sa sb sc sd se sg si sk sl sm sn so sr ss st sv sy sz tc td tg th tj tl tm tn to tr tt tv tw tz ' +
    'ua ug us uy uz vc ve vg vi vn vu ws ye za zm zw').split(' ');
  var LANGUAGE_CODES = ('af am ar az be bg bn bs ca cs cy da de el en es et eu fa fi fil fr ga gl gu he hi hr hu hy id is it ja ka kk km kn ko lo lt lv ' +
    'mk ml mn mr ms my ne nl no pa pl ps pt ro ru sd si sk sl so sq sr sv sw ta te th tr uk ur uz vi zh zu').split(' ');

  /* ---------- reading what arrives ---------- */
  function tidy(value, max) {
    var text = typeof value === 'string' || typeof value === 'number' ? String(value) : '';
    return text.split(/\s+/).filter(Boolean).join(' ').slice(0, max || 200).trim();
  }
  // A web link a person can open, or ''. Never a script, a file or an address that carries a password.
  function link(value) {
    try {
      var url = new URL(tidy(value, 1000));
      return /^https?:$/.test(url.protocol) && !url.username && !url.password ? url.href : '';
    } catch (_) { return ''; }
  }
  function rows(value, max, read) {
    return (Array.isArray(value) ? value : []).map(read).filter(Boolean).slice(0, max);
  }
  function oneOf(list, value, fallback) { return list.some(function (x) { return x[0] === value; }) ? value : fallback; }
  function named(item) { var name = tidy(item && item.name, MAX.short); return name ? { name: name, url: link(item.url) } : null; }
  function offer(item) {
    var name = tidy(item && item.name, 120);
    return name ? { name: name, type: oneOf(OFFER_TYPES, item.type, 'product'), detail: tidy(item.detail, MAX.detail), price: tidy(item.price, MAX.price),
      url: link(item.url), source: tidy(item.source, 20) } : null;
  }
  function place(value, pattern, nameOf) {
    var code = tidy(value && value.code, 12).toLowerCase();
    if (!pattern.test(code)) return null;
    return { code: code, name: nameOf(code) || tidy(value.name, MAX.short) || code.toUpperCase(), why: typeof value.why === 'string' ? tidy(value.why, MAX.why) : '' };
  }
  function clean(raw) {
    var b = raw && typeof raw === 'object' ? raw : {};
    return {
      host: tidy(b.host, 200), site: link(b.site), name: tidy(b.name, MAX.name), name_source: tidy(b.name_source, 20),
      other_names: rows(b.other_names, MAX.other_names, function (n) { return tidy(n, MAX.short); }),
      summary: tidy(b.summary, MAX.summary), summary_url: link(b.summary_url), kind: oneOf(KINDS, b.kind, ''),
      offers: rows(b.offers, MAX.offers, offer), audiences: rows(b.audiences, MAX.audiences, named), places: rows(b.places, MAX.places, named),
      country: place(b.country, /^[a-z]{2}$/, countryName), language: place(b.language, /^[a-z]{2,3}(-[a-z0-9]{2,4})?$/, languageName),
      rivals: rows(b.rivals, MAX.rivals, function (r) { var n = named(r); return n && Object.assign(n, { why: typeof r.why === 'string' ? tidy(r.why, MAX.why) : '' }); }),
      profiles: rows(b.profiles, MAX.profiles, function (p) { var url = link(p && p.url); return url ? { kind: tidy(p.kind, 40), url: url } : null; }),
      topics: rows(b.topics, MAX.topics, function (t) { var text = tidy(t, MAX.short); return text.length > 1 ? text : null; }),
      questions: rows(b.questions, MAX.questions, function (q) {
        var prompt = tidy(q && q.prompt, 300);
        return prompt.length < 8 ? null : { prompt: prompt, type: q.type === 'awareness' ? 'awareness' : 'consideration', topic: tidy(q.topic, MAX.short) };
      }),
      pages: rows(b.pages, MAX.pages, link)
    };
  }
  // How the optional AI reading went: {used, note, refused}. note is the one sentence for the person when it did not work.
  // A service that says nothing about it: null, or "did not work" when the person wanted one. What a reading costs is
  // never shown, so it is left out here, and a note about money becomes refused: Apify did not start it.
  var AI_FAILED = 'The AI reading did not work this time', AI_REFUSED = 'Apify did not start the AI reading';
  var ABOUT_MONEY = /\$|\b(credits?|charg\w*|costs?|pric\w*|fees?|paid|pay\w*|bill\w*|budget\w*|spend\w*|usage|allowance|balance|cents?|dollars?)\b/i;
  function aiNote(refused, soWhat) { return (refused ? AI_REFUSED : AI_FAILED) + ', so ' + soWhat + '.' + (refused ? ' Open your Apify account to see why.' : ''); }
  function aiReading(raw, wanted) {
    var ai = raw && raw.ai && typeof raw.ai === 'object' ? raw.ai : wanted ? {} : null;
    if (!ai) return null;
    if (ai.used === true) return { used: true, note: '', refused: false };
    var said = tidy(ai.note, 240), refused = ABOUT_MONEY.test(said);
    return { used: false, note: said && !refused ? said : aiNote(refused, 'this report uses Citebase’s own reading'), refused: refused };
  }

  /* ---------- words for codes ---------- */
  function words(type) {
    var names = null;
    return function (code) {
      if (!/^[a-z]{2,3}(-[a-z0-9]{2,4})?$/i.test(String(code || ''))) return '';
      try {
        names = names || new Intl.DisplayNames(['en'], { type: type, fallback: 'none' });
        return names.of(type === 'region' ? code.toUpperCase() : code) || '';
      } catch (_) { return ''; }
    };
  }
  var regionWords = words('region'), languageWords = words('language');
  function countryName(code) { return /^[a-z]{2}$/i.test(String(code || '')) ? regionWords(code) : ''; }
  function languageName(code) { return languageWords(code); }
  function choices(codes, saved, nameOf) {
    var all = saved && codes.indexOf(saved) < 0 ? codes.concat(saved) : codes;
    return all.map(function (code) { return { code: code, name: nameOf(code) || code.toUpperCase() }; })
      .sort(function (a, b) { return a.name.localeCompare(b.name); });
  }
  function nameIn(list, key, at) { var row = list.filter(function (x) { return x[0] === key; })[0]; return row ? row[at] : ''; }
  function kindName(key) { return nameIn(KINDS, key, 1); }

  /* ---------- what is known and what is not ---------- */
  var ASKED = ['name', 'offers', 'summary', 'kind', 'audiences', 'country', 'language', 'places'];
  function isEmpty(value) { return value == null || value === '' || (Array.isArray(value) && !value.length); }
  function missing(b) { return ASKED.filter(function (field) { return isEmpty(b[field]); }); }

  /* ---------- lists ---------- */
  function same(a, b) { return tidy(a).toLowerCase() === tidy(b).toLowerCase(); }
  function offerGroups(offers) {
    var placed = (offers || []).map(function (o, i) { return { offer: o, index: i }; });
    return OFFER_TYPES.map(function (t) {
      return { type: t[0], title: t[2], items: placed.filter(function (p) { return p.offer.type === t[0]; }) };
    }).filter(function (g) { return g.items.length; });
  }
  function offerError(form, offers, index) {
    var name = tidy(form.name, 120);
    if (!name) return 'Give it a name.';
    if ((offers || []).some(function (o, i) { return i !== index && same(o.name, name); })) return '“' + name + '” is already in the list.';
    return '';
  }
  // index null adds a new one at the end. The page it was read on stays with an edited one.
  function putOffer(offers, index, form) {
    var old = index == null ? { url: '', source: 'person' } : offers[index];
    var next = offer(Object.assign({ detail: '' }, old, form));
    if (!next) return offers.slice();
    return index == null ? offers.concat([next]).slice(0, MAX.offers) : offers.map(function (o, i) { return i === index ? next : o; });
  }
  function listText(items) { return (items || []).map(function (x) { return typeof x === 'string' ? x : x.name; }).join(', '); }
  function splitNames(text, max) {
    var seen = new Set();
    return String(text || '').split(/[,\n]/).map(function (x) { return tidy(x, MAX.short); }).filter(function (x) {
      var key = x.toLowerCase();
      if (!x || seen.has(key)) return false;
      seen.add(key); return true;
    }).slice(0, max || seen.size);
  }
  // "Couples, Offices" back to rows. A name that was already there keeps the page it was read on.
  function parseList(text, old, max) {
    return splitNames(text, max).map(function (name) {
      var was = (old || []).filter(function (x) { return same(x.name, name); })[0];
      return was ? Object.assign({}, was) : { name: name, url: '' };
    });
  }
  // Other names people use, never the brand name itself. Too many are all given back: the form says so (business-card.js).
  function parseNames(text, brand) {
    return splitNames(text).filter(function (n) { return !same(n, brand); });
  }

  /* ---------- one change on top of the newest facts ---------- */
  function wording(x) { return typeof x === 'string' ? x : x.name; }
  function placeOfRow(list, row) { return list.findIndex(function (x) { return same(wording(x), wording(row)); }); }
  // The rows a person changed, out of two versions of one list: {from, to} each, with null for a new or a removed one.
  // A row that kept its place under another name was renamed.
  function rowChanges(was, after) {
    var renamed = new Set(), changed = after.map(function (row, i) {
      var at = placeOfRow(was, row);
      if (at < 0 && was.length === after.length && placeOfRow(after, was[i]) < 0) at = i;
      if (at >= 0) renamed.add(at);
      return { from: at < 0 ? null : was[at], to: row, before: i ? after[i - 1] : null };
    }).filter(function (c) { return !c.from || JSON.stringify(c.from) !== JSON.stringify(c.to); });
    return was.filter(function (_, i) { return !renamed.has(i); }).map(function (row) { return { from: row, to: null }; }).concat(changed);
  }
  // `after` was made from `before`; `now` may have moved on since. Only what the person changed is applied to it, so a
  // row somebody else added stays and one that was removed meanwhile does not come back.
  function applyChange(before, after, now) {
    if (!Array.isArray(after)) return after;
    return rowChanges(before || [], after).reduce(function (list, c) {
      var at = c.from ? placeOfRow(list, c.from) : -1;
      if (!c.to) return list.filter(function (_, i) { return i !== at; });
      if (at < 0) at = placeOfRow(list, c.to);
      if (at >= 0) return list.map(function (x, i) { return i === at ? c.to : x; }).filter(function (x, i) { return i === at || !same(wording(x), wording(c.to)); });
      var next = c.before ? placeOfRow(list, c.before) + 1 : 0;
      if (c.before && !next) next = list.length;
      return list.slice(0, next).concat([c.to], list.slice(next));
    }, (now || []).slice());
  }

  /* ---------- reading the site again ---------- */
  var LABELS = { name: 'Name', summary: 'In one line', kind: 'Type of business', other_names: 'Other names', offers: 'What you sell', audiences: 'Buyers', country: 'Country',
    language: 'Language', places: 'Places', rivals: 'Competitors' };
  function shown(field, value) {
    if (isEmpty(value)) return '';
    if (field === 'kind') return kindName(value);
    return Array.isArray(value) ? listText(value) : value.name || String(value);
  }
  function key(field, value) { return value && value.code ? value.code : field === 'kind' ? value : tidy(value).toLowerCase(); }
  // Why each new row is there, one line for every reason: "Boxferry, Mail Otter: Named on your blog".
  function reasons(rows) {
    return rows.filter(function (r, i) { return r.why && rows.findIndex(function (x) { return x.why === r.why; }) === i; }).map(function (r) {
      return listText(rows.filter(function (x) { return x.why === r.why; })) + ': ' + r.why;
    });
  }
  // What a fresh read found that the saved facts do not say. Lists only ever offer what is new in them; nothing here
  // is applied by itself, and an empty read never offers to empty a field.
  function suggestions(saved, fresh) {
    return ['name', 'summary', 'kind', 'other_names', 'offers', 'audiences', 'country', 'language', 'places', 'rivals'].map(function (field) {
      var now = saved[field], next = fresh[field];
      if (isEmpty(next)) return null;
      if (!Array.isArray(next)) {
        if (!isEmpty(now) && key(field, now) === key(field, next)) return null;
        return { field: field, label: LABELS[field], kind: isEmpty(now) ? 'new' : 'different', now: shown(field, now), next: shown(field, next), value: next };
      }
      var text = function (x) { return typeof x === 'string' ? x : x.name; };
      var added = next.filter(function (x) {
        return !(now || []).some(function (y) { return same(text(x), text(y)); }) && !(field === 'other_names' && same(text(x), saved.name));
      });
      var value = (now || []).concat(added).slice(0, MAX[field]);
      if (!added.length || value.length === (now || []).length) return null;
      return { field: field, label: LABELS[field], kind: 'new', now: shown(field, now), next: listText(added), value: value, whys: reasons(added) };
    }).filter(Boolean);
  }

  CB.businessModel = { MAX: MAX, KINDS: KINDS, OFFER_TYPES: OFFER_TYPES, LABELS: LABELS, tidy: tidy, link: link, clean: clean, aiReading: aiReading, aiNote: aiNote, same: same, isEmpty: isEmpty,
    countryName: countryName, languageName: languageName, kindName: kindName, missing: missing, offerGroups: offerGroups,
    countries: function (saved) { return choices(COUNTRY_CODES, saved, countryName); },
    languages: function (saved) { return choices(LANGUAGE_CODES, saved, languageName); },
    offerError: offerError, putOffer: putOffer, applyChange: applyChange, listText: listText, parseList: parseList, parseNames: parseNames, suggestions: suggestions };
})();
