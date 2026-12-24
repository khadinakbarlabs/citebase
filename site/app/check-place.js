/* Where an AI check asks its questions from. Shown in the AI check window: one line when the project has a country, and
   two short lists when it has none. The answer is saved to the project, so it is asked once.
   Uses window.CB and business-model.js (country and language names). */
(function () {
  'use strict';
  var CB = window.CB, h = CB.h, P = CB.checkPlace = {};

  function country(code) { return CB.businessModel.countryName(code) || String(code || '').toUpperCase(); }
  function language(code) { return CB.businessModel.languageName(code) || String(code || ''); }
  function the(name) { return /^(United |Netherlands|Philippines|Czech Republic)/.test(name) ? 'the ' + name : name; }

  // from: asked_from of a quote. tools: the keys of the AI tools that will be asked.
  P.text = function (from, tools) {
    var place = the(country(from.country)), google = tools.some(function (k) { return /^google-/.test(k); });
    if (from.assistants && from.assistants !== from.country) {
      var others = tools.filter(function (k) { return !/^google-/.test(k); }).map(CB.engine);
      return (others.length > 1 ? others.slice(0, -1).join(', ') + ' and ' + others[others.length - 1] : others[0]) + ' cannot be asked from ' + place + ' yet, so they are asked from ' + the(country(from.assistants)) + '.' +
        (google ? ' Google is asked from ' + place + '.' : '');
    }
    return 'Asked from ' + place + (google ? ', with Google in ' + language(from.language) : '') + '.';
  };

  // Returns {node, ready, focus(), lock(on)}. ready: false while the project has no country, so nothing can start yet.
  // options: {project, from, tools, had (this project has earlier checks), changed() after a save,
  //   editing(on): the lists opened or closed. While they are open the check must not start: it would use the old country,
  //   saving(on): the new country is on its way to the project. Nothing else in the window may ask for a new plan then}
  // lock(on): no other country can be chosen while a check is being started.
  P.view = function (options) {
    var from = options.from, box = h('div', { class: 'check-place' });
    var first = null;
    function line() {
      first = h('button', { type: 'button', class: 'btn link', text: 'Change', 'aria-label': 'Change the country and language', onclick: function () { options.editing(true); form(); first.focus(); } });
      box.replaceChildren(h('p', {}, P.text(from, options.tools) + ' ', first));
    }
    function pick(label, all, chosen, first) {
      var list = h('select', {}, first ? h('option', { value: '', text: first }) : null, all.map(function (o) { return h('option', { value: o.code, text: o.name, selected: o.code === chosen }); }));
      return { list: list, el: h('label', { class: 'field' }, h('span', { text: label }), list) };
    }
    function form() {
      var where = pick('Country', CB.businessModel.countries(from.chosen ? from.country : ''), from.chosen ? from.country : '', 'Choose a country');
      var speak = pick('Language', CB.businessModel.languages(from.language), from.language);
      var err = h('p', { class: 'form-err', role: 'alert' }), save = h('button', { type: 'button', class: 'btn' + (from.chosen ? ' ghost' : ''), text: 'Save' });
      var keep = from.chosen ? h('button', { type: 'button', class: 'btn link', text: 'Keep ' + country(from.country), onclick: function () { line(); options.editing(false); first.focus(); } }) : null;
      first = where.list;
      save.addEventListener('click', function () {
        if (!where.list.value) { err.textContent = 'Choose a country.'; where.list.focus(); return; }
        var account = CB.sessionId();
        err.textContent = ''; save.disabled = true; if (keep) keep.disabled = true; save.textContent = 'Saving…'; options.saving(true);
        CB.tool('save_results', { project: options.project, settings: { country: where.list.value, language: speak.list.value } }).then(function () {
          if (account !== CB.sessionId()) return;
          CB.refresh(); options.saving(false); options.changed();
        }, function (e) { options.saving(false); save.disabled = false; if (keep) keep.disabled = false; save.textContent = 'Save'; err.textContent = e.message; });
      });
      box.replaceChildren(h('h3', { class: 'check-list-title', text: 'Where are your buyers?' }),
        h('p', { class: 'muted check-place-why', text: 'AI tools and Google answer differently in each country.' + (options.had && !from.chosen ? ' Your earlier checks were asked from the United States, in English.' : '') }),
        h('div', { class: 'check-place-form' }, where.el, speak.el, save, keep), err);
    }
    if (from.chosen) line(); else form();
    return { node: box, ready: !!from.chosen, focus: function () { first.focus(); }, lock: function (on) { first.disabled = on; } };
  };
})();
