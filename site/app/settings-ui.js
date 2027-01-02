/* Settings pages (wave C6): All settings, Automatic checks, AI assistants, and the Account page.
   Draws only what the saved schedule and the weekly summary setting really say. Pause, Resume and
   Turn on open the same confirmation windows as the schedule details (work.js). Uses window.CB. */
(function () {
  'use strict';
  var CB = window.CB, h = CB.h, M = CB.settingsModels;

  // The long help line stays for screen readers; sighted readers get the title.
  function head(title, text) { return h('div', { class: 'head' }, h('h2', { text: title }), text ? h('p', { class: 'muted sr-only', text: text }) : null); }
  function tile(icon) { return h('span', { class: 'c6-ic', 'aria-hidden': 'true' }, CB.icon(icon, 'ic')); }
  // In the schedule's own time zone, beside "Every Monday at 09:00", which is said in that zone too.
  function stamp(iso, zone) { return iso ? CB.day(iso, zone) : ''; }
  function fact(label, value) { return value ? h('div', {}, h('dt', { text: label }), h('dd', { text: value })) : null; }

  /* ---------- All settings ---------- */
  function all(body, d, slug) {
    var rows = M.landing({ projectWork: CB.hasProjectWork }).map(function (r) {
      return { label: r.label, icon: r.icon, text: r.text, href: CB.nav.path(slug, 'settings', r.key) };
    });
    // Questions and rivals live under AI answers; they are listed here so nothing about the project is hard to find.
    rows.push({ label: 'Questions', icon: 'chat', text: 'The buying questions Citebase asks AI tools (in AI answers).', href: CB.nav.href(slug, 'questions') });
    if (CB.hasProjectWork) rows.push({ label: 'Rivals', icon: 'users', text: 'The rivals you compare against (in AI answers).', href: CB.nav.href(slug, 'competitors') });
    if (CB.hasProjectWork) rows.push({ label: 'Keywords', icon: 'search', text: 'The searches you want to show up for (in Google).', href: CB.nav.href(slug, 'keywords') });
    rows.push({ label: 'Account', icon: 'user', text: 'Who is signed in, and where your projects are saved.', href: '#/account' });
    body.appendChild(head('All settings', 'Everything you can set up for ' + (d.label || (d.brand && d.brand.name) || slug) + ', in one place.'));
    body.appendChild(h('ul', { class: 'c6-list card', 'aria-label': 'Settings sections' }, rows.map(function (r) {
      return h('li', {}, h('a', { class: 'c6-row', href: r.href }, tile(r.icon),
        h('span', { class: 'c6-row-t', title: r.text }, h('b', { text: r.label }), h('small', { class: 'sr-only', text: r.text })), CB.icon('chev', 'ic c6-chev')));
    })));
  }

  /* ---------- Automatic checks ---------- */
  function checkCard(c, actions) {
    var fx = [fact('How often', c.how), fact('Next run', stamp(c.next, c.zone)), fact('Last run', stamp(c.last, c.zone)), c.last && c.lastStatus ? fact('Result', c.lastStatus) : null].filter(Boolean);
    return h('article', { class: 'c6-card', 'data-check': c.key, 'data-state': c.state, 'aria-label': c.title },
      h('div', { class: 'c6-card-top' }, tile(c.icon), h('h3', { text: c.title }), h('span', { class: 'c6-state', text: c.stateLabel })),
      h('p', { class: 'c6-what', text: c.what }), c.detail ? h('p', { class: 'c6-detail', text: c.detail }) : null,
      fx.length ? h('dl', { class: 'c6-facts' }, fx) : null, actions ? h('div', { class: 'c6-card-foot' }, actions) : null);
  }
  function scheduleHead(slug, entry, hdr, questions, reload) {
    var T = CB.workUI.scheduleTools;
    var button = null;
    if (CB.demo) button = h('p', { class: 'muted', title: 'This is a sample schedule. Sign in to manage checks for your website.', text: 'Sample schedule. Sign in to manage.' });
    else if (hdr.action) button = h('button', { type: 'button', class: 'btn small' + (hdr.action === 'pause' ? ' ghost' : ''),
      text: hdr.action === 'pause' ? 'Pause all automatic checks' : 'Resume automatic checks',
      onclick: function () { (hdr.action === 'pause' ? T.pause : T.resume)(slug, entry, reload, questions); } });
    var fx = [fact('How often', hdr.how), fact('Next run', stamp(hdr.next, hdr.zone)), fact('Last run', stamp(hdr.last, hdr.zone))].filter(Boolean);
    return h('section', { class: 'card c6-head-card', 'aria-label': 'Your schedule', 'data-state': hdr.state },
      h('div', { class: 'card-top' }, h('div', {}, h('h3', { text: 'Your schedule' }), h('p', { class: 'sub', text: 'One schedule runs every check below that is on.' })),
        h('span', { class: 'c6-state', text: hdr.stateLabel })),
      fx.length ? h('dl', { class: 'c6-facts' }, fx) : null,
      hdr.problem ? h('p', { class: 'c6-problem', role: 'alert' }, CB.icon('alert', 'ic'), h('span', { text: hdr.problem })) : null,
      h('div', { class: 'sched-acts' }, CB.scheduleHealth.buttons(slug, entry, { questions: questions, reload: reload }), button));
  }
  function emptyState(slug, questions, reload) {
    var T = CB.workUI.scheduleTools;
    return h('section', { class: 'card c6-empty', 'aria-label': 'No automatic checks yet' }, tile('calendar'),
      h('div', {}, h('h3', { text: 'Nothing runs on its own yet' }),
        h('p', { class: 'c6-what', id: 'c6-empty-why', text: 'Pick a day, and Citebase repeats your checks for you. Nothing starts without your yes.' }),
        h('button', { type: 'button', class: 'btn small', 'aria-describedby': 'c6-empty-why', text: 'Turn on automatic checks', onclick: function () { T.editor(slug, reload, null, questions); } })));
  }
  function automatic(body, d, slug, reload) {
    var T = CB.workUI.scheduleTools, questions = d.questions || [];
    body.appendChild(head('Automatic checks', 'Checks that run on their own, so you do not have to remember. You can still run any check by hand.'));
    var host = h('div', { class: 'c6-auto' });
    body.appendChild(host);
    var part = CB.retry.load(host, { what: 'your automatic checks', ask: function () {
      return Promise.all([T.list(slug), T.digest(slug).catch(function () { return null; })]);
    }, draw: function (r) {
      if (!r[1]) CB.retry.watch(host, part.refresh);
      var rows = (r[0] && r[0].schedules) || [], entry = rows[0] || null, digest = r[1];
      var cards = M.checkCards(entry, digest).filter(function (c) { return c.key !== 'summary' || digest; });
      if (!entry) host.appendChild(emptyState(slug, questions, reload));
      else host.appendChild(scheduleHead(slug, entry, M.scheduleHeader(entry), questions, reload));
      host.appendChild(h('div', { class: 'c6-grid' }, cards.map(function (c) {
        var act = null;
        if (c.action === 'turn_on') act = h('button', { type: 'button', class: 'btn tiny ghost', text: 'Turn on',
          'aria-label': 'Turn on ' + c.title.toLowerCase(), onclick: function () { T.editor(slug, reload, entry, questions, undefined, c.key, T.website(d)); } });
        if (c.action === 'summary' && CB.hasProjectWork) act = h('a', { class: 'btn tiny ghost', href: CB.nav.href(slug, 'outreach'),
          text: c.included ? 'Change in Outreach' : 'Set up in Outreach' });
        return checkCard(c, act);
      })));
      if (rows.length > 1) host.appendChild(h('p', { class: 'note', text: 'This project has more than one schedule. The first is shown here. Open the details below to see them all.' }));
      // The full schedule details, limits, reminders and the follow-on offer stay available, tucked away.
      var more = h('details', { class: 'card c6-more' }, h('summary', { text: 'Schedule details, limits and reminders' }));
      var inner = h('div', {}); more.appendChild(inner);
      CB.workUI.overview(inner, slug, questions, reload, T.website(d));
      host.appendChild(more);
    } });
  }

  /* ---------- AI assistants ---------- */
  function mark(c) {
    return (c.logo && CB.logoTile(c.logo)) || h('span', { class: 'lt lt-letter', 'aria-hidden': 'true', text: c.letter });
  }
  // Every button on this page is a quiet one. said: the words of the toast, when "Copied" alone is not enough.
  function copyButton(label, name, text, said) {
    return h('button', { type: 'button', class: 'btn tiny ghost', text: label, 'aria-label': name,
      onclick: function (e) { CB.flows.copy(text, e.currentTarget, said); } });
  }
  function guideLink(c) {
    return c.docs ? h('a', { class: 'ext', href: c.docs, target: '_blank', rel: 'noopener noreferrer' },
      (/docs\.apify\.com/.test(c.docs) ? 'Apify' : c.name) + ' guide', h('span', { 'aria-hidden': 'true', text: ' ↗' })) : null;
  }
  // The steps of one assistant. as-steps: the fold of the assistant's door (page-assistant.css), so a long command wraps the same way.
  function stepsOf(c, id) {
    var steps = h('div', { class: 'c6-as-body as-steps', id: id }, h('ol', {}, c.steps.map(function (s) { return h('li', { text: s }); })),
      h('div', { class: 'copybox' }, h('code', { text: c.copy })), guideLink(c));
    steps.hidden = true;
    return steps;
  }
  /* One assistant, one row of three parts, in the order they are seen: the line that opens the steps, the copy button,
     the steps. So the Tab key and a screen reader meet the copy button before the steps, on a wide screen and on a phone.
     The line has no aria-label: its name is the words on it. */
  function assistantRow(c, i) {
    var id = 'c6-as-steps-' + i, steps = stepsOf(c, id);
    var line = h('button', { type: 'button', class: 'c6-as-line', 'aria-expanded': 'false', 'aria-controls': id },
      mark(c), h('span', { class: 'c6-row-t' }, h('b', { text: c.name }), h('small', { text: c.kind })),
      h('span', { class: 'c6-as-more', text: 'Steps' }), CB.icon('chev', 'ic c6-chev'));
    line.addEventListener('click', function () {
      var open = line.getAttribute('aria-expanded') !== 'true';
      line.setAttribute('aria-expanded', String(open));
      steps.hidden = !open;
    });
    return h('li', { class: 'c6-as', 'data-assistant': c.name }, line,
      h('span', { class: 'c6-as-act' }, copyButton(c.copyLabel, c.copyLabel + ' for ' + c.name, c.copy)), steps);
  }
  function askRow(a) {
    return h('li', {}, h('div', { class: 'c6-row' }, tile(a.icon), h('span', { class: 'c6-row-t', title: a.text }, h('b', { text: a.title })),
      copyButton('Copy', 'Copy: ' + a.title, a.text, 'Copied. Paste it into your assistant.')));
  }
  function assistants(body, d, slug) {
    var site = d && d.brand && (d.brand.domain || d.brand.name);
    var cards = M.assistantCards(CB.guide.clients, CB.guide.address), asks = M.asks(slug, site);
    body.appendChild(h('div', { class: 'head' }, h('div', {}, h('h2', { text: 'AI assistants' }),
      h('p', { class: 'c6-lede', text: 'Sign in to your assistant with the same Apify account as this dashboard. Every email waits for your yes, unless you turn on autopilot.' }))));
    body.appendChild(cards.length ? h('ul', { class: 'c6-list card', 'aria-label': 'Assistants' }, cards.map(assistantRow))
      : h('p', { class: 'note', text: 'The list of assistants did not load. Reload the page to try again.' }));
    if (asks.length) body.appendChild(h('section', { class: 'c6-asks', 'aria-labelledby': 'c6-asks-title' }, h('h3', { id: 'c6-asks-title', text: 'Things to ask' }),
      h('ul', { class: 'c6-list card' }, asks.map(askRow))));
  }

  /* ---------- Account ---------- */
  function card(title, text, action) {
    return h('section', { class: 'card c6-card-plain' }, h('h3', { text: title }), h('p', { class: 'c6-what', text: text }), action);
  }
  function whoCard() {
    var name = h('dd', {}, CB.partWait('Loading your name…', 'line'));
    var says = h('span', { text: 'Sign out' });
    var out = h('button', { type: 'button', class: 'btn small ghost', onclick: function () { CB.signOutWith(out, says); } }, CB.icon('out', 'ic'), says);
    CB.whoami().then(function (who) { name.textContent = who || (CB.demo ? 'Sample data' : 'Name not available'); });
    return h('section', { class: 'card c6-who', 'aria-label': 'Apify account' }, h('h3', { text: 'Apify account' }),
      h('dl', { class: 'facts' }, h('div', {}, h('dt', { text: 'Signed in as' }), name)),
      h('details', { class: 'c6-sub' }, h('summary', { text: 'What does signing in allow?' }),
        M.signInAllows(CB.cfg.oauth && CB.cfg.oauth.session === false).map(function (t) { return h('p', { class: 'muted', text: t }); })),
      CB.demo ? null : out);
  }
  function account(main) {
    main.appendChild(h('div', { class: 'head' }, h('div', {}, h('h1', { text: 'Account' }))));
    main.appendChild(h('div', { class: 'grid2 even' }, whoCard(), h('div', { class: 'c6-pair' },
      card('Your saved projects', 'Citebase keeps your projects, answers and reports in your own Apify account.',
        h('a', { class: 'btn ghost small', href: 'https://console.apify.com/', target: '_blank', rel: 'noopener noreferrer', text: 'Open your Apify account' })),
      card('AI assistants', 'Open a saved project from the AI assistant you already use.',
        h('a', { class: 'btn ghost small', href: CB.guide.assistantRoute(), text: 'Connect an AI assistant' })))));
    main.appendChild(h('p', { class: 'c6-foot' }, h('a', { class: 'ext', href: '../glossary/', text: 'Glossary' })));
  }

  CB.settingsUI = { all: all, automatic: automatic, assistants: assistants, account: account };
})();
