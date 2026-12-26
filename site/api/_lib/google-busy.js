'use strict';
// When Google (or Citebase's own service) does not answer. A call is tried once more, and only an answer that says so
// means a file is gone. The words are the same everywhere: nothing was changed, try again in a minute.
const MAX_REPLY = 16 * 1024 * 1024; // a long doc with formatting is many times its text
const busy = who => who + ' is not answering. Nothing was changed. Try again in a minute.';
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

/** An error with a sentence for the person. `extra`: what the page needs besides it. */
const say = (message, extra) => Object.assign(new Error(message), {userMessage: message, ...extra});
const nothingChanged = (who = 'Google') => say(busy(who), {status: 503});
const signInEnded = () => say('Your Google sign-in ended. Sign in again.', {expired: true});

/** Trouble that passes: no answer at all, too many questions, or the other side is down. */
function passing(error) {
  if (error?.userMessage || error?.code === 'GRANT_CHANGED') return false;
  const status = error?.status;
  return !status || status === 408 || status === 429 || status >= 500 || (status === 403 && /rate|quota|limit/i.test(error.reason || ''));
}
/** Google says there is no such file for this sign-in: deleted, or made with another Google account. A 403 about anything
    else (a service that is switched off, a missing permission) says nothing about the file. */
const NOT_OURS = ['PERMISSION_DENIED', 'forbidden', 'insufficientFilePermissions', 'appNotAuthorizedToFile'];
const gone = error => error?.status === 404 || (error?.status === 403 && NOT_OURS.includes(error.reason));

/** What a call that is no passing trouble means for the person. */
function plainly(error) {
  if (error?.userMessage || error?.code === 'GRANT_CHANGED') return error;
  if (passing(error)) return nothingChanged();
  if (error.status === 401) return signInEnded();
  return say(error.status === 403 ? 'Google did not allow this. Nothing was changed. Sign in to Google again and allow Citebase to make its own files.' : 'Google did not accept this step. Nothing was changed.');
}

/** Only for calls that may be made twice: reads, and writes that end the same way. */
async function twice(call, wait = 500) {
  try { return await call(); } catch (error) {
    if (!passing(error)) throw error;
    await pause(wait);
    return call();
  }
}

// The most exact reason in a Google error: {error: {status, errors: [{reason}], details: [{reason}]}}.
async function reasonOf(res) {
  try {
    const {error} = JSON.parse((await res.text()).slice(0, 100000));
    return error.details?.find(one => one.reason)?.reason || error.errors?.[0]?.reason || error.status;
  } catch { return undefined; }
}
/** google(url, payload?): GET without a payload, POST with one. A refusal throws an Error with Google's status and reason,
    a lost answer throws one without a status. */
const client = accessToken => async (url, payload) => {
  const res = await fetch(url, {method: payload ? 'POST' : 'GET', headers: {Authorization: 'Bearer ' + accessToken, 'Content-Type': 'application/json'},
    body: payload ? JSON.stringify(payload) : undefined, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(30000)});
  if (!res.ok) throw Object.assign(new Error('Google refused'), {status: res.status, reason: await reasonOf(res)});
  const chunks = [];
  let size = 0;
  for await (const chunk of res.body) {
    size += chunk.byteLength;
    if (size > MAX_REPLY) { throw say('This Google file is too large to read.'); }
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
};
module.exports = {busy, say, nothingChanged, passing, gone, plainly, twice, client};
