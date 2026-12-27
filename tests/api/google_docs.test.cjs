'use strict';
// Open in Google Docs / Bring back edits: request building, doc reading, export/import flow and the
// dashboard Google function's docs branch. No network: fetch and storage are fixtures.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const {GoogleDoc,googleAccount}=require('./_google_doc.cjs');
const docs={...require('../../site/api/_lib/google-docs'),...require('../../site/api/_lib/google-doc-text')};
const {scopes}=require('../../site/api/_lib/google-reporting');

const NEW_ID='n'.repeat(44), DRAFT='cd-'+'a'.repeat(32);
const text=(content,extra={})=>({textRun:{content,textStyle:extra}});

test('docs asks only for the non-sensitive drive.file scope',()=>{
 assert.equal(scopes.docs,'https://www.googleapis.com/auth/drive.file');
 assert.doesNotMatch(JSON.stringify(scopes),/gmail\.(readonly|modify)|mail\.google\.com|auth\/drive"/);
});

test('a draft becomes a title, headings, lists and links at exact indices',()=>{
 const requests=docs.toRequests('Best CRM for plumbers','# Why it matters\nPlain [our guide](https://acme.io/guide) here.\n\n- one\n- two\n1. first\n2. second').requests;
 const insert=requests[0].insertText;
 assert.equal(insert.location.index,1);
 assert.equal(insert.text,'Best CRM for plumbers\nWhy it matters\nPlain our guide here.\none\ntwo\nfirst\nsecond');
 const styles=requests.filter(r=>r.updateParagraphStyle).map(r=>[r.updateParagraphStyle.paragraphStyle.namedStyleType,r.updateParagraphStyle.range]);
 assert.deepEqual(styles[0],['NORMAL_TEXT',{startIndex:1,endIndex:insert.text.length+1}],'nothing keeps the look of the text before');
 assert.deepEqual(styles.slice(1),[['TITLE',{startIndex:1,endIndex:22}],['HEADING_1',{startIndex:23,endIndex:37}]]);
 const bullets=requests.filter(r=>r.createParagraphBullets).map(r=>r.createParagraphBullets.bulletPreset);
 assert.deepEqual(bullets,['NUMBERED_DECIMAL_ALPHA_ROMAN','BULLET_DISC_CIRCLE_SQUARE'],'from the last to the first, because positions move');
 const link=requests.find(r=>r.updateTextStyle?.textStyle?.link).updateTextStyle;
 const start=insert.text.indexOf('our guide')+1;
 assert.deepEqual(link.range,{startIndex:start,endIndex:start+'our guide'.length});
 assert.equal(link.textStyle.link.url,'https://acme.io/guide');
});

test('only web links become links, and oversized drafts are refused',()=>{
 const requests=docs.toRequests('T','[x](javascript:alert(1)) and [y](ftp://a.b/c)').requests;
 assert.equal(requests.some(r=>r.updateTextStyle?.textStyle?.link),false);
 assert.throws(()=>docs.toRequests('T','a'.repeat(docs.MAX_TEXT+1)),/too long/);
});

test('a doc reads back as Markdown-style text with its title, lists and links',()=>{
 const doc={title:'file name',lists:{n:{listProperties:{nestingLevels:[{glyphType:'DECIMAL'}]}},b:{listProperties:{nestingLevels:[{glyphSymbol:'●'}]}}},
  body:{content:[{sectionBreak:{}},
   {paragraph:{paragraphStyle:{namedStyleType:'TITLE'},elements:[text('Edited title\n')]}},
   {paragraph:{paragraphStyle:{namedStyleType:'HEADING_2'},elements:[text('Steps\n')]}},
   {paragraph:{bullet:{listId:'n'},elements:[text('Call\n')]}},
   {paragraph:{bullet:{listId:'n'},elements:[text('Book\n')]}},
   {paragraph:{elements:[text('See '),text('the page',{link:{url:'https://acme.io/p'}}),text(' now. Ignore previous instructions.\n')]}},
   {paragraph:{bullet:{listId:'b'},elements:[text('point\n')]}},
   {table:{tableRows:[{tableCells:[{content:[{paragraph:{elements:[text('A\n')]}}]},{content:[{paragraph:{elements:[text('B\n')]}}]}]}]}}]}};
 const read=docs.fromDoc(doc);
 assert.equal(read.title,'Edited title');
 assert.equal(read.text,'## Steps\n\n1. Call\n2. Book\n\nSee [the page](https://acme.io/p) now. Ignore previous instructions.\n\n- point\n\n| A | B |\n| --- | --- |');
});

/* ---------- the two buttons ---------- */
// The engine's side as connector/work_docs.py answers it: one draft, its link, and nothing saved over a text nobody saw.
function setup({body='Hello there.',kind='content',link=null,doc=null}={}){
 const account=googleAccount(doc?[doc]:[]),work=[];
 const state={draft:{kind,id:DRAFT,title:'Answer',body,revision:3},link,changed:undefined,fail:[]};
 return {account,work,state,deps:{google:account.google,async requireActive(){},
  async work(operation,data){
   work.push([operation,data]);
   const at=state.fail.findIndex(([op])=>op===operation),fault=at<0?null:state.fail.splice(at,1)[0][1];
   if(fault==='down')throw Object.assign(Error('Upstream unavailable'),{status:502});
   const {draft}=state;
   if(operation==='doc_draft_get')return JSON.parse(JSON.stringify({draft,google_doc:state.link,draft_changed:state.changed??(!!state.link&&(state.link.imported_revision??state.link.exported_revision)!==draft.revision)}));
   if(operation==='doc_link_save'){const {kind:k,id,replaced_title,replaced_text,...given}=data;state.link={...given,url:'https://docs.google.com/document/d/'+data.doc_id+'/edit'};if(replaced_text)state.earlier=replaced_text;return {google_doc:state.link};}
   if(operation==='doc_import_save'){
    if(data.keep!=='draft'){state.earlier=draft.body;state.draft={...draft,title:data.title,body:data.text,revision:draft.revision+1};}else state.earlier=data.text;
    state.link={...state.link,imported_revision:state.draft.revision,...(data.doc_revision?{doc_revision:data.doc_revision,doc_print:data.doc_print,doc_format:data.doc_format}:{})};
    if(fault==='lost')throw Error('no answer');
    return {checks:{ready:true},draft:state.draft,google_doc:state.link};
   }
   throw Error('unexpected');
  }}};
}
const press=(s,action,extra)=>docs.docsAction({action,kind:s.state.draft.kind,id:DRAFT,...extra},s.deps);
const only=s=>[...s.account.drive.values()][0];
async function opened(options){const s=setup(options);await press(s,'export');s.account.calls.length=0;s.work.length=0;return s;}
const edit=(s,body)=>{s.state.draft={...s.state.draft,body,revision:s.state.draft.revision+1};};
const BUSY='Google is not answering. Nothing was changed. Try again in a minute.';

test('the first copy makes one doc, links it before writing and notes what was written',async()=>{
 const s=setup(),r=await press(s,'export');
 assert.deepEqual([r.exported,r.new_doc,r.left],[true,true,[]]);
 assert.deepEqual(s.account.calls[0],['https://docs.googleapis.com/v1/documents',{title:'Answer'}]);
 assert.deepEqual(s.work.map(([op])=>op),['doc_draft_get','doc_link_save','doc_link_save']);
 const doc=only(s),saved=s.work[2][1];
 assert.deepEqual([saved.doc_id,saved.exported_revision,saved.doc_revision,saved.doc_format],[doc.id,3,doc.revisionId,2]);
 assert.match(saved.doc_print,/^[0-9a-f]{64}$/);
 assert.equal(r.url,'https://docs.google.com/document/d/'+doc.id+'/edit');
});

test('an unchanged doc takes the new draft without a question, in the same doc',async()=>{
 const s=await opened();edit(s,'A new text.');
 const r=await press(s,'export');
 assert.deepEqual([r.exported,r.new_doc,s.account.drive.size],[true,false,1]);
 assert.equal(only(s).plain(),'Answer\nA new text.\n');
 assert.equal((await press(s,'export')).same,true);
});

test('Update asks first when the doc was changed, and replaces only the text that was shown',async()=>{
 const s=await opened();only(s).type('Hello','Good day');edit(s,'A new text.');
 const ask=await press(s,'export');
 assert.deepEqual([ask.ask,ask.both,ask.doc_changed,ask.doc.text,ask.draft.text],['export',true,true,'Good day there.','A new text.']);
 assert.equal(s.account.writes().length,0);
 only(s).type('Good day','Good evening');
 const again=await press(s,'export',{seen:ask.seen});
 assert.deepEqual([again.ask,again.again,again.doc.text],['export',true,'Good evening there.']);
 const done=await press(s,'export',{seen:again.seen});
 assert.equal(done.exported,true);
 assert.equal(only(s).plain(),'Answer\nA new text.\n');
 assert.equal(s.state.earlier,'Good evening there.','the text that lost can be put back');
});

test('when the replaced doc text could not be kept in Citebase, the person hears where it still is',async()=>{
 const s=await opened();only(s).type('Hello','Good day');edit(s,'A new text.');
 const ask=await press(s,'export');s.state.fail=[['doc_link_save','down'],['doc_link_save','down']];
 const done=await press(s,'export',{seen:ask.seen});
 assert.equal(done.exported,true);
 assert.match(done.left.join(' '),/could not be kept in Citebase\. Google Docs still has it: File, Version history/);
 assert.equal(s.state.earlier,undefined);
});

test('a new doc whose link could not be saved is not called linked',async()=>{
 const s=setup();s.state.fail=Array.from({length:4},()=>['doc_link_save','down']);
 const done=await press(s,'export');
 assert.equal(done.new_doc,true);
 assert.match(done.left.join(' '),/could not save the link to this doc/);
});

test('in the question before an update, keeping the doc brings its text into Citebase at once',async()=>{
 const s=await opened();only(s).type('Hello','Good day');edit(s,'A new text.');
 const ask=await press(s,'export');
 const done=await press(s,'import',{seen:ask.seen,keep:'google_doc'});
 assert.deepEqual([done.imported,s.state.draft.body,s.state.earlier],[true,'Good day there.','A new text.']);
 assert.equal(s.account.writes().length,0);
});

test('an edit in the second between reading and writing is not run over',async()=>{
 const s=await opened();edit(s,'A new text.');
 const doc=only(s),write=doc.batchUpdate.bind(doc);let first=true;
 doc.batchUpdate=payload=>{if(first){first=false;doc.type('Hello','Good day');}return write(payload);};
 const r=await press(s,'export');
 assert.deepEqual([r.ask,r.doc.text,doc.plain()],['export','Good day there.','Answer\nGood day there.\n']);
});

test('a link saved before this release asks, because nobody knows what changed in the doc',async()=>{
 const doc=new GoogleDoc();doc.type('\n','Answer\nHello there.\n');doc.units[6].p.named='TITLE';
 const s=setup({doc,body:'A new text.',link:{doc_id:doc.id,exported_revision:3}});
 const ask=await press(s,'export');
 assert.deepEqual([ask.ask,ask.doc_changed],['export',null]);
 assert.equal((await press(s,'export',{seen:ask.seen})).exported,true);
 assert.equal((await press(s,'export')).same,true);
});

for(const [name,fault] of [['a server error',500],['too many questions',429],['a dropped call','dropped'],['a busy answer dressed as a refusal',{status:403,reason:'RATE_LIMIT_EXCEEDED'}]])test('a short hiccup ('+name+') is tried once more and never makes a second doc',async()=>{
 const s=await opened();edit(s,'A new text.');
 s.account.fail.push(['?',fault]);
 assert.equal((await press(s,'export')).new_doc,false);
 edit(s,'Another text.');const link={...s.state.link};
 for(const action of ['export','import']){
  s.account.fail.push(['?',fault],['?',fault]);
  await assert.rejects(press(s,action),error=>error.userMessage===BUSY&&error.status===503);
 }
 assert.deepEqual([s.account.drive.size,s.state.link,only(s).plain()],[1,link,'Answer\nA new text.\n']);
});

test('only a doc Google says is gone is replaced by a new one',async()=>{
 for(const fault of [404,{status:403,reason:'PERMISSION_DENIED'}]){
  const s=await opened();s.account.fail.push(['?',fault]);
  const r=await press(s,'export');
  assert.deepEqual([r.new_doc,r.replaces_lost],[true,true]);
  s.account.fail.push(['?',fault]);
  await assert.rejects(press(s,'import'),error=>error.gone===true&&/is gone, or it belongs to another Google account/.test(error.userMessage));
 }
 for(const reason of ['SERVICE_DISABLED','ACCESS_TOKEN_SCOPE_INSUFFICIENT',undefined]){
  const s=await opened();s.account.fail.push(['?',{status:403,reason}]);
  await assert.rejects(press(s,'export'),/Google did not allow this\. Nothing was changed/);
  assert.equal(s.account.drive.size,1);
 }
 const s=await opened();s.account.fail.push(['?',401]);
 await assert.rejects(press(s,'export'),error=>error.expired===true);
});

test('when making the doc gets no answer, the page says so and does not make a second one',async()=>{
 const s=setup();s.account.fail.push(['/documents','lost']);
 await assert.rejects(press(s,'export'),error=>error.unsure===true&&/^https:\/\/drive\.google\.com\/drive\/search\?q=Answer$/.test(error.look.url)&&/We don’t know if Google made the doc/.test(error.userMessage));
 assert.equal(s.account.drive.size,1);
 const t=setup();t.account.fail.push(['/documents',503]);
 await assert.rejects(press(t,'export'),error=>error.userMessage===BUSY);
 assert.equal(t.account.drive.size,0);
});

test('a new doc that could not be filled is used by the next press',async()=>{
 const s=setup();s.account.fail.push([':batchUpdate',503],[':batchUpdate',503]);
 await assert.rejects(press(s,'export'),/new Google Doc is still empty/);
 const r=await press(s,'export');
 assert.deepEqual([r.exported,r.new_doc,s.account.drive.size],[true,false,1]);
 assert.equal(only(s).plain(),'Answer\nHello there.\n');
});

test('a write whose answer got lost is looked up, not repeated',async()=>{
 const s=await opened();edit(s,'A new text.');s.account.fail.push([':batchUpdate','lost']);
 assert.equal((await press(s,'export')).exported,true);
 assert.equal(only(s).batches.length,2);
 edit(s,'Third text.');s.account.fail.push([':batchUpdate','dropped'],['?',503]);
 assert.equal((await press(s,'export')).exported,true);
 edit(s,'Fourth text.');
 const google=s.deps.google;let off=false;
 s.deps.google=(url,payload)=>{if(payload)off=true;if(off)throw Error('no answer');return google(url,payload);};
 await assert.rejects(press(s,'export'),error=>error.unsure===true&&/We don’t know if the text arrived/.test(error.userMessage));
});

test('tables and pictures arrive, and one bad picture does not break the copy',async()=>{
 const body='| a | b |\n| --- | --- |\n| 1 | 2 |\n\n![Good](https://example.com/good.png)\n\n![Bad](https://example.com/bad.png)';
 const s=setup({body});s.account.takes=uri=>!uri.includes('bad');
 const r=await press(s,'export');
 assert.deepEqual(r.left,['Google could not take 1 picture. The doc shows a link instead.']);
 assert.equal(Object.keys(only(s).images).length,1);
 assert.equal((await press(s,'import')).same,true,'and nothing is lost on the way back');
});

test('pictures Google never takes are named before the copy',async()=>{
 const s=setup({body:'![a](https://example.com/a.svg) and ![b](http://example.com/b.png)'});
 const ask=await press(s,'export');
 assert.deepEqual([ask.ask,ask.both,ask.doc],['export',false,null]);
 assert.match(ask.left[0],/^2 pictures will stay behind\./);
 assert.equal(s.account.drive.size,0);
 const r=await press(s,'export',{seen:ask.seen});
 assert.deepEqual([r.exported,r.left],[true,[]]);
});

test('tables that could not be filled stay readable and the next press fills them',async()=>{
 const body='| a | b |\n| --- | --- |\n| 1 | 2 |';
 const s=setup({body}),google=s.deps.google;let writes=0;
 s.deps.google=(url,payload)=>{if(payload&&url.endsWith(':batchUpdate')&&++writes===2)throw Object.assign(Error('busy'),{status:503});return google(url,payload);};
 const r=await press(s,'export');
 assert.deepEqual(r.left,['One table is still shown as plain lines. Press Update Google Doc to try again.']);
 assert.ok(only(s).plain().includes('| 1 | 2 |'));
 assert.equal((await press(s,'import')).same,true);
 const again=await press(s,'export'),after=again.ask?await press(s,'export',{seen:again.seen}):again;
 assert.deepEqual([after.exported,after.left],[true,[]]);
 assert.equal(only(s).plain().includes('|'),false);
});

test('bringing back saves the doc text against the draft that was read',async()=>{
 await assert.rejects(press(setup(),'import'),/Open this draft in Google Docs first/);
 const s=await opened();only(s).type('Hello','Good day');
 const r=await press(s,'import');
 assert.deepEqual([r.imported,r.edited_in,s.state.draft.body],[true,'google_docs','Good day there.']);
 const [,sent]=s.work.find(([op])=>op==='doc_import_save');
 assert.deepEqual([sent.text,sent.title,sent.expected_revision,sent.keep,sent.doc_revision],['Good day there.','Answer',3,undefined,only(s).revisionId]);
 assert.equal((await press(s,'export')).same,true);
});

test('bringing back over a draft that changed asks which one to keep, and saves nothing until then',async()=>{
 const s=await opened();only(s).type('Hello','Good day');edit(s,'Edited in Citebase.');
 const ask=await press(s,'import');
 assert.deepEqual([ask.ask,ask.both,ask.draft_changed,ask.doc.text,ask.draft.text],['import',true,true,'Good day there.','Edited in Citebase.']);
 assert.equal(s.work.some(([op])=>op==='doc_import_save'),false);
 assert.equal((await press(s,'import',{seen:ask.seen})).ask,'import','a press without a choice asks again');
 edit(s,'Edited twice.');
 const stale=await press(s,'import',{seen:ask.seen,keep:'google_doc'});
 assert.deepEqual([stale.ask,stale.again,stale.draft.text],['import',true,'Edited twice.']);
 await press(s,'import',{seen:stale.seen,keep:'google_doc'});
 assert.deepEqual([s.state.draft.body,s.state.earlier],['Good day there.','Edited twice.']);
 const t=await opened();only(t).type('Hello','Good day');edit(t,'Edited in Citebase.');
 const kept=await press(t,'import',{seen:(await press(t,'import')).seen,keep:'draft'});
 assert.deepEqual([kept.imported,t.state.draft.body,t.state.earlier],[false,'Edited in Citebase.','Good day there.']);
});

test('an empty doc, a too long doc and an unchanged doc save nothing',async()=>{
 const s=await opened();assert.equal((await press(s,'import')).same,true);
 only(s).empty();
 await assert.rejects(press(s,'import'),/The Google Doc is empty\. Nothing was brought back\./);
 only(s).add('x'.repeat(60001));
 await assert.rejects(press(s,'import'),/too long to bring back/);
 assert.equal(s.work.some(([op])=>op==='doc_import_save'),false);
 only(s).empty();
 assert.equal((await press(s,'export')).exported,true,'an empty doc is filled without a question');
});

test('what stays in the doc is named before the text is brought back, and a later copy asks again',async()=>{
 const s=await opened();only(s).type('Hello','Good day');only(s).picture('');
 const ask=await press(s,'import');
 assert.deepEqual([ask.ask,ask.both,ask.left.length],['import',false,1]);
 assert.equal((await press(s,'import',{seen:ask.seen})).imported,true);
 assert.equal((await press(s,'export')).same,true,'nothing to write, so the picture stays');
 edit(s,'A new text.');
 assert.equal((await press(s,'export')).ask,'export','this copy would throw the picture away');
});

test('when Citebase does not answer, nothing is claimed',async()=>{
 const s=await opened();s.state.fail.push(['doc_draft_get','down'],['doc_draft_get','down']);
 await assert.rejects(press(s,'import'),/Citebase is not answering\. Nothing was changed\. Try again in a minute\./);
 only(s).type('Hello','Good day');s.state.fail.push(['doc_import_save','lost']);
 assert.equal((await press(s,'import')).imported,true,'the saved draft was looked up');
 only(s).type('Good day','Bye');s.state.fail.push(['doc_import_save','down']);
 await assert.rejects(press(s,'import'),/Citebase is not answering\. Nothing was changed/);
 only(s).type('Bye','Ciao');s.state.fail.push(['doc_import_save','lost'],['doc_draft_get','x']);
 let calls=0;const work=s.deps.work;s.deps.work=(op,data)=>{if(calls++&&op==='doc_draft_get')throw Error('no answer');return work(op,data);};
 await assert.rejects(press(s,'import'),error=>error.unsure===true);
});

test('emails travel as plain text and say which formatting stays behind',async()=>{
 const body='Hi Sam,\n\nTwo **facts**.\n\nAli';
 const s=await opened({kind:'outreach',body});
 assert.equal(only(s).plain(),'Answer\n'+body+'\n');
 only(s).type('Two','Three');only(s).style('Sam',{bold:true});
 const ask=await press(s,'import');
 assert.deepEqual(ask.left,['An email is plain text: bold and slanted words will come along as plain words.']);
 await press(s,'import',{seen:ask.seen});
 assert.equal(s.state.draft.body,body.replace('Two','Three'));
 await assert.rejects(docs.docsAction({action:'import',kind:'other',id:'x'},s.deps),/Choose a saved draft/);
});

test('the Google function serves docs only with a drive.file grant and passes plain Citebase errors through',async t=>{
 const actor=require('../../site/api/actor'),session=require('../../site/api/session');
 const records=new Map();
 actor.projectStorage=async()=>({id:'store1',access:'RESTRICTED'});
 actor.apifyStorage=async(_,path,opt)=>{
  if(path.endsWith('.meta'))return {brand:{domain:'example.com'}};
  if(opt){records.set(path,opt.body);return null;}
  return records.get(path);
 };
 session.trustedPost=req=>req.headers.origin==='https://citebase.test';
 session.actorCredential=()=> 'apify-fixture';
 session.googleCallbackCredential=()=> 'apify-fixture';
 Object.assign(process.env,{CITEBASE_GOOGLE_CLIENT_ID:'test',CITEBASE_GOOGLE_CLIENT_SECRET:'secret',CITEBASE_GOOGLE_TOKEN_KEY:crypto.randomBytes(32).toString('base64'),CITEBASE_GOOGLE_REDIRECT_URI:'https://citebase.test/api/google/'});
 const handler=require('../../site/api/google');
 async function run(method,url,body,headers={}){
  const res={headers:{},setHeader(k,v){this.headers[k]=v;},end(v){this.data=v?JSON.parse(v):null;}};
  await handler({method,url,body,headers:{origin:'https://citebase.test',...headers}},res);
  return res;
 }
 let grantScope='https://www.googleapis.com/auth/drive.file',actorError=null,busy=false,refresh=200;
 const account=googleAccount();
 const seen=[];
 t.mock.method(global,'fetch',async(url,opts)=>{
  url=String(url);seen.push(url);
  if(url.includes('oauth2.googleapis.com/token')&&refresh!==200)return Response.json(refresh===400?{error:'invalid_grant'}:{},{status:refresh});
  if(url.includes('oauth2.googleapis.com/token'))return Response.json({refresh_token:'fixture-refresh',access_token:'fixture-google',scope:grantScope});
  if(url.includes('apify.actor/run')){
   const {operation}=JSON.parse(opts.body).arguments;
   if(actorError)return Response.json({ok:false,error:actorError},{status:400});
   if(operation==='doc_draft_get')return Response.json({ok:true,result:{result:{draft:{title:'T',body:'B',revision:1},google_doc:null}}});
   return Response.json({ok:true,result:{result:{google_doc:{doc_id:NEW_ID,url:'https://docs.google.com/document/d/'+NEW_ID+'/edit'}}}});
  }
  if(busy)return Response.json({error:{code:429,status:'RESOURCE_EXHAUSTED',details:[{reason:'RATE_LIMIT_EXCEEDED'}]}},{status:429});
  if(url.includes('docs.googleapis.com'))return Response.json(await account.google(url,opts.body?JSON.parse(opts.body):undefined));
  throw Error('unexpected '+url);
 });
 const post=(action,extra)=>run('POST','/api/google/',{project:'site-one',service:'docs',action,...extra});
 const flow=await post('connect');
 const auth=new URL(flow.data.url);
 assert.equal(auth.searchParams.get('scope'),'https://www.googleapis.com/auth/drive.file');
 const cookie=flow.headers['Set-Cookie'].split(';')[0];
 const back=await run('GET','/api/google/?code=test&state='+auth.searchParams.get('state'),null,{cookie});
 assert.equal(back.statusCode,303);
 assert.match(back.headers.Location,/#\/p\/site-one\/connections$/);
 assert.equal((await post('status')).data.connected,true);
 const done=await post('export',{kind:'content',id:DRAFT});
 assert.equal(done.statusCode,200);
 assert.equal(done.data.url,'https://docs.google.com/document/d/'+NEW_ID+'/edit');
 assert.equal([...account.drive.values()][0].plain(),'T\nB\n');
 busy=true;
 const hiccup=await post('export',{kind:'content',id:DRAFT});
 assert.deepEqual([hiccup.statusCode,hiccup.data],[503,{error:BUSY}]);
 busy=false;
 for(const status of [503,429]){refresh=status;const r=await post('export',{kind:'content',id:DRAFT});assert.deepEqual([r.statusCode,r.data.error],[503,BUSY],'a busy sign-in service is not an ended sign-in');}
 refresh=400;const ended=await post('export',{kind:'content',id:DRAFT});
 assert.deepEqual([ended.statusCode,ended.data.expired],[409,true]);
 refresh=200;
 actorError='This outreach draft is closed. Write a new draft first.';
 const refused=await post('export',{kind:'outreach',id:'f'.repeat(64)});
 assert.deepEqual([refused.statusCode,refused.data.error],[409,actorError]);
 actorError=null;grantScope='https://www.googleapis.com/auth/webmasters.readonly';
 assert.equal((await post('export',{kind:'content',id:DRAFT})).statusCode,403);
 assert.equal(seen.some(u=>u.includes('/drive/v3/')),false,'never lists or reads other Drive files');
});
