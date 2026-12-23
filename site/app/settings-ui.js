/* Settings pages (wave C6): All settings, Automatic checks, AI assistants, and the Account page.
   Draws only what the saved schedule, the weekly summary setting and Apify usage really say. Pause, Resume and
   Turn on open the same confirmation windows as the schedule details (work.js). Uses window.CB. */
(function () {
  'use strict';
  var CB = window.CB, h = CB.h, M = CB.settingsModels;

  // The long help line stays for screen readers; sighted readers get the title (and an optional few words).
  function head(title, text, gist) { return h('div', { class: 'head' }, h('h2', { text: title }),
    text ? h('p', { class: 'muted' + (gist ? '' : ' sr-only'), text: gist || text, title: gist ? text : null }) : null); }
  // A short label opens the long money or caution lines, so numbers lead and wording waits one tap.
  function fold(label, lines) { var rows = lines.filter(Boolean); return rows.length ? h('details', { class: 'c6-fold' }, h('summary', { text: label }), rows.map(function (t) { return h('p', { class: 'c6-money', text: t }); })) : null; }
  function tile(icon) { return h('span', { class: 'c6-ic', 'aria-hidden': 'true' }, CB.icon(icon, 'ic')); }
  function money(v) { return CB.money && CB.money.fmt ? CB.money.fmt(v) : '$' + Number(v).toFixed(2); }
  function stamp(iso) { return iso ? CB.day(iso) : ''; }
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
    rows.push({ label: 'Account and spend', icon: 'user', text: 'Your Apify account, what you spent this month and your limit.', href: '#/account' });
    body.appendChild(head('All settings', 'Everything you can set up for ' + (d.label || (d.brand && d.brand.name) || slug) + ', in one place.'));
    body.appendChild(h('ul', { class: 'c6-list card', 'aria-label': 'Settings sections' }, rows.map(function (r) {
      return h('li', {}, h('a', { class: 'c6-row', href: r.href }, tile(r.icon),
        h('span', { class: 'c6-row-t', title: r.text }, h('b', { text: r.label }), h('small', { class: 'sr-only', text: r.text })), CB.icon('chev', 'ic c6-chev')));
    })));
  }

  /* ---------- Automatic checks ---------- */
  function checkCard(c, actions) {
    var fx = [fact('How often', c.how), fact('Next run', stamp(c.next)), fact('Last run', stamp(c.last)), c.last && c.lastStatus ? fact('Result', c.lastStatus.replace(/_/g, ' ')) : null].filter(Boolean);
    return h('article', { class: 'c6-card', 'data-check': c.key, 'data-state': c.state, 'aria-label': c.title },
      h('div', { class: 'c6-card-top' }, tile(c.icon), h('h3', { text: c.title }), h('span', { class: 'c6-state', text: c.stateLabel })),
      h('p', { class: 'c6-what', text: c.what }), c.detail ? h('p', { class: 'c6-detail', text: c.detail }) : null,
      fx.length ? h('dl', { class: 'c6-facts' }, fx) : null,
      fold('See price', [c.cost]), actions ? h('div', { class: 'c6-card-foot' }, actions) : null);
  }
  function scheduleHead(slug, entry, hdr, questions, reload) {
    var T = CB.workUI.scheduleTools;
    var button = null;
    if (CB.demo) button = h('p', { class: 'muted', title: 'This is a sample schedule. Sign in to manage checks for your website.', text: 'Sample schedule. Sign in to manage.' });
    else if (hdr.action) button = h('button', { type: 'button', class: 'btn small' + (hdr.action === 'pause' ? ' ghost' : ''),
      text: hdr.action === 'pause' ? 'Pause all automatic checks' : 'Resume automatic checks',
      onclick: function () { (hdr.action === 'pause' ? T.pause : T.resume)(slug, entry, reload, questions); } });
    var fx = [fact('How often', hdr.how), fact('Next run', stamp(hdr.next)), fact('Last run', stamp(hdr.last))].filter(Boolean);
    return h('section', { class: 'card c6-head-card', 'aria-label': 'Your schedule', 'data-state': hdr.state },
      h('div', { class: 'card-top' }, h('div', {}, h('h3', { text: 'Your schedule' }), h('p', { class: 'sub', text: 'One schedule runs every check below that is on.' })),
        h('span', { class: 'c6-state', text: hdr.stateLabel })),
      fx.length ? h('dl', { class: 'c6-facts' }, fx) : null,
      fold('Price and monthly limit', [hdr.money, hdr.month]), button);
  }
  function emptyState(slug, questions, reload) {
    var T = CB.workUI.scheduleTools;
    return h('section', { class: 'card c6-empty', 'aria-label': 'No automatic checks yet' }, tile('calendar'),
      h('div', {}, h('h3', { text: 'Nothing runs on its own yet' }),
        h('p', { hidden: true, id: 'c6-empty-why', text: 'Automatic checks repeat on a day you pick, so new numbers arrive without you asking. Nothing starts without your yes, and the price is shown first.' }),
        fold('See price', [CB.money.line()]),
        h('button', { type: 'button', class: 'btn small', 'aria-describedby': 'c6-empty-why', title: 'Repeat checks on a day you pick. Nothing starts without your yes, and the price is shown first.', text: 'Turn on automatic checks', onclick: function () { T.editor(slug, reload, null, questions); } })));
  }
  function automatic(body, d, slug, reload) {
    var T = CB.workUI.scheduleTools, questions = d.questions || [];
    body.appendChild(head('Automatic checks', 'Checks that run on their own, so you do not have to remember. You can still run any check by hand.'));
    var host = h('div', { class: 'c6-auto' });
    body.appendChild(host);
    var session = CB.sessionId();
    Promise.all([T.list(slug), T.digest(slug).catch(function () { return null; })]).then(function (r) {
      if (session !== CB.sessionId() || !host.isConnected) return;
      var rows = (r[0] && r[0].schedules) || [], entry = rows[0] || null, digest = r[1];
      var cards = M.checkCards(entry, digest).filter(function (c) { return c.key !== 'summary' || digest; });
      if (!entry) host.appendChild(emptyState(slug, questions, reload));
      else host.appendChild(scheduleHead(slug, entry, M.scheduleHeader(entry), questions, reload));
      host.appendChild(h('div', { class: 'c6-grid' }, cards.map(function (c) {
        var act = null;
        if (c.action === 'turn_on') act = h('button', { type: 'button', class: 'btn tiny ghost', text: 'Turn on',
          'aria-label': 'Turn on ' + c.title.toLowerCase(), onclick: function () { T.editor(slug, reload, entry, questions, undefined, c.key); } });
        if (c.action === 'summary' && CB.hasProjectWork) act = h('a', { class: 'btn tiny ghost', href: CB.nav.href(slug, 'outreach'),
          text: c.included ? 'Change in Outreach' : 'Set up in Outreach' });
        return checkCard(c, act);
      })));
      if (rows.length > 1) host.appendChild(h('p', { class: 'note', text: 'This project has more than one schedule. The first is shown here. Open the details below to see them all.' }));
      // The full schedule details, limits, reminders and the follow-on offer stay available, tucked away.
      var more = h('details', { class: 'card c6-more' }, h('summary', { text: 'Schedule details, limits and reminders' }));
      var inner = h('div', {}); more.appendChild(inner);
      CB.workUI.overview(inner, slug, questions, reload);
      host.appendChild(more);
    }, function (e) {
      if (host.isConnected) host.appendChild(h('div', { role: 'alert' }, h('p', { class: 'muted', text: e.message || 'Automatic checks could not be read.' }),
        h('button', { type: 'button', class: 'btn small ghost', text: 'Try again', onclick: reload })));
    });
  }

  /* ---------- AI assistants ---------- */
  function mark(c) {
    return (c.logo && CB.logoTile(c.logo)) || h('span', { class: 'lt lt-letter', 'aria-hidden': 'true', text: c.letter });
  }
  function assistants(body, d, slug) {
    var site = d && d.brand && (d.brand.domain || d.brand.name);
    var asks = M.asks(slug, site);
    body.appendChild(head('AI assistants', 'Use Citebase from the assistant you already use. It reads your saved results and prepares drafts. Citebase never sends or publishes without your yes.', 'Nothing is sent or published without your yes.'));
    body.appendChild(fold('Cost and sign-in', ['Reading saved results can use a little Apify usage. ' + CB.money.NO_FEE, 'Every assistant signs in with the same Apify account as this dashboard.']));
    body.appendChild(h('div', { class: 'c6-grid c6-assist' }, M.assistantCards(CB.guide.clients, CB.guide.address).map(function (c) {
      return h('article', { class: 'c6-card', 'data-assistant': c.name, 'aria-label': c.name },
        h('div', { class: 'c6-card-top' }, mark(c), h('h3', { text: c.name })),
        h('div', { class: 'c6-card-foot' }, h('button', { type: 'button', class: 'btn tiny ghost', text: c.copyLabel,
          'aria-label': c.copyLabel + ' for ' + c.name, onclick: function (e) { CB.flows.copy(c.copy, e.currentTarget); } })),
        h('details', { class: 'c6-sub' }, h('summary', { text: 'Connect steps' }),
          h('ol', {}, c.steps.map(function (s) { return h('li', { text: s }); })),
          h('p', { class: 'c6-detail', text: c.kind }), h('div', { class: 'copybox' }, h('code', { text: c.copy })),
          c.docs ? h('a', { class: 'ext', href: c.docs, target: '_blank', rel: 'noopener noreferrer', text: (/docs\.apify\.com/.test(c.docs) ? 'Apify' : c.name) + ' guide ↗' }) : null),
        h('details', { class: 'c6-sub' }, h('summary', { text: 'Things to ask' }),
          h('ul', { class: 'c6-asks' }, asks.map(function (a) {
            return h('li', {}, h('span', { class: 'c6-ask-t' }, CB.icon(a.icon, 'ic'), h('b', { text: a.title })),
              h('button', { type: 'button', class: 'btn tiny ghost', text: 'Copy', 'aria-label': 'Copy: ' + a.title,
                onclick: function (e) { CB.flows.copy(a.text, e.currentTarget, 'Copied. Paste it into ' + c.name + '.'); } }));
          }))));
    })));
  }

  /* ---------- Account ---------- */
  function card(title, sub, content) {
    return h('section', { class: 'card' }, h('div', { class: 'card-top' }, h('div', {}, h('h3', { text: title }), sub ? h('p', { class: 'sub', text: sub }) : null)), content);
  }
  function spendCard(account) {
    var m = M.spendMeter(account);
    var meter = m.pct == null ? null : h('div', { class: 'c6-meter', 'data-tone': m.tone, role: 'img',
      'aria-label': m.usedText + ' of ' + m.limitText + ' used this month' }, h('span', {}));
    // The page policy blocks style attributes, so the width is set through the style object.
    if (meter) meter.firstChild.style.width = m.pct.toFixed(1) + '%';
    return h('section', { class: 'card c6-spend', 'aria-label': 'Spend this month' },
      h('h3', { text: 'Spent so far this month' }),
      h('p', { class: 'c6-big' }, h('b', { text: m.usedText }), m.limit ? h('span', { text: ' of your ' + m.limitText + ' Apify limit' }) : null),
      meter, h('p', { class: 'c6-left', title: m.sentence, text: m.left != null && m.tone !== 'over' ? money(m.left) + ' left' : m.sentence }),
      fold('How the limit works', ['Citebase charges no fee of its own. Every cost is an Apify run you said yes to.', 'Your limit is set in Apify. Apify stops paid runs when you reach it. Citebase has no separate limit of its own.']),
      h('a', { class: 'btn small ghost', href: 'https://console.apify.com/billing', target: '_blank', rel: 'noopener noreferrer', 'aria-label': 'Change your limit in Apify Billing', title: 'Change your limit in Apify Billing', text: 'Billing ↗' }));
  }
  function whoCard(account) {
    var out = h('button', { type: 'button', class: 'btn small ghost', onclick: async function () {
      out.disabled = true;
      try { await CB.signOut(); } catch (_) { out.disabled = false; CB.toast('Could not sign out. Check your connection and try again.', true); }
    } }, CB.icon('out', 'ic'), 'Sign out');
    return h('section', { class: 'card', 'aria-label': 'Apify account' }, h('h3', { text: 'Apify account' }),
      h('dl', { class: 'facts' }, fact('Signed in as', account.username || 'Unavailable'), fact('Plan', account.plan || 'Unavailable'),
        fact('Data kept for', account.retention == null ? 'Unavailable' : account.retention + ' days'),
        fact('Usage cycle', account.start && account.end ? CB.short(account.start) + ' – ' + CB.short(account.end) : 'Unavailable')),
      h('details', { class: 'c6-sub' }, h('summary', { text: 'What does signing in allow?' }),
        M.signInAllows(CB.cfg.oauth && CB.cfg.oauth.session === false).map(function (t) { return h('p', { class: 'muted', text: t }); })),
      CB.demo ? null : out);
  }
  function account(main) {
    main.appendChild(h('div', { class: 'head' }, h('div', {}, h('h1', { 'aria-describedby': 'acct-lede', title: 'Your Apify account, what you spent this month and where to change your limit.', text: 'Account' }),
      h('p', { id: 'acct-lede', hidden: true, text: 'Your Apify account, what you spent this month and where to change your limit.' }))));
    var top = h('div', { class: 'grid2 even' }, h('p', { class: 'muted', text: 'Loading…' }));
    main.appendChild(top);
    CB.usage.read().then(function (a) {
      CB.clear(top);
      top.appendChild(spendCard(a)); top.appendChild(whoCard(a));
      var rest = h('div', { class: 'grid2 even' });
      if (CB.prepaid.available()) rest.appendChild(CB.prepaid.card(a));
      // The spend card already leads with used, limit and left; the rest of the usage figures sit one tap away.
      rest.appendChild(h('section', { class: 'card' }, h('details', { class: 'c6-fold' }, h('summary', { text: 'Usage and credits' }), CB.usage.summary(a, { short: true }))));
      rest.appendChild(h('section', { class: 'card', 'aria-label': 'Where your projects live' }, h('div', { class: 'card-top' }, h('div', {}, h('h3', { text: 'Saved in your Apify account' }),
        h('p', { class: 'sub', text: 'Citebase saves projects, private answers and shareable reports in your Apify account.' }))),
        h('a', { class: 'btn ghost small', href: 'https://console.apify.com/storage/key-value-stores', target: '_blank', rel: 'noopener noreferrer', 'aria-label': 'Open storage in Apify Console', text: 'Open storage ↗' })));
      main.appendChild(rest);
    }, function (e) { CB.clear(top).appendChild(CB.errorView(e, null)); });
    main.appendChild(card('Connect your assistant', 'Open a saved project from the AI assistant you already use.',
      h('a', { class: 'btn ghost', href: CB.guide.assistantRoute(), text: 'Connect an AI assistant' })));
  }

  CB.settingsUI = { all: all, automatic: automatic, assistants: assistants, account: account };
})();
