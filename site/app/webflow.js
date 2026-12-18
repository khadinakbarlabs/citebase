/* Webflow connection: sign in, choose the site and blog collection, and send approved fixes and
   articles. Articles always arrive as Webflow drafts; publishing is a separate, ticked choice. */
(function () {
  'use strict';
  var CB = window.CB;

  /* ---------- status logic (pure; covered by tests/browser/webflow_ui.test.cjs) ---------- */
  function webflowStatus(state) {
    if (!state) return { tone: 'checking', label: 'Checking…', detail: 'Checking this connection.' };
    if (state.configured === false) return { tone: 'off', label: 'Not available',
      detail: 'Webflow connections are not switched on for this Citebase website yet.' };
    if (state.error) return { tone: 'action', label: 'Needs action', detail: state.error + ' If it keeps happening, choose Reconnect Webflow.' };
    if (!state.connected) return { tone: 'off', label: 'Not set up', detail: 'Connect Webflow to send the fixes and articles you approve to your site.' };
    if (!state.site) return { tone: 'action', label: 'Needs action', detail: 'Signed in to Webflow. Choose site to pick the one that uses this website address.' };
    var last = state.log && state.log[0];
    return { tone: 'good', label: 'Connected', account: state.site,
      sync: last ? 'Last send ' + CB.day(String(last.on).slice(0, 10)) + ' · ' + last.text : 'Nothing sent yet.',
      detail: state.collection ? 'Blog posts go to “' + state.collection + '” as drafts. Nothing goes live without your OK.'
        : 'To send articles, choose your blog collection. Page fixes work now.' };
  }
  function sentLabel(sent) {
    if (!sent) return '';
    return ({ saved_in_webflow: 'Sent to Webflow', draft_in_webflow: 'Draft in Webflow', published: 'Published',
      sending: 'Sending…', outcome_unknown: 'Not confirmed. Check Webflow.' })[sent.status] || sent.status;
  }

  /* ---------- server calls ---------- */
  async function call(project, action, extra) {
    var response = await fetch('/api/webflow/', { method: 'POST', credentials: 'same-origin',
      headers: { 'X-Citebase-Session': '1', Authorization: 'Bearer ' + CB.token, 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.assign({ action: action, project: project }, extra || {})) });
    var data = await response.json().catch(function () { return {}; });
    if (!response.ok && !(action === 'status' && data.configured === false)) throw Error(data.error || 'Webflow is unavailable.');
    return data;
  }
  var cached = {};
  function status(project, fresh) {
    if (fresh || !cached[project]) cached[project] = call(project, 'status').catch(function (e) { return { error: e.message }; });
    return cached[project];
  }

  /* ---------- small UI helpers ---------- */
  function button(text, run, ghost, onError) {
    var b = CB.h('button', { type: 'button', class: ghost ? 'btn ghost' : 'btn', text: text });
    b.addEventListener('click', async function () {
      b.disabled = true;
      try { await run(b); } catch (e) { if (onError) onError(e.message); } finally { b.disabled = false; }
    });
    return b;
  }
  // Two clicks: the first says exactly what will happen, the second does it.
  function confirmButton(text, confirmText, run, onError) {
    var armed = false, b = button(text, async function (el) {
      if (!armed) { armed = true; el.textContent = confirmText; return; }
      armed = false; el.textContent = text; await run();
    }, false, onError);
    b.addEventListener('blur', function () { if (armed) { armed = false; b.textContent = text; } });
    return b;
  }
  function field(label, control) { return CB.h('label', { class: 'wf-field' }, CB.h('span', { text: label }), control); }

  /* ---------- 'Send to Webflow' on an approved fix (Actions list) ---------- */
  function fixButton(project, item, refresh) {
    if (!CB.hasProjectWork || CB.demo || item.status !== 'approved' || !(item.after_title || item.after_description) || !item.page_url) return null;
    var h = CB.h, slot = h('span', { class: 'wf-inline' }), note = h('span', { class: 'wf-note', 'aria-live': 'polite' });
    status(project).then(function (state) {
      if (!state || !state.connected || !state.site) return;
      slot.append(confirmButton('Send to Webflow', 'Yes, send title and description', async function () {
        note.textContent = 'Sending…';
        var r = await call(project, 'send_fix', { action_id: item.id, approval_revision: item.approval_revision, confirm: true });
        note.textContent = r.next; status(project, true);
        if (refresh) refresh();
      }, function (message) { note.textContent = message; }), note);
    });
    return slot;
  }

  /* ---------- Send to Webflow dialog: approved fixes and articles ---------- */
  function sendDialog(project, onDone) {
    var h = CB.h, msg = h('p', { class: 'wf-msg', 'aria-live': 'polite' });
    var fixes = h('div', { class: 'wf-list' }), articles = h('div', { class: 'wf-list' }), editor = h('div');
    var say = function (text) { msg.textContent = text; };
    var dialog = h('dialog', { class: 'wf-dialog', 'aria-labelledby': 'wf-send-title' },
      h('header', { class: 'wf-dialog-head' }, h('h2', { id: 'wf-send-title', text: 'Send to Webflow' }),
        button('Close', function () { dialog.close(); }, true)),
      msg, h('h3', { text: 'Approved page fixes' }), fixes,
      h('h3', { text: 'Articles' }),
      h('p', { class: 'wf-hint', text: 'Paste an article Citebase wrote for you, read it, approve it, then send it. It arrives in Webflow as a draft.' }),
      button('New article', function () { return edit(null); }, true, say), editor, articles);
    dialog.addEventListener('close', function () { dialog.remove(); if (onDone) onDone(); });
    document.body.appendChild(dialog);
    dialog.showModal();

    async function loadFixes() {
      fixes.replaceChildren(h('p', { class: 'wf-hint', text: 'Loading approved fixes…' }));
      var list = (await call(project, 'fixes')).fixes;
      fixes.replaceChildren();
      if (!list.length) { fixes.append(h('p', { class: 'wf-hint', text: 'No approved title or description changes yet. Approve them in Actions first.' })); return; }
      list.forEach(function (f) {
        var row = h('div', { class: 'wf-row' }, h('b', { text: f.title }), h('p', { class: 'wf-hint', text: f.page_url }),
          f.after_title ? h('p', { text: 'New title: ' + f.after_title }) : null,
          f.after_description ? h('p', { text: 'New description: ' + f.after_description }) : null);
        if (f.sent) row.append(h('p', { class: 'wf-state', text: sentLabel(f.sent) }));
        else if (!f.page_found) row.append(h('p', { class: 'wf-hint', text: 'Citebase cannot find this page in your Webflow site.' }));
        else row.append(confirmButton('Send to Webflow', 'Yes, change this page in Webflow', async function () {
          var r = await call(project, 'send_fix', { action_id: f.id, approval_revision: f.approval_revision, confirm: true });
          say(r.next); await loadFixes();
        }, say));
        fixes.append(row);
      });
    }
    async function loadArticles() {
      var list = (await call(project, 'articles')).articles;
      articles.replaceChildren();
      if (!list.length) articles.append(h('p', { class: 'wf-hint', text: 'No articles saved yet.' }));
      list.forEach(function (a) { articles.append(articleRow(a)); });
    }
    function articleRow(a) {
      var acts = h('div', { class: 'actions' });
      var state = a.sent ? sentLabel(a.sent) : a.approved ? 'Approved' : 'Not approved yet';
      var row = h('div', { class: 'wf-row' }, h('b', { text: a.title }), h('p', { class: 'wf-hint', text: '/' + a.slug }),
        h('p', { class: 'wf-state', text: state }), acts);
      acts.append(button('Read or edit', function () { return edit(a.id); }, true, say));
      if (!a.approved) acts.append(confirmButton('Approve', 'Yes, I read it and approve it', async function () {
        await call(project, 'article_approve', { id: a.id, version: a.version, confirm: true });
        say('Approved. You can now send it as a draft.'); await loadArticles();
      }, say));
      else if (!a.sent) acts.append(confirmButton('Send as draft', 'Yes, create a draft in Webflow', async function () {
        var r = await call(project, 'article_send', { id: a.id, version: a.version, confirm: true });
        say(r.next); await loadArticles(); status(project, true);
      }, say));
      else if (a.sent.status === 'draft_in_webflow') {
        var tick = h('input', { type: 'checkbox' });
        acts.append(h('label', { class: 'wf-tick' }, tick, h('span', { text: 'Yes, make this article live on my website now' })),
          button('Publish', async function () {
            if (!tick.checked) { say('Tick the box first if you want this article live.'); return; }
            await call(project, 'article_publish', { id: a.id, version: a.version, confirm: true, publish_live: true });
            say('Published. It is now live on your website.'); await loadArticles(); status(project, true);
          }, false, say));
      }
      return row;
    }
    async function edit(id) {
      var saved = id ? (await call(project, 'article_get', { id: id })).article : {};
      var inputs = {
        title: h('input', { type: 'text', maxlength: '256' }),
        slug: h('input', { type: 'text', maxlength: '120', placeholder: 'made from the title if empty' }),
        seo_title: h('input', { type: 'text', maxlength: '120' }),
        seo_description: h('textarea', { rows: '2', maxlength: '320' }),
        summary: h('textarea', { rows: '2', maxlength: '500' }),
        body: h('textarea', { rows: '14', maxlength: '100000' })
      };
      Object.keys(inputs).forEach(function (k) { inputs[k].value = saved[k] || ''; });
      editor.replaceChildren(h('div', { class: 'wf-editor' },
        field('Title', inputs.title), field('Web address (slug)', inputs.slug),
        field('Search title (optional)', inputs.seo_title), field('Search description (optional)', inputs.seo_description),
        field('Short summary (optional)', inputs.summary), field('Article text (Markdown is fine)', inputs.body),
        id && saved.approved_version === saved.version ? h('p', { class: 'wf-hint', text: 'Saving a change removes the approval. You will approve it again.' }) : null,
        h('div', { class: 'actions' }, button('Save article', async function () {
          var article = {};
          Object.keys(inputs).forEach(function (k) { article[k] = inputs[k].value; });
          await call(project, 'article_save', id ? { id: id, article: article } : { article: article });
          editor.replaceChildren(); say('Saved. Read it once more, then approve it.'); await loadArticles();
        }, false, say), button('Cancel', function () { editor.replaceChildren(); }, true))));
      inputs.title.focus();
    }
    loadFixes().catch(function (e) { fixes.replaceChildren(h('p', { class: 'wf-hint', text: e.message })); });
    loadArticles().catch(function (e) { articles.replaceChildren(h('p', { class: 'wf-hint', text: e.message })); });
  }

  /* ---------- Connections card ---------- */
  function manage(card, project) {
    var h = CB.h, actions = h('div', { class: 'actions' }), picker = h('div', { class: 'wf-picker' });
    card.slot.append(actions, picker);
    card.set(webflowStatus(null));
    var active = function () { return actions.isConnected; };
    var fail = function (message) { card.set(webflowStatus({ error: message })); };
    async function choose(kind) {
      var found = await call(project, kind === 'site' ? 'sites' : 'collections');
      picker.replaceChildren();
      if (!found.choices.length) {
        picker.append(h('p', { class: 'wf-hint', text: kind === 'site'
          ? 'None of your Webflow sites uses ' + (found.website || 'this project’s website') + '. Connect the custom domain in Webflow, or sign in with the Webflow account that owns the site.' +
            (found.others && found.others.length ? ' Sites this account can open: ' + found.others.join(', ') + '.' : '')
          : 'This Webflow site has no CMS collections yet. Create a blog collection in Webflow first.' }));
        return;
      }
      var select = h('select', { 'aria-label': kind === 'site' ? 'Webflow site' : 'Blog collection' });
      found.choices.forEach(function (c) { select.append(h('option', { value: c.id, text: c.label })); });
      picker.append(select, button(kind === 'site' ? 'Use this site' : 'Use this collection', async function () {
        await call(project, kind === 'site' ? 'select_site' : 'select_collection', kind === 'site' ? { site: select.value } : { collection: select.value });
        picker.replaceChildren(); await load(true);
      }, false, fail));
    }
    async function load(fresh) {
      var state = await status(project, fresh);
      if (!active()) return;
      card.set(webflowStatus(state)); actions.replaceChildren();
      if (state.configured === false) return;
      var connect = async function () {
        var account = CB.sessionId && CB.sessionId(), r = await call(project, 'connect');
        if ((!CB.sessionId || account === CB.sessionId()) && active()) location.assign(r.url);
      };
      if (!state.connected) { actions.append(button(state.error ? 'Reconnect Webflow' : 'Connect Webflow', connect, false, fail)); return; }
      if (state.site) actions.append(button('Send to Webflow', function () { sendDialog(project, function () { load(true); }); }));
      actions.append(button(state.site ? 'Change site' : 'Choose site', function () { return choose('site'); }, !!state.site, fail));
      if (state.site) actions.append(button(state.collection ? 'Change blog collection' : 'Choose blog collection', function () { return choose('collection'); }, true, fail));
      actions.append(button('Reconnect Webflow', connect, true, fail),
        button('Disconnect', async function () { await call(project, 'disconnect'); await load(true); }, true, fail));
    }
    load().catch(function (e) { fail(e.message); });
  }

  // True when Webflow is signed in and a site is chosen (the same rule the "Send to Webflow" button uses).
  function isConnected(project) { return status(project).then(function (state) { return !!(state && state.connected && state.site); }, function () { return false; }); }
  CB.webflowUI = { manage: manage, fixButton: fixButton, isConnected: isConnected, sendDialog: sendDialog, status: webflowStatus, sentLabel: sentLabel };
})();
