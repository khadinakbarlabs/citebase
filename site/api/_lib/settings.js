'use strict';
// The dashboard look settings of one Apify account: accent, spacing, view and which blocks or cards are put away.
// One small record in a Restricted store in the visitor's own account. The newest change wins.
const {createHash} = require('node:crypto');
const STORE = 'citebase-dashboard-settings';
const RECORD = 'look-v1';
const CHOICES = {accent:['violet','blue','teal','rose','graphite'], density:['comfortable','compact'],
  projects:['cards','table'], view:['simple','full']};
const SWITCHES = ['tips','viewAsked'];
const PROJECT_LISTS = ['setupHidden','resultSeen'];
const BLOCKS = ['journey','charts'];
const FIELDS = [...Object.keys(CHOICES), ...SWITCHES, ...PROJECT_LISTS, 'hide'];
const SLUG = /^[a-z0-9][a-z0-9-]{1,39}$/;
const MAX_PROJECTS = 200;

function listOf(value, allowed, limit) {
  return Array.isArray(value) && value.length <= limit && new Set(value).size === value.length &&
    value.every(item => typeof item === 'string' && allowed(item));
}
function checkedPrefs(prefs) {
  const valid = prefs && typeof prefs === 'object' && !Array.isArray(prefs) &&
    Object.keys(prefs).length === FIELDS.length && FIELDS.every(key => Object.hasOwn(prefs, key)) &&
    Object.entries(CHOICES).every(([key, values]) => values.includes(prefs[key])) &&
    SWITCHES.every(key => typeof prefs[key] === 'boolean') &&
    PROJECT_LISTS.every(key => listOf(prefs[key], item => SLUG.test(item), MAX_PROJECTS)) &&
    listOf(prefs.hide, item => BLOCKS.includes(item), BLOCKS.length);
  if (!valid) throw Error('These look settings are not recognised.');
  return Object.fromEntries(FIELDS.map(key => [key, prefs[key]]));
}
function checkedInput(args, now) {
  if (Object.keys(args).some(key => !['account','prefs','changed_at'].includes(key)) ||
      typeof args.account !== 'string' || !Number.isSafeInteger(args.changed_at) || args.changed_at < 0) {
    throw Error('These look settings are not recognised.');
  }
  // A clock that runs ahead must not lock out later changes from other devices.
  return {account:args.account, prefs:checkedPrefs(args.prefs), changed_at:Math.min(args.changed_at, now)};
}
function saved(row) {
  if (!row) return null;
  try { return Number.isSafeInteger(row.changed_at) ? {prefs:checkedPrefs(row.prefs), changed_at:row.changed_at} : null; }
  catch { return null; }  // An unreadable record is treated as "nothing saved" and replaced by the next change.
}
function owned(store, owner) {
  return store && store.userId===owner && typeof store.id==='string' && /^[a-zA-Z0-9]{5,80}$/.test(store.id);
}
async function settingsStore(me, write, api) {
  const named = 'key-value-stores/'+me.username+'~'+STORE;
  let store = await api(named);
  if (!store && !write) return null;
  if (!store) {
    // Restrict a fresh container before its first record, the same way the billing balance does.
    const fresh = await api('key-value-stores', {method:'POST'});
    if (!owned(fresh, me.id) || fresh.name) throw Error('Could not prepare private settings storage.');
    try { await api('key-value-stores/'+fresh.id, {method:'PUT', body:{name:STORE, generalAccess:'RESTRICTED'}}); }
    catch { /* A concurrent first save may already have claimed the name. Verify the winner below. */ }
    store = await api(named);
  }
  if (!owned(store, me.id) || store.name!==STORE || store.generalAccess!=='RESTRICTED') {
    throw Error('The Citebase settings store must be Restricted in this Apify account.');
  }
  return 'key-value-stores/'+store.id+'/records/'+RECORD;
}

async function accountSettings(tool, args, api) {
  const write = tool==='dashboard_settings_save';
  if (!args || (!write && (tool!=='dashboard_settings_read' || Object.keys(args).length))) throw Error('Invalid settings request.');
  const change = write ? checkedInput(args, Date.now()) : null;
  const me = await api('users/me');
  if (!me?.id || !/^[a-zA-Z0-9_.-]+$/.test(me.username || '')) throw Error('Could not verify the account.');
  // A short tag tells the browser whose settings it holds, without keeping the account id there.
  const account = createHash('sha256').update('citebase-settings:'+me.id).digest('hex').slice(0,16);
  if (write && change.account !== account) throw Error('These settings belong to another account.');
  const record = await settingsStore(me, write, api);
  const current = record ? saved(await api(record)) : null;
  if (!write) return {account, settings:current};
  if (current && current.changed_at > change.changed_at) return {account, saved:false, settings:current};
  const settings = {prefs:change.prefs, changed_at:change.changed_at};
  await api(record, {method:'PUT', body:settings});
  return {account, saved:true, settings};
}
module.exports = {accountSettings};
