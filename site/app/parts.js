/* One set of parts for every page: card, verdict, number strip, change, range, bar, rows, button, next step, empty.
   A page only places parts and says what is in them. Sizes, colours and spaces live in parts.css and nowhere else.
   Button looks: main (one per view), quiet, text, danger. A part never shows a money word and never guesses a number. */
(function () {
  'use strict';
  var CB = window.CB, h = CB.h, ids = 0;

  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }
  function button(label, go, opts) {
    opts = opts || {};
    var cls = 'p-btn is-' + (opts.look || 'quiet') + (opts.small ? ' is-small' : '') + (opts.cls ? ' ' + opts.cls : '');
    var inside = [opts.icon ? CB.icon(opts.icon) : null, h('span', { text: label })], more = opts.attrs || {};
    if (typeof go === 'string') {
      var out = /^https?:/i.test(go);
      return h('a', Object.assign({ class: cls, href: go, target: out ? '_blank' : null, rel: out ? 'noopener noreferrer' : null }, more), inside);
    }
    return h('button', Object.assign({ type: 'button', class: cls, onclick: go || null }, more), inside);
  }

  // opts: {title, sub, action, level, cls, label}. sub is a sentence people need, so it is always visible.
  function card(opts) {
    var rest = Array.prototype.slice.call(arguments, 1), id = 'part-' + (++ids);
    return h('section', { class: 'p-card' + (opts.cls ? ' ' + opts.cls : ''), 'aria-labelledby': opts.title ? id : null, 'aria-label': opts.title ? null : opts.label || null },
      opts.title || opts.action ? h('div', { class: 'p-card-top' },
        h('div', { class: 'p-card-words' }, opts.title ? h(opts.level || 'h2', { id: id, class: 'p-title', text: opts.title }) : null, opts.sub ? h('p', { class: 'p-note', text: opts.sub }) : null),
        opts.action || null) : null, rest);
  }

  // The answer to "How am I doing?", first on the page. text: plain sentences. note: one quiet line, such as the date.
  function verdict(text, note) {
    return h('div', { class: 'p-verdict' }, h('p', { class: 'p-verdict-text', text: text }), note ? h('p', { class: 'p-note', text: note }) : null);
  }

  // by: points moved, null when there is nothing to compare with. clear: false when the move can be chance.
  function change(by, opts) {
    opts = opts || {};
    if (by == null) return h('span', { class: 'p-change', text: opts.first || 'First check' });
    if (!by) return h('span', { class: 'p-change', text: 'No change' });
    var unit = opts.unit || ['point', 'points'], good = opts.lowerIsBetter ? by < 0 : by > 0;
    return h('span', { class: 'p-change' + (opts.clear === false ? '' : good ? ' is-good' : ' is-bad') },
      h('span', { 'aria-hidden': 'true', text: by > 0 ? '▲ ' : '▼ ' }), h('span', { class: 'sr-only', text: by > 0 ? 'Up ' : 'Down ' }),
      plural(Math.abs(by), unit[0], unit[1]) + (opts.clear === false ? ', can be chance' : ''));
  }
  function range(low, high) { return 'Likely between ' + Math.round(low) + '% and ' + Math.round(high) + '%'; }

  // tiles: up to four {label, value, of, change (node), note, href}. With href the whole tile opens the page behind the number.
  function strip(tiles, label) {
    return h('div', { class: 'p-strip', role: 'group', 'aria-label': label || 'Your numbers' }, tiles.filter(Boolean).slice(0, 4).map(function (t) {
      return h(t.href ? 'a' : 'div', { class: 'p-tile', href: t.href || null, 'data-tile': t.key || null },
        h('span', { class: 'p-tile-label', text: t.label }),
        h('span', { class: 'p-tile-value' }, h('b', { text: t.value }), t.of ? h('span', { class: 'p-tile-of', text: ' ' + t.of }) : null),
        t.change || null, t.note ? h('span', { class: 'p-note', text: t.note }) : null);
    }));
  }

  // value: 0 to 100, always drawn on a track of 0 to 100. The bar itself is the plain bar of the chart set (charts.js).
  function bar(value, you) {
    return CB.bar({ cls: 'p-bar', fillCls: 'p-bar-fill' + (you ? ' is-you' : ''), percent: Number(value) || 0 });
  }

  // A few values under each other, each on a bar of 0 to 100: [{name, mark (a logo), value, you, strong, href, label}]. With href the whole line is a link.
  function bars(items, label) {
    return h('ul', { class: 'p-bars', 'aria-label': label || null }, items.map(function (x) {
      return h('li', {}, h(x.href ? 'a' : 'div', { class: 'p-bars-row' + (x.strong ? ' is-you' : ''), href: x.href || null, 'aria-label': x.label || null },
        h('span', { class: 'p-bars-name' }, x.mark || null, h('span', { text: x.name })), bar(x.value, x.you), h('span', { class: 'p-bars-value', text: Math.round(x.value) + '%' })));
    }));
  }

  function tag(text, tone) { return h('span', { class: 'p-tag' + (tone ? ' is-' + tone : ''), text: text }); }

  // Something people may open: one line, and the rest below it.
  function fold(title) { return h('details', { class: 'p-fold' }, h('summary', { text: title }), h('div', { class: 'p-fold-body' }, Array.prototype.slice.call(arguments, 1))); }
  /* A part of a page that is a closed row on a phone and stands open on a wide screen (page-rows.css decides which).
     One copy of the part: the row is a real button in a heading, drawn only on a phone, where the part's own heading
     steps aside. title: the name on the row; when not given, the heading of the part. */
  var folds = 0;
  function tagName(el) { return String(el.tagName || el.tag || '').toLowerCase(); }
  function headingOf(el) {
    if (/^h[1-6]$/.test(tagName(el))) return el;
    for (var i = 0; i < el.children.length; i++) { var found = headingOf(el.children[i]); if (found) return found; }
    return null;
  }
  function phoneFold(part, title) {
    var id = 'p-pfold-' + (++folds), heading = title ? null : headingOf(part);
    var btn = h('button', { type: 'button', class: 'p-pfold-btn', 'aria-expanded': 'false', 'aria-controls': id },
      h('span', { text: title || (heading ? heading.textContent : '') }), CB.icon('chev'));
    var box = h('div', { class: 'p-pfold' }, h(heading ? tagName(heading) : 'h3', { class: 'p-pfold-head' }, btn), h('div', { class: 'p-pfold-body', id: id }, part));
    btn.addEventListener('click', function () {
      var open = btn.getAttribute('aria-expanded') !== 'true';
      btn.setAttribute('aria-expanded', String(open)); box.classList.toggle('is-open', open);
    });
    return box;
  }
  // A box to type or choose in, with its name above it.
  function field(label, control) { control.classList.add('p-field'); return h('label', { class: 'p-label' }, h('span', { text: label }), control); }

  // The first rows, then "Show all 60". draw(item, index) gives the content of one row.
  function rows(items, draw, opts) {
    opts = opts || {};
    var first = opts.first || 10, list = h(opts.ordered ? 'ol' : 'ul', { class: 'p-rows' + (opts.cls ? ' ' + opts.cls : '') }), box = h('div', { class: 'p-rows-box' }, list);
    function add(item, i) { return list.appendChild(h('li', { class: 'p-row' }, draw(item, i))); }
    items.slice(0, first).forEach(add);
    if (items.length > first) {
      var more = button('Show all ' + items.length, function () {
        var next = items.slice(first).map(function (item, i) { return add(item, first + i); })[0];
        more.remove(); next.tabIndex = -1; next.focus({ preventScroll: true });
      }, { look: 'text' });
      box.appendChild(more);
    }
    return box;
  }

  // The one next step of a page. step: {title, why, proof: [[label, text or node]], action (a main button), more (a text button)}.
  function step(step, opts) {
    opts = opts || {};
    return h('section', { class: 'p-card p-step', 'aria-label': opts.label || 'Your next step' },
      h('div', { class: 'p-step-words' }, h('p', { class: 'p-kicker', text: opts.label || 'Your next step' }), h(opts.level || 'h2', { class: 'p-title', text: step.title }),
        step.why ? h('p', { class: 'p-text', text: step.why }) : null,
        step.proof && step.proof.length ? h('dl', { class: 'p-facts' }, step.proof.map(function (f) { return h('div', {}, h('dt', { text: f[0] }), h('dd', {}, f[1])); })) : null),
      h('div', { class: 'p-step-go' }, step.action || null, step.more || null));
  }

  // In the place of the content: what will be here, why it is empty, one button.
  function empty(opts) {
    return h('section', { class: 'p-card p-empty' }, h('h2', { class: 'p-title', text: opts.title }), opts.text ? h('p', { class: 'p-text', text: opts.text }) : null, opts.action || null);
  }

  CB.parts = { button: button, card: card, verdict: verdict, change: change, range: range, strip: strip, bar: bar, tag: tag, rows: rows, bars: bars, fold: fold, phoneFold: phoneFold, field: field, step: step, empty: empty, plural: plural };
})();
