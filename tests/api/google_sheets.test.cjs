'use strict';
// Export to Google Sheets: tab building, create-or-update, and the /api/google "sheets" service.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const {readFileSync}=require('node:fs');
const {runInNewContext}=require('node:vm');
const {join}=require('node:path');
const sheets=require('../../site/api/_lib/google-sheets');
const {scopes}=require('../../site/api/_lib/google-reporting');

const ID='a'.repeat(44),BUSY='Google is not answering. Nothing was changed. Try again in a minute.';
const history={
 ranks:{positions:[{keyword:'best crm',engine:'google',now:4,before:7,moved_up_by:3},{keyword:'crm tool',engine:'google',now:null,before:null,moved_up_by:null}]},
 questions:[{question:'Which CRM is best?',type:'buying',answers:6,recommended:2,before:{answers:6,recommended:1}}],
 citation_gap:[{site:'g2.com',answers_citing_it:5,answers_for_rivals_without_you:3,engines:['chatgpt','perplexity'],rivals_named:['Rival']}],
 ai_traffic:{by_month:[{month:'2026-10',ai_visits:12,visits:900}]}};
const gsc={start_date:'2026-11-12',end_date:'2026-12-09',rows:[{term:'=HYPERLINK("http://evil")',clicks:3,impressions:50,position:4.2}]};
const ga4={start_date:'2026-11-12',end_date:'2026-12-09',rows:[{source:'google',sessions:400},{source:'chatgpt.com',sessions:9},{source:'perplexity',sessions:30}]};
const plan={sections:[{area:'on_page',label:'On-page',items:[{priority:'high',title:'Fix titles',why:'Too long',how:'Shorten',pages:['/a','/b']}]}]};
const prospects={prospects:[{sourceUrl:'https://blog.example/guide',email:'ana@blog.example',recipientType:'editor',outcome:'replied',lastContact:'2026-12-01',nextFollowUp:null,lastReply:{date:'2026-12-03',classification:'asked_price'},readerFit:'Writes about AI search',draft:{approved:true}}]};

test('builds six named tabs from the saved project records',()=>{
 const tabs=sheets.buildTabs({history,gsc,ga4,plan,prospects});
 assert.deepEqual(tabs.map(t=>t.title),['Search','Traffic','Rankings','AI answers','Backlink prospects','Action plan']);
 const tab=name=>tabs.find(t=>t.title===name).values;
 assert.deepEqual(tab('Search')[1],['=HYPERLINK("http://evil")',3,50,4.2]);
 assert.match(tab('Search')[0][3],/2026-11-12 to 2026-12-09/);
 assert.deepEqual(tab('Traffic').slice(1),[['Perplexity','perplexity',30],['ChatGPT','chatgpt.com',9]],'only AI visits, most first');
 assert.deepEqual(tab('Rankings')[2],['crm tool','google','Not found','','']);
 assert.deepEqual(tab('AI answers')[1],['Which CRM is best?','buying',6,2,1,2]);
 assert.deepEqual(tab('AI answers')[4],['g2.com',5,3,'chatgpt, perplexity','Rival']);
 assert.deepEqual(tab('Backlink prospects')[0],['Their page','Type','Outreach status','Last contact','Next follow-up','Last reply','Email draft','Why them']);
 assert.deepEqual(tab('Backlink prospects')[1],['https://blog.example/guide','editor','replied','2026-12-01','','asked price (2026-12-03)','Approved','Writes about AI search']);
 assert.deepEqual(tab('Action plan')[1],['On-page','high','Fix titles','Too long','Shorten','/a, /b']);
});

test('empty, failed and oversized sources stay readable and bounded',()=>{
 const big={rows:Array.from({length:3000},(_,i)=>({term:'x'.repeat(5000)+i,clicks:i,impressions:i,position:1}))};
 const tabs=sheets.buildTabs({history:Error('down'),gsc:big,ga4:null,plan:{},prospects:{prospects:[]}});
 const tab=name=>tabs.find(t=>t.title===name).values;
 assert.equal(tab('Search').length,sheets.MAX_ROWS);
 assert.equal(tab('Search')[0].at(-1),'Showing 499 of 3000','the sheet itself says that it was cut');
 assert.ok(tab('Search')[1][0].endsWith('…'),'and so does a long cell');
 assert.equal(tab('Search')[1][0].length,sheets.MAX_CELL);
 assert.match(tab('Rankings')[0][0],/Could not read/);
 assert.match(tab('Traffic')[0][0],/Could not read/,'no GA4 import and history failed');
 assert.deepEqual(tab('Action plan')[1],['Nothing saved yet.']);
 assert.deepEqual(tab('Backlink prospects')[1],['Nothing saved yet.']);
 assert.deepEqual(sheets.buildTabs({history:{},gsc:null,ga4:null,plan:{},prospects:{}})[1].values,
  [['Month','Visits from AI','All visits'],['Nothing saved yet.']],'pasted export used when GA4 is not connected');
 for(const t of tabs)for(const row of t.values)for(const v of row)assert.ok(['string','number'].includes(typeof v));
});

test('a tab that fits says nothing, and each table in one tab counts for itself',()=>{
 const rows=n=>Array.from({length:n},(_,i)=>({term:'t'+i,clicks:1,impressions:1,position:1}));
 const search=n=>sheets.buildTabs({history:{},gsc:{rows:rows(n)},ga4:null,plan:{},prospects:{}})[0].values;
 assert.equal(search(499)[0].length,4);
 assert.equal(search(500)[0].at(-1),'Showing 499 of 500');
 const answers=sheets.buildTabs({history:{questions:Array.from({length:700},(_,i)=>({question:'q'+i})),citation_gap:Array.from({length:600},(_,i)=>({site:i+'.example'}))},gsc:null,ga4:null,plan:{},prospects:{}})[3].values;
 assert.equal(answers[0].at(-1),'Showing 499 of 700');
 const second=answers.findIndex(row=>row[0]==='Site AI cites');
 assert.equal(answers[second].at(-1),'Showing 498 of 600','the sites are not pushed out by many questions');
 assert.ok(answers.length<=1000,'a new Google Sheet has 1,000 rows');
});

test('email addresses of contacts stay out unless they were asked for',()=>{
 const people={prospects:[{...prospects.prospects[0],readerFit:'Write to ana@blog.example or press@blog.example',sourceUrl:'https://blog.example/?to=ana%40blog.example'}]};
 const data={history,gsc,ga4,prospects:people,plan:{sections:[{label:'Off-page',items:[{title:'Answer ana@blog.example'}]}]}};
 for(const contacts of [undefined,false,'true',1])assert.doesNotMatch(JSON.stringify(sheets.buildTabs({...data,contacts})),/@blog|%40blog|"Email"/,String(contacts));
 const tab=sheets.buildTabs({...data,contacts:true}).find(t=>t.title==='Backlink prospects').values;
 assert.deepEqual([tab[0][1],tab[1][1]],['Email','ana@blog.example']);
 assert.match(tab[1].at(-1),/press@blog\.example/);
});

test('AI source names match the dashboard copy in traffic-sources.js',()=>{
 const CB={};
 const text=readFileSync(join(__dirname,'../../site/app/traffic-sources.js'),'utf8');
 runInNewContext(text,{window:{CB}});
 for(const [host,name] of Object.entries(sheets.AI_REFERRERS))assert.ok(text.includes("'"+host+"': '"+name+"'"),host);
 for(const [bare,name] of Object.entries(sheets.BARE_NAMES))assert.ok(text.includes(bare+": '"+name+"'"),bare);
 for(const s of ['chatgpt.com / referral','www.perplexity.ai','gemini','google','evilchatgpt.com','duckduckgo.com/aichat'])
  assert.equal(sheets.aiSource(s),CB.trafficSources.aiSource(s),s);
});

test('sheet title names the website',()=>{
 assert.equal(sheets.sheetTitle('https://example.com/'),'Citebase – example.com');
 assert.equal(sheets.sheetTitle(''),'Citebase – project');
});

function fakeGoogle(handlers){
 const calls=[];
 const google=async(url,payload)=>{calls.push({url,payload});
  for(const [match,reply] of handlers)if(url.includes(match)){if(reply instanceof Error)throw reply;return reply;}
  return {};};
 return {google,calls};
}
const tabs=sheets.buildTabs({history,gsc,ga4,plan,prospects});

test('first export creates one spreadsheet with every tab and writes RAW values',async()=>{
 const {google,calls}=fakeGoogle([['/v4/spreadsheets/'+ID+'/values',{}],['/v4/spreadsheets',{spreadsheetId:ID}]]);
 const out=await sheets.exportSheet(google,{title:'Citebase – example.com',tabs,savedId:undefined});
 assert.equal(out.created,true);assert.equal(out.url,'https://docs.google.com/spreadsheets/d/'+ID+'/edit');
 assert.equal(calls[0].payload.properties.title,'Citebase – example.com');
 assert.deepEqual(calls[0].payload.sheets.map(s=>s.properties.title),tabs.map(t=>t.title));
 const write=calls[1].payload;
 assert.equal(write.valueInputOption,'RAW','formulas in saved text are never run');
 assert.equal(write.data[0].range,"'Search'!A1");
});

test('later exports update the same spreadsheet: add missing tabs, clear, rewrite',async()=>{
 const err=s=>Object.assign(Error('x'),{status:s});
 const {google,calls}=fakeGoogle([['?fields=',{spreadsheetId:ID,sheets:[{properties:{title:'Search'}}]}]]);
 const out=await sheets.exportSheet(google,{title:'t',tabs,savedId:ID});
 assert.equal(out.created,false);
 assert.ok(calls[0].url.endsWith(ID+'?fields=spreadsheetId,sheets.properties(sheetId,title)'));
 assert.ok(calls[1].url.endsWith(':batchUpdate'));
 assert.deepEqual(calls[1].payload.requests.map(r=>r.addSheet.properties.title),tabs.slice(1).map(t=>t.title));
 assert.ok(calls[2].url.endsWith('/values:batchClear'));
 assert.ok(calls[3].url.endsWith('/values:batchUpdate'));
 assert.equal(calls.some(c=>c.url.endsWith('/v4/spreadsheets')),false,'no second spreadsheet');
 // Deleted by the user, or made under another Google account: make a new one.
 for(const fault of [err(404),Object.assign(err(403),{reason:'PERMISSION_DENIED'})]){
  const again=fakeGoogle([['?fields=',fault],['/values',{}],['/v4/spreadsheets',{spreadsheetId:'b'.repeat(44)}]]);
  assert.equal((await sheets.exportSheet(again.google,{title:'t',tabs,savedId:ID})).created,true);
 }
 // A passing outage must not make a duplicate.
 for(const fault of [err(503),err(429),Error('no answer'),Object.assign(err(403),{reason:'RATE_LIMIT_EXCEEDED'})]){
  const outage=fakeGoogle([['?fields=',fault]]);
  await assert.rejects(sheets.exportSheet(outage.google,{title:'t',tabs,savedId:ID}),error=>error.userMessage===BUSY);
  assert.equal(outage.calls.length,2,'tried once more, then left alone');
 }
 const off=fakeGoogle([['?fields=',Object.assign(err(403),{reason:'SERVICE_DISABLED'})]]);
 await assert.rejects(sheets.exportSheet(off.google,{title:'t',tabs,savedId:ID}),/Google did not allow this/);
});

test('a new sheet is noted before it is filled, and a lost answer is said, not guessed',async()=>{
 const down=Object.assign(Error('x'),{status:503}),noted=[];
 const half=fakeGoogle([['/values:batchUpdate',down],['/v4/spreadsheets',{spreadsheetId:ID}]]);
 await assert.rejects(sheets.exportSheet(half.google,{title:'t',tabs,made:async id=>noted.push(id)}),/may be empty now\. Export again in a minute/);
 assert.deepEqual(noted,[ID],'the next export fills the same sheet');
 const lost=fakeGoogle([['/v4/spreadsheets',Error('no answer')]]);
 await assert.rejects(sheets.exportSheet(lost.google,{title:'t',tabs}),error=>error.unsure===true&&error.look.url.startsWith('https://drive.google.com/drive/search?q='));
 assert.equal(lost.calls.length,1,'a second try could make a second sheet');
 const refused=fakeGoogle([['/v4/spreadsheets',down]]);
 await assert.rejects(sheets.exportSheet(refused.google,{title:'t',tabs}),error=>error.userMessage===BUSY);
 const unclear=fakeGoogle([['?fields=',{spreadsheetId:ID,sheets:tabs.map(x=>({properties:{title:x.title}}))}],['batchClear',down]]);
 await assert.rejects(sheets.exportSheet(unclear.google,{title:'t',tabs,savedId:ID}),error=>error.userMessage===BUSY);
});

// ---------- /api/google with service "sheets" ----------
const actor=require('../../site/api/actor');
const session=require('../../site/api/session');
const records=new Map(),storage={};
actor.projectStorage=async()=>({id:'store1',access:'RESTRICTED'});
actor.apifyStorage=async(_,path,opt)=>{
 if(path.endsWith('.meta'))return {brand:{site:'https://example.com/'}};
 if(path.startsWith('key-value-stores/store1/keys?')){
  const prefix=new URL('https://x/'+path).searchParams.get('prefix');
  return {items:[...records.keys()].map(k=>k.split('/records/')[1]).filter(k=>k.startsWith(prefix)).sort().map(key=>({key})),isTruncated:false};
 }
 if(path.endsWith('.sheets-export')&&(opt?storage.noWrites:storage.noReads))throw Error('no answer');
 if(opt){records.set(path,opt.body);return null;}
 return records.get(path);
};
session.trustedPost=req=>req.headers.origin==='https://citebase.test';
session.actorCredential=()=> 'apify-fixture';
session.googleCallbackCredential=()=> 'apify-fixture';
const handler=require('../../site/api/google');
async function run(method,url,body,headers={}){
 const res={headers:{},setHeader(k,v){this.headers[k]=v;},end(v){this.data=v?JSON.parse(v):null;}};
 await handler({method,url,body,headers:{origin:'https://citebase.test',...headers}},res);
 return res;
}

test('Sheets asks only for drive.file, on its own grant, and exports the project',async t=>{
 Object.assign(process.env,{CITEBASE_GOOGLE_CLIENT_ID:'test',CITEBASE_GOOGLE_CLIENT_SECRET:'secret',CITEBASE_GOOGLE_TOKEN_KEY:crypto.randomBytes(32).toString('base64'),CITEBASE_GOOGLE_REDIRECT_URI:'https://citebase.test/api/google/'});
 assert.equal(scopes.sheets,'https://www.googleapis.com/auth/drive.file');
 records.set('key-value-stores/store1/records/p.site-one.google.gsc.2026-11-01',{...gsc,rows:[{term:'old',clicks:1,impressions:1,position:9}]});
 records.set('key-value-stores/store1/records/p.site-one.google.gsc.2026-12-09',gsc);
 records.set('key-value-stores/store1/records/p.site-one.google.gsc-index.2026-12-10',{rows:[]});
 let grantedScope=scopes.sheets,engine=200;const google=[],actorCalls=[];
 t.mock.method(global,'fetch',async(url,opts)=>{
  url=String(url);
  if(url.includes('oauth2.googleapis.com/token'))return Response.json({refresh_token:'fixture-refresh',access_token:'fixture-google',scope:grantedScope});
  if(url.includes('apify.actor/run')){
   if(engine!==200)return Response.json({},{status:engine});
   const body=JSON.parse(opts.body);actorCalls.push(body);
   assert.equal(opts.headers['X-Citebase-Authorization'],'Bearer apify-fixture');
   assert.doesNotMatch(opts.body,/fixture-refresh|fixture-google/);
   if(body.tool==='get_history')return Response.json({ok:true,result:history});
   return Response.json({ok:true,result:{result:body.arguments.operation==='seo_plan'?plan:prospects}});
  }
  if(url.startsWith('https://sheets.googleapis.com/')){
   google.push({url,method:opts.method,body:opts.body&&JSON.parse(opts.body)});
   assert.equal(opts.headers.Authorization,'Bearer fixture-google');
   if(url.endsWith('/v4/spreadsheets'))return Response.json({spreadsheetId:ID});
   if(url.includes('?fields='))return Response.json({spreadsheetId:ID,sheets:tabs.map(x=>({properties:{title:x.title}}))});
   return Response.json({});
  }
  throw Error('unexpected '+url);
 });
 const post=(action,extra)=>run('POST','/api/google/',{project:'site-one',service:'sheets',action,...extra});
 const flow=await post('connect',{return_to:'overview'});
 const auth=new URL(flow.data.url).searchParams;
 assert.equal(auth.get('scope'),'https://www.googleapis.com/auth/drive.file','nothing else is asked for');
 assert.equal((await post('export')).statusCode,409,'connect first');
 const cookie=flow.headers['Set-Cookie'].split(';')[0];
 const back=await run('GET','/api/google/?code=test&state='+auth.get('state'),null,{cookie});
 assert.equal(back.statusCode,303);
 assert.equal(back.headers.Location,'https://citebase.test/app/#/p/site-one/overview');
 assert.ok(records.get('key-value-stores/store1/records/oauth.google.site-one.sheets').ciphertext);
 assert.equal(records.has('key-value-stores/store1/records/oauth.google.site-one.gsc'),false,'separate from Search Console');
 const {last_ok,...seen}=(await post('status')).data;
 assert.deepEqual(seen,{configured:true,connected:true,access:'ok',sheet:null});assert.ok(last_ok);

 const first=await post('export');
 assert.equal(first.statusCode,200);
 assert.equal(first.data.created,true);
 assert.equal(first.data.url,'https://docs.google.com/spreadsheets/d/'+ID+'/edit');
 assert.equal(google[0].body.properties.title,'Citebase – example.com');
 const written=google.find(g=>g.url.endsWith('/values:batchUpdate')).body.data;
 assert.deepEqual(written.find(d=>d.range==="'Search'!A1").values[1],['=HYPERLINK("http://evil")',3,50,4.2],'newest Search Console import');
 assert.deepEqual(actorCalls.map(c=>c.tool+(c.arguments.operation?':'+c.arguments.operation:'')).sort(),['get_history','project_work:prospects_list','project_work:seo_plan']);
 assert.ok(actorCalls.every(c=>c.arguments.project==='site-one'));
 assert.equal(records.get('key-value-stores/store1/records/p.site-one.sheets-export').spreadsheetId,ID);
 assert.equal((await post('status')).data.sheet.url,first.data.url);

 google.length=0;
 const second=await post('export');
 assert.equal(second.data.created,false,'the same sheet is updated');
 assert.equal(google.some(g=>g.url.endsWith('/v4/spreadsheets')),false);

 const contacts=()=>JSON.stringify(google.find(g=>g.url.endsWith('/values:batchUpdate')).body).includes('ana@blog.example');
 assert.equal(contacts(),false);
 google.length=0;await post('export',{contacts:true});assert.equal(contacts(),true);
 google.length=0;await post('export');assert.equal(contacts(),false,'off again the next time');

 google.length=0;engine=502;
 const down=await post('export');
 assert.deepEqual([down.statusCode,down.data.error],[503,'Citebase is not answering. Nothing was changed. Try again in a minute.']);
 assert.equal(google.length,0,'the last good export is not written over');
 engine=200;
 storage.noReads=true;
 const blind=await post('export');
 assert.deepEqual([blind.statusCode,blind.data.error,google.length],[503,'Citebase is not answering. Nothing was changed. Try again in a minute.',0],'without the link a second sheet would be made');
 storage.noReads=false;storage.noWrites=true;
 const noted=await post('export');
 assert.deepEqual([noted.statusCode,noted.data.url],[200,first.data.url],'the sheet is filled: only the date of the export is missing');
 storage.noWrites=false;

 assert.equal((await post('send')).statusCode,403,'export is the only Sheets action');
 grantedScope=scopes.gsc;
 assert.equal((await post('export')).statusCode,403,'a token without drive.file cannot export');
 assert.equal((await post('disconnect')).data.disconnected,true);
 assert.equal((await post('status')).data.connected,false);
});
