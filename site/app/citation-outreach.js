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
        const lines = [h('p',{text:(provider || 'Your email account') + ' accepted this message. Message ID ' + result.messageId +
          (result.receiptSaved === false ? '. Save this ID because the project receipt could not be stored.' : '.')})];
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
      async function record(proof) {
        const done = await call('outreach_finish',{...selector,...proof});
        controls.replaceChildren(h('p',{text:'Marked as sent.' + (done.nextFollowUp ? ' Follow up on ' + (CB.day ? CB.day(done.nextFollowUp) : done.nextFollowUp) + ' if nobody answers.' : '')}));
        if (changed) changed();
      }
      async function reconcile() {
        const state = await call('outreach_status',selector);
        if (state.status === 'provider_accepted') {
          // Sent earlier, but the record was cut short: finish it now.
          if (state.recorded === false) await record({claimId:state.claimId,messageId:state.messageId});
          else accepted(state);
          return true;
        }
        if (state.status === 'sent_by_person') {
          if (state.recorded === false) await record({claimId:state.claimId,sentByMe:true});
          else controls.replaceChildren(h('p',{text:'You marked this email as sent.'}));
          return true;
        }
        if (state.status === 'claimed') {
          controls.replaceChildren(h('p',{text:'This email was handed to your mail app. Look in your Sent folder. Did it go out?'}),
            action('Yes, it was sent',() => record({claimId:state.claimId,sentByMe:true})),
            action('Check again',reconcile,true),
            h('p',{text:'Just pressed Send? Wait a few minutes and check again first. If it did not go out, copy the email above and send it yourself, then press Yes. Citebase will not send this version again.'}));
          return true;
        }
        return false;
      }
      if (await reconcile()) return;
      const prepared = await call('outreach_prepare',selector);
      const exact = {...selector,to:prepared.to,subject:prepared.subject,body:prepared.body,confirm:true};
      const gmail = CB.googleUI?.gmail;
      let state;
      if (gmail) {
        try { state = await guarded(() => gmail.status(project)); }
        catch { status.textContent = 'Gmail connection status is unavailable.'; }
      }
      const outlook = CB.outlookUI;
      let outlookState;
      if (outlook) {
        try { outlookState = await guarded(() => outlook.state(project)); }
        catch { outlookState = null; }
      }
      if (!active()) return;
      // The window may be closed before the answer arrives. The page behind it is still brought up to date.
      async function sent(answer) {
        const result = await answer;
        if (!active() && account === CB.sessionId() && result.status === 'provider_accepted' && result.recorded !== false && changed) changed();
        return result;
      }
      async function attempt(send, provider = 'Gmail') {
        controls.replaceChildren(h('p',{text:'Preparing your ' + provider + ' handoff…'}));
        try { await send(); }
        catch (err) {
          // Refused before the email was handed over: there is nothing to look for, only a sign-in to renew.
          if (err.expired) {
            return controls.replaceChildren(h('p',{text:'Nothing was sent. Your ' + provider + ' sign-in ended.'}),
              action('Sign in to ' + provider + ' again',() => provider === 'Outlook' ? outlook.connect(project,active,'outreach') : gmail.connect(project,active)));
          }
          controls.replaceChildren(h('p',{text:'Check ' + (provider === 'Outlook' ? 'Outlook Sent Items' : 'Gmail Sent') + ' and the project receipt before taking further action.'}),
            action('Check handoff status',async () => {
              if (!await reconcile()) status.textContent = 'No saved handoff was found. Reopen the draft to review it again.';
            }));
          status.textContent = err.message || 'The ' + provider + ' response could not be verified.';
        }
      }
      if (state?.connected) {
        controls.append(action('Send this email to ' + prepared.to,() => attempt(async () => {
          const result = await guarded(() => sent(gmail.send(project,exact)));
          if (result.status !== 'provider_accepted' || !result.messageId) throw Error('Gmail acceptance could not be verified.');
          accepted(result,'Gmail');
        })));
      } else if (state?.configured) {
        controls.append(action('Connect Gmail for this project',() => gmail.connect(project,active)));
      }
      if (outlookState?.connected) {
        controls.append(action('Send from Outlook to ' + prepared.to,() => attempt(async () => {
          const result = await guarded(() => sent(outlook.send(project,exact)));
          if (result.status !== 'provider_accepted' || !result.messageId) throw Error('Outlook acceptance could not be verified.');
          accepted(result,'Outlook');
        },'Outlook')));
      } else if (outlookState?.configured) {
        controls.append(action('Connect Outlook for this project',() => outlook.connect(project,active,'outreach')));
      }
      controls.append(action('Review in Gmail compose',() => attempt(async () => {
        const message = await call('outreach_claim',exact);
        const params = new URLSearchParams({view:'cm',fs:'1',to:message.to,su:message.subject,body:message.body});
        location.assign('https://mail.google.com/mail/?' + params);
      }), !!(state?.connected || outlookState?.connected)),h('p',{text:'Gmail compose opens this email for you to send there. It works once. Afterwards, come back here to mark it as sent.'}));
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
          const {draft} = await call('draft_save',{prospectId:p.id,expected_revision:p.draft?.revision || 0,
            subject:subject.value,body:body.value});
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
