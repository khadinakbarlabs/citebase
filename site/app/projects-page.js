/* The Projects page of an account with saved projects. No box around the list: hairlines part the rows.
     CB.projectsPage.line(list)          what a person may want to look at first, as plain words: only counts above zero.
     CB.projectsPage.viewControl(swap)   the one control for how projects are shown: Cards, Table or the Full view.
                                         swap(key): Cards and Table change places without the page being drawn again.
     CB.projectsPage.menu(summary, cls)  the small menu of the page head, the project page and the project cards.
     CB.projectsPage.directory(list, o)  the line, the bar to find and sort, then the projects.
                                         o: { url(slug, tab), onNew(), tools(project) } - the last two may be null.
   The Full view draws its own table (full-ui.js) and uses the same control. Text is always set with textContent. */
(function () {
  'use strict';
  var CB = window.CB, h = CB.h, store = window.CitebasePrefs;
  function prefs() { return store ? store.get() : { view: 'simple', projects: 'cards' }; }

  function health(project) {
    var score = project.health_score;
    return Number.isFinite(score) && score >= 0 && score <= 100 ? score : null;
  }
  function audited(project) { return !!project.last_site_check || health(project) !== null; }
  function named(project) { return project.label || project.brand || project.project; }
  function byName(a, b) { return String(named(a)).localeCompare(String(named(b))); }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }

  // Each count is also a way to narrow the list.
  var NEEDS = [
    ['due', function (p) { return !!(p.due || []).length; }, function (n) { return n + ' due for a check'; }],
    ['unaudited', function (p) { return !audited(p); }, function (n) { return plural(n, 'has', 'have') + ' no site audit'; }],
    ['unmeasured', function (p) { return !p.rounds; }, function (n) { return plural(n, 'has', 'have') + ' no AI check'; }]
  ];
  var ORDERS = {
    priority: function (a, b) { return (b.due || []).length - (a.due || []).length || String(b.updated || '').localeCompare(String(a.updated || '')); },
    audited: function (a, b) { return String(b.last_site_check || '').localeCompare(String(a.last_site_check || '')); },
    health: function (a, b) { return (health(a) ?? 101) - (health(b) ?? 101); },
    name: byName
  };
  function line(list) {
    return NEEDS.map(function (need) {
      var count = list.filter(need[1]).length;
      return { key: need[0], count: count, text: need[2](count), match: need[1] };
    }).filter(function (part) { return part.count > 0; });
  }

  /* ---------- how the projects are shown ---------- */
  var LAYOUTS = [['cards', 'Cards'], ['table', 'Table'], ['full', 'Full view']];
  function layout() { var p = prefs(); return p.view === 'full' ? 'full' : p.projects === 'table' ? 'table' : 'cards'; }
  function viewControl(swap) {
    var buttons = LAYOUTS.map(function (item) {
      return h('button', { type: 'button', 'data-layout': item[0], text: item[1], onclick: function () { pick(item[0]); } });
    });
    function mark() { buttons.forEach(function (button, i) { button.setAttribute('aria-pressed', String(LAYOUTS[i][0] === layout())); }); }
    function pick(key) {
      var before = layout(), whole = key === 'full' || before === 'full';
      if (key === before) return;
      // Going to or from the Full view also answers the one-time offer of it.
      if (store) store.set(Object.assign(store.get(), key === 'full' ? { view: 'full' } : { view: 'simple', projects: key }, whole ? { viewAsked: true } : {}));
      mark();
      if (whole || !swap) { if (CB.fullUI) CB.fullUI.changed(); } else swap(key);
    }
    mark();
    return h('div', { class: 'seg pf-view', role: 'group', 'aria-label': 'Show projects as' }, buttons);
  }

  /* ---------- one project as a row of the table ---------- */
  function row(p, url, watch) {
    var name = named(p), due = p.due || [], score = health(p);
    function section(tab, label) { return h('a', { href: url(p.project, tab), text: label }); }
    function cell(label, content) {
      return h('td', {}, h('span', { class: 'portfolio-cell-label', 'aria-hidden': 'true', text: label }), content);
    }
    var head = h('th', { scope: 'row' }, section('overview', name),
      h('span', { class: 'portfolio-domain', text: p.site ? CB.host(p.site) : p.project }),
      due.length ? h('span', { class: 'portfolio-due', title: due.join(' '), text: plural(due.length, 'check due', 'checks due') }) : null);
    if (watch) watch(p, head, name);
    return h('tr', {}, head,
      cell('Site health', score === null ? h('span', { class: 'portfolio-missing', text: audited(p) ? 'Unavailable' : 'Not audited' }) :
        h('span', { class: 'portfolio-score' }, h('b', { text: String(score) }), h('span', { text: '/100' }),
          Number.isInteger(p.pages_checked) ? h('small', { class: 'portfolio-pages', text: CB.pagesRead(p.pages_checked) }) : null,
          h('meter', { min: '0', max: '100', low: '60', high: '80', optimum: '100', value: String(score), 'aria-hidden': 'true' }))),
      cell('Last site audit', p.last_site_check ? h('time', { datetime: p.last_site_check, text: CB.day(CB.days.saved(p.last_site_check)) }) :
        h('span', { class: 'portfolio-missing', text: score === null ? 'None saved' : 'Date unavailable' })),
      cell('AI checks', h('span', { class: 'portfolio-rounds' }, h('b', { text: String(p.rounds || 0) }),
        p.last_round_saved ? h('small', { text: CB.short(CB.days.saved(p.last_round_saved)), title: CB.day(CB.days.saved(p.last_round_saved)) }) : null)),
      h('td', { class: 'portfolio-links' }, h('div', { role: 'group', 'aria-label': 'Open sections for ' + name },
        section('site', 'Site audit'), section('answers', 'AI answers'), section('todo', 'To-do'))));
  }

  /* ---------- the line of counts: plain words that narrow the list ---------- */
  // pick(key): the count that was pressed, or 'all'. Gives { el, mark(now) }.
  function needsLine(list, pick) {
    var parts = line(list), el = h('div', { class: 'portfolio-line', role: 'group', 'aria-label': 'Filter projects' });
    var buttons = parts.map(function (part, i) {
      if (i) el.appendChild(h('span', { 'aria-hidden': 'true', text: '·' }));
      return el.appendChild(h('button', { type: 'button', 'data-filter': part.key, text: part.text, onclick: function () { pick(part.key); } }));
    });
    var every = el.appendChild(h('button', { type: 'button', class: 'portfolio-all', text: 'Show all ' + list.length, onclick: function () { pick('all'); } }));
    el.hidden = !parts.length;
    return { el: el, parts: parts, mark: function (now) {
      buttons.forEach(function (button, i) { button.setAttribute('aria-pressed', String(parts[i].key === now)); });
      every.hidden = now === 'all';
    } };
  }

  /* ---------- the list ---------- */
  var kept;   // what was typed and chosen stays while the person is signed in
  function directory(list, o) {
    if (!kept || kept.session !== CB.sessionId()) kept = { session: CB.sessionId(), filter: 'all', sort: 'priority', search: '' };
    var state = kept, shownAs = layout() === 'table' ? 'table' : 'cards';
    var body = h('tbody', {}), count = h('span', { class: 'portfolio-count', role: 'status' }), grid = h('div', { class: 'portfolio-cards' });
    var search = h('input', { type: 'search', placeholder: 'Find a project', 'aria-label': 'Find a project', value: state.search });
    var order = h('select', { 'aria-label': 'Sort projects' }, [
      ['priority', 'Checks due first'], ['audited', 'Latest site audit'], ['health', 'Lowest site health'], ['name', 'Project name A–Z']
    ].map(function (item) { return h('option', { value: item[0], selected: state.sort === item[0], text: item[1] }); }));
    var reset = h('button', { type: 'button', class: 'btn small ghost', text: 'Clear filters', onclick: function () {
      state.search = ''; search.value = ''; state.filter = 'all'; draw(); search.focus();
    } });
    var none = h('div', { class: 'portfolio-no-results' }, h('strong', { text: 'No matching projects' }), reset);
    // A second press on a count shows every project again.
    var needs = needsLine(list, function (key) { state.filter = key === state.filter ? 'all' : key; draw(); });
    if (!needs.parts.some(function (part) { return part.key === state.filter; })) state.filter = 'all';
    var table = h('table', { class: 'portfolio-table', role: 'table', 'aria-label': 'Saved projects' },
      h('thead', {}, h('tr', {}, ['Project', 'Site health', 'Last site audit', 'AI checks', 'Open section'].map(function (label) {
        return h('th', { scope: 'col', text: label });
      }))), body);
    var watch = CB.hasProjectWork && !CB.demo ? CB.scheduleHealth.directory() : null; // one reader for this page, kept while it is sorted and searched
    function draw() {
      var term = state.search.trim().toLowerCase(), part = needs.parts.filter(function (x) { return x.key === state.filter; })[0];
      var rows = list.filter(function (p) {
        return (!part || part.match(p)) && [p.project, p.label, p.brand, p.site].join(' ').toLowerCase().includes(term);
      }).sort(function (a, b) { return ORDERS[state.sort](a, b) || byName(a, b); });
      CB.clear(body); rows.forEach(function (p) { body.appendChild(row(p, o.url, watch)); });
      CB.clear(grid); if (rows.length) grid.appendChild(CB.journey.cards(rows, o.url, o.onNew || null, o.tools || null, watch));
      table.hidden = !rows.length || shownAs !== 'table'; grid.hidden = !rows.length || shownAs !== 'cards'; none.hidden = !!rows.length;
      count.textContent = rows.length === list.length ? plural(rows.length, 'project', 'projects') : rows.length + ' of ' + list.length + ' projects';
      needs.mark(state.filter);
    }
    search.addEventListener('input', function () { state.search = search.value; draw(); });
    order.addEventListener('change', function () { state.sort = order.value; draw(); });
    draw();
    return h('section', { class: 'portfolio-directory', 'aria-label': 'Project directory' }, needs.el,
      h('div', { class: 'portfolio-toolbar' }, h('label', { class: 'portfolio-search' },
        CB.s('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, CB.s('circle', { cx: 10, cy: 10, r: 6 }), CB.s('path', { d: 'm15 15 5 5' })), search),
        h('label', { class: 'portfolio-sort' }, h('span', { text: 'Sort by' }), order), count,
        viewControl(function (key) { shownAs = key; draw(); })), grid, table, none);
  }

  /* A small menu that closes on a choice, Escape, or a move elsewhere. With the keyboard: Arrow down on its button
     opens it and goes to the first entry, Arrow down and up move through the entries, Escape goes back to the button.
     Returns { menu, action(label, run) }; action adds one entry and returns its button. */
  function menu(summary, cls) {
    // Safari does not focus a pressed button but what is around it. The list takes that focus, so the menu stays open for the press.
    var list = h('div', { class: 'project-tool-list', tabindex: '-1' }), box = h('details', { class: 'project-tools' + (cls ? ' ' + cls : '') }, summary, list);
    function arrow(event) {
      // An entry that this screen hides (one for phones only) is not a stop.
      var items = Array.prototype.filter.call(list.querySelectorAll('button'), function (item) { return !item.disabled && item.offsetParent !== null; });
      var at = items.indexOf(event.target), down = event.key === 'ArrowDown';
      if (!items.length || (at < 0 && !(down && event.target === summary))) return;
      box.open = true;
      items[at < 0 ? 0 : (at + (down ? 1 : items.length - 1)) % items.length].focus();
      event.preventDefault();
    }
    box.addEventListener('keydown', function (event) {
      if (event.key === 'Escape' && box.open) { box.open = false; summary.focus(); event.preventDefault(); }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') arrow(event);
    });
    box.addEventListener('focusout', function (event) {
      if (event.relatedTarget && !box.contains(event.relatedTarget)) box.open = false;
    });
    return { menu: box, action: function (label, run) {
      return list.appendChild(h('button', { type: 'button', text: label, onclick: function () {
        box.open = false; summary.focus(); run();
      } }));
    } };
  }

  CB.projectsPage = { line: line, viewControl: viewControl, directory: directory, menu: menu };
})();
