/* Does the signed-in Apify account still have room for a check? Asked right before every start, compared here and never
   shown. Each run also carries its own cap, so Apify stops it there. When Apify says no, the page says so in one plain
   sentence with one link. */
(function () {
  'use strict';
  const CB = window.CB;
  const h = (...args) => CB.h(...args);
  const REFUSED = 'Apify did not start this check. Open your Apify account to see why.';
  // The same refusal while somebody reads or saves: nobody started a check, so the word is not used.
  const READING = 'Apify is not letting Citebase run right now. Your saved work is safe.';
  const SAVING = 'Apify is not letting Citebase run right now. Nothing was saved. Your text is still here.';
  const TOO_LARGE = 'This check is larger than what your Apify account has left this month.';
  const NOTHING_LEFT = 'Your Apify account has nothing left for this month.';
  const CARD_TYPES = ['not-enough-usage-to-run-paid-actor','apify-plan-required-to-use-paid-actor','failed-to-charge-user',
    'no-payment-method-available','user-problem-with-card','missing-billing-info','stripe-generic-decline'];
  const amount = value => Number.isFinite(value) && value >= 0 ? value : null;

  // limit: the most this account may use in a month. room: what is left of it. null when Apify did not say.
  async function read() {
    const session = CB.sessionId();
    // Keep only these two numbers. Without an answer the run's own cap still holds.
    const data = await CB.apify('GET','users/me/limits').catch(() => null);
    if (session !== CB.sessionId()) throw new Error('signed out');
    const limit = amount(data?.limits?.maxMonthlyUsageUsd), used = amount(data?.current?.monthlyUsageUsd);
    return {limit,room:limit === 0 ? 0 : limit != null && used != null ? Math.max(0,limit-used) : null};
  }
  // 'ready' or 'blocked'. A check without a cap is always blocked.
  function decision(account, cap) {
    if (!amount(cap)) return 'blocked';
    // Without this month's total, only a check larger than the whole limit is certain to be refused.
    const most = account.room ?? account.limit;
    const slack = Number.EPSILON * Math.max(1, cap, account.limit || 0) * 8;
    return most != null && (most === 0 || cap-most > slack) ? 'blocked' : 'ready';
  }
  // Throws when a check with this cap may not start. short: the account has too little left for it, with the sentence that
  // says so. smaller: a smaller check may still fit.
  async function verify(cap) {
    const account = await read();
    if (decision(account,cap) === 'ready') return;
    const smaller = !!amount(cap) && (account.room ?? account.limit) > 0;
    const short = !amount(cap) ? '' : smaller ? TOO_LARGE : NOTHING_LEFT;
    throw Object.assign(new Error(short || REFUSED),{refused:true,short,smaller});
  }
  // The plain sentence when Apify itself refused for the account's plan, card or monthly limit; null for any other error.
  // error.doing (core.js) says whether somebody was reading, saving or starting a check.
  function refusal(error) {
    if (error?.refused) return error.short || REFUSED;
    if (!error || !Number.isInteger(error.status) || error.status < 400 || error.status >= 500) return null;
    const type = error.type || '', detail = error.raw || error.message || '';
    const said = error.doing === 'read' ? READING : error.doing === 'save' ? SAVING : REFUSED;
    if (CARD_TYPES.includes(type) || error.status === 402) return said;
    const limit = /(?:monthly|platform) usage|spend(?:ing)? limit|platform spend|usage credits?|prepaid usage|insufficient (?:credit|funds)/i.test(detail);
    return ['limit-reached','platform-feature-disabled','actor-run-failed',''].includes(type) &&
      limit && /exceed|reach|exhaust|insufficient|hard limit/i.test(detail) ? said : null;
  }
  function openLink() {
    return h('a',{class:'ext',href:'https://console.apify.com/billing',target:'_blank',rel:'noopener noreferrer',text:'Open Apify'});
  }
  // The notice for a refused start, or null. started of total: the runs Apify accepted before it said no.
  // hint: how to make the check smaller on this page. It is shown only when that can help.
  function errorDetails(error, started = 0, total = 0, hint = '') {
    const message = refusal(error);
    if (!message) return null;
    const starting = started || error.doing !== 'read' && error.doing !== 'save';
    return h('div',{class:'apify-refused',role:'alert'},
      h('p',{text:started ? 'Apify started ' + started + ' of ' + total + ' runs, then stopped. Open your Apify account to see why.' : message}),
      error.smaller && hint && h('p',{text:hint}),
      starting && h('p',{text:started ? 'Nothing else will start.' : 'Nothing was started.'}), openLink());
  }
  // The same check, before anyone presses start: the notice that it does not fit, or null.
  async function shortNote(cap, hint = '') {
    try { await verify(cap); return null; }
    catch (error) {
      return error.short ? h('div',{class:'apify-refused'},h('p',{text:error.short}),error.smaller && hint && h('p',{text:hint}),openLink()) : null;
    }
  }
  // Apify answered with a clear no, so no run exists. A lost answer, a timeout or a fault on its side leaves that open.
  function saidNo(error) {
    return !!error && (error.refused === true || Number.isInteger(error.status) && error.status >= 400 && error.status < 500 && error.status !== 408);
  }
  // What to tell the person after a clear no for a reason other than their plan or card.
  function noText(error) {
    if (error.status === 429) return 'Apify is busy right now, so nothing was started. Try again in a minute.';
    return 'Apify did not accept this check, so nothing was started. ' + (error.raw || 'Try again. If it happens again, open your Apify account.');
  }
  CB.usage = {read,decision,verify,shortNote,refusal,errorDetails,openLink,saidNo,noText};
})();
