/* Project Home: the week in one sentence, the "Needs your yes" queue, three scores, a quiet "Suggested next" list,
   "What worked", "This week" and rivals. Setup and first-week steps live in one card (setup-card.js): in the sidebar
   on wide screens and here, after the queue, on phones. Numbers come from CB.homeData (home-data.js); the queue and story blocks from CB.homeQueue
   (home-queue.js). Every queue button is a link to the screen that does the real work: nothing is approved, sent or
   published from this file. ctx from app.js: {go(section, query), run: {checkSite, aiCheck}, more(host), badges(counts)}. */
(function () {
  'use strict';
  var CB = window.CB, h = CB.h, s = CB.s, HD = CB.homeData, HQ = CB.homeQueue;
  var uid = 0;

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
  function sparkline(values, max, label) {
    var pts = values.filter(function (v) { return typeof v === 'number'; });
    if (pts.length < 2) return null;
    var W = 120, H = 32, step = W / (pts.length - 1);
    var y = function (v) { return 3 + (1 - Math.max(0, Math.min(max, v)) / max) * (H - 6); };
    var d = pts.map(function (v, i) { return (i ? 'L' : 'M') + (i * step).toFixed(1) + ' ' + y(v).toFixed(1); }).join(' ');
    return s('svg', { class: 'home-spark', viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': label, preserveAspectRatio: 'none' },
      s('path', { class: 'home-spark-area', d: d + ' L' + W + ' ' + H + ' L0 ' + H + ' Z' }), s('path', { d: d }), s('path', { class: 'home-spark-end', d: 'M' + W + ' ' + y(pts[pts.length - 1]) + 'l0 0' }));
  }
  function checking(slug) {
    try { return !!(CB.flows && CB.flows.pending && CB.flows.pending().some(function (x) { return x.project === slug; })); }
    catch (_) { return false; }
  }
  // "▲ 8 pts since last check" -> a short chip: the arrow shape plus the number. The full sentence stays in a title and for screen readers.
  function deltaChip(sc) {
    var full = sc.changeText || '', parts = full.split(' · ').map(function (t) { return t.replace(/ since last check$/, ''); })
      .filter(function (t) { return t && !/^of /.test(t) && !/ left$/.test(t); });
    var first = parts[0] || '', tone = first.indexOf('▲') === 0 ? 'up' : first.indexOf('▼') === 0 ? 'down' : 'flat';
    var text = parts.map(function (t) { return /^[▲▼] \d+$/.test(t) ? t + ' pts' : /^First/.test(t) ? 'First check' : t; }).join(' · ') || 'No change';
    var chip = h('span', { class: 'home-delta-chip tone-' + tone, title: full, 'aria-hidden': 'true', text: text });
    return h('span', { class: 'home-delta-wrap' }, chip, h('span', { class: 'sr-only', text: (sc.word ? sc.word + '. ' : '') + full }));
  }
  // The AI tools, one small bar each, inside the "AI recommends you" card. null when the last check has no per-tool rates.
  function engineBars(d, slug) {
    var snaps = (d && d.snapshots) || [], last = snaps[snaps.length - 1], be = last && !last.older_metric && last.by_engine || {};
    var keys = Object.keys(be).filter(function (k) { var v = be[k] && be[k].recommendation_share; return typeof v === 'number' && v >= 0 && v <= 1 && be[k].prompts !== 0; });
    if (!keys.length) return null;
    keys.sort(function (a, b) { return be[b].recommendation_share - be[a].recommendation_share; });
    return h('ul', { class: 'home-eng', 'aria-label': 'Recommended by each AI tool' }, keys.map(function (k) {
      var value = be[k].recommendation_share, name = CB.engine(k);
      return h('li', {}, h('a', { href: CB.nav.href(slug, 'answers'), title: name + ' ' + CB.pct(value), 'aria-label': name + ', ' + CB.pct(value) + ' recommendation share' },
        CB.logoTile(k, 'sm') || h('span', { class: 'home-eng-name', text: name }),
        h('progress', { class: CB.ecls(k), value: String(value), max: '1', 'aria-hidden': 'true' }),
        h('span', { class: 'home-eng-val', 'aria-hidden': 'true', text: CB.pct(value) })));
    }));
  }
  function scoreCard(sc, slug, d) {
    var tip = helpTip(sc.help, sc.label.toLowerCase());
    var top = h('div', { class: 'home-score-top' }, h('h3', { text: sc.label }), tip.button);
    var card = h('section', { class: 'home-score' + (sc.has ? ' tone-' + sc.tone : ' is-empty'), 'aria-label': sc.label }, top, tip.text);
    if (!sc.has && sc.key === 'ai' && checking(slug)) {
      // The first AI check is running: say so in words, never an empty chart.
      card.classList.add('is-checking');
      card.append(h('p', { class: 'home-big muted-big', text: 'Checking now…' }),
        h('p', { class: 'home-delta', text: 'Your first number shows here when the AI check finishes.' }));
      return card;
    }
    if (!sc.has) {
      card.append(h('p', { class: 'home-big muted-big', text: 'Not yet' }), h('p', { class: 'home-delta', text: sc.empty }));
      return card;
    }
    var value = sc.key === 'ai' ? sc.value + '%' : String(sc.value);
    var spark = sparkline(sc.trend || [], sc.max, sc.label + ' over the last checks');
    card.append(
      h('div', { class: 'home-big-row' }, h('p', { class: 'home-big' }, value, sc.unit === '/100' ? h('small', { text: '/100' }) : null), deltaChip(sc)));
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
  function queueRow(item, group, slug) {
    var meta = [item.who ? 'Owner: ' + item.who : '', item.when ? (item.group === 'emails' ? 'Draft saved ' : 'Updated ') + CB.short(item.when) : ''].filter(Boolean).join(' · ');
    return h('li', { class: 'hq-item', 'data-queue-item': item.id },
      rowMark(item, group),
      h('div', { class: 'hq-body' },
        h('p', { class: 'hq-title', text: item.title }),
        item.where ? h('p', { class: 'hq-where', text: item.where }) : null,
        item.gain ? h('p', { class: 'hq-gain' }, CB.icon('trend'), h('span', { text: item.gain })) : null,
        meta ? h('p', { class: 'hq-meta', text: meta }) : null),
      h('a', { class: 'btn small hq-go' + (item.strong ? '' : ' ghost'), href: CB.nav.href(slug, item.action.section, item.action.query),
        'aria-label': item.action.label + ': ' + item.title, text: item.action.label }));
  }
  // One row per group: letter tiles, the count and one button. More than one thing waiting folds the list behind a chevron.
  function queueGroup(group, slug) {
    var id = 'home-queue-' + group.key, listId = id + '-list', fold = group.items.length > 1;
    var list = h('ul', { class: 'hq-list', id: listId, hidden: fold }, group.items.map(function (item) { return queueRow(item, group, slug); }));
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
  function setupCard(card, st, slug, run) {
    var w = st.next.where, fill = h('i', {});
    fill.style.setProperty('--cb-setup-done', String(st.done / st.total));
    card.classList.add('is-done', 'is-setup');
    card.append(h('span', { class: 'hq-done-mark', 'aria-hidden': 'true' }, CB.icon('flag')),
      h('h2', { id: 'home-queue-h', text: 'Finish setup' }),
      h('p', { class: 'sub' }, 'Next: ', h('b', { text: st.next.label })),
      h('span', { class: 'cb-setup-bar', role: 'progressbar', 'aria-label': 'Setup progress', 'aria-valuemin': '0',
        'aria-valuemax': String(st.total), 'aria-valuenow': String(st.done), title: st.summary }, fill),
      w.run && run && run[w.run]
        ? h('button', { type: 'button', class: 'btn small', text: 'Continue', onclick: run[w.run] })
        : h('a', { class: 'btn small', href: CB.nav.href(slug, w.section || 'home', w.query), text: 'Continue' }));
  }
  // Nothing waiting: a calm card that says so, with what happened this week when the records say.
  function doneCard(card, d, rows, openAsk, slug, run) {
    var setup = CB.setupCard ? CB.setupCard.state(d, CB.hasProjectWork) : null, kind = HQ.emptyState(d, setup);
    if (kind === 'setup') { setupCard(card, setup, slug, run); return; }
    var fresh = kind === 'fresh', said = HQ.weekSummary(rows);
    card.classList.add('is-done');
    card.append(h('span', { class: 'hq-done-mark', 'aria-hidden': 'true' }, CB.icon('check')),
      h('h2', { id: 'home-queue-h', text: fresh ? 'Nothing needs your yes yet' : 'All done' }),
      h('p', { class: 'sub', text: fresh ? 'Emails to approve and fixes to publish show up here as soon as they are ready.'
        : 'Nothing needs your yes right now.' + (said ? ' ' + said : '') }),
      h('button', { type: 'button', class: 'btn small ghost', onclick: openAsk }, CB.icon('spark'), h('span', { text: 'Ask what\u2019s next' })));
  }
  function fillQueue(card, q, d, slug, rows, openAsk, run) {
    CB.clear(card); card.setAttribute('aria-busy', 'false');
    if (!q.total) { doneCard(card, d, rows, openAsk, slug, run); return; }
    card.append(h('div', { class: 'card-top' }, h('div', {},
      h('h2', { id: 'home-queue-h' }, 'Needs your yes', countPill(q.total, q.total + (q.total === 1 ? ' thing' : ' things') + ' waiting for your yes')),
      h('p', { class: 'sub', text: 'Nothing is sent or published until you click.' }))));
    q.groups.forEach(function (group) { card.appendChild(queueGroup(group, slug)); });
  }
  function queueCard() {
    return h('section', { class: 'card home-queue', 'aria-labelledby': 'home-queue-h', 'aria-busy': 'true' },
      h('h2', { id: 'home-queue-h', text: 'Needs your yes' }), h('p', { class: 'muted', text: 'Checking what is waiting for you…' }));
  }

  /* ---------- "Suggested next": the other recommendations, kept quiet under the queue ---------- */
  function chip(text, cls) { return h('span', { class: 'home-chip' + (cls ? ' ' + cls : ''), text: text }); }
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
        h('div', { class: 'home-chips' }, impact(item.help), timeChip(item.time), CB.money.isPaid(item.cost) ? chip(item.cost, 'paid') : null)),
      h('div', { class: 'home-next-go' }, main));
  }
  function nextCard(ctx) {
    var listEl = h('ol', { class: 'home-next-list', 'aria-busy': 'true' }, h('li', { class: 'muted', text: 'Picking your next steps…' }));
    var count = h('span', { class: 'muted home-count' });
    var card = h('section', { class: 'card home-next', 'aria-labelledby': 'home-next-h' },
      h('div', { class: 'card-top' }, h('div', {}, h('h2', { id: 'home-next-h', text: 'Suggested next' }),
        h('p', { class: 'sub', text: 'Picked from all your checks. Ranked by how much each one helps.' })),
        h('div', { class: 'tools' }, count, link(ctx.slug, 'todo', '', 'See all to-dos'))), listEl);
    card.fill = function (next) {
      CB.clear(listEl); listEl.setAttribute('aria-busy', 'false');
      next.top.forEach(function (item, i) { listEl.appendChild(nextItem(item, i, ctx)); });
      if (next.total > next.top.length) count.textContent = next.top.length + ' of ' + next.total + ' to-dos';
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
      h('div', { class: 'card-top' }, h('div', {}, h('h2', { id: 'home-week-h', text: 'This week' }),
        h('p', { class: 'sub', text: 'The last 14 days. A tick means something was saved. A red mark means a check failed.' })),
        h('div', { class: 'tools' }, h('a', { class: 'ext', href: '#/activity', text: 'See all' }))),
      h('ul', { class: 'home-strip', 'aria-label': 'Last 14 days' }, days.map(function (day) {
        var said = CB.short(day.day) + ': ' + day.label;
        return h('li', { class: 'home-strip-day is-' + day.state, title: said }, h('span', { class: 'sr-only', text: said }));
      })),
      h('ul', { class: 'home-week-list' }, h('li', { class: latest.tone ? 'tone-' + latest.tone : null },
        latest.who ? h('span', { class: 'home-week-who', text: latest.who }) : null,
        h('span', { class: 'home-week-text', text: latest.text }),
        h('time', { class: 'home-week-at', datetime: new Date(latest.at).toISOString(), text: CB.short(new Date(latest.at).toISOString().slice(0, 10)) }))));
  }

  /* ---------- "Ask your assistant": ready prompts to copy ---------- */
  function askSheet(list) {
    var body = h('div', {}, h('p', { class: 'sub', text: 'Pick one to copy it, then paste it into your AI assistant.' }),
      h('ul', { class: 'home-ask-list' }, list.map(function (p) {
        var row = h('button', { type: 'button', class: 'home-ask-row', 'data-prompt': p.key },
          h('span', { class: 'hq-ic', 'aria-hidden': 'true' }, CB.icon(p.icon)),
          h('span', { class: 'home-ask-body' }, h('span', { class: 'home-ask-title', text: p.title }), h('span', { class: 'home-ask-text', text: p.prompt })),
          h('span', { class: 'home-ask-copy' }, CB.icon('copy'), h('span', { text: 'Copy' })));
        row.addEventListener('click', function () { CB.flows.copy(p.prompt, null, 'Copied. Paste it into your AI assistant.'); });
        return h('li', {}, row);
      })),
      h('p', { class: 'note', text: 'A prompt only prepares things. Nothing is sent or published until you click yes here.' }));
    CB.flows.dialog('Ask your assistant', body, [{ label: 'Close', ghost: true }]);
  }

  function rivalsCard(d, slug) {
    var rv = HD.rivals(d);
    var card = h('section', { class: 'card home-rivals', 'aria-labelledby': 'home-rivals-h' },
      h('div', { class: 'card-top' }, h('div', {}, h('h2', { id: 'home-rivals-h', text: 'You vs rivals in AI answers' }),
        h('p', { class: 'sub', text: rv ? 'Share of answers that name each brand' + (rv.round ? ' · ' + CB.short(rv.round) : '') + '.' : '' }))));
    if (!rv) {
      card.appendChild(h('p', { class: 'muted', text: 'Your rivals show here after your first AI check names them.' }));
      return card;
    }
    var bars = h('ul', { class: 'home-bars' });
    rv.rows.forEach(function (r) {
      var fill = h('span', { class: 'home-bar-fill' });
      fill.style.width = Math.max(2, Math.round(r.share * 100)) + '%';
      bars.appendChild(h('li', { class: 'home-bar' + (r.you ? ' me' : '') },
        h('span', { class: 'home-bar-name' }, r.name, r.you ? h('span', { class: 'sr-only', text: ' (you)' }) : null),
        h('span', { class: 'home-bar-track', 'aria-hidden': 'true' }, fill),
        h('span', { class: 'home-bar-val', text: CB.pct(r.share) })));
    });
    card.append(bars);
    var yl = yardLine(HQ.yardstick(d)); if (yl) card.append(yl);
    // Full view: pick one rival and see you against them (full-ui.js). Left out when the project has no rivals saved.
    var cmp = CB.fullUI ? CB.fullUI.compare(d, slug) : null;
    if (cmp) card.append(cmp);
    card.append(link(slug, CB.hasProjectWork ? 'competitors' : 'questions', '', 'See which questions you lose →'));
    return card;
  }

  /* ---------- loading: every read is soft, so one missing source never blanks Home ---------- */
  function soft(slug, op, data) { return CB.work(slug, op, data || {}).catch(function () { return null; }); }
  function connected(read) {
    if (!read) return Promise.resolve(null);
    return Promise.resolve().then(read).then(function (st) { return st && st.configured !== false && !st.error ? !!st.connected : null; }, function () { return null; });
  }
  // Asked only when an approved email is waiting to be sent. The sample project has no mail connection.
  function mailState(slug, queue) {
    if (!queue || !Array.isArray(queue.to_send) || !queue.to_send.length) return Promise.resolve(null);
    if (CB.demo) return Promise.resolve({ gmail: false, outlook: false });
    var gmail = CB.googleUI && CB.googleUI.gmail, outlook = CB.outlookUI;
    return Promise.all([connected(gmail && function () { return gmail.status(slug); }), connected(outlook && function () { return outlook.state(slug); })])
      .then(function (r) { return { gmail: r[0], outlook: r[1] }; });
  }
  function hasSearchData(report) { return !!report && ((report.rows || []).length > 0 || (report.daily || []).length > 0 || report.clicks != null); }
  // true only when the Google page was read and is empty; undefined when that is not known.
  function gscEmpty(d, research) {
    if (!CB.googleUI) return undefined;
    if (CB.demo) return CB.searchSample ? !hasSearchData(CB.searchSample(d)) : undefined;
    return research ? !hasSearchData(research.first_party && research.first_party.gsc) : undefined;
  }
  // The reads the queue is built from. lean: skip the prospect details (enough for the menu counts).
  function loadQueue(slug, d, lean) {
    if (!CB.hasProjectWork) return Promise.resolve({ projectWork: false });
    return Promise.all([soft(slug, 'outreach_queue'), lean ? null : soft(slug, 'prospects_list'), soft(slug, 'actions_list'), soft(slug, 'research_get')]).then(function (r) {
      return mailState(slug, r[0]).then(function (mail) {
        return { projectWork: true, queue: r[0], prospects: r[1] && Array.isArray(r[1].prospects) ? r[1].prospects : null,
          actions: r[2] && Array.isArray(r[2].actions) ? r[2].actions : null, research: r[3], mail: mail, gscEmpty: gscEmpty(d, r[3]) };
      });
    });
  }
  function runs() {
    if (!CB.pages || !CB.pages.citebaseRuns) return Promise.resolve(null);
    return Promise.resolve().then(function () { return CB.pages.citebaseRuns(100); }).catch(function () { return null; });
  }
  // Saved automatic checks, for the first-week card. null when the list cannot be read.
  function schedules(slug) {
    if (!CB.hasProjectWork) return Promise.resolve(null);
    return soft(slug, 'schedule_list').then(function (r) { return r && Array.isArray(r.schedules) ? r.schedules : null; });
  }
  function load(slug, d) {
    var extra = CB.hasProjectWork ? [soft(slug, 'project_focus', { limit: 20 }), soft(slug, 'alerts_list')] : [null, null];
    // The projects list (already loaded for the project switcher) says which runs belong to this project.
    var row = CB.history().then(function (r) { return (r.projects || []).find(function (p) { return p.project === slug; }) || null; }, function () { return null; });
    return Promise.all([loadQueue(slug, d), extra[0], extra[1], runs(), row, schedules(slug)]).then(function (r) {
      return Object.assign({}, r[0], { focus: r[1], alerts: r[2], runs: r[3], project: r[4], schedules: r[5] });
    });
  }
  // Menu counts for pages other than Home (app.js asks once per opened project).
  function counts(slug, d) { return loadQueue(slug, d, true).then(function (src) { return HQ.queue(d, src).counts; }); }
  // The same for the sidebar on pages other than Home: the menu counts plus what the first-week card needs.
  function side(slug, d) {
    return Promise.all([loadQueue(slug, d, true), schedules(slug)]).then(function (r) {
      var src = Object.assign({}, r[0], { schedules: r[1] });
      return { counts: HQ.queue(d, src).counts, src: src };
    });
  }

  // The sample projects are dated in the future, so their week ends on their own latest check.
  function today(d) {
    var latest = CB.demo ? Date.parse(String(HD.latestDate(d) || '').slice(0, 10) + 'T23:59:59Z') : NaN;
    return Number.isFinite(latest) ? Math.max(Date.now(), latest) : Date.now();
  }
  function render(body, d, slug, ctx) {
    ctx = Object.assign({ slug: slug, run: {} }, ctx || {});
    var scores = HD.scores(d), when = HD.latestDate(d), sources = load(slug, d);
    var name = (d.brand && d.brand.name) || slug, yard = HQ.yardstick(d), state = { queue: null, next: null };
    scores[0] = Object.assign({}, scores[0], { yard: yard });
    function openAsk() {
      var site = (d.brand && (d.brand.domain || HQ.hostOf(d.brand.site))) || name;
      askSheet(HQ.prompts({ name: name, site: site, queue: state.queue, yard: yard, update: HD.copyText(name, d, scores, state.next, state.queue) }));
    }
    var hasNumbers = scores.some(function (sc) { return sc.has; });
    var ask = h('button', { type: 'button', class: 'btn small ghost home-copy home-ask', onclick: openAsk }, CB.icon('spark'), h('span', { text: 'Ask your assistant' }));
    body.appendChild(h('header', { class: 'home-head' },
      h('div', {}, h('p', { class: 'home-eyebrow', text: 'This week' + (when ? ' · last check ' + CB.day(when) : '') }),
        h('h2', { class: 'home-title' + (hasNumbers ? ' sr-only' : ''), text: HD.weekSentence(d, scores) }),
        hasNumbers ? null : h('p', { class: 'home-lede', text: 'What needs your yes comes first. Everything else can wait.' })),
      ask));
    var queueEl = queueCard(), story = h('div', { class: 'home-story' }), next = nextCard(ctx), weekSlot = h('div', { class: 'home-week-slot' });
    // "Your first week" on phones: after the queue, never above it.
    var firstWeek = h('div', { class: 'home-firstweek' });
    // Wide: queue and lists on the left, the numbers and rivals on the right. Phones: queue, numbers, rivals, then the lists.
    body.appendChild(h('div', { class: 'home-layout' },
      h('div', { class: 'home-main home-first' }, queueEl, firstWeek, story),
      h('div', { class: 'home-side' }, h('div', { class: 'home-scores' }, scores.map(function (sc) { return scoreCard(sc, slug, d); })), rivalsCard(d, slug), weekSlot),
      h('div', { class: 'home-main home-rest' }, next)));
    sources.then(function (src) {
      if (!queueEl.isConnected) return;
      var rows = HQ.week(d, src, today(d)), worked = HQ.worked(d, src.actions);
      state.queue = HQ.queue(d, src);
      state.next = HD.nextSteps(d, Object.assign({}, src, { queued: true, queuedRecords: state.queue.records }));
      ctx.next = state.next;
      fillQueue(queueEl, state.queue, d, slug, rows, openAsk, ctx.run);
      next.fill(state.next);
      if (worked) story.appendChild(workedStrip(worked));
      if (rows.length) weekSlot.appendChild(weekCard(rows, HQ.strip(d, src, today(d))));
      if (ctx.badges) ctx.badges(state.queue.counts);
      var card = ctx.week ? ctx.week(src) : null;
      if (card) firstWeek.appendChild(card);
    });
    if (ctx.more) {
      var more = h('section', { class: 'home-more', 'aria-label': 'More about this project' });
      body.appendChild(more);
      ctx.more(more);
      // The per-AI-tool bars now sit inside the "AI recommends you" card: drop the second copy lower down.
      var charts = more.querySelector('.overview-charts');
      if (charts && body.querySelector('.home-score.has-engines')) charts.remove();
    }
  }

  // The whole "Needs your yes" queue of one project, for the Full view's cross-project inbox and projects table.
  function queueFor(slug, d) { return loadQueue(slug, d).then(function (src) { return HQ.queue(d, src); }); }

  CB.homeUI = { render: render, counts: counts, side: side, queueFor: queueFor };
})();
