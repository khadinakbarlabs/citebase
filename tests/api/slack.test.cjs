'use strict';
// Slack alerts: /api/slack (install, callback, status, test, flush, disconnect) and _lib/slack-alerts.js.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const actor=require('../../site/api/actor');
const session=require('../../site/api/session');
const lib=require('../../site/api/_lib/slack-alerts');

let store='store1';
const records=new Map();
actor.projectStorage=async()=>({id:store,access:'RESTRICTED'});
actor.apifyStorage=async(_,path,opt)=>{
 if(path.includes('/keys?')){
  const prefix=new URL('https://x/'+path).searchParams.get('prefix');
  const base='key-value-stores/'+store+'/records/';
  return {items:[...records.keys()].filter(k=>k.startsWith(base+prefix)).map(k=>({key:k.slice(base.length)}))};
 }
 if(opt?.method==='DELETE'){records.delete(path);return null;}
 if(opt){records.set(path,opt.body);return null;}
 return records.get(path)??null;
};
session.trustedPost=req=>req.headers.origin==='https://citebase.test';
session.actorCredential=()=> 'apify-fixture';
session.googleCallbackCredential=()=> 'apify-fixture';
const handler=require('../../site/api/slack');

const HOOK='https://hooks.slack.com/services/T000/B000/fixtureSECRETfixture';
const R=k=>'key-value-stores/store1/records/'+k;
async function run(method,url,body,headers={}){
 const res={headers:{},setHeader(k,v){this.headers[k]=v;},end(v){this.data=v?JSON.parse(v):null;}};
 await handler({method,url,body,headers:{origin:'https://citebase.test',...headers}},res);
 return res;
}
const post=(action,extra={})=>run('POST','/api/slack/',{project:'site-one',action,...extra});
function env(on=true){
 for(const k of ['CITEBASE_SLACK_CLIENT_ID','CITEBASE_SLACK_CLIENT_SECRET','CITEBASE_SLACK_REDIRECT_URI','CITEBASE_SLACK_TOKEN_KEY'])delete process.env[k];
 if(on)Object.assign(process.env,{CITEBASE_SLACK_CLIENT_ID:'cid',CITEBASE_SLACK_CLIENT_SECRET:'csecret',
  CITEBASE_SLACK_REDIRECT_URI:'https://citebase.test/api/slack/',CITEBASE_SLACK_TOKEN_KEY:crypto.randomBytes(32).toString('base64')});
}
function slackFake(t,{hookStatus=200}={}){
 const posts=[];
 t.mock.method(global,'fetch',async(url,opts)=>{
  url=String(url);
  if(url==='https://slack.com/api/oauth.v2.access'){
   const p=new URLSearchParams(opts.body);
   assert.equal(p.get('client_secret'),'csecret');assert.equal(p.get('code'),'good-code');
   return Response.json({ok:true,scope:'incoming-webhook',access_token:'xoxb-not-kept',team:{name:'Acme'},
    incoming_webhook:{channel:'#seo',url:HOOK,configuration_url:'https://acme.slack.com/services/B000'}});
  }
  if(url===HOOK){posts.push(JSON.parse(opts.body));return new Response('ok',{status:hookStatus});}
  throw Error('unexpected '+url);
 });
 return posts;
}
// A refused return is a page visit: back to Connections with one word, nothing saved, nobody signed in.
function refused(res,location,cookie=''){
 assert.deepEqual([res.statusCode,res.headers.Location,res.data],[303,location,null]);
 assert.equal(records.size,0,'nothing is saved');
 for(const line of [].concat(res.headers['Set-Cookie']||[])){
  assert.equal(line.split('=')[0],cookie.split('=')[0],'only its own sign-in cookie may go');assert.match(line,/=; .*Max-Age=0$/);
 }
}
async function install(){
 const flow=await post('connect');
 const u=new URL(flow.data.url);
 assert.equal(u.origin+u.pathname,'https://slack.com/oauth/v2/authorize');
 assert.equal(u.searchParams.get('scope'),'incoming-webhook');
 const cookie=flow.headers['Set-Cookie'].split(';')[0];
 return {state:u.searchParams.get('state'),cookie};
}
const queue=(key,value)=>records.set(R('p.site-one.slack-outbox.'+key),{created_at:new Date().toISOString(),...value});

test('switched off when any env var is missing: status says not configured, connect refuses',async()=>{
 env(false);
 const s=await post('status');
 assert.equal(s.statusCode,200);assert.equal(s.data.configured,false);
 assert.equal((await post('connect')).statusCode,503);
 assert.equal((await post('flush')).data.configured,false);
});

test('install stores only a sealed webhook, then test, flush with dedupe, and disconnect',async t=>{
 env();records.clear();store='store1';
 const posts=slackFake(t);
 assert.equal((await run('POST','/api/slack/',{project:'site-one',action:'connect'},{origin:'https://evil.test'})).statusCode,403);
 const {state,cookie}=await install();
 const expired='/app/#/connections?card=slack&problem=expired';
 refused(await run('GET','/api/slack/?code=good-code&state=wrong',null,{cookie}),expired,cookie);
 refused(await run('GET','/api/slack/?code=good-code&state='+state,null,{}),expired);
 const done=await run('GET','/api/slack/?code=good-code&state='+state,null,{cookie});
 assert.equal(done.statusCode,303);
 assert.equal(done.headers.Location,'https://citebase.test/app/#/p/site-one/connections');
 const saved=JSON.stringify([...records]);
 assert.doesNotMatch(saved,/fixtureSECRET|xoxb-not-kept/,'webhook and token never stored in the clear');
 const status=await post('status');
 assert.ok(status.data.last_ok);
 assert.deepEqual({...status.data,last_sent:null,last_ok:null},{configured:true,connected:true,access:'ok',last_ok:null,channel:'#seo',team:'Acme',needs_reconnect:false,last_sent:null});
 assert.doesNotMatch(JSON.stringify(status.data),/hooks\.slack\.com/,'browser never sees the webhook');

 assert.equal((await post('test')).data.sent,true);
 assert.match(posts[0].text,/connected/);
 assert.equal((await post('test')).statusCode,429,'one test per minute');

 queue('20270101T000000-a',{v:1,kind:'weekly',id:'w1',project:'site-one',status:'completed',health_score:81,high:1,medium:0,good:1,
  ai:{mentioned:{before:.2,now:.3}}});
 queue('20270101T000001-b',{v:1,kind:'alert',id:'a1',severity:'high',title:'2 Google positions dropped',items:['<b>x</b> fell']});
 queue('20270101T000002-c',{v:1,kind:'reply',id:'r1',prospect:'blog.example',from:'Ann <ann@example.test>',classification:'interested',body:'SECRET BODY'});
 queue('20270101T000003-d',{v:1,kind:'alert',id:'a1',severity:'high',title:'duplicate'});
 const flushed=await post('flush');
 assert.equal(flushed.data.sent,3);
 assert.equal(posts.length,4);
 const [weekly,drop,reply]=posts.slice(1).map(p=>JSON.stringify(p));
 assert.match(weekly,/Weekly check for site-one/);assert.match(weekly,/Site health: 81\/100/);assert.match(weekly,/30%/);
 assert.match(drop,/red_circle/);assert.match(drop,/&lt;b&gt;x&lt;\/b&gt;/,'text is escaped');
 assert.match(reply,/interested/);assert.doesNotMatch(reply,/SECRET BODY/);
 assert.match(reply,/#\/p\/site-one\/outreach/);
 assert.equal([...records.keys()].some(k=>k.includes('slack-outbox')),false,'outbox emptied');
 queue('20270102T000000-e',{v:1,kind:'alert',id:'a1',severity:'high',title:'again'});
 assert.equal((await post('flush')).data.sent,0,'already sent id is not sent again');
 assert.equal(posts.length,4);

 queue('20270103T000000-f',{v:1,kind:'alert',id:'z1',severity:'good',title:'x'});
 const off=await post('disconnect');
 assert.equal(off.data.disconnected,true);
 assert.equal(off.data.manage_url,'https://acme.slack.com/services/B000');
 assert.equal((await post('status')).data.connected,false);
 assert.equal([...records.keys()].some(k=>k.includes('slack-outbox')),false);
 assert.equal((await post('flush')).data.sent,0);
});

test('a removed webhook asks for reconnect and stops sending',async t=>{
 env();records.clear();
 slackFake(t,{hookStatus:404});
 const {state,cookie}=await install();
 await run('GET','/api/slack/?code=good-code&state='+state,null,{cookie});
 assert.equal((await post('test')).statusCode,409);
 assert.equal((await post('status')).data.needs_reconnect,true);
 queue('20270101T000000-a',{v:1,kind:'alert',id:'a9',severity:'high',title:'x'});
 assert.equal((await post('flush')).data.needs_reconnect,true);
});

test('callback for another store is refused, and a cancelled install goes back and says so',async t=>{
 env();records.clear();
 slackFake(t);
 let {state,cookie}=await install();
 store='other';
 refused(await run('GET','/api/slack/?code=good-code&state='+state,null,{cookie}),'/app/#/p/site-one/connections?card=slack&problem=account',cookie);
 assert.equal(global.fetch.mock.callCount(),0,'the code is never exchanged');
 store='store1';
 ({state,cookie}=await install());
 refused(await run('GET','/api/slack/?error=access_denied&state='+state,null,{cookie}),'/app/#/p/site-one/connections?card=slack&problem=cancelled',cookie);
 assert.equal((await post('status')).data.connected,false);
});

test('plan: order, per-visit limit, daily budget, old and bad records',()=>{
 const now=Date.parse('2027-01-10T12:00:00Z'),at=new Date(now-1000).toISOString();
 const q=(id,kind,extra={})=>({key:'k'+id,value:{id,kind,created_at:at,...extra}});
 const queued=[q('g','alert',{severity:'good'}),q('r','reply'),q('h','alert',{severity:'high'}),q('w','weekly'),
  q('m','alert',{severity:'medium'}),q('h2','alert',{severity:'high'}),
  {key:'old',value:{id:'o',kind:'alert',created_at:new Date(now-lib.MAX_AGE_MS-1).toISOString()}},{key:'bad',value:'x'}];
 const p=lib.plan(queued,{},now);
 assert.deepEqual(p.send.map(s=>s.message?.id||s.kind),['w','h','h2','m','more']);
 assert.equal(p.send.at(-1).count,2);
 assert.equal(p.remove.length,queued.length);
 assert.equal(p.state.count,5);
 const full=lib.plan([q('x','alert',{severity:'high'})],{day:'2027-01-10',count:lib.PER_DAY},now);
 assert.equal(full.send.length,0,'daily budget reached');
 assert.equal(lib.plan([q('y','alert')],{day:'2027-01-09',count:lib.PER_DAY},now).send.length,1,'new day resets');
 assert.equal(lib.canTest({test_at:now-1000},now),false);
 assert.equal(lib.canTest({test_at:now-lib.TEST_GAP_MS},now),true);
});

test('webhook check and sealing',()=>{
 assert.equal(lib.validWebhook(HOOK),true);
 assert.equal(lib.validWebhook('https://evil.test/services/T/B/x'),false);
 assert.equal(lib.validWebhook('http://hooks.slack.com/services/T000/B000/abc'),false);
 const key=crypto.randomBytes(32),sealed=lib.crypt(key,'a|b',{url:HOOK});
 assert.deepEqual(lib.crypt(key,'a|b',sealed,true),{url:HOOK});
 assert.throws(()=>lib.crypt(key,'a|c',sealed,true));
});
