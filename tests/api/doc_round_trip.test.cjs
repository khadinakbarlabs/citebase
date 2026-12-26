'use strict';
// A draft copied into a Google Doc and brought back is the same draft, and what cannot make the trip is named.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {GoogleDoc}=require('./_google_doc.cjs');
const docs=require('../../site/api/_lib/google-doc-text');
const RICH=`Every shop asks this **first**: which *payroll tool* do we take, and is it **_really_ worth it**?
A second line of the same paragraph.

## What we tested

1. Setup time
2. Price
   - per person
   - per company, see [the price list (2026)](https://acme-payroll.example.com/prices_(2026))
3. Support

- **Bold start** of a point
- a point with a [**bold link**](https://example.com/a_b_c)

| Tool | Price | Notes |
| :--- | ---: | --- |
| Acme Payroll | 12 a month | Good *support*<br>on weekdays |
| Other \\| Co |  | [Site](https://example.com/other) |

![The start page](https://example.com/start.png)

### Small print
5 * 3 * 2 = 30, a snake_case_name, 100% | fair and C:\\new.
Mail [us](mailto:hello@example.com) or see ![a](https://example.com/tiny.gif) here 😀.`;

function copied(body,options={}){
 const doc=new GoogleDoc(options),{requests,tables}=docs.toRequests('Which payroll tool',body,options);
 doc.batchUpdate({requests});
 if(tables.length)doc.batchUpdate({requests:docs.tableSteps(doc.get(),tables)});
 const pictures=docs.pictureSteps(doc.get());
 if(pictures.length)doc.batchUpdate({requests:pictures.flat()});
 return doc;
}

test('a rich draft comes back letter for letter',()=>{
 const doc=copied(RICH),read=docs.fromDoc(doc.get(),{before:RICH});
 assert.equal(read.title,'Which payroll tool');
 assert.equal(read.text,RICH);
 assert.deepEqual([read.left,read.waiting],[[],0]);
});

test('the doc shows real formatting and no marks',()=>{
 const doc=copied(RICH),shown=doc.plain();
 for(const mark of ['**','](','| ---','![','## ','<br>'])assert.equal(shown.includes(mark),false,mark);
 const content=doc.get().tabs[0].documentTab.body.content;
 const table=content.find(e=>e.table).table;
 assert.deepEqual([table.rows,table.columns],[3,3]);
 assert.equal(table.tableRows[0].tableCells[0].content[0].paragraph.elements[0].textRun.textStyle.bold,true);
 assert.equal(table.tableRows[2].tableCells[0].content[0].paragraph.elements[0].textRun.content,'Other | Co\n');
 const runs=content.flatMap(e=>e.paragraph?.elements||[]).filter(e=>e.textRun);
 const look=words=>runs.find(e=>e.textRun.content===words)?.textRun.textStyle;
 assert.deepEqual(look('first'),{bold:true});
 assert.deepEqual(look('payroll tool'),{italic:true});
 assert.deepEqual(look('really'),{bold:true,italic:true});
 assert.deepEqual(look('bold link'),{bold:true,link:{url:'https://example.com/a_b_c'}});
 const deep=content.filter(e=>e.paragraph?.bullet?.nestingLevel===1).map(e=>e.paragraph.elements[0].textRun.content);
 assert.deepEqual(deep.map(t=>t.slice(0,8)),['per pers','per comp']);
 assert.equal(Object.keys(doc.images).length,2);
});

test('without the old draft next to it the text still means the same',()=>{
 const {blocksOf,keyOf}=require('../../site/api/_lib/draft-text');
 const fresh=docs.fromDoc(copied(RICH).get()).text;
 assert.deepEqual(blocksOf(fresh).map(keyOf),blocksOf(RICH).map(keyOf));
});

test('one edit in the doc changes one place in the draft',()=>{
 const doc=copied(RICH);
 doc.type('Setup time','Time to set up');doc.type('12 a month','14 a month');
 assert.equal(docs.fromDoc(doc.get(),{before:RICH}).text,RICH.replace('Setup time','Time to set up')
  .replace(/\| Tool[^]*?\n\n/,'| Tool | Price | Notes |\n| --- | --- | --- |\n| Acme Payroll | 14 a month | Good *support*<br>on weekdays |\n| Other \\| Co |  | [Site](https://example.com/other) |\n\n'));
});

test('stars and bars typed in the doc stay stars and bars',()=>{
 const doc=copied('Plain.');
 doc.add('Use *this* and a_b_c, # 1 | 2');doc.add('- not a list');
 const {text}=docs.fromDoc(doc.get(),{before:'Plain.'});
 const {spansOf}=require('../../site/api/_lib/draft-text');
 assert.deepEqual(spansOf(text.split('\n\n')[1]),[{text:'Use *this* and a_b_c, # 1 | 2'}]);
 const back=docs.fromDoc(copied(text).get(),{before:text});
 assert.equal(back.text,text);
});

test('a picture Google refuses stays as a named link and comes back as the picture',()=>{
 const body='Look: ![Our shop](https://example.com/shop.png) and more.';
 const doc=new GoogleDoc({takes:()=>false});
 doc.batchUpdate({requests:docs.toRequests('T',body).requests});
 assert.throws(()=>doc.batchUpdate({requests:docs.pictureSteps(doc.get()).flat()}),/retrieving the image/);
 assert.match(doc.plain(),/Look: \[Picture: Our shop\] and more\./);
 const read=docs.fromDoc(doc.get(),{before:body});
 assert.deepEqual([read.text,read.waiting],[body,1]);
});

test('what cannot come back is named in plain words',()=>{
 const doc=copied('Hello there.');
 doc.picture('');doc.picture('https://lh5.googleusercontent.com/abc');
 doc.style('Hello',{underline:true});doc.style('there',{foregroundColor:{color:{rgbColor:{red:1}}}});
 const json=doc.get();
 json.tabs.push({tabProperties:{tabId:'t.1'}});
 json.tabs[0].documentTab.body.content.at(-1).paragraph.elements.push({footnoteReference:{}});
 const read=docs.fromDoc(json,{before:'Hello there.'});
 assert.equal(read.text,'Hello there.');
 assert.deepEqual(read.left,['2 pictures will stay in the Google Doc. Only pictures with their own web address can come along.',
  '1 footnote will stay in the Google Doc.','The second tab will stay in the Google Doc.',
  'Underlined, crossed-out, raised and lowered words will come along as plain words.','Colours, fonts and text sizes will stay in the Google Doc.']);
});

test('a suggestion nobody accepted is not taken for text',()=>{
 const json=copied('Our price is 10.').get(),{elements}=json.tabs[0].documentTab.body.content.at(-1).paragraph;
 elements.unshift({textRun:{content:'NOT ',suggestedInsertionIds:['s1'],textStyle:{}}});
 const read=docs.fromDoc(json,{before:'Our price is 10.'});
 assert.equal(read.text,'Our price is 10.');
 assert.deepEqual(read.left,['Suggested changes that nobody has accepted yet will stay in the Google Doc.']);
});

test('an email goes over and comes back line for line, as plain text',()=>{
 const body='Hi Sam,\n\nTwo **facts**:\n- one\n- two\n\n\nBest,\nAli\nExample Co';
 const doc=copied(body,{plain:true});
 assert.ok(doc.plain().includes('Two **facts**:'));
 assert.equal(docs.fromDoc(doc.get(),{before:body,plain:true}).text,body);
 doc.style('Best',{bold:true});doc.style('Ali',{link:{url:'https://example.com/ali'}});
 const read=docs.fromDoc(doc.get(),{before:body,plain:true});
 assert.equal(read.text,body.replace('Ali','Ali (https://example.com/ali)'));
 assert.deepEqual(read.left,['An email is plain text: bold and slanted words will come along as plain words.']);
});

test('a doc made before this release is read the way it was written',()=>{
 const doc=new GoogleDoc();
 doc.units=[];for(const [line,named] of [['Title','TITLE'],['Take the **first** one.','NORMAL_TEXT'],['| a | b |','NORMAL_TEXT'],['| --- | --- |','NORMAL_TEXT'],['| 1 | 2 |','NORMAL_TEXT']])
  doc.units.push(...(line+'\n').split('').map(c=>doc.char(c,{},{named,list:null,level:0})));
 const before='Take the **first** one.\n\n| a | b |\n| --- | --- |\n| 1 | 2 |';
 assert.equal(docs.fromDoc(doc.get(),{before,format:1}).text,before);
});

test('control characters Google would drop never move the formatting',()=>{
 const body='A\u0007b\ue000 **bold** end';
 assert.equal(docs.fromDoc(copied(body).get(),{before:body}).text,'Ab **bold** end');
});

test('what Google cannot show as a picture is known before the copy',()=>{
 for(const url of ['http://example.com/a.png','https://example.com/a.svg','https://example.com/a.webp?x=1','https://example.com/'+'a'.repeat(2000)])assert.equal(docs.copyable(url),false,url);
 assert.equal(docs.copyable('https://example.com/a.png'),true);
});

test('long and strange drafts are refused in words or copied whole',()=>{
 assert.throws(()=>docs.toRequests('T','a'.repeat(docs.MAX_TEXT+1)),/too long/);
 for(const body of ['| a |\n| --- |','- one\n    - deep\n        - deeper\n- back','1. a\n\ntext\n\n1. b\n2. c','- a\n1. b\n- c','# only','![](https://example.com/x.png)','| a | b |\n|---|---|\n| ![p](https://example.com/p.png) | **x** |\n\n| c | d |\n|---|---|\n| 1 | 2 |','[![logo](https://example.com/l.png)](https://example.com)'])
  assert.equal(docs.fromDoc(copied(body).get(),{before:body}).text,body,body);
});
