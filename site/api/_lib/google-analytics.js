'use strict';
// Finds the Google Analytics property of one website among everything a Google account can open. The names come in one
// list; which website a property measures needs one question each. So the likely names go first, several questions at once,
// and the search ends when the website is found. An agency with hundreds of properties waits seconds, not minutes.
const {twice, passing} = require('./google-busy');

const ADMIN = 'https://analyticsadmin.googleapis.com/v1beta/';
const PROPERTY = /^properties\/\d{1,20}$/;
const AT_ONCE = 12;
const SHORT_LIST = 48;           // a list this short is always read to the end, so a second property for the same website is seen
const MAX_PAGES = 100;           // of 200 names
const ENOUGH_MS = 40000;         // then it says how far it came, and the person can search by name
const MAX_OTHERS = 5, MAX_REST = 100, MAX_NAME = 200;
const letters = text => String(text || '').toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '');
const labelOf = p => String(p.name || p.id).slice(0, MAX_NAME) + (p.name ? ' (' + p.id + ')' : '');

async function everyProperty(api) {
  const list = [];
  let cursor = '', pages = 0;
  do {
    if (++pages > MAX_PAGES) throw Error('Account list too large');
    const data = await twice(() => api(ADMIN + 'accountSummaries?' + new URLSearchParams({pageSize: '200', pageToken: cursor})));
    for (const account of data.accountSummaries || []) for (const p of account.propertySummaries || [])
      if (PROPERTY.test(p.property)) list.push({id: p.property, name: String(p.displayName || ''), account: String(account.displayName || '')});
    cursor = data.nextPageToken;
  } while (cursor);
  return list;
}
/** The web streams of one property: those of this website, and the addresses of the others. */
async function streamsOf(api, site, id) {
  const {covers} = require('./google-reporting');
  const own = [], others = [];
  let page = '', pages = 0;
  do {
    if (++pages > MAX_PAGES) throw Error('Stream list too large');
    const data = await twice(() => api(ADMIN + id + '/dataStreams?' + new URLSearchParams({pageSize: '200', pageToken: page})));
    for (const stream of data.dataStreams || []) {
      const parts = (stream.name || '').split('/dataStreams/'), uri = stream.webStreamData?.defaultUri;
      if (parts[0] !== id || !/^\d+$/.test(parts[1]) || stream.type !== 'WEB_DATA_STREAM' || !uri) continue;
      if (covers(uri, site)) own.push(parts[1]); else others.push(uri);
    }
    page = data.nextPageToken;
  } while (page);
  return {own, others};
}
/** Likely first: named after the whole address, then after the name in it ("acme-payroll" and "Acme Payroll" are the same). */
function likely(list, host) {
  const whole = letters(host), short = letters(host.split('.')[0]);
  const rank = p => {
    const name = letters(p.name), account = letters(p.account);
    if (name.includes(whole)) return 0;
    if (short.length < 3) return 3;
    return name.includes(short) ? 1 : account.includes(short) ? 2 : 3;
  };
  return list.map((p, at) => ({p, at, rank: rank(p)})).sort((a, b) => a.rank - b.rank || a.at - b.at).map(one => one.p);
}
const named = (list, words) => {
  const asked = letters(words), id = words.trim().replace(/^properties\//, '');
  return list.filter(p => p.id === 'properties/' + id || (asked && (letters(p.name).includes(asked) || letters(p.account).includes(asked))));
};

/** search: only the properties with these words. Gives what the chooser shows, how many there are in all (total) and how
    many of them were not looked at (unseen). */
async function scan(api, site, {search} = {}) {
  const {website, bareHost, siteUrl} = require('./google-reporting');
  const every = await everyProperty(api), host = bareHost(siteUrl(site));
  const list = likely(search ? named(every, search) : every, host);
  const choices = [], others = new Set(), rest = [], until = Date.now() + ENOUGH_MS;
  let checked = 0, closed = 0, trouble = null, at = 0;
  for (; at < list.length && Date.now() < until; at += AT_ONCE) {
    const batch = list.slice(at, at + AT_ONCE);
    const looks = await Promise.all(batch.map(p => streamsOf(api, site, p.id).catch(error => ({error}))));
    looks.forEach((look, i) => {
      const p = batch[i];
      // One that Google keeps closed is skipped and counts as not seen. Google not answering is another thing: then it stops.
      if (look.error) { if (passing(look.error) || look.error.status === 401) trouble ||= look.error; else closed++; return; }
      checked++;
      for (const uri of look.others) if (!look.own.length && others.size < MAX_OTHERS) others.add(uri);
      if (look.own.length) choices.push({id: p.id, label: labelOf(p), streams: look.own});
      else if (rest.length < MAX_REST) rest.push({label: (p.name || p.id).slice(0, MAX_NAME), why: 'other'});
    });
    if (trouble) break;
    if (choices.length && list.length > SHORT_LIST) { at += AT_ONCE; break; }
  }
  // Asked too often: what was seen so far counts, and `checked` says that it was not everything.
  if (trouble && !choices.length && !(trouble.status === 429 && checked)) throw trouble;
  return {website: website(site), checked, total: every.length, unseen: Math.max(0, list.length - at) + closed, choices, unverified: [], others: [...others], rest};
}
/** One property, asked for by itself: a choice for this website, or null. */
async function find(api, site, id) {
  if (typeof id !== 'string' || !PROPERTY.test(id)) return null;
  try {
    const [look, about] = await Promise.all([streamsOf(api, site, id), api(ADMIN + id).catch(() => null)]);
    return look.own.length ? {id, label: labelOf({id, name: String(about?.displayName || '')}), streams: look.own} : null;
  } catch (error) {
    if ([400, 403, 404].includes(error.status) && !passing(error)) return null;
    throw error;
  }
}
module.exports = {scan, find};
