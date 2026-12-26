/* "Everything (JSON)": one file with all a project saved, which project-load.js can load again. Read in pages, because
   one answer can hold only a few MB. A page that cannot be read stops the download: a file named "everything" is never
   made with parts missing. */
(function () {
  'use strict';
  var CB = window.CB, h = CB.h;
  var MAX_PAGES = 2000, running = new Set();
  var VERSION = 2; // 1 had no number: no do-not-contact list, and records over 3 MB were missing

  // A record too large for one answer comes in pieces. An older service does not know that word and names the record only.
  async function readAll(slug, work) {
    var records = {}, tooLarge = [], pieces = {}, cursor = null, whole = true;
    for (var page = 0; page < MAX_PAGES; page++) {
      var out;
      try { out = await work(slug, 'project_export', Object.assign(whole ? { pieces: true } : {}, cursor ? { cursor: cursor } : {})); }
      catch (e) {
        if (!whole || cursor || !/supported fields/i.test((e && (e.raw || e.message)) || '')) throw e;
        whole = false; continue;
      }
      if (out.piece) {
        var piece = out.piece, got = pieces[piece.name] = (pieces[piece.name] || []).concat(piece.text);
        if (got.length !== piece.number) throw new Error('A large record changed while it was read.');
        if (piece.number === piece.of) { records[piece.name] = JSON.parse(got.join('')); delete pieces[piece.name]; }
      }
      Object.assign(records, out.records); tooLarge = tooLarge.concat(out.too_large || []);
      if (!out.next) return { records: records, tooLarge: tooLarge };
      if (out.next === cursor) break;
      cursor = out.next;
    }
    throw new Error('The project could not be read to the end.');
  }
  function today() { var now = new Date(); return new Date(now - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10); }
  // The parts people look for first, under plain names. The same records stay in saved_records too.
  function build(d, all) {
    var own = all.records.meta, readable = own && typeof own === 'object' && !Array.isArray(own) && typeof own.project === 'string';
    // Without the project's own record the file could not be loaded again. The rest is still worth having back.
    var records = readable ? all.records : Object.assign({}, all.records, { meta: { project: d.project, brand: {} } });
    var names = Object.keys(records);
    var sites = names.filter(function (n) { return /^prospect\.[^.]+$/.test(n); }).map(function (n) {
      return Object.assign({}, records[n], { draft: records[n + '.draft'] || null });
    });
    var terms = ((records.onboarding || {}).terms || []).filter(function (t) { return t && t.selected; }).map(function (t) { return t.term; });
    return Object.assign({ backup_version: VERSION, saved_on: today() }, d,
      { keywords: terms, sites_to_contact: sites, saved_records: records },
      all.tooLarge.length ? { left_out_too_large: all.tooLarge } : {});
  }
  function save(slug, data) {
    var name = slug + '-citebase.json', url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    var a = h('a', { href: url, download: name });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    return name;
  }
  // The delete window also offers a file for a project whose own record cannot be read. Everything else in it is still there.
  function overview(slug) {
    return CB.history(slug, true).catch(function (e) {
      if (!/cannot be read, so it cannot be opened/.test((e && (e.raw || e.message)) || '')) throw e;
      return { project: slug };
    });
  }
  // Collects and saves the file: { name, left (records left out) }, or null when somebody else signed in meanwhile.
  async function collect(slug, d) {
    var account = CB.sessionId();
    var data = d || await overview(slug), all = await readAll(slug, CB.work);
    return account === CB.sessionId() ? { name: save(slug, build(data, all)), left: all.tooLarge.length } : null;
  }
  function without(left) { return left ? ', without ' + left + ' very large record' + (left === 1 ? '' : 's') + '. The file lists them.' : ''; }
  async function download(slug, d, btn) {
    if (CB.demo || !CB.hasProjectWork) { CB.toast('Downloaded ' + save(slug, d)); return; }
    if (running.has(slug)) return;
    running.add(slug);
    var account = CB.sessionId(), label = btn && btn.textContent;
    if (btn) { btn.disabled = true; btn.textContent = 'Collecting…'; } else CB.toast('Collecting everything saved for this project…', { tone: 'info' });
    try {
      var made = await collect(slug, d);
      if (made && made.left) CB.toast('Downloaded ' + made.name + without(made.left), { tone: 'info', ms: 7000 });
      else if (made) CB.toast('Downloaded ' + made.name);
    } catch (e) {
      if (account === CB.sessionId()) CB.toast('The download stopped, so no file was made. Try again.', true);
    } finally {
      running.delete(slug);
      if (btn) { btn.disabled = false; btn.textContent = label; }
    }
  }
  /* The offer inside the delete window. It says itself how the download went, and it never starts the delete.
     changed(): the download began or ended. Gives { el, busy(), lock(on) }. */
  function offer(slug, changed) {
    var going = false, locked = false, says = h('div', { class: 'del-status', role: 'status' });
    var btn = h('button', { type: 'button', class: 'btn ghost', text: 'Download a backup first', onclick: start });
    function show() { btn.disabled = going || locked; btn.textContent = going ? 'Collecting…' : 'Download a backup first'; }
    function say(text, bad) { CB.clear(says).appendChild(h('p', { class: bad ? 'form-err' : 'muted', role: bad ? 'alert' : null, text: text })); }
    async function start() {
      if (going || locked) return;
      going = true; show(); changed();
      say('Collecting everything saved for this project. A large project takes a minute.');
      try {
        var made = await collect(slug);
        if (made) say('Your browser saved ' + made.name + (without(made.left) || '.') + ' Check that it is in your downloads before you delete.');
      } catch (e) {
        say('The download stopped, so there is no backup file. Nothing was deleted. Try again.', true);
      } finally { going = false; show(); changed(); }
    }
    return { busy: function () { return going; }, lock: function (on) { locked = on; show(); },
      el: h('div', { class: 'del-backup' },
        h('p', { text: 'A backup file holds the questions, AI checks with their answers, site checks, to-dos, what you sell, contacts and drafts. You can load it again on the Projects page.' }),
        h('p', { class: 'muted', text: 'It does not hold app connections, automatic checks or public report links. It has your contacts’ email addresses, so keep it private.' }),
        btn, says) };
  }
  CB.projectFile = { download: download, offer: offer, model: { readAll: readAll, build: build, overview: overview, version: VERSION } };
})();
