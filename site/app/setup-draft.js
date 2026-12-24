/* The unfinished setup kept in this browser: the address, the report and every edit, until the project is saved or the
   setup is discarded. One draft per Apify account, so two people on one computer never see each other's.
   It holds public website facts and the person's own edits, never a token. session.js is the only file that touches
   lasting browser storage; the rules for what a draft may hold are in setup-report-model.js. */
(function () {
  'use strict';
  var CB = window.CB, known = { session: null, box: null };


  // The place for the signed-in account's draft, or null when the account cannot be named (then nothing is stored).
  async function find(session) {
    var name = await CB.whoami(), box = name ? await window.CitebaseSession.setupDraft(String(name).toLowerCase()) : null;
    if (!box && known.session === session) known = { session: null, box: null }; // Asked again the next time.
    return box && session === CB.sessionId() ? box : null;
  }
  // The account is asked for once: calls that overlap share the answer, so they also finish in the order they came.
  function place() {
    var session = CB.sessionId();
    if (CB.demo) return Promise.resolve(null);
    if (known.session !== session || !known.box) known = { session: session, box: find(session) };
    return known.box;
  }
  async function read() {
    var box = await place(), draft = box && CB.setupModel.unpack(box.read(), Date.now());
    if (box && !draft) box.clear();
    return draft || null;
  }
  // Whether the draft is safe in this browser. False: storage is full or blocked, and only the open window has it.
  async function keep(draft) {
    var box = await place();
    return !!box && box.write(CB.setupModel.pack(draft, Date.now()));
  }
  async function drop() {
    var box = await place();
    if (box) box.clear();
  }

  CB.setupDraft = { read: read, keep: keep, drop: drop };
})();
