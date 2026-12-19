/* Citebase project Competitors section: who you compete with, their websites, how often AI picks
   them over you, and where they get cited when you do not. Add or pause competitors in place.
   Reads onboarding_get (competitor list) and research_get (traffic estimates); saves through onboarding_save.
   Text is always set with textContent. */
(function () {
  'use strict';
  var CB = window.CB, h = CB.h;
  function J() { return CB.journey; }

  function domainOf(row) {
    var d = String(row.domain || '').trim();
    if (!d && /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(row.name || '')) d = row.name;
    return d.toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '');
  }
  function sourceLabel(row) {
    if (row.source === 'user') return 'You added';
    if (row.source === 'project') return 'Saved';
    return 'Suggested';
  }
  // The hint is a hover tip and stays for screen readers; it shows on screen only when the box needs the person to act (loud).
  function stat(label, value, hint, tone, loud) {
    return h('div', { class: 'cx-stat' + (tone ? ' is-' + tone : ''), title: hint && !loud ? hint : null }, h('span', { class: 'cx-k', text: label }),
      h('b', { class: 'cx-v', text: value }), hint ? h('span', { class: loud ? 'cx-hint' : 'sr-only', text: hint }) : null);
  }
  // Competitor rows from setup, with the names the project already tracks as a fallback.
  function rowsFrom(state, d) {
    var list = (state && state.competitors) || [];
    if (list.length) return list;
    return ((d.brand || {}).competitors || []).map(function (name) { return { name: name, selected: true, source: 'project' }; });
  }

  function render(body, d, slug, tools) {
    var share = {}, you = null, rv = d.rivals, traffic = {}, state = null;
    (rv && rv.brands || []).forEach(function (b) { if (b.you) you = b; else share[String(b.name).toLowerCase()] = b; });
    var head = h('section', { class: 'cx-hero', 'aria-label': 'Competition at a glance' });
    var listCard = h('section', { class: 'card cx-list', 'aria-labelledby': 'cx-list-title' });
    var status = h('p', { class: 'cx-status', role: 'status', 'aria-live': 'polite' });
    var aiBlock = h('div', { class: 'cx-ai' }), steps = h('ol', { class: 'cx-steps', 'aria-label': 'Competitor setup' });
    body.append(head, steps, listCard, aiBlock);

    function drawHero(rows) {
      var tracked = rows.filter(function (r) { return r.selected; });
      var rivals = (rv && rv.brands || []).filter(function (b) { return !b.you; }).sort(function (a, b) { return b.share - a.share; });
      var top = rivals[0];
      var gap = d.citation_gap && d.citation_gap.sites ? d.citation_gap.sites.length : null;
      var withSite = tracked.filter(function (r) { return domainOf(r); }).length;
      var stepList = [
        ['Add competitors', tracked.length ? tracked.length + ' tracked' : 'Who buyers compare you with', tracked.length > 0],
        ['Add their websites', tracked.length ? withSite + ' of ' + tracked.length + ' have a website' : 'Lets Citebase match citations', tracked.length > 0 && withSite === tracked.length],
        ['Compare in AI', rivals.length ? 'Latest AI check compared you' : 'Run an AI check to compare', rivals.length > 0]];
      // Three dots joined by a line. Only the step you are on is named on screen; the others keep their words for screen readers and a hover tip.
      var firstOpen = stepList.findIndex(function (x) { return !x[2]; });
      steps.replaceChildren.apply(steps, stepList.map(function (x, i) {
        var now = i === firstOpen;
        var li = h('li', { class: 'cx-step' + (x[2] ? ' is-done' : now ? ' is-now' : ''), title: x[0] + ': ' + x[1] },
          h('span', { class: 'cx-step-dot', 'aria-hidden': 'true' }, x[2] ? J().icon('check', 'jr-icon sm') : String(i + 1)),
          h('span', { class: now ? 'cx-step-text' : 'sr-only' }, h('b', { text: x[0] }), h('span', { class: now ? 'cx-step-sub' : null, text: (now ? '' : '. ') + x[1] })),
          h('span', { class: 'jr-sr', text: x[2] ? ', done' : ', not done' }));
        if (now) li.setAttribute('aria-current', 'step');
        return li;
      }));
      if (head.childElementCount) head.classList.add('is-static');
      var trackedStat = stat('Competitors tracked', String(tracked.length), tracked.length ? 'Looked for in every AI check' : 'Add the rivals buyers compare you with', tracked.length ? '' : 'warn', !tracked.length);
      // Before the first comparison, one box says what an AI check fills in instead of three boxes saying "Needs an AI check".
      if (!you && !top) {
        var waiting = stat('AI comparison', 'Not run yet', 'One AI check fills in how often AI names you, your top rival and the sites that cite rivals but not you.', '', true);
        waiting.classList.add('is-wide');
        head.replaceChildren(trackedStat, waiting);
        return;
      }
      head.replaceChildren(trackedStat,
        stat('You in AI answers', you ? CB.pct(you.share) : '–', you ? 'Share of buying answers naming you' : 'Needs an AI check', '', !you),
        stat('Top rival in AI', top ? top.name : '–', top ? CB.pct(top.share) + ' of buying answers' : 'Needs an AI check', top && you && top.share > you.share ? 'bad' : '', !top),
        stat('Sites citing rivals, not you', gap == null ? '–' : String(gap), gap ? 'Your outreach list' : 'Needs an AI check', '', !gap));
    }

    function save(names, domains, done) {
      if (CB.demo) return Promise.reject(new Error('This sample is read-only. Sign in to change competitors.'));
      status.textContent = 'Saving…';
      var data = { revision: state.revision, step: 'competitors', competitors: names };
      if (domains) data.competitor_domains = domains;
      return CB.work(slug, 'onboarding_save', data).then(function (next) {
        state = next; CB.refresh(); status.textContent = '';
        CB.toast(done || 'Competitors saved');
        drawList();
      }, function (e) { status.textContent = ''; throw new Error(e.message || 'Could not save competitors.'); });
    }

    // One thin bar for the rival. Your share is the marker line every row shares (--you on the list); the chip says who leads.
    function lane(name, theirs, yours, scale) {
      var fill = h('i', { class: 'cx-bar-fill ' + (theirs > yours ? 'is-ahead' : 'is-them') });
      fill.style.setProperty('--cx-w', String(Math.max(0.02, Math.min(1, theirs / scale))));
      var ahead = theirs > yours, said = ahead ? 'AI picks them more often' : 'AI picks you as often or more';
      return [h('span', { class: 'cx-lane', role: 'img', 'aria-label': 'AI names ' + name + ' in ' + CB.pct(theirs) + ' of buying answers and you in ' + CB.pct(yours) },
          h('span', { class: 'cx-bar-track' }, fill), h('b', { class: 'cx-lane-v', text: CB.pct(theirs) })),
        h('span', { class: 'cx-lead ' + (ahead ? 'is-bad' : 'is-good'), title: said },
          h('span', { 'aria-hidden': 'true', class: 'cx-lead-i', text: ahead ? '▲' : '✓' }),
          h('span', { 'aria-hidden': 'true', text: ahead ? 'They lead' : 'You lead' }), h('span', { class: 'sr-only', text: said }))];
    }
    function tile(row, scale) {
      var domain = domainOf(row), key = String(row.name).toLowerCase();
      var ai = share[key], est = traffic[domain] || traffic[key];
      var toggle = h('input', { type: 'checkbox', role: 'switch', 'aria-label': 'Track ' + row.name + ' in AI checks' });
      toggle.checked = !!row.selected;
      toggle.addEventListener('change', function () {
        var names = rowsFrom(state, d).filter(function (r) { return r.name === row.name ? toggle.checked : r.selected; }).map(function (r) { return r.name; });
        save(names, null, toggle.checked ? row.name + ' is tracked again' : row.name + ' paused').catch(function (e) { toggle.checked = !toggle.checked; status.textContent = e.message; });
      });
      var site = domain ? h('a', { class: 'cx-domain', href: 'https://' + domain, target: '_blank', rel: 'noopener noreferrer' }, domain, h('span', { 'aria-hidden': 'true', text: ' ↗' }))
        : h('span', { class: 'cx-domain is-missing', title: 'No website saved' }, h('span', { 'aria-hidden': 'true', text: 'No website' }), h('span', { class: 'sr-only', text: ' saved' }));
      var facts = [row.selected ? sourceLabel(row) : 'Paused',
        est && est.estimated_organic_traffic != null ? CB.num(est.estimated_organic_traffic) + ' est. monthly visits' : null].filter(Boolean).join(' · ');
      return h('li', { class: 'cx-tile' + (row.selected ? '' : ' is-paused'), title: facts },
        J().badge(row.name), h('div', { class: 'cx-name' }, h('h4', { text: row.name }), site),
        ai && you ? lane(row.name, ai.share, you.share, scale) : h('span', { class: 'cx-lane-none' }, h('span', { class: ai ? null : 'sr-only', text: ai ? 'In ' + CB.pct(ai.share) : 'Not compared yet' })),
        h('label', { class: 'cx-switch', title: row.selected ? 'Tracked in AI checks' : 'Paused' }, toggle, h('i', { class: 'cx-track', 'aria-hidden': 'true' })),
        h('span', { class: 'sr-only', text: facts + (row.reason ? '. ' + row.reason : '') }));
    }

    function addForm() {
      var name = h('input', { type: 'text', placeholder: 'Business name', 'aria-label': 'Competitor name', maxlength: '160' });
      var site = h('input', { type: 'text', placeholder: 'website.com (optional)', 'aria-label': 'Competitor website', maxlength: '253', inputmode: 'url' });
      var err = h('p', { class: 'cx-err', role: 'alert' });
      var label = h('span', { text: 'Add competitor' });
      var btn = h('button', { type: 'submit', class: 'btn' }, label);
      var form = h('form', { class: 'cx-add', 'aria-label': 'Add a competitor' }, name, site, btn, err);
      form.addEventListener('submit', function (event) {
        event.preventDefault(); err.textContent = '';
        var n = name.value.trim(), w = site.value.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '');
        if (n.length < 2) { err.textContent = 'Write the competitor’s name.'; name.focus(); return; }
        if (w && !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(w)) { err.textContent = 'Write the website like example.com, or leave it empty.'; site.focus(); return; }
        var rows = rowsFrom(state, d);
        if (rows.some(function (r) { return r.name.toLowerCase() === n.toLowerCase(); })) { err.textContent = n + ' is already on the list.'; return; }
        var names = rows.filter(function (r) { return r.selected; }).map(function (r) { return r.name; }).concat([n]);
        var domains = null;
        if (w) { domains = {}; domains[n] = w; }
        btn.disabled = true; label.textContent = 'Adding…';
        save(names, domains, n + ' added').then(function () { name.value = ''; site.value = ''; }, function (e) { err.textContent = e.message; })
          .then(function () { btn.disabled = false; label.textContent = 'Add competitor'; });
      });
      return form;
    }

    function drawList() {
      var rows = rowsFrom(state, d);
      drawHero(rows);
      var peers = Object.keys(share).map(function (k) { return share[k].share; }).concat(you ? [you.share] : []);
      var scale = Math.max.apply(null, peers.concat([0.1])) * 1.15;
      var grid = rows.length ? h('ul', { class: 'cx-grid' }, you ? h('li', { class: 'cx-you-head', 'aria-hidden': 'true' }, h('span', { class: 'cx-lane' }, h('span', { class: 'cx-bar-track cx-you-track' }, h('span', { class: 'cx-you-lab', text: 'You ' + CB.pct(you.share) })), h('b', { class: 'cx-lane-v' }))) : null,
        rows.slice().sort(function (a, b) { return (b.selected ? 1 : 0) - (a.selected ? 1 : 0); }).map(function (r) { return tile(r, scale); })) :
        h('div', { class: 'cx-empty' }, J().icon('target', 'es-icon'), h('div', {}, h('b', { text: 'No competitors yet' }),
          h('p', { text: (state && state.competitor_help) || 'Add the businesses your buyers compare you with. Citebase then checks whether AI recommends them instead of you.' })));
      if (you && grid.classList && grid.classList.contains('cx-grid')) grid.style.setProperty('--you', String(Math.min(1, you.share / scale)));
      listCard.replaceChildren(
        h('div', { class: 'card-top' }, h('div', {}, h('h3', { id: 'cx-list-title', text: 'Your competitors' }),
          h('p', { class: 'sub', text: 'Tracked competitors are looked for in every AI check. Switch one off to pause it.' })),
          h('div', { class: 'tools' }, h('a', { class: 'btn ghost small', href: CB.nav ? CB.nav.href(slug, 'setup') : '#/p/' + encodeURIComponent(slug) + '/settings', text: 'Get suggestions' }))),
        grid, addForm(), status);
    }

    function drawAI() {
      if (rv && rv.brands && rv.brands.length > 1) aiBlock.appendChild(tools.rivalsCard(rv));
      else aiBlock.appendChild(J().emptyState({ icon: 'spark', title: 'See who AI recommends instead of you',
        text: 'After an AI check, this shows how often each competitor is named next to you, and where AI cites them but not you.',
        actions: [{ label: 'Run AI check', icon: 'spark', run: tools.aiCheck }],
        note: 'You see the price and approve it before anything runs.' }));
      if (d.citation_gap && d.citation_gap.sites && d.citation_gap.sites.length) aiBlock.appendChild(tools.gapCard(d.citation_gap, d));
    }

    var loading = CB.loadingView(listCard, 'Loading your competitors…');
    drawHero(rowsFrom(null, d));
    drawAI();
    Promise.all([
      CB.work(slug, 'onboarding_get', {}).catch(function () { return null; }),
      CB.work(slug, 'research_get', {}).catch(function () { return null; })
    ]).then(function (res) {
      loading.stop();
      if (!listCard.isConnected) return;
      state = res[0] || { revision: 0, competitors: rowsFrom(null, d) };
      ((res[1] && res[1].competitors) || []).forEach(function (r) {
        if (r.domain) traffic[String(r.domain).toLowerCase().replace(/^www\./, '')] = r;
        if (r.name) traffic[String(r.name).toLowerCase()] = r;
      });
      drawList();
    });
  }

  CB.competitorsUI = { render: render };
})();
