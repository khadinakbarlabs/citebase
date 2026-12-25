/* What a business sells and who it is, shown as a report and corrected in place. One component for two screens: the
   setup report (setup-report.js, nothing is saved yet) and Settings › Project setup (about-website.js, each change is
   saved). Rules and limits: business-model.js. All text is set with textContent.
   ctx: {get() -> facts, set(field, value, before) -> nothing or a promise that rejects (before: the value the change was
   made from, as other changes may be saved in between), typed(part) -> the name under which typed.js keeps what is
   typed and not saved in one form (Settings only: the setup report keeps its own draft), readOnly, instant (pick lists that are still empty are open at
   once), unread() -> bool (the site was never read), only (fields to show), namesExtra(readForm) -> node under the names}. */
(function () {
  'use strict';
  var CB = window.CB, h = CB.h, uid = 0;

  function iconButton(icon, label, run, cls) {
    return h('button', { type: 'button', class: 'bz-icon' + (cls ? ' ' + cls : ''), 'aria-label': label, title: label, onclick: run }, CB.icon(icon, 'ic'));
  }
  function textButton(label, run, icon) {
    return h('button', { type: 'button', class: 'bz-link', onclick: run }, icon ? CB.icon(icon, 'ic') : null, label);
  }
  function outLink(url, text, label) {
    return h('a', { class: 'bz-source', href: url, target: '_blank', rel: 'noopener noreferrer', 'aria-label': label + ' (opens in a new tab)' }, text, CB.icon('ext', 'ic'));
  }
  // The words of one open form, kept by typed.js where ctx asks for it. done(saved): the form closes.
  // waiting(same): whether words of an earlier visit still wait to be saved. same: they say what is saved already, so they go.
  function keepWords(ctx, node, part) {
    var key = ctx.typed && CB.typed ? ctx.typed(part) : null, words = key ? CB.typed.guard(node, key) : null;
    return { waiting: function (same) {
      if (words && same && !words.tries().length) CB.typed.drop(key);
      return !!words && !!CB.typed.kept(key);
    }, stop: function () { if (words) words.stop(); }, done: function (saved) { if (words) { words[saved ? 'saved' : 'discard'](); words.stop(); } } };
  }
  // The person went on in another field while this form was being saved: the cursor stays with them.
  function elsewhere(root) { var at = document.activeElement; return !!at && !root.contains(at) && /^(INPUT|TEXTAREA|SELECT)$/.test(at.tagName); }
  function plainError(e) { return (e && e.message) || 'This could not be saved. Try again.'; }

  // One small form in place of a row. Enter saves. Esc goes back to the row when nothing was typed, and never closes the
  // window around it. Only Cancel throws typed words away. While it saves, nothing can be typed into it.
  // controls: nodes. read() -> value. check(value) -> message or ''. save(value) -> nothing or a promise.
  // form.pending(): something was typed and not saved. form.commit(): saves it like its own button would; false when it
  // cannot be saved and says why. finishFirst: a form whose result must be seen first is pointed to, never saved unseen.
  function inlineForm(opts) {
    var err = h('p', { class: 'bz-err', role: 'alert', id: 'bz-err-' + (++uid) }), busy = false, at = null;
    var save = h('button', { type: 'submit', class: 'btn ghost big', text: opts.saveLabel || 'Save' });
    var cancel = h('button', { type: 'button', class: 'btn link big', text: 'Cancel', onclick: function () { if (!busy) opts.close(false); } });
    var form = h('form', { class: 'bz-form', novalidate: true, 'aria-label': opts.label }, opts.controls, err, h('div', { class: 'bz-form-foot' }, save, cancel));
    function say(text) { err.textContent = text || ''; opts.first.setAttribute('aria-invalid', text ? 'true' : 'false'); }
    // Unlocked after a save that failed: the cursor goes back into the field it was in.
    function lock(on) {
      if (on) at = document.activeElement;
      busy = form.inert = on; save.disabled = cancel.disabled = on; save.textContent = on ? 'Saving…' : opts.saveLabel || 'Save';
      if (!on && !elsewhere(form)) (at && at !== save && form.contains(at) ? at : opts.first).focus();
    }
    opts.first.setAttribute('aria-describedby', err.id);
    form.addEventListener('input', function () { say(''); });
    form.addEventListener('keydown', function (event) {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); if (!busy && !form.pending()) opts.close(false); }
      // A line break is never part of these texts, so Enter saves from the long field too.
      if (event.key === 'Enter' && event.target.tagName === 'TEXTAREA' && !event.isComposing) { event.preventDefault(); form.requestSubmit(); }
    });
    function refuse(text) { say(text); opts.first.focus(); return false; }
    function wrongNow() { return (opts.check ? opts.check(opts.read()) : '') || ''; }
    function typed() { return Array.from(form.elements).map(function (el) { return el.value; }).join('\n'); }
    var began = typed();
    form.pending = function () { return !busy && typed() !== began; };
    form.commit = function () {
      var wrong = opts.finishFirst || wrongNow();
      if (wrong) return refuse(wrong);
      opts.save(opts.read()); opts.close(true);
      return true;
    };
    form.addEventListener('submit', async function (event) {
      event.preventDefault(); event.stopPropagation();
      if (busy) return;
      var wrong = wrongNow(), out;
      if (wrong) { refuse(wrong); return; }
      try { out = opts.save(opts.read()); if (out && out.then) { lock(true); await out; } }
      catch (error) { if (!form.isConnected) return; lock(false); say(plainError(error)); return; }
      opts.close(true);
    });
    return form;
  }

  /* ---------- your business: one row per fact ---------- */
  function options(list, value, ask) {
    return [h('option', { value: '', text: ask, selected: !value })].concat(list.map(function (c) { return h('option', { value: c.code, text: c.name, selected: c.code === value }); }));
  }
  function pick(choices, make) {
    return { pick: true, choices: choices, value: function (v) { return v && v.code ? v.code : v || ''; }, make: make };
  }
  var M = CB.businessModel;
  function kinds() { return M.KINDS.map(function (k) { return { code: k[0], name: k[1] }; }); }
  function placeOf(nameOf) { return function (code) { return code ? { code: code, name: nameOf(code) || code.toUpperCase(), why: '' } : null; }; }
  // Too many is said, never cut off without a word.
  function upTo(max) {
    return function (rows) { return rows.length > max ? 'You typed ' + rows.length + '. Citebase keeps up to ' + max + ' here. Take out ' + (rows.length - max) + '.' : ''; };
  }
  function list(max) {
    return { hint: 'Separate them with commas. Up to ' + max + '.', text: M.listText, parse: function (text, b, field) { return M.parseList(text, b[field]); }, check: upTo(max) };
  }
  var FACTS = [
    { key: 'name', label: 'Name', ask: 'Add the name people know you by.', max: M.MAX.name, check: function (v) { return v ? '' : 'Your business needs a name.'; } },
    { key: 'other_names', label: 'Other names', ask: 'Add a short name or an old name.', hint: 'Separate them with commas. Up to ' + M.MAX.other_names + '. Citebase looks for these in AI answers too.',
      text: M.listText, parse: function (text, b) { return M.parseNames(text, b.name); }, check: upTo(M.MAX.other_names) },
    { key: 'summary', label: 'In one line', ask: 'Say what you do in one line.', max: M.MAX.summary, long: true },
    Object.assign({ key: 'kind', label: 'Type', ask: 'Choose the type of business.' }, pick(kinds, function (code) { return code; })),
    Object.assign({ key: 'audiences', label: 'Buyers', ask: 'Who buys from you?' }, list(M.MAX.audiences)),
    Object.assign({ key: 'country', label: 'Country', ask: 'Choose a country. AI tools and Google are asked from there.' }, pick(M.countries, placeOf(M.countryName))),
    Object.assign({ key: 'language', label: 'Language', ask: 'Choose the language your buyers use.' }, pick(M.languages, placeOf(M.languageName))),
    Object.assign({ key: 'places', label: 'Places', ask: 'Add the cities or areas you serve.' }, list(M.MAX.places))
  ];

  function shownValue(spec, b) {
    var value = b[spec.key];
    if (spec.key === 'kind') return M.kindName(value);
    if (spec.key === 'other_names') return value.join(', ');
    if (Array.isArray(value)) return value.map(function (x, i) {
      var name = i ? x.name : x.name.charAt(0).toUpperCase() + x.name.slice(1);
      return [i ? ', ' : null, x.url ? h('a', { class: 'bz-quiet', href: x.url, target: '_blank', rel: 'noopener noreferrer', title: 'See it on your site', text: name }) : name];
    });
    return value.code ? [value.name, value.why ? h('span', { class: 'bz-why', text: value.why }) : null] : value;
  }

  function factRow(spec, ctx) {
    var labelId = 'bz-l-' + (++uid), root = h('div', { class: 'bz-row', 'data-fact': spec.key }), editing = false, words = null;
    function close(saved) { if (words) words.done(saved); words = null; editing = false; draw(); var b = root.querySelector('button, select'); if (b && !elsewhere(root)) b.focus(); if (saved && ctx.saved) ctx.saved(spec); }
    function selectBox(value) { return h('select', { 'aria-labelledby': labelId }, options(spec.choices(value), value, spec.key === 'kind' ? 'Choose a type' : 'Choose a ' + spec.label.toLowerCase())); }
    function editor(b) {
      var value = b[spec.key], input;
      function said(v) { return spec.pick ? spec.value(v) : spec.text ? spec.text(v) : v; }
      if (spec.pick) input = selectBox(spec.value(value));
      else if (spec.long) input = h('textarea', { rows: '3', maxlength: spec.max, 'aria-labelledby': labelId });
      else input = h('input', { type: 'text', maxlength: spec.max || 1000, autocomplete: 'off', 'aria-labelledby': labelId });
      if (!spec.pick) input.value = said(value);
      function read() { return spec.pick ? spec.make(input.value) : spec.parse ? spec.parse(input.value, b, spec.key) : M.tidy(input.value, spec.max); }
      var extra = ctx.namesExtra && (spec.key === 'name' || spec.key === 'other_names') ? ctx.namesExtra(function () {
        return { name: spec.key === 'name' ? read() : b.name, aliases: spec.key === 'name' ? b.other_names : read() };
      }) : null;
      // The words in the field are what is saved already, also when they are written a little differently.
      function same() { return said(read()) === said(value); }
      return { first: input, same: same, node: inlineForm({ label: 'Edit ' + spec.label.toLowerCase(), first: input, read: read, check: spec.check, save: function (v) { return ctx.set(spec.key, v, value); }, close: close,
        controls: [input, spec.hint ? h('p', { class: 'bz-hint', text: spec.hint }) : null, extra] }) };
    }
    // An empty pick list in the setup report is open at once: one choice and the answer is in.
    function openPick() {
      var input = selectBox(''), dirty = false;
      input.addEventListener('change', function () { dirty = true; ctx.set(spec.key, spec.make(input.value)); });
      input.addEventListener('blur', function () { if (dirty) draw(); });
      return h('div', { class: 'bz-value' }, h('p', { class: 'bz-ask', text: spec.ask }), input);
    }
    // quiet: opened by the page itself, to show words of an earlier visit, so the cursor stays where it is.
    function draw(quiet) {
      var b = ctx.get(), empty = M.isEmpty(b[spec.key]), label = h('span', { class: 'bz-label', id: labelId, text: spec.label }), form = null;
      root.classList.toggle('is-open', editing); root.classList.toggle('is-empty', empty);
      if (editing) form = editor(b);
      var middle = form ? form.node : empty && spec.pick && ctx.instant ? openPick()
        : h('div', { class: 'bz-value' }, empty ? h('p', { class: 'bz-ask', text: ctx.readOnly ? 'Not known yet' : spec.ask }) : h('p', {}, shownValue(spec, b)));
      var verb = empty ? 'Add ' : 'Edit ', openPicked = empty && spec.pick && ctx.instant;
      root.replaceChildren.apply(root, [label, middle, form || ctx.readOnly || openPicked ? null
        : iconButton(empty ? 'plus' : 'edit', verb + spec.label.toLowerCase(), function () { editing = true; draw(); })].filter(Boolean));
      if (form) words = keepWords(ctx, form.node, 'fact/' + spec.key);
      if (form && quiet && !words.waiting(form.same())) { words.stop(); words = null; editing = false; draw(); return; }
      if (form && !quiet) { form.first.focus(); if (form.first.select) form.first.select(); }
    }
    draw();
    return { el: root, draw: function () { if (!editing) draw(); }, key: spec.key, open: function (quiet) { editing = true; draw(quiet); } };
  }
  function about(ctx) {
    var rows = FACTS.filter(function (spec) { return !ctx.only || ctx.only.indexOf(spec.key) >= 0; }).map(function (spec) { return factRow(spec, ctx); });
    return { el: h('div', { class: 'bz-facts' }, rows.map(function (r) { return r.el; })), draw: function () { rows.forEach(function (r) { r.draw(); }); },
      open: function (key, quiet) { rows.forEach(function (r) { if (r.key === key) r.open(quiet); }); } };
  }

  function labelled(label, control, cls) { return h('label', { class: 'bz-field' + (cls ? ' ' + cls : '') }, h('span', { text: label }), control); }
  // The plain form, for when nothing is known about the business: three fields, always open, kept as they are typed.
  function basics(ctx) {
    var b = ctx.get(), name = h('input', { type: 'text', maxlength: String(M.MAX.name), autocomplete: 'organization', value: b.name });
    name.addEventListener('input', function () { ctx.set('name', M.tidy(name.value, M.MAX.name)); });
    function choice(key) {
      var spec = FACTS.filter(function (f) { return f.key === key; })[0], code = spec.value(b[key]);
      var input = h('select', {}, options(spec.choices(code), code, 'Choose a ' + key));
      input.addEventListener('change', function () { ctx.set(key, spec.make(input.value)); });
      return labelled(spec.label, input);
    }
    return { el: h('div', { class: 'bz-basics' }, labelled('Business name', name), choice('country'), choice('language')), draw: function () {}, open: function () { name.focus(); } };
  }

  /* ---------- what you sell: grouped offers ---------- */
  function offerAt(list, offer) { return list.findIndex(function (o) { return M.same(o.name, offer.name); }); }
  function offerForm(ctx, offer, close) {
    var list = ctx.get().offers, index = offer ? offerAt(list, offer) : null, o = offer || { name: '', type: 'product', price: '', detail: '' };
    function input(value, max, hint) { return h('input', { type: 'text', value: value, maxlength: String(max), placeholder: hint || null, autocomplete: 'off' }); }
    var name = input(o.name, 120), price = input(o.price, M.MAX.price, 'From £20'), detail = input(o.detail, M.MAX.detail);
    var type = h('select', {}, M.OFFER_TYPES.map(function (t) { return h('option', { value: t[0], text: t[1], selected: t[0] === o.type }); }));
    function read() { return { name: name.value, type: type.value, price: price.value, detail: detail.value }; }
    var form = inlineForm({ label: offer ? 'Edit ' + offer.name : 'Add something you sell', first: name, close: close, saveLabel: offer ? 'Save' : 'Add',
      read: read,
      check: function (v) { return M.offerError(v, list, index); },
      save: function (v) { return ctx.set('offers', M.putOffer(list, index, v), list); },
      controls: [h('div', { class: 'bz-fields' }, labelled('Name', name), labelled('Type', type), labelled('Price, if you show one', price), labelled('Details', detail, 'is-wide'))] });
    // A new one whose save went through although its answer got lost is on the list already.
    function same() {
      var v = read(), at = offer ? index : offerAt(list, v);
      return at >= 0 && Object.keys(v).every(function (part) { return M.tidy(v[part]) === M.tidy(list[at][part]); });
    }
    return { node: form, first: name, same: same };
  }
  function sells(ctx) {
    // The open form stays the same form while other rows come and go: what is typed in it is never lost.
    var editing = null, first = null, root = h('div', { class: 'bz-offers' });
    var said = h('p', { class: 'bz-said', role: 'status' });
    function isOpen(o) { return !!editing && !!editing.name && M.same(editing.name, o.name); }
    function row(o, index) {
      if (isOpen(o)) return h('li', { class: 'bz-offer is-open' }, editing.node);
      return h('li', { class: 'bz-offer', 'data-offer': String(index) },
        h('div', { class: 'bz-offer-name' }, h('b', { text: o.name }), o.detail ? h('span', { text: o.detail }) : null),
        h('span', { class: 'bz-price', text: o.price }),
        o.url ? outLink(o.url, 'from your site', 'See ' + o.name + ' on your site') : h('span', { class: 'bz-source' }),
        ctx.readOnly ? null : h('span', { class: 'bz-tools' }, iconButton('edit', 'Edit ' + o.name, function () { edit(o); }), iconButton('x', 'Remove ' + o.name, function () { remove(o); })));
    }
    // o: the offer to change, or null for a new one.
    function edit(o, quiet) {
      if (ctx.instant && editing && editing.node.pending() && !editing.node.commit()) return;
      var words = null, at = o ? offerAt(ctx.get().offers, o) : -1, f = offerForm(ctx, o, function (saved) {
        words.done(saved);
        if (editing && editing.node === f.node) editing = null; // Another form may have been opened while this one was being saved.
        draw();
        var last = ctx.get().offers.length - 1, back = o || saved ? root.querySelector('[data-offer="' + (o ? Math.min(at, last) : last) + '"] button') : null;
        back = back || root.querySelector('.bz-add');
        if (back && !elsewhere(root)) back.focus();
        if (saved && ctx.saved) ctx.saved({ key: 'offers', label: 'What you sell' });
      });
      if (editing) editing.words.stop(); // Its words stay with typed.js and come back with its form.
      words = keepWords(ctx, f.node, offerPart(o));
      if (quiet && !words.waiting(f.same())) { words.stop(); return; }
      editing = { name: o ? o.name : '', node: f.node, words: words }; first = quiet ? null : f.first;
      if (!o) tell('');
      draw();
    }
    function offerPart(o) { return o ? 'offer/' + o.name : 'offer-new'; }
    function tell(text, action) { said.replaceChildren.apply(said, [text, action].filter(Boolean)); }
    async function put(offers, before) {
      try { var out = ctx.set('offers', offers, before); if (out && out.then) await out; draw(); return true; }
      catch (error) { tell(plainError(error)); return false; }
    }
    async function remove(gone) {
      var before = ctx.get().offers, index = offerAt(before, gone);
      if (!await put(before.filter(function (_, i) { return i !== index; }), before)) return;
      var undo = textButton('Undo', async function () {
        var now = ctx.get().offers;
        undo.disabled = true;
        if (await put(now.slice(0, index).concat([gone], now.slice(index)), now)) { tell('“' + gone.name + '” is back.'); root.querySelector('.bz-icon, .bz-add').focus(); }
      });
      tell('Removed “' + gone.name + '”. ', undo); undo.focus();
    }
    function none() {
      return ctx.readOnly ? 'Nothing is listed yet.' : ctx.unread && ctx.unread() ? 'Read your website to fill this in, or add your main product or service.'
        : ctx.byHand ? 'Add your main product or service.' : 'Citebase did not find what you sell on the pages it read. Add your main product or service.';
    }
    function draw() {
      var offers = ctx.get().offers, groups = M.offerGroups(offers), full = offers.length >= M.MAX.offers, loose = editing && !offers.some(isOpen);
      root.replaceChildren.apply(root, groups.map(function (g) {
        return h('section', { class: 'bz-group' }, h('h4', { text: g.title }), h('ul', {}, g.items.map(function (i) { return row(i.offer, i.index); })));
      }).concat([!offers.length && !editing ? h('p', { class: 'bz-none', text: none() }) : null, loose ? editing.node : null,
        ctx.readOnly || (editing && !editing.name) ? null : full ? h('p', { class: 'bz-hint', text: 'This is the most Citebase keeps: ' + M.MAX.offers + '. Remove one to add another.' })
          : h('button', { type: 'button', class: 'bz-link bz-add', onclick: function () { edit(null); } }, CB.icon('plus', 'ic'), 'Add something you sell'),
        said].filter(Boolean)));
      if (first) { first.focus(); first = null; }
    }
    draw();
    // Opens the form whose words wait from an earlier visit. kept(part) says whether there are any.
    function resume(kept) {
      if (editing || ctx.readOnly) return;
      ctx.get().offers.filter(function (x) { return kept(offerPart(x)); }).concat(kept(offerPart(null)) ? [null] : []).some(function (o) {
        edit(o, true);
        return !!editing;
      });
    }
    return { el: root, draw: function () { if (!editing) draw(); }, resume: resume };
  }

  CB.businessCard = { sells: sells, about: about, iconButton: iconButton, textButton: textButton, outLink: outLink, inlineForm: inlineForm, basics: basics, FACTS: FACTS };
})();
