/* Project pages that collect tools from the old menu: Reports, and Settings › Schedules. Uses window.CB. */
(function () {
  'use strict';
  var CB = window.CB, h = CB.h;

  function tile(title, text, button) {
    return h('section', { class: 'card report-tile' }, h('h2', { text: title }), h('p', { class: 'muted', text: text }), button);
  }
  function button(label, run, ghost) {
    return h('button', { type: 'button', class: 'btn small' + (ghost ? ' ghost' : ''), text: label, onclick: run });
  }

  // Reports: share a page, check someone else's site, send a weekly summary and download the project.
  function reports(body, d, slug, reload, tools) {
    var F = CB.flows;
    body.appendChild(h('div', { class: 'head' }, h('h2', { text: 'Reports' }),
      h('p', { class: 'muted', text: 'Share your results, check a site for a sales call, or download everything.' })));
    var grid = h('div', { class: 'report-grid' });
    grid.appendChild(tile('Share a report', 'Make a page with your latest results. Anyone with the link can open it.',
      button('Make a share link', function () { F.report(slug); })));
    if (CB.hasProjectWork && (d.snapshots || []).some(function (round) { return !round.older_metric; })) {
      grid.appendChild(tile('Check a site', 'Make a short page for a site you want to contact, with the brand name and AI results. Good for a first sales call.',
        button('Check a site', function () { F.report(slug, true); })));
    }
    grid.appendChild(tile('Download the project', 'Get every saved check as a file (JSON) and the AI checks as a spreadsheet (CSV).',
      button('Download', function () { tools.exportProject(slug, d); }, true)));
    body.appendChild(grid);
    if (CB.hasProjectWork && CB.sheetsUI) body.appendChild(CB.sheetsUI.overview(slug));
  }

  // Settings › Schedules: when the next checks run, what is due, and the project brief.
  function schedules(body, d, slug, reload) {
    var due = d.due || [];
    body.appendChild(h('div', { class: 'head' }, h('h2', { text: 'Schedules' }),
      h('p', { class: 'muted', text: 'Plan when Citebase checks again, so new numbers arrive on their own.' })));
    if (due.length) body.appendChild(h('section', { class: 'card' }, h('h2', { text: due.length === 1 ? 'A check is due' : due.length + ' checks are due' }),
      h('ul', { class: 'planning-due' }, due.map(function (message) { return h('li', { text: message }); }))));
    if (!CB.hasProjectWork) {
      body.appendChild(h('section', { class: 'card' }, h('h2', { text: 'Next check' }),
        h('p', { class: 'muted', text: 'Set a monthly time for site checks and AI checks.' }),
        button('Plan checks', function () { CB.flows.schedule(slug, reload); })));
      return;
    }
    CB.workUI.overview(body, slug, d.questions || []);
    body.appendChild(CB.workUI.brief(slug));
  }

  CB.projectPages = { reports: reports, schedules: schedules };
})();
