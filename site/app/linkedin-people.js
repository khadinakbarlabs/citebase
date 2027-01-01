// Decision makers on LinkedIn for the Outreach page. Searches run in the user's own Apify account after review.
// The user copies each message and sends it on LinkedIn himself: nothing here signs in to or messages on LinkedIn.
(function () {
  'use strict';
  const CB = window.CB;
  const h = (...args) => CB.h(...args);
  const actor = 'khadinakbar/linkedin-profile-search-scraper';
  const runId = /^[A-Za-z0-9]{17}$/;
  const profile = /^https:\/\/www\.linkedin\.com\/in\/[A-Za-z0-9_%-]{2,100}\/$/;
  const terminalFailure = new Set(['ABORTED', 'FAILED', 'TIMED-OUT']);
  const noteLimit = 300;
  const pollMs = 5000;

  const note = text => h('p', {class:'muted', text});
  const button = (text, onclick, className = 'btn') => h('button', {type:'button', class:className, text, onclick});
  const fail = (el, error) => CB.clear(el).appendChild(h('p', {role:'alert', class:'muted', text:error.message}));

  function personRow(project, site, person, active) {
    const message = h('textarea', {rows:4, 'aria-label':'Message to ' + person.name});
    message.value = person.message;
    const count = h('p', {class:'muted', 'aria-live':'polite'});
    const counted = () => {
      const n = message.value.length;
      count.textContent = n + ' characters' + (n > noteLimit ? ' · too long for a connection note, fine for a message' : '');
    };
    message.addEventListener('input', counted);
    counted();
    const save = button('Save message', async () => {
      if (save.disabled || !active()) return;
      save.disabled = true;
      try {
        if (CB.demo) throw new Error('Sign in with Apify to save changes to your own project. The sample is read-only.');
        const words = message.value;
        await CB.work(project, 'people_message', {profileUrl:person.profileUrl, domain:site.domain, message:words});
        if (kept && message.value === words) kept.saved();
        if (active()) CB.toast('Message saved');
      } catch (error) { if (active()) CB.toast(error.message, true); }
      finally { save.disabled = false; }
    }, 'btn ghost');
    const copy = button('Copy message', () => CB.flows.copy(message.value, copy), 'btn');
    const box = h('div', {}, h('label', {class:'field'}, h('span', {text:'Message'}), message), count);
    const kept = CB.typed && CB.typed.guard(box, project + '/people/' + site.domain + '/' + person.profileUrl);
    const open = profile.test(person.profileUrl || '')
      ? h('a', {class:'btn ghost ext', href:person.profileUrl, target:'_blank', rel:'noopener noreferrer', text:'Open in LinkedIn'})
      : null;
    return h('div', {class:'person'},
      h('h5', {text:person.name + ' · ' + person.role}),
      person.headline ? note(person.headline) : null,
      person.location ? note(person.location) : null,
      box,
      h('div', {class:'actions'}, copy, open, save));
  }

  function siteBlock(project, site, active) {
    return h('div', {class:'card'},
      h('h4', {text:site.company + ' (' + site.domain + ')'}),
      site.sourceUrl ? note('Target page: ' + site.sourceUrl) : null,
      ...site.people.map(person => personRow(project, site, person, active)));
  }

  // One search: review, start on Apify, wait, then import the finished run.
  function jobCard(project, job, account, active, refresh) {
    const state = h('div', {'aria-live':'polite'});
    const card = h('div', {class:'card'}, h('h4', {text:job.company + ' (' + job.domain + ')'}), note(job.purpose), state);
    const display = (...nodes) => { CB.clear(state); nodes.forEach(node => node && state.appendChild(node)); };
    const valid = job.actor === actor && Number.isFinite(job.maxTotalChargeUsd) && job.maxTotalChargeUsd > 0 &&
      job.input && job.input.enrich === false && job.input.maxResults <= 5;
    let receipts = null;
    let timer;
    const locked = fn => navigator.locks.request(receipts.key, fn);

    async function check() {
      if (!active()) return;
      try {
        let imported = false;
        await locked(async () => {
          const receipt = receipts.read();
          if (!receipt || !runId.test(receipt.id || '') || receipt.saved || terminalFailure.has(receipt.status)) return;
          const run = await CB.apify('GET', 'actor-runs/' + receipt.id);
          if (run?.id !== receipt.id) throw new Error('Apify did not return the recorded run.');
          receipts.write({id:receipt.id, status:run.status});
          if (run.status === 'SUCCEEDED') {
            display(note('Search finished. Checking and saving the people found…'));
            await CB.work(project, 'plays_import', {run_id:receipt.id});
            receipts.write({id:receipt.id, status:run.status, saved:true});
            imported = true;
          }
        });
        if (!active()) return;
        if (imported) { refresh(); return; }
        render();
      } catch (error) {
        if (active()) display(note('Could not check or save the search. ' + error.message), button('Check again', check, 'btn ghost'));
      }
    }

    function review() {
      const cap = job.maxTotalChargeUsd;
      const status = h('div', {'aria-live':'polite'});
      const body = h('div', {}, note(job.purpose),
        note('Company searched: ' + job.company + '. Up to ' + job.input.maxResults + ' public profiles.'),
        note('This searches public profiles through Google. It never signs in to LinkedIn and never sends messages.'),
        status);
      const dialog = CB.flows.dialog('Find people at ' + job.domain, body, [{label:'Cancel', ghost:true}]);
      let submitting = false;
      const approve = button('Start the search', async () => {
        if (submitting || approve.disabled || !active() || !dialog.el.open) return;
        submitting = true;
        CB.clear(status);
        try {
          await locked(async () => {
            if (receipts.read()) { dialog.close(); return; }
            await CB.usage.verify(cap);
            if (!active() || !dialog.el.open) return;
            receipts.write({status:'starting'});  // a lost reply cannot start a second run
            try {
              const run = await CB.apify('POST', 'acts/' + actor.replace('/', '~') + '/runs?maxTotalChargeUsd=' +
                encodeURIComponent(cap), job.input);
              if (!runId.test(run?.id || '')) throw new Error('Apify did not return a run ID.');
              receipts.write({id:run.id, status:run.status || 'READY'});
              dialog.close();
            } catch (error) {
              const refused = CB.usage.errorDetails(error);
              if (refused) { receipts.clearDeclined(); CB.clear(status).appendChild(refused); }
              else { receipts.write({status:'uncertain'}); dialog.close(); }
            }
          });
        } catch (error) { if (active()) CB.clear(status).appendChild(CB.usage.errorDetails(error) || note(error.message)); }
        finally { submitting = false; if (active()) render(); }
      });
      dialog.foot.insertBefore(CB.flows.aboutLink('About this search'), dialog.foot.firstChild);
      dialog.foot.appendChild(approve);
    }

    function render() {
      clearTimeout(timer);
      if (!valid) { display(note('This search is not one Citebase planned. Ask for a new plan.')); return; }
      if (!account) { display(note('Connect Apify to start a search.')); return; }
      if (!navigator.locks) { display(note('This browser cannot start a search safely. Use a current browser.')); return; }
      if (!receipts) { display(note('Checking receipt storage…')); return; }
      const receipt = receipts.read();
      if (!receipt) {
        display(button('Find people', review));
      } else if (receipt.status === 'expired' || !receipt.id) {
        display(note('The start could not be confirmed. Check Apify Activity before trying again.'),
          h('a', {class:'ext', href:'https://console.apify.com/actors/runs', target:'_blank', rel:'noopener noreferrer',
            text:'Open Apify Activity'}));
      } else if (receipt.saved) {
        display(note('People saved from run ' + receipt.id + '.'));
      } else if (terminalFailure.has(receipt.status)) {
        display(note('Apify run ' + receipt.id + ' ended with status ' + receipt.status + '. No people were added.'));
      } else {
        display(note('Searching… (Apify run ' + receipt.id + ')'), button('Check now', check, 'btn ghost'));
        timer = setTimeout(check, pollMs);
      }
    }

    (async () => {
      if (valid && account && navigator.locks) {
        try {
          receipts = await window.CitebaseSession.researchReceipt(account, project, actor, job.domain, job.input,
            () => active() && !CB.demo);
        } catch (error) { if (active()) fail(state, error); return; }
      }
      if (active()) render();
    })();
    return card;
  }

  function planBox(project, active, refresh) {
    const box = h('div', {});
    const start = button('Plan searches for target sites', async () => {
      if (start.disabled || !active()) return;
      start.disabled = true;
      CB.clear(box).appendChild(note('Reading the target sites…'));
      try {
        if (CB.demo) throw new Error('Sign in with Apify to find people for your own project. The sample is read-only.');
        const [plan, me] = await Promise.all([CB.work(project, 'people_plan', {}), CB.apify('GET', 'users/me').catch(() => null)]);
        if (!active()) return;
        CB.clear(box);
        if (!plan.jobs?.length) { box.appendChild(note(CB.plainText(plan.next))); return; }
        const account = typeof me?.id === 'string' && me.id ? me.id : null;
        box.appendChild(note('Open a search to see what it looks for, then start it. One at a time.'));
        plan.jobs.forEach(job => box.appendChild(jobCard(project, job, account, active, refresh)));
      } catch (error) { if (active()) fail(box, error); }
      finally { start.disabled = false; }
    }, 'btn ghost'); // the page's one strong button is the message that waits for a yes
    return h('div', {}, h('div', {class:'actions'}, start), box);
  }

  function card(project) {
    const kit = CB.workUI.kit;
    const session = CB.sessionId();
    const box = kit.card('Decision makers on LinkedIn',
      note('Find editors, content, SEO, marketing and founder roles at your target sites from public LinkedIn profiles. ' +
        'You copy each message and send it yourself. Citebase never sends LinkedIn messages or connection requests.'));
    const active = () => session === CB.sessionId() && box.isConnected;
    kit.reader(box, () => CB.demo ? Promise.resolve({sites:[], not_searched:[]}) : CB.work(project, 'people_list', {}),
      (el, data, refresh) => {
        (data.sites || []).forEach(site => el.appendChild(siteBlock(project, site, active)));
        if (!data.sites?.length) el.appendChild(h('p', {class:'c4-empty-line'}, CB.icon ? CB.icon('users', 'ic') : null, h('span', {text:'No decision makers yet'})));
        // A long run of website names reads as noise: show the count, keep the names one tap away.
        const waiting = data.not_searched || [];
        if (waiting.length) el.appendChild(h('details', {class:'c4-fold c4-waiting'},
          h('summary', {text:waiting.length + (waiting.length === 1 ? ' site' : ' sites') + ' not searched yet'}),
          h('p', {class:'c4-chips'}, waiting.map(domain => h('span', {class:'chip', text:domain})))));
        el.appendChild(planBox(project, active, refresh));
      });
    return box;
  }

  CB.linkedinPeople = {card};
})();
