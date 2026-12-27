'use strict';
// Sign in with Webflow: send approved page title/description fixes and approved articles
// (as CMS drafts) to the project's own Webflow site. Nothing goes live without a separate,
// explicit publish request from the signed-in owner.
const crypto=require('node:crypto');
const {trustedPost,actorCredential,googleCallbackCredential}=require('./session');
const {projectStorage,apifyStorage,NOT_RESTRICTED}=require('./actor');
const content=require('./_lib/webflow-content');
const signIn=require('./_lib/connect-return');
const live=require('./_lib/live-page');
const {notes,over}=require('./_lib/access');

const SCOPES='sites:read pages:read pages:write cms:read cms:write';
const AUTHORIZE='https://webflow.com/oauth/authorize';
const TOKEN='https://api.webflow.com/oauth/access_token';
const API='https://api.webflow.com/v2/';
const ACTOR='https://khadinakbar--citebase.apify.actor/run';
const MAX_BODY=524288, MAX_REPLY=4*1024*1024, LOG_SIZE=30, MAX_ARTICLES=50, PAGE_LIMIT=100;
const ID=/^[a-f0-9]{24}$/;

class Plain extends Error{constructor(status,message){super(message);this.status=status;}}
const nonce=()=>crypto.randomBytes(32).toString('base64url');
const today=live.today;
const PUBLISH_NEXT='Publish your site in Webflow to make it live.';
const SENDING_MS=60*1000,CLOCK_MS=10*60*1000;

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
 if(store.access!=='RESTRICTED')throw Object.assign(new Plain(409,NOT_RESTRICTED.error),{store:NOT_RESTRICTED.store});
 const base='key-value-stores/'+store.id+'/records/';
 const meta=await api(base+'p.'+project+'.meta');
 const website=meta?.brand?.site||meta?.brand?.domain;
 if(!website)throw new Plain(409,'Save the project website first.');
 const binding=store.id+'|'+project+'|webflow';
 const record=base+'oauth.webflow.'+project+'.site';
 const p=base+'p.'+project+'.webflow.';
 return {api,base,website,binding,record,project,cfg,note:notes(api,record),paths:{
  log:p+'log',articles:p+'articles',article:id=>p+'article.'+id,receipt:(kind,id,version)=>p+'receipt.'+kind+'.'+id+'.'+version}};
}

/* ---------- sign-in ---------- */
// The browser coming back from Webflow. It always gets a page: Connections, with one word when nothing was connected.
async function callback(req,res,cfg,visit){
 const {flow}=visit,code=visit.query.get('code');
 if(!flow)return visit.back(visit.reason);
 const access=await googleCallbackCredential(req,res);
 if(!access)return visit.back('signed-out');
 if(!cfg||!code||code.length>4096)return visit.back('failed');
 const ctx=await projectContext(access,flow.project,cfg);
 if(ctx.binding!==flow.binding)return visit.back('account');
 const reply=await request(TOKEN,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},
  body:new URLSearchParams({client_id:cfg.client_id,client_secret:cfg.client_secret,code,grant_type:'authorization_code',redirect_uri:cfg.redirect_uri})}).catch(signIn.fromProvider);
 const token=reply.data?.access_token;
 if(reply.status>=500||reply.status===429)return visit.back('provider');
 if(reply.status!==200||typeof token!=='string'||!token||token.length>4096)return visit.back('failed');
 await ctx.api(ctx.record,{method:'PUT',body:{ciphertext:crypt(cfg.key,ctx.binding,{token,connected_on:today()})}});
 await ctx.note.began();
 res.statusCode=303;res.setHeader('Location',cfg.redirect.origin+'/app/#/p/'+flow.project+'/connections');
 return res.end();
}

function connect(req,res,ctx){
 const state=signIn.start(req,res,{app:'webflow',key:ctx.cfg.key,flow:{binding:ctx.binding,project:ctx.project}});
 const params=new URLSearchParams({response_type:'code',client_id:ctx.cfg.client_id,redirect_uri:ctx.cfg.redirect_uri,scope:SCOPES,state});
 return {url:AUTHORIZE+'?'+params};
}

/* ---------- connection state ---------- */
async function loadConnection(ctx,look){
 const [stored,noted]=await Promise.all([ctx.api(ctx.record),look?ctx.note.look():null]);
 let conn=null;try{conn=stored?.ciphertext?crypt(ctx.cfg.key,ctx.binding,stored.ciphertext,true):null;}catch{conn=null;}
 if(!conn?.token)return {conn:null,choice:{},access:ctx.note.view(null,stored,false)};
 // Each encrypted write has a fresh IV, so its hash names this exact grant. A new sign-in starts a new choice.
 const generation=crypto.createHash('sha256').update(stored.ciphertext).digest('hex').slice(0,32);
 const choiceKey=ctx.record+'.choice.'+generation;
 return {conn,stored,choiceKey,choice:await ctx.api(choiceKey)||{},access:ctx.note.view(noted,stored,true)};
}
function webflowClient(ctx,{conn:{token},stored}){
 let told=null;
 return async(path,method='GET',payload)=>{
  const r=await request(API+path,{method,headers:{Authorization:'Bearer '+token,Accept:'application/json',
   ...(payload?{'Content-Type':'application/json'}:{})},body:payload?JSON.stringify(payload):undefined})
   .catch(cause=>{throw Object.assign(live.busy('Webflow'),{cause});});
  // A clear refusal (status under 500) means nothing changed in Webflow. After anything else nobody knows.
  if(r.status===401){await ctx.note.ended(stored);throw Object.assign(new Plain(409,over('Webflow').error),{expired:true});}
  if(r.status===403)throw new Plain(409,'Webflow did not allow this. Nothing was changed. Connect Webflow again and allow what it asks for.');
  if(r.status===429||r.status===408||r.status>=500)throw Object.assign(live.busy('Webflow'),{status:r.status});
  if(r.status<200||r.status>=300)throw Object.assign(new Plain(409,'Webflow did not accept this. Nothing was changed.'),{upstream:r.status});
  await (told||=ctx.note.good());
  return r.data||{};
 };
}
async function readLog(ctx){const r=await ctx.api(ctx.paths.log);return Array.isArray(r?.entries)?r.entries:[];}
async function addLog(ctx,entry){
 await ctx.api(ctx.paths.log,{method:'PUT',body:{entries:[{...entry,on:new Date().toISOString()},...await readLog(ctx)].slice(0,LOG_SIZE)}});
}
// The receipts of page fixes, with the old words. Their list is the one that also holds the articles.
const fixRecords=ctx=>live.records(ctx.api,ctx.base,ctx.project,'webflow',{
 log:async()=>(await readLog(ctx)).map(e=>({...e,at:e.on})),
 remember:entry=>addLog(ctx,{...entry,text:(entry.kind==='undo'?'Put the old words back on ':'Changed the search words of ')+entry.page_url})});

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
   body:JSON.stringify({tool:'project_work',arguments:{project,operation,data}})}).catch(()=>{throw live.busy('Citebase');});
  if(r.status!==200||r.data?.ok!==true||!r.data.result?.result)throw new Plain(409,'Citebase could not read this project’s approved fixes. Try again.');
  return r.data.result.result;
 };
}
async function listFixes(ctx,webflow,site,work){
 const fixes=content.approvedFixes((await work('actions_list',{})).actions,ctx.website);
 const pages=fixes.length?await allPages(webflow,site.id):[];
 const log=await fixRecords(ctx).log(),open=live.undoable(log);
 return {fixes:fixes.map(f=>({...f,page_found:!!content.findPage(pages,f.page_url,ctx.website)})),
  sent:log.filter(e=>e.kind==='fix'&&open[e.action_id]?.at===e.at).map(({action_id,title,page_url,at})=>({action_id,title,page_url,at}))};
}
const writeWords=(webflow,id)=>async fields=>{
 const saved=await webflow('pages/'+id,'PUT',content.pageSettings(fields));
 return saved.seo||saved.openGraph?Object.fromEntries(fields.map(f=>[f.key,content.pageWords(saved,f)])):{};
};
const needsId=body=>{if(typeof body.action_id!=='string'||!/^(?:act|legacy)-[0-9a-f]{32}$/.test(body.action_id))throw new Plain(400,'Choose an approved fix.');};
// The look at an approved fix next to the page as it is now, and with send the change itself.
async function fixStep(ctx,body,webflow,site,work,send){
 needsId(body);
 const fix=content.approvedFixes((await work('actions_list',{})).actions,ctx.website).find(f=>f.id===body.action_id);
 if(!fix)throw new Plain(409,'This fix changed or is no longer approved. Review it again.');
 const records=fixRecords(ctx),[pages,receipt]=await Promise.all([allPages(webflow,site.id),records.receipt(fix.id)]);
 const page=content.findPage(pages,fix.page_url,ctx.website);
 if(!page||!ID.test(String(page.id)))throw new Plain(409,'Citebase could not find this page in your Webflow site. Check the page address.');
 return live.fix({app:'Webflow',item:fix,receipt,records,work,next:PUBLISH_NEXT,live:true,fields:content.pageFields(fix,page),
  shown:{title:page.seo?.title||page.title,description:page.seo?.description||undefined},
  old:Object.fromEntries((receipt?.fields||[]).map(f=>[f.key,content.pageWords(page,f)])),write:writeWords(webflow,page.id),
  extra:{page_id:page.id,site:site.id,title:fix.title,shown:{page_url:fix.page_url}}},body,send);
}
async function undoStep(ctx,body,webflow,site,work,send){
 needsId(body);
 const records=fixRecords(ctx),receipt=await records.receipt(body.action_id);
 live.canUndo('Webflow',receipt);
 if(receipt.site!==site.id)throw new Plain(409,'This change was made in another Webflow site. Choose that site to undo it.');
 const page=(await allPages(webflow,site.id)).find(p=>p?.id===receipt.page_id&&!p.archived);
 return live.undo({app:'Webflow',receipt,records,work,next:PUBLISH_NEXT,write:writeWords(webflow,receipt.page_id),
  page:page?{live:true,now:Object.fromEntries(receipt.fields.map(f=>[f.key,content.pageWords(page,f)]))}:null},body,send);
}

/* ---------- articles ---------- */
// Writes a claim first so a lost reply can never send the same version twice.
// The store has no compare-and-set, so a random claim is re-read: of two racing sends only the last writer continues.
async function claimed(ctx,receiptKey,receipt,send,refused){
 const claim=nonce();
 await ctx.api(receiptKey,{method:'PUT',body:{...receipt,status:'sending',claim}});
 if((await ctx.api(receiptKey))?.claim!==claim)throw new Plain(409,'This is being sent right now. Look again in a minute.');
 try{return await live.handOver('Webflow',send);}
 catch(error){
  if(error.more?.lost)await live.after(()=>ctx.api(receiptKey,{method:'PUT',body:{...receipt,status:'outcome_unknown'}}));
  else await live.after(()=>ctx.api(receiptKey,{method:'DELETE'}));
  throw error.upstream?new Plain(409,refused):error;
 }
}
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
const LOOK_FIRST='Citebase does not know yet if this article arrived. Choose Look in Webflow first.';
async function sendArticle(ctx,body,webflow,state){
 const a=await loadArticle(ctx,body.id);
 if(body.confirm!==true||body.version!==a.version)throw new Plain(409,'This article changed. Review it again.');
 if(a.approved_version!==a.version)throw new Plain(409,'Approve this article before sending it to Webflow.');
 const receiptKey=ctx.paths.receipt('article',a.id,a.version);
 const before=await ctx.api(receiptKey);
 if(before)throw new Plain(409,['sending','outcome_unknown'].includes(before.status)?LOOK_FIRST:'This version is already in Webflow.');
 const {site,collection,id}=await chosenCollection(ctx,state,webflow);
 const mapped=content.mapFields(collection,a);
 if(mapped.error)throw new Plain(409,mapped.error);
 const receipt={kind:'article',article_id:a.id,version:a.version,site:site.id,collection:id,on:new Date().toISOString()};
 // Always a draft: isDraft true keeps it off the live site until a separate publish.
 const item=await claimed(ctx,receiptKey,receipt,async()=>{
  const made=await webflow('collections/'+id+'/items','POST',{isArchived:false,isDraft:true,fieldData:mapped.fieldData});
  if(!ID.test(String(made?.id)))throw Error('Missing item');
  return made;
 },'Webflow refused this article. Check that its web address (slug) is not already used.');
 await live.after(()=>ctx.api(receiptKey,{method:'PUT',body:{...receipt,status:'draft_in_webflow',item_id:item.id}}));
 await live.after(()=>addLog(ctx,{kind:'article',text:'Created a draft post: '+a.title}));
 return {status:'draft_in_webflow',item_id:item.id,next:'Saved as a draft in Webflow. It is not live.'};
}
async function published(ctx,receiptKey,receipt,a){
 await ctx.api(receiptKey,{method:'PUT',body:{...receipt,status:'published',published_on:new Date().toISOString()}});
 await addLog(ctx,{kind:'publish',text:'Published: '+a.title});
}
// After an answer that got lost: looks for this very article in the collection, or whether it is live. Changes nothing in Webflow.
async function findArticle(ctx,body,webflow){
 const a=await loadArticle(ctx,body.id);
 if(body.version!==a.version)throw new Plain(409,'This article changed. Review it again.');
 const receiptKey=ctx.paths.receipt('article',a.id,a.version),receipt=await ctx.api(receiptKey);
 if(!receipt)return {found:false};
 if(receipt.status==='publish_unknown'){
  const item=await webflow('collections/'+receipt.collection+'/items/'+receipt.item_id);
  if(item.lastPublished){await published(ctx,receiptKey,receipt,a);return {found:true,status:'published'};}
  await ctx.api(receiptKey,{method:'PUT',body:{...receipt,status:'draft_in_webflow'}});
  return {found:true,status:'draft_in_webflow'};
 }
 if(!['sending','outcome_unknown'].includes(receipt.status))return {found:true,status:receipt.status};
 const since=Date.parse(receipt.on);
 if(receipt.status==='sending'&&Date.now()-since<SENDING_MS)throw new Plain(409,'This is being sent right now. Look again in a minute.');
 const items=(await webflow('collections/'+receipt.collection+'/items?slug='+encodeURIComponent(a.slug)+'&limit=10')).items;
 const item=(Array.isArray(items)?items:[]).find(i=>ID.test(String(i?.id))&&i.fieldData?.slug===a.slug&&live.same(i.fieldData?.name,a.title)&&!(Date.parse(i.createdOn)<since-CLOCK_MS));
 if(!item){await ctx.api(receiptKey,{method:'DELETE'});return {found:false};}
 const {claim,...kept}=receipt;
 await ctx.api(receiptKey,{method:'PUT',body:{...kept,status:'draft_in_webflow',item_id:item.id}});
 await live.after(()=>addLog(ctx,{kind:'article',text:'Created a draft post: '+a.title}));
 return {found:true,status:'draft_in_webflow'};
}
async function publishArticle(ctx,body,webflow,state){
 const a=await loadArticle(ctx,body.id);
 if(body.confirm!==true||body.publish_live!==true||body.version!==a.version)throw new Plain(400,'Confirm that you want this article live on your website.');
 const receiptKey=ctx.paths.receipt('article',a.id,a.version);
 const receipt=await ctx.api(receiptKey);
 if(receipt?.status==='publish_unknown')throw new Plain(409,'Citebase does not know yet if this article is live. Choose Look in Webflow first.');
 if(receipt?.status!=='draft_in_webflow'||!ID.test(String(receipt.item_id))||!ID.test(String(receipt.collection)))throw new Plain(409,'Send this approved article to Webflow as a draft first.');
 if(receipt.collection!==state.choice.collection||receipt.site!==state.choice.site)throw new Plain(409,'The Webflow site or blog collection changed. Check the draft in Webflow.');
 await requireSite(ctx,state,webflow);
 let r;
 try{r=await live.handOver('Webflow',()=>webflow('collections/'+receipt.collection+'/items/publish','POST',{itemIds:[receipt.item_id]}));}
 catch(error){if(error.more?.lost)await live.after(()=>ctx.api(receiptKey,{method:'PUT',body:{...receipt,status:'publish_unknown'}}));throw error;}
 if(!Array.isArray(r.publishedItemIds)||!r.publishedItemIds.includes(receipt.item_id))throw new Plain(409,'Webflow did not publish this article. Open it in Webflow to see why.');
 await live.after(()=>published(ctx,receiptKey,receipt,a));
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
 if(!['article_send','article_publish','article_find'].includes(body.action))return null;
 if(!state.conn)throw new Plain(409,'Connect your Webflow account first.');
 const webflow=webflowClient(ctx,state);
 if(body.action==='article_find')return findArticle(ctx,body,webflow);
 return body.action==='article_send'?sendArticle(ctx,body,webflow,state):publishArticle(ctx,body,webflow,state);
}

/* ---------- request router ---------- */
async function siteAction(ctx,body,state,access){
 const webflow=webflowClient(ctx,state);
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
 if(body.action==='fixes')return listFixes(ctx,webflow,site,work);
 if(['fix_look','send_fix'].includes(body.action))return fixStep(ctx,body,webflow,site,work,body.action==='send_fix');
 if(['undo_look','undo'].includes(body.action))return undoStep(ctx,body,webflow,site,work,body.action==='undo');
 throw new Plain(400,'Unknown request.');
}
async function handle(req,res,cfg,access){
 const body=readBody(req);
 const ctx=await projectContext(access,body.project,cfg);
 if(body.action==='connect')return connect(req,res,ctx);
 const state=await loadConnection(ctx,body.action==='status');
 if(body.action==='status'){
  const log=state.conn?await fixRecords(ctx).log():[];
  return {configured:true,connected:!!state.conn,...state.access,site:state.choice.site_label||null,collection:state.choice.collection_label||null,log:log.slice(0,10),undo:live.undoable(log)};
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
 const visit=req.method==='GET'?signIn.finish(req,res,{app:'webflow',key:Buffer.from(process.env.CITEBASE_WEBFLOW_TOKEN_KEY||'','base64')}):null;
 try{
  if(visit)return await callback(req,res,settings(),visit);
  if(req.method!=='POST'||!trustedPost(req))return json(403,{error:'Open your Citebase dashboard.'});
  const access=actorCredential(req);
  if(!access)return json(401,{error:'Sign in again.'});
  const cfg=settings();
  if(!cfg){
   let action=null;
   try{action=readBody(req).action;}catch{action=null;}
   return json(action==='status'?200:503,{configured:false,error:'Webflow connections are not switched on for this Citebase website yet.'});
  }
  return json(200,await handle(req,res,cfg,access));
 }catch(error){
  if(visit)return visit.fail(error);
  if(error?.store)return json(error.status,{error:error.message,store:error.store});
  if(error instanceof Plain)return json(error.status,{error:error.message,expired:error.expired});
  if(error instanceof live.Halt)return json([408,429].includes(error.status)?503:error.status,{error:error.message,...error.more});
  const busy=live.busy('Citebase');
  return json(busy.status,{error:busy.message});
 }
};
module.exports.SCOPES=SCOPES;
