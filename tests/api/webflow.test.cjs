'use strict';
// Sign in with Webflow (site/api/webflow.js) and its pure helpers. Every network call is a fixture.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const actor=require('../../site/api/actor');
const session=require('../../site/api/session');
const content=require('../../site/api/_lib/webflow-content');

let store='store1';
const records=new Map();
actor.projectStorage=async()=>({id:store,access:'RESTRICTED'});
actor.apifyStorage=async(_,path,opt)=>{
 if(path.endsWith('.meta'))return {project:'site-one',brand:{site:'https://www.example.com'}};
 if(opt?.method==='DELETE'){records.delete(path);return null;}
 if(opt){records.set(path,JSON.parse(JSON.stringify(opt.body)));return null;}
 return records.has(path)?JSON.parse(JSON.stringify(records.get(path))):null;
};
session.trustedPost=req=>req.headers.origin==='https://citebase.test';
session.actorCredential=()=> 'apify-fixture';
session.googleCallbackCredential=()=> 'apify-fixture';
const handler=require('../../site/api/webflow');

const SITE='a'.repeat(24),OTHER='b'.repeat(24),PAGE='c'.repeat(24),COLL='d'.repeat(24),ITEM='e'.repeat(24);
const ENV={CITEBASE_WEBFLOW_CLIENT_ID:'wf-client',CITEBASE_WEBFLOW_CLIENT_SECRET:'wf-secret',
 CITEBASE_WEBFLOW_TOKEN_KEY:crypto.randomBytes(32).toString('base64'),CITEBASE_WEBFLOW_REDIRECT_URI:'https://citebase.test/api/webflow/'};
const KEYS=Object.keys(ENV);
const setEnv=on=>{for(const k of KEYS){if(on)process.env[k]=ENV[k];else delete process.env[k];}};

async function run(method,url,body,headers={}){
 const res={headers:{},setHeader(k,v){this.headers[k]=v;},end(v){this.data=v?JSON.parse(v):null;}};
 await handler({method,url,body,headers:{origin:'https://citebase.test','content-type':'application/json',...headers}},res);
 return res;
}
const post=(action,extra={},headers)=>run('POST','/api/webflow/',{project:'site-one',action,...extra},headers);

const FIX={id:'act-'+'1'.repeat(32),title:'Better pricing title',status:'approved',revision:3,approval_revision:3,
 page_url:'https://www.example.com/pricing/',after_title:'Pricing for dentists',after_description:'Plans and prices.'};
const OPEN={...FIX,id:'act-'+'2'.repeat(32),status:'open',approval_revision:null};

// A fake Webflow API and Citebase Actor. The returned list records every outbound call.
function fakeNetwork(t,opts={}){
 const log=[],dropped=()=>{throw Object.assign(new TypeError('fetch failed'),{cause:{code:'ECONNRESET'}});};
 log.lose=null;log.items=[];
 log.page={id:PAGE,publishedPath:'/pricing',seo:{title:'Pricing',description:'Old words'},openGraph:{title:'Shared title',titleCopied:false,description:'',descriptionCopied:true},...opts.page};
 log.action={...FIX,...opts.action};
 t.mock.method(global,'fetch',async(url,init={})=>{
  url=String(url);const body=typeof init.body==='string'?JSON.parse(init.body):init.body;
  log.push({url,method:init.method||'GET',body,headers:init.headers});
  assert.equal(init.redirect,'error');
  if(url==='https://api.webflow.com/oauth/access_token'){
   assert.equal(init.body.get('client_secret'),'wf-secret');
   return Response.json({access_token:'wf-token-secret',token_type:'bearer'});
  }
  if(url.includes('apify.actor/run')){
   assert.equal(init.headers['X-Citebase-Authorization'],'Bearer apify-fixture');
   assert.doesNotMatch(init.body,/wf-token-secret/);
   const {operation,data}=body.arguments;
   if(operation==='actions_list')return Response.json({ok:true,result:{result:{actions:[{...log.action},OPEN]}}});
   if(operation==='action_save'){if(data.expected_revision!==log.action.revision)return Response.json({ok:false});const {expected_revision,...rest}=data;log.saved=data;Object.assign(log.action,rest,{revision:log.action.revision+1});return Response.json({ok:true,result:{result:{action:log.action}}});}
  }
  if(url.startsWith('https://api.webflow.com/v2/')){
   assert.equal(init.headers.Authorization,'Bearer wf-token-secret');
   const path=url.slice('https://api.webflow.com/v2/'.length);
   if(path==='sites')return Response.json({sites:[{id:SITE,displayName:'Example',shortName:'example',customDomains:[{url:'example.com'}]},
    {id:OTHER,displayName:'Other',shortName:'other',customDomains:[{url:'other.com'}]}]});
   if(path.startsWith('sites/'+SITE+'/pages'))return Response.json({pages:[{id:'f'.repeat(24),publishedPath:'/pricing',collectionId:COLL},
    ...(log.page?[JSON.parse(JSON.stringify(log.page))]:[])]});
   if(path==='sites/'+SITE+'/collections')return Response.json({collections:[{id:COLL,displayName:'Blog Posts',slug:'post'}]});
   if(path==='collections/'+COLL)return Response.json({id:COLL,fields:[{slug:'name',type:'PlainText',isRequired:true},{slug:'slug',type:'PlainText',isRequired:true},
    {slug:'post-body',type:'RichText',isRequired:false},{slug:'post-summary',type:'PlainText'},{slug:'meta-description',type:'PlainText'}]});
   if(path==='pages/'+PAGE&&init.method==='PUT'){
    if(opts.pageStatus)return new Response('{}',{status:opts.pageStatus});
    if(log.lose==='before')dropped();
    if(!opts.ignores){Object.assign(log.page.seo,body.seo);Object.assign(log.page.openGraph,body.openGraph);}
    if(log.lose==='after')dropped();
    return Response.json(log.page);
   }
   if(path==='collections/'+COLL+'/items'&&init.method==='POST'){
    if(log.lose==='before')dropped();
    log.items.push({id:ITEM,isDraft:true,lastPublished:null,createdOn:new Date().toISOString(),fieldData:body.fieldData});
    if(log.lose==='after')dropped();
    return Response.json({id:ITEM,isDraft:true});
   }
   if(path.startsWith('collections/'+COLL+'/items?slug='))return Response.json({items:log.items.filter(i=>path.includes('slug='+i.fieldData.slug+'&'))});
   if(path==='collections/'+COLL+'/items/'+ITEM)return log.items[0]?Response.json(log.items[0]):new Response('{}',{status:404});
   if(path==='collections/'+COLL+'/items/publish'){
    if(log.lose==='before')dropped();
    if(log.items[0])Object.assign(log.items[0],{isDraft:false,lastPublished:'2026-12-27T00:00:00.000Z'});
    if(log.lose==='after')dropped();
    return Response.json({publishedItemIds:[ITEM],errors:[]});
   }
  }
  throw Error('Unexpected call '+url);
 });
 return log;
}
async function signIn(){
 const flow=await post('connect');
 const cookie=flow.headers['Set-Cookie'].split(';')[0];
 const state=new URL(flow.data.url).searchParams.get('state');
 return {flow,state,callback:s=>run('GET','/api/webflow/?code=fixture-code&state='+s,null,{cookie})};
}

test('switched off until the owner sets all four Vercel variables',async()=>{
 setEnv(false);
 const status=await post('status');
 assert.equal(status.statusCode,200);
 assert.equal(status.data.configured,false);
 assert.equal((await post('connect')).statusCode,503);
 process.env.CITEBASE_WEBFLOW_CLIENT_ID='only-one';
 assert.equal((await post('status')).data.configured,false);
 setEnv(false);
});

test('signs in with minimal scopes, binds the grant to the restricted project and encrypts the token',async t=>{
 setEnv(true);records.clear();store='store1';
 const log=fakeNetwork(t);
 assert.equal((await post('connect',{},{origin:'https://foreign.test'})).statusCode,403);
 const {flow,state,callback}=await signIn();
 const url=new URL(flow.data.url);
 assert.equal(url.origin+url.pathname,'https://webflow.com/oauth/authorize');
 assert.equal(url.searchParams.get('scope'),'sites:read pages:read pages:write cms:read cms:write');
 assert.equal(url.searchParams.get('redirect_uri'),ENV.CITEBASE_WEBFLOW_REDIRECT_URI);
 assert.match(flow.headers['Set-Cookie'],/^__Host-cbflow_webflow_[\w-]{16}=.*HttpOnly; Secure; SameSite=Lax/);
 assert.equal((await callback('wrong-state')).headers.Location,'/app/#/connections?card=webflow&problem=expired');
 const second=await signIn();
 store='other-store';assert.equal((await second.callback(second.state)).headers.Location,'/app/#/p/site-one/connections?card=webflow&problem=account');
 assert.equal(log.length,0,'no token exchange before the project binding is verified');
 store='store1';
 const third=await signIn();
 const done=await third.callback(third.state);
 assert.equal(done.statusCode,303);
 assert.equal(done.headers.Location,'https://citebase.test/app/#/p/site-one/connections');
 assert.doesNotMatch(JSON.stringify([...records]),/wf-token-secret/);
 assert.ok(records.get('key-value-stores/store1/records/oauth.webflow.site-one.site').ciphertext);
 const status=(await post('status')).data;
 assert.deepEqual([status.configured,status.connected,status.site,status.collection],[true,true,null,null]);
});

test('only a Webflow site using the project website can be chosen',async t=>{
 fakeNetwork(t);
 const sites=await post('sites');
 assert.deepEqual(sites.data.choices,[{id:SITE,label:'Example'}]);
 assert.deepEqual(sites.data.others,['Other']);
 assert.equal((await post('select_site',{site:OTHER})).statusCode,409);
 assert.equal((await post('select_site',{site:SITE})).statusCode,200);
 assert.equal((await post('status')).data.site,'Example');
});

const RECEIPT='key-value-stores/store1/records/p.site-one.webflow.fix.'+FIX.id;
const looked=async(action='fix_look')=>{const r=await post(action,{action_id:FIX.id});assert.equal(r.statusCode,200,JSON.stringify(r.data));return r.data;};
const send=async(more={})=>post('send_fix',{action_id:FIX.id,seen:(await looked()).seen,confirm:true,...more});

test('shows what the page says now, sends an approved fix, then marks the to-do done',async t=>{
 const log=fakeNetwork(t);
 const listed=(await post('fixes')).data.fixes;
 assert.deepEqual(listed.map(f=>[f.id,f.page_found]),[[FIX.id,true]],'open to-dos are never offered');
 const look=await looked();
 assert.deepEqual(look.fields.map(f=>[f.key,f.now,f.new,Boolean(f.optional)]),[['search_title','Pricing','Pricing for dentists',false],
  ['shared_title','Shared title','Pricing for dentists',true],['search_description','Old words','Plans and prices.',false]],'a copied description follows by itself');
 assert.equal((await post('send_fix',{action_id:FIX.id,seen:look.seen})).statusCode,400,'needs an explicit confirm');
 assert.equal((await post('send_fix',{action_id:FIX.id,approval_revision:3,confirm:true})).statusCode,409,'never unseen');
 assert.equal((await post('fix_look',{action_id:OPEN.id})).statusCode,409,'not approved');
 const sent=await send();
 assert.equal(sent.statusCode,200,JSON.stringify(sent.data));
 assert.match(sent.data.next,/Publish your site in Webflow/);assert.equal(sent.data.action_recorded,true);
 const puts=log.filter(c=>c.method==='PUT'&&c.url.endsWith('/pages/'+PAGE));
 assert.deepEqual(puts.map(c=>c.body),[{seo:{title:'Pricing for dentists',description:'Plans and prices.'}}],'the words for sharing are left alone');
 assert.equal(log.some(c=>c.url.includes('/publish')),false,'never publishes the site');
 assert.deepEqual([log.saved.id,log.saved.expected_revision,log.saved.status],[FIX.id,3,'done']);
 assert.match(log.saved.outcome,/^Sent to Webflow on .*Publish your site/);
 const status=(await post('status')).data;
 assert.equal(status.log[0].kind,'fix');assert.match(status.log[0].text,/example\.com\/pricing/);assert.ok(status.log[0].on);assert.deepEqual(Object.keys(status.undo),[FIX.id]);
});

test('the words for sharing change only when ticked, and a changed page stops the send',async t=>{
 const log=fakeNetwork(t);
 const {seen}=await looked();
 log.page.seo.title='Typed today';
 const stopped=await post('send_fix',{action_id:FIX.id,seen,confirm:true});
 assert.equal(stopped.statusCode,409);assert.equal(stopped.data.look.fields[0].now,'Typed today');
 assert.equal(log.some(c=>c.method==='PUT'),false);
 await send({shared_title:true});
 assert.deepEqual(log.find(c=>c.method==='PUT').body.openGraph,{title:'Pricing for dentists',titleCopied:false});
});

test('Undo puts the old words back, after its own look, once',async t=>{
 const log=fakeNetwork(t);
 await send();
 assert.deepEqual((await post('fixes')).data.sent.map(f=>[f.action_id,f.page_url]),[[FIX.id,FIX.page_url]]);
 log.page.seo.title='By hand';
 const look=await looked('undo_look');assert.match(look.changed,/changed after Citebase/);
 const r=await post('undo',{action_id:FIX.id,seen:look.seen,confirm:true});
 assert.equal(r.statusCode,200,JSON.stringify(r.data));assert.match(r.data.next,/Publish your site/);
 assert.deepEqual(log.filter(c=>c.method==='PUT').at(-1).body,{seo:{title:'Pricing',description:'Old words'}});
 assert.equal(log.action.status,'open');
 assert.equal((await post('undo',{action_id:FIX.id,seen:look.seen,confirm:true})).statusCode,409);
 assert.deepEqual((await post('fixes')).data.sent,[]);
});

test('Undo of a page that is gone, and of a fix sent before this release',async t=>{
 const log=fakeNetwork(t);
 records.delete(RECEIPT);
 assert.match((await post('undo_look',{action_id:FIX.id})).data.error,/did not keep the old words/);
 await send();log.page=null;
 assert.match((await post('undo_look',{action_id:FIX.id})).data.error,/no longer in Webflow/);
 assert.match((await post('fixes')).data.fixes.length?'listed':'none',/none/);
});

test('words that are in Webflow already, and words it does not take',async t=>{
 let log=fakeNetwork(t,{page:{seo:{title:'Pricing for dentists',description:'Plans and prices.'}}});
 assert.equal((await looked()).already,true);
 assert.equal((await send()).data.already,true);assert.equal(log.action.status,'done');assert.equal(log.some(c=>c.method==='PUT'),false);
 t.mock.restoreAll();log=fakeNetwork(t,{ignores:true});
 assert.deepEqual((await send()).data.ignored,['Search title','Search description']);assert.equal(log.action.status,'approved');
});

test('a lost answer is looked up, a refusal and a busy Webflow changed nothing',async t=>{
 const log=fakeNetwork(t);
 log.lose='after';
 const r=await send();
 assert.equal(r.data.lost,true);assert.match(r.data.error,/^We don’t know if it arrived\. Webflow/);
 log.lose=null;assert.equal((await looked()).arrived,true);
 for(const [status,code,words] of [[503,409,/don’t know/],[400,409,/did not accept this\. Nothing was changed/],[429,503,/^Webflow is not answering\. Nothing was changed\. Try again in a minute\.$/]]){
  t.mock.restoreAll();fakeNetwork(t,{pageStatus:status});
  const failed=await send();
  assert.equal(failed.statusCode,code);assert.match(failed.data.error,words);assert.equal(failed.data.lost,status===503||undefined);
 }
 t.mock.restoreAll();t.mock.method(global,'fetch',async()=>{throw new TypeError('fetch failed');});
 assert.equal((await post('fix_look',{action_id:FIX.id})).data.error,'Webflow is not answering. Nothing was changed. Try again in a minute.');
});

test('articles need approval of the exact version, arrive as drafts, and go live only with a ticked publish',async t=>{
 const log=fakeNetwork(t);
 const article={title:'Payroll for dentists',body:'# Intro\n\nHello <script>alert(1)</script> **world**.\n\n- one\n- two',
  seo_description:'A short guide.'};
 const saved=(await post('article_save',{article})).data.article;
 assert.equal(saved.slug,'payroll-for-dentists');
 assert.equal(saved.approved,false);
 assert.equal((await post('article_send',{id:saved.id,version:saved.version,confirm:true})).statusCode,409,'not approved');
 assert.equal((await post('article_approve',{id:saved.id,version:'0'.repeat(32),confirm:true})).statusCode,409);
 assert.equal((await post('article_approve',{id:saved.id,version:saved.version,confirm:true})).data.article.approved,true);
 const edited=(await post('article_save',{id:saved.id,article:{...article,body:article.body+'\n\nMore.'}})).data.article;
 assert.equal(edited.approved,false,'any edit removes the approval');
 await post('article_approve',{id:saved.id,version:edited.version,confirm:true});
 assert.equal((await post('article_send',{id:saved.id,version:edited.version,confirm:true})).statusCode,409,'collection not chosen');
 assert.deepEqual((await post('collections')).data.choices,[{id:COLL,label:'Blog Posts'}]);
 await post('select_collection',{collection:COLL});
 const sent=await post('article_send',{id:saved.id,version:edited.version,confirm:true});
 assert.equal(sent.statusCode,200,JSON.stringify(sent.data));
 assert.equal(sent.data.status,'draft_in_webflow');
 const create=log.find(c=>c.method==='POST'&&c.url.endsWith('/collections/'+COLL+'/items'));
 assert.equal(create.body.isDraft,true);
 assert.equal(create.body.fieldData.name,'Payroll for dentists');
 assert.equal(create.body.fieldData.slug,'payroll-for-dentists');
 assert.equal(create.body.fieldData['meta-description'],'A short guide.');
 assert.equal(create.body.fieldData['post-summary'],'A short guide.');
 assert.match(create.body.fieldData['post-body'],/<h2>Intro<\/h2>/);
 assert.doesNotMatch(create.body.fieldData['post-body'],/<script/);
 assert.equal(log.some(c=>c.url.includes('/publish')),false,'sending never publishes');
 assert.equal((await post('article_send',{id:saved.id,version:edited.version,confirm:true})).statusCode,409,'one draft per approved version');
 assert.equal((await post('article_publish',{id:saved.id,version:edited.version,confirm:true})).statusCode,400,'needs the live tick');
 const live=await post('article_publish',{id:saved.id,version:edited.version,confirm:true,publish_live:true});
 assert.equal(live.data.status,'published');
 assert.deepEqual(log.find(c=>c.url.endsWith('/items/publish')).body,{itemIds:[ITEM]});
 assert.equal((await post('articles')).data.articles[0].sent.status,'published');
});

test('an article or a publish whose answer got lost is looked up in Webflow, never sent blind',async t=>{
 const log=fakeNetwork(t);
 await post('select_collection',{collection:COLL});
 const saved=(await post('article_save',{article:{title:'Lost and found',body:'Text'}})).data.article,it={id:saved.id,version:saved.version};
 await post('article_approve',{...it,confirm:true});
 const state=async()=>(await post('articles')).data.articles.find(a=>a.id===saved.id).sent?.status;
 log.lose='before';
 assert.equal((await post('article_send',{...it,confirm:true})).data.lost,true);assert.equal(await state(),'outcome_unknown');
 assert.equal((await post('article_send',{...it,confirm:true})).statusCode,409,'look first');
 log.lose=null;
 assert.deepEqual((await post('article_find',it)).data.found,false);assert.equal(await state(),undefined,'it can be sent again');
 log.lose='after';await post('article_send',{...it,confirm:true});log.lose=null;
 assert.equal((await post('article_find',it)).data.status,'draft_in_webflow');assert.equal(log.items.length,1);
 log.lose='after';
 assert.equal((await post('article_publish',{...it,confirm:true,publish_live:true})).data.lost,true);assert.equal(await state(),'publish_unknown');
 log.lose=null;
 assert.equal((await post('article_find',it)).data.status,'published');assert.equal(await state(),'published');
});

test('disconnect forgets the grant for this project',async t=>{
 fakeNetwork(t);
 assert.equal((await post('disconnect')).data.disconnected,true);
 assert.equal((await post('status')).data.connected,false);
 assert.equal((await post('sites')).statusCode,409);
 setEnv(false);
});

test('helpers: Markdown is escaped, slugs are clean, pages and sites match by address',()=>{
 const html=content.markdownToHtml('## A & B\n\n[x](javascript:alert(1)) [ok](https://a.test/p) *i*\n\n1. one\n2. two\n\n> quote');
 assert.match(html,/<h2>A &amp; B<\/h2>/);
 assert.doesNotMatch(html,/href="javascript/);
 assert.match(html,/<a href="https:\/\/a.test\/p">ok<\/a>/);
 assert.match(html,/<ol><li>one<\/li><li>two<\/li><\/ol>/);
 assert.match(html,/<blockquote>quote<\/blockquote>/);
 assert.equal(content.slugify('  Café: Best Tips!! '),'cafe-best-tips');
 assert.equal(content.cleanArticle({title:'x',body:'y',extra:1}).error,'Check the article fields.');
 assert.equal(content.cleanArticle({title:'',body:'y'}).error,'Give the article a title and some text.');
 assert.equal(content.pagePath('https://evil.test/pricing','example.com'),null);
 assert.equal(content.pagePath('https://example.com/','https://www.example.com'),'/');
 assert.equal(content.findPage([{id:'1',publishedPath:'/a',draft:true},{id:'2',publishedPath:'/a/'}],'https://example.com/a','example.com').id,'2');
 assert.deepEqual(content.matchSites([{id:SITE,shortName:'acme',customDomains:[]}],'acme.webflow.io').choices.map(s=>s.id),[SITE]);
 const required=content.mapFields({fields:[{slug:'post-body',type:'RichText'},{slug:'author',type:'Reference',isRequired:true,displayName:'Author'}]},{title:'t',slug:'t',body:'b'});
 assert.match(required.error,/Author/);
 assert.match(content.mapFields({fields:[{slug:'x',type:'PlainText'}]},{title:'t',slug:'t',body:'b'}).error,/rich text/);
});

test('choosing Cancel on Webflow goes back to Connections, says so and saves nothing',async t=>{
 setEnv(true);records.clear();store='store1';
 const log=fakeNetwork(t);
 const first=await post('connect');
 const forged=await run('GET','/api/webflow/?error=access_denied&state=wrong',null,{cookie:first.headers['Set-Cookie'].split(';')[0]});
 assert.equal(forged.headers.Location,'/app/#/connections?card=webflow&problem=cancelled');
 assert.equal(forged.headers['Set-Cookie'],undefined,'a cancel with the wrong state does not touch the open sign-in');
 const again=await post('connect');
 const state=new URL(again.data.url).searchParams.get('state');
 const cancelled=await run('GET','/api/webflow/?error=access_denied&state='+state,null,{cookie:again.headers['Set-Cookie'].split(';')[0]});
 assert.equal(cancelled.statusCode,303);
 assert.equal(cancelled.headers.Location,'/app/#/p/site-one/connections?card=webflow&problem=cancelled');
 assert.equal(log.length,0);
 assert.equal(records.get('key-value-stores/store1/records/oauth.webflow.site-one.site'),undefined);
});
