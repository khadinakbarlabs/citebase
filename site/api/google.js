'use strict';
const crypto=require('node:crypto');
const {trustedPost,actorCredential,googleCallbackCredential}=require('./session');
const {projectStorage,apifyStorage,NOT_RESTRICTED}=require('./actor');
const {dispatch}=require('./_lib/google-mail');
const mail=require('./_lib/mail-send');
const reporting=require('./_lib/google-reporting');
const {pageFilter}=reporting;
const analytics=require('./_lib/google-analytics');
const {saveMonths,savedKeys}=require('./_lib/google-months');
const business=require('./_lib/google-business');
// Each service has its own Google consent. Business Profile stays off until Google approves API access for the Cloud project.
const scopes={...reporting.scopes,gbp:business.scope};
const gbpEnabled=()=>process.env.CITEBASE_GOOGLE_GBP_ENABLED==='1';
const {indexReport}=require('./_lib/google-indexing');
const sheets=require('./_lib/google-sheets');
const {docsAction}=require('./_lib/google-docs');
const {busy,client,passing,plainly,twice,nothingChanged}=require('./_lib/google-busy');
const signIn=require('./_lib/connect-return');
const access_=require('./_lib/access');
const nonce=()=>crypto.randomBytes(32).toString('base64url');
const tokenUrl='https://oauth2.googleapis.com/token';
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
 // A Citebase input error (400) carries a plain message for the user; read it instead of failing blind.
 if(!res.ok&&!(readError&&res.status===400)){
  const code=readCode?await access_.codeOf(res):await res.body?.cancel();
  throw Object.assign(Error('Upstream unavailable'),{status:res.status,code});
 }
 const chunks=[];let size=0;
 for await(const chunk of res.body){
  size+=chunk.byteLength;
  if(size>4*1024*1024)throw Error('Reply too large');
  chunks.push(chunk);
 }
 return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
module.exports=async function(req,res){
 res.setHeader('Cache-Control','private, no-store');
 res.setHeader('Referrer-Policy','no-referrer');
 const json=(status,data)=>{res.statusCode=status;res.setHeader('Content-Type','application/json');res.end(JSON.stringify(data));};
 const key=Buffer.from(process.env.CITEBASE_GOOGLE_TOKEN_KEY||'','base64');
 // A GET is the browser coming back from Google. It always gets a page: stop() sends it to Connections with one word.
 const callback=req.method==='GET',visit=callback?signIn.finish(req,res,{app:'google',key}):null;
 const stop=(reason,status,data)=>callback?visit.back(reason):json(status,data);
 try{
  if(!callback && (req.method!=='POST'||!trustedPost(req)))return json(403,{error:'Open your Citebase dashboard.'});
  if(callback&&!visit.flow)return visit.back(visit.reason);
  const access=callback?await googleCallbackCredential(req,res):actorCredential(req);
  if(!access)return stop('signed-out',401,{error:'Sign in again.'});
  const client_id=process.env.CITEBASE_GOOGLE_CLIENT_ID, client_secret=process.env.CITEBASE_GOOGLE_CLIENT_SECRET;
  const redirect_uri=process.env.CITEBASE_GOOGLE_REDIRECT_URI;
  if(!callback && (Number(req.headers['content-length'])>262144||Buffer.byteLength(typeof req.body==='string'?req.body:JSON.stringify(req.body||{}))>262144))return json(413,{error:'Request too large.'});
  const body=callback?{}:typeof req.body==='string'?JSON.parse(req.body):req.body||{};
  const disabled=!client_id||!client_secret||key.length!==32||!redirect_uri;
  if(disabled)return stop('failed',body.action==='status'?200:503,{configured:false,error:'Google connections are unavailable on this deployment.'});
  const redirect=new URL(redirect_uri);
  if(redirect.protocol!=='https:'||!['/api/google','/api/google/'].includes(redirect.pathname)||redirect.href!==redirect.origin+redirect.pathname)throw Error('Configuration');
  const flow=visit?.flow,code=visit?.query.get('code');
  if(callback&&(!code||code.length>4096))return visit.back('failed');
  const {project,service}=flow||body;
  if(!Object.hasOwn(scopes,service)||!(/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/).test(project))return stop('failed',400,{error:'Choose a saved project and service.'});
  if(service==='gbp'&&!gbpEnabled())return stop('failed',body.action==='status'?200:503,{configured:false,error:'Google Business Profile is not switched on for this Citebase website yet.'});
  const api=(path,opts)=>apifyStorage(access,path,opts);
  const store=await projectStorage('dashboard_storage_review',{project},api);
  if(store.access!=='RESTRICTED')return stop('store',409,NOT_RESTRICTED);
  const base='key-value-stores/'+store.id+'/records/';
  const meta=await api(base+'p.'+project+'.meta');
  const site=meta?.brand?.site||meta?.brand?.domain;
  if(!site) return stop('failed',409,{error:'Save the project website first.'});
  const binding=store.id+'|'+project+'|'+service;
  const record=base+'oauth.google.'+project+'.'+service;
  const note=access_.notes(api,record);
  const grant=params=>request(tokenUrl,{method:'POST',readCode:true,body:new URLSearchParams({client_id,client_secret,...params})});
  const save=value=>api(record,{method:'PUT',body:{ciphertext:crypt(key,binding,value)}});
  if(callback){
   if(binding!==flow.binding)return visit.back('account');
   const reply=await grant({grant_type:'authorization_code',code,redirect_uri,code_verifier:flow.verifier}).catch(signIn.fromProvider);
   if(!reply.scope?.split(' ').includes(scopes[service]))return visit.back('access');
   if(!reply.refresh_token)return visit.back('failed');
   await save({refresh:reply.refresh_token,property:null});
   await note.began();
   const back=['connections','search','overview'].includes(flow.back)?'/'+flow.back:service==='gmail'?'/outreach':service==='docs'?'/connections':'/setup';
   res.statusCode=303;res.setHeader('Location',redirect.origin+'/app/#/p/'+project+back);return res.end();
  }
  if(body.action==='connect'){
   const verifier=nonce();
   const back=['connections','search','overview'].includes(body.return_to)?body.return_to:null;
   const state=signIn.start(req,res,{app:'google',card:service,key,flow:{binding,service,project,verifier,back}});
   const params=new URLSearchParams({client_id,redirect_uri,response_type:'code',scope:scopes[service],state,code_challenge:crypto.createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'S256',access_type:'offline',prompt:'consent'});
   return json(200,{url:'https://accounts.google.com/o/oauth2/v2/auth?'+params});
  }
  const [stored,noted]=await Promise.all([api(record),body.action==='status'?note.look():null]);
  // A sign-in sealed for another store or with an older key cannot be opened: the same as none, so it can be connected again.
  let conn=null;try{conn=stored?.ciphertext?crypt(key,binding,stored.ciphertext,true):null;}catch{conn=null;}
  // Each encrypted credential write has a fresh IV. Its fingerprint also identifies pre-generation grants.
  const generation=conn?.refresh?crypto.createHash('sha256').update(stored.ciphertext).digest('hex'):null;
  const selectionRecord=record+'.property.'+generation;
  const selectedProperty=async()=>generation?(await api(selectionRecord))?.property||conn.property||null:null;
  const requireActive=async()=>{
   if(!generation||(await api(record))?.ciphertext!==stored.ciphertext){
    const error=new Error('Google connection changed. Review the current connection.');error.code='GRANT_CHANGED';throw error;
   }
  };
  const lastImportKey=selectionRecord+'.last-import';
  const sheetRecord=base+'p.'+project+'.sheets-export';
  if(body.action==='status'&&service==='sheets'){
   const saved=conn?.refresh?await api(sheetRecord):null;
   return json(200,{configured:true,connected:!!conn?.refresh,...note.view(noted,stored,!!conn?.refresh),sheet:sheets.ID.test(saved?.spreadsheetId||'')?{url:sheets.urlOf(saved.spreadsheetId),exported_at:saved.exported_at}:null});
  }
  if(body.action==='status'){
   const picked=generation?await api(selectionRecord):null;
   const property=generation?picked?.property||conn.property||null:null;
   const last=property && service!=='gmail'?await api(lastImportKey):null;
   // The name shown in the chooser when this property was picked, so the card can say it instead of an id.
   const property_label=property&&picked?.property===property&&typeof picked.label==='string'?picked.label.slice(0,200):null;
   return json(200,{configured:true,connected:!!conn?.refresh,...note.view(noted,stored,!!conn?.refresh),property,property_label,last_import:last?.property===property?last:null});
  }
  if(body.action==='disconnect'){await save({});return json(200,{disconnected:true,googlePermissionRevoked:false});}
  if(!conn?.refresh)return json(409,{error:'Connect your Google account.'});
  // Google answers 400 or 401 when the saved sign-in was removed or ran out: say so and remember it, so the page can offer
  // "Sign in again".
  const token=await grant({grant_type:'refresh_token',refresh_token:conn.refresh}).catch(error=>{
   if(access_.isRefusal(error))return null;
   if(service==='docs'||service==='sheets')return {unreachable:true};
   throw error;
  });
  if(token?.unreachable)return json(503,{error:busy('Google')});
  if(!token){await note.ended(stored);return json(409,access_.over('Google'));}
  if(!token.access_token)throw Error('Grant expired');
  await note.good();
  const google=(url,payload)=>request(url,{method:payload?'POST':'GET',headers:{Authorization:'Bearer '+token.access_token,'Content-Type':'application/json'},body:payload?JSON.stringify(payload):undefined});
  // Docs and Sheets: what went wrong as one sentence for the person, and what the page can offer next.
  const refused=async problem=>{
   const error=plainly(problem),{status=409,expired,gone,unsure,look,google_doc}=error;
   if(expired)await note.ended(stored);
   return json(error.userMessage?status:409,{error:error.userMessage||error.message,expired,gone,unsure,look,google_doc});
  };
  if(service==='sheets'){
   if(body.action!=='export'||!token.scope?.split(' ').includes(scopes.sheets))return json(403,{error:'Reconnect Google Sheets and allow Citebase to create its spreadsheet.'});
   const credential='Bearer '+access;
   const citebase=async(tool,args)=>{
    const reply=await request('https://khadinakbar--citebase.apify.actor/run',{method:'POST',timeout:100000,headers:{'Content-Type':'application/json','X-Apify-Authorization':credential,'X-Citebase-Authorization':credential},body:JSON.stringify({tool,arguments:args})});
    if(reply.ok!==true||!reply.result)throw Error('Project data unavailable');
    return reply.result;
   };
   const latest=async kind=>{
    const prefix='p.'+project+'.google.'+kind+'.';let start='',last=null;
    for(let page=0;page<5;page++){
     const listed=await api('key-value-stores/'+store.id+'/keys?'+new URLSearchParams({prefix,limit:'1000',...(start?{exclusiveStartKey:start}:{})}));
     const items=(listed?.items||[]).map(i=>i.key).filter(k=>/^\d{4}-\d{2}-\d{2}$/.test(k.slice(prefix.length)));
     if(items.length)last=items[items.length-1];
     if(!listed?.isTruncated||!listed.nextExclusiveStartKey)break;
     start=listed.nextExclusiveStartKey;
    }
    return last?api(base+last):null;
   };
   const settle=load=>twice(load).catch(error=>error instanceof Error?error:Error('Unavailable'));
   const [history,gsc,ga4,plan,prospects]=await Promise.all([settle(()=>citebase('get_history',{project})),settle(()=>latest('gsc')),settle(()=>latest('ga4')),
    settle(()=>citebase('project_work',{project,operation:'seo_plan',data:{}}).then(r=>r.result)),
    settle(()=>citebase('project_work',{project,operation:'prospects_list',data:{}}).then(r=>r.result))]);
   try{
    if([history,plan,prospects].every(part=>part instanceof Error))throw nothingChanged('Citebase');  // the last export stays as it is
    await requireActive();
    const before=await twice(()=>api(sheetRecord)).catch(()=>{throw nothingChanged('Citebase');}),keep=(spreadsheetId,exported_at)=>api(sheetRecord,{method:'PUT',body:{spreadsheetId,exported_at}});
    const done=await sheets.exportSheet(client(token.access_token),{title:sheets.sheetTitle(site),tabs:sheets.buildTabs({history,gsc,ga4,plan,prospects,contacts:body.contacts===true}),
     savedId:before?.spreadsheetId,made:id=>keep(id,null)});
    const exported_at=new Date().toISOString();
    await twice(()=>keep(done.spreadsheetId,exported_at)).catch(()=>{});  // the sheet is filled and its link is saved: only the date would be missing
    return json(200,{url:done.url,created:done.created,tabs:done.tabs,exported_at});
   }catch(problem){return refused(problem);}
  }
  const credential='Bearer '+access;
  const work=async(operation,data)=>{
   await requireActive();
   const response=await request('https://khadinakbar--citebase.apify.actor/run',{method:'POST',readError:true,headers:{'Content-Type':'application/json','X-Apify-Authorization':credential,'X-Citebase-Authorization':credential},body:JSON.stringify({tool:'project_work',arguments:{project,operation,data}})});
   if(response.ok!==true||!response.result?.result){
    const error=Error('Draft unavailable');
    if(typeof response.error==='string'&&response.error.length<300)error.userMessage=response.error;
    throw error;
   }
   return response.result.result;
  };
  if(service==='docs'){
   if(!token.scope?.split(' ').includes(scopes.docs))return json(403,{error:'Reconnect Google Docs and allow Citebase to make its own docs.'});
   try{return json(200,await docsAction(body,{work,google:client(token.access_token),requireActive}));}
   catch(problem){return refused(problem);}
  }
  if(service==='gmail'){
   if(body.action!=='send'||!token.scope?.split(' ').includes(scopes.gmail))return json(403,{error:'Reconnect Gmail and approve sending this saved draft.'});
   let outcome;
   try{
    outcome=await dispatch(body.draft,{work,send:async payload=>{
      // A connection that changed is found out before anything leaves.
      await requireActive().catch(error=>{throw Object.assign(error,{notSent:true});});
      return google('https://gmail.googleapis.com/gmail/v1/users/me/messages/send',payload);},
     save:receipt=>api(base+'p.'+project+'.gmail-receipt.'+receipt.claimId,{method:'PUT',body:receipt}),
     refuse:refusal=>api(base+'p.'+project+'.gmail-refusal.'+refusal.claimId,{method:'PUT',body:refusal})});
   }catch(error){return json(...mail.trouble(error));}
   return json(...mail.reply(outcome));
  }
  // Every question to Google below comes before anything is saved, so its own no, or no answer, is said as it is.
  const asked=(url,payload)=>google(url,payload).catch(error=>{throw Object.assign(error,{asked:true});});
  const search=body.action==='properties'&&body.search!==undefined?body.search:'';
  if(typeof search!=='string'||search.length>100)return json(400,{error:'Search with a shorter name.'});
  // A long list is read only to choose from it. The chosen Analytics property is asked for by itself.
  const only=service==='ga4'&&body.action!=='properties'?await analytics.find(asked,site,body.action==='select'?body.property:await selectedProperty()):undefined;
  const found=only!==undefined?{choices:only?[only]:[]}:service==='gbp'?await business.scan(asked,site):await reporting.scan(service,asked,site,{search:search.trim()}),choices=found.choices;
  await requireActive();
  if(body.action==='properties')return json(200,{choices:choices.map(({id,label,other})=>({id,label,...(other?{other}:{})})),
   website:found.website,checked:found.checked,unverified:found.unverified,others:found.others,rest:found.rest||[],...(found.total===undefined?{}:{total:found.total,unseen:found.unseen})});
  const property=body.action==='select'?body.property:await selectedProperty();
  const selected=choices.find(p=>p.id===property);
  if(!selected)return json(409,{error:'Select an accessible property for this project.'});
  if(body.action==='select'){await api(selectionRecord,{method:'PUT',body:{property,label:String(selected.label||property).slice(0,200)}});await requireActive();return json(200,{property});}
  if(body.action==='inspect'){
   if(service!=='gsc')return json(400,{error:'Indexing checks use Search Console.'});
   const result=await indexReport(property,asked,new URL(site.includes('://')?site:'https://'+site));
   await requireActive();
   const observed_at=new Date().toISOString().slice(0,10);
   await api(base+'p.'+project+'.google.gsc-index.'+observed_at,{method:'PUT',body:{service:'gsc',source:'Google Search Console URL Inspection',website:site,property,observed_at,...result}});
   const {rows,...summary}=result;
   return json(200,{...summary,observed_at,not_indexed:rows.filter(r=>!r.indexed&&r.verdict!=='UNKNOWN').slice(0,15)});
  }
  if(body.action!=='sync')return json(400,{error:'Unknown action.'});
  const {observations,extra,summary:profileSummary,...summary}=service==='gbp'?await business.report(property,asked,site)
   :await reporting.report(service,property,asked,site,selected.streams);
  await requireActive();
  if(await selectedProperty()!==property)return json(409,{error:'Selected property changed. Review the connection.'});
  const source={gsc:'Google Search Console',ga4:'Google Analytics 4',gbp:'Google Business Profile'}[service];
  const evidence={service,source,website:site,property,start_date:summary.startDate,end_date:summary.endDate,
   observed_at:new Date().toISOString().slice(0,10),count:summary.count};
  const snapshotKey=base+'p.'+project+'.google.'+service+'.'+summary.endDate;
  // A self-contained dated record also records a legitimate empty report for this exact site.
  await api(snapshotKey,{method:'PUT',body:{...evidence,...(extra||{}),rows:observations}});
  await api(lastImportKey,{method:'PUT',body:profileSummary?{...evidence,summary:profileSummary}:evidence});
  // Whole months are kept in the project, so history outlives the 16 months Google keeps. Never blocks the sync.
  let months=null;
  if(service==='gsc'){
   try{
    await requireActive();
    months=await saveMonths({id:property,google,filter:pageFilter(site),site,property,project,
     list:prefix=>savedKeys(api,store.id,prefix),put:(k,v)=>api(base+k,{method:'PUT',body:v})});
   }catch(error){if(error?.code==='GRANT_CHANGED')throw error;months=null;}
  }
  return json(200,{...summary,property,saved:summary.count>0,...(months?{months_kept:months.kept,months_saved:months.saved}:{})});
 }catch(error){
  if(callback)return visit.fail(error);
  if(error?.store)return json(error.status,{error:error.message,store:error.store});
  if(error?.code==='GRANT_CHANGED')return json(409,{error:error.message});
  if(error?.asked&&passing(error))return json(503,{error:busy('Google')});
  if(error?.asked&&error.status===403)return json(409,{error:'Google did not allow this. Nothing was changed. Check that this Google account can still open it, then try again.'});
  return json(400,{error:'Could not confirm this Google operation. Check project history before retrying an import, or reconnect Google.'});}
};
