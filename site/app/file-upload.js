/* "Choose a file" for the two things only the person has: visits from their analytics tool and their website's access log.
   The file is opened in this browser. Its text goes to the person's own project only: once to be checked without saving, and
   once more after "Save". The engine keeps the counts, never the file. */
(function () {
  'use strict';
  var CB = window.CB, h = CB.h, P = CB.parts;
  var MAX_CHARS = 1500000, MAX_WIRE = 1900000;   // the engine's own limit, and what fits in one request of 2 MB with its wrapping
  var MAX_FILE = 50 * 1024 * 1024, MAX_LINE = 8000;
  // Lines a bot may have left: a wide net, because the engine does the real counting. A test holds it against the engine's list.
  var BOT = /bot|spider|crawl|-user|anthropic|cohere|google-?other|externalagent|externalfetcher/i;
  var KINDS = {
    traffic: { title: 'Add your visits file', field: 'traffic_csv', answer: 'ai_traffic', save: 'Save these visits', accept: '.csv,.tsv,.txt,text/csv',
      how: 'Choose the file you exported from your analytics tool. In Google Analytics, open Reports, Acquisition, Traffic acquisition, set the first column to “Session source” and download it as CSV.' },
    bots: { title: 'Add your access log', field: 'server_log', answer: 'ai_bot_visits', save: 'Save these counts', accept: null,
      how: 'Choose your website’s access log, the list of every request your website got. Your web host has it, often under “Logs” or “Raw access”. A few days are enough.' }
  };
  var TOO_LARGE = 'This file is too large. Export one line for each month, or fewer days, and choose the new file.';
  var OTHER_KIND = 'Citebase cannot read this kind of file. ';

  function own(text) { var e = new Error(text); e.own = true; return e; }
  function starts(bytes, signs) { return signs.every(function (sign, i) { return bytes[i] === sign; }); }
  // What the first bytes say about the file, whatever its name is. '' for text.
  function refused(bytes, name, kind) {
    var wanted = kind === 'bots' ? 'Choose the log as a text file.' : 'Choose a CSV file.', packed = starts(bytes, [0x50, 0x4b, 3, 4]);
    if (starts(bytes, [0xd0, 0xcf, 0x11, 0xe0]) || (packed && /\.(xls\w?|ods|numbers)$/i.test(name))) return 'This is an Excel file. Save it as CSV in Excel, then choose the CSV file.';
    if (packed || starts(bytes, [0x1f, 0x8b])) return 'This file is packed. Unpack it, then choose the file inside.';
    if (starts(bytes, [0x25, 0x50, 0x44, 0x46])) return OTHER_KIND + wanted;
    return '';
  }
  function decode(bytes) {
    if (starts(bytes, [0xff, 0xfe])) return new TextDecoder('utf-16le').decode(bytes);
    if (starts(bytes, [0xfe, 0xff])) return new TextDecoder('utf-16be').decode(bytes);
    try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch (_) { return new TextDecoder('windows-1252').decode(bytes); }
  }
  function wire(text) { return new TextEncoder().encode(JSON.stringify(text)).length; }
  function fits(text) { return text.length <= MAX_CHARS && wire(text) <= MAX_WIRE; }
  function isBotLine(line) { return BOT.test(line); }
  // A log that is too large is shortened to the lines of bots, and when those are still too many to the last of them.
  function shorten(text) {
    var lines = text.split(/\r?\n/).filter(function (line) { return line.trim() && line.length <= MAX_LINE; });
    var bots = lines.filter(isBotLine), from = bots.length ? bots : lines, chars = 0, bytes = 2, at = from.length;
    while (at > 0) {
      chars += from[at - 1].length + 1; bytes += wire(from[at - 1]);
      if (chars > MAX_CHARS || bytes > MAX_WIRE) break;
      at--;
    }
    return { text: from.slice(at).join('\n'), cut: at > 0 && !!bots.length };
  }
  // {text, cut} of a chosen file, or an error with the sentence for the person.
  async function read(file, kind) {
    if (file.size > MAX_FILE) throw own(kind === 'bots' ? 'This log is too large. Choose the log of one day.' : TOO_LARGE);
    var bytes;
    try { bytes = new Uint8Array(await file.arrayBuffer()); } catch (_) { throw own('Your browser could not open this file. Choose it again.'); }
    var no = refused(bytes, file.name || '', kind);
    if (no) throw own(no);
    var text = decode(bytes);
    if (text.indexOf('\u0000') >= 0) throw own(OTHER_KIND + (kind === 'bots' ? 'Choose the log as a text file.' : 'Choose a CSV file.'));
    if (!text.trim()) throw own('This file is empty. Choose another file.');
    if (fits(text)) return { text: text, cut: false };
    if (kind !== 'bots') throw own(TOO_LARGE);
    return shorten(text);
  }

  // The engine asks how a date or a number is written. {word, options: [[label, style], …]}
  function question(raw) {
    var m = /can be read in two ways: "([^"]+)" is (.+?) or (.+?)\. Ask the user .*?\{"(dates|decimal)"/.exec(raw);
    if (!m) return null;
    var values = m[4] === 'dates' ? ['day first', 'month first'] : ['comma', 'point'];
    return { word: m[1], options: [m[2], m[3]].map(function (label, i) { var style = {}; style[m[4]] = values[i]; return [label, style]; }) };
  }
  // The engine words its refusals for an assistant that pastes text. The same facts for somebody who chose a file.
  var SAID = [
    [/No row had both a source and a visit count/, 'Citebase needs two columns: where each visit came from and how many visits. In Google Analytics these are “Session source” and “Sessions”.'],
    [/needs a header row and at least one row/, 'This file has no table. It needs a line with the names of the columns and at least one line of numbers.'],
    [/look like a web server access log/, 'This does not look like an access log. Each line of a log holds an address, a date and the name of the visitor’s browser or bot.'],
    [/no user-agent column/, 'This log does not say who the visitors were, so bots cannot be counted. Ask your web host for the “combined” log.']
  ];
  function said(error) {
    var raw = error.raw || error.message, known = SAID.find(function (s) { return s[0].test(raw); });
    return error.own ? error.message : known ? known[1] : CB.plainMessage(error.message).replace(/send (?=(?:it|the file) again)/g, 'choose ').replace(' Nothing was saved.', '');
  }

  /* ---------- what was found ---------- */
  function count(n, one, many) { return CB.num(n) + ' ' + (n === 1 ? one : many); }
  function sum(list, key) { return list.reduce(function (n, x) { return n + (Number(x[key]) || 0); }, 0); }
  function foundTraffic(found) {
    var as = found.read_as || {}, rows = as.first_rows || [];
    return [h('p', { class: 'p-title', text: found.ai_visits ? 'AI assistants sent ' + CB.num(found.ai_visits) + ' of the ' + CB.num(found.all_visits) + ' visits in this file.' : 'No visits from AI assistants in this file.' }),
      as.note ? h('p', { class: 'p-note', text: as.note }) : null,
      rows.length ? h('p', { class: 'p-text', text: 'The first lines, as Citebase reads them:' }) : null,
      rows.length ? P.rows(rows, function (r) { return line(r.source, count(r.visits, 'visit', 'visits') + (r.month ? ', ' + CB.short(r.month) : '')); }, { first: 5 }) : null];
  }
  function foundBots(found, cut) {
    var bots = found.bots || [], when = found.period && found.period.from ? ', from ' + CB.day(found.period.from) + ' to ' + CB.day(found.period.to) : '';
    return [h('p', { class: 'p-title', text: bots.length ? P.plural(bots.length, 'AI and search bot', 'AI and search bots') + ' asked for your pages ' + count(sum(bots, 'requests'), 'time', 'times') + when + '.' : 'No AI or search bots in this log.' }),
      cut ? h('p', { class: 'p-note', text: 'This log is very large, so only its last part was counted.' }) : null,
      bots.length ? P.rows(bots, function (b) { return line(b.bot + ' (' + b.owner + ')', count(b.requests, 'request', 'requests') + (b.blocked ? ', ' + CB.num(b.blocked) + ' refused' : '')); }, { first: 6 }) : null];
  }
  function line(name, value) { return h('div', { class: 'up-line' }, h('span', { class: 'p-text', text: name }), h('span', { text: value })); }

  /* ---------- the window ---------- */
  function open(project, kind, done) {
    if (CB.flows.sampleOnly()) return;
    var what = KINDS[kind], session = CB.sessionId(), turn = 0, file = null, style = {};
    var input = h('input', { type: 'file', accept: what.accept, 'aria-label': what.title, hidden: true, onchange: function () { chosen(input.files && input.files[0]); } });
    var state = h('div', { class: 'up-state', 'aria-live': 'polite' });
    var win = CB.flows.dialog(what.title, h('div', { class: 'p-page up-box' }, h('p', { class: 'p-text', text: what.how }),
      h('p', { class: 'p-note', text: 'The counts go to your own project. The file itself is not kept.' }), state, input), [{ label: 'Cancel', ghost: true }]);
    function show() { CB.clear(state); Array.prototype.slice.call(arguments).flat().filter(Boolean).forEach(function (node) { state.appendChild(node); }); }
    function picker(label, look) { return P.button(label, function () { input.value = ''; input.click(); }, { look: look }); }
    function again(text) { show(h('p', { class: 'form-err', role: 'alert', text: text }), picker('Choose another file', 'main')); }
    function mine(now) { return now === turn && session === CB.sessionId() && !win.closed && win.el.open !== false; }
    function args(more) {
      var out = { project: project }; out[what.field] = file.text;
      return Object.assign(out, Object.keys(style).length ? { file_style: style } : null, more);
    }
    async function chosen(picked) {
      if (!picked) return;
      var now = ++turn;
      style = {}; show(h('p', { class: 'p-text', text: 'Reading ' + picked.name + '…' }));
      try { var got = await read(picked, kind); if (!mine(now)) return; file = got; } catch (e) { if (mine(now)) again(said(e)); return; }
      check(now);
    }
    async function check(now) {
      show(h('p', { class: 'p-text', text: 'Checking the file. Nothing is saved yet.' }));
      try { var reply = await CB.tool('save_results', args({ check_only: true })); } catch (e) { if (mine(now)) unsure(e, now); return; }
      if (mine(now)) found(reply[what.answer] || {});
    }
    function unsure(e, now) {
      var ask = question(e.raw || e.message);
      if (!ask) { again(said(e)); return; }
      show(h('p', { class: 'p-title', text: 'What does “' + ask.word + '” mean in your file?' }), h('div', { class: 'up-row' }, ask.options.map(function (o) {
        return P.button(o[0], function () { style = Object.assign({}, style, o[1]); check(now); });
      })));
    }
    function found(result) {
      var err = h('p', { class: 'form-err', role: 'alert' }), save = P.button(what.save, function () { keep(save, err); }, { look: 'main' });
      show(kind === 'bots' ? foundBots(result, file.cut) : foundTraffic(result), err, h('div', { class: 'up-row' }, save, picker('Choose another file')));
    }
    function keep(btn, err) {
      err.textContent = '';
      win.hold(btn, 'Saving…', function () { return CB.tool('save_results', args()); }).then(function () {
        if (session !== CB.sessionId()) return;
        win.close(); CB.refresh(); CB.toast(kind === 'bots' ? 'Bot visits saved' : 'Visits saved'); if (done) done();
      }, function (e) { err.textContent = said(e); });
    }
    show(picker('Choose a file', 'main'));
  }

  CB.fileUpload = { open: open, isBotLine: isBotLine, MAX_CHARS: MAX_CHARS };
})();
