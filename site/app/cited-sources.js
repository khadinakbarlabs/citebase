/* Sources to outreach (AI answers and Competitors pages).
   1. Sites AI cited for rivals, each tagged by kind (review site, community, media, reference, rival, other)
      with the type mix, how to get in and a button that adds the site to the Actions list.
   2. Latest answers: the saved wording of recent AI answers, with whether it names you, which rivals it
      names and the links in it.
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
  const ORDER = ['review', 'media', 'community', 'reference', 'rival', 'other'];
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
  const EXCERPT = 280;         // characters of an answer shown before "Read full answer"
  const PAGE = 4;              // answers shown per click of "Show more"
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

  /* ---------- 1. cited sites ---------- */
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

  // Off-page findings already carry the cited page; reuse the one for this site so the action keeps its proof.
  function findingFor(project, site) {
    CB._srcFindings = CB._srcFindings || {};
    if (!CB._srcFindings[project]) {
      CB._srcFindings[project] = CB.work(project, 'opportunities_list', {channel: 'off_page'})
        .then(r => (r && r.opportunities) || [], () => { delete CB._srcFindings[project]; return []; });
    }
    return CB._srcFindings[project].then(list => list.find(f => f.title === 'Review coverage on ' + site) || null);
  }

  async function addAction(ctx, s, type, btn) {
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
      btn.replaceWith(h('span', {class: 'src-done', text: '✓ In your To-do'}));
    } catch (e) {
      btn.disabled = false;
      btn.textContent = label;
      if (CB.toast) CB.toast(e.message || 'Could not save. Try again.', true);
    }
  }

  function siteRow(s, ctx) {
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
      addAction(ctx, s, type, btn);
    };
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
      h('ul', {class: 'src-list'}, sites.map(s => siteRow(s, ctx))),
      gap && gap.note ? h('details', {class: 'src-more src-note'}, h('summary', {text: 'About this list'}), h('p', {class: 'note', text: gap.note})) : null);
  }

  /* ---------- 2. latest answers ---------- */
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
  function excerpt(text) {
    if (text.length <= EXCERPT) return null;
    const cut = text.slice(0, EXCERPT);
    const space = cut.lastIndexOf(' ');
    return (space > EXCERPT / 2 ? cut.slice(0, space) : cut).replace(/[\s,;:.]+$/, '') + '…';
  }

  function answerCard(answer, ctx) {
    const text = clean(answer.text);
    const check = Object.assign(checkAnswer(text, ctx), answer.counted_as ? {namesYou: answer.counted_as !== 'not named'} : {});
    const short = excerpt(text);
    const quote = h('blockquote', {class: 'ans-quote', text: short || text});
    let more = null;
    if (short) {
      let open = false;
      more = h('button', {type: 'button', class: 'btn link ans-more', text: 'Read full answer', 'aria-expanded': 'false'});
      more.onclick = () => {
        open = !open;
        quote.textContent = open ? text : short;
        more.textContent = open ? 'Show less' : 'Read full answer';
        more.setAttribute('aria-expanded', String(open));
      };
    }
    let chips = [];
    if (check.rivals.length) chips = chips.concat([h('span', {class: 'ans-label', text: 'Also names'})],
      check.rivals.map(r => h('span', {class: 'ans-chip', text: r})));
    if (check.links.length) chips = chips.concat([h('span', {class: 'ans-label', text: 'Links'})],
      check.links.map(l => h('a', {class: 'ans-link', href: l.url, target: '_blank', rel: 'noopener noreferrer', text: l.host})));
    return h('article', {class: 'ans-card' + (check.namesYou ? ' yes' : ' no')},
      h('div', {class: 'ans-top'}, (CB.logoTile && CB.logoTile(answer.engine, 'sm')) || h('i', {class: 'dot ' + CB.ecls(answer.engine)}), h('span', {class: 'ans-engine', text: CB.engine(answer.engine)}),
        h('span', {class: 'ans-badge', text: (answer.counted_as && CB.pageModels.VERDICTS[answer.counted_as]) || (check.namesYou ? 'Names you' : 'Leaves you out')})),
      h('p', {class: 'ans-qn', text: clean(answer.question) || 'Saved question'}),
      quote, more,
      answer.truncated ? h('p', {class: 'note', text: 'Only part of this answer was saved.'}) : null,
      chips.length ? h('div', {class: 'ans-chips'}, chips) : null);
  }

  const FILTERS = [['all', 'All'], ['yes', 'Names you'], ['no', 'Leaves you out']];

  function feed(d) {
    const facts = d.fact_check_summary;
    const box = h('div', {class: 'ans-feed'});
    if (!facts || !facts.answers_with_text) {
      box.appendChild(h('p', {class: 'note', text: 'The exact wording of AI answers shows here after your next AI check.'}));
      return box;
    }
    const brand = d.brand || {};
    const ctx = {brand: brand.name, domain: brand.domain,
      rivals: ((d.rivals && d.rivals.brands) || []).filter(b => !b.you).map(b => b.name)};
    const state = {answers: [], next: 0, filter: 'all', shown: PAGE, busy: false};
    const list = h('div', {class: 'ans-list'});
    const more = h('button', {type: 'button', class: 'btn ghost small ans-next', text: 'Show more answers'});
    const seg = h('div', {class: 'seg', role: 'group', 'aria-label': 'Filter answers'}, FILTERS.map(f =>
      h('button', {type: 'button', 'aria-pressed': String(f[0] === 'all'), text: f[1], onclick: () => {
        state.filter = f[0]; state.shown = PAGE;
        Array.from(seg.children).forEach((b, i) => b.setAttribute('aria-pressed', String(FILTERS[i][0] === f[0])));
        draw();
      }})));
    const keep = a => state.filter === 'all' || ((a.counted_as ? a.counted_as !== 'not named' : checkAnswer(a.text, ctx).namesYou) === (state.filter === 'yes'));
    function draw() {
      const rows = state.answers.filter(keep);
      CB.clear(list);
      rows.slice(0, state.shown).forEach(a => list.appendChild(answerCard(a, ctx)));
      if (!rows.length && !state.busy) list.appendChild(h('p', {class: 'note', text: state.next == null
        ? 'No saved answers match this filter.' : 'None of the answers read so far match. Show more to keep looking.'}));
      more.hidden = !(rows.length > state.shown || state.next != null);
      more.disabled = state.busy;
    }
    function load() {
      if (state.busy || state.next == null) return;
      state.busy = true; more.textContent = 'Reading saved answers…'; draw();
      CB.tool('get_history', {project: d.project, answer_review: {snapshot: facts.snapshot, offset: state.next}}).then(r => {
        const review = (r && r.answer_review) || {};
        state.answers = state.answers.concat(review.answers || []);
        state.next = review.next_offset == null ? null : review.next_offset;
      }, e => {
        state.next = null;
        list.appendChild(h('p', {class: 'note', text: e.message || 'Could not read the saved answers.'}));
      }).then(() => { state.busy = false; more.textContent = 'Show more answers'; draw(); });
    }
    more.onclick = () => {
      const rows = state.answers.filter(keep);
      if (rows.length > state.shown) { state.shown += PAGE; draw(); } else { state.shown += PAGE; load(); }
    };
    box.append(h('div', {class: 'ans-controls'}, seg), list, more,
      h('p', {class: 'note', text: 'Exact wording saved by your AI checks (' + (facts.snapshot === 'baseline' ? 'starting point' : facts.snapshot) +
        '). “Names you” means your brand name or website appears in the wording.'}));
    load();
    return box;
  }

  CB.sources = {siteType: siteType, breakdown: breakdown, gapBody: gapBody, checkAnswer: checkAnswer, answerCard: answerCard, feed: feed, TYPES: TYPES};
})();
