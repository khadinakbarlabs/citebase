/* "Copy for AI": the project page that is shown, as plain text to paste into an AI assistant.
   It reads the page that stands there, so every number and name is the one on screen. Nothing is asked from the
   service and nothing is sent anywhere: the text goes to the clipboard, or into a window to copy by hand. */
(function () {
  'use strict';
  var CB = window.CB, h = CB.h;
  var MAX_CHARS = 20000; // room for a long page; more than that no chat takes in one paste
  var CUT = '(The rest of this page is left out. Open the dashboard link to read it.)';
  // Things to press or fill in say nothing about the results. A button can be the exception: see holds().
  var CONTROLS = { BUTTON: 1, INPUT: 1, SELECT: 1, TEXTAREA: 1, NAV: 1, DIALOG: 1, SCRIPT: 1, STYLE: 1, TEMPLATE: 1 };
  // Buttons with these roles only move around the page, and a fold of this kind is a menu.
  var MOVES = { tab: 1, menuitem: 1, option: 1, 'switch': 1 }, MENU = 'project-tools';
  var BLOCKS = { P: 1, DIV: 1, SECTION: 1, ARTICLE: 1, HEADER: 1, FOOTER: 1, ASIDE: 1, H1: 1, H2: 1, H3: 1, H4: 1, H5: 1, H6: 1, UL: 1, OL: 1, DL: 1, DT: 1, DD: 1,
    TABLE: 1, THEAD: 1, TBODY: 1, TFOOT: 1, FIGURE: 1, FIGCAPTION: 1, DETAILS: 1, SUMMARY: 1, BLOCKQUOTE: 1, PRE: 1, FORM: 1, FIELDSET: 1, BR: 1, HR: 1 };
  var PRESSED = ['btn', 'p-btn', 'chip-btn'];

  function tagOf(node) { return String(node.tagName || node.tag || '').toUpperCase(); }
  function isText(node) { return node.nodeType === 3 || node.tag === '#text'; }
  function kids(node) { return Array.prototype.slice.call(node.childNodes || node.children || []); }
  function attr(node, name) { return node.getAttribute ? node.getAttribute(name) : null; }
  function tidy(text) { return String(text || '').replace(/\s+/g, ' ').trim(); }
  // Left out: what is hidden from everybody, what is only decoration, and what the style sheet does not draw.
  function unseen(node) {
    if (node.hidden === true || attr(node, 'hidden') != null || attr(node, 'aria-hidden') === 'true') return true;
    if (typeof window.getComputedStyle !== 'function' || node.nodeType !== 1) return false;
    var style = window.getComputedStyle(node);
    return !!style && (style.display === 'none' || style.visibility === 'hidden');
  }
  function pressed(node) {
    return attr(node, 'role') === 'button' || (!!node.classList && PRESSED.some(function (name) { return node.classList.contains(name); }));
  }
  // A picture says what it shows in its label. One without a label has nothing to read.
  function picture(node, tag) {
    var label = tidy(attr(node, 'aria-label'));
    return attr(node, 'role') === 'img' || tag === 'SVG' || tag === 'IMG' ? { label: label || tidy(attr(node, 'alt')) } : null;
  }
  // A fold whose title is only a mark ("?", "i") carries its name in a label; the mark itself says nothing.
  function mark(node, tag) { return tag === 'SUMMARY' && attr(node, 'aria-label') != null; }
  function menu(node, tag) { return tag === 'DETAILS' && !!node.classList && node.classList.contains(MENU); }
  function skipped(node, tag) { return !tag || CONTROLS[tag] || unseen(node) || pressed(node) || mark(node, tag) || menu(node, tag); }
  // How many separate pieces of words a button is built of ("Clicks", "2,171", "▲ 12%" are three).
  function pieces(node) {
    if (isText(node)) return tidy(node.nodeValue == null ? node.textContent : node.nodeValue) ? 1 : 0;
    var tag = tagOf(node);
    return !tag || unseen(node) || picture(node, tag) ? 0 : kids(node).reduce(function (sum, kid) { return sum + pieces(kid); }, 0);
  }
  // Some results are buttons: a number that swaps the chart, the share of one AI tool that filters the page, an answer
  // that opens. Such a button is built of several pieces (a name and a value) and is either one of a set to choose from
  // (aria-pressed) or all the words its list item or table cell has (whole). "Run AI check", "Add", a tab, a sorter, or
  // "Edit" beside a name is none of that.
  function holds(node, tag, whole) {
    if (tag !== 'BUTTON' || unseen(node) || pressed(node) || MOVES[attr(node, 'role')]) return false;
    return (whole || attr(node, 'aria-pressed') != null) && pieces(node) > 1;
  }
  // All the words of one cell, list item or button on one line. heading: the title of a column may be a button that
  // sorts; it is read. whole: the buttons here are all the words there are.
  function flat(node, heading, whole) {
    if (isText(node)) return String(node.nodeValue == null ? node.textContent : node.nodeValue);
    var tag = tagOf(node), read = holds(node, tag, whole) || (heading && tag === 'BUTTON' && !unseen(node));
    if (skipped(node, tag) && !read) return '';
    var image = picture(node, tag);
    return image ? image.label : shown(node, tag).map(function (kid) { return flat(kid, heading, whole); }).join(' ');
  }
  // One list item or table cell. Without words of its own, its button is what it says.
  function cell(node, heading) { return tidy(flat(node, heading, false)) || tidy(flat(node, heading, true)); }
  // A fold that is shut shows its title only.
  function shown(node, tag) {
    if (tag !== 'DETAILS' || node.open === true || attr(node, 'open') != null) return kids(node);
    return kids(node).filter(function (kid) { return tagOf(kid) === 'SUMMARY'; });
  }

  // out.lines: finished lines. out.now: the line that is being written.
  function close(out) { var line = tidy(out.now); out.now = ''; if (line && out.lines[out.lines.length - 1] !== line) out.lines.push(line); }
  function walk(node, out) {
    if (isText(node)) { out.now += String(node.nodeValue == null ? node.textContent : node.nodeValue); return; }
    var tag = tagOf(node);
    if (holds(node, tag, false)) { close(out); out.now = flat(node, false, true); close(out); return; }
    if (skipped(node, tag)) return;
    var image = picture(node, tag);
    if (image) { close(out); out.now = image.label; close(out); return; }
    if (tag === 'TR') { close(out); out.now = kids(node).map(function (part) { return cell(part, tagOf(part) === 'TH'); }).filter(Boolean).join(' | '); close(out); return; }
    if (tag === 'LI') { close(out); var item = cell(node, false); out.now = item ? '- ' + item : ''; close(out); return; }
    if (BLOCKS[tag]) close(out);
    shown(node, tag).forEach(function (kid) { walk(kid, out); });
    if (BLOCKS[tag]) close(out);
  }
  function pageLines(body) {
    var out = { lines: [], now: '' };
    if (body) walk(body, out);
    close(out);
    return out.lines;
  }

  // The address of the page that is shown. The service names the dashboard; without that, the page names itself.
  function link(data) {
    var named = String((data || {}).dashboard_url || '').split('#')[0];
    var base = named || location.origin + location.pathname;
    if (CB.demo && base.indexOf('demo=1') < 0) base += '?demo=1';
    return base + (location.hash || '');
  }
  function lastCheck(data) {
    var rounds = ((data || {}).snapshots || []).filter(function (round) { return round && round.saved_on; });
    return rounds.length ? CB.day(rounds[rounds.length - 1].saved_on) : 'none yet';
  }
  function head(shell) {
    var data = shell.data || {}, brand = data.brand || {}, site = brand.site || (brand.domain ? 'https://' + brand.domain : '');
    var title = String(document.title || '').split(' · ')[0];
    return [shell.name + (title && title !== shell.name ? ': ' + title : ''), site ? 'Website: ' + CB.host(site) : '',
      'Last AI check: ' + lastCheck(data), 'Dashboard: ' + link(data)].filter(Boolean);
  }
  // shell: {name, data, body} of the project page that stands there (app.js).
  function text(shell) {
    var top = head(shell), lines = pageLines(shell.body), kept = [], size = top.join('\n').length;
    for (var i = 0; i < lines.length; i++) {
      size += lines[i].length + 1;
      if (size > MAX_CHARS) { kept.push(CUT); break; }
      kept.push(lines[i]);
    }
    return top.concat(kept.length ? [''] : [], kept).join('\n');
  }

  // The browser may refuse the clipboard (an old one, a page inside another page). Then the words stand in a window, marked.
  function byHand(words, title) {
    var box = h('textarea', { class: 'as-copy-box', readonly: true, rows: '12', 'aria-label': 'Text to copy' });
    box.value = words;
    CB.flows.dialog(title, h('div', { class: 'as-copy' },
      h('p', { text: 'Your browser did not let Citebase copy this. Select the text below and copy it by hand.' }),
      h('label', { class: 'field' }, h('span', { text: 'Text to copy' }), box)), [{ label: 'Close', ghost: true }], { wide: true });
    box.focus();
    if (box.select) box.select();
  }
  // title: the name of the window when the words must be copied by hand. btn: says "Copied" for a moment.
  function copy(words, title, btn) {
    var sent;
    try { sent = navigator.clipboard.writeText(words); } catch (e) { sent = Promise.reject(e); }
    return Promise.resolve(sent).then(function () {
      CB.toast('Copied');
      if (btn) CB.done(btn, 'Copied');
      return true;
    }, function () { byHand(words, title); return false; });
  }

  CB.copyForAI = { text: text, copy: copy, run: function (shell) { return copy(text(shell), 'Copy for AI'); } };
})();
