/* The cards of project Home, drawn the way they were in 0.5.22: three score cards with their trend lines, the "Needs your
   yes" queue, a big fall, "Suggested next", "What worked", the last 14 days and the rivals bars. home.js reads the project
   and puts the cards in place; the numbers come from CB.homeData (home-data.js), the queue from CB.homeQueue (home-queue.js)
   and the order of the work from CB.jobs (jobs.js). Every queue button is a link to the screen that does the real work:
   nothing is approved, sent or published from this file. */
(function () {
  'use strict';
  var CB = window.CB, h = CB.h, s = CB.s, HD = CB.homeData, HQ = CB.homeQueue;
  var uid = 0, DROPS_SHOWN = 3;
  var NEXT_SHOWN = 3, REVIEW_ALL_FROM = 2, BIG_HELP = 70;
  var GROUP_WORDS = { emails: ['email', 'emails'], fixes: ['fix', 'fixes'], connections: ['connection', 'connections'] };


  function link(slug, section, query, text, cls) {
    return h('a', { class: cls || 'ext', href: CB.nav.href(slug, section, query), text: text });
  }
  // "?" that opens a one-sentence explanation. Works by click, tap and keyboard (a real button).
  function helpTip(text, label) {
    var id = 'home-help-' + (++uid);
    var tip = h('p', { class: 'home-help-text', id: id, hidden: true, text: text });
    var btn = h('button', { type: 'button', class: 'home-help', 'aria-expanded': 'false', 'aria-controls': id,
      'aria-label': 'What is ' + label + '?', text: '?' });
    btn.addEventListener('click', function () {
      var open = btn.getAttribute('aria-expanded') !== 'true';
      btn.setAttribute('aria-expanded', String(open)); tip.hidden = !open;
    });
    btn.addEventListener('keydown', function (e) { if (e.key === 'Escape') { btn.setAttribute('aria-expanded', 'false'); tip.hidden = true; } });
    return { button: btn, text: tip };
  }
  // One chart for all three scores: the same height, zero at the bottom, the first and the last value with their dates
  // under it. Every check is a dot that says its own value on hover, and the whole line is spoken for screen readers.
  // The top of the chart sits a little above the highest value, in steps of a twentieth, and never past the most possible.
  var TREND_STEPS = 20, TREND_ROOM = 1.2;
  function trendTop(values, most) {
    var step = most / TREND_STEPS, high = Math.max.apply(null, values) * TREND_ROOM;
    return Math.min(most, Math.max(step, Math.ceil(high / step - 1e-9) * step));
  }
  function trendChart(sc) {
    var dates = sc.trendDates || [], pts = [], W = 120, H = 32;
    (sc.trend || []).forEach(function (v, i) {
      if (typeof v === 'number') pts.push({ v: v, value: sc.key === 'ai' ? Math.round(v * 100) + '%' : String(v), day: dates[i] ? CB.short(CB.days.saved(dates[i])) : '' });
    });
    if (pts.length < 2) return null;
    var step = W / (pts.length - 1), end = pts.length - 1, max = trendTop(pts.map(function (p) { return p.v; }), sc.max);
    var x = function (i) { return i * step; };
    var y = function (v) { return (3 + (1 - Math.max(0, Math.min(max, v)) / max) * (H - 6)).toFixed(1); };
    var said = function (p) { return (p.day ? p.day + ': ' : '') + p.value; };
    var d = pts.map(function (p, i) { return (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(p.v); }).join(' ');
    var svg = s('svg', { class: 'home-spark', viewBox: '0 0 ' + W + ' ' + H, role: 'img', preserveAspectRatio: 'none',
      'aria-label': sc.label + ' over the last ' + pts.length + ' checks. ' + pts.map(said).join(', ') },
      s('path', { class: 'home-spark-area', d: d + ' L' + W + ' ' + H + ' L0 ' + H + ' Z' }), s('path', { d: d }),
      pts.map(function (p, i) { return s('path', { class: i === end ? 'home-spark-end' : 'home-spark-pt', d: 'M' + x(i).toFixed(1) + ' ' + y(p.v) + 'l0 0' }); }),
      pts.map(function (p, i) {
        var left = Math.max(0, x(i) - step / 2), right = Math.min(W, x(i) + step / 2);
        return s('rect', { class: 'home-spark-hit', x: left.toFixed(1), y: '0', width: (right - left).toFixed(1), height: String(H) }, s('title', { text: said(p) }));
      }));
    var cap = function (p) { return h('span', {}, h('b', { text: p.value }), p.day ? ' ' + p.day : ''); };
    return h('figure', { class: 'home-trend' }, svg, h('figcaption', { class: 'home-trend-ends', 'aria-hidden': 'true' }, cap(pts[0]), cap(pts[end])));
  }
  function checking(slug) {
    try { return !!(CB.flows && CB.flows.pending && CB.flows.pending().some(function (x) { return x.project === slug; })); }
    catch (_) { return false; }
  }
  // Green and red are kept for a move bigger than chance.
  // "▲ 8 pts since last check" -> a short chip: the arrow shape plus the number. The full sentence stays in a title and for screen readers.
  // "Up 8 points since Dec 19": the change of the AI score in words, with the day of the check it is measured from.
  // Only what the data holds: the same points as the service counted, and no word about good or bad.
  function changeWords(sc, d) {
    if (sc.key !== 'ai' || !sc.change || !d) return '';
    var moved = CB.compare.since(d.snapshots), day = moved && moved.before && moved.before.saved_on, n = Math.abs(sc.change);
    return (sc.change > 0 ? 'Up ' : 'Down ') + n + (n === 1 ? ' point' : ' points') + (day ? ' since ' + CB.short(CB.days.saved(day)) : '');
  }
  function deltaChip(sc, d) {
    var full = sc.changeText || '', parts = full.split(' · ').map(function (t) { return t.replace(/ since last check$/, ''); })
      .filter(function (t) { return t && !/^of /.test(t) && !/ left$/.test(t); });
    var first = parts[0] || '', tone = sc.clear === false ? 'flat' : first.indexOf('▲') === 0 ? 'up' : first.indexOf('▼') === 0 ? 'down' : 'flat';
    var text = changeWords(sc, d) || parts.map(function (t) { return /^[▲▼] \d+$/.test(t) ? t + ' pts' : /^First/.test(t) ? 'First check' : t; }).join(' · ') || 'No change';
    var chip = h('span', { class: 'home-delta-chip tone-' + tone, title: full, 'aria-hidden': 'true', text: text });
    return h('span', { class: 'home-delta-wrap' }, chip, h('span', { class: 'sr-only', text: (sc.word ? sc.word + '. ' : '') + full }));
  }
  // The AI tools, one small bar each, inside the "AI recommends you" card. null when the last check has no per-tool rates.
  function engineBars(d, slug) {
    var snaps = (d && d.snapshots) || [], last = snaps[snaps.length - 1], be = last && !last.older_metric && last.by_engine || {};
    var keys = Object.keys(be).filter(function (k) { var v = be[k] && be[k].recommendation_share; return typeof v === 'number' && v >= 0 && v <= 1 && be[k].prompts !== 0 && be[k].judged !== 0; });
    if (!keys.length) return null;
    keys.sort(function (a, b) { return be[b].recommendation_share - be[a].recommendation_share; });
    return h('ul', { class: 'home-eng', 'aria-label': 'Recommended by each AI tool' }, keys.map(function (k) {
      var value = be[k].recommendation_share, name = CB.engine(k);
      return h('li', {}, h('a', { href: CB.nav.href(slug, 'answers'), title: name + ' ' + CB.pct(value), 'aria-label': name + ', ' + CB.pct(value) + ' recommendation share' },
        CB.logoTile(k, 'sm') || h('i', { class: 'dot ' + CB.ecls(k), 'aria-hidden': 'true' }), h('span', { class: 'home-eng-name', 'aria-hidden': 'true', text: name }),
        h('progress', { class: CB.ecls(k), value: String(value), max: '1', 'aria-hidden': 'true' }),
        h('span', { class: 'home-eng-val', 'aria-hidden': 'true', text: CB.pct(value) })));
    }));
  }
  function scoreCard(sc, slug, d) {
    var tip = helpTip(sc.help, sc.label.toLowerCase());
    var top = h('div', { class: 'home-score-top' }, h('h3', { text: sc.label }), tip.button);
    var card = h('section', { class: 'home-score' + (sc.has ? ' tone-' + sc.tone : ' is-empty'), 'aria-label': sc.label, 'data-tile': sc.key }, top, tip.text);
    if (!sc.has && sc.key === 'ai' && checking(slug)) {
      // The first AI check is running: a grey block where the number will stand, and one sentence that says when.
      card.classList.add('is-checking');
      card.append(h('p', { class: 'home-big muted-big' }, CB.partWait('Checking now…', 'number')),
        h('p', { class: 'home-delta', text: 'Your first number shows here when the AI check finishes.' }));
      return card;
    }
    if (!sc.has) {
      card.append(h('p', { class: 'home-big muted-big', text: sc.none || 'Not yet' }), h('p', { class: 'home-delta', text: sc.empty }));
      return card;
    }
    var value = sc.key === 'ai' ? sc.value + '%' : String(sc.value);
    var spark = trendChart(sc);
    card.append(
      h('div', { class: 'home-big-row' }, h('p', { class: 'home-big' }, value, sc.unit === '/100' ? h('small', { text: '/100' }) : sc.key === 'google' && sc.total ? h('small', { text: ' of ' + sc.total }) : null), deltaChip(sc, d)));
    if (sc.note) card.append(h('p', { class: 'home-score-note', text: sc.note }));
    var eng = sc.key === 'ai' ? engineBars(d, slug) : null;
    if (eng) { card.classList.add('has-engines'); card.append(eng); card.hasEngines = true; }
    if (spark) card.append(spark); // append(null) would print the word "null".
    else card.append(h('p', { class: 'home-trend-note', text: 'Your trend line starts after your next check.' }));
    return card;
  }
  // Where you stand against the most-named brand: one line under the rivals bars.
  function yardLine(y) {
    if (!y) return null;
    return h('p', { class: 'home-yard-text', title: 'Your name appears in ' + y.you + '% of answers, even when AI does not recommend you.', text: y.text });
  }

  /* ---------- "Needs your yes": the queue ---------- */
  function countPill(n, label) { return h('span', { class: 'hq-cnt', 'aria-label': label, text: String(n) }); }
  function rowMark(item, group) {
    var logo = item.logo && CB.logoTile ? CB.logoTile(item.logo, 'sm') : null;
    // A site gets a round letter, like the rivals and sites lists.
    if (item.site && CB.journey && CB.journey.badge) return CB.journey.badge(item.site, 'hq');
    return logo ? h('span', { class: 'hq-ic has-logo', 'aria-hidden': 'true' }, logo) : h('span', { class: 'hq-ic', 'aria-hidden': 'true' }, CB.icon(group.icon));
  }
  // quiet: a big fall above holds the one strong button of the page.
  function queueRow(item, group, slug, quiet) {
    var meta = [item.who ? 'Owner: ' + item.who : '', item.when ? (item.group === 'emails' ? 'Draft saved ' : 'Updated ') + CB.short(item.when) : ''].filter(Boolean).join(' · ');
    return h('li', { class: 'hq-item', 'data-queue-item': item.id },
      rowMark(item, group),
      h('div', { class: 'hq-body' },
        h('p', { class: 'hq-title', text: item.title }),
        item.where ? h('p', { class: 'hq-where', text: item.where }) : null,
        item.gain ? h('p', { class: 'hq-gain' }, CB.icon('trend'), h('span', { text: item.gain })) : null,
        meta ? h('p', { class: 'hq-meta', text: meta }) : null),
      h('a', { class: 'btn small hq-go' + (item.strong && !quiet ? '' : ' ghost'), href: CB.nav.href(slug, item.action.section, item.action.query),
        'aria-label': item.action.label + ': ' + item.title, text: item.action.label }));
  }
  // One row per group: letter tiles, the count and one button. More than one thing waiting folds the list behind a chevron.
  function queueGroup(group, slug, quiet) {
    var id = 'home-queue-' + group.key, listId = id + '-list', fold = group.items.length > 1;
    var list = h('ul', { class: 'hq-list', id: listId, hidden: fold }, group.items.map(function (item) { return queueRow(item, group, slug, quiet); }));
    var tiles = fold ? h('span', { class: 'hq-tiles', 'aria-hidden': 'true' }, group.items.slice(0, 3).map(function (item) { return rowMark(item, group); })) : null;
    var toggle = fold ? h('button', { type: 'button', class: 'hq-toggle', 'aria-expanded': 'false', 'aria-controls': listId,
      'aria-label': 'Show the ' + group.countLabel.replace(/ waiting$/, ''), title: 'Show the list' }, CB.icon('chev')) : null;
    if (toggle) toggle.addEventListener('click', function () {
      var open = toggle.getAttribute('aria-expanded') !== 'true';
      toggle.setAttribute('aria-expanded', String(open)); list.hidden = !open;
      toggle.setAttribute('aria-label', (open ? 'Hide the ' : 'Show the ') + group.countLabel.replace(/ waiting$/, ''));
    });
    return h('section', { class: 'hq-group' + (fold ? ' is-fold' : ''), 'aria-labelledby': id, 'data-queue-group': group.key },
      h('div', { class: 'hq-group-head' }, tiles || CB.icon(group.icon),
        h('h3', { id: id, text: group.label }), countPill(group.count, group.countLabel),
        group.reviewAll ? h('a', { class: 'btn tiny hq-all', href: CB.nav.href(slug, group.reviewAll.action.section, group.reviewAll.action.query),
          'aria-label': group.reviewAll.label + ' ' + group.label.toLowerCase() + ', starting with the first', text: group.reviewAll.label }) : null,
        toggle),
      list);
  }
  // Setup still open: the card must not say "All done". It names the next setup step and opens it,
  // the same way the "Your first week" card does (setup-card.js), so both always agree.
  function setupCard(card, st, slug, run, quiet) {
    var w = st.next.where, fill = h('i', {}), cls = 'btn small' + (quiet ? ' ghost' : '');
    fill.style.setProperty('--cb-setup-done', String(st.done / st.total));
    card.classList.add('is-done', 'is-setup');
    card.append(h('span', { class: 'hq-done-mark', 'aria-hidden': 'true' }, CB.icon('flag')),
      h('h2', { id: 'home-queue-h', text: 'Finish setup' }),
      h('p', { class: 'sub' }, 'Next: ', h('b', { text: st.next.label })),
      h('span', { class: 'cb-setup-bar', role: 'progressbar', 'aria-label': 'Setup progress', 'aria-valuemin': '0',
        'aria-valuemax': String(st.total), 'aria-valuenow': String(st.done), title: st.summary }, fill),
      w.run && run && run[w.run]
        ? h('button', { type: 'button', class: cls, text: 'Continue', onclick: run[w.run] })
        : h('a', { class: cls, href: CB.nav.href(slug, w.section || 'home', w.query), text: 'Continue' }));
  }
  // A read that failed is said out loud, with a way to read again. It never looks like "nothing waiting".
  function unreadNote(v, main) {
    var btn = h('button', { type: 'button', class: 'btn small' + (main && !v.falls.length ? '' : ' ghost'), text: 'Try again', onclick: function () {
      btn.disabled = true; btn.textContent = 'Reading again…'; v.retry();
    } });
    return h('div', { class: 'read-failed', role: 'alert' }, h('p', { text: HQ.unreadText(v.missed) }), btn);
  }
  // Nothing waiting: a calm card that says so, with what happened this week when the records say.
  // The tick shows only when every read worked and nothing went down.
  function doneCard(card, v) {
    var setup = CB.setupCard ? CB.setupCard.state(v.d, CB.hasProjectWork) : null, kind = HQ.emptyState(v.d, setup, v);
    if (kind === 'unread') { card.append(h('div', { class: 'card-top' }, h('h2', { id: 'home-queue-h', text: 'Could not check everything' })), unreadNote(v, true)); return; }
    // A fall, a small step back or a job to do: only what is true is said, and never "All done".
    if (kind === 'fell' || kind === 'dropped' || kind === 'todo') {
      card.append(h('div', { class: 'card-top' }, h('div', {}, h('h2', { id: 'home-queue-h', text: 'Waiting for you' }),
        h('p', { class: 'hq-where', text: ['Nothing is waiting for your yes.'].concat(kind === 'dropped' ? v.drops.slice(0, DROPS_SHOWN) : [], v.google || []).join(' ') }))));
      return;
    }
    if (kind === 'setup') {
      setupCard(card, setup, v.slug, v.run, v.falls.length > 0);
      if (v.missed.length) card.append(unreadNote(v));
      return;
    }
    var fresh = kind === 'fresh', said = HQ.weekSummary(v.rows);
    card.classList.add('is-done');
    card.append(h('span', { class: 'hq-done-mark', 'aria-hidden': 'true' }, CB.icon('check')),
      h('h2', { id: 'home-queue-h', text: fresh ? 'Nothing needs your yes yet' : 'All done' }),
      h('p', { class: 'sub', text: fresh ? 'Emails to approve and fixes to publish show up here as soon as they are ready.'
        : 'Nothing needs your yes right now.' + (said ? ' ' + said : '') + (v.google ? ' ' + v.google : '') }),
      h('button', { type: 'button', class: 'btn small ghost', onclick: v.openAsk }, CB.icon('spark'), h('span', { text: 'Ask what\u2019s next' })));
  }
  // v: {q, d, slug, rows, run, openAsk, missed, falls, drops, retry}
  function fillQueue(card, v) {
    var q = v.q, few = v.missed.some(function (op) { return HQ.FEEDS.indexOf(op) >= 0; }) ? 'At least ' : ''; // a part could not be read
    CB.clear(card); card.setAttribute('aria-busy', 'false'); card.classList.remove('is-done', 'is-setup');
    if (!q.total) { doneCard(card, v); return; }
    card.append(h('div', { class: 'card-top' }, h('div', {},
      h('h2', { id: 'home-queue-h', 'aria-label': 'Waiting for you (' + few.toLowerCase() + q.total + ')' }, 'Waiting for you', countPill(few + q.total, few + q.total + (q.total === 1 ? ' thing' : ' things') + ' waiting for your yes')),
      h('p', { class: 'sub', text: 'Every email waits for your yes, unless you turn on autopilot.' }))));
    if (v.missed.length) card.append(unreadNote(v));
    q.groups.forEach(function (group) { card.appendChild(queueGroup(group, v.slug, v.falls.length > 0)); });
    if (v.google) card.append(h('p', { class: 'hq-where hq-note', text: v.google }));
  }
  function queueCard() {
    return h('section', { class: 'card home-queue', 'aria-labelledby': 'home-queue-h', 'aria-busy': 'true' },
      h('h2', { id: 'home-queue-h', text: 'Waiting for you' }), CB.partWait('Checking what is waiting for you…'));
  }

  /* ---------- a big fall: the first card on the page (rules in home-data.js) ---------- */
  function fallsCard(falls, slug) {
    return h('section', { class: 'card home-queue home-falls', 'aria-labelledby': 'home-falls-h' },
      h('h2', { id: 'home-falls-h', text: falls.length === 1 ? 'A big fall' : falls.length + ' big falls' }),
      h('ul', { class: 'hq-list' }, falls.map(function (f, i) {
        return h('li', { class: 'hq-item', 'data-fall': f.key },
          h('span', { class: 'hq-ic', 'aria-hidden': 'true' }, CB.icon('alert')),
          h('div', { class: 'hq-body' }, h('p', { class: 'hq-title', text: f.title }),
            h('p', { class: 'hq-where', text: f.text + (f.date ? ' ' + (f.dated || 'Checked') + ' ' + CB.short(CB.days.saved(f.date)) + '.' : '') })),
          h('a', { class: 'btn small hq-go' + (i ? ' ghost' : ''), href: CB.nav.href(slug, f.action.section), 'aria-label': f.action.label + ': ' + f.title, text: f.action.label }));
      })));
  }

  /* ---------- "Suggested next": the other recommendations, kept quiet under the queue ---------- */
  // How much it helps as three dots, and how long it takes as a clock chip. The words stay for screen readers and on hover.
  function impact(help) {
    var n = help === 'Big help' ? 3 : help === 'Some help' ? 2 : 1;
    return h('span', { class: 'home-dots', title: help }, [1, 2, 3].map(function (i) { return h('i', { class: i <= n ? 'on' : '', 'aria-hidden': 'true' }); }),
      h('span', { class: 'sr-only', text: help }));
  }
  function timeChip(time) {
    var m = /^(\d+)\s*min/.exec(String(time || ''));
    return h('span', { class: 'home-chip home-time', title: time }, CB.icon('clock'), h('span', { 'aria-hidden': 'true', text: m ? m[1] + 'm' : time }), h('span', { class: 'sr-only', text: time }));
  }
  function nextItem(item, i, ctx) {
    var a = item.action, main;
    if (a.run && ctx.run[a.run]) main = h('button', { type: 'button', class: 'btn small ghost', text: a.label, onclick: ctx.run[a.run] });
    else main = h('a', { class: 'btn small ghost', href: CB.nav.href(ctx.slug, a.section || 'home', a.query), text: a.label });
    return h('li', { class: 'home-next-item' },
      h('span', { class: 'home-next-n', 'aria-hidden': 'true', text: String(i + 1) }),
      h('div', { class: 'home-next-body' },
        h('h3', { text: item.title }), item.text ? h('p', { text: item.text }) : null,
        h('div', { class: 'home-chips' }, impact(item.help), item.time ? timeChip(item.time) : null)),
      h('div', { class: 'home-next-go' }, main));
  }
  function nextCard(ctx) {
    var listEl = h('ol', { class: 'home-next-list', 'aria-busy': 'true' }, h('li', {}, CB.partWait('Picking your next steps…')));
    // No count here: these steps mix to-dos, ideas and alarms, and the To-do page counts each of them on its own.
    var card = h('section', { class: 'card home-next', 'aria-labelledby': 'home-next-h' },
      h('div', { class: 'card-top' }, h('div', {}, h('h2', { id: 'home-next-h', text: 'Suggested next' }),
        h('p', { class: 'sub', text: 'Picked from all your checks. Ranked by how much each one helps.' })),
        h('div', { class: 'tools' }, link(ctx.slug, 'todo', '', 'See all to-dos'))), listEl);
    card.fill = function (next) {
      CB.clear(listEl); listEl.setAttribute('aria-busy', 'false');
      if (!next.top.length) listEl.appendChild(h('li', { class: 'muted', text: 'Nothing to suggest right now.' }));
      next.top.forEach(function (item, i) { listEl.appendChild(nextItem(item, i, ctx)); });
    };
    return card;
  }

  /* ---------- "What worked" and "This week" ---------- */
  function workedStrip(w) {
    return h('section', { class: 'home-worked tone-' + w.tone, 'aria-label': w.label },
      h('span', { class: 'home-worked-mark', 'aria-hidden': 'true' }, CB.icon(w.tone === 'up' ? 'check' : w.tone === 'down' ? 'alert' : 'trend')),
      h('div', { class: 'home-worked-body' },
        h('p', { class: 'home-worked-text' }, h('strong', { text: w.label }), h('span', { class: 'sr-only', text: ': ' + w.text }),
          h('span', { class: 'home-worked-what', 'aria-hidden': 'true', text: w.marks.length === 1 ? w.marks[0].text : w.marks.length + ' changes you logged' })),
        w.marks.length > 1 ? h('ul', { class: 'home-worked-marks' }, w.marks.map(function (m) { return h('li', { text: CB.short(m.date) + ': ' + m.text }); })) : null,
        h('details', { class: 'home-worked-why' }, h('summary', { 'aria-label': 'Is this proof?', title: 'Is this proof?', text: 'i' }), h('p', { class: 'home-worked-note', text: w.caution }))),
      h('p', { class: 'home-worked-move', 'aria-hidden': 'true' }, h('span', { text: w.from + '%' }), CB.icon('arrow-right'), h('b', { text: w.to + '%' })));
  }
  // A strip of the last 14 days (shape and colour: a tick when something was saved, a bar for a failed check, a dash for nothing)
  // and only the latest line as text. Every day has its own words for screen readers.
  function weekCard(rows, days) {
    var latest = rows[0];
    return h('section', { class: 'card home-week', 'aria-labelledby': 'home-week-h' },
      h('div', { class: 'card-top' }, h('div', {}, h('h2', { id: 'home-week-h', text: 'Last 14 days' }),
        h('p', { class: 'sub', text: 'A tick means something was saved. A red mark means a check failed.' })),
        h('div', { class: 'tools' }, h('a', { class: 'ext', href: '#/activity', text: 'See all' }))),
      h('ul', { class: 'home-strip', 'aria-label': 'Last 14 days' }, days.map(function (day) {
        var said = CB.short(day.day) + ': ' + day.label;
        return h('li', { class: 'home-strip-day is-' + day.state, title: said }, h('span', { class: 'sr-only', text: said }));
      })),
      h('ul', { class: 'home-week-list' }, h('li', { class: latest.tone ? 'tone-' + latest.tone : null },
        latest.who ? h('span', { class: 'home-week-who', text: latest.who }) : null,
        h('span', { class: 'home-week-text', text: latest.text }),
        h('time', { class: 'home-week-at', datetime: new Date(latest.at).toISOString(), text: CB.short(latest.day) }))));
  }

  function rivalsCard(d, slug) {
    var rv = HD.rivals(d);
    var card = h('section', { class: 'card home-rivals', 'aria-labelledby': 'home-rivals-h' },
      h('div', { class: 'card-top' }, h('div', {}, h('h2', { id: 'home-rivals-h', text: 'How often AI names you and your rivals' }),
        h('p', { class: 'sub', text: rv ? 'Share of answers that name each brand' + (rv.round ? ' · ' + CB.short(rv.round) : '') + '.' : '' }))));
    if (!rv) {
      card.appendChild(h('p', { class: 'muted', text: 'Your rivals show here after your first AI check names them.' }));
      return card;
    }
    var bars = h('ul', { class: 'home-bars' });
    rv.rows.forEach(function (r) {
      bars.appendChild(h('li', { class: 'home-bar' + (r.you ? ' me' : '') },
        // Two lines, then cut: the full name stays on hover. The spoken "(you)" is kept inside the cell, so a long name never widens the page.
        h('span', { class: 'home-bar-name', title: r.name }, r.name, r.you ? h('span', { class: 'sr-only', text: ' (you)' }) : null),
        CB.bar({ cls: 'home-bar-track', fillCls: 'home-bar-fill', width: CB.compare.barWidth(r.share) }), // the plain bar of the chart set (charts.js)
        h('span', { class: 'home-bar-val', text: CB.pct(r.share) })));
    });
    card.append(bars);
    var yl = yardLine(HQ.yardstick(d)); if (yl) card.append(yl);
    // Full view: pick one rival and see you against them (full-ui.js). Left out when the project has no rivals saved.
    var cmp = CB.fullUI ? CB.fullUI.compare(d, slug) : null;
    if (cmp) card.append(cmp);
    card.append(link(slug, CB.hasProjectWork ? 'competitors' : 'questions', '', CB.hasProjectWork ? 'See all your rivals →' : 'See your questions →'));
    return card;
  }

  /* ---------- what the lists of 0.5.23 hold, in the shape these cards draw ---------- */
  // The queue with a spoken count for each group, "Review all N" from two rows, and one strong button: the first row.
  function dress(q) {
    return Object.assign({}, q, { groups: q.groups.map(function (g, gi) {
      var words = GROUP_WORDS[g.key] || ['thing', 'things'];
      var items = g.items.map(function (item, i) { return Object.assign({}, item, { strong: gi === 0 && i === 0 }); });
      return Object.assign({}, g, { items: items, countLabel: items.length + ' ' + words[items.length === 1 ? 0 : 1] + ' waiting',
        // Opens the first row. It never approves, sends or publishes in bulk.
        reviewAll: items.length >= REVIEW_ALL_FROM ? { label: 'Review all ' + items.length, action: items[0].action } : null });
    }) });
  }
  // How long a job takes, where that is known: the same minutes these rows showed before.
  function minutes(job) {
    var run = job.action && job.action.run;
    if (run === 'checkSite') return '1 min';
    if (run || /^(yes|due|again|schedule)$/.test(job.id || '')) return '2 min';
    if (/^alert-/.test(job.id || '')) return '10 min';
    return job.id === 'setup-questions' ? '5 min' : '';
  }
  // The jobs of CB.jobs as rows of "Suggested next". A fall and trouble with the automatic checks have their own card above.
  function suggested(plan) {
    var all = (plan.all || []).filter(function (job) { return !/^(fall-|schedule$)/.test(job.id || ''); });
    return { total: all.length, top: all.slice(0, NEXT_SHOWN).map(function (job) {
      return { title: job.title, text: job.why || '', proof: job.proof || [], action: job.action,
        help: job.kind === 'alarm' || job.kind === 'setup' || (job.score || 0) >= BIG_HELP ? 'Big help' : 'Some help',
        time: minutes(job) };
    }) };
  }
  // Trouble with the automatic checks: above everything else, like a big fall.
  function checksCard(slug, entry, opts) {
    var t = entry && CB.settingsModels.health(entry);
    if (!t) return null;
    return h('section', { class: 'card home-queue home-falls home-checks', 'aria-labelledby': 'home-checks-h' },
      h('h2', { id: 'home-checks-h', text: 'Automatic checks' }),
      h('ul', { class: 'hq-list' }, h('li', { class: 'hq-item', 'data-health': t.state },
        h('span', { class: 'hq-ic', 'aria-hidden': 'true' }, CB.icon('alert')),
        h('div', { class: 'hq-body' }, h('p', { class: 'hq-title', text: t.label }), h('p', { class: 'hq-where', text: t.reason })),
        h('div', { class: 'sched-acts' }, CB.scheduleHealth.buttons(slug, entry, opts)))));
  }

  /* ---------- how often each AI tool recommends you: for a project whose score card has no bars yet ---------- */
  // ctx: {card, empty} of app.js and run.aiCheck. Each row opens AI answers for that one tool.
  function engineBoard(last, slug, d, ctx) {
    function measured(v) { return typeof v === 'number' && Number.isFinite(v); }
    function rate(v) { return measured(v) && v >= 0 && v <= 1; }
    if (!last) {
      // Quiet: the one strong button of the page is the next step above, or "Run AI check" in the header.
      var start = h('button', { type: 'button', class: 'btn ghost', onclick: function () { if (ctx.run.aiCheck) ctx.run.aiCheck(); } },
        CB.journey.icon('spark', 'jr-icon sm'), h('span', { text: 'Run AI check' }));
      return ctx.card('Recommendation by AI tool', 'How often each AI assistant recommends you.', h('div', {},
        h('div', { class: 'engine-preview', 'aria-label': 'AI assistants Citebase can check' }, CB.ENGINES.map(function (e) {
          return h('span', {}, CB.logoTile(e[0], 'sm') || h('i', { class: 'dot ' + CB.ecls(e[0]), 'aria-hidden': 'true' }), CB.engine(e[0]));
        })), h('p', { class: 'note', text: 'Your first AI check fills this in. You see the questions before anything runs.' }), start));
    }
    var be = !last.older_metric && last.by_engine || {};
    var keys = Object.keys(be).filter(function (k) { return rate(be[k].recommendation_share) && be[k].prompts !== 0 && be[k].judged !== 0; });
    if (!keys.length) {
      var seen = last.context || {};
      keys = Object.keys(seen).filter(function (k) { return measured(seen[k].answers); });
      if (!keys.length) return ctx.empty('Recommendation by AI tool', 'This AI check has no current rates per AI tool.');
      return ctx.card('Answers checked', 'Saved answers per AI tool in the latest AI check.', CB.barChart({ aria: 'Answers per AI tool', labelWidth: 160,
        items: keys.map(function (k) { return { label: CB.engine(k), value: seen[k].answers, cls: CB.ecls(k) }; }) }));
    }
    keys.sort(function (a, b) { return be[b].recommendation_share - be[a].recommendation_share; });
    return ctx.card('Recommendation by AI tool', 'Select an AI tool to explore its saved checks.',
      h('ul', { class: 'engine-readings' }, keys.map(function (k) {
        var value = be[k].recommendation_share;
        return h('li', {}, h('a', { href: CB.nav.href(slug, 'answers', 'tool=' + encodeURIComponent(k)), 'aria-label': CB.engine(k) + ', ' + CB.pct(value) + ' recommendation share' },
          h('span', { class: 'engine-reading-name' }, CB.logoTile(k, 'sm'), CB.engine(k)),
          h('progress', { class: CB.ecls(k), value: String(value), max: '1', 'aria-hidden': 'true' }),
          h('span', { class: 'engine-value', text: CB.pct(value) }), h('span', { class: 'engine-arrow', 'aria-hidden': 'true', text: '→' })));
      })));
  }

  /* On a phone the AI score stands first, then what waits for a yes. The card is moved in the page itself and not only
     drawn elsewhere, so the Tab key and a screen reader meet the parts in the order they are seen. It goes back among
     the scores when the screen gets wide. Only a score with a number moves: a project with no AI check yet starts with
     its setup steps. phone: the answer of matchMedia for the width of a phone.
     One Home listens for a change of width, the one drawn last: the listener of the Home before it is taken away
     first, so a Home that was drawn again or left is not kept in memory by it. */
  var listening = null;
  function phoneFirst(card, first, scores, phone) {
    if (listening) { listening.phone.removeEventListener('change', listening.turned); listening = null; }
    if (!card || !phone || card.classList.contains('is-empty')) return;
    function place() {
      var home = phone.matches ? first : scores;
      if (card.parentNode === home) return;
      var held = card.contains && card.contains(document.activeElement) ? document.activeElement : null; // a part that is moved loses the keyboard
      home.insertBefore(card, home.firstChild);
      if (held) held.focus();
    }
    function turned() {
      if (card.isConnected !== false) { place(); return; }
      phone.removeEventListener('change', turned); // Home was left: nothing is kept
      if (listening && listening.turned === turned) listening = null;
    }
    place();
    phone.addEventListener('change', turned);
    listening = { phone: phone, turned: turned };
  }

  CB.homeCards = { engineBoard: engineBoard, scoreCard: scoreCard, rivalsCard: rivalsCard, queueCard: queueCard, fillQueue: fillQueue, fallsCard: fallsCard, checksCard: checksCard,
    nextCard: nextCard, workedStrip: workedStrip, weekCard: weekCard, dress: dress, suggested: suggested, phoneFirst: phoneFirst };
})();
