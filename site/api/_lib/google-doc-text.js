'use strict';
// A draft as a Google Doc and a Google Doc as a draft: only words and positions, nothing here talks to Google.
//   toRequests(title, body)   what writes a whole draft into an empty doc
//   tableSteps, pictureSteps  what fills its tables and puts its pictures in, once the doc has been read again
//   fromDoc(doc)              the doc as {title, text}, with what cannot come along named in sentences
const {blocksOf, sourceOf, allBold, allSpans} = require('./draft-text');
const {say} = require('./google-busy');
const MAX_TEXT = 60000, MAX_PARAGRAPHS = 3000, MAX_PICTURES = 60;
const FORMAT = 2; // how the doc was written. Docs without it are from before formatting was carried over.
// Google drops these itself, which would move every position after them.
const DROPPED = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\ue000-\uf8ff]/g;
const PLACE = /\[Picture(?:: ([^\][\n]*))?\]/;
const TEXT_LOOK = 'bold,italic,underline,strikethrough,smallCaps,backgroundColor,foregroundColor,fontSize,weightedFontFamily,baselineOffset,link';

const many = (n, one, more) => n + ' ' + (n === 1 ? one : more || one + 's');
const clean = text => String(text || '').replace(/\r\n?/g, '\n').replace(DROPPED, '');
const titleLine = title => clean(title).split('\n')[0].trim();
// Google takes PNG, JPG and GIF pictures it can fetch without a sign-in. The rest is known before anything is copied.
const copyable = url => /^https:\/\//.test(url) && url.length <= 2000 && !/\.(?:svg|webp|avif|heic|bmp|tiff?)(?:[?#]|$)/i.test(url);

/* ---------- a draft as one doc ---------- */
// The visible words of a paragraph, with where each look starts and ends. A picture first stands there as a named link.
function dressed(spans) {
  const looks = [];
  let text = '';
  for (const span of spans) {
    const words = span.picture ? '[Picture' + (span.picture.alt ? ': ' + clean(span.picture.alt).replace(/[\][\s]+/g, ' ').trim() : '') + ']' : clean(span.text).replace(/\n/g, '\u000b');
    if (!words) continue;
    const look = {...(span.bold ? {bold: true} : {}), ...(span.italic ? {italic: true} : {})}, link = span.picture ? span.picture.url : span.link;
    if (link) look.link = {url: link};
    if (Object.keys(look).length) looks.push({start: text.length, end: text.length + words.length, look});
    text += words;
  }
  return {text, looks};
}
function trimmed({text, looks}) {
  const lead = text.length - text.trimStart().length, words = text.trim();
  return {text: words, looks: looks.map(l => ({...l, start: Math.max(0, l.start - lead), end: Math.min(words.length, l.end - lead)})).filter(l => l.end > l.start)};
}
function paragraphsOf(title, body, plain) {
  const paras = [{...dressed([{text: titleLine(title) || 'Untitled draft'}]), style: 'TITLE'}], text = clean(body);
  if (text.length > MAX_TEXT) throw say('This draft is too long for one Google Doc. Shorten it first.');
  if (plain) paras.push(...text.trim().split('\n').map(line => ({text: line.trimEnd(), looks: []})));
  else for (const block of blocksOf(text)) {
    // A table first stands there as the lines it was typed as, so a copy that stops halfway still holds every word.
    if (block.type === 'table') { paras.push({text: rawTable(block), looks: [], table: block}); continue; }
    const para = trimmed(dressed(block.spans));
    if (para.text) paras.push({...para, style: block.type === 'heading' ? 'HEADING_' + block.level : null, item: block.type === 'item' ? block : null});
  }
  if (paras.length > MAX_PARAGRAPHS) throw say('This draft has too many paragraphs for one Google Doc.');
  return paras;
}
const rawTable = block => clean(block.raw).split('\n').map(line => line.trim()).join('\u000b');
// The draft the way it comes back from a doc nobody touched.
const settled = (body, plain) => plain ? clean(body).split('\n').map(line => line.trimEnd()).join('\n').trim() : clean(body).trim();
const range = (startIndex, endIndex) => ({startIndex, endIndex});
const styled = (start, looks) => looks.map(l => ({updateTextStyle: {range: range(start + l.start, start + l.end), textStyle: l.look, fields: Object.keys(l.look).join(',')}}));

// The lists of a draft: neighbours of one kind, with the lines of the other kind that hang under them.
function listsOf(paras) {
  const lists = [];
  for (const para of paras) {
    if (!para.item) continue;
    const list = lists[lists.length - 1], prev = list && list.paras[list.paras.length - 1];
    if (prev && prev.end + 1 === para.start && (para.item.level > 0 || para.item.ordered === list.ordered)) list.paras.push(para);
    else lists.push({ordered: para.item.ordered, paras: [para]});
  }
  return lists;
}
const bullets = (from, to, ordered) => ({createParagraphBullets: {range: range(from, to), bulletPreset: ordered ? 'NUMBERED_DECIMAL_ALPHA_ROMAN' : 'BULLET_DISC_CIRCLE_SQUARE'}});
// Google reads how deep a line stands from the tabs in front of it and takes those tabs away.
function listRequests(list) {
  const first = list.paras[0], last = list.paras[list.paras.length - 1], requests = [bullets(first.start, last.end, list.ordered)];
  let index = first.start;
  const lines = list.paras.map(para => { const line = {start: index, end: index + para.text.length, level: para.item.level, ordered: para.item.ordered}; index = line.end + 1; return line; });
  for (let to = lines.length - 1; to >= 0; to--) {
    if (lines[to].ordered === list.ordered) continue;
    let from = to;
    while (from > 0 && lines[from - 1].ordered !== list.ordered) from--;
    const group = lines.slice(from, to + 1);
    for (const line of [...group].reverse()) if (line.level) requests.push({insertText: {location: {index: line.start}, text: '\t'.repeat(line.level)}});
    requests.push(bullets(group[0].start, group[group.length - 1].end + group.reduce((sum, line) => sum + line.level, 0), !list.ordered));
    to = from;
  }
  return requests;
}

/** The requests that write a whole draft into an empty body starting at index 1. Tables stay empty and pictures are
    links until the steps after it, because Google wants a table to exist before its cells are filled. */
function toRequests(title, body, {plain = false} = {}) {
  const paras = paragraphsOf(title, body, plain);
  let index = 1;
  for (const para of paras) {
    para.tabs = para.item ? para.item.level : 0;
    para.start = index; para.end = index + para.tabs + para.text.length; index = para.end + 1;
  }
  const all = range(1, index - 1);
  const requests = [{insertText: {location: {index: 1}, text: paras.map(para => '\t'.repeat(para.tabs) + para.text).join('\n')}},
    {deleteParagraphBullets: {range: all}},
    {updateTextStyle: {range: all, textStyle: {}, fields: TEXT_LOOK}},
    {updateParagraphStyle: {range: all, paragraphStyle: {namedStyleType: 'NORMAL_TEXT'}, fields: 'namedStyleType,alignment,indentStart,indentFirstLine'}}];
  for (const para of paras) {
    if (para.style) requests.push({updateParagraphStyle: {range: range(para.start, para.end), paragraphStyle: {namedStyleType: para.style}, fields: 'namedStyleType'}});
    requests.push(...styled(para.start + para.tabs, para.looks));
  }
  // From here on positions move, so the last one goes first.
  const moving = [...listsOf(paras).map(list => ({at: list.paras[0].start, requests: listRequests(list)})),
    ...paras.filter(para => para.table).map(para => ({at: para.start, requests: [{insertTable: {rows: para.table.rows.length, columns: para.table.rows[0].length, location: {index: para.start}}}]}))];
  for (const part of moving.sort((a, b) => b.at - a.at)) requests.push(...part.requests);
  return {requests, tables: paras.filter(para => para.table).map(para => para.table)};
}

/* ---------- a doc as a draft ---------- */
const tabOf = doc => doc?.tabs?.[0]?.documentTab || doc || {};
const wordsOf = paragraph => (paragraph.elements || []).map(e => e.textRun?.content || '').join('');
const coloured = colour => { const rgb = colour?.color?.rgbColor; return !!rgb && Object.values(rgb).some(part => part > 0.01); };
// A picture keeps its place in a draft only with an address that lasts. What was put in from a computer has none.
const lasting = url => typeof url === 'string' && /^https:\/\/[^\s]+$/.test(url) && !/^https:\/\/[^/]*\.?(?:googleusercontent\.com|docs\.google\.com|ggpht\.com)(?:[/:]|$)/i.test(url);

function look(run, notes) {
  const style = run.textStyle || {}, url = style.link?.url;
  if (style.link && !url) notes.places++;
  if (style.strikethrough || style.smallCaps || (style.underline && !style.link) || /^(SUPER|SUB)SCRIPT$/.test(style.baselineOffset || '')) notes.marks++;
  const family = style.weightedFontFamily?.fontFamily, size = style.fontSize?.magnitude;
  if (style.backgroundColor?.color || (!style.link && coloured(style.foregroundColor)) || (family && family !== 'Arial') || (size && size !== 11)) notes.colours++;
  if (style.bold || style.italic) notes.weight++;
  return {...(style.bold ? {bold: true} : {}), ...(style.italic ? {italic: true} : {}), ...(url && /^(?:https?:\/\/|mailto:|tel:)/i.test(url) ? {link: url} : {})};
}
function spansFrom(paragraph, objects, notes, taken) {
  const spans = [];
  notes.pictures += (paragraph.positionedObjectIds || []).length;
  for (const element of paragraph.elements || []) {
    const run = element.textRun || element.richLink || element.person || element.dateElement || element.inlineObjectElement;
    if (run?.suggestedInsertionIds?.length) { notes.suggested++; continue; }
    if (run?.suggestedDeletionIds?.length) notes.suggested++;
    if (element.textRun) {
      const text = String(run.content || '').replace(/\n$/, '').replace(/\u000b/g, '\n'), marks = look(run, text.trim() ? notes : {...notes});
      const prev = spans[spans.length - 1];
      if (!text) continue;
      if (prev && !prev.picture && !prev.bold === !marks.bold && !prev.italic === !marks.italic && prev.link === marks.link) prev.text += text;
      else spans.push({...marks, text});
    } else if (element.inlineObjectElement) {
      const object = objects[run.inlineObjectId]?.inlineObjectProperties?.embeddedObject, url = object?.imageProperties?.sourceUri;
      if (lasting(url)) spans.push({picture: {url, alt: object.description || object.title || ''}, ...(run.textStyle?.link?.url ? {link: run.textStyle.link.url} : {})}); else notes.pictures++;
    } else if (element.richLink) {
      const {title, uri} = run.richLinkProperties || {};
      if (uri || title) spans.push({text: title || uri, ...(uri ? {link: uri} : {})});
    } else if (element.person) spans.push({text: run.personProperties?.name || run.personProperties?.email || ''});
    else if (element.dateElement) spans.push({text: run.dateElementProperties?.displayText || ''});
    else if (element.horizontalRule) spans.push({text: '---'});
    else if (element.footnoteReference) notes.footnotes++;
    else if (element.equation) notes.formulas++;
  }
  // A picture Google has not taken (yet) is a named link: in the draft it is the picture it was.
  return spans.flatMap(span => {
    const out = [];
    let text = span.text;
    for (let found; span.link && text && (found = PLACE.exec(text));) {
      if (found.index) out.push({...span, text: text.slice(0, found.index)});
      out.push({picture: {url: span.link, alt: found[1] || ''}}); taken.waiting++;
      text = text.slice(found.index + found[0].length);
    }
    return span.picture || text ? [...out, {...span, text}] : out;
  });
}

function reader(tab, notes, taken) {
  const objects = tab.inlineObjects || {}, lists = tab.lists || {};
  const numbered = bullet => {
    const level = lists[bullet.listId]?.listProperties?.nestingLevels?.[bullet.nestingLevel || 0];
    return !!level && !level.glyphSymbol && !!level.glyphType && !['GLYPH_TYPE_UNSPECIFIED', 'NONE'].includes(level.glyphType);
  };
  function paragraph(p) {
    const spans = spansFrom(p, objects, notes, taken), style = p.paragraphStyle?.namedStyleType || 'NORMAL_TEXT';
    if (p.bullet) return {type: 'item', level: p.bullet.nestingLevel || 0, ordered: numbered(p.bullet), spans, list: p.bullet.listId};
    const heading = /^HEADING_([1-6])$/.exec(style);
    if (heading) return {type: 'heading', level: +heading[1], spans};
    return {type: style === 'TITLE' || style === 'SUBTITLE' ? style : 'para', level: 2, spans};
  }
  // Everything in a cell on its own line: paragraphs, list lines, and a table inside it as words.
  function cell(content) {
    const lines = [];
    let count = 0;
    for (const element of content || []) {
      if (element.table) { notes.nested++; for (const row of element.table.tableRows || []) lines.push((row.tableCells || []).flatMap((one, i) => [...(i ? [{text: ' '}] : []), ...cell(one.content)])); continue; }
      if (!element.paragraph) continue;
      const block = paragraph(element.paragraph);
      if (!hasWords(block.spans)) continue;
      count = block.ordered ? count + 1 : 0;
      lines.push(block.type === 'item' ? [{text: block.ordered ? count + '. ' : '- '}, ...block.spans] : block.spans);
    }
    return lines.flatMap((line, i) => i ? [{text: '\n'}, ...line] : line);
  }
  const table = found => ({type: 'table', rows: (found.tableRows || []).map(row => (row.tableCells || []).map(one => {
    if ((one.tableCellStyle?.columnSpan || 1) > 1 || (one.tableCellStyle?.rowSpan || 1) > 1) notes.merged++;
    return cell(one.content);
  }))});
  return {paragraph, table};
}
const hasWords = spans => spans.some(span => span.picture || span.text.trim());
const plainWords = spans => spans.map(span => span.picture ? '' : span.text).join('');

/** The doc as {title, text, left, tooLong, waiting}. left: sentences about what cannot come along. waiting: tables and
    pictures Google has not taken yet. before: the draft as it stands in Citebase, so untouched parts keep their spelling. */
function fromDoc(doc, {before = '', plain = false, format = FORMAT} = {}) {
  const tab = tabOf(doc), notes = {pictures: 0, places: 0, marks: 0, colours: 0, weight: 0, suggested: 0, footnotes: 0, formulas: 0, merged: 0, nested: 0, headings: 0, tables: 0};
  const taken = {waiting: 0}, read = reader(tab, notes, taken), old = format < FORMAT;
  notes.tabs = (doc?.tabs || []).reduce((sum, one) => sum + 1 + (one.childTabs || []).length, 0) - (doc?.tabs?.length ? 1 : 0);
  let title = null;
  const blocks = [];
  for (const element of tab.body?.content || []) {
    if (element.table) {
      const block = read.table(element.table), wide = Math.max(0, ...block.rows.map(row => row.length));
      if (block.rows.some(row => row.some(hasWords))) { notes.tables++; blocks.push({...block, rows: block.rows.map(row => [...row, ...Array(wide - row.length).fill([])])}); }
      continue;
    }
    if (!element.paragraph) continue;
    const block = read.paragraph(element.paragraph);
    if (!hasWords(block.spans)) { if (plain && title !== null) blocks.push({type: 'empty'}); continue; }
    if (block.type === 'TITLE' && title === null) { title = plainWords(block.spans).trim(); continue; }
    if (block.type !== 'para' && block.type !== 'item') { notes.headings++; block.type = 'heading'; }
    blocks.push(block);
  }
  const text = clean(plain ? plainText(blocks, old) : draftText(blocks, clean(before), old, taken)).trim();
  return {title: title ? titleLine(title) : null, text, left: plain ? leftOfEmail(notes) : leftOfDoc(notes), tooLong: text.length > MAX_TEXT, waiting: taken.waiting};
}
function draftText(blocks, before, old, taken) {
  if (old) return sourceOf(blocks, before, {literal: true}).replace(/^(\|.*\|)\n\n(?=\|.*\|$)/gm, (all, row) => row + '\n');
  const tables = new Map(blocksOf(before).filter(block => block.type === 'table').map(block => [rawTable(block).replace(/\u000b/g, '\n'), block]));
  return sourceOf(blocks.map(block => {
    const table = block.type === 'para' && tables.get(plainWords(block.spans).trim());
    if (table) taken.waiting++;
    return table || block;
  }), before);
}
// The lines of an email. Docs from before this release lost the empty lines, so there every paragraph gets one.
function plainText(blocks, old) {
  const lines = [], counts = [];
  for (const block of blocks) {
    if (block.type === 'empty') { lines.push({text: ''}); continue; }
    if (block.type === 'table') { lines.push(...block.rows.map(row => ({text: row.map(cell => linked(cell).replace(/\s*\n\s*/g, ' ')).join(' | ')}))); counts.length = 0; continue; }
    if (block.type !== 'item') counts.length = 0;
    else { counts.length = Math.min(counts.length, block.level + 1); counts[block.level] = (counts[block.level] || 0) + 1; }
    const mark = block.type !== 'item' ? '' : '  '.repeat(block.level) + (block.ordered ? counts[block.level] + '. ' : '- ');
    lines.push({text: mark + linked(block.spans).trimEnd(), item: !!mark});
  }
  return lines.map((line, i) => (!i ? '' : old && !(line.item && lines[i - 1].item) ? '\n\n' : '\n') + line.text).join('');
}
const linked = spans => spans.map(span => {
  if (span.picture) return span.picture.url;
  const same = !span.link || [span.link, span.link.replace(/^(?:mailto|tel):/, '')].includes(span.text.trim());
  return same ? span.text : span.text + ' (' + span.link + ')';
}).join('');

const STAY = 'will stay in the Google Doc.';
function left(notes) {
  return [
    notes.pictures && many(notes.pictures, 'picture') + ' ' + STAY + ' Only pictures with their own web address can come along.',
    notes.footnotes && many(notes.footnotes, 'footnote') + ' ' + STAY,
    notes.formulas && many(notes.formulas, 'formula') + ' ' + STAY,
    notes.suggested && 'Suggested changes that nobody has accepted yet ' + STAY,
    notes.tabs && (notes.tabs === 1 ? 'The second tab ' : 'The other ' + notes.tabs + ' tabs ') + STAY];
}
function leftOfDoc(notes) {
  return [...left(notes),
    notes.marks && 'Underlined, crossed-out, raised and lowered words will come along as plain words.',
    notes.colours && 'Colours, fonts and text sizes ' + STAY,
    notes.places && 'Links to a place inside the doc will come along as plain words.',
    notes.merged && 'Merged table cells will come along as separate cells.',
    notes.nested && 'A table inside a table will come along as plain lines.'].filter(Boolean);
}
function leftOfEmail(notes) {
  const looks = [notes.weight && 'bold and slanted words', notes.marks && 'underlined and crossed-out words', notes.headings && 'headings', notes.tables && 'tables', notes.colours && 'colours and fonts'].filter(Boolean);
  const listed = looks.length > 1 ? looks.slice(0, -1).join(', ') + ' and ' + looks[looks.length - 1] : looks[0];
  return [looks.length && 'An email is plain text: ' + listed + ' will come along as plain words.', ...left(notes)].filter(Boolean);
}

/* ---------- what is done after the words are there ---------- */
function* paragraphsIn(content) {
  for (const element of content || []) {
    if (element.paragraph) yield element;
    for (const row of element.table?.tableRows || []) for (const cell of row.tableCells || []) yield* paragraphsIn(cell.content);
  }
}
// The tables of the draft that are still empty in the doc, each with the typed lines that stand under it.
function tableSteps(doc, tables) {
  const content = tabOf(doc).body?.content || [], waiting = [...tables], filled = [];
  for (let i = 0; i < content.length && waiting.length; i++) {
    const found = content[i].table, under = content[i + 1];
    if (!found || !under?.paragraph || wordsOf(under.paragraph).replace(/\n$/, '') !== rawTable(waiting[0])) continue;
    const {rows} = waiting.shift(), bold = allBold(rows[0]);
    const cells = found.tableRows.flatMap((row, r) => row.tableCells.map((cell, c) => {
      const words = trimmed(dressed(rows[r]?.[c] || [])), start = cell.content[0].startIndex;
      if (!words.text) return [];
      return [{insertText: {location: {index: start}, text: words.text}},
        ...(r || bold ? [] : [{updateTextStyle: {range: range(start, start + words.text.length), textStyle: {bold: true}, fields: 'bold'}}]), ...styled(start, words.looks)];
    }));
    filled.push([{deleteContentRange: {range: range(under.startIndex, under.endIndex - 1)}}, ...cells.reverse().flat()]);
  }
  return filled.reverse().flat(); // positions move, so the last one goes first
}
function pictureSteps(doc) {
  const steps = [];
  for (const {paragraph} of paragraphsIn(tabOf(doc).body?.content)) for (const {textRun, startIndex} of paragraph.elements || []) {
    const url = textRun?.textStyle?.link?.url;
    if (!url || !copyable(url)) continue;
    for (const found of textRun.content.matchAll(new RegExp(PLACE, 'g'))) {
      const start = startIndex + found.index;
      steps.push([{deleteContentRange: {range: range(start, start + found[0].length)}}, {insertInlineImage: {uri: url, location: {index: start}}}]);
    }
  }
  return steps.slice(0, MAX_PICTURES).reverse();
}
// What a copy of this draft cannot show, known before anything is written.
function leftBefore(body) {
  const pictures = blocksOf(body).flatMap(allSpans).filter(span => span.picture), linked = pictures.filter(span => span.link && copyable(span.picture.url)).length;
  const refused = pictures.filter(span => !copyable(span.picture.url)).length;
  return {pictures: pictures.length - refused, refused, left: [
    refused > 0 && many(refused, 'picture') + ' will stay behind. Google only takes PNG, JPG and GIF pictures with a public https address. The doc shows a link instead.',
    linked > 0 && many(linked, 'picture') + (linked === 1 ? ' has a link on it. The link stays' : ' have a link on them. The links stay') + ' in your Citebase draft.'].filter(Boolean)};
}
function leftAfter(doc, tables, known) {
  if (!doc) return [];
  const content = tabOf(doc).body?.content || [], raw = new Set(tables.map(rawTable));
  const lines = content.filter(element => element.paragraph && raw.has(wordsOf(element.paragraph).replace(/\n$/, ''))).length;
  const waiting = [...paragraphsIn(content)].reduce((sum, {paragraph}) => sum + (paragraph.elements || []).reduce((n, {textRun}) => n + (textRun?.textStyle?.link?.url ? [...textRun.content.matchAll(new RegExp(PLACE, 'g'))].length : 0), 0), 0) - known;
  return [waiting > 0 && 'Google could not take ' + many(waiting, 'picture') + '. The doc shows a link instead.',
    lines > 0 && (lines === 1 ? 'One table is' : lines + ' tables are') + ' still shown as plain lines. Press Update Google Doc to try again.'].filter(Boolean);
}

module.exports = {toRequests, fromDoc, tableSteps, pictureSteps, leftBefore, leftAfter, copyable, settled, titleLine, tabOf, many, MAX_TEXT, FORMAT};
