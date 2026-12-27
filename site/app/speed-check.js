/* "Check page speed" on the Site page: a window with the pages, one yes, one run of the PageSpeed Actor in the visitor's
   account with the limit the engine planned, then the result is saved by itself. The receipt of a start (session.js) stays
   in this browser, so a reload goes on with the same run and a lost answer never starts a second one. */
(function () {
  'use strict';
  const CB = window.CB, h = CB.h, P = CB.parts;
  const ACTOR = 'khadinakbar/google-pagespeed-insights', ACT = 'acts/' + ACTOR.replace('/', '~') + '/runs';
  const RUN_ID = /^[A-Za-z0-9]{17}$/, OVER = ['FAILED', 'ABORTED', 'TIMED-OUT'];
  const LOOK_MS = 6000, RECENT = 10, CLOCKS_MS = 120000;   // two clocks may differ: a run is ours from two minutes before the press
  const SETTLE_MS = 60000;   // Apify may still be busy with a start whose answer was lost

  const note = text => h('p', { class: 'note', text });
  const place = url => { try { const u = new URL(url); return u.host + (u.pathname === '/' ? '' : u.pathname); } catch (_) { return url; } };
  const pages = n => P.plural(n, 'page', 'pages');
  const isPlanned = job => !!job && job.actor === ACTOR && Number.isFinite(job.maxTotalChargeUsd) && job.maxTotalChargeUsd > 0 &&
    !!job.input && Array.isArray(job.input.urls) && job.input.urls.length > 0;
  const same = (a, b) => JSON.stringify([...(a || [])].sort()) === JSON.stringify([...(b || [])].sort());

  // A run of the same pages in this account that fits: still running, or (since) started from that moment on.
  async function find(job, since) {
    const recent = (await CB.apify('GET', ACT + '?desc=1&limit=' + RECENT)).items || [];
    for (const run of recent) {
      const fits = since == null ? /READY|RUNNING/.test(run.status) : Date.parse(run.startedAt) >= since - CLOCKS_MS;
      if (!fits) continue;
      const input = await CB.apify('GET', 'key-value-stores/' + encodeURIComponent(run.defaultKeyValueStoreId) + '/records/INPUT');
      if (input && same(input.urls, job.input.urls) && same(input.strategies, job.input.strategies)) return run;
    }
    return null;
  }

  CB.speedCheck = function (project, saved) {
    const session = CB.sessionId(), state = h('div', { class: 'speed-now', 'aria-live': 'polite' });
    let receipt = null, timer = null, looking = false;
    const active = () => session === CB.sessionId() && state.isConnected;
    const show = (...nodes) => { CB.clear(state); nodes.filter(Boolean).forEach(node => state.appendChild(node)); };
    const idle = text => show(text && note(text), P.button('Check page speed', review, { small: true }));
    const again = (error, run) => show(note(CB.plainMessage(error.message)), P.button('Try again', run, { small: true }));
    const locked = work => navigator.locks.request(receipt.key, work);

    async function openReceipt() {
      if (receipt) return;
      const me = await CB.apify('GET', 'users/me');
      receipt = await window.CitebaseSession.researchReceipt(me && me.id, project, ACTOR, 'speed', 'key pages', () => session === CB.sessionId() && !CB.demo);
    }
    // What this browser still waits for: a started run, or a start without an answer. null when nothing is open.
    function waiting() {
      const kept = receipt.read();
      return kept && kept.status !== 'expired' && !kept.saved && !OVER.includes(kept.status) ? kept : null;
    }

    async function follow() {
      clearTimeout(timer);
      if (looking || !active()) return;
      looking = true;
      try { await look(); } catch (error) { if (active()) again(error, follow); } finally { looking = false; }
    }
    async function look() {
      const kept = waiting();
      if (!kept) { idle(); return; }
      if (!RUN_ID.test(kept.id || '')) { await settleStart(kept); return; }
      const run = await CB.apify('GET', 'actor-runs/' + kept.id);
      if (!active()) return;
      if (!run || run.id !== kept.id) throw new Error('Apify did not give the state of this check.');
      if (OVER.includes(run.status)) { receipt.write({ id: run.id, status: run.status }); idle('The speed check did not finish. Nothing was saved.'); return; }
      if (run.status === 'SUCCEEDED') { await keep(run); return; }
      running();
    }
    function running() {
      show(note('Google is testing your pages. This takes a few minutes. You can leave this page.'));
      timer = setTimeout(follow, LOOK_MS);
    }
    async function keep(run) {
      show(note('The check is done. Saving the result…'));
      let answer;
      try { answer = await locked(async () => {
        if (!waiting()) return null;
        const reply = await CB.work(project, 'speed_import', { run_id: run.id });
        receipt.write({ id: run.id, status: run.status, saved: true });
        return reply;
      }); }
      catch (error) {
        // A clear no stays a no. Without an answer the same run is saved again: the engine counts it once.
        if (!CB.usage.saidNo(error)) throw error;
        receipt.write({ id: run.id, status: run.status, saved: true });
        if (active()) idle('The speed check is done, but its result could not be saved. ' + CB.plainMessage(error.message));
        return;
      }
      CB.refresh();
      if (!active()) return;
      if (answer && !answer.already && !answer.imported) { idle('The check is done, but Google could not test any of your pages.'); return; }
      idle();
      if (answer && answer.imported) CB.toast('Saved the speed of ' + pages(answer.imported) + '.');
      saved();
    }
    // The answer to a start was lost. Apify's own list says whether the run exists.
    async function settleStart(kept) {
      show(note('Looking whether the speed check started…'));
      const plan = await CB.work(project, 'speed_plan', {}), job = (plan.jobs || [])[0];
      if (!isPlanned(job)) throw new Error('Citebase cannot see yet whether the speed check started.');
      const run = await find(job, receipt.since(kept));
      if (!active()) return;
      if (run) { receipt.write({ id: run.id, status: run.status }); await look(); return; }
      if (Date.now() - receipt.since(kept) < SETTLE_MS) { timer = setTimeout(follow, LOOK_MS); return; }
      receipt.write({ status: 'FAILED' });
      idle('The speed check did not start. You can try again.');
    }

    async function review() {
      if (CB.flows.sampleOnly()) return;
      const says = h('div', { role: 'status' }), body = h('div', { class: 'form' }, note('Getting your pages…'));
      const dialog = CB.flows.dialog('Check page speed', body, [{ label: 'Cancel', ghost: true }]);
      const tell = node => { CB.clear(says).appendChild(node); };
      try {
        const plan = await CB.work(project, 'speed_plan', {}), job = (plan.jobs || [])[0];
        if (!active() || !dialog.el.open) return;
        CB.clear(body);
        if (!(plan.pages || []).length) { body.appendChild(note('Check your website first, so Citebase knows your main pages.')); return; }
        if (!isPlanned(job)) { body.appendChild(note('This check cannot start right now. Try again later.')); return; }
        if (!navigator.locks) { body.appendChild(note('This browser is too old to start a check safely. Open Citebase in a newer one.')); return; }
        body.append(h('p', { text: 'Google tests how fast ' + (job.input.urls.length === 1 ? 'this page opens' : 'these ' + pages(job.input.urls.length) + ' open') +
          ' on a phone. The result is saved here.' }), h('ul', { class: 'speed-pages' }, job.input.urls.map(url => h('li', { text: place(url) }))), says);
        const go = h('button', { type: 'button', class: 'btn', text: 'Start the speed check' });
        go.addEventListener('click', () => dialog.hold(go, 'Starting…', () => start(job, dialog, tell)));
        dialog.foot.insertBefore(CB.flows.aboutLink(), dialog.foot.firstChild);
        dialog.foot.appendChild(go);
        CB.usage.shortNote(job.maxTotalChargeUsd).then(short => { if (short && dialog.el.open && !says.firstChild) tell(short); });
      } catch (error) { CB.clear(body).appendChild(note(CB.plainMessage(error.message))); }
    }
    async function start(job, dialog, tell) {
      try {
        await openReceipt();
        await locked(async () => {
          if (waiting()) { dialog.close(); return; }
          await CB.usage.verify(job.maxTotalChargeUsd);
          const going = await find(job);   // started on another device
          if (!active() || !dialog.el.open) return;
          if (going) { receipt.write({ id: going.id, status: going.status }); dialog.close(); return; }
          receipt.write({ status: 'starting' });   // before the start: a lost answer cannot lead to a second run
          let run;
          try { run = await CB.apify('POST', ACT + '?maxTotalChargeUsd=' + encodeURIComponent(job.maxTotalChargeUsd), job.input); }
          catch (error) {
            if (CB.usage.saidNo(error)) { receipt.clearDeclined(); throw error; }
          }
          receipt.write(run && RUN_ID.test(run.id || '') ? { id: run.id, status: run.status || 'READY' } : { status: 'uncertain' });
          dialog.close();
        });
        if (active() && !dialog.el.open) await follow();
      } catch (error) {
        if (active()) tell(CB.usage.errorDetails(error) || h('p', { role: 'alert', text: CB.usage.saidNo(error) ? CB.usage.noText(error) : CB.plainMessage(error.message) + ' Nothing was started.' }));
      }
    }

    idle();
    if (!CB.demo && window.CitebaseSession && window.CitebaseSession.receiptOpen()) openReceipt().then(() => { if (waiting()) follow(); }, () => { /* The button asks again. */ });
    return state;
  };
})();
