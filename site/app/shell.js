/* Citebase dashboard shell: the slim grouped sidebar, the project switcher, and the phone bottom bar.
   Look only. Every link here is an existing address; no page, data or flow lives in this file.
   Uses window.CB from core.js, CB.icon (icons.js), CB.logoTile (logos.js) and CB.nav (nav-map.js). */
(function () {
  'use strict';
  var CB = window.CB, h = CB.h;
  var crumbs = document.getElementById('crumbs'), sideNav = document.getElementById('side-nav');
  var sideProject = document.getElementById('side-project'), bottomSlot = document.getElementById('bottombar');
  var tools = document.querySelector('.bar-tools');

  // Workspace pages: the old top bar links, now one group in the sidebar.
  var WORKSPACE = [['#/', 'Projects', 'grid'], ['#/activity', 'Activity', 'clock'], ['#/schedules', 'Automatic checks', 'calendar'], ['#/account', 'Account', 'user']];
  // Project pages, grouped the way people use them. Page keys come from nav-map.js.
  var GROUPS = [['Overview', ['home', 'answers', 'google', 'reports']], ['Grow', ['site', 'outreach']], ['Setup', ['settings']]];
  // Phone bottom bar: these pages, then More. Short labels fit five across at 360px.
  var BOTTOM = ['home', 'answers', 'google', 'site', 'outreach'];
  var SHORT = { answers: 'AI', site: 'Fixes' };
  var state = { section: 'projects', project: null, tab: null, badges: {}, links: [], inbox: 0 };
  var countId = 0;

  function navLink(href, label, iconName, attrs) {
    return h('a', Object.assign({ href: href, class: 'nav-btn' }, attrs || {}), CB.icon(iconName), h('span', { class: 'nav-l', text: label }));
  }
  function mark(links, isCurrent) {
    links.forEach(function (link) {
      if (isCurrent(link)) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current');
    });
  }
  function sectionOf(link) { return link.dataset.section; }
  // A small count on a menu link: how many things on that page wait for the person's yes (home-queue.js).
  // The number is read out as a description, so the link keeps its plain name ("Outreach").
  function setCount(link, n) {
    Array.from(link.querySelectorAll('.nav-cnt, .nav-cnt-say')).forEach(function (el) { el.remove(); });
    link.removeAttribute('aria-describedby');
    if (!(n > 0)) return;
    var id = 'nav-cnt-' + (++countId);
    link.append(h('span', { class: 'nav-cnt', 'aria-hidden': 'true', text: String(n) }),
      h('span', { class: 'nav-cnt-say', id: id, hidden: true, text: n + ' waiting for your yes' }));
    link.setAttribute('aria-describedby', id);
  }
  function countFor(key) { return Number(state.badges[key]) || 0; }

  /* ---------- sidebar: workspace group ---------- */
  function workspace(section) {
    state.section = section || 'projects';
    CB.clear(crumbs);
    crumbs.appendChild(h('p', { class: 'nav-sec', text: 'Workspace' }));
    workspaceItems().forEach(function (n) {
      var key = n[1].toLowerCase();
      // Inside a project no workspace page is the current one.
      var link = crumbs.appendChild(navLink(n[0], n[1], n[2], { 'data-section': key, 'aria-current': !state.project && key === state.section ? 'page' : null }));
      if (key === 'inbox') setCount(link, state.inbox);
    });
    drawBottom();
  }
  // The Full view adds one link: the cross-project inbox (full-ui.js). Simple view keeps the four links.
  function workspaceItems() {
    var full = window.CitebasePrefs && window.CitebasePrefs.get().view === 'full';
    return full ? [WORKSPACE[0], ['#/inbox', 'Inbox', 'inbox']].concat(WORKSPACE.slice(1)) : WORKSPACE;
  }
  // total: things waiting in every project, or null while some projects are still being read (the last known number stays).
  function setInbox(total, known) {
    state.inbox = total == null ? Number(known) || 0 : total;
    if (!document.body.classList.contains('is-in')) return;
    workspace(state.section);
  }

  /* ---------- sidebar: project switcher and project pages ---------- */
  function switcher(name, site) {
    var holder = h('span', { class: 'proj-sw-pick' });
    var node = h('div', { class: 'proj-sw' },
      h('a', { class: 'proj-sw-main', href: '#/', 'aria-label': 'All projects. Now showing ' + name, title: 'All projects' },
        CB.journey.badge(name, 'sw'),
        h('span', { class: 'ps-t' }, h('span', { class: 'ps-n', text: name }), site ? h('span', { class: 'ps-s', text: site }) : null),
        CB.icon('updown')),
      holder);
    return { node: node, holder: holder };
  }
  function project(slug, name, site) {
    CB.clear(sideProject); CB.clear(sideNav);
    var pages = CB.nav.pages, links = [];
    var nav = h('nav', { class: 'side-nav project-navigation', 'aria-label': 'Project pages' });
    GROUPS.forEach(function (group) {
      var rows = group[1].map(function (key) { return pages.find(function (p) { return p.key === key; }); }).filter(Boolean);
      if (!rows.length) return;
      nav.appendChild(h('p', { class: 'nav-sec', text: group[0] }));
      rows.forEach(function (p) {
        var link = navLink(CB.nav.path(slug, p.key), p.label, p.icon, { 'data-tab': p.key });
        links.push(link); nav.appendChild(link);
      });
    });
    // A page added to nav-map.js later still gets a link, in a last unnamed group.
    pages.filter(function (p) { return !links.some(function (l) { return l.dataset.tab === p.key; }); }).forEach(function (p) {
      var link = navLink(CB.nav.path(slug, p.key), p.label, p.icon, { 'data-tab': p.key });
      links.push(link); nav.appendChild(link);
    });
    var sw = switcher(name, site);
    // A bookmark opens a project whose name is still being read: the switcher keeps its room until then (places.css).
    if (name) sideProject.appendChild(sw.node);
    sideNav.appendChild(nav);
    state.project = { slug: slug, name: name }; state.tab = null; state.badges = {}; state.links = links;
    document.body.classList.add('in-project');
    workspace('projects');
    return { node: nav, switcher: sw.holder,
      // counts: {pageKey: number}. Shown on the sidebar links and on the phone bottom bar.
      badges: function (counts) {
        state.badges = Object.assign({}, counts || {});
        links.forEach(function (link) { setCount(link, countFor(link.dataset.tab)); });
        drawBottom();
      },
      show: function (tab) {
        state.tab = tab;
        mark(links, function (link) { return link.dataset.tab === tab; });
        drawBottom();
      } };
  }
  function clearProject() {
    var had = state.project;
    CB.clear(sideProject); CB.clear(sideNav);
    state.project = null; state.tab = null; state.badges = {}; state.links = [];
    document.body.classList.remove('in-project');
    // Its room stays while another project is being read, so the menu below does not jump (places.css; boot.js sets it first).
    document.documentElement.classList.toggle('opens-project', /^#\/p\/./.test(location.hash));
    if (had) workspace(state.section);
  }

  /* ---------- phone: bottom bar with More ---------- */
  // `label` is the short text under the icon; `full` is read out when the short text differs.
  function bottomLink(href, label, iconName, current, full) {
    return h('a', { href: href, class: 'bb-btn', 'aria-label': full && full !== label ? full : null, 'aria-current': current ? 'page' : null },
      CB.icon(iconName), h('span', { class: 'bb-l', text: label }));
  }
  function drawBottom() {
    CB.clear(bottomSlot);
    var bar = h('nav', { class: 'bottombar', 'aria-label': state.project ? 'Project pages' : 'Workspace' });
    if (!state.project) {
      workspaceItems().forEach(function (n) {
        var link = bar.appendChild(bottomLink(n[0], n[1], n[2], n[1].toLowerCase() === state.section));
        if (n[1] === 'Inbox') setCount(link, state.inbox);
      });
      bottomSlot.appendChild(bar);
      return;
    }
    var pages = CB.nav.pages, slug = state.project.slug;
    var first = BOTTOM.map(function (key) { return pages.find(function (p) { return p.key === key; }); }).filter(Boolean);
    var rest = pages.filter(function (p) { return first.indexOf(p) < 0; });
    first.forEach(function (p) {
      var link = bar.appendChild(bottomLink(CB.nav.path(slug, p.key), SHORT[p.key] || p.label, p.icon, p.key === state.tab, p.label));
      link.dataset.tab = p.key; setCount(link, countFor(p.key));
    });
    var inMore = rest.some(function (p) { return p.key === state.tab; });
    var summary = h('summary', { class: 'bb-btn', 'aria-label': 'More pages', 'aria-current': inMore ? 'page' : null }, CB.icon('more'), h('span', { class: 'bb-l', text: 'More' }));
    var sheet = h('div', { class: 'bb-sheet' },
      rest.map(function (p) {
        var link = navLink(CB.nav.path(slug, p.key), p.label, p.icon, { 'data-tab': p.key, 'aria-current': p.key === state.tab ? 'page' : null });
        setCount(link, countFor(p.key));
        return link;
      }),
      h('p', { class: 'nav-sec', text: 'Workspace' }),
      workspaceItems().map(function (n) { var link = navLink(n[0], n[1], n[2]); if (n[1] === 'Inbox') setCount(link, state.inbox); return link; }));
    // Pages inside More still show their count on the More button.
    setCount(summary, rest.reduce(function (n, p) { return n + countFor(p.key); }, 0));
    var more = h('details', { class: 'bb-more' }, summary, sheet);
    more.addEventListener('click', function (event) { if (event.target.closest('a')) more.open = false; });
    more.addEventListener('keydown', function (event) {
      if (event.key === 'Escape' && more.open) { more.open = false; summary.focus(); event.preventDefault(); }
    });
    bar.appendChild(more);
    bottomSlot.appendChild(bar);
  }
  document.addEventListener('pointerdown', function (event) {
    var open = bottomSlot.querySelector('.bb-more[open]');
    if (open && !open.contains(event.target)) open.open = false;
  });

  /* ---------- sidebar foot: small tools beside Customize and the theme switch ---------- */
  function setTools(buttons) {
    Array.from(tools.querySelectorAll('.shell-tool')).forEach(function (el) { el.remove(); });
    (buttons || []).slice().reverse().forEach(function (button) { button.classList.add('shell-tool'); tools.insertBefore(button, tools.firstChild); });
  }
  // The account button: a round letter, the name, and "Apify account" with the Apify mark.
  function accountFace(nameEl) {
    var letter = h('span', { class: 'avt you', 'aria-hidden': 'true', text: 'A' });
    var face = [letter, h('span', { class: 'ps-t' }, nameEl, h('span', { class: 'ps-s' }, CB.logo('apify', 12), 'Apify account'))];
    return { nodes: face, name: function (name) { letter.textContent = String(name || 'A').trim().charAt(0).toUpperCase() || 'A'; } };
  }

  // Signed out: no menu, only the brand and the look controls in a slim top bar (shell.css).
  // `shell-ready` says that the buttons of the sidebar work (see shell.css).
  // This browser was signed in once: the next visit starts with the frame of the dashboard (boot.js).
  function remember(yes) { try { if (yes) localStorage.setItem('cb.frame', '1'); else localStorage.removeItem('cb.frame'); } catch (_) { /* The page starts without the frame then. */ } }
  function signedIn() { document.body.classList.add('is-in', 'shell-ready'); if (!CB.demo) remember(true); }
  function signedOut() {
    remember(false);
    clearProject(); CB.clear(crumbs); CB.clear(bottomSlot); setTools([]);
    document.body.classList.remove('is-in');
    document.body.classList.add('shell-ready');
  }

  CB.shell = { signedIn: signedIn, signedOut: signedOut, workspace: workspace, setInbox: setInbox, project: project, clearProject: clearProject, setTools: setTools, accountFace: accountFace, groups: GROUPS };
})();
