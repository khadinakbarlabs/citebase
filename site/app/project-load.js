/* "Load a backup": a project comes back from the file that project-file.js makes. The file is read in this browser and shown
   first. Only then it goes to the service, in parts, because one request holds 2 MB. The service checks every part and shows
   the project once all of it is there, so a load that stops leaves nothing on the page, and the same file goes on. */
(function () {
  'use strict';
  var CB = window.CB, h = CB.h;
  var MAX_FILE = 200 * 1024 * 1024, PART_BYTES = 1200000, PART_RECORDS = 64, PIECE = 400000, MAX_PIECES = 40, MAX_PARTS = 600;
  var WAITS = [1500, 4000, 9000]; // before a part is sent again
  var WRONG = 'This is not a Citebase project file, or it is damaged. Choose the file that ends in “-citebase.json”.';
  var SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

  /* ---------- the file ---------- */
  function plainObject(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
  /* What a file holds: { slug, name, about, records, questions, checks, savedOn, changedOn, missing, oldFile }.
     Throws an Error whose message the window shows. */
  function read(text) {
    var file = null;
    try { file = JSON.parse(text); } catch (_) { /* Said below. */ }
    var records = plainObject(file) && file.saved_records, about = plainObject(records) && records.meta;
    if (!plainObject(about) || typeof about.project !== 'string') throw new Error(WRONG);
    var version = file.backup_version === undefined ? 1 : file.backup_version;
    if (typeof version !== 'number') throw new Error(WRONG);
    if (version > CB.projectFile.model.version) throw new Error('This file was made by a newer version of Citebase. Reload this page, then choose the file again.');
    // A file without a number names the rivals as they are now only at its top.
    var brand = version === 1 && plainObject(file.brand) ? file.brand : plainObject(about.brand) ? about.brand : {};
    about = Object.assign({}, about, { brand: brand });
    var names = Object.keys(records), text_ = function (v) { return typeof v === 'string' ? v.split(/\s+/).join(' ').trim() : ''; };
    return { slug: about.project, name: (text_(about.label) || text_(brand.name) || about.project).slice(0, 80), about: about, records: records,
      questions: Array.isArray(records.panel) ? records.panel.length : 0,
      checks: names.filter(function (n) { return /^runs\.[^.]+$/.test(n); }).length,
      savedOn: day(file.saved_on), changedOn: day(about.updated), missing: Array.isArray(file.left_out_too_large) ? file.left_out_too_large.length : 0,
      oldFile: version === 1 && !records['do-not-contact'] && names.some(function (n) { return /^prospect\.[a-f0-9]{64}$/.test(n); }) };
  }
  function day(v) { return /^\d{4}-\d{2}-\d{2}$/.test(v || '') ? v : ''; }
  function count(n, one, many) { return n + ' ' + (n === 1 ? one : many); }
  function facts(file) {
    return [count(file.questions, 'question', 'questions'), count(file.checks, 'AI check', 'AI checks'),
      file.savedOn ? 'saved on ' + CB.day(file.savedOn) : file.changedOn ? 'last changed on ' + CB.day(file.changedOn) : ''].filter(Boolean).join(', ');
  }
  // The project gets its own address back when that is unused, otherwise the next number behind it.
  function place(file, taken) {
    var base = SLUG.test(file.slug) && file.slug.length >= 3 && file.slug.length <= 40 ? file.slug : 'project', slug = base;
    for (var n = 2; taken.indexOf(slug) >= 0; n++) slug = base.slice(0, 40 - String(n).length - 1).replace(/-+$/, '') + '-' + n;
    return slug;
  }

  /* ---------- the parts ---------- */
  function bytes(text) { return new Blob([text]).size; }
  // One entry per request: { names: [...] } or { name, from, to, number, of }. A record nobody can send is counted in `over`.
  function plan(records) {
    var parts = [], over = 0, open = null, used = 0;
    Object.keys(records).filter(function (n) { return n !== 'meta'; }).forEach(function (name) {
      var text = JSON.stringify(records[name]), size = bytes(text) + name.length + 8;
      if (size > PART_BYTES) {
        var cuts = [0];
        while (cuts[cuts.length - 1] < text.length) {
          var end = Math.min(cuts[cuts.length - 1] + PIECE, text.length);
          if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1])) end--; // never through the middle of a character
          cuts.push(end);
        }
        if (cuts.length - 1 > MAX_PIECES) { over++; return; }
        cuts.slice(1).forEach(function (to, i) { parts.push({ name: name, from: cuts[i], to: to, number: i + 1, of: cuts.length - 1 }); });
        return;
      }
      if (!open || used + size > PART_BYTES || open.names.length >= PART_RECORDS) { open = { names: [] }; used = 0; parts.push(open); }
      open.names.push(name); used += size;
    });
    return { parts: parts.length ? parts : [{ names: [] }], over: over };
  }
  function content(part, records) {
    if (part.names) return { records: Object.fromEntries(part.names.map(function (n) { return [n, records[n]]; })) };
    return { piece: { name: part.name, number: part.number, of: part.of, text: JSON.stringify(records[part.name]).slice(part.from, part.to) } };
  }
  // The same file into the same place always has the same number, so a load goes on where it stopped, also after a reload.
  async function idOf(slug, text) {
    var hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(slug + '\n' + text));
    return Array.from(new Uint8Array(hash)).slice(0, 16).map(function (b) { return b.toString(16).padStart(2, '0'); }).join('');
  }
  // A refusal with a reason stays a refusal. A lost line, a busy moment or a server that stopped is worth another try.
  function worthATry(e) { var s = e && e.status; return !(e && e.expired) && (s ? s === 429 || s >= 500 : !(e && e.raw)); }
  function wait(ms) { return new Promise(function (done) { setTimeout(done, ms); }); }
  /* Sends everything. o: { slug, id, name, file, plan, work, stopped(), progress(share), wait }. Gives the last answer. */
  async function send(o) {
    async function ask(data) {
      for (var again = 0; ; again++) {
        if (o.stopped()) throw new Error('stopped');
        try { return await o.work(o.slug, 'project_restore', Object.assign({ id: o.id }, data)); }
        catch (e) {
          if (o.stopped() || again >= WAITS.length || !worthATry(e)) throw e;
          await (o.wait || wait)(WAITS[again]);
        }
      }
    }
    var parts = o.plan.parts, begun = await ask({ step: 'begin', parts: parts.length, name: o.name, about: o.file.about });
    var there = new Set(begun.received || []), done = begun;
    for (var round = 0; round < 3; round++) {
      for (var i = 0; !begun.done && i < parts.length; i++) {
        if (there.has(i + 1)) continue;
        o.progress(there.size / parts.length);
        await ask(Object.assign({ step: 'part', number: i + 1 }, content(parts[i], o.file.records)));
        there.add(i + 1);
      }
      o.progress(1);
      done = await ask({ step: 'finish' });
      if (done.done) return done;
      (done.missing || []).forEach(function (n) { there.delete(n); }); // two windows can cross: the service says what it lacks
    }
    throw new Error('Citebase did not get the whole file. Try again.');
  }
  // {'contacts': 2, 'to-dos': 1} from the service, in words.
  function leftOut(counts, over) {
    var all = Object.entries(counts || {}).map(function (e) { return e[0] + ' (' + e[1] + ')'; });
    if (over) all.push('very large records (' + over + ')');
    return all.join(', ');
  }
  // An older service does not know this yet: the website and the service go live some minutes apart.
  function why(e) {
    var raw = (e && (e.raw || e.message)) || '';
    if (/set 'operation' to one of/i.test(raw)) return 'Loading a backup is not ready on your account yet. Try again in a few minutes.';
    if (e && e.raw && (!e.status || e.status === 400)) return e.message;
    var known = CB.explainError(e);
    return known.kind === 'other' && e && e.message ? e.message : known.title + '. ' + known.hint;
  }

  /* ---------- the window ---------- */
  // opened(slug): goes to the project. changed(): draws the list of projects again.
  function open(list, opened, changed) {
    var state = 'choose', file = null, text = '', stop = false, target = null, planned = null, turn = 0;
    var picker = h('input', { type: 'file', accept: '.json,application/json', hidden: true, onchange: picked });
    picker.addEventListener('cancel', function (e) { e.stopPropagation(); }); // no file chosen: only the window itself may close the window
    var body = h('div', { class: 'form load-form' }), error = h('div', { class: 'load-error', role: 'alert' });
    var d = CB.flows.dialog('Load a backup', h('div', {}, picker, body, error),
      [{ label: 'Cancel', ghost: true }, { label: 'Choose a file', onclick: function () { if (state === 'done') show(); else if (state === 'ready') start(); else if (state === 'choose') picker.click(); } }],
      { leave: leave });
    d.el.classList.add('load-window');
    var cancel = d.foot.children[0], main = d.foot.children[1];
    d.el.addEventListener('close', function () { end(); });
    window.addEventListener('beforeunload', warn);
    function warn(e) { if (state === 'loading') { e.preventDefault(); e.returnValue = ''; } }
    // What arrived of a file that nobody goes on with is removed. If that fails, the next load does it: it is never shown.
    // The service may have finished just before. Gives 'none', 'added' or 'unknown' when it gave no answer.
    async function drop() {
      var was = target;
      target = null;
      if (!was) return 'none';
      try {
        var left = await CB.work(was.slug, 'project_restore', { step: 'cancel', id: was.id });
        if (left.cancelled) return 'none';
        return ((await CB.history('', true)).projects || []).some(function (p) { return p.project === was.slug; }) ? 'added' : 'none';
      } catch (_) { return 'unknown'; }
    }
    // Says how a load that nobody goes on with ended, once that is known. wasLoading: the person is waiting to hear it.
    async function sayEnd(wasLoading) {
      var account = CB.sessionId(), how = await drop();
      if (account !== CB.sessionId()) return;
      if (how === 'added') { CB.toast('The project was already added. You find it on your list.', { tone: 'info', ms: 9000 }); CB.refresh(); changed(); }
      else if (wasLoading && how === 'none') CB.toast('Loading stopped. No project was added.', { tone: 'info' });
      else if (wasLoading) CB.toast('Citebase did not answer. It is not known whether the project was added. Look at your list of projects in a minute.', true);
    }
    // Closed by a link, Back, Cancel or "Stop loading".
    function end() {
      window.removeEventListener('beforeunload', warn);
      if (state === 'closed' || state === 'done') return;
      var wasLoading = state === 'loading';
      state = 'closed'; stop = true;
      sayEnd(wasLoading);
    }
    function say(message) { CB.clear(error); if (message) error.appendChild(h('p', { class: 'form-err', text: message })); }
    function draw(parts, label) { CB.clear(body); parts.forEach(function (el) { if (el) body.appendChild(el); }); main.textContent = label; main.disabled = false; main.hidden = false; }
    // Still open: on the page and not closed. A closed window stays on the page for a moment while it fades.
    function shown() { return d.el.isConnected && d.el.open !== false; }
    function choose() {
      state = 'choose';
      draw([h('p', { text: 'Choose the file that Export or the delete window gave you. It is added as a new project. Your other projects stay as they are.' })], 'Choose a file');
    }
    async function picked() {
      var given = picker.files && picker.files[0], mine = ++turn;
      picker.value = '';
      if (!given) return;
      say(''); main.disabled = true; main.textContent = 'Reading the file…';
      try {
        if (!given.size) throw new Error('This file is empty. Choose another one.');
        if (given.size > MAX_FILE) throw new Error('This file is too large to load here.');
        var words = await given.text();
        if (mine !== turn || !shown()) return;
        file = read(words); text = words; planned = plan(file.records);
        if (planned.parts.length > MAX_PARTS) throw new Error('This file is too large to load here.');
        await sayEnd(false);
        if (mine !== turn || !shown()) return;
        preview();
      } catch (e) {
        if (mine !== turn || !shown()) return;
        if (!(e instanceof Error) || e.name === 'NotReadableError') e = new Error('Your browser could not read this file. Choose it again.');
        file = null; choose(); say(e.message);
      }
    }
    function preview() {
      state = 'ready';
      var there = list.some(function (p) { return p.project === file.slug; });
      var input = h('input', { type: 'text', maxlength: '80', autocomplete: 'off' });
      input.value = there ? file.name.slice(0, 71) + ' (backup)' : file.name;
      input.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); start(); } });
      file.input = input;
      draw([h('div', { class: 'load-preview' }, h('strong', { text: file.name }), h('p', { text: facts(file) })),
        there ? h('p', { text: 'This project is still on your list. The backup is added beside it as a second project.' }) : null,
        h('label', { class: 'field' }, h('span', { text: 'Project name' }), input),
        file.missing || planned.over ? h('p', { text: count(file.missing + planned.over, 'very large record is', 'very large records are') + ' not in this file or cannot be loaded.' }) : null,
        file.oldFile ? h('p', { text: 'This older file does not hold your do-not-contact list. Check that list before you write to anyone.' }) : null,
        h('p', { class: 'muted', text: 'Automatic checks, connected apps and public report links do not come back: set them up again in the project. Emails you approved ask for your yes again.' }),
        h('button', { type: 'button', class: 'btn link load-other', text: 'Choose another file', onclick: function () { picker.click(); } })], 'Load project');
      main.focus();
    }
    // The load as named steps with the time so far, as every long wait shows them (CB.jobSteps). share: how much of the
    // file is sent, 0 to 1; before the first part goes, the place for the project is made ready.
    function steps() {
      var began = Date.now(), share = null;
      function rows() {
        var sent = share === 1;
        return [{ label: 'Get the project ready', state: share == null ? 'now' : 'done' },
          { label: 'Load the file', state: share == null ? 'todo' : sent ? 'done' : 'now', share: share || 0, note: share == null ? '' : null },
          { label: 'Check that everything arrived', state: sent ? 'now' : 'todo' }];
      }
      var job = CB.jobSteps({ steps: rows(), elapsed: 0, small: true });
      var clock = setInterval(function () { if (job.el.isConnected && state === 'loading') job.set({ elapsed: Date.now() - began }); else clearInterval(clock); }, 1000);
      return { el: job.el, set: function (now) { share = now; job.set({ steps: rows() }); } };
    }
    async function start() {
      if (state !== 'ready') return;
      var name = file.input.value.split(/\s+/).join(' ').trim(), shown;
      if (!name) { say('Give the project a name.'); file.input.focus(); return; }
      state = 'loading'; stop = false; say(''); shown = steps();
      draw([h('p', { role: 'status', text: 'Loading ' + name + '. Keep this window open.' }), shown.el], 'Load project');
      main.hidden = true; cancel.textContent = 'Stop loading';
      try {
        if (!target) { // pressed again after an error, the same load goes on
          list = (await CB.history('', true)).projects || [];
          var slug = place(file, list.map(function (p) { return p.project; })), id = await idOf(slug, text);
          if (stop) return;
          target = { slug: slug, id: id };
        }
        var done = await send({ slug: target.slug, id: target.id, name: name, file: file, plan: planned, work: CB.work, stopped: function () { return stop; },
          progress: function (share) { shown.set(share); } });
        if (stop) return;
        finished(done, name);
      } catch (e) {
        if (stop) return;
        if (/already exists/.test(why(e))) target = null;
        preview(); file.input.value = name;
        cancel.textContent = 'Cancel';
        say(why(e));
      }
    }
    function finished(done, name) {
      var gone = leftOut(done.left_out, planned.over);
      state = 'done'; CB.refresh();
      if (!gone) { show(); CB.toast(name + ' is back'); return; }
      draw([h('p', { role: 'status', text: name + ' is back. Some parts of the file were damaged and were left out: ' + gone + '.' })], 'Open the project');
      cancel.hidden = true; main.focus();
    }
    function show() { var slug = target.slug; d.close(); opened(slug); }
    // Esc, X and Cancel. While it loads they ask once.
    function leave(close) {
      if (state === 'done') { show(); return; }
      if (state !== 'loading') { close(); return; }
      if (cancel.dataset.sure) { end(); close(); return; }
      cancel.dataset.sure = '1'; cancel.textContent = 'Yes, stop loading';
      say('Stop loading? What was loaded so far is removed. Your file stays as it is.');
      setTimeout(function () { delete cancel.dataset.sure; if (state === 'loading') { cancel.textContent = 'Stop loading'; say(''); } }, 6000);
    }
    choose(); main.focus();
  }

  /* The quiet entry beside "New project". list: the projects on the page. changed(): draws them again. */
  function entry(list, current, changed) {
    if (CB.demo || !CB.hasProjectWork) return null;
    return h('button', { type: 'button', class: 'btn ghost load-entry', text: 'Load a backup', onclick: function () {
      if (current()) open(list, function (slug) { location.hash = CB.nav.href(slug, 'home'); }, changed);
    } });
  }
  CB.projectLoad = { entry: entry, open: open, model: { read: read, facts: facts, place: place, plan: plan, content: content, send: send, idOf: idOf, leftOut: leftOut, why: why } };
})();
