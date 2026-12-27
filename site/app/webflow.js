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
    var over = CB.connectSteps && CB.connectSteps.trouble(state, 'Webflow');
    if (over) return over;
    if (state.error) return CB.connectionTrouble(state, 'Reconnect Webflow');
    if (!state.connected) return { tone: 'off', label: 'Not set up', detail: 'Connect Webflow to send the fixes and articles you approve to your site.' };
    if (!state.site) return { tone: 'action', label: 'Needs action', signedIn: true, detail: 'Signed in to Webflow. Choose site to pick the one that uses this website address.' };
    var last = state.log && state.log[0];
    return { tone: 'good', label: 'Connected', account: state.site,
      sync: last ? 'Last send ' + CB.day(last.on) + ' · ' + last.text : 'Nothing sent yet.',
      detail: state.collection ? 'Blog posts go to “' + state.collection + '” as drafts. Nothing goes live without your OK.'
        : 'To send articles, choose your blog collection. Page fixes work now.' };
  }
  function sentLabel(sent) {
    if (!sent) return '';
    return ({ saved_in_webflow: 'Sent to Webflow', draft_in_webflow: 'Draft in Webflow', published: 'Published',
      sending: 'We don’t know if it arrived.', outcome_unknown: 'We don’t know if it arrived.', publish_unknown: 'We don’t know if it is live.' })[sent.status] || sent.status;
  }

  /* ---------- server calls ---------- */
  async function call(project, action, extra) {
    var response = await fetch('/api/webflow/', { method: 'POST', credentials: 'same-origin',
      headers: { 'X-Citebase-Session': '1', Authorization: 'Bearer ' + CB.token, 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.assign({ action: action, project: project }, extra || {})) });
    var data = await response.json().catch(function () { return {}; });
    if (data.expired && action !== 'status' && CB.connectSteps) { delete cached[project]; CB.connectSteps.ended('webflow', project); }
    if (!response.ok && !(action === 'status' && data.configured === false)) throw Object.assign(Error(data.error || 'Webflow is unavailable.'), { store: data.store, data: data, expired: data.expired === true });
    return data;
  }
  var cached = {};
  function status(project, fresh) {
    if (fresh || !cached[project]) cached[project] = call(project, 'status').catch(function (e) { delete cached[project]; return { error: e.message, store: e.store, unchecked: true }; });
    return cached[project];
  }

  /* ---------- small UI helpers ---------- */
  function button(text, run, ghost, onError) {
    var b = CB.h('button', { type: 'button', class: ghost ? 'btn ghost' : 'btn', text: text });
    b.addEventListener('click', async function () {
      b.disabled = true;
      try { await run(b); } catch (e) { if (onError) onError(e.message, e); } finally { b.disabled = false; }
    });
    return b;
  }
  // Asks first, in the same kind of window as WordPress: it says exactly what will happen and only its own button does it.
  // Focus starts on Cancel: Tab then Enter confirms, Esc closes. run(close) closes the window itself once the change is made,
  // so a list that cannot be read again afterwards never invites a second send.
  function ask(title, nodes, label, run, word) {
    var h = CB.h, error = h('div', { class: 'form-err', role: 'alert' });
    var win = CB.flows.dialog(title, h('div', { class: 'form' }, nodes, error), [{ label: 'Cancel', ghost: true },
      { label: label, onclick: async function (close, btn) {
        error.textContent = '';
        try { await win.hold(btn, word || 'Sending…', function () { return run(close); }); } catch (e) { error.textContent = e.message; }
      } }], { wide: true });
    CB.livePage.guard(win);
    win.foot.firstElementChild.focus();
    return win;
  }
  // A change to a page: the shared window shows what the page says now next to the new words, and sends only what was seen.
  function pageChange(project, id, undo, onDone) {
    var server = function (action, extra) { return call(project, action, extra); };
    return CB.livePage[undo ? 'undoWindow' : 'fixWindow']('Webflow', server, id, onDone, { send: 'send_fix',
      where: 'This saves the change in Webflow. It goes live when you publish your site there.' + (undo ? ' The to-do goes back on your list.' : '') });
  }
  function field(label, control) { return CB.h('label', { class: 'wf-field' }, CB.h('span', { text: label }), control); }

  /* ---------- 'Send to Webflow' on an approved fix, Undo on a sent one (To-do) ---------- */
  function fixButton(project, item, refresh) {
    if (!CB.hasProjectWork || CB.demo || ['approved', 'done'].indexOf(item.status) < 0 || !(item.after_title || item.after_description) || !item.page_url) return null;
    var slot = CB.h('span', { class: 'wf-inline' });
    status(project).then(function (state) {
      if (!state || !state.connected || !state.site) return;
      var undo = item.status === 'done';
      if (undo && !(state.undo || {})[item.id]) return;
      slot.append(Object.assign(button(undo ? 'Undo' : 'Send to Webflow', function () {
        pageChange(project, item.id, undo, function () { status(project, true); if (refresh) refresh(); });
      }), { className: 'p-btn is-quiet is-small' }));
    });
    return slot;
  }

  /* ---------- Send to Webflow dialog: approved fixes and articles ---------- */
  function sendDialog(project, onDone) {
    var h = CB.h, msg = h('p', { class: 'wf-msg', 'aria-live': 'polite', tabindex: '-1' });
    var fixes = h('div', { class: 'wf-list' }), articles = h('div', { class: 'wf-list' }), editor = h('div');
    var say = function (text) { msg.textContent = text; };
    // After a change the row and its button are drawn again: the message takes the keyboard's place in the window.
    var told = function (text) { say(text); msg.focus(); };
    var win = CB.flows.dialog('Send to Webflow', h('div', { class: 'wf-send' },
      msg, h('h3', { text: 'Approved page fixes' }), fixes,
      h('h3', { text: 'Articles' }),
      h('p', { class: 'wf-hint', text: 'Paste an article Citebase wrote for you, read it, approve it, then send it. It arrives in Webflow as a draft.' }),
      button('New article', function () { other(null); }, true, say), editor, articles), [{ label: 'Close', ghost: true }], { wide: true });
    win.el.addEventListener('close', function () { if (onDone) onDone(); });
    // The article that is open is left first: with words that are not saved yet, the window asks.
    function shut() { win.watch(null); editor.replaceChildren(); }
    function other(id) { win.leave(function () { shut(); edit(id).catch(function (e) { say(e.message); }); }); }

    async function loadFixes() {
      fixes.replaceChildren(h('p', { class: 'wf-hint', text: 'Loading approved fixes…' }));
      var data = await call(project, 'fixes'), list = data.fixes, sent = data.sent || [];
      var changed = function (r) { status(project, true); told(r.next || 'Done.'); showFixes(); };
      fixes.replaceChildren();
      if (!list.length) { fixes.append(h('p', { class: 'wf-hint', text: 'No approved title or description changes yet. Approve them in To-do first.' })); }
      list.forEach(function (f) {
        var row = h('div', { class: 'wf-row' }, h('b', { text: f.title }), h('p', { class: 'wf-hint', text: f.page_url }),
          f.after_title ? h('p', { text: 'New title: ' + f.after_title }) : null,
          f.after_description ? h('p', { text: 'New description: ' + f.after_description }) : null);
        if (!f.page_found) row.append(h('p', { class: 'wf-hint', text: 'Citebase cannot find this page in your Webflow site.' }));
        else row.append(button('Send to Webflow', function () { pageChange(project, f.id, false, changed); }));
        fixes.append(row);
      });
      sent.forEach(function (f) {
        fixes.append(h('div', { class: 'wf-row' }, h('b', { text: f.title }), h('p', { class: 'wf-hint', text: f.page_url }),
          h('p', { class: 'wf-state', text: 'Sent to Webflow ' + CB.day(f.at) }),
          h('div', { class: 'actions' }, button('Undo', function () { pageChange(project, f.action_id, true, changed); }, true))));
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
      acts.append(button('Read or edit', function () { other(a.id); }, true, say));
      if (!a.approved) acts.append(button('Approve', function () {
        ask('Approve this article?', [h('p', { text: '“' + a.title + '”' }),
          h('p', { class: 'muted', text: 'Approve it only after you have read it: “Read or edit” opens the text. Nothing is sent yet.' })], 'I read it, approve', async function (close) {
          await call(project, 'article_approve', { id: a.id, version: a.version, confirm: true });
          close(); told('Approved. You can now send it as a draft.'); showArticles();
        }, 'Saving…');
      }));
      else if (!a.sent) acts.append(button('Send as draft', function () {
        ask('Send this article to Webflow?', [h('p', { text: '“' + a.title + '”' }),
          h('p', { class: 'muted', text: 'It arrives in Webflow as a draft. It is not live until you publish it.' })], 'Send as draft', async function (close) {
          var said;
          try { said = (await call(project, 'article_send', { id: a.id, version: a.version, confirm: true })).next; }
          catch (e) { if (!(e.data && e.data.lost)) throw e; said = e.message; } // the row then has one button, and it looks
          close(); told(said); showArticles(); status(project, true);
        });
      }));
      else if (a.sent.status === 'draft_in_webflow') {
        var tick = h('input', { type: 'checkbox' });
        acts.append(h('label', { class: 'wf-tick' }, tick, h('span', { text: 'Yes, make this article live on my website now' })),
          button('Publish', async function () {
            if (!tick.checked) { say('Tick the box first if you want this article live.'); return; }
            try { await call(project, 'article_publish', { id: a.id, version: a.version, confirm: true, publish_live: true }); }
            catch (e) { if (e.data && e.data.lost) await showArticles(); throw e; }
            say('Published. It is now live on your website.'); status(project, true); await showArticles();
          }, false, say));
      }
      else if (['sending', 'outcome_unknown', 'publish_unknown'].indexOf(a.sent.status) >= 0) acts.append(button('Look in Webflow', async function () {
        var publishing = a.sent.status === 'publish_unknown', r = await call(project, 'article_find', { id: a.id, version: a.version });
        told(r.status === 'published' ? 'It arrived. The article is live on your website.' : publishing ? 'It is not live yet. You can publish it again.'
          : r.found ? 'It arrived. The article is a draft in Webflow.' : 'It is not in Webflow. You can send it again.');
        status(project, true); await showArticles();
      }, false, say));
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
      var save = h('button', { type: 'button', class: 'btn', text: 'Save article', onclick: async function () {
        var article = {};
        Object.keys(inputs).forEach(function (k) { article[k] = inputs[k].value; });
        try { await win.hold(save, 'Saving…', function () { return call(project, 'article_save', id ? { id: id, article: article } : { article: article }); }); }
        catch (e) { say(e.message); return; }
        if (win.typed) win.typed.saved();
        shut(); say('Saved. Read it once more, then approve it.'); await showArticles();
      } });
      editor.replaceChildren(h('div', { class: 'wf-editor' },
        field('Title', inputs.title), field('Web address (slug)', inputs.slug),
        field('Search title (optional)', inputs.seo_title), field('Search description (optional)', inputs.seo_description),
        field('Short summary (optional)', inputs.summary), field('Article text (Markdown is fine)', inputs.body),
        id && saved.approved_version === saved.version ? h('p', { class: 'wf-hint', text: 'Saving a change removes the approval. You will approve it again.' }) : null,
        h('div', { class: 'actions' }, save, button('Cancel', function () { win.leave(shut); }, true))));
      win.watch(project + '/webflow/article/' + (id || 'new'), editor);
      inputs.title.focus();
    }
    function showFixes() { loadFixes().catch(function (e) { fixes.replaceChildren(h('p', { class: 'wf-hint', text: e.message })); }); }
    // A button that waits for this stays locked until the list is read again. What it did stays said when that fails.
    function showArticles() { return loadArticles().catch(function (e) { articles.replaceChildren(h('p', { class: 'wf-hint', text: e.message })); }); }
    showFixes(); showArticles();
  }

  /* ---------- Connections card ---------- */
  function manage(card, project) {
    var h = CB.h, actions = h('div', { class: 'actions' }), picker = h('div', { class: 'wf-picker' });
    var note = h('p', { class: 'cs-note', 'aria-live': 'polite' });
    card.slot.append(picker, note, actions);
    card.set(webflowStatus(null));
    var active = function () { return actions.isConnected; }, known = {};
    var fail = function (message, e) { if (!e.expired) card.set(webflowStatus({ error: message, store: e.store })); };
    var S = CB.connectSteps;
    // The shared chooser: every Webflow site the account holds, with only the one on this website open to pick.
    function choosing(kind, extra) {
      var site = kind === 'site';
      return Object.assign({ app: 'webflow', title: site ? 'Choose site' : 'Choose blog collection', noun: site ? 'site' : 'collection',
        nouns: site ? 'sites' : 'collections', account: 'Webflow account', plain: !site,
        load: function () { return call(project, site ? 'sites' : 'collections'); },
        save: function (id) { return call(project, site ? 'select_site' : 'select_collection', site ? { site: id } : { collection: id }); },
        help: function () { return [site ? 'Connect the custom domain in Webflow, or sign in with the Webflow account that owns the site.'
          : 'Create a blog collection in Webflow first.']; },
        switchAccount: site ? connect : null,
        onSaved: async function (row) { await load(true); note.textContent = 'Connected: ' + row.label; } }, extra || {});
    }
    function choose(kind) { S.choose(choosing(kind)); }
    async function connect() {
      var account = CB.sessionId && CB.sessionId(), r = await call(project, 'connect');
      if ((CB.sessionId && account !== CB.sessionId()) || !active()) return;
      S.leave('webflow', project);
      location.assign(r.url);
    }
    async function load(fresh) {
      var state = await status(project, fresh);
      if (active()) await draw(state);
    }
    async function draw(state) {
      known = state;
      card.set(webflowStatus(state)); actions.replaceChildren(); picker.replaceChildren(); note.textContent = '';
      if (state.configured === false) return;
      if (!state.connected) { S.arrived('webflow', project); actions.append(button(state.error ? 'Reconnect Webflow' : 'Connect Webflow', connect, false, fail)); return; }
      var disconnect = button('Disconnect', function () {
        S.confirmDisconnect('webflow', async function () { await call(project, 'disconnect'); await load(true); });
      }, true, fail);
      if (S.over(state)) { actions.append(button('Sign in again', connect, false, fail), disconnect); return; }
      if (!state.site) {
        picker.append(S.indicator(2));
        actions.append(button('Choose site', function () { choose('site'); }, false, fail), disconnect);
        // Straight back from Webflow's sign-in: one match is picked and named, anything else opens the chooser.
        if (S.arrived('webflow', project)) await S.afterSignIn(choosing('site', { onPicked: async function (only) {
          await load(true); note.textContent = 'Picked for you: ' + only.label; if (card.openUp) card.openUp();
          S.picked(only.label, function () { choose('site'); });
        } }));
        return;
      }
      actions.append(button('Send to Webflow', function () { sendDialog(project, function () { load(true); }); }),
        button('Change', function () { choose('site'); }, true, fail),
        button(state.collection ? 'Change blog collection' : 'Choose blog collection', function () { choose('collection'); }, true, fail),
        button('Reconnect Webflow', connect, true, fail), disconnect);
    }
    S.whenEnded('webflow', project, function () { if (active()) draw(Object.assign({}, known, { access: 'ended' })); });
    load().catch(function (e) { fail(e.message, e); });
  }

  // True when Webflow is signed in and a site is chosen (the same rule the "Send to Webflow" button uses).
  function isConnected(project) { return status(project).then(function (state) { return state.unchecked ? null : !!(state.connected && state.site); }, function () { return null; }); }
  CB.webflowUI = { manage: manage, fixButton: fixButton, isConnected: isConnected, sendDialog: sendDialog, status: webflowStatus, sentLabel: sentLabel };
})();
