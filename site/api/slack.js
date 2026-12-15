'use strict';
// "Add to Slack" alerts. Slack OAuth v2 with only the incoming-webhook scope: the user picks one channel
// at install and Slack returns a webhook address. That address is a secret: it is sealed (AES-256-GCM,
// bound to this project's restricted store) as oauth.slack.<project>.alerts and never sent to the browser.
// The bot token Slack also returns is not kept.
//
// The connector cannot decrypt the webhook, so after a weekly check it queues plain messages in
// p.<project>.slack-outbox.*; the dashboard calls action "flush" when the project is opened and this
// function sends them, deduped and rate limited (see _lib/slack-alerts.js).
const crypto=require('node:crypto');
const {trustedPost,actorCredential,googleCallbackCredential}=require('./session');
const {projectStorage,apifyStorage}=require('./actor');
const slack=require('./_lib/slack-alerts');

const cookie='__Host-cbslack';
const AUTHORIZE='https://slack.com/oauth/v2/authorize';
const ACCESS='https://slack.com/api/oauth.v2.access';
const SCOPE='incoming-webhook';
const PROJECT=/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;
const nonce=()=>crypto.randomBytes(32).toString('base64url');

async function slackAccess(params){
 const res=await fetch(ACCESS,{method:'POST',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(15000),
  headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams(params)});
 const text=await res.text();
 if(text.length>65536)throw Error('Reply too large');
 return JSON.parse(text);
}
// Posts one message. Returns 'sent', 'retry' (Slack busy) or 'gone' (webhook removed or channel archived).
async function post(url,message){
 if(!slack.validWebhook(url))return 'gone';
 const res=await fetch(url,{method:'POST',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(10000),
  headers:{'Content-Type':'application/json'},body:JSON.stringify(message)});
 await res.body?.cancel();
 if(res.ok)return 'sent';
 if([403,404,410].includes(res.status))return 'gone';
 return 'retry';
}

module.exports=async function(req,res){
 res.setHeader('Cache-Control','private, no-store');
 res.setHeader('Referrer-Policy','no-referrer');
 const json=(status,data)=>{res.statusCode=status;res.setHeader('Content-Type','application/json');res.end(JSON.stringify(data));};
 try{
  const callback=req.method==='GET';
  if(!callback&&(req.method!=='POST'||!trustedPost(req)))return json(403,{error:'Open your Citebase dashboard.'});
  const access=callback?googleCallbackCredential(req):actorCredential(req);
  if(!access)return json(401,{error:'Sign in again.'});
  if(!callback&&Number(req.headers['content-length'])>16384)return json(413,{error:'Request too large.'});
  const body=callback?{}:typeof req.body==='string'?JSON.parse(req.body):req.body||{};
  const client_id=process.env.CITEBASE_SLACK_CLIENT_ID,client_secret=process.env.CITEBASE_SLACK_CLIENT_SECRET;
  const redirect_uri=process.env.CITEBASE_SLACK_REDIRECT_URI;
  const key=Buffer.from(process.env.CITEBASE_SLACK_TOKEN_KEY||'','base64');
  if(!client_id||!client_secret||!redirect_uri||key.length!==32)
   return json(body.action==='status'||body.action==='flush'?200:503,{configured:false,error:'Slack alerts are not switched on for this Citebase website yet.'});
  const redirect=new URL(redirect_uri);
  if(redirect.protocol!=='https:'||!['/api/slack','/api/slack/'].includes(redirect.pathname)||redirect.href!==redirect.origin+redirect.pathname)throw Error('Configuration');
  const setFlow=(value,seconds)=>res.setHeader('Set-Cookie',cookie+'='+value+'; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age='+seconds);
  let flow,query;
  if(callback){
   query=new URL(req.url,redirect.origin).searchParams;
   const raw=(req.headers.cookie||'').split(';').map(s=>s.trim()).find(s=>s.startsWith(cookie+'='))?.slice(cookie.length+1);
   setFlow('',0);
   try{flow=raw?slack.crypt(key,'slack-flow',raw,true):null;}catch{flow=null;}
   if(!flow||flow.expires<Date.now()||flow.state!==query.get('state'))return json(400,{error:'Slack connection cancelled or expired.'});
  }
  const project=(flow||body).project;
  if(typeof project!=='string'||!PROJECT.test(project))return json(400,{error:'Choose a saved project.'});
  const back=redirect.origin+'/app/#/p/'+project;
  if(callback&&query.get('error')){res.statusCode=303;res.setHeader('Location',back+'/connections');return res.end();}
  const api=(path,opts)=>apifyStorage(access,path,opts);
  const store=await projectStorage('dashboard_storage_review',{project},api);
  if(store.access!=='RESTRICTED')return json(409,{error:'Set this project store to Restricted in Apify before connecting Slack.'});
  const base='key-value-stores/'+store.id+'/records/';
  const binding=store.id+'|'+project+'|slack-alerts';
  const record=base+'oauth.slack.'+project+'.alerts';
  const stateKey=base+'p.'+project+'.slack-state';
  const save=value=>api(record,{method:'PUT',body:value?{ciphertext:slack.crypt(key,binding,value)}:{}});
  const readState=async()=>(await api(stateKey))||{};
  const writeState=value=>api(stateKey,{method:'PUT',body:value});

  if(callback){
   if(binding!==flow.binding)return json(403,{error:'The signed-in project changed.'});
   const code=query.get('code');
   if(!code||code.length>4096)return json(400,{error:'Slack connection cancelled or expired.'});
   const reply=await slackAccess({client_id,client_secret,code,redirect_uri});
   const hook=reply.incoming_webhook||{};
   if(reply.ok!==true||!String(reply.scope||'').split(',').includes(SCOPE)||!slack.validWebhook(hook.url))throw Error('Missing webhook');
   await save({url:hook.url,channel:String(hook.channel||'').slice(0,80),team:String(reply.team?.name||'').slice(0,80),
    manage:/^https:\/\/[a-z0-9-]+\.slack\.com\//.test(hook.configuration_url||'')?hook.configuration_url:null,connected_at:new Date().toISOString()});
   await writeState({...(await readState()),broken:false});
   res.statusCode=303;res.setHeader('Location',back+'/connections');return res.end();
  }
  if(body.action==='connect'){
   const state=nonce();
   setFlow(slack.crypt(key,'slack-flow',{binding,project,state,expires:Date.now()+600000}),600);
   return json(200,{url:AUTHORIZE+'?'+new URLSearchParams({client_id,scope:SCOPE,redirect_uri,state})});
  }
  const stored=await api(record);
  let conn=null;
  try{conn=stored?.ciphertext?slack.crypt(key,binding,stored.ciphertext,true):null;}catch{conn=null;}
  const outbox=async()=>{
   const listed=await api('key-value-stores/'+store.id+'/keys?'+new URLSearchParams({prefix:'p.'+project+'.slack-outbox.',limit:'100'}));
   return (listed?.items||[]).map(i=>i.key).filter(k=>k.startsWith('p.'+project+'.slack-outbox.')).sort();
  };
  if(body.action==='status'){
   const s=await readState();
   return json(200,{configured:true,connected:!!conn?.url,channel:conn?.channel||null,team:conn?.team||null,
    needs_reconnect:!!(conn?.url&&s.broken),last_sent:s.last_sent||null});
  }
  if(body.action==='disconnect'){
   await save(null);
   for(const k of await outbox())await api(base+k,{method:'DELETE'});
   await writeState({});
   return json(200,{disconnected:true,slackRemoved:false,manage_url:conn?.manage||null});
  }
  if(!conn?.url)return json(body.action==='flush'?200:409,{connected:false,sent:0,error:'Connect Slack first.'});
  const now=Date.now();
  const markGone=async s=>{await writeState({...s,broken:true});return json(409,{error:'Slack no longer accepts messages for this channel. Choose Reconnect Slack.'});};
  if(body.action==='test'){
   const s=await readState();
   if(!slack.canTest(s,now))return json(429,{error:'Please wait a minute before sending another test message.'});
   const result=await post(conn.url,slack.testMessage(project,back+'/'));
   if(result==='gone')return markGone(s);
   if(result!=='sent')return json(502,{error:'Slack did not answer. Try again in a minute.'});
   const day=new Date(now).toISOString().slice(0,10);
   await writeState({...s,broken:false,test_at:now,last_sent:new Date(now).toISOString(),day,count:(s.day===day?s.count||0:0)+1});
   return json(200,{sent:true,channel:conn.channel});
  }
  if(body.action!=='flush')return json(400,{error:'Unknown action.'});
  const s=await readState();
  if(s.broken)return json(200,{sent:0,needs_reconnect:true});
  const keys=await outbox();
  if(!keys.length)return json(200,{sent:0});
  const queued=[];
  for(const k of keys)queued.push({key:k,value:await api(base+k)});
  const planned=slack.plan(queued,s,now);
  // Claim first: remove the queued records and save the dedupe state, then send. A second tab sees nothing to send.
  for(const k of planned.remove)await api(base+k,{method:'DELETE'});
  await writeState(planned.state);
  let sent=0;
  for(const item of planned.send){
   const message=item.kind==='more'?slack.more(item.count,back+'/'):slack.render(item.message,back);
   const result=await post(conn.url,message);
   if(result==='gone')return markGone(planned.state);
   if(result!=='sent')break;
   sent++;
  }
  if(sent)await writeState({...planned.state,last_sent:new Date(now).toISOString()});
  return json(200,{sent});
 }catch{return json(400,{error:'Could not confirm this Slack request. Try again, or reconnect Slack.'});}
};
