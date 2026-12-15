'use strict';
// GitHub repository steps: list the repositories the app may use, build a reviewed change plan,
// and publish it as ONE commit on a NEW branch with a pull request. The default branch is never written.
const changes = require('./github-changes');

const REPO_NAME = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
const MAX_INSTALLATIONS = 5;
const MAX_FETCHED = 40;

class PlanError extends Error {
  constructor(message, status = 409) { super(message); this.status = status; }
}
const repoPath = name => { if (!REPO_NAME.test(name)) throw new PlanError('Choose the repository again.'); return '/repos/' + name; };
const refPath = branch => branch.split('/').map(encodeURIComponent).join('/');
const hostOf = value => { try { return new URL(value.includes('://') ? value : 'https://' + value).hostname.toLowerCase().replace(/^www\./, ''); } catch { return ''; } };

/** Repositories this person can reach through installations of THIS app only. */
async function listRepos(gh, appId) {
  const found = await gh('/user/installations?per_page=100');
  const mine = (found?.installations || []).filter(i => String(i.app_id) === String(appId)).slice(0, MAX_INSTALLATIONS);
  const lists = await Promise.all(mine.map(async inst => {
    const page = await gh('/user/installations/' + Number(inst.id) + '/repositories?per_page=100');
    return (page?.repositories || []).map(r => ({id: r.id, full_name: r.full_name, default_branch: r.default_branch,
      homepage: r.homepage || '', private: Boolean(r.private), installation_id: inst.id, can_write: Boolean(r.permissions?.push)}));
  }));
  return {installed: mine.length > 0, repos: lists.flat().filter(r => REPO_NAME.test(r.full_name))};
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

/** One commit on a new branch, then a pull request into the default branch. */
async function publish(gh, plan, {title, body, branchName}) {
  const repo = repoPath(plan.repo.full_name);
  const blobs = [];
  for (const f of plan.files) {
    const blob = await gh(repo + '/git/blobs', {content: f.content, encoding: 'utf-8'});
    blobs.push({path: f.path, mode: '100644', type: 'blob', sha: blob.sha});
  }
  const tree = await gh(repo + '/git/trees', {base_tree: plan.tree, tree: blobs});
  const commit = await gh(repo + '/git/commits', {message: title + '\n\nApproved in Citebase. Opened as a pull request for review.', tree: tree.sha, parents: [plan.base]});
  await gh(repo + '/git/refs', {ref: 'refs/heads/' + branchName, sha: commit.sha});
  try {
    const pr = await gh(repo + '/pulls', {title, body, head: branchName, base: plan.branch});
    if (!Number.isInteger(pr?.number) || typeof pr.html_url !== 'string') throw new PlanError('Pull request unconfirmed', 502);
    return {number: pr.number, url: pr.html_url, commit: commit.sha};
  } catch (error) {
    await gh(repo + '/git/refs/heads/' + refPath(branchName), null, 'DELETE').catch(() => null);
    throw error;
  }
}

async function pullState(gh, name, number) {
  const pr = await gh(repoPath(name) + '/pulls/' + Number(number));
  return pr?.merged ? 'merged' : pr?.state === 'closed' ? 'closed' : 'open';
}

module.exports = {PlanError, listRepos, suggest, buildPlan, publish, pullState, REPO_NAME};
