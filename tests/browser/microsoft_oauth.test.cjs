const {test}=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const actor=require('../../site/api/actor');
const session=require('../../site/api/session');
let store='store1';
const records=new Map();
actor.projectStorage=async()=>({id:store,access:'RESTRICTED'});
actor.apifyStorage=async(_,path,opt)=>{
 if(opt){records.set(path,opt.body);return null;}
 if(path.includes('/keys?')){const prefix=new URLSearchParams(path.split('?')[1]).get('prefix');
  return {items:[...records.keys()].map(k=>k.split('/records/')[1]).filter(k=>k&&k.startsWith(prefix)).map(key=>({key}))};}
 return records.get(path);
};
session.trustedPost=req=>req.headers.origin==='https://citebase.test';
session.actorCredential=()=> 'apify-fixture';
session.googleCallbackCredential=()=> 'apify-fixture';
const handler=require('../../site/api/microsoft');
const ENV={CITEBASE_MS_CLIENT_ID:'ms-client',CITEBASE_MS_CLIENT_SECRET:'ms-secret',CITEBASE_MS_TOKEN_KEY:crypto.randomBytes(32).toString('base64'),CITEBASE_MS_REDIRECT_URI:'https://citebase.test/api/microsoft/'};
const RECORD='key-value-stores/store1/records/oauth.microsoft.site-one.outlook';
async function run(method,url,body,headers={}){
 const res={headers:{},setHeader(k,v){this.headers[k]=v;},end(v){this.data=v?JSON.parse(v):null;}};
 await handler({method,url,body,headers:{origin:'https://citebase.test',...headers}},res);
 return res;
}
const post=(action,extra,headers)=>run('POST','/api/microsoft/',{project:'site-one',service:'outlook',action,...extra},headers);

test('switched off until every Microsoft setting is present',async()=>{
 for(const k of Object.keys(ENV))delete process.env[k];
 const status=await post('status');
 assert.equal(status.statusCode,200);assert.equal(status.data.configured,false);
 assert.equal((await post('connect')).statusCode,503);
 Object.assign(process.env,{...ENV,CITEBASE_MS_TOKEN_KEY:Buffer.alloc(16).toString('base64')});
 assert.equal((await post('status')).data.configured,false,'a short key keeps it off');
});

test('Microsoft sign-in, rotation, one send and reply lookup stay bound to the restricted project',async t=>{
 Object.assign(process.env,ENV);
 let refreshes=0,scope='Mail.Send Mail.ReadWrite User.Read profile openid email';
 const calls=[],work=[];
 t.mock.method(global,'fetch',async(url,opts)=>{
  url=String(url);calls.push(url);
  if(url==='https://login.microsoftonline.com/common/oauth2/v2.0/token'){
   const form=new URLSearchParams(opts.body.toString());
   assert.equal(form.get('client_secret'),'ms-secret');assert.equal(form.get('scope'),'offline_access Mail.Send Mail.ReadWrite User.Read');
   if(form.get('grant_type')==='authorization_code'){assert.match(form.get('code_verifier'),/^[A-Za-z0-9_-]{43}$/);
    return Response.json({refresh_token:'fixture-refresh-0',access_token:'fixture-ms',scope});}
   assert.equal(form.get('refresh_token'),'fixture-refresh-'+refreshes);
   refreshes++;return Response.json({refresh_token:'fixture-refresh-'+refreshes,access_token:'fixture-ms',scope});
  }
  if(url.startsWith('https://graph.microsoft.com/v1.0/me?'))return Response.json({mail:'owner@contoso.test'});
  if(url==='https://graph.microsoft.com/v1.0/me/messages')return Response.json({id:'AAMkid=',conversationId:'AAQkconv=',internetMessageId:'<sent@contoso.test>'});
  if(url.endsWith('/send'))return new Response(null,{status:202});
  if(url.startsWith('https://graph.microsoft.com/v1.0/me/messages?'))return Response.json({value:[
   {from:{emailAddress:{address:'editor@example.test'}},subject:'RE: Citation',receivedDateTime:'2099-12-16T08:00:00Z',bodyPreview:'Sounds good',internetMessageId:'<reply@example.test>'}]});
  if(url.includes('apify.actor/run')){
   assert.equal(opts.headers['X-Citebase-Authorization'],'Bearer apify-fixture');
   assert.doesNotMatch(opts.body,/fixture-refresh|fixture-ms/);
   const {operation,data}=JSON.parse(opts.body).arguments;work.push(operation);
   const d={to:'editor@example.test',subject:'Citation',body:'Body',version:'a'.repeat(32)};
   const result=operation==='outreach_claim'?{...d,claimId:'c'.repeat(32)}:operation==='outlook_replies_save'?{replies:data.replies,added:data.replies.length}:d;
   return Response.json({ok:true,result:{result}});
  }
  throw Error('Unexpected '+url);
 });
 assert.equal((await post('connect',{},{origin:'https://foreign.test'})).statusCode,403);
 const flow=await post('connect',{return_to:'connections'});
 const url=new URL(flow.data.url);
 assert.equal(url.origin+url.pathname,'https://login.microsoftonline.com/common/oauth2/v2.0/authorize');
 assert.equal(url.searchParams.get('scope'),'offline_access Mail.Send Mail.ReadWrite User.Read');
 assert.equal(url.searchParams.get('code_challenge_method'),'S256');
 assert.equal(url.searchParams.get('redirect_uri'),'https://citebase.test/api/microsoft/');
 const state=url.searchParams.get('state'),cookie=flow.headers['Set-Cookie'].split(';')[0];
 assert.match(cookie,/^__Host-cbflow_microsoft_[\w-]{16}=/);
 const callback=q=>run('GET','/api/microsoft/?'+q,null,{cookie});
 // A refused return is a page visit: back to Connections with one word, nothing saved, nobody signed in.
 const before=JSON.stringify([...records]);
 const refused=(res,location)=>{
  assert.deepEqual([res.statusCode,res.headers.Location,res.data],[303,location,null]);
  assert.equal(JSON.stringify([...records]),before,'nothing is saved');
  for(const line of [].concat(res.headers['Set-Cookie']||[])){
   assert.equal(line.split('=')[0],cookie.split('=')[0],'only its own sign-in cookie may go');assert.match(line,/=; .*Max-Age=0$/);
  }
 };
 refused(await callback('code=x&state=wrong'),'/app/#/connections?card=outlook&problem=expired');
 refused(await callback('error=access_denied&state='+state),'/app/#/p/site-one/connections?card=outlook&problem=cancelled');
 store='wrong-store';refused(await callback('code=x&state='+state),'/app/#/p/site-one/connections?card=outlook&problem=account');store='store1';
 assert.deepEqual(calls,[],'no code exchange before state and binding pass');
 scope='Mail.ReadWrite User.Read';refused(await callback('code=x&state='+state),'/app/#/p/site-one/connections?card=outlook&problem=access');
 assert.equal(records.has(RECORD),false,'a grant without sending is refused');
 scope='https://graph.microsoft.com/Mail.Send https://graph.microsoft.com/Mail.ReadWrite User.Read';
 const done=await callback('code=x&state='+state);
 assert.equal(done.statusCode,303);assert.equal(done.headers.Location,'https://citebase.test/app/#/p/site-one/connections');
 assert.doesNotMatch(JSON.stringify([...records]),/fixture-refresh|owner@contoso/);
 assert.deepEqual(await post('status').then(r=>({...r.data,last_ok:!!r.data.last_ok})),{configured:true,connected:true,access:'ok',last_ok:true,account:'owner@contoso.test'});

 const first=records.get(RECORD).ciphertext;
 const draft={prospectId:'p'.repeat(64),version:'a'.repeat(32),to:'editor@example.test',subject:'Citation',body:'Body',confirm:true};
 const sent=await post('send',{draft});
 assert.equal(sent.statusCode,200);assert.equal(sent.data.status,'provider_accepted');
 assert.notEqual(records.get(RECORD).ciphertext,first,'the rotated refresh token is saved');
 const receipt=records.get('key-value-stores/store1/records/p.site-one.outlook-receipt.'+'c'.repeat(32));
 assert.equal(receipt.conversationId,'AAQkconv=');assert.equal(receipt.provider,'outlook');
 assert.deepEqual(work,['outreach_prepare','outreach_claim','outreach_finish']);
 assert.equal(calls.filter(u=>u.endsWith('/send')).length,1);

 const replies=await post('replies');
 assert.equal(replies.statusCode,200);
 assert.equal(replies.data.checked,1);assert.equal(replies.data.found,1);
 assert.deepEqual(replies.data.replies[0],{prospectId:'p'.repeat(64),from:'editor@example.test',subject:'RE: Citation',
  receivedDate:'2099-12-16T08:00:00.000Z',snippet:'Sounds good',messageId:'<reply@example.test>',threadId:'AAQkconv=',classification:'other'});
 const lookup=decodeURIComponent(calls.find(u=>u.startsWith('https://graph.microsoft.com/v1.0/me/messages?')));
 assert.match(lookup,/\$filter=conversationId eq 'AAQkconv='/);

 assert.equal((await post('unknown')).statusCode,400);
 assert.equal((await post('disconnect')).data.disconnected,true);
 assert.equal((await post('status')).data.connected,false);
 assert.equal((await post('send',{draft})).statusCode,409);
});

test('an expired Microsoft sign-in asks to reconnect',async t=>{
 Object.assign(process.env,ENV);
 const key=Buffer.from(ENV.CITEBASE_MS_TOKEN_KEY,'base64'),iv=crypto.randomBytes(12);
 const c=crypto.createCipheriv('aes-256-gcm',key,iv);c.setAAD(Buffer.from('store1|site-one|microsoft.outlook'));
 const enc=Buffer.concat([c.update(JSON.stringify({refresh:'old',address:null})),c.final()]);
 records.set(RECORD,{ciphertext:Buffer.concat([iv,c.getAuthTag(),enc]).toString('base64url')});
 t.mock.method(global,'fetch',async()=>new Response('{"error":"invalid_grant"}',{status:400}));
 let r=await post('replies');
 assert.equal(r.statusCode,409);assert.deepEqual(r.data,{error:'Your Microsoft sign-in ended. Open Connections and choose Sign in again.',expired:true});
 // A Microsoft that is only slow or down is not a sign-in that ended: nobody is sent to sign in again for that.
 for(const answer of [async()=>new Response('{}',{status:503}),async()=>new Response('{}',{status:429}),async()=>{throw new TypeError('fetch failed');}]){
  t.mock.method(global,'fetch',answer);
  r=await post('replies');
  assert.equal(r.statusCode,503);assert.equal(r.data.error,'Microsoft is not answering. Try again in a minute.');
 }
});
