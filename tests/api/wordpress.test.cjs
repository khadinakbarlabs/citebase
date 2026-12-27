'use strict';
// WordPress publishing with Application Passwords: the customer approves Citebase on their own site, the password
// is stored encrypted, drafts only, publish after a second yes, approved fixes only, revoke on disconnect.
// No real network: the site transport goes through a mocked fetch, and DNS is mocked for the SSRF guard.
// Run: node --test tests/api/wordpress.test.cjs
const {test}=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const dns=require('node:dns');
const fs=require('node:fs');
const actor=require('../../site/api/actor');
const session=require('../../site/api/session');
const wp=require('../../site/api/_lib/wordpress-publish');
const wpsite=require('../../site/api/_lib/wordpress-site');

const records=new Map();
let website='example.com';
actor.projectStorage=async()=>({id:'store1',access:'RESTRICTED'});
actor.apifyStorage=async(_,path,opt)=>{
 if(path.endsWith('.meta'))return {brand:{domain:website}};
 if(opt){records.set(path,opt.body);return null;}
 return records.get(path)??null;
};
session.trustedPost=req=>req.headers.origin==='https://citebase.test';
session.actorCredential=()=>'apify-fixture';
session.googleCallbackCredential=()=>'apify-fixture';
// Tests drive the site through fetch; production uses node:https with the guarded DNS lookup (tested below).
const realTransport=wpsite.transport;
wpsite.transport=async(url,o={})=>{
 const r=await fetch(url,o);
 return {status:r.status,headers:Object.fromEntries(r.headers),body:Buffer.from(await r.arrayBuffer())};
};
const handler=require('../../site/api/wordpress');

const KEY=crypto.randomBytes(32).toString('base64');
const PASSWORD='abcd EFGH 1234 ijkl MNOP 5678';
const USER_AUTH='Basic '+Buffer.from('editor:'+PASSWORD).toString('base64');
async function run(method,url,body,headers={}){
 const res={headers:{},setHeader(k,v){this.headers[k]=v;},end(v){this.data=v?JSON.parse(v):null;}};
 await handler({method,url,body,headers:{origin:'https://citebase.test',...headers}},res);
 return res;
}
const post=(action,extra,headers)=>run('POST','/api/wordpress/',{project:'site-one',action,...extra},headers);
const NOTICE='key-value-stores/store1/records/p.site-one.wordpress.notice';
const RECORD='key-value-stores/store1/records/wordpress.site-one.site';
const ROOT='https://www.example.com/wp-json/';
const PLAIN='https://www.example.com/?rest_route=/';
const OLD='11111111-2222-4333-8444-555555555555';
const NEXT='99999999-2222-4333-8444-555555555555';

// A tiny self-hosted WordPress + Citebase Actor stand-in.
function fakeWordPress(t,opts={}){
 const calls=[];
 const state={posts:new Map(),nextId:41,saved:[],meta:opts.meta||{},terms:[{id:5,name:'Guides'}],nextTerm:20,deleted:[],lose:null,down:false,
  page:{id:9,status:'publish',link:'https://www.example.com/pricing/',title:{raw:'Old'},excerpt:{raw:'Old summary'},...opts.page},
  action:{id:'act-'+'a'.repeat(32),status:'approved',approval_revision:3,revision:3,title:'Fix pricing title',page_url:'https://example.com/pricing',
   before_title:'Old',after_title:'Pricing for dentists',after_description:'Simple payroll pricing.',...opts.action},
  passwords:opts.passwords||[{uuid:OLD,app_id:wpsite.APP_ID,name:'Citebase',created:'2026-12-16T10:00:00'}]};
 t.mock.method(global,'fetch',async(url,o={})=>{
  url=String(url);const body=typeof o.body==='string'&&o.body.startsWith('{')?JSON.parse(o.body):o.body;
  calls.push({url,method:o.method||'GET',body,auth:o.headers?.Authorization});
  if(url.includes('apify.actor/run')){
   assert.equal(o.headers['X-Citebase-Authorization'],'Bearer apify-fixture');
   assert.doesNotMatch(o.body,/abcd EFGH/);
   const {operation,data}=JSON.parse(o.body).arguments;
   if(operation==='actions_list')return Response.json({ok:true,result:{result:{actions:[{...state.action}]}}});
   if(operation==='action_save'){
    if(data.expected_revision!==state.action.revision)return Response.json({ok:false,error:'Changed elsewhere.'});
    const {expected_revision,...change}=data;state.actionSaved=data;Object.assign(state.action,change,{revision:state.action.revision+1});
    return Response.json({ok:true,result:{result:{action:{...state.action}}}});
   }
  }
  // Discovery: example.com redirects to www, which serves the REST index.
  if(url==='https://example.com/wp-json/')return new Response('',{status:301,headers:{location:'https://www.example.com/wp-json/'}});
  if(url==='https://www.example.com/wp-json/'){
   if(opts.notWordPress)return new Response('<html>hi</html>',{status:404});
   return Response.json({name:'Example',url:'https://www.example.com',home:'https://www.example.com',namespaces:['wp/v2'],
    authentication:opts.noAppPasswords?{}:{'application-passwords':{endpoints:{authorization:'https://www.example.com/wp-admin/authorize-application.php'}}}});
  }
  if(url==='https://example.com/?rest_route=/')return new Response('nope',{status:404});
  // The same API through index.php: https://www.example.com/?rest_route=/wp/v2/...&a=1 reads as wp/v2/...?a=1.
  const plain=url.startsWith(PLAIN);
  if(!url.startsWith(ROOT)&&!plain)throw Error('Unexpected call '+url);
  if(state.down)return new Response('<h1>Service unavailable</h1>',{status:503});
  // WordPress checks Basic auth: a missing header reads as not logged in, else it names the wrong part.
  const sent=/^Basic (.+)$/.exec(o.headers?.Authorization||'');
  const [login,...rest]=sent?Buffer.from(sent[1],'base64').toString().split(':'):[];
  if(!sent||opts.refuse||(opts.stripsJsonAuth&&!plain))return Response.json({code:'rest_not_logged_in'},{status:401});
  if(login!=='editor'&&login!=='edith@example.com')return Response.json({code:'invalid_username'},{status:401});
  if(rest.join(':').replace(/ /g,'')!==PASSWORD.replace(/ /g,''))return Response.json({code:'incorrect_password'},{status:401});
  calls.at(-1).root=plain?'plain':'json';
  const path=plain?url.slice(PLAIN.length).replace('&','?'):url.slice(ROOT.length);
  if(path==='wp/v2/users/me?context=edit')return Response.json({id:2,name:'Edith Editor',capabilities:{edit_posts:opts.canEdit!==false,edit_pages:opts.canEditPages!==false}});
  if(path==='wp/v2/users/me/application-passwords/introspect')return opts.noIntrospect?Response.json({code:'rest_no_route'},{status:404}):Response.json(state.passwords[0]);
  if(path==='wp/v2/users/me/application-passwords')return Response.json(state.passwords);
  let m=/^wp\/v2\/users\/me\/application-passwords\/([0-9a-f-]{36})$/.exec(path);
  if(m&&o.method==='DELETE'){state.deleted.push(m[1]);return Response.json({deleted:true});}
  m=/^wp\/v2\/(categories|tags)(\?.*)?$/.exec(path);
  if(m&&o.method==='POST'){const term={id:state.nextTerm++,name:body.name};state.terms.push(term);return Response.json(term,{status:201});}
  if(m){const q=new URLSearchParams(m[2].slice(1)).get('search');return Response.json(state.terms.filter(x=>x.name.toLowerCase().includes(q.toLowerCase())));}
  m=/^wp\/v2\/(posts|pages)(?:\/(\d+))?(\?.*)?$/.exec(path);
  if(m&&!m[2]&&o.method==='POST'){
   const reset=()=>{throw Object.assign(Error('socket hang up'),{code:'ECONNRESET'});};
   if(state.lose==='before')reset();
   if(state.lose==='refused')return Response.json({code:'rest_invalid_param'},{status:400});
   const id=state.nextId++;state.posts.set(id,{...body,id,type:m[1],modified_gmt:new Date(Date.now()).toISOString().slice(0,19)});
   if(state.lose==='after')reset();
   return Response.json({id,status:body.status,link:'https://www.example.com/?p='+id,modified_gmt:state.posts.get(id).modified_gmt},{status:201});
  }
  if(m&&m[2]&&m[1]==='pages'&&m[2]==='9'){
   if(!state.page)return Response.json({code:'rest_post_invalid_id'},{status:404});
   if(o.method==='POST'){
    if(state.lose==='before')throw Object.assign(Error('socket hang up'),{code:'ECONNRESET'});
    if(state.lose==='refused')return Response.json({code:'rest_invalid_param'},{status:400});
    state.saved.push(body);
    if(body.title!==undefined)state.page.title={raw:body.title};
    if(body.excerpt!==undefined)state.page.excerpt={raw:body.excerpt};
    if(body.meta&&['partly','blind'].includes(state.lose)){state.down=state.lose==='blind';return Response.json({code:'rest_cannot_update'},{status:403});}
    if(!opts.ignoresMeta)Object.assign(state.meta,body.meta);
    if(state.lose==='after')throw Object.assign(Error('socket hang up'),{code:'ECONNRESET'});
   }
   return Response.json({...state.page,meta:{...state.meta}});
  }
  if(m&&m[2]){
   const p=state.posts.get(Number(m[2]));
   if(!p||p.type!==m[1])return Response.json({code:'rest_post_invalid_id'},{status:404});
   if(o.method==='POST'){p.status=body.status;if(state.lose==='after')throw Object.assign(Error('socket hang up'),{code:'ECONNRESET'});return Response.json({id:p.id,status:p.status,link:'https://www.example.com/'+(p.slug||'post')+'/'});}
   return Response.json({id:p.id,status:p.status,modified_gmt:p.modified_gmt,title:{raw:p.title},link:'https://www.example.com/?p='+p.id});
  }
  if(m){
   assert.match(url,/context=edit/);
   if(!url.includes('slug='))return Response.json([...state.posts.values()].filter(p=>p.type===m[1]).map(p=>({id:p.id,status:p.status,modified_gmt:p.modified_gmt,
    title:{raw:p.title},content:{raw:p.content},link:'https://www.example.com/?p='+p.id})));
   return Response.json(m[1]==='pages'&&url.includes('slug=pricing')&&state.page?[{...state.page,meta:{...state.meta}}]:[]);
  }
  throw Error('Unexpected call '+url);
 });
 return {calls,state};
}
const EXPIRED='/app/#/connections?card=wordpress&problem=expired';
const QUERY='&site_url=https%3A%2F%2Fwww.example.com&user_login=editor&password='+encodeURIComponent(PASSWORD);
// Starts Connect, then comes back from WordPress the way its approval screen does.
async function approve(query=QUERY){
 const flow=await post('connect');
 assert.equal(flow.statusCode,200);
 const state=new URL(new URL(flow.data.url).searchParams.get('success_url')).searchParams.get('state');
 const cookie=flow.headers['Set-Cookie'].split(';')[0];
 return run('GET','/api/wordpress/?state='+state+query,null,{cookie});
}
async function connect(t,opts={}){
 const fake=fakeWordPress(t,opts);
 const back=await approve(opts.query??QUERY);
 return {fake,back};
}

test('switched off without CITEBASE_WP_TOKEN_KEY: the card says not available, nothing else runs',async t=>{
 delete process.env.CITEBASE_WP_TOKEN_KEY;
 t.mock.method(global,'fetch',async()=>{throw Error('no network');});
 const s=await post('status');
 assert.equal(s.statusCode,200);assert.equal(s.data.configured,false);
 assert.equal((await post('connect')).statusCode,503);
 assert.equal((await post('draft',{draft:{title:'x',content:'y'},confirm:true})).statusCode,503);
 process.env.CITEBASE_WP_TOKEN_KEY='short';
 assert.equal((await post('status')).data.configured,false);
 process.env.CITEBASE_WP_TOKEN_KEY=KEY;
 assert.equal((await post('status')).data.configured,true);
});

test('connect finds the approval screen and sends Citebase identity, return address and a sealed state',async t=>{
 process.env.CITEBASE_WP_TOKEN_KEY=KEY;
 fakeWordPress(t);
 assert.equal((await post('connect',{},{origin:'https://foreign.test'})).statusCode,403);
 const r=await post('connect');
 assert.equal(r.statusCode,200);
 const url=new URL(r.data.url);
 assert.equal(url.origin+url.pathname,'https://www.example.com/wp-admin/authorize-application.php');
 assert.equal(url.searchParams.get('app_name'),'Citebase');
 assert.equal(url.searchParams.get('app_id'),wpsite.APP_ID);
 const success=new URL(url.searchParams.get('success_url'));
 assert.equal(success.origin+success.pathname,'https://citebase.test/api/wordpress/');
 assert.match(success.searchParams.get('state'),/^[\w-]{43}$/);
 assert.equal(url.searchParams.get('reject_url'),url.searchParams.get('success_url'));
 assert.match(r.headers['Set-Cookie'],/^__Host-cbflow_wordpress_[\w-]{16}=.*HttpOnly; Secure; SameSite=Lax; Max-Age=600$/);
 assert.doesNotMatch(r.headers['Set-Cookie'],/example/,'the flow cookie is sealed');
});

test('connect refuses other sites, unsafe addresses and sites without application passwords',async t=>{
 const fake=fakeWordPress(t);
 for(const site of ['other.com','http://127.0.0.1','https://10.0.0.5/','https://example.com:8443','https://user:pw@example.com','ftp://example.com','example.local'])
  assert.equal((await post('connect',{site})).statusCode,400,site);
 assert.equal(fake.calls.length,0,'nothing was fetched for a refused address');
 t.mock.restoreAll();
 fakeWordPress(t,{noAppPasswords:true});
 const off=await post('connect');
 assert.equal(off.statusCode,409);assert.match(off.data.error,/security plugin/);assert.match(off.data.error,/5\.6/);
 t.mock.restoreAll();
 fakeWordPress(t,{notWordPress:true});
 const none=await post('connect');
 assert.equal(none.statusCode,409);assert.match(none.data.error,/could not find a WordPress site/);
});

test('a forged, missing or broken state never reaches WordPress or saves anything',async t=>{
 records.clear();
 const fake=fakeWordPress(t);
 const flow=await post('connect');
 const cookie=flow.headers['Set-Cookie'].split(';')[0];
 const calls=fake.calls.length;
 for(const [state,jar] of [['forged',{cookie}],['x',{}],['x',{cookie:'__Host-cbwp=garbage'}]])
  assert.equal((await run('GET','/api/wordpress/?state='+state+QUERY,null,jar)).headers.Location,EXPIRED);
 assert.equal(fake.calls.length,calls);
 assert.equal(records.get(RECORD),undefined);
});

test('a rejected approval goes back to Connections, says so and saves nothing',async t=>{
 records.clear();
 const {back}=await connect(t,{query:'&success=false'});
 assert.equal(back.statusCode,303);
 assert.equal(back.headers.Location,'/app/#/p/site-one/connections?card=wordpress&problem=cancelled');
 assert.equal(records.get(RECORD),undefined);
 assert.equal(records.get(NOTICE),undefined,'no error message for a plain no');
});

test('a site_url that is not the chosen site is refused and nothing is saved',async t=>{
 records.clear();
 const {back,fake}=await connect(t,{query:'&site_url=https%3A%2F%2Fevil.test&user_login=editor&password='+encodeURIComponent(PASSWORD)});
 assert.equal(back.statusCode,303);
 assert.equal(back.headers.Location,'/app/#/p/site-one/connections?card=wordpress','the card shows the saved explanation');
 assert.equal(records.get(RECORD),undefined);
 assert.match(records.get(NOTICE).message,/evil\.test.*example\.com/);
 assert.ok(!fake.calls.some(c=>c.url.includes('evil.test')),'Citebase never calls the other site');
 assert.ok(!fake.calls.some(c=>c.auth),'the password was never used');
 assert.equal((await post('status')).data.connected,false);
});

test('an account that cannot edit posts and pages is not connected and its new password is revoked',async t=>{
 records.clear();
 const {fake}=await connect(t,{canEditPages:false});
 assert.equal(records.get(RECORD),undefined);
 assert.match(records.get(NOTICE).message,/Editor or Administrator/);
 assert.deepEqual(fake.state.deleted,[OLD]);
});

test('a host that strips the sign-in header gets a plain explanation',async t=>{
 records.clear();
 await connect(t,{refuse:true});
 assert.equal(records.get(RECORD),undefined);
 assert.match(records.get(NOTICE).message,/Authorization header/);
});

test('connects, stores the password encrypted, sends a draft once and publishes only after review',async t=>{
 records.clear();
 const {fake,back}=await connect(t);
 assert.equal(back.statusCode,303);
 assert.equal(back.headers.Location,'https://citebase.test/app/#/p/site-one/connections');
 assert.match(back.headers['Set-Cookie'],/^__Host-cbflow_wordpress_[\w-]{16}=; .*Max-Age=0$/,'the one-time flow cookie is cleared');
 assert.ok(records.get(RECORD).ciphertext);
 assert.doesNotMatch(JSON.stringify([...records]),/abcd EFGH|editor/,'password and login are encrypted');
 let s=(await post('status')).data;
 assert.equal(s.connected,true);assert.equal(s.site.matches,true);assert.equal(s.notice,null);
 assert.equal(s.site.url,'https://example.com');assert.equal(s.site.user,'Edith Editor');

 const draft={type:'post',title:'Payroll for dentists',slug:'payroll-dentists',content:'<p>Hi</p><script>alert(1)</script>',excerpt:'Short',categories:['Guides'],tags:['payroll']};
 assert.equal((await post('draft',{draft})).statusCode,400,'needs an explicit confirm');
 const sent=await post('draft',{draft,confirm:true});
 assert.equal(sent.statusCode,200);
 const created=fake.calls.find(c=>c.method==='POST'&&c.url===ROOT+'wp/v2/posts');
 assert.equal(created.body.status,'draft');
 assert.equal(created.auth,USER_AUTH);
 assert.deepEqual(created.body.categories,[5],'existing category reused');
 assert.deepEqual(created.body.tags,[20],'missing tag created');
 assert.doesNotMatch(created.body.content,/script/);
 assert.equal(sent.data.edit_url,'https://www.example.com/wp-admin/post.php?post=41&action=edit');
 assert.equal((await post('draft',{draft,confirm:true})).data.duplicate,true);
 assert.equal(fake.calls.filter(c=>c.method==='POST'&&c.url===ROOT+'wp/v2/posts').length,1,'a repeat click never makes a second draft');

 assert.equal((await post('publish',{post_id:99,modified:'x',confirm:true})).statusCode,409,'only drafts Citebase sent');
 const review=(await post('draft_status',{post_id:41})).data;
 assert.equal(review.status,'draft');assert.equal(review.title,'Payroll for dentists');
 assert.equal((await post('publish',{post_id:41,modified:review.modified})).statusCode,400,'needs confirm');
 assert.equal((await post('publish',{post_id:41,modified:'2020-01-01T00:00:00',confirm:true})).statusCode,409,'changed since review');
 assert.equal(fake.state.posts.get(41).status,'draft');
 const done=await post('publish',{post_id:41,modified:review.modified,confirm:true});
 assert.equal(done.statusCode,200);assert.equal(done.data.status,'publish');
 assert.equal((await post('publish',{post_id:41,modified:review.modified,confirm:true})).statusCode,409,'already live');
 s=(await post('status')).data;
 assert.deepEqual(s.recent.map(e=>e.kind),['publish','draft']);
 const page=await post('draft',{draft:{type:'page',title:'About',content:'<p>Us</p>'},confirm:true});
 assert.equal(page.statusCode,200);
 assert.ok(fake.calls.some(c=>c.method==='POST'&&c.url===ROOT+'wp/v2/pages'));
});

const FIX_ID='act-'+'a'.repeat(32);
const SEO={rank_math_title:'Old search title',rank_math_description:'Old description'};
const looked=async()=>{const r=await post('fix_look',{action_id:FIX_ID});assert.equal(r.statusCode,200,JSON.stringify(r.data));return r.data;};
const send=async(more={})=>post('fix',{action_id:FIX_ID,seen:(await looked()).seen,confirm:true,...more});
const facts=view=>view.fields.map(f=>[f.key,f.now,f.new,Boolean(f.optional),f.same]);

test('the look shows the words on the page now next to the new ones, and changes nothing',async t=>{
 const {state}=fakeWordPress(t,{meta:{...SEO},page:{title:{raw:'Tips &amp; prices'}}});
 const look=await looked();
 assert.deepEqual(facts(look),[
  ['search_title','Old search title','Pricing for dentists',false,false],
  ['headline','Tips & prices','Pricing for dentists',true,false],
  ['search_description','Old description','Simple payroll pricing.',false,false],
  ['summary','Old summary','Simple payroll pricing.',true,false]]);
 assert.equal(look.already,false);assert.equal(look.live,true);assert.equal(look.page_url,'https://example.com/pricing');
 assert.match(look.seen,/^[0-9a-f]{32}$/);
 assert.match(look.changed,/title.*since you approved/i,'the approved fix said Old');
 assert.equal(state.saved.length,0);assert.equal(state.actionSaved,undefined);
 Object.assign(state.action,{before_title:'Old search title – Example'});
 assert.equal((await looked()).changed,'','a site name after the old title is not a change');
});

test('a fix changes only what search engines show; the headline and the summary change only when ticked',async t=>{
 const {state}=fakeWordPress(t,{meta:{...SEO}});
 const r=await send();
 assert.equal(r.statusCode,200,JSON.stringify(r.data));
 assert.deepEqual(state.saved,[{meta:{rank_math_title:'Pricing for dentists',rank_math_description:'Simple payroll pricing.'}}]);
 assert.equal(state.page.title.raw,'Old');assert.equal(state.page.excerpt.raw,'Old summary');
 assert.equal(r.data.action_recorded,true);assert.equal(state.action.status,'done');assert.equal(state.actionSaved.expected_revision,3);
 assert.equal((await post('status')).data.recent[0].kind,'fix');
 Object.assign(state.action,{status:'approved'});Object.assign(state.meta,SEO);state.saved.length=0;
 await send({headline:true,summary:true});
 assert.deepEqual(state.saved,[{title:'Pricing for dentists',excerpt:'Simple payroll pricing.',meta:{rank_math_title:'Pricing for dentists',rank_math_description:'Simple payroll pricing.'}}]);
});

test('a page changed after the look stops the send with a fresh look, and nothing is written',async t=>{
 const {state}=fakeWordPress(t,{meta:{...SEO}});
 const {seen}=await looked();
 state.meta.rank_math_title='Typed by hand today';
 const r=await post('fix',{action_id:FIX_ID,seen,confirm:true});
 assert.equal(r.statusCode,409);assert.match(r.data.error,/changed since you opened this window\. Nothing was sent/);
 assert.equal(r.data.look.fields[0].now,'Typed by hand today');assert.equal(state.saved.length,0);
 assert.equal((await post('fix',{action_id:FIX_ID,seen:r.data.look.seen,confirm:true})).statusCode,200,'the fresh look can be sent');
 const old=await post('fix',{action_id:FIX_ID,approval_revision:3,after_title:'Pricing for dentists',after_description:'Simple payroll pricing.',confirm:true});
 assert.equal(old.statusCode,409,'a page from before this release never writes unseen');assert.equal(state.saved.length,1);
});

test('a fix edited in another tab after the look is not sent, and only an approved fix can be',async t=>{
 const {state}=fakeWordPress(t,{meta:{...SEO}});
 const {seen}=await looked();
 state.action.after_title='Something else';
 assert.equal((await post('fix',{action_id:FIX_ID,seen,confirm:true})).statusCode,409);
 assert.equal((await post('fix',{action_id:FIX_ID,seen:(await looked()).seen})).statusCode,400,'needs a yes');
 state.action.status='open';
 for(const action of ['fix_look','fix']){const r=await post(action,{action_id:FIX_ID,seen,confirm:true});assert.equal(r.statusCode,409);assert.match(r.data.error,/Approve/);}
 assert.equal(state.saved.length,0);
});

test('a site without search fields says so, and changes only what is ticked',async t=>{
 const {state}=fakeWordPress(t);
 const look=await looked();
 assert.deepEqual(facts(look),[['headline','Old','Pricing for dentists',true,false],['summary','Old summary','Simple payroll pricing.',true,false]]);
 assert.match(look.notes.join(' '),/does not let apps change the search title.*does not let apps change the search description/);
 const none=await post('fix',{action_id:FIX_ID,seen:look.seen,confirm:true});
 assert.equal(none.statusCode,400);assert.match(none.data.error,/Tick/);assert.equal(state.saved.length,0);
 const r=await send({headline:true});
 assert.deepEqual(state.saved,[{title:'Pricing for dentists'}]);
 assert.equal(r.data.action_recorded,false,'the description is not on the page yet');assert.deepEqual(r.data.left,['description']);assert.equal(state.action.status,'approved');
 assert.equal((await send({done:true})).data.action_recorded,true,'done by hand');assert.equal(state.action.status,'done');assert.equal(state.saved.length,1);
});

test('new words that are on the page already are not sent: the to-do can be marked done',async t=>{
 const {state}=fakeWordPress(t,{meta:{rank_math_title:'Pricing for dentists',rank_math_description:'Simple payroll pricing.'}});
 assert.equal((await looked()).already,true);
 const r=await send();
 assert.equal(r.data.already,true);assert.equal(state.saved.length,0);assert.equal(state.action.status,'done');assert.match(state.action.outcome,/already on the page/);
});

test('a site that ignores a field is said, and the to-do stays open',async t=>{
 const {state}=fakeWordPress(t,{meta:{...SEO},ignoresMeta:true});
 const r=await send();
 assert.deepEqual(r.data.ignored,['Search title','Search description']);assert.equal(r.data.action_recorded,false);assert.equal(state.action.status,'approved');
});

test('Undo puts the old words back after its own look, and the to-do is open again with a note',async t=>{
 const {state}=fakeWordPress(t,{meta:{...SEO,rank_math_description:''},page:{title:{raw:'Old &amp; dear'}}});
 await send({headline:true});
 assert.deepEqual(Object.keys((await post('status')).data.undo),[FIX_ID]);
 const look=(await post('undo_look',{action_id:FIX_ID})).data;
 assert.deepEqual(look.fields.map(f=>[f.key,f.now,f.new]),[['search_title','Pricing for dentists','Old search title'],['headline','Pricing for dentists','Old & dear'],['search_description','Simple payroll pricing.','']]);
 assert.equal(look.changed,'');
 assert.equal((await post('undo',{action_id:FIX_ID,seen:look.seen})).statusCode,400,'needs a yes');
 const r=await post('undo',{action_id:FIX_ID,seen:look.seen,confirm:true});
 assert.equal(r.statusCode,200,JSON.stringify(r.data));assert.equal(r.data.action_recorded,true);
 assert.deepEqual(state.saved.at(-1),{title:'Old &amp; dear',meta:{rank_math_title:'Old search title',rank_math_description:''}},'exactly the old words');
 assert.equal(state.action.status,'open');assert.match(state.action.outcome,/Sent to WordPress on .*\n.*old words.*back/i);
 const s=(await post('status')).data;assert.deepEqual(s.undo,{});assert.equal(s.recent[0].kind,'undo');
 for(const action of ['undo_look','undo']){const again=await post(action,{action_id:FIX_ID,seen:look.seen,confirm:true});
  assert.equal(again.statusCode,409);assert.match(again.data.error,/already put back/);}
 assert.equal(state.saved.length,2);
});

test('Undo after the page was changed by hand shows that first, and never overwrites unseen words',async t=>{
 const {state}=fakeWordPress(t,{meta:{...SEO}});
 await send();
 const first=(await post('undo_look',{action_id:FIX_ID})).data;
 state.meta.rank_math_title='Typed by hand';
 const stopped=await post('undo',{action_id:FIX_ID,seen:first.seen,confirm:true});
 assert.equal(stopped.statusCode,409);assert.match(stopped.data.look.changed,/changed after Citebase/);assert.equal(state.saved.length,1);
 assert.equal((await post('undo',{action_id:FIX_ID,seen:stopped.data.look.seen,confirm:true})).statusCode,200);
 assert.equal(state.meta.rank_math_title,SEO.rank_math_title);
});

test('Undo of a page that is gone, and of a fix sent before this release',async t=>{
 const {state}=fakeWordPress(t,{meta:{...SEO}});
 assert.match((await post('undo_look',{action_id:'act-'+'b'.repeat(32)})).data.error,/did not keep the old words/);
 records.set('key-value-stores/store1/records/p.site-one.wordpress.log',{items:[{kind:'fix',action_id:'act-'+'b'.repeat(32),title:'T',at:'2026-12-01T00:00:00Z'}]});
 assert.deepEqual((await post('status')).data.undo,{},'an old receipt has no Undo');
 await send();state.page=null;
 const r=await post('undo_look',{action_id:FIX_ID});
 assert.equal(r.statusCode,409);assert.match(r.data.error,/no longer in WordPress/);
 const look=await post('fix_look',{action_id:FIX_ID});assert.equal(look.statusCode,409);
});

test('a second fix on the same words keeps the first old words for Undo',async t=>{
 const {state}=fakeWordPress(t,{meta:{...SEO}});
 await send();
 Object.assign(state.action,{status:'approved'});
 await send({headline:true});
 const look=(await post('undo_look',{action_id:FIX_ID})).data;
 assert.deepEqual(look.fields.map(f=>[f.key,f.new]),[['headline','Old'],['search_title','Old search title'],['search_description','Old description']]);
});

test('a fix whose answer got lost: we say we do not know, and the look tells whether it arrived',async t=>{
 const {state}=fakeWordPress(t,{meta:{...SEO}});
 const errors=t.mock.method(console,'error',()=>{});
 state.lose='after';
 let r=await send();
 assert.equal(r.statusCode,409);assert.equal(r.data.lost,true);assert.match(r.data.error,/^We don’t know if it arrived/);assert.equal(errors.mock.callCount(),1);
 state.lose=null;
 const look=await looked();assert.equal(look.already,true);assert.equal(look.arrived,true);
 r=await send();assert.equal(r.data.already,true);assert.equal(state.saved.length,1);assert.equal(state.action.status,'done');
 assert.deepEqual(Object.keys((await post('status')).data.undo),[FIX_ID],'it can be undone');
 const undo=(await post('undo_look',{action_id:FIX_ID})).data;assert.equal(undo.fields[0].new,'Old search title');
 state.lose='after';
 r=await post('undo',{action_id:FIX_ID,seen:undo.seen,confirm:true});assert.equal(r.data.lost,true);
 state.lose=null;
 const back=(await post('undo_look',{action_id:FIX_ID})).data;assert.equal(back.already,true);
 r=await post('undo',{action_id:FIX_ID,seen:back.seen,confirm:true});assert.equal(r.statusCode,200);assert.equal(state.saved.length,2);assert.equal(state.action.status,'open');
});

test('a fix WordPress refuses or cannot answer says nothing was changed',async t=>{
 const {state}=fakeWordPress(t,{meta:{...SEO}});
 t.mock.method(console,'error',()=>{});
 state.lose='refused';
 let r=await send();
 assert.match(r.data.error,/WordPress did not accept this\. Nothing was changed/);assert.equal(r.data.lost,undefined);
 state.lose=null;state.down=true;
 r=await post('fix_look',{action_id:FIX_ID});
 assert.equal(r.statusCode,503);assert.equal(r.data.error,'WordPress is not answering. Nothing was changed. Try again in a minute.');
});

test('WordPress saves the headline and then refuses the search title: what changed is said and can be undone',async t=>{
 const {state}=fakeWordPress(t,{meta:{...SEO}});
 t.mock.method(console,'error',()=>{});
 state.lose='partly';
 let r=await send({headline:true});
 assert.equal(r.statusCode,200,JSON.stringify(r.data));assert.deepEqual(r.data.ignored,['Search title','Search description']);assert.equal(r.data.action_recorded,false);
 assert.equal(state.page.title.raw,'Pricing for dentists');assert.equal(state.action.status,'approved','the to-do stays');
 const undo=(await post('undo_look',{action_id:FIX_ID})).data; // WordPress still refuses the search title
 assert.deepEqual(undo.fields.map(f=>[f.key,f.new]),[['headline','Old']]);
 r=await post('undo',{action_id:FIX_ID,seen:undo.seen,confirm:true});assert.equal(r.data.undone,true);assert.equal(state.page.title.raw,'Old');
 state.action.status='approved';state.lose='blind'; // it says no, and then nothing: nobody knows what was saved
 r=await send({headline:true});assert.equal(r.data.lost,true);
});

test('Undo that WordPress does only half says which words are still there, and can be pressed again',async t=>{
 const {state}=fakeWordPress(t,{meta:{...SEO}});
 t.mock.method(console,'error',()=>{});
 await send({headline:true});
 const undo=async()=>post('undo',{action_id:FIX_ID,seen:(await post('undo_look',{action_id:FIX_ID})).data.seen,confirm:true});
 state.lose='partly';
 let r=await undo();
 assert.equal(r.statusCode,200,JSON.stringify(r.data));assert.equal(r.data.undone,false);assert.deepEqual(r.data.ignored,['Search title','Search description']);assert.equal(state.page.title.raw,'Old');
 r=await undo();assert.equal(r.statusCode,409);assert.match(r.data.error,/refused/);
 state.lose=null;
 assert.equal((await undo()).data.undone,true);assert.equal(state.meta.rank_math_title,'Old search title');
});

test('a draft whose answer got lost is looked for on the site before another one is made',async t=>{
 records.clear();
 const {fake}=await connect(t),{state}=fake,draft={title:'Payroll & cafés',content:'<p>What it costs</p>'};
 t.mock.method(console,'error',()=>{});
 state.lose='after';
 let r=await post('draft',{draft,confirm:true});
 assert.equal(r.data.lost,true);assert.match(r.data.error,/^We don’t know if it arrived/);
 state.lose=null;
 r=await post('draft_find',{draft});assert.equal(r.data.found,true);assert.equal(r.data.post_id,41);assert.match(r.data.edit_url,/post=41/);
 r=await post('draft',{draft,confirm:true});assert.equal(r.data.duplicate,true);assert.equal(state.posts.size,1);
 // This one never arrived: the look says so, and sending again makes the first one.
 const other={title:'Another one',content:'<p>Text</p>'};
 state.lose='before';assert.equal((await post('draft',{draft:other,confirm:true})).data.lost,true);
 state.lose=null;assert.equal((await post('draft_find',{draft:other})).data.found,false);
 r=await post('draft',{draft:other,confirm:true});assert.equal(r.data.duplicate,undefined);assert.equal(state.posts.size,2);
});

test('the very same draft again asks first and links the first one; a deleted first one does not count',async t=>{
 records.clear();
 const {fake}=await connect(t),{state}=fake,draft={title:'Payroll for dentists',content:'<p>Hi</p>'};
 await post('draft',{draft,confirm:true});
 let r=await post('draft',{draft,confirm:true});
 assert.equal(r.data.duplicate,true);assert.match(r.data.edit_url,/post=41/);assert.equal(state.posts.size,1);
 r=await post('draft',{draft,confirm:true,again:true});assert.equal(r.data.post_id,42);assert.equal(r.data.duplicate,undefined);
 state.posts.get(42).status='trash';
 r=await post('draft',{draft,confirm:true});assert.equal(r.data.post_id,43);
});

test('a second press while the first one is on its way waits for the first answer',async t=>{
 records.clear();
 const {fake}=await connect(t),draft={title:'Twice',content:'<p>Hi</p>'},before=new Set(records.keys());
 await post('draft',{draft,confirm:true});
 const receipt=[...records.keys()].find(k=>!before.has(k)&&k.includes('.wordpress.draft.'));
 records.set(receipt,{attempt:new Date().toISOString()});
 const r=await post('draft',{draft,confirm:true});
 assert.equal(r.statusCode,409);assert.match(r.data.error,/being sent right now/);assert.equal(fake.state.posts.size,1);
});

test('publishing whose answer got lost: the draft status tells whether it is live',async t=>{
 records.clear();
 const {fake}=await connect(t),{state}=fake;
 t.mock.method(console,'error',()=>{});
 await post('draft',{draft:{title:'Live soon',content:'<p>Hi</p>'},confirm:true});
 const {modified}=(await post('draft_status',{post_id:41})).data;
 state.lose='after';
 const r=await post('publish',{post_id:41,modified,confirm:true});
 assert.equal(r.data.lost,true);assert.equal((await post('draft_status',{post_id:41})).data.status,'publish');
});

test('WordPress refusing a request says so and asks to connect again',async t=>{
 fakeWordPress(t,{refuse:true});
 const r=await post('draft',{draft:{title:'A',content:'B'},confirm:true});
 assert.equal(r.statusCode,409);assert.match(r.data.error,/Nothing was changed\. .*connect WordPress again/);
});

test('a changed project website blocks writes until reconnected',async t=>{
 fakeWordPress(t);
 website='another.com';
 try{
  assert.equal((await post('status')).data.site.matches,false);
  const r=await post('draft',{draft:{title:'A',content:'B'},confirm:true});
  assert.equal(r.statusCode,409);assert.match(r.data.error,/another\.com/);
 }finally{website='example.com';}
});

test('reconnecting retires the old password, and disconnect revokes Citebase’s password on the site',async t=>{
 records.clear();
 const first=await connect(t);
 assert.deepEqual(first.fake.state.deleted,[]);
 t.mock.restoreAll();
 // WordPress made a new password (NEXT) on the second approval; introspect now reports it.
 const fake=fakeWordPress(t,{passwords:[{uuid:NEXT,app_id:wpsite.APP_ID,created:'2026-12-16T11:00:00'},{uuid:OLD,app_id:wpsite.APP_ID,created:'2026-12-16T10:00:00'}]});
 assert.equal((await approve()).statusCode,303);
 assert.deepEqual(fake.state.deleted,[OLD],'the replaced password is revoked');
 const d=await post('disconnect');
 assert.equal(d.data.disconnected,true);assert.equal(d.data.revoked,true);
 assert.deepEqual(fake.state.deleted,[OLD,NEXT]);
 assert.equal((await post('status')).data.connected,false);
});

test('without introspect, Citebase finds its own password by app_id',async t=>{
 records.clear();
 const {fake}=await connect(t,{noIntrospect:true});
 assert.equal((await post('disconnect')).data.revoked,true);
 assert.deepEqual(fake.state.deleted,[OLD]);
});

test('disconnect still works when the site will not revoke, and says how to finish by hand',async t=>{
 records.clear();
 await connect(t);
 t.mock.restoreAll();
 fakeWordPress(t,{refuse:true});
 const d=await post('disconnect');
 assert.equal(d.data.disconnected,true);assert.equal(d.data.revoked,false);
 assert.match(d.data.note,/Application Passwords/);
 assert.equal((await post('status')).data.connected,false);
});

test('nothing logs the callback URL or credentials',async t=>{
 records.clear();
 const lines=[];
 fakeWordPress(t);
 const flow=await post('connect');
 const state=new URL(new URL(flow.data.url).searchParams.get('success_url')).searchParams.get('state');
 // The site fails unexpectedly while the password is in the callback URL, so the error path runs.
 t.mock.restoreAll();
 for(const level of ['error','log','warn','info','debug'])t.mock.method(console,level,(...a)=>lines.push(a.join(' ')));
 t.mock.method(global,'fetch',async()=>{throw Object.assign(new Error('boom '+PASSWORD),{code:'ECONNRESET'});});
 const r=await run('GET','/api/wordpress/?state='+state+QUERY,null,{cookie:flow.headers['Set-Cookie'].split(';')[0]});
 assert.equal(r.headers.Location,'/app/#/p/site-one/connections?card=wordpress&problem=provider');
 assert.deepEqual(lines,['wordpress: ECONNRESET']);
 const source=fs.readFileSync(require.resolve('../../site/api/wordpress.js'),'utf8')+fs.readFileSync(require.resolve('../../site/api/_lib/wordpress-site.js'),'utf8');
 assert.doesNotMatch(source,/console\.(log|info|warn|debug)/);
 assert.equal((source.match(/console\.error/g)||[]).length,1,'one short-code log line only');
});

/* ---------- copy-code fallback (hosts whose firewall blocks the approval POST) ---------- */
const TRIES='key-value-stores/store1/records/p.site-one.wordpress.attempts';
async function startCode(extra){
 const r=await post('code_start',extra);
 return {r,cookie:(r.headers['Set-Cookie']||'').split(';')[0]};
}
const finish=(cookie,user,code)=>post('code_finish',{user,code},cookie?{cookie}:{});

test('copy code: the approval link has Citebase identity and no return address, so no off-site URL is posted',async t=>{
 process.env.CITEBASE_WP_TOKEN_KEY=KEY;
 fakeWordPress(t);
 assert.equal((await post('code_start',{},{origin:'https://foreign.test'})).statusCode,403);
 const {r}=await startCode();
 assert.equal(r.statusCode,200);
 const url=new URL(r.data.url);
 assert.equal(url.origin+url.pathname,'https://www.example.com/wp-admin/authorize-application.php');
 assert.deepEqual([...url.searchParams.keys()].sort(),['app_id','app_name']);
 assert.equal(url.searchParams.get('app_name'),'Citebase');assert.equal(url.searchParams.get('app_id'),wpsite.APP_ID);
 assert.doesNotMatch(r.data.url,/citebase\.test|success_url|reject_url/);
 assert.equal(r.data.site,'example.com');
 assert.match(r.headers['Set-Cookie'],/^__Host-cbwp=.*HttpOnly; Secure; SameSite=Lax; Max-Age=1800$/);
});

test('copy code: connects with a pasted code (spaces trimmed), stores it encrypted and works like the normal route',async t=>{
 records.clear();
 const fake=fakeWordPress(t);
 const {cookie}=await startCode();
 const r=await finish(cookie,'  editor ','  '+PASSWORD+'  ');
 assert.equal(r.statusCode,200);assert.equal(r.data.connected,true);
 assert.match(r.headers['Set-Cookie'],/^__Host-cbwp=; .*Max-Age=0$/,'the one-time flow cookie is cleared');
 const me=fake.calls.find(c=>c.url===ROOT+'wp/v2/users/me?context=edit');
 assert.equal(me.auth,'Basic '+Buffer.from('editor:'+PASSWORD.replace(/ /g,'')).toString('base64'),'Basic auth with the spaces removed');
 assert.ok(records.get(RECORD).ciphertext);
 assert.doesNotMatch(JSON.stringify([...records]),/abcd|EFGH|editor/,'code and login are encrypted');
 assert.ok(!fake.calls.some(c=>/abcd|EFGH|1234/i.test(c.url)),'the code is never put in a URL');
 const s=(await post('status')).data;
 assert.equal(s.connected,true);assert.equal(s.site.user,'Edith Editor');assert.equal(s.notice,null);
 assert.equal((await post('draft',{draft:{title:'A',content:'B'},confirm:true})).statusCode,200);
 const d=await post('disconnect');
 assert.equal(d.data.revoked,true);assert.deepEqual(fake.state.deleted,[OLD],'revoked by its Citebase app_id');
});

test('copy code: wrong code and wrong user get plain messages, nothing is saved, and a retry can still connect',async t=>{
 records.clear();
 const fake=fakeWordPress(t);
 const {cookie}=await startCode();
 const code=await finish(cookie,'editor','zzzz zzzz zzzz zzzz zzzz zzzz');
 assert.equal(code.statusCode,400);assert.match(code.data.error,/does not match the WordPress user “editor”/);
 const user=await finish(cookie,'nobody',PASSWORD);
 assert.equal(user.statusCode,400);assert.match(user.data.error,/no user “nobody”/);
 assert.equal((await finish(cookie,'editor','short')).statusCode,400);
 assert.equal((await finish(cookie,'',PASSWORD)).statusCode,400);
 assert.equal((await finish(cookie,'a:b',PASSWORD)).statusCode,400,'a colon would break Basic auth');
 assert.equal(records.get(RECORD),undefined);
 assert.equal(fake.state.deleted.length,0,'a wrong guess revokes nothing');
 assert.equal((await finish(cookie,'edith@example.com',PASSWORD)).statusCode,200,'an email address works as the username');
 assert.equal(records.get(TRIES).count,undefined,'tries reset after connecting');
});

test('copy code: an account without editing rights is refused and its new password revoked',async t=>{
 records.clear();
 const fake=fakeWordPress(t,{canEdit:false});
 const {cookie}=await startCode();
 const r=await finish(cookie,'editor',PASSWORD);
 assert.equal(r.statusCode,403);assert.match(r.data.error,/Editor or Administrator/);
 assert.equal(records.get(RECORD),undefined);
 assert.deepEqual(fake.state.deleted,[OLD]);
});

test('copy code: a password not made for Citebase is refused and left alone',async t=>{
 records.clear();
 const fake=fakeWordPress(t,{passwords:[{uuid:NEXT,app_id:'',name:'My laptop',created:'2026-12-16T11:00:00'}]});
 const {cookie}=await startCode();
 const r=await finish(cookie,'editor',PASSWORD);
 assert.equal(r.statusCode,400);assert.match(r.data.error,/not made for Citebase/);
 assert.equal(records.get(RECORD),undefined);assert.deepEqual(fake.state.deleted,[]);
});

test('copy code: other sites, unsafe addresses, a changed project website and stale or wrong flows are refused',async t=>{
 records.clear();
 const fake=fakeWordPress(t);
 for(const site of ['other.com','https://10.0.0.5/','https://example.com:8443','example.local'])
  assert.equal((await post('code_start',{site})).statusCode,400,site);
 assert.equal(fake.calls.length,0);
 assert.equal((await finish('','editor',PASSWORD)).statusCode,400,'no flow cookie');
 assert.equal((await finish('__Host-cbwp=garbage','editor',PASSWORD)).statusCode,400);
 const normal=(await post('connect')).headers['Set-Cookie'].split(';')[0];
 assert.equal((await finish(normal,'editor',PASSWORD)).statusCode,400,'a normal Connect flow cannot finish with a code');
 const {cookie}=await startCode();
 assert.equal((await run('GET','/api/wordpress/?state=x'+QUERY,null,{cookie})).headers.Location,EXPIRED,'a code flow cannot finish through the callback');
 website='another.com';
 try{
  const r=await finish(cookie,'editor',PASSWORD);
  assert.equal(r.statusCode,409);assert.match(r.data.error,/another\.com/);
 }finally{website='example.com';}
 assert.equal(records.get(RECORD),undefined);
 assert.ok(!fake.calls.some(c=>c.auth),'the code was never sent anywhere');
});

test('copy code: five tries per project, then a pause even for the right code',async t=>{
 records.clear();
 const fake=fakeWordPress(t);
 const {cookie}=await startCode();
 for(let i=0;i<5;i++)assert.equal((await finish(cookie,'editor','yyyy yyyy yyyy yyyy yyyy yyyy')).statusCode,400);
 const sent=fake.calls.filter(c=>c.auth).length;
 const r=await finish(cookie,'editor',PASSWORD);
 assert.equal(r.statusCode,429);assert.match(r.data.error,/15 minutes/);
 assert.equal(fake.calls.filter(c=>c.auth).length,sent,'no more sign-ins are tried');
 records.set(TRIES,{count:5,since:Date.now()-16*60*1000});
 assert.equal((await finish(cookie,'editor',PASSWORD)).statusCode,200,'the pause ends');
});

test('a host that drops the sign-in header on /wp-json/ connects through ?rest_route= instead',async t=>{
 records.clear();
 const fake=fakeWordPress(t,{stripsJsonAuth:true});
 const {cookie}=await startCode();
 assert.equal((await finish(cookie,'editor',PASSWORD)).statusCode,200);
 assert.equal((await post('draft',{draft:{title:'A',content:'B'},confirm:true})).statusCode,200);
 assert.ok(fake.calls.some(c=>c.method==='POST'&&c.url===PLAIN+'wp/v2/posts'&&c.root==='plain'),'later calls use the working root');
 t.mock.restoreAll();
 records.clear();
 const normal=await connect(t,{stripsJsonAuth:true});
 assert.equal(normal.back.statusCode,303);assert.ok(records.get(RECORD).ciphertext,'the approval callback uses the same fallback');
 t.mock.restoreAll();
 records.clear();
 fakeWordPress(t,{refuse:true});
 const blocked=await startCode();
 const r=await finish(blocked.cookie,'editor',PASSWORD);
 assert.equal(r.statusCode,409);assert.match(r.data.error,/Authorization header/);
});

test('copy code: the pasted code is never logged',async t=>{
 records.clear();
 const lines=[];
 fakeWordPress(t);
 const {cookie}=await startCode();
 t.mock.restoreAll();
 for(const level of ['error','log','warn','info','debug'])t.mock.method(console,level,(...a)=>lines.push(a.join(' ')));
 t.mock.method(global,'fetch',async()=>{throw Object.assign(new Error('boom '+PASSWORD),{code:'ECONNRESET'});});
 const r=await finish(cookie,'editor',PASSWORD);
 assert.equal(r.statusCode,503);
 assert.deepEqual(lines,['wordpress: ECONNRESET']);
 assert.doesNotMatch(JSON.stringify(r.data),/abcd/i);
});

test('SSRF guard: private, loopback, link-local and mapped addresses are refused at connection time',async t=>{
 for(const ip of ['127.0.0.1','10.1.2.3','172.16.0.1','192.168.1.1','169.254.169.254','100.64.0.1','0.0.0.0','224.0.0.1',
  '::1','::','fe80::1','fc00::1','fd12::1','::ffff:127.0.0.1','::ffff:169.254.169.254','64:ff9b::a9fe:a9fe','2002:a9fe:a9fe::1','3fff::1','ff02::1'])
  assert.equal(wpsite.isPublicAddress(ip),false,ip);
 for(const ip of ['93.184.216.34','8.8.8.8','2606:2800:220:1:248:1893:25c8:1946'])assert.equal(wpsite.isPublicAddress(ip),true,ip);
 for(const url of ['http://example.com','https://127.0.0.1/','https://[::1]/','https://example.com:444/','https://a:b@example.com/','https://localhost/','https://intranet/','https://x.internal/'])
  assert.equal(wpsite.checkUrl(url),null,url);
 assert.ok(wpsite.checkUrl('https://example.com/wp-json/'));
 // A public-looking name that also resolves to a private address is refused by the socket's own lookup.
 t.mock.method(dns,'lookup',(host,opts,cb)=>cb(null,[{address:'93.184.216.34',family:4},{address:'169.254.169.254',family:4}]));
 await assert.rejects(realTransport('https://rebind.example.org/wp-json/'),e=>e.code==='EBLOCKED');
 await assert.rejects(realTransport('https://127.0.0.1/wp-json/'),e=>e.code==='EBLOCKED');
 await new Promise(resolve=>wpsite.guardedLookup('x.example.org',{all:true},err=>{assert.equal(err.code,'EBLOCKED');resolve();}));
 t.mock.restoreAll();
 t.mock.method(dns,'lookup',(host,opts,cb)=>cb(null,[{address:'8.8.8.8',family:4}]));
 await new Promise(resolve=>wpsite.guardedLookup('ok.example.org',{},(err,address,family)=>{assert.equal(err,null);assert.equal(address,'8.8.8.8');assert.equal(family,4);resolve();}));
});

test('SSRF guard: redirects only within the same site, never with credentials',async t=>{
 t.mock.method(global,'fetch',async url=>{
  if(String(url)==='https://example.com/a')return new Response('',{status:302,headers:{location:'https://evil.test/a'}});
  if(String(url)==='https://example.com/b')return new Response('',{status:302,headers:{location:'https://www.example.com/b'}});
  if(String(url)==='https://www.example.com/b')return Response.json({ok:true});
  if(String(url)==='https://example.com/c')return new Response('',{status:302,headers:{location:'https://example.com:8080/c'}});
  throw Error('unexpected '+url);
 });
 await assert.rejects(wpsite.request('https://example.com/a'),e=>e.code==='redirect_offsite');
 assert.deepEqual(await wpsite.json('https://example.com/b'),{ok:true});
 await assert.rejects(wpsite.request('https://example.com/b',{headers:{Authorization:'Basic x'}}),e=>e.code==='redirect');
 await assert.rejects(wpsite.request('https://example.com/c'),e=>e.code==='EBLOCKED');
});

test('helpers: site addresses, REST routes, draft checks and SEO fallbacks',()=>{
 assert.equal(wpsite.siteBase('Example.com/blog/'),'https://example.com/blog');
 assert.equal(wpsite.siteBase('http://example.com'),'https://example.com');
 assert.equal(wpsite.siteBase('ftp://example.com'),'');
 assert.equal(wpsite.route('https://e.com/wp-json/','wp/v2/posts',{a:'1'}),'https://e.com/wp-json/wp/v2/posts?a=1');
 assert.equal(wpsite.route('https://e.com/?rest_route=','wp/v2/posts',{a:'1'}),'https://e.com/?rest_route=/wp/v2/posts&a=1');
 const auth=new URL(wpsite.authorizeUrl('https://e.com/wp-admin/authorize-application.php','https://c.test/api/wordpress/?state=s'));
 assert.equal(auth.searchParams.get('success_url'),'https://c.test/api/wordpress/?state=s');
 assert.equal(new URL(wpsite.authorizeUrl('https://e.com/wp-admin/authorize-application.php')).search,'?app_name=Citebase&app_id='+wpsite.APP_ID);
 assert.equal(wpsite.plainRoot('https://e.com/blog/wp-json/'),'https://e.com/blog/?rest_route=');
 assert.equal(wpsite.plainRoot('https://e.com/?rest_route='),'');
 assert.equal(wp.siteHost('https://WWW.Example.com/blog/'),'example.com');
 assert.ok(!wp.sameSite('example.com','https://example.com.evil.test'));
 assert.ok(wp.samePage('https://example.com/pricing','https://www.example.com/pricing/'));
 assert.equal(wp.slugFromUrl('https://example.com/blog/My-Post/'),'my-post');
 assert.ok(wp.sameTerm({id:1,name:'Tips &amp; Tricks'},'tips & tricks'));
 assert.match(wp.checkDraft({type:'page',title:'A',content:'B',tags:['x']}).error,/pages have no categories/);
 assert.match(wp.checkDraft({title:'A',content:'B',status:'publish'}).error,/fields/);
 const body=wp.draftRequest(wp.checkDraft({title:'A',content:'B'}).draft,{categories:[1]});
 assert.deepEqual(body,{status:'draft',title:'A',content:'B',categories:[1]});
 assert.equal(wp.restType('page'),'pages');assert.equal(wp.restType('post'),'posts');
 const action={after_title:'T',after_description:'D'};
 const none=wp.fixFields(action,{title:{raw:'Now'},meta:[]});
 assert.deepEqual(none.fields.map(f=>f.key),['headline']);assert.match(none.notes[1],/by hand/);
 assert.equal(wp.fixFields(action,{title:{raw:'Now'},meta:{_yoast_wpseo_metadesc:''}}).fields[1].meta,'_yoast_wpseo_metadesc');
 assert.deepEqual(wp.fixBody([{key:'summary',next:'D'},{key:'search_title',meta:'rank_math_title',next:'T'}]),{excerpt:'D',meta:{rank_math_title:'T'}});
});
