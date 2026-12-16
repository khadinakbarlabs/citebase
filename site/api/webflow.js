'use strict';
// Sign in with Webflow: send approved page title/description fixes and approved articles
// (as CMS drafts) to the project's own Webflow site. Nothing goes live without a separate,
// explicit publish request from the signed-in owner.
const crypto=require('node:crypto');
const {trustedPost,actorCredential,googleCallbackCredential}=require('./session');
const {projectStorage,apifyStorage}=require('./actor');
const content=require('./_lib/webflow-content');

const COOKIE='__Host-cbwebflow';
const SCOPES='sites:read pages:read pages:write cms:read cms:write';
const AUTHORIZE='https://webflow.com/oauth/authorize';
const TOKEN='https://api.webflow.com/oauth/access_token';
const API='https://api.webflow.com/v2/';
const ACTOR='https://khadinakbar--citebase.apify.actor/run';
const MAX_BODY=524288, MAX_REPLY=4*1024*1024, LOG_SIZE=30, MAX_ARTICLES=50, PAGE_LIMIT=100;
const ID=/^[a-f0-9]{24}$/;

class Plain extends Error{constructor(status,message){super(message);this.status=status;}}
const nonce=()=>crypto.randomBytes(32).toString('base64url');
const today=()=>new Date().toISOString().slice(0,10);

function crypt(key,binding,value,open=false){
 if(open){
  if(typeof value!=='string'||!/^[\w-]{40,20000}$/.test(value))throw new Plain(400,'Webflow connection cancelled or expired.');
  const buf=Buffer.from(value,'base64url');
  const c=crypto.createDecipheriv('aes-256-gcm',key,buf.subarray(0,12));
  c.setAAD(Buffer.from(binding));c.setAuthTag(buf.subarray(12,28));
  return JSON.parse(Buffer.concat([c.update(buf.subarray(28)),c.final()]));
 }
 const iv=crypto.randomBytes(12),c=crypto.createCipheriv('aes-256-gcm',key,iv);
 c.setAAD(Buffer.from(binding));
 const encrypted=Buffer.concat([c.update(JSON.stringify(value)),c.final()]);
 return Buffer.concat([iv,c.getAuthTag(),encrypted]).toString('base64url');
}

// One bounded HTTPS call. Returns {status,data}; never follows redirects.
async function request(url,options={}){
 const res=await fetch(url,{...options,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(20000)});
 const chunks=[];let size=0;
 if(res.body)for await(const chunk of res.body){
  size+=chunk.byteLength;
  if(size>MAX_REPLY)throw new Plain(502,'Webflow sent too much data.');
  chunks.push(chunk);
 }
 const text=Buffer.concat(chunks).toString('utf8');
 let data=null;try{data=text?JSON.parse(text):null;}catch{data=null;}
 return {status:res.status,data};
}

function settings(){
 const client_id=process.env.CITEBASE_WEBFLOW_CLIENT_ID,client_secret=process.env.CITEBASE_WEBFLOW_CLIENT_SECRET;
 const redirect_uri=process.env.CITEBASE_WEBFLOW_REDIRECT_URI;
 const key=Buffer.from(process.env.CITEBASE_WEBFLOW_TOKEN_KEY||'','base64');
 if(!client_id||!client_secret||!redirect_uri||key.length!==32)return null;
 const redirect=new URL(redirect_uri);
 if(redirect.protocol!=='https:'||!['/api/webflow','/api/webflow/'].includes(redirect.pathname)||redirect.href!==redirect.origin+redirect.pathname)throw Error('Configuration');
 return {client_id,client_secret,redirect_uri,redirect,key};
}

function readBody(req){
 const raw=typeof req.body==='string'?req.body:JSON.stringify(req.body||{});
 if(Number(req.headers['content-length'])>MAX_BODY||Buffer.byteLength(raw)>MAX_BODY)throw new Plain(413,'This is too large to send. Shorten the article.');
 const body=typeof req.body==='string'?JSON.parse(req.body):req.body||{};
 if(!body||typeof body!=='object'||Array.isArray(body))throw new Plain(400,'Unknown request.');
 return body;
}

// Project context: the owner's restricted store, the saved website, and all record paths.
async function projectContext(access,project,cfg){
 if(typeof project!=='string'||!(/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/).test(project))throw new Plain(400,'Choose a saved project.');
 const api=(path,opts)=>apifyStorage(access,path,opts);
 const store=await projectStorage('dashboard_storage_review',{project},api);
 if(store.access!=='RESTRICTED')throw new Plain(409,'Set this project store to Restricted in Apify before connecting Webflow.');
 const base='key-value-stores/'+store.id+'/records/';
 const meta=await api(base+'p.'+project+'.meta');
 const website=meta?.brand?.site||meta?.brand?.domain;
 if(!website)throw new Plain(409,'Save the project website first.');
 const binding=store.id+'|'+project+'|webflow';
 const record=base+'oauth.webflow.'+project+'.site';
 const p=base+'p.'+project+'.webflow.';
 return {api,base,website,binding,record,project,cfg,paths:{
  log:p+'log',articles:p+'articles',article:id=>p+'article.'+id,receipt:(kind,id,version)=>p+'receipt.'+kind+'.'+id+'.'+version}};
}

/* ---------- sign-in ---------- */
function setFlow(res,value,seconds){res.setHeader('Set-Cookie',COOKIE+'='+value+'; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age='+seconds);}

async function callback(req,res,cfg,access){
 const query=new URL(req.url,cfg.redirect.origin).searchParams;
 const raw=(req.headers.cookie||'').split(';').map(s=>s.trim()).find(s=>s.startsWith(COOKIE+'='))?.slice(COOKIE.length+1);
 setFlow(res,'',0);
 let flow;
 try{flow=crypt(cfg.key,'webflow-flow',raw,true);}catch{throw new Plain(400,'Webflow connection cancelled or expired.');}
 const code=query.get('code');
 if(flow.expires<Date.now()||flow.state!==query.get('state'))throw new Plain(400,'Webflow connection cancelled or expired.');
 // The person chose Cancel on Webflow's page: go back to Connections quietly.
 if(query.get('error')&&!code){res.statusCode=303;res.setHeader('Location',cfg.redirect.origin+'/app/#/p/'+flow.project+'/connections');return res.end();}
 if(!code||code.length>4096)throw new Plain(400,'Webflow connection cancelled or expired.');
 const ctx=await projectContext(access,flow.project,cfg);
 if(ctx.binding!==flow.binding)throw new Plain(403,'The signed-in project changed.');
 const reply=await request(TOKEN,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},
  body:new URLSearchParams({client_id:cfg.client_id,client_secret:cfg.client_secret,code,grant_type:'authorization_code',redirect_uri:cfg.redirect_uri})});
 const token=reply.data?.access_token;
 if(reply.status!==200||typeof token!=='string'||!token||token.length>4096)throw new Plain(400,'Webflow did not confirm the connection. Try again.');
 await ctx.api(ctx.record,{method:'PUT',body:{ciphertext:crypt(cfg.key,ctx.binding,{token,connected_on:today()})}});
 res.statusCode=303;res.setHeader('Location',cfg.redirect.origin+'/app/#/p/'+flow.project+'/connections');
 return res.end();
}

function connect(res,ctx){
 const state=nonce();
 setFlow(res,crypt(ctx.cfg.key,'webflow-flow',{binding:ctx.binding,project:ctx.project,state,expires:Date.now()+600000}),600);
 const params=new URLSearchParams({response_type:'code',client_id:ctx.cfg.client_id,redirect_uri:ctx.cfg.redirect_uri,scope:SCOPES,state});
 return {url:AUTHORIZE+'?'+params};
}

/* ---------- connection state ---------- */
async function loadConnection(ctx){
 const stored=await ctx.api(ctx.record);
 const conn=stored?.ciphertext?crypt(ctx.cfg.key,ctx.binding,stored.ciphertext,true):null;
 if(!conn?.token)return {conn:null,choice:{}};
 // Each encrypted write has a fresh IV, so its hash names this exact grant. A new sign-in starts a new choice.
 const generation=crypto.createHash('sha256').update(stored.ciphertext).digest('hex').slice(0,32);
 const choiceKey=ctx.record+'.choice.'+generation;
 return {conn,choiceKey,choice:await ctx.api(choiceKey)||{}};
}
function webflowClient(token){
 return async(path,method='GET',payload)=>{
  const r=await request(API+path,{method,headers:{Authorization:'Bearer '+token,Accept:'application/json',
   ...(payload?{'Content-Type':'application/json'}:{})},body:payload?JSON.stringify(payload):undefined});
  // These refusals mean nothing changed in Webflow, so a later retry is safe (upstream marks that).
  if(r.status===401||r.status===403){const e=new Plain(409,'Webflow no longer allows this. Choose Reconnect Webflow.');e.upstream=r.status;throw e;}
  if(r.status===429){const e=new Plain(429,'Webflow is busy. Wait a minute and try again.');e.upstream=r.status;throw e;}
  if(r.status<200||r.status>=300){const e=new Plain(502,'Webflow could not do this right now. Try again later.');e.upstream=r.status;throw e;}
  return r.data||{};
 };
}
async function addLog(ctx,entry){
 const old=await ctx.api(ctx.paths.log);
 const entries=[{...entry,on:new Date().toISOString()},...(Array.isArray(old?.entries)?old.entries:[])].slice(0,LOG_SIZE);
 await ctx.api(ctx.paths.log,{method:'PUT',body:{entries}});
}

const matchingSites=async(ctx,webflow)=>content.matchSites((await webflow('sites')).sites,ctx.website);
async function requireSite(ctx,state,webflow){
 const site=state.choice.site;
 if(!site||!ID.test(site))throw new Plain(409,'Choose your Webflow site first.');
 const match=(await matchingSites(ctx,webflow)).choices.find(s=>s.id===site);
 if(!match)throw new Plain(409,'This Webflow site no longer matches the project website. Choose the site again.');
 return match;
}
async function allPages(webflow,site){
 const pages=[];
 for(let offset=0;offset<1000;offset+=PAGE_LIMIT){
  const r=await webflow('sites/'+site+'/pages?limit='+PAGE_LIMIT+'&offset='+offset);
  const batch=Array.isArray(r.pages)?r.pages:[];
  pages.push(...batch);
  if(batch.length<PAGE_LIMIT)break;
 }
 return pages;
}

/* ---------- approved fixes ---------- */
function actorWork(access,project){
 const credential='Bearer '+access;
 return async(operation,data)=>{
  const r=await request(ACTOR,{method:'POST',headers:{'Content-Type':'application/json','X-Apify-Authorization':credential,'X-Citebase-Authorization':credential},
   body:JSON.stringify({tool:'project_work',arguments:{project,operation,data}})});
  if(r.status!==200||r.data?.ok!==true||!r.data.result?.result)throw new Plain(409,'Citebase could not read this project’s approved fixes. Try again.');
  return r.data.result.result;
 };
}
async function listFixes(ctx,webflow,site,work){
 const fixes=content.approvedFixes((await work('actions_list',{})).actions,ctx.website);
 const pages=fixes.length?await allPages(webflow,site.id):[];
 return Promise.all(fixes.map(async f=>{
  const sent=await ctx.api(ctx.paths.receipt('fix',f.id,f.approval_revision));
  return {...f,page_found:!!content.findPage(pages,f.page_url,ctx.website),sent:sent?{status:sent.status,on:sent.on}:null};
 }));
}
// Writes a claim first so a lost reply can never send the same approval twice.
// The store has no compare-and-set, so a random claim is re-read: of two racing sends only the last writer continues.
async function claimed(ctx,receiptKey,receipt,send,refused){
 const claim=nonce();
 await ctx.api(receiptKey,{method:'PUT',body:{...receipt,status:'sending',claim}});
 if((await ctx.api(receiptKey))?.claim!==claim)throw new Plain(409,'This is already being sent. Check Recent sends.');
 try{return await send();}
 catch(error){
  if(error.upstream&&error.upstream<500){
   await ctx.api(receiptKey,{method:'DELETE'}).catch(()=>{});
   throw new Plain(error.status===429?429:409,error.upstream===400||error.upstream===409||error.upstream===422?refused:error.message);
  }
  await ctx.api(receiptKey,{method:'PUT',body:{...receipt,status:'outcome_unknown'}});
  throw new Plain(409,'Webflow did not confirm this. Check it in Webflow before trying again.');
 }
}
async function sendFix(ctx,body,webflow,site,work){
 if(body.confirm!==true||typeof body.action_id!=='string'||!/^(?:act|legacy)-[0-9a-f]{32}$/.test(body.action_id)||!Number.isInteger(body.approval_revision))
  throw new Plain(400,'Confirm the exact approved fix to send.');
 const fix=content.approvedFixes((await work('actions_list',{})).actions,ctx.website).find(f=>f.id===body.action_id);
 if(!fix||fix.approval_revision!==body.approval_revision)throw new Plain(409,'This fix changed or is no longer approved. Review it again.');
 const receiptKey=ctx.paths.receipt('fix',fix.id,fix.approval_revision);
 if(await ctx.api(receiptKey))throw new Plain(409,'This approved fix was already sent. Check Recent sends.');
 const page=content.findPage(await allPages(webflow,site.id),fix.page_url,ctx.website);
 if(!page||!ID.test(String(page.id)))throw new Plain(409,'Citebase could not find this page in your Webflow site. Check the page address.');
 const receipt={kind:'fix',action_id:fix.id,approval_revision:fix.approval_revision,page_id:page.id,page_url:fix.page_url,site:site.id,on:new Date().toISOString()};
 await claimed(ctx,receiptKey,receipt,()=>webflow('pages/'+page.id,'PUT',content.pageSettings(fix)),'Webflow refused this change. Check the page in Webflow.');
 await ctx.api(receiptKey,{method:'PUT',body:{...receipt,status:'saved_in_webflow'}});
 await addLog(ctx,{kind:'fix',text:'Sent page title and description for '+fix.page_url});
 let actionUpdated=true;
 try{await work('action_save',{id:fix.id,expected_revision:fix.revision,status:'done',outcome:'Sent to Webflow on '+today()+'. Publish your site in Webflow to make it live.'});}
 catch{actionUpdated=false;}
 return {status:'saved_in_webflow',page_id:page.id,actionUpdated,next:'Saved in Webflow. Publish your site in Webflow to make it live.'};
}

/* ---------- articles ---------- */
async function articleIndex(ctx){const r=await ctx.api(ctx.paths.articles);return Array.isArray(r?.articles)?r.articles:[];}
const summary=a=>({id:a.id,title:a.title,slug:a.slug,version:a.version,approved:a.approved_version===a.version,updated:a.updated});
async function saveArticle(ctx,record){
 await ctx.api(ctx.paths.article(record.id),{method:'PUT',body:record});
 const list=(await articleIndex(ctx)).filter(a=>a.id!==record.id);
 await ctx.api(ctx.paths.articles,{method:'PUT',body:{articles:[summary(record),...list].slice(0,MAX_ARTICLES)}});
}
async function loadArticle(ctx,id){
 if(typeof id!=='string'||!/^[a-f0-9]{16}$/.test(id))throw new Plain(400,'Choose a saved article.');
 const a=await ctx.api(ctx.paths.article(id));
 if(!a)throw new Plain(404,'This article is no longer saved.');
 return a;
}
async function chosenCollection(ctx,state,webflow){
 const site=await requireSite(ctx,state,webflow);
 const id=state.choice.collection;
 if(!id||!ID.test(id))throw new Plain(409,'Choose the Webflow collection for your blog posts first.');
 if(!content.blogCollections((await webflow('sites/'+site.id+'/collections')).collections).some(c=>c.id===id))
  throw new Plain(409,'This collection is no longer in your Webflow site. Choose it again.');
 return {site,collection:await webflow('collections/'+id),id};
}
async function sendArticle(ctx,body,webflow,state){
 const a=await loadArticle(ctx,body.id);
 if(body.confirm!==true||body.version!==a.version)throw new Plain(409,'This article changed. Review it again.');
 if(a.approved_version!==a.version)throw new Plain(409,'Approve this article before sending it to Webflow.');
 const receiptKey=ctx.paths.receipt('article',a.id,a.version);
 if(await ctx.api(receiptKey))throw new Plain(409,'This version was already sent to Webflow. Check Recent sends.');
 const {site,collection,id}=await chosenCollection(ctx,state,webflow);
 const mapped=content.mapFields(collection,a);
 if(mapped.error)throw new Plain(409,mapped.error);
 const receipt={kind:'article',article_id:a.id,version:a.version,site:site.id,collection:id,on:new Date().toISOString()};
 // Always a draft: isDraft true keeps it off the live site until a separate publish.
 const item=await claimed(ctx,receiptKey,receipt,()=>webflow('collections/'+id+'/items','POST',{isArchived:false,isDraft:true,fieldData:mapped.fieldData}),
  'Webflow refused this article. Check that its web address (slug) is not already used.');
 if(!ID.test(String(item?.id))){await ctx.api(receiptKey,{method:'PUT',body:{...receipt,status:'outcome_unknown'}});throw new Plain(409,'Webflow did not confirm the draft. Check your collection in Webflow.');}
 await ctx.api(receiptKey,{method:'PUT',body:{...receipt,status:'draft_in_webflow',item_id:item.id}});
 await addLog(ctx,{kind:'article',text:'Created a draft post: '+a.title});
 return {status:'draft_in_webflow',item_id:item.id,next:'Saved as a draft in Webflow. It is not live.'};
}
async function publishArticle(ctx,body,webflow,state){
 const a=await loadArticle(ctx,body.id);
 if(body.confirm!==true||body.publish_live!==true||body.version!==a.version)throw new Plain(400,'Confirm that you want this article live on your website.');
 const receiptKey=ctx.paths.receipt('article',a.id,a.version);
 const receipt=await ctx.api(receiptKey);
 if(receipt?.status!=='draft_in_webflow'||!ID.test(String(receipt.item_id))||!ID.test(String(receipt.collection)))throw new Plain(409,'Send this approved article to Webflow as a draft first.');
 if(receipt.collection!==state.choice.collection||receipt.site!==state.choice.site)throw new Plain(409,'The Webflow site or blog collection changed. Check the draft in Webflow.');
 await requireSite(ctx,state,webflow);
 const r=await webflow('collections/'+receipt.collection+'/items/publish','POST',{itemIds:[receipt.item_id]});
 if(!Array.isArray(r.publishedItemIds)||!r.publishedItemIds.includes(receipt.item_id))throw new Plain(409,'Webflow did not confirm publishing. Check the post in Webflow.');
 await ctx.api(receiptKey,{method:'PUT',body:{...receipt,status:'published',published_on:new Date().toISOString()}});
 await addLog(ctx,{kind:'publish',text:'Published: '+a.title});
 return {status:'published'};
}
async function articleAction(ctx,body,state){
 if(body.action==='articles'){
  return {articles:await Promise.all((await articleIndex(ctx)).map(async a=>{
   const r=await ctx.api(ctx.paths.receipt('article',a.id,a.version));
   return {...a,sent:r?{status:r.status,on:r.on}:null};
  }))};
 }
 if(body.action==='article_get')return {article:await loadArticle(ctx,body.id)};
 if(body.action==='article_save'){
  const {article,error}=content.cleanArticle(body.article);
  if(error)throw new Plain(400,error);
  const old=body.id?await loadArticle(ctx,body.id):null;
  if(!old&&(await articleIndex(ctx)).length>=MAX_ARTICLES)throw new Plain(409,'You have '+MAX_ARTICLES+' saved articles. Remove one first.');
  const version=content.versionOf(article);
  const record={...(old||{}),...article,id:old?.id||crypto.randomBytes(8).toString('hex'),version,updated:new Date().toISOString(),
   approved_version:old?.version===version?old.approved_version:null};
  await saveArticle(ctx,record);
  return {article:summary(record)};
 }
 if(body.action==='article_approve'){
  const a=await loadArticle(ctx,body.id);
  if(body.confirm!==true||body.version!==a.version)throw new Plain(409,'This article changed. Read it again before approving.');
  const record={...a,approved_version:a.version,approved_on:new Date().toISOString()};
  await saveArticle(ctx,record);
  return {article:summary(record)};
 }
 if(!['article_send','article_publish'].includes(body.action))return null;
 if(!state.conn)throw new Plain(409,'Connect your Webflow account first.');
 const webflow=webflowClient(state.conn.token);
 return body.action==='article_send'?sendArticle(ctx,body,webflow,state):publishArticle(ctx,body,webflow,state);
}

/* ---------- request router ---------- */
async function siteAction(ctx,body,state,access){
 const webflow=webflowClient(state.conn.token);
 if(body.action==='sites'){
  const found=await matchingSites(ctx,webflow);
  return {website:found.website,choices:found.choices.map(({id,label})=>({id,label})),others:found.others};
 }
 if(body.action==='select_site'){
  const match=(await matchingSites(ctx,webflow)).choices.find(s=>s.id===body.site);
  if(!match)throw new Plain(409,'Choose a Webflow site that uses this project’s website address.');
  await ctx.api(state.choiceKey,{method:'PUT',body:{site:match.id,site_label:match.label}});
  return {site:match.label};
 }
 const site=await requireSite(ctx,state,webflow);
 const collections=async()=>content.blogCollections((await webflow('sites/'+site.id+'/collections')).collections);
 if(body.action==='collections')return {choices:await collections()};
 if(body.action==='select_collection'){
  const match=(await collections()).find(c=>c.id===body.collection);
  if(!match)throw new Plain(409,'Choose one of this site’s collections.');
  await ctx.api(state.choiceKey,{method:'PUT',body:{...state.choice,collection:match.id,collection_label:match.label}});
  return {collection:match.label};
 }
 const work=actorWork(access,ctx.project);
 if(body.action==='fixes')return {fixes:await listFixes(ctx,webflow,site,work)};
 if(body.action==='send_fix')return sendFix(ctx,body,webflow,site,work);
 throw new Plain(400,'Unknown request.');
}
async function handle(req,res,cfg,access){
 const body=readBody(req);
 const ctx=await projectContext(access,body.project,cfg);
 if(body.action==='connect')return connect(res,ctx);
 const state=await loadConnection(ctx);
 if(body.action==='status'){
  const log=state.conn?(await ctx.api(ctx.paths.log))?.entries||[]:[];
  return {configured:true,connected:!!state.conn,site:state.choice.site_label||null,collection:state.choice.collection_label||null,log:log.slice(0,10)};
 }
 if(body.action==='disconnect'){await ctx.api(ctx.record,{method:'PUT',body:{}});return {disconnected:true,webflowPermissionRevoked:false};}
 const articles=await articleAction(ctx,body,state);
 if(articles)return articles;
 if(!state.conn)throw new Plain(409,'Connect your Webflow account first.');
 return siteAction(ctx,body,state,access);
}

module.exports=async function webflowHandler(req,res){
 res.setHeader('Cache-Control','private, no-store');
 res.setHeader('Referrer-Policy','no-referrer');
 res.setHeader('X-Content-Type-Options','nosniff');
 const json=(status,data)=>{res.statusCode=status;res.setHeader('Content-Type','application/json; charset=utf-8');res.end(JSON.stringify(data));};
 try{
  const isCallback=req.method==='GET';
  if(!isCallback&&(req.method!=='POST'||!trustedPost(req)))return json(403,{error:'Open your Citebase dashboard.'});
  const access=isCallback?googleCallbackCredential(req):actorCredential(req);
  if(!access)return json(401,{error:'Sign in again.'});
  const cfg=settings();
  if(!cfg){
   let action=null;
   if(!isCallback)try{action=readBody(req).action;}catch{action=null;}
   return json(action==='status'?200:503,{configured:false,error:'Webflow connections are not switched on for this Citebase website yet.'});
  }
  if(isCallback)return await callback(req,res,cfg,access);
  return json(200,await handle(req,res,cfg,access));
 }catch(error){
  if(error instanceof Plain)return json(error.status,{error:error.message});
  if(error?.constructor?.name==='StorageReviewError')return json(error.status,{error:error.message});
  return json(400,{error:'Could not confirm this Webflow request. Check Recent sends before trying again, or reconnect Webflow.'});
 }
};
module.exports.SCOPES=SCOPES;
