/* Shared by the landing page and dashboard. Only the dashboard requests a short-lived access token. */
(function () {
  'use strict';
  const endpoint = '/api/session/';
  const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('citebase-account') : null;
  const listeners = new Set();
  // The sign-ins that ended while this page is open. A new sign-in always has another ID.
  const over = new Set();
  if (channel) channel.onmessage = event => {
    const told = event.data || {};
    if (told.kind === 'out' && told.sessionId) over.add(told.sessionId);
    listeners.forEach(listen => listen(told));
  };
  else window.addEventListener('storage', event => {
    if (event.key === 'cb.session-event' && event.newValue) listeners.forEach(listen => listen({kind:'check'}));
  });

  function stored(key) { try { return sessionStorage.getItem(key) || ''; } catch { return ''; } }
  function store(key, value) {
    try { if (value == null) sessionStorage.removeItem(key); else sessionStorage.setItem(key, value); } catch {}
  }
  // A browser that blocks cookies also refuses the page's own storage, and some say one and not the other.
  function cookiesOff() {
    if (navigator.cookieEnabled === false) return true;
    try { return !window.localStorage; } catch { return true; }
  }
  function notify(kind, sessionId) {
    if (channel) { channel.postMessage({kind, sessionId}); return; }
    // A one-bit wakeup for browsers without BroadcastChannel. No identity or credential is written.
    try { localStorage.setItem('cb.session-event', '1'); localStorage.removeItem('cb.session-event'); } catch {}
  }
  // A reload or closed tab must not throw away a renewal Apify already completed: a rotating refresh
  // grant stops working once its replacement is issued, so a lost reply could end the sign-in.
  // `keepalive` lets the browser finish the request and store its cookie after the page is gone.
  const lateReplyMs = 1500;
  // While an answer is awaited, the time it was asked for is noted, and nothing else. A page that finds such a note
  // follows a reload in the middle of a renewal: the new cookie can still be on its way.
  const asking = 'cb.renewing', askingMs = 30000, lookForMs = 12000, lookEveryMs = 1000;
  const mayRenew = ['status', 'restore', 'verify', 'refresh'];
  let leaving = false;
  if (window.addEventListener) {
    window.addEventListener('pagehide', () => { leaving = true; });
    window.addEventListener('pageshow', () => { leaving = false; });
  }
  function leftRunning() {
    try { const age = Date.now() - Number(localStorage.getItem(asking) || NaN); return age >= 0 && age < askingMs; } catch { return false; }
  }
  function noteAsking(on) {
    try { if (on) localStorage.setItem(asking, String(Date.now())); else localStorage.removeItem(asking); } catch {}
  }
  const pause = ms => new Promise(resolve => typeof setTimeout === 'function' ? setTimeout(resolve, ms) : resolve());
  async function post(body) {
    const response = await fetch(endpoint, {method:'POST', credentials:'same-origin', cache:'no-store', redirect:'error', keepalive:true,
      headers:{'Content-Type':'application/json', 'X-Citebase-Session':'1'}, body:JSON.stringify(body)});
    const result = await response.json();
    // How far the service's clock is ahead of this computer's.
    const time = Number(response.headers.get('X-Citebase-Time') || NaN);
    if (Number.isFinite(time)) result.clockAhead = time * 1000 - Date.now();
    if (response.status === 409) return {result:{signedIn:false, changed:true}};
    if (!response.ok) throw Error(result.error || 'Could not check your sign-in. Please try again.');
    return {result, recheck:response.headers.get('X-Citebase-Session-Recheck') === '1'};
  }
  // Looks without renewing until the cookie of the page before is there. Null: it did not come, so ask in the usual way.
  // `open`: the sign-in works, but that renewal can still be running, so its note stays until it is too old to matter.
  async function lookForCookie(body, readBack) {
    const until = Date.now() + lookForMs;
    for (let waited = false; ; waited = true) {
      const reply = await post({...body, ...readBack, look:true});
      const {signedIn, renewing, ended, version} = reply.result;
      // A refresh wants another key than the one it names. An early one can do without for now.
      const same = signedIn && body.action === 'refresh' && version === body.version;
      if (same ? body.early : !renewing && !ended) return {...reply, open:!waited};
      if (Date.now() >= until) return ended ? reply : null;
      await pause(lookEveryMs);
    }
  }
  async function request(action, fields) {
    async function send() {
      const body = {action, ...fields};
      if (action === 'status' || action === 'restore') {
        const access = stored('cb.t'), refresh = stored('cb.r');
        if (access) body.legacyAccess = access;
        if (refresh) body.legacyRefresh = refresh;
      }
      const readBack = action === 'refresh' ? {action:'verify', sessionId:fields.sessionId} : {action, ...fields};
      const left = mayRenew.includes(action) && leftRunning();
      let reply = left ? await lookForCookie(body, readBack) : null;
      if (!reply) {
        if (mayRenew.includes(action) && !left) noteAsking(true);
        try { reply = await post(body); }
        catch (error) { if (!leaving) noteAsking(false); throw error; }
      }
      if (reply.recheck) {
        // The browser might have accepted a newer refresh response while this request was in flight,
        // possibly one a previous page left running. Give it a moment, then read back once.
        // A genuinely revoked generation is marked server-side and cannot rotate again.
        await pause(lateReplyMs);
        reply = await post(readBack);
      }
      if (!reply.open) noteAsking(false);
      const result = reply.result;
      if (result.changed) return result;
      if (action === 'logout' && fields.sessionId) over.add(fields.sessionId);
      if (result.signedIn && over.has(result.sessionId)) {
        // Asked for before the sign-out and answered after it: nobody gets this key, and its cookie goes too.
        await post({action:'logout', sessionId:result.sessionId}).catch(() => { /* The next page that is opened takes it out. */ });
        return {signedIn:false};
      }
      if (['status', 'restore', 'exchange', 'logout'].includes(action)) {
        if (result.migrated) store('cb.sid', result.sessionId);
        store('cb.t', null); store('cb.r', null);
      }
      if (action === 'exchange' && result.signedIn) notify('in', result.sessionId);
      // Other windows forget unsaved words only after a sign-out on purpose, so they are told which of the two it was.
      if (action === 'logout' || (action === 'refresh' && !result.signedIn)) notify(result.ended ? 'ended' : 'out', fields.sessionId);
      return result;
    }
    // Rotating refresh tokens are shared by windows. Dispatch only after the previous Set-Cookie is applied.
    // Signing out waits for nobody: a renewal can take 25 seconds, and the person may be gone by then.
    return navigator.locks && action !== 'logout' ? navigator.locks.request('citebase-account', send) : send();
  }
  const receiptTtl = 30 * 24 * 60 * 60 * 1000;
  const receiptStates = new Set(['starting', 'uncertain', 'READY', 'RUNNING', 'SUCCEEDED',
    'ABORTING', 'ABORTED', 'TIMING-OUT', 'TIMED-OUT', 'FAILED']);
  async function digest(value) {
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(value)));
    return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('');
  }
  function canonical(value) {
    if (Array.isArray(value)) return value.map(canonical);
    if (value && typeof value === 'object')
      return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
    return value;
  }
  async function researchReceipt(account, project, actor, slot, scope, signedIn) {
    if (!account || !project || !actor || !signedIn()) throw new Error('Sign in to access a run receipt.');
    const [binding, signature] = await Promise.all([digest([account, project, actor, slot]), digest([actor, canonical(scope)])]);
    const key = 'cb.research.' + binding;
    function verify() {
      if (!signedIn()) throw new Error('Sign in to access a run receipt.');
    }
    const read = name => JSON.parse(localStorage.getItem(name) || 'null');
    const terminalKey = job => key + '.' + job;
    function expired(entry) {
      if (!Number.isSafeInteger(entry.expires)) throw new Error('Invalid run receipt.');
      return Date.now() >= entry.expires;
    }
    return {
      key, signature,
      since: entry => entry.expires - receiptTtl,   // when this start was written down
      read() {
        verify();
        const pending = read(key);
        if (pending) {
          if (pending.status === 'expired' || !expired(pending)) return pending;
          // Forget the old run details, but retain an opaque marker to prevent a blind paid retry.
          const marker = {status:'expired'};
          localStorage.setItem(key, JSON.stringify(marker));
          return marker;
        }
        const name = terminalKey(signature);
        const done = read(name);
        if (!done || !expired(done)) return done;
        localStorage.removeItem(name);
        return null;
      },
      write(entry) {
        verify();
        if (!receiptStates.has(entry.status)) throw new Error('Invalid run status.');
        if (entry.id != null && !/^[A-Za-z0-9]{17}$/.test(entry.id)) throw new Error('Invalid Apify run ID.');
        const existing = read(key);
        const job = existing?.signature || signature;
        const expires = existing?.expires || Date.now() + receiptTtl;
        const done = entry.saved === true || ['ABORTED', 'TIMED-OUT', 'FAILED'].includes(entry.status);
        const data = {status:entry.status, id:entry.id, signature:job, saved:entry.saved === true, expires};
        localStorage.setItem(done ? terminalKey(job) : key, JSON.stringify(data));
        // Keep the pending guard if the terminal receipt could not be saved.
        if (done) localStorage.removeItem(key);
      },
      clearDeclined() {
        verify();
        if (read(key)?.status === 'starting') localStorage.removeItem(key);
      }
    };
  }

  // Whether this browser waits for a run it started, of any account. It says so without asking who is signed in.
  function receiptOpen() {
    try { return Object.keys(localStorage).some(key => /^cb\.research\.[0-9a-f]+$/.test(key)); } catch { return false; }
  }

  // One unfinished project setup per account: public website facts and the person's corrections, never a sign-in key.
  // Kept under an opaque name, so the account is not written down. setup-draft.js decides what is in it and for how long.
  async function setupDraft(account) {
    if (!account) return null;
    const key = 'cb.setup.' + await digest([account, 'setup']);
    return {
      read() { try { return localStorage.getItem(key); } catch { return null; } },
      write(text) { try { localStorage.setItem(key, text); return true; } catch { return false; } },
      clear() { try { localStorage.removeItem(key); } catch {} }
    };
  }

  // Unsaved words of one account, in this tab only: they are gone with the tab. typed.js decides what is in it.
  async function typed(account) {
    if (!account) return null;
    const key = 'cb.typed.' + await digest([account, 'typed']);
    return {
      read() { return stored(key); },
      write(text) { try { sessionStorage.setItem(key, text); return true; } catch { return false; } },
      clear() { store(key, null); }
    };
  }
  function typedKeys() { try { return Object.keys(sessionStorage).filter(key => key.startsWith('cb.typed.')); } catch { return []; } }
  // Everybody's words, or everybody's but one account's.
  async function forgetTypedOfOthers(account) {
    const own = 'cb.typed.' + await digest([account, 'typed']);
    typedKeys().filter(key => key !== own).forEach(key => store(key, null));
  }
  function forgetTyped() { typedKeys().forEach(key => store(key, null)); }
  // An opaque mark to recognize an account by after a new sign-in. Its name is never written down.
  const markOf = account => digest([account, 'place']);

  window.CitebaseSession = {
    request, cookiesOff, start: endpoint + '?start', stored, store, researchReceipt, receiptOpen, setupDraft, typed, forgetTyped, forgetTypedOfOthers, markOf,
    typedLeft: () => typedKeys().map(stored),
    onChange(listen) { listeners.add(listen); }
  };
})();
