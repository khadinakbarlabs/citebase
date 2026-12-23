/* "Everything (JSON)": one file with all a project saved. Read in pages, because one answer can hold only a few MB.
   A page that cannot be read stops the download: a file named "everything" is never made with parts missing. */
(function () {
  'use strict';
  var CB = window.CB, h = CB.h;
  var MAX_PAGES = 2000, running = new Set();

  async function readAll(slug, work) {
    var records = {}, tooLarge = [], cursor = null;
    for (var page = 0; page < MAX_PAGES; page++) {
      var out = await work(slug, 'project_export', cursor ? { cursor: cursor } : {});
      Object.assign(records, out.records); tooLarge = tooLarge.concat(out.too_large || []);
      if (!out.next) return { records: records, tooLarge: tooLarge };
      if (out.next === cursor) break;
      cursor = out.next;
    }
    throw new Error('The project could not be read to the end.');
  }
  // The parts people look for first, under plain names. The same records stay in saved_records too.
  function build(d, all) {
    var records = all.records, names = Object.keys(records);
    var sites = names.filter(function (n) { return /^prospect\.[^.]+$/.test(n); }).map(function (n) {
      return Object.assign({}, records[n], { draft: records[n + '.draft'] || null });
    });
    var terms = ((records.onboarding || {}).terms || []).filter(function (t) { return t && t.selected; }).map(function (t) { return t.term; });
    return Object.assign({}, d, { keywords: terms, sites_to_contact: sites, saved_records: records },
      all.tooLarge.length ? { left_out_too_large: all.tooLarge } : {});
  }
  function save(slug, data) {
    var name = slug + '-citebase.json', url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    var a = h('a', { href: url, download: name });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    return name;
  }
  async function download(slug, d, btn) {
    if (CB.demo || !CB.hasProjectWork) { CB.toast('Downloaded ' + save(slug, d)); return; }
    if (running.has(slug)) return;
    running.add(slug);
    var account = CB.sessionId(), label = btn && btn.textContent;
    if (btn) { btn.disabled = true; btn.textContent = 'Collecting…'; } else CB.toast('Collecting everything saved for this project…', { tone: 'info' });
    try {
      var all = await readAll(slug, CB.work);
      if (account !== CB.sessionId()) return;
      var name = save(slug, build(d, all));
      if (all.tooLarge.length) CB.toast('Downloaded ' + name + ', without ' + all.tooLarge.length + ' very large record' + (all.tooLarge.length === 1 ? '' : 's') + '. The file lists them.', { tone: 'info', ms: 7000 });
      else CB.toast('Downloaded ' + name);
    } catch (e) {
      if (account === CB.sessionId()) CB.toast('The download stopped, so no file was made. Try again.', true);
    } finally {
      running.delete(slug);
      if (btn) { btn.disabled = false; btn.textContent = label; }
    }
  }
  CB.projectFile = { download: download, model: { readAll: readAll, build: build } };
})();
