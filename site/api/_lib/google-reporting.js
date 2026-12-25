'use strict';
const scopes={gmail:'https://www.googleapis.com/auth/gmail.send',gsc:'https://www.googleapis.com/auth/webmasters.readonly',ga4:'https://www.googleapis.com/auth/analytics.readonly',
 // Non-sensitive: only the spreadsheets Citebase itself creates (Export to Google Sheets).
 sheets:'https://www.googleapis.com/auth/drive.file',
 docs:'https://www.googleapis.com/auth/drive.file'};
function siteUrl(site){
 const url=new URL(site.includes('://')?site:'https://'+site);
 if(!['https:','http:'].includes(url.protocol)||url.username||url.password)throw Error('Invalid website');
 return url;
}
function pathOf(url){return url.pathname.replace(/\/+$/,'');}
// To its owner "www." and http or https are one website. Google keeps them apart, so every rule here takes both.
const bareHost=url=>url.hostname.replace(/^www\./,'');
const hostsOf=url=>[bareHost(url),'www.'+bareHost(url)];
function ancestor(prefix,site){
 return /^https?:$/.test(prefix.protocol) && bareHost(prefix)===bareHost(site) && prefix.port===site.port && (pathOf(prefix)===pathOf(site)||site.pathname.startsWith(pathOf(prefix)+'/'));
}
const escapeRegex=value=>Array.from(value,c=>'\\^$.*+?()[]{}|'.includes(c)?'\\'+c:c).join('');
function covers(property,site){
 try{
  const url=siteUrl(site);
  if(property.startsWith('sc-domain:')){
   const domain=property.slice(10).toLowerCase();
   return hostsOf(url).some(host=>host===domain||host.endsWith('.'+domain));
  }
  const prefix=new URL(property);
  return ancestor(prefix,url);
 }catch{return false;}
}
// Shown only to the signed-in owner of the grant, so an empty result can explain itself.
const MAX_OTHERS=5;
// The picker lists what else the account holds, never selectable: names only, no ids.
const MAX_REST=100;
function website(site){const url=siteUrl(site);return url.host+pathOf(url);}
async function scan(service,api,site){
 if(service==='gsc'){
  const data=await api('https://www.googleapis.com/webmasters/v3/sites');
  const entries=data.siteEntry||[];
  // Best first: a domain property holds every address of the site, then comes the one for the saved address itself.
  // An address property counts exactly its own spelling, so one for another spelling can be empty: it is marked `other`.
  const rank=p=>p.siteUrl.startsWith('sc-domain:')?0:new URL(p.siteUrl).origin===siteUrl(site).origin?1:2;
  const matching=entries.filter(p=>covers(p.siteUrl,site)).sort((a,b)=>rank(a)-rank(b));
  return {website:website(site),checked:entries.length,
   choices:matching.filter(p=>p.permissionLevel!=='siteUnverifiedUser').map(p=>({id:p.siteUrl,label:p.siteUrl,...(rank(p)===2?{other:true}:{})})),
   unverified:matching.filter(p=>p.permissionLevel==='siteUnverifiedUser').map(p=>p.siteUrl).slice(0,MAX_OTHERS),
   others:entries.filter(p=>!covers(p.siteUrl,site)&&p.permissionLevel!=='siteUnverifiedUser').map(p=>p.siteUrl).slice(0,MAX_OTHERS),
   rest:[...matching.filter(p=>p.permissionLevel==='siteUnverifiedUser').map(p=>({label:p.siteUrl,why:'unverified'})),
    ...entries.filter(p=>!covers(p.siteUrl,site)&&p.permissionLevel!=='siteUnverifiedUser').map(p=>({label:p.siteUrl,why:'other'}))].slice(0,MAX_REST)};
 }
 const others=new Set(),rest=[];
 const list=[]; let cursor='', inspected=0, pages=0;
 do{
  if(++pages>100)throw Error('Account list too large');
  const data=await api('https://analyticsadmin.googleapis.com/v1beta/accountSummaries?'+new URLSearchParams({pageSize:'200',pageToken:cursor}));
  for(const account of data.accountSummaries||[])for(const p of account.propertySummaries||[]){
   if(++inspected>200)throw Error('Too many accessible properties');
   if(!/^properties\/\d+$/.test(p.property))continue;
   const streams=[];
   let page='',streamPages=0;
   do{
    if(++streamPages>100)throw Error('Stream list too large');
    const reply=await api('https://analyticsadmin.googleapis.com/v1beta/'+p.property+'/dataStreams?'+new URLSearchParams({pageSize:'200',pageToken:page}));
    for(const stream of reply.dataStreams||[]){
     const parts=(stream.name||'').split('/dataStreams/');
     if(parts[0]!==p.property||!/^\d+$/.test(parts[1])||stream.type!=='WEB_DATA_STREAM')continue;
     const uri=stream.webStreamData?.defaultUri;
     if(uri && covers(uri,site))streams.push(parts[1]);
     else if(uri && others.size<MAX_OTHERS)others.add(uri);
    }
    page=reply.nextPageToken;
   }while(page);
   if(streams.length)list.push({id:p.property,label:p.displayName+' ('+p.property+')',streams});
   else if(rest.length<MAX_REST)rest.push({label:String(p.displayName||p.property).slice(0,200),why:'other'});
  }
  cursor=data.nextPageToken;
  if(cursor && list.length>5000)throw Error('Property list too large');
 }while(cursor);
 return {website:website(site),checked:inspected,choices:list,unverified:[],others:[...others],rest};
}
async function properties(service,api,site){return (await scan(service,api,site)).choices;}
// Search Console: one 28-day window plus the equal window before it, each split by
// query, day, page, country and device. Every list is bounded so a record stays small.
const LIMITS={query:1000,date:40,page:100,country:30,device:5};
const PREVIOUS_LIMITS={query:1000,date:40,page:100};
const round=(value,places)=>typeof value==='number'&&Number.isFinite(value)?Number(value.toFixed(places)):null;
function measure(row,name){
 return {[name]:row.keys[0],clicks:row.clicks,impressions:row.impressions,position:round(row.position,2)};
}
function totalsOf(days){
 const clicks=days.reduce((n,d)=>n+(d.clicks||0),0),impressions=days.reduce((n,d)=>n+(d.impressions||0),0);
 const weighted=days.reduce((n,d)=>n+(typeof d.position==='number'?d.position*(d.impressions||0):0),0);
 return {clicks,impressions,ctr:impressions?round(clicks/impressions,4):null,position:impressions?round(weighted/impressions,2):null};
}
async function searchWindow(id,api,filter,startDate,endDate,limits){
 const names=Object.keys(limits);
 const replies=await Promise.all(names.map(dimension=>api('https://www.googleapis.com/webmasters/v3/sites/'+encodeURIComponent(id)+'/searchAnalytics/query',
  {startDate,endDate,dimensions:[dimension],dimensionFilterGroups:[filter],rowLimit:limits[dimension],dataState:'final'})));
 const out={};
 names.forEach((dimension,i)=>{
  out[dimension]=(replies[i].rows||[]).slice(0,limits[dimension]).map(r=>measure(r,dimension==='query'?'term':dimension));
 });
 out.date.sort((a,b)=>a.date<b.date?-1:a.date>b.date?1:0);
 return out;
}
// Up to 16 months of daily totals (all Search Console keeps), summed by month: enough to see a trend and
// to compare a drop with the same month last year.
const HISTORY_DAYS=486;
async function monthlyHistory(id,api,filter,day){
 const reply=await api('https://www.googleapis.com/webmasters/v3/sites/'+encodeURIComponent(id)+'/searchAnalytics/query',
  {startDate:day(HISTORY_DAYS),endDate:day(3),dimensions:['date'],dimensionFilterGroups:[filter],rowLimit:HISTORY_DAYS,dataState:'final'});
 const months={};
 for(const r of reply.rows||[]){
  const m=r.keys[0].slice(0,7),b=months[m]||(months[m]={month:m,clicks:0,impressions:0,weighted:0,days:0});
  b.clicks+=r.clicks||0;b.impressions+=r.impressions||0;b.weighted+=(r.position||0)*(r.impressions||0);b.days+=1;
 }
 return Object.values(months).sort((a,b)=>a.month<b.month?-1:1).map(({weighted,...b})=>({...b,
  position:b.impressions?round(weighted/b.impressions,2):null}));
}
// Page and search together: which page Google shows for which search. This is what keyword-to-page
// work and "near page one" lists need; the single-dimension lists cannot join them.
const PAIR_LIMIT=2000;
async function pagePairs(id,api,filter,startDate,endDate){
 const reply=await api('https://www.googleapis.com/webmasters/v3/sites/'+encodeURIComponent(id)+'/searchAnalytics/query',
  {startDate,endDate,dimensions:['page','query'],dimensionFilterGroups:[filter],rowLimit:PAIR_LIMIT,dataState:'final'});
 return (reply.rows||[]).slice(0,PAIR_LIMIT).map(r=>({page:r.keys[0],term:r.keys[1],clicks:r.clicks,
  impressions:r.impressions,position:round(r.position,2)}));
}
// Only pages on the project's website (and under its path, when it has one).
function pageFilter(site){
 const url=siteUrl(site),own=bareHost(url)+(url.port?':'+url.port:'')+pathOf(url);
 return {filters:[{dimension:'page',operator:'includingRegex',expression:'^https?://(www\\.)?'+escapeRegex(own)+'(/|[?#]|$)'}]};
}
async function searchReport(id,api,site,day){
 const filter=pageFilter(site);
 const startDate=day(30),endDate=day(3),previousStart=day(58),previousEnd=day(31);
 const [now,before]=await Promise.all([searchWindow(id,api,filter,startDate,endDate,LIMITS),
  searchWindow(id,api,filter,previousStart,previousEnd,PREVIOUS_LIMITS)]);
 const [pairs,history]=await Promise.all([pagePairs(id,api,filter,startDate,endDate).catch(()=>null),
  monthlyHistory(id,api,filter,day).catch(()=>null)]);
 const extra={totals:totalsOf(now.date),daily:now.date,pages:now.page,countries:now.country,devices:now.device,
  ...(pairs?{page_queries:pairs}:{}),...(history?{history_monthly:history}:{}),
  previous:{start_date:previousStart,end_date:previousEnd,totals:totalsOf(before.date),daily:before.date,rows:before.query,pages:before.page}};
 return {startDate,endDate,count:now.query.length,observations:now.query,extra,
  measure:'Up to 1,000 Google Search queries by clicks, with daily totals, pages, countries, devices, up to 2,000 page and search pairs and the previous 28 days'};
}
async function report(service,id,api,site,streams){
 const url=siteUrl(site),path=escapeRegex(pathOf(url));
 const day=offset=>new Date(Date.now()-offset*86400000).toISOString().slice(0,10);
 const startDate=day(30),endDate=day(3);
 if(service==='gsc')return searchReport(id,api,site,day);
 const host=url.hostname;
 if(!streams?.length||url.port)throw Error('Cannot establish exact Analytics stream');
 const filters=[{fieldName:'hostName',inListFilter:{values:hostsOf(url),caseSensitive:false}},
  {fieldName:'pagePath',stringFilter:{matchType:'FULL_REGEXP',value:'^'+path+'(/.*|$)',caseSensitive:true}},
  {fieldName:'streamId',inListFilter:{values:streams}}];
 const data=await api('https://analyticsdata.googleapis.com/v1beta/'+id+':runReport',{dateRanges:[{startDate,endDate}],dimensions:[{name:'sessionSource'}],metrics:[{name:'sessions'}],dimensionFilter:{andGroup:{expressions:filters.map(filter=>({filter}))}},limit:'5000'});
 const rows=data.rows||[];
 if(rows.length!==(data.rowCount||0))throw Error('Partial report');
 const observations=rows.map(r=>({source:r.dimensionValues[0].value,sessions:Number(r.metricValues[0].value)}));
 return {startDate,endDate,count:rows.length,observations,measure:'Sessions by source on '+host};
}
module.exports={scopes,covers,scan,properties,report,pageFilter};
