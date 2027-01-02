/* Project pages that collect tools from the old menu: Reports, and Settings › Schedules. Uses window.CB. */
(function () {
  'use strict';
  var CB = window.CB, h = CB.h;

  // Icon, title and one button lead. The sentence about what it does sits behind the card's "?" and is read out by screen readers.
  function tile(icon, title, text, line) {
    var rest = Array.prototype.slice.call(arguments, 4);
    return h('section', { class: 'card report-tile' },
      h('div', { class: 'card-top' }, h('div', {}, h('h3', {}, h('span', { class: 'report-ic', 'aria-hidden': 'true' }, CB.icon(icon, 'ic')), title),
        h('p', { class: 'sub', text: text }))),
      line || null, h('div', { class: 'report-act' }, rest));
  }
  // The words behind a number or a label: hover text and a hidden line that screen readers read with the node.
  function quiet(node, text) {
    if (!text) return node;
    var id = 'rp-' + Math.random().toString(36).slice(2, 8);
    node.title = text; node.setAttribute('aria-describedby', id);
    return h('span', { class: 'rp-quiet' }, node, h('span', { id: id, hidden: true, text: text }));
  }
  function button(label, run, ghost) {
    return h('button', { type: 'button', class: 'btn small' + (ghost ? ' ghost' : ''), text: label, onclick: run });
  }

  function change(n, unit, clear) {
    if (n == null) return null;
    return h('span', { class: !n || clear === false ? 'flat' : 'delta ' + (n > 0 ? 'up' : 'down'), text: !n ? 'No change' : (n > 0 ? '▲ ' : '▼ ') + Math.abs(n) + unit });
  }
  // The numbers a shared report leads with, from the latest saved checks. Left out when nothing is saved yet.
  function summaryStrip(d, slug) {
    var stats = CB.pageModels ? CB.pageModels.reportSummary(d) : [];
    if (!stats.length) return null;
    var name = (d.brand && d.brand.name) || slug, last = CB.pageModels.lead(d.snapshots);
    return h('section', { class: 'card c4-hero c4-report-strip', 'aria-label': 'Latest results' },
      h('div', { class: 'card-top' }, h('div', {}, h('h3', { text: 'Latest results' }),
        h('p', { class: 'sub', text: name + (last && last.saved_on ? ' · last AI check ' + CB.day(CB.days.saved(last.saved_on)) : '') }))),
      h('dl', { class: 'c4-stats' }, stats.map(function (s) {
        return h('div', { class: 'c4-stat', 'data-stat': s.key }, h('dt', { text: s.label }), h('dd', {}, h('b', { text: s.value }),
          quiet(h('small', {}, change(s.change, s.unit, s.clear)), s.note)));
      })));
  }
  // The weekly summary is real text Citebase prepares (Outreach › Weekly client summary). This only reads and shows it.
  function previewSummary(slug) {
    var body = h('div', {});
    CB.sidePanel.open({ title: 'Weekly summary preview', sub: 'The text Citebase prepares each week', cls: 'c4-mail-panel', body: body });
    CB.retry.load(body, { what: 'the weekly summary', ask: function () { return CB.work(slug, 'digest_get', {}); }, draw: function (r) {
      var v = (r && r.preview) || {}, rows = [['What changed', v.whatChanged], ['Needs a decision', v.needsDecision], ['Next check', v.nextCheck]].filter(function (x) { return x[1]; });
      var to = (r && r.recipients) || [];
      body.appendChild(h('section', { class: 'c4-email', 'aria-label': 'Weekly summary' },
        h('dl', { class: 'c4-email-meta' }, h('dt', { text: 'To' }), h('dd', { text: to.length ? to.join(', ') : 'No one yet' }),
          h('dt', { text: 'Status' }), h('dd', { text: r && r.enabled ? 'On' : 'Off' })),
        rows.length ? h('div', { class: 'c4-email-body' }, rows.map(function (x) { return h('p', {}, h('b', { text: x[0] + ': ' }), x[1]); }))
          : h('p', { class: 'note', text: 'Nothing to report yet. The summary fills in after your next check.' })),
        h('p', { class: 'note', text: 'Citebase prepares this text. You send it from your own email. Nothing goes out by itself.' }),
        h('a', { class: 'btn ghost small', href: CB.nav.href(slug, 'outreach'), text: 'Set it up in Outreach' }));
    } });
  }

  // Reports: the latest numbers, share a page, check someone else's site, preview the weekly summary and download the project.
  function reports(body, d, slug, reload, tools) {
    var F = CB.flows, brandName = (d.brand && d.brand.name) || slug;
    body.appendChild(h('div', { class: 'head' }, h('h2', { title: 'Share your results, make a report for a prospect, or download everything.', text: 'Reports' })));
    var strip = summaryStrip(d, slug);
    if (strip) body.appendChild(strip);
    var grid = h('div', { class: 'report-grid' });
    // One main button on the page: the share link. Every other tile is quiet.
    grid.appendChild(tile('share', 'Share a report', 'Make a public page with your latest results. You choose what it shows and see it first. Anyone with the link can open it.', null,
      button('Make a share link', function () { F.report(slug, false, brandName); })));
    if (CB.hasProjectWork && (d.snapshots || []).some(function (round) { return !round.older_metric; })) {
      grid.appendChild(tile('users', 'Report for a prospect', 'Make a short public page with your brand name and your AI result totals. Good to send before a first sales call.', null,
        button('Make a report', function () { F.report(slug, true, brandName); }, true)));
    }
    if (CB.hasProjectWork && CB.sidePanel) {
      var weekly = h('div', {});
      grid.appendChild(tile('mail', 'Weekly summary', 'See the short weekly text Citebase prepares: what changed, what needs a decision and the next check.', weekly,
        button('Preview', function () { previewSummary(slug); }, true)));
      // One line: On or Off, and how many people get it.
      CB.retry.load(weekly, { what: 'the weekly summary', ask: function () { return CB.work(slug, 'digest_get', {}); },
        look: function () { return h('div', {}, h('p', { class: 'report-line' }, CB.icon('calendar', 'ic'), CB.partWait('Checking…', 'line'))); },
        draw: function (r) {
          var n = ((r && r.recipients) || []).length;
          weekly.appendChild(h('p', { class: 'report-line' }, CB.icon('calendar', 'ic'), h('span', { text: (r && r.enabled ? 'Weekly · ' : 'Off · ') + (n === 1 ? '1 person' : n + ' people') })));
        } });
    }
    grid.appendChild(tile('down', 'Download the project', 'Get everything saved for this project as one file (JSON): results, questions, keywords, sites to contact, email drafts and settings. App sign-ins are left out. Or get just the AI checks as a spreadsheet (CSV) with percent values.', null,
      button('Everything (JSON)', function (e) { tools.exportProject(slug, d, 'json', e.currentTarget); }, true),
      button('AI checks (CSV)', function () { tools.exportProject(slug, d, 'csv'); }, true)));
    if (CB.hasProjectWork && CB.sheetsUI) grid.appendChild(CB.sheetsUI.overview(slug));
    body.appendChild(grid);
    if (CB.hasProjectWork && !CB.demo && CB.share) body.appendChild(CB.share.linksCard(slug, brandName));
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
    CB.workUI.overview(body, slug, d.questions || [], undefined, CB.workUI.scheduleTools.website(d));
    body.appendChild(CB.workUI.brief(slug));
  }

  CB.projectPages = { reports: reports, schedules: schedules };
})();
