/* Whether the automatic checks really run, said the same way everywhere: Settings, Home, the project card and
   All automatic checks. The words and the reason come from schedule_list (CB.settingsModels.health reads them);
   this file only draws them, with the one button that puts it right. Every button opens a window that asks first. */
(function () {
  'use strict';
  var CB = window.CB, h = CB.h;
  var AT_ONCE = 3; // projects read at the same time on the projects page
  var CHECKING = 'Checking automatic checks…';
  // Citebase itself did not answer: nobody knows, and that is what the card says.
  var UNREAD = { health: { state: 'unknown', label: 'Could not be read', reason: 'Citebase did not answer. Try again in a moment.', since: null, failures: 0, fix: 'retry' } };

  function told(entry) { return CB.settingsModels.health(entry); }
  // The first schedule that needs the person, or null. Paused, ended and used up are no trouble: the person chose them.
  function trouble(rows) { return (rows || []).filter(function (entry) { var t = told(entry); return t && t.trouble; })[0] || null; }

  // "Use Citebase's plan": the plan they confirmed before replaces what was changed in Apify.
  function restore(slug, entry, reload, questions) {
    var T = CB.workUI.scheduleTools;
    return T.confirm('Use Citebase’s plan?', 'Use Citebase’s plan', entry, function () {
      return T.write(slug, 'schedule_apply', { plan_id: entry.plan_id, confirmed: true });
    }, function () { CB.toast('Citebase’s plan is back.'); if (reload) reload(); }, questions,
    h('p', { class: 'muted', text: told(entry).reason + ' This puts back the plan below.' }));
  }
  function act(fix, slug, entry, opts) {
    var session = CB.sessionId();
    if (fix === 'retry') { if (opts.reload) opts.reload(); return Promise.resolve(); }
    // The window lists the questions by name. Pages that did not load the project ask for them first.
    return Promise.all([opts.questions || CB.history(slug).then(function (d) { return d.questions || []; }), CB.late.load(['tools'])]).then(function (r) {
      if (session !== CB.sessionId()) return;
      var questions = r[0], T = CB.workUI.scheduleTools; // the windows are in a part that comes later
      if (fix === 'restore') restore(slug, entry, opts.reload, questions);
      else if (fix === 'off') T.pause(slug, entry, opts.reload, questions, true);
      else T.editor(slug, opts.reload, entry, questions);
    });
  }
  function button(fix, label, slug, entry, opts, ghost) {
    var b = h('button', { type: 'button', class: 'btn small' + (ghost ? ' ghost' : ''), 'aria-label': opts.name ? label + ': ' + opts.name : null, text: label, onclick: function () {
      b.disabled = true;
      act(fix, slug, entry, opts).then(null, function (e) { CB.toast(e.message, true); }).then(function () { b.disabled = false; });
    } });
    return b;
  }
  /* The button for the trouble of this schedule, and "Turn off" beside it when it was changed in Apify.
     opts: {questions, reload, ghost: another button on the screen is the main one, name: the project, for screen readers}. */
  function buttons(slug, entry, opts) {
    var t = told(entry); opts = opts || {};
    if (!t || !t.button || t.fix === 'resume' || (CB.demo && t.fix !== 'retry')) return [];
    return [button(t.fix, t.button, slug, entry, opts, opts.ghost),
      t.state === 'changed' ? button('off', 'Turn off', slug, entry, opts, true) : null].filter(Boolean);
  }

  /* ---------- Home: above everything else, like a big fall ---------- */
  function homeCard(slug, rows, opts) {
    var entry = trouble(rows), t = entry && told(entry);
    if (!t) return null;
    return h('section', { class: 'card home-queue home-falls home-checks', 'aria-labelledby': 'home-checks-h' },
      h('h2', { id: 'home-checks-h', text: 'Automatic checks' }),
      h('ul', { class: 'hq-list' }, h('li', { class: 'hq-item', 'data-health': t.state },
        h('span', { class: 'hq-ic', 'aria-hidden': 'true' }, CB.icon('alert')),
        h('div', { class: 'hq-body' }, h('p', { class: 'hq-title', text: t.label }), h('p', { class: 'hq-where', text: t.reason })),
        h('div', { class: 'sched-acts' }, buttons(slug, entry, opts)))));
  }

  /* ---------- Projects page: cards and table ---------- */
  /* Returns watch(item, el, name) for each card or table row. One reader per page: a project is asked once, a few at a time,
     and every later drawing of the list gets the same answer. Only projects that have a schedule are asked. */
  function directory() {
    var seen = {}, waiting = [], busy = 0;
    function next() {
      while (busy < AT_ONCE && waiting.length) read(waiting.shift());
    }
    function read(slug) {
      var it = seen[slug]; busy++;
      CB.work(slug, 'schedule_list', {}).then(function (r) { return r && Array.isArray(r.schedules) ? r.schedules : [UNREAD]; }, function () { return [UNREAD]; })
        .then(function (rows) { it.rows = rows; busy--; it.places.forEach(function (place) { draw(slug, it, place); }); next(); });
    }
    function draw(slug, it, place) {
      var t = null, entry = it.rows && trouble(it.rows), again = function () { it.rows = null; it.places.forEach(function (p) { draw(slug, it, p); }); waiting.push(slug); next(); };
      if (place.box) { place.box.remove(); place.box = null; }
      if (place.next) {
        place.next.hidden = !!entry;
        // "On track" is a promise about the checks too, so it waits for the answer.
        if (place.words && place.said === 'On track') place.words.textContent = it.rows ? place.said : CHECKING;
      }
      if (place.link) place.link.setAttribute('aria-label', place.linkSaid);
      if (!entry) return;
      t = told(entry);
      place.box = h('div', { class: 'sched-trouble', 'data-health': t.state },
        h('p', { class: 'sched-trouble-t' }, CB.icon('alert', 'ic'), h('span', { text: 'Automatic checks: ' + t.label })),
        h('p', { class: 'sched-trouble-why', text: t.reason }),
        h('div', { class: 'sched-acts' }, buttons(slug, entry, { reload: again, ghost: true, name: place.name })));
      place.el.appendChild(place.box);
      if (place.link) place.link.setAttribute('aria-label', place.linkSaid.replace(/ Next: .*$/, '') + ' Automatic checks: ' + t.label + '.');
    }
    return function (item, el, name) {
      if (!item.scheduled) return;
      var slug = item.project, it = seen[slug] || (seen[slug] = { rows: null, places: [] }), first = !it.places.length;
      var place = { el: el, name: name, next: el.querySelector('.pc-next'), words: el.querySelector('.pc-next-v'), link: el.querySelector('.pc-link') };
      place.said = place.words ? place.words.textContent : ''; place.linkSaid = place.link ? place.link.getAttribute('aria-label') : '';
      it.places.push(place);
      draw(slug, it, place);
      if (first) { waiting.push(slug); next(); }
    };
  }

  CB.scheduleHealth = { trouble: trouble, buttons: buttons, homeCard: homeCard, directory: directory };
})();
