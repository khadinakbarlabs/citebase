/* Project menu: 7 pages, each holding one or more of the older sections.
   Old links (#/p/<slug>/overview, /todo, /questions, ...) still work: resolve() maps them to the new page and section.
   Section keys are the older tab keys, so each section keeps its own view code and saved links. */
(function () {
  'use strict';
  var CB = window.CB = window.CB || {};

  function pages(projectWork) {
    var list = [
      { key: 'home', label: 'Home', icon: 'overview', sections: [['home', 'This week'], ['todo', 'To-do']] },
      { key: 'answers', label: 'AI answers', icon: 'answers', sections: [['answers', 'AI answers'], ['questions', 'Questions']]
        .concat(projectWork ? [['competitors', 'Competitors'], ['evidence', 'Findings']] : []) },
      { key: 'google', label: 'Google', icon: 'search', sections: [['search', 'Search'], ['traffic', 'Traffic']]
        .concat(projectWork ? [['keywords', 'Keywords']] : []) },
      { key: 'site', label: 'Site fixes', icon: 'site', sections: [['site', 'Site fixes']] },
      { key: 'outreach', label: 'Outreach', icon: 'outreach', sections: projectWork ? [['outreach', 'Outreach']] : [] },
      { key: 'reports', label: 'Reports', icon: 'results', group: 'more', sections: [['reports', 'Reports']] },
      // The first tab is the "All settings" list; `home` is the section the bare Settings address still opens.
      { key: 'settings', label: 'Settings', icon: 'setup', group: 'more', home: projectWork ? 'setup' : 'connections',
        sections: [['all', 'All settings']].concat(projectWork ? [['setup', 'Project setup']] : [])
          .concat([['connections', 'Connections'], ['schedules', 'Automatic checks'], ['assistants', 'AI assistants']]) }
    ];
    return list.filter(function (page) { return page.sections.length; });
  }
  // Older tab names that are not a section any more.
  var ALIASES = { overview: 'home', actions: 'todo' };

  function make(projectWork) {
    var list = pages(projectWork);
    function page(key) { return list.find(function (p) { return p.key === key; }) || null; }
    function owner(section) {
      return list.find(function (p) { return p.sections.some(function (s) { return s[0] === section; }); }) || null;
    }
    function hasSection(p, key) { return !!p && p.sections.some(function (s) { return s[0] === key; }); }
    // The section a page opens on when the address names none.
    function opening(p) { return p.home || p.sections[0][0]; }
    // Canonical hash path for a page and section. The first section of a page has no extra segment.
    function path(slug, pageKey, section) {
      var p = page(pageKey) || list[0], s = hasSection(p, section) ? section : opening(p);
      return '#/p/' + encodeURIComponent(slug) + '/' + p.key + (s === opening(p) ? '' : '/' + s);
    }
    // Reads the two path parts after the project slug. Returns the page and section to show, and
    // `moved` when the address is an older or partial one that should be replaced by the canonical path.
    function resolve(first, second) {
      var key = ALIASES[first] || first || 'home';
      var p = page(key), section;
      if (p) section = hasSection(p, second) ? second : opening(p);
      else {
        p = owner(key);
        if (!p) {
          // A section this workspace does not offer (for example Outreach without project work).
          var fallback = { setup: 'settings', competitors: 'answers', evidence: 'answers', outreach: 'home', keywords: 'google' }[key];
          p = page(fallback) || list[0];
          section = opening(p);
        } else section = key;
      }
      var canonical = p.key + (section === opening(p) ? '' : '/' + section);
      var given = (first || '') + (second ? '/' + second : '');
      return { page: p, section: section, label: labelOf(p, section), moved: given !== canonical, canonical: canonical };
    }
    function labelOf(p, section) {
      var s = p.sections.find(function (x) { return x[0] === section; });
      return s ? s[1] : p.label;
    }
    // Link to an older tab key or a page key, keeping an optional query such as ?record=…
    function href(slug, key, query) {
      var at = String(key || '').indexOf('?');
      if (at >= 0) { query = query || key.slice(at + 1); key = key.slice(0, at); }
      var r = resolve(key);
      return '#/p/' + encodeURIComponent(slug) + '/' + r.canonical + (query ? (query.charAt(0) === '?' ? query : '?' + query) : '');
    }
    // For a full hash: the new address when it is an older project address, else null. Keeps ?record=… and other details.
    var PROJECT = /^#\/p\/([^/?]+)(?:\/(\w+))?(?:\/(\w+))?\/?(\?.*)?$/;
    function redirect(hash) {
      var m = PROJECT.exec(hash || '');
      if (!m) return null;
      var r = resolve(m[2], m[3]);
      return r.moved ? '#/p/' + m[1] + '/' + r.canonical + (m[4] || '') : null;
    }
    return { pages: list, page: page, first: opening, resolve: resolve, href: href, path: path, redirect: redirect };
  }
  CB.navMap = make;
  CB.nav = make(CB.hasProjectWork !== false);
})();
