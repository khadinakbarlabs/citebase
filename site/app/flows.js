/* Citebase dashboard actions: dialogs, new project, site check, paid AI check (start, watch, import), schedules,
   next steps, report, questions. Everything goes through Citebase's own tools or Apify's API with the visitor's
   own token. Paid starts show their data charge cap and check the account's current usage before submission. */
(function () {
  'use strict';
  var CB = window.CB, h = CB.h;
  var F = CB.flows = {};
  F.setupAddress = 'https://mcp.apify.com/?actors=khadinakbar/citebase&tools=fetch-actor-details,call-actor,get-actor-run,get-dataset-items,get-key-value-store-record,abort-actor-run';

  /* ---------- dialog and small helpers ---------- */
  F.dialog = function (title, body, buttons, opts) {
    opts = opts || {};
    var account = CB.sessionId();
    var dlg = h('dialog', { class: 'dlg' + (opts.wide ? ' wide' : '') + (opts.full ? ' full' : ''), 'aria-label': title });
    // The page this window belongs to. When the address moves to another page, the window closes (see below).
    dlg.dataset.page = pagePath();
    var foot = h('div', { class: 'dlg-foot' });
    function close() { if (dlg.open) dlg.close(); dlg.remove(); }
    dlg.addEventListener('click', function (event) {
      if (account === CB.sessionId()) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      close();
    }, true);
    (buttons || []).forEach(function (b) {
      var btn = h('button', { type: 'button', class: 'btn' + (b.ghost ? ' ghost' : '') + (b.danger ? ' danger' : ''), text: b.label });
      btn.addEventListener('click', function () { if (b.onclick) b.onclick(close, btn); else close(); });
      foot.appendChild(btn);
    });
    dlg.appendChild(h('div', { class: 'dlg-head' }, h('h2', { text: title }), h('button', { type: 'button', class: 'x', 'aria-label': 'Close', onclick: close }, CB.icon ? CB.icon('x', 'ic') : '×')));
    dlg.appendChild(h('div', { class: 'dlg-body' }, body));
    if (buttons && buttons.length) dlg.appendChild(foot);
    dlg.addEventListener('cancel', function (e) { e.preventDefault(); close(); });
    dlg.addEventListener('cb-route', close);
    if (CB.a11y) CB.a11y.trap(dlg); // Tab stays inside the window
    document.body.appendChild(dlg); dlg.showModal();
    return { close: close, el: dlg, foot: foot };
  };
  // A window opened from a link (for example Outreach "?open=…") must not stay on top of another page: when the
  // address changes to a different page, by Back, Forward or a link, every window opened on the old page closes.
  // A flow that closes its own window before it moves on is not affected, and a new "?…" on the same page is not a move.
  function pagePath() { return (typeof location === 'undefined' ? '' : location.hash.split('?')[0]) || '#/'; }
  F.pagePath = pagePath;
  if (typeof window.addEventListener === 'function') window.addEventListener('hashchange', function () {
    var now = pagePath();
    Array.from(document.querySelectorAll('dialog.dlg')).forEach(function (dlg) {
      if (dlg.dataset.page && dlg.dataset.page !== now) dlg.dispatchEvent(new Event('cb-route'));
    });
  });
  function field(label, input, hint) { return h('label', { class: 'field' }, h('span', { text: label }), input, hint ? h('small', { text: hint }) : null); }
  function busy(btn, on, text) { if (!btn) return; btn.disabled = on; if (text) btn.textContent = text; }
  function slugify(t) { return String(t || '').toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40); }
  function lines(t) { return String(t || '').split('\n').map(function (x) { return x.trim(); }).filter(Boolean); }
  function progress(list) {
    var ol = h('ol', { class: 'progress-steps' });
    var items = list.map(function (t) { var li = h('li', { text: t }); ol.appendChild(li); return li; });
    return { el: ol, set: function (i, state, text) { items[i].className = state; if (text) items[i].textContent = text; } };
  }
  function actorPath(name) { return 'acts/' + String(name).replace('/', '~'); }
  F.copy = function (text, btn, said) {
    (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject()).then(function () {
      CB.toast(said || 'Copied');
      if (btn) CB.done(btn, 'Copied');
    }, function () { CB.toast('Copy failed: select the text and copy it by hand.', true); });
  };
  F.copyBox = function (text, label) {
    var b = h('button', { type: 'button', class: 'btn tiny', text: label || 'Copy' });
    b.addEventListener('click', function () { F.copy(text, b); });
    return h('div', { class: 'copybox' }, h('code', { text: text }), b);
  };
  function errorIn(body, e) {
    var why = CB.explainError(e), plain = e && e.plain;
    if (plain && plain.kind !== 'other') {
      // Something the person can fix themselves: say what, and offer the page that fixes it.
      var slug = (pagePath().match(/^#\/p\/([^/]+)/) || [])[1];
      var go = { setup: ['setup', 'Finish setup'], connect: ['connections', 'Open Connections'] }[plain.kind];
      CB.clear(body).appendChild(h('div', { class: 'dlg-need', role: 'alert' }, CB.icon('info', 'fb-icon'),
        h('div', {}, h('b', { text: plain.title }), h('p', { text: plain.hint }),
          slug && go ? h('a', { class: 'btn', href: CB.nav.href(slug, go[0]), text: go[1] }) : null)));
      return;
    }
    CB.clear(body).appendChild(CB.usage.errorDetails(e) || h('div', { class: 'form-err', role: 'alert' }, CB.icon('alert', 'fb-icon sm'),
      h('span', {}, h('b', { text: why.kind === 'other' ? (e.message || why.title) : why.title + '. ' }), why.kind === 'other' ? null : why.hint)));
  }

  function sampleOnly() {
    if (!CB.demo) return false;
    CB.toast('Sign in with Apify to save your own project or run a check.', { tone: 'info' });
    return true;
  }

  /* ---------- new project ---------- */
  var activeSiteAudits = new Set();
  function runSiteAudit(project, url, pages) {
    var key = CB.sessionId() + '/' + project;
    if (activeSiteAudits.has(key)) return Promise.reject(new Error('A site audit is already running for this project.'));
    activeSiteAudits.add(key);
    return CB.tool('audit_site', { project: project, url: url, max_pages: pages }).finally(function () { activeSiteAudits.delete(key); });
  }
  function auditReceipt(audit) {
    var blocked = audit.status === 'unreadable';
    var title = blocked ? 'The site could not be read' : audit.saved ? 'Site audit saved' : 'Site audit finished';
    var counts = audit.counts || {}, first = (audit.problems || [])[0];
    var metrics = [
      [Number.isFinite(audit.health_score) ? audit.health_score + '/100' : null, 'Site health'],
      [audit.pages_checked, 'Pages checked'], [counts.fail, 'High priority'], [counts.warn, 'Warnings']
    ].filter(function (item) { return item[0] != null; });
    return h('section', { class: 'audit-receipt', role: 'status' }, h('h3', { text: title }),
      blocked ? h('p', { text: audit.headline || 'Check the address and crawler access, then run a new audit.' }) :
        h('dl', {}, metrics.map(function (item) { return h('div', {}, h('dt', { text: item[1] }), h('dd', { text: String(item[0]) })); })),
      audit.status === 'partial' ? h('p', { text: 'The crawl reached its time limit. The results cover the pages it could read.' }) : null,
      !blocked && first && first.check ? h('div', { class: 'audit-first-finding' }, h('b', { text: first.check }),
        first.detail ? h('p', { text: first.detail }) : null) : null);
  }
  function projectWebsite(value) {
    var text = value.trim();
    if (!text || /\s|\\/.test(text)) throw new Error('Enter a website such as yourbrand.com.');
    var url;
    try {
      var address = /^[a-z][a-z\d+.-]*:/i.test(text) ? text : 'https://' + text;
      url = new URL(address);
    } catch (_) { throw new Error('Enter a website such as yourbrand.com.'); }
    if (url.username || url.password) throw new Error('Use a website address without a username or password.');
    if (!/^https?:$/.test(url.protocol) || !url.hostname.includes('.') || /^\/\//.test(text)) {
      throw new Error('Enter a website such as yourbrand.com.');
    }
    if (url.href.length > 200) throw new Error('Use a website address of 200 characters or fewer.');
    return url;
  }
  F.projectWebsite = projectWebsite;
  // Country and language of a project: the same two controls in the new-project flow and in Brand details.
  // saved = {country, language} fills them in. problem() names the first field to fix, or null.
  function marketFields(saved) {
    saved = saved || {};
    var language = h('input',{type:'text', placeholder:'e.g. en', maxlength:'8'});
    var regions = typeof Intl.DisplayNames === 'function' ? new Intl.DisplayNames(['en'],{type:'region'}) : null;
    var markets = 'ae au bd be br ca ch de eg es fr gb id ie in it jp ke mx my ng nl nz ph pk pl pt sa se sg us za'.split(' ');
    var choices = markets.map(function (code) { return [code,regions ? regions.of(code.toUpperCase()) : code.toUpperCase()]; })
      .sort(function (a,b) { return a[1].localeCompare(b[1]); });
    var country = h('select', {}, h('option',{value:'',text:'Choose a market'}),
      choices.map(function (c) { return h('option', {value:c[0],text:c[1]}); }), h('option',{value:'other',text:'Another country…'}));
    var customCountry = h('input',{type:'text',maxlength:'2',placeholder:'Two-letter code',autocapitalize:'characters'});
    var otherMarket = field('Country code',customCountry,'Use the two-letter code, such as DK for Denmark.');
    otherMarket.hidden = true;
    country.onchange = function () { otherMarket.hidden = country.value !== 'other'; if (!otherMarket.hidden) customCountry.focus(); };
    var known = String(saved.country || '').toLowerCase();
    if (markets.indexOf(known) >= 0) country.value = known;
    else if (/^[a-z]{2}$/.test(known)) { country.value = 'other'; customCountry.value = known.toUpperCase(); otherMarket.hidden = false; }
    if (saved.language) language.value = saved.language;
    function code() { return country.value === 'other' ? customCountry.value.trim().toLowerCase() : country.value; }
    return { language: language, regions: regions, country: country, customCountry: customCountry, otherMarket: otherMarket,
      code: code, languageCode: function () { return language.value.trim().toLowerCase(); },
      name: function (value) {
        var c = value == null ? code() : String(value);
        if (!/^[a-z]{2}$/i.test(c)) return '';
        try { return regions ? regions.of(c.toUpperCase()) : c.toUpperCase(); } catch (_) { return c.toUpperCase(); }
      },
      problem: function () {
        if (country.value === 'other' && !/^[a-z]{2}$/.test(code())) return { input: customCountry, message: 'Enter the two-letter country code or choose a market.' };
        if (language.value.trim() && !/^[a-z]{2,3}(?:-[a-z0-9]{2,4})?$/i.test(language.value.trim())) return { input: language, message: 'Use a language code such as en or fr.' };
        return null;
      } };
  }
  F.marketFields = marketFields;
  F.field = field;
  // New project: a calm full-screen flow of 5 short screens (website, what buyers ask, rivals, an optional Google
  // step, review), then the site check only after the user clicks "Create and check the site". "Skip for now"
  // saves the project with no check. In the sample dashboard the same screens run as practice: nothing is saved,
  // nothing is charged, and it ends with a sample first result. done(project, {connect}) hears where to go next.
  F.newProject = function (done, onDirectoryChange) {
    var practice = !!CB.demo;
    var account = CB.sessionId();
    var site = h('input', { type: 'text', inputmode: 'url', required: true, autocapitalize: 'none', spellcheck: 'false', placeholder: 'yourbrand.com', autocomplete: 'url' });
    var name = h('input', { type: 'text', placeholder: 'Your brand', maxlength: 200, autocomplete: 'organization' });
    var slug = h('input', { type: 'text', placeholder: 'yourbrand-com', maxlength: 40, spellcheck: 'false', autocapitalize: 'none' });
    var rivals = h('input', { type: 'text', placeholder: 'Rival One, Rival Two' });
    var marketUi = marketFields(), language = marketUi.language, regions = marketUi.regions, country = marketUi.country,
      customCountry = marketUi.customCountry, otherMarket = marketUi.otherMarket;
    var qs = h('textarea', { rows: '3', placeholder: 'Which payroll software works for a ten-person company?' });
    var touched = false, named = false;
    function hostNow() {
      try { return projectWebsite(site.value).hostname.replace(/^www\./i,''); } catch (_) { return ''; /* Still entering an address. */ }
    }
    // What the address alone tells us: the site and the brand name it is saved under. Nothing is looked up here.
    var siteCard = h('div', { class: 'wiz-found', 'aria-live': 'polite' });
    function drawFound() {
      var brand = W.brandFrom(hostNow());
      CB.clear(siteCard);
      if (!brand) return;
      var shown = name.value.trim() || brand.name;
      siteCard.append(CB.journey.badge(shown, 'lg'), h('div', {}, h('p', { class: 'wiz-found-k', text: 'Your site' }),
        h('p', { class: 'wiz-found-v', text: brand.host }),
        h('p', { class: 'wiz-found-s', text: 'Saved under the brand name "' + shown + '". Change it under More options.' })));
    }
    name.addEventListener('input', function () { named = true; drawFound(); });
    slug.addEventListener('input', function () { touched = true; });
    site.addEventListener('input', function () {
      var host = hostNow();
      if (!named) name.value = host;
      if (!touched) slug.value = slugify(host);
      drawFound();
    });
    var err = h('div', { class: 'form-err', role: 'alert' });
    // One question per screen (CB.setupWizard). Only the website is required. Country, language and names wait
    // under "More options" so the first screen is one field.
    var W = CB.setupWizard, at = 0, google = 'skip', fromReview = false;
    function countryName() {
      var code = country.value === 'other' ? customCountry.value.trim() : country.value;
      if (!/^[a-z]{2}$/i.test(code)) return '';
      try { return regions ? regions.of(code.toUpperCase()) : code.toUpperCase(); } catch (_) { return ''; }
    }
    function rivalNames() { return rivals.value.split(',').map(function (x) { return x.trim(); }).filter(Boolean); }
    var picker = W.topicPicker(function () { return { country: countryName(), rivals: rivalNames() }; });
    var options = h('details', { class: 'work-details project-options' }, h('summary', { text: 'More options' }),
      h('div', { class: 'project-options-fields' },
        h('div', { class: 'two' }, field('Brand name', name), field('Project name', slug, '3 to 40 letters, numbers or dashes.')),
        h('div', { class: 'two' }, field('Country', country, 'AI answers change by country. Leave it empty for any market.'),
          field('Language code', language, 'For example, en or fr.')), otherMarket));
    var money = h('p', { class: 'wiz-money', id: 'wiz-money-' + Date.now().toString(36) },
      h('b', { text: 'Create and check the site: ' }), CB.money.line(),
      h('span', { text: ' Save without checking costs nothing extra. You can check the site later.' }));
    function points(title, icon, list) {
      return h('div', {}, h('h4', { text: title }), h('ul', {}, list.map(function (t) { return h('li', {}, CB.icon(icon), h('span', { text: t })); })));
    }
    // Informative only: Google needs a saved project to connect to, so the choice is remembered for after setup.
    var googleCard = h('section', { class: 'wiz-google', 'aria-label': 'Google Search Console' },
      h('div', { class: 'wiz-google-top' }, CB.logoTile('gsc', 'xl'), h('div', {}, h('p', { class: 'wiz-google-name', text: 'Google Search Console' }),
        h('p', { class: 'wiz-google-sub', text: 'Free. Read-only.' }))),
      h('p', { class: 'wiz-google-gain' }, CB.icon('chart'), h('span', { text: 'You get: Google clicks, searches and pages on your dashboard.' })),
      h('div', { class: 'wiz-cc' },
        points('Citebase can', 'check', ['Read your clicks, searches and pages for the last 28 days', 'Refresh that report once a week']),
        points('Citebase can’t', 'x', ['Change anything in Search Console', 'Read your email or files'])));
    var reviewList = h('ul', { class: 'wiz-review' });
    function drawReview() {
      var rows = W.reviewRows({ host: hostNow(), name: name.value.trim(), topics: picker.topics(),
        questions: picker.questions().length + lines(qs.value).length, rivals: rivalNames(), google: google });
      CB.clear(reviewList);
      rows.forEach(function (row) {
        var index = W.steps.findIndex(function (st) { return st.key === row.key; });
        reviewList.appendChild(h('li', {}, h('span', { class: 'wiz-review-ic', 'aria-hidden': 'true' }, CB.icon(row.icon)),
          h('div', { class: 'wiz-review-b' }, h('p', { class: 'wiz-review-k', text: row.label }), h('p', { class: 'wiz-review-v', text: row.value })),
          h('button', { type: 'button', class: 'btn tiny', 'aria-label': 'Edit ' + row.label, text: 'Edit', onclick: function () { fromReview = true; show(index); } })));
      });
    }
    var content = {
      website: [field('Website', site), siteCard, options],
      topics: [picker.el, h('details', { class: 'work-details project-options' }, h('summary', { text: 'Write your own questions' }),
        h('div', { class: 'project-options-fields' }, field('Buying questions', qs, 'One per line, as a customer would ask an AI.')))],
      rivals: [field('Competitors', rivals, 'Optional. Separate brand names with commas. You can add rivals later.')],
      google: [googleCard],
      review: [reviewList, money]
    };
    var screens = W.steps.map(function (s) {
      return h('section', { class: 'wiz-screen', 'data-step': s.key }, h('h3', { tabindex: '-1', text: s.title }),
        h('p', { class: 'wiz-lead', text: s.lead }), content[s.key],
        h('p', { class: 'wiz-tip' }, CB.icon(s.key === 'review' || s.key === 'website' ? 'shield' : 'bulb'), h('span', { text: s.tip })),
        s.key === 'review' || s.key === 'website' ? h('p', { class: 'wiz-tip wiz-safe-phone' }, CB.icon('shield'),
          h('span', { text: 'Nothing changes on your site. You approve every email and every fix.' })) : null);
    });
    var stepBar = h('div', { class: 'wiz-stepbar' }), railBox = h('div', {});
    var fields = h('fieldset', { class: 'project-form-fields wiz' }, screens);
    var status = h('div', { class: 'project-create-status', hidden: true });
    var top = h('div', { class: 'wiz-top' }, stepBar), col = h('div', { class: 'wiz-col' },
      practice ? h('p', { class: 'wiz-practice', text: 'Practice: this is the sample dashboard, so nothing is saved and nothing is charged.' }) : null,
      top, fields, status, err);
    var form = h('form', { class: 'form project-create wiz-form', novalidate: true },
      h('aside', { class: 'wiz-rail', 'aria-label': 'Setup steps' }, railBox,
        h('p', { class: 'wiz-safe' }, CB.icon('shield'), h('span', { text: 'Nothing changes on your site. You approve every email and every fix.' }))),
      h('div', { class: 'wiz-main' }, col), h('button', { type: 'submit', hidden: true, tabindex: '-1', text: 'Create and check the site' }));
    var CHECK = 'Create and check the site', SKIP = 'Save without checking';
    var d = F.dialog('New project', form, [{ label: 'Cancel', ghost: true, onclick: function (close) { if (askDiscard()) close(); } }, { label: 'Back', ghost: true, onclick: function () { show(at - 1); } },
      { label: 'Next', onclick: function () { next(); } },
      { label: 'Connect after setup', onclick: function () { google = 'after'; show(afterEdit(at + 1)); } },
      { label: 'Skip this step', ghost: true, onclick: function () { google = 'skip'; show(afterEdit(at + 1)); } },
      { label: SKIP, ghost: true, onclick: function (close, btn) { submit(close, btn, false); } },
      { label: CHECK, onclick: function (close, btn) { submit(close, btn, true); } }], { wide: true, full: true });
    var buttons = Array.from(d.foot.children), cancelBtn = buttons[0], backBtn = buttons[1], nextBtn = buttons[2];
    var connectBtn = buttons[3], passBtn = buttons[4], skipBtn = buttons[5], primary = buttons[6];
    var savedProject = '', directoryChanged = false;
    // The money line sits right above the button that starts the paid check, and screen readers hear it with the button.
    primary.setAttribute('aria-describedby', money.id);
    skipBtn.classList.add('wiz-skip'); passBtn.classList.add('wiz-skip');
    connectBtn.prepend(h('span', { class: 'lchip', 'aria-hidden': 'true' }, CB.logo('gsc', 14)));
    // One Back button: a text link above the question on wide screens, an arrow beside the progress bar on phones.
    backBtn.className = 'wiz-back'; backBtn.replaceChildren(CB.icon('back'), h('span', { text: 'Back' }));
    top.prepend(backBtn);
    nextBtn.after(h('span', { class: 'wiz-kbd', 'aria-hidden': 'true' }, 'or press ', h('kbd', { text: 'Enter ↵' })));
    // The buttons sit under the question (and stick to the bottom on phones), not in a separate footer.
    col.appendChild(d.foot);
    // Esc, the X and Cancel never throw away a filled form without asking first.
    var discard = h('div', { class: 'wiz-discard', role: 'alertdialog', 'aria-label': 'Discard your setup?', hidden: true },
      h('p', { text: 'Discard your setup? What you typed will be lost.' }),
      h('div', { class: 'wiz-discard-go' },
        h('button', { type: 'button', class: 'btn', text: 'Keep editing', onclick: function () { discard.hidden = true; screens[at].querySelector('h3').focus(); } }),
        h('button', { type: 'button', class: 'btn ghost', text: 'Discard', onclick: function () { d.close(); } })));
    col.insertBefore(discard, d.foot);
    function dirty() {
      return !savedProject && !fields.hidden && !!(site.value.trim() || picker.topics().length || qs.value.trim() || rivals.value.trim());
    }
    function askDiscard() {
      if (!dirty()) return true;
      discard.hidden = false;
      discard.querySelector('button').focus();
      return false;
    }
    d.el.addEventListener('cancel', function (event) {
      if (askDiscard()) return;
      event.preventDefault(); event.stopImmediatePropagation();
    }, true);
    d.el.querySelector('.dlg-head .x').addEventListener('click', function (event) {
      if (askDiscard()) return;
      event.stopImmediatePropagation();
    }, true);
    function show(i) {
      at = Math.max(0, Math.min(screens.length - 1, i));
      var key = W.steps[at].key, last = key === 'review', onGoogle = key === 'google';
      screens.forEach(function (s, n) { s.hidden = n !== at; });
      CB.clear(stepBar).appendChild(W.progress(at));
      CB.clear(railBox).appendChild(W.rail(at, show));
      if (last) fromReview = false;
      // After an Edit on the review, one button goes straight back to the review. Earlier choices are kept.
      nextBtn.textContent = fromReview ? 'Save and back to review' : 'Next';
      var keepGoogle = onGoogle && google === 'after';
      connectBtn.lastChild.textContent = keepGoogle ? 'Keep: connect after setup' : 'Connect after setup';
      passBtn.textContent = keepGoogle ? 'Do not connect Google' : 'Skip this step';
      backBtn.hidden = at === 0; nextBtn.hidden = last || onGoogle; connectBtn.hidden = passBtn.hidden = !onGoogle;
      skipBtn.hidden = !last; primary.hidden = !last;
      if (key === 'topics') picker.redraw();
      if (last) drawReview();
      // The first screen is one field, so typing starts at once; later screens start at their heading.
      (at === 0 ? site : screens[at].querySelector('h3')).focus();
      form.querySelector('.wiz-main').scrollTop = 0;
    }
    // On the way back from an Edit, the next screen is the review, not the following screen.
    function afterEdit(i) { return fromReview ? screens.length - 1 : i; }
    function next() {
      CB.clear(err);
      if (at === 0) {
        try { projectWebsite(site.value); } catch (error) { invalid(site, error.message); return; }
        if (country.value === 'other' && !/^[a-z]{2}$/i.test(customCountry.value.trim())) {
          invalid(customCountry, 'Enter the two-letter country code or choose a market.'); return;
        }
      }
      show(afterEdit(at + 1));
    }
    // Enter moves on (the last screen starts with its main button); Esc goes back one screen, then closes.
    function advance() {
      if (savedProject || fields.hidden) { primary.click(); return; }
      if (at === screens.length - 1) primary.click(); else next();
    }
    d.el.addEventListener('keydown', function (event) {
      if (fields.hidden || event.defaultPrevented || event.isComposing) return;
      if (event.key === 'Escape' && at > 0) { event.preventDefault(); show(at - 1); return; }
      if (event.key !== 'Enter' || event.target.closest('button, a, textarea, summary, select')) return;
      event.preventDefault(); advance();
    });
    show(0);
    function active() { return account === CB.sessionId() && d.el.isConnected; }
    function refreshDirectory() {
      if (directoryChanged && account === CB.sessionId() && !d.el.isConnected && onDirectoryChange) {
        directoryChanged = false; onDirectoryChange();
      }
    }
    d.el.addEventListener('close', refreshDirectory);
    function invalid(input, message) {
      var i = screens.findIndex(function (sc) { return sc.contains(input); });
      if (i >= 0 && i !== at) show(i);
      var box = input.closest('details');
      if (box) box.open = true;
      err.textContent = message;
      input.focus();
    }
    function existing(p) {
      invalid(slug, 'A project with this name is already saved. Choose another name or open it below.');
      err.appendChild(h('a', { class: 'existing-project', href: CB.nav ? CB.nav.href(p, 'home') : '#/p/' + encodeURIComponent(p) + '/home',
        text: 'Open existing project', onclick: function () { d.close(); } }));
    }
    function finish(close, p) { close(); done(p, { connect: google === 'after' }); }
    function canOpen(p) {
      savedProject = p;
      skipBtn.hidden = true;
      busy(primary, false, 'Open the project');
      primary.removeAttribute('aria-describedby');
      cancelBtn.textContent = 'Close';
    }
    function steps(questions, check) {
      return ['Save your project'].concat(questions ? ['Save your buying questions'] : [], check ? ['Check your site'] : []);
    }
    function waitFor(list) {
      var wait = CB.waiting.panel({ title: list.length > 1 ? 'Setting up your project' : 'Saving your project', steps: list });
      fields.hidden = true; status.hidden = false; form.classList.add('is-working'); CB.clear(status).appendChild(wait.el);
      CB.clear(stepBar); CB.clear(railBox).appendChild(W.rail(screens.length, null));
      if (wait.el.scrollIntoView) wait.el.scrollIntoView({ block: 'nearest' });
      backBtn.hidden = nextBtn.hidden = skipBtn.hidden = connectBtn.hidden = passBtn.hidden = true; primary.classList.remove('ghost');
      return wait;
    }
    // Sample dashboard, last screen: what a first result looks like, filled with the sample project's numbers.
    function practiceResult() {
      CB.history().then(function (r) { return ((r.projects || [])[0] || {}).project; }).then(function (sample) {
        return sample ? CB.history(sample).then(function (data) { return { slug: sample, data: data }; }) : null;
      }).then(function (found) {
        var m = found && CB.firstResult ? CB.firstResult.model(found.data) : null;
        if (!m || !d.el.isConnected) return;
        status.appendChild(CB.firstResult.panel(m, { practice: true, name: (found.data.brand || {}).name, actions: [
          h('a', { class: 'btn big', href: './?signin=1#/new' }, h('span', { class: 'lchip', 'aria-hidden': 'true' }, CB.logo('apify', 14)), 'Sign in with Apify'),
          h('button', { type: 'button', class: 'btn big ghost wiz-skip', text: 'Go to the sample dashboard',
            onclick: function () { d.close(); location.hash = CB.nav.href(found.slug, 'home'); } })] }));
      }, function () { /* The practice note above already says how it ended. */ });
    }
    // Sample dashboard: show the same waiting screen, then say plainly that nothing was saved.
    function practiceRun(btn, check) {
      var questions = picker.questions().length + lines(qs.value).length, list = steps(questions, check);
      var wait = waitFor(list), i = 0;
      busy(btn, true, check ? 'Checking…' : 'Saving…'); primary.hidden = btn !== primary;
      (function tick() {
        if (!d.el.isConnected) return;
        if (i > 0) wait.set(i - 1, 'done');
        if (i === list.length) {
          savedProject = 'practice'; btn.hidden = true;
          status.appendChild(h('div', { class: 'audit-receipt', role: 'status' }, h('h3', { text: 'Practice finished' }),
            h('p', { text: 'This is the sample dashboard, so nothing was saved and nothing was charged. After your own first AI check you see your first result, like the sample below.' })));
          practiceResult();
          cancelBtn.hidden = true;
          return;
        }
        wait.set(i, 'doing'); i++;
        setTimeout(tick, 900);
      })();
    }
    async function submit(close, btn, check) {
      if (btn.disabled) return;
      if (savedProject) { if (savedProject === 'practice') close(); else finish(close, savedProject); return; }
      CB.clear(err);
      var label = check ? CHECK : SKIP;
      var parsed;
      try { parsed = projectWebsite(site.value); }
      catch (error) { invalid(site, error.message); return; }
      var url = parsed.href, p = slugify(slug.value).replace(/-$/, '');
      var market = country.value === 'other' ? customCountry.value.trim().toLowerCase() : country.value;
      if (country.value === 'other' && !/^[a-z]{2}$/.test(market)) { invalid(customCountry, 'Enter the two-letter country code or choose a market.'); return; }
      if (!name.value.trim()) name.value = CB.host(url);
      if (language.value.trim() && !/^[a-z]{2,3}(?:-[a-z0-9]{2,4})?$/i.test(language.value.trim())) { invalid(language, 'Use a language code such as en or fr.'); return; }
      if (p.length < 3) { invalid(slug, 'The project name needs at least 3 letters or numbers.'); return; }
      var competitors = rivalNames();
      if (competitors.length > 20) { invalid(rivals, 'Enter up to 20 competitors.'); return; }
      var brand = { name: name.value.trim(), domain: parsed.hostname.replace(/^www\./, ''), site: url,
        competitors: competitors };
      var own = lines(qs.value);
      if (own.length > 60) { invalid(qs, 'Enter up to 60 buying questions.'); return; }
      if (practice) { practiceRun(btn, check); return; }
      // Topic questions keep their type and topic; own questions stay "consideration". Same wording is saved once.
      var seen = new Set(), questions = picker.questions().concat(own.map(function (q) { return { prompt: q, type: 'consideration', topic: '' }; }))
        .filter(function (q) { var k = q.prompt.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
      var payload = { project: p, brand: brand, settings: { country: market, language: language.value.trim().toLowerCase() } };
      if (CB.hasProjectWork) payload.create_only = true;
      var other = btn === primary ? skipBtn : primary;
      fields.disabled = true; other.disabled = true;
      busy(btn, true, 'Checking project name…');
      function restore() { fields.disabled = false; other.disabled = false; busy(btn, false, label); }
      try {
        var directory = await CB.history(undefined, true);
        if (!active()) return;
        if ((directory.projects || []).some(function (item) { return item.project === p; })) {
          restore(); existing(p); return;
        }
      } catch (error) {
        if (!active()) return;
        restore(); errorIn(err, error); return;
      }
      busy(btn, true, check ? 'Creating project…' : 'Saving…');
      var list = steps(questions.length, check), pr = waitFor(list);
      var auditStep = list.length - 1, step = 0, created = false;
      if (btn !== primary) primary.hidden = true;
      pr.set(0, 'doing');
      try {
        await CB.tool('save_results', payload);
        created = true; directoryChanged = true; refreshDirectory();
        if (!active()) return;
        pr.set(0, 'done', 'Project saved');
        if (questions.length) {
          step = 1; pr.set(step, 'doing');
          var saved = await CB.tool('save_results', { project: p, panel: questions.map(function (q, i) { return { prompt_id: 'q' + (i + 1), prompt: q.prompt, type: q.type, topic: q.topic }; }) });
          if (!active()) return;
          pr.set(step, 'done', questions.length + (questions.length === 1 ? ' question saved' : ' questions saved'));
          // The first real result of the setup, shown while the site check is still reading pages.
          if (check) pr.first('Ready for your first AI check: ', questions.length + (questions.length === 1 ? ' buying question' : ' buying questions') + ' saved.');
          if ((saved.warnings || []).length) status.appendChild(h('ul', { class: 'notes' }, saved.warnings.map(function (w) { return h('li', { text: w }); })));
        }
        if (!check) {
          // No paid step: go straight to the new project.
          pr.stop(); savedProject = p; finish(close, p); return;
        }
        step = auditStep; pr.set(step, 'doing', 'Reading public pages…'); busy(btn, true, 'Checking your site…');
        var audit = await runSiteAudit(p, url, 15);
        directoryChanged = true; refreshDirectory();
        if (!active()) return;
        pr.set(step, audit.status === 'unreadable' ? 'fail' : 'done', audit.status === 'unreadable' ? 'Site unreadable' : 'Site checked');
        status.appendChild(auditReceipt(audit)); canOpen(p);
      } catch (error) {
        if (!active()) return;
        pr.set(step, 'fail'); errorIn(err, error);
        if (created) { primary.hidden = false; canOpen(p); return; }
        // The first save may have reached Apify even if the browser lost its reply.
        var found = false;
        try {
          var latest = await CB.history(undefined, true);
          found = (latest.projects || []).some(function (item) { return item.project === p; });
        } catch (_) { /* The next submission checks the directory again before making any write. */ }
        if (!active()) return;
        fields.hidden = false; status.hidden = true; form.classList.remove('is-working'); restore(); show(at);
        if (found) { directoryChanged = true; existing(p); }
      }
    }
    form.addEventListener('submit', function (event) { event.preventDefault(); advance(); });
    site.focus();
    return d;
  };

  /* ---------- site check ---------- */
  F.checkSite = function (project, site, done) {
    if (sampleOnly()) return;
    var account = CB.sessionId(), completed = false, target = '';
    if (site) {
      try { target = projectWebsite(site).href; } catch (_) { /* Older projects can be missing a usable public address. */ }
    }
    var input = h('input', { type: 'text', inputmode: 'url', spellcheck: 'false', autocomplete: 'url', placeholder: 'yourbrand.com', value: target });
    var pages = h('input', { type: 'number', min: 1, max: 30, step: 1, value: 15, required: true, 'aria-label': 'Maximum pages' });
    var err = h('div', { class: 'form-err', role: 'alert' }), status = h('div', { class: 'project-create-status' });
    var fields = h('fieldset', { class: 'project-form-fields' },
      target ? h('p', { class: 'audit-target' }, h('b', { text: 'Website' }), h('span', { text: target })) : field('Website', input),
      field('Maximum pages', pages, 'Choose 1 to 30 public pages.'),
      h('p', { class: 'audit-intro', text: 'Citebase reads the HTML and saves the audit to this project. ' + CB.money.line() }));
    var body = h('form', { class: 'form audit-run-form', novalidate: true }, fields, status, err,
      h('button', { type: 'submit', hidden: true, tabindex: '-1', text: 'Start audit' }));
    var dialog = F.dialog('Site audit', body, [{ label: 'Close', ghost: true }, { label: 'Start audit', onclick: async function (close, btn) {
      if (btn.disabled) return;
      if (completed) {
        close(); var address = '#/p/' + encodeURIComponent(project) + '/site';
        if (location.hash !== address) location.hash = address;
        return;
      }
      err.textContent = '';
      var url;
      try { url = projectWebsite(input.value).href; }
      catch (error) { err.textContent = error.message; if (!target) input.focus(); return; }
      var cap = pages.valueAsNumber;
      if (!Number.isInteger(cap) || cap < 1 || cap > 30) { err.textContent = 'Choose a whole number from 1 to 30.'; pages.focus(); return; }
      fields.disabled = true; fields.hidden = true; busy(btn, true, 'Auditing site…');
      var pr = progress(['Reading up to ' + cap + (cap === 1 ? ' page' : ' pages') + ' on ' + CB.host(url)]);
      pr.el.setAttribute('aria-live', 'polite'); pr.set(0, 'doing'); status.appendChild(pr.el);
      try {
        var result = await runSiteAudit(project, url, cap);
        if (account !== CB.sessionId()) return;
        if (dialog.el.isConnected) CB.clear(status).appendChild(auditReceipt(result));
      } catch (error) {
        if (account !== CB.sessionId()) return;
        pr.set(0, 'fail', 'Audit result unavailable'); errorIn(err, error);
      }
      completed = true; busy(btn, false, 'View site audit');
      if (done) done();
    } }]);
    body.addEventListener('submit', function (event) { event.preventDefault(); dialog.foot.lastElementChild.click(); });
  };

  /* ---------- paid AI check: plan, confirm, start, watch, import ---------- */
  function pending() { try { return JSON.parse(sessionStorage.getItem('cb.pending') || '[]'); } catch (e) { return []; } }
  function setPending(list) { sessionStorage.setItem('cb.pending', JSON.stringify(list)); }
  var starting = new Set(), watching = new Map();
  function watchKey(project) { return CB.sessionId() + '/' + project; }
  function rememberJob(job) {
    setPending(pending().filter(function (j) { return j.project !== job.project; }).concat([job]));
  }
  function matchingJob(a, b) { return a.project === b.project && a.at === b.at; }
  function clearJob(job) { setPending(pending().filter(function (j) { return !matchingJob(j, job); })); }
  function reviewStart(project, job, done) {
    var account = CB.sessionId(), key = watchKey(project);
    var unresolvedStart = job.startState && !starting.has(key), unresolvedImport = job.importState && !watching.has(key);
    var explanation = 'This project already has a check in progress. Its results appear here when the runs finish.';
    if (unresolvedStart) explanation = 'A previous start has an unknown outcome. Review the account activity and import its finished results before clearing this notice.';
    if (job.startState === 'partial') explanation = 'Apify accepted the runs listed below and declined the next start for billing. Review their results in Activity before clearing this notice.';
    if (job.importState) explanation = unresolvedImport
      ? 'An earlier import needs review. Compare the saved AI check with the finished runs in Activity before clearing this notice.'
      : 'Citebase is importing the finished runs into the saved AI check.';
    var controls = [{label:'Close', ghost:true}];
    if (unresolvedStart || unresolvedImport) controls.push({label:unresolvedImport ? 'I reviewed this import in Activity' : 'I reconciled these starts in Activity', onclick:function (close) {
      close();
      if (account !== CB.sessionId()) return;
      clearJob(job);
      if (done) done();
    }});
    F.dialog('Previous AI check', h('div',{},
      h('p',{text:explanation}),
      job.runs.length ? h('ul',{}, job.runs.map(function(id){return h('li',{},h('a',{class:'ext',href:'https://console.apify.com/view/runs/'+encodeURIComponent(id),target:'_blank',rel:'noopener noreferrer',text:id}));})) : null,
      h('a',{class:'ext',href:'#/activity',text:'Review Activity',onclick:function(){ var dlg=this.closest('dialog'); dlg.close(); dlg.remove(); }})),controls);
  }
  F.errorIn = errorIn;
  F.pending = pending;
  // The AI tools a priced check will ask, read from its runs: the assistants each run names, and Google's two by run name.
  function quotedEngines(runs) {
    var keys = [];
    (runs || []).forEach(function (r) {
      var named = CB.ENGINES.filter(function (e) { return e[1] === r.name; }).map(function (e) { return e[0]; });
      ((r.input && r.input.platforms) || []).concat(named).forEach(function (k) { if (keys.indexOf(k) < 0) keys.push(k); });
    });
    return CB.ENGINES.map(function (e) { return e[0]; }).filter(function (k) { return keys.indexOf(k) >= 0; });
  }
  F.quotedEngines = quotedEngines;
  var TOOLS_DIFFER = /differ from the first saved round/;
  var QUOTE_PAUSE_MS = 450;   // several ticks in a row ask for one new price, not one each
  F.aiCheck = function (project, d, done) {
    if (sampleOnly()) return;
    var account = CB.sessionId(), key = watchKey(project);
    var prior = pending().find(function (j) {return j.project === project;});
    if (prior) {reviewStart(project, prior, done); return;}
    // The tool picker stays; the plan under it (price, runs, usage) is drawn again for every price that is asked for.
    var tools = h('fieldset', { class: 'ai-tools', hidden: true }, h('legend', { text: 'AI tools to ask' }));
    var toolNote = h('p', { class: 'ai-tools-note', role: 'status' });
    var body = h('div', {}), plan = h('div', {}, h('p', { class: 'muted', text: 'Getting the plan…' }));
    body.appendChild(tools); body.appendChild(toolNote); body.appendChild(plan);
    var dlg = F.dialog('AI check', body, [{ label: 'Cancel', ghost: true }], { wide: true });
    var boxes = null, asked = 0, pause = null;
    // Only the newest price may start a check. A changed tick takes the old start button away at once.
    function withdraw(text, alert) {
      asked++;
      if (pause) { clearTimeout(pause); pause = null; }
      CB.clear(dlg.foot).appendChild(h('button', { type: 'button', class: 'btn ghost', text: 'Cancel', onclick: dlg.close }));
      CB.clear(plan).appendChild(h('p', alert ? { role: 'alert', text: text } : { class: 'muted', text: text }));
      return asked;
    }
    function ask(platforms) {
      var turn = withdraw(platforms ? 'Updating the price…' : 'Getting the plan…');
      var args = { pack: 'ai_check_pilot', project: project };
      if (platforms) args.platforms = platforms;
      CB.tool('quote_cost', args).then(function (q) { if (turn === asked) show(q, turn, !!platforms); },
        function (e) { if (turn === asked) errorIn(plan, e); });
    }
    function picker(runs) {
      var on = quotedEngines(runs);
      boxes = CB.ENGINES.map(function (e) {
        var input = h('input', { type: 'checkbox', value: e[0], checked: on.indexOf(e[0]) >= 0 });
        tools.appendChild(h('label', { class: 'ai-tool' }, input, CB.logoTile ? CB.logoTile(e[0], 'sm') : null, h('span', { text: e[1] })));
        return { key: e[0], input: input };
      });
      tools.hidden = false;
      tools.addEventListener('change', function () {
        var keys = boxes.filter(function (b) { return b.input.checked; }).map(function (b) { return b.key; });
        toolNote.textContent = '';
        if (!keys.length) { withdraw('Pick at least one AI tool.', true); return; }
        withdraw('Updating the price…');
        pause = setTimeout(function () { if (dlg.el.isConnected) ask(keys); }, QUOTE_PAUSE_MS);
      });
    }
    function show(q, turn, chosen) {
      CB.clear(plan);
      var runs = q.ready_runs || [];
      if (!runs.length) {
        plan.appendChild(h('p', { role: chosen ? 'alert' : null, text: chosen ? 'These AI tools cannot be asked right now. Pick another one.'
          : 'This project needs buying questions first. Add them from the Questions tab.' }));
        return;
      }
      if (runs.some(function (r) { return !Number.isFinite(r.max_cost_per_run_usd) || r.max_cost_per_run_usd <= 0 ||
          (r.times != null && (!Number.isSafeInteger(r.times) || r.times <= 0)); })) {
        plan.appendChild(h('p',{role:'alert',text:'Citebase could not work out the price for this check. Close this window and try again.'})); return;
      }
      toolNote.textContent = (q.warnings || []).some(function (w) { return TOOLS_DIFFER.test(w); })
        ? 'Different AI tools than your first check. Totals may not compare.' : '';
      var cap = runs.reduce(function (n,r) { return n + r.max_cost_per_run_usd * (r.times || 1); },0);
      var usage = CB.usage.guard(cap), submitting = false;
      var snaps = d.snapshots || [], now = new Date();
      var round = snaps.length ? now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0') : 'baseline';
      var exists = snaps.some(function (s) { return s.snapshot === round; });
      plan.appendChild(h('p', { class: 'lead-s', text: CB.money.line(cap) + ' It asks the AI tools your questions and saves the answers as AI check "' + CB.roundName({ snapshot: round }) + '".' }));
      plan.appendChild(h('ul', { class: 'runlist' }, runs.map(function (r) { return h('li', {}, h('b', { text: r.name }), h('span', { text: r.actor })); })));
      plan.appendChild(usage.node);
      if (!boxes) picker(runs);
      var costLine = h('div', { class: 'cost', 'aria-live':'polite' });
      plan.appendChild(costLine);
      CB.clear(dlg.foot);
      var askCost = h('button', { type: 'button', class: 'btn ghost', text: 'What does it cost?' });
      askCost.addEventListener('click', function () {
        var estimate = q.runnable_total_usd ?? q.total_usd;
        costLine.textContent = Number.isFinite(estimate) ? 'Citebase estimates ' + CB.usage.usd(estimate) + ' for the runs shown.' : 'The individual run caps are included in the total above.';
      });
      var go = h('button', { type: 'button', class: 'btn', text: 'Yes, start the paid check' });
      usage.bind(go);
      go.addEventListener('click', async function () {
        // A price that is no longer the newest one never starts anything.
        if (submitting || go.disabled || turn !== asked) return;
        if (account !== CB.sessionId()) { dlg.close(); return; }
        var current = pending().find(function (j) { return j.project === project; });
        if (current) { dlg.close(); reviewStart(project,current,done); return; }
        submitting = true;
        tools.disabled = true;   // the ticks are fixed from here: the runs below are the ones that were priced
        busy(go, true, 'Checking usage…');
        try { await usage.verify(); }
        catch (error) {
          submitting = false; tools.disabled = false;
          if (account === CB.sessionId()) {
            costLine.textContent = error.message; go.textContent = 'Yes, start the paid check'; usage.bind(go);
          }
          return;
        }
        if (account !== CB.sessionId() || !dlg.el.open || turn !== asked) return;
        current = pending().find(function (j) { return j.project === project; });
        if (current) { dlg.close(); reviewStart(project,current,done); return; }
        usage.bind(null);
        busy(go, true, 'Starting…');
        var job = {project:project, round:round, append:exists, runs:[], startState:'starting', at:new Date().toISOString()};
        var starts = [];
        runs.forEach(function (r) { for (var i = 0; i < (r.times || 1); i++) starts.push(r); });
        try {
          // Persist before the first POST. A lost response requires reconciliation, never an automatic paid retry.
          rememberJob(job);
        } catch (_) {
          costLine.textContent = 'Your browser could not record the confirmation. Enable tab storage before starting.';
          submitting = false; tools.disabled = false; busy(go,false,'Yes, start the paid check'); usage.bind(go); return;
        }
        starting.add(key);
        try {
          for (var item of starts) {
            if (account !== CB.sessionId()) return;
            var child = await CB.apify('POST',actorPath(item.actor)+'/runs?maxTotalChargeUsd='+encodeURIComponent(item.max_cost_per_run_usd),item.input);
            if (account !== CB.sessionId()) return;
            if (!child || !child.id) throw new Error('The check did not confirm it started. Open Activity to see if it is running before you try again.');
            job.runs.push(child.id); rememberJob(job);
          }
          delete job.startState;
          rememberJob(job); dlg.close(); CB.toast('Started '+job.runs.length+' runs'); if (done) done();
        } catch (e) {
          if (account !== CB.sessionId()) return;
          var billingError = CB.usage.errorDetails(e);
          if (billingError) {
            try {
              if (job.runs.length) { job.startState = 'partial'; rememberJob(job); }
              else clearJob(job);
            } catch (_) { /* The original receipt remains available for manual reconciliation. */ }
            CB.clear(costLine).appendChild(billingError);
            costLine.appendChild(h('p',{text:job.runs.length ? 'Apify accepted ' + job.runs.length + (job.runs.length === 1 ? ' run' : ' runs') + ' before declining the next start. Review Activity for results.' : 'No runs were started.'}));
            if (job.runs.length) costLine.appendChild(h('a',{class:'ext',href:'#/activity',text:'Review accepted runs',onclick:dlg.close}));
            go.textContent = 'Start declined';
            return;
          }
          job.startState = 'uncertain';
          try { rememberJob(job); } catch (_) { /* The original pending receipt still prevents a direct retry. */ }
          costLine.textContent = 'Start interrupted. Review Activity before starting another check. Confirmed run IDs: '+(job.runs.join(', ') || 'none received')+'. '+e.message;
        } finally { starting.delete(key); }
      });
      dlg.foot.appendChild(askCost); dlg.foot.appendChild(h('button', { type: 'button', class: 'btn ghost', text: 'Cancel', onclick: dlg.close })); dlg.foot.appendChild(go);
    }
    ask(null);
  };
  function currentJob(account, job) {
    return account === CB.sessionId() && pending().some(function (j) { return matchingJob(j, job); });
  }
  async function checkRuns(job, account) {
    var runs = await Promise.all(job.runs.map(function (id) { return CB.apify('GET', 'actor-runs/' + id); }));
    if (!currentJob(account, job)) return null;
    var finished = runs.filter(function (r) { return ['SUCCEEDED','FAILED','ABORTED','TIMED-OUT'].includes(r.status); });
    var status = {job:job, runs:runs, done:finished.length, total:runs.length};
    if (finished.length !== runs.length) return status;
    var accepted = runs.filter(function (r) { return r.status === 'SUCCEEDED'; });
    if (!accepted.length) {
      clearJob(job);
      status.error = 'No runs succeeded, so there are no results to import.';
      return status;
    }
    // Record the attempt before sending it. A reloaded tab can reconcile these IDs and the saved round.
    job.importState = 'submitted';
    rememberJob(job);
    try {
      status.imported = await CB.tool('import_ai_results', { project:job.project, dataset_ids:accepted.map(function (r) { return r.defaultDatasetId; }),
        save:true, snapshot:job.round, append:!!job.append });
    } catch (e) {
      if (!currentJob(account, job)) return null;
      status.error = 'Review the saved AI check and Activity before importing again. ' + e.message;
      return status;
    }
    if (!currentJob(account, job)) return null;
    clearJob(job);
    CB.refresh();
    return status;
  }
  // Project views can ask about the same run while its poll or import is still outstanding.
  F.watch = function (project) {
    var key = watchKey(project);
    if (watching.has(key)) return watching.get(key);
    var job = pending().find(function (j) { return j.project === project; });
    if (!job) return Promise.resolve(null);
    if (job.importState) return Promise.resolve({job:job, error:'An earlier import needs review. Compare the saved AI check with Activity, then open Run AI check to clear the notice.'});
    if (job.startState) {
      if (starting.has(key)) return Promise.resolve({job:job, runs:[], done:0, total:1});
      if (job.startState === 'partial') return Promise.resolve({job:job, error:'Apify declined part of the check for billing. Open Run AI check to review the accepted runs in Activity.'});
      return Promise.resolve({job:job, error:'A previous start needs review. Open Run AI check to reconcile it against Activity.'});
    }
    var poll = checkRuns(job, CB.sessionId()).finally(function () { watching.delete(key); });
    watching.set(key, poll);
    return poll;
  };
  F.importRuns = function (runs, projects, done) {
    if (sampleOnly()) return;
    var sel = h('select', {}, projects.map(function (p) { return h('option', { value: p.project, text: p.brand || p.project }); }));
    var round = h('input', { type: 'text', value: new Date().toISOString().slice(0, 7) });
    var add = h('input', { type: 'checkbox' });
    var err = h('p', { class: 'form-err', role: 'alert' });
    F.dialog('Import results', h('div', { class: 'form' },
      h('p', { class: 'muted', text: runs.length + ' finished run' + (runs.length > 1 ? 's' : '') + ' will be read from your Apify account and saved as one AI check.' }),
      field('Project', sel), field('Check name', round, 'For example 2026-11.'), h('label', { class: 'check' }, add, ' Add to this check if it already exists'), err),
      [{ label: 'Cancel', ghost: true }, { label: 'Import', onclick: function (close, btn) {
        busy(btn, true, 'Importing…');
        CB.tool('import_ai_results', { project: sel.value, dataset_ids: runs.map(function (r) { return r.defaultDatasetId; }), save: true, snapshot: round.value.trim(), append: add.checked })
          .then(function (r) { close(); CB.refresh(); CB.toast('Imported ' + ((r.summary && r.summary.rows) || '') + ' answers'); if (done) done(sel.value); },
            function (e) { busy(btn, false, 'Import'); err.textContent = e.message; });
      } }]);
  };

  F.schedule = function (project, done) {
    return CB.hasProjectWork ? CB.workUI.schedule(project, done) : CB.historyUI.schedule(project, done);
  };

  /* ---------- next steps, report, questions ---------- */
  F.nextSteps = function (project, done) {
    var body = h('div', {}, h('p', { class: 'muted', text: 'Working out the best next steps…' }));
    F.dialog('Next steps', body, [{ label: 'Close', ghost: true }], { wide: true });
    CB.tool('next_steps', { project: project, max_steps: 6 }).then(function (r) {
      CB.clear(body);
      if (r.tip) body.appendChild(h('p', { class: 'lead-s', text: r.tip }));
      body.appendChild(h('ol', { class: 'steplist' }, (r.steps || []).map(function (st) {
        var add = h('button', { type: 'button', class: 'btn tiny', text: 'Create to-do' });
        add.addEventListener('click', function () {
          add.disabled = true;
          var title = st.step.slice(0, 200);
          var save = CB.hasProjectWork ? CB.work(project, 'action_save', { title: title, finding_id: 'next-step/' + st.step.slice(0, 250), evidence: st.why || '', owner: st.who || '', status: 'open' })
            : CB.saveTodo(project, [{step: title, status: 'open'}]);
          save.then(function () { add.textContent = 'Added'; if (done) done(); },
            function (e) { add.disabled = false; CB.toast(e.message, true); });
        });
        return h('li', {}, h('div', {}, h('b', { text: st.step }), h('p', { text: st.why }), h('small', { text: [st.urgency, st.effort, st.who].filter(Boolean).join(' · ') })), add);
      })));
    }, function (e) { errorIn(body, e); });
  };
  F.factChecks = function (project, snapshot) {
    var body = h('div', {});
    F.dialog('Answer fact checks', body, [{ label: 'Close', ghost: true }], { wide: true });
    function load(offset) {
      CB.clear(body).appendChild(h('p', { class: 'muted', text: 'Reading saved answers…' }));
      CB.tool('get_history', { project: project, answer_review: { snapshot: snapshot, offset: offset } }).then(function (r) {
        var review = r.answer_review;
        CB.clear(body);
        body.appendChild(h('p', { class: 'note', text: review.note }));
        if (review.missing_text) body.appendChild(h('p', { class: 'note', text: review.missing_text + ' answers have no saved wording.' }));
        review.answers.forEach(function (answer) {
          var claims = review.claims.filter(function (claim) { return claim.answer_id === answer.answer_id; });
          var details = h('details', {},
            h('summary', { text: CB.engine(answer.engine) + ' · ' + answer.question }),
            h('p', { class: 'saved-answer', text: answer.text }),
            answer.truncated ? h('p', { class: 'note', text: 'Only part of this answer was available.' }) : null);
          if (!claims.length) details.appendChild(h('p', { class: 'note', text: 'No claims reviewed yet.' }));
          claims.forEach(function (claim) {
            var label = { 'true': 'True', 'false': 'False', unverified: 'Unverified' }[claim.verdict];
            details.appendChild(h('p', {}, h('strong', { text: label + ' · ' }), claim.quote));
            if (claim.evidence) details.appendChild(h('p', { text: claim.evidence }));
            if (claim.source_url && /^https:\/\//.test(claim.source_url)) details.appendChild(h('p', {},
              h('a', { href: claim.source_url, target: '_blank', rel: 'noopener noreferrer', text: 'Read the source' })));
          });
          body.appendChild(details);
        });
        if (!review.answers.length) body.appendChild(h('p', { class: 'note', text: 'No answer text is available in this AI check.' }));
        if (review.next_offset != null) body.appendChild(h('button', { class: 'btn', type: 'button', text: 'Next answers',
          onclick: function () { load(review.next_offset); } }));
      }).catch(function (e) { errorIn(body, e); });
    }
    load(0);
  };

  // Nothing is made until the person presses the one clear button. Cancel, Close, X and Esc make nothing.
  F.report = function (project, prospect, brand) {
    var body = h('div', {});
    var name = brand || project;
    var title = prospect ? 'Report for a prospect' : 'Share a report';
    function create(btn) {
      busy(btn, true, 'Creating…');
      CB.clear(body).appendChild(h('p', { class: 'muted', text: 'Building the report page…' }));
      var args = prospect ? { project: project, prospect: true } : { project: project };
      CB.tool('make_report', args).then(function (r) {
        CB.clear(body);
        var shareUrl = CB.safeUrl(r.share_url);
        if (shareUrl) {
          body.appendChild(h('p', { text: 'Your public link is ready. Anyone with this link can open the report.' }));
          body.appendChild(F.copyBox(shareUrl));
          body.appendChild(h('p', {}, h('a', { class: 'btn', href: shareUrl, target: '_blank',
            rel: 'noopener noreferrer', text: 'Open the report ↗' })));
        } else body.appendChild(h('p', { text: 'The report was saved, but no link could be made.' }));
        if (r.note) body.appendChild(h('p', { class: 'muted', text: r.note }));
        if (btn) btn.remove();
      }, function (e) { busy(btn, false, 'Create public link'); errorIn(body, e); });
    }
    if (CB.demo) {
      body.appendChild(h('p', { text: 'This is a sample. Sign in with Apify to make a link anyone can open.' }));
      F.dialog(title, body, [{ label: 'Close', ghost: true }]);
      return;
    }
    body.appendChild(h('p', { text: 'This makes a web page for ' + name + '. It will show:' }));
    body.appendChild(h('ul', {},
      h('li', { text: 'The brand name: ' + name }),
      h('li', { text: prospect ? 'Your latest AI results, as totals only. No questions, answers or to-dos.' : 'Your latest AI results' })));
    body.appendChild(h('p', { text: 'Anyone with the link can open it. You can make it again later.' }));
    F.dialog(title, body, [{ label: 'Cancel', ghost: true }, { label: 'Create public link', onclick: function (close, btn) { create(btn); } }]);
  };
  /* ---------- rename and delete a project ---------- */
  // The name in the address (the slug) never changes. Rename edits only the name people see.
  F.renameProject = function (project, current, done) {
    if (sampleOnly()) return;
    var input = h('input', { type: 'text', maxlength: '80', autocomplete: 'off', value: current || '' });
    var err = h('p', { class: 'form-err', role: 'alert' });
    function save(close, btn) {
      var name = input.value.replace(/\s+/g, ' ').trim();
      if (!name) { err.textContent = 'Type a name.'; input.focus(); return; }
      if (name === current) { close(); return; }
      err.textContent = ''; busy(btn, true, 'Saving…');
      CB.work(project, 'project_rename', { name: name }).then(function (r) {
        close(); CB.refresh(); CB.toast('Renamed to ' + r.name); if (done) done(r.name);
      }, function (e) { busy(btn, false, 'Save'); err.textContent = e.message; });
    }
    var d = F.dialog('Rename project', h('div', { class: 'form' },
      field('Project name', input, 'Only the name changes. Your links stay the same.'), err),
      [{ label: 'Cancel', ghost: true }, { label: 'Save', onclick: save }]);
    input.addEventListener('keydown', function (event) {
      if (event.key !== 'Enter' || event.isComposing) return;
      event.preventDefault(); save(d.close, d.foot.lastChild);
    });
    input.focus(); input.select();
  };
  F.deleteProject = function (project, name, done) {
    if (sampleOnly()) return;
    var input = h('input', { type: 'text', autocomplete: 'off', spellcheck: 'false', autocapitalize: 'none' });
    var status = h('div', { class: 'del-status', role: 'status' }), running = false;
    var body = h('div', { class: 'form del-form' },
      h('p', {}, 'This deletes ', h('b', { text: name || project }), ' for good.'),
      h('ul', { class: 'del-list' }, ['Results and history', 'Questions and rivals', 'To-dos and outreach drafts',
        'Automatic checks are stopped', 'App connections are removed'].map(function (t) { return h('li', { text: t }); })),
      h('p', { class: 'muted', text: 'Connected apps stay authorised on their side until you remove Citebase there.' }),
      h('p', { class: 'del-warn', text: 'This cannot be undone.' }),
      h('label', { class: 'field' }, h('span', {}, 'Type ', h('code', { text: project }), ' to confirm'), input), status);
    var d = F.dialog('Delete project', body, [{ label: 'Cancel', ghost: true }, { label: 'Delete project', danger: true, onclick: function (close, btn) {
      if (running || input.value.trim() !== project) return;
      running = true; input.disabled = true; busy(btn, true, 'Deleting…');
      CB.clear(status).appendChild(h('p', { class: 'del-busy' }, h('span', { class: 'spin', 'aria-hidden': 'true' }),
        'Stopping checks and deleting records. This can take a minute.'));
      CB.work(project, 'project_delete', { confirm: project }).then(function () {
        close(); CB.refresh(); CB.toast((name || project) + ' deleted');
        // Leave the deleted project's pages. Someone who already moved on stays where they are.
        if (location.hash.split('?')[0].indexOf('#/p/' + project + '/') === 0 || location.hash === '#/p/' + project) location.hash = '#/';
        if (done) done();
      }, function (e) {
        running = false; input.disabled = false; busy(btn, false, 'Delete project'); errorIn(status, e);
      });
    } }]);
    var go = d.foot.lastChild;
    go.disabled = true;
    input.addEventListener('input', function () { if (!running) go.disabled = input.value.trim() !== project; });
    input.focus();
  };
  F.addQuestions = function (project, done, suggestions) {
    if (sampleOnly()) return;
    var qs = h('textarea', { rows: '10', placeholder: 'One buying question per line' });
    var ideas = (suggestions || []).length ? h('div', { class: 'ideas' }, h('p', { class: 'muted', text: 'Ideas from what people search (Search Console). Click to add:' }),
      h('div', { class: 'chipline' }, suggestions.map(function (q) {
        var c = h('button', { type: 'button', class: 'chip-btn', text: q });
        c.addEventListener('click', function () { qs.value = (qs.value.trim() ? qs.value.trim() + '\n' : '') + q; c.disabled = true; });
        return c; }))) : null;
    var err = h('p', { class: 'form-err', role: 'alert' }), review = h('div', {});
    var ready = false;
    F.dialog('Add test questions', h('div', { class: 'form' },
      h('p', { class: 'muted', text: 'Write them as a buyer would ask an AI, without your brand name. 20 or more gives a reliable number. The list is frozen once saved, so every check stays comparable.' }),
      ideas, qs, review, err), [{ label: 'Cancel', ghost: true }, { label: 'Check the list', onclick: function (close, btn) {
        var list = lines(qs.value).slice(0, 60);
        if (!list.length) { err.textContent = 'Add at least one question.'; return; }
        var panel = list.map(function (q, i) { return { prompt_id: 'q' + (i + 1), prompt: q, type: 'consideration' }; });
        err.textContent = '';
        if (ready) {
          busy(btn, true, 'Saving…');
          CB.tool('save_results', { project: project, panel: panel }).then(function () { close(); CB.refresh(); CB.toast('Questions saved'); if (done) done(); },
            function (e) { busy(btn, false, 'Save'); err.textContent = e.message; });
          return;
        }
        busy(btn, true, 'Checking…');
        CB.tool('save_results', { project: project, panel: panel, check_only: true }).then(function (r) {
          CB.clear(review);
          var notes = (r.warnings || []).slice(0, 6);
          review.appendChild(notes.length ? h('ul', { class: 'notes' }, notes.map(function (w) { return h('li', { text: w }); })) : h('p', { class: 'ok', text: 'Looks good.' }));
          ready = true; busy(btn, false, notes.length ? 'Save anyway' : 'Save');
        }, function (e) { busy(btn, false, 'Check the list'); err.textContent = e.message; });
      } }], { wide: true });
  };
})();
