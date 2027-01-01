/* Before a change to a page that is live: one window for WordPress, Shopify and Webflow. It reads the page fresh, shows
   what it says now next to the new words, and sends only what was seen. Undo is the same window the other way round. */
(function () {
  'use strict';
  var CB = window.CB;
  function h() { return CB.h.apply(null, arguments); }

  // The words appear under the pointer, so a click in their first moment is the second half of a double-click and is ignored.
  var SETTLE_MS = 700;
  function tooSoon(openedAt, clickedAt) { return clickedAt - openedAt < SETTLE_MS; }
  // Returns restart(): the moment counts again from there. mousedown too: it would take focus off Cancel.
  function guard(win) {
    var openedAt = performance.now();
    ['mousedown', 'click'].forEach(function (type) {
      win.el.addEventListener(type, function (e) {
        if (tooSoon(openedAt, e.timeStamp)) { e.preventDefault(); e.stopImmediatePropagation(); }
      }, true);
    });
    return function () { openedAt = performance.now(); };
  }

  function words(label, text) { return h('p', {}, h('span', { class: 'lp-when', text: label + ': ' }), h('span', { class: text ? null : 'lp-when', text: text || 'Nothing' })); }
  function row(field, undo, picked, onPick) {
    if (field.same) return h('div', { class: 'lp-field' }, h('strong', { text: field.label }), words('On the page', field.now));
    var name = h('strong', { text: field.label });
    if (field.optional) {
      var box = h('input', { type: 'checkbox', checked: picked[field.key] });
      box.addEventListener('change', function () { picked[field.key] = box.checked; onPick(); });
      name = h('label', { class: 'check' }, box, h('span', {}, 'Also change: ', name));
    }
    return h('div', { class: 'lp-field' }, name, words('Now', field.now), words(undo ? 'Back to' : 'New', field.new));
  }

  /* o.title, o.label, o.busy, o.where: the words of this window. o.look() reads the page, o.send(extra) makes the change,
     o.done(result) runs after it. view: {fields, already, arrived, changed, notes, seen, undo, live} from site/api/_lib/live-page.js. */
  function open(o) {
    var body = h('div', { class: 'lp', 'aria-live': 'polite' }), error = h('div', { class: 'form-err', role: 'alert' });
    var view = null, picked = {}, sends = false, lost = false;
    var win = CB.flows.dialog(o.title, h('div', { class: 'form' }, body, error), [{ label: 'Cancel', ghost: true },
      { label: o.label, onclick: function () { return view && sends !== null ? send() : read(); } }], { wide: true });
    var main = win.foot.lastElementChild, restart = guard(win);
    win.foot.firstElementChild.focus();

    function name() {
      sends = view.fields.some(function (f) { return !f.same && (!f.optional || picked[f.key]); });
      main.textContent = sends ? o.label : view.undo ? 'Open the to-do again' : 'Mark as done';
      byHand.hidden = sends || view.already;
    }
    var byHand = h('p', { class: 'muted', text: 'Nothing is ticked. Choose Mark as done if you changed it by hand.' });
    function show(next) {
      view = next; restart();
      var said = view.arrived ? 'It arrived. The new words are on the page.' : view.already
        ? view.undo ? 'The old words are on the page already.' : 'Nothing to send. The new words are on the page already.' : '';
      body.replaceChildren.apply(body, [
        h('p', {}, h('a', { class: 'ext', href: CB.safeUrl(view.page_url), target: '_blank', rel: 'noopener noreferrer', text: view.page_url })),
        said ? h('p', {}, h('strong', { text: said })) : null,
        view.changed ? h('p', { class: 'lp-changed', text: view.changed }) : null
      ].concat(view.fields.map(function (f) { return row(f, view.undo, picked, name); }),
        (view.notes || []).map(function (n) { return h('p', { class: 'muted', text: n }); }),
        byHand, view.already ? null : h('p', { class: 'muted', text: view.live === false ? 'This page is not live yet, so visitors see no change.' : o.where })).filter(Boolean));
      name();
    }
    // After a failure the button looks again, and nothing else: a second send never goes out blind.
    function again(e, label) { sends = null; error.textContent = e.message; main.textContent = label; }
    async function read() {
      error.textContent = '';
      if (!view) body.replaceChildren(h('p', { class: 'muted', text: 'Reading the page as it is now…' }));
      // Reading changes nothing, so the window is not held: it can be closed at any moment.
      var focused = document.activeElement === main;
      main.disabled = true; main.textContent = 'Looking…';
      try {
        var next = await o.look();
        if (win.el.isConnected === false || win.el.open === false) return; // a closed window fades for a moment
        main.disabled = false; show(next);
        if (lost && !next.already) error.textContent = 'It did not arrive. You can send it again.';
        lost = false;
      } catch (e) { main.disabled = false; if (!view) body.replaceChildren(); again(e, 'Try again'); }
      if (focused && win.el.isConnected !== false && win.el.open !== false) main.focus();
    }
    async function send() {
      var extra = { seen: view.seen, confirm: true };
      view.fields.forEach(function (f) { if (f.optional && !f.same && picked[f.key]) extra[f.key] = true; });
      if (!sends && !view.undo && !view.already) extra.done = true;
      error.textContent = '';
      try {
        var result = await win.hold(main, sends ? o.busy || 'Sending…' : 'Saving…', function () { return o.send(extra); });
        win.close(); o.done(result);
      } catch (e) {
        var data = e.data || {};
        if (data.look) { show(data.look); error.textContent = e.message; }
        else if (data.lost) { lost = true; again(e, 'Look at the page'); }
        else { name(); error.textContent = e.message; }
      }
    }
    read();
    return win;
  }

  // What came of it. A plain result is a short message; words the site did not take, or work left to do, stay in a window.
  function tell(app, r) {
    var open_ = [];
    if ((r.ignored || []).length) open_.push(app + ' kept its own words for: ' + r.ignored.join(', ') + '. A theme, page builder or plugin may set them. Change them there by hand.');
    if ((r.left || []).length) open_.push('The ' + r.left.join(' and ') + (r.left.length > 1 ? ' are' : ' is') + ' not on the page yet. Add ' + (r.left.length > 1 ? 'them' : 'it') + ' by hand, then mark this to-do as done.');
    if (open_.length) return void CB.flows.dialog('Not everything changed', h('div', {}, open_.map(function (text) { return h('p', { text: text }); })), [{ label: 'Close' }]);
    var saved = r.action_recorded !== false;
    CB.toast(r.undone ? (r.next || 'The old words are back.') + (saved ? ' The to-do is open again.' : ' Citebase could not open the to-do again: choose Reopen in To-do.')
      : r.already || r.by_hand ? saved ? 'Marked as done.' : 'Citebase could not mark this to-do as done. Mark it in To-do.'
        : (r.next || 'Sent to ' + app + '. The page is updated.') + (saved ? ' The to-do is done.' : ' Citebase could not mark the to-do as done. Mark it in To-do.'), { tone: 'ok', ms: 9000 });
  }

  /* app: the name people know. call(action, extra): its server. o.label, o.where, o.look, o.send: only where an app differs. */
  function fixWindow(app, call, id, onDone, o) {
    o = o || {};
    return open({ title: 'Change this page in ' + app + '?', label: 'Send to ' + app, where: o.where || 'This changes the live page on your website right away.',
      look: function () { return call('fix_look', { action_id: id }); },
      send: function (extra) { return call(o.send || 'fix', Object.assign({ action_id: id }, extra)); },
      done: function (r) { tell(app, r); onDone(r); } });
  }
  function undoWindow(app, call, id, onDone, o) {
    o = o || {};
    return open({ title: 'Put the old words back?', label: 'Put the old words back', where: o.where || 'This changes the live page on your website right away. The to-do goes back on your list.',
      look: function () { return call('undo_look', { action_id: id }); },
      send: function (extra) { return call('undo', Object.assign({ action_id: id }, extra)); },
      done: function (r) { tell(app, r); onDone(r); } });
  }
  /* The very same draft or article again: the first one is linked, and only a second yes sends another copy.
     o.app, o.thing ('draft'), o.title, o.url; o.send() sends the copy and says so itself. */
  function sentBefore(o) {
    var error = h('div', { class: 'form-err', role: 'alert' });
    var win = CB.flows.dialog('This ' + o.thing + ' is already in ' + o.app, h('div', { class: 'form' },
      h('p', { text: 'You sent “' + o.title + '” before, with the same text. Open that one, or send a second copy.' }),
      h('p', {}, h('a', { class: 'ext', href: CB.safeUrl(o.url), target: '_blank', rel: 'noopener noreferrer', text: 'Open it in ' + o.app })), error), [
      { label: 'Close', ghost: true },
      { label: 'Send a second copy', onclick: async function (close, btn) {
        error.textContent = '';
        try { await win.hold(btn, 'Sending…', o.send); close(); } catch (e) { error.textContent = e.message; }
      } }], { wide: true });
    guard(win);
  }
  CB.livePage = { sentBefore: sentBefore, SETTLE_MS: SETTLE_MS, tooSoon: tooSoon, guard: guard, fixWindow: fixWindow, undoWindow: undoWindow };
})();
