'use strict';
// Pure rules for a GitHub change set: which paths may change, size caps, secret checks,
// approved title/description edits and the pull request text. No network access here.
const crypto = require('node:crypto');

const LIMITS = {files: 25, fileBytes: 256 * 1024, totalBytes: 1024 * 1024, path: 200, searchBytes: 300 * 1024, candidates: 12};
// New files: page and site files only. Build, deploy and CI files are never written.
const NEW_EXT = new Set(['html', 'htm', 'md', 'mdx', 'markdown', 'txt', 'xml', 'astro', 'njk', 'liquid', 'hbs', 'vue', 'svelte']);
// Existing files that may hold a page title or description (literal text replacement only).
const EDIT_EXT = new Set([...NEW_EXT, 'jsx', 'tsx', 'js', 'ts', 'mjs', 'yml', 'yaml', 'toml', 'json']);
const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'out', '.next', '.nuxt', '.output', '.svelte-kit', 'vendor', 'coverage', '.vercel', '.cache']);
const BLOCKED_NAME = /^(package(-lock)?\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|vercel\.json|netlify\.toml|wrangler\.toml|dockerfile|makefile|procfile|codeowners|\.env.*|\.git.*|.*\.config\.[a-z]+|tsconfig.*\.json|_headers|_redirects|\.htaccess|web\.config)$/i;
const SITE_FILES = /^\/(robots\.txt|llms\.txt|llms-full\.txt|sitemap(-[a-z0-9-]{1,40})?\.xml)$/;
const SECRETS = [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, /\bgh[pousr]_[A-Za-z0-9]{30,}/, /\bgithub_pat_[A-Za-z0-9_]{20,}/,
  /\bAKIA[0-9A-Z]{16}\b/, /\bsk-(?:live|test|proj|ant)[-_][A-Za-z0-9_-]{16,}/, /\bxox[abprs]-[A-Za-z0-9-]{10,}/,
  /\bapify_api_[A-Za-z0-9]{20,}/, /\bAIza[0-9A-Za-z_-]{35}\b/, /\b(?:password|passwd|secret|api[_-]?key|access[_-]?token)\s*[:=]\s*["'][^"'\s]{8,}["']/i];

const ext = path => (/\.([a-z0-9]+)$/i.exec(path) || [])[1]?.toLowerCase() || '';
const sha = text => crypto.createHash('sha256').update(text).digest('hex');
const escapeHtml = text => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/** Returns a plain reason when a repository path may not be written, otherwise null. */
function pathProblem(path, {forNew = true} = {}) {
  if (typeof path !== 'string' || !path || path.length > LIMITS.path || path !== path.normalize('NFC')) return 'The file name is missing or too long.';
  if (!/^[A-Za-z0-9._\-/]+$/.test(path) || path.startsWith('/') || path.endsWith('/') || path.includes('//')) return 'Use a plain file path inside the repository.';
  const parts = path.split('/');
  if (parts.some(p => p === '.' || p === '..')) return 'The path must stay inside the repository.';
  if (parts.slice(0, -1).some(p => (p.startsWith('.') && p !== '.well-known') || SKIP_DIRS.has(p.toLowerCase()))) return 'Citebase does not change hidden, build or workflow folders.';
  const name = parts[parts.length - 1];
  if (name.startsWith('.') || BLOCKED_NAME.test(name)) return 'Citebase does not change settings, build or deploy files.';
  if (!(forNew ? NEW_EXT : EDIT_EXT).has(ext(name))) return 'Citebase only writes page and site files (for example .html, .md, .txt or .xml).';
  return null;
}

/** True when text looks like it holds a credential, or repeats one of this deployment's own secrets. */
function hasSecret(text, env = process.env) {
  if (SECRETS.some(rule => rule.test(text))) return true;
  return Object.entries(env).some(([name, value]) => /^CITEBASE_.*(SECRET|KEY|TOKEN)/.test(name) && typeof value === 'string' &&
    value.trim().length >= 12 && text.includes(value.trim()));
}

/** The folder whose files are served at the website root (where robots.txt lives). */
function webRoot(paths) {
  const set = new Set(paths);
  for (const dir of ['', 'public/', 'static/', 'docs/', 'site/', 'src/', 'www/']) {
    if (set.has(dir + 'robots.txt') || set.has(dir + 'sitemap.xml') || set.has(dir + 'favicon.ico')) return dir;
  }
  const config = name => paths.some(p => new RegExp('^' + name + '\\.config\\.(js|mjs|cjs|ts)$').test(p));
  if (config('next') || config('astro') || config('vite') || config('nuxt') || config('remix')) return 'public/';
  if (config('svelte') || config('gatsby') || set.has('hugo.toml') || set.has('hugo.yaml')) return 'static/';
  if (set.has('_config.yml') || set.has('index.html')) return '';
  return set.has('public/index.html') ? 'public/' : '';
}

/**
 * Turns the requested files into exact repository writes.
 * Kinds: `page` (repo path), `site_file` (a root file such as /robots.txt), `indexnow_key` (the IndexNow key file).
 */
function normalizeFiles(input, root, env) {
  const files = [], errors = [];
  if (input == null) return {files, errors};
  if (!Array.isArray(input) || input.length > LIMITS.files) return {files, errors: ['Send at most ' + LIMITS.files + ' files at a time.']};
  let total = 0;
  const seen = new Set();
  for (const item of input) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) { errors.push('A file entry is unreadable.'); continue; }
    const label = String(item.path || item.public_path || 'IndexNow key').slice(0, 120);
    let path, content = item.content;
    if (item.kind === 'indexnow_key') {
      if (typeof item.key !== 'string' || !/^[A-Za-z0-9-]{8,128}$/.test(item.key)) { errors.push('The IndexNow key is not valid.'); continue; }
      path = root + item.key + '.txt'; content = item.key;
    } else if (item.kind === 'site_file') {
      if (typeof item.public_path !== 'string' || !SITE_FILES.test(item.public_path)) { errors.push(label + ': only robots.txt, sitemap and llms.txt files are written at the site root.'); continue; }
      path = root + item.public_path.slice(1);
    } else if (item.kind === 'page') {
      path = item.path;
    } else { errors.push(label + ': unknown file type.'); continue; }
    const problem = pathProblem(path);
    if (problem) { errors.push(label + ': ' + problem); continue; }
    if (typeof content !== 'string' || !content.trim() || content.includes('\u0000')) { errors.push(label + ': the file is empty.'); continue; }
    const bytes = Buffer.byteLength(content);
    if (bytes > LIMITS.fileBytes) { errors.push(label + ': the file is larger than 256 KB.'); continue; }
    if (hasSecret(content, env)) { errors.push(label + ': this file looks like it contains a password or key. Remove it first.'); continue; }
    if (seen.has(path.toLowerCase())) { errors.push(label + ': this file is listed twice.'); continue; }
    total += bytes; seen.add(path.toLowerCase());
    files.push({path, content, kind: item.kind, note: typeof item.note === 'string' ? item.note.slice(0, 200) : ''});
  }
  if (total > LIMITS.totalBytes) return {files: [], errors: [...errors, 'All files together must stay under 1 MB.']};
  return {files, errors};
}

/** Approved actions only: approved status, a recorded approval, a page on this website and new copy. */
function approvedEdits(actions, site) {
  const host = h => h.toLowerCase().replace(/^www\./, '');
  let siteHost;
  try { siteHost = host(new URL(site.includes('://') ? site : 'https://' + site).hostname); } catch { return []; }
  return (Array.isArray(actions) ? actions : []).filter(a => {
    if (!a || a.status !== 'approved' || !a.approval_revision || !(a.after_title || a.after_description)) return false;
    try { const u = new URL(a.page_url); return /^https?:$/.test(u.protocol) && host(u.hostname) === siteHost; } catch { return false; }
  });
}

/** Up to 12 repository files most likely to hold the head of this page. */
function candidates(entries, pageUrl) {
  let segments;
  try { segments = decodeURIComponent(new URL(pageUrl).pathname).toLowerCase().split('/').filter(Boolean).map(s => s.replace(/\.[a-z0-9]+$/, '')); }
  catch { return []; }
  const last = segments[segments.length - 1] || '';
  const scored = [];
  for (const e of entries) {
    if (e.type !== 'blob' || !(e.size <= LIMITS.searchBytes) || pathProblem(e.path, {forNew: false})) continue;
    const lower = e.path.toLowerCase(), parts = lower.split('/'), stem = parts[parts.length - 1].replace(/\.[a-z0-9.]+$/, '');
    let score = 0;
    for (const s of segments) if (parts.some(p => p.replace(/\.[a-z0-9.]+$/, '') === s)) score += 3;
    if (last && stem === last) score += 2;
    if (!segments.length && ['index', 'page', 'home', '+page', '_index'].includes(stem) && parts.length <= 4) score += 3;
    if (['layout', '+layout', 'head', 'seo', 'meta', '_app', '_document', 'base', 'baseof', 'default', 'basehead', 'header'].includes(stem)) score += 1;
    if (score) scored.push({path: e.path, score, depth: parts.length});
  }
  return scored.sort((a, b) => b.score - a.score || a.depth - b.depth || a.path.localeCompare(b.path)).slice(0, LIMITS.candidates).map(s => s.path);
}

// The text sits in a <title> tag, a title/description meta tag, or a `title:` / `title=` value.
function headSpot(content, i, len, word) {
  const before = content.slice(Math.max(0, i - 160), i), after = content.slice(i + len, i + len + 160);
  const meta = '(?:name|property)\\s*=\\s*["\'](?:og:|twitter:)?' + word + '["\']';
  return (word === 'title' && /<title[^>]*>\s*$/i.test(before)) ||
    new RegExp(meta + '[^<>]*content\\s*=\\s*["\']\\s*$', 'i').test(before) ||
    (/content\s*=\s*["']\s*$/i.test(before) && new RegExp('^\\s*["\'][^<>]*' + meta, 'i').test(after)) ||
    new RegExp('(?:^|[\\s{,(])["\']?' + word + '["\']?\\s*[:=]\\s*\\{?\\s*["\'`]?\\s*$', 'i').test(before);
}

function find(content, needle, word) {
  const out = [];
  for (let i = content.indexOf(needle); i >= 0; i = content.indexOf(needle, i + needle.length)) {
    if (headSpot(content, i, needle.length, word)) out.push(i);
  }
  return out;
}

/**
 * Applies one approved field change by literal replacement, only when every match sits in one file
 * next to the word "title" or "description" (the <title> tag, meta tags or front matter).
 */
function replaceField(sources, field, before, after) {
  const word = field === 'title' ? 'title' : 'description';
  if (typeof before !== 'string' || before.trim().length < 3) return {reason: 'The current ' + word + ' was not saved, so Citebase cannot find it in the code safely.'};
  const forms = [before, escapeHtml(before)].filter((v, i, all) => all.indexOf(v) === i);
  const hits = [];
  for (const [path, content] of sources) {
    for (const form of forms) { const at = find(content, form, word); if (at.length) hits.push({path, form, at}); }
  }
  const paths = [...new Set(hits.map(h => h.path))];
  if (!paths.length) return {reason: 'Citebase could not find the current ' + word + ' in the website code.'};
  if (paths.length > 1) return {reason: 'The current ' + word + ' appears in more than one file, so it needs a hand edit.'};
  const escaped = hits.some(h => h.form !== before);
  if (!escaped && /[<>"'`{}\\\n\r]/.test(after)) return {reason: 'The new ' + word + ' has special characters, so it needs a hand edit.'};
  const value = escaped ? escapeHtml(after) : after;
  let content = sources.get(paths[0]);
  const spots = hits.flatMap(h => h.at.map(i => ({i, len: h.form.length}))).sort((a, b) => b.i - a.i);
  for (const s of spots) content = content.slice(0, s.i) + value + content.slice(s.i + s.len);
  return {path: paths[0], content};
}

/** Builds the edits for approved actions on top of the fetched sources. Never mutates its inputs. */
function metaEdits(actions, sourcesFor) {
  const changed = new Map(), applied = [], skipped = [];
  for (const action of actions) {
    const sources = new Map([...sourcesFor(action)].map(([p, c]) => [p, changed.get(p) ?? c]));
    for (const field of ['title', 'description']) {
      const after = action['after_' + field];
      if (!after || after === action['before_' + field]) continue;
      const result = replaceField(sources, field, action['before_' + field], after);
      if (result.reason) { skipped.push({action_id: action.id, title: action.title, page_url: action.page_url, field, reason: result.reason}); continue; }
      changed.set(result.path, result.content); sources.set(result.path, result.content);
      applied.push({action_id: action.id, revision: action.revision, title: action.title, page_url: action.page_url, field,
        path: result.path, before: action['before_' + field], after});
    }
  }
  return {changed, applied, skipped};
}

/** A short fingerprint of exactly what will be written. Publishing needs the same fingerprint the visitor reviewed. */
function digest(plan) {
  return sha(JSON.stringify({repo: plan.repo, base: plan.base, files: plan.files.map(f => [f.path, f.change, sha(f.content)]),
    actions: plan.applied.map(a => [a.action_id, a.revision, a.field])})).slice(0, 32);
}

const quiet = text => String(text).replace(/@/g, '@​').replace(/\r?\n/g, ' ').slice(0, 300);

function prText(plan, {login, site, day}) {
  const lines = ['## Website updates from Citebase', '',
    'These changes were reviewed and approved in Citebase' + (login ? ' by ' + quiet(login) : '') + ' on ' + day + ' for ' + quiet(site) + '.',
    'Nothing goes live until this pull request is merged. Please check the preview or the changed files first.', '', '### What changed'];
  for (const a of plan.applied) {
    lines.push('- Page ' + a.field + ' for ' + quiet(a.page_url) + ' in `' + a.path + '`', '  - Before: ' + quiet(a.before), '  - After: ' + quiet(a.after));
  }
  for (const f of plan.files.filter(f => f.kind)) {
    const what = f.kind === 'indexnow_key' ? 'IndexNow key file (lets search engines confirm update pings come from this site)' : f.note ? quiet(f.note) : f.kind === 'site_file' ? 'Site file' : 'Page';
    lines.push('- ' + (f.change === 'add' ? 'Added' : 'Replaced') + ' `' + f.path + '`: ' + what);
  }
  if (plan.skipped.length) {
    lines.push('', '### Not changed (needs a hand edit)');
    for (const s of plan.skipped) lines.push('- ' + quiet(s.title || s.page_url) + ' (' + s.field + '): ' + quiet(s.reason));
  }
  lines.push('', '---', '_Opened by Citebase on a new branch. Merge to publish, or close to discard._');
  return {title: 'Citebase: SEO updates (' + plan.files.length + (plan.files.length === 1 ? ' file' : ' files') + ')', body: lines.join('\n').slice(0, 60000)};
}

module.exports = {LIMITS, pathProblem, hasSecret, webRoot, normalizeFiles, approvedEdits, candidates, replaceField, metaEdits, digest, prText, escapeHtml, sha};
