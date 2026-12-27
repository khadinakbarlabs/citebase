/* IndexNow: tell Bing and other search engines about new or changed pages. Free, no sign-in.
   Connections card (status, key file steps, Check file, Send) and a "Tell search engines" button for fixed pages.
   Uses window.CB from core.js; the server side is project_work indexnow_* (connector/work_indexnow.py). */
(function () {
  'use strict';
  var CB = window.CB;

  /* ---------- status logic (pure; covered by tests/browser/indexnow.test.cjs) ---------- */
  function status(state) {
    if (!state) return { tone: 'checking', label: 'Checking…', detail: 'Checking this connection.' };
    if (state.error) return CB.connectionTrouble(state);
    if (!state.set_up) return { tone: 'off', label: 'Not set up',
      detail: 'Choose Set up to get a small file for your site. No sign-in needed.' };
    if (!state.verified) return { tone: 'action', label: 'Needs action',
      detail: state.check_message && state.checked_at ? state.check_message + ' Upload the file, then choose Check file.'
        : 'Upload the small file below to your site, then choose Check file.' };
    var last = (state.log || [])[0];
    return { tone: 'good', label: 'Ready', account: state.host,
      sync: last ? 'Last send ' + CB.day(last.at) + ' · ' + last.count + (last.count === 1 ? ' page' : ' pages') + ' · ' + last.message
        : 'Nothing sent yet.',
      detail: 'After you publish or fix a page, choose Tell search engines.' };
  }
  function sentText(out) {
    if (out && out.sent > 0) return out.sent + (out.sent === 1 ? ' page' : ' pages') + ' sent to Bing and other search engines.';
    return (out && out.message) || 'Nothing was sent.';
  }

  /* ---------- Connections card ---------- */
  function manage(card, slug) {
    var h = CB.h, box = h('div', { class: 'cn-indexnow' });
    card.slot.appendChild(box);
    card.set(status(null));
    function btn(text, run, ghost) {
      var b = h('button', { type: 'button', class: ghost ? 'btn ghost' : 'btn', text: text });
      b.addEventListener('click', async function () {
        box.inert = true;
        try { await run(); } catch (e) { card.set(status({ error: (e && e.message) || 'Something went wrong. Try again.' })); }
        finally { box.inert = false; }
      });
      return b;
    }
    function verify() { return CB.work(slug, 'indexnow_verify', {}).then(draw); }
    function send(source) {
      return function () {
        return CB.work(slug, 'indexnow_submit', { source: source }).then(function (out) {
          if (CB.toast) CB.toast(sentText(out), !(out.sent > 0));
          draw(out);
        });
      };
    }
    function draw(state) {
      card.set(status(state));
      var parts = [];
      if (!state.set_up) {
        parts.push(h('div', { class: 'actions' }, btn('Set up', function () { return CB.work(slug, 'indexnow_setup', {}).then(draw); })));
      } else if (!state.verified) {
        var file = state.file || {};
        parts.push(h('ol', { class: 'cn-steps' },
          h('li', { text: 'Make a plain text file named ' + file.path + '.' }),
          h('li', {}, h('span', { text: 'Put only this text in it:' }),
            CB.flows && CB.flows.copyBox ? CB.flows.copyBox(file.content || '', 'Copy') : h('code', { text: file.content || '' })),
          h('li', { text: 'Upload it to the top folder of your site, so it opens at ' + file.url }),
          h('li', { text: 'Choose Check file.' })));
        parts.push(h('div', { class: 'actions' }, btn('Check file', verify)));
      } else {
        parts.push(h('div', { class: 'actions' },
          btn('Send key pages', send('key_pages')),
          btn('Send pages changed in sitemap', send('sitemap'), true),
          btn('Check file again', verify, true)));
      }
      box.replaceChildren.apply(box, parts);
    }
    function load() {
      return CB.work(slug, 'indexnow_status', {}, true).then(function (state) { CB.retry.forget(box); draw(state); }, function (e) {
        card.set(status({ error: (e && e.message) || 'Could not load IndexNow.', unchecked: true }));
        box.replaceChildren(CB.retry.button(load)); CB.retry.watch(box, load);
      });
    }
    return load();
  }

  /* ---------- "Tell search engines" button for a published or fixed page ---------- */
  function tellButton(slug, urls, className) {
    var b = CB.h('button', { type: 'button', class: className || 'btn tiny', text: 'Tell search engines',
      title: 'Ask Bing and other search engines to read this page again.' });
    b.addEventListener('click', async function () {
      b.disabled = true;
      try {
        var out = await CB.work(slug, 'indexnow_submit', { source: 'urls', urls: urls });
        var ok = out.sent > 0;
        var text = ok ? sentText(out) : out.verified === false
          ? 'Set up IndexNow first, in Connections. ' + (out.message || '') : sentText(out);
        if (CB.toast) CB.toast(text.trim(), !ok);
        if (ok && CB.done) CB.done(b, 'Sent');
      } catch (e) {
        if (CB.toast) CB.toast((e && e.message) || 'Could not send. Try again.', true);
      } finally { b.disabled = false; }
    });
    return b;
  }

  CB.indexNow = { status: status, sentText: sentText, manage: manage, tellButton: tellButton };
})();
