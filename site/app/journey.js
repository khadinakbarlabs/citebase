/* Citebase project journey: where a project stands. Five steps: add questions, check the site, ask AI, fix,
   check again. progress() also feeds the setup card (setup-card.js). Draws the project badge, the project cards on the Projects page and richer empty states.
   Text is always set with textContent; styles go through the CSSOM (CSP blocks inline styles). */
(function () {
  'use strict';
  var CB = window.CB, h = CB.h, s = CB.s;

  // Icons and brand marks come from the shared sets (icons.js, logos.js).
  function icon(name, cls) {
    return (CB.logo && CB.logo.has(name) && CB.logo(name, 18, cls || 'g-logo')) || CB.icon(name, cls || 'jr-icon');
  }
  function count(list) { return Array.isArray(list) ? list.length : 0; }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }

  /* ---------- project badge: initials on a colour picked from the name ---------- */
  function hue(text) {
    var n = 7;
    for (var i = 0; i < text.length; i++) n = (n * 31 + text.charCodeAt(i)) % 360;
    return n;
  }
  function initials(name) {
    var words = String(name || '?').replace(/^https?:\/\//, '').split(/[\s._-]+/).filter(Boolean);
    var letters = words.length > 1 ? words[0][0] + words[1][0] : (words[0] || '?').slice(0, 2);
    return letters.toUpperCase();
  }
  function badge(name, size) {
    var el = h('span', { class: 'jr-badge' + (size ? ' ' + size : ''), 'aria-hidden': 'true', text: initials(name) });
    el.style.setProperty('--jr-hue', String(hue(String(name || ''))));
    return el;
  }

  /* ---------- the five steps for one opened project ---------- */
  var STEPS = [
    { key: 'setup', label: 'Add questions', icon: 'questions' },
    { key: 'site', label: 'Check site', icon: 'site' },
    { key: 'ai', label: 'Ask AI', icon: 'spark' },
    { key: 'fix', label: 'Fix', icon: 'wrench' },
    { key: 'again', label: 'Check again', icon: 'repeat' }
  ];
  function progress(d) {
    var questions = count(d.questions) || Number(d.panel_prompts) || 0, audits = count(d.audits), rounds = count(d.snapshots);
    var fixed = (d.todo || []).some(function (t) { return t && t.status === 'done'; });
    var again = rounds >= 2 || audits >= 2;
    var done = { setup: questions > 0 || rounds > 0, site: audits > 0, ai: rounds > 0, fix: fixed || again, again: again };
    var current = STEPS.filter(function (st) { return !done[st.key]; })[0];
    return { done: done, questions: questions, audits: audits, rounds: rounds, current: current ? current.key : null };
  }
  // The single move to suggest for the current step.
  function summary(item) {
    var health = typeof item.health_score === 'number' && item.health_score >= 0 && item.health_score <= 100 ? item.health_score : null;
    var site = !!item.last_site_check || health !== null, rounds = item.rounds || 0;
    var open = item.open_todos === null ? null : item.open_todos || 0; // null: the saved to-dos could not be read just now
    var due = item.due || [];
    var steps = [site, rounds > 0, rounds > 0 && site && (open === 0 || rounds >= 2), rounds >= 2];
    var next = !site ? 'Check the website' : !rounds ? 'Run the first AI check' : due.length ? due[0]
      : open ? plural(open, 'open to-do', 'open to-dos') + ' to work on' : rounds < 2 ? 'Check again to see progress' : open === null ? 'Open the project to see your to-dos' : 'On track';
    var pages = health !== null && Number.isInteger(item.pages_checked) ? item.pages_checked : null;
    return { health: health, pages: pages, rounds: rounds, open: open, steps: steps, next: next, due: due.length };
  }
  function ring(score) {
    var r = 20, c = 2 * Math.PI * r, v = score == null ? 0 : score;
    var tone = score == null ? 'none' : v >= 80 ? 'good' : v >= 60 ? 'warn' : 'bad';
    return h('span', { class: 'jr-ring is-' + tone },
      s('svg', { viewBox: '0 0 48 48', 'aria-hidden': 'true' }, s('circle', { class: 'jr-ring-track', cx: 24, cy: 24, r: r }),
        s('circle', { class: 'jr-ring-value', cx: 24, cy: 24, r: r, 'stroke-dasharray': (c * v / 100) + ' ' + c, transform: 'rotate(-90 24 24)' })),
      h('b', { text: score == null ? '–' : String(v) }));
  }
  // tools(item): a small menu for this one project, or null. watch(item, card, name): says how its automatic checks do (schedule-health.js).
  function projectCard(item, url, tools, watch) {
    var name = item.label || item.brand || item.project, sm = summary(item), host = item.site ? CB.host(item.site) : item.project;
    var stepsDone = sm.steps.filter(Boolean).length;
    var dots = h('span', { class: 'jr-dots', 'aria-hidden': 'true' }, sm.steps.map(function (on) { return h('i', { class: on ? 'on' : '' }); }));
    var label = 'Open ' + name + '. ' + (sm.health === null ? 'Site not checked.' : 'Site health ' + sm.health + ' of 100' + (sm.pages === null ? '' : ', from ' + plural(sm.pages, 'page', 'pages')) + '.') + ' ' +
      plural(sm.rounds, 'AI check', 'AI checks') + '. Next: ' + sm.next + '.';
    var open = h('a', { class: 'pc-link', href: url(item.project, 'overview'), 'aria-label': label });
    var card = h('li', { class: 'pc' + (sm.due ? ' is-due' : '') }, open,
      h('div', { class: 'pc-top' }, badge(name), h('div', { class: 'pc-name' }, h('h3', { text: name }), h('span', { text: host })),
        sm.due ? h('span', { class: 'pc-flag', text: plural(sm.due, 'check due', 'checks due') }) : null, tools ? tools(item) : null),
      h('div', { class: 'pc-stats' },
        h('div', { class: 'pc-stat' }, ring(sm.health), h('span', { class: 'pc-k', text: 'Site health' }),
          sm.pages === null ? null : h('small', { class: 'pc-pages', text: CB.pagesRead(sm.pages) })),
        h('div', { class: 'pc-stat' }, h('b', { class: 'pc-big', text: String(sm.rounds) }), h('span', { class: 'pc-k', text: sm.rounds === 1 ? 'AI check' : 'AI checks' })),
        h('div', { class: 'pc-stat' }, h('b', { class: 'pc-big', text: sm.open === null ? '–' : String(sm.open) }), h('span', { class: 'pc-k', text: 'Open to-dos' }))),
      // Dots show the steps; the count in words is the dots' text alternative. The next move keeps its words and an arrow.
      h('div', { class: 'pc-progress', role: 'img', 'aria-label': stepsDone + ' of 4 steps done', title: stepsDone + ' of 4 steps done' }, dots),
      h('p', { class: 'pc-next', title: 'Next: ' + sm.next }, icon('arrow-right', 'jr-icon sm'), h('span', { class: 'pc-next-v', text: sm.next })),
      // Set up by an AI assistant and not checked by a person yet: the same line as in the project's header (assistant.js).
      // When "Looks right" takes the line away, the keyboard stays on this card, on its link.
      CB.assistant ? CB.assistant.reviewLine(item.project, item.review, { card: true, focus: open }) : null);
    if (watch) watch(item, card, name);
    return card;
  }
  function cards(list, url, onNew, tools, watch) {
    var grid = h('ul', { class: 'pc-grid', 'aria-label': 'Saved projects' }, list.map(function (item) { return projectCard(item, url, tools, watch); }));
    if (onNew) {
      var add = h('button', { type: 'button', class: 'pc-link', 'aria-label': 'Add a new project' });
      add.addEventListener('click', onNew);
      grid.appendChild(h('li', { class: 'pc pc-new' }, add, h('span', { class: 'pc-plus', 'aria-hidden': 'true', text: '+' }),
        h('b', { text: 'New project' }), h('span', { text: 'Add another website' })));
    }
    return grid;
  }

  /* ---------- richer empty states: icon, one line, up to two buttons ---------- */
  function emptyState(opts) {
    var actions = h('div', { class: 'es-actions' });
    (opts.actions || []).forEach(function (a, i) {
      if (i && !a.icon && CB.parts) { actions.appendChild(CB.parts.button(a.label, a.run)); return; }
      var b = h('button', { type: 'button', class: 'btn' + (i || a.quiet ? ' ghost' : '') }, a.icon ? icon(a.icon, 'jr-icon sm') : null, h('span', { text: a.label }));
      b.addEventListener('click', a.run);
      actions.appendChild(b);
    });
    return h('section', { class: 'es card' + (opts.compact ? ' is-compact' : '') },
      h('span', { class: 'es-art', 'aria-hidden': 'true' }, icon(opts.icon || 'info', 'es-icon')),
      h('div', { class: 'es-body' }, h('h3', { text: opts.title }), opts.text ? h('p', { text: opts.text }) : null,
        opts.actions && opts.actions.length ? actions : null, opts.note ? h('p', { class: 'es-note', text: opts.note }) : null));
  }

  CB.journey = { progress: progress, summary: summary, badge: badge, cards: cards, emptyState: emptyState, icon: icon };
})();
