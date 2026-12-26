'use strict';
// "Open in Google Docs" for Citebase drafts, with the user's own drive.file grant (non-sensitive: Citebase can
// only open the docs it created). Copying writes one draft into a doc: title, headings, lists, links, bold and slanted
// words, tables and pictures. Copying again replaces the same doc's text. Bringing back reads the doc as a draft.
// Emails are plain text: their lines go over and come back one by one, without any formatting.
// Neither way replaces words the other side has not seen: it answers with both texts, and the person says which one to
// keep. Doc text is data: it is only stored and checked by Citebase, never acted on.
const crypto = require('node:crypto');
const {toRequests, fromDoc, tableSteps, pictureSteps, leftBefore, leftAfter, settled, titleLine, tabOf, FORMAT} = require('./google-doc-text');
const {say, nothingChanged, passing, gone, plainly, twice} = require('./google-busy');
const DOCS = 'https://docs.googleapis.com/v1/documents';
const DOC_ID = /^[A-Za-z0-9_-]{20,128}$/;
const READ = '?includeTabsContent=true&fields=documentId,revisionId,title,tabs(tabProperties(tabId),childTabs(tabProperties(tabId)),documentTab(body,lists,inlineObjects))';

/* ---------- talking to Google ---------- */
// The same doc gives the same print, whatever else Google changes about it. Addresses of pictures change every half hour.
function printOf(doc) {
  const sorted = value => Array.isArray(value) ? value.map(sorted) : value && typeof value === 'object'
    ? Object.fromEntries(Object.keys(value).filter(key => key !== 'contentUri').sort().map(key => [key, sorted(value[key])])) : value;
  const tab = tabOf(doc);
  return crypto.createHash('sha256').update(JSON.stringify(sorted([tab.body, tab.lists, tab.inlineObjects]))).digest('hex');
}
const open = (google, id) => twice(() => google(DOCS + '/' + id + READ));
const send = (google, id, requests, revision) => google(DOCS + '/' + id + ':batchUpdate', {requests, ...(revision ? {writeControl: {requiredRevisionId: revision}} : {})});
const range = (startIndex, endIndex) => ({startIndex, endIndex});
const endOf = doc => tabOf(doc).body?.content?.at(-1)?.endIndex || 1;

// Fills the tables and puts the pictures in. What Google does not take stays readable: a table as lines, a picture as a link.
async function finish(google, id, tables, hasPictures) {
  try {
    if (tables.length) {
      const doc = await open(google, id), steps = tableSteps(doc, tables);
      if (steps.length) await send(google, id, steps, doc.revisionId);
    }
    if (hasPictures) {
      const doc = await open(google, id), steps = pictureSteps(doc);
      if (!steps.length) return;
      try { await send(google, id, steps.flat(), doc.revisionId); }
      catch (error) {
        if (error?.status !== 400) throw error;
        // One picture Google cannot fetch refuses them all, so each one is asked for by itself.
        for (const step of steps) { try { await send(google, id, step); } catch (one) { if (one?.status !== 400) throw one; } }
      }
    }
  } catch { /* the words are all there; the page is told what still waits (see leftAfter) */ }
}

/* ---------- the two buttons ---------- */
function target(body) {
  const kind = body?.kind, id = body?.id;
  if (!['content', 'outreach'].includes(kind) || typeof id !== 'string' || !/^[A-Za-z0-9-]{3,80}$/.test(id)) throw say('Choose a saved draft.');
  return {kind, id};
}
// The draft with its link. A step of Citebase's own that got no answer changed nothing yet.
async function source(work, which) {
  let found;
  try { found = await twice(() => work('doc_draft_get', which)); }
  catch (error) { throw passing(error) ? nothingChanged('Citebase') : error; }
  const link = DOC_ID.test(found.google_doc?.doc_id || '') ? found.google_doc : null, known = link && (link.imported_revision ?? link.exported_revision);
  return {draft: found.draft, link, plain: which.kind === 'outreach', draftChanged: found.draft_changed ?? (!!link && known !== found.draft.revision)};
}
async function opened(google, link, plain, before) {
  const doc = await open(google, link.doc_id), print = printOf(doc);
  return {doc, print, read: fromDoc(doc, {before, plain, format: link.doc_format || 1}),
    changed: !(link.doc_revision || link.doc_print) ? null : !(doc.revisionId && doc.revisionId === link.doc_revision) && print !== link.doc_print};
}
// The last look before something is written. An answer that does not come is Citebase's own service, not Google.
const stillAllowed = check => check().catch(error => { throw passing(error) ? nothingChanged('Citebase') : error; });
const seenBy = (seen, draft, print) => !!seen && seen.draft === draft.revision && seen.doc === print;
const stampOf = (doc, print, format = FORMAT) => ({doc_format: format, ...(doc.revisionId ? {doc_revision: doc.revisionId} : {}), doc_print: print});

// What the page shows before anything is changed: both texts, what stays behind, and a stamp of what was looked at.
function question(direction, {draft, here, both, left, draftChanged, seen}) {
  return {ask: direction, draft_changed: draftChanged, doc_changed: here ? here.changed : false, both, left, again: !!seen,
    seen: {draft: draft.revision, doc: here ? here.print : null},
    draft: {title: draft.title, text: draft.body}, doc: both ? {title: here.read.title || draft.title, text: here.read.text, left: here.read.left} : null};
}

async function exportDraft(body, {work, google, requireActive}) {
  const which = target(body), {draft, link, plain, draftChanged} = await source(work, which);
  const wrote = toRequests(draft.title, draft.body, {plain}), wanted = settled(draft.body, plain);
  const {left, refused, pictures} = plain ? {left: [], refused: 0, pictures: 0} : leftBefore(draft.body);
  let here = null, replaced = null, lost = false;
  if (link) {
    try { here = await opened(google, link, plain, draft.body); }
    catch (error) { if (!gone(error)) throw plainly(error); lost = true; }
  }
  const same = here && here.read.text === wanted && (here.read.title || '') === titleLine(draft.title);
  if (same && !here.read.waiting && link.doc_format === FORMAT) {
    const extra = here.read.left.length ? {doc_format: FORMAT} : stampOf(here.doc, here.print);
    const {url, google_doc} = await remember({work, which, draft, id: link.doc_id, extra, link});
    return {exported: true, same: true, new_doc: false, left: [], url, google_doc};
  }
  const empty = here && !here.read.text && !here.read.left.length, overwrites = here && !empty && here.changed !== false && !(same && !here.read.left.length);
  if ((overwrites || left.length) && !seenBy(body.seen, draft, here ? here.print : null)) return question('export', {draft, here, both: !!overwrites, left, draftChanged, seen: body.seen});
  if (overwrites && !same && here.read.text && !here.read.tooLong) replaced = {replaced_title: (here.read.title || draft.title).slice(0, 200), replaced_text: here.read.text};
  await stillAllowed(requireActive);
  const id = here ? link.doc_id : await made(google, work, which, draft, plain);
  const fresh = await written(google, id, here?.doc, wrote.requests, doc => fromDoc(doc, {before: draft.body, plain}).text === wanted);
  if (fresh === 'changed') return exportDraft({...body, seen: undefined}, {work, google, requireActive});
  await finish(google, id, wrote.tables, pictures > 0);
  // Read once more: what stands there now is what a later change is compared with.
  const after = await open(google, id).catch(() => null), read = after && fromDoc(after, {before: draft.body, plain});
  const extra = read && read.text === wanted ? stampOf(after, printOf(after)) : {doc_format: FORMAT};
  const {noted, ...saved} = await remember({work, which, draft, id, extra: {...extra, ...replaced}, link});
  const notKept = noted ? [] : [replaced && 'The earlier text of your Google Doc could not be kept in Citebase. Google Docs still has it: File, Version history.',
    !here && 'Citebase could not save the link to this doc. Keep the link yourself: the next copy may make a new doc.'].filter(Boolean);
  return {exported: true, new_doc: !here, replaces_lost: lost, left: [...leftAfter(after, wrote.tables, refused), ...notKept], ...saved};
}
// Notes in the project which doc belongs to the draft and what it looked like. When that note gets lost, the next press
// finds the doc as it is and notes it again, so the copy itself is not called a failure.
async function remember({work, which, draft, id, extra, link}) {
  const url = 'https://docs.google.com/document/d/' + id + '/edit';
  try {
    const saved = await twice(() => work('doc_link_save', {...which, doc_id: id, exported_revision: draft.revision, ...extra}));
    return {noted: true, url: saved.google_doc.url, google_doc: saved.google_doc};
  } catch (error) {
    if (!passing(error)) throw error;
    return {url, google_doc: {...(link || {}), doc_id: id, url}};
  }
}
// A new doc is linked before anything is written into it: whatever happens next, a second press finds this one.
async function made(google, work, which, draft, plain) {
  const title = (titleLine(draft.title) || 'Citebase draft').slice(0, 200);
  let doc;
  try { doc = await google(DOCS, {title}); }
  catch (error) {
    if (error?.status) throw plainly(error);
    throw say('We don’t know if Google made the doc. Look in your Google Drive before you try again.', {unsure: true,
      look: {url: 'https://drive.google.com/drive/search?q=' + encodeURIComponent(title), label: 'Look in Google Drive'}});
  }
  if (!DOC_ID.test(doc?.documentId || '')) throw nothingChanged();
  await remember({work, which, draft, id: doc.documentId, extra: {doc_format: FORMAT, ...(doc.revisionId ? {doc_revision: doc.revisionId} : {})}, link: null});
  return doc.documentId;
}
// One step for the whole text. Google refuses it when somebody changed the doc after `doc` was read ('changed').
// When the answer is lost, the doc itself says whether the text arrived.
async function written(google, id, doc, requests, arrived) {
  const end = doc ? endOf(doc) : 1, clear = end > 2 ? [{deleteContentRange: {range: range(1, end - 1)}}] : [];
  let tries = 0, before = doc?.revisionId;
  for (;;) {
    try { await send(google, id, [...clear, ...requests], before); return 'written'; }
    catch (error) {
      const there = await open(google, id).catch(() => null);
      if (there && arrived(there)) return 'written';
      const moved = there && before && there.revisionId !== before, blank = there && !doc && !fromDoc(there).text;
      if (error?.status === 400) { if (doc && moved) return 'changed'; throw say('Google did not accept this draft. Nothing was changed.'); }
      if (!passing(error)) throw plainly(error);
      if (!there && !error.status) throw say('We don’t know if the text arrived in your Google Doc.', {unsure: true});
      if (doc && moved) return 'changed';
      if (tries++ || !there || !(before || blank)) throw doc ? nothingChanged() : say('Google is not answering. Your new Google Doc is still empty. Press Update Google Doc in a minute.', {status: 503, google_doc: {doc_id: id, url: 'https://docs.google.com/document/d/' + id + '/edit'}});
    }
  }
}

async function importDraft(body, {work, google, requireActive}) {
  const which = target(body), {draft, link, plain, draftChanged} = await source(work, which), keep = body.keep;
  if (keep !== undefined && !['google_doc', 'draft'].includes(keep)) throw say('Choose which text to keep: the Google Doc or the Citebase draft.');
  if (!link) throw say('Open this draft in Google Docs first.');
  let here;
  try { here = await opened(google, link, plain, draft.body); }
  catch (error) { throw gone(error) ? say('This Google Doc is gone, or it belongs to another Google account. Open the draft in Google Docs again.', {gone: true}) : plainly(error); }
  const {read, doc, print} = here, title = read.title || draft.title;
  if (!read.text) throw say(read.left.length ? 'The Google Doc has no text that can come along. ' + read.left.join(' ') : 'The Google Doc is empty. Nothing was brought back.');
  if (read.tooLong) throw say('This Google Doc is too long to bring back. Shorten it to under 60,000 characters.');
  if (read.text === settled(draft.body, plain) && title === titleLine(draft.title)) return {imported: false, same: true, left: read.left, draft};
  if ((draftChanged || read.left.length) && !seenBy(body.seen, draft, print)) return question('import', {draft, here, both: draftChanged, left: read.left, draftChanged, seen: body.seen});
  if (draftChanged && !keep) return question('import', {draft, here, both: true, left: read.left, draftChanged});
  await stillAllowed(requireActive);
  // Things that stay behind are only in the doc: it is not noted as read, so a later copy asks before it replaces them.
  const stamp = read.left.length ? {} : stampOf(doc, print, link.doc_format || 1);
  const payload = {...which, doc_id: link.doc_id, title, text: read.text, expected_revision: draft.revision, ...(keep ? {keep} : {}), ...stamp};
  const result = await imported(work, which, payload, draft);
  return {imported: keep !== 'draft', kept: keep || 'google_doc', edited_in: 'google_docs', left: read.left, checks: result.checks, draft: result.draft, google_doc: result.google_doc || result.draft?.google_doc};
}
async function imported(work, which, sent, draft) {
  try { return await work('doc_import_save', sent); }
  catch (error) {
    if (!passing(error)) throw error;
    const now = await twice(() => work('doc_draft_get', which)).catch(() => null);
    if (!now) throw say('We don’t know if your edits arrived in Citebase.', {unsure: true});
    if (sent.keep !== 'draft' && now.draft.title === sent.title && now.draft.body === sent.text) return {...now, checks: now.draft.checks};
    if (now.draft.revision === draft.revision) throw nothingChanged('Citebase');
    throw say('This draft was changed a moment ago. Press Bring back edits again.');
  }
}
async function docsAction(body, deps) {
  if (body.action === 'export') return exportDraft(body, deps);
  if (body.action === 'import') return importDraft(body, deps);
  throw say('Unknown Google Docs step.');
}
module.exports = {docsAction, printOf};
