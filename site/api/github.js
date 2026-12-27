'use strict';
// "Sign in with GitHub": a GitHub App connection per project that publishes approved SEO changes
// as a pull request on a new branch. Switched off until all six CITEBASE_GITHUB_* settings exist.
const crypto = require('node:crypto');
const session = require('./session');
const actor = require('./actor');
const auth = require('./_lib/github-auth');
const changes = require('./_lib/github-changes');
const repoSteps = require('./_lib/github-publish');
const signIn = require('./_lib/connect-return');
const outside = require('./_lib/live-page');
const {notes, over} = require('./_lib/access');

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
function review(plan, text, waiting) {
  return {plan: plan.digest, repo: plan.repo.full_name, branch: plan.branch, root: plan.root,
    files: plan.files.map(f => ({path: f.path, change: f.change, kind: f.kind || 'fix', note: f.note, bytes: Buffer.byteLength(f.content)})),
    applied: plan.applied.map(({action_id, title, page_url, field, path, before, after}) => ({action_id, title, page_url, field, path, before, after})),
    skipped: plan.skipped, waiting, errors: plan.errors, title: text.title, body: text.body};
}

module.exports = async function githubHandler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  const json = (status, data) => { res.statusCode = status; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(data)); };
  // A GET is the browser coming back from GitHub. It always gets a page: stop() sends it to Connections with one word.
  const callback = req.method === 'GET', cfg = auth.config();
  const visit = callback ? signIn.finish(req, res, {app: 'github', key: cfg?.key}) : null;
  const stop = (reason, status, data) => callback ? visit.back(reason) : json(status, data);
  try {
    if (!callback && (req.method !== 'POST' || !session.trustedPost(req))) return json(403, {error: 'Open your Citebase dashboard.'});
    if (callback && !visit.flow) return visit.back(visit.reason);
    const access = callback ? await session.googleCallbackCredential(req, res) : session.actorCredential(req);
    if (!access) return stop('signed-out', 401, {error: 'Sign in again.'});
    const body = callback ? {} : bodyOf(req);
    if (!body) return json(413, {error: 'This change set is too large. Publish fewer files at a time.'});
    if (!cfg) return stop('failed', body.action === 'status' ? 200 : 503, {configured: false, error: OFF});
    const flow = visit?.flow, code = visit?.query.get('code');
    if (callback && (!code || code.length > 512)) return visit.back('failed');
    const project = (flow || body).project;
    if (typeof project !== 'string' || !(/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/).test(project)) return stop('failed', 400, {error: 'Choose a saved project.'});
    const api = (path, opts) => actor.apifyStorage(access, path, opts);
    const store = await actor.projectStorage('dashboard_storage_review', {project}, api);
    if (store.access !== 'RESTRICTED') return stop('store', 409, actor.NOT_RESTRICTED);
    const base = 'key-value-stores/' + store.id + '/records/';
    const meta = await api(base + 'p.' + project + '.meta');
    const site = meta?.brand?.site || meta?.brand?.domain;
    if (!site) return stop('failed', 409, {error: 'Save the project website first.'});
    const binding = store.id + '|' + project + '|github';
    const record = base + 'oauth.github.' + project + '.repo';
    const book = repoSteps.ledger(api, base, project);
    const note = notes(api, record);
    let stored = null;
    const load = async () => { stored = await api(record); try { return stored?.ciphertext ? auth.crypt(cfg.key, binding, stored.ciphertext, true) : null; } catch { return null; } };
    const save = async value => { const body = {ciphertext: auth.crypt(cfg.key, binding, value)}; await api(record, {method: 'PUT', body}); return body; };

    if (callback) {
      if (flow.binding !== binding) return visit.back('account');
      const tokens = await auth.grant(cfg, {code, redirect_uri: cfg.redirectUri, code_verifier: flow.verifier}).catch(signIn.fromProvider);
      const me = await auth.client(tokens.access)('/user').catch(signIn.fromProvider);
      if (typeof me?.login !== 'string') return visit.back('failed');
      await save({...tokens, login: me.login, repo: null});
      await note.began();
      res.statusCode = 303; res.setHeader('Location', cfg.origin + '/app/#/p/' + project + '/' + (BACK.includes(flow.back) ? flow.back : 'connections'));
      return res.end();
    }
    if (body.action === 'connect') {
      const verifier = nonce();
      const state = signIn.start(req, res, {app: 'github', key: cfg.key,
        flow: {binding, project, verifier, back: BACK.includes(body.return_to) ? body.return_to : null}});
      const params = new URLSearchParams({client_id: cfg.clientId, redirect_uri: cfg.redirectUri, state, allow_signup: 'false',
        code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256'});
      return json(200, {url: auth.OAUTH + 'authorize?' + params});
    }
    const [conn, noted] = await Promise.all([load(), body.action === 'status' ? note.look() : null]);
    if (body.action === 'status') {
      const pulls = (await book.read()).items;
      return json(200, {configured: true, connected: Boolean(conn?.access), ...note.view(noted, stored, Boolean(conn?.access)), login: conn?.login || null,
        repo: conn?.repo?.full_name || null, pulls: pulls.slice(0, 5)});
    }
    if (body.action === 'disconnect') {
      const revoked = conn?.access ? await auth.revoke(cfg, conn.access) : false;
      await save({});
      return json(200, {disconnected: true, githubAccessRevoked: revoked});
    }
    if (!conn?.access) return json(409, {error: 'Connect GitHub first.'});
    // GitHub's own no is remembered: to a renewal, or to a key it gave out itself.
    const refusedBy = async error => { if (error instanceof auth.GitHubError && error.status === 401) await note.ended(stored); throw error; };
    const live = await auth.liveToken(cfg, conn, {save: async value => { stored = await save(value); }, reload: load}).catch(refusedBy);
    const ask = auth.client(live.token);
    let told = null;
    const gh = async (...args) => { const answer = await ask(...args).catch(refusedBy); await (told ||= note.good()); return answer; };

    if (body.action === 'repos') {
      const found = await repoSteps.listRepos(gh, cfg.appId);
      let installUrl = null;
      try { installUrl = 'https://github.com/apps/' + await auth.appSlug(cfg) + '/installations/new'; } catch { installUrl = null; }
      return json(200, {installed: found.installed, not_shown: found.not_shown, install_url: installUrl, suggested: repoSteps.suggest(found.repos, site),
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
      return json(200, {pulls: (await repoSteps.refresh(gh, book, (_, i) => i < 5)).slice(0, 5)});
    }
    if (!['preview', 'publish'].includes(body.action)) return json(400, {error: 'Unknown action.'});
    if (!live.conn.repo) return json(409, {error: 'Choose the repository that holds your website first.'});

    const credential = 'Bearer ' + access;
    const work = async (operation, data) => {
      const reply = await auth.request(RUN, {method: 'POST', headers: {'Content-Type': 'application/json', 'X-Apify-Authorization': credential,
        'X-Citebase-Authorization': credential}, body: JSON.stringify({tool: 'project_work', arguments: {project, operation, data}})})
        .catch(() => { throw outside.busy('Citebase'); });
      if (reply?.ok !== true || !reply.result?.result) throw new repoSteps.PlanError('Citebase could not read this project’s approved fixes.', 502);
      return reply.result.result;
    };
    // Saves an opened pull request and notes it on each fixed action. The outcome field keeps the action approved.
    const keep = async (entry, actions) => {
      let saved = await outside.after(() => book.add(entry));
      for (const id of entry.actions) {
        const item = actions.find(a => a.id === id), note = 'Pull request opened on GitHub: ' + entry.url;
        if (!item || String(item.outcome || '').includes(note)) continue;
        saved = await outside.after(() => work('action_save', {id, expected_revision: item.revision, outcome: ((item.outcome ? item.outcome + '\n' : '') + note).slice(-2000)})) && saved;
      }
      return saved;
    };
    let {actions} = await work('actions_list', {});
    const {sending} = await book.read(), arrived = sending && await repoSteps.settle(gh, book, sending);
    if (arrived) { await keep(arrived, actions); ({actions} = await work('actions_list', {})); }
    // A fix that waits in an open pull request is not sent a second time. A merged or closed one may go again.
    const waiting = repoSteps.waitingIn(await repoSteps.refresh(gh, book, item => item.repo === live.conn.repo.full_name), live.conn.repo.full_name, actions, site);
    const left = actions.filter(a => !waiting.some(w => w.action_id === a.id));
    const plan = await repoSteps.buildPlan(gh, {repo: live.conn.repo, site, actions: left, files: body.files});
    const day = new Date().toISOString().slice(0, 10);
    const text = changes.prText(plan, {login: live.conn.login, site, day});
    if (body.action === 'preview') return json(200, {...review(plan, text, waiting), ...(arrived ? {arrived: {number: arrived.number, url: arrived.url}} : {})});

    // Publishing needs an explicit yes for the exact plan the person reviewed.
    if (body.confirm !== true || body.plan !== plan.digest) {
      return json(409, {error: 'Something changed since you reviewed this. Review the changes again before publishing.', review: review(plan, text, waiting)});
    }
    if (plan.errors.length || !plan.files.length) return json(409, {error: plan.files.length ? 'Fix the listed problems first.' : 'There is nothing new to publish.'});
    const branchName = 'citebase/seo-' + day.replace(/-/g, '') + '-' + crypto.randomBytes(3).toString('hex');
    if (branchName === plan.branch) throw new repoSteps.PlanError('Branch clash');
    const entry = {number: null, url: null, repo: plan.repo.full_name, branch: branchName, opened_at: new Date().toISOString(),
      files: plan.files.map(f => f.path).slice(0, 25), actions: [...new Set(plan.applied.map(a => a.action_id))], status: 'open', plan: plan.digest};
    // Noted before it is handed over, so one without an answer is looked for before anything is sent again.
    const pr = await repoSteps.publish(gh, plan, {...text, branchName, note: () => book.note(entry)}).catch(async error => {
      await outside.after(() => book.note(error.more?.lost ? {...entry, lost: true} : null));
      throw error;
    });
    const saved = await keep({...entry, number: pr.number, url: pr.url}, actions);
    return json(200, {status: 'opened', url: pr.url, number: pr.number, branch: branchName, saved});
  } catch (error) {
    if (callback) return visit.fail(error);
    if (error?.store) return json(error.status, {error: error.message, store: error.store});
    if (error instanceof auth.GitHubError && error.status === 401) return json(401, over('GitHub'));
    if (error instanceof repoSteps.PlanError) return json(error.status, {error: error.message});
    if (error instanceof SyntaxError) return json(400, {error: 'Send the request as JSON.'});
    if (error instanceof outside.Halt) return json(error.status, {error: error.message, ...error.more});
    if (error instanceof auth.GitHubError && outside.refused(error) && error.status !== 429) return json(409, {error: 'GitHub did not accept this. Nothing was changed.'});
    const busy = outside.busy('GitHub');
    return json(busy.status, {error: busy.message});
  }
};
