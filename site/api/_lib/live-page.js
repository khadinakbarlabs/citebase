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

module.exports = {plain, same, words, stillSays, stamp, Halt, busy, lost, look, refused, handOver, after, reopen, today,
  fixView, undoView, agreed, receiptOf, undoable};
