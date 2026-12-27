/* A cited article, one credited recipient and one reviewed email per handoff. */
(function () {
  'use strict';
  const CB = window.CB, h = CB.h;
  CB.citationOutreach = {open, review:(project,p,changed) => open(project,{url:p.sourceUrl,term:p.readerFit},p,changed)};
  // `changed` runs after an email is recorded as sent, so the page behind this window shows it under Sent.
  function open(project, citation, saved, changed) {
    const {url, term} = citation;
    const account = CB.sessionId();
    const dialog = h('dialog', {class:'dlg card send-dlg'}), main = h('div'), status = h('p', {role:'status'});
    const active = () => account === CB.sessionId() && dialog.isConnected && dialog.open;
    async function guarded(fn) {
      if (!active()) throw Error('Session closed.');
      const result = await fn();
      if (!active()) throw Error('Session closed.');
      return result;
    }
    const call = (operation, data) => guarded(() => CB.work(project, operation, data));
    function action(label, fn, quiet) {
      const b = h('button', {type:'button', class:'btn small' + (quiet ? ' ghost' : ''), text:label, onclick:async () => {
        if (!active()) return;
        b.disabled = true;
        try { status.textContent = ''; await fn(); }
        catch (err) { status.textContent = err.message || 'The request failed.'; }
        finally { b.disabled = false; }
      }});
      return b;
    }
    const field = (label, node) => h('label', {class:'field'}, h('span',{text:label}), node);
    const source = link => h('a', {href:CB.safeUrl(link), rel:'noopener noreferrer',target:'_blank',text:link});
    dialog.append(h('h3',{text:saved ? 'Review and send' : 'Contact the cited publisher'}), h('p',{text:term}), source(url), main, status,
      action('Close', () => dialog.close(), true));
    document.body.append(dialog);
    dialog.addEventListener('close', () => dialog.remove(), {once:true});
    dialog.showModal();
    async function reviewApproved(p, draft) {
      const selector = {prospectId:p.id,version:draft.version};
      const preview = h('section',{},h('p',{text:'To ' + draft.to}),h('strong',{text:draft.subject}),
        h('p',{class:'work-preview',text:draft.body}));
      const controls = h('div',{class:'send-act',role:'status'});
      main.replaceChildren(preview,controls);
      function accepted(result, provider) {
        const lines = [h('p',{text:(provider || 'Your email account') + ' accepted this message.' +
          (result.receiptSaved === false ? ' Message ID ' + result.messageId + '. Save this ID because the project receipt could not be stored.' : '')})];
        if (result.recorded === false) lines.push(h('p',{text:'The email went out, but it is not marked Sent here yet.'}),
          action('Mark it as sent',async () => {
            const state = await call('outreach_status',selector);
            await record({claimId:state.claimId,messageId:result.messageId});
          }));
        else lines.push(h('p',{text:'It is marked Sent.'}));
        controls.replaceChildren(...lines);
        if (result.recorded !== false && changed) changed();
      }
      // Marks this version Sent and sets the follow-up date. It never sends anything.
      async function record({version = draft.version, ...proof}) {
        const done = await call('outreach_finish',{...selector,version,...proof});
        controls.replaceChildren(h('p',{text:'Marked as sent.' + (done.nextFollowUp ? ' Follow up on ' + (CB.day ? CB.day(done.nextFollowUp) : done.nextFollowUp) + ' if nobody answers.' : '')}),
          ...(proof.sentByMe ? [takeBack(version)] : []));
        if (changed) changed();
      }
      // "Yes, it was sent" was a mistake: the email can be sent again.
      function takeBack(version) {
        return action('It was not sent. Undo',async () => {
          await call('outreach_undo',{...selector,version});
          if (changed) changed();
          await start();
        },true);
      }
      // Nobody knows if this version went out, or an earlier text of it. Only the person's own Sent folder, or a look in Outlook, can tell.
      function question(state) {
        const version = state.version || draft.version, earlier = version !== draft.version;
        const release = async () => {
          await call('outreach_release',{...selector,version,claimId:state.claimId,notSent:true});
          if (changed) changed();
          await start();
        };
        controls.replaceChildren(h('p',{text:'We don’t know if ' + (earlier ? 'your earlier email to this person' : 'this email') + ' went out. Look in the Sent folder of your mail. Is it there?'}),
          ...(outlookState?.connected ? [action('Look in Outlook',async () => {
            const found = await guarded(() => outlook.look(project,selector));
            if (found.status === 'outcome_unknown') { status.textContent = found.error; return; }
            if (changed) changed();
            await start(found.status === 'refused' ? found.error : '');
          })] : []),
          action('Yes, it was sent',() => record({version,claimId:state.claimId,sentByMe:true})),
          action('No, it did not go out',release,true),
          h('p',{text:'Until you answer, Citebase does not send this email again.'}));
      }
      // Where this version stands now. Gives true when there is nothing left to send.
      async function reconcile() {
        const state = await call('outreach_status',selector), version = state.version || draft.version;
        if (state.status === 'provider_accepted') {
          // Sent earlier, but the record was cut short: finish it now.
          if (state.recorded === false) await record({version,claimId:state.claimId,messageId:state.messageId});
          else accepted(state);
          return true;
        }
        if (state.status === 'sent_by_person') {
          if (state.recorded === false) await record({version,claimId:state.claimId,sentByMe:true});
          else controls.replaceChildren(h('p',{text:'You marked this email as sent.'}),takeBack(version));
          return true;
        }
        // The mail service said no, and only the opening of the draft was cut short.
        if (state.status === 'refused') {
          await call('outreach_release',{...selector,version,claimId:state.claimId});
          if (changed) changed();
          return false;
        }
        if (state.status === 'claimed') { question(state); return true; }
        return false;
      }
      const gmail = CB.googleUI?.gmail, outlook = CB.outlookUI;
      let state, outlookState;
      // The window may be closed before the answer arrives. The page behind it is still brought up to date.
      async function sent(answer) {
        const result = await answer;
        if (!active() && account === CB.sessionId() && result.status === 'provider_accepted' && result.recorded !== false && changed) changed();
        return result;
      }
      async function attempt(send, provider = 'Gmail') {
        controls.replaceChildren(h('p',{text:'Sending with ' + provider + '…'}));
        try { await send(); }
        catch (err) {
          if (!active()) return;
          // Refused before the email was handed over: there is nothing to look for, only a sign-in to renew.
          if (err.expired) {
            return controls.replaceChildren(h('p',{text:'Nothing was sent. Your ' + provider + ' sign-in ended.'}),
              action('Sign in to ' + provider + ' again',() => provider === 'Outlook' ? outlook.connect(project,active,'outreach') : gmail.connect(project,active)));
          }
          // A clear no, with its own reason: the reason is what counts, and the draft is open again.
          const said = (err.answered || err.raw) && err.outcome !== 'outcome_unknown' ? err.message : '';
          controls.replaceChildren(h('p',{text:said || 'We don’t know if this email went out.'}),action(said ? 'Go back to the email' : 'Look again',() => start()));
          if (err.outcome === 'outcome_unknown' && changed) changed();
          // An answer that got lost is looked up at once, so the person sees the question and not a riddle.
          if (!said) await reconcile().then(known => { if (!known) return start('Nothing was sent. Citebase did not answer. Try again.'); }).catch(() => {});
        }
      }
      // The email with its Send button. said: a sentence that has to stay readable, such as why it was refused.
      async function start(said) {
        controls.replaceChildren(h('p',{text:'Checking your mail connection…'}));
        // null: there is such a mailbox, and its state could not be read.
        [state, outlookState] = await Promise.all([
          gmail && guarded(() => gmail.status(project)).catch(() => null), outlook && guarded(() => outlook.state(project)).catch(() => null)]);
        if (!active()) return;
        if (await reconcile()) return;
        const prepared = await call('outreach_prepare',selector);
        controls.replaceChildren(...(said ? [h('p',{text:said})] : []));
        const {limits, emailedElsewhere:before, hold} = prepared, today = limits && CB.pageModels?.sentToday ? CB.pageModels.sentToday(limits) : '';
        if (hold) { controls.append(h('p',{text:hold})); return; }
        if (before) controls.append(h('p',{text:'You already emailed this person from your project ' + before.name + ' on ' + (CB.day ? CB.day(before.date) : before.date) + '. Send this one as well only if you mean to.'}));
        const exact = {...selector,to:prepared.to,subject:prepared.subject,body:prepared.body,confirm:true,...(before ? {anyway:true} : {})};
        const verb = before ? 'Send anyway' : 'Send';
        if (state === null) status.textContent = 'Citebase couldn’t check your Gmail connection just now.';
        if (state?.connected) {
          controls.append(action(verb + (before ? '' : ' this email') + ' to ' + prepared.to,() => attempt(async () => {
            const result = await guarded(() => sent(gmail.send(project,exact)));
            if (result.status !== 'provider_accepted' || !result.messageId) throw Error('Gmail acceptance could not be verified.');
            accepted(result,'Gmail');
          })));
        } else if (state?.configured) {
          controls.append(action('Connect Gmail for this project',() => gmail.connect(project,active)));
        }
        if (outlookState?.connected) {
          controls.append(action(verb + ' from Outlook to ' + prepared.to,() => attempt(async () => {
            const result = await guarded(() => sent(outlook.send(project,exact)));
            if (result.status !== 'provider_accepted' || !result.messageId) throw Error('Outlook acceptance could not be verified.');
            accepted(result,'Outlook');
          },'Outlook'),!!state?.connected));
        } else if (outlookState?.configured) {
          controls.append(action('Connect Outlook for this project',() => outlook.connect(project,active,'outreach'),!!state?.connected));
        }
        const boxes = [state?.connected ? 'Gmail sends from the Google account you chose when you connected it.' : '',
          outlookState?.connected ? 'Outlook sends from ' + (outlookState.account || 'the account you connected') + '.' : ''].filter(Boolean);
        controls.append(action('Open it in Gmail to send there',() => attempt(async () => {
          const message = await call('outreach_claim',exact);
          const params = new URLSearchParams({view:'cm',fs:'1',to:message.to,su:message.subject,body:message.body});
          location.assign('https://mail.google.com/mail/?' + params);
        }), !!(state?.connected || outlookState?.connected)),
          h('p',{text:[...boxes,today].filter(Boolean).join(' ')}),
          h('p',{text:'If you open it in Gmail, come back here afterwards and say if you sent it.'}));
      }
      await start();
    }
    async function approve(p, draft) {
      if (draft.approved) return reviewApproved(p,draft);
      main.replaceChildren(h('p',{text:'To ' + draft.to}), h('strong',{text:draft.subject}),
        h('p',{class:'work-preview',text:draft.body}), h('p',{text:CB.pageModels.lastYes}), action('Approve this exact draft', async () => {
          const result = await call('draft_approve',{prospectId:p.id,version:draft.version,expected_revision:draft.revision});
          await reviewApproved(p,result.draft);
        }));
    }
    function compose(p, c) {
      const subject = h('input'), body = h('textarea');
      subject.value = p.draft?.subject || 'A source for your readers';
      body.value = p.draft?.body || 'Hello ' + (c.kind === 'author' ? c.name : 'editorial team') +
        ',\n\nI read your article at ' + url + '. Readers asking “' + term + '” may find this useful: ' + p.asset +
        ".\n\nWould it be useful to review for the article? If this isn't relevant, just tell me and I won't write again.\n\n[Your name]\n[Your organization]";
      main.replaceChildren(h('p',{text:'To ' + p.email}),field('Subject',subject),field('Email, including your name and organization',body),
        action('Save and review draft',async () => {
          const {draft, checks} = await call('draft_save',{prospectId:p.id,expected_revision:p.draft?.revision || 0,
            subject:subject.value,body:body.value});
          p = {...p,draft};
          // What is missing is said here, where it can be typed, not at the approval.
          if (checks && !checks.ready) throw Error('Saved. Before you can approve it: ' + checks.problems.join(' '));
          await approve(p,draft);
        }));
    }
    if (saved?.draft) {
      reviewApproved(saved,saved.draft).catch(err => {status.textContent = err.message;});
      return;
    }
    status.textContent = 'Checking the article and credited authors…';
    call('citation_contact',{url,term}).then(found => {
      if (!active()) return;
      status.textContent = found.contacts.length ? '' : 'No attributable public contact address was found.';
      if (found.authors.length) main.append(h('p',{text:'By ' + found.authors.join(', ')}));
      found.contacts.forEach(c => {
        const asset = h('input');
        main.append(h('section',{},h('strong',{text:c.name + ' · ' + c.email}),source(c.sourceUrl),
          field('What evidence can you offer these readers?',asset), action('Save site and draft',async () => {
            const {prospect} = await call('citation_prospect_save',{url,term,email:c.email,asset:asset.value});
            compose(prospect,c);
          })));
      });
    }).catch(err => {status.textContent = err.message;});
  }
})();
