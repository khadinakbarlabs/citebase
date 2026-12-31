/* The To-do page: one list of work. First how many to-dos are open, then the one next step, then "Your to-dos", then "Ideas
   from your checks". An idea is a job a saved check found: the findings and the plan name the same jobs, so here each is once,
   and none that is on your list already. The lists come from model(), which needs no page: tests/page-todo.test.cjs. */
(function () {
  'use strict';
  const CB = window.CB;
  const text = value => String(value == null ? '' : value).trim();
  const list = value => Array.isArray(value) ? value : [];
  const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many);
  // Higher comes first, on the same scale as Home (HOME_RULES in home-data.js).
  const SCORE = {late: 75, review: 55, open: 50, critical: 95, fail: 70, warn: 40, idea: 35, low: 20};
  const WORK = {technical: 'technical', off_page: 'off_page', answers: 'on_page', search: 'on_page'};
  const SOURCE = {technical: 'Site check', answers: 'AI answers', off_page: 'AI answers', search: 'Google search'};
  const SHOW = [['all', 'Everything'], ['open', 'Open to-dos'], ['late', 'Late'], ['yes', 'Needs your yes'], ['done', 'Done'], ['skipped', 'Dismissed'], ['ideas', 'Ideas']];

  /* ---------- the jobs ---------- */
  const SHORT_LIST = 10;
  const NEXT = {label: 'Do this first'};
  const jobTitle = o => text(o.job) || (o.channel === 'answers' && o.question ? 'Answer “' + o.question + '” on your website' : text(o.title));
  function siteIdea(o, twin) {
    const f = o.finding, pages = f.rows.map(row => row.url).filter(Boolean);
    return {id: 'idea/' + o.id, kind: 'idea', check: f.check, finding: CB.siteFindings.todoId(f.check), title: f.title, work: 'technical', source: SOURCE.technical, seen: o.observed_on,
      why: text(twin && twin.why) || f.detail, how: f.fix || text(twin && twin.how), pages, score: f.critical ? SCORE.critical : f.first ? SCORE.fail : SCORE.warn, save: CB.siteFindings.todo(f)};
  }
  function foundIdea(o, twin) {
    const url = CB.safeUrl(o.evidence_url), title = jobTitle(o), how = text(twin && twin.how) || text(o.suggested_action), why = text(twin && twin.why) || text(o.coverage);
    return {id: 'idea/' + o.id, kind: 'idea', record: o.id, prompt: o.channel === 'answers' && o.prompt_id, finding: twin ? twin.id : o.plan_id, title, work: WORK[o.channel] || 'on_page', source: SOURCE[o.channel] || text(o.source), seen: o.observed_on,
      why, how, pages: [], score: SCORE.idea + (twin && twin.priority === 'high' ? 3 : 0) + Math.min(Number(o.observations) || 0, 100) / 50, pitch: o.channel === 'off_page' && url ? {url, term: title} : null,
      save: {title: title.slice(0, 200), finding_id: o.id, evidence: why, rationale: how, evidence_url: url || undefined, question: o.question || undefined}};
  }
  function planIdea(p, area) {
    const pages = list(p.pages).filter(Boolean), url = CB.safeUrl(p.evidence_url), title = CB.siteCheckName ? CB.siteCheckName(p.title) : p.title;
    return {id: 'idea/' + p.id, kind: 'idea', finding: p.id, check: p.check, prompt: p.prompt_id, title, work: area, source: p.source, seen: p.observed_on, why: text(p.why), how: text(p.how), pages,
      score: p.priority === 'low' ? SCORE.low : SCORE.idea + (p.priority === 'high' ? 3 : 0), link: url,
      save: {title: title.slice(0, 200), finding_id: p.id, evidence: text(p.why), rationale: text(p.how), evidence_url: url || undefined, page_url: area === 'off_page' ? undefined : pages[0]}};
  }
  // found: the findings. plan: the plan, or null. saved: every to-do, also the finished ones: a job on that list is no idea.
  function ideas(found, plan, audit, saved) {
    const questionOf = p => (list(found).find(o => o.channel === 'answers' && o.prompt_id && (o.id === p.finding_id || o.plan_id === p.id)) || {}).prompt_id;
    const planned = list(plan && plan.sections).flatMap(s => list(s.items).map(p => ({p: {...p, prompt_id: p.prompt_id || questionOf(p)}, area: s.area})));
    const rows = CB.siteFindings.grouped(list(found), audit, null, saved);
    const twinOf = o => (planned.find(({p}) => o.finding ? p.check === o.finding.check : p.finding_id === o.id || p.id === o.plan_id) || {}).p;
    const done = rows.filter(o => o.finding && o.todo).map(o => 'check:' + o.finding.check);
    const all = [...list(saved).map(t => ({id: t.id, kind: 'todo', finding: t.finding_id, title: t.title, score: 0})),
      ...rows.filter(o => !o.todo).map(o => (o.finding ? siteIdea : foundIdea)(o, twinOf(o))),
      ...planned.filter(({p}) => !(p.check && (done.includes('check:' + p.check) || CB.siteFindings.todoFor(p.check, saved)))
        && !list(saved).some(t => t.finding_id && t.finding_id === p.finding_id)).map(({p, area}) => planIdea(p, area))];
    return CB.jobs.once(all).filter(job => job.kind === 'idea').sort((a, b) => b.score - a.score);
  }
  // The first due date first, then what somebody has taken, then the newest: the order of the service, so of Home (work_focus.py).
  function todos(saved, today) {
    const R = CB.todoRow, soon = item => text(item.due_date) ? 1 : 0, due = item => text(item.due_date) || '9999', changed = item => text(item.updated_at) || text(item.updated);
    return [...CB.jobs.open(saved)].sort((a, b) => (due(a) < due(b) ? -1 : due(a) > due(b) ? 1 : 0) || Number(!!text(b.owner)) - Number(!!text(a.owner)) || (changed(a) < changed(b) ? 1 : changed(a) > changed(b) ? -1 : 0)).map((item, i) => ({id: item.id, kind: 'todo', record: item.id, finding: item.finding_id, title: text(item.title) || 'To-do without a title', item,
      score: (R.isLate(item, today) ? SCORE.late : R.needsYes(item) ? SCORE.review : SCORE.open) + soon(item) - i / 1000}));
  }
  // What the page says and in which order. saved: null when the to-dos could not be read.
  function model(o) {
    const found = o.saved ? ideas(o.found, o.plan, o.audit, o.saved) : ideas(o.found, o.plan, o.audit, []), mine = todos(o.saved, o.today);
    const plan = CB.jobs.plan([...mine, ...found], o.saved || undefined), first = mine.map(job => job.item), open = first.length;
    const order = CB.jobs.ranked(mine).map(job => job.item), closed = list(o.saved).filter(item => !CB.jobs.isOpen(item));
    const waits = first.filter(CB.todoRow.needsYes).length, late = first.filter(item => CB.todoRow.isLate(item, o.today)).length;
    const says = !o.saved ? 'Your to-dos could not be loaded just now.' : [CB.jobs.sentence(o.saved, o.today),
      waits ? (open === 1 ? 'It has' : waits === 1 ? 'One has' : waits + ' have') + ' new wording that waits for your yes.' :
        !open && found.length ? 'Your checks found ' + plural(found.length, 'idea', 'ideas') + ' to start with.' : ''].filter(Boolean).join(' ');
    const seen = found.map(job => text(job.seen)).filter(Boolean).sort().pop();
    return {ideas: found, open: order, closed, next: o.saved ? plan.next : null, says, seen, counts: {open, late, ideas: found.length, done: closed.filter(item => item.status !== 'skipped').length}};
  }

  /* ---------- the page ---------- */
  function render(body, d, project) {
    const h = CB.h, P = CB.parts, K = CB.workUI.kit, R = CB.todoRow, PM = CB.pageModels;
    const asked = new URLSearchParams(location.hash.split('?')[1] || ''), today = CB.days.today();
    const view = {show: SHOW.some(([key]) => key === asked.get('show')) ? asked.get('show') : 'all', who: 'all', work: 'all', term: '', picked: asked.get('record') || '', opened: new Set([asked.get('record')]), enter: asked.has('record') || asked.has('show')};
    const page = body.appendChild(h('div', {class: 'p-page'}));
    const address = (section, query) => CB.nav.href(project, section, query);
    let part;
    const refresh = () => part.refresh();
    const settle = promise => Promise.resolve().then(() => promise).then(value => ({value}), error => ({error}));
    async function ask() {
      const [saved, found, plan, focus] = await Promise.all([K.get(project, 'actions_list'), K.get(project, 'opportunities_list'), K.get(project, 'seo_plan'), K.get(project, 'project_focus', {limit: 20})].map(settle));
      if (saved.error && (found.error || plan.error)) throw saved.error;
      return {saved, found, plan, focus, targets: saved.error ? {} : await R.publishTargets(project, list(saved.value.actions))};
    }
    const problemLink = check => address('site', 'problem=' + encodeURIComponent(check));
    const answersLink = prompt => address('answers', 'question=' + encodeURIComponent(prompt));
    const recordLink = id => address('evidence', 'record=' + encodeURIComponent(id));
    // Where an idea can be looked at, in one step.
    function look(job, opts) {
      if (job.check) return P.button('See the problem', problemLink(job.check), opts);
      if (job.prompt) return P.button('Read the answers', answersLink(job.prompt), opts);
      if (job.record) return P.button('See the finding', recordLink(job.record), opts);
      return job.link ? P.button('Open the page', job.link, opts) : null;
    }

    function draw(data) {
      const saved = data.saved.error ? null : list(data.saved.value.actions).map(item => ({...item}));
      const found = data.found.error ? [] : list(data.found.value.opportunities), plan = data.plan.error ? null : data.plan.value, focus = data.focus.error ? {} : data.focus.value || {};
      const m = model({saved, found, plan, audit: d.latest_audit, today});
      const proof = new Map(list(focus.items).filter(x => x && x.proof).map(x => [x.record_id, x.proof]));
      const proofFor = job => proof.get(job.record) || (list(focus.items).find(x => x && x.kind !== 'action' && job.check && x.check === job.check) || {}).proof || [];
      const byName = new Map(found.flatMap(o => [[o.id, o], [o.plan_id, o], [o.channel === 'answers' && o.prompt_id && 'question/' + o.prompt_id, o]]).filter(([id]) => id));
      if (saved) for (const item of saved) {
        const from = byName.get(item.finding_id), tags = CB.actionTags.describe(item, from, today), same = list(focus.items).find(x => x && x.record_id === item.id) || {};
        const check = same.check || (from && from.channel === 'technical' ? from.title : (CB.siteFindings.list(d.latest_audit).find(f => CB.siteFindings.todoId(f.check) === item.finding_id) || {}).check);
        item._row = {proof: same.proof, today, unsure: data.targets.wordpress === null || data.targets.webflow === null, who: PM.whoCanDo(item, tags.kind, data.targets), work: tags.kind,
          origin: check ? problemLink(check) : same.prompt_id ? answersLink(same.prompt_id) : from ? recordLink(from.id) : data.found.error && /^[0-9a-f]{24}$/.test(item.finding_id) ? recordLink(item.finding_id) : ''};
      }

      const lists = h('div', {class: 'p-page'}), say = h('p', {class: 'sr-only', role: 'status'});
      const add = async (job, button) => {
        button.disabled = true;
        try { await K.write(project, 'action_save', job.save); CB.toast('Added to your to-dos'); refresh(); }
        catch (error) { button.disabled = false; CB.toast(error.message, true); }
      };
      const addButton = (job, look) => { const b = P.button('Add to your To-do', () => add(job, b), {look: look || 'quiet', small: !look, attrs: look ? {} : {'aria-label': 'Add to your To-do: ' + job.title}}); return b; };
      function openRow(id) { Object.assign(view, {show: 'all', who: 'all', work: 'all', term: '', picked: id, enter: true}); view.opened.add(id); drawTools(); drawLists(); }

      function step() {
        const job = m.next;
        if (!job) return null;
        if (job.kind === 'idea') return P.step({title: job.title, why: job.why, proof: R.proofRows(proofFor(job)), action: addButton(job, 'main'), more: look(job, {look: 'text'})}, NEXT);
        const item = saved.find(one => one.id === job.id), yes = R.needsYes(item), rows = R.proofRows(item._row.proof);
        const why = R.isLate(item, today) ? 'It was due on ' + CB.day(item.due_date) + '.' : yes ? 'The new wording is written. Read it, then say yes or change it.' :
          item.status === 'approved' ? 'You said yes to this. Put it on your website, then check the page.' : rows.length ? '' : text(item.evidence);
        return P.step({title: job.title, why, proof: rows,
          action: yes ? P.button('Review the new wording', () => K.actionEditor(project, item, refresh), {look: 'main'}) : P.button('Open this to-do', () => openRow(item.id), {look: 'main'}),
          more: yes ? P.button('Open this to-do', () => openRow(item.id), {look: 'text'}) : P.button('Mark done', () => R.quickStatus(project, item, 'done', refresh), {look: 'text'})}, NEXT);
      }

      /* the two lists and their one row of filters */
      const tools = h('div', {class: 'todo-tools', role: 'search', 'aria-label': 'Find a to-do or an idea'});
      // Up to ten open jobs are read at a glance: then the search and the filters wait behind one line.
      const finder = m.open.length + m.ideas.length > SHORT_LIST ? tools : P.fold('Search and filter', tools);
      function drawTools() {
        if (view.show !== 'all' && finder !== tools) finder.open = true;
        const pick = (label, options, key) => {
          const box = h('select', {}, options.map(([value, name]) => h('option', {value, text: name, selected: value === view[key]})));
          box.onchange = () => { view[key] = box.value; view.picked = ''; drawLists(); };
          return P.field(label, box);
        };
        const search = h('input', {type: 'search', value: view.term, placeholder: 'Title, person or page'});
        search.oninput = () => { view.term = search.value; view.picked = ''; drawLists(); };
        const who = PM.whoGroups(list(saved).map(item => ({...item, _who: item._row.who}))).filter(g => g.key !== 'unsorted');
        CB.clear(tools).append(P.field('Search', search), pick('Show', SHOW, 'show'), pick('Kind of work', [['all', 'All kinds'], ...CB.actionTags.KINDS], 'work'),
          ...(who.length ? [pick('Who can do it', [['all', 'Everybody'], ...who.map(g => [g.key, g.label])], 'who')] : []));
      }
      function drawLists() {
        const term = view.term.trim().toLowerCase(), any = words => !term || words.some(word => text(word).toLowerCase().includes(term));
        const fits = item => (view.work === 'all' || item._row.work === view.work) && (view.who === 'all' || item._row.who === view.who) && any([item.title, item.owner, item.page_url, item.question]);
        const filtered = !!term || view.show !== 'all' || view.who !== 'all' || view.work !== 'all';
        const open = m.open.filter(fits).filter(item => view.show === 'late' ? R.isLate(item, today) : view.show === 'yes' ? R.needsYes(item) : ['all', 'open'].includes(view.show));
        const closed = m.closed.filter(fits).filter(item => view.show === 'all' || (view.show === 'done' ? item.status !== 'skipped' : view.show === 'skipped' && item.status === 'skipped'));
        const some = ['all', 'ideas'].includes(view.show) && view.who === 'all' ? m.ideas.filter(job => (view.work === 'all' || job.work === view.work) && any([job.title, job.why, ...job.pages])) : [];
        const row = item => R.draw(project, item, refresh, {...item._row, picked: item.id === view.picked, open: view.opened.has(item.id), toggled: on => view.opened[on ? 'add' : 'delete'](item.id)});
        const rows = items => P.rows(items, row, {first: items.reduce((most, item, i) => view.opened.has(item.id) ? Math.max(most, i + 1) : most, 10)});
        const gone = view.picked && saved && !saved.some(item => item.id === view.picked);
        const clear = P.button('Clear filters', () => { Object.assign(view, {show: 'all', who: 'all', work: 'all', term: '', picked: ''}); drawTools(); drawLists(); }, {small: true});
        const none = !saved ? null : filtered ? h('div', {class: 'todo-none'}, h('p', {class: 'p-text', text: 'No to-do matches your search or filters.'}), clear) :
          h('p', {class: 'p-text', text: m.ideas.length ? 'Nothing is open. Add an idea from below, or write your own to-do.' : 'Nothing is open. New ideas come with your next check, or write your own to-do.'});
        const closedList = closed.length ? view.show === 'all' ? P.fold('Done and dismissed (' + closed.length + ')', rows(closed)) : rows(closed) : null;
        if (closedList && view.show === 'all' && closed.some(item => view.opened.has(item.id))) closedList.open = true;
        const publish = CB.githubUI ? CB.githubUI.publishButton(project) : null;
        const mine = P.card({title: 'Your to-dos', action: h('div', {class: 'todo-buttons'}, publish, P.button('New to-do', () => K.actionEditor(project, {}, refresh), {small: true}))},
          h('div', {class: 'todo-list'}, gone ? h('p', {class: 'p-text', role: 'status', text: 'This to-do is no longer in this project.'}) : null,
            leftOut(), saved ? null : CB.retry.note(data.saved.error, 'your to-dos', refresh), open.length ? rows(open) : closed.length && view.show !== 'all' ? null : none, closedList));
        const unread = data.found.error || data.plan.error;
        const ideasCard = P.card({title: 'Ideas from your checks', sub: 'Jobs your saved checks found that are not on your list.', action: P.button('See all findings', address('evidence'), {look: 'text', small: true})},
          h('div', {class: 'todo-list'}, data.found.error && data.plan.error ? CB.retry.note(data.found.error, 'your ideas', refresh) : unread ? h('p', {class: 'p-note', text: 'Some ideas could not be loaded just now.'}) : null,
            some.length ? P.rows(some, ideaRow) : unread ? null : h('p', {class: 'p-text', text: filtered ? 'No idea matches your search or filters.' : 'No new ideas. They come with your next site check or AI check.'})));
        CB.clear(lists).append(...(view.show === 'ideas' ? [ideasCard] : ['all'].includes(view.show) ? [mine, ideasCard] : [mine]));
        say.textContent = filtered ? plural(open.length + closed.length, 'to-do', 'to-dos') + ' and ' + plural(some.length, 'idea', 'ideas') : '';
        if (view.enter) requestAnimationFrame(show);
        view.enter = false;
      }
      // An address that asks for one to-do or one list brings it into sight.
      function show() {
        const at = lists.querySelector('[data-selected-record]') || (view.picked || view.show !== 'all' ? lists.querySelector('.p-title') : null);
        if (!at || !at.isConnected) return;
        at.tabIndex = -1; at.focus({preventScroll: true}); at.scrollIntoView({block: 'center'});
      }
      function ideaRow(job) {
        return h('article', {class: 'todo-item', 'data-idea': job.record || job.check || job.finding},
          h('div', {class: 'todo-top'},
            h('div', {class: 'todo-words'}, h('h3', {class: 'p-row-title', text: job.title}), job.why ? h('p', {class: 'p-text', text: job.why}) : null,
              job.how || job.pages.length ? P.fold('How to do it', h('div', {class: 'todo-more'}, job.how ? h('p', {class: 'p-text', text: job.how}) : null,
                job.pages.length ? h('ul', {class: 'todo-lines'}, job.pages.map(url => h('li', {}, K.source(url)))) : null,
                h('p', {class: 'p-note', text: [job.source, job.seen ? 'seen ' + CB.day(job.seen) : ''].filter(Boolean).join(', ')}),
                job.pitch && CB.citationOutreach && !CB.demo ? P.button('Find the author and draft a pitch', () => CB.citationOutreach.open(project, job.pitch), {small: true}) : null)) : null),
            h('div', {class: 'todo-go'}, saved ? addButton(job) : null, look(job, {look: 'text', small: true}))));
      }
      function leftOut() {
        const names = list(focus.left_out).filter(text), n = data.saved.error ? 0 : data.saved.value.left_out, older = data.saved.error ? 0 : data.saved.value.not_listed;
        const lines = [names.length ? 'Could not be read and is not in this list: ' + names.join(', ') + '. Nothing was deleted.' :
          n ? (n === 1 ? 'One to-do' : n + ' to-dos') + ' could not be read. Nothing was deleted.' : '',
        older ? 'The ' + older + ' oldest finished to-dos are not in this list. The project download holds them.' : ''].filter(Boolean);
        return lines.length ? h('p', {class: 'p-note', text: lines.join(' ')}) : null;
      }

      const tile = (label, key, value) => ({label, key, value: String(value), href: address('todo', 'show=' + key)});
      // A table folded at the end of the page becomes rows on a phone (charts.js): each search with its place in Google beside it.
      const asRows = card => { if (card && card.querySelectorAll) card.querySelectorAll('table').forEach(t => CB.phoneRows(t, {main: 2})); return card; };
      page.append(...[P.verdict(m.says, m.seen ? 'Ideas from checks up to ' + CB.day(m.seen) + '.' : ''),
        saved ? P.strip([tile('Open to-dos', 'open', m.counts.open), m.counts.late ? tile('Late', 'late', m.counts.late) : null, tile('Ideas', 'ideas', m.counts.ideas), tile('Done', 'done', m.counts.done)], 'Your work in numbers') : null,
        step(), m.next && data.focus.error ? h('p', {class: 'p-note', role: 'status', text: 'The proof behind your next step could not be loaded just now.'}) : null, list(saved).length || m.ideas.length ? finder : null, say, lists, CB.googleDocs && !CB.demo ? CB.googleDocs.contentCard(project) : null, asRows(CB.todoExtras.card(plan, d))].filter(Boolean));
      drawTools(); drawLists();
      if (data.saved.error || data.found.error || data.plan.error || data.focus.error) CB.retry.watch(page, refresh);
    }
    part = CB.retry.load(page, {what: 'your to-dos', ask, draw});
  }

  CB.todoPage = {ideas, model, render};
})();
