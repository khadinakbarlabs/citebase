/* WordPress publishing in the dashboard: the Connections card, a "New WordPress draft" form,
   publishing a Citebase-sent draft after a second yes, and "Send to WordPress" on approved title and
   description fixes. Talks only to /api/wordpress/. Uses window.CB from core.js and CB.flows from flows.js. */
(function () {
  'use strict';
  var CB = window.CB;
  var KIND = { draft: 'Draft', publish: 'Published', fix: 'Fix' };

  /* ---------- status logic (pure; covered by tests/browser/wordpress_ui.test.cjs) ---------- */
  function status(state) {
    if (!state) return { tone: 'checking', label: 'Checking…', detail: 'Checking this connection.' };
    if (state.configured === false) return { tone: 'off', label: 'Not available',
      detail: 'WordPress publishing is not switched on for this Citebase website yet.' };
    if (state.error) return CB.connectionTrouble(state, 'Reconnect WordPress');
    if (state.notice && !state.connected) return { tone: 'action', label: 'Needs action', detail: state.notice };
    if (!state.connected) return { tone: 'off', label: 'Not set up',
      detail: 'Connect ' + (state.website || 'your site') + ' to send drafts and approved fixes. You approve Citebase on your own ' +
        'WordPress site; usually there is nothing to install or paste. Needs WordPress 5.6 or newer and an https address.' };
    var site = state.site || {};
    if (site.matches === false) return { tone: 'action', label: 'Needs action', account: CB.host(site.url),
      detail: 'This connection is for a different website than the project. Choose Reconnect WordPress.' };
    var last = (state.recent || [])[0];
    var where = site.name ? site.name + ' (' + CB.host(site.url) + ')' : CB.host(site.url);
    return { tone: 'good', label: 'Connected', account: site.user ? where + ' · ' + site.user : where,
      sync: last ? 'Last sent ' + CB.day(last.at) + ' · ' + KIND[last.kind] + ': ' + last.title : 'Nothing sent yet.',
      detail: 'New pages arrive as drafts. Nothing goes live until you choose Publish.' };
  }
  // Splits "SEO, Guides ,  " into ["SEO","Guides"].
  function list(value) { return String(value || '').split(',').map(function (x) { return x.trim(); }).filter(Boolean); }

  /* ---------- server calls ---------- */
  async function call(project, action, extra) {
    var response = await fetch('/api/wordpress/', { method: 'POST', credentials: 'same-origin',
      headers: { 'X-Citebase-Session': '1', Authorization: 'Bearer ' + CB.token, 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.assign({ action: action, project: project }, extra || {})) });
    var data = await response.json();
    if (!response.ok) throw Object.assign(Error(data.error || 'WordPress is unavailable.'), { store: data.store });
    return data;
  }

  /* ---------- dialogs ---------- */
  function h() { return CB.h.apply(null, arguments); }
  function field(label, input, hint) { return h('label', { class: 'field' }, h('span', { text: label }), input, hint ? h('small', { text: hint }) : null); }
  // opts.typed: the name under which what is typed here is kept (typed.js). opts.busy: what the button says meanwhile.
  function ask(title, nodes, label, run, opts) {
    opts = opts || {};
    var error = h('div', { class: 'form-err', role: 'alert' });
    var win = CB.flows.dialog(title, h('div', { class: 'form' }, nodes, error), [
      { label: 'Cancel', ghost: true },
      { label: label, onclick: async function (close, btn) {
        error.textContent = '';
        try { await win.hold(btn, opts.busy || 'Sending…', function () { return run(function () { if (win.typed) win.typed.saved(); close(); }); }); }
        catch (e) { error.textContent = e.message; }
      } }], { wide: true, typed: opts.typed });
    return win;
  }
  function draftForm(project, website, onSent) {
    var type = h('select', {}, h('option', { value: 'post', text: 'Blog post' }), h('option', { value: 'page', text: 'Page' }));
    var title = h('input', { type: 'text', maxlength: '300', required: true });
    var slug = h('input', { type: 'text', maxlength: '200', placeholder: 'best-payroll-app' });
    var content = h('textarea', { rows: '10', required: true });
    var excerpt = h('textarea', { rows: '2', maxlength: '2000' });
    var cats = h('input', { type: 'text', placeholder: 'Guides, Payroll' }), tags = h('input', { type: 'text' });
    ask('Send a draft to WordPress', [
      h('p', { class: 'muted', text: 'Paste a draft you have checked and approved. It arrives in ' + (website || 'your site') + ' as a draft. Nothing goes live until you publish it.' }),
      field('Type', type), field('Title', title), field('Web address ending (optional)', slug, 'Lowercase words with dashes. Leave empty to let WordPress choose.'),
      field('Text (HTML)', content), field('Summary / excerpt (optional)', excerpt),
      field('Categories (optional)', cats, 'Separate with commas. Posts only.'), field('Tags (optional)', tags, 'Separate with commas. Posts only.')
    ], 'Send as draft', async function (close) {
      var draft = { type: type.value, title: title.value, content: content.value };
      if (slug.value.trim()) draft.slug = slug.value.trim();
      if (excerpt.value.trim()) draft.excerpt = excerpt.value.trim();
      if (type.value === 'post') { draft.categories = list(cats.value); draft.tags = list(tags.value); }
      var sent = await call(project, 'draft', { draft: draft, confirm: true });
      close(); onSent(sent);
    }, { typed: project + '/wordpress/draft' });
  }
  async function publishDialog(project, postId, onDone) {
    var current = await call(project, 'draft_status', { post_id: postId });
    if (['draft', 'pending'].indexOf(current.status) < 0) throw Error('This post is no longer a draft. Check it in WordPress.');
    ask('Publish this draft?', [
      h('p', { text: '“' + current.title + '” goes live on your website as soon as you choose Publish now.' }),
      h('p', {}, h('a', { href: CB.safeUrl(current.edit_url), target: '_blank', rel: 'noopener noreferrer', text: 'Review it in WordPress first' })),
      h('p', { class: 'muted', text: 'If you edit it in WordPress after opening this box, close it and choose Publish again.' })
    ], 'Publish now', async function (close) {
      var done = await call(project, 'publish', { post_id: postId, modified: current.modified, confirm: true });
      close(); onDone(done);
    }, { busy: 'Publishing…' });
  }

  // WordPress has no list to pick from: the site address comes first, then the approval on that site.
  var STEPS = ['Site address', 'Approve', 'Connected'];
  function steps(at) { return CB.connectSteps.indicator(at, STEPS); }
  var BLOCKED = 'Blocked by your host? Connect with a code instead';
  var FORBIDDEN = 'If WordPress shows a blank “Forbidden” page after you approve, your web host blocked the way back to Citebase. ' +
    'Come back here and choose “' + BLOCKED + '”.';
  function siteField(state) {
    return h('input', { type: 'text', value: state.address || state.website || '', placeholder: 'https://example.com', autocomplete: 'url' });
  }
  function siteHint(state) { return 'The address of ' + (state.website || 'this project') + '. If WordPress lives in a folder, include it, for example example.com/blog.'; }
  // The secondary route for hosts that block the approval: a link that swaps the open dialog for the code dialog.
  function codeLink(project, state, before) {
    return h('button', { type: 'button', class: 'btn link', text: BLOCKED, onclick: function () { if (before) before(); codeDialog(project, state); } });
  }

  // Asks for the site address (prefilled with the project website), then opens WordPress' own approval screen.
  function connectDialog(project, state) {
    var address = siteField(state), dialog = null;
    dialog = ask('Connect your WordPress site', [
      steps(1),
      h('p', { text: 'Next, your WordPress site asks you to approve Citebase. Sign in there if asked, then choose Yes, I approve of this connection.' }),
      field('WordPress site address', address, siteHint(state)),
      h('p', { class: 'muted', text: 'Citebase can then save drafts and change titles and descriptions you approve. You can disconnect any time.' }),
      h('details', { class: 'cs-help' }, h('summary', { text: 'Stuck after you approve?' }), h('p', { text: FORBIDDEN }),
        h('p', {}, codeLink(project, state, function () { if (dialog) dialog.close(); })))
    ], 'Continue to WordPress', async function () {
      var account = CB.sessionId(), r = await call(project, 'connect', { site: address.value });
      if (!/^https:\/\//.test(r.url || '')) throw Error('WordPress is unavailable.');
      if (account !== CB.sessionId()) return;
      if (dialog.typed) dialog.typed.saved();
      CB.connectSteps.leave('wordpress', project);
      location.assign(r.url);
    }, { typed: project + '/wordpress/address', busy: 'Opening…' });
  }

  // Try again after an approval that did not finish.
  async function again(project) { connectDialog(project, await call(project, 'status')); }

  // Copy-code fallback: Citebase links WordPress' approval screen without a return address; WordPress then shows
  // the new application password, and the customer pastes it here once. The code goes only in a POST body.
  function codeDialog(project, state, onDone) {
    var address = siteField(state);
    ask('Connect with a code', [
      steps(1),
      h('p', { text: 'Use this if your web host blocks the normal approval. Your WordPress site shows Citebase a one-time password, and you paste it here.' }),
      field('WordPress site address', address, siteHint(state))
    ], 'Next', async function (close) {
      var r = await call(project, 'code_start', { site: address.value });
      if (!/^https:\/\//.test(r.url || '')) throw Error('WordPress is unavailable.');
      close(); pasteDialog(project, r, onDone);
    }, { typed: project + '/wordpress/address', busy: 'Checking…' });
  }
  function pasteDialog(project, started, onDone) {
    var user = h('input', { type: 'text', maxlength: '60', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
    var code = h('input', { type: 'password', maxlength: '80', autocomplete: 'off', spellcheck: 'false' });
    ask('Connect with a code', [
      steps(2),
      h('ol', {},
        h('li', {}, h('a', { href: CB.safeUrl(started.url), target: '_blank', rel: 'noopener noreferrer',
          text: 'Open the approval page on ' + (started.site || 'your site') }), ' (it opens in a new tab). Sign in if asked.'),
        h('li', { text: 'Choose Yes, I approve of this connection.' }),
        h('li', { text: 'WordPress shows “Your new password for Citebase is:” and a code in groups of four. Copy all of it.' }),
        h('li', { text: 'Come back here, enter your WordPress username and paste the code.' })),
      field('WordPress username', user, 'The username you were signed in with when you approved. Your email address also works.'),
      field('New password from WordPress', code, 'Spaces are fine. Citebase stores it encrypted and never shows it again.')
    ], 'Connect', async function (close) {
      var account = CB.sessionId();
      await call(project, 'code_finish', { user: user.value, code: code.value });
      code.value = '';
      if (account !== CB.sessionId()) return;
      close();
      if (onDone) onDone(); else location.reload();
    }, { typed: project + '/wordpress/user', busy: 'Connecting…' }); // the password field is never kept
  }

  /* ---------- Connections card ---------- */
  function manage(card, project) {
    var actions = h('div', { class: 'actions' }), recent = h('ul', { class: 'cn-recent' }), msg = h('p', { 'aria-live': 'polite' });
    var hint = h('p', { class: 'muted' });
    card.slot.append(actions, hint, msg, recent);
    card.set(status(null));
    function button(text, run, ghost) {
      var b = h('button', { type: 'button', class: ghost ? 'btn ghost' : 'btn', text: text });
      b.addEventListener('click', async function () {
        actions.inert = true;
        try { await run(); } catch (e) { msg.textContent = e.message; } finally { actions.inert = false; }
      });
      return b;
    }
    async function load() {
      var state;
      try { state = await call(project, 'status'); } catch (e) { state = { error: e.message, store: e.store, unchecked: true }; }
      if (!actions.isConnected) return;
      card.set(status(state)); actions.replaceChildren(); recent.replaceChildren(); hint.textContent = '';
      if (state.configured === false) return;
      var connect = function () { connectDialog(project, state); };
      // Straight back from the approval on the WordPress site: say what is connected, with the way to change it.
      if (CB.connectSteps.arrived('wordpress', project) && state.connected && state.site && state.site.matches !== false) {
        msg.textContent = 'Connected: ' + status(state).account;
        if (card.openUp) card.openUp();
        if (CB.toast) CB.toast('WordPress connected: ' + CB.host(state.site.url), { tone: 'ok', ms: 9000, action: { label: 'Change', run: connect } });
      }
      if (!state.connected) {
        actions.append(button(state.notice ? 'Try again' : state.error ? 'Reconnect WordPress' : 'Connect WordPress', connect),
          h('button', { type: 'button', class: 'btn link', text: BLOCKED, onclick: function () { codeDialog(project, state, load); } }));
        hint.textContent = FORBIDDEN;
        return;
      }
      if (state.site && state.site.matches !== false) actions.append(button('New WordPress draft', function () {
        draftForm(project, state.website, function (sent) { CB.toast(sent.duplicate ? 'This draft was already sent. Open it in WordPress.' : 'Sent as a draft. Review it in WordPress, then publish.', { tone: 'ok', ms: 9000 }); load(); });
      }));
      // The name every message uses, also after WordPress ended the sign-in while the card still says Connected.
      actions.append(button('Reconnect WordPress', connect, true), button('Disconnect', function () {
        CB.connectSteps.confirmDisconnect('wordpress', async function () { card.tell((await call(project, 'disconnect')).note); await load(); });
      }, true));
      var published = (state.recent || []).filter(function (e) { return e.kind === 'publish'; }).map(function (e) { return e.post_id; });
      (state.recent || []).forEach(function (e) {
        var link = CB.safeUrl(e.kind === 'draft' ? e.edit_url : e.url);
        var row = h('li', {}, h('span', { text: KIND[e.kind] + ' · ' + CB.day(e.at) + ' · ' }), link ? h('a', { href: link, target: '_blank', rel: 'noopener noreferrer', text: e.title }) : h('span', { text: e.title }));
        if (e.kind === 'draft' && published.indexOf(e.post_id) < 0) row.append(' ', button('Publish', function () {
          return publishDialog(project, e.post_id, function (done) { CB.toast('Published. It is live at ' + (done.url || 'your site') + '.', { tone: 'ok', ms: 9000 }); load(); });
        }, true));
        recent.append(row);
      });
    }
    load();
  }

  /* ---------- "Send to WordPress" on an approved fix (To do) ---------- */
  // One status check per project and page view decides whether the button shows at all.
  var connected = {};
  function isConnected(project) {
    if (!connected[project]) connected[project] = call(project, 'status')
      .then(function (s) { return Boolean(s.connected && s.site && s.site.matches !== false); }, function () { delete connected[project]; return null; });
    return connected[project];
  }
  function fixButton(project, item, refresh) {
    if (CB.demo || item.status !== 'approved' || !item.page_url || !(item.after_title || item.after_description)) return null;
    var slot = h('span', { class: 'wp-fix' });
    isConnected(project).then(function (yes) { if (yes) slot.append(sendButton(project, item, refresh)); });
    return slot;
  }
  function sendButton(project, item, refresh) {
    return h('button', { type: 'button', class: 'btn tiny', text: 'Send to WordPress', onclick: function () {
      var rows = [['Page', item.page_url], ['New title', item.after_title], ['New search description', item.after_description]]
        .filter(function (r) { return r[1]; }).map(function (r) { return h('p', {}, h('strong', { text: r[0] + ': ' }), h('span', { text: r[1] })); });
      ask('Change this page in WordPress?', rows.concat(h('p', { class: 'muted', text: 'This changes the live page on your website right away. You approved this fix; choose Send to WordPress to apply it.' })),
        'Send to WordPress', async function (close) {
          var r = await call(project, 'fix', { action_id: item.id, approval_revision: item.approval_revision,
            after_title: item.after_title || '', after_description: item.after_description || '', confirm: true });
          close();
          CB.flows.dialog('Sent to WordPress', h('div', {}, h('p', { text: 'The page is updated.' + (r.action_recorded ? ' This fix is marked done.' : ' Mark this fix done in To do.') }),
            (r.notes || []).map(function (n) { return h('p', { class: 'muted', text: n }); })), [{ label: 'Close' }]);
          if (refresh) refresh();
        });
    } });
  }

  CB.wordpressUI = { status: status, manage: manage, fixButton: fixButton, isConnected: isConnected, list: list, connectDialog: connectDialog, again: again, codeDialog: codeDialog, BLOCKED: BLOCKED };
})();
