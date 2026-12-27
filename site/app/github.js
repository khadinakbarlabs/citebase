/* GitHub connection card and "Send fixes to GitHub" review. Talks to /api/github/ only.
   Nothing is written to GitHub until the person reviews the exact change list and says yes. */
(function () {
  'use strict';
  var CB = window.CB;
  var PR_WORDS = { open: 'Waiting for a yes on GitHub', merged: 'Accepted (live after your site updates)', closed: 'Turned down on GitHub' };

  /* ---------- status logic (pure; covered by tests/browser/github_ui.test.cjs) ---------- */
  function status(state) {
    if (!state) return { tone: 'checking', label: 'Checking…', detail: 'Checking this connection.' };
    if (state.configured === false) return { tone: 'off', label: 'Not available',
      detail: 'GitHub publishing is not switched on for this Citebase website yet.' };
    var over = CB.connectSteps && CB.connectSteps.trouble(state, 'GitHub');
    if (over) return over;
    if (state.error) return CB.connectionTrouble(state, 'Reconnect');
    if (!state.connected) return { tone: 'off', label: 'Not set up',
      detail: 'Connect GitHub to send the fixes you approve to the code of your website. You or your developer accept them on GitHub before anything goes live.' };
    if (!state.repo) return { tone: 'action', label: 'Needs action', signedIn: true, account: state.login,
      detail: 'Signed in to GitHub. Choose the repository, the folder there with the code of this website.' };
    var last = (state.pulls || [])[0];
    return { tone: 'good', label: 'Connected', account: state.repo,
      sync: last ? 'Last change sent: #' + last.number + ' · ' + (PR_WORDS[last.status] || last.status) : 'Nothing sent yet.',
      detail: 'Ready. Approved fixes go to GitHub as one change to look at. Your live site stays as it is until you or your developer accept it there.' };
  }
  // What the review dialog says about one planned file.
  function describe(file) {
    var verb = file.change === 'add' ? 'Add' : 'Update';
    var what = file.kind === 'indexnow_key' ? 'IndexNow key file' : file.kind === 'site_file' ? 'site file' :
      file.kind === 'page' ? 'page' : 'approved title or description fix';
    return verb + ' ' + file.path + ' (' + what + ')';
  }
  function indexNowFile(key) { return { kind: 'indexnow_key', key: key }; }

  /* ---------- server calls ---------- */
  async function call(project, action, extra) {
    var response = await fetch('/api/github/', { method: 'POST', credentials: 'same-origin',
      headers: { 'X-Citebase-Session': '1', Authorization: 'Bearer ' + CB.token, 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.assign({ action: action, project: project }, extra || {})) });
    var result = await response.json();
    if (result.expired && action !== 'status' && CB.connectSteps) CB.connectSteps.ended('github', project);
    if (!response.ok) { var e = Error(result.error || 'GitHub is unavailable right now.'); e.data = result; e.store = result.store; e.expired = result.expired === true; throw e; }
    return result;
  }
  async function connect(project, back) {
    var url = (await call(project, 'connect', { return_to: back || 'connections' })).url;
    CB.connectSteps.leave('github', project);
    location.assign(url);
  }

  /* ---------- choose repository ---------- */
  async function chooseRepo(project, done) {
    var h = CB.h, F = CB.flows, info = h('div', { class: 'form' }, h('p', { text: 'Loading your repositories…' }));
    var dialog = F.dialog('Choose your website repository', info, [{ label: 'Cancel', ghost: true }], { wide: true });
    var found;
    try { found = await call(project, 'repos'); } catch (e) { CB.clear(info).appendChild(h('p', { role: 'alert', text: e.message })); return; }
    CB.clear(info);
    var install = found.install_url ? h('a', { class: 'ext', href: found.install_url, target: '_blank', rel: 'noopener noreferrer',
      text: found.installed ? 'Add another repository on GitHub' : 'Install Citebase on your repository' }) : null;
    if (!found.repos.length) {
      info.append(h('p', { text: 'Citebase is not installed on any repository you can open yet. Install it on just the one repository that holds this website, then come back and choose Check again.' }),
        install || '', h('button', { type: 'button', class: 'btn ghost', text: 'Check again', onclick: function () { dialog.close(); chooseRepo(project, done); } }));
      return;
    }
    var pick = found.selected || found.suggested;
    var list = h('div', { class: 'form' }, found.repos.map(function (r) {
      var input = h('input', { type: 'radio', name: 'gh-repo', value: String(r.id), checked: r.id === pick, disabled: !r.can_write });
      return h('label', { class: 'check' }, input, r.full_name + (r.id === found.suggested ? ' · looks like your website' : '') +
        (r.can_write ? '' : ' · you cannot write here'));
    }));
    var error = h('p', { role: 'alert', class: 'form-err' });
    info.append(CB.connectSteps.indicator(2), h('p', { text: 'Pick the repository (the folder on GitHub) with the code of this website. Citebase only suggests changes there. It never changes your live code itself.' }), list,
      found.not_shown ? h('p', { text: found.not_shown + ' more repositories are not shown. If yours is missing, give Citebase only that repository on GitHub.' }) : '', error, install || '');
    var save = h('button', { type: 'button', class: 'btn', text: 'Use this repository' });
    save.addEventListener('click', async function () {
      var chosen = list.querySelector('input:checked');
      if (!chosen) { error.textContent = 'Choose a repository first.'; return; }
      save.disabled = true;
      try { await call(project, 'select', { repo_id: Number(chosen.value) }); dialog.close(); if (done) done(); }
      catch (e) { error.textContent = e.message; save.disabled = false; }
    });
    dialog.foot.appendChild(save);
  }

  /* ---------- review and publish ---------- */
  // opts.files: extra files from other screens, e.g. [indexNowFile(key)] or {kind:'site_file', public_path:'/llms.txt', content}.
  // opts.look: an earlier press got no answer, so this review first says whether that change (a pull request) arrived.
  async function publish(project, opts) {
    opts = opts || {};
    var h = CB.h, F = CB.flows, files = opts.files || [];
    var box = h('div', { class: 'form gh-review', 'aria-live': 'polite' }, h('p', { text: 'Reading your repository and the fixes you approved…' }));
    var dialog = F.dialog('Send fixes to GitHub', box, [{ label: 'Cancel', ghost: true }], { wide: true });
    // sent: the fixes of the pull request that got no answer.
    function lookButton(sent) {
      dialog.foot.appendChild(h('button', { type: 'button', class: 'btn', text: 'Look on GitHub', onclick: function () {
        dialog.close(); return publish(project, Object.assign({}, opts, { look: true, sent: sent || opts.sent }));
      } }));
    }
    function pullLink(w) { return h('a', { class: 'ext', href: CB.safeUrl(w.url), target: '_blank', rel: 'noopener noreferrer', text: 'change #' + w.number }); }
    // Draws one review: the first one, or the fresh one the server sends when something changed since.
    function draw(plan, first) {
      var waiting = plan.waiting || [];
      CB.clear(box);
      if (first) box.append(h('p', { role: 'alert' }, h('strong', { text: first })));
      box.append(h('p', { text: 'Repository: ' + plan.repo + '. Nothing changes on your website until you or your developer accept it on GitHub.' }));
      if (plan.files.length) {
        box.append(h('h3', { text: 'What will change' }), h('ul', {}, plan.files.map(function (f) { return h('li', { text: describe(f) }); })));
        if (plan.applied.length) box.append(h('ul', { class: 'gh-fixes' }, plan.applied.map(function (a) {
          return h('li', {}, h('b', { text: a.title || a.page_url }), h('p', { text: 'Page ' + a.field + ' on ' + a.page_url }),
            h('p', { text: 'Before: ' + a.before }), h('p', { text: 'After: ' + a.after }));
        })));
      } else box.append(h('p', { text: waiting.length && !plan.skipped.length ? 'Every approved fix waits on GitHub already.'
        : 'There is nothing new to send. Approve a title or description fix in To-do first.' }));
      if (waiting.length) box.append(h('h3', { text: 'Already waiting on GitHub' }),
        h('p', { text: 'Accept or close the change there. After that these fixes can be sent again.' }),
        h('ul', {}, waiting.map(function (w) { return h('li', {}, w.title + ': ', pullLink(w)); })));
      if (plan.skipped.length) box.append(h('h3', { text: 'Needs a hand edit' }), h('ul', {}, plan.skipped.map(function (s) {
        return h('li', { text: (s.title || s.page_url) + ': ' + s.reason });
      })));
      if (plan.errors.length) box.append(h('h3', { text: 'Fix these first' }), h('ul', { role: 'alert' }, plan.errors.map(function (m) { return h('li', { text: m }); })));
      if (plan.files.length && !plan.errors.length) question(plan);
    }
    function question(plan) {
      var agree = h('input', { type: 'checkbox' }), error = h('p', { role: 'alert', class: 'form-err' });
      box.append(h('label', { class: 'check' }, agree, 'Yes, send these changes to GitHub. My developer or I will look at them there before they go live.'), error);
      var go = h('button', { type: 'button', class: 'btn', text: 'Send to GitHub', disabled: true });
      agree.addEventListener('change', function () { go.disabled = !agree.checked; });
      go.addEventListener('click', async function () {
        go.disabled = true; error.textContent = 'Sending to GitHub…';
        try {
          var done = await call(project, 'publish', { files: files, plan: plan.plan, confirm: true });
          CB.clear(box).append(h('p', { text: 'Change #' + done.number + ' waits on GitHub. GitHub calls it a pull request. It goes live after you or your developer accept it there.' }),
            h('a', { class: 'ext', href: CB.safeUrl(done.url), target: '_blank', rel: 'noopener noreferrer', text: 'Look at the change on GitHub' }),
            done.saved ? '' : h('p', { text: 'The link could not be saved to this project. Keep it from GitHub.' }));
          go.remove();
          if (opts.onDone) opts.onDone(done);
        } catch (e) {
          var data = e.data || {};
          if (data.review) { go.remove(); return draw(data.review, e.message); }
          error.textContent = e.message;
          if (data.lost) { go.remove(); agree.disabled = true; return lookButton(plan.applied.map(function (a) { return a.action_id; })); } // the only button left looks
          go.disabled = !agree.checked;
        }
      });
      dialog.foot.appendChild(go);
    }
    var plan;
    try { plan = await call(project, 'preview', { files: files }); }
    catch (e) { CB.clear(box).appendChild(h('p', { role: 'alert', text: e.message })); if (opts.look) lookButton(); return; }
    // Fixes that wait now and were in the lost pull request: it is there.
    var came = opts.look && (plan.arrived || (plan.waiting || []).some(function (w) { return (opts.sent || []).indexOf(w.action_id) >= 0; }));
    draw(plan, !opts.look ? '' : came ? 'It arrived. The change waits on GitHub.' : 'It did not arrive. You can send it again.');
    if (came && opts.onDone) opts.onDone();
  }

  /* ---------- Connections card ---------- */
  function manage(card, project) {
    var h = CB.h, actions = h('div', { class: 'actions' }), pulls = h('ul', { class: 'gh-pulls' });
    var active = function () { return actions.isConnected; }, known = {};
    card.slot.append(actions, pulls);
    card.set(status(null));
    function button(text, run, ghost) {
      var b = h('button', { type: 'button', class: ghost ? 'btn ghost' : 'btn', text: text });
      b.addEventListener('click', async function () {
        actions.inert = true;
        try { await run(); } catch (e) { if (!e.expired) card.set(status({ error: e.message, store: e.store })); } finally { actions.inert = false; }
      });
      actions.appendChild(b);
    }
    async function load() {
      var state;
      try { state = await call(project, 'status'); } catch (e) { state = (e.data && e.data.configured === false) ? e.data : { error: e.message, store: e.store, unchecked: true }; }
      if (active()) draw(state);
    }
    function disconnect() {
      CB.connectSteps.confirmDisconnect('github', async function () { await call(project, 'disconnect'); await load(); });
    }
    function draw(state) {
      known = state;
      card.set(status(state)); actions.replaceChildren(); pulls.replaceChildren();
      if (state.configured === false) return;
      if (CB.connectSteps.over(state)) { button('Sign in again', function () { return connect(project); }); button('Disconnect', disconnect, true); return; }
      if (!state.connected) { CB.connectSteps.arrived('github', project); button(state.error ? 'Reconnect GitHub' : 'Connect GitHub', function () { return connect(project); }); return; }
      if (state.repo) button('Send approved fixes', function () { return publish(project, { onDone: load }); });
      button(state.repo ? 'Change' : 'Choose repository', function () { return chooseRepo(project, load); }, Boolean(state.repo));
      button('Reconnect GitHub', function () { return connect(project); }, true);
      button('Disconnect', disconnect, true);
      // Straight back from GitHub's sign-in with no repository chosen yet: the chooser opens by itself.
      if (!state.repo && CB.connectSteps.arrived('github', project)) chooseRepo(project, load);
      (state.pulls || []).forEach(function (p) {
        pulls.appendChild(h('li', {}, h('a', { class: 'ext', href: CB.safeUrl(p.url), target: '_blank', rel: 'noopener noreferrer', text: '#' + p.number }),
          ' ' + (PR_WORDS[p.status] || p.status) + ' · ' + CB.day(p.opened_at)));
      });
      if ((state.pulls || []).some(function (p) { return p.status === 'open'; })) {
        call(project, 'pulls').then(function (r) {
          if (active() && r.pulls.some(function (p, i) { return p.status !== (state.pulls[i] || {}).status; })) load();
        }, function () {});
      }
    }
    CB.connectSteps.whenEnded('github', project, function () { if (active()) draw(Object.assign({}, known, { access: 'ended' })); });
    load();
  }

  /* ---------- Actions page button ---------- */
  function publishButton(project) {
    if (CB.demo || !CB.hasProjectWork) return null;
    var h = CB.h, b = h('button', { type: 'button', class: 'p-btn is-quiet is-small', text: 'Send fixes to GitHub' }), note = h('p', { class: 'gh-why', role: 'status' });
    // Why it cannot open yet, next to the button. The person goes to Connections only by choosing the link.
    function why(text, link) {
      note.replaceChildren(text);
      if (link) note.append(' ', h('a', { class: 'ext', href: CB.nav ? CB.nav.href(project, 'connections') : '#/p/' + encodeURIComponent(project) + '/settings/connections', text: link }));
    }
    b.addEventListener('click', async function () {
      var state;
      note.replaceChildren();
      try { state = await call(project, 'status'); } catch (e) { return CB.toast(e.message, true); } // not known: stay here and say why
      if (state.configured === false) return why('GitHub publishing is not switched on for this Citebase website yet.');
      if (!state.connected) return why('Connect GitHub first. Then your approved fixes can go there.', 'Connect GitHub');
      if (!state.repo) return why('Choose your repository first. It is the folder on GitHub with the code of this website.', 'Choose repository');
      return publish(project, {});
    });
    return h('span', { class: 'gh-publish' }, b, note);
  }

  CB.githubUI = { manage: manage, publish: publish, publishButton: publishButton, chooseRepo: chooseRepo,
    indexNowFile: indexNowFile, status: status, describe: describe };
})();
