'use strict';
// WordPress.com publishing: sign-in bound to the project website, drafts only, publish after a second yes,
// approved fixes only. No real network: fetch is mocked. Run: node --test tests/api/wordpress.test.cjs
const {test}=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const actor=require('../../site/api/actor');
const session=require('../../site/api/session');
const wp=require('../../site/api/_lib/wordpress-publish');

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
const handler=require('../../site/api/wordpress');

const ENV={CITEBASE_WPCOM_CLIENT_ID:'123',CITEBASE_WPCOM_CLIENT_SECRET:'secret',
 CITEBASE_WPCOM_TOKEN_KEY:crypto.randomBytes(32).toString('base64'),CITEBASE_WPCOM_REDIRECT_URI:'https://citebase.test/api/wordpress/'};
async function run(method,url,body,headers={}){
 const res={headers:{},setHeader(k,v){this.headers[k]=v;},end(v){this.data=v?JSON.parse(v):null;}};
 await handler({method,url,body,headers:{origin:'https://citebase.test',...headers}},res);
 return res;
}
const post=(action,extra,headers)=>run('POST','/api/wordpress/',{project:'site-one',action,...extra},headers);
const NOTICE='key-value-stores/store1/records/p.site-one.wordpress.notice';
const TOKEN_RECORD='key-value-stores/store1/records/oauth.wordpress.site-one.site';

// A tiny WordPress.com + Citebase Actor stand-in. `site` is what the token belongs to.
function fakeWordPress(t,opts={}){
 const calls=[];
 const state={site:opts.site||'https://www.example.com',posts:new Map(),nextId:41,actionStatus:'approved',saved:[],meta:opts.meta||{}};
 t.mock.method(global,'fetch',async(url,o={})=>{
  url=String(url);const body=o.body&&typeof o.body==='string'?JSON.parse(o.body):o.body;
  calls.push({url,method:o.method||'GET',body,auth:o.headers?.Authorization});
  assert.equal(o.redirect,'error');
  if(url===wp.TOKEN){
   assert.equal(body.get('client_secret'),'secret');assert.equal(body.get('grant_type'),'authorization_code');
   return Response.json({access_token:'wp-fixture-token',blog_id:'777',blog_url:state.site,token_type:'bearer'});
  }
  if(opts.refuse&&url.startsWith(wp.API))return new Response('{}',{status:403});
  if(url.startsWith(wp.API+'/rest/v1.1/sites/777?'))return Response.json({ID:777,URL:state.site,name:'Example',jetpack:false,capabilities:{edit_posts:opts.canEdit!==false}});
  if(url===wp.API+'/rest/v1.1/sites/777/posts/new'){
   const id=state.nextId++;state.posts.set(id,{...body,ID:id,modified:'2026-12-15T10:00:00+00:00'});
   return Response.json({ID:id,status:body.status,URL:'https://www.example.com/?p='+id,modified:'2026-12-15T10:00:00+00:00'});
  }
  let m=/\/rest\/v1\.1\/sites\/777\/posts\/(\d+)(\?|$)/.exec(url);
  if(m){
   const p=state.posts.get(Number(m[1]));
   if(o.method==='POST'){p.status=body.status;return Response.json({ID:p.ID,status:p.status,URL:'https://www.example.com/'+(p.slug||'post')+'/'});}
   return Response.json({ID:p.ID,status:p.status,modified:p.modified,title:p.title,URL:'https://www.example.com/?p='+p.ID,type:p.type});
  }
  m=/\/wp\/v2\/sites\/777\/(posts|pages)\?/.exec(url);
  if(m){
   assert.match(url,/context=edit/);
   return Response.json(m[1]==='pages'&&url.includes('slug=pricing')?[{id:9,link:'https://www.example.com/pricing/',title:{raw:'Old'},meta:state.meta}]:[]);
  }
  if(url===wp.API+'/wp/v2/sites/777/pages/9'){state.saved.push(body);return Response.json({id:9,link:'https://www.example.com/pricing/'});}
  if(url.includes('apify.actor/run')){
   assert.equal(o.headers['X-Citebase-Authorization'],'Bearer apify-fixture');
   assert.doesNotMatch(o.body,/wp-fixture-token/);
   const {operation,data}=JSON.parse(o.body).arguments;
   if(operation==='actions_list')return Response.json({ok:true,result:{result:{actions:[{id:'act-'+'a'.repeat(32),status:state.actionStatus,approval_revision:3,revision:3,
    title:'Fix pricing title',page_url:'https://example.com/pricing',after_title:'Pricing for dentists',after_description:'Simple payroll pricing.'}]}}});
   if(operation==='action_save'){state.actionSaved=data;return Response.json({ok:true,result:{result:{action:{}}}});}
  }
  throw Error('Unexpected call '+url);
 });
 return {calls,state};
}
async function connect(t,opts){
 const fake=fakeWordPress(t,opts);
 const flow=await post('connect');
 const state=new URL(flow.data.url).searchParams.get('state');
 const cookie=flow.headers['Set-Cookie'].split(';')[0];
 const back=await run('GET','/api/wordpress/?code=abc&state='+state,null,{cookie});
 return {fake,back,flow};
}

test('switched off without all four settings: the card says not available, nothing else runs',async t=>{
 for(const k of Object.keys(ENV))delete process.env[k];
 t.mock.method(global,'fetch',async()=>{throw Error('no network');});
 const s=await post('status');
 assert.equal(s.statusCode,200);assert.equal(s.data.configured,false);
 assert.equal((await post('draft',{draft:{title:'x',content:'y'},confirm:true})).statusCode,503);
 Object.assign(process.env,ENV,{CITEBASE_WPCOM_TOKEN_KEY:'short'});
 assert.equal((await post('status')).data.configured,false);
});

test('connect asks for one site only, matching the project website, never global access',async()=>{
 Object.assign(process.env,ENV);
 assert.equal((await post('connect',{},{origin:'https://foreign.test'})).statusCode,403);
 const r=await post('connect');
 const url=new URL(r.data.url);
 assert.equal(url.origin+url.pathname,wp.AUTHORIZE);
 assert.equal(url.searchParams.get('scope'),'posts');
 assert.equal(url.searchParams.get('blog'),'example.com');
 assert.equal(url.searchParams.get('redirect_uri'),ENV.CITEBASE_WPCOM_REDIRECT_URI);
 assert.doesNotMatch(r.data.url,/global/);
 assert.match(r.headers['Set-Cookie'],/^__Host-cbwpcom=.*HttpOnly; Secure; SameSite=Lax/);
});

test('a site that is not the project website is refused and nothing is saved',async t=>{
 records.clear();
 const {back}=await connect(t,{site:'https://other-blog.wordpress.com'});
 assert.equal(back.statusCode,303);
 assert.equal(back.headers.Location,'https://citebase.test/app/#/p/site-one/connections');
 assert.equal(records.get(TOKEN_RECORD),undefined);
 assert.match(records.get(NOTICE).message,/other-blog\.wordpress\.com.*example\.com/);
 const s=(await post('status')).data;
 assert.equal(s.connected,false);assert.match(s.notice,/pick example\.com/);
});

test('an account that cannot edit posts is not connected',async t=>{
 records.clear();
 await connect(t,{canEdit:false});
 assert.equal(records.get(TOKEN_RECORD),undefined);
 assert.match(records.get(NOTICE).message,/Editor or Administrator/);
});

test('a forged or expired callback never reaches WordPress',async t=>{
 const fake=fakeWordPress(t);
 const flow=await post('connect');
 const cookie=flow.headers['Set-Cookie'].split(';')[0];
 assert.equal((await run('GET','/api/wordpress/?code=abc&state=forged',null,{cookie})).statusCode,400);
 assert.equal((await run('GET','/api/wordpress/?code=abc&state=x',null,{})).statusCode,400);
 assert.equal(fake.calls.length,0);
});

test('connects, stores the token encrypted, sends a draft once and publishes only after review',async t=>{
 records.clear();
 const {fake,back}=await connect(t);
 assert.equal(back.statusCode,303);
 assert.ok(records.get(TOKEN_RECORD).ciphertext);
 assert.doesNotMatch(JSON.stringify([...records]),/wp-fixture-token/);
 let s=(await post('status')).data;
 assert.equal(s.connected,true);assert.equal(s.site.matches,true);assert.equal(s.notice,null);

 const draft={type:'post',title:'Payroll for dentists',slug:'payroll-dentists',content:'<p>Hi</p><script>alert(1)</script>',excerpt:'Short',categories:['Guides'],tags:['payroll','dentists']};
 assert.equal((await post('draft',{draft})).statusCode,400,'needs an explicit confirm');
 const sent=await post('draft',{draft,confirm:true});
 assert.equal(sent.statusCode,200);
 const created=fake.calls.find(c=>c.url.endsWith('/posts/new'));
 assert.equal(created.body.status,'draft');
 assert.equal(created.auth,'Bearer wp-fixture-token');
 assert.equal(created.body.categories,'Guides');assert.equal(created.body.tags,'payroll,dentists');
 assert.doesNotMatch(created.body.content,/script/);
 assert.equal(sent.data.edit_url,'https://www.example.com/wp-admin/post.php?post=41&action=edit');
 const again=await post('draft',{draft,confirm:true});
 assert.equal(again.data.duplicate,true);
 assert.equal(fake.calls.filter(c=>c.url.endsWith('/posts/new')).length,1,'a repeat click never makes a second draft');

 assert.equal((await post('publish',{post_id:99,modified:'x',confirm:true})).statusCode,409,'only drafts Citebase sent');
 const review=(await post('draft_status',{post_id:41})).data;
 assert.equal(review.status,'draft');
 assert.equal((await post('publish',{post_id:41,modified:review.modified})).statusCode,400,'needs confirm');
 assert.equal((await post('publish',{post_id:41,modified:'2020-01-01T00:00:00+00:00',confirm:true})).statusCode,409,'changed since review');
 assert.equal(fake.state.posts.get(41).status,'draft');
 const done=await post('publish',{post_id:41,modified:review.modified,confirm:true});
 assert.equal(done.statusCode,200);assert.equal(done.data.status,'publish');
 assert.equal((await post('publish',{post_id:41,modified:review.modified,confirm:true})).statusCode,409,'already live');
 s=(await post('status')).data;
 assert.deepEqual(s.recent.map(e=>e.kind),['publish','draft']);
 assert.ok(s.recent.every(e=>/^\d{4}-\d\d-\d\dT/.test(e.at)));
});

test('an approved fix updates the page and its exposed SEO field, then marks the fix done',async t=>{
 const fake=fakeWordPress(t,{meta:{rank_math_description:'',rank_math_title:''}});
 const id='act-'+'a'.repeat(32);
 const confirm={action_id:id,approval_revision:3,after_title:'Pricing for dentists',after_description:'Simple payroll pricing.',confirm:true};
 assert.equal((await post('fix',{...confirm,after_title:'Something else'})).statusCode,409,'must match what was reviewed');
 assert.equal((await post('fix',{...confirm,confirm:false})).statusCode,409);
 fake.state.actionStatus='open';
 const notApproved=await post('fix',confirm);
 assert.equal(notApproved.statusCode,409);assert.match(notApproved.data.error,/Approve/);
 assert.equal(fake.state.saved.length,0);
 fake.state.actionStatus='approved';
 const r=await post('fix',confirm);
 assert.equal(r.statusCode,200);
 assert.deepEqual(fake.state.saved,[{title:'Pricing for dentists',meta:{rank_math_title:'Pricing for dentists',rank_math_description:'Simple payroll pricing.'}}]);
 assert.equal(r.data.action_recorded,true);
 assert.equal(fake.state.actionSaved.status,'done');assert.equal(fake.state.actionSaved.expected_revision,3);
 assert.equal((await post('status')).data.recent[0].kind,'fix');
});

test('WordPress refusing the token asks to reconnect',async t=>{
 fakeWordPress(t,{refuse:true});
 const r=await post('draft',{draft:{title:'A',content:'B'},confirm:true});
 assert.equal(r.statusCode,409);assert.match(r.data.error,/Reconnect WordPress/);
});

test('a changed project website blocks writes until reconnected',async t=>{
 fakeWordPress(t);
 website='another.com';
 try{
  const s=(await post('status')).data;
  assert.equal(s.site.matches,false);
  const r=await post('draft',{draft:{title:'A',content:'B'},confirm:true});
  assert.equal(r.statusCode,409);assert.match(r.data.error,/another\.com/);
 }finally{website='example.com';}
 assert.equal((await post('disconnect')).data.disconnected,true);
 assert.equal((await post('status')).data.connected,false);
});

test('helpers: site matching, draft checks and SEO fallbacks',()=>{
 assert.equal(wp.siteHost('https://WWW.Example.com/blog/'),'example.com');
 assert.equal(wp.siteHost('javascript:alert(1)'),'');
 assert.ok(wp.sameSite('example.com','https://www.example.com'));
 assert.ok(!wp.sameSite('example.com','https://example.com.evil.test'));
 assert.ok(wp.samePage('https://example.com/pricing','https://www.example.com/pricing/'));
 assert.ok(!wp.samePage('https://example.com/pricing','https://example.com/other/pricing'));
 assert.equal(wp.slugFromUrl('https://example.com/blog/My-Post/'),'my-post');
 assert.equal(wp.slugFromUrl('https://example.com/'),'');
 assert.match(wp.checkDraft({type:'page',title:'A',content:'B',tags:['x']}).error,/pages have no categories/);
 assert.match(wp.checkDraft({title:'A',content:'B',slug:'Not OK!'}).error,/lowercase/);
 assert.match(wp.checkDraft({title:'A',content:'B',status:'publish'}).error,/fields/);
 assert.equal(wp.draftRequest(wp.checkDraft({title:'A',content:'B'}).draft).status,'draft');
 assert.equal(wp.cleanHtml('<a href="javascript:x()" onclick="y()">z</a><iframe src="e"></iframe>'),'<a href="#">z</a>');
 const action={after_title:'T',after_description:'D'};
 const plain=wp.fixRequest(action,{excerpt:{raw:''},meta:{}});
 assert.deepEqual(plain.body,{title:'T',excerpt:'D'});assert.match(plain.notes[0],/excerpt/);
 const none=wp.fixRequest(action,{meta:[]});
 assert.deepEqual(none.body,{title:'T'});assert.match(none.notes[0],/by hand/);
 const jetpack=wp.fixRequest(action,{meta:{advanced_seo_description:'',jetpack_seo_html_title:''}});
 assert.deepEqual(jetpack.body.meta,{jetpack_seo_html_title:'T',advanced_seo_description:'D'});
});
