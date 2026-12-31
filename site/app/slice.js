/* The filter row above AI answers, Questions and Competitors: dates, topic, AI tool.
   A date range picks which saved AI checks are in view. It never blends them: the big number and the tables are those of
   the last check in view, counted by the service (get_history with `view`). With no filter set nothing is asked and the
   pages use the project as it was loaded. The choice stays while the person is in the project and stands in the address.
     windowOf, viewOf, load   which checks, what is asked for, and the project data for it
     row                      the row: { node, state, set, clear, say, focus }; bar gives its node alone
     reader                   a part of a page that follows the row: loading, the data, a failed read, nothing to show
   Text is always set with textContent. Uses window.CB. */
(function () {
  'use strict';
  var CB = window.CB, h = function () { return CB.h.apply(null, arguments); };
  var KEYS = ['dates', 'from', 'to', 'topic', 'tool'];
  var FIELDS = ['snapshots', 'questions', 'rivals', 'citation_gap', 'engine_report', 'fact_check_summary', 'view'];
  var DATES = [['all', 'All dates'], ['30', 'Last 30 days'], ['90', 'Last 90 days'], ['custom', 'Custom dates']];
  var DAY_MS = 86400000;
  var TYPING_MS = 700;   // a date is typed digit by digit: the row waits this long before it counts as chosen
  var OLDER = 'Filters need the newest Citebase version.', NO_CHECK = 'No AI check in these dates.';
  // The last check in view has no numbers for this topic or AI tool. An older check never stands in for it.
  function noAnswersText(state) { return 'The last AI check ' + (byDates(state) ? 'in these dates ' : '') + 'has no answers for this choice.'; }

  function list(v) { return Array.isArray(v) ? v : []; }
  function fresh() { return { dates: 'all', from: '', to: '', topic: '', engines: null }; }
  function plain(text) { return String(text == null ? '' : text).trim(); }
  function same(a, b) { return JSON.stringify(a) === JSON.stringify(b); }

  /* ---------- the choice ---------- */
  // A whole day of this century. Half a typed year ("0002-…") is no day yet.
  function isDay(text) {
    if (!/^20\d\d-\d\d-\d\d$/.test(text || '')) return false;
    var at = new Date(text + 'T00:00:00Z');
    return !isNaN(at) && at.toISOString().slice(0, 10) === text;
  }
  function byDates(state) { return state.dates === '30' || state.dates === '90' || (state.dates === 'custom' && !!(state.from || state.to)); }
  // The AI tools of the saved checks and the topics of the questions, in the order the dashboard lists them.
  function tools(d) {
    var have = {};
    list(d && d.snapshots).forEach(function (x) { Object.keys(x.by_engine || {}).forEach(function (k) { have[k] = true; }); });
    return CB.ENGINES.map(function (e) { return e[0]; }).filter(function (k) { return have[k]; });
  }
  function topics(d) {
    var seen = {};
    return list(d && d.questions).map(function (q) { return plain(q.topic); }).filter(function (t) {
      var key = t.toLowerCase();
      if (!t || seen[key]) return false;
      return (seen[key] = true);
    }).sort();
  }
  // Only what this project has: an AI tool or topic it does not know is left out.
  function known(d, state) {
    var picked = tools(d).filter(function (k) { return list(state.engines).indexOf(k) >= 0; }), wanted = plain(state.topic).toLowerCase();
    return Object.assign(fresh(), state, { engines: picked.length ? picked : null,
      topic: wanted ? topics(d).filter(function (t) { return t.toLowerCase() === wanted; })[0] || '' : '' });
  }

  /* ---------- the address ---------- */
  function queryOf(hash) { return String(hash || '').split('?').slice(1).join('?'); }
  function parse(query, d) {
    var p = new URLSearchParams(query), dates = p.get('dates'), from = p.get('from'), to = p.get('to'), out = fresh();
    if (dates === '30' || dates === '90') out.dates = dates;
    else if (isDay(from) || isDay(to)) Object.assign(out, { dates: 'custom', from: isDay(from) ? from : '', to: isDay(to) ? to : '' });
    out.topic = p.get('topic') || '';
    out.engines = (p.get('tool') || '').split(',');
    return known(d, out);
  }
  function format(state) {
    var out = [];
    if (state.dates === '30' || state.dates === '90') out.push('dates=' + state.dates);
    if (state.dates === 'custom') ['from', 'to'].forEach(function (k) { if (state[k]) out.push(k + '=' + state[k]); });
    if (state.topic) out.push('topic=' + encodeURIComponent(state.topic));
    if (state.engines) out.push('tool=' + state.engines.map(encodeURIComponent).join(','));
    return out.join('&');
  }
  function isDefault(state) { return !format(state); }
  // replaceState: the page is not routed again, keeps its scroll place and gets no extra step for Back.
  function write(state) {
    var at = location.hash.split('?')[0];
    var others = queryOf(location.hash).split('&').filter(function (part) { return part && KEYS.indexOf(part.split('=')[0]) < 0; });
    var query = others.concat(format(state) || []).join('&'), next = at + (query ? '?' + query : '');
    if (next === location.hash) return;
    try { history.replaceState(history.state, '', location.pathname + location.search + next); }
    catch (error) { if (error.name !== 'SecurityError') throw error; } // Safari refuses many in a short time; the next choice writes it whole
  }

  var made = 0;   // keeps the ids of two rows apart
  var kept = { slug: null, session: null, state: fresh() };
  function keep(slug, state) { kept = { slug: slug, session: CB.sessionId ? CB.sessionId() : null, state: state }; }
  // A choice in the address counts, whole. Without one the choice made earlier in this project stays.
  function stateOf(d, slug) {
    var mine = kept.slug === slug && kept.session === (CB.sessionId ? CB.sessionId() : null), asked = parse(queryOf(location.hash), d);
    var state = isDefault(asked) && mine ? known(d, kept.state) : asked;
    keep(slug, state);
    return state;
  }

  /* ---------- which checks ---------- */
  function shift(day, n) { return new Date(Date.parse(day + 'T00:00:00Z') + n * DAY_MS).toISOString().slice(0, 10); }
  // The day a check was saved, by the same rule as on the rest of the page, so it is never on two days.
  function windowOf(snapshots, state, today) {
    var snaps = list(snapshots), here = today || CB.days.today(), noon = new Date(here + 'T12:00:00');
    if (!byDates(state)) return { first: snaps.length ? snaps[0].snapshot : null, last: snaps.length ? snaps[snaps.length - 1].snapshot : null, count: snaps.length };
    var from = state.dates === 'custom' ? state.from : shift(here, -Number(state.dates)), to = state.dates === 'custom' ? state.to : here;
    var hit = snaps.filter(function (x) {
      var day = CB.days.saved(x.saved_on, noon).slice(0, 10);
      return isDay(day) && (!from || day >= from) && (!to || day <= to);
    });
    return { first: hit.length ? hit[0].snapshot : null, last: hit.length ? hit[hit.length - 1].snapshot : null, count: hit.length };
  }
  function nothing(d, state) { return byDates(state) && !windowOf(d.snapshots, state).count; }
  // null: nothing to ask, the project is used as it is. Also when no check falls in the dates: ask nothing() first.
  function viewOf(d, state) {
    var seen = windowOf(d.snapshots, state), all = list(d.snapshots), every = tools(d);
    if (!seen.count) return null;
    var cut = seen.count < all.length, picked = list(state.engines).slice().sort();
    if (every.length && every.every(function (k) { return picked.indexOf(k) >= 0; })) picked = [];
    if (!cut && !state.topic && !picked.length) return null;
    return { first: cut ? seen.first : null, last: cut ? seen.last : null, topic: state.topic || null, engines: picked.length ? picked : null };
  }

  /* ---------- the data ---------- */
  var cache = new WeakMap(), older = new WeakSet();   // by the loaded project: new project data starts anew
  var refresh = CB.refresh;
  CB.refresh = function () { cache = new WeakMap(); return refresh ? refresh.apply(CB, arguments) : undefined; };
  function entries(d) { if (!cache.has(d)) cache.set(d, new Map()); return cache.get(d); }
  // again: a question that got no answer for a long time is asked once more.
  function load(d, slug, state, again) {
    if (nothing(d, state)) return Promise.reject(new Error(NO_CHECK));
    var view = viewOf(d, state);
    if (!view || older.has(d)) return Promise.resolve(d);
    var all = entries(d), key = JSON.stringify([slug, view]), entry = all.get(key);
    if (entry && (entry.data || !again)) return entry.promise;
    var mine = {};
    all.set(key, mine);
    mine.promise = Promise.resolve(CB.tool('get_history', { project: slug, view: view })).then(function (r) {
      // An older service does not know `view` and sends the whole project.
      if (!r || !r.view) { older.add(d); mine.data = d; return d; }
      // checks: every check of the project, to name one that is not in view.
      mine.data = Object.assign({}, d, { checks: d.snapshots }, FIELDS.reduce(function (out, k) { out[k] = r[k]; return out; }, {}));
      return mine.data;
    }).catch(function (error) {
      // Or it refuses what it does not know (connector/runner.py). The website can be newer than the service for some minutes.
      if (/does not take view\b/.test(error.raw || error.message)) { older.add(d); mine.data = d; return d; }
      if (all.get(key) === mine) all.delete(key);
      throw error;
    });
    return mine.promise;
  }
  // The data when it is here already, else null. So a page without a filter is drawn at once, as before.
  function ready(d, slug, state) {
    if (nothing(d, state)) return null;
    var view = viewOf(d, state), entry = view ? entries(d).get(JSON.stringify([slug, view])) : null;
    return !view || older.has(d) ? d : (entry && entry.data) || null;
  }

  /* ---------- in words ---------- */
  function savedDay(round) { return CB.day(CB.days.saved(round.saved_on)); }
  function checkWords(round) {
    if (round.snapshot === 'baseline') return 'the starting point, saved ' + savedDay(round);
    var name = CB.roundName(round);
    return name.indexOf(CB.short(CB.days.saved(round.saved_on))) === 0 ? 'the AI check saved ' + savedDay(round) : 'AI check ' + name + ', saved ' + savedDay(round);
  }
  function find(d, name) { return list(d.snapshots).filter(function (x) { return x.snapshot === name; })[0] || null; }
  // What the numbers of a project are compared with. Filtered, the check before can be one that did not ask this topic or AI
  // tool: then the one that was used is named. d: the data of load().
  function sinceWords(d, previous) {
    if (!d || !d.view || !previous) return 'the check before';
    var all = list(d.checks), at = all.map(function (x) { return x.snapshot; }).indexOf(d.view.last);
    if (at > 0 && all[at - 1].snapshot === previous) return 'the check before';
    return previous === 'baseline' ? 'the starting point' : 'AI check ' + CB.roundCalled(all, previous);
  }
  function describe(d, state) {
    if (isDefault(state)) return '';
    if (older.has(d)) return OLDER;
    var seen = windowOf(d.snapshots, state), first = find(d, seen.first), last = find(d, seen.last), out = [];
    if (!last) return '';
    if (!byDates(state)) out.push('The numbers are from ' + checkWords(last) + '.');
    else if (seen.count === 1) out.push('Showing ' + checkWords(last) + '.');
    else out.push(seen.count + ' AI checks, ' + savedDay(first) + ' to ' + savedDay(last) + '. The numbers are from the last one.');
    if (state.topic) out.push('Topic: ' + state.topic + '.');
    if (state.engines) out.push((state.engines.length === 1 ? 'AI tool: ' : 'AI tools: ') + state.engines.map(CB.engine).join(', ') + '.');
    return out.join(' ');
  }

  /* ---------- the row ---------- */
  // onChange(state, before) runs after a choice. The row itself is never drawn again, so the keyboard stays where it is.
  function row(d, slug, onChange) {
    var state = stateOf(d, slug), page = location.hash.split('?')[0], names = tools(d), subjects = topics(d), timer = null;
    var dates = h('select', { 'aria-label': 'Dates' }, DATES.map(function (o) { return h('option', { value: o[0], text: o[1] }); }));
    var from = h('input', { type: 'date', class: 'search', 'aria-label': 'From' }), to = h('input', { type: 'date', class: 'search', 'aria-label': 'To' });
    var topic = h('select', { 'aria-label': 'Topic' }, h('option', { value: '', text: 'All topics' }), subjects.map(function (t) { return h('option', { value: t, text: t }); }));
    function field(words, control) { return h('label', { class: 'p-label slice-field' }, h('span', { text: words }), control); }
    var ends = [field('From', from), field('To', to)];
    var chips = h('div', { class: 'chips', role: 'group', 'aria-label': 'AI tools' });
    var buttons = names.length ? [''].concat(names).map(function (key) {
      return chips.appendChild(h('button', { type: 'button', class: 'chip-btn', 'data-engine': key, onclick: function () { pick(key); } },
        key ? CB.logoTile(key, 'sm') : null, key ? h('i', { class: 'dot ' + CB.ecls(key) }) : null, key ? CB.engine(key) : 'All AI tools'));
    }) : [];
    if (!names.length) chips.appendChild(h('span', { class: 'note', text: 'These AI checks have no saved rates per AI tool.' }));
    var status = h('p', { class: 'p-note slice-status', role: 'status' });
    // On a phone the topic and the AI tools wait behind one button, so the score stays near the top (page-slice.css).
    var more = h('div', { class: 'slice-more', id: 'slice-more-' + (++made) }, subjects.length > 1 ? field('Topic', topic) : null, chips);
    var toggle = h('button', { type: 'button', class: 'btn ghost small slice-toggle', 'aria-expanded': 'false', 'aria-controls': 'slice-more-' + made, onclick: function () {
      var open = toggle.getAttribute('aria-expanded') !== 'true';
      toggle.setAttribute('aria-expanded', String(open)); node.classList.toggle('is-open', open);
    } });
    var node = h('div', { class: 'slice', role: 'group', 'aria-label': 'Filters' },
      h('div', { class: 'slice-fields' }, field('Dates', dates), toggle, ends, more), status);

    function isOn(key) { return key ? list(state.engines).indexOf(key) >= 0 : !state.engines; }
    function sync() {
      dates.value = state.dates; topic.value = state.topic;
      ends.forEach(function (el) { el.hidden = state.dates !== 'custom'; });
      // How many are on is told on the button, because on a phone they are out of sight.
      var on = (state.topic ? 1 : 0) + list(state.engines).length;
      toggle.textContent = on ? 'Filters (' + on + ')' : 'Filters';
      buttons.forEach(function (button, i) { button.setAttribute('aria-pressed', String(isOn(i ? names[i - 1] : ''))); });
    }
    function set(next) {
      var before = state;
      clearTimeout(timer);
      next = known(d, next);
      if (same(before, next)) return;
      state = next; keep(slug, state);
      if (location.hash.split('?')[0] === page) write(state);
      sync();
      // Custom dates without a date yet show the same as all dates.
      if (format(before) !== format(state)) onChange(state, before);
    }
    function pick(key) {
      var now = list(state.engines);
      set(Object.assign({}, state, { engines: !key ? null : isOn(key) ? now.filter(function (k) { return k !== key; }) : now.concat([key]) }));
    }
    function range() {
      function read(input, was) { return isDay(input.value) ? input.value : input.value ? was : ''; }
      return { dates: 'custom', from: read(from, state.from), to: read(to, state.to) };
    }
    function typed() {
      clearTimeout(timer);
      if (node.isConnected !== false && state.dates === 'custom') set(Object.assign({}, state, range()));
    }
    dates.addEventListener('change', function () {
      set(Object.assign({}, state, dates.value === 'custom' ? range() : { dates: dates.value, from: '', to: '' }));
    });
    topic.addEventListener('change', function () { set(Object.assign({}, state, { topic: topic.value })); });
    [from, to].forEach(function (input) {
      input.addEventListener('change', function () { clearTimeout(timer); timer = setTimeout(typed, TYPING_MS); });
      input.addEventListener('blur', typed);
      input.addEventListener('keydown', function (event) { if (event.key === 'Enter') typed(); });
    });
    from.value = state.from; to.value = state.to;
    write(state); sync();
    return { node: node, state: function () { return state; }, set: set,
      clear: function () { from.value = to.value = ''; set(fresh()); dates.focus(); },
      allDates: function () { from.value = to.value = ''; set(Object.assign({}, state, { dates: 'all', from: '', to: '' })); dates.focus(); },
      // quiet: the page says it on screen already, so the line is for screen readers only.
      say: function (text, quiet) {
        status.setAttribute('class', quiet ? 'sr-only' : 'p-note slice-status');
        if (status.textContent !== text) status.textContent = text;
      } };
  }

  /* ---------- a part of a page that follows the row ---------- */
  function notice(text, label, run) {
    return h('section', { class: 'card' }, h('div', { class: 'empty' }, h('p', { text: text }), h('button', { type: 'button', class: 'btn ghost small', text: label, onclick: run })));
  }
  function noChecks(line) { return notice(NO_CHECK, 'Show all dates', line.allDates); }
  function noAnswers(line) { return notice(noAnswersText(line.state()), 'Clear filters', line.clear); }
  function isUnmatched(data) { return !!(data && data.view && data.view.matched === false); }
  function tell(d, line, unmatched) {
    var state = line.state();
    if (nothing(d, state)) line.say(NO_CHECK, true);
    else if (unmatched && !older.has(d)) line.say(noAnswersText(state), true);
    else line.say(describe(d, state));
  }
  /* o: { row, what, shape, look, draw(data), blank(why), whole }. blank says that the numbers drawn before do not count any
     more: 'wait', 'failed' or 'none'. whole: draw() gets the data also when the last check has no answers for the choice, and gives false when it says so itself.
     side: a second part of the same page, which leaves the line under the row alone while it loads.
     read(state): a later choice always wins, whichever answer comes last. */
  function reader(d, slug, host, o) {
    var turn = 0;
    function blank(why) { if (o.blank) o.blank(why); }
    function put(data) {
      var unmatched = isUnmatched(data);
      CB.clear(host);
      if (unmatched && !o.whole) { blank('none'); host.appendChild(noAnswers(o.row)); } else if (o.draw(data) === false) unmatched = true;
      if (!o.side) tell(d, o.row, unmatched); else if (older.has(d)) o.row.say(OLDER);
    }
    function read(state) {
      var mine = ++turn, now = ready(d, slug, state);
      function current() { return mine === turn; }
      if (now) { put(now); return; }
      CB.clear(host);
      if (nothing(d, state)) { blank('none'); host.appendChild(noChecks(o.row)); tell(d, o.row); return; }
      blank('wait');
      if (!o.side) o.row.say('');
      CB.retry.load(host.appendChild(h('div', {})), { what: o.what, shape: o.shape, look: o.look, current: current,
        ask: function (again) {
          return load(d, slug, state, again).catch(function (error) { if (current()) blank('failed'); throw error; });
        },
        draw: function (data) { if (current()) put(data); } });
    }
    return { read: read };
  }

  CB.slice = { fresh: fresh, tools: tools, topics: topics, parse: parse, format: format, isDefault: isDefault, byDates: byDates, stateOf: stateOf,
    sinceWords: sinceWords, windowOf: windowOf, nothing: nothing, viewOf: viewOf, load: load, ready: ready, describe: describe, tell: tell, isUnmatched: isUnmatched, isOlder: function (d) { return older.has(d); },
    noAnswers: noAnswers, row: row, bar: function (d, slug, onChange) { return row(d, slug, onChange).node; }, reader: reader };
})();
