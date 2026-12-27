'use strict';
// GitHub repository steps: list the repositories the app may use, build a reviewed change plan,
// and publish it as ONE commit on a NEW branch with a pull request. The default branch is never written.
const changes = require('./github-changes');
const outside = require('./live-page');

const REPO_NAME = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
const PAGE_SIZE = 100, MAX_PAGES = 10;
const MAX_FETCHED = 40;

class PlanError extends Error {
  constructor(message, status = 409) { super(message); this.status = status; }
}
const repoPath = name => { if (!REPO_NAME.test(name)) throw new PlanError('Choose the repository again.'); return '/repos/' + name; };
const refPath = branch => branch.split('/').map(encodeURIComponent).join('/');
const hostOf = value => { try { return new URL(value.includes('://') ? value : 'https://' + value).hostname.toLowerCase().replace(/^www\./, ''); } catch { return ''; } };

/** Repositories this person can reach through installations of THIS app only, page by page. not_shown: how many are left out. */
async function listRepos(gh, appId) {
  const found = await gh('/user/installations?per_page=100');
  const mine = (found?.installations || []).filter(i => String(i.app_id) === String(appId));
  const lists = await Promise.all(mine.map(async inst => {
    const repos = [];
    let total = 0;
    for (let page = 1; page <= MAX_PAGES; page++) {
      const reply = await gh('/user/installations/' + Number(inst.id) + '/repositories?per_page=' + PAGE_SIZE + (page > 1 ? '&page=' + page : ''));
      const batch = reply?.repositories || [];
      repos.push(...batch.map(r => ({id: r.id, full_name: r.full_name, default_branch: r.default_branch,
        homepage: r.homepage || '', private: Boolean(r.private), installation_id: inst.id, can_write: Boolean(r.permissions?.push)})));
      total = Number(reply?.total_count) || repos.length;
      if (batch.length < PAGE_SIZE || repos.length >= total) break;
    }
    return {repos, not_shown: Math.max(0, total - repos.length)};
  }));
  return {installed: mine.length > 0, repos: lists.flatMap(l => l.repos).filter(r => REPO_NAME.test(r.full_name)),
    not_shown: lists.reduce((sum, l) => sum + l.not_shown, 0)};
}

/** The repository most likely to hold the website: its homepage matches, or its name carries the domain. */
function suggest(repos, site) {
  const host = hostOf(site), label = host.split('.')[0];
  return repos.find(r => host && hostOf(r.homepage) === host)?.id ??
    repos.find(r => host && r.full_name.toLowerCase().split('/')[1] === host)?.id ??
    repos.find(r => label.length > 2 && r.full_name.toLowerCase().split('/')[1].includes(label))?.id ?? null;
}

async function readBlob(gh, name, sha) {
  const blob = await gh(repoPath(name) + '/git/blobs/' + encodeURIComponent(sha));
  if (blob?.encoding !== 'base64' || typeof blob.content !== 'string') return null;
  const text = Buffer.from(blob.content, 'base64').toString('utf8');
  return text.includes('�') || text.includes('\u0000') ? null : text;
}

/** Reads the repository and works out exactly which files would change. Writes nothing. */
async function buildPlan(gh, {repo, site, actions, files: input, env}) {
  const info = await gh(repoPath(repo.full_name));
  if (!info || info.id !== repo.id) throw new PlanError('The saved repository changed. Choose it again in Connections.');
  if (info.archived || info.disabled) throw new PlanError('This repository is archived, so it cannot take changes.');
  if (!info.permissions?.push) throw new PlanError('Your GitHub account cannot write to this repository.', 403);
  const branch = info.default_branch;
  const head = await gh(repoPath(repo.full_name) + '/git/ref/heads/' + refPath(branch));
  const base = head?.object?.sha;
  const commit = base && await gh(repoPath(repo.full_name) + '/git/commits/' + base);
  const tree = commit?.tree?.sha && await gh(repoPath(repo.full_name) + '/git/trees/' + commit.tree.sha + '?recursive=1');
  if (!tree?.tree) throw new PlanError('Citebase could not read this repository.', 502);
  if (tree.truncated) throw new PlanError('This repository is too large for Citebase to change safely.', 413);
  const entries = new Map(tree.tree.map(e => [e.path, e]));
  const root = changes.webRoot([...entries.keys()]);
  const {files: requested, errors} = changes.normalizeFiles(input, root, env);
  const fetched = new Map();
  const read = async path => {
    if (fetched.has(path)) return fetched.get(path);
    if (fetched.size >= MAX_FETCHED) return null;
    const text = await readBlob(gh, repo.full_name, entries.get(path).sha);
    fetched.set(path, text);
    return text;
  };
  const writable = path => {
    const e = entries.get(path);
    if ([...entries.keys()].some(p => p.startsWith(path + '/'))) return 'is a folder in the repository.';
    if (e && (e.type !== 'blob' || e.mode !== '100644')) return 'is a special file (link or program) and is left alone.';
    return null;
  };
  const out = [];
  for (const f of requested) {
    const problem = writable(f.path);
    if (problem) { errors.push(f.path + ' ' + problem); continue; }
    if (entries.has(f.path) && await read(f.path) === f.content) continue; // already up to date
    out.push({...f, change: entries.has(f.path) ? 'update' : 'add'});
  }
  const approved = changes.approvedEdits(actions, site);
  const sources = new Map();
  for (const action of approved) {
    const map = new Map();
    for (const path of changes.candidates(tree.tree, action.page_url)) {
      const text = await read(path);
      if (text != null) map.set(path, text);
    }
    sources.set(action.id, map);
  }
  const meta = changes.metaEdits(approved, action => sources.get(action.id));
  for (const [path, content] of meta.changed) {
    if (out.some(f => f.path === path)) { errors.push(path + ' is changed twice. Remove the extra file and try again.'); continue; }
    const problem = writable(path);
    if (problem) { errors.push(path + ' ' + problem); continue; }
    out.push({path, content, kind: null, note: '', change: 'update'});
  }
  const plan = {repo: {id: repo.id, full_name: repo.full_name}, branch, base, tree: commit.tree.sha, root,
    files: out, applied: meta.applied.filter(a => out.some(f => f.path === a.path)), skipped: meta.skipped, errors};
  return {...plan, digest: changes.digest(plan)};
}

/** The pull request of one branch, or null when GitHub has none. */
async function findPull(gh, name, branch) {
  const list = await gh(repoPath(name) + '/pulls?state=all&per_page=1&head=' + encodeURIComponent(name.split('/')[0] + ':' + branch));
  const pr = Array.isArray(list) ? list[0] : null;
  return Number.isInteger(pr?.number) && typeof pr.html_url === 'string' ? {number: pr.number, url: pr.html_url} : null;
}
const dropBranch = (gh, name, branch) => gh(repoPath(name) + '/git/refs/heads/' + refPath(branch), null, 'DELETE').catch(() => null);

/** One commit on a new branch, then a pull request into the default branch. note() runs before the first thing people can see. */
async function publish(gh, plan, {title, body, branchName, note}) {
  const repo = repoPath(plan.repo.full_name);
  const blobs = [];
  for (const f of plan.files) {
    const blob = await gh(repo + '/git/blobs', {content: f.content, encoding: 'utf-8'});
    blobs.push({path: f.path, mode: '100644', type: 'blob', sha: blob.sha});
  }
  const tree = await gh(repo + '/git/trees', {base_tree: plan.tree, tree: blobs});
  const commit = await gh(repo + '/git/commits', {message: title + '\n\nApproved in Citebase. Opened as a pull request for review.', tree: tree.sha, parents: [plan.base]});
  await note();
  try {
    await gh(repo + '/git/refs', {ref: 'refs/heads/' + branchName, sha: commit.sha});
  } catch (error) { await dropBranch(gh, plan.repo.full_name, branchName); throw error; }
  let pr;
  try { pr = await gh(repo + '/pulls', {title, body, head: branchName, base: plan.branch}); }
  catch (error) {
    if (outside.refused(error)) { await dropBranch(gh, plan.repo.full_name, branchName); throw error; }
  }
  if (Number.isInteger(pr?.number) && typeof pr.html_url === 'string') return {number: pr.number, url: pr.html_url, commit: commit.sha};
  // No answer: GitHub is asked whether the pull request is there before anything is said or undone.
  let found;
  try { found = await findPull(gh, plan.repo.full_name, branchName); } catch { throw outside.lost('GitHub'); }
  if (found) return {...found, commit: commit.sha};
  await dropBranch(gh, plan.repo.full_name, branchName);
  throw outside.busy('GitHub');
}

async function pullState(gh, name, number) {
  const pr = await gh(repoPath(name) + '/pulls/' + Number(number));
  return pr?.merged ? 'merged' : pr?.state === 'closed' ? 'closed' : 'open';
}

const SENDING_MS = 60 * 1000, KEPT = 20;
/** The project's pull requests: {items, sending}. sending is one that was handed to GitHub and has no answer yet. */
function ledger(api, base, project) {
  const key = base + 'p.' + project + '.github-prs';
  const read = async () => { const saved = await api(key); return {items: Array.isArray(saved?.items) ? saved.items : [], sending: saved?.sending || null}; };
  const write = ({items, sending}) => api(key, {method: 'PUT', body: {items, ...(sending ? {sending} : {})}});
  return {read, write,
    note: async sending => write({...await read(), sending}),
    add: async entry => {
      await api(base + 'p.' + project + '.github-pr.' + entry.branch.split('/')[1], {method: 'PUT', body: entry});
      const {items} = await read();
      // Open ones are never dropped: they keep their fixes from being sent twice.
      await write({items: [entry, ...items].filter((item, i) => i < KEPT || item.status === 'open')});
    }};
}
/** The pull request without an answer: opened after all (its entry), or not there (null, and forgotten). */
async function settle(gh, book, sending) {
  const pr = await findPull(gh, sending.repo, sending.branch).catch(error => { if (error.status === 404) return null; throw error; });
  const {lost, ...entry} = sending;
  if (pr) return {...entry, number: pr.number, url: pr.url, status: await pullState(gh, sending.repo, pr.number).catch(() => 'open')};
  if (!lost && Date.now() - Date.parse(sending.opened_at) < SENDING_MS) throw new PlanError('A pull request is being opened right now. Look again in a minute.');
  await dropBranch(gh, sending.repo, sending.branch);
  await book.note(null);
  return null;
}
/** The states of the open pull requests as they are on GitHub now. One GitHub does not tell about keeps its state. */
async function refresh(gh, book, which = () => true) {
  const {items, sending} = await book.read();
  const next = await Promise.all(items.map(async (item, i) => item.status === 'open' && which(item, i)
    ? {...item, status: await pullState(gh, item.repo, item.number).catch(() => item.status)} : item));
  if (JSON.stringify(next) !== JSON.stringify(items)) await book.write({items: next, sending});
  return next;
}
/** Approved fixes that already wait in an open pull request of this repository, each with that pull request. */
function waitingIn(items, repo, actions, site) {
  const open = items.filter(item => item.status === 'open' && item.repo === repo);
  return changes.approvedEdits(actions, site).flatMap(a => {
    const pr = open.find(item => (item.actions || []).includes(a.id));
    return pr ? [{action_id: a.id, title: a.title || a.page_url, number: pr.number, url: pr.url}] : [];
  });
}

module.exports = {ledger, settle, refresh, waitingIn, PlanError, listRepos, suggest, buildPlan, publish, pullState, REPO_NAME};
