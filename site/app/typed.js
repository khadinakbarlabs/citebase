/* What a person typed and did not save yet. It stays in this browser tab, per Apify account and per form, until it is
   saved, thrown away or a day old. So a closed window, Back, a reload, a redrawn page or a sign-in that ended loses no
   word. Password fields and fields marked data-private are never kept. session.js holds the place in the browser. */
(function () {
  'use strict';
  var CB = window.CB, h = CB.h;
  var KEEP_MS = 24 * 60 * 60 * 1000, MAX_FORMS = 30, MAX_TRIES = 3;
  var FIELDS = 'input, textarea, select', NOT_TYPED = ['password', 'file', 'button', 'submit', 'reset', 'hidden', 'search', 'image'];
  var forms = {}, box = null, session = null, opening = null, waiting = new Set();

  function fresh(all, now) {
    return Object.fromEntries(Object.entries(all && typeof all === 'object' ? all : {})
      .filter(function (e) { return e[1] && e[1].fields && now - e[1].at < KEEP_MS && now >= e[1].at - KEEP_MS; })
      .sort(function (a, b) { return b[1].at - a[1].at; }).slice(0, MAX_FORMS));
  }
  function write() { return !!box && (Object.keys(forms).length ? box.write(JSON.stringify(forms)) : (box.clear(), true)); }
  // Opened once per sign-in. Until the account's name is known, words are only kept in memory.
  function open() {
    if (CB.demo) return Promise.resolve();
    var now = CB.sessionId();
    if (session === now && opening) return opening;
    if (session !== null && session !== now) { forms = {}; box = null; }
    session = now;
    var mine = opening = CB.whoami().then(function (name) { return name ? window.CitebaseSession.typed(String(name).toLowerCase()) : null; })
      .then(function (place) {
        if (session !== now || opening !== mine) return;
        if (!place) { opening = null; return; } // asked again by the next form
        var before = {};
        try { before = JSON.parse(place.read() || '{}'); } catch (_) { /* Unreadable: nothing to bring back. */ }
        box = place;
        forms = Object.assign(fresh(before, Date.now()), forms);
        write();
        waiting.forEach(function (bring) { bring(); });
        waiting.clear(); // Forms made from now on find the place open; the page may drop the others.
      }).catch(function () { if (opening === mine) opening = null; });
    return opening;
  }

  function kept(key) { return (forms[key] && forms[key].fields) || null; }
  // tries: what was sent to be saved while its answer has not come yet (see trying below).
  function keep(key, fields, tries) {
    if (CB.demo) return false;
    tries = tries && tries.length ? tries : null;
    if ((!fields || !Object.keys(fields).length) && !tries) { drop(key); return true; }
    forms = fresh(Object.assign({}, forms, { [key]: Object.assign({ at: Date.now(), fields: fields || {} }, tries && { tries: tries }) }), Date.now());
    return write();
  }
  function drop(key) {
    if (!(key in forms)) return;
    forms = Object.assign({}, forms); delete forms[key];
    write();
  }
  // Everything of one project: its forms are all named "<project>/…".
  function dropProject(project) { Object.keys(forms).filter(function (key) { return key.indexOf(project + '/') === 0; }).forEach(drop); }
  // Signing out on purpose: the next person at this computer finds nothing. A sign-in that ended by itself keeps the words.
  function forget() {
    forms = {}; box = null; opening = null; session = null;
    if (window.CitebaseSession) window.CitebaseSession.forgetTyped();
  }

  // Whether this tab holds unsaved words at all, also after the sign-in ended: the sign-in page says so.
  function any() {
    if (CB.demo || !window.CitebaseSession) return false;
    return window.CitebaseSession.typedLeft().some(function (text) {
      try { return Object.keys(fresh(JSON.parse(text), Date.now())).length > 0; } catch (_) { return false; }
    });
  }

  /* ---------- one form ---------- */
  function ticks(field) { return field.type === 'checkbox' || field.type === 'radio'; }
  function valueOf(field) { return ticks(field) ? !!field.checked : String(field.value); }
  function nameOf(field) {
    var label = field.closest && field.closest('label');
    return field.getAttribute('data-typed') || field.getAttribute('name') || field.getAttribute('aria-label')
      || (label && label.firstElementChild && label.firstElementChild !== field && label.firstElementChild.textContent.trim()) || field.id || 'field';
  }
  function typedInto(field) {
    return NOT_TYPED.indexOf(field.type) < 0 && field.getAttribute('data-private') == null && !field.readOnly;
  }
  // Two fields of one name get a number, in the order of the page.
  function read(root) {
    var seen = {};
    return Array.from(root.querySelectorAll(FIELDS)).filter(typedInto).map(function (field) {
      var name = nameOf(field), n = seen[name] = (seen[name] || 0) + 1;
      return { name: ticks(field) && field.type === 'radio' ? name + '=' + field.value : n > 1 ? name + ' ' + n : name, field: field };
    });
  }
  /* guard(root, key, opts) looks after the fields inside root. Unsaved words of the same key come back by themselves.
     opts.note(el): where the line "Your unsaved text is back" goes; root's top unless given.
     Gives { changed(), saved(), discard(), stop() }: call saved() once the service confirmed the save.
     trying(what) notes what is being sent, before it is sent, and gives the way to take the note back once the service said
     no. tries() are the notes: saves nobody knows the end of, also from before a reload. */
  function guard(root, key, opts) {
    opts = opts || {};
    var account = CB.sessionId(), start = {}, line = null, done = false, tries = [];
    function mark() { start = {}; read(root).forEach(function (f) { start[f.name] = valueOf(f.field); }); }
    function differs() {
      return read(root).filter(function (f) { return !(f.name in start) ? valueOf(f.field) !== '' && valueOf(f.field) !== false : valueOf(f.field) !== start[f.name]; });
    }
    function remember() {
      if (done || account !== CB.sessionId()) return;
      var fields = {};
      differs().forEach(function (f) { fields[f.name] = { now: valueOf(f.field), was: f.name in start ? start[f.name] : null }; });
      keep(key, fields, tries);
    }
    function hush() { if (line) line.remove(); line = null; }
    function put(field, value) {
      for (var fold = field.closest && field.closest('details'); fold; fold = fold.parentElement && fold.parentElement.closest('details')) fold.open = true;
      if (ticks(field)) field.checked = !!value; else field.value = value;
      field.dispatchEvent(new Event('input', { bubbles: true }));
      field.dispatchEvent(new Event('change', { bubbles: true }));
    }
    function bring() {
      var words = kept(key);
      if (done || !words || account !== CB.sessionId()) return;
      tries = (forms[key].tries || []).concat(tries).slice(-MAX_TRIES);
      var moved = false, back = read(root).filter(function (f) {
        var w = words[f.name];
        return w && valueOf(f.field) === start[f.name] && w.now !== start[f.name]; // what is typed since is newer
      });
      back.forEach(function (f) {
        if (words[f.name].was !== null && words[f.name].was !== start[f.name]) moved = true;
        put(f.field, words[f.name].now);
      });
      // Every kept word is what is saved already, and no save is unconfirmed: nothing waits here any more.
      if (!tries.length && Object.keys(words).every(function (name) { return name in start && words[name].now === start[name]; })) { drop(key); return; }
      if (!back.length) return;
      hush();
      line = h('div', { class: 'typed-back', role: 'status' },
        h('span', { text: moved ? 'Your unsaved text is back. The saved text changed in the meantime.' : 'Your unsaved text is back.' }),
        h('button', { type: 'button', class: 'btn tiny ghost', text: 'Throw it away', onclick: discard }));
      if (opts.note) opts.note(line); else root.insertBefore(line, root.firstChild);
    }
    function discard() {
      var was = start;
      read(root).forEach(function (f) { if (f.name in was && valueOf(f.field) !== was[f.name]) put(f.field, was[f.name]); });
      tries = []; drop(key); hush();
    }
    function stop() { done = true; waiting.delete(bring); root.removeEventListener('input', remember); root.removeEventListener('change', remember); }
    mark();
    root.addEventListener('input', remember); root.addEventListener('change', remember);
    if (!CB.demo) {
      if (!box || session !== CB.sessionId()) waiting.add(bring);
      bring(); open();
    }
    return {
      changed: function () { return !done && differs().length > 0; },
      saved: function () {
        if (account !== CB.sessionId()) return;
        // The answer came after this form was closed. The same form may be open again with newer words: those stay kept.
        var here = Object.fromEntries(read(root).map(function (f) { return [f.name, valueOf(f.field)]; }));
        if (done && Object.entries(kept(key) || {}).some(function (e) { return e[1].now !== here[e[0]]; })) return;
        mark(); tries = []; drop(key); hush();
      },
      trying: function (what) {
        tries = tries.concat([what]).slice(-MAX_TRIES); remember();
        return function () { tries = tries.filter(function (one) { return one !== what; }); remember(); };
      },
      tries: function () { return tries.slice(); },
      discard: discard, stop: stop
    };
  }

  CB.typed = { guard: guard, keep: keep, kept: kept, drop: drop, dropProject: dropProject, any: any, forget: forget, ready: open };
})();
