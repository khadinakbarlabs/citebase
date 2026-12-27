/* First result: a one-time panel at the top of Home after a project's first AI check is saved. It shows the
   project's own number, its place next to rivals when the check named any, and one button. Light confetti,
   never with reduced motion. "Seen" is kept with the other display choices (CitebasePrefs in appearance.js).
   The practice setup in the sample dashboard ends with the same panel, filled with sample numbers and
   labelled as practice. Numbers come from CB.homeData; nothing here is invented.
   due() and model() have no DOM, so Node tests can run them. Load after home-data.js. */
(function () {
  'use strict';
  var CB = window.CB = window.CB || {};
  var CONFETTI = 18, ROWS = 4;

  function list(v) { return Array.isArray(v) ? v : []; }
  function ordinal(n) {
    var tens = n % 100, ones = n % 10;
    return n + (tens >= 11 && tens <= 13 ? 'th' : ones === 1 ? 'st' : ones === 2 ? 'nd' : ones === 3 ? 'rd' : 'th');
  }
  // Exactly one saved AI check, and this project's first result has not been shown yet.
  function due(slug, d, seen) {
    return !!slug && list(d && d.snapshots).length === 1 && list(seen).indexOf(slug) < 0;
  }
  // One verdict: a place is praised only when AI also recommends the business, and a shared place names both.
  function verdict(value, spot) {
    if (!spot || !spot.brands[0].share) return 'This is your starting point. Every later check is compared with it.';
    if (spot.rank > 1) return spot.brands[0].name + ' is 1st. You are ' + ordinal(spot.rank) + ' of ' + spot.of + ' brands.';
    if (!value) return 'They do name you, ' + (spot.level ? 'as often as ' + spot.level.name : 'more often than any rival') + '.';
    return spot.level ? 'AI names you and ' + spot.level.name + ' most often of ' + spot.of + ' brands.' : 'You are 1st of ' + spot.of + ' brands. Great start.';
  }
  // What the panel says, or null when the one saved check has no usable number.
  function model(d) {
    var ai = CB.homeData.scores(d || {})[0], looked = String((d && d.brand && d.brand.name) || '').trim();
    if (!ai || !ai.has) return null;
    var spot = CB.compare.place(d.rivals), brands = spot ? spot.brands : [], ranked = !!spot;
    var mine = brands.findIndex(function (b) { return b.you; });
    var shown = brands.slice(0, ROWS);
    if (ranked && mine >= ROWS) shown[ROWS - 1] = brands[mine];
    var rows = ranked ? shown.map(function (b) {
      return { place: spot.rankOf(b, brands.indexOf(b)), name: b.name, share: Math.round(b.share * 100), you: !!b.you };
    }) : [];
    return { value: ai.value, place: ranked ? spot.rank : null, total: ranked ? spot.of : 0, rows: rows, line: verdict(ai.value, spot),
      headline: ai.value > 0 ? ['AI tools recommend you in ', ai.value + '%', ' of their answers to buying questions.']
        : ['AI tools do not recommend you yet.', '', ''],
      note: ai.value > 0 ? '' : 'That is common on a first check. ' + (looked ? 'Citebase looked for “' + looked + '”. If people write it another way, correct it in Settings and these answers are counted again.'
        : 'Your to-do list shows what to fix first.') };
  }

  /* ---------- seen, per project ---------- */
  function prefs() { return window.CitebasePrefs || null; }
  function seenList() { try { var p = prefs(); return p ? p.get().resultSeen : []; } catch (_) { return []; } }
  function markSeen(slug) {
    try {
      var p = prefs(); if (!p) return;
      var now = p.get();
      p.set(Object.assign({}, now, { resultSeen: now.resultSeen.filter(function (k) { return k !== slug; }).concat([slug]) }));
    } catch (_) { /* The panel still closes for this visit. */ }
  }

  /* ---------- the panel (browser only) ---------- */
  function calm() {
    try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (_) { return true; }
  }
  function confetti() {
    var h = CB.h, box = h('div', { class: 'fr-confetti', 'aria-hidden': 'true' });
    if (calm()) return box;
    for (var i = 0; i < CONFETTI; i++) {
      var piece = h('i', { class: 'fr-c' + (i % 5) });
      piece.style.setProperty('--fr-x', ((i * 137) % 100) + '%');
      piece.style.setProperty('--fr-delay', ((i % 9) * 90) + 'ms');
      piece.style.setProperty('--fr-turn', (i * 40) + 'deg');
      box.appendChild(piece);
    }
    return box;
  }
  function ring(value) {
    var h = CB.h, s = CB.s, r = 52, c = 2 * Math.PI * r, v = Math.max(0, Math.min(100, value));
    return h('div', { class: 'fr-ring', role: 'img', 'aria-label': 'AI tools recommend you in ' + value + '% of their answers to buying questions' },
      s('svg', { viewBox: '0 0 120 120', 'aria-hidden': 'true' }, s('circle', { class: 'fr-ring-track', cx: 60, cy: 60, r: r }),
        s('circle', { class: 'fr-ring-value', cx: 60, cy: 60, r: r, 'stroke-dasharray': (c * v / 100) + ' ' + c, transform: 'rotate(-90 60 60)' })),
      h('span', { class: 'fr-ring-text' }, h('strong', { text: value + '%' }), h('small', { text: 'recommended' })));
  }
  function rank(m, name) {
    var h = CB.h;
    return h('ol', { class: 'fr-rank', 'aria-label': 'You and your rivals' }, m.rows.map(function (r) {
      var fill = h('span', { class: 'fr-bar-fill' });
      fill.style.width = CB.compare.barWidth(r.share / 100);
      return h('li', { class: r.you ? 'is-you' : null }, h('span', { class: 'fr-place', text: String(r.place) }),
        h('span', { class: 'fr-name' }, CB.journey && CB.journey.badge ? CB.journey.badge(r.you ? name || r.name : r.name, 'hq') : null,
          h('span', { text: r.name + (r.you ? ' (you)' : '') })),
        h('span', { class: 'fr-bar', 'aria-hidden': 'true' }, fill), h('span', { class: 'fr-share', text: r.share + '%' }));
    }));
  }
  // opts: {name, practice, onDone(), actions: [nodes] (replace the main button)}
  function panel(m, opts) {
    opts = opts || {};
    var h = CB.h, title = h('h2', { class: 'fr-title', id: 'fr-title', tabindex: '-1' }, m.headline[0],
      m.headline[1] ? h('em', { text: m.headline[1] }) : null, m.headline[2]);
    function done() { el.remove(); if (opts.onDone) opts.onDone(); }
    var go = h('button', { type: 'button', class: 'btn big ghost fr-go', onclick: done }, h('span', { text: 'Go to my dashboard' }), CB.icon('arrow'));
    var close = h('button', { type: 'button', class: 'fr-x', 'aria-label': 'Dismiss your first result', onclick: done }, CB.icon('x'));
    var el = h('section', { class: 'fr' + (opts.practice ? ' is-practice' : ''), 'aria-labelledby': 'fr-title' }, m.value > 0 ? confetti() : null,
      opts.actions ? null : close,
      h('div', { class: 'fr-in' },
        h('p', { class: 'fr-eyebrow' }, h('span', { text: 'Your first result' }),
          opts.practice ? h('span', { class: 'fr-practice', text: 'Practice · sample numbers' }) : null),
        ring(m.value), title, h('p', { class: 'fr-line', text: m.line }),
        m.note ? h('p', { class: 'fr-note', text: m.note }) : null,
        m.rows.length ? h('p', { class: 'fr-cap', text: 'How often AI tools name each brand' }) : null,
        m.rows.length ? rank(m, opts.name) : null,
        h('div', { class: 'fr-actions' }, opts.actions || go)));
    return el;
  }

  CB.firstResult = { due: due, model: model, ordinal: ordinal, panel: panel, seenList: seenList, markSeen: markSeen };
})();
