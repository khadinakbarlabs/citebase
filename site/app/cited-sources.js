/* Sources to outreach (Competitors and AI answers).
   1. Sites AI cited for rivals, each tagged by kind (review site, community, media, reference, rival, other), with how to
      get in and a button that adds the site to the To-do list.
   2. What one saved answer says: whether it names you, which rivals it names and the links in it.
   Fixed lists and plain text matching only: nothing here is guessed by AI. Nothing is saved unless the
   person clicks Add, and the sample never saves. */
(function () {
  'use strict';
  const CB = window.CB = window.CB || {};
  const h = function () { return CB.h.apply(null, arguments); };

  const TYPES = {
    review: {label: 'Review site', how: 'Ask happy customers for an honest review there.', action: s => 'Get honest reviews on ' + s},
    media: {label: 'Media', how: 'Pitch the writer a useful fact, or offer an update to the article.', action: s => 'Pitch ' + s + ' for a fair mention'},
    community: {label: 'Community', how: 'Join the thread as yourself and help. No fake posts.', action: s => 'Join the conversation on ' + s},
    reference: {label: 'Reference', how: 'Check that the facts about you there are right.', action: s => 'Check the facts about you on ' + s},
    rival: {label: 'Rival', how: 'You cannot pitch a rival. Publish a fair comparison page instead.', action: s => 'Write a comparison page that answers ' + s},
    other: {label: 'Blog or site', how: 'Find the page behind the citation and pitch its owner.', action: s => 'Pitch ' + s + ' for a fair mention'}
  };
  const LISTS = {
    review: ['capterra.com', 'g2.com', 'trustpilot.com', 'getapp.com', 'softwareadvice.com', 'trustradius.com', 'gartner.com',
      'yelp.com', 'tripadvisor.com', 'sitejabber.com', 'producthunt.com', 'clutch.co', 'glassdoor.com', 'bbb.org', 'consumerreports.org'],
    community: ['reddit.com', 'quora.com', 'youtube.com', 'medium.com', 'stackexchange.com', 'stackoverflow.com', 'facebook.com',
      'x.com', 'twitter.com', 'linkedin.com', 'tiktok.com', 'instagram.com', 'substack.com', 'news.ycombinator.com', 'discord.com'],
    media: ['forbes.com', 'nerdwallet.com', 'techradar.com', 'pcmag.com', 'investopedia.com', 'businessinsider.com', 'nytimes.com',
      'theverge.com', 'cnet.com', 'zdnet.com', 'timeout.com', 'eater.com', 'inc.com', 'entrepreneur.com', 'fool.com', 'bankrate.com',
      'wsj.com', 'theguardian.com', 'bbc.com', 'bbc.co.uk', 'cnbc.com', 'techcrunch.com', 'wired.com', 'usnews.com', 'fortune.com',
      'bloomberg.com', 'reuters.com', 'tomsguide.com', 'lonelyplanet.com', 'cntraveler.com', 'theinfatuation.com', 'bonappetit.com'],
    reference: ['wikipedia.org', 'wikihow.com', 'britannica.com']
  };
  const PUBLIC_ENDINGS = ['.gov', '.edu', '.gov.uk', '.ac.uk', '.gov.au', '.edu.au'];
  const MIN_RIVAL_TOKEN = 4;   // shorter names ("ADP") would match unrelated sites
  const MAX_LINKS = 4;

  const clean = value => String(value == null ? '' : value).trim();
  const hostOf = site => clean(site).toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/^www\./, '');
  const onSite = (host, domain) => host === domain || host.endsWith('.' + domain);
  const token = name => clean(name).toLowerCase().replace(/[^a-z0-9]/g, '');

  function siteType(site, rivals) {
    const host = hostOf(site);
    const labels = host.split('.');
    const rival = (rivals || []).some(name => { const t = token(name); return t.length >= MIN_RIVAL_TOKEN && labels.slice(0, -1).includes(t); });
    let key = rival ? 'rival' : null;
    if (!key) key = ['review', 'community', 'media', 'reference'].find(k => LISTS[k].some(d => onSite(host, d))) || null;
    if (!key && PUBLIC_ENDINGS.some(end => host.endsWith(end))) key = 'reference';
    key = key || 'other';
    return Object.assign({key: key}, TYPES[key]);
  }

  /* ---------- 1. cited sites ---------- */
  // Off-page findings already carry the cited page; reuse the one for this site so the action keeps its proof.
  function findingFor(project, site) {
    CB._srcFindings = CB._srcFindings || {};
    if (!CB._srcFindings[project]) {
      CB._srcFindings[project] = CB.work(project, 'opportunities_list', {channel: 'off_page'})
        .then(r => (r && r.opportunities) || [], () => { delete CB._srcFindings[project]; return []; });
    }
    return CB._srcFindings[project].then(list => list.find(f => f.title === 'Review coverage on ' + site) || null);
  }

  // The open to-do about this site, or null. Not being able to read it only leaves the button as it is.
  async function onList(ctx, site) {
    if (!ctx.todos) ctx.todos = CB.work(ctx.project, 'actions_list').then(r => (r && r.actions) || [], () => []);
    const [todos, finding] = await Promise.all([ctx.todos, findingFor(ctx.project, site)]);
    const ids = ['cited-source/' + site].concat(finding ? [finding.id, finding.plan_id] : []).filter(Boolean);
    return todos.find(t => t && ids.includes(t.finding_id) && CB.jobs.isOpen(t)) || null;
  }

  // done(): what stands in for the button once the site is saved (the pages drawn the earlier way have their own mark).
  async function addAction(ctx, s, type, btn, done) {
    btn.disabled = true;
    const label = btn.textContent;
    btn.textContent = 'Adding…';
    try {
      const finding = await findingFor(ctx.project, s.site);
      const payload = {title: type.action(s.site).slice(0, 200), finding_id: finding ? finding.id : 'cited-source/' + s.site,
        evidence: s.answers_for_rivals_without_you + ' saved AI answers cited ' + s.site + ' and named a rival without naming you.',
        rationale: type.how};
      if (finding && CB.safeUrl(finding.evidence_url)) payload.evidence_url = finding.evidence_url;
      await CB.work(ctx.project, 'action_save', payload);
      btn.replaceWith(done ? done() : CB.parts.tag('In your To-do', 'good'));
    } catch (e) {
      btn.disabled = false;
      btn.textContent = label;
      if (CB.toast) CB.toast(e.message || 'Could not save. Try again.', true);
    }
  }

  // One site: its kind, in how many answers it was quoted without you, how to get in, and one quiet button.
  function siteRow(s, ctx) {
    const P = CB.parts, type = siteType(s.site, ctx.rivals), n = Number(s.answers_for_rivals_without_you) || 0;
    const link = CB.safeUrl('https://' + hostOf(s.site));
    const tools = (s.engines || []).map(CB.engine).join(', '), named = (s.rivals_named || []).join(', ');
    const facts = [n + (n === 1 ? ' answer names' : ' answers name') + ' a rival, not you' + (named ? ': ' + named : '')].concat(tools ? [tools] : []);
    const btn = P.button('Add to your To-do', () => {
      if (ctx.demo) { if (CB.toast) CB.toast('This is sample data, so nothing is saved. Signed in, this adds the site to your To-do list.'); return; }
      addAction(ctx, s, type, btn);
    }, {small: true, attrs: {'aria-label': 'Add ' + s.site + ' to your To-do'}});
    if (ctx.canSave) onList(ctx, s.site).then(todo => { if (todo) btn.replaceWith(P.button('See it in your To-do', CB.nav.href(ctx.project, 'todo', 'record=' + encodeURIComponent(todo.id)), {small: true, look: 'text'})); });
    return h('div', {class: 'cp-site'},
      h('div', {class: 'cp-site-words'},
        h('div', {class: 'cp-site-top'}, link ? h('a', {href: link, target: '_blank', rel: 'noopener noreferrer', text: s.site}) : h('b', {text: s.site}), P.tag(type.label)),
        h('p', {class: 'p-text', text: facts.join(' · ')}), h('p', {class: 'p-note', text: type.how})),
      ctx.canSave === false ? null : btn);
  }
  // The sites with most answers first, 10 at a time.
  function gapRows(gap, ctx) {
    const sites = ((gap && gap.sites) || []).slice().sort((a, b) => (Number(b.answers_for_rivals_without_you) || 0) - (Number(a.answers_for_rivals_without_you) || 0));
    return CB.parts.rows(sites, s => siteRow(s, ctx));
  }

  /* ---------- 1b. the same sites drawn the earlier way (answers-classic.js, competitors-classic.js) ---------- */
  const ORDER = ['review', 'media', 'community', 'reference', 'rival', 'other'];
  function breakdown(sites, rivals) {
    const by = {};
    (sites || []).forEach(s => {
      const key = siteType(s.site, rivals).key;
      by[key] = by[key] || {key: key, label: TYPES[key].label, sites: 0, answers: 0};
      by[key].sites += 1;
      by[key].answers += Number(s.answers_for_rivals_without_you) || 0;
    });
    return ORDER.filter(k => by[k]).map(k => by[k]).sort((a, b) => b.answers - a.answers || ORDER.indexOf(a.key) - ORDER.indexOf(b.key));
  }
  // One bar made of the kinds of site, with its key.
  function mix(groups) {
    const total = groups.reduce((n, g) => n + g.answers, 0) || 1;
    const segs = groups.map(g => {
      const seg = h('span', {class: 'src-seg src-' + g.key, title: g.label + ': ' + g.answers + ' answers'});
      seg.style.flexGrow = String(Math.max(g.answers / total, 0.04));
      return seg;
    });
    const bar = h('div', {class: 'src-mix', role: 'img', 'aria-label': 'Answers by type of site: ' +
      groups.map(g => g.label + ' ' + g.answers).join(', ')}, segs);
    const key = h('ul', {class: 'src-key'}, groups.map(g => h('li', {title: g.answers + (g.answers === 1 ? ' answer' : ' answers') + ' · ' + g.sites + (g.sites === 1 ? ' site' : ' sites')},
      h('i', {class: 'src-' + g.key}), h('b', {text: g.label}),
      h('span', {text: String(g.answers)}), h('span', {class: 'sr-only', text: (g.answers === 1 ? ' answer' : ' answers') + ' · ' + g.sites + (g.sites === 1 ? ' site' : ' sites')}))));
    return h('div', {class: 'src-mixbox'}, bar, key);
  }
  function gapSite(s, ctx) {
    const type = siteType(s.site, ctx.rivals);
    const n = Number(s.answers_for_rivals_without_you) || 0;
    const link = CB.safeUrl('https://' + hostOf(s.site));
    const name = link ? h('a', {class: 'src-name', href: link, target: '_blank', rel: 'noopener noreferrer', text: s.site})
      : h('b', {class: 'src-name', text: s.site});
    const engines = (s.engines || []).map(CB.engine).join(', ');
    const rivalsNamed = (s.rivals_named || []).join(', ');
    const facts = [n + (n === 1 ? ' answer' : ' answers') + ' named a rival, not you']
      .concat(engines ? [engines] : []).concat(rivalsNamed ? ['Rivals: ' + rivalsNamed] : []);
    const tools = (s.engines || []).map(k => (CB.logoTile && CB.logoTile(k, 'sm')) || h('i', {class: 'dot ' + CB.ecls(k), title: CB.engine(k)}));
    const btn = h('button', {type: 'button', class: 'btn small ghost src-add', text: type.key === 'rival' ? 'Add as to-do' : 'Add to outreach'});
    btn.onclick = () => {
      if (ctx.demo) { if (CB.toast) CB.toast('This is sample data, so nothing is saved. Signed in, this adds the site to your To-do list.'); return; }
      addAction(ctx, s, type, btn, () => h('span', {class: 'src-done', text: '✓ In your To-do'}));
    };
    // A site that is on the To-do list already links to its to-do.
    if (ctx.canSave) onList(ctx, s.site).then(todo => {
      if (todo && btn.isConnected) btn.replaceWith(h('a', {class: 'btn small ghost src-add', href: CB.nav.href(ctx.project, 'todo', 'record=' + encodeURIComponent(todo.id)), text: 'See it in your To-do'}));
    });
    return h('li', {class: 'src-row'},
      h('div', {class: 'src-head'}, name, h('span', {class: 'src-tag src-' + type.key, text: type.label}),
        h('span', {class: 'src-n', title: facts.join(' · ')}, h('b', {text: String(n)}), h('span', {text: n === 1 ? ' answer' : ' answers'}),
          h('span', {class: 'sr-only', text: ' named a rival, not you' + (engines ? ' · ' + engines : '') + (rivalsNamed ? ' · Rivals: ' + rivalsNamed : '')})),
        tools.length ? h('span', {class: 'src-tools', 'aria-hidden': 'true'}, tools) : null,
        ctx.canSave === false ? null : btn),
      h('details', {class: 'src-more'}, h('summary', {text: 'How to get listed'}),
        (s.example_questions || [])[0] ? h('p', {class: 'src-q', text: 'e.g. “' + s.example_questions[0] + '”'}) : null,
        h('p', {class: 'src-how', text: type.how})));
  }
  function gapBody(gap, ctx) {
    const sites = (gap && gap.sites) || [];
    return h('div', {class: 'src'}, mix(breakdown(sites, ctx.rivals)),
      h('ul', {class: 'src-list'}, sites.map(s => gapSite(s, ctx))),
      gap && gap.note ? h('details', {class: 'src-more src-note'}, h('summary', {text: 'About this list'}), h('p', {class: 'note', text: gap.note})) : null);
  }

  /* ---------- 2. what one answer says ---------- */
  function escape(text) { return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
  function names(text, name) {
    const n = clean(name);
    if (!n) return false;
    return new RegExp('(^|[^\\p{L}\\p{N}])' + escape(n) + '($|[^\\p{L}\\p{N}])', 'iu').test(text);
  }
  function linksIn(text) {
    const seen = new Set(), out = [];
    (text.match(/https?:\/\/[^\s)\]}>"'<]+/g) || []).forEach(raw => {
      const url = CB.safeUrl(raw.replace(/[.,;:!?]+$/, ''));
      if (!url) return;
      const host = new URL(url).hostname.replace(/^www\./, '');
      if (seen.has(host) || out.length >= MAX_LINKS) return;
      seen.add(host);
      out.push({url: url, host: host});
    });
    return out;
  }
  function checkAnswer(text, ctx) {
    const t = String(text || '');
    const domain = clean(ctx.domain).toLowerCase();
    return {namesYou: names(t, ctx.brand) || (!!domain && t.toLowerCase().includes(domain)),
      rivals: (ctx.rivals || []).filter(r => names(t, r)), links: linksIn(t)};
  }

  CB.sources = {siteType: siteType, gapRows: gapRows, checkAnswer: checkAnswer, TYPES: TYPES, breakdown: breakdown, gapBody: gapBody};
})();
