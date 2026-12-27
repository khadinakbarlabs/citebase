'use strict';
// What Citebase remembers about an app's access: when the app last gave a good answer, and whether the app itself said that
// this sign-in is over. Written while the app is used, never by asking the app just to look, so a card can say "Sign in
// again" before somebody runs into it.
//
// The note lies next to the sealed sign-in (`<record>.access`), so it goes when the project goes. It holds a date and the
// fingerprint of one sealed sign-in, nothing else. A new sign-in, and every renewed key, is sealed anew and so has another
// fingerprint: an old "ended" can never stick to it.
const crypto = require('node:crypto');

const FRESH_MS = 20 * 60 * 60 * 1000;  // the date moves on about once a day, not with every press
const WAIT_MS = 4000;                  // nobody waits longer than this for a note
const DATE = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/;
// The words with which a service says that this sign-in is over. Google, Bing, Microsoft and Shopify say invalid_grant, GitHub
// bad_refresh_token; Microsoft may ask for the person again. Any other no is about Citebase itself (its own key or name is
// wrong), or nobody knows what it is about, such as an error page: that says nothing about the customer's sign-in.
const IS_OVER = new Set(['invalid_grant', 'bad_refresh_token', 'interaction_required', 'login_required', 'consent_required']);

const fingerprint = stored => typeof stored?.ciphertext === 'string' ? crypto.createHash('sha256').update(stored.ciphertext).digest('hex') : null;
const clean = note => ({ended: typeof note?.ended === 'string' ? note.ended : null, ok_at: DATE.test(note?.ok_at || '') ? note.ok_at : null});

/** Did the service itself say that this sign-in is over? A busy service, no answer or an unclear answer is not a refusal. */
const isRefusal = error => (error?.status === 400 || error?.status === 401) && IS_OVER.has(error.code);
/** The short error word of a sign-in service, such as invalid_grant. Never its text. */
async function codeOf(res) {
  try { return String(JSON.parse((await res.text()).slice(0, 10000)).error || '').replace(/[^a-z_]/gi, '').slice(0, 40); } catch { return ''; }
}

/** api: (path, options) as in actor.js. record: the path of the sealed sign-in. A note never fails or holds up the work. */
function notes(api, record) {
  const at = record + '.access';
  const read = async () => clean(await api(at));
  const write = note => api(at, {method: 'PUT', body: note});
  async function gently(work) {
    let timer;
    const enough = new Promise(resolve => { timer = setTimeout(resolve, WAIT_MS); });
    await Promise.race([work().catch(() => {}), enough]);
    clearTimeout(timer);
  }
  return {
    /** For a status answer. Ask it together with the sign-in itself: view(await stored). */
    look: () => read().catch(() => null),
    view(note, stored, connected) {
      if (!connected || !note) return {access: 'unknown', last_ok: null};
      return {access: note.ended && note.ended === fingerprint(stored) ? 'ended' : note.ok_at ? 'ok' : 'unknown', last_ok: note.ok_at};
    },
    /** The app gave a good answer. */
    good: () => gently(async () => {
      const note = await read();
      if (note.ended || !note.ok_at || Date.now() - Date.parse(note.ok_at) > FRESH_MS) await write({ended: null, ok_at: new Date().toISOString()});
    }),
    /** A new sign-in: the app has just said yes. */
    began: () => gently(() => write({ended: null, ok_at: new Date().toISOString()})),
    /** The app itself refused the sign-in that is sealed in `stored`. */
    ended: stored => gently(async () => {
      const note = await read(), mark = fingerprint(stored);
      if (mark && note.ended !== mark) await write({...note, ended: mark});
    })
  };
}
/** The one answer for an ended sign-in, the same for all apps. */
const over = app => ({error: 'Your ' + app + ' sign-in ended. Open Connections and choose Sign in again.', expired: true});

module.exports = {notes, isRefusal, codeOf, over, fingerprint};
