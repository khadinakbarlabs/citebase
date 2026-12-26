'use strict';
// What the publishing apps (WordPress, Shopify, Webflow, GitHub) share: comparing the words on a live page with the new
// ones, the stamp of what a person was shown, and the sentences for a service that did not answer. No network here.
const crypto = require('node:crypto');

const NAMED = {amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”'};
function decode(text) {
  return text.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|([a-z]{2,8}));/gi, (whole, hex, number, name) => {
    if (name) return NAMED[name.toLowerCase()] ?? whole;
    const code = hex ? parseInt(hex, 16) : Number(number);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}
/** The words as a person reads them: "Tips &amp; tricks " reads "Tips & tricks". */
const plain = value => decode(typeof value === 'string' ? value : '').replace(/\s+/g, ' ').trim();
const same = (a, b) => plain(a) === plain(b);
/** The words of a page text, without its tags and the block notes WordPress adds. */
const words = html => plain(String(html || '').replace(/<!--[\s\S]*?-->/g, ' ').replace(/<[^>]*>/g, ' '));

// Sites print straight quotes and dashes as curly ones.
const folded = value => plain(value).replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/…/g, '...').toLowerCase();
/** Does the page still say what the approved fix calls the old words? Sites add their own name: "Pricing – Acme" is "Pricing". */
function stillSays(before, now) {
  const old = folded(before), text = folded(now);
  if (old === text) return true;
  if (!text) return false;
  const rest = old.startsWith(text) ? old.slice(text.length) : old.endsWith(text) ? old.slice(0, -text.length).split('').reverse().join('') : null;
  return rest !== null && /^\s*[-|·•«»~]\s/.test(rest);
}

/** A short print of the values a person was shown. A send that carries another print is stopped. */
const stamp = values => crypto.createHash('sha256').update(JSON.stringify(values)).digest('hex').slice(0, 32);

/** An answer that ends the request: a status, one sentence, and what the page needs next to it. */
class Halt extends Error {
  constructor(status, message, more) { super(message); this.status = status; this.more = more || {}; }
}
const busy = app => new Halt(503, app + ' is not answering. Nothing was changed. Try again in a minute.');
const lost = app => new Halt(409, 'We don’t know if it arrived. ' + app + ' stopped answering while Citebase was sending.', {lost: true});
/** The page is not as the person saw it: stop, and show it as it is now. */
const look = (view, seen) => new Halt(409, seen ? 'This page changed since you opened this window. Nothing was sent. Here it is as it is now.'
  : 'Reload this Citebase page, then send it again. Nothing was sent.', {look: view});

/** The page as it is now next to an approved fix. fields: [{key, kind, label, now, next, optional}], kind is title or
 *  description and an optional field changes only when the person ticks it. shown: the words search engines show now. */
function fixView(item, fields, shown, more) {
  const arrived = f => same(f.now, f.next);
  const wants = ['title', 'description'].filter(kind => item['after_' + kind]);
  const there = kind => fields.some(f => f.kind === kind && arrived(f));
  const moved = wants.filter(kind => !there(kind) && item['before_' + kind] && shown[kind] !== undefined && !stillSays(item['before_' + kind], shown[kind]));
  return {action_id: item.id, page_url: item.page_url, ...more,
    fields: fields.map(f => ({key: f.key, label: f.label, now: plain(f.now), new: plain(f.next), same: arrived(f), ...(f.optional ? {optional: true} : {})})),
    already: wants.every(there) && fields.every(f => f.optional || arrived(f)),
    changed: moved.length ? 'The ' + moved.join(' and ') + ' changed since you approved this fix.' : '',
    seen: stamp([item.id, item.approval_revision, fields.map(f => [f.key, f.now, f.next])])};
}
/** The page as it is now next to the old words Undo puts back. now: the raw words by field key. */
function undoView(receipt, now, more) {
  const rows = receipt.fields.map(f => ({...f, now: now[f.key]}));
  const touched = rows.some(f => !same(f.now, f.after) && !same(f.now, f.before));
  return {action_id: receipt.action_id, page_url: receipt.page_url, undo: true, ...more,
    fields: rows.map(f => ({key: f.key, label: f.label, now: plain(f.now), new: plain(f.before), same: same(f.now, f.before)})),
    already: rows.every(f => same(f.now, f.before)),
    changed: touched ? 'This page was changed after Citebase wrote to it. Undo replaces the words it has now.' : '',
    seen: stamp(['undo', receipt.action_id, rows.map(f => [f.key, f.now, f.before])])};
}
/** A change is made only by somebody who saw the page as it is now, and said yes. */
function agreed(view, body) {
  if (body.seen !== view.seen) throw look(view, body.seen);
  if (body.confirm !== true) throw new Halt(400, 'Check the change first, then confirm it.');
}
/** What one send wrote, for Undo: the exact old words. Words of an earlier send that are still on the page keep theirs. */
function receiptOf(item, written, prior, now, more) {
  const kept = prior?.status === 'sent' ? (prior.fields || []).filter(f => !written.some(w => w.key === f.key) && same(now[f.key], f.after)) : [];
  const own = ({kind, optional, now: before, next: after, ...field}) => ({...field, before: before ?? '', after});
  return {kind: 'fix', status: 'sending', action_id: item.id, approval_revision: item.approval_revision, page_url: item.page_url,
    at: new Date().toISOString(), fields: [...written.map(own), ...kept], ...more};
}
/** The to-dos whose sent words can still be put back, from the list of recent sends (newest first). */
function undoable(log) {
  const last = new Map();
  for (const entry of log) if (entry?.action_id && ['fix', 'undo'].includes(entry.kind) && !last.has(entry.action_id)) last.set(entry.action_id, entry);
  return Object.fromEntries([...last].filter(([, entry]) => entry.kind === 'fix' && entry.undo === true).map(([id, entry]) => [id, {at: entry.at}]));
}

const NEVER_LEFT = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ENETUNREACH', 'EHOSTUNREACH', 'EBLOCKED', 'UND_ERR_CONNECT_TIMEOUT']);
/** A clear no: the service answered that it did not do it, or was never reached. */
function refused(error) {
  if (NEVER_LEFT.has(error?.code) || NEVER_LEFT.has(error?.cause?.code)) return true;
  return Number.isInteger(error?.status) && error.status >= 300 && error.status < 500 && error.status !== 408;
}
/** One call that changes something outside. Without an answer nobody knows whether it arrived, and that is what is said. */
async function handOver(app, run) {
  try { return await run(); } catch (error) { throw refused(error) ? error : Object.assign(lost(app), {cause: error}); }
}

const today = () => new Date().toISOString().slice(0, 10);
/** Work after the change is made (receipt, to-do). It may fail, but never makes a finished change look like a failed one. */
async function after(run) { try { await run(); return true; } catch { return false; } }

/** Undo puts the to-do back on the list with a note. One that somebody has given newer words keeps its state. */
async function reopen(work, receipt, note) {
  const item = ((await work('actions_list', {})).actions || []).find(a => a && a.id === receipt.action_id);
  if (!item) throw Error('No such to-do');
  const ours = ['approved', 'done'].includes(item.status) && item.approval_revision === receipt.approval_revision;
  await work('action_save', {id: item.id, expected_revision: item.revision, ...(ours ? {status: 'open'} : {}),
    outcome: ((item.outcome ? item.outcome + '\n' : '') + note).slice(-2000)});
}

const LOG_SIZE = 30;
/** Where an app keeps what it sent: one receipt per to-do with the old words, and the list of recent sends.
 *  own: {log, remember} of an app whose list has its own shape. */
function records(api, base, project, app, own) {
  const receiptKey = id => base + 'p.' + project + '.' + app + '.fix.' + id, logKey = base + 'p.' + project + '.' + app + '.log';
  const log = own?.log || (async () => { const saved = await api(logKey); return Array.isArray(saved?.items) ? saved.items : []; });
  const remember = own?.remember || (async entry => { await api(logKey, {method: 'PUT', body: {items: [{...entry, at: new Date().toISOString()}, ...await log()].slice(0, LOG_SIZE)}}); });
  return {log, remember, receipt: id => api(receiptKey(id)), keep: (id, value) => api(receiptKey(id), {method: 'PUT', body: value || {}}),
    logged: (value, kind) => after(() => remember({kind, action_id: value.action_id, title: value.title, undo: kind === 'fix', ...value.shown}))};
}
const notTaken = (saved, fields) => fields.filter(f => saved[f.key] !== undefined && !same(saved[f.key], f.next)).map(f => f.label);

/** The look at an approved fix and, with body.send, the change itself. o: {app, item, receipt, records, work, fields, notes, shown, live,
 *  old: raw words now of an earlier receipt's fields, extra: what the receipt also keeps, next: what the person does after it, said and noted, ready(): last check, write(fields): the raw words saved, by key,
 *  reread(fields): the same, looked up again: an app can say no after it already saved a part}. */
async function fix(o, body, send) {
  const {app, item, receipt, fields, work} = o, now = {...o.old, ...Object.fromEntries(fields.map(f => [f.key, f.now]))};
  // An earlier send without an answer did arrive when its words are on the page.
  const arrived = receipt?.status === 'sending' && receipt.fields.every(f => same(now[f.key], f.after));
  if (arrived) { await after(() => o.records.keep(item.id, {...receipt, status: 'sent'})); await o.records.logged(receipt, 'fix'); }
  const view = fixView(item, fields, o.shown, {live: o.live, notes: o.notes || [], ...(arrived ? {arrived} : {})});
  if (!send) return view;
  agreed(view, body);
  const finish = outcome => after(() => work('action_save', {id: item.id, status: 'done', expected_revision: item.revision, outcome}));
  const chosen = fields.filter(f => !same(f.now, f.next) && (!f.optional || body[f.key] === true));
  if (!chosen.length) {
    if (view.already) return {already: true, ignored: [], left: [], action_recorded: await finish('The new words were already on the page on ' + today() + '.')};
    if (body.done !== true) throw new Halt(400, 'Tick what to change first.');
    return {by_hand: true, ignored: [], left: [], action_recorded: await finish('Changed by hand, marked done on ' + today() + '.')};
  }
  await o.ready?.();
  let sent = receiptOf(item, chosen, receipt, now, o.extra);
  await o.records.keep(item.id, sent);
  const saved = await handOver(app, () => o.write(chosen)).catch(async error => {
    if (error.more?.lost) throw error;
    // What was saved before the app said no is a change like any other: named, and it can be undone.
    const words = o.reread ? await o.reread(chosen).catch(() => null) : {};
    if (!words) throw Object.assign(lost(app), {cause: error});
    const landed = chosen.filter(f => words[f.key] !== undefined && !same(words[f.key], f.now));
    if (landed.length) { sent = receiptOf(item, landed, receipt, now, o.extra); return words; }
    await after(() => o.records.keep(item.id, receipt));
    throw error;
  });
  await after(() => o.records.keep(item.id, {...sent, status: 'sent'}));
  await o.records.logged(sent, 'fix');
  const ignored = notTaken(saved, chosen);
  const left = ['title', 'description'].filter(k => item['after_' + k] && !fields.some(f => f.kind === k && (chosen.includes(f) || same(f.now, f.next))));
  return {...o.extra.shown, ...(o.next ? {next: 'Saved in ' + app + '. ' + o.next} : {}), ignored, left,
    action_recorded: !ignored.length && !left.length && await finish('Sent to ' + app + ' on ' + today() + '.' + (o.next ? ' ' + o.next : ''))};
}
const canUndo = (app, receipt) => {
  if (!receipt?.fields?.length) throw new Halt(409, 'Citebase did not keep the old words of this change. Change it in ' + app + ' by hand.');
  if (receipt.status === 'undone') throw new Halt(409, 'The old words were already put back.');
};
/** The look before Undo and, with send, Undo itself. o: {app, receipt, records, work, ready, write} as above and page: {now, live}, null when it is gone. */
async function undo(o, body, send) {
  const {app, receipt, page} = o;
  if (!page) throw new Halt(409, 'This page is no longer in ' + app + '. Nothing was changed.');
  const view = undoView(receipt, page.now, {live: page.live});
  if (!send) return view;
  agreed(view, body);
  if (!view.already) {
    await o.ready?.();
    const back = receipt.fields.filter(f => !same(page.now[f.key], f.before)).map(f => ({...f, next: f.before}));
    const saved = await handOver(app, () => o.write(back)).catch(async error => {
      if (error.more?.lost) throw error;
      const words = o.reread ? await o.reread(back).catch(() => null) : {};
      if (!words) throw Object.assign(lost(app), {cause: error});
      if (back.some(f => words[f.key] !== undefined && !same(words[f.key], page.now[f.key]))) return words;
      throw error;
    });
    const ignored = notTaken(saved, back);
    if (ignored.length) return {undone: false, ignored, action_recorded: false};
  }
  await after(() => o.records.keep(receipt.action_id, {...receipt, status: 'undone', undone_at: new Date().toISOString()}));
  await o.records.logged(receipt, 'undo');
  return {undone: true, ...(o.next && !view.already ? {next: 'The old words are back in ' + app + '. ' + o.next} : {}), ignored: [], action_recorded: await after(() => reopen(o.work, receipt, 'The old words were put back in ' + app + ' on ' + today() + '.'))};
}

// A new draft that is on its way: a second press waits this long for the first answer. A site's clock may be this wrong.
const SENDING_MS = 60 * 1000, CLOCK_MS = 10 * 60 * 1000;
/** Makes one new thing (a draft, an article) once. o: {app, prior: its note, done: the prior one was made, send, again, exists(), search(since),
 *  ready(), note(value), make()}. Returns {first}, {found}, {made} or, when only looking, {}. */
async function once(o) {
  if (o.done && !(o.send && o.again)) {
    const there = await o.exists();
    if (there) return {first: there};
  } else if (o.prior?.attempt && !o.done) {
    // An earlier send got no answer. It may be there: the same title and text, made since then.
    const since = Date.parse(o.prior.attempt);
    if (o.send && !o.prior.lost && Date.now() - since < SENDING_MS) throw new Halt(409, 'This is being sent right now. Look again in a minute.');
    const found = await o.search(since - CLOCK_MS);
    if (found) return {found};
  }
  if (!o.send) return {};
  const make = await o.ready?.();
  // The attempt is noted first, so a send without an answer is looked for before it is repeated.
  const attempt = {attempt: new Date().toISOString()};
  await o.note(attempt);
  return {made: await handOver(o.app, () => o.make(make)).catch(async error => { await after(() => o.note(error.more?.lost ? {...attempt, lost: true} : {})); throw error; })};
}

module.exports = {plain, same, words, stillSays, stamp, Halt, busy, lost, look, refused, handOver, after, reopen, today, undoable, records, fix, canUndo, undo, once};
