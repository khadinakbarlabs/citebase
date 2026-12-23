/* Brand details (Settings › Project setup): brand name, other names people use, country and language.
   Saved with save_results, which changes only the fields sent: rivals, questions and results stay as they are.
   The website is shown, not edited here. In the sample the card is read-only. Uses window.CB. */
(function () {
  'use strict';
  var CB = window.CB;
  // The service keeps up to 20 other names of up to 80 characters, and a brand name of up to 200.
  var MAX_NAMES = 20, MAX_NAME_LENGTH = 80, MAX_BRAND_LENGTH = 200;

  /* ---------- plain rules, no page needed ---------- */
  function tidy(text) { return String(text == null ? '' : text).split(/\s+/).filter(Boolean).join(' '); }
  // Adds typed names (commas split several) to the list: no repeats, not the brand name itself, within the limits.
  function addNames(list, typed, brand) {
    var out = (list || []).slice(), seen = new Set(out.map(function (n) { return n.toLowerCase(); }));
    seen.add(tidy(brand).toLowerCase());
    String(typed || '').split(',').map(tidy).filter(Boolean).forEach(function (name) {
      var short = name.slice(0, MAX_NAME_LENGTH);
      if (seen.has(short.toLowerCase()) || out.length >= MAX_NAMES) return;
      seen.add(short.toLowerCase()); out.push(short);
    });
    return out;
  }
  // What to send. A saved country or language can be changed but not emptied, so an empty one is refused here.
  function payload(slug, saved, form) {
    var name = tidy(form.name);
    if (!name) return { problem: 'name', message: 'Enter your brand name.' };
    if (name.length > MAX_BRAND_LENGTH) return { problem: 'name', message: 'Keep the brand name under ' + MAX_BRAND_LENGTH + ' characters.' };
    var before = saved.settings || {}, settings = {};
    if (form.country) settings.country = form.country;
    else if (before.country) return { problem: 'country', message: 'Choose a country.' };
    if (form.language) settings.language = form.language;
    else if (before.language) return { problem: 'language', message: 'Enter a language code such as en or fr.' };
    var args = { project: slug, brand: { name: name, aliases: (form.aliases || []).slice(0, MAX_NAMES) } };
    if (Object.keys(settings).length) args.settings = settings;
    return { args: args };
  }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }
  function says(n, verb) { return n + ' ' + verb + (n === 1 ? 's' : '') + ' you'; }
  // What the corrected names did to the answers already saved, or '' when none were read again.
  function rescoreText(r) {
    if (!r || !r.answers) return '';
    var same = r.recommended_before === r.recommended_after && r.named_before === r.named_after;
    return 'Read ' + plural(r.answers, 'saved answer', 'saved answers') + ' again. ' + (same ? 'Nothing changed.'
      : says(r.recommended_after, 'recommend') + ' (was ' + r.recommended_before + ') and ' + says(r.named_after, 'name') + ' (was ' + r.named_before + ').') +
      (r.unread ? ' ' + r.unread + (r.unread === 1 ? ' was saved only in part and keeps its old result.' : ' were saved only in part and keep their old results.') : '');
  }
  function previewText(r) {
    if (!r || !r.answers) return 'There are no saved answers to try these names on yet.';
    return 'With these names, ' + r.recommended_after + ' of ' + plural(r.answers, 'saved answer', 'saved answers') + ' recommend' + (r.recommended_after === 1 ? 's' : '') + ' you (now ' + r.recommended_before +
      ') and ' + says(r.named_after, 'name') + ' (now ' + r.named_before + ').';
  }
  // The one warning a name change can cause that nobody would see before it costs a check.
  function scheduleWarning(result) {
    return ((result && result.warnings) || []).filter(function (w) { return /^Automatic checks/.test(w); })[0] || '';
  }
  function summary(d, countryName) {
    var brand = (d && d.brand) || {}, settings = (d && d.settings) || {};
    return { name: brand.name || '', site: brand.site || brand.domain || '', aliases: (brand.aliases || []).slice(),
      country: settings.country || '', language: settings.language || '',
      countryLabel: settings.country ? (countryName(settings.country) || settings.country.toUpperCase()) : 'Any country',
      languageLabel: settings.language ? settings.language : 'Any language' };
  }

  /* ---------- the card ---------- */
  function card(slug, d, reload) {
    var h = CB.h, F = CB.flows, editing = false, saved = d || {};
    var root = h('section', { class: 'card bd', 'aria-label': 'Brand details' });
    var note = h('p', { class: 'bd-note', role: 'status' });
    function tell(text, bad) { note.textContent = text || ''; note.classList.toggle('bad', !!bad); }
    function fact(icon, label, value) {
      return h('div', { class: 'bd-fact' }, CB.icon(icon, 'ic'), h('dt', { class: 'sr-only', text: label }), h('dd', { text: value }));
    }
    function view() {
      var s = summary(saved, F.marketFields().name);
      var edit = CB.demo ? h('span', { class: 'pill', title: 'This is the sample project. Sign in to change your own brand details.', text: 'Sample: sign in to edit' })
        : h('button', { type: 'button', class: 'btn small ghost bd-edit', onclick: function () { editing = true; draw(); } }, CB.icon('edit', 'ic'), 'Edit');
      // append and replaceChildren print the word "null" for a missing part, so empty parts are taken out first.
      root.replaceChildren.apply(root, [
        h('div', { class: 'bd-top' }, CB.journey ? CB.journey.badge(s.name || slug) : null,
          h('div', { class: 'bd-id' }, h('h3', { text: s.name || slug }), s.site ? h('p', { class: 'bd-site', text: CB.host(s.site) || s.site }) : null), edit),
        h('dl', { class: 'bd-facts' }, fact('globe', 'Country', s.countryLabel), fact('chat', 'Language', s.languageLabel)),
        s.aliases.length ? h('div', { class: 'bd-also' }, h('span', { class: 'bd-k', text: 'Also called' }),
          h('ul', { class: 'chips', 'aria-label': 'Other names for the brand' }, s.aliases.map(function (n) { return h('li', { text: n }); }))) : null,
        note].filter(Boolean));
    }
    function form() {
      var s = summary(saved, F.marketFields().name), names = s.aliases.slice(), busy = false;
      var name = h('input', { type: 'text', value: s.name, maxlength: String(MAX_BRAND_LENGTH), autocomplete: 'organization' });
      var market = F.marketFields({ country: s.country, language: s.language });
      // A saved country cannot be emptied, so the empty choice is left out once one is saved.
      if (s.country && market.country.options[0].value === '') market.country.remove(0);
      var typed = h('input', { type: 'text', maxlength: String(MAX_NAME_LENGTH), placeholder: 'A short name or old name', 'aria-label': 'Another name for the brand' });
      var chips = h('ul', { class: 'wiz-chips', 'aria-label': 'Other names for the brand' });
      var addBtn = h('button', { type: 'button', class: 'btn small ghost', text: 'Add', 'aria-label': 'Add name' });
      function drawNames() {
        chips.replaceChildren.apply(chips, names.map(function (n, i) {
          return h('li', {}, h('span', { text: n }), h('button', { type: 'button', class: 'wiz-chip-x', 'aria-label': 'Remove name ' + n, text: '×',
            onclick: function () { names = names.filter(function (_, at) { return at !== i; }); drawNames(); typed.focus(); } }));
        }));
        typed.disabled = addBtn.disabled = names.length >= MAX_NAMES;
      }
      function addTyped() {
        if (!tidy(typed.value)) return;
        names = addNames(names, typed.value, name.value); typed.value = ''; drawNames();
        if (!typed.disabled) typed.focus();
      }
      // A message about a field goes away once that field is being fixed.
      [name, market.language, market.country, market.customCountry].forEach(function (el) { el.addEventListener('input', function () { tell(''); }); });
      addBtn.addEventListener('click', addTyped);
      typed.addEventListener('keydown', function (event) { if (event.key === 'Enter' || event.key === ',') { event.preventDefault(); addTyped(); } });
      var tried = h('p', { class: 'bd-tried', role: 'status' });
      // Free and changes nothing: reads the answers already saved with the names typed here.
      var tryNames = CB.hasProjectWork && (saved.snapshots || []).length ? h('button', { type: 'button', class: 'btn small ghost bd-try', text: 'Try these names on saved answers', onclick: async function () {
        addTyped();
        if (!tidy(name.value)) { tell('Enter your brand name.', true); name.focus(); return; }
        tryNames.disabled = true; tell(''); tried.textContent = 'Reading saved answers…';
        try { tried.textContent = previewText(await CB.work(slug, 'names_preview', { name: tidy(name.value), aliases: names })); }
        catch (error) { tried.textContent = ''; tell(error.message || 'Could not read the saved answers. Try again.', true); }
        tryNames.disabled = false;
      } }) : null;
      var save = h('button', { type: 'submit', class: 'btn small', text: 'Save' });
      var cancel = h('button', { type: 'button', class: 'btn small ghost', text: 'Cancel', onclick: function () { editing = false; draw(); focusEdit(); } });
      var body = h('form', { class: 'bd-form', novalidate: true },
        h('div', { class: 'bd-top' }, h('h3', { text: 'Brand details' })),
        F.field('Brand name', name),
        h('div', { class: 'field' }, h('span', { text: 'Website' }), h('p', { class: 'bd-fixed', text: s.site ? (CB.host(s.site) || s.site) : 'Not saved yet' })),
        h('div', { class: 'field' }, h('span', { text: 'Other names' }), h('div', { class: 'wiz-add' }, typed, addBtn), chips,
          h('small', { text: 'Citebase looks for the brand name and these names in AI answers.' })),
        tryNames ? h('div', { class: 'bd-trybox' }, tryNames, tried) : null,
        h('div', { class: 'two' }, F.field('Country', market.country), F.field('Language code', market.language, 'For example, en or fr.')),
        market.otherMarket, note, h('div', { class: 'bd-foot' }, save, cancel));
      body.addEventListener('submit', async function (event) {
        event.preventDefault();
        if (busy) return;
        addTyped();
        var wrong = market.problem();
        if (wrong) { tell(wrong.message, true); wrong.input.focus(); return; }
        var out = payload(slug, saved, { name: name.value, aliases: names, country: market.code(), language: market.languageCode() });
        if (out.problem) {
          tell(out.message, true);
          ({ name: name, country: market.country, language: market.language })[out.problem].focus(); return;
        }
        busy = true; save.disabled = cancel.disabled = true; save.textContent = 'Saving…'; tell('');
        try {
          var result = await CB.tool('save_results', out.args);
          if (!root.isConnected) return;
          saved = Object.assign({}, saved, { brand: result.brand || saved.brand, settings: result.settings || saved.settings });
          editing = false; draw(); tell('Saved'); focusEdit();
          CB.toast(['Brand details saved.', rescoreText(result.rescored), scheduleWarning(result)].filter(Boolean).join(' '));
          // The project name in the header and every later check read the saved details.
          if (reload) reload();
        } catch (error) {
          if (!root.isConnected) return;
          busy = false; save.disabled = cancel.disabled = false; save.textContent = 'Save';
          tell(error.message || 'Could not save. Try again.', true);
        }
      });
      drawNames();
      root.replaceChildren(body);
      name.focus();
    }
    function focusEdit() { var b = root.querySelector('.bd-edit'); if (b) b.focus(); }
    function draw() { tell(''); if (editing) form(); else view(); }
    draw();
    return root;
  }

  // "Your site writes it as Mail Otter": one tap makes that the brand name. Null when there is nothing to suggest.
  function suggestion(slug, d, idea, reload) {
    var h = CB.h, current = ((d && d.brand) || {}).name || '';
    if (!idea || CB.demo || idea === current) return null;
    var note = h('p', { class: 'bd-note', role: 'status' });
    var use = h('button', { type: 'button', class: 'btn small ghost', text: 'Use “' + idea + '”', onclick: async function () {
      use.disabled = true; note.classList.remove('bad'); note.textContent = 'Saving…';
      try {
        var result = await CB.tool('save_results', { project: slug, brand: { name: idea } });
        box.remove();
        CB.toast(['Brand name saved.', rescoreText(result.rescored), scheduleWarning(result)].filter(Boolean).join(' '));
        if (reload) reload();
      } catch (error) { use.disabled = false; note.classList.add('bad'); note.textContent = error.message || 'Could not save. Try again.'; }
    } });
    var box = h('section', { class: 'card bd-idea', 'aria-label': 'Brand name suggestion' },
      h('p', { text: 'Your site writes the brand as “' + idea + '”. Citebase looks for “' + (current || slug) + '” in AI answers.' }), use, note);
    return box;
  }

  CB.brandDetails = { card: card, suggestion: suggestion, rescoreText: rescoreText, previewText: previewText, addNames: addNames, payload: payload, summary: summary, MAX_NAMES: MAX_NAMES };
})();
