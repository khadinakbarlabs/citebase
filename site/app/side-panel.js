/* Side panel (wave C4): a drawer on the right on wide screens, a full-screen sheet on phones.
   A native <dialog>, so focus stays inside, Esc closes it, and focus returns to the button that opened it.
   Like other windows it closes when the address moves to another page. Uses window.CB. */
(function () {
  'use strict';
  var CB = window.CB, h = CB.h;
  var current = null;

  function pagePath() { return (CB.flows && CB.flows.pagePath) ? CB.flows.pagePath() : location.hash.split('?')[0]; }
  // opts: {title, sub, lead (a small node before the title), body, foot, cls, onClose}. Returns {close, el, body, setBody}.
  function open(opts) {
    if (current) current.close();
    var opener = document.activeElement, account = CB.sessionId ? CB.sessionId() : null;
    var title = h('h2', { class: 'sp-title', text: opts.title });
    var body = h('div', { class: 'sp-body' }, opts.body || null);
    var foot = opts.foot ? h('div', { class: 'sp-foot' }, opts.foot) : null;
    var x = h('button', { type: 'button', class: 'sp-x', 'aria-label': 'Close' }, CB.icon('x', 'ic'));
    var dlg = h('dialog', { class: 'dlg side-panel' + (opts.cls ? ' ' + opts.cls : ''), 'aria-label': opts.title },
      h('div', { class: 'sp-head' }, opts.lead || null, h('div', { class: 'sp-heading' }, title, opts.sub ? h('p', { class: 'sp-sub', text: opts.sub }) : null), x),
      body, foot);
    dlg.dataset.page = pagePath();
    var closed = false;
    function close() {
      if (closed) return;
      closed = true;
      if (dlg.open) dlg.close();
      dlg.remove();
      if (current === api) current = null;
      if (opts.onClose) opts.onClose();
      if (opener && opener.isConnected && typeof opener.focus === 'function') opener.focus({ preventScroll: true });
    }
    x.addEventListener('click', close);
    dlg.addEventListener('cancel', function (e) { e.preventDefault(); close(); });
    dlg.addEventListener('cb-route', close);
    // A click on the dimmed page behind the panel closes it. A window left open after sign-out closes on any click.
    dlg.addEventListener('click', function (e) {
      if (e.target === dlg || (account && CB.sessionId && account !== CB.sessionId())) close();
    });
    if (CB.a11y) CB.a11y.trap(dlg);
    document.body.appendChild(dlg);
    dlg.showModal();
    var api = { close: close, el: dlg, body: body,
      setBody: function () { body.replaceChildren.apply(body, Array.prototype.slice.call(arguments).filter(Boolean)); } };
    current = api;
    return api;
  }

  CB.sidePanel = { open: open };
})();
