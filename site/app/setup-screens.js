/* The simple screens of a new project (setup-flow.js decides when each is shown): the address field, "could not be
   read", the end of practice, and the "Continue your setup" line. Each returns {el, focus}. Website text is untrusted
   and only ever set with textContent. Uses window.CB, setup-report-model.js, business-model.js. */
(function () {
  'use strict';
  var CB = window.CB, h = CB.h, F = CB.flows, S = CB.setupModel, B = CB.businessModel;
  var GET = ['What you sell, with prices', 'Site health and what to fix first', 'Competitors to compare yourself with', 'Questions buyers ask AI tools'];

  function main(label, run) { return h('button', { type: 'button', class: 'btn big', text: label, onclick: run }); }
  function plain(label, run) { return h('button', { type: 'button', class: 'btn ghost big', text: label, onclick: run }); }
  // The second way beside the one main button: words, not a second button.
  function quiet(label, run) { return h('button', { type: 'button', class: 'btn link', text: label, onclick: run }); }
  function unfinished(draft) { return !!draft && (!!draft.audit || Object.keys(draft.edits).length > 0); }
  function question(host, text, buttons) {
    CB.clear(host).appendChild(h('div', { class: 'su-notice' }, h('p', { text: text }), h('div', { class: 'su-notice-go' }, buttons)));
  }

  /* ---------- the one choice before a read: AI reads along, unless it is turned off here ---------- */
  // One line of words with a text button, in place of a tick box. on: how it starts. can: a promise without a time
  // limit, true when this service offers the AI reading. The line stands from the first moment: whoever presses
  // before that answer has seen that AI reads along and how to turn it off. Only a real no takes the line away. A
  // slow answer is never a no: until then a press sends what the person chose, or how the line started.
  // choice(): true or false, or null when the service cannot: then nothing was chosen and nothing is promised.
  function aiChoice(on, can) {
    var is = !!on, cannot = !!CB.demo, words = h('span', { role: 'status' }), button = h('button', { type: 'button', class: 'bz-link' });
    var root = h('p', { class: 'su-ai' }, words, ' ', button);
    // The words on the button change, so its name says the whole state: no second mark for the same thing.
    function draw() {
      words.textContent = is ? 'Citebase uses AI to read what you sell.' : 'AI reading is off for this website.';
      button.textContent = is ? 'Turn off' : 'Turn on';
      button.setAttribute('aria-label', is ? 'Turn off AI reading' : 'Turn on AI reading');
    }
    function answered(yes) { cannot = !yes; root.hidden = cannot; }
    button.addEventListener('click', function () { is = !is; draw(); });
    root.hidden = cannot; draw();
    can.then(answered, function () { answered(false); });
    return { el: root, choice: function () { return cannot ? null : is; }, set: function (next) { is = !!next; draw(); },
      lock: function (locked) { button.disabled = locked; } };
  }

  /* ---------- one address, one button ---------- */
  // Before a website is read: is it saved already, and would this replace a setup that is not finished?
  // ai: the choice about AI. Every button here asks it anew, as it may have changed since the button before.
  async function decide(url, host, ai, ctx) {
    var projects = await ctx.projects(), older = await CB.setupDraft.read();
    if (!ctx.active()) return;
    var same = older && S.hostOf(older.address) === S.hostOf(url) ? older : null, saved = S.findSite(projects, url, same);
    function next() {
      if (same || !unfinished(older)) { ctx.read(url, same, ai.choice(), projects); return; }
      question(host, 'This replaces your unfinished setup for ' + S.shownHost(older.address) + '.',
        [plain('Replace it', function () { ctx.read(url, null, ai.choice(), projects); }), plain('Continue that one', function () { ctx.resume(older); })]);
    }
    if (!saved) { next(); return; }
    question(host, S.shownHost(url) + ' is already saved as ' + (saved.label || saved.brand || saved.project) + '.',
      [plain('Open it', function () { ctx.openSaved(saved.project); }), plain('Add it again', next)]);
  }
  async function offerEarlier(host, input, typed, ai, ctx) {
    var older = await CB.setupDraft.read();
    if (!ctx.active() || !older) return;
    if (!unfinished(older)) {
      if (!typed && !input.value) { input.value = S.shownHost(older.address); if (older.ai === false) ai.set(false); }
      return;
    }
    host.appendChild(strip(older, function () { ctx.resume(older); }, function () { CB.setupDraft.drop(); CB.clear(host); input.focus(); }));
  }
  // ctx: {practice, withAi (how the choice about AI starts), active(), projects() -> the saved ones or null,
  // read(url, draft or null, the choice about AI or null, projects), resume(draft), openSaved(project)}.
  function address(typed, ctx) {
    var input = h('input', { type: 'text', inputmode: 'url', id: 'su-address', autocapitalize: 'none', spellcheck: 'false', autocomplete: 'url', placeholder: 'yourbrand.com', readonly: ctx.practice,
      'aria-describedby': 'su-address-note su-address-err' });
    input.value = ctx.practice ? S.hostOf(CB.setupSample.address) : typed || '';
    var err = h('p', { class: 'bz-err', id: 'su-address-err', role: 'alert' }), ask = h('div', { class: 'su-ask', 'aria-live': 'polite' }), earlier = h('div', {}), wait = ctx.practice ? null : CB.waitNote();
    var go = h('button', { type: 'submit', class: 'btn big', text: 'Audit my website' });
    // The line about AI stands under the button, also on a phone. Practice reads nothing, so it has none.
    var ai = aiChoice(ctx.withAi, ctx.practice ? Promise.resolve(false) : CB.aiReading.offered());
    var note = h('p', { class: 'su-small', id: 'su-address-note', text: ctx.practice ? 'Practice with a made-up bakery. Nothing is read or saved.' : 'Reads up to ' + S.FULL_PAGES + ' public pages.' });
    var form = h('form', { class: 'su-start', novalidate: true }, h('h2', { text: 'Add your website' }), earlier,
      h('label', { class: 'su-k', for: 'su-address', text: 'Website address' }), h('div', { class: 'su-address' }, input, err, go, ai.el), wait, ask, note,
      h('div', { class: 'su-get' }, h('h3', { text: 'What you get' }), h('ul', {}, GET.map(function (t) { return h('li', { text: t }); }))));
    input.addEventListener('input', function () { err.textContent = ''; CB.clear(ask); });
    function busy(on) { go.disabled = on; go.textContent = on ? 'Checking…' : 'Audit my website'; ai.lock(on); }
    async function send() {
      if (go.disabled) return;
      CB.clear(ask); err.textContent = '';
      if (ctx.practice) { ctx.read(CB.setupSample.address, null, null); return; }
      var url;
      try { url = F.projectWebsite(input.value).href; } catch (error) { err.textContent = error.message; input.focus(); return; }
      busy(true);
      await decide(url, ask, ai, ctx);
      busy(false);
    }
    form.addEventListener('submit', function (event) { event.preventDefault(); return send(); });
    if (!ctx.practice) offerEarlier(earlier, input, typed, ai, ctx);
    return { el: form, focus: function () { (ctx.practice ? go : input).focus(); }, send: send };
  }

  /* ---------- the site could not be read ---------- */
  function reasonOf(audit) { return CB.siteFindings.plainReason(audit && audit.headline) || 'The website did not answer in a way Citebase can read.'; }
  // A lost connection is told for this window; every other refusal keeps the wording the whole dashboard uses.
  function isLost(error) { return /could not reach|failed to fetch|networkerror|load failed|did not answer in time/i.test(String((error && error.message) || error)); }
  function trouble(node, error, lost) {
    if (isLost(error)) {
      CB.clear(node).appendChild(h('div', { class: 'form-err', role: 'alert' }, CB.icon('alert', 'fb-icon sm'), h('span', { text: lost })));
    } else F.errorIn(node, error);
  }
  // The person can go on without the website: a name is enough. go(draft) gets what they typed as their own words.
  function byHand(draft, go) {
    var b = S.view(draft), err = h('p', { class: 'bz-err', role: 'alert' });
    var name = h('input', { type: 'text', maxlength: String(B.MAX.name), autocomplete: 'organization' }), line = h('input', { type: 'text', maxlength: String(B.MAX.summary), autocomplete: 'off' });
    name.value = b.name; line.value = b.summary;
    var country = h('select', {}, h('option', { value: '', text: 'Choose a country' }), B.countries().map(function (c) { return h('option', { value: c.code, text: c.name, selected: !!b.country && b.country.code === c.code }); }));
    function field(label, control) { return h('label', { class: 'bz-field' }, h('span', { text: label }), control); }
    var form = h('form', { class: 'su-manual', novalidate: true }, h('h3', { text: 'Or go on without it' }), field('Business name', name), field('What you do, in one line', line), field('Country', country), err,
      h('button', { type: 'submit', class: 'btn ghost big', text: 'Continue' }));
    form.addEventListener('submit', function (event) {
      event.preventDefault();
      if (!B.tidy(name.value)) { err.textContent = 'Add your business name.'; name.focus(); return; }
      var next = S.edit(draft, 'name', B.tidy(name.value, B.MAX.name));
      if (B.tidy(line.value)) next = S.edit(next, 'summary', B.tidy(line.value, B.MAX.summary));
      if (country.value) next = S.edit(next, 'country', { code: country.value, name: B.countryName(country.value), why: '' });
      go(next);
    });
    return form;
  }
  // found: {audit, problem} - what the service said about the site, or why no answer came.
  function unread(draft, found, ctx) {
    var host = S.shownHost(draft.address), why = h('div', { class: 'su-why' }), seen = found.audit && found.audit.unreadable_kind ? CB.siteFindings.unreadable(found.audit) : null;
    var title = h('h2', { tabindex: '-1', text: seen ? seen.title : 'We could not read ' + host });
    var said = seen ? seen.next : found.audit ? reasonOf(found.audit) : S.noAnswer(found.problem);
    if (seen) why.appendChild(h('p', { class: 'su-host', text: host }));
    if (said) why.appendChild(h('p', { text: said }));
    else trouble(why, found.problem || new Error('The website could not be read.'), 'Citebase could not be reached, so your site was not read. Check your connection, then try again.');
    var el = h('div', { class: 'su-unread' }, title, why, h('div', { class: 'su-go' }, main('Try again', ctx.again), plain('Change the address', ctx.change)), byHand(draft, ctx.go));
    return { el: el, focus: function () { title.focus({ preventScroll: true }); } };
  }

  /* ---------- the end of practice ---------- */
  function practised(openSample) {
    var title = h('h2', { tabindex: '-1', text: 'Practice finished' });
    var el = h('div', { class: 'su-practised' }, title, h('p', { text: 'Nothing was saved. After your own first AI check you see a result like the sample below.' }));
    CB.setupSample.result().then(function (found) {
      if (!found || !el.isConnected) return;
      el.appendChild(CB.firstResult.panel(found.model, { practice: true, name: found.name, actions: [
        h('a', { class: 'btn big', href: './?signin=1#/new' }, h('span', { class: 'lchip', 'aria-hidden': 'true' }, CB.logo('apify', 14)), 'Sign in with Apify'),
        plain('Go to the sample dashboard', function () { openSample(found.project); })] }));
    }, function () { /* The text above already says how practice ended. */ });
    return { el: el, focus: function () { title.focus({ preventScroll: true }); } };
  }

  /* ---------- "Continue your setup": on the Projects page and on the first screen ---------- */
  function openedOn(draft) {
    if (!draft.at) return '';
    var d = new Date(draft.at), two = function (n) { return String(n).padStart(2, '0'); };
    return ', last opened ' + CB.day(d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()));
  }
  function strip(draft, resume, discard) {
    var host = S.shownHost(draft.address);
    return h('section', { class: 'su-strip', 'aria-label': 'Unfinished setup' }, CB.journey.badge(S.view(draft).name || host, 'sm'),
      h('p', {}, h('b', { text: 'Continue your setup' }), h('span', { text: host + openedOn(draft) })),
      h('div', { class: 'su-notice-go' }, plain('Discard', discard), plain('Continue', resume)));
  }

  CB.setupScreens = { address: address, unread: unread, practised: practised, strip: strip, trouble: trouble, isLost: isLost, unfinished: unfinished, main: main, plain: plain, quiet: quiet, aiChoice: aiChoice, reasonOf: reasonOf };
})();
