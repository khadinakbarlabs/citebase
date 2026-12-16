'use strict';
// WordPress publishing through "Sign in with WordPress.com" (OAuth2, per-site consent).
// Covers WordPress.com sites and self-hosted sites connected through Jetpack. No pasted keys or passwords.
// Off until CITEBASE_WPCOM_CLIENT_ID, _CLIENT_SECRET, _REDIRECT_URI and _TOKEN_KEY are set.
const crypto=require('node:crypto');
const {trustedPost,actorCredential,googleCallbackCredential}=require('./session');
const {projectStorage,apifyStorage}=require('./actor');
const wp=require('./_lib/wordpress-publish');

const cookie='__Host-cbwpcom';
const MAX_BODY=600000;
const LOG_SIZE=30;
const nonce=()=>crypto.randomBytes(32).toString('base64url');
const ACTION_ID=/^(?:act|legacy)-[0-9a-f]{32}$/;
const POST_STATES='publish,future,draft,pending,private';

function crypt(key,binding,value,open=false){
 const buf=open?Buffer.from(value,'base64url'):null;
 const iv=open?buf.subarray(0,12):crypto.randomBytes(12);
 const c=open?crypto.createDecipheriv('aes-256-gcm',key,iv):crypto.createCipheriv('aes-256-gcm',key,iv);
 c.setAAD(Buffer.from(binding));
 if(open){c.setAuthTag(buf.subarray(12,28));return JSON.parse(Buffer.concat([c.update(buf.subarray(28)),c.final()]));}
 const encrypted=Buffer.concat([c.update(JSON.stringify(value)),c.final()]);
 return Buffer.concat([iv,c.getAuthTag(),encrypted]).toString('base64url');
}
class Upstream extends Error{constructor(status){super('Upstream '+status);this.status=status;}}
async function request(url,options){
 const res=await fetch(url,{...options,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(20000)});
 if(!res.ok){await res.body?.cancel();throw new Upstream(res.status);}
 const chunks=[];let size=0;
 for await(const chunk of res.body){
  size+=chunk.byteLength;
  if(size>4*1024*1024)throw Error('Reply too large');
  chunks.push(chunk);
 }
 return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
const failure=(status,message)=>Object.assign(new Error(message),{reply:status});

module.exports=async function(req,res){
 res.setHeader('Cache-Control','private, no-store');
 res.setHeader('Referrer-Policy','no-referrer');
 const json=(status,data)=>{res.statusCode=status;res.setHeader('Content-Type','application/json');res.end(JSON.stringify(data));};
 try{
  const callback=req.method==='GET';
  if(!callback&&(req.method!=='POST'||!trustedPost(req)))return json(403,{error:'Open your Citebase dashboard.'});
  const access=callback?googleCallbackCredential(req):actorCredential(req);
  if(!access)return json(401,{error:'Sign in again.'});
  const client_id=process.env.CITEBASE_WPCOM_CLIENT_ID,client_secret=process.env.CITEBASE_WPCOM_CLIENT_SECRET;
  const redirect_uri=process.env.CITEBASE_WPCOM_REDIRECT_URI;
  const key=Buffer.from(process.env.CITEBASE_WPCOM_TOKEN_KEY||'','base64');
  if(!callback&&(Number(req.headers['content-length'])>MAX_BODY||Buffer.byteLength(typeof req.body==='string'?req.body:JSON.stringify(req.body||{}))>MAX_BODY))return json(413,{error:'This draft is too large to send.'});
  const body=callback?{}:typeof req.body==='string'?JSON.parse(req.body):req.body||{};
  if(!client_id||!client_secret||key.length!==32||!redirect_uri)
   return json(body.action==='status'?200:503,{configured:false,error:'WordPress publishing is not switched on for this Citebase website yet.'});
  const redirect=new URL(redirect_uri);
  if(redirect.protocol!=='https:'||!['/api/wordpress','/api/wordpress/'].includes(redirect.pathname)||redirect.href!==redirect.origin+redirect.pathname)throw Error('Configuration');
  const setFlow=(value,seconds)=>res.setHeader('Set-Cookie',cookie+'='+value+'; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age='+seconds);
  let flow,query;
  if(callback){
   query=new URL(req.url,redirect.origin).searchParams;
   const raw=(req.headers.cookie||'').split(';').map(s=>s.trim()).find(s=>s.startsWith(cookie+'='))?.slice(cookie.length+1);
   setFlow('',0);
   flow=crypt(key,'wpcom-flow',raw,true);
   if(flow.expires<Date.now()||flow.state!==query.get('state'))return json(400,{error:'WordPress connection cancelled or expired.'});
  }
  const {project}=flow||body;
  if(typeof project!=='string'||!(/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/).test(project))return json(400,{error:'Choose a saved project.'});
  const api=(path,opts)=>apifyStorage(access,path,opts);
  const store=await projectStorage('dashboard_storage_review',{project},api);
  if(store.access!=='RESTRICTED')return json(409,{error:'Set this project store to Restricted in Apify before connecting WordPress.'});
  const base='key-value-stores/'+store.id+'/records/';
  const meta=await api(base+'p.'+project+'.meta');
  const site=meta?.brand?.site||meta?.brand?.domain;
  if(!site)return json(409,{error:'Save the project website first.'});
  const binding=store.id+'|'+project+'|wordpress';
  const record=base+'oauth.wordpress.'+project+'.site';
  const noticeKey=base+'p.'+project+'.wordpress.notice';
  const logKey=base+'p.'+project+'.wordpress.log';
  const save=value=>api(record,{method:'PUT',body:{ciphertext:crypt(key,binding,value)}});
  const notice=message=>api(noticeKey,{method:'PUT',body:message?{message,at:new Date().toISOString()}:{}});
  const wpcom=(token,path,payload)=>request(wp.API+path,{method:payload?'POST':'GET',
   headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',Accept:'application/json'},body:payload?JSON.stringify(payload):undefined});

  if(callback){
   if(binding!==flow.binding)return json(403,{error:'The signed-in project changed.'});
   const back=()=>{res.statusCode=303;res.setHeader('Location',redirect.origin+'/app/#/p/'+project+'/connections');return res.end();};
   const code=query.get('code');
   if(!code||code.length>4096){await notice(query.get('error')==='access_denied'?'WordPress sign-in was cancelled. Nothing was connected.':'WordPress did not finish the sign-in. Try Connect WordPress again.');return back();}
   const reply=await request(wp.TOKEN,{method:'POST',body:new URLSearchParams({client_id,client_secret,code,grant_type:'authorization_code',redirect_uri})});
   if(typeof reply.access_token!=='string'||!reply.access_token||!/^\d{1,20}$/.test(String(reply.blog_id||'')))throw Error('Missing grant');
   const blog=String(reply.blog_id);
   const info=await wpcom(reply.access_token,'/rest/v1.1/sites/'+blog+'?fields=ID,URL,name,jetpack,capabilities');
   if(String(info.ID)!==blog)throw Error('Site mismatch');
   if(!wp.sameSite(site,info.URL)){
    await notice('You picked '+wp.siteHost(info.URL)+', but this project is for '+wp.siteHost(site)+'. Nothing was connected. Choose Connect WordPress again and pick '+wp.siteHost(site)+'.');
    return back();
   }
   if(!info.capabilities?.edit_posts){await notice('Your WordPress.com account cannot write posts on '+wp.siteHost(site)+'. Ask the site owner to make you an Editor or Administrator, then connect again.');return back();}
   await save({token:reply.access_token,blog_id:blog,blog_url:info.URL,name:typeof info.name==='string'?info.name.slice(0,200):'',jetpack:Boolean(info.jetpack)});
   await notice(null);
   return back();
  }
  if(body.action==='connect'){
   const state=nonce();
   setFlow(crypt(key,'wpcom-flow',{binding,project,state,expires:Date.now()+600000}),600);
   const params=new URLSearchParams({client_id,redirect_uri,response_type:'code',scope:wp.SCOPE,state,blog:wp.siteHost(site)});
   return json(200,{url:wp.AUTHORIZE+'?'+params});
  }
  const stored=await api(record);
  const conn=stored?.ciphertext?crypt(key,binding,stored.ciphertext,true):null;
  const readLog=async()=>{const log=await api(logKey);return Array.isArray(log?.items)?log.items:[];};
  if(body.action==='status'){
   const [note,items]=await Promise.all([api(noticeKey),readLog()]);
   return json(200,{configured:true,connected:Boolean(conn?.token),website:wp.siteHost(site),
    site:conn?.token?{name:conn.name,url:conn.blog_url,jetpack:conn.jetpack,matches:wp.sameSite(site,conn.blog_url)}:null,
    notice:note?.message||null,recent:items.slice(0,5)});
  }
  if(body.action==='disconnect'){
   await save({});
   return json(200,{disconnected:true,note:'Disconnected from this project. To remove Citebase from your WordPress.com account too, open WordPress.com, then Security, then Connected applications.'});
  }
  if(!conn?.token)return json(409,{error:'Connect WordPress first.'});
  if(!wp.sameSite(site,conn.blog_url))return json(409,{error:'This project’s website changed. Connect WordPress again for '+wp.siteHost(site)+'.'});
  const blog=conn.blog_id,call=(path,payload)=>wpcom(conn.token,path,payload);
  // A write happens only while the exact connection read above is still the saved one.
  const requireActive=async()=>{if((await api(record))?.ciphertext!==stored.ciphertext)throw failure(409,'WordPress connection changed. Review the current connection.');};
  const remember=async entry=>{
   const items=[{...entry,at:new Date().toISOString()},...await readLog()].slice(0,LOG_SIZE);
   await api(logKey,{method:'PUT',body:{items}});
  };
  const editUrl=id=>conn.blog_url.replace(/\/+$/,'')+'/wp-admin/post.php?post='+id+'&action=edit';

  if(body.action==='draft'){
   if(body.confirm!==true)return json(400,{error:'Check the draft and confirm sending it to WordPress.'});
   const checked=wp.checkDraft(body.draft);
   if(checked.error)return json(400,{error:checked.error});
   const receiptKey=base+'p.'+project+'.wordpress.draft.'+wp.fingerprint({blog,draft:checked.draft});
   const prior=await api(receiptKey);
   if(Number.isInteger(prior?.post_id))return json(200,{...prior,duplicate:true});
   await requireActive();
   const post=await call('/rest/v1.1/sites/'+blog+'/posts/new',wp.draftRequest(checked.draft));
   if(!Number.isInteger(post?.ID))throw Error('Missing post');
   const receipt={kind:'draft',post_id:post.ID,type:checked.draft.type,title:checked.draft.title,status:post.status||'draft',
    modified:typeof post.modified==='string'?post.modified:null,url:typeof post.URL==='string'?post.URL:null,edit_url:editUrl(post.ID)};
   await api(receiptKey,{method:'PUT',body:receipt});
   await remember(receipt);
   return json(200,receipt);
  }
  if(body.action==='draft_status'||body.action==='publish'){
   if(!Number.isInteger(body.post_id))return json(400,{error:'Choose a draft Citebase sent.'});
   if(!(await readLog()).some(e=>e.kind==='draft'&&e.post_id===body.post_id))return json(409,{error:'Citebase publishes only drafts it sent. Publish this one in WordPress.'});
   const current=await call('/rest/v1.1/sites/'+blog+'/posts/'+body.post_id+'?fields=ID,status,modified,URL,title,type');
   if(body.action==='draft_status')return json(200,{post_id:body.post_id,status:current.status,modified:current.modified,title:current.title,url:current.URL,edit_url:editUrl(body.post_id)});
   if(body.confirm!==true||typeof body.modified!=='string')return json(400,{error:'Review the draft in WordPress, then confirm publishing it.'});
   if(!['draft','pending'].includes(current.status))return json(409,{error:'This post is no longer a draft. Check it in WordPress.'});
   if(current.modified!==body.modified)return json(409,{error:'This draft changed in WordPress since you reviewed it. Check it again, then publish.'});
   await requireActive();
   const done=await call('/rest/v1.1/sites/'+blog+'/posts/'+body.post_id,{status:'publish'});
   const receipt={kind:'publish',post_id:body.post_id,title:typeof current.title==='string'?current.title:'',status:done.status||'publish',url:typeof done.URL==='string'?done.URL:null};
   await remember(receipt);
   return json(200,receipt);
  }
  if(body.action==='fix'){
   if(typeof body.action_id!=='string'||!ACTION_ID.test(body.action_id))return json(400,{error:'Choose an approved fix.'});
   const credential='Bearer '+access;
   const work=async(operation,data)=>{
    const response=await request('https://khadinakbar--citebase.apify.actor/run',{method:'POST',headers:{'Content-Type':'application/json','X-Apify-Authorization':credential,'X-Citebase-Authorization':credential},body:JSON.stringify({tool:'project_work',arguments:{project,operation,data}})});
    if(response.ok!==true||!response.result?.result)throw Error('Work unavailable');
    return response.result.result;
   };
   const item=((await work('actions_list',{})).actions||[]).find(a=>a&&a.id===body.action_id);
   const problem=wp.checkFix(item,body);
   if(problem)return json(409,{error:problem});
   if(!wp.sameSite(site,item.page_url))return json(409,{error:'This fix is for a page on another website.'});
   const slug=wp.slugFromUrl(item.page_url);
   if(!slug)return json(409,{error:'Citebase cannot change the home page title this way. Change it in WordPress under Settings, or in your SEO plugin.'});
   let found=null,kind=null;
   for(const type of ['posts','pages']){
    const list=await call('/wp/v2/sites/'+blog+'/'+type+'?context=edit&status='+POST_STATES+'&slug='+encodeURIComponent(slug));
    found=(Array.isArray(list)?list:[]).find(p=>Number.isInteger(p?.id)&&wp.samePage(p.link,item.page_url));
    if(found){kind=type;break;}
   }
   if(!found)return json(409,{error:'Citebase could not find '+item.page_url+' among this site’s WordPress posts and pages. It may be made by a theme or another plugin. Change it in WordPress by hand.'});
   const {body:update,notes,seo}=wp.fixRequest(item,found);
   await requireActive();
   const saved=await call('/wp/v2/sites/'+blog+'/'+kind+'/'+found.id,update);
   const receipt={kind:'fix',action_id:item.id,post_id:found.id,title:item.after_title||item.title,url:typeof saved.link==='string'?saved.link:item.page_url,notes,seo};
   await remember(receipt);
   let action_recorded=false;
   try{
    await work('action_save',{id:item.id,status:'done',expected_revision:item.revision,outcome:'Sent to WordPress on '+new Date().toISOString().slice(0,10)+'.'});
    action_recorded=true;
   }catch{/* The WordPress change is saved; the To do item stays approved until it is marked done. */}
   return json(200,{...receipt,action_recorded});
  }
  return json(400,{error:'Unknown action.'});
 }catch(error){
  if(error?.reply)return json(error.reply,{error:error.message});
  if(error instanceof Upstream&&[401,403].includes(error.status))return json(409,{error:'WordPress refused this request. Choose Reconnect WordPress. If it keeps happening, check that your account can still edit this site.'});
  return json(400,{error:'Could not confirm this WordPress step. Check your WordPress drafts before trying again.'});
 }
};
