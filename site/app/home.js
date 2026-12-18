/* Project Home: the week in one sentence, three scores, one "Do this next" list, rivals, outreach and set-up cards.
   Numbers come from CB.homeData (home-data.js). ctx from app.js: {go(section, query), run: {checkSite, aiCheck}, more(host)}. */
(function () {
  'use strict';
  var CB = window.CB, h = CB.h, s = CB.s, HD = CB.homeData;
  var uid = 0;

  function link(slug, section, query, text, cls) {
    return h('a', { class: cls || 'ext', href: CB.nav.href(slug, section, query), text: text });
  }
  // "?" that opens a one-sentence explanation. Works by click, tap and keyboard (a real button).
  function helpTip(text, label) {
    var id = 'home-help-' + (++uid);
    var tip = h('p', { class: 'home-help-text', id: id, hidden: true, text: text });
    var btn = h('button', { type: 'button', class: 'home-help', 'aria-expanded': 'false', 'aria-controls': id,
      'aria-label': 'What is ' + label + '?', text: '?' });
    btn.addEventListener('click', function () {
      var open = btn.getAttribute('aria-expanded') !== 'true';
      btn.setAttribute('aria-expanded', String(open)); tip.hidden = !open;
    });
    btn.addEventListener('keydown', function (e) { if (e.key === 'Escape') { btn.setAttribute('aria-expanded', 'false'); tip.hidden = true; } });
    return { button: btn, text: tip };
  }
  function sparkline(values, max, label) {
    var pts = values.filter(function (v) { return typeof v === 'number'; });
    if (pts.length < 2) return null;
    var W = 120, H = 32, step = W / (pts.length - 1);
    var y = function (v) { return 3 + (1 - Math.max(0, Math.min(max, v)) / max) * (H - 6); };
    var d = pts.map(function (v, i) { return (i ? 'L' : 'M') + (i * step).toFixed(1) + ' ' + y(v).toFixed(1); }).join(' ');
    return s('svg', { class: 'home-spark', viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': label, preserveAspectRatio: 'none' },
      s('path', { d: d }), s('path', { class: 'home-spark-end', d: 'M' + W + ' ' + y(pts[pts.length - 1]) + 'l0 0' }));
  }
  function scoreCard(sc, slug) {
    var tip = helpTip(sc.help, sc.label.toLowerCase());
    var top = h('div', { class: 'home-score-top' }, h('h3', { text: sc.label }), tip.button);
    var card = h('section', { class: 'home-score' + (sc.has ? ' tone-' + sc.tone : ' is-empty'), 'aria-label': sc.label }, top, tip.text);
    if (!sc.has) {
      card.append(h('p', { class: 'home-big muted-big', text: 'Not yet' }), h('p', { class: 'home-delta', text: sc.empty }));
      return card;
    }
    var value = sc.key === 'ai' ? sc.value + '%' : String(sc.value);
    var spark = sparkline(sc.trend || [], sc.max, sc.label + ' over the last checks');
    card.append(
      h('div', { class: 'home-big-row' }, h('p', { class: 'home-big' }, value, sc.unit === '/100' ? h('small', { text: '/100' }) : null),
        h('span', { class: 'home-word tone-' + sc.tone, text: sc.word })),
      h('p', { class: 'home-delta', text: sc.changeText }));
    if (spark) card.append(spark); // append(null) would print the word "null".
    return card;
  }

  function chip(text, cls) { return h('span', { class: 'home-chip' + (cls ? ' ' + cls : ''), text: text }); }
  function nextItem(item, i, ctx) {
    var a = item.action, main;
    if (a.run && ctx.run[a.run]) main = h('button', { type: 'button', class: 'btn small', text: a.label, onclick: ctx.run[a.run] });
    else main = h('a', { class: 'btn small', href: CB.nav.href(ctx.slug, a.section || 'home', a.query), text: a.label });
    return h('li', { class: 'home-next-item' },
      h('span', { class: 'home-next-n', 'aria-hidden': 'true', text: String(i + 1) }),
      h('div', { class: 'home-next-body' },
        h('h4', { text: item.title }), item.text ? h('p', { text: item.text }) : null,
        h('div', { class: 'home-chips' }, chip(item.help, item.help === 'Big help' ? 'big' : ''), chip(item.time), chip(item.cost, CB.money.isPaid(item.cost) ? 'paid' : 'free'))),
      h('div', { class: 'home-next-go' }, main));
  }
  function nextCard(d, ctx, sources) {
    var list = h('ol', { class: 'home-next-list', 'aria-busy': 'true' }, h('li', { class: 'muted', text: 'Picking your next steps…' }));
    var count = h('span', { class: 'muted home-count' });
    var card = h('section', { class: 'card home-next', 'aria-labelledby': 'home-next-h' },
      h('div', { class: 'card-top' }, h('div', {}, h('h2', { id: 'home-next-h', text: 'Do this next' }),
        h('p', { class: 'sub', text: 'Picked from all your checks. Ranked by how much each one helps.' })),
        h('div', { class: 'tools' }, count, link(ctx.slug, 'todo', '', 'See all to-dos'))), list);
    sources.then(function (src) {
      if (!card.isConnected) return;
      var next = HD.nextSteps(d, src);
      ctx.next = next;
      CB.clear(list); list.setAttribute('aria-busy', 'false');
      next.top.forEach(function (item, i) { list.appendChild(nextItem(item, i, ctx)); });
      if (next.total > next.top.length) count.textContent = next.top.length + ' of ' + next.total;
    });
    return card;
  }

  function rivalsCard(d, slug) {
    var rv = HD.rivals(d);
    var card = h('section', { class: 'card home-rivals', 'aria-labelledby': 'home-rivals-h' },
      h('div', { class: 'card-top' }, h('div', {}, h('h2', { id: 'home-rivals-h', text: 'You vs rivals in AI answers' }),
        h('p', { class: 'sub', text: rv ? 'How often AI tools name each brand' + (rv.round ? ' · ' + CB.short(rv.round) : '') + '.' : '' }))));
    if (!rv) {
      card.appendChild(h('p', { class: 'muted', text: 'Your rivals show here after your first AI check names them.' }));
      return card;
    }
    var bars = h('ul', { class: 'home-bars' });
    rv.rows.forEach(function (r) {
      var fill = h('span', { class: 'home-bar-fill' });
      fill.style.width = Math.max(2, Math.round(r.share * 100)) + '%';
      bars.appendChild(h('li', { class: 'home-bar' + (r.you ? ' me' : '') },
        h('span', { class: 'home-bar-name' }, r.name, r.you ? h('span', { class: 'sr-only', text: ' (you)' }) : null),
        h('span', { class: 'home-bar-track', 'aria-hidden': 'true' }, fill),
        h('span', { class: 'home-bar-val', text: CB.pct(r.share) })));
    });
    card.append(bars, link(slug, CB.hasProjectWork ? 'competitors' : 'questions', '', 'See which questions you lose →'));
    return card;
  }

  function outreachCard(slug, sources) {
    var body = h('div', { class: 'home-pipe-wrap' }, h('p', { class: 'muted', text: 'Loading outreach…' }));
    var card = h('section', { class: 'card home-outreach', 'aria-labelledby': 'home-out-h' },
      h('div', { class: 'card-top' }, h('div', {}, h('h2', { id: 'home-out-h', text: 'Outreach' }),
        h('p', { class: 'sub', text: 'Nothing is sent without your yes.' }))), body);
    sources.then(function (src) {
      var pipe = HD.pipeline(src.prospects, src.queue);
      CB.clear(body);
      if (!pipe || !pipe[0].value) {
        body.append(h('p', { class: 'muted', text: 'No sites found yet. Citebase finds sites that AI tools quote and drafts an email for each one.' }),
          link(slug, 'outreach', '', 'Open outreach'));
        return;
      }
      body.appendChild(h('ol', { class: 'home-pipe' }, pipe.map(function (step) {
        return h('li', { class: step.hot && step.value ? 'hot' : '' }, h('b', { text: String(step.value) }), h('span', { text: step.label }));
      })));
      var wait = pipe[1].value;
      body.appendChild(h('a', { class: 'btn' + (wait ? '' : ' ghost') + ' home-wide', href: CB.nav.href(slug, 'outreach'),
        text: wait ? 'Review ' + wait + (wait === 1 ? ' email' : ' emails') : 'Open outreach' }));
    });
    return card;
  }

  function setupCard(title, text, label, href) {
    return h('section', { class: 'home-setup' }, h('div', {}, h('h3', { text: title }), h('p', { text: text })),
      h('a', { class: 'btn small ghost', href: href, text: label }));
  }
  function setupCards(d, slug, sources) {
    var host = h('div', { class: 'home-setups' });
    sources.then(function (src) {
      var fp = src.research && src.research.first_party, synced = fp && fp.gsc && fp.gsc.provenance === 'google_sync';
      if (src.research && !synced) host.appendChild(setupCard('Connect Google Search Console', 'See real clicks, not guesses. Takes 1 minute.',
        'Connect', CB.nav.href(slug, 'connections')));
      if (!((d.ranks || {}).positions || []).length) host.appendChild(setupCard('Track your Google positions',
        'Add the searches that matter and see each week if you reach page one.', 'Plan checks', CB.nav.href(slug, 'schedules')));
    });
    return host;
  }

  function load(slug) {
    if (!CB.hasProjectWork) return Promise.resolve({ projectWork: false });
    var soft = function (op, data) { return CB.work(slug, op, data || {}).catch(function () { return null; }); };
    return Promise.all([soft('project_focus', { limit: 20 }), soft('outreach_queue'), soft('alerts_list'), soft('prospects_list'), soft('research_get')])
      .then(function (r) {
        return { projectWork: true, focus: r[0], queue: r[1], alerts: r[2], prospects: r[3] && Array.isArray(r[3].prospects) ? r[3].prospects : null, research: r[4] };
      });
  }

  function render(body, d, slug, ctx) {
    ctx = Object.assign({ slug: slug, run: {} }, ctx || {});
    var scores = HD.scores(d), when = HD.latestDate(d), sources = load(slug);
    var copy = h('button', { type: 'button', class: 'btn small ghost home-copy', text: 'Copy update for my assistant' });
    copy.addEventListener('click', function () {
      var text = HD.copyText((d.brand && d.brand.name) || slug, d, scores, ctx.next);
      if (CB.flows && CB.flows.copy) CB.flows.copy(text, copy);
    });
    body.appendChild(h('header', { class: 'home-head' },
      h('div', {}, h('p', { class: 'home-eyebrow', text: 'This week' + (when ? ' · last check ' + CB.day(when) : '') }),
        h('h2', { class: 'home-title', text: HD.weekSentence(d, scores) }),
        h('p', { class: 'home-lede', text: 'The steps below will move you most. Everything else can wait.' })),
      copy));
    body.appendChild(h('div', { class: 'home-scores' }, scores.map(function (sc) { return scoreCard(sc, slug); })));
    var side = h('div', { class: 'home-side' }, rivalsCard(d, slug));
    if (CB.hasProjectWork) side.appendChild(outreachCard(slug, sources));
    side.appendChild(setupCards(d, slug, sources));
    body.appendChild(h('div', { class: 'home-grid' }, nextCard(d, ctx, sources), side));
    if (ctx.more) {
      var more = h('section', { class: 'home-more', 'aria-label': 'More about this project' });
      body.appendChild(more);
      ctx.more(more);
    }
  }

  CB.homeUI = { render: render };
})();
