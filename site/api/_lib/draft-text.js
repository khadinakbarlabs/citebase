'use strict';
// The text of a draft, understood once for every place it is copied to. A draft is plain text with simple marks:
// # headings, **bold**, *slanted*, [links](https://…), ![pictures](https://…), "- " and "1. " lists and | tables |.
//   blocksOf(source)          the draft as blocks, each with the exact source it came from
//   sourceOf(blocks, before)  blocks as a draft again; what is also in `before` comes back exactly as it was written there
//   htmlOf(source)            safe HTML: everything typed is escaped, pictures only from https addresses
// Blocks: {type: 'heading', level, spans}, {type: 'para', spans}, {type: 'item', level, ordered, number, spans},
//         {type: 'table', rows: [[spans]]}. Spans: {text, bold, italic, link} or {picture: {url, alt}, link}.
const WEB = '(?:https?:\\/\\/(?:[^\\s()<>"]|\\([^\\s()<>"]*\\))+)';
const TITLED = '(?:\\s+"[^"\\n]*")?';
const PICTURE_SOURCE = '!\\[((?:\\\\.|[^\\]\\\\\\n]){0,1000})\\]\\((' + WEB + ')' + TITLED + '\\)';
const PICTURE = new RegExp(PICTURE_SOURCE, 'y');
const LINK = new RegExp('\\[((?:\\\\[^]|!\\[[^\\]\\n]{0,1000}\\]\\([^\\s()]+\\)|[^\\[\\]\\\\]){1,2000})\\]\\((' + WEB + '|(?:mailto|tel):[^\\s()<>"]+)' + TITLED + '\\)', 'y');
const HEADING = /^\s*(#{1,6})\s+(\S.*)$/;
const ITEM = /^(\s*)([-*•]|\d{1,9}[.)])\s+(\S.*)$/;
const DIVIDER = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
const ESCAPABLE = /[\\`*_[\]|!#()>+.~<•-]/;
const BREAK = /<br\s*\/?>/gi;
const WORD = /[\p{L}\p{N}_]/u;
// Google Docs drops these by itself: control characters and the private-use range.
const UNSEEN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\ue000-\uf8ff]/g;
const MAX_LEVEL = 8;

const blank = text => !String(text || '').trim();
const space = c => c === undefined || /\s/.test(c);

/* ---------- words inside a paragraph ---------- */
function at(pattern, text, index) { pattern.lastIndex = index; return pattern.exec(text); }
function runAt(text, i) { let n = 1; while (text[i + n] === text[i]) n++; return n; }

// Where the mark that opened before `from` is closed, or -1.
function closing(text, from, mark) {
  const char = mark[0], want = mark.length;
  let single = false, double = false;
  for (let i = from; i < text.length;) {
    const c = text[i];
    if (c === '\\') { i += 2; continue; }
    if (c === '`') { const end = text.indexOf('`', i + 1); i = end < 0 ? i + 1 : end + 1; continue; }
    if (c === '[' || c === '!') { const found = at(c === '[' ? LINK : PICTURE, text, i); if (found) { i += found[0].length; continue; } }
    if (c !== char) { i++; continue; }
    const n = runAt(text, i), can = i > from && !space(text[i - 1]) && (char !== '_' || !WORD.test(text[i + n] || ''));
    if (can) {
      if (n === want) return i;
      if (want === 1 && n === 3) return double ? i + 2 : i;
      if (want === 2 && n === 3) return single ? i + 1 : i;
    }
    if (n === 1) single = !single;
    if (n === 2) double = !double;
    i += n;
  }
  return -1;
}
const MARKS = {1: [1], 2: [2], 3: [3, 1, 2]};
const GIVES = {1: {italic: true}, 2: {bold: true}, 3: {bold: true, italic: true}};
function emphasis(text, i, never) {
  const char = text[i], n = runAt(text, i), before = text[i - 1];
  if (!MARKS[n] || space(text[i + n]) || (char === '_' ? WORD.test(before || '') : /\d/.test(before || ''))) return null;
  let found = null;
  for (const len of MARKS[n]) {
    const mark = char.repeat(len);
    if (never.has(mark)) continue;
    const end = closing(text, i + len, mark);
    // Of ***a* b** the mark that closes last is the outer one.
    if (end > i + len) { if (!found || end > found.end) found = {from: i + len, end, len, gives: GIVES[len]}; if (len === 3) return found; }
    else never.add(mark);
  }
  return found;
}
function spansOf(text, marks = {}) {
  const out = [], never = new Set();
  let plain = '';
  const push = () => { if (plain) out.push({...marks, text: plain}); plain = ''; };
  for (let i = 0; i < text.length;) {
    const c = text[i];
    if (c === '\\' && ESCAPABLE.test(text[i + 1] || '')) { plain += text[i + 1]; i += 2; continue; }
    if (c === '`') { const end = text.indexOf('`', i + 1), to = end < 0 ? i + 1 : end + 1; plain += text.slice(i, to); i = to; continue; }
    const picture = c === '!' && at(PICTURE, text, i);
    if (picture) { push(); out.push({...marks, picture: {url: picture[2], alt: unescaped(picture[1])}}); i += picture[0].length; continue; }
    const link = c === '[' && !marks.link && at(LINK, text, i);
    if (link) { push(); out.push(...spansOf(link[1], {...marks, link: link[2]})); i += link[0].length; continue; }
    if (c === '*' || c === '_') {
      const found = emphasis(text, i, never);
      if (found) { push(); out.push(...spansOf(text.slice(found.from, found.end), {...marks, ...found.gives})); i = found.end + found.len; continue; }
      const n = runAt(text, i); plain += text.slice(i, i + n); i += n; continue;
    }
    plain += c; i++;
  }
  push();
  return out;
}
const unescaped = text => text.replace(/\\(.)/g, (all, c) => ESCAPABLE.test(c) ? c : all);

/* ---------- blocks ---------- */
// The cells of one table row: split at every | that is not escaped.
function cellsOf(line) {
  const cells = [''], text = line.trim().replace(/^\|/, '');
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\\' && i + 1 < text.length) { cells[cells.length - 1] += text[i] + text[++i]; continue; }
    if (text[i] === '|') cells.push(''); else cells[cells.length - 1] += text[i];
  }
  if (cells.length > 1 && blank(cells[cells.length - 1])) cells.pop();
  return cells.map(cell => cell.trim());
}
const tableAt = (lines, i) => i + 1 < lines.length && lines[i].includes('|') && lines[i + 1].includes('|') && DIVIDER.test(lines[i + 1])
  && cellsOf(lines[i]).length === cellsOf(lines[i + 1]).length;
const cellSpans = cell => spansOf(cell.replace(BREAK, '\n').split('\n').map(line => line.trim()).join('\n'));
const width = indent => indent.replace(/\t/g, '    ').length;

function blocksOf(source) {
  const text = String(source == null ? '' : source).replace(/\r\n?/g, '\n'), lines = text.split('\n'), starts = [];
  lines.reduce((from, line) => { starts.push(from); return from + line.length + 1; }, 0);
  const blocks = [];
  let done = 0, indents = [];
  function add(block, first, last) {
    const end = starts[last] + lines[last].trimEnd().length;
    blocks.push({...block, sep: text.slice(done, starts[first]), raw: text.slice(starts[first], end)});
    done = end;
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (blank(line)) continue;
    const item = ITEM.exec(line), heading = !item && HEADING.exec(line);
    let last = i;
    if (item) {
      const indent = width(item[1]);
      while (indents.length && indent < indents[indents.length - 1]) indents.pop();
      if (!indents.length || indent >= indents[indents.length - 1] + 2) indents.push(indent);
      // A line that is moved in under an item belongs to it.
      while (last + 1 < lines.length && /^\s{2,}\S/.test(lines[last + 1]) && !ITEM.test(lines[last + 1]) && !HEADING.test(lines[last + 1]) && !tableAt(lines, last + 1)) last++;
      const words = [item[3], ...lines.slice(i + 1, last + 1)].map(one => one.trim()).join('\n'), ordered = /\d/.test(item[2]);
      add({type: 'item', level: Math.min(indents.length - 1, MAX_LEVEL), ordered, number: ordered ? parseInt(item[2], 10) : null, spans: spansOf(words)}, i, last);
      i = last; continue;
    }
    indents = [];
    if (tableAt(lines, i)) {
      last = i + 1;
      while (last + 1 < lines.length && !blank(lines[last + 1]) && lines[last + 1].includes('|')) last++;
      const rows = [line, ...lines.slice(i + 2, last + 1)].map(row => cellsOf(row).map(cellSpans)), wide = Math.max(...rows.map(row => row.length));
      add({type: 'table', rows: rows.map(row => [...row, ...Array(wide - row.length).fill([])])}, i, last);
      i = last; continue;
    }
    if (heading) { add({type: 'heading', level: heading[1].length, spans: spansOf(heading[2].trim())}, i, i); continue; }
    while (last + 1 < lines.length && !blank(lines[last + 1]) && !ITEM.test(lines[last + 1]) && !HEADING.test(lines[last + 1]) && !tableAt(lines, last + 1)) last++;
    add({type: 'para', spans: spansOf(lines.slice(i, last + 1).map(one => one.trim()).join('\n'))}, i, last);
    i = last;
  }
  return blocks;
}

/* ---------- what two blocks have in common ---------- */
// Two spellings of the same thing get the same key: _a_ and *a*, a bold space, a picture with another description.
function spansKey(spans) {
  const parts = [];
  for (const span of spans) {
    if (span.picture) { parts.push(['!' + span.picture.url, '']); continue; }
    const text = span.text.replace(UNSEEN, '').replace(/[^\S\n]*\n[^\S\n]*/g, '\n');
    const marks = (span.bold ? 'b' : '') + (span.italic ? 'i' : '') + (span.link ? '@' + span.link : '');
    for (const piece of text.match(/\s+|\S+/g) || []) {
      const on = blank(piece) ? '' : marks, prev = parts[parts.length - 1];
      // A space takes the marks of the words around it: it looks the same either way.
      if (blank(piece)) { parts.push([null, piece]); continue; }
      const before = parts[parts.length - 2];
      if (prev && prev[0] === null && before && before[0] === on) { before[1] += prev[1] + piece; parts.pop(); }
      else if (prev && prev[0] === on) prev[1] += piece;
      else parts.push([on, piece]);
    }
  }
  while (parts.length && parts[0][0] === null) parts.shift();
  while (parts.length && parts[parts.length - 1][0] === null) parts.pop();
  const joined = [];
  for (const [marks, text] of parts) {
    const prev = joined[joined.length - 1];
    if (marks === null && prev && prev[0] === null) prev[1] += text; else joined.push([marks, text]);
  }
  return JSON.stringify(joined);
}
// The first row of a table is its heading: whether its words are bold as well says nothing.
const allBold = row => row.some(cell => cell.length) && row.every(cell => cell.every(span => span.picture || span.bold || blank(span.text)));
const headed = rows => allBold(rows[0]) ? [rows[0].map(cell => cell.map(({bold, ...span}) => span)), ...rows.slice(1)] : rows;
function keyOf(block) {
  if (block.type === 'table') return 't' + JSON.stringify(headed(block.rows).map(row => row.map(spansKey)));
  const kind = block.type === 'heading' ? 'h' + block.level : block.type === 'item' ? 'i' + block.level + (block.ordered ? 'n' : '') : 'p';
  return kind + spansKey(block.spans);
}

const allSpans = block => block.type === 'table' ? block.rows.flat(2) : block.spans;

/* ---------- blocks back to text ---------- */
const safeUrl = url => url.replace(/[\s()<>"]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0'));
const linkUrl = url => new RegExp('^(?:' + WEB + '|(?:mailto|tel):[^\\s()<>"]+)$').test(url) ? url : safeUrl(url);
const pictureSource = ({url, alt}) => '![' + String(alt || '').replace(/\s+/g, ' ').replace(/[\\[\]]/g, '\\$&') + '](' + linkUrl(url) + ')';

// Puts the marks around neighbours that share them, and spaces outside the marks.
const BOLD_FIRST = [['bold', '**'], ['italic', '*']], SLANTED_FIRST = [...BOLD_FIRST].reverse();
function marked(units, marks = BOLD_FIRST) {
  if (!marks.length) return units.map(unit => unit.source).join('');
  const [[name, mark], ...rest] = marks, runs = [];
  for (const unit of units) {
    const prev = runs[runs.length - 1], on = blank(unit.source) ? !!prev && prev.on : !!unit[name];
    if (prev && prev.on === on) prev.units.push(unit); else runs.push({on, units: [unit]});
  }
  return runs.map(run => {
    const inner = marked(run.units, rest);
    if (!run.on || blank(inner)) return inner;
    const [, before, words, after] = /^(\s*)([^]*?)(\s*)$/.exec(inner);
    return before + mark + words + mark + after;
  }).join('');
}
function spansSource(spans, escape, order = BOLD_FIRST) {
  const units = [];
  for (let i = 0; i < spans.length;) {
    const link = spans[i].link;
    let end = i + 1;
    while (link && end < spans.length && spans[end].link === link) end++;
    const group = spans.slice(i, end), one = group.map(span => ({...span, source: span.picture ? pictureSource(span.picture) : escape(span.text)}));
    i = end;
    if (!link) { units.push(...one); continue; }
    const words = group.filter(span => span.picture || !blank(span.text)), all = name => words.length > 0 && words.every(span => span[name]);
    const bold = all('bold'), italic = all('italic');
    units.push({bold, italic, source: '[' + marked(one.map(unit => ({...unit, bold: !bold && unit.bold, italic: !italic && unit.italic})), order) + '](' + linkUrl(link) + ')'});
  }
  return marked(units, order);
}
const AS_IS = text => text;
const ESCAPED = text => text.replace(/[\\`*_[\]]|!(?=\[|$)/g, '\\$&');
const EVERY_LINE = source => source.replace(/\|/g, '\\|').split('\n').map(line => line.replace(/^(\s*)([-•#]|\\\*(?=\s))/, (all, indent, c) => indent + (c.length > 1 ? c : '\\' + c)).replace(/^(\s*\d+)([.)])/, (all, number, dot) => number + '\\' + dot)).join('\n');
// The shortest spelling that reads back as exactly these words. Words with a literal * or | in them get a backslash only when needed.
function spelled(spans, fits) {
  const tries = [() => spansSource(spans, AS_IS), () => spansSource(spans, ESCAPED), () => EVERY_LINE(spansSource(spans, ESCAPED)),
    () => EVERY_LINE(spansSource(spans, ESCAPED, SLANTED_FIRST))];
  let source = '';
  for (const spell of tries) { source = spell(); if (fits(source)) return source; }
  return source;
}
const single = (block, source) => { const read = blocksOf(source); return read.length === 1 && keyOf(read[0]) === keyOf(block); };
const oneLine = spans => spans.map(span => span.picture ? span : {...span, text: span.text.replace(/\s*\n\s*/g, ' ')});
function tableSource(block) {
  const rows = headed(block.rows).map(row => row.map(cell => {
    const key = spansKey(cell);
    return spelled(cell, source => spansKey(cellSpans(source)) === key).replace(/(^|[^\\])((?:\\\\)*)\|/g, (all, start, slashes) => start + slashes + '\\|').replace(/[^\S\n]*\n[^\S\n]*/g, '<br>').trim();
  }));
  const line = cells => '| ' + cells.join(' | ') + ' |';
  return [line(rows[0]), line(rows[0].map(() => '---')), ...rows.slice(1).map(line)].join('\n');
}
function blockSource(block, literal) {
  if (block.type === 'table') return tableSource(block);
  const flat = block.type === 'heading' ? {...block, spans: oneLine(block.spans)} : block;
  const prefix = block.type === 'heading' ? '#'.repeat(block.level) + ' ' : '';
  if (literal) return prefix + spansSource(flat.spans, AS_IS).trim();
  return prefix + spelled(flat.spans, source => single(flat, prefix + source.trim())).trim();
}

// `literal`: the words hold their marks already (docs that were made before the marks were carried over).
function sourceOf(blocks, before = '', {literal = false} = {}) {
  const old = blocksOf(before), keys = old.map(keyOf), places = new Map(), pictures = new Map(), used = new Set();
  keys.forEach((key, i) => { if (places.has(key)) places.get(key).push(i); else places.set(key, [i]); });
  // A doc keeps the address of a picture, not its description or the link on it: those are taken from the draft.
  for (const span of old.flatMap(allSpans)) if (span.picture && !pictures.has(span.picture.url)) pictures.set(span.picture.url, span);
  const described = spans => spans.map(span => {
    const known = span.picture && pictures.get(span.picture.url);
    return known ? {...span, link: span.link || known.link, picture: known.picture} : span;
  });
  let out = '', cursor = -1, last = -2, wasItem = false, list = [];
  // The same words in the draft: right after the block before, else further down, else anywhere not taken yet.
  function place(key) {
    if (keys[last + 1] === key && !used.has(last + 1)) return last + 1;
    const free = (places.get(key) || []).filter(i => !used.has(i));
    return free.find(i => i > cursor) ?? free[0] ?? null;
  }
  blocks.forEach((given, n) => {
    const block = given.type === 'table' ? {...given, rows: given.rows.map(row => row.map(described))} : {...given, spans: described(given.spans)};
    const i = place(keyOf(block)), from = i === null ? null : old[i], follows = i !== null && (n ? i === last + 1 : i === 0);
    let source = from ? from.raw : null;
    if (block.type !== 'item') list = [];
    else source = itemSource(block, from, follows, list, literal);
    if (source === null) source = blockSource(block, literal);
    const isItem = block.type === 'item';
    out += (!n ? '' : follows ? from.sep : isItem && wasItem ? '\n' : '\n\n') + (n ? source : source.replace(/^\s+/, ''));
    if (i !== null) { used.add(i); cursor = i; last = i; } else last = -2;
    wasItem = isItem;
  });
  return out.trim();
}
// One list line with its number and its place under the items above it. `list` holds what stands there per level.
function itemSource(block, from, follows, list, literal) {
  const level = Math.min(block.level, list.length), above = level ? list[level - 1] : null, beside = list[level];
  list.length = Math.min(list.length, level + 1);
  const next = beside && beside.ordered === block.ordered ? beside.number + 1 : from && from.ordered && follows ? from.number : 1;
  if (from && from.level === level && (follows || !beside || width(/^\s*/.exec(from.raw)[0]) === beside.indent)) {
    const [, indent, mark] = /^(\s*)([-*•]|\d+[.)])/.exec(from.raw);
    const keep = !block.ordered || (follows && !(beside && beside.changed)) || from.number === next;
    list[level] = {ordered: block.ordered, number: keep ? from.number : next, indent: width(indent), wide: mark.length + 1, changed: !keep || !!(beside && beside.changed)};
    return keep ? from.raw : from.raw.replace(/\d+/, String(next));
  }
  const mark = block.ordered ? next + '.' : '-', indent = beside ? beside.indent : above ? above.indent + above.wide : 0;
  list[level] = {ordered: block.ordered, number: next, indent, wide: mark.length + 1, changed: true};
  const start = ' '.repeat(indent) + mark + ' ', under = '\n' + ' '.repeat(indent + mark.length + 1);
  const words = literal ? spansSource(block.spans, AS_IS) : spelled(block.spans, source => {
    const read = blocksOf('- ' + source.trim().replace(/\n/g, '\n  '));
    return read.length === 1 && spansKey(read[0].spans) === spansKey(block.spans);
  });
  return start + words.trim().replace(/\n/g, under);
}

/* ---------- HTML ---------- */
const escapeHtml = text => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
function pictureHtml({url, alt}) {
  if (/^https:\/\//.test(url)) return '<img src="' + escapeHtml(url) + '" alt="' + escapeHtml(alt || '') + '">';
  return '<a href="' + escapeHtml(url) + '">' + escapeHtml(alt || url) + '</a>';  // a shop page cannot show it: the way to it stays
}
function spansHtml(spans, lineBreak = ' ') {
  let out = '';
  for (let i = 0; i < spans.length;) {
    const link = spans[i].link;
    let end = i + 1;
    while (link && end < spans.length && spans[end].link === link) end++;
    const inner = spans.slice(i, end).map(span => {
      if (span.picture) return link && !/^https:/.test(span.picture.url) ? escapeHtml(span.picture.alt || span.picture.url) : pictureHtml(span.picture);
      const words = escapeHtml(span.text).replace(/\n/g, lineBreak), slanted = span.italic ? '<em>' + words + '</em>' : words;
      return span.bold ? '<strong>' + slanted + '</strong>' : slanted;
    }).join('');
    out += link ? '<a href="' + escapeHtml(link) + '">' + inner + '</a>' : inner;
    i = end;
  }
  return out;
}
// Items from `from` on that stand at least as deep as the first one: [html, the index after them].
function listHtml(items, from) {
  const {level, ordered, number} = items[from], tag = ordered ? 'ol' : 'ul';
  let out = '<' + tag + (ordered && number !== 1 ? ' start="' + number + '"' : '') + '>', i = from;
  while (i < items.length && items[i].level === level && items[i].ordered === ordered) {
    out += '<li>' + spansHtml(items[i].spans);
    i++;
    while (i < items.length && items[i].level > level) { const [inner, next] = listHtml(items, i); out += inner; i = next; }
    out += '</li>';
  }
  return [out + '</' + tag + '>', i];
}
function tableHtml(rows) {
  const row = (cells, tag) => '<tr>' + cells.map(cell => '<' + tag + '>' + spansHtml(cell, '<br>') + '</' + tag + '>').join('') + '</tr>';
  const [head, ...body] = headed(rows);
  return '<table><thead>' + row(head, 'th') + '</thead>' + (body.length ? '<tbody>' + body.map(cells => row(cells, 'td')).join('') + '</tbody>' : '') + '</table>';
}
function htmlOf(source) {
  const blocks = blocksOf(source), out = [];
  for (let i = 0; i < blocks.length;) {
    const block = blocks[i];
    if (block.type === 'item') {
      let end = i;
      while (end < blocks.length && blocks[end].type === 'item') end++;
      const items = blocks.slice(i, end);
      for (let from = 0; from < items.length;) { const [html, next] = listHtml(items, from); out.push(html); from = next; }
      i = end; continue;
    }
    if (block.type === 'table') out.push(tableHtml(block.rows));
    else if (block.type === 'heading') { const tag = 'h' + Math.min(block.level + 1, 6); out.push('<' + tag + '>' + spansHtml(block.spans) + '</' + tag + '>'); }
    else out.push('<p>' + spansHtml(block.spans) + '</p>');
    i++;
  }
  return out.join('\n');
}

module.exports = {allSpans, blocksOf, sourceOf, htmlOf, spansOf, spansKey, keyOf, allBold};
