/* The receipt of a started AI check: which runs Apify accepted and whether their results are saved yet.
   It is kept with the project in the visitor's own Apify account, so a closed tab, another browser or another device
   can show the same progress and finish the import. This tab keeps a fast copy in sessionStorage.
   Results are imported only while a dashboard is open. A start is never repeated from here. */
(function () {
  'use strict';
  var CB = window.CB, J = CB.checkJob = {};
  var STORE = 'cb.pending';
  var ACTIVE_MS = 120000;     // a step recorded this recently may still be running in another tab or device
  var KNOWN_MS = 60000;       // how long an answer that needs no action is trusted before it is read again
  var MAX_RUNS = 20;          // one import reads at most this many runs
  var ENDED = ['SUCCEEDED', 'FAILED', 'ABORTED', 'TIMED-OUT'];
  var NOTHING = /^(Those datasets are empty|None of the \d+ items could be imported)/;   // import_ai_results: runs without one answer
  var ALREADY = /^These results are already in this round: ([^.]+)\. Nothing was added/;
  var starting = J.starting = new Set(), watching = J.watching = new Map(), known = new Map();
  J.MAX_RUNS = MAX_RUNS;

  /* ---------- this tab's copy ---------- */
  function pending() { try { return JSON.parse(sessionStorage.getItem(STORE) || '[]'); } catch (e) { return []; } }
  function same(a, b) { return a.project === b.project && a.at === b.at; }
  function remember(job) {
    sessionStorage.setItem(STORE, JSON.stringify(pending().filter(function (j) { return j.project !== job.project; }).concat([job])));
  }
  function forget(job) {
    sessionStorage.setItem(STORE, JSON.stringify(pending().filter(function (j) { return !same(j, job); })));
  }
  function mine(project) { return pending().find(function (j) { return j.project === project; }) || null; }
  function key(project) { return CB.sessionId() + '/' + project; }
  function here(account, job) { return account === CB.sessionId() && pending().some(function (j) { return same(j, job); }); }
  J.pending = pending; J.remember = remember; J.forget = forget; J.mine = mine; J.key = key;
  J.forgetProject = function (project) {
    known.delete(key(project));
    sessionStorage.setItem(STORE, JSON.stringify(pending().filter(function (j) { return j.project !== project; })));
  };

  /* ---------- the copy in the visitor's Apify account ---------- */
  // Sample projects and a history-only service have no saved receipt; they keep the tab's copy only.
  function kept() { return !CB.demo && !!CB.hasProjectWork; }
  J.kept = kept;
  function toRecord(job) {
    return { at: job.at, round: job.round, append: !!job.append, runs: job.runs.slice(),
      start_state: job.startState || null, import_state: job.importState || null };
  }
  function fromReply(project, reply) {
    if (!reply || !reply.job) return null;
    var r = reply.job, job = { project: project, round: r.round, append: r.append, runs: r.runs, at: r.at,
      rev: reply.revision, seen: Date.now() - (reply.age_s || 0) * 1000 };
    if (r.start_state) job.startState = r.start_state;
    if (r.import_state) job.importState = r.import_state;
    return job;
  }
  function equal(record, job) { return JSON.stringify(record) === JSON.stringify(toRecord(job)); }
  J.active = function (job) { return !!job.seen && Date.now() - job.seen < ACTIVE_MS; };
  // The service said no in words. Anything else (no answer, a gateway error) leaves the outcome unknown.
  function refused(e) { return !!e.raw && (!e.status || e.status === 400); }

  function read(project) {
    var id = key(project);
    return CB.work(project, 'check_job_get', {}).then(function (reply) {
      known.set(id, { at: Date.now(), reply: reply });
      return reply;
    }, function (e) {
      // A Citebase service that is one version behind has no saved receipts yet, so there is nothing to show.
      if (/^Set 'operation' to one of/.test(e.raw || '')) return { job: null, revision: 0 };
      throw e;
    });
  }
  function put(job) {
    known.delete(key(job.project));
    var data = { job: toRecord(job) };
    if (job.rev) data.expected_revision = job.rev;
    return CB.work(job.project, 'check_job_save', data);
  }
  // The answer to a save was lost. Read the receipt: it either holds this step, or the step is sent once more.
  async function settle(job, error) {
    if (refused(error)) throw error;
    var now = await read(job.project);
    if (now.job && equal(now.job, job)) return Object.assign({ saved: true }, now);
    if ((now.revision || 0) === (job.rev || 0) || (!now.job && !job.rev)) return put(job);
    return Object.assign({ saved: false }, now);
  }
  function accept(job, reply) {
    if (reply.saved) { job.rev = reply.revision; job.seen = Date.now(); delete job.unsaved; remember(job); }
    return reply;
  }
  // Saves one step. {saved: false, job} means another tab or device holds a different receipt.
  J.save = async function (job) {
    var account = CB.sessionId();
    remember(job);
    if (!kept()) return { saved: true };
    var reply;
    try { reply = await put(job); }
    catch (e) { if (account !== CB.sessionId()) throw e; reply = await settle(job, e); }
    if (account !== CB.sessionId()) throw new Error('signed out');
    return accept(job, reply);
  };
  // Removes the receipt everywhere. false means the check moved on somewhere else and its newer receipt was kept.
  J.clear = async function (job) {
    var account = CB.sessionId();
    if (kept()) {
      known.delete(key(job.project));
      var reply = await CB.work(job.project, 'check_job_clear', { at: job.at, expected_revision: job.rev || 0 });
      if (account !== CB.sessionId()) return false;
      if (!reply.cleared && reply.job) { remember(fromReply(job.project, reply)); return false; }
    }
    forget(job);
    return true;
  };
  // Nothing was started: take back a receipt whose save failed or that is no longer wanted.
  J.withdraw = async function (job) {
    forget(job);
    if (!kept()) return;
    var now = await read(job.project);
    if (now.job && now.job.at !== job.at) return;
    await CB.work(job.project, 'check_job_clear', { at: job.at, expected_revision: now.revision || 0 });
    known.delete(key(job.project));
  };
  J.adopt = function (project, reply) {
    var job = fromReply(project, reply);
    if (job) remember(job); else J.forgetProject(project);
    return job;
  };

  /* ---------- which check is recorded for this project ---------- */
  function plain(job) { return !job.startState && !job.importState; }
  function needsReview(job) { return job.startState === 'uncertain' || job.startState === 'partial' || job.importState === 'refused'; }
  function reread(project, local) {
    var last = known.get(key(project));
    var settled = local ? needsReview(local) : true;
    return last && settled && Date.now() - last.at < KNOWN_MS ? Promise.resolve(last.reply) : read(project);
  }
  // This tab knows more than the account: a step whose save failed, or a check started before receipts were saved.
  async function resend(local) {
    var reply = await J.save(local);
    return reply.saved ? local : J.adopt(local.project, reply);
  }
  // The recorded check, or null. A check that is simply running is answered from this tab's copy.
  J.current = async function (project) {
    var account = CB.sessionId(), local = mine(project);
    if (!kept() || (local && (plain(local) || starting.has(key(project))))) return local;
    if (local && (local.unsaved || !local.rev)) return resend(local);
    var reply = await reread(project, local);
    if (account !== CB.sessionId()) return null;
    var job = fromReply(project, reply), now = mine(project);
    if (now && (!local || now.rev !== local.rev || now.at !== local.at)) return now;   // changed while this was read
    if (!job) { if (local) forget(local); return null; }
    if (local && local.claimed && same(local, job) && local.rev === job.rev) job.claimed = true;
    remember(job);
    return job;
  };

  /* ---------- progress and import ---------- */
  function review(job) {
    if (job.importState) return { job: job, error: 'An earlier import needs review. Compare the saved AI check with Activity, then open Run AI check to clear the notice.' };
    if (job.startState === 'partial') return { job: job, error: 'Apify started only part of this check. Open Run AI check to review the started runs in Activity.' };
    return { job: job, error: 'A previous start needs review. Open Run AI check to see what to do.' };
  }
  function progress(job, done) { var total = job.runs.length || 1; return { job: job, runs: [], done: done ? total : 0, total: total }; }
  // Someone else changed the receipt: show theirs, or nothing when that check is finished.
  function overtaken(job, reply) {
    var now = J.adopt(job.project, reply);
    if (now) return progress(now, !!now.importState);
    CB.refresh();
    return { job: job, gone: true };
  }
  async function finish(job) {
    try { await J.clear(job); }
    catch (_) { forget(job); /* The next visit finds these results already saved and clears the receipt then. */ }
  }
  function alreadySaved(e, ids) {
    var m = ALREADY.exec(e.raw || e.message || '');
    var held = m ? m[1].split(', ') : [];
    return held.length > 0 && ids.every(function (id) { return held.indexOf(id) >= 0; });
  }
  // The same request every time: the service leaves out answers it already holds, so a repeat never counts twice.
  async function send(job, runs, account, status) {
    var ids = runs.map(function (r) { return r.defaultDatasetId; });
    try {
      status.imported = await CB.tool('import_ai_results', { project: job.project, dataset_ids: ids, save: true,
        snapshot: job.round, append: !!job.append });
    } catch (e) {
      if (!here(account, job)) return null;
      if (kept() && alreadySaved(e, ids)) status.imported = { already: true };
      else if (refused(e) && NOTHING.test(e.raw) && runs.every(function (r) { return r.status === 'ABORTED'; })) status.nothing = true;
      else return notImported(job, e, account, status);
    }
    if (!here(account, job)) return null;
    await finish(job);
    if (account !== CB.sessionId()) return null;
    CB.refresh();
    return status;
  }
  async function notImported(job, e, account, status) {
    if (kept() && !refused(e)) {
      job.unconfirmed = true; remember(job);
      return Object.assign(status, { retry: true, error: 'Could not confirm that the results were saved. Citebase checks again while this project is open. ' + e.message });
    }
    if (kept()) {
      job.importState = 'refused';
      try { await J.save(job); } catch (_) { if (here(account, job)) { job.unsaved = true; remember(job); } }
      if (account !== CB.sessionId()) return null;
    }
    status.error = 'Review the saved AI check and Activity before importing again. ' + e.message;
    return status;
  }
  async function poll(job, account) {
    var runs = await Promise.all(job.runs.map(function (id) { return CB.apify('GET', 'actor-runs/' + id); }));
    if (!here(account, job)) return null;
    var finished = runs.filter(function (r) { return ENDED.includes(r.status); });
    var status = { job: job, runs: runs, done: finished.length, total: runs.length };
    status.stopping = runs.some(function (r) { return r.status === 'ABORTING'; });
    if (finished.length !== runs.length) return status;
    status.stopped = runs.some(function (r) { return r.status === 'ABORTED'; });
    // A stopped run keeps the answers it already had. They are saved like the answers of a finished run.
    var accepted = runs.filter(function (r) { return r.status === 'SUCCEEDED' || r.status === 'ABORTED'; });
    if (!accepted.length) {
      await finish(job);
      status.error = 'No runs succeeded, so there are no results to import.';
      return status;
    }
    // Record the attempt before sending it, so two tabs or devices never import at the same time.
    job.importState = 'submitted'; job.claimed = true;
    if (!kept()) remember(job);
    else {
      var reply = await claim(job);
      if (!here(account, job)) return null;
      if (!reply.saved) return overtaken(job, reply);
    }
    return send(job, accepted, account, status);
  }
  // Unlike other steps a claim is not settled by reading: the same words may be another device's claim.
  async function claim(job) {
    return accept(job, await put(job));
  }
  async function look(project, account) {
    var local = mine(project);
    if (local && plain(local)) return poll(local, account);
    var job = await J.current(project);
    if (!job || account !== CB.sessionId()) return null;
    if (starting.has(key(project))) return progress(job, false);
    if (job.startState === 'starting' && kept() && J.active(job)) return progress(job, false);
    if (job.startState || job.importState === 'refused' || (job.importState && !kept())) return review(job);
    if (job.importState && !job.claimed && J.active(job)) return progress(job, true);
    return poll(job, account);
  }
  /* ---------- stopping ---------- */
  function isGoing(run) { return !ENDED.includes(run.status) && run.status !== 'ABORTING'; }
  function states(ids) { return Promise.all(ids.map(function (id) { return CB.apify('GET', 'actor-runs/' + encodeURIComponent(id)); })); }
  // A check can be stopped once all its starts are known and while its answers are not being saved yet.
  J.canStop = function (status) { return !!status && status.runs.length > 0 && plain(status.job) && status.runs.some(isGoing); };
  // Asks Apify to end the runs of this one receipt, and no others. The next look at the check saves the answers they had.
  J.stop = async function (job) {
    var account = CB.sessionId(), now = await J.current(job.project);
    if (account !== CB.sessionId()) throw new Error('signed out');
    if (!now || !same(now, job) || !plain(now)) return;   // finished, or moved on in another tab
    var open = (await states(now.runs)).filter(isGoing).map(function (r) { return r.id; });
    if (account !== CB.sessionId()) throw new Error('signed out');
    var said = await Promise.all(open.map(function (id) {
      return CB.apify('POST', 'actor-runs/' + encodeURIComponent(id) + '/abort?gracefully=true').then(function () { return null; }, function (e) { return e; });
    }));
    if (!said.some(Boolean) || account !== CB.sessionId()) return;
    // A lost answer or a run that ended by itself in this moment: its own state says what is true.
    var left = (await states(open)).filter(isGoing).length;
    if (left) throw new Error(left === open.length ? 'Apify did not stop this check, so it goes on. Try again.'
      : 'Apify stopped ' + (open.length - left) + ' of ' + open.length + ' parts. The rest goes on. Try again.');
  };
  // Project views can ask about the same check while its poll or import is still outstanding.
  J.watch = function (project) {
    var id = key(project);
    if (watching.has(id)) return watching.get(id);
    var local = mine(project);
    if (starting.has(id) && local) return Promise.resolve(progress(local, false));
    if (!local && !kept()) return Promise.resolve(null);
    var asked = look(project, CB.sessionId()).finally(function () { watching.delete(id); });
    watching.set(id, asked);
    return asked;
  };
})();
