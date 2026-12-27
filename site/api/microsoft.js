'use strict';
// "Sign in with Microsoft" for one saved project. Microsoft identity platform v2 (common tenant),
// authorization code + PKCE, refresh tokens AES-256-GCM encrypted in the project's Restricted Apify store
// as `oauth.microsoft.<project>.<service>`. Microsoft rotates refresh tokens: every new one is saved.
// Services share this one function: add an entry to SERVICES (for example Bing Webmaster) and its actions.
const crypto=require('node:crypto');
const {trustedPost,actorCredential,googleCallbackCredential}=require('./session');
const {projectStorage,apifyStorage,NOT_RESTRICTED}=require('./actor');
const outlook=require('./_lib/outlook-mail');
const replies=require('./_lib/outlook-replies');
const mail=require('./_lib/mail-send');
const {savedKeys}=require('./_lib/google-months');
const signIn=require('./_lib/connect-return');
const {notes,isRefusal,codeOf,over}=require('./_lib/access');
const SERVICES={
 // Microsoft lets an app make a message, and take its own unsent one away again, only with Mail.ReadWrite. It includes reading.
 outlook:{scope:'offline_access Mail.Send Mail.ReadWrite User.Read',need:['Mail.Send','Mail.ReadWrite'],back:'/outreach'}
};
const LOGIN='https://login.microsoftonline.com/common/oauth2/v2.0/';
const NOT_ANSWERING='Microsoft is not answering. Try again in a minute.';
const nonce=()=>crypto.randomBytes(32).toString('base64url');
function crypt(key,binding,value,open=false){
 const buf=open?Buffer.from(value,'base64url'):null;
 const iv=open?buf.subarray(0,12):crypto.randomBytes(12);
 const c=open?crypto.createDecipheriv('aes-256-gcm',key,iv):crypto.createCipheriv('aes-256-gcm',key,iv);
 c.setAAD(Buffer.from(binding));
 if(open){c.setAuthTag(buf.subarray(12,28));return JSON.parse(Buffer.concat([c.update(buf.subarray(28)),c.final()]));}
 const encrypted=Buffer.concat([c.update(JSON.stringify(value)),c.final()]);
 return Buffer.concat([iv,c.getAuthTag(),encrypted]).toString('base64url');
}
async function request(url,options){
 const {timeout,readError,readCode,...init}=options||{};
 const res=await fetch(url,{...init,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(timeout||20000)});
 // A Citebase rule that says no (400) carries its own sentence for the person.
 if(!res.ok&&!(readError&&res.status===400)){const code=readCode?await codeOf(res):await res.body?.cancel();throw Object.assign(Error('Upstream unavailable'),{status:res.status,code});}
 const chunks=[];let size=0;
 for await(const chunk of res.body){size+=chunk.byteLength;if(size>4*1024*1024)throw Error('Reply too large');chunks.push(chunk);}
 return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
// Granted scopes may come back as "Mail.Send" or "https://graph.microsoft.com/Mail.Send".
const granted=scope=>new Set(String(scope||'').split(' ').map(s=>s.replace(/^https:\/\/graph\.microsoft\.com\//i,'').toLowerCase()));
const hasAll=(scope,need)=>{const got=granted(scope);return need.every(s=>got.has(s.toLowerCase()));};
const ADDRESS=/^[a-zA-Z0-9._%+'-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,63}$/;

// Switched off (null) until the owner sets all four Vercel variables.
function settings(){
 const client_id=process.env.CITEBASE_MS_CLIENT_ID, client_secret=process.env.CITEBASE_MS_CLIENT_SECRET;
 const redirect_uri=process.env.CITEBASE_MS_REDIRECT_URI;
 const key=Buffer.from(process.env.CITEBASE_MS_TOKEN_KEY||'','base64');
 if(!client_id||!client_secret||key.length!==32||!redirect_uri)return null;
 const redirect=new URL(redirect_uri);
 if(redirect.protocol!=='https:'||!['/api/microsoft','/api/microsoft/'].includes(redirect.pathname)||redirect.href!==redirect.origin+redirect.pathname)throw Error('Configuration');
 return {client_id,client_secret,redirect_uri,redirect,key};
}

module.exports=async function(req,res){
 res.setHeader('Cache-Control','private, no-store');
 res.setHeader('Referrer-Policy','no-referrer');
 const json=(status,data)=>{res.statusCode=status;res.setHeader('Content-Type','application/json');res.end(JSON.stringify(data));};
 // A GET is the browser coming back from Microsoft. It always gets a page: stop() sends it to Connections with one word.
 const callback=req.method==='GET';
 const visit=callback?signIn.finish(req,res,{app:'microsoft',card:'outlook',key:Buffer.from(process.env.CITEBASE_MS_TOKEN_KEY||'','base64')}):null;
 const stop=(reason,status,data)=>callback?visit.back(reason):json(status,data);
 try{
  if(!callback&&(req.method!=='POST'||!trustedPost(req)))return json(403,{error:'Open your Citebase dashboard.'});
  if(callback&&!visit.flow)return visit.back(visit.reason);
  const access=callback?await googleCallbackCredential(req,res):actorCredential(req);
  if(!access)return stop('signed-out',401,{error:'Sign in again.'});
  if(!callback&&(Number(req.headers['content-length'])>262144||Buffer.byteLength(typeof req.body==='string'?req.body:JSON.stringify(req.body||{}))>262144))return json(413,{error:'Request too large.'});
  const body=callback?{}:typeof req.body==='string'?JSON.parse(req.body):req.body||{};
  const config=settings();
  if(!config)return stop('failed',body.action==='status'?200:503,{configured:false,error:'Microsoft connections are unavailable on this deployment.'});
  const {client_id,client_secret,redirect_uri,redirect,key}=config;
  const flow=visit?.flow,code=visit?.query.get('code');
  if(callback&&(!code||code.length>4096))return visit.back('failed');
  const {project,service}=flow||body;
  const svc=Object.hasOwn(SERVICES,service)?SERVICES[service]:null;
  if(!svc||!(/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/).test(project))return stop('failed',400,{error:'Choose a saved project and service.'});
  const api=(path,opts)=>apifyStorage(access,path,opts);
  const store=await projectStorage('dashboard_storage_review',{project},api);
  if(store.access!=='RESTRICTED')return stop('store',409,NOT_RESTRICTED);
  const base='key-value-stores/'+store.id+'/records/';
  const binding=store.id+'|'+project+'|microsoft.'+service;
  const record=base+'oauth.microsoft.'+project+'.'+service;
  const note=notes(api,record);
  const grant=params=>request(LOGIN+'token',{method:'POST',readCode:true,body:new URLSearchParams({client_id,client_secret,scope:svc.scope,...params})});
  const save=async value=>{const ciphertext=crypt(key,binding,value);await api(record,{method:'PUT',body:{ciphertext}});return ciphertext;};
  if(callback){
   if(binding!==flow.binding)return visit.back('account');
   const reply=await grant({grant_type:'authorization_code',code,redirect_uri,code_verifier:flow.verifier}).catch(signIn.fromProvider);
   if(!hasAll(reply.scope,svc.need))return visit.back('access');
   if(!reply.refresh_token||!reply.access_token)return visit.back('failed');
   const me=await request('https://graph.microsoft.com/v1.0/me?$select=mail,userPrincipalName',{headers:{Authorization:'Bearer '+reply.access_token}}).catch(signIn.fromProvider);
   const address=[me?.mail,me?.userPrincipalName].find(a=>typeof a==='string'&&ADDRESS.test(a))||null;
   await save({refresh:reply.refresh_token,address});
   await note.began();
   res.statusCode=303;res.setHeader('Location',redirect.origin+'/app/#/p/'+project+(flow.back==='connections'?'/connections':svc.back));return res.end();
  }
  if(body.action==='connect'){
   const verifier=nonce();
   const returnTo=['connections','outreach'].includes(body.return_to)?body.return_to:null;
   const state=signIn.start(req,res,{app:'microsoft',card:service,key,flow:{binding,service,project,verifier,back:returnTo}});
   const params=new URLSearchParams({client_id,redirect_uri,response_type:'code',response_mode:'query',scope:svc.scope,state,
    code_challenge:crypto.createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'S256',prompt:'select_account'});
   return json(200,{url:LOGIN+'authorize?'+params});
  }
  const [stored,noted]=await Promise.all([api(record),body.action==='status'?note.look():null]);
  let conn=null;try{conn=stored?.ciphertext?crypt(key,binding,stored.ciphertext,true):null;}catch{conn=null;}
  let current=stored?.ciphertext||null;
  if(body.action==='status')return json(200,{configured:true,connected:!!conn?.refresh,...note.view(noted,stored,!!conn?.refresh),account:conn?.refresh?conn.address||null:null});
  if(body.action==='disconnect'){await save({});return json(200,{disconnected:true,microsoftPermissionRevoked:false});}
  if(!conn?.refresh)return json(409,{error:'Connect your Microsoft account.'});
  // Every action re-checks that the saved connection is still the one this request started with.
  const requireActive=async()=>{
   if((await api(record))?.ciphertext!==current){const e=Error('Microsoft connection changed. Review the current connection.');e.code='GRANT_CHANGED';throw e;}
  };
  let token;
  try{token=await grant({grant_type:'refresh_token',refresh_token:conn.refresh});}
  catch(error){
   // Only 400 and 401 are Microsoft's own no to this sign-in. Anything else is Microsoft being slow, busy or down.
   if(!isRefusal(error))return json(503,{error:NOT_ANSWERING});
   token=null;
  }
  if(token&&!token.access_token)return json(503,{error:NOT_ANSWERING});
  if(!token){await note.ended(stored);return json(409,over('Microsoft'));}
  if(token.refresh_token&&token.refresh_token!==conn.refresh){
   await requireActive();
   conn={...conn,refresh:token.refresh_token};
   current=await save(conn);
  }
  await note.good();
  const graph=outlook.client(token.access_token);
  const credential='Bearer '+access;
  const work=async(operation,data)=>{
   const response=await request('https://khadinakbar--citebase.apify.actor/run',{method:'POST',timeout:60000,readError:true,headers:{'Content-Type':'application/json','X-Apify-Authorization':credential,'X-Citebase-Authorization':credential},body:JSON.stringify({tool:'project_work',arguments:{project,operation,data}})});
   if(response.ok!==true||!response.result?.result)throw typeof response.error==='string'&&response.error.length<300?mail.plain(response.error):Error('Project unavailable');
   return response.result.result;
  };
  const own=name=>base+'p.'+project+'.'+name;
  const put=(kind,record)=>api(own(kind+'.'+record.claimId),{method:'PUT',body:record});
  const checked=async(op,data)=>{await requireActive();return work(op,data);};
  const mailbox={work:checked,save:receipt=>put('outlook-receipt',receipt),refuse:refusal=>put('outlook-refusal',refusal),
   attempt:made=>put('outlook-attempt',made),read:claimId=>api(own('outlook-attempt.'+claimId))};
  if(service==='outlook'&&body.action==='send'){
   if(token.scope&&!hasAll(token.scope,['Mail.Send']))return json(403,{error:'Nothing was sent. Connect Outlook again and allow sending.'});
   let outcome;
   // A connection that changed is found out before anything leaves.
   try{outcome=await outlook.dispatch(body.draft,{...mailbox,
    graph:async(...args)=>{await requireActive().catch(error=>{throw Object.assign(error,{notSent:true});});return graph(...args);}});}
   catch(error){return json(...mail.trouble(error));}
   return json(...mail.reply(outcome));
  }
  if(service==='outlook'&&body.action==='look'){
   const {prospectId,version}=body;
   if(typeof prospectId!=='string'||!/^[a-f0-9]{64}$/.test(prospectId)||!mail.HEX32.test(version))return json(400,{error:'Open the email again.'});
   try{return json(200,await outlook.settle({prospectId,version},{...mailbox,graph}));}
   catch(error){
    if(error?.code==='GRANT_CHANGED'||error?.userMessage)return json(409,{error:error.message});
    return json(503,{error:NOT_ANSWERING});
   }
  }
  if(service==='outlook'&&body.action==='replies'){
   try{
    return json(200,await replies.checkReplies({project,self:conn.address,graph,work:checked,keys:prefix=>savedKeys(api,store.id,prefix),
     read:name=>api(base+name),write:(name,value)=>api(base+name,{method:'PUT',body:value})}));
   }catch(error){
    if(error?.code==='GRANT_CHANGED'||error?.userMessage)return json(409,{error:error.message});
    if(error?.status===401){await note.ended({ciphertext:current});return json(409,over('Microsoft'));}
    if(error?.status===403)return json(403,{error:'Outlook does not let Citebase read replies. Connect Outlook again and allow it.'});
    return json(503,{error:NOT_ANSWERING});
   }
  }
  return json(400,{error:'Unknown action.'});
 }catch(error){
  if(callback)return visit.fail(error);
  if(error?.store)return json(error.status,{error:error.message,store:error.store});
  if(error?.code==='GRANT_CHANGED')return json(409,{error:error.message});
  return json(503,{error:'Citebase could not finish this. Nothing was sent. Try again in a minute.'});
 }
};
module.exports.SERVICES=SERVICES;
