/* What one site check found, as plain data: the same title, advice, pages and proof on the setup report, Site fixes,
   Home, the to-do list and the plan. Also why a site could not be read, and which saved to-do belongs to a problem.
   Text from a website stays text: nothing here makes HTML. No page needed: Node tests run this file as it is.
   Load after audit-words.js. */
(function () {
  'use strict';
  var CB = window.CB = window.CB || {}, W = CB.auditWords;
  var PAGES = 15, ORDERED = 2; // from this score_version on, the service sends the problems in the order to show them

  function list(v) { return Array.isArray(v) ? v : []; }
  function tidy(v, max) { return String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max || 300); }
  function link(v) {
    try { var u = new URL(v); return /^https?:$/.test(u.protocol) && !u.username && !u.password ? u.href : ''; } catch (_) { return ''; }
  }

  /* ---------- the problems ---------- */
  // The pages of a problem, those with something to see first: [{url, text}]. No page twice.
  function rowsOf(p) {
    var seen = Object.create(null), rows = [];
    list(p.found).forEach(function (f) {
      var row = { url: link(f && f.url), text: tidy(f && f.text, 200) };
      if (!row.text && !row.url) return;
      rows.push(row); seen[row.url] = true;
    });
    list(p.example_urls).map(link).forEach(function (url) { if (url && !seen[url]) { seen[url] = true; rows.push({ url: url, text: '' }); } });
    return rows.slice(0, PAGES);
  }
  function pageCount(n) { return n + (n === 1 ? ' page' : ' pages'); }
  function of(p) {
    var said = W.say(p), rows = rowsOf(p);
    return { check: tidy(p.check, 160), title: tidy(said.title, 160), detail: tidy(said.detail), fix: tidy(p.how_to_fix, 600), critical: p.critical === true,
      first: p.level === 'fail' || p.critical === true, level: p.level === 'fail' || p.critical === true ? 'fail' : 'warn', when: p.critical === true ? 'Fix now' : p.level === 'fail' ? 'Fix first' : 'Fix soon',
      money: p.money === true, area: tidy(p.area, 40), pages: said.pages,
      where: said.pages ? pageCount(said.pages) : p.pages === null ? 'Whole site' : '', rows: rows,
      more: rows.length && said.pages > rows.length ? 'Showing ' + rows.length + ' of ' + pageCount(said.pages) + '.' : '' };
  }
  // The service sends them worst first. Checks saved before it did: the serious ones first, else as they were saved.
  function list_(audit) {
    var rows = list(audit && audit.problems).filter(function (p) { return p && p.check; });
    if (!(audit && audit.score_version >= ORDERED)) rows = rows.filter(isFail).concat(rows.filter(function (p) { return !isFail(p); }));
    return rows.map(of);
  }
  function isFail(p) { return p.level === 'fail'; }
  // Sentences under the score: [{kind, text, to}]. to: where a forwarded address leads.
  function notes(audit) {
    return list(audit && audit.notes).filter(function (n) { return n && tidy(n.text); }).map(function (n) { return { kind: tidy(n.kind, 40), text: tidy(n.text), to: link(n.to) }; });
  }

  /* ---------- a site that could not be read ---------- */
  var UNREADABLE = {
    empty_page: ['The page came back empty', 'Citebase opened the address but found no text on it. Ask whoever built your site to send the text with the page, then try again.'],
    parked: ['This address has no website yet', 'It shows a page of the company that sold the name. Check the address, or put your website on it first.'],
    sign_in: ['This address opens a sign-in page', 'Type the address visitors see without signing in.'],
    robot_check: ['A robot check stopped Citebase', 'Your visitors may never see it. Ask your host or security service to let Citebase in, then try again.'],
    maintenance: ['The site says it is under maintenance', 'Try again when the site is back.'],
    robots_file: ['Your robots file keeps Citebase out', 'Allow site checks in that file, then try again. Whoever built your site can do this.'],
    shut_out: ['Your site tells Google and everyone else to stay away', 'Search engines cannot show any of your pages. Remove those lines from your robots file. Whoever built your site can do this.'],
    circle: ['This address keeps forwarding in a circle', 'Visitors never arrive at a page. Ask your host or whoever built your site to correct the forwarding.'],
    refused: ['The site did not let Citebase in', 'Your visitors may still see it as normal. Ask your host to let Citebase in, then try again.'],
    server_error: ['The site answered with an error', 'Open the address yourself. If you see an error too, tell your host. If not, try again in a few minutes.'],
    not_found: ['There is no page at this address', 'Check the spelling, or type the address of your home page.'],
    no_answer: ['The site did not answer', 'Check the address, or try again in a few minutes.'],
    no_website: ['No website answered at this address', 'Check the spelling, then try again.'],
    certificate: ['The secure version of this site is broken', 'Browsers warn visitors before they get in. Ask your host to renew the certificate, then try again.'],
    not_a_page: ['This address opens a file, not a web page', 'Type the address of your home page.']
  };
  // The service explains itself for AI assistants too: the reason stays, the status number and "no score" go.
  function plainReason(headline) {
    var text = tidy(headline).replace(/\s*\((?:HTTP |status )?\d{3}\)/g, '').replace(/\s*No score was given\.?/i, '').replace(/^(?:The site could not be read[.:]?|Citebase could not read \S+:)\s*/i, '').trim();
    return text.charAt(0).toUpperCase() + text.slice(1);
  }
  // {title, next}: what was seen instead of a score. null: the site was read.
  function unreadable(audit) {
    if (!audit || audit.status !== 'unreadable') return null;
    var words = Object.prototype.hasOwnProperty.call(UNREADABLE, audit.unreadable_kind) ? UNREADABLE[audit.unreadable_kind] : null;
    return words ? { title: words[0], next: words[1] }
      : { title: 'Your site could not be read', next: plainReason(audit.headline) || 'Check the address, then run the check again.' };
  }

  /* ---------- the to-do of a problem ---------- */
  function todoId(check) { return 'audit/' + String(check).toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 120); }
  // Titles are compared without "Fix: " and without the numbers in them: the limits in a check's name can change.
  function same(v) { return tidy(v, 400).toLowerCase().replace(/^fix: /, '').replace(/\d+/g, '#').replace(/[.]+$/, ''); }
  // The steps of the plan, [start of the check's name, what to do]: scripts/build_site.py takes them from connector/fix_rules.py.
  var STEPS = list((window.__CB || {}).siteSteps);
  function step(check) { return (STEPS.filter(function (s) { return String(check).indexOf(s[0]) === 0; })[0] || [])[1]; }
  // Every title a to-do for this check can have: the check's own name, today's words, the older ones and the plan's.
  function names(check) { return [check, W.say({ check: check }).title, W.older(check), step(check)].filter(Boolean).map(same); }
  function isOpen(t) { return t.status !== 'done' && t.status !== 'skipped'; }
  // The saved to-do of a check, an open one first. null when there is none.
  function todoFor(check, todos) {
    var id = same(todoId(check)), titles = names(check);
    var hits = list(todos).filter(function (t) {
      if (!t) return false;
      // An id of a whole problem decides alone: some checks share a title.
      if (/^audit\//.test(t.finding_id || '')) return same(t.finding_id) === id;
      return !!same(t.title) && titles.indexOf(same(t.title)) >= 0;
    });
    return hits.filter(isOpen)[0] || hits[0] || null;
  }
  function todo(f) {
    var url = (f.rows.filter(function (r) { return r.url; })[0] || {}).url;
    var seen = f.rows.filter(function (r) { return r.text; }).slice(0, 3).map(function (r) { return (r.url ? r.url + ': ' : '') + r.text; });
    return { title: f.title.slice(0, 200), finding_id: todoId(f.check), page_url: url || undefined,
      evidence: [f.where ? f.where + '.' : '', f.detail].concat(seen).filter(Boolean).join(' '), rationale: f.fix || undefined, status: 'open' };
  }

  // The Findings page gets one row for each page of a problem. Here a problem is one row again: {...the first row, id,
  // finding: the problem as above, todo: its saved to-do or null}. Other rows stay as they are. picked: the row an address
  // asks for, which keeps its id. todos: the saved ones; those made from one page of the problem count for it too.
  function grouped(rows, audit, picked, todos) {
    // An open to-do first. A finished one of a single page is not about the other pages of the problem.
    function todoOf(one, check) {
      var hits = list(todos).filter(function (t) { return t && one.ids.indexOf(t.finding_id) >= 0 && (isOpen(t) || one.ids.length === 1); }).concat(todoFor(check, todos) || []);
      return hits.filter(isOpen)[0] || hits[0] || null;
    }
    var known = list_(audit), problems = Object.create(null), order = [];
    list(rows).forEach(function (o) {
      if (o.channel !== 'technical') { order.push(o); return; }
      var one = problems[o.title];
      if (one) { one.ids.push(o.id); one.urls.push(o.page); return; }
      problems[o.title] = one = { ids: [o.id], urls: [o.page], row: o };
      order.push(one);
    });
    function place(title) { var at = known.findIndex(function (f) { return f.check === title; }); return at < 0 ? known.length : at; }
    var site = order.filter(function (x) { return x.ids; }).sort(function (a, b) { return place(a.row.title) - place(b.row.title); }), next = 0;
    return order.map(function (x) {
      if (!x.ids) return x;
      var one = site[next++], f = known[place(one.row.title)] || of({ check: one.row.title, level: one.row.severity, detail: one.row.suggested_action, example_urls: one.urls.filter(Boolean) });
      return Object.assign({}, one.row, { id: one.ids.indexOf(picked) >= 0 ? picked : one.ids[0], finding: f, todo: todoOf(one, one.row.title) });
    });
  }

  // The newest check could not read the site: {title, next, date}. The service keeps that note apart (site_unread), so the last
  // check that did read it stays readable. null when the newest check read the site.
  function unread(d) {
    var note = d.site_unread ? Object.assign({ status: 'unreadable' }, d.site_unread) : d.latest_audit, said = unreadable(note);
    return said && Object.assign({ date: note.date }, said);
  }
  CB.siteFindings = { unread: unread, list: list_, grouped: grouped, of: of, notes: notes, unreadable: unreadable, todoId: todoId, todoFor: todoFor, todo: todo, plainReason: plainReason };
})();
