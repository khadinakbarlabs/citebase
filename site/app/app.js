/* Citebase dashboard screens and project navigation. Uses window.CB from core.js. */
(function () {
  'use strict';
  var CB = window.CB, h = CB.h, pct = CB.pct, num = CB.num, day = CB.day, short = CB.short;
  var main = document.getElementById('main'), who = document.getElementById('who');
  // The project menu (7 pages, each with one or more sections) lives in nav-map.js.
  var PAGES = CB.nav.pages;
  var METRICS = [['recommendation_share', 'Recommended'], ['mentioned_rate', 'Mentioned'], ['cited_rate', 'Cited']];
  function interfaceIcon(name) {
    return CB.icon(name, 'interface-icon');
  }
  function initialView() { return { metric: 'recommendation_share', engines: null, qFilter: 'all', qTopic: '', qSearch: '' }; }
  var view = initialView(), viewProject = null;
  var mountedProject = null, navigation = 0, access = 'checking';
  var skipLink = document.getElementById('skip-content');
  if (skipLink) skipLink.addEventListener('click', function (event) {
    event.preventDefault(); (mountedProject ? mountedProject.body : main).focus();
  });

  function page() {
    CB.untip(); CB.clear(main); mountedProject = null; CB.shell.clearProject();
    main.removeAttribute('aria-busy'); main.classList.remove('project-page', 'enter'); void main.offsetWidth; main.classList.add('enter');
  }
  function currentRequest() {
    var revision = navigation, address = location.hash, session = CB.sessionId();
    return function () { return revision === navigation && address === location.hash && session === CB.sessionId(); };
  }
  function card(title, sub, body, tools, cls) {
    return h('section', { class: 'card' + (cls ? ' ' + cls : '') },
      h('div', { class: 'card-top' }, h('div', {}, h('h3', { text: title }), sub ? h('p', { class: 'sub', text: sub }) : null), tools ? h('div', { class: 'tools' }, tools) : null),
      body);
  }
  function empty(title, text) { return card(title, null, h('div', { class: 'empty' }, h('p', { text: text }))); }
  function seg(options, value, onpick, label) {
    return h('div', { class: 'seg', role: 'group', 'aria-label': label }, options.map(function (o) {
      return h('button', { type: 'button', 'aria-pressed': String(o[0] === value), text: o[1], onclick: function () { onpick(o[0]); } });
    }));
  }
  function legend(items) { return h('div', { class: 'legend' }, items.map(function (it) { return h('span', {}, h('i', { class: it[1] }), it[0]); })); }
  // clear === false: the move can be chance, so it is grey.
  function arrow(dlt, unit, clear) {
    if (!Number.isFinite(dlt)) return h('span', { class: 'flat', text: '–' });
    if (!Math.round(dlt)) return h('span', { class: 'flat', text: '= same' });
    return h('span', { class: clear === false ? 'flat' : 'delta ' + (dlt > 0 ? 'up' : 'down'), text: (dlt > 0 ? '▲ ' : '▼ ') + Math.abs(Math.round(dlt)) + (unit || '') });
  }
  function tableToggle(chart, table) {
    var holder = h('div', {}, chart), on = false;
    var btn = h('button', { class: 'btn tiny', type: 'button', 'aria-pressed': 'false', text: 'Table' });
    btn.addEventListener('click', function () { on = !on; btn.setAttribute('aria-pressed', String(on)); CB.clear(holder).appendChild(on ? table : chart); });
    return { body: holder, button: btn };
  }
  // One bar made of parts (a stacked bar). The words are for screen readers; the colours are never the only signal (order and width carry it).
  function stackedBar(parts, cls) {
    var shown = CB.proof.stackParts(parts);
    if (!shown.length) return null;
    var said = parts.filter(function (p) { return p.count > 0; }).map(function (p) { return p.count + ' ' + p.label; }).join(', ');
    return h('span', { class: 'stack ' + (cls || ''), role: 'img', 'aria-label': said }, shown.map(function (p) {
      var seg = h('i', { class: 'stack-' + p.key, title: p.count + ' ' + (parts.filter(function (x) { return x.key === p.key; })[0] || {}).label });
      seg.style.setProperty('--w', p.pct.toFixed(2));
      return seg;
    }));
  }
  // A sentence behind a small tap target instead of in view. The text stays in the page for screen readers.
  function fold(label, text) { return h('details', { class: 'c4-fold' }, h('summary', { text: label }), h('p', { class: 'note', text: text })); }
  function stat(k, v, tone) { return h('div', { class: 'stat' + (tone ? ' ' + tone : '') }, h('div', { class: 'k', text: k }), h('div', { class: 'v', text: v })); }

  /* ---------- top bar ---------- */
  // The workspace links (Projects, Activity, Schedules, Account) live in the sidebar (shell.js).
  function topbar(section) { CB.shell.workspace(section); }
  function accountBar() {
    CB.clear(who); CB.shell.signedIn();
    CB.shell.setTools([h('button', { class: 'icon-btn', type: 'button', title: 'Reload from Apify', 'aria-label': 'Reload from Apify',
      onclick: function () { CB.refresh(); route(); CB.toast('Reloaded', { tone: 'info' }); } }, CB.icon('reload'))]);
    if (CB.demo) {
      who.appendChild(h('span', { class: 'pill', title: 'Sample projects. Sign in with Apify to save changes or start checks.', text: 'Sample data' }));
      if (CB.api) who.appendChild(h('a', { class: 'btn link',
        href: CB.cfg.oauth && CB.cfg.oauth.session === false ? './?signin=1' : '/api/session/?start', text: 'Use my data' }));
      return;
    }
    var signOut = h('button', { class: 'btn link', type: 'button', text: 'Sign out', onclick: function () { CB.signOutWith(signOut); } });
    var account = CB.sessionId();
    // Account menu: who is signed in, the Account page and sign out, out of the way of the page.
    var whoName = h('span', {class:'me ps-n', text:'Account'}), face = CB.shell.accountFace(whoName);
    var menu = h('details', {class:'account-menu'}, h('summary', {class:'account-trigger','aria-label':'Account menu'}, face.nodes),
      h('div', {class:'account-list'}, h('a', {href:'#/account', text:'Account'}), signOut));
    menu.addEventListener('click', function (event) { if (event.target.closest('a')) menu.open = false; });
    menu.addEventListener('keydown', function (event) {
      if (event.key === 'Escape' && menu.open) { menu.open = false; menu.querySelector('summary').focus(); event.preventDefault(); }
    });
    document.addEventListener('pointerdown', function (event) { if (menu.open && !menu.contains(event.target)) menu.open = false; });
    who.append(menu);
    CB.whoami().then(function (name) {
      if (!name || account !== CB.sessionId() || !who.contains(signOut)) return;
      whoName.textContent = name; face.name(name);
      menu.querySelector('summary').setAttribute('aria-label', 'Account menu for ' + name);
    });
  }

  /* ---------- signed out ---------- */
  function signedOut(msg) {
    var leaving = access === 'in' || access === 'demo';
    // The window with kept words, to say which one to open again. A window that keeps nothing is not named.
    var typing = Array.from(document.querySelectorAll('dialog.dlg')).filter(function (d) { return d.open && d.dataset.typed && CB.typed.kept(d.dataset.typed); }).pop();
    var kept = !(msg && CB.typed.any()) ? '' : typing ? ' Your text is kept. After you sign in, open “' + typing.getAttribute('aria-label') + '” again and your text is in it.'
      : ' Your text is kept. After you sign in it is there again.';
    access = 'out'; navigation++; clearTimeout(watchTimer); CB.forget();
    view = initialView(); viewProject = null;
    Array.from(document.querySelectorAll('dialog.dlg')).reverse().forEach(function (dialog) {
      if (dialog.open) dialog.close();
      dialog.remove();
    });
    CB.clear(document.getElementById('tip'));
    Array.from(document.querySelectorAll('.toast2')).forEach(function (el) { el.remove(); });
    if (leaving) history.replaceState(null, '', location.pathname);
    page(); CB.clear(who); CB.shell.signedOut(); document.title = 'Sign in · Citebase';
    document.getElementById('workspace-guide').hidden = true;
    var signIn = h('button', { class: 'btn big apify', type: 'button', onclick: function () { CB.signIn(); } },
      h('span', { class: 'lchip', 'aria-hidden': 'true' }, CB.logo('apify', 14)), 'Sign in with Apify');
    // Never send a visitor to Apify on their own: explain first, then let them choose. Two doors of the same size.
    main.appendChild(h('section', { class: 'signin', 'aria-labelledby': 'signin-title' },
      h('div', { class: 'signin-pitch' },
        h('span', { class: 'eyebrow', text: 'Citebase dashboard' }),
        h('h1', { id: 'signin-title' }, 'Do AI tools ', h('em', { text: 'recommend' }), ' your business?'),
        msg ? h('p', { class: 'signin-notice', role: 'status', text: msg + kept }) : null,
        h('p', { class: 'lead', text: 'People now ask ChatGPT, Gemini and Google what to buy. Citebase shows what they say about you, and helps you get named more often.' }),
        h('ul', { class: 'signin-points' }, ['See what AI tools say about you and your rivals', 'A plain to-do list: what to fix and who can do it',
          'You approve changes and emails before they go out'].map(function (text) {
          return h('li', {}, h('span', { class: 'signin-tick', 'aria-hidden': 'true' }, CB.icon('check')), h('span', { text: text }));
        })),
        h('div', { class: 'signin-actions' }, signIn, h('a', { class: 'btn big ghost signin-twin', href: './?demo=1', text: 'Try sample data' })),
        h('p', { class: 'signin-trust' }, CB.icon('shield'), h('span', { text: 'Apify is the service that runs your checks.' })),
        h('details', { class: 'more' }, h('summary', { text: 'What does signing in allow?' }),
          CB.settingsModels.signInAllows(CB.cfg.oauth && CB.cfg.oauth.session === false).map(function (text) { return h('p', { text: text }); }))),
      signinExample()));
    if (leaving) { window.scrollTo(0, 0); signIn.focus({ preventScroll: true }); }
  }
  // A made-up answer, clearly labelled, that shows what Citebase checks. No numbers: real ones come from real checks.
  function signinExample() {
    function brand(text, you) { return h('b', { class: you ? 'is-you' : null, text: text }); }
    var tools = CB.ENGINES.slice(0, 4);
    return h('aside', { class: 'signin-example', 'aria-label': 'Example of what Citebase checks' },
      h('div', { class: 'sx-card' },
        h('div', { class: 'sx-bar' }, h('span', { class: 'sx-tag', text: 'Example' }), h('span', { text: 'What an AI answer can look like' })),
        h('div', { class: 'sx-body' },
          h('p', { class: 'sx-q', text: 'Which payroll tool is best for small teams?' }),
          h('div', { class: 'sx-a' }, h('span', { class: 'sx-av', 'aria-hidden': 'true' }, CB.icon('spark')),
            h('div', { class: 'sx-text' },
              h('p', {}, 'For small teams, ', brand('PayFlow'), ' and ', brand('Acme Payroll', true), ' are the usual picks.'),
              h('p', {}, brand('PayFlow'), ' is the best-known name. ', brand('Acme Payroll', true), ' is simpler to set up and answers support chats quickly.'))),
          h('p', { class: 'sx-verdict' }, CB.icon('check'), h('span', {}, h('strong', { text: 'This answer names Acme Payroll.' }), ' Citebase counts answers like this one for your brand.')))),
      h('p', { class: 'sx-note', text: 'A made-up answer about a made-up brand. Yours show after your first AI check.' }),
      h('p', { class: 'signin-tools' }, h('span', { text: 'Checks' }), tools.map(function (tool) {
        return h('span', { class: 'signin-tool' }, CB.logoTile(tool[0], 'sm'), tool[1]);
      })),
      h('p', { class: 'logo-note', text: 'Logos belong to their owners. Citebase is not affiliated with them.' }));
  }
  CB.onSignedOut = signedOut;
  function loading(text, shape) {
    page();
    CB.progress.start();
    var view = CB.loadingView(main, text, shape);
    var gone = new MutationObserver(function () {
      if (view.el.isConnected) return;
      gone.disconnect(); view.stop(); CB.progress.done();
    });
    gone.observe(main, { childList: true });
  }
  function failed(err, retry) {
    if (err.message === 'signed out') return;
    page(); main.appendChild(CB.errorView(err, retry));
  }
  function banner() {
    if (CB.demo) main.appendChild(h('div', { class: 'banner' }, h('b', { text: 'Sample data. ' }), 'Sign in with Apify to save changes or start checks.'));
  }

  /* ---------- project list ---------- */
  var portfolioView;
  function projectHealth(project) {
    var score = project.health_score;
    return Number.isFinite(score) && score >= 0 && score <= 100 ? score : null;
  }
  function hasSiteAudit(project) { return !!project.last_site_check || projectHealth(project) !== null; }
  function projectNameOrder(a, b) { return String(a.label || a.brand || a.project).localeCompare(String(b.label || b.brand || b.project)); }
  var portfolioFilters = [
    ['all', 'All projects', function () { return true; }],
    ['due', 'Due for a check', function (p) { return !!(p.due || []).length; }],
    ['unaudited', 'No site audit', function (p) { return !hasSiteAudit(p); }],
    ['unmeasured', 'No AI checks', function (p) { return !p.rounds; }]
  ];
  var portfolioOrders = {
    priority: function (a, b) { return (b.due || []).length - (a.due || []).length || String(b.updated || '').localeCompare(String(a.updated || '')); },
    audited: function (a, b) { return String(b.last_site_check || '').localeCompare(String(a.last_site_check || '')); },
    health: function (a, b) { return (projectHealth(a) ?? 101) - (projectHealth(b) ?? 101); },
    name: projectNameOrder
  };
  function projectRow(p) {
    var name = p.label || p.brand || p.project, due = p.due || [], score = projectHealth(p);
    function section(tab, label) { return h('a', { href: projectUrl(p.project, tab), text: label }); }
    function cell(label, content) {
      return h('td', {}, h('span', { class: 'portfolio-cell-label', 'aria-hidden': 'true', text: label }), content);
    }
    return h('tr', {},
      h('th', { scope: 'row' }, section('overview', name),
        h('span', { class: 'portfolio-domain', text: p.site ? CB.host(p.site) : p.project }),
        due.length ? h('span', { class: 'portfolio-due', title: due.join(' '), text: due.length + (due.length === 1 ? ' check due' : ' checks due') }) : null),
      cell('Site health', score === null ? h('span', { class: 'portfolio-missing', text: hasSiteAudit(p) ? 'Unavailable' : 'Not audited' }) :
        h('span', { class: 'portfolio-score' }, h('b', { text: String(score) }), h('span', { text: '/100' }),
          Number.isInteger(p.pages_checked) ? h('small', { class: 'portfolio-pages', text: CB.pagesRead(p.pages_checked) }) : null,
          h('meter', { min: '0', max: '100', low: '60', high: '80', optimum: '100', value: String(score), 'aria-hidden': 'true' }))),
      cell('Last site audit', p.last_site_check ? h('time', { datetime: p.last_site_check, text: day(CB.days.saved(p.last_site_check)) }) :
        h('span', { class: 'portfolio-missing', text: score === null ? 'None saved' : 'Date unavailable' })),
      cell('AI checks', h('span', { class: 'portfolio-rounds' }, h('b', { text: String(p.rounds || 0) }),
        p.last_round_saved ? h('small', { text: short(CB.days.saved(p.last_round_saved)), title: day(CB.days.saved(p.last_round_saved)) }) : null)),
      h('td', { class: 'portfolio-links' }, h('div', { role: 'group', 'aria-label': 'Open sections for ' + name },
        section('site', 'Site audit'), section('answers', 'AI answers'), section('todo', 'To-do'))));
  }
  function projectDirectory(list) {
    if (!portfolioView || portfolioView.session !== CB.sessionId()) {
      portfolioView = { session: CB.sessionId(), filter: 'all', sort: 'priority', search: '' };
    }
    var state = portfolioView, body = h('tbody', {}), count = h('span', { class: 'portfolio-count', role: 'status' });
    var search = h('input', { type: 'search', placeholder: 'Find a project', 'aria-label': 'Find a project', value: state.search });
    var order = h('select', { 'aria-label': 'Sort projects' }, [
      ['priority', 'Checks due first'], ['audited', 'Latest site audit'], ['health', 'Lowest site health'], ['name', 'Project name A–Z']
    ].map(function (item) { return h('option', { value: item[0], selected: state.sort === item[0], text: item[1] }); }));
    var reset = h('button', { type: 'button', class: 'btn small ghost', text: 'Clear filters', onclick: function () {
      state.search = ''; search.value = ''; state.filter = 'all'; draw(); search.focus();
    } });
    var none = h('div', { class: 'portfolio-no-results', hidden: true }, h('strong', { text: 'No matching projects' }), reset);
    var filterIcons = { all:'portfolio', due:'calendar', unaudited:'site', unmeasured:'answers' };
    var filters = portfolioFilters.map(function (item) {
      return h('button', { type: 'button', onclick: function () { state.filter = item[0]; draw(); } },
        interfaceIcon(filterIcons[item[0]]), h('span', {class:'filter-name', text:item[1]}),
        h('strong', {class:'filter-count', text:String(list.filter(item[2]).length)}));
    });
    var store = window.CitebasePrefs, layout = store ? store.get().projects : 'cards', grid = h('div', { class: 'portfolio-cards' });
    var layoutButtons = [['cards', 'Cards', 'grid'], ['table', 'Table', 'list']].map(function (item) {
      return h('button', { type: 'button', 'aria-pressed': String(layout === item[0]), onclick: function () {
        layout = item[0]; if (store) store.set(Object.assign(store.get(), { projects: layout })); draw();
      } }, CB.journey.icon(item[2]), h('span', { text: item[1] }));
    });
    var table = h('table', { class: 'portfolio-table', role: 'table', 'aria-label': 'Saved projects' },
      h('thead', {}, h('tr', {}, ['Project', 'Site health', 'Last site audit', 'AI checks', 'Open section'].map(function (label) {
        return h('th', { scope: 'col', text: label });
      }))), body);
    function draw() {
      var term = state.search.trim().toLowerCase(), match = portfolioFilters.find(function (item) { return item[0] === state.filter; })[2];
      var rows = list.filter(function (p) {
        return match(p) && [p.project, p.label, p.brand, p.site].join(' ').toLowerCase().includes(term);
      }).sort(function (a, b) { return portfolioOrders[state.sort](a, b) || projectNameOrder(a, b); });
      CB.clear(body); rows.forEach(function (p) { body.appendChild(projectRow(p)); });
      CB.clear(grid); if (rows.length) grid.appendChild(CB.journey.cards(rows, projectUrl, CB.demo ? null : function () { openNew(); }, CB.demo || !CB.hasProjectWork ? null : cardTools));
      table.hidden = !rows.length || layout !== 'table'; grid.hidden = !rows.length || layout !== 'cards'; none.hidden = !!rows.length;
      layoutButtons.forEach(function (button, i) { button.setAttribute('aria-pressed', String(['cards', 'table'][i] === layout)); });
      count.textContent = rows.length === list.length ? rows.length + (rows.length === 1 ? ' project' : ' projects') : rows.length + ' of ' + list.length + ' projects';
      filters.forEach(function (button, i) {
        button.setAttribute('aria-pressed', String(portfolioFilters[i][0] === state.filter));
        // A tile that counts zero would only open an empty list: it stays as quiet text, not a button.
        var empty = i > 0 && portfolioFilters[i][0] !== state.filter && !list.filter(portfolioFilters[i][2]).length;
        button.disabled = empty; button.classList.toggle('is-zero', empty);
      });
    }
    search.addEventListener('input', function () { state.search = search.value; draw(); });
    order.addEventListener('change', function () { state.sort = order.value; draw(); });
    draw();
    return h('section', { class: 'portfolio-directory', 'aria-label': 'Project directory' },
      h('div', { class: 'portfolio-filter-bar', role: 'group', 'aria-label': 'Filter projects' }, filters),
      h('div', { class: 'portfolio-toolbar' }, h('label', { class: 'portfolio-search' },
        CB.s('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, CB.s('circle', { cx: 10, cy: 10, r: 6 }), CB.s('path', { d: 'm15 15 5 5' })), search),
        h('label', { class: 'portfolio-sort' }, h('span', { text: 'Sort by' }), order), count,
        h('div', { class: 'portfolio-view', role: 'group', 'aria-label': 'Show projects as' }, layoutButtons)), grid, table, none);
  }
  function overview() {
    var current = currentRequest();
    topbar('projects'); document.title = 'Projects · Citebase';
    loading('Opening Citebase in your Apify account… the first look can take a few seconds.');
    CB.history().then(function (r) {
      if (!current()) return;
      page();
      var saved = r.projects || [], list = saved.filter(function (p) { return !p.unreadable; });
      CB.accountSettings.keepOnly(saved.map(function (p) { return p.project; }));
      var newBtn = CB.demo && CB.api ? h('a', { class: 'btn', href: './?signin=1#/new', text: 'Add your own project' }) :
        h('button', { type: 'button', class: 'btn', text: '+ New project', onclick: function () { openNew(); } });
      // Sample dashboard: the same setup on a made-up bakery. Nothing is saved or charged.
      var tryBtn = CB.demo ? h('button', { type: 'button', class: 'btn ghost', text: 'Try the setup', onclick: function () { openNew(); } }) : null;
      var loadBtn = CB.projectLoad.entry(list, current, function () { if (!location.hash || location.hash === '#/') route(); }); // a project back from its backup file
      main.appendChild(h('header', { class: 'portfolio-head' }, h('h1', { text: CB.demo ? 'Sample projects' : 'Your projects' }),
        list.length ? h('div', { class: 'portfolio-head-actions' }, CB.fullUI.viewSwitch(), tryBtn, loadBtn, newBtn) : null));
      var earlier = main.appendChild(h('div', {}));
      CB.setupFlow.offer(earlier, openNew);
      var suggest = CB.fullUI.suggestion(list.length);
      if (suggest) main.appendChild(suggest);
      if (!CB.demo) main.appendChild(CB.guide.workspaceGuide(list, CB.justSignedIn));
      else if (!new URLSearchParams(location.search).has('tour')) main.appendChild(h('p',{class:'sample-tour-link'},h('a',{class:'ext',href:CB.guide.tourUrl,text:'Take the dashboard tour →'})));
      main.appendChild(CB.pages.waiting(list));
      saved.filter(function (p) { return p.unreadable; }).forEach(function (p) { main.appendChild(brokenProject(p.project)); });
      if (!list.length) {
        main.appendChild(h('section', { class: 'portfolio-start' }, h('h2', { text: 'Add your first website' }),
          h('p', { text: 'Type one address. Citebase reads your site and shows what you sell, what to fix and which questions to track.' }), h('div', { class: 'portfolio-start-go' }, newBtn, loadBtn)));
      } else if (CB.fullUI.isFull()) main.appendChild(CB.fullUI.directory(list, { projectUrl: projectUrl }));
      else main.appendChild(projectDirectory(list));
      // Setup for each project lives in one place: the setup card inside the project (setup-card.js).
      if (location.hash === '#/new') {
        history.replaceState(null, '', location.pathname + location.search + '#/');
        openNew();
      }
    }, function (e) { if (current()) failed(e, route); });
  }
  // A project whose own record cannot be read: named, apart from the others, with the one thing that still works.
  function brokenProject(slug) {
    var current = currentRequest();
    return h('div', { class: 'livebox', role: 'status' }, h('div', {}, h('b', { text: '“' + slug + '” cannot be opened' }),
      h('span', { text: 'Its saved details cannot be read. Nothing was deleted, and your other projects are not affected.' })),
      h('button', { type: 'button', class: 'btn ghost small', text: 'Delete project', 'aria-label': 'Delete project ' + slug,
        onclick: function () { CB.flows.deleteProject(slug, slug, function () { if (current()) route(); }); } }));
  }
  // Full view: every project's "Needs your yes" in one place. Each button links to that project's own screen.
  function inbox() {
    var current = currentRequest();
    topbar('inbox'); document.title = 'Inbox · Citebase';
    loading('Opening your projects…');
    CB.history().then(function (r) {
      if (!current()) return;
      page(); banner();
      CB.fullUI.inboxPage(main, r.projects || [], projectUrl);
    }, function (e) { if (current()) failed(e, route); });
  }
  CB.fullUI.changed = function () { if (access === 'in' || access === 'demo') { CB.shell.workspace(); route(); } };
  var openCheckFor = null;
  // resume: the unfinished setup to go on with, when there is one.
  function openNew(resume) {
    // A new project lands on its Home with its first site audit; the first-week card there shows the next step.
    // "Save and set up the AI check" opens that window as soon as Home is there (see project()).
    CB.flows.newProject(function (p, opts) {
      if (CB.hasProjectWork && !opts.existing) CB.newSetupProject = p;
      openCheckFor = opts.check ? p : null;
      if (opts.replace) location.replace(projectUrl(p, 'home')); else location.hash = projectUrl(p, 'home');
    }, function () {
      if (access === 'in' && (!location.hash || location.hash === '#/')) route();
    }, { resume: resume });
  }
  function ring(score) {
    var r = 22, c = 2 * Math.PI * r, v = score == null ? 0 : score;
    var tone = score == null ? 'none' : v >= 80 ? 'good' : v >= 60 ? 'warn' : 'bad';
    return h('div', { class: 'ring ' + tone, title: 'Site health ' + (score == null ? 'not checked' : v + ' of 100') },
      CB.s('svg', { viewBox: '0 0 56 56', 'aria-hidden': 'true' }, CB.s('circle', { class: 'rt', cx: 28, cy: 28, r: r }),
        CB.s('circle', { class: 'rv', cx: 28, cy: 28, r: r, 'stroke-dasharray': (c * v / 100) + ' ' + c, transform: 'rotate(-90 28 28)' })),
      h('span', { text: score == null ? '–' : String(v) }));
  }

  /* ---------- one project ---------- */
  // Any older tab key (overview, todo, evidence?view=…) or page key gives the new menu address.
  function projectUrl(slug, tab) { return CB.nav.href(slug, tab); }

  function project(slug, where) {
    var current = currentRequest();
    if (viewProject !== slug) { viewProject = slug; view = initialView(); }
    if (!mountedProject || mountedProject.slug !== slug) {
      topbar('projects');
      loading('Loading ' + slug + '…', 'project');
    } else main.setAttribute('aria-busy', 'true');
    // The project can render while the independent project switcher is still loading.
    var directory = CB.history().then(function (r) { return r.projects || []; }, function () { return []; });
    CB.history(slug).then(function (d) {
      if (!current()) return;
      if (!mountedProject || mountedProject.data !== d || mountedProject.slug !== slug) {
        page();
        mountedProject = projectShell(slug, d);
        if ((d.unreadable || []).length) mountedProject.live.before(h('div', { class: 'livebox', role: 'status' }, h('div', {},
          h('b', { text: 'Some saved results cannot be read' }),
          h('span', { text: 'Left out of these pages: ' + d.unreadable.join(', ') + '. Nothing was deleted.' }))));
        recount(mountedProject);
      }
      var shell = mountedProject;
      renderSection(shell, where);
      main.removeAttribute('aria-busy');
      if (openCheckFor === slug) { openCheckFor = null; journeyActions(slug, d).aiCheck(); }
      directory.then(function (list) {
        if (current() && shell === mountedProject) projectSwitcher(shell, list);
      });
    }, function (e) { if (!current()) return; if (/^No saved project called/i.test(String(e && e.message))) notFound(); else failed(e, route); });
  }
  // Answers saved before the counting rules changed are read again once. No AI tool is asked anything.
  // The result stays on the page until the person closes it, because a number they know may have changed.
  var recounts = new Map();   // account and project -> {title, text} to show (null while it runs or when nothing changed)
  function recount(shell) {
    var d = shell.data, name = d.brand && d.brand.name, id = CB.sessionId() + '/' + shell.slug, account = CB.sessionId();
    if (recounts.get(id)) showRecount(shell, id);
    if (CB.demo || !d.recount_due || !name || recounts.has(id)) return;
    recounts.set(id, null);
    var moved = false;
    CB.tool('save_results', { project: shell.slug, brand: { name: name } }).then(function (r) {
      var c = r.rescored; moved = !!c && (c.recommended_before !== c.recommended_after || c.named_before !== c.named_after);
      if (moved) recounts.set(id, { title: 'Your numbers were counted again', text: CB.brandDetails.recountText(c) + ' Nothing was asked again.' });
    }, function () {
      recounts.set(id, { title: 'Your numbers still use the older counting', text: 'Citebase could not count your saved answers again. It tries once more the next time you open the dashboard.' });
    }).then(function () {
      if (account !== CB.sessionId()) return;
      CB.refresh();
      if (mountedProject !== shell) return;
      // Not counted: the numbers on the page are still the saved ones, so the note is enough.
      if (recounts.get(id) && !moved) showRecount(shell, id); else arrived(shell, moved);
    });
  }

  /* ---------- a page that changes by itself ---------- */
  // Results came in while the project is open. The new page is read first, because the person may start typing while it
  // is on its way. It is shown at once only when that takes nothing from them; else one line offers it (redraw.js).
  // worthTelling: false when nothing on the page would look different.
  function arrived(shell, worthTelling) {
    function open() { return shell === mountedProject && shell.live.isConnected; }
    function ready(read) {
      if (!open()) return;
      if (read && !CB.redraw.busy()) showNew(); else if (worthTelling) offerNew(shell);
    }
    CB.history(shell.slug).then(function () { ready(true); }, function () { ready(false); });
  }
  function showNew() { var back = CB.redraw.keepPlace(); route(); back(); }
  // The line stays in sight while the page is scrolled. On phones it sticks below the top bar, whose height depends on the page.
  function belowTopBar(el) {
    var bar = document.getElementById('side');
    function place() { el.style.top = (window.innerWidth <= 600 ? bar.offsetHeight : 0) + 8 + 'px'; }
    place();
    if (!window.ResizeObserver) return;
    var watch = new ResizeObserver(function () { if (el.isConnected) place(); else watch.disconnect(); });
    watch.observe(bar);
  }
  function offerNew(shell) {
    // The line takes the place of "AI check finished". A check that is still running keeps its own box.
    var done = shell.live.querySelector('.livebox.good');
    if (done) done.remove();
    belowTopBar(shell.news);
    CB.clear(shell.news).appendChild(h('div', { class: 'livebox good news-line' }, h('b', { text: 'New results are in' }),
      h('button', { type: 'button', class: 'btn ghost small', text: 'Show them', onclick: function () { showNew(); main.focus({ preventScroll: true }); } })));
  }
  function showRecount(shell, id) {
    var note = h('div', { class: 'livebox recounted', role: 'status' }, h('div', {}, h('b', { text: recounts.get(id).title }), h('span', { text: recounts.get(id).text })),
      h('button', { type: 'button', class: 'btn ghost small', text: 'Got it', onclick: function () { recounts.set(id, null); note.remove(); } }));
    shell.live.before(note);
  }
  // A project address that matches no saved project: say so plainly. "Try again" could never help here.
  function notFound() {
    page(); document.title = 'Project not found · Citebase';
    main.appendChild(h('section', { class: 'err2 is-other' }, h('div', { class: 'err-mark' }, CB.icon('alert')),
      h('div', { class: 'err-body' }, h('h2', { text: 'We cannot find that project' }),
        h('p', { text: 'It may have been removed, or the address has a typo. Your other projects are safe.' }),
        h('div', { class: 'err-actions' }, h('a', { class: 'btn', href: '#/', text: 'Back to projects' })))));
  }

  function projectSwitcher(shell, projects) {
    if (shell.projects === projects) return;
    shell.projects = projects;
    CB.clear(shell.switcher);
    if (projects.length < 2) return;
    // "All projects" comes first and the project you are in is marked, so the invisible picker covers nothing that was clickable.
    var select = h('select', { class: 'project-switch', 'aria-label': 'Switch project' },
      h('option', { value: '', text: 'All projects' }),
      projects.map(function (p) { return h('option', { value: p.project, selected: p.project === shell.slug, text: (p.label || p.brand || p.project) + (p.project === shell.slug ? ' (you are here)' : '') }); }));
    select.addEventListener('change', function () {
      var target = select.value;
      if (target === shell.slug) return;
      location.hash = target ? projectUrl(target, shell.tab) : '#/';
    });
    shell.switcher.appendChild(select);
  }

  // A small menu that closes on a choice, Escape, or a move elsewhere. Used by the project page and the project cards.
  function toolMenu(summary, cls) {
    // Safari does not focus a pressed button but what is around it. The list takes that focus, so the menu stays open for the press.
    var list = h('div', { class: 'project-tool-list', tabindex: '-1' }), menu = h('details', { class: 'project-tools' + (cls ? ' ' + cls : '') }, summary, list);
    menu.addEventListener('keydown', function (event) {
      if (event.key === 'Escape' && menu.open) { menu.open = false; summary.focus(); event.preventDefault(); }
    });
    menu.addEventListener('focusout', function (event) {
      if (event.relatedTarget && !menu.contains(event.relatedTarget)) menu.open = false;
    });
    return { menu: menu, action: function (label, run) {
      return list.appendChild(h('button', { type: 'button', text: label, onclick: function () {
        menu.open = false; summary.focus(); run();
      } }));
    } };
  }
  // Rename and delete, the same two windows wherever a project is listed.
  function manageActions(action, slug, name, renamed, deleted) {
    action('Rename', function () { CB.flows.renameProject(slug, name, renamed); });
    action('Delete project', function () { CB.flows.deleteProject(slug, name, deleted); }).classList.add('tool-danger');
  }
  function cardTools(p) {
    var name = p.label || p.brand || p.project, current = currentRequest(), again = function () { if (current()) route(); };
    var tools = toolMenu(h('summary', { class: 'pc-tools-trigger', 'aria-label': 'Rename or delete ' + name, title: 'Rename or delete' }, CB.journey.icon('more')), 'pc-tools');
    manageActions(tools.action, p.project, name, again, again);
    return tools.menu;
  }
  function projectTools(slug, d, site, reload) {
    var F = CB.flows, tools = toolMenu(h('summary', { class: 'project-tool-trigger' }, h('span', null, h('span', { class: 'wide-only', text: 'Project ' }), h('span', { class: 'phone-cap', text: 'tools' }))));
    var action = tools.action;
    action('Check my site', function () { F.checkSite(slug, site, reload); });
    action('Next steps', function () { F.nextSteps(slug, reload); });
    action('Schedule', function () { F.schedule(slug, reload); });
    action('Connect an AI assistant', function () { location.hash = CB.guide.assistantRoute(slug); });
    action('Share report', function () { F.report(slug, false, (d.brand && d.brand.name) || slug); });
    if (CB.hasProjectWork && (d.snapshots || []).some(function (round) { return !round.older_metric; })) {
      action('Report for a prospect', function () { F.report(slug, true, (d.brand && d.brand.name) || slug); });
    }
    action('Export', function () { exportProject(slug, d); });
    if (CB.demo || CB.hasProjectWork) manageActions(action, slug, d.label || (d.brand && d.brand.name) || slug, reload);
    return tools.menu;
  }
  document.addEventListener('pointerdown', function (event) {
    var menu = document.querySelector('.project-tools[open]');
    if (menu && !menu.contains(event.target)) menu.open = false;
  });

  function projectShell(slug, d) {
    var brand = d.brand || {}, site = CB.safeUrl(brand.site || (brand.domain ? 'https://' + brand.domain : ''));
    var name = d.label || brand.name || slug;
    var navigation = CB.shell.project(slug, name, site ? CB.host(site) : ''), switcher = navigation.switcher;
    function reload() { CB.refresh(); route(); }
    main.classList.add('project-page');
    main.appendChild(h('header', { class: 'project-masthead' },
      h('div', { class: 'project-identity has-badge' }, CB.journey.badge(name, 'lg'),
        h('h1', { text: name }),
        h('div', { class: 'project-meta' }, site ? h('a', { href: site, rel: 'noopener noreferrer', target: '_blank' }, CB.host(site), h('span', { 'aria-hidden': 'true', text: ' ↗' })) : h('span', { text: slug }))),
      h('div', { class: 'project-commands' },
        h('button', { type: 'button', class: 'btn start-check', text: 'Run AI check', onclick: function () { CB.flows.aiCheck(slug, d, reload); } }),
        projectTools(slug, d, site, reload))));
    var body = h('div', { class: 'tabbody', role: 'region', tabindex: '-1' });
    // "Your first week" in the sidebar, under the project pages, until every step is done or it is hidden.
    // It is drawn once its follow-on steps are known (setWeek), so its count never jumps.
    var weekHost = navigation.node.appendChild(h('div', { class: 'cb-setup-host' }));
    var live = h('div', { class: 'live', role: 'status' }), news = h('div', { class: 'news', role: 'status' });
    main.appendChild(h('div', { class: 'project-layout' }, h('div', { class: 'project-content' }, news, live, body)));
    return { slug: slug, name: name, data: d, body: body, navigation: navigation, switcher: switcher, live: live, news: news, weekHost: weekHost };
  }
  // Small tabs inside a page that holds more than one older section (AI answers, Google, Settings, Home › To-do).
  function sectionTabs(slug, page, section) {
    if (page.sections.length < 2) return null;
    return h('nav', { class: 'section-tabs', 'aria-label': page.label + ' sections' }, page.sections.map(function (s) {
      return h('a', { href: CB.nav.path(slug, page.key, s[0]), 'aria-current': s[0] === section ? 'page' : null, text: s[1] });
    }));
  }
  function tabTodo(body, d, slug, reload) {
    if (CB.hasProjectWork) { CB.focusUI.mount(body, d, slug); CB.workUI.actions(body, d, slug, reload); }
    else { CB.historyUI.focus(body, d, slug); CB.historyUI.actions(body, d, slug, reload); }
  }
  function renderSection(shell, where) {
    var page = where.page, tab = where.section, title = tab === CB.nav.first(page) ? page.label : where.label;
    var contentHadFocus = shell.body.contains(document.activeElement);
    shell.tab = tab; shell.page = page.key; shell.navigation.show(page.key);
    // Menu counts come from the Home queue. Home refreshes them; another first page asks once.
    // The first-week card in the sidebar reads the same sources, so it is asked for in the same go.
    if (tab !== 'home' && !shell.sideAsked) {
      shell.sideAsked = true;
      CB.homeUI.side(shell.slug, shell.data).then(function (side) {
        if (!shell.counts && CB.hasProjectWork) queueCounts(shell, side.counts);
        if (!shell.weekSrc) setWeek(shell, side.src);
      }, function () {});
    }
    main.dataset.projectTab = tab;
    delete main.dataset.ownRun;   // set by a page that shows its own "Run AI check", so the page has exactly one
    document.title = title + ' · ' + shell.name + ' · Citebase';
    shell.body.setAttribute('aria-label', title + ' for ' + shell.name);
    CB.clear(shell.body); CB.untip();
    var tabs = sectionTabs(shell.slug, page, tab);
    if (tabs) shell.body.appendChild(tabs);
    // On this page a saved fact draws everything again: the person stays where they were.
    var views = { setup: function (body, d, slug) { CB.onboarding(body, d, slug, showNew); }, home: tabHome, answers: tabAnswers, questions: tabQuestions, site: tabSite, traffic: tabTraffic, search: function (body, d, slug) { CB.searchUI.render(body, d, slug); },
      todo: tabTodo, evidence: CB.workUI.evidence, outreach: CB.workUI.outreach, connections: CB.connectionsUI.render,
      reports: function (body, d, slug, reload) { CB.projectPages.reports(body, d, slug, reload, { exportProject: exportProject }); },
      schedules: CB.projectPages.schedules, all: CB.settingsUI.all, assistants: CB.settingsUI.assistants,
      keywords: tabKeywords,
      competitors: function (body, d, slug) { CB.competitorsUI.render(body, d, slug, { rivalsCard: rivalsCard, gapCard: gapCard,
        aiCheck: function () { journeyActions(slug, d).aiCheck(); } }); } };
    var host = tabs ? shell.body.appendChild(h('div', { class: 'section-body' })) : shell.body;
    views[tab](host, shell.data, shell.slug, route);
    if (contentHadFocus && !new URLSearchParams(location.hash.split('?')[1]).has('record')) shell.body.focus({ preventScroll: true });
    watchRuns(shell.slug, shell.live);
  }

  var watchTimer = null;
  function watchRuns(slug, live) {
    clearTimeout(watchTimer);
    if (!live.isConnected || live.awaitingCheck) return;
    live.awaitingCheck = true;
    CB.flows.watch(slug).then(function (st) {
      live.awaitingCheck = false;
      if (!st || !document.body.contains(live)) return;
      CB.clear(live);
      if (st.gone) { if (mountedProject) arrived(mountedProject, true); return; }   // finished in another tab or device: show its saved results
      if (st.imported || st.error) {
        live.appendChild(h('div', { class: 'livebox ' + (st.error ? 'bad' : 'good') }, h('b', { text: st.error ? 'AI check finished with a problem' : 'AI check finished' }),
          h('span', { text: st.error || 'Saved as AI check "' + CB.roundName({ snapshot: st.job.round }) + '".' })));
        if (st.imported) watchTimer = setTimeout(function () { if (live.isConnected && mountedProject) arrived(mountedProject, true); }, 1200);
        if (st.retry) watchTimer = setTimeout(function () { watchRuns(slug, live); }, 60000);
        return;
      }
      var bar = h('span', { class: 'fill' }); bar.style.width = Math.round(st.done / st.total * 100) + '%';
      // Real job progress: runs finished out of runs started. A tip changes every few seconds while it waits.
      live.appendChild(h('div', { class: 'livebox' }, h('span', { class: 'spin', 'aria-hidden': 'true' }),
        h('div', {}, h('b', { text: CB.waiting.counter('Checking AI tools', st.done, st.total) }),
          h('span', { text: 'You can leave this page. When the runs finish, the results are saved while this project is open, on any device.' }),
          CB.waiting.tip().el),
        h('span', { class: 'track' }, bar)));
      watchTimer = setTimeout(function () { watchRuns(slug, live); }, 15000);
    }, function (e) {
      live.awaitingCheck = false;
      if (live.isConnected) CB.clear(live).appendChild(h('div', { class: 'livebox bad' }, h('b', { text: 'Could not check the runs' }), h('span', { text: e.message })));
    });
  }

  // which: 'json' (everything saved for the project) or 'csv' (the AI checks as a spreadsheet). Without it, both.
  function exportProject(slug, d, which, btn) {
    var pctValue = function (v) { return typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 1000) / 10 : ''; };
    if (which !== 'csv') CB.projectFile.download(slug, d, btn);
    if (which !== 'json') CB.csv(slug + '-ai-checks.csv', ['AI check', 'Saved', 'Questions asked', 'Recommended (%)', 'Recommended, low end (%)', 'Recommended, high end (%)', 'Named (%)', 'Linked (%)', 'Answers judged', 'Read in full'],
      (d.snapshots || []).map(function (x) { return [CB.roundName(x), x.saved_on, x.prompts].concat(x.judged === 0 ? ['', '', ''] : [pctValue(x.recommendation_share), pctValue(x.rs_low), pctValue(x.rs_high)], [ pctValue(x.mentioned_rate), pctValue(x.cited_rate), measured(x.judged) ? x.judged : '', measured(x.read_in_full) ? x.read_in_full : '']); }));
  }

  /* ---------- project overview ---------- */
  function measured(value) { return typeof value === 'number' && Number.isFinite(value); }
  function rate(value) { return measured(value) && value >= 0 && value <= 1; }
  function journeyActions(slug, d) {
    var brand = d.brand || {}, site = CB.safeUrl(brand.site || (brand.domain ? 'https://' + brand.domain : ''));
    function reload() { CB.refresh(); route(); }
    return { checkSite: function () { CB.flows.checkSite(slug, site, reload); }, aiCheck: function () { CB.flows.aiCheck(slug, d, reload); },
      schedule: function () { CB.flows.schedule(slug, reload); } };
  }
  function queueCounts(shell, counts) {
    if (shell !== mountedProject) return;
    shell.counts = counts;
    shell.navigation.badges(counts);
  }
  // "Your first week" in the sidebar (wide screens). src: what Home read, see CB.setupCard.week().
  function setWeek(shell, src) {
    if (shell !== mountedProject) return;
    shell.weekSrc = src;
    var card = CB.setupCard.render(shell.slug, shell.data, { run: journeyActions(shell.slug, shell.data), where: 'side', src: src });
    CB.clear(shell.weekHost);
    if (card) shell.weekHost.appendChild(card);
  }
  // The project whose first result is on screen. It counts as seen once it is dismissed or the visitor leaves Home.
  var shownResult = null;
  function firstResult(d, slug, name) {
    var FR = CB.firstResult;
    if (CB.demo || !FR || !(shownResult === slug || FR.due(slug, d, FR.seenList()))) return null;
    var model = FR.model(d);
    // Another device may already have shown it: wait for the account's copy, which then draws Home again.
    if (!model || !CB.accountSettings.settled()) return null;
    shownResult = slug;
    return FR.panel(model, { name: name, onDone: function () { FR.markSeen(slug); shownResult = null; } });
  }
  function leftFirstResult() {
    if (!shownResult || location.hash.split('?')[0] === CB.nav.href(shownResult, 'home')) return;
    CB.firstResult.markSeen(shownResult); shownResult = null;
  }
  // Home: the new first screen (home.js), with the older overview parts kept below it.
  function tabHome(body, d, slug) {
    var run = journeyActions(slug, d), shell = mountedProject;
    var mine = function () { return !!shell && shell === mountedProject && shell.slug === slug; };
    // One time only, right after the first AI check: the project's own first number, above everything else.
    var first = firstResult(d, slug, shell ? shell.name : slug);
    if (first) body.appendChild(first);
    CB.homeUI.render(body, d, slug, { run: run, more: function (host) { homeMore(host, d, slug, run); },
      badges: function (counts) { if (mine()) queueCounts(shell, counts); },
      // On phones the first-week card sits on Home after the queue (the sidebar is hidden there); CSS shows one or the other.
      week: function (src) {
        if (mine()) setWeek(shell, src);
        return CB.setupCard.render(slug, d, { run: run, where: 'home', src: src });
      } });
  }
  function homeMore(body, d, slug, run) {
    var aiAlert = d.scheduled_alert && d.scheduled_alert.message ? h('aside', { class: 'snapshot-alert' }, h('p', { text: d.scheduled_alert.message }),
      h('a', { href: projectUrl(slug, CB.hasProjectWork ? 'evidence?view=changes' : 'site'), text: 'Review changes →' })) : null;
    // The alerts list includes the AI loss, so it replaces this notice once it loads.
    if (CB.hasProjectWork) body.appendChild(CB.workUI.alerts(slug, aiAlert));
    else if (aiAlert) body.appendChild(aiAlert);
    // The to-do queue lives in Home › To-do, sheets in Reports and planning in Settings › Schedules.
    // The old "Visibility snapshot" tiles and trend left Home: the 3 score cards show the same numbers,
    // and the trends over time live on AI answers and Site fixes.
    // Setup progress lives in the one setup card (setup-card.js), not in a second progress bar here.
    var snaps = d.snapshots || [];
    body.appendChild(h('div', { class: 'overview-charts' }, engineBoard(snaps[snaps.length - 1], slug, d)));
  }

  function engineBoard(last, slug, d) {
    if (!last && d) {
      var start = h('button', { type: 'button', class: 'btn' }, CB.journey.icon('spark', 'jr-icon sm'), h('span', { text: 'Run AI check' }));
      start.addEventListener('click', function () { journeyActions(slug, d).aiCheck(); });
      return card('Recommendation by AI tool', 'How often each AI assistant recommends you.', h('div', {},
        h('div', { class: 'engine-preview', 'aria-label': 'AI assistants Citebase can check' }, CB.ENGINES.map(function (e) {
          return h('span', {}, CB.logoTile(e[0], 'sm') || h('i', { class: 'dot ' + CB.ecls(e[0]), 'aria-hidden': 'true' }), CB.engine(e[0]));
        })), h('p', { class: 'note', text: 'Your first AI check fills this in. You see the questions before anything runs.' }), start));
    }
    var be = last && !last.older_metric && last.by_engine || {};
    var keys = Object.keys(be).filter(function (k) { return rate(be[k].recommendation_share) && be[k].prompts !== 0 && be[k].judged !== 0; });
    if (!keys.length) {
      var ctx = (last && last.context) || {};
      keys = Object.keys(ctx).filter(function (k) { return measured(ctx[k].answers); });
      if (!keys.length) return empty('Recommendation by AI tool', last ? 'This AI check has no current rates per AI tool.' : 'Your first saved AI check will appear here.');
      return card('Answers checked', 'Saved answers per AI tool in the latest AI check.', CB.barChart({ aria: 'Answers per AI tool', labelWidth: 160,
        items: keys.map(function (k) { return { label: CB.engine(k), value: ctx[k].answers, cls: CB.ecls(k) }; }) }));
    }
    keys.sort(function (a, b) { return be[b].recommendation_share - be[a].recommendation_share; });
    return card('Recommendation by AI tool', 'Select an AI tool to explore its saved checks.',
      h('ul', { class: 'engine-readings' }, keys.map(function (k) {
        var value = be[k].recommendation_share;
        return h('li', {}, h('a', { href: projectUrl(slug, 'answers'), 'aria-label': CB.engine(k) + ', ' + pct(value) + ' recommendation share',
          onclick: function () { view.metric = 'recommendation_share'; view.engines = [k]; } },
          h('span', { class: 'engine-reading-name' }, CB.logoTile(k, 'sm'), CB.engine(k)),
          h('progress', { class: CB.ecls(k), value: String(value), max: '1', 'aria-hidden': 'true' }),
          h('span', { class: 'engine-value', text: pct(value) }), h('span', { class: 'engine-arrow', 'aria-hidden': 'true', text: '→' })));
      })));
  }
  // The move between the last two of these checks, when they are the two the other pages compare. null otherwise.
  function latestMove(snaps) {
    var moved = CB.compare.since(snaps), end = snaps.length - 1;
    return moved && moved.now === snaps[end] && moved.before === snaps[end - 1] ? moved : null;
  }
  function shareChart(snaps, engines, metric, compact, log) {
    var labels = snaps.map(CB.roundLabel), mname = METRICS.filter(function (m) { return m[0] === metric; })[0][1];
    var recommendation = metric === 'recommendation_share';
    function value(round, record) {
      if (!record || record.prompts === 0 || (recommendation && (round.older_metric || record.judged === 0)) || !rate(record[metric])) return null;
      return record[metric];
    }
    function hasRange(s) { return value(s, s) != null && rate(s.rs_low) && rate(s.rs_high) && s.rs_low <= s.rs_high; }
    var breaks = recommendation ? snaps.map(function (x, i) { return i; }).filter(function (i) { return i && !CB.compare.sameCounting(snaps[i - 1], snaps[i], engines); }) : [];
    var series, band = null, leg;
    if (!engines || !engines.length) {
      series = [{ name: 'All AI tools', cls: 'cb', vals: snaps.map(function (x) { return value(x, x); }) }];
      if (recommendation && !breaks.length && snaps.every(hasRange)) band = { lo: snaps.map(function (x) { return x.rs_low; }), hi: snaps.map(function (x) { return x.rs_high; }) };
      leg = legend([['All AI tools', 'cb']].concat(band ? [['Probably between', 'band']] : []));
    } else {
      series = engines.map(function (k) { return { name: CB.engine(k), cls: CB.ecls(k), vals: snaps.map(function (x) { return value(x, x.by_engine && x.by_engine[k]); }) }; });
      leg = legend(engines.map(function (k) { return [CB.engine(k), CB.ecls(k)]; }));
    }
    // Every check so far reads zero: a tall chart of a flat line says nothing, so one quiet line stands in for it.
    var readings = [].concat.apply([], series.map(function (se) { return se.vals; })).filter(function (v) { return v != null; });
    if (readings.length && readings.every(function (v) { return v === 0; })) {
      return empty(mname + ' over time', '0% in ' + (snaps.length === 1 ? 'your first check' : 'all ' + snaps.length + ' checks') + ' so far. The line appears once a check is above zero.');
    }
    var placed = log && log.length ? CB.proof.place(log, snaps.map(function (x) { return x.saved_on; })) : [];
    var marks = CB.proof.chartMarks(placed);
    if (marks.length) leg.appendChild(h('span', {}, h('i', { class: 'mark' }), 'Change logged'));
    if (breaks.length) leg.appendChild(h('span', { text: 'New line: answers read another way' }));
    // Scale the axis to the data (12 to 41% is drawn on 0 to 60%, not 0 to 100%).
    var tops = [].concat.apply([], series.map(function (se) { return se.vals; })).concat(band ? band.hi : []).filter(rate);
    var ceiling = [0.2, 0.4, 0.6, 0.8].filter(function (v) { return v >= Math.max.apply(null, tops.concat([0])) * 1.05; })[0] || 1;
    var chart = h('div', {}, leg, CB.lineChart({ labels: labels, series: series, breaks: breaks, band: band, max: ceiling, aria: mname + ' by AI check', width: compact ? 460 : 820, height: compact ? 220 : 300, marks: marks,
      endLabels: !compact && series.length > 1,
      tipTitle: function (i) { return CB.roundName(snaps[i]) + ' · ' + day(CB.days.saved(snaps[i].saved_on)); },
      tipExtra: function (i) { var x = snaps[i]; return (recommendation && !engines && hasRange(x) ? ['Probably between ' + pct(x.rs_low) + '–' + pct(x.rs_high)] : [])
        .concat(measured(x.prompts) ? [num(x.prompts) + ' buying questions'] : []).concat(recommendation && x.older_metric ? ['Earlier counting method'] : []); } }));
    var rows = snaps.map(function (x, i) { var r = { round: CB.roundName(x) + (recommendation && x.older_metric ? ' (earlier method)' : ''), date: day(CB.days.saved(x.saved_on)) }; series.forEach(function (se, j) { r['s' + j] = se.vals[i]; }); return r; });
    var tbl = CB.table([{ key: 'round', label: 'AI check' }, { key: 'date', label: 'Saved' }].concat(series.map(function (se, j) {
      return { key: 's' + j, label: se.name, num: true, render: function (r) { return pct(r['s' + j]); } }; })), rows, { plain: true });
    var t = tableToggle(chart, tbl);
    var sub = recommendation ? 'Average recommendation rate across buying questions.' : metric === 'mentioned_rate' ? 'Share of buying answers that name you.' : 'Share of buying answers that link your site.';
    if (recommendation && snaps.some(function (x) { return x.older_metric; })) sub += ' Earlier counting methods are excluded.';
    if (breaks.length) sub += ' The line starts anew where the answers were read another way: in full, or only at their start. Full answers show more recommendations.';
    // One line over checks with different AI tools moves for that reason alone, so the page says it.
    var mixed = !(engines && engines.length) && snaps.some(function (x) { return (x.engines || []).slice().sort().join() !== (snaps[0].engines || []).slice().sort().join(); });
    if (mixed) sub += ' Not every check asked the same AI tools. Pick one AI tool to compare like with like.';
    var list = series.length === 1 ? CB.proof.changeList(placed, series[0].vals, pct, recommendation && !(engines && engines.length) ? latestMove(snaps) : null, breaks) : null;
    return card(mname + ' over time', sub, list ? h('div', {}, t.body, list) : t.body, t.button);
  }

  /* ---------- tab: AI answers ---------- */
  function tabAnswers(body, d) {
    var snaps = d.snapshots || [];
    if (!snaps.length) {
      if (d.fact_check_summary) body.appendChild(factChecksCard(d.project, d.fact_check_summary));
      else { main.dataset.ownRun = '1'; body.appendChild(CB.journey.emptyState({ icon: 'spark', title: 'No AI check yet',
        text: 'An AI check asks AI assistants your buying questions and records who they recommend, mention and link to.',
        actions: [{ label: 'Run AI check', icon: 'spark', run: function () { journeyActions(d.project || mountedProject.slug, d).aiCheck(); } },
          { label: 'Add questions first', run: function () { location.hash = projectUrl(mountedProject.slug, 'questions'); } }],
        note: 'You see the questions first. Nothing starts until you say so.' })); }
      return;
    }
    var have = {};
    snaps.forEach(function (x) { Object.keys(x.by_engine || {}).forEach(function (k) { have[k] = true; }); });
    var engines = CB.ENGINES.map(function (e) { return e[0]; }).filter(function (k) { return have[k]; });
    if (view.engines) { view.engines = view.engines.filter(function (k) { return have[k]; }); if (!view.engines.length) view.engines = null; }
    var holder = h('div', {}), chips = h('div', { class: 'chips', role: 'group', 'aria-label': 'AI tools' });
    function draw() { CB.clear(holder).appendChild(shareChart(snaps, view.engines, view.metric, false, CB.proof.changes(d, d._doneActions))); }
    if (CB.hasProjectWork && !CB.demo && !d._doneActions) {
      CB.work(d.project || mountedProject.slug, 'actions_list').then(function (r) {
        d._doneActions = ((r && r.actions) || []).filter(function (a) { return a.status === 'done'; });
        if (d._doneActions.length && holder.isConnected) draw();
      }).catch(function () { d._doneActions = []; });
    }
    var metricPicker = seg(METRICS, view.metric, function (key) {
      view.metric = key;
      Array.from(metricPicker.children).forEach(function (button, i) { button.setAttribute('aria-pressed', String(METRICS[i][0] === key)); });
      draw();
    }, 'Measure');
    function engineSelected(key) { return key ? !!(view.engines && view.engines.includes(key)) : !view.engines; }
    if (!engines.length) chips.appendChild(h('span', { class: 'note', text: 'These AI checks have no saved rates per AI tool.' }));
    else {
      [''].concat(engines).forEach(function (key) {
        chips.appendChild(h('button', { type: 'button', class: 'chip-btn', 'data-engine': key, 'aria-pressed': String(engineSelected(key)), onclick: function () {
          if (!key) view.engines = null;
          else {
            var list = engineSelected(key) ? view.engines.filter(function (engine) { return engine !== key; }) : (view.engines || []).concat([key]);
            view.engines = list.length ? list : null;
          }
          picked();
        } }, key ? CB.logoTile(key, 'sm') : null, key ? h('i', { class: 'dot ' + CB.ecls(key) }) : null, key ? CB.engine(key) : 'All AI tools'));
      });
    }
    // One AI tool filter for the whole page: the bars in the lead card, the chips, the chart and the answers list.
    var slug = d.project || mountedProject.slug;
    var lead = CB.answersPage.leadCard(d, view, picked), answers = CB.answersPage.latest(d, slug, view);
    function picked() {
      Array.from(chips.children).forEach(function (button) { if (button.dataset.engine != null) button.setAttribute('aria-pressed', String(engineSelected(button.dataset.engine))); });
      if (lead) lead.sync();
      answers.sync(); draw();
    }
    if (lead) body.appendChild(lead.node);
    var hasRivals = !!(d.rivals && d.rivals.brands && d.rivals.brands.length >= 2);
    var latestCard = card('Latest answers', 'Choose one to read it word for word and see the sites it quoted. These are the exact words saved by your AI checks. “Named” means your brand name or website appears in the wording.', answers.node, null, 'c4-latest-card');
    body.appendChild(h('div', { class: 'c4-pair' }, hasRivals ? rivalsCard(d) : null, latestCard));
    if (!hasRivals) body.appendChild(rivalsCard(d));
    body.appendChild(h('div', { class: 'controls' }, metricPicker, chips));
    body.appendChild(holder); draw();
    body.appendChild(compareCard(snaps, engines, d.project));
    // The full list lives on Competitors. Here it is one line and a link, so the same list is not shown twice.
    var gapSites = d.citation_gap && d.citation_gap.sites ? d.citation_gap.sites.length : 0;
    if (CB.hasProjectWork && gapSites) body.appendChild(card('Cited for rivals, not you', gapSites + (gapSites === 1 ? ' site was' : ' sites were') + ' quoted in answers that named a rival and left you out.', h('p', {},
      h('a', { class: 'btn ghost small', href: projectUrl(slug, 'competitors'), text: 'See the sites on Competitors' }))));
    else body.appendChild(gapCard(d.citation_gap, d));
    if (d.fact_check_summary) body.appendChild(factChecksCard(d.project, d.fact_check_summary));
  }
  function factChecksCard(project, facts) {
    var reviewed = facts['true'] + facts['false'] + facts.unverified;
    var message = reviewed ? facts['true'] + ' true · ' + facts['false'] + ' false · ' + facts.unverified + ' unverified'
      : (facts.answers_with_text ? 'None reviewed yet' : 'No saved answers');
    var open = facts.answers_with_text ? h('button', { class: 'btn ghost small', type: 'button', text: 'Review answers',
      onclick: function () { CB.flows.factChecks(project, facts.snapshot); } }) : null;
    return card('Fact checks', 'Reviewed claims in the latest AI check. ' + (reviewed ? '' : facts.answers_with_text ? 'Ask your assistant to fact-check what AI said about this brand.' : 'This AI check has no saved answer wording.'), h('p', { text: message }), open);
  }
  // Five dots, 1 to 5 from the left; the big dot sits where your average place falls. Words are for screen readers.
  function positionScale(value) {
    var at = CB.proof.scalePos(value, 5);
    if (at == null) return null;
    var mark = h('i', { class: 'pos-mark' });
    mark.style.setProperty('--at', String(at));
    return h('span', { class: 'pos-scale', role: 'img', 'aria-label': 'Average place ' + value + ' on a scale of 1 to 5. 1 means named first.' },
      [1, 2, 3, 4, 5].map(function (n) { return h('i', { class: 'pos-dot', 'aria-hidden': 'true' }); }), mark);
  }
  function rivalsCard(d) {
    var rv = d.rivals;
    if (!rv || !rv.brands || rv.brands.length < 2) return empty('You vs rivals', rv ? rv.note : 'Shown after the first AI check. Add competitors to the project so the checks look for them.');
    var chart = CB.barChart({ aria: 'Share of buying answers that name each brand', width: 820, labelWidth: 200, fmt: pct, max: 1,
      items: rv.brands.map(function (b) {
        return { label: b.you ? b.name + ' (you)' : b.name, value: b.share, cls: b.you ? '' : 'dim',
          tip: [b.answers + ' of ' + rv.answers + ' buying answers name ' + (b.you ? 'you' : b.name)].concat(b.before != null ? ['Check before: ' + pct(b.before) + (b.now != null && pct(b.now) !== pct(b.share) ? ', now ' + pct(b.now) + ' on the same AI tools' : '')] : []) }; }) });
    var board = (CB.answersPage && CB.answersPage.rivalsBoard(rv)) || CB.proof.leaderboard(rv, pct, arrow);
    var t = tableToggle(board, chart);
    t.button.textContent = 'Bar chart';
    var s = rv.sentiment || {}, total = ['positive', 'neutral', 'mixed', 'negative'].reduce(function (n, k) { return n + (s[k] || 0); }, 0);
    var mood = total ? h('div', { class: 'mood' }, h('span', { class: 'k', text: 'Tone' }),
      h('div', { class: 'moodbar', role: 'img', 'aria-label': 'Sentiment of answers that name you' }, ['positive', 'neutral', 'mixed', 'negative'].filter(function (k) { return s[k]; }).map(function (k) {
        var seg = h('span', { class: 'm-' + k, title: k + ': ' + s[k] + ' answers' }); seg.style.width = (s[k] / total * 100) + '%'; return seg; })),
      h('div', { class: 'legend' }, ['positive', 'neutral', 'mixed', 'negative'].filter(function (k) { return s[k]; }).map(function (k) { return h('span', {}, h('i', { class: 'm-' + k }), k + ' ' + Math.round(s[k] / total * 100) + '%'); }))) : null;
    var pos = rv.avg_position != null ? h('div', { class: 'posbox', title: 'Average position when named. 1 means named first.' }, h('span', { class: 'k' }, 'Position', h('span', { class: 'sr-only', text: ' when named' })), h('b', { text: '#' + rv.avg_position }),
      positionScale(rv.avg_position), h('small', { class: 'sr-only', text: '1 means named first' })) : null;
    return card('You vs rivals', 'Share of buying answers that name each brand (' + (rv.round === 'baseline' ? 'starting point' : 'AI check ' + CB.roundCalled(d.snapshots, rv.round)) + '). ' + rv.note,
      h('div', {}, t.body, (mood || pos) ? h('div', { class: 'rivalfacts' }, pos, mood) : null), t.button);
  }
  function toolCoverage(round, k) {
    var entry = (round.context || {})[k] || {}, by = (round.by_engine || {})[k];
    return [k, by && by.prompts, Object.keys(entry).sort().map(function (field) {
      return [field, Array.isArray(entry[field]) ? entry[field].slice().sort() : entry[field]];
    })];
  }
  function roundCoverage(round) {
    return JSON.stringify([round.prompts, (round.engines || Object.keys(round.by_engine || {})).slice().sort().map(function (k) { return toolCoverage(round, k); })]);
  }
  function compareCard(snaps, engines, project) {
    if (snaps.length < 2) return empty('Compare two AI checks', 'Needs two AI checks. Re-check in about a month to see what moved.');
    var moved = snaps.some(function (x) {
      return [x].concat(Object.keys(x.by_engine || {}).map(function (k) { return x.by_engine[k]; }))
        .some(function (r) { return r && (r.recommendation_share > 0 || r.mentioned_rate > 0); });
    });
    if (!moved) return empty('Compare two AI checks', 'Every check reads 0% so far, so nothing has moved yet.');
    var a = h('select', { 'aria-label': 'First AI check' }), b = h('select', { 'aria-label': 'Second AI check' });
    snaps.forEach(function (x, i) {
      var name = x.snapshot === 'baseline' ? 'Starting point (' + short(CB.days.saved(x.saved_on)) + ')' : CB.roundName(x);
      a.appendChild(h('option', { value: String(i), selected: i === 0, text: name }));
      b.appendChild(h('option', { value: String(i), selected: i === snaps.length - 1, text: name }));
    });
    var out = h('div', {});
    function draw() {
      CB.clear(out);
      var A = snaps[+a.value], B = snaps[+b.value], verdict;
      var sameMethod = !A.older_metric && !B.older_metric && A.metric_version === B.metric_version, sameCounting = CB.compare.sameCounting(A, B);
      var sameCoverage = roundCoverage(A) === roundCoverage(B);
      if (A === B) verdict = ['info', 'Pick two different AI checks.'];
      else if (!sameMethod) verdict = ['warn', 'Different counting method. Rates shown separately.'];
      else if (!sameCounting) verdict = ['warn', 'These checks did not read the same part of the answers, in full or only the start. Their recommendation rates are not compared.'];
      else if (A.judged === 0 || B.judged === 0) verdict = ['warn', 'Citebase cannot judge the wording of ' + (A.judged === B.judged ? 'these answers' : 'the answers in ' + CB.roundName(A.judged === 0 ? A : B)) + ', so there is no score to compare.'];
      else if (!sameCoverage) verdict = ['warn', 'These checks asked different questions or AI tools, so the totals are not compared. A change shows only for an AI tool that was asked the same way in both.'];
      else if ([A.rs_low, A.rs_high, B.rs_low, B.rs_high].every(rate)) {
        verdict = ['info', 'The recommendation range was ' + pct(A.rs_low) + '–' + pct(A.rs_high) + ' in ' + CB.roundName(A) +
          ' and ' + pct(B.rs_low) + '–' + pct(B.rs_high) + ' in ' + CB.roundName(B) + '.'];
      } else verdict = ['info', 'The table shows the saved rates. The probable range is missing from one or both AI checks.'];
      // The range is also in the table and the chart, so on screen it is a hover tip. Cautions stay in view.
      out.appendChild(h('p', { class: 'verdict ' + verdict[0] }, verdict[0] === 'info' ? h('span', { class: 'sr-only', text: verdict[1] + ' ' }) : verdict[1],
        CB.hasProjectWork && project && A !== B ? h('a', { class: 'comparison-evidence', href: projectUrl(project, 'evidence') + '?view=changes', title: 'See the latest matched questions', text: 'Matched questions →' }) : null));
      function share(r) { return r && r.judged !== 0 ? r.recommendation_share : null; }
      var rows = [{ name: 'All AI tools', same: sameCoverage, a: share(A), b: share(B), ra: A, rb: B, am: A.mentioned_rate, bm: B.mentioned_rate }];
      engines.forEach(function (k) {
        var ea = (A.by_engine || {})[k], eb = (B.by_engine || {})[k];
        if (ea || eb) rows.push({ name: CB.engine(k), same: JSON.stringify(toolCoverage(A, k)) === JSON.stringify(toolCoverage(B, k)), a: share(ea), b: share(eb), ra: ea, rb: eb, am: ea ? ea.mentioned_rate : null, bm: eb ? eb.mentioned_rate : null });
      });
      function pts(v) { return Math.round(v * 100); }
      // Bigger than chance: the likely ranges of the two checks do not touch.
      function apart(x, y) { return [x.rs_low, x.rs_high, y.rs_low, y.rs_high].every(rate) && (x.rs_low > y.rs_high || y.rs_low > x.rs_high); }
      function chg(r, x, y, any) { return A !== B && sameMethod && (any || (r.ra === A ? sameCounting : CB.compare.sameReading(r.ra, r.rb))) && r.same && rate(x) && rate(y) ? y - x : null; }
      out.appendChild(CB.table([{ key: 'name', label: 'AI tool' },
        { key: 'a', label: CB.roundName(A), num: true, render: function (r) { return pct(r.a); } },
        { key: 'b', label: CB.roundName(B), num: true, render: function (r) { return pct(r.b); } },
        { key: 'chg', label: 'Recommended (pts)', num: true, sortValue: function (r) { return chg(r, r.a, r.b); }, render: function (r) { var c = chg(r, r.a, r.b); return c == null ? '–' : arrow(pts(r.b) - pts(r.a), '', apart(r.ra, r.rb)); } },
        { key: 'mchg', label: 'Mentioned (pts)', num: true, sortValue: function (r) { return chg(r, r.am, r.bm, true); }, render: function (r) { var c = chg(r, r.am, r.bm, true); return c == null ? '–' : arrow(pts(r.bm) - pts(r.am), '', false); } }], rows, { plain: true }));
    }
    a.addEventListener('change', draw); b.addEventListener('change', draw); draw();
    return card('Compare two AI checks', 'Pick any two AI checks to see what moved, overall and per AI tool.', out, h('div', { class: 'pickers' }, a, h('span', { text: 'vs' }), b));
  }
  function gapCard(gap, d) {
    if (!(gap && gap.sites && gap.sites.length)) return empty('Cited for rivals, not you', gap ? gap.note : 'Shown after the first AI check.');
    d = d || {};
    var rivals = ((d.rivals && d.rivals.brands) || []).filter(function (b) { return !b.you; }).map(function (b) { return b.name; });
    gap.sites.forEach(function (x) { (x.rivals_named || []).forEach(function (r) { if (rivals.indexOf(r) < 0) rivals.push(r); }); });
    var list = CB.sources.gapBody(gap, { project: d.project || (mountedProject && mountedProject.slug), rivals: rivals, demo: CB.demo, canSave: CB.hasProjectWork });
    var tbl = CB.table([{ key: 'site', label: 'Site' }, { key: 'kind', label: 'Type', sortValue: function (r) { return CB.sources.siteType(r.site, rivals).label; }, render: function (r) { return CB.sources.siteType(r.site, rivals).label; } },
      { key: 'answers_for_rivals_without_you', label: 'For rivals', num: true },
      { key: 'answers_that_recommend_you', label: 'Recommend you', num: true }, { key: 'eng', label: 'AI tools', sortable: false, render: function (r) { return r.engines.map(CB.engine).join(', '); } },
      { key: 'rv', label: 'Rivals named', sortable: false, render: function (r) { return r.rivals_named.join(', '); } }], gap.sites, { sort: 'answers_for_rivals_without_you' });
    var t = tableToggle(list, tbl);
    return card('Cited for rivals, not you', 'Sites AI cited in answers that named a rival and left you out (' + (gap.round === 'baseline' ? 'starting point' : 'AI check ' + CB.roundCalled(d.snapshots, gap.round)) + '). Your outreach list, by type of site.',
      t.body, t.button);
  }

  /* ---------- tab: keywords (Google) ---------- */
  function tabKeywords(body, d, slug) {
    body.appendChild(CB.keywordsEditor.mount(slug, { cls: 'card' }));
    body.appendChild(h('p', { class: 'note' }, 'Positions for these are on ', h('a', { href: projectUrl(slug, 'search'), text: 'Search' }), '.'));
  }

  /* ---------- tab: questions ---------- */
  function tabQuestions(body, d, slug) {
    var qs = d.questions || [];
    // The saved list, with add, reword and remove, sits on this page, also for a project with no questions yet.
    // The Questions tile counts the tracked list, the same number as the editor's "N of 50".
    var onTracked = null, onCount = null, trackedCount = null;
    var shownNote = h('p', { class: 'note q-shown', role: 'status', hidden: true });
    function counted(state) { trackedCount = CB.questionsEditor.savedCount(state); if (onCount) onCount(); }
    var manage = CB.hasProjectWork && CB.questionsEditor
      ? CB.questionsEditor.mount(slug, { cls: 'card', ideas: qs.length || d.panel_prompts ? null : suggestionsFrom(d), onLoad: counted, onState: function (state) { counted(state); if (onTracked) onTracked(state.questions || []); } }) : null;
    if (!qs.length) {
      // Saved but never asked: the next step is a check. Follows the list as questions are added below.
      var ready = h('div', {}), drawReady = function (saved) {
        CB.clear(ready);
        if (saved) ready.appendChild(CB.journey.emptyState({
          icon: 'questions', title: saved + (saved === 1 ? ' question saved' : ' questions saved'),
          text: 'Run an AI check to see how AI assistants answer each one and whether they recommend you.',
          actions: [{ label: 'Run AI check', icon: 'spark', run: function () { journeyActions(slug, d).aiCheck(); } }]
        }));
      };
      drawReady(d.panel_prompts || 0); onCount = function () { drawReady(trackedCount); };
      if (!manage && !d.panel_prompts) ready.appendChild(CB.journey.emptyState({
        icon: 'questions', title: 'Add the questions your buyers ask AI',
        text: 'For example “best payroll software for a small team”. Citebase asks AI assistants these questions and checks who they recommend.',
        actions: [{ label: 'Add questions', run: function () { CB.flows.addQuestions(slug, function () { route(); }, suggestionsFrom(d)); } }],
        note: 'Start with 5 to 10. You can change them any time.'
      }));
      // An empty list starts with the editor itself; the next step appears under it, so nothing jumps while typing.
      body.append.apply(body, (d.panel_prompts ? [ready, manage] : [manage, ready]).filter(Boolean));
      return;
    }
    var engines = CB.ENGINES.map(function (e) { return e[0]; }).filter(function (k) { return qs.some(function (q) { return q.engines && q.engines[k]; }); });
    var C = CB.compare, judged = C.judgedAnswers;
    function share(cell) { return judged(cell) ? cell.recommended / judged(cell) : 0; }
    var groups = {
      all: ['All', function () { return true; }],
      won: ['Recommended', function (q) { return q.recommended > 0; }],
      never: ['Not yet', function (q) { return q.recommended === 0 && judged(q) > 0; }],
      gained: ['New wins', function (q) { var m = C.question(q); return !!m && m.before === 0 && m.now > 0; }],
      lost: ['Lost', function (q) { var m = C.question(q); return !!m && m.before > 0 && m.now === 0; }] };
    var topics = qs.map(function (q) { return q.topic; }).filter(function (t, i, all) { return t && all.indexOf(t) === i; }).sort();
    if (view.qTopic && !topics.includes(view.qTopic)) view.qTopic = '';
    var statsBox = h('div', { class: 'stats' });
    function drawStats() {
      var lostN = qs.filter(groups.lost[1]).length;
      var wonN = qs.filter(groups.won[1]).length, neverN = qs.filter(groups.never[1]).length, wonStat = stat('Recommended at least once', wonN + ' of ' + (wonN + neverN), 'good');
      var wonBar = stackedBar([{ key: 'good', count: wonN, label: 'recommended at least once' }, { key: 'none', count: neverN, label: 'never recommended' }], 'q-stack');
      if (wonBar) wonStat.appendChild(wonBar);
      CB.clear(statsBox);
      [stat('Questions', String(trackedCount == null ? (!CB.demo && d.panel_prompts) || qs.length : trackedCount)), wonStat, stat('New wins', String(qs.filter(groups.gained[1]).length)),
        stat('Lost', String(lostN), lostN ? 'bad' : null)].forEach(function (tile) { statsBox.appendChild(tile); });
      shownNote.textContent = CB.questionsEditor.shownText(qs.length, trackedCount == null ? !CB.demo && d.panel_prompts : trackedCount);
      shownNote.hidden = !shownNote.textContent;
    }
    drawStats(); onCount = drawStats;
    body.appendChild(statsBox);
    if (manage) body.appendChild(manage);
    var filterBar = h('div', { class: 'chips', role: 'group', 'aria-label': 'Show' });
    var search = h('input', { class: 'search', type: 'search', placeholder: 'Search questions', 'aria-label': 'Search questions', value: view.qSearch });
    var topicSel = h('select', { 'aria-label': 'Topic' }, h('option', { value: '', text: 'All topics' }), topics.map(function (t) { return h('option', { value: t, selected: t === view.qTopic, text: t }); }));
    var cols = [{ key: 'question', label: 'Question', sortValue: function (q) { return q.question.toLowerCase(); }, render: function (q) {
        return h('div', { class: 'qtext' }, h('span', { text: q.question }), q.topic ? h('span', { class: 'tag', text: q.topic }) : null); } },
      { key: 'rate', label: 'Recommended', num: true, sortValue: share, render: function (q) {
        if (q.answers && !judged(q)) return h('span', { class: 'flat', title: 'Citebase cannot judge the wording of these answers', text: 'Not judged' });
        var bar = h('span', { class: 'fill' }); bar.style.width = Math.round(share(q) * 100) + '%';
        return h('div', { class: 'meter', title: q.recommended + ' of ' + judged(q) + ' answers' + (q.unjudged ? ', ' + q.unjudged + ' not judged' : '') }, h('span', { class: 'track' }, bar), h('b', { text: q.recommended + '/' + judged(q) })); } }]
      .concat(engines.map(function (k) { return { key: k, label: CB.engine(k).replace('Google AI ', 'AI '), num: true,
        sortValue: function (q) { var e = q.engines[k]; return e && judged(e) ? share(e) : -1; }, render: function (q) {
          var e = q.engines[k];
          if (!e) return h('span', { class: 'cell none', title: 'Not asked', text: '·' });
          if (!judged(e)) return h('span', { class: 'cell none', title: CB.engine(k) + ': not judged, named in ' + e.named + ' of ' + e.answers }, h('span', { 'aria-hidden': 'true', text: '?' }), h('span', { class: 'sr-only', text: 'Not judged' }));
          var lvl = !e.recommended ? 0 : share(e) >= .67 ? 3 : share(e) >= .34 ? 2 : 1;
          var said = e.recommended + ' of ' + judged(e) + ' recommended you';
          return h('span', { class: 'cell sq l' + lvl, title: CB.engine(k) + ': recommended in ' + e.recommended + ' of ' + judged(e) + ', named in ' + e.named + ', linked in ' + e.linked },
            CB.proof.squares(e.recommended, judged(e), 5).map(function (on) { return h('i', { class: 'sq-box' + (on ? ' on' : ''), 'aria-hidden': 'true' }); }),
            h('span', { class: 'sr-only', text: said })); } }; }))
      .concat([{ key: 'chg', label: 'Change', num: true, sortValue: function (q) { var m = C.question(q); return m ? m.change : null; }, render: function (q) {
        var m = C.question(q);
        if (!m) return h('span', { class: 'flat', text: 'new' });
        if (groups.gained[1](q)) return h('span', { class: 'delta up', text: '★ new win' });
        if (groups.lost[1](q)) return h('span', { class: 'delta down', text: '✕ lost' });
        return arrow(m.change, '', false); } }]);
    var table = CB.table(cols, [], { sort: 'rate', empty: 'No question matches these filters.' });
    function rows() {
      var t = view.qSearch.trim().toLowerCase();
      return qs.filter(groups[view.qFilter][1]).filter(function (q) { return (!view.qTopic || q.topic === view.qTopic) && (!t || q.question.toLowerCase().indexOf(t) >= 0); });
    }
    function drawFilters() {
      CB.clear(filterBar);
      Object.keys(groups).forEach(function (k) {
        filterBar.appendChild(h('button', { type: 'button', class: 'chip-btn', 'aria-pressed': String(view.qFilter === k), onclick: function () { view.qFilter = k; drawFilters(); table.redraw(rows()); } },
          groups[k][0], h('span', { class: 'count', text: String(qs.filter(groups[k][1]).length) })));
      });
    }
    search.addEventListener('input', function () { view.qSearch = search.value; table.redraw(rows()); });
    topicSel.addEventListener('change', function () { view.qTopic = topicSel.value; table.redraw(rows()); });
    drawFilters(); table.redraw(rows());
    // A removed or reworded question leaves these results at once: its saved answers are no longer counted.
    onTracked = function (tracked) {
      var kept = qs.filter(function (q) { return tracked.some(function (t) { return t.prompt_id === q.prompt_id; }); });
      if (kept.length === qs.length) return;
      qs = kept; drawStats(); drawFilters(); table.redraw(rows());
    };
    var exportBtn = h('button', { class: 'btn tiny', type: 'button', text: 'Download CSV', onclick: function () {
      CB.csv(slug + '-questions.csv', ['Question', 'Topic', 'Answers', 'Recommended', 'Recommended before', 'Recommended now, same AI tools'].concat(engines.map(CB.engine)),
        rows().map(function (q) { var m = C.question(q); return [q.question, q.topic, judged(q), q.recommended, m ? m.before : '', m ? m.now : ''].concat(engines.map(function (k) { var e = q.engines[k]; return e ? e.recommended + '/' + judged(e) : ''; })); }));
    } });
    // The four AI columns are hidden until "By AI" is on: Recommended and Change are what most people read.
    var tableBox = h('div', { class: 'q-table q-byai-off' }, table);
    var byAi = h('button', { type: 'button', class: 'btn tiny q-byai', 'aria-pressed': 'false', text: 'By AI', title: 'Show one column per AI tool' });
    byAi.addEventListener('click', function () {
      var on = byAi.getAttribute('aria-pressed') !== 'true';
      byAi.setAttribute('aria-pressed', String(on)); tableBox.classList.toggle('q-byai-off', !on);
    });
    body.appendChild(card('Every test question', 'Latest AI check. Hover a cell for details, click a column to sort. Darker squares: more answers recommended you. Questions you never win are the best ideas for new pages.',
      h('div', {}, h('div', { class: 'controls' }, filterBar, h('div', { class: 'row' }, topics.length > 1 ? topicSel : null, search, engines.length ? byAi : null)), shownNote, tableBox), exportBtn));
  }

  function suggestionsFrom(d) {
    var sd = d.search_demand || {}, seen = {};
    return [].concat(sd.test_in_ai || [], (sd.gaps || []).map(function (g) { return g.query; }), (sd.top_questions || []).map(function (g) { return g.query; }))
      .filter(function (q) { var k = String(q).toLowerCase(); if (seen[k]) return false; seen[k] = 1; return true; }).slice(0, 30);
  }

  /* ---------- tab: site ---------- */
  function auditArea(key) {
    var text = String(key || '').replace(/[-_]/g,' ');
    return { 'ai search': 'AI search', 'on page': 'On-page', technical: 'Technical' }[text] || text.charAt(0).toUpperCase()+text.slice(1);
  }
  // One audit finding becomes one to-do. Saved only when the person presses the button.
  function addFixTodo(project, item, button, done) {
    if (CB.demo) { CB.toast('Sign in with Apify to save to-dos. The sample is read-only.', { tone: 'info' }); return; }
    var title = ('Fix: ' + item.check).slice(0, 200), url = (item.example_urls || []).map(CB.safeUrl).filter(Boolean)[0] || '';
    button.disabled = true;
    var save = CB.hasProjectWork
      ? CB.work(project, 'action_save', { title: title, finding_id: 'audit/' + String(item.check).toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 120),
          page_url: url || undefined, evidence: item.detail || '', status: 'open' })
      : CB.saveTodo(project, [{ step: title, status: 'open' }]);
    save.then(function () { button.textContent = 'Added to your to-dos'; if (done) done(); },
      function (e) { button.disabled = false; CB.toast(e.message, true); });
  }
  // "Plan fixes": only the fixes found by this site audit, never outreach or content ideas.
  function planFixes(project, audit) {
    var list = (audit.problems || []).slice().sort(function (a, b) { return Number(b.level === 'fail') - Number(a.level === 'fail'); });
    var body = h('div', {}, h('p', { class: 'muted', text: 'These are the problems this site check found. Add the ones you want to work on to your to-dos.' }),
      h('ol', { class: 'steplist' }, list.map(function (item) {
        var add = h('button', { type: 'button', class: 'btn tiny', text: 'Add to my to-dos' });
        add.addEventListener('click', function () { addFixTodo(project, item, add, route); });
        return h('li', {}, h('div', {}, h('b', { text: item.check }), item.detail ? h('p', { text: item.detail }) : null,
          h('small', { text: (item.level === 'fail' ? 'High priority' : 'Warning') + ' · ' + auditArea(item.area) })), add);
      })));
    CB.flows.dialog('Plan fixes', body, [{ label: 'Close', ghost: true }], { wide: true });
  }
  function auditFindings(audit, project) {
    var problems = audit.problems || [], passed = audit.passed || [], counts = audit.counts || {};
    var filter = h('select', { 'aria-label': 'Filter findings' }, h('option', { value: 'all', text: 'All priorities' }),
      h('option', { value: 'fail', text: 'High priority' }), h('option', { value: 'warn', text: 'Warnings' }));
    var list = h('div', { class: 'audit-finding-list' }), description = h('p', { class: 'audit-counts', role: 'status' });
    function finding(item) {
      var links = (item.example_urls || []).map(CB.safeUrl).filter(Boolean).map(function (value) {
        var url = new URL(value);
        if (url.username || url.password) return null;
        return h('a', { href: url.href, target: '_blank', rel: 'noopener noreferrer', text: url.host + url.pathname + url.search });
      }).filter(Boolean);
      var addButton = h('button', { type: 'button', class: 'btn tiny', text: 'Add to my to-dos' });
      addButton.addEventListener('click', function () { addFixTodo(project, item, addButton, route); });
      return h('details', { class: 'audit-finding' },
        h('summary', {}, h('span', { class: 'sev-dot ' + (item.level === 'fail' ? 'high' : 'warn') }, h('i', { 'aria-hidden': 'true' }), h('span', { class: 'sr-only', text: item.level === 'fail' ? 'High priority' : 'Warning' })),
          h('strong', {}, item.check, item.money ? h('span', { class: 'audit-money', text: 'Buyer page' }) : null), h('small', { text: auditArea(item.area) })),
        h('div', { class: 'audit-detail' }, item.detail ? h('p', { text: item.detail }) : null,
          links.length ? h('div', { class: 'audit-urls' }, h('b', { text: links.length === 1 ? 'Example page' : 'Example pages' }), links) : null,
          h('p', { class: 'note', text: 'This is what the check found. Add it to your to-dos to work on it, then run the audit again to see it clear.' }),
          addButton));
    }
    function show() {
      var rows = problems.filter(function (item) { return filter.value === 'all' || filter.value === item.level; })
        .sort(function (a, b) { return Number(b.level === 'fail') - Number(a.level === 'fail'); });
      var total = filter.value === 'all' ? (Number.isInteger(counts.fail) && Number.isInteger(counts.warn) ? counts.fail + counts.warn : null) : counts[filter.value];
      description.textContent = total > rows.length ? 'Showing ' + rows.length + ' of ' + total + ' findings.' :
        rows.length + (rows.length === 1 ? ' finding' : ' findings') + (Number.isInteger(counts.pass) ? ' · ' + counts.pass + ' checks passed' : '');
      CB.clear(list);
      rows.forEach(function (item) { list.appendChild(finding(item)); });
      if (!rows.length) list.appendChild(h('p', { class: 'audit-quiet', text: total > 0 ?
        'Individual findings were not included in this saved check.' : 'No recorded problems match this selection.' }));
    }
    filter.addEventListener('change', show); show();
    var sevBar = stackedBar([{ key: 'high', count: problems.filter(function (x) { return x.level === 'fail'; }).length, label: 'high priority' },
      { key: 'warn', count: problems.filter(function (x) { return x.level !== 'fail'; }).length, label: problems.filter(function (x) { return x.level !== 'fail'; }).length === 1 ? 'warning' : 'warnings' },
      { key: 'good', count: passed.length || counts.pass || 0, label: 'passed' }], 'sev-stack');
    return h('section', { class: 'audit-findings', 'aria-label': 'Audit findings' },
      h('header', { class: 'audit-findings-head' }, h('div', {}, h('h3', { text: 'Audit findings' }), description, sevBar),
        h('div', { class: 'audit-finding-tools' }, problems.length ? filter : null,
          problems.length ? h('button', { class: 'btn ghost small', type: 'button', text: 'Plan fixes', onclick: function () {
            planFixes(project, audit);
          } }) : null)), list,
      passed.length ? h('details', { class: 'audit-passed' }, h('summary', { text: 'Passed checks (' + passed.length + ')' }),
        h('ul', {}, passed.map(function (check) { return h('li', { text: check }); }))) : null);
  }
  function tabSite(body, d, project) {
    var brand = d.brand || {}, website = brand.site || (brand.domain ? 'https://' + brand.domain : '');
    var audits = d.audits || [], aud = d.latest_audit || audits[audits.length - 1];
    var run = h('button', { type: 'button', class: 'btn', text: 'Run site audit', onclick: function () {
      CB.flows.checkSite(project, website, route);
    } });
    body.appendChild(h('header', { class: 'audit-heading' }, h('div', {}, h('h2', { text: 'Site audit' }),
      h('p', { text: aud ? 'Last checked ' + day(CB.days.saved(aud.date)) + (Number.isInteger(aud.pages_checked) ?
        ' · ' + aud.pages_checked + (aud.pages_checked === 1 ? ' page checked' : ' pages checked') : '') :
        'Check how search engines and AI assistants can read your website.' })), run));
    if (!aud) {
      body.appendChild(h('section', { class: 'audit-first' }, h('h3', { text: 'No site audit yet' }),
        h('p', { text: 'Your first audit gives you a health score and the pages behind each finding.' })));
      if (CB.hasProjectWork) body.appendChild(CB.workUI.pageReview(project, website));
      return;
    }
    var sub = aud.subscores || {}, keys = Object.keys(sub).filter(function (k) { return Number.isFinite(sub[k]); }).sort(function (a, b) { return sub[a] - sub[b]; });
    var score = projectHealth(aud), prior = audits.length > 1 ? projectHealth(audits[audits.length - 2]) : null;
    var scoreLabel = h('div', { class: 'audit-score' }, ring(score), h('div', {}, h('h3', { text: 'Site health' }),
      h('p', { text: score === null ? 'Score unavailable' : 'Score out of 100' }),
      prior !== null ? h('small', { text: 'Previous score ' + prior }) : null));
    var scores = h('section', { class: 'audit-summary', 'aria-label': 'Site health and area scores' }, scoreLabel,
      keys.length ? h('dl', { class: 'audit-areas' }, keys.map(function (k) {
        var was = audits.length > 1 && audits[audits.length - 2].subscores ? audits[audits.length - 2].subscores[k] : null;
        return h('div', {}, h('dt', { text: auditArea(k) }), h('dd', {},
          h('meter', { min: 0, max: 100, low: 60, high: 80, optimum: 100, value: String(sub[k]), 'aria-hidden': 'true' }), h('b', { text: String(sub[k]) }),
          Number.isFinite(was) ? h('span', { class: 'sub-chg' }, arrow(sub[k] - was, ''), h('span', { class: 'sr-only', text: ' since the check before' })) : null));
      })) : null);
    body.appendChild(scores);
    if (aud.status === 'partial') body.appendChild(h('p', { class: 'audit-coverage' }, h('b', { text: 'Partial coverage' }), ' The crawl reached its time limit. These results cover the pages Citebase could read.'));
    if (Array.isArray(aud.problems)) body.appendChild(auditFindings(aud, project));
    else body.appendChild(card('Site findings', 'Open the suggested fixes for the latest saved audit.', null,
      h('button', { type: 'button', class: 'btn ghost small', text: 'See suggested fixes', onclick: function () { CB.flows.nextSteps(project, route); } })));
    var ch = d.site_changes;
    function group(title, items, tone) {
      var n = (items || []).length;
      return h('details', { class: 'change ' + tone + (n ? '' : ' is-empty') }, h('summary', {}, h('span', { class: 'change-t', text: title }), h('span', { class: 'count', text: String(n) })),
        n ? h('ul', {}, items.map(function (x) { return h('li', { text: String(x).replace(/_/g, ' ') }); })) : h('p', { class: 'note', text: 'None.' }));
    }
    if (ch) body.appendChild(card('Changes since ' + day(ch.since), ch.note || null, h('div', { class: 'changes' }, group('Fixed', ch.fixed, 'good'), group('New problems', ch['new'], 'bad'), group('Still open', ch.still_open, 'warn'))));
    if (CB.hasProjectWork) body.appendChild(CB.workUI.pageReview(project, website));
    if (CB.hasProjectWork && !CB.demo && CB.siteHealth) body.appendChild(CB.siteHealth.speed(project));
    var trend = audits.length > 1 ? CB.lineChart({ labels: audits.map(function (a) { return short(a.date); }), max: 100, height: 150,
      fmt: function (v) { return Number.isFinite(v) ? String(Math.round(v)) : '–'; }, aria: 'Site health by audit', series: [
        { name: 'Site health', cls: 'cb', vals: audits.map(projectHealth) }], tipTitle: function (i) { return day(CB.days.saved(audits[i].date)); } }) : null;
    body.appendChild(card('Audit history', null, h('div', { class: 'audit-history' }, trend, CB.table([{ key: 'date', label: 'Checked', render: function (a) { return day(CB.days.saved(a.date)); } }, { key: 'health_score', label: 'Score', num: true }]
      .concat(keys.map(function (k) { return { key: k, label: auditArea(k), num: true, render: function (a) { return a.subscores && a.subscores[k] != null ? String(a.subscores[k]) : '–'; } }; })),
      audits.slice().reverse(), { plain: true }))));
  }

  /* ---------- tab: traffic ---------- */
  function niceMax(vals) { var m = Math.max.apply(null, vals.concat([1])), p = Math.pow(10, Math.floor(Math.log10(m))); return Math.ceil(m / p) * p; }
  function googleEntry(slug, reports) {
    if (!CB.googleUI) return null;
    var has = { gsc: !!(reports && reports.gsc), ga4: !!(reports && reports.ga4) };
    if (has.gsc || has.ga4) {
      function state(key, label, mark) {
        return h('span', { class: 'gm-state' + (has[key] ? '' : ' is-off') }, CB.journey.icon(mark, 'g-logo sm'), ' ' + label + (has[key] ? ' connected' : ': not connected'));
      }
      var manage = h('details', { class: 'google-manage' }, h('summary', {}, h('span', { text: 'Google connections' }),
        state('gsc', 'Search Console', 'logo-gsc'), state('ga4', 'Google Analytics', 'logo-ga')));
      manage.addEventListener('toggle', function () { if (manage.open && manage.children.length === 1) manage.appendChild(CB.googleUI.panel(slug)); });
      if (!has.gsc || !has.ga4) { manage.open = true; manage.appendChild(CB.googleUI.panel(slug)); }
      return manage;
    }
    var panel = CB.googleUI.panel(slug);
    panel.classList.add('google-entry');
    var title = panel.querySelector('h3');
    if (title) {
      title.textContent = 'Connect Google to see your real traffic';
      title.insertAdjacentElement('afterend', h('p', { class: 'sub', text: 'Read-only. Citebase imports the last 28 days from Search Console and Google Analytics for this website. You can disconnect any time.' }));
    }
    return panel;
  }
  function tabTraffic(body, d, slug) {
    if (CB.hasProjectWork && !CB.demo) {
      var googleReports = h('div', {class:'setup-work'}), googleSlot = h('div', { class: 'google-slot', id: 'google-connect' });
      body.appendChild(googleSlot); body.appendChild(googleReports);
      if (CB.localProfile) body.appendChild(CB.localProfile.card(slug, projectUrl(slug, 'connections')));
      CB.work(slug, 'research_get', {}).then(function (research) {
        if (!googleReports.isConnected) return;
        var fp = research.first_party || {}, synced = function (r) { return r && r.provenance === 'google_sync' ? r : null; };
        CB.renderGoogleReports(googleReports, { ga4: fp.ga4 }, true);
        fromGoogle(fp);
        var entry = googleEntry(slug, synced(fp.gsc) || synced(fp.ga4) ? { gsc: synced(fp.gsc), ga4: synced(fp.ga4) } : null);
        if (entry) googleSlot.appendChild(entry);
        if (synced(fp.gsc) && CB.siteHealth) googleReports.appendChild(CB.siteHealth.drop(slug));
        googleSlot.appendChild(h('p', { class: 'note' }, h('a', { href: projectUrl(slug, 'connections'), text: 'See every connection for this project' })));
      }).catch(function () {
        if (googleReports.isConnected) googleReports.appendChild(h('p', {class:'note'},
          'Connected Google reports could not be loaded. ', h('a', {href:projectUrl(slug, 'setup'),text:'Review project research'})));
      });
    }
    var row = h('div', { class: 'grid2 even' }), bots = d.ai_bot_visits, tr = d.ai_traffic, aiEmpty = null, searchEmpty = null;
    // With Google connected and no uploaded export, fill these two sections from the Google sync instead of asking to connect.
    function fromGoogle(firstParty) {
      var ga = firstParty && firstParty.ga4, gsc = firstParty && firstParty.gsc;
      if (aiEmpty && aiEmpty.isConnected && ga && ga.provenance === 'google_sync' && (ga.rows || []).length) {
        var gaCard = googleAiCard(ga);
        if (gaCard) aiEmpty.replaceWith(gaCard);
      }
      if (searchEmpty && searchEmpty.isConnected && gsc && gsc.provenance === 'google_sync' && (gsc.rows || []).length) {
        var link = h('a', { href: projectUrl(slug, 'search'), text: 'Open the Search tab' });
        searchEmpty.replaceWith(card('What people search on Google', 'From Search Console, ' + day(gsc.start_date) + ' to ' + day(gsc.end_date) + '.',
          h('p', { class: 'note' }, num(gsc.rows.length) + ' searches showed your site. Trends, positions, pages and quick wins are on the Search tab. ', link)));
      }
    }
    // Visits AI assistants sent, from the Google Analytics sync (server totals, or counted here when the server has none).
    function googleAiCard(ga) {
      var rows = ga.rows || [], label = CB.trafficSources ? CB.trafficSources.label : function () { return {}; };
      var total = typeof ga.all_visits === 'number' ? ga.all_visits : rows.reduce(function (n, r) { return n + (Number(r.sessions) || 0); }, 0);
      var byAssistant = {};
      rows.forEach(function (r) { var a = label(r).assistant; if (a) byAssistant[a] = (byAssistant[a] || 0) + (Number(r.sessions) || 0); });
      var assistants = Array.isArray(ga.assistants) && ga.assistants.length ? ga.assistants : Object.keys(byAssistant)
        .map(function (a) { return { assistant: a, visits: byAssistant[a] }; }).sort(function (x, y) { return y.visits - x.visits; });
      var visits = typeof ga.ai_visits === 'number' ? ga.ai_visits : assistants.reduce(function (n, a) { return n + a.visits; }, 0);
      if (!total) return null;
      return card('Visits from AI assistants', 'From Google Analytics, ' + day(ga.start_date) + ' to ' + day(ga.end_date) + '.', h('div', {},
        h('div', { class: 'bignum' }, h('b', { text: num(visits) }), h('span', { text: ' visits, ' + (visits / total * 100).toFixed(1) + '% of all' })),
        assistants.length > 1 ? CB.barChart({ aria: 'Visits by assistant', labelWidth: 110, items: assistants.map(function (a) { return { label: a.assistant, value: a.visits }; }) })
          : assistants.length ? h('p', { class: 'note', text: 'All from ' + assistants[0].assistant + '.' }) : h('p', { class: 'note', text: 'No visits from AI assistants in this period.' }),
        fold('Why real visits are higher', 'People who read an AI answer without clicking are not counted.')));
    }
    function toGoogle() {
      var slot = document.getElementById('google-connect');
      if (!slot || !slot.firstChild) { location.hash = projectUrl(slug, 'connections'); return; }
      slot.scrollIntoView({ behavior: 'smooth', block: 'start' });
      var first = slot.querySelector('button, summary'); if (first) first.focus({ preventScroll: true });
    }
    var googleAction = CB.hasProjectWork && !CB.demo ? [{ label: 'Connect Google', icon: 'logo-google', run: toGoogle }] : [];
    // Each empty block gets one way forward: the matching card in Settings › Connections.
    function connectLink(item, label) { return [{ label: label, run: function () { location.hash = projectUrl(slug, 'connections') + '?item=' + item; } }]; }
    if (bots && bots.bots && bots.bots.length) {
      var chart = CB.barChart({ aria: 'AI bot requests', labelWidth: 140, items: bots.bots.slice(0, 10).map(function (b) {
        var refused = b.requests && b.blocked / b.requests >= .5;
        return { label: b.bot, value: b.requests, cls: refused ? 'badbar' : b.kind === 'training' ? 'dim' : '',
          tip: [b.owner + ' · ' + (b.kind === 'answer' ? 'fetches pages to answer questions' : 'collects training data'), num(b.requests) + ' requests, ' + num(b.blocked) + ' refused', num(b.pages) + ' pages read'] }; }) });
      var t = tableToggle(chart, CB.table([{ key: 'bot', label: 'Bot' }, { key: 'owner', label: 'Owner' }, { key: 'kind', label: 'Kind' },
        { key: 'requests', label: 'Requests', num: true }, { key: 'blocked', label: 'Refused', num: true }], bots.bots, { sort: 'requests' }));
      row.appendChild(card('AI bot visits', 'From your server log, ' + day(bots.period && bots.period.from) + ' to ' + day(bots.period && bots.period.to) + '.',
        h('div', {}, legend([['Answers questions', 'cb'], ['Training only', 'dimk'], ['Mostly refused', 'badk']]), t.body,
          bots.findings && bots.findings.length ? h('ul', { class: 'story compact' }, bots.findings.slice(0, 4).map(function (f) { return h('li', { class: 'warn', text: f }); })) : null), t.button));
    } else row.appendChild(CB.journey.emptyState({ compact: true, icon: 'activity', title: 'AI bot visits',
      text: 'See which AI crawlers read your site. Paste a few days of your website’s access log into a chat and ask Citebase to save it here.',
      actions: connectLink('bots', 'See how to add it') }));
    if (tr && ((tr.by_month && tr.by_month.length) || (tr.assistants && tr.assistants.length))) {
      var months = (tr.by_month || []).slice(-12);
      row.appendChild(card('Visits from AI assistants', 'From your analytics export.', h('div', {},
        h('div', { class: 'bignum' }, h('b', { text: num(tr.ai_visits) }), h('span', { text: ' visits' + (tr.ai_share != null ? ', ' + (tr.ai_share * 100).toFixed(1) + '% of all' : '') })),
        months.length > 1 ? CB.lineChart({ labels: months.map(function (m) { return short(m.month); }), max: niceMax(months.map(function (m) { return m.ai_visits; })), height: 180,
          fmt: function (v) { return v == null ? '–' : num(v); }, aria: 'AI visits by month', series: [{ name: 'Visits from AI', cls: 'cb', vals: months.map(function (m) { return m.ai_visits; }) }],
          tipTitle: function (i) { return months[i].month; }, tipExtra: function (i) { return [num(months[i].all_visits) + ' visits in all']; } }) : null,
        tr.assistants && tr.assistants.length ? CB.barChart({ aria: 'Visits by assistant', labelWidth: 110, items: tr.assistants.map(function (a) { return { label: a.assistant, value: a.visits }; }) }) : null,
        fold('Why real visits are higher', 'People who read an AI answer without clicking are not counted.'))));
    } else row.appendChild(aiEmpty = CB.journey.emptyState({ compact: true, icon: 'traffic', title: 'Visits from AI assistants',
      text: 'People who click through from ChatGPT, Perplexity and others. Comes from Google Analytics.', actions: googleAction.length ? googleAction : connectLink('ga4', 'See how to connect') }));
    body.appendChild(row);
    var sd = d.search_demand;
    if (sd && (sd.gaps || sd.top_questions)) {
      var list = (sd.gaps && sd.gaps.length) ? sd.gaps : (sd.top_questions || []);
      body.appendChild(card('What people search on Google', num(sd.clicks) + ' clicks from ' + num(sd.impressions) + ' views' + (sd.period ? ' (' + sd.period + ')' : ' in the Search Console report saved with this project. The Google page shows the latest 28 days, so its numbers can differ.') + (sd.gaps && sd.gaps.length ? ' These searches see you but rarely pick you: write a page that answers each one.' : ''),
        h('div', {}, CB.table([{ key: 'query', label: 'Search' }, { key: 'impressions', label: 'Views', num: true, render: function (x) { return num(x.impressions); } },
          { key: 'clicks', label: 'Clicks', num: true, render: function (x) { return num(x.clicks); } }, { key: 'ctr', label: 'Click rate', num: true, render: function (x) { return (x.ctr * 100).toFixed(1) + '%'; } },
          { key: 'position', label: 'Position', num: true }], list, { sort: 'impressions' }),
          sd.test_in_ai && sd.test_in_ai.length ? h('div', { class: 'testlist' }, h('p', { class: 'note', text: 'Add to your AI questions' }),
            h('div', { class: 'chipline' }, sd.test_in_ai.slice(0, 12).map(function (t) { return h('span', { class: 'chip', text: t }); }))) : null)));
    } else body.appendChild(searchEmpty = CB.journey.emptyState({ compact: true, icon: 'search', title: 'What people search on Google',
      text: 'The searches that show your site, with views and clicks. Comes from Search Console.', actions: googleAction.length ? googleAction : connectLink('gsc', 'See how to connect') }));
    var rk = d.ranks;
    // The same Google count as Home. Bing, when it is checked, is counted on its own.
    function topTen(r) {
      var g = CB.homeData.scores({ ranks: r })[1], bing = r.positions.filter(function (m) { return m.engine === 'bing'; });
      var inTop = bing.filter(function (m) { return m.now != null && m.now <= 10; }).length;
      return [g.has ? 'Google top 10: ' + g.value + ' of ' + g.total + ' tracked searches' : '', bing.length ? 'Bing top 10: ' + inTop + ' of ' + bing.length : ''].filter(Boolean).join(' · ');
    }
    if (rk && rk.positions && rk.positions.length) {
      body.appendChild(card('Search positions', topTen(rk) + ' · ' + day(rk.saved_on) + (rk.previous_date ? ' vs ' + day(rk.previous_date) : ''),
        h('div', {}, rankBuckets(rk), CB.table([{ key: 'keyword', label: 'Keyword' }, { key: 'engine', label: 'Where', render: function (m) { return m.engine === 'bing' ? 'Bing' : m.engine === 'google' ? 'Google' : m.engine; } },
          { key: 'now', label: 'Now', num: true, render: function (m) { return m.now == null ? 'not found' : String(m.now); } },
          { key: 'before', label: 'Before', num: true, render: function (m) { return m.checked_before ? (m.before == null ? 'not found' : String(m.before)) : 'new'; } },
          { key: 'moved_up_by', label: 'Move', num: true, render: function (m) { return m.moved_up_by ? arrow(m.moved_up_by) : '–'; } }], rk.positions, { sort: 'moved_up_by' }))));
      var past = rankHistory(rk);
      if (past) body.appendChild(past);
    }
    if (d.backlinks) body.appendChild(backlinksCard(d.backlinks));
    if (d.rival_snapshot) body.appendChild(rivalCard(d.rival_snapshot));
    if (!(rk && rk.positions && rk.positions.length) || !d.backlinks) {
      body.appendChild(h('p', { class: 'note tracking-hint' }, (rk && rk.positions && rk.positions.length ? 'Backlinks' : d.backlinks ? 'Google positions' : 'Google positions and backlinks') +
        ' appear here after a scheduled tracking check. ', h('a', { href: '#/schedules?project=' + encodeURIComponent(slug), text: 'Set up tracking' })));
    }
  }

  // Keywords in the top 3, 10, 20 and 100, with how many entered or left each group since the check before.
  function rankBuckets(rk) {
    var compare = !!rk.previous_date;
    function inTop(pos, n) { return pos != null && pos <= n; }
    return h('div', { class: 'rank-buckets', role: 'list', 'aria-label': 'Keywords by Google position' }, [3, 10, 20, 100].map(function (n) {
      var count = 0, entered = 0, left = 0;
      rk.positions.forEach(function (m) {
        var was = m.checked_before && inTop(m.before, n), is = inTop(m.now, n);
        if (is) count++;
        if (is && !was) entered++;
        if (was && !is) left++;
      });
      return h('div', { class: 'rank-bucket', role: 'listitem' }, h('span', { class: 'rank-bucket-k', text: 'Top ' + n }), h('strong', { text: num(count) }),
        compare ? h('span', { class: 'rank-bucket-moves' }, h('span', { class: entered ? 'delta up' : 'flat', text: '+' + entered + ' new' }), ' · ',
          h('span', { class: left ? 'delta down' : 'flat', text: left + ' lost' })) : null);
    }));
  }

  // Position per search and engine over the last checks, oldest first. Blank: not checked that day.
  function rankHistory(rk) {
    var past = rk.history;
    if (!past || !past.dates || past.dates.length < 2 || !(past.lines || []).length) return null;
    var cols = [{ key: 'keyword', label: 'Search' }, { key: 'engine', label: 'Where', render: function (x) { return x.engine === 'bing' ? 'Bing' : x.engine === 'google' ? 'Google' : x.engine; } }];
    past.dates.forEach(function (date, i) {
      cols.push({ key: 'p' + i, label: day(date), num: true, sortValue: function (x) { return x.positions[i]; }, render: function (x) {
        return x.checked[i] ? (x.positions[i] == null ? 'not found' : String(x.positions[i])) : ''; } });
    });
    return card('Position history', 'Where you showed in each of the last ' + past.dates.length + ' checks. Lower is better; "not found" means not in the results checked.',
      CB.table(cols, past.lines.slice(0, 60)));
  }

  // Monthly rival snapshot: you and each rival side by side, then each rival's top searches and pages.
  function rivalCard(rs) {
    var rows = [rs.site].concat(rs.rivals || []);
    function value(x, key) { return measured(x[key]) ? num(x[key]) : 'not measured'; }
    var side = CB.table([
      { key: 'domain', label: 'Site', render: function (x) { return x.domain === rs.site.domain ? x.domain + ' (you)' : x.domain; } },
      { key: 'traffic', label: 'Search visits a month (estimate)', num: true, render: function (x) { return value(x, 'traffic'); } },
      { key: 'referring_domains', label: 'Linking sites', num: true, render: function (x) { return value(x, 'referring_domains'); } },
      { key: 'domain_rank', label: 'Site strength', num: true, render: function (x) { return measured(x.domain_rank) ? num(x.domain_rank) + '/100' : '–'; } }], rows);
    var trend = (rs.trend || []).filter(function (t) { return t.points.length > 1; });
    var months = trend.length ? trend[0].points.map(function (p) { return p.month; }) : [];
    var top = Math.max(1, Math.max.apply(null, trend.map(function (t) { return Math.max.apply(null, t.points.map(function (p) { return p.traffic || 0; })); })));
    var step = Math.pow(10, Math.floor(Math.log10(top))) / 2, ceiling = Math.ceil(top * 1.05 / step) * step;
    var chart = months.length > 1 ? h('div', { class: 'rival-trend' }, legend(trend.map(function (t, i) { return [t.domain, 'e' + (i + 1)]; })),
      CB.lineChart({ aria: 'Estimated search visits per month', labels: months.map(function (m) { return CB.short(m); }), width: 760, height: 220, max: ceiling,
        fmt: function (v) { return v == null ? '–' : num(Math.round(v)); },
        series: trend.map(function (t, i) { return { name: t.domain, cls: 'e' + (i + 1), vals: t.points.map(function (p) { return p.traffic; }) }; }) })) : null;
    var details = (rs.rivals || []).map(function (r) {
      return h('div', { class: 'rival-detail' }, h('h4', { text: r.domain }),
        r.top_searches && r.top_searches.length ? CB.table([{ key: 'keyword', label: 'Search' }, { key: 'position', label: 'Position', num: true },
          { key: 'traffic', label: 'Visits (estimate)', num: true, render: function (x) { return measured(x.traffic) ? num(x.traffic) : '–'; } },
          { key: 'url', label: 'Page', render: function (x) { var u = CB.safeUrl(x.url); return u ? h('a', { href: u, target: '_blank', rel: 'noopener noreferrer', text: x.url.replace(/^https?:\/\//, '') }) : x.url; } }],
          r.top_searches.slice(0, 10)) : h('p', { class: 'note', text: r.measured_searches ? 'No ranking searches found in this market.' : 'Top searches were not measured this month.' }));
    });
    return card('Rivals', 'Monthly snapshot · ' + day(rs.saved_on) + (rs.previous_date ? ' vs ' + day(rs.previous_date) : ''),
      h('div', {}, side, chart, fold('About these numbers', 'Visits and linking sites are estimates from search data providers, good for comparing sites, not exact counts.'), details));
  }

  function backlinksCard(bl) {
    var ch = bl.changes || {}, fresh = ch['new'] || [], gone = ch.lost || [];
    var rows = h('div', { class: 'rank-buckets' },
      h('div', { class: 'rank-bucket' }, h('span', { class: 'rank-bucket-k', text: 'Linking sites' }), h('strong', { text: measured(bl.referring_domains) ? num(bl.referring_domains) : '–' }),
        measured(ch.referring_domains_change) ? h('span', { class: 'rank-bucket-moves' }, arrow(ch.referring_domains_change), ' since last check') : null),
      h('div', { class: 'rank-bucket' }, h('span', { class: 'rank-bucket-k', text: 'Links' }), h('strong', { text: measured(bl.backlinks) ? num(bl.backlinks) : '–' })),
      measured(bl.domain_rank) ? h('div', { class: 'rank-bucket' }, h('span', { class: 'rank-bucket-k', text: 'Site strength' }), h('strong', {}, num(bl.domain_rank), h('small', { text: '/100' }))) : null);
    function list(label, items, cls) {
      return items.length ? h('div', { class: 'link-moves' }, h('b', { class: cls, text: label + ' (' + items.length + ')' }),
        h('div', { class: 'chipline' }, items.slice(0, 12).map(function (x) { return h('span', { class: 'chip', text: x }); }))) : null;
    }
    var moved = fresh.length || gone.length;
    return card('Backlinks', 'Sites that link to you · ' + day(bl.saved_on) + (bl.previous_date ? ' vs ' + day(bl.previous_date) : ''),
      h('div', {}, rows, list('New linking sites', fresh, 'delta up'), list('Lost linking sites', gone, 'delta down'),
        fold('About new and lost', moved ? 'New and lost cover the strongest ' + num(bl.tracked_sites || ch.tracked_rows || 0) + ' sites tracked, not every link.'
          : bl.previous_date ? 'No strong linking site was won or lost since the last check.' : 'New and lost sites show from the second check.')));
  }

  /* ---------- tab: to-do (managed here, saved to the project in the user's account) ---------- */
  /* ---------- routing and start ---------- */
  function route(event) {
    if (access !== 'in' && access !== 'demo') return;
    navigation++;
    CB.untip();
    clearTimeout(watchTimer);
    leftFirstResult();
    if (event && event.type === 'hashchange') window.scrollTo(0, 0);
    // Older project addresses (overview, todo, questions, evidence, …) move to the new page and section.
    var moved = CB.nav.redirect(location.hash);
    if (moved) history.replaceState(history.state, '', moved);
    var path = location.hash.split('?')[0];
    CB.guide.renderTour();
    if (path === '#/assistants') {
      page(); topbar('account'); document.title = 'Connect an AI assistant · Citebase';
      var requested = new URLSearchParams(location.hash.split('?')[1] || '').get('project') || '';
      CB.guide.assistantPage(main,/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/.test(requested) ? requested : '');
      return;
    }
    var m = /^#\/p\/([^/]+)(?:\/(\w+))?(?:\/(\w+))?\/?$/.exec(path);
    if (m) {
      var slug;
      try { slug = decodeURIComponent(m[1]); } catch (_) { overview(); return; }
      project(slug, CB.nav.resolve(m[2], m[3])); return;
    }
    if (path === '#/inbox') { inbox(); return; }
    CB.fullUI.warm();
    var section = (/^#\/(activity|schedules|account)\/?$/.exec(path) || [])[1];
    if (!section) {
      // An address that matches no page goes to Projects, and the address bar says so.
      if (/^#\/./.test(path) && path !== '#/new' && path !== '#/') history.replaceState(history.state, '', location.pathname + location.search + '#/');
      overview(); return;
    }
    topbar(section); document.title = section.charAt(0).toUpperCase() + section.slice(1) + ' · Citebase';
    var current = currentRequest();
    function mount(list) {
      if (!current()) return;
      page(); banner();
      var content = h('div', {}); main.appendChild(content);
      CB.pages[section](content, list);
    }
    if (section === 'account') mount();
    else {
      loading('Loading…');
      CB.history().then(function (r) { mount(r.projects || []); }, function (e) { if (current()) failed(e, route); });
    }
  }
  window.addEventListener('hashchange', route);
  // Checking a sign-in takes a moment, and longer when its key has to be renewed. The page is never without words.
  var SLOW_CHECK_MS = 4000, BACK_WAIT_MS = 4000;
  function waitingFor(text) {
    page(); document.body.classList.add('shell-ready');
    var note = h('span', { class: 'load-note' });
    main.appendChild(h('div', { class: 'loading2', role: 'status' }, h('p', { class: 'load-line' }, h('span', { class: 'spin', 'aria-hidden': 'true' }), h('span', { text: text }), note)));
    setTimeout(function () { note.textContent = 'This is taking longer than usual. The page goes on by itself.'; }, SLOW_CHECK_MS);
  }
  // After a sign-in that ended by itself: back to the page the person was on, once the account is known to be theirs.
  function firstPage() {
    if (CB.justSignedIn || CB.hasPlace()) tellKeptText();
    if (!CB.hasPlace()) { route(); return; }
    waitingFor('Opening the page you were on');
    var before = navigation;
    function untouched() { return !/^#\/./.test(location.hash) && !document.querySelector('dialog[open]'); }
    var enough = setTimeout(function () { if (navigation === before) route(); }, BACK_WAIT_MS);
    CB.comeBack().then(function (address) {
      clearTimeout(enough);
      if (access !== 'in') return;
      if (address && untouched()) { history.replaceState(null, '', location.pathname + address); route(); }
      else if (navigation === before) route();
    });
  }
  function tellKeptText() {
    if (!CB.typed.any()) return;
    // The words of another account are forgotten before its name arrives here (core.js, recognize).
    CB.whoami().then(function (name) {
      if (name && access === 'in' && CB.typed.any()) CB.toast('Your unsaved text is kept. Open the same window again and your text is in it.', { tone: 'info', ms: 9000 });
    });
  }
  if (!CB.demo) waitingFor('Checking your sign-in');
  CB.startAuth().then(function (state) {
    if (state === 'redirecting') return;
    if (state === 'unavailable') { failed(new Error('Could not check your sign-in. Check your connection and try again.'), function () { location.reload(); }); return; }
    if (state === 'demo' || state === 'in') { access = state; CB.typed.ready(); accountBar(); CB.accountSettings.start(); firstPage(); return; }
    // A signed-out visitor always sees the Citebase sign-in screen first, never a surprise Apify page.
    signedOut(state === 'failed' ? 'Sign-in could not be finished. Please try again.' : state === 'cancelled' ? 'Sign-in was cancelled.'
      : state === 'ended' ? CB.endedMessage : '');
  });
})();
