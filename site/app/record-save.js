/* Saving one record from a window, when things go wrong. A save whose answer got lost is looked up instead of guessed. A
   correction typed after it is saved over it. And when somebody else saved the record first, the person is asked, and only
   what they changed themselves goes over the other version. work.js draws the window. Uses window.CB. */
(function () {
  'use strict';
  const CB = window.CB;
  const LISTED = value => Array.isArray(value) ? [...new Set(value.map(LISTED))] : typeof value === 'string' ? value.trim() : value == null ? '' : value;
  const equal = (a, b) => JSON.stringify(LISTED(a)) === JSON.stringify(LISTED(b));
  // What the engine says when the version a window was opened on is no longer the newest one (work_actions.py, work_outreach.py).
  const CLASH = /revision has changed|another edit won this revision|its latest revision/i;
  const saidNo = e => e.status ? e.status >= 400 && e.status < 500 && ![401, 408].includes(e.status) : !!e.raw;
  const lost = e => !CB.usage.errorDetails(e) && !saidNo(e) && e.status !== 401;

  const NO_KEEPER = {tries: () => [], trying: () => () => {}}; // a page without typed.js

  /* record: {
       forms    the forms of the window, from fields() in work.js
       base     the saved version the window was opened on, {} for a new one
       name     where a reply holds the record: reply[name]; without a name the reply is the record
       find     (values, mine, tries) => the newest saved version, or null. For a new one: the record an earlier press may
                have saved; mine(record) tells whether it holds what this window sent
       send     (values, over, tries) => the reply. over: the saved version this one comes after, {} for a new one
       tidy     optional: values the way the engine keeps them, such as a small-letter email address
       ignore   optional: fields the engine fills in itself
       filled   optional: fields the engine fills in when they are left empty
       already  optional: what to say when a new one turns out to be saved before
       handsBack  the engine answers a new one that was saved before with that earlier version, not with a refusal }
     words: gives the keeper of the window's words (typed.js). Gives {save(), over(record), wasSaved(), goOnFrom(record)}.
     For work.js only: many: there can be more of these, so after one is saved the window is ready for the next. Without it
     there is one of its kind, such as the brief. redraw(): draws the page behind the window again. */
  CB.recordSave = function (record, words) {
    const keeper = () => words() || NO_KEEPER;
    const now = () => { const all = Object.assign({}, ...record.forms.map(form => form.now())); return record.tidy ? record.tidy(all) : all; };
    let start = now();
    const names = Object.keys(start).filter(name => !(record.ignore || []).includes(name));
    const filled = record.filled || [];
    const same = (a, b) => names.every(name => equal(a[name], b[name]) || filled.includes(name) && equal(a[name], ''));
    const mine = saved => keeper().tries().some(sent => same(sent, saved));
    const part = reply => record.name ? reply[record.name] : reply;
    const whole = saved => record.name ? {[record.name]: saved} : saved;
    const newest = values => record.find(values, mine, keeper().tries());
    let over = record.base, theirs = null;

    // Only what the person changed goes over somebody else's version. The rest stays as the other one saved it.
    function wanted() {
      const values = now();
      if (theirs) names.forEach(name => { if (equal(values[name], start[name])) values[name] = theirs[name] == null ? '' : theirs[name]; });
      return values;
    }
    // The saved version is not the one this window knew. Its own earlier save, or one that reads the same: go on from it.
    function moveOn(saved) {
      if (!mine(saved) && !same(saved, start)) throw Object.assign(new Error(clashWords()), {theirs: saved});
      over = saved;
    }
    const clashWords = () => over === record.base && !record.base.revision && record.already || 'This changed while you were writing.';
    async function look(values) {
      try { return await newest(values); }
      catch (_) { throw new Error('No answer from Citebase, so this may not be saved yet. Your text is still here. Check your connection and save again.'); }
    }

    async function save() {
      record.forms.forEach(form => form.data()); // says which field needs a look
      const values = wanted();
      if (keeper().tries().length) {
        const saved = await look(values);
        if (saved && same(values, saved)) return whole(saved);
        if (saved && mine(saved)) over = saved;
      }
      for (let turn = 1; ; turn++) {
        const earlier = keeper().tries(), takeBack = keeper().trying({...values, ...record.mark});
        let reply;
        try { reply = await record.send(values, over, earlier); }
        catch (e) {
          if (lost(e)) {
            const saved = await look(values);
            if (saved && same(values, saved)) return whole(saved);
            throw new Error('This is not saved yet. Your text is still here. Save it again.');
          }
          if (saidNo(e)) takeBack();
          if (turn > 2 || !CLASH.test(e.raw || e.message)) throw e;
          const saved = await look(values);
          if (!saved) throw over.revision ? new Error('This was deleted while you were writing. Your text is still here. Copy it if you still need it.') : e;
          moveOn(saved);
          continue;
        }
        const saved = part(reply);
        if (turn > 2 || same(values, saved)) return reply;
        // The engine may hand back the version it saved first and leave these words out.
        if (earlier.some(sent => same(sent, saved))) { over = saved; continue; }
        if (!record.handsBack || over.revision || same(values, start)) return reply;
        takeBack();
        throw Object.assign(new Error(record.already), {theirs: saved});
      }
    }
    return {
      save,
      // The person saw that there is another version and wants theirs over it.
      over(saved) { over = theirs = saved; },
      // What the other version says where it differs from the words in the window: [{label, text}].
      differences: saved => { const values = now(); return record.forms.flatMap(form => form.spec)
        .filter(([name]) => names.includes(name) && !equal(values[name], saved[name]))
        .map(([name, label, , options]) => ({label, text: said(saved[name], options)})); },
      // After a reload: the saved version when the words that came back are saved already, else null.
      async wasSaved() {
        if (!keeper().tries().length) return null;
        const saved = await newest(now()).catch(() => null);
        return saved && same(now(), saved) ? saved : null;
      },
      // The window goes on from this version, as if it was opened on it.
      goOnFrom(saved) { over = saved; theirs = null; start = now(); }
    };
  };
  function said(value, options) {
    if (typeof value === 'boolean') return value ? 'Yes' : 'No';
    if (Array.isArray(value)) return value.join('\n') || 'Empty';
    const option = (options || []).find(one => Array.isArray(one) && one[0] === value);
    return option ? option[1] : String(value == null ? '' : value) || 'Empty';
  }
})();
