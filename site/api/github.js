'use strict';
// "Sign in with GitHub": a GitHub App connection per project that publishes approved SEO changes
// as a pull request on a new branch. Switched off until all six CITEBASE_GITHUB_* settings exist.
const crypto = require('node:crypto');
const session = require('./session');
const actor = require('./actor');
const auth = require('./_lib/github-auth');
const changes = require('./_lib/github-changes');
const repoSteps = require('./_lib/github-publish');

const COOKIE = '__Host-cbgithub';
const MAX_BODY = 1536 * 1024;
const RUN = 'https://khadinakbar--citebase.apify.actor/run';
const BACK = ['connections', 'todo'];
const OFF = 'GitHub publishing is not switched on for this Citebase website yet.';
const nonce = () => crypto.randomBytes(32).toString('base64url');

function bodyOf(req) {
  const raw = typeof req.body === 'string' ? req.body : JSON.stringify(req.body || {});
  if (Number(req.headers['content-length']) > MAX_BODY || Buffer.byteLength(raw) > MAX_BODY) return null;
  const data = typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {};
  return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
}

/** Plain summary of a plan for the review dialog. */
function review(plan, text) {
  return {plan: plan.digest, repo: plan.repo.full_name, branch: plan.branch, root: plan.root,
    files: plan.files.map(f => ({path: f.path, change: f.change, kind: f.kind || 'fix', note: f.note, bytes: Buffer.byteLength(f.content)})),
    applied: plan.applied.map(({action_id, title, page_url, field, path, before, after}) => ({action_id, title, page_url, field, path, before, after})),
    skipped: plan.skipped, errors: plan.errors, title: text.title, body: text.body};
}

module.exports = async function githubHandler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  const json = (status, data) => { res.statusCode = status; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(data)); };
  try {
    const callback = req.method === 'GET';
    if (!callback && (req.method !== 'POST' || !session.trustedPost(req))) return json(403, {error: 'Open your Citebase dashboard.'});
    const access = callback ? session.googleCallbackCredential(req) : session.actorCredential(req);
    if (!access) return json(401, {error: 'Sign in again.'});
    const body = callback ? {} : bodyOf(req);
    if (!body) return json(413, {error: 'This change set is too large. Publish fewer files at a time.'});
    const cfg = auth.config();
    if (!cfg) return json(body.action === 'status' ? 200 : 503, {configured: false, error: OFF});
    const setFlow = (value, seconds) => res.setHeader('Set-Cookie', COOKIE + '=' + value + '; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=' + seconds);
    let flow, query;
    if (callback) {
      query = new URL(req.url, cfg.origin).searchParams;
      const raw = (req.headers.cookie || '').split(';').map(s => s.trim()).find(s => s.startsWith(COOKIE + '='))?.slice(COOKIE.length + 1);
      setFlow('', 0);
      try { flow = auth.crypt(cfg.key, 'github-flow', raw, true); } catch { flow = null; }
      if (!flow || flow.expires < Date.now() || flow.state !== query.get('state') || !query.get('code') || query.get('code').length > 512) {
        return json(400, {error: 'GitHub connection cancelled or expired. Start again from Connections.'});
      }
    }
    const project = (flow || body).project;
    if (typeof project !== 'string' || !(/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/).test(project)) return json(400, {error: 'Choose a saved project.'});
    const api = (path, opts) => actor.apifyStorage(access, path, opts);
    const store = await actor.projectStorage('dashboard_storage_review', {project}, api);
    if (store.access !== 'RESTRICTED') return json(409, {error: 'Set this project store to Restricted in Apify before connecting GitHub.'});
    const base = 'key-value-stores/' + store.id + '/records/';
    const meta = await api(base + 'p.' + project + '.meta');
    const site = meta?.brand?.site || meta?.brand?.domain;
    if (!site) return json(409, {error: 'Save the project website first.'});
    const binding = store.id + '|' + project + '|github';
    const record = base + 'oauth.github.' + project + '.repo';
    const prIndex = base + 'p.' + project + '.github-prs';
    const load = async () => { const stored = await api(record); return stored?.ciphertext ? auth.crypt(cfg.key, binding, stored.ciphertext, true) : null; };
    const save = value => api(record, {method: 'PUT', body: {ciphertext: auth.crypt(cfg.key, binding, value)}});

    if (callback) {
      if (flow.binding !== binding) return json(403, {error: 'The signed-in project changed.'});
      const tokens = await auth.grant(cfg, {code: query.get('code'), redirect_uri: cfg.redirectUri, code_verifier: flow.verifier});
      const me = await auth.client(tokens.access)('/user');
      if (typeof me?.login !== 'string') throw new auth.GitHubError('Account unavailable', 401);
      await save({...tokens, login: me.login, repo: null});
      res.statusCode = 303; res.setHeader('Location', cfg.origin + '/app/#/p/' + project + '/' + (BACK.includes(flow.back) ? flow.back : 'connections'));
      return res.end();
    }
    if (body.action === 'connect') {
      const state = nonce(), verifier = nonce();
      setFlow(auth.crypt(cfg.key, 'github-flow', {binding, project, state, verifier, back: BACK.includes(body.return_to) ? body.return_to : null,
        expires: Date.now() + 600000}), 600);
      const params = new URLSearchParams({client_id: cfg.clientId, redirect_uri: cfg.redirectUri, state, allow_signup: 'false',
        code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256'});
      return json(200, {url: auth.OAUTH + 'authorize?' + params});
    }
    const conn = await load();
    if (body.action === 'status') {
      const pulls = (await api(prIndex))?.items || [];
      return json(200, {configured: true, connected: Boolean(conn?.access), login: conn?.login || null,
        repo: conn?.repo?.full_name || null, pulls: pulls.slice(0, 5)});
    }
    if (body.action === 'disconnect') {
      const revoked = conn?.access ? await auth.revoke(cfg, conn.access) : false;
      await save({});
      return json(200, {disconnected: true, githubAccessRevoked: revoked});
    }
    if (!conn?.access) return json(409, {error: 'Connect GitHub first.'});
    const live = await auth.liveToken(cfg, conn, {save, reload: load});
    const gh = auth.client(live.token);

    if (body.action === 'repos') {
      const found = await repoSteps.listRepos(gh, cfg.appId);
      let installUrl = null;
      try { installUrl = 'https://github.com/apps/' + await auth.appSlug(cfg) + '/installations/new'; } catch { installUrl = null; }
      return json(200, {installed: found.installed, install_url: installUrl, suggested: repoSteps.suggest(found.repos, site),
        selected: live.conn.repo?.id || null, repos: found.repos.map(({id, full_name, private: hidden, can_write}) => ({id, full_name, private: hidden, can_write}))});
    }
    if (body.action === 'select') {
      const found = await repoSteps.listRepos(gh, cfg.appId);
      const repo = found.repos.find(r => r.id === body.repo_id);
      if (!repo) return json(409, {error: 'Choose a repository Citebase is installed on.'});
      if (!repo.can_write) return json(403, {error: 'Your GitHub account cannot write to ' + repo.full_name + '.'});
      await save({...live.conn, repo: {id: repo.id, full_name: repo.full_name, installation_id: repo.installation_id}});
      return json(200, {repo: repo.full_name});
    }
    if (body.action === 'pulls') {
      const items = (await api(prIndex))?.items || [];
      const fresh = await Promise.all(items.slice(0, 5).map(async item => item.status !== 'open' ? item :
        {...item, status: await repoSteps.pullState(gh, item.repo, item.number).catch(() => item.status)}));
      const next = [...fresh, ...items.slice(5)];
      if (JSON.stringify(next) !== JSON.stringify(items)) await api(prIndex, {method: 'PUT', body: {items: next}});
      return json(200, {pulls: fresh});
    }
    if (!['preview', 'publish'].includes(body.action)) return json(400, {error: 'Unknown action.'});
    if (!live.conn.repo) return json(409, {error: 'Choose the repository that holds your website first.'});

    const credential = 'Bearer ' + access;
    const work = async (operation, data) => {
      const reply = await auth.request(RUN, {method: 'POST', headers: {'Content-Type': 'application/json', 'X-Apify-Authorization': credential,
        'X-Citebase-Authorization': credential}, body: JSON.stringify({tool: 'project_work', arguments: {project, operation, data}})});
      if (reply?.ok !== true || !reply.result?.result) throw new repoSteps.PlanError('Citebase could not read this project’s approved fixes.', 502);
      return reply.result.result;
    };
    const {actions} = await work('actions_list', {});
    const plan = await repoSteps.buildPlan(gh, {repo: live.conn.repo, site, actions, files: body.files});
    const day = new Date().toISOString().slice(0, 10);
    const text = changes.prText(plan, {login: live.conn.login, site, day});
    if (body.action === 'preview') return json(200, review(plan, text));

    // Publishing needs an explicit yes for the exact plan the person reviewed.
    if (body.confirm !== true || body.plan !== plan.digest) {
      return json(409, {error: 'Something changed since you reviewed this. Review the changes again before publishing.', review: review(plan, text)});
    }
    if (plan.errors.length || !plan.files.length) return json(409, {error: plan.files.length ? 'Fix the listed problems first.' : 'There is nothing new to publish.'});
    const branchName = 'citebase/seo-' + day.replace(/-/g, '') + '-' + crypto.randomBytes(3).toString('hex');
    if (branchName === plan.branch) throw new repoSteps.PlanError('Branch clash');
    const pr = await repoSteps.publish(gh, plan, {...text, branchName});
    const entry = {number: pr.number, url: pr.url, repo: plan.repo.full_name, branch: branchName, opened_at: new Date().toISOString(),
      files: plan.files.map(f => f.path).slice(0, 25), actions: [...new Set(plan.applied.map(a => a.action_id))], status: 'open', plan: plan.digest};
    let saved = true;
    try {
      await api(base + 'p.' + project + '.github-pr.' + branchName.split('/')[1], {method: 'PUT', body: entry});
      const prior = (await api(prIndex))?.items || [];
      await api(prIndex, {method: 'PUT', body: {items: [entry, ...prior].slice(0, 20)}});
    } catch { saved = false; }
    // Note the pull request on each fixed action. The outcome field keeps the action approved.
    for (const id of entry.actions) {
      const item = actions.find(a => a.id === id);
      const note = 'Pull request opened on GitHub: ' + pr.url;
      await work('action_save', {id, expected_revision: item.revision, outcome: ((item.outcome ? item.outcome + '\n' : '') + note).slice(-2000)})
        .catch(() => { saved = false; });
    }
    return json(200, {status: 'opened', url: pr.url, number: pr.number, branch: branchName, saved});
  } catch (error) {
    if (error instanceof auth.GitHubError && error.status === 401) return json(401, {error: 'Reconnect GitHub to continue.', reconnect: true});
    if (error instanceof repoSteps.PlanError) return json(error.status, {error: error.message});
    if (error instanceof SyntaxError) return json(400, {error: 'Send the request as JSON.'});
    return json(400, {error: 'Could not confirm this GitHub step. Check your repository on GitHub before trying again.'});
  }
};
