/* Public links of one project: choose what a page shows, see it first, and take it down. Uses window.CB. */
(function () {
  'use strict';
  var CB = window.CB, h = CB.h;
  // What each switch adds, in the order the service lists them.
  var HINTS = {
    ai: 'How often AI recommends you, every round, and the change per engine',
    rivals: 'Websites AI names next to your rivals',
    questions: 'The exact buyer questions, with your result for each one',
    site: 'Your site score and the problems found',
    positions: 'Your keywords and where you rank',
    visits: 'Visits from AI, all visits, and which bots read your site',
    changes: 'Your own log of changes and whether they worked',
    steps: 'Your to-do list'
  };
  var LABELS = { ai: 'AI results', rivals: 'Sites AI cites for rivals', questions: 'Questions you track', site: 'Site health and problems',
    positions: 'Search positions', visits: 'Visits and AI bots', changes: 'Changes you logged', steps: 'What to do next' };
  var HIDDEN = 'Email addresses and phone numbers are hidden.';
  function labels(parts) { return (parts || []).map(function (key) { return LABELS[key] || key; }).join(', '); }

  var OLDER_SERVICE = /supported fields/i; // the engine was not updated yet and does not know this preview

  /* ---------- pure helpers (tested in tests/share.test.cjs) ---------- */
  function reportLink(state) { return ((state && state.links) || []).filter(function (x) { return x.kind === 'report'; })[0] || null; }
  // A link from before the choice existed starts from the private choice, not from "everything".
  function startingChoice(state) {
    var live = reportLink(state);
    return live && !live.older ? live.shows.slice() : ((state && state.default) || ['ai']).slice();
  }
  function chosen(parts, on) { return parts.filter(function (p) { return p.saved && on.has(p.key); }).map(function (p) { return p.key; }); }
  function linkLine(link) {
    if (link.kind === 'prospect') return 'AI result totals only' + (link.answers_from ? '. Answers checked ' + CB.day(link.answers_from) : '');
    if (link.older) return 'Everything, because it was made before you could choose';
    return labels(link.shows) + (link.updated ? '. Updated ' + CB.day(link.updated) : '');
  }
  // The page's own style, moved from its page onto the preview box.
  function previewCss(css) {
    return ':host{display:block}' + String(css || '').replace(/:root/g, ':host').replace(/(^|[}\s])body\{/g, function (_, before) { return before + ':host{'; });
  }

  /* ---------- the preview: the real page, with switched-off parts taken out ---------- */
  function preview(html) {
    var doc = new DOMParser().parseFromString(html, 'text/html'), main = doc.querySelector('main'), style = doc.querySelector('style');
    var host = h('div', { class: 'share-page' }), root = host.attachShadow({ mode: 'open' });
    try {
      var sheet = new CSSStyleSheet();
      sheet.replaceSync(previewCss(style && style.textContent));
      root.adoptedStyleSheets = [sheet];
    } catch (e) { /* An older browser shows the same words without the page's colours. */ }
    // The page has no scripts. Anything that could run is dropped anyway before it enters the dashboard.
    main.querySelectorAll('script,style,iframe,object,embed,link').forEach(function (el) { el.remove(); });
    main.querySelectorAll('*').forEach(function (el) {
      Array.from(el.attributes).forEach(function (a) { if (/^on/i.test(a.name) || a.name === 'style') el.removeAttribute(a.name); });
    });
    var page = document.importNode(main, true), empty = h('p', { text: 'Nothing is switched on, so there is no page to share.' });
    root.append(page);
    return { el: host, show: function (keys) {
      page.querySelectorAll('[data-part]').forEach(function (part) { part.hidden = keys.indexOf(part.dataset.part) < 0; });
      if (keys.length) empty.remove(); else page.append(empty);
    } };
  }

  function busy(btn, on, text) { btn.disabled = on; btn.textContent = text; }
  function problem(e, retry) {
    return h('div', { class: 'share-problem', role: 'alert' }, h('p', { text: (e && e.message) || 'That did not work.' }),
      retry ? h('button', { type: 'button', class: 'btn small ghost', text: 'Try again', onclick: retry }) : null);
  }
  function announce(project) { document.dispatchEvent(new CustomEvent('cb-share', { detail: { project: project } })); }

  /* ---------- stop sharing ---------- */
  function stop(project, link, done) {
    var status = h('div', {});
    var d = CB.flows.dialog('Stop sharing', h('div', {},
      h('p', { text: link.kind === 'prospect' ? 'This takes the prospect page down.' : 'This takes the report page down.' }),
      h('p', { text: 'Anyone who opens the link will find nothing there. If you share again later, you get a new link.' }), status),
    [{ label: 'Keep sharing', ghost: true }, { label: 'Stop sharing', danger: true, onclick: function (close, btn) {
      CB.clear(status);
      d.hold(btn, 'Stopping…', function () { return CB.work(project, 'share_stop', { id: link.id }); }).then(function (state) {
        close(); CB.toast('Sharing stopped. The link no longer works.'); announce(project); if (done) done(state);
      }, function (e) { status.appendChild(problem(e)); announce(project); });
    } }]);
  }

  /* ---------- the share window ---------- */
  function sampleWindow(title) {
    CB.flows.dialog(title, h('p', { text: 'This is a sample. Sign in with Apify to make a link anyone can open.' }), [{ label: 'Close', ghost: true }]);
  }
  function ready(url, text, more) {
    return h('div', { class: 'share-ready' }, h('p', { role: 'status', text: text }), url ? CB.flows.copyBox(url) : null, h('div', { class: 'share-act' },
      url ? h('a', { class: 'btn small ghost', href: url, target: '_blank', rel: 'noopener noreferrer', text: 'Open the page' }) : null, more || null));
  }

  function open(project, brand) {
    if (CB.demo) { sampleWindow('Share a report'); return; }
    if (!CB.hasProjectWork) { plain(project, brand, false); return; }
    var name = brand || project, on = new Set(), parts = [], state = null, page = null, saving = false;
    var live = h('div', { class: 'share-live' }), rows = h('div', { class: 'share-rows', role: 'group', 'aria-label': 'What the page shows' });
    var frame = h('div', { class: 'share-frame', tabindex: '0', role: 'region', 'aria-label': 'Preview of the public page' });
    var status = h('div', { class: 'share-status' });
    var body = h('div', { class: 'share' },
      h('div', { class: 'share-side' }, live, h('p', { class: 'share-lead' }, 'Anyone with the link can open the page about ', h('b', { text: name }), '. It shows only what you switch on. ' + HIDDEN), rows, status),
      h('div', { class: 'share-view' }, h('h3', { text: 'What people will see' }), frame));
    var d = CB.flows.dialog('Share a report', body, [{ label: 'Close', ghost: true }, { label: 'Create public link', onclick: function (close, btn) { save(btn); } }]);
    d.el.classList.add('share-dlg');
    var go = d.foot.lastChild;
    go.disabled = true;

    function draw() {
      var keys = chosen(parts, on);
      if (page) page.show(keys);
      if (saving) return;
      go.disabled = !keys.length;
      go.textContent = reportLink(state) ? 'Update the page' : 'Create public link';
    }
    function drawLive(fresh) {
      var link = reportLink(state);
      CB.clear(live);
      if (!link) return;
      var url = CB.safeUrl(link.url);
      var end = h('button', { type: 'button', class: 'btn small ghost share-stop', text: 'Stop sharing', onclick: function () {
        stop(project, link, function (next) { state = Object.assign({}, state, next); drawLive(); draw(); });
      } });
      live.append(ready(url, !url ? 'A page is saved, but its link could not be read.' : fresh || (link.older ? 'This link is live and shows everything, because it was made before you could choose. Update the page to show only what is switched on.' : 'This link is live. Your choices below take effect when you update the page.'), end));
    }
    function drawRows() {
      CB.clear(rows);
      parts.forEach(function (part) {
        var input = h('input', { type: 'checkbox', role: 'switch', id: 'share-' + part.key, 'aria-describedby': 'share-h-' + part.key });
        input.checked = part.saved && on.has(part.key); input.disabled = !part.saved;
        input.addEventListener('change', function () { if (input.checked) on.add(part.key); else on.delete(part.key); draw(); });
        rows.appendChild(h('div', { class: 'share-row' + (part.saved ? '' : ' off') },
          h('label', { for: input.id }, h('b', { text: part.label }), h('small', { id: 'share-h-' + part.key, text: part.saved ? HINTS[part.key] || '' : 'Nothing saved yet' })),
          h('span', { class: 'switch' }, input, h('span', {}))));
      });
    }
    function load() {
      CB.clear(status); CB.clear(frame).appendChild(h('p', { class: 'share-wait', role: 'status', text: 'Preparing the preview…' }));
      CB.work(project, 'share_get', { preview: true }).then(function (r) {
        state = r; parts = r.parts || []; on = new Set(startingChoice(r));
        page = preview(r.html); CB.clear(frame).appendChild(page.el);
        drawLive(); drawRows(); draw();
        d.watch(project + '/share', rows); // the switches are here only now
      }, function (e) { CB.clear(frame).appendChild(problem(e, load)); });
    }
    function save(btn) {
      var keys = chosen(parts, on), had = !!reportLink(state);
      if (saving || !keys.length) return;
      // Nothing can be switched or stopped until the answer is in, so the window never describes another page than the live one.
      function hold(yes) {
        saving = yes;
        rows.querySelectorAll('input').forEach(function (input) { input.disabled = yes || !parts.some(function (p) { return p.saved && input.id === 'share-' + p.key; }); });
        live.querySelectorAll('.share-stop').forEach(function (b) { b.disabled = yes; });
      }
      function after(next, text) {
        if (next) state = Object.assign({}, state, next);
        d.busy(); hold(false); btn.disabled = false; drawLive(text); draw(); announce(project);
      }
      hold(true); busy(btn, true, had ? 'Updating…' : 'Creating…'); d.busy(btn.textContent); CB.clear(status);
      CB.tool('make_report', { project: project, show: keys }).then(function (r) {
        return CB.work(project, 'share_get', {}).then(function (next) { return next; }, function () {
          return { links: [{ id: r.stored_key, kind: 'report', url: r.share_url, shows: r.shows || keys, older: false }] };
        });
      }).then(function (next) {
        if (d.typed) d.typed.saved();
        after(next, had ? 'The page is updated. The link stays the same.' : 'Your public link is ready.');
        if (!d.el.isConnected) return;
        live.scrollIntoView({ block: 'nearest' }); live.querySelector('button').focus();
      }, function (e) {
        // The page may have been made although the answer got lost, so ask again what is public before saying anything.
        return CB.work(project, 'share_get', {}).then(function (next) { return next; }, function () { return null; }).then(function (next) {
          after(next);
          status.appendChild(problem({ message: next ? (e && e.message) : 'The answer got lost, so this page may be public now. Check Live links on the Reports page.' }));
          if (d.el.isConnected) btn.focus();
        });
      });
    }
    load();
  }

  // A prospect page always holds the same short totals, so there is nothing to switch: only the page itself to read first.
  function prospect(project, brand) {
    if (CB.demo) { sampleWindow('Report for a prospect'); return; }
    if (!CB.hasProjectWork) { plain(project, brand, true); return; }
    var frame = h('div', { class: 'share-frame', tabindex: '0', role: 'region', 'aria-label': 'Preview of the public page' }), status = h('div', { class: 'share-status' });
    var body = h('div', { class: 'share' },
      h('div', { class: 'share-side' }, h('p', { class: 'share-lead' }, 'Anyone with the link can open the page about ', h('b', { text: brand || project }),
        '. It shows your latest AI results as totals. ' + HIDDEN + ' You can stop sharing it at any time on the Reports page.'), status),
      h('div', { class: 'share-view' }, h('h3', { text: 'What people will see' }), frame));
    var d = CB.flows.dialog('Report for a prospect', body, [{ label: 'Close', ghost: true }, makeButton(project, true, status, function () { return d; })]);
    d.el.classList.add('share-dlg');
    var go = d.foot.lastChild;
    go.disabled = true;
    (function load() {
      CB.clear(frame).appendChild(h('p', { class: 'share-wait', role: 'status', text: 'Preparing the preview…' }));
      CB.work(project, 'share_get', { preview: true, prospect: true }).then(function (r) {
        var page = preview(r.html);
        CB.clear(frame).appendChild(page.el);
        go.disabled = false;
      }, function (e) {
        CB.clear(frame);
        if (!OLDER_SERVICE.test((e && e.message) || '')) { frame.appendChild(problem(e, load)); return; }
        frame.appendChild(h('p', { class: 'share-wait', text: 'This page cannot be shown before you make it. It holds your brand name and your latest AI results as totals.' }));
        go.disabled = false;
      });
    })();
  }
  // The read-only dashboard cannot ask the service for a preview, so it says in words what the page holds.
  function plain(project, brand, forProspect) {
    var name = brand || project, status = h('div', {}), title = forProspect ? 'Report for a prospect' : 'Share a report';
    var body = h('div', {}, h('p', { text: 'This makes a public page for ' + name + '. It will show:' }),
      h('ul', {}, h('li', { text: 'The brand name: ' + name }), h('li', { text: forProspect ? 'Your latest AI results, as totals only. No questions, answers or to-dos.' : 'Your AI results' })),
      h('p', { text: 'Anyone with the link can open it.' + (CB.hasProjectWork ? ' You can stop sharing it at any time on the Reports page.' : '') }), status);
    var d = CB.flows.dialog(title, body, [{ label: 'Cancel', ghost: true }, makeButton(project, forProspect, status, function () { return d; })]);
  }
  function makeButton(project, forProspect, status, dialog) {
    return { label: 'Create public link', onclick: function (close, btn) {
      CB.clear(status);
      dialog().hold(btn, 'Creating…', function () { return CB.tool('make_report', forProspect ? { project: project, prospect: true } : { project: project, show: ['ai'] }); }).then(function (r) {
        var url = CB.safeUrl(r.share_url);
        btn.remove(); announce(project);
        status.appendChild(url ? ready(url, 'Your public link is ready.') : h('p', { role: 'status', text: 'The report was saved, but no link could be made.' }));
      }, function (e) { status.appendChild(problem(e)); announce(project); });
    } };
  }

  /* ---------- live links on the Reports page ---------- */
  // Read again after a link was made or stopped in a window. One listener for the one card that is on the page.
  var shown = null, listening = false;
  function readAgain(event) {
    if (shown && !shown.card.isConnected) shown = null;
    if (shown && event.detail.project === shown.project) shown.load();
  }
  function linksCard(project, brand) {
    var list = h('div', { class: 'share-links' }), turn = 0;
    var card = h('section', { class: 'card share-card', 'aria-label': 'Live links' }, h('div', { class: 'card-top' }, h('h3', { text: 'Live links' })), list);
    function row(link) {
      var url = CB.safeUrl(link.url), title = link.kind === 'prospect' ? 'Prospect report' : 'Report';
      return h('div', { class: 'share-link', 'data-kind': link.kind }, h('div', {}, h('b', { text: title }), h('p', { text: 'Shows: ' + linkLine(link) })),
        h('div', { class: 'share-link-act' },
          url ? h('button', { type: 'button', class: 'btn tiny ghost', text: 'Copy link', 'aria-label': 'Copy link: ' + title, onclick: function (e) { CB.flows.copy(url, e.currentTarget, 'Link copied'); } }) : null,
          url ? h('a', { class: 'btn tiny ghost', href: url, target: '_blank', rel: 'noopener noreferrer', text: 'Open', 'aria-label': 'Open: ' + title }) : null,
          link.kind === 'report' ? h('button', { type: 'button', class: 'btn tiny ghost', text: 'Change', 'aria-label': 'Change what the report shows', onclick: function () { open(project, brand); } }) : null,
          h('button', { type: 'button', class: 'btn tiny ghost share-stop', text: 'Stop sharing', 'aria-label': 'Stop sharing: ' + title, onclick: function () { stop(project, link); } })));
    }
    function draw(state) {
      CB.clear(list);
      state.links.forEach(function (link) { list.appendChild(row(link)); });
      if (!state.links.length && state.prospects_checked !== false) list.appendChild(h('p', { class: 'share-none', text: 'No live links. Nothing in this project is public.' }));
      if (state.prospects_checked === false) list.appendChild(problem({ message: 'Prospect links could not be checked, so one may be missing here.' }, load));
    }
    function load() {
      var mine = ++turn; // a slow older answer never replaces a newer one
      CB.clear(list).appendChild(h('p', { class: 'share-none', role: 'status', text: 'Reading your live links…' }));
      CB.work(project, 'share_get', {}).then(function (state) { if (mine === turn) draw(state); },
        function (e) { if (mine === turn) CB.clear(list).appendChild(problem(e, load)); });
    }
    shown = { card: card, project: project, load: load };
    if (!listening) { document.addEventListener('cb-share', readAgain); listening = true; }
    load();
    return card;
  }

  CB.share = { open: open, prospect: prospect, linksCard: linksCard, model: { startingChoice: startingChoice, chosen: chosen, linkLine: linkLine, previewCss: previewCss } };
  CB.flows.report = function (project, forProspect, brand) { return forProspect ? prospect(project, brand) : open(project, brand); };
})();
