/* Project pages that collect tools from the old menu: Reports, and Settings › Schedules. Uses window.CB. */
(function () {
  'use strict';
  var CB = window.CB, h = CB.h;

  // Icon, title and button lead; the one-line gist is visible and the full sentence sits behind its hover text and screen readers.
  function tile(icon, title, short, text) {
    return h('section', { class: 'card report-tile' }, h('h2', {}, h('span', { class: 'report-ic', 'aria-hidden': 'true' }, CB.icon(icon, 'ic')), title),
      h('p', { class: 'muted', title: text }, h('span', { 'aria-hidden': 'true', text: short }), h('span', { class: 'sr-only', text: text })),
      Array.prototype.slice.call(arguments, 4));
  }
  function button(label, run, ghost) {
    return h('button', { type: 'button', class: 'btn small' + (ghost ? ' ghost' : ''), text: label, onclick: run });
  }

  function change(n, unit) {
    if (n == null) return null;
    return h('span', { class: !n ? 'flat' : 'delta ' + (n > 0 ? 'up' : 'down'), text: !n ? 'No change' : (n > 0 ? '▲ ' : '▼ ') + Math.abs(n) + unit });
  }
  // The numbers a shared report leads with, from the latest saved checks. Left out when nothing is saved yet.
  function summaryStrip(d, slug) {
    var stats = CB.pageModels ? CB.pageModels.reportSummary(d) : [];
    if (!stats.length) return null;
    var name = (d.brand && d.brand.name) || slug, last = CB.pageModels.lead(d.snapshots);
    return h('section', { class: 'card c4-hero c4-report-strip', 'aria-label': 'Latest results at a glance' },
      h('div', { class: 'card-top' }, h('div', {}, h('h3', { text: 'Latest results at a glance' }),
        h('p', { class: 'sub', text: name + (last && last.saved_on ? ' · last AI check ' + CB.day(last.saved_on) : '') }))),
      h('dl', { class: 'c4-stats' }, stats.map(function (s) {
        return h('div', { class: 'c4-stat', 'data-stat': s.key }, h('dt', { text: s.label }), h('dd', {}, h('b', { text: s.value }),
          h('small', {}, change(s.change, s.unit), (s.change == null ? '' : ' ') + s.note)));
      })));
  }
  // The weekly summary is real text Citebase prepares (Outreach › Weekly client summary). This only reads and shows it.
  function previewSummary(slug) {
    var body = h('div', {}, h('p', { class: 'note', role: 'status', text: 'Reading the weekly summary…' }));
    var panel = CB.sidePanel.open({ title: 'Weekly summary preview', sub: 'The text Citebase prepares each week', cls: 'c4-mail-panel', body: body });
    CB.work(slug, 'digest_get', {}).then(function (r) {
      var v = (r && r.preview) || {}, rows = [['What changed', v.whatChanged], ['Needs a decision', v.needsDecision], ['Next check', v.nextCheck]].filter(function (x) { return x[1]; });
      var to = (r && r.recipients) || [];
      panel.setBody(h('section', { class: 'c4-email', 'aria-label': 'Weekly summary' },
        h('dl', { class: 'c4-email-meta' }, h('dt', { text: 'To' }), h('dd', { text: to.length ? to.join(', ') : 'No one yet' }),
          h('dt', { text: 'Status' }), h('dd', { text: r && r.enabled ? 'On' : 'Off' })),
        rows.length ? h('div', { class: 'c4-email-body' }, rows.map(function (x) { return h('p', {}, h('b', { text: x[0] + ': ' }), x[1]); }))
          : h('p', { class: 'note', text: 'Nothing to report yet. The summary fills in after your next check.' })),
        h('p', { class: 'note', text: 'Citebase prepares this text. You send it from your own email. Nothing goes out by itself.' }),
        h('a', { class: 'btn ghost small', href: CB.nav.href(slug, 'outreach'), text: 'Set it up in Outreach' }));
    }, function (e) { panel.setBody(h('p', { class: 'note', text: e.message || 'The weekly summary could not be read.' })); });
  }

  // Reports: the latest numbers, share a page, check someone else's site, preview the weekly summary and download the project.
  function reports(body, d, slug, reload, tools) {
    var F = CB.flows, brandName = (d.brand && d.brand.name) || slug;
    body.appendChild(h('div', { class: 'head' }, h('h2', { text: 'Reports' }),
      h('p', { class: 'muted sr-only', text: 'Share your results, make a report for a prospect, or download everything.' })));
    var strip = summaryStrip(d, slug);
    if (strip) body.appendChild(strip);
    var grid = h('div', { class: 'report-grid' });
    // One main button on the page: the share link. Every other tile is quiet.
    grid.appendChild(tile('share', 'Share a report', 'Public page, previewed first', 'Make a public page with your latest results. Anyone with the link can open it. You see a summary first, and you see the page right after it is made.',
      button('Make a share link', function () { F.report(slug, false, brandName); })));
    if (CB.hasProjectWork && (d.snapshots || []).some(function (round) { return !round.older_metric; })) {
      grid.appendChild(tile('users', 'Report for a prospect', 'Short page with your totals', 'Make a short public page with your brand name and your AI result totals. Good to send before a first sales call.',
        button('Report for a prospect', function () { F.report(slug, true, brandName); }, true)));
    }
    if (CB.hasProjectWork && CB.sidePanel) {
      grid.appendChild(tile('mail', 'Weekly summary', 'What changed and what is next', 'See the short weekly text Citebase prepares: what changed, what needs a decision and the next check.',
        button('Preview the weekly summary', function () { previewSummary(slug); }, true)));
    }
    grid.appendChild(tile('down', 'Download the project', 'Everything, or AI checks only', 'Get everything saved for this project as one file (JSON), or just the AI checks as a spreadsheet (CSV) with percent values.',
      button('Download everything (JSON)', function () { tools.exportProject(slug, d, 'json'); }, true),
      button('Download AI checks (CSV)', function () { tools.exportProject(slug, d, 'csv'); }, true)));
    body.appendChild(grid);
    if (CB.hasProjectWork && CB.sheetsUI) body.appendChild(CB.sheetsUI.overview(slug));
  }

  // Settings › Schedules: when the next checks run, what is due, and the project brief.
  function schedules(body, d, slug, reload) {
    // With project work, the cards in settings-ui.js replace this page; the schedule details sit under them.
    if (CB.hasProjectWork && CB.settingsUI) {
      CB.settingsUI.automatic(body, d, slug, reload);
      body.appendChild(CB.workUI.brief(slug));
      return;
    }
    var due = d.due || [];
    body.appendChild(h('div', { class: 'head' }, h('h2', { text: 'Automatic checks' }),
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
