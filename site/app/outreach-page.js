/* Outreach page (wave C4): the pipeline strip, one row per saved site with a single main button, and the
   two-step panel for a draft (Step 1 approve this exact draft, Step 2 send it from your own mail).
   Page structure only: approving, editing and sending use the same saved operations and the same
   review-and-send window as before (work.js and citation-outreach.js). Rules live in page-models.js.
   Uses window.CB and the helpers work.js shares as CB.workUI.kit. */
(function () {
  'use strict';
  const CB = window.CB, h = CB.h, UI = CB.workUI, K = UI.kit, M = CB.pageModels;
  const PAGE = 25;
  const PILL = {unsure:'wait', waiting:'wait', approved:'info', sent:'mute', replied:'ok', won:'ok', stopped:'mute', none:'mute'};

  // What to do once an email has gone out. Follow-up scheduling is not built yet, so the next step is said in words.
  const NEXT_WORDS = {
    sent:'Next step: wait for a reply. If none comes in about a week, ask your AI assistant to write a follow-up.',
    replied:'Next step: read the reply in your own mail. Then press Record the result to say if they agreed, said no, or the link is live.',
    won:'The link is live. Nothing more to do here. Keep the page up to date.'};

  /* ---------- who says yes to an email: you (approval) or your assistant, inside a daily limit (autopilot) ---------- */
  // null while the setting is not known: then the page claims neither.
  const modeOf = limits => (limits && limits.settings && limits.settings.mode) || null;
  const HOW = {
    approval:'You approve the exact text of every email. Then there are two ways it goes out. You press Send here. Or, if you set up the weekly task, your assistant sends the approved emails from your own mail without asking again. So your approval is the last yes.',
    autopilot:'Autopilot is on, so your assistant can approve the text of an email and send it from your own mail without asking you. You can still read, change, approve and send a draft here yourself.',
    unknown:'An email goes out only after its exact text is approved. You approve it, or your assistant does if you turned on autopilot.'};
  const FOLLOW_UP = {approval:'It shows up here as a draft for your yes.', autopilot:'On autopilot, it can approve and send that too.'};
  const EVERY = 'Every email needs your yes.', OFF_BUTTON = 'Turn autopilot off';
  // Today's limit can be lower than the saved one: it grows during the first week of sending.
  function limitWords(limits) {
    const most = limits.settings.dailyCap, today = limits.cap_today;
    if (most == null) return 'inside your daily limit';
    return today != null && today < most ? 'up to ' + today + ' today, rising to ' + most + ' a day' : 'up to ' + most + ' a day';
  }
  function offWords(approved) {
    return 'Autopilot is off. Every new email needs your yes.' + (!approved ? '' : approved === 1
      ? ' 1 approved email can still go out. To stop it, change its draft.' : ' ' + approved + ' approved emails can still go out. To stop one, change its draft.');
  }
  const changedElsewhere = error => /revision has changed/i.test(String((error && (error.raw || error.message)) || ''));

  // One line about the mode, and the way to turn autopilot off. Turning it on stays a talk with the assistant, never a button here.
  // news: what the last press did ('off' or 'conflict'), said once. onNews(kind, limits) reads the page again.
  function modeLine(project, limits, news, approved, onNews) {
    const mode = modeOf(limits);
    if (news && mode === 'approval') {
      const done = h('p', {class:'c4-reason', role:'status', tabindex:'-1', text:offWords(approved)});
      requestAnimationFrame(() => { if (done.isConnected) done.focus({preventScroll:true}); });   // the pressed button is gone
      return done;
    }
    if (mode === 'approval') return h('p', {class:'c4-reason', text:EVERY});
    if (mode !== 'autopilot') return null;
    const problem = h('p', {class:'form-err', role:'alert', hidden:!news,
      text:news ? 'Your sending settings changed somewhere else, so autopilot is still on. Press ' + OFF_BUTTON + ' again.' : ''});
    const off = h('button', {type:'button', class:'btn small ghost', text:OFF_BUTTON, onclick:async () => {
      off.disabled = true; problem.hidden = true;
      try {
        const saved = await K.write(project, 'outreach_settings', {mode:'approval', expected_revision:limits.settings.revision || 0});
        CB.toast('Autopilot is off');
        onNews('off', saved);
      } catch (error) {
        if (changedElsewhere(error)) { onNews('conflict', null); return; }
        // The change may or may not have arrived. Pressing again is safe: the service answers the same change once.
        problem.textContent = 'Autopilot may still be on. Check your connection, then press ' + OFF_BUTTON + ' again.';
        problem.hidden = false; off.disabled = false;
      }
    }});
    return h('div', {class:'c4-mode'}, h('div', {class:'read-failed', role:'note'},
      K.note('Autopilot is on. Your assistant can approve and send emails without asking you, ' + limitWords(limits) + '.'), off), problem);
  }
  const siteOf = p => (p.sourceUrl && CB.host(p.sourceUrl)) || p.email || 'this site';
  const icon = name => (CB.icon ? CB.icon(name, 'ic') : null);
  const avatar = name => (CB.journey && CB.journey.badge ? CB.journey.badge(name, 'xs') : null);
  const pill = (stage, extra) => h('span', {class:'c4-pill ' + (PILL[stage] || 'mute'), text:extra || M.stageLabel(stage)});

  // A Home queue link (…/outreach?open=<id>) opens that site's own panel. Nothing is approved or sent by the link itself.
  function openRequest(project) {
    if (!CB.nav || typeof location === 'undefined') return null;
    const [path, query] = location.hash.split('?');
    return path === CB.nav.href(project, 'outreach') ? new URLSearchParams(query || '').get('open') : null;
  }

  // A link such as …/outreach?add=example.com opens "Add a site to contact" with that site already filled in.
  function addRequest(project) {
    if (!CB.nav || typeof location === 'undefined') return null;
    const [path, query] = location.hash.split('?');
    return path === CB.nav.href(project, 'outreach') ? new URLSearchParams(query || '').get('add') : null;
  }
  function clearQuery(project, name) {
    if (!CB.nav || typeof location === 'undefined' || typeof history === 'undefined') return;
    const [path, query] = location.hash.split('?'), params = new URLSearchParams(query || '');
    if (path !== CB.nav.href(project, 'outreach') || !params.has(name)) return;
    params.delete(name);
    history.replaceState(null, '', location.pathname + location.search + path + (params.toString() ? '?' + params : ''));
  }
  // Closing a panel that a link opened removes ?open=… from the address, so a reload does not open it again.
  function clearOpenRequest(project) {
    if (!CB.nav || typeof location === 'undefined' || typeof history === 'undefined') return;
    const [path, query] = location.hash.split('?'), params = new URLSearchParams(query || '');
    if (path !== CB.nav.href(project, 'outreach') || !params.has('open')) return;
    params.delete('open');
    history.replaceState(null, '', location.pathname + location.search + path + (params.toString() ? '?' + params : ''));
  }

  /* ---------- mail connection: asked only when a panel needs it; the sample has none ---------- */
  function mailState(project) {
    if (CB.demo) return Promise.resolve({gmail:false, outlook:false});
    let failed = false;
    const read = fn => (fn ? Promise.resolve().then(fn).then(st => (st && st.configured !== false && !st.error ? !!st.connected : null), () => { failed = true; return null; }) : Promise.resolve(null));
    const gmail = CB.googleUI && CB.googleUI.gmail, outlook = CB.outlookUI;
    return Promise.all([read(gmail && (() => gmail.status(project))), read(outlook && (() => outlook.state(project)))])
      .then(([g, o]) => ({gmail:g, outlook:o, failed}));
  }

  /* ---------- the two-step panel ---------- */
  function openPanel(project, p, refresh, options) {
    const site = siteOf(p);
    const panel = CB.sidePanel.open({title:'Email to ' + site, sub:p.readerFit ? K.shortText(p.readerFit, 140) : '', lead:avatar(site), cls:'c4-draft-panel', onClose:() => clearOpenRequest(project)});
    const status = h('p', {class:'form-err c4-panel-err', role:'alert'});
    let mail = null, current = p;
    function step(n, title, done, ...content) {
      return h('section', {class:'c4-step' + (done ? ' is-done' : ''), 'aria-label':'Step ' + n + ': ' + title},
        h('p', {class:'c4-step-n', text:'Step ' + n + (done ? ' · done' : '')}), h('p', {class:'c4-step-t', text:title}), ...content);
    }
    function sendPart(send) {
      const why = send.reason ? h('p', {class:'c4-reason', id:'c4-send-why', text:send.reason}) : null;
      if (send.state === 'ready') {
        return [h('button', {type:'button', class:'btn', onclick:() => { panel.close(); CB.citationOutreach.review(project, current, refresh); }},
          CB.logo ? CB.logo(send.from === 'Outlook' ? 'outlook' : 'gmail', 16, 'g-logo sm') : null, h('span', {text:send.label})), why];
      }
      if (send.state === 'confirm') {
        return [why, h('button', {type:'button', class:'btn', text:send.label, onclick:e => press(e.currentTarget, async () => {
          const result = await K.write(project, 'contact_confirm', {prospectId:current.id, email:current.email, confirm:true});
          current = {...current, ...(result && result.prospect), citationVerified:true};
          askMail();
        })})];
      }
      if (send.state === 'unsure') {
        return [why, h('button', {type:'button', class:'btn', text:send.label, onclick:() => { panel.close(); CB.citationOutreach.review(project, current, refresh); }})];
      }
      const blocked = h('button', {type:'button', class:'btn', disabled:true, 'aria-describedby':why ? 'c4-send-why' : null},
        CB.logo ? CB.logo('gmail', 16, 'g-logo sm') : null, h('span', {text:send.label}));
      if (send.state === 'unread') return [blocked, why, h('button', {type:'button', class:'btn ghost small', text:'Try again', onclick:askMail})];
      return [blocked, why, send.state === 'connect'
        ? h('a', {class:'btn ghost small c4-connect-mail', href:CB.nav.href(project, 'connections'), text:'Connect Gmail or Outlook'}) : null];
    }
    // One press, one saved step. What the service says no to is shown word for word.
    async function press(btn, run) {
      btn.disabled = true; status.textContent = '';
      try { await run(); if (refresh) refresh(); }
      catch (err) { status.textContent = err.message || 'This was not saved. Try again.'; btn.disabled = false; }
    }
    // A reply that may ask to stop. Nothing goes to this person until it is answered.
    function stopQuestion() {
      const answer = (label, stop, ghost) => h('button', {type:'button', class:'btn' + (ghost ? ' ghost' : ''), text:label, onclick:e => press(e.currentTarget, async () => {
        const result = await K.write(project, 'reply_decide', {prospectId:current.id, stop, ...(current.hold && current.hold.reply ? {reply:current.hold.reply} : {})});
        current = (result && result.prospect) || current;
        draw();
      })});
      return h('section', {class:'c4-step', 'aria-label':'Did they ask you to stop?'}, h('p', {class:'c4-step-t', text:'Did they ask you to stop?'}),
        h('p', {class:'c4-reason', text:'Their reply' + (current.hold.date ? ' of ' + CB.day(current.hold.date) : '') + ' may say so. Read it in your own mail. Until you answer here, nothing more goes to ' + current.email + '.'}),
        h('div', {class:'work-buttons'}, answer('Yes, never write again', true), answer('No, I can write again', false, true)));
    }
    function draw() {
      const draft = current.draft, stage = M.stageOf(current);
      if (!draft) { panel.setBody(K.note('No draft is saved for this site yet.')); return; }
      const closed = stage === 'unsure' || stage === 'sent' || stage === 'replied' || stage === 'won' || stage === 'stopped';
      const email = h('section', {class:'c4-email', 'aria-label':'Email draft'},
        h('dl', {class:'c4-email-meta'}, h('dt', {text:'To'}), h('dd', {text:draft.to || current.email}), h('dt', {text:'Subject'}), h('dd', {text:draft.subject})),
        h('p', {class:'c4-email-body work-preview', text:draft.body}),
        closed ? null : h('div', {class:'c4-email-foot'}, h('button', {type:'button', class:'btn tiny', text:'Edit draft',
          onclick:() => { panel.close(); K.draftEditor(project, current, refresh); }}),
          h('span', {class:'c4-small', text:'A change to the draft means you approve again.'})));
      const approved = !!draft.approved;
      const one = closed ? null : step(1, 'Approve this exact draft', approved, approved
        ? h('p', {class:'c4-done'}, icon('check'), h('span', {text:'Approved for this version'}))
        : h('button', {type:'button', class:'btn', text:'Approve this exact draft', onclick:async e => {
          const btn = e.currentTarget;
          btn.disabled = true; status.textContent = '';
          try {
            const result = await K.approveDraft(project, current);
            current = {...current, draft:(result && result.draft) || {...draft, approved:true}};
            if (refresh) refresh();
            draw();
          } catch (err) { status.textContent = err.message || 'Could not approve. Try again.'; btn.disabled = false; }
        }}),
        approved ? null : h('p', {class:'c4-small', text:M.lastYes}));
      const send = M.sendStep(current, mail || {});
      const waitingMail = !mail && approved && current.citationVerified && !closed;
      let two;
      if (stage === 'stopped') two = h('p', {class:'c4-reason', text:send.reason});
      else if (send.state === 'done') {
        two = h('section', {class:'c4-step is-done', 'aria-label':'Sent'}, h('p', {class:'c4-step-n', text:M.stageLabel(stage)}),
          h('p', {class:'c4-step-t', text:current.lastContact ? 'Last contact ' + CB.day(current.lastContact) : 'This email has gone out.'}),
          CB.replies && CB.replies.label(current) ? h('p', {class:'c4-small', text:CB.replies.label(current)}) : null,
          current.proofUrl ? h('p', {class:'c4-small'}, 'They named you: ', K.source(current.proofUrl)) : null,
          stage === 'sent' && current.nextFollowUp ? h('p', {class:'c4-small', text:'Follow up on ' + CB.day(current.nextFollowUp) + ' if nobody answers.'}) : null,
          h('p', {class:'c4-small c4-next', text:[NEXT_WORDS[stage] || NEXT_WORDS.sent, stage === 'sent' ? FOLLOW_UP[options && options.mode] : null].filter(Boolean).join(' ')}),
          stage === 'sent' && current.undoSent ? h('button', {type:'button', class:'btn small ghost', text:'It was not sent. Undo', onclick:e => press(e.currentTarget, async () => {
            const result = await K.write(project, 'outreach_undo', {prospectId:current.id, ...(current.closedDraftVersion ? {version:current.closedDraftVersion} : {})});
            current = (result && result.prospect) || current;
            if (current.draft && current.citationVerified) askMail(); else draw();
          })}) : null,
          options ? h('button', {type:'button', class:'btn small ghost', text:'Record the result',
            onclick:() => { panel.close(); K.prospectEditor(project, current, options, refresh); }}) : null);
      } else {
        two = step(2, 'Send it from your own email', false, ...(waitingMail
          ? [h('p', {class:'c4-small', role:'status', text:'Checking your mail connection…'})] : sendPart(send)));
      }
      const ask = current.hold && stage !== 'stopped' ? stopQuestion() : null;
      panel.setBody(...(ask ? [h('div', {class:'c4-steps'}, ask)] : []), email, h('div', {class:'c4-steps'}, one, two), status);
    }
    function askMail() {
      mail = null; draw();
      mailState(project).then(state => { mail = state; if (panel.el.isConnected) draw(); });
    }
    if (p.draft && p.citationVerified) askMail(); else { draw(); mail = {}; }
    return panel;
  }

  /* ---------- one row per saved site ---------- */
  function siteRow(project, p, options, refresh, lead) {
    const stage = M.stageOf(p), draft = p.draft, main = M.mainAction(p), site = siteOf(p);
    const run = main.key === 'review' ? () => CB.citationOutreach.review(project, p, refresh) : main.key === 'panel' ? () => openPanel(project, p, refresh, options)
      : main.key === 'write' ? () => K.draftEditor(project, p, refresh) : () => K.prospectEditor(project, p, options, refresh);
    const more = K.actions(K.button('Update site to contact', () => K.prospectEditor(project, p, options, refresh)));
    if (stage !== 'stopped' && stage !== 'unsure' && stage !== 'sent' && stage !== 'replied' && stage !== 'won' && main.key !== 'write') more.appendChild(K.button(draft ? 'Edit draft' : 'Write draft', () => K.draftEditor(project, p, refresh)));
    const consumed = draft && p.closedDraftVersion === draft.version;
    const docs = CB.googleDocs && options.docs && draft && stage !== 'stopped' && !consumed ? CB.googleDocs.buttons(project, 'outreach', p.id, options.docs[p.id], refresh) : null;
    const reply = CB.replies ? CB.replies.label(p) : null;
    const el = h('article', {class:'work-row c4-site', 'data-prospect-id':p.id, 'data-stage':stage},
      h('div', {class:'c4-site-top'}, avatar(site),
        h('div', {class:'c4-site-main'}, h('h4', {text:site}),
          h('p', {class:'sr-only', text:[p.email !== site ? p.email : null, draft ? draft.subject : null, reply].filter(Boolean).join(' · ')})),
        p.hold && stage !== 'stopped' ? pill('waiting', 'May ask you to stop') : pill(stage),
        h('button', {type:'button', class:'btn small' + (lead ? '' : ' ghost'), 'data-open-draft':main.key === 'panel' ? p.id : null, text:main.label,
          'aria-label':main.label + ' ' + site, onclick:run})),
      K.group('More options', K.details([['Email', p.email !== site ? p.email : null], ['Subject', draft ? draft.subject : null], ['Recipient type', K.typeLabel(p.recipientType)], ['What happened', K.outcomeLabel(p.outcome)],
        ['Source', K.source(p.sourceUrl)], ['Reader fit', p.readerFit], ['Asset', p.asset], ['Contact source', p.contactProvenance],
        ['Last contact', p.lastContact ? CB.day(p.lastContact) : null], ['Reply', reply], ['Verified placement', K.source(p.proofUrl)],
        ['Draft', draft ? (consumed ? 'Contact recorded' : draft.approved ? 'Approved for this version' : 'Awaiting approval') : null]]), more, docs));
    return el;
  }

  // Replies and waiting are already two steps in the strip above, so this is one short line; the longer sentence is a hover tip.
  function repliesLine(prospects) {
    const node = CB.replies.summary(prospects), c = CB.replies.counts(prospects);
    const long = node.querySelector('.muted');
    if (long) { node.title = long.textContent; long.classList.add('sr-only'); }
    const line = node.querySelector('p span');
    if (line) line.textContent = c.replies + (c.replies === 1 ? ' reply' : ' replies') + ' · ' + c.waiting + ' waiting' + (c.paidOffers ? ' · ' + c.paidOffers + ' for money' : '');
    node.classList.add('sr-only');
    return node;
  }
  // A secondary card becomes one line that opens on a tap. Its title stays for screen readers.
  function foldCard(card, label) {
    if (!card || typeof card.querySelector !== 'function') return card;
    const head = card.querySelector('h3');
    if (head) head.classList.add('sr-only');
    return h('details', {class:'c4-fold-card'}, h('summary', {text:label}), card);
  }
  // The first long note in a card moves behind a tap.
  function tuckNote(card, label) {
    if (!card || typeof card.querySelector !== 'function') return card;
    const note = card.querySelector(':scope > .muted');
    if (note) note.replaceWith(h('details', {class:'c4-fold'}, h('summary', {text:label}), note.cloneNode(true)));
    return card;
  }

  /* ---------- the page ---------- */
  UI.outreach = function (body, d, project) {
    const strip = h('div', {class:'c4-pipe-host'}), box = K.card('Sites to contact'), extras = h('div', {class:'c4-pair c4-out-extras'});
    let wanted = openRequest(project), adding = addRequest(project), filter = null, news = null, most = PAGE;
    body.append(strip, box, extras, ...(CB.linkedinPeople ? [tuckNote(CB.linkedinPeople.card(project), 'How it works')] : []),
      ...(CB.outlookUI ? [CB.outlookUI.repliesCard(project, () => reload && reload())] : []),
      h('div', {class:'c4-fold-row'}, foldCard(K.digestBox(project), 'Weekly client summary'), foldCard(UI.weeklyTask(project), 'Weekly task for your assistant')));
    // The queue and the Google Docs links are extra: if one cannot load, the list of sites still works and says what is missing.
    const extra = (operation, what, missed) => K.get(project, operation).catch(() => { missed.push(what); return null; });
    const load = async () => {
      const missed = [];
      const [data, queue, docs] = await Promise.all([
        K.get(project, 'prospects_list').catch(() => { throw new Error('Couldn’t load your sites to contact.'); }),
        extra('outreach_queue', 'follow-ups', missed),
        CB.googleDocs && !CB.demo ? extra('content_drafts_list', 'Google Docs links', missed) : null]);
      return [data, queue, docs, missed];
    };
    const reload = K.reader(box, load, (el, [data, queue, docs, missed], refresh) => {
      const pressed = news, limits = (queue && queue.limits) || (pressed && pressed.limits), mode = modeOf(limits);
      news = null;
      data = {...data, ...(docs ? {docs:docs.outreach_docs || {}} : {}), mode};
      if (missed.length) el.appendChild(h('div', {class:'read-failed', role:'alert'}, K.note('Couldn’t load your ' + missed.join(' or ') + '.'), K.button('Try again', refresh)));
      if (data.left_out) el.appendChild(K.note((data.left_out === 1 ? 'One contact' : data.left_out + ' contacts') + ' could not be read. The others are below. Nothing was deleted.'));
      const prospects = M.inOrder(data.prospects), pipe = M.pipeline(prospects), rows = h('div', {class:'c4-sites-list'});
      const head = box.children[0];
      function drawStrip() {
        // With no sites yet the strip is a plain path of steps; a row of zeros says nothing.
        strip.replaceChildren(h('div', {class:'c4-pipe' + (prospects.length ? '' : ' is-empty'), role:'group', 'aria-label':'Steps. Choose one to filter the list.'}, pipe.stages.map((s, i) =>
          h('button', {type:'button', class:'c4-pipe-s', 'data-stage':s.key, 'aria-pressed':String(filter === s.key),
            'aria-label':s.label + ': ' + s.count + (filter === s.key ? '. Showing only these. Choose again to show all.' : '. Show only these.'),
            onclick:() => { filter = filter === s.key ? null : s.key; most = PAGE; drawStrip(); drawRows(); }},
            h('i', {class:'c4-pipe-dot' + (s.count ? ' on' : ''), 'aria-hidden':'true'}), h('span', {class:'c4-pipe-l', text:s.label}), h('span', {class:'c4-pipe-n', text:String(s.count)}),
            i < pipe.stages.length - 1 ? h('span', {class:'c4-pipe-arrow', 'aria-hidden':'true'}, icon('chev')) : null))));
      }
      const byId = new Map();
      function drawRows() {
        const all = prospects.filter(p => !filter || M.stageOf(p) === filter);
        // A link that asks for one site shows the list as far as that site.
        most = Math.max(most, all.findIndex(p => p.id === wanted) + 1);
        const shown = all.slice(0, most), left = all.length - shown.length;
        const first = shown.find(p => p.hold && M.stageOf(p) !== 'stopped') || shown.find(p => M.stageOf(p) === 'unsure') || shown.find(p => M.stageOf(p) === 'waiting') || shown.find(p => M.stageOf(p) === 'approved') || null;
        byId.clear();
        const label = filter ? pipe.stages.find(s => s.key === filter).label : '';
        if (head) head.textContent = filter ? 'Sites: ' + label.charAt(0).toLowerCase() + label.slice(1) : 'Sites to contact';
        rows.replaceChildren(...(shown.length ? shown.map(p => { const r = siteRow(project, p, data, refresh, p === first); byId.set(p.id, r); return r; })
          : [K.note(prospects.length ? 'No sites at this step yet.' : 'No sites yet. Add one to draft your first pitch.')]),
          ...(left ? [K.button('Show ' + Math.min(left, PAGE) + ' more of ' + left, () => {
            const next = all[shown.length];
            most += PAGE; drawRows();
            const row = byId.get(next.id); if (row) { row.setAttribute('tabindex', '-1'); row.focus({preventScroll:true}); }
          })] : []),
          ...(filter ? [K.button('Show all steps', () => { filter = null; drawStrip(); drawRows(); })] : []));
      }
      drawStrip();
      const how = h('details', {class:'c4-info'}, h('summary', {'aria-label':'How sending works', title:'How sending works', text:'?'}),
        h('p', {class:'muted', text:HOW[mode] || HOW.unknown}));
      if (CB.replies) el.appendChild(repliesLine(prospects));
      el.appendChild(h('div', {class:'c4-out-tools'}, h('button', {type:'button', class:'btn small' + (prospects.length ? ' ghost' : ''), text:'Add a site to contact',
        onclick:() => K.prospectEditor(project, {}, data, refresh)}), how));
      const line = modeLine(project, limits, pressed && pressed.kind, prospects.filter(p => M.stageOf(p) === 'approved').length,
        (kind, saved) => { news = {kind, limits:saved}; refresh(); });
      if (line) el.appendChild(line);
      const today = prospects.length ? M.sentToday(limits) : '';
      if (today) el.appendChild(h('p', {class:'c4-reason', text:today}));
      el.appendChild(rows);
      drawRows();
      // Follow-ups and do-not-contact show only when the saved data has them.
      const due = M.followUps(queue, prospects), stopped = M.doNotContact(prospects);
      extras.replaceChildren(...[
        due.length ? K.card('Follow-ups due', h('ul', {class:'c4-mini'}, due.map(f => h('li', {},
          h('div', {class:'c4-mini-text'}, h('b', {text:f.site}), h('small', {title:[f.email, f.due ? 'Follow-up due ' + CB.day(f.due) : 'Follow-up due',
            f.sent ? f.sent + (f.sent === 1 ? ' follow-up' : ' follow-ups') + ' sent so far' : null].filter(Boolean).join(' · '),
            text:f.due ? 'Due ' + CB.day(f.due) : 'Due'})),
          h('button', {type:'button', class:'btn ghost small', text:'Open', 'aria-label':'Open ' + f.site,
            onclick:() => { const p = prospects.find(x => x.id === f.id); if (p) openPanel(project, p, refresh, data); }})))),
          h('details', {class:'c4-fold'}, h('summary', {text:'What next?'}), K.note(['Ask your AI assistant to write the follow-up.', FOLLOW_UP[mode]].filter(Boolean).join(' ')))) : null,
        stopped.length ? K.card('Do not contact', K.note('Citebase never drafts or sends to these.'), h('ul', {class:'c4-mini'}, stopped.map(s => h('li', {},
          h('div', {class:'c4-mini-text'}, h('b', {text:s.email || s.site}), h('small', {text:[s.site && s.email ? s.site : null, s.why].filter(Boolean).join(' · ')})))))) : null
      ].filter(Boolean));
      extras.hidden = !due.length && !stopped.length;
      if (adding) {
        const host = adding.replace(/^https?:\/\//, '').replace(/[^a-z0-9.-].*$/i, '');
        adding = null; clearQuery(project, 'add');
        if (host) K.prospectEditor(project, {sourceUrl:'https://' + host + '/'}, data, refresh);
      }
      if (wanted && !prospects.some(p => p.id === wanted)) {
        wanted = null;
        clearOpenRequest(project);
        CB.toast('That draft was not found. It may have been removed.', {tone:'info'});
      }
      if (wanted && prospects.some(p => p.id === wanted)) {
        const p = prospects.find(x => x.id === wanted), rowEl = byId.get(wanted);
        wanted = null;   // once per visit: a refresh after approving must not reopen the panel
        if (p.draft && M.stageOf(p) !== 'stopped') openPanel(project, p, refresh, data);
        else if (rowEl) { rowEl.setAttribute('tabindex', '-1'); rowEl.scrollIntoView({block:'center'}); rowEl.focus({preventScroll:true}); }
      }
    });
  };
  CB.outreachPage = {openPanel: openPanel, siteRow: siteRow, mailState: mailState};
})();
