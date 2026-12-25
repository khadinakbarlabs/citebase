/* Saves the setup report as a project: one save_results call that creates it with its questions and site audit, then the
   business facts. A lost reply never makes a second project: the saved list is read again, and the project that did
   arrive is brought up to what is on the screen. A project another tab made of the same website stops the save.
   No page needed: Node tests run this file as it is. */
(function () {
  'use strict';
  var CB = window.CB, ADD_AT_ONCE = 20;

  async function directory() { return ((await CB.history(undefined, true)) || {}).projects || []; }
  // error.elsewhere: the project to open. error.projects: every saved project, to save this one beside it.
  function elsewhere(project, projects, sure) {
    return Object.assign(new Error(sure ? 'This website was saved in another tab. The changes you made here are not in it.'
      : 'This website is already saved. The changes you made here are not in it.'), { elsewhere: project, projects: projects });
  }
  function taken(error) { return /already exists/i.test(String((error && (error.raw || error.message)) || '')); }

  // check: the site check when it may not have got in. The service makes the project first and adds the check last, so it is
  // the one thing a project can miss. The reply says so, and when the reply is lost nobody knows.
  // earlier: an earlier press of this window made the project, perhaps with other answers than the screen shows now.
  async function create(next, on) {
    var args = CB.setupModel.saveArgs(next, next.project, CB.hasProjectWork), reply = null, earlier = false;
    // Kept before the call: if the reply is lost and the page is reloaded, the same project is found again.
    await on.keep(next);
    try { reply = await CB.tool('save_results', args) || {}; }
    catch (error) {
      // The name was free a moment ago, so somebody else took it: the same setup, saved in another tab.
      if (taken(error) && on.tried !== next.project) throw elsewhere(next.project, [{ project: next.project, site: next.address }], true);
      var arrived = false;
      try { arrived = (await directory()).some(function (p) { return p.project === next.project; }); } catch (_) { /* Still offline: report the first error. */ }
      if (!arrived) throw error;
      earlier = taken(error) || on.tried === next.project; // an earlier press may be the one that arrived, with other answers
    }
    return { check: earlier || (reply && reply.audit_saved !== null) ? null : args.audit || null, earlier: earlier };
  }
  // The project was made by an earlier try. Whatever changed on the screen since then goes in now.
  async function catchUp(draft) {
    var S = CB.setupModel, args = S.saveArgs(draft, draft.project, false);
    if (!CB.hasProjectWork) { await CB.tool('save_results', args); return; }
    delete args.panel; // A saved question list changes through questions_update only.
    await CB.tool('save_results', args);
    var state = await CB.work(draft.project, 'onboarding_get', {}), change = S.questionChange(state.questions || [], draft);
    if (!change) return;
    if (!S.picked(draft).length) throw new Error('A saved project keeps at least one question. Tick one, then save again.');
    for (var at = 0; at === 0 || at < change.add.length; at += ADD_AT_ONCE) {
      state = await CB.work(draft.project, 'questions_update', { revision: state.revision, add: change.add.slice(at, at + ADD_AT_ONCE), remove: at ? [] : change.remove });
    }
  }

  async function savePart(project, part, revision) {
    function send(at) { return CB.work(project, 'business_save', { expected_revision: at, business: part.business, source: part.source }); }
    try { return (await send(revision)).revision; }
    catch (error) {
      if (CB.businessSaver.unsupported(error)) throw error;
      // The reply may have been lost after the save. The same save again changes nothing, so it is safe to repeat.
      var now = await CB.work(project, 'business_get', {});
      if (typeof now.revision !== 'number') throw error;
      return (await send(now.revision)).revision;
    }
  }
  // The labels of what a person typed that this service has no place for. Name, country and language always have one.
  async function facts(draft) {
    var S = CB.setupModel, revision = 0, parts = S.businessParts(draft);
    if (!CB.hasProjectWork || S.plainOnly(draft)) return S.leftOut(draft);
    try { for (var i = 0; i < parts.length; i++) revision = await savePart(draft.project, parts[i], revision); }
    catch (error) { if (CB.businessSaver.unsupported(error)) return S.leftOut(draft); throw error; }
    return [];
  }

  // on: {say(text), keep(draft), tried: the project name this window already sent}. Throws when no project was saved.
  // error: the project is saved, but not everything in it. left: what could not be kept, in words.
  async function run(draft, on) {
    on.say('Saving your project…');
    var projects = await directory(), place = CB.setupModel.placeFor(draft, await CB.setupDraft.read(), projects, on.tried || '');
    if (place.elsewhere) throw elsewhere(place.elsewhere.project, projects, place.sure);
    var saved = Object.assign({}, draft, { project: place.finish || place.create });
    var made = place.create ? await create(saved, on) : { check: null, earlier: true };
    try {
      if (made.check) await CB.tool('save_results', { project: saved.project, audit: made.check });
      if (made.earlier) await catchUp(saved);
      on.say(CB.setupModel.plainOnly(saved) ? 'Opening your project…' : 'Saving what you sell…');
      return { project: saved.project, error: null, left: await facts(saved) };
    } catch (error) { return { project: saved.project, error: error, left: [] }; }
  }

  CB.setupSave = { run: run };
})();
