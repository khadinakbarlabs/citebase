/* Set the light appearance before the page paints, including on a return from Apify. */
(function () {
  'use strict';
  // Citebase is light only. A dark choice saved by an older version is cleared so it cannot come back.
  document.documentElement.dataset.theme = 'light';
  try { localStorage.removeItem('citebase.appearance'); } catch { /* Storage is optional. */ }
})();

/* Dashboard look preferences (accent, spacing, tips, hidden overview blocks), applied before paint.
   This browser's copy stays here; app/customize.js only calls window.CitebasePrefs. A signed-in dashboard also
   keeps them in the visitor's Apify account (app/account-settings.js); this file never calls anything. */
(function () {
  'use strict';
  const key = 'citebase.prefs';
  const root = document.documentElement;
  const accents = ['violet', 'blue', 'teal', 'rose', 'graphite'];
  const blocks = ['journey', 'charts'];
  function fresh() { return { accent: 'violet', density: 'comfortable', tips: false, hide: [], projects: 'cards', view: 'simple', viewAsked: false, setupHidden: [], resultSeen: [] }; }
  // Projects whose first-week card the user hid (app/setup-card.js) and whose first-result screen was seen
  // (app/first-result.js). Project names only, nothing else.
  const SLUG = /^[a-z0-9][a-z0-9-]{1,39}$/;
  function slugs(list) { return Array.isArray(list) ? list.filter(function (k) { return typeof k === 'string' && SLUG.test(k); }).slice(-200) : []; }
  function clean(saved) {
    const s = saved && typeof saved === 'object' ? saved : {};
    return {
      accent: accents.includes(s.accent) ? s.accent : 'violet',
      density: s.density === 'compact' ? 'compact' : 'comfortable',
      tips: s.tips === true,
      hide: Array.isArray(s.hide) ? s.hide.filter(function (k) { return blocks.includes(k); }) : [],
      projects: s.projects === 'table' ? 'table' : 'cards',
      // Simple view (the default) or Full view for people who run many projects.
      // viewAsked: the one-time Full view suggestion was answered.
      view: s.view === 'full' ? 'full' : 'simple',
      viewAsked: s.viewAsked === true,
      setupHidden: slugs(s.setupHidden),
      resultSeen: slugs(s.resultSeen)
    };
  }
  function read() {
    try { return clean(JSON.parse(localStorage.getItem(key) || '{}')); } catch { return fresh(); }
  }
  // When this browser's copy last changed, and which account it belongs to (a short tag, '' for nobody yet).
  function readMark() {
    try {
      const s = JSON.parse(localStorage.getItem(key) || '{}');
      return { changedAt: Number.isSafeInteger(s.changedAt) && s.changedAt > 0 ? s.changedAt : 0,
        account: /^(?:[a-f0-9]{16}|unknown)$/.test(s.account) ? s.account : '' };
    } catch { return { changedAt: 0, account: '' }; }
  }
  function equal(a, b) { return JSON.stringify(a) === JSON.stringify(b); }
  function store() {
    try { localStorage.setItem(key, JSON.stringify(Object.assign({}, prefs, mark))); } catch { /* Keep this tab's choice. */ }
  }
  // A look chosen in the sample stays in this browser: it is not a newer choice for anyone's account.
  const sample = typeof location !== 'undefined' && /[?&]demo=1(?:&|$)/.test(location.search || '');
  let prefs = read(), mark = readMark();
  function apply() {
    root.dataset.accent = prefs.accent;
    root.dataset.density = prefs.density;
    root.dataset.view = prefs.view;
    root.dataset.tips = prefs.tips ? 'on' : 'off';
    root.dataset.hide = prefs.hide.join(' ');
  }
  apply();
  window.CitebasePrefs = {
    get: function () { return clean(prefs); },
    set: function (next) {
      const wanted = clean(next);
      if (equal(wanted, prefs)) return;
      prefs = wanted; apply();
      // Always later than the copy it replaces, even when this device's clock is behind.
      if (!sample) mark = { changedAt: Math.max(Date.now(), mark.changedAt + 1), account: mark.account };
      store();
      if (!sample && window.dispatchEvent) window.dispatchEvent(new Event('citebase-prefs'));
    },
    reset: function () { this.set(fresh()); },
    // For app/account-settings.js: this copy with its mark, and taking over the account's copy.
    record: function () { return { prefs: clean(prefs), changedAt: mark.changedAt, account: mark.account }; },
    own: function (account) {
      mark = { changedAt: mark.changedAt, account: account };
      try { if (localStorage.getItem(key) !== null) store(); } catch { /* Storage is optional. */ }
    },
    adopt: function (next, changedAt, account) {
      const wanted = clean(next), changed = !equal(wanted, prefs);
      if (!changed && mark.changedAt === changedAt && mark.account === account) return false;
      prefs = wanted; mark = { changedAt: changedAt, account: account };
      if (changed) apply();
      store();
      return changed;
    },
    fresh: function () { return fresh(); }
  };
  window.addEventListener('storage', function (event) {
    if (event.key === key || event.key === null) { prefs = read(); mark = readMark(); apply(); }
  });
})();

/* The dashboard page starts with its menu in place (`is-in` in app/index.html). Somebody who was not signed in in this
   browser before gets it without the menu from the first moment, so the sign-in page does not jump into its place. The body
   is there a moment later than this script, and before anything is painted. app/shell.js says when somebody is signed in.
   All that is kept is a "1": no name and nothing of the sign-in. */
(function () {
  'use strict';
  const key = 'cb.frame';
  function wasHere() {
    try { return /[?&](?:demo|code|signin)=/.test(location.search) || !!localStorage.getItem(key) || !!sessionStorage.getItem('cb.t'); } catch { return true; }
  }
  window.CitebaseFrame = { remember: function (yes) {
    try { if (yes) localStorage.setItem(key, '1'); else localStorage.removeItem(key); } catch { /* The page starts without the menu then. */ }
  } };
  if (!window.MutationObserver || wasHere()) return;
  const body = new MutationObserver(function () { if (document.body) { document.body.classList.remove('is-in'); body.disconnect(); } });
  body.observe(document.documentElement, { childList: true });
})();
