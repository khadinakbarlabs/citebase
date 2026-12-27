/* One to-do as a row of the To-do page: what to do, when, one button. "Details" opens the rest in place: why, the pages, the
   old and the new wording, and everything else that can be done with it. Loaded after work.js. */
(function () {
  'use strict';
  const CB = window.CB, h = CB.h, P = CB.parts, F = CB.flows, K = CB.workUI.kit;
  const small = (label, run, look) => P.button(label, run, {small: true, look: look || 'quiet'});
  const text = value => String(value == null ? '' : value).trim();
  const hasCopy = item => !!(item.after_title || item.after_description);
  // New wording nobody said yes to: the same rule as "Needs your yes" on Home (home-queue.js) and the inbox.
  const needsYes = item => CB.jobs.isOpen(item) && (item.status || 'open') !== 'approved' && hasCopy(item);
  const isLate = (item, today) => CB.jobs.isOpen(item) && !!text(item.due_date) && item.due_date < today;

  // One click sets Done or Dismissed; the toast offers Undo, which puts the old status back.
  async function quickStatus(project, item, status, refresh) {
    const before = item.status || 'open';
    try {
      const saved = await K.write(project, 'action_save', {id:item.id, expected_revision:item.revision, status});
      refresh();
      CB.toast(status === 'done' ? 'Marked as done' : status === 'open' ? 'Back on the list' : 'Dismissed', {action:{label:'Undo', run: async () => {
        try {
          await K.write(project, 'action_save', {id:item.id, expected_revision:saved.action.revision, status:before});
          refresh(); CB.toast(status === 'open' ? 'Change undone' : 'Back on the list', {tone:'info'});
        } catch (err) { CB.toast(err.message, true); }
      }}});
    } catch (err) { CB.toast(err.message, true); }
  }
  // Which sites Citebase can publish to right now. Asked only when a to-do has new page copy; the sample has none.
  function publishTargets(project, list) {
    if (CB.demo || !list.some(item => CB.jobs.isOpen(item) && item.page_url && hasCopy(item))) return Promise.resolve({});
    const ask = ui => ui && ui.isConnected ? Promise.resolve().then(() => ui.isConnected(project)).catch(() => null) : Promise.resolve(false);
    return Promise.all([ask(CB.wordpressUI), ask(CB.webflowUI)]).then(([wordpress, webflow]) => ({wordpress, webflow}));
  }

  function facts(pairs) {
    const rows = pairs.filter(([, value]) => value != null && value !== '' && value !== false);
    return rows.length ? h('dl', {class: 'p-facts'}, rows.map(([label, value]) => h('div', {}, h('dt', {text: label}), h('dd', {}, value)))) : null;
  }
  // The lines the service sends as `proof`, for P.step and for facts(): [[label, text or link]].
  const proofRows = proof => (Array.isArray(proof) ? proof : []).filter(line => line && text(line.label) && text(line.text)).map(line => {
    const url = CB.safeUrl(line.url);
    return [line.label, url ? h('a', {class: 'ext', href: url, target: '_blank', rel: 'noopener noreferrer', text: line.text}) : line.text];
  });

  // What a page check saw, in words.
  const SEEN = {verified: 'Seen on the page', mismatch: 'Not on the page yet', unavailable: 'The page could not be read'};
  // opts: {proof, origin: address of the finding it came from, who, unsure, today, picked: the address asks for it, open, toggled(open)}
  function draw(project, item, refresh, opts) {
    const PM = CB.pageModels, open = CB.jobs.isOpen(item), status = item.status || 'open', live = (item.recheck || {}).status === 'verified';
    const title = text(item.title) || 'To-do without a title', checked = item.recheck && item.recheck.status ? item.recheck : null;
    const review = () => K.actionEditor(project, item, refresh);
    const set = to => () => quickStatus(project, item, to, refresh);
    const edit = small('Review or edit', review), done = small('Mark done', set('done')), more = [];
    const main = !open && !live ? small('Reopen', set('open')) : PM.fixAction(item) === 'done' ? done : edit;
    const go = [main, ...[CB.webflowUI, CB.wordpressUI].map(ui => ui && ui.fixButton(project, item, refresh))];
    if (status === 'done' && item.page_url && CB.indexNow && !CB.demo) go.push(CB.indexNow.tellButton(project, [item.page_url], 'p-btn is-quiet is-small'));
    if (main !== edit) more.push(edit);
    if (open && main !== done) more.push(done);
    if (open) more.push(small('Dismiss', set('skipped')));
    if (item.technical_ticket) more.push(small('Copy ticket', e => F.copy(item.technical_ticket, e.currentTarget)));
    if (item.after_title) more.push(small('Copy proposed title', e => F.copy(item.after_title, e.currentTarget)));
    if (hasCopy(item) && status !== 'skipped') more.push(small('Keep current copy', () => K.formDialog('Keep the current page copy?', [
      K.details([['Current title', item.before_title], ['Proposed title', item.after_title], ['Current description', item.before_description], ['Proposed description', item.after_description]])
    ], 'Keep current copy', () => K.write(project, 'action_save', {id:item.id, expected_revision:item.revision, status:'skipped', outcome:'Reviewed and kept the current copy.'}), refresh)));
    if (item.page_url && (hasCopy(item) || item.technical_check)) more.push(small('Recheck page', () => K.formDialog('Recheck page', [
      K.note('Citebase reads this page now and compares it with what you saved.'), K.source(item.page_url),
      K.details([['Expected title', item.after_title], ['Expected description', item.after_description], ['Check', K.words(item.technical_check)], ['Expected value', item.expected_value]])],
      'Check this page', () => K.write(project, 'action_recheck', {id:item.id, expected_revision:item.revision}), refresh, {busy:'Checking…'})));

    const late = isLate(item, opts.today), proof = proofRows(opts.proof);
    // The words saved with a to-do stand in the details once, in full.
    const noted = proof.find(([label]) => /^What (was seen|you noted)$/.test(label)), reasons = proof.filter(line => line !== noted);
    const tag = late ? P.tag('Late', 'bad') : checked && open && SEEN[checked.status] ? P.tag(SEEN[checked.status], 'warn') : needsYes(item) ? P.tag('Needs your yes', 'warn') : live ? P.tag(SEEN.verified, 'good') :
      status === 'open' ? null : P.tag(CB.workUI.actionState(status), {in_progress: 'you', approved: 'good'}[status]);
    const why = text(item.evidence), short = why.length > 140 ? why.slice(0, 139).trim() + '…' : why;
    const line = [text(item.due_date) ? 'Due ' + CB.day(item.due_date) : '', text(item.owner), open && opts.who && opts.who !== 'unsorted' ? PM.whoLabel(opts.who) : ''].filter(Boolean).join(' · ');
    const canPublish = open && opts.who === 'web' && !opts.unsure && hasCopy(item) && item.page_url;
    const old = item.history && item.history.length ? P.fold('Earlier versions', h('ol', {class: 'todo-lines'}, item.history.map(v =>
      h('li', {class: 'p-note', text: 'Version ' + v.revision + ' · ' + v.title + ' · ' + CB.workUI.actionState(v.status)})))) : null;
    const rest = h('div', {class: 'todo-more', hidden: !opts.open},
      facts([...reasons, [noted ? noted[0] : 'What was seen', item.evidence || (noted && noted[1])], ['Page', K.source(item.page_url)], ['Question', item.question],
        ['Source', K.source(item.evidence_url)], ['Reason for the edit', item.rationale], ['Done when', item.acceptance_condition], ['Outcome', item.outcome],
        ['Current title', item.before_title], ['New title', item.after_title], ['Current description', item.before_description], ['New description', item.after_description],
        ['Page check', checked && [SEEN[checked.status] || K.words(checked.status), checked.checked_at && CB.day(checked.checked_at)].filter(Boolean).join(' · ')],
        ['Seen title', checked && checked.observed_title], ['Seen description', checked && checked.observed_description],
        ['Seen value', checked && checked.observed_value], ['About the check', checked && checked.reason]]),
      canPublish ? h('p', {class: 'p-note'}, 'The new wording is ready. ', h('a', {href: CB.nav.href(project, 'connections'), text: 'Connect a site'}), ' to publish it from here.') : null,
      opts.origin ? P.button('Open original finding', opts.origin, {look: 'text', small: true}) : null,
      h('div', {class: 'todo-buttons'}, more), old);
    let shown = !!opts.open;
    const toggle = P.button('Details', () => {
      shown = !shown; rest.hidden = !shown;
      toggle.setAttribute('aria-expanded', String(shown));
      if (opts.toggled) opts.toggled(shown);
    }, {look: 'text', small: true, attrs: {'aria-expanded': String(!!opts.open), 'aria-label': 'Details: ' + title}});
    return h('article', {class: 'todo-item', tabindex: '-1', 'data-record-id': item.id, 'data-selected-record': opts.picked ? '' : null},
      h('div', {class: 'todo-top'},
        h('div', {class: 'todo-words'}, h('h3', {class: 'p-row-title', text: title}), tag && tag.textContent === CB.workUI.actionState(status) ? null : h('span', {class: 'sr-only', text: 'Status: ' + CB.workUI.actionState(status)}),
          short ? h('p', {class: 'p-text', text: short}) : null,
          tag || line ? h('div', {class: 'todo-line'}, tag, line ? h('span', {class: 'p-note', text: line}) : null) : null),
        h('div', {class: 'todo-go'}, go, toggle)), rest);
  }

  CB.todoRow = {draw, quickStatus, publishTargets, proofRows, needsYes, isLate};
})();
