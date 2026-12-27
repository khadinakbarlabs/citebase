/* Folded at the end of the To-do page: what already changed, which page Google shows for each search, the pages that lost
   visitors, and what works on your pages and on other sites. Nothing here is a job: the jobs are in the lists above. */
(function () {
  'use strict';
  const CB = window.CB, h = CB.h, P = CB.parts;
  const list = value => Array.isArray(value) ? value : [];
  const MOST = 15;

  // Which page Google shows for each search, pages that compete, and buyer searches with no page yet.
  function keywordMap(map) {
    if (!map || (!list(map.rows).length && !list(map.to_build).length)) return null;
    const rows = list(map.rows).slice(0, MOST);
    return P.fold('Which page Google shows for each search (' + map.total + ')', ...list(map.notes).map(line => h('p', {class: 'p-note', text: line})),
      rows.length ? h('div', {class: 'todo-table', tabindex: '0', role: 'group', 'aria-label': 'Searches and pages'}, h('table', {class: 'p-table'},
        h('thead', {}, h('tr', {}, ['Search', 'Main page', 'Place in Google', 'Times shown', 'Competes with'].map(name => h('th', {scope: 'col', text: name})))),
        h('tbody', {}, rows.map(row => h('tr', {}, [row.term, row.page, row.position == null ? '–' : String(row.position), CB.num(row.impressions), list(row.competing_pages).join(', ') || '–'].map(cell => h('td', {text: cell}))))))) : null,
      list(map.to_build).length ? h('ul', {class: 'todo-lines'}, map.to_build.map(row => h('li', {class: 'p-text', text: 'No page yet: ' + row.term}))) : null);
  }
  // Pages that lost clicks (refresh with real changes) and pages Google will not show (improve, merge or remove).
  function contentQueue(queue) {
    if (!queue || (!list(queue.refresh).length && !list(queue.prune).length)) return null;
    const part = (title, rows) => rows.length ? [h('h3', {class: 'p-row-title', text: title}), h('ul', {class: 'todo-lines'}, rows.slice(0, MOST).map(line => h('li', {class: 'p-text', text: line})))] : [];
    return P.fold('Pages that lost visitors or are not in Google (' + (queue.refresh.length + queue.prune.length) + ')',
      ...part('Lost 30% or more of their clicks', queue.refresh.map(p => p.page + ' · ' + p.clicks_before + ' → ' + (p.left_report ? 'not in report' : p.clicks_now) + ' clicks')),
      ...part('Google does not show these', queue.prune.map(p => p.url + ' · ' + p.reason)));
  }
  const NAMES = {on_page: 'What works on your pages', off_page: 'What works on other sites', technical: 'What a healthy website needs'};
  const guides = plan => list(plan && plan.sections).filter(s => list(s.guidelines).length).map(s =>
    P.fold(NAMES[s.area] || s.label, h('ul', {class: 'todo-lines'}, s.guidelines.map(line => h('li', {class: 'p-text', text: line})))));
  function changes(d) {
    const rows = list(d.experiments).slice().reverse();
    return rows.length ? P.fold('Logged changes (' + rows.length + ')', P.rows(rows, row => h('div', {class: 'todo-words'}, h('p', {class: 'p-row-title', text: row.action}),
      h('p', {class: 'p-note', text: [CB.day(row.date), row.mechanism].filter(Boolean).join(' · ')})))) : null;
  }
  function card(plan, d) {
    const parts = [changes(d), keywordMap(plan && plan.keyword_map), contentQueue(plan && plan.content_queue), ...guides(plan)].filter(Boolean);
    return parts.length ? P.card({title: 'Good to know', cls: 'todo-extras'}, h('div', {class: 'todo-list'}, parts)) : null;
  }

  CB.todoExtras = {card};
})();
