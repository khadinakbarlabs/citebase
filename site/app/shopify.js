/* Citebase Shopify connection: card status, connect by store address, and "Send to Shopify" for approved
   SEO fixes and blog articles. Talks only to /api/shopify/. Uses window.CB from core.js. */
(function () {
  'use strict';
  var CB = window.CB;

  /* ---------- status logic (pure; covered by tests/browser/shopify_ui.test.cjs) ---------- */
  function status(state) {
    if (!state) return { tone: 'checking', label: 'Checking…', detail: 'Checking this connection.' };
    if (state.configured === false) return { tone: 'off', label: 'Not available',
      detail: 'Shopify connections are not switched on for this Citebase website yet.' };
    var over = CB.connectSteps && CB.connectSteps.trouble(state, 'Shopify');
    if (over) return over;
    if (state.error) return CB.connectionTrouble(state, 'Reconnect Shopify');
    if (!state.connected) return { tone: 'off', label: 'Not set up',
      detail: 'Connect your store to send the SEO fixes and blog articles you approve. Nothing changes without your OK.' };
    return { tone: 'good', label: 'Connected', account: state.shop,
      detail: 'Ready. Choose Send to Shopify to see what you have approved.' };
  }
  var KIND = { product: 'Product', collection: 'Collection', page: 'Page' };
  function fixLine(fix) { return (KIND[fix.kind] || 'Page') + ' “' + fix.handle + '”'; }

  /* ---------- server calls ---------- */
  async function call(project, action, extra) {
    var response = await fetch('/api/shopify/', { method: 'POST', credentials: 'same-origin',
      headers: { 'X-Citebase-Session': '1', Authorization: 'Bearer ' + CB.token, 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.assign({ action: action, project: project }, extra || {})) });
    var data = await response.json();
    if (data.expired && action !== 'status' && CB.connectSteps) CB.connectSteps.ended('shopify', project);
    if (!response.ok) throw Object.assign(Error(data.error || 'Shopify is unavailable right now.'), { store: data.store, data: data, expired: data.expired === true });
    return data;
  }

  async function connect(slug, shop, active) {
    var account = CB.sessionId && CB.sessionId(), result = await call(slug, 'connect', { shop: shop });
    if ((CB.sessionId && account !== CB.sessionId()) || (active && !active())) return;
    if (CB.connectSteps) CB.connectSteps.leave('shopify', slug, shop);
    location.assign(result.url);
  }
  // Try again after a sign-in that did not finish: the same store. When it is not known, the address field asks for it.
  async function again(slug, shop) {
    var store = shop || (await call(slug, 'status')).shop, field = document.getElementById('shp-shop-' + slug);
    if (store) return connect(slug, store);
    if (field) field.focus();
    throw Error('Enter your store’s Shopify address below.');
  }

  /* ---------- card ---------- */
  function mount(card, slug) {
    var h = CB.h, box = h('div', { class: 'shp' }), note = h('p', { class: 'shp-note', 'aria-live': 'polite' });
    card.slot.append(box);
    card.set(status(null));
    var active = function () { return box.isConnected; }, known = {};
    function button(text, run, ghost) {
      var b = h('button', { type: 'button', class: ghost ? 'btn ghost' : 'btn', text: text });
      b.addEventListener('click', async function () {
        box.inert = true; note.textContent = '';
        try { await run(b); } catch (e) { note.textContent = e.expired ? '' : e.message; } finally { box.inert = false; }
      });
      return b;
    }
    async function load() {
      var state;
      try { state = await call(slug, 'status'); } catch (e) { state = { error: e.message, store: e.store, unchecked: true }; }
      if (active()) draw(state);
    }
    function draw(state) {
      var over = CB.connectSteps.over(state), again = function () { return connect(slug, state.shop, active); };
      known = state;
      card.set(status(state));
      box.replaceChildren();
      if (state.configured === false) return;
      if (!state.connected) return box.append(connectForm(state.error), note);
      box.append(h('div', { class: 'actions' }, over ? button('Sign in again', again) : button('Send to Shopify', openList),
        over ? null : button('Reconnect Shopify', again, true),
        button('Disconnect', function () {
          CB.connectSteps.confirmDisconnect('shopify', async function () { await call(slug, 'disconnect'); await load(); });
        }, true)), note);
    }
    CB.connectSteps.whenEnded('shopify', slug, function () { if (active()) { note.textContent = ''; draw(Object.assign({}, known, { access: 'ended' })); } });
    function connectForm(error) {
      var input = h('input', { type: 'text', id: 'shp-shop-' + slug, autocomplete: 'off', spellcheck: 'false', placeholder: 'your-store.myshopify.com' });
      var form = h('form', { class: 'shp-form' },
        h('label', { for: input.id, text: 'Your store’s Shopify address' }), input,
        h('p', { class: 'shp-hint', text: 'In Shopify, open Settings, then Domains. It ends in .myshopify.com. This is an address, not a password.' }),
        h('div', { class: 'actions' }, h('button', { type: 'submit', class: 'btn', text: error ? 'Reconnect Shopify' : 'Connect Shopify' })));
      form.addEventListener('submit', async function (event) {
        event.preventDefault(); note.textContent = '';
        if (!input.value.trim()) { note.textContent = 'Enter your store’s Shopify address first.'; input.focus(); return; }
        form.inert = true;
        try { await connect(slug, input.value, active); if (words) words.saved(); } catch (e) { note.textContent = e.message; } finally { form.inert = false; }
      });
      var words = CB.typed && CB.typed.guard(form, slug + '/shopify-address');
      return form;
    }
    function reopen() { if (active()) openList().catch(function (e) { note.textContent = e.message; }); }
    async function openList() {
      note.textContent = 'Looking for approved items…';
      var data = await call(slug, 'items');
      note.textContent = '';
      var list = sendPanel(data);
      var old = box.querySelector('.shp-panel');
      if (old) old.replaceWith(list); else box.append(list);
      list.querySelector('h4').focus();
    }
    // Two clicks for every change: the first shows exactly what will change, the second sends it.
    function confirmRow(row, question, run, label) {
      var go = button(label, async function () {
        var yes = button('Yes, ' + label.toLowerCase(), async function () {
          var result = await run();
          row.replaceChildren(h('p', { class: 'shp-done', text: result }));
        });
        var no = button('Cancel', async function () { ask.replaceWith(go); }, true);
        var ask = h('div', { class: 'shp-confirm' }, h('p', { text: question }), h('div', { class: 'actions' }, yes, no));
        go.replaceWith(ask); yes.focus();
      });
      return go;
    }
    function sendPanel(data) {
      var panel = h('section', { class: 'shp-panel', 'aria-label': 'Send to Shopify' },
        h('h4', { tabindex: '-1', text: 'Approved and ready for ' + data.shop }));
      var fixes = data.fixes || [], articles = data.articles || [], sent = data.sent || [];
      var server = function (action, extra) { return call(slug, action, extra); };
      if (!fixes.length) panel.append(h('p', { class: 'shp-hint', text: 'No approved SEO fixes for product, collection or page addresses yet. Approve a fix in To-do to see it here.' }));
      fixes.forEach(function (fix) {
        panel.append(h('div', { class: 'shp-item' }, h('p', { class: 'shp-what', text: fixLine(fix) }),
          fix.after_title ? h('p', { text: 'Search title: ' + fix.after_title }) : null,
          fix.after_description ? h('p', { text: 'Description: ' + fix.after_description }) : null,
          button('Send this fix', async function () {
            CB.livePage.fixWindow('Shopify', server, fix.id, reopen, { send: 'send_fix', where: 'This changes your live store right away.' });
          })));
      });
      sent.forEach(function (fix) {
        panel.append(h('div', { class: 'shp-item' }, h('p', { class: 'shp-what', text: fixLine(fix) }), h('p', { text: 'Sent ' + CB.day(fix.at) }),
          h('div', { class: 'actions' }, button('Undo', async function () { CB.livePage.undoWindow('Shopify', server, fix.action_id, reopen, { where: 'This changes your live store right away. The to-do goes back on your list.' }); }, true))));
      });
      if (data.other_fixes) panel.append(h('p', { class: 'shp-hint', text: data.other_fixes + ' approved ' + (data.other_fixes === 1 ? 'fix is' : 'fixes are') + ' for other kinds of pages. Change those in Shopify yourself.' }));
      articles.forEach(function (item) {
        var row = h('div', { class: 'shp-item' }, h('p', { class: 'shp-what', text: item.title }));
        if (!item.approved) row.append(h('p', { class: 'shp-hint', text: 'Hidden draft in Shopify. Read it there, then approve this to-do in To-do to publish it.' }));
        else row.append(confirmRow(row, 'Publish “' + item.title + '” on your live blog now?', async function () {
          var publish = async function () {
            var r = await call(slug, 'article_publish', { action_id: item.id, revision: item.revision, confirm: true });
            return 'Published.' + (r.activity_saved === false ? ' Mark the to-do done in To-do.' : '');
          };
          try { return await publish(); } catch (e) {
            // Nobody knows whether it is live: the only button left looks. A live one just gets its to-do finished.
            if (e.data && e.data.lost) row.lastElementChild.replaceWith(button('Look in Shopify', async function () {
              if (!(await call(slug, 'article_status', { action_id: item.id })).published) { await openList(); throw Error('It is not live yet. You can publish it again.'); }
              row.replaceChildren(h('p', { class: 'shp-done', text: await publish() }));
            }));
            throw e;
          }
        }, 'Publish article'));
        panel.append(row);
      });
      panel.append(articleForm(data.blogs || []));
      return panel;
    }
    function articleForm(blogs) {
      var form = h('form', { class: 'shp-form shp-article' }, h('h5', { text: 'Add a blog article as a hidden draft' }));
      if (!blogs.length) { form.append(h('p', { class: 'shp-hint', text: 'Your store has no blog yet. Add one in Shopify under Online Store, then Blog posts.' })); return form; }
      var fields = {}, id = function (name) { return 'shp-' + name + '-' + slug; };
      function field(name, label, tag, extra) {
        fields[name] = h(tag || 'input', Object.assign({ id: id(name), name: name }, extra || {}));
        form.append(h('label', { for: id(name), text: label }), fields[name]);
      }
      field('blog_id', 'Blog', 'select');
      blogs.forEach(function (b) { fields.blog_id.append(h('option', { value: b.id, text: b.title })); });
      field('title', 'Article title', 'input', { required: true, maxlength: '255' });
      field('body', 'Article text (paste the approved Citebase draft)', 'textarea', { required: true, rows: '8' });
      field('seo_title', 'Search title (optional)', 'input', { maxlength: '255' });
      field('seo_description', 'Search description (optional)', 'textarea', { rows: '2', maxlength: '320' });
      var create = h('button', { type: 'submit', class: 'btn', text: 'Create hidden draft' }), lost = null; // the article whose answer got lost
      form.append(h('p', { class: 'shp-hint', text: 'Shoppers will not see it. It appears in To-do so you can approve it before it is published.' }), h('div', { class: 'actions' }, create));
      function made(r, first) {
        note.textContent = (first || '') + 'Hidden draft created in ' + (r.blog || 'your blog') + '. Approve it in To-do when it is ready to publish.' +
          (r.activity_saved === false ? ' Citebase could not add it to To-do; publish it from Shopify when ready.' : '');
        form.reset();
      }
      form.addEventListener('submit', async function (event) {
        event.preventDefault(); form.inert = true; note.textContent = lost ? 'Looking in Shopify…' : 'Creating the hidden draft…';
        var payload = { confirm: true };
        Object.keys(fields).forEach(function (k) { payload[k] = fields[k].value; });
        try {
          if (lost) {
            var there = await call(slug, 'article_find', lost);
            lost = null; create.textContent = 'Create hidden draft';
            if (there.found) made(there, 'It arrived. '); else note.textContent = 'It is not in Shopify. You can send it again.';
            return;
          }
          var r = await call(slug, 'article_draft', payload);
          if (!r.duplicate) return made(r);
          note.textContent = '';
          CB.livePage.sentBefore({ app: 'Shopify', thing: 'article', title: r.title, url: r.url,
            send: async function () { made(await call(slug, 'article_draft', Object.assign({}, payload, { again: true }))); } });
        } catch (e) {
          note.textContent = e.message;
          if (e.data && e.data.lost) { lost = payload; create.textContent = 'Look in Shopify'; }
        } finally { form.inert = false; }
      });
      return form;
    }
    load();
  }

  CB.shopifyUI = { mount: mount, status: status, again: again };
})();
