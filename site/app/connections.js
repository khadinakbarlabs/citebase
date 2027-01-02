/* Citebase project Connections page: one card per data source with a plain status. Uses window.CB from core.js. */
(function () {
  'use strict';
  var CB = window.CB;

  /* ---------- status logic (pure; covered by tests/browser/connections.test.cjs) ---------- */
  var CHECKING = { tone: 'checking', label: 'Checking…', detail: 'Checking this connection.' };
  function googleStatus(state, noun) {
    noun = noun || 'property';
    if (!state) return CHECKING;
    if (state.configured === false) return { tone: 'off', label: 'Not available',
      detail: noun === 'location' ? 'Google Business Profile is not switched on for this Citebase website yet.'
        : 'Google connections are not switched on for this Citebase website yet.' };
    var over = CB.connectSteps && CB.connectSteps.trouble(state, 'Google');
    if (over) return over;
    if (state.error) return CB.connectionTrouble(state, 'Reconnect');
    if (!state.connected) return { tone: 'off', label: 'Not set up', detail: 'Connect to import a read-only report of the last 28 days.' };
    if (!state.property) return { tone: 'action', label: 'Needs action', signedIn: true,
      detail: 'Signed in to Google. Choose ' + noun + ' to pick the one that matches this website.' };
    var last = state.last_import;
    return { tone: 'good', label: 'Connected', account: (last && last.summary && last.summary.name) || state.property_label || state.property,
      sync: last ? 'Last import ' + CB.day(last.observed_at || last.end_date) + ' · covers ' + CB.day(last.start_date) + ' to ' + CB.day(last.end_date) +
          (typeof last.count === 'number' ? ' · ' + last.count + (last.count === 1 ? ' row' : ' rows') : '')
        : 'No import yet. Choose Import 28 days.' };
  }
  function gmailStatus(state) {
    if (!state) return CHECKING;
    if (state.configured === false) return { tone: 'off', label: 'Not available',
      detail: 'Gmail sending is not switched on for this Citebase website yet.' };
    var over = CB.connectSteps && CB.connectSteps.trouble(state, 'Google');
    if (over) return over;
    if (state.error) return CB.connectionTrouble(state, 'Reconnect');
    if (!state.connected) return { tone: 'off', label: 'Not set up', detail: 'Connect Gmail to send outreach emails you approve, from your own address.' };
    return { tone: 'good', label: 'Connected', detail: 'Ready to send outreach emails. Every email waits for your yes, unless you turn on autopilot.' };
  }
  var HOW = {
    bots: 'Choose your website’s access log.',
    traffic: 'Choose a file from your analytics tool.'
  };
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function month(m) { var x = /^(\d{4})-(\d{2})/.exec(m || ''); return x ? MONTHS[+x[2] - 1] + ' ' + x[1] : ''; }
  // What a saved file covers: the log's days, or the export's first and last month.
  function coverage(kind, record) {
    var period = record.period || {}, months = (record.by_month || []).map(function (r) { return r.month; }).filter(Boolean);
    if (kind === 'bots' && period.from && period.to) return 'covers ' + CB.day(period.from) + ' to ' + CB.day(period.to);
    if (months.length) return 'covers ' + month(months[0]) + (months.length > 1 ? ' to ' + month(months[months.length - 1]) : '');
    return '';
  }
  function savedStatus(kind, record) {
    if (!record) return { tone: 'off', label: 'Not set up', detail: HOW[kind] };
    var covers = coverage(kind, record);
    var sync = record.date ? 'Last saved ' + CB.day(record.date) + (covers ? ' · ' + covers : '') : covers ? covers[0].toUpperCase() + covers.slice(1) : '';
    return { tone: 'good', label: 'Saved', sync: sync, detail: 'Add a newer file to update it.' };
  }
  function summary(tones) {
    var count = function (t) { return tones.filter(function (x) { return x === t; }).length; };
    var good = count('good'), action = count('action'), off = count('off'), checking = count('checking'), unread = count('unread');
    if (!good && !action && !checking && !unread) return 'Nothing connected yet';
    var parts = good ? [good + ' ready'] : [];
    if (action) parts.push(action + (action === 1 ? ' needs action' : ' need action'));
    if (checking) parts.push('checking the rest…');
    else if (off) parts.push(off + ' not set up');
    if (unread) parts.push(unread + ' not checked');
    return parts.join(' · ');
  }

  /* ---------- page ---------- */
  // The room each card took when its answer was in, for one project at one screen width. A card that checks again
  // holds that room, so the cards under it stay where they are. Kept for this tab only.
  var ROOM = 'cb.cn.room', ROOM_MS = 150;
  function screenWidth() { return window.innerWidth || 0; }
  function roomOf(slug) {
    try {
      var kept = JSON.parse(sessionStorage.getItem(ROOM) || 'null');
      return kept && kept.project === slug && kept.width === screenWidth() ? kept.tall || {} : {};
    } catch (e) { return {}; }
  }
  function keepRoom(slug, cards) {
    var tall = {};
    cards.forEach(function (c) { if (c.node.isConnected && c.node.offsetHeight > 0) tall[c.key] = c.node.offsetHeight; });
    if (!Object.keys(tall).length) return;
    try { sessionStorage.setItem(ROOM, JSON.stringify({ project: slug, width: screenWidth(), tall: tall })); } catch (e) { /* storage is off: the sheet's own room is used */ }
  }
  var SOON = [
    { key: 'cloudflare', name: 'Cloudflare AI bot stats', icon: 'site', short: 'AI bot stats, no log file', text: 'Which AI bots visit your site, read straight from Cloudflare. No log file needed.' }
  ];
  function route(slug) { return CB.nav.href(slug, 'connections'); }
  // Cards whose key is not itself a mark name. null: no brand mark (the card is not one service).
  var LOGO_FOR = { replies: null, bots: null, traffic: null };
  // Connect and Reconnect buttons carry the service's mark. Each service draws its own buttons after a status
  // check, so the card watches its action area and adds the mark to those buttons as they appear. Look only.
  // The tile already names the service, so "Connect Google Analytics 4" shows as "Connect"; the full name stays as the
  // button's accessible name and hover text.
  function shortLabel(button) {
    var label = button.textContent.trim();
    if (!/^Connect \S/.test(label) || button.hasAttribute('aria-label')) return;
    var holder = Array.prototype.filter.call(button.childNodes, function (n) {
      return (n.nodeType === 3 || (n.nodeType === 1 && n.tagName === 'SPAN' && !n.classList.contains('lchip'))) && n.textContent.trim();
    })[0];
    if (!holder) return;
    button.setAttribute('aria-label', label); button.title = label;
    holder.textContent = 'Connect';
  }
  function markButtons(slot, id) {
    if (typeof MutationObserver !== 'function') return;
    function decorate() {
      Array.prototype.forEach.call(slot.querySelectorAll('button.btn, a.btn'), function (button) {
        shortLabel(button);
        if (!id || button.querySelector('svg.lg') || !/^(Connect|Reconnect|Sign in)\b/.test(button.textContent.trim())) return;
        var logo = CB.logo(id, 14);
        if (logo) button.insertBefore(CB.h('span', { class: 'lchip', 'aria-hidden': 'true' }, logo), button.firstChild);
      });
    }
    new MutationObserver(decorate).observe(slot, { childList: true, subtree: true });
    decorate();
  }

  // A sign-in this tab came back from without a connection. Read once; kept while this same address is open, because the
  // page can be drawn again (a finished import, new look settings) before anyone has read it.
  var cameBack = null;
  var asked = null; // the card whose Try again drew the page again
  function returned(slug) {
    var fresh = CB.connectSteps.problem(slug);
    if (fresh) cameBack = { problem: fresh, address: location.hash };
    return cameBack && cameBack.problem.project === slug && cameBack.address === location.hash ? cameBack.problem : null;
  }
  // Shopify needs a store address and WordPress its own window; every other app goes straight back to its sign-in page.
  function startAgain(problem, slug) {
    if (problem.card === 'shopify') return CB.shopifyUI.again(slug, problem.detail);
    if (problem.card === 'wordpress') return CB.wordpressUI.again(slug);
    return CB.connectSteps.start(problem.card, slug);
  }

  function render(body, d, slug, reload) {
    var h = CB.h, icon = CB.journey.icon, live = Boolean(CB.googleUI && CB.hasProjectWork && !CB.demo);
    if (live) CB.connectSteps.here(slug);
    var cards = [], total = h('p', { class: 'cn-summary', 'aria-live': 'polite' }), room = roomOf(slug), measured = 0;
    // One short line: how many are ready, need action or are not set up.
    var slow = null;
    function refreshSummary() {
      var tones = cards.map(function (c) { return c.tone; });
      // While nothing is known yet the line is a wait, so it shows as a grey line with its words kept for screen readers.
      var words = summary(tones), nothingYet = words === 'checking the rest…';
      if (nothingYet && CB.waitLine) CB.waitLine(total, 'Checking your connections', true);
      else total.textContent = words;
      if (slow && tones.indexOf('checking') < 0) { slow.stop(); slow = null; }
      // Every answer is in: a moment later, when the cards have their buttons, their heights are kept for the next look.
      var turn = ++measured;
      if (tones.indexOf('checking') < 0) setTimeout(function () { if (turn === measured) keepRoom(slug, cards); }, ROOM_MS);
    }
    function checkAgain() { return reload(); }
    // The page asks again without a press, so it stays where the person is.
    function bySelf() { var back = CB.redraw.keepPlace(), read = reload(); back(); return read; }
    // The project's own storage could not be opened: every card has that same trouble, so it is said once, here.
    var stuck = h('div', { class: 'read-failed', role: 'alert', hidden: true }, h('p'), h('button', { type: 'button', class: 'btn tiny', text: 'Try again', onclick: function () { asked = null; checkAgain(); } }));

    function card(opts) {
      var dot = h('span', { class: 'cn-dot', 'aria-hidden': 'true' }), word = h('span', { class: 'cn-word' });
      var badge = h('span', { class: 'cn-badge', role: 'img' }, dot, word), detail = h('div', { class: 'cn-detail' });
      // The service's own mark when there is one (logos.js); a plain line icon for the rest.
      var mark = CB.logo && LOGO_FOR[opts.key] !== null ? CB.logo(LOGO_FOR[opts.key] || opts.key, 24) : null;
      var account = h('p', { class: 'cn-fact' }), sync = h('p', { class: 'cn-fact' });
      // The one-line gist is the tile's hover text; the full sentence shows when the tile opens and is read out with the name.
      var what = h('p', { class: 'cn-what', id: 'cn-what-' + opts.key, text: opts.text });
      var toggle = h('button', { type: 'button', class: 'btn ghost small cn-toggle', 'aria-expanded': 'false', 'aria-controls': 'cn-more-' + opts.key });
      var more = h('div', { class: 'cn-more', id: 'cn-more-' + opts.key }, what, h('div', { class: 'cn-status' }, account, sync), detail);
      var node = h('article', { class: 'cn-card', 'data-connection': opts.key, 'aria-labelledby': 'cn-' + opts.key, 'aria-describedby': 'cn-what-' + opts.key },
        h('header', { class: 'cn-head' }, h('span', { class: 'cn-mark' + (mark ? ' has-logo' : ''), 'aria-hidden': 'true' }, mark || icon(opts.icon, 'jr-icon')),
          h('h3', { id: 'cn-' + opts.key, class: 'cn-name', title: opts.short || opts.text, text: opts.name }), badge),
        h('div', { class: 'cn-act' }, toggle), more);
      var entry = { key: opts.key, name: opts.name, node: node, tone: 'checking', slot: null, open: false, told: null };
      if (room[opts.key] && node.style) node.style.minHeight = room[opts.key] + 'px';   // while it checks: the room it took last time
      // What shows: problems and the connect button stay in view; a working connection folds into one Manage button.
      function layout() {
        var calm = entry.tone === 'good' || entry.tone === 'idle';
        var hasMore = calm && Boolean(entry.slot || account.textContent || sync.textContent || detail.textContent);
        toggle.hidden = !hasMore;
        toggle.textContent = entry.open ? 'Close' : entry.slot ? 'Manage' : 'Details';
        toggle.setAttribute('aria-expanded', String(entry.open));
        node.classList.toggle('is-open', entry.open && hasMore);
        more.hidden = !((entry.open && hasMore) || (!calm && detail.textContent));
        what.hidden = !(entry.open && hasMore);
        account.hidden = !account.textContent || !(entry.open && hasMore); sync.hidden = !sync.textContent || !(entry.open && hasMore);
        detail.hidden = !detail.textContent || (calm && !(entry.open && hasMore));
        // Not checked: no button that guesses whether the app was ever connected.
        if (entry.slot) entry.slot.hidden = entry.tone === 'unread' || (calm && !entry.open);
      }
      toggle.addEventListener('click', function () { entry.open = !entry.open; layout(); });
      entry.openUp = function () { if (!toggle.hidden) { entry.open = true; layout(); } };
      entry.layout = layout;
      // Right under the name, whatever state the card is in: what happened, and the way to start again when there is one.
      entry.tell = function (text, again) {
        var line = h('p', { text: text }), retry = h('button', { type: 'button', class: 'btn tiny', text: 'Try again' });
        retry.addEventListener('click', async function () {
          retry.disabled = true;
          try { await again(); } catch (e) { line.textContent = CB.plainMessage(e.message); } finally { retry.disabled = false; }
        });
        if (entry.told) entry.told.remove();
        entry.told = h('div', { class: 'cn-detail' }, again ? h('div', { class: 'read-failed', role: 'alert' }, line, retry) : h('div', { role: 'status' }, line));
        node.insertBefore(entry.told, node.children[1]);
      };
      entry.set = function (s) {
        if (s.store) {
          stuck.firstChild.textContent = s.store; stuck.hidden = false;
          // A press on this card is answered on this card: the line at the top of the page can be out of sight.
          if (asked === opts.key || (entry.tone !== 'checking' && entry.tone !== 'unread')) s = Object.assign({}, s, { detail: s.store, retry: function () { asked = opts.key; checkAgain(); } });
        }
        if (s.tone === 'unread' && entry.tone !== 'unread' && CB.report) CB.report('unread');
        if (!s.store && s.tone === 'unread' && !s.retry) s = Object.assign({ retry: checkAgain }, s);
        if (asked === opts.key && !s.store && s.tone !== 'checking') asked = null; // it had its answer: a later visit says it at the top again
        // Connected after all, without leaving the page (WordPress with a code): the old news goes.
        // An old or used sign-in link beside an app that is signed in is old news too.
        if (entry.told && ((s.tone === 'good' && (entry.tone === 'off' || entry.tone === 'action')) || (entry.oldLink && (s.tone === 'good' || s.signedIn)))) { entry.told.remove(); entry.told = null; cameBack = null; }
        // "Not used yet" is not a gap to fill, so it is left out of the "not set up" count.
        entry.tone = s.label === 'Not used yet' ? 'idle' : s.tone; node.dataset.tone = s.tone;
        if (s.tone !== 'checking' && node.style) node.style.minHeight = '';
        badge.setAttribute('aria-label', s.label); badge.title = s.label;
        // Colour is never the only signal: the dot changes shape too, and a problem also says so in words.
        // A service that is not switched on has no button, so its tile says so instead of sitting empty.
        var unavailable = s.label === 'Not available';
        node.classList.toggle('is-unavailable', unavailable);
        word.textContent = s.tone === 'action' ? s.label : unavailable ? 'Not available yet' : '';
        account.textContent = s.account ? (opts.accountLabel || 'Account') + ': ' + s.account : '';
        sync.textContent = s.sync || '';
        CB.clear(detail);
        // Long, calm explanations sit behind one tap; problems stay in view.
        // Still checking: a grey line and a grey button where the words and the button will land; the words stay for screen readers.
        if (s.tone === 'checking' && s.detail && CB.partWait) detail.appendChild(CB.partWait(s.detail, 'action'));
        else if (s.retry) detail.appendChild(h('div', { class: 'read-failed', role: 'alert' }, h('p', { text: s.detail }),
          h('button', { type: 'button', class: 'btn tiny', text: 'Try again', onclick: s.retry })));
        else if (s.detail && s.tone !== 'action' && s.detail.split(/\s+/).length > 9) detail.appendChild(h('details', {}, h('summary', { text: 'How it works' }), h('p', { text: s.detail })));
        else if (s.detail) detail.appendChild(h('p', { text: s.detail }));
        layout(); refreshSummary();
        if (s.tone === 'unread') CB.retry.watch(body, bySelf, function () { return CB.redraw.free() && !cards.some(function (c) { return c.open; }); });
      };
      if (opts.manage) { entry.slot = h('div', { class: 'cn-manage' }); node.appendChild(entry.slot); markButtons(entry.slot, mark ? LOGO_FOR[opts.key] || opts.key : null); }
      cards.push(entry);
      return entry;
    }
    function group(title, note, list) {
      var id = 'cn-note-' + title.toLowerCase().replace(/[^a-z]+/g, '-');
      // The one-line rule for the group sits behind the heading (hover or tap) and is read out with it.
      return h('section', { class: 'cn-group', 'aria-labelledby': id + '-h', 'aria-describedby': note ? id : null },
        h('div', { class: 'cn-group-head' }, h('h2', { id: id + '-h', title: note || null, text: title }), note ? h('p', { id: id, hidden: true, text: note }) : null),
        h('div', { class: 'cn-grid' }, list.map(function (c) { return c.node; })));
    }
    function offline(c, what) {
      c.set(CB.demo ? { tone: 'off', label: 'Not set up', detail: '' }
        : { tone: 'off', label: 'Not available', detail: 'Connect ' + what + ' from the signed-in Citebase website.' });
      // The sample lets a visitor walk the steps with stand-in data. The card never changes: nothing is connected.
      // The same quiet outline as every other card button, and words that say what the press does.
      if (CB.demo) {
        c.slot = h('div', { class: 'cn-manage' }, CB.parts.button('Try connecting',
          function () { CB.connectSteps.practice({ app: LOGO_FOR[c.key] || c.key, name: c.name, website: sampleSite }); },
          { small: true, attrs: { title: 'Practice only. Sign in to connect.', 'aria-label': 'Try connecting ' + c.name + '. Practice only.' } }));
        c.node.appendChild(c.slot); c.layout();
      }
    }
    var sampleSite = d && d.brand && CB.host ? CB.host(d.brand.site || d.brand.domain || '') : '';

    // Google reporting: each card hosts the existing Google panel actions for one service.
    function googleCard(service, name, logo, text, short) {
      var local = service === 'gbp';
      var c = card({ key: service, name: name, icon: logo, logo: true, text: text, short: short, manage: live, accountLabel: local ? 'Business' : 'Property' });
      if (!live) { offline(c, 'Google account'); return c; }
      c.set(googleStatus(null));
      c.slot.appendChild(CB.googleUI.panel(slug, { only: service, returnTo: 'connections', onOpen: function () { c.openUp(); },
        onState: function (state) { c.set(googleStatus(state, local ? 'location' : 'property')); } }));
      return c;
    }
    var gsc = googleCard('gsc', 'Google Search Console', 'logo-gsc', 'The Google searches that show your site, with views, clicks and position.', 'Searches, clicks and position');
    var ga4 = googleCard('ga4', 'Google Analytics 4', 'logo-ga', 'Visits to your site, including people who click through from ChatGPT, Perplexity and other AI assistants.', 'Visits, including from AI');
    var gbp = googleCard('gbp', 'Google Business Profile', 'logo-google', 'For local businesses: your Google profile, calls, direction requests, website clicks and reviews.', 'Local profile, calls, reviews');

    var gmail = card({ key: 'gmail', name: 'Gmail sending', icon: 'logo-google', logo: true, manage: live,
      short: 'Send approved outreach emails', text: 'Sends the outreach emails you approve in Outreach, from your own Gmail address.' });
    if (live) gmailActions(gmail, slug); else offline(gmail, 'Gmail');
    var docs = card({ key: 'docs', name: 'Google Docs', icon: 'logo-google', logo: true, manage: live && !!CB.googleDocs,
      short: 'Edit drafts in Google Docs', text: 'Open your content and email drafts in Google Docs, edit them there and bring the edits back.' });
    if (live && CB.googleDocs) CB.googleDocs.connectionActions(docs, slug); else offline(docs, 'Google Docs');

    var sheets = card({ key: 'sheets', name: 'Google Sheets', icon: 'logo-google', logo: true, manage: live,
      short: 'Copy this project to Sheets', text: 'Copies this project into one Google Sheet you own. Email addresses of contacts stay out unless you tick the box. Citebase can only open the sheets it made.' });
    if (live && CB.sheetsUI) { sheets.set(CB.sheetsUI.status(null));
      sheets.slot.appendChild(CB.sheetsUI.controls(slug, { returnTo: 'connections', setState: function (s) { sheets.set(CB.sheetsUI.status(s)); } }));
    } else offline(sheets, 'Google account');
    var indexnow = card({ key: 'indexnow', name: 'Tell search engines (IndexNow)', icon: 'search', manage: live, accountLabel: 'Site',
      short: 'Tell search engines at once', text: 'Tells Bing, Yandex and other search engines the moment you publish or fix a page. No sign-in needed.' });
    if (live && CB.indexNow) CB.indexNow.manage(indexnow, slug); else offline(indexnow, 'site to IndexNow');

    var mailLive = Boolean(CB.outlookUI && CB.hasProjectWork && !CB.demo);
    var outlook = card({ key: 'outlook', name: 'Outlook', icon: 'outreach', manage: mailLive, accountLabel: 'Mailbox',
      short: 'Send approved emails, see replies', text: 'Sends the outreach emails you approve from your own Outlook or Microsoft 365 address, and shows replies to them.' });
    if (mailLive) CB.outlookUI.manage(outlook, slug); else offline(outlook, 'Outlook');

    // Bing Webmaster Tools: status and actions live in bing.js (CB.bingUI).
    var bing = card({ key: 'bing', name: 'Bing Webmaster Tools', icon: 'search', manage: Boolean(CB.bingUI && CB.hasProjectWork && !CB.demo), accountLabel: 'Site',
      short: 'Bing searches, feeding Copilot', text: 'Searches that show your site on Bing, which also feeds Copilot answers.' });
    if (bing.slot) { bing.set(CB.bingUI.status(null)); bing.slot.appendChild(CB.bingUI.panel(slug, { returnTo: 'connections', onOpen: function () { bing.openUp(); },
      onState: function (state) { bing.set(CB.bingUI.status(state)); } })); } else offline(bing, 'Bing account');
    var github = card({ key: 'github', name: 'GitHub', icon: 'plug', manage: live && Boolean(CB.githubUI), accountLabel: 'Repository',
      short: 'Approved fixes to your website’s code', text: 'Sends the fixes you approve to the code of your website. Nothing goes live until you or your developer accept it on GitHub.' });
    if (live && CB.githubUI) CB.githubUI.manage(github, slug); else offline(github, 'GitHub');

    var slack = card({ key: 'slack', name: 'Slack alerts', icon: 'alert', manage: live && !!CB.slackUI, accountLabel: 'Channel',
      short: 'Alerts in one Slack channel', text: 'Posts drops, AI answer changes, outreach replies and a weekly summary to one Slack channel you pick.' });
    if (live && CB.slackUI) CB.slackUI.actions(slack, slug); else offline(slack, 'Slack');
    var shopify = card({ key: 'shopify', name: 'Shopify', icon: 'site', manage: live && !!CB.shopifyUI,
      short: 'Approved fixes to Shopify', text: 'Sends the SEO fixes and blog articles you approve to your Shopify store.', accountLabel: 'Store' });
    if (live && CB.shopifyUI) CB.shopifyUI.mount(shopify, slug); else offline(shopify, 'Shopify store');

    var webflow = card({ key: 'webflow', name: 'Webflow', icon: 'site', manage: live && Boolean(CB.webflowUI),
      short: 'Approved fixes to Webflow', text: 'Sends the page fixes and articles you approve to your Webflow site. Articles arrive as drafts.' });
    if (live && CB.webflowUI) CB.webflowUI.manage(webflow, slug); else offline(webflow, 'Webflow');

    var wordpress = card({ key: 'wordpress', name: 'WordPress', icon: 'site', manage: live && Boolean(CB.wordpressUI), accountLabel: 'Site',
      short: 'Drafts and fixes to WordPress', text: 'Sends drafts and approved title and description fixes to your WordPress site. Nothing goes live until you publish.' });
    if (live && CB.wordpressUI) CB.wordpressUI.manage(wordpress, slug); else offline(wordpress, 'WordPress site');

    var bots = card({ key: 'bots', manage: true, name: 'AI bot visits', icon: 'activity', short: 'AI crawler visits', text: 'Which AI crawlers read your site and whether any are refused. From your server log.' });
    bots.set(savedStatus('bots', d && d.ai_bot_visits));
    var traffic = card({ key: 'traffic', manage: true, name: 'Analytics export', icon: 'traffic', short: 'Monthly AI visits', text: 'Monthly visits from AI assistants, from a file you export from your analytics tool.' });
    traffic.set(savedStatus('traffic', d && d.ai_traffic));
    [bots, traffic].forEach(function (c) {
      c.slot.appendChild(CB.parts.button('Choose a file', function () { CB.fileUpload.open(slug, c.key, reload); }, { small: true }));
    });

    // Email replies: the user's own assistant reads their mail; Citebase never does (site/app/replies.js).
    var replies = card({ key: 'replies', name: 'Email replies', icon: 'outreach',
      short: 'Replies to your outreach', text: 'Your AI assistant checks your Gmail or Outlook for replies to your outreach emails and saves them here.' });
    if (!CB.replies) replies.set({ tone: 'off', label: 'Not used yet', detail: 'Ask your AI assistant to check replies to your outreach emails.' });
    else if (!CB.hasProjectWork || CB.demo || !CB.work) replies.set(CB.replies.status([]));
    else readReplies();
    // A read that failed says so: it is never shown as "not used yet", and "not set up" does not count it.
    function readReplies() {
      replies.set(CB.replies.status(null));
      CB.work(slug, 'prospects_list', {}, true).then(function (r) { replies.set(CB.replies.status((r && r.prospects) || [])); },
        function () { replies.set({ tone: 'unread', label: 'Couldn\u2019t check', detail: 'Couldn\u2019t load your replies.', retry: readReplies }); });
    }

    var soon = SOON.map(function (s) {
      var c = card({ key: s.key, name: s.name, icon: s.icon, short: s.short, text: s.text });
      c.node.classList.add('is-soon'); c.node.setAttribute('aria-disabled', 'true');
      c.set({ tone: 'soon', label: 'Coming soon', detail: '' });
      return c;
    });

    body.appendChild(h('div', { class: 'cn-page' },
      h('header', { class: 'cn-intro' }, h('h2', { class: 'cn-title', 'aria-describedby': 'cn-lede', title: 'Every place Citebase gets data for this project, and what each one needs.', text: 'Connections' }),
        h('p', { id: 'cn-lede', hidden: true, text: 'Every place Citebase gets data for this project, and what each one needs.' }), total),
      stuck,
      group('Live connections', 'Read-only. You approve sending. Disconnect any time.', [gsc, ga4, bing, gbp, gmail, outlook, slack, sheets, docs, indexnow, webflow, github, shopify, wordpress]),
      group('Through your AI assistant', 'Citebase never reads your inbox.', [replies]),
      group('Files you add', 'Choose a file on this device. No sign-in.', [bots, traffic]),
      group('Coming soon', null, soon),
      h('p', { class: 'logo-note', text: 'Logos belong to their owners. Citebase is not affiliated with them.' })));
    refreshSummary();
    if (cards.some(function (c) { return c.tone === 'checking'; })) slow = CB.retry.slowly(total.parentNode, checkAgain);
    var problem = live ? returned(slug) : null, told = problem && cards.find(function (c) { return c.key === problem.card; });
    if (told) told.oldLink = problem.word === 'expired';
    if (told) told.tell(CB.connectSteps.sentence(problem), function () { return startAgain(problem, slug); });
    else if (problem) { cameBack = null; CB.toast(CB.connectSteps.sentence(problem), true); }
    landOnCard(body);
  }
  // "?card=gmail" in the address (from the Inbox "Connect" buttons): scroll to that card, mark it and put focus on its name.
  var landed = ''; // once for one click: a page that is drawn again stays where the person is
  if (window.addEventListener) window.addEventListener('hashchange', function () { landed = ''; });
  function landOnCard(body) {
    if (landed === location.hash) return;
    var query = new URLSearchParams(location.hash.split('?')[1] || '');
    var want = query.get('card') || query.get('item');
    var target = want && Array.from(body.querySelectorAll('[data-connection]')).find(function (n) { return n.dataset.connection === want; });
    if (!target) return;
    landed = location.hash;
    target.classList.add('is-target');
    setTimeout(function () {
      if (!target.isConnected) return;
      var open = target.querySelector('.cn-toggle');
      if (open && !open.hidden && open.getAttribute('aria-expanded') === 'false') open.click();
      target.scrollIntoView({ block: 'center' });
      var name = target.querySelector('h3');
      if (name) { name.tabIndex = -1; name.focus({ preventScroll: true }); }
    }, 0);
  }

  // Gmail sending: status, connect and disconnect through CB.googleUI.gmail.
  function gmailActions(card, slug) {
    var h = CB.h, mail = CB.googleUI.gmail, actions = h('div', { class: 'actions' });
    var active = function () { return actions.isConnected; }, known = {};
    card.slot.appendChild(actions);
    card.set(gmailStatus(null));
    function button(text, run, ghost) {
      var mark = text === 'Disconnect' ? null : CB.journey.icon('logo-google', 'g-logo sm'); // the mark leads to Google
      var b = h('button', { type: 'button', class: ghost ? 'btn ghost' : 'btn' }, mark, h('span', { text: text }));
      b.addEventListener('click', async function () {
        actions.inert = true;
        try { await run(); } catch (e) { if (!e.expired) card.set(gmailStatus({ error: e.message, store: e.store })); } finally { actions.inert = false; }
      });
      actions.appendChild(b);
    }
    async function load() {
      var state;
      try { state = await mail.status(slug); } catch (e) { state = { error: e.message, store: e.store, unchecked: true }; }
      if (active()) draw(state);
    }
    function draw(state) {
      known = state;
      card.set(gmailStatus(state)); actions.replaceChildren();
      if (state.configured === false) return;
      var over = CB.connectSteps.over(state), connect = function () { return mail.connect(slug, active, 'connections'); };
      if (state.connected) button(over ? 'Sign in again' : 'Reconnect Gmail', connect, !over);
      if (state.connected) button('Disconnect', function () {
        CB.connectSteps.confirmDisconnect('gmail', async function () { await mail.disconnect(slug); await load(); });
      }, true);
      else button(state.error ? 'Reconnect Gmail' : 'Connect Gmail', connect);
    }
    CB.connectSteps.whenEnded('gmail', slug, function () { if (active()) draw(Object.assign({}, known, { access: 'ended' })); });
    load();
  }

  CB.connectionsUI = { render: render, route: route,
    status: { google: googleStatus, gmail: gmailStatus, saved: savedStatus, summary: summary } };
})();
