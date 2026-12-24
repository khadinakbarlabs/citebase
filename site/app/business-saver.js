/* Saves one changed business fact at a time. Changes wait for each other, and each one is put on top of the newest
   facts at the moment it is saved: a row removed twice in a row, or added in another tab, is never undone by an older
   copy of the list. No page needed: Node tests run this file as it is. Load after business-model.js. */
(function () {
  'use strict';
  var CB = window.CB, M = CB.businessModel, MAX_TRIES = 3;

  function said(error) { return String((error && (error.raw || error.message)) || ''); }
  function changedElsewhere(error) { return /revision has changed/i.test(said(error)); }
  // A service from before business facts does not know the operation. Every other trouble is something else.
  function unsupported(error) { return /Set 'operation' to one of|Unknown project work operation/i.test(said(error)); }

  // One change after the other. A refused one is told to whoever asked and does not hold up the next.
  function queue(run) {
    var last = Promise.resolve();
    return function (change) {
      var job = last.then(function () { return run(change); });
      last = job.catch(function () {});
      return job;
    };
  }
  // reply: business_get's answer. read(reply) -> the facts to show.
  // change(field, value, before): value was made from `before`, the facts on the screen when nothing else is given.
  function open(slug, reply, read) {
    var now = reply, facts = read(reply);
    function take(next) { now = Object.assign({}, now, next); facts = read(now); }
    async function save(change) {
      for (var tries = 1; ; tries++) {
        var value = M.applyChange(change.before, change.value, facts[change.field]), fields = {}, most = M.MAX[change.field];
        if (Array.isArray(value) && value.length > most) throw new Error('Citebase keeps up to ' + most + ' here, and another tab added some. Remove one first.');
        fields[change.field] = value;
        try {
          var out = await CB.work(slug, 'business_save', { expected_revision: now.revision, business: fields, source: 'person' });
          take(out.business ? out : Object.assign({ business: Object.assign({}, now.business, fields) }, out));
          return out;
        } catch (error) {
          if (!changedElsewhere(error) || tries >= MAX_TRIES) throw error;
          take(await CB.work(slug, 'business_get', {}));
        }
      }
    }
    var line = queue(save);
    return { facts: function () { return facts; }, reply: function () { return now; }, again: function () { facts = read(now); },
      change: function (field, value, before) { return line({ field: field, value: value, before: before === undefined ? facts[field] : before }); } };
  }

  // Where business facts are not kept: the four a project always had, saved with its brand and settings.
  var BRAND = { name: 'name', other_names: 'aliases' };
  function plain(slug, known) {
    var facts = known;
    async function save(change) {
      var field = change.field, value = change.value, args = { project: slug }, part = {};
      if (BRAND[field]) { part[BRAND[field]] = M.applyChange(change.before, value, facts[field]); args.brand = part; }
      else if (field !== 'country' && field !== 'language') throw new Error('Citebase cannot keep this for your project yet.');
      else if (!value) throw new Error('Choose a ' + field + '.');
      else { part[field] = value.code; args.settings = part; }
      var out = await CB.tool('save_results', args), next = {};
      next[field] = BRAND[field] ? part[BRAND[field]] : value;
      facts = Object.assign({}, facts, next);
      return out || {};
    }
    var line = queue(save);
    return { facts: function () { return facts; }, reply: function () { return {}; }, again: function () {}, plain: true,
      change: function (field, value, before) { return line({ field: field, value: value, before: before === undefined ? facts[field] : before }); } };
  }

  CB.businessSaver = { open: open, plain: plain, unsupported: unsupported };
})();
