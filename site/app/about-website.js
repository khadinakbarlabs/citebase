/* About this website (Settings › Project setup): the same "What you sell" and "Your business" as the setup report, for
   a saved project. Every change is saved at once (business-saver.js) and marked as the person's own, so a later read of
   the site never replaces it. "Read my website again" only suggests. When what the site sells cannot be loaded, the
   names, country and language still can be changed. Uses window.CB, business-card.js, ai-reading.js. */
(function () {
  'use strict';
  var CB = window.CB, h = CB.h, M = CB.businessModel, card = CB.businessCard;
  var PAGES = 15, ALWAYS_KEPT = ['name', 'other_names', 'country', 'language'];

  // Projects saved before business facts existed know a name, a country and a language already.
  function known(project) {
    var brand = project.brand || {}, settings = project.settings || {};
    return M.clean({ name: brand.name, other_names: brand.aliases, country: settings.country ? { code: settings.country } : null, language: settings.language ? { code: settings.language } : null });
  }
  function factsOf(reply, project) {
    var before = known(project), facts = reply && reply.business ? M.clean(reply.business) : before;
    ['name', 'other_names', 'country', 'language'].forEach(function (field) { if (M.isEmpty(facts[field])) facts[field] = before[field]; });
    return facts;
  }
  // edited: fields a person set themselves, so an emptied one stays empty.
  function withProfile(facts, profile, edited) {
    if (!profile) return facts;
    var old = M.clean({ summary: profile.summary, audiences: profile.audiences, places: (profile.markets || []).filter(function (m) { return m && m.source !== 'project'; }) }), next = Object.assign({}, facts);
    ['summary', 'audiences', 'places'].forEach(function (field) { if (M.isEmpty(next[field]) && (edited || []).indexOf(field) < 0) next[field] = old[field]; });
    return next;
  }

  // What a new read of the site found, one row each. use(suggestion) saves one; finished() runs after the last row.
  // byAi: AI read it too, and may suggest competitors the site itself does not name. Their row says so.
  function suggestions(found, byAi, use, finished) {
    var list = h('ul', {}), title = h('h4', { tabindex: '-1', text: byAi ? 'Suggestions from this reading' : 'Found on your website' });
    var box = h('section', { class: 'bz-ideas', 'aria-label': 'Suggestions from your website' }, title, h('p', { class: 'bz-hint', text: 'Nothing changes until you pick it.' }), list);
    function gone(li) { li.remove(); if (list.firstChild) title.focus(); else { box.remove(); finished(); } }
    function row(s) {
      var err = h('p', { class: 'bz-err', role: 'alert' }), fresh = s.kind === 'new', label = s.label.toLowerCase();
      var go = h('button', { type: 'button', class: 'btn ghost big', text: fresh ? 'Add' : 'Use this', 'aria-label': (fresh ? 'Add to ' : 'Use for ') + label + ': ' + s.next, onclick: async function () {
        go.disabled = true; err.textContent = '';
        try { await use(s); gone(li); } catch (error) { go.disabled = false; err.textContent = error.message || 'This could not be saved. Try again.'; }
      } });
      var li = h('li', {}, h('div', {}, h('b', { text: s.label }), h('p', { text: s.next.charAt(0).toUpperCase() + s.next.slice(1) }), fresh ? null : h('p', { class: 'bz-hint', text: 'Now: ' + s.now }),
        (s.whys || []).map(function (why) { return h('p', { class: 'bz-hint', text: why }); }), err),
        h('div', { class: 'bz-ideas-go' }, go, h('button', { type: 'button', class: 'btn link big', text: 'Skip', 'aria-label': 'Skip ' + label, onclick: function () { gone(li); } })));
      return li;
    }
    list.append.apply(list, found.map(row));
    return { el: box, focus: function () { title.focus(); } };
  }
  // The brief that content and plans are written from: fills only what is still empty there.
  function briefButton(slug, get, tell) {
    var go = card.textButton('Copy to the project brief', async function () {
      go.disabled = true; tell('Copying…');
      try {
        var brief = (await CB.work(slug, 'brief_get', {})).brief, names = M.listText, facts = get();
        await CB.work(slug, 'brief_save', { expected_revision: brief.revision, offer: brief.offer || facts.summary || names(facts.offers), audience: brief.audience || names(facts.audiences),
          market: brief.market || names(facts.places) || (facts.country ? facts.country.name : '') });
        tell('Copied to the project brief. What you wrote there stays.');
      } catch (error) { tell(error.message || 'The brief could not be saved. Try again.', true); }
      go.disabled = false;
    });
    return go;
  }

  function mount(slug, project, reload) {
    var root = h('section', { class: 'bz-page', 'aria-label': 'About this website' }), saver = null, earlier = null, alive = CB.sessionId();
    var note = h('p', { class: 'bz-note', role: 'status' }), ideas = h('div', {}), again = null, ai = null, parts = null;
    var site = CB.safeUrl((project.brand || {}).site || ((project.brand || {}).domain ? 'https://' + project.brand.domain : ''));
    function here() { return alive === CB.sessionId() && root.isConnected; }
    function tell(text, bad) { note.textContent = text || ''; note.classList.toggle('bad', !!bad); }

    async function set(field, value, before) {
      var fields = {}, seen = before === undefined ? saver.facts()[field] : before; fields[field] = value;
      var counts = field === 'name' || field === 'other_names' ? await namesCount(fields) : null, out = await saver.change(field, value, seen);
      // The name, rivals and questions elsewhere on the page read the saved project.
      if (ALWAYS_KEPT.concat('rivals').indexOf(field) >= 0) refresh(out, counts);
    }
    // Saving a name scores the saved answers again. The same count is read just before, to say what it changed.
    async function namesCount(fields) {
      if (!hasAnswers() || saver.plain) return null;
      var facts = saver.facts();
      try { return await CB.work(slug, 'names_preview', { name: fields.name || facts.name, aliases: fields.other_names || facts.other_names }); }
      catch (_) { return null; /* The save matters more than this sentence. */ }
    }
    function hasAnswers() { return CB.hasProjectWork && !CB.demo && (project.snapshots || []).length > 0; }
    function refresh(out, counts) {
      var warnings = out.warnings || [], failed = warnings.some(function (w) { return /could not be scored/i.test(w); });
      var said = [failed ? '' : CB.brandDetails.rescoreText(out.rescored || counts)].concat(warnings).filter(Boolean).join(' ');
      if (said) CB.toast(said);
      if (reload) reload();
    }
    // Changes nothing: reads the answers already saved with the names typed here.
    function tryNames(read) {
      if (!hasAnswers()) return null;
      var said = h('p', { class: 'bz-hint', role: 'status' });
      var go = card.textButton('Try these names on saved answers', async function () {
        var form = read();
        if (!form.name) { said.textContent = 'Add the name first.'; return; }
        go.disabled = true; said.textContent = 'Reading saved answers…';
        try { said.textContent = CB.brandDetails.previewText(await CB.work(slug, 'names_preview', form)); }
        catch (error) { said.textContent = error.message || 'The saved answers could not be read. Try again.'; }
        go.disabled = false;
      });
      return h('div', { class: 'bz-try' }, go, said);
    }

    /* ---------- reading the site again ---------- */
    async function readAgain() {
      if (!site) { tell('Add your website first.', true); return; }
      var args = { project: slug, url: site, max_pages: PAGES }, wanted = ai.choice() === true;
      again.disabled = true; again.textContent = 'Reading your website…'; tell('This can take up to 2 minutes.'); CB.clear(ideas);
      ai.untick(); ai.lock(true); // One tick is one reading.
      try {
        var withAi = await CB.aiReading.ready(wanted);
        if (!here()) return;
        var audit = await CB.tool('audit_site', withAi ? Object.assign({ ai_reading: true }, args) : args);
        if (!here()) return;
        if (audit.status === 'unreadable') { tell('Your website could not be read this time. What you saved is unchanged.', true); return; }
        if (!audit.business) { tell('Your website was read, but Citebase could not list what it sells. What you saved is unchanged.', true); return; }
        var seen = saver.facts(), found = M.suggestions(seen, M.clean(audit.business)), reading = wanted ? M.aiReading(audit.business, true) : null;
        tell(found.length ? '' : CB.pagesRead(audit.pages_checked || 0) + '. Nothing new to add.');
        if (reading && !reading.used) note.prepend.apply(note, CB.aiReading.note(reading.note, reading.refused).concat(' '));
        if (found.length) suggest(found, seen, !!reading && reading.used);
      } catch (error) { if (here()) tell(error.message || 'Your website could not be read. Try again.', true); }
      finally { if (here()) { again.disabled = false; again.textContent = 'Read my website again'; ai.lock(false); } }
    }
    // seen: the facts these were compared with. Only what a suggestion adds to them is saved.
    function suggest(found, seen, byAi) {
      var list = suggestions(found, byAi, async function (s) { await set(s.field, s.value, seen[s.field]); if (parts) parts.forEach(function (p) { p.draw(); }); }, function () { tell('All done.'); again.focus(); });
      ideas.replaceChildren(list.el); list.focus();
    }

    /* ---------- the block ---------- */
    function top(when, button, extra) {
      return h('div', { class: 'bz-top' }, h('p', {}, site ? h('a', { class: 'bz-quiet', href: site, target: '_blank', rel: 'noopener noreferrer', text: CB.host(site) }) : null, h('span', { text: when })), extra, button);
    }
    function block(title, body) { return h('section', { class: 'bz-block' }, h('h3', { text: title }), body); }
    function context(more) {
      return Object.assign({ get: saver.facts, set: set, typed: function (part) { return slug + '/business/' + part; }, readOnly: CB.demo, saved: function (spec) { tell(spec.label + ' saved.'); } }, more);
    }
    // Facts that were typed on an earlier visit, or before another save drew this page again, are open with their words.
    function resume(sold, about) {
      if (CB.typed && !CB.demo) CB.typed.ready().then(function () {
        function kept(part) { return !!CB.typed.kept(slug + '/business/' + part); }
        card.FACTS.forEach(function (fact) { if (kept('fact/' + fact.key)) about.open(fact.key, true); });
        if (sold) sold.resume(kept);
      });
    }
    function draw() {
      var ctx = context({ unread: function () { return !saver.reply().read_on; }, namesExtra: tryNames }), sold = card.sells(ctx), about = card.about(ctx), readOn = saver.reply().read_on;
      parts = [sold, about];
      again = h('button', { type: 'button', class: 'btn ghost big', text: 'Read my website again', onclick: readAgain });
      ai = CB.aiReading.box(false);
      var when = readOn ? 'Read on ' + CB.day(readOn) : CB.demo ? 'Sample: sign in to edit your own' : 'What your website sells has not been read yet';
      var business = block('Your business', about.el);
      if (!CB.demo) business.appendChild(h('p', { class: 'bz-brief' }, briefButton(slug, saver.facts, tell)));
      root.replaceChildren(top(when, CB.demo ? null : again, ai.el), CB.waitNote(), note, ideas, block('What you sell', sold.el), business);
      resume(sold, about);
    }
    // error: why the full block could not be loaded; null when this service does not have it.
    function drawPlain(error) {
      var about = card.about(context({ only: ALWAYS_KEPT }));
      parts = [about];
      tell('');
      var trouble = error ? CB.retry.note(error, 'what your website sells', load) : null;
      root.replaceChildren.apply(root, [top(error ? '' : 'Citebase cannot list what you sell for this project yet.', null), trouble, CB.waitNote(), note, block('Your business', about.el)].filter(Boolean));
      if (error) CB.retry.watch(root, load);
      resume(null, about);
    }
    var loads = 0, loaded = false;
    async function load() {
      var turn = ++loads, slow = null;
      if (!saver) { // asked again, the page keeps what it shows until the answer is there
        root.replaceChildren(h('p', { class: 'bz-note', role: 'status' }, CB.partWait('Loading what Citebase knows about your business…', 'list')), CB.waitNote());
        slow = CB.retry.slowly(root, load);
      }
      var reply = null, trouble = null;
      if (CB.hasProjectWork) { try { reply = await CB.work(slug, 'business_get', {}); } catch (error) { trouble = CB.businessSaver.unsupported(error) ? null : error; } }
      if (slow) slow.stop();
      if (alive !== CB.sessionId() || loaded) return;
      if (!reply && turn !== loads) return; // a newer question is still on its way
      if (reply) { loaded = true; CB.retry.forget(root); saver = CB.businessSaver.open(slug, reply, function (r) { return withProfile(factsOf(r, project), earlier, r.edited); }); draw(); }
      else { saver = CB.businessSaver.plain(slug, known(project)); drawPlain(trouble); }
    }
    // What the setup page read before business facts existed: shown where nothing better is saved yet.
    function seed(profile) {
      earlier = profile || null;
      if (saver) { saver.again(); parts.forEach(function (p) { p.draw(); }); }
    }
    load();
    return { el: root, seed: seed };
  }

  CB.aboutWebsite = { mount: mount, factsOf: factsOf, withProfile: withProfile };
})();
