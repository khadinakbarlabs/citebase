'use strict';
// Google Business Profile: read-only import for local businesses.
// Finds the profile whose website matches the project, then reads its details, the last 28 days of
// performance, top search words and reviews. Uses the business.manage grant the owner gave; it never writes.
const scope='https://www.googleapis.com/auth/business.manage';
const ACCOUNTS='https://mybusinessaccountmanagement.googleapis.com/v1/accounts';
const INFO='https://mybusinessbusinessinformation.googleapis.com/v1/';
const PERFORMANCE='https://businessprofileperformance.googleapis.com/v1/';
// Reviews come from the Business Profile Reviews API. It names a location without its account.
const REVIEWS='https://businessprofilereviews.googleapis.com/v1alpha/';
const READ_MASK='name,title,storefrontAddress,phoneNumbers,websiteUri,categories,regularHours,profile,metadata,openInfo';
const MAX_ACCOUNT_PAGES=5, MAX_LOCATION_PAGES=5, MAX_LOCATIONS=300, MAX_OTHERS=5, MAX_REST=100;
const MAX_REVIEW_PAGES=2, LATEST_REVIEWS=10, MAX_KEYWORDS=30, TEXT_LIMIT=1000;
const METRICS={views_search_desktop:'BUSINESS_IMPRESSIONS_DESKTOP_SEARCH',views_search_mobile:'BUSINESS_IMPRESSIONS_MOBILE_SEARCH',
 views_maps_desktop:'BUSINESS_IMPRESSIONS_DESKTOP_MAPS',views_maps_mobile:'BUSINESS_IMPRESSIONS_MOBILE_MAPS',
 calls:'CALL_CLICKS',website_clicks:'WEBSITE_CLICKS',direction_requests:'BUSINESS_DIRECTION_REQUESTS'};
const STARS={ONE:1,TWO:2,THREE:3,FOUR:4,FIVE:5};
const MIN_STARS=1, MAX_STARS=5;
// Google sends a whole number from 1 to 5. The older word form (ONE to FIVE) is still read.
const stars=value=>Number.isInteger(value)&&value>=MIN_STARS&&value<=MAX_STARS?value:(typeof value==='string'&&Object.hasOwn(STARS,value)?STARS[value]:null);
// A reply Google rejected never went live, so the review still waits for an answer.
const liveReply=reply=>reply?.comment&&reply.reviewReplyState!=='REJECTED'?reply.comment:null;
const ID=/^accounts\/(\d{1,30})\/locations\/(\d{1,30})$/;

const bare=host=>String(host||'').toLowerCase().replace(/^www\./,'');
function hostOf(raw){
 try{const url=new URL(String(raw).includes('://')?raw:'https://'+raw);return ['https:','http:'].includes(url.protocol)?bare(url.hostname):null;}
 catch{return null;}
}
// A profile belongs to the project when its website is on the same host, give or take "www.".
function matches(websiteUri,site){const a=hostOf(websiteUri),b=hostOf(site);return Boolean(websiteUri&&a&&b&&a===b);}
const text=(value,limit=TEXT_LIMIT)=>typeof value==='string'?value.trim().slice(0,limit):'';
function address(a){
 if(!a)return '';
 return [...(a.addressLines||[]),a.locality,a.administrativeArea,a.postalCode].filter(x=>typeof x==='string'&&x).join(', ').slice(0,300);
}
function profileOf(loc){
 const cat=loc.categories||{};
 return {name:text(loc.title,200),category:text(cat.primaryCategory?.displayName,120),
  additional_categories:(cat.additionalCategories||[]).map(c=>text(c.displayName,120)).filter(Boolean).slice(0,10),
  address:address(loc.storefrontAddress),phone:text(loc.phoneNumbers?.primaryPhone,40),website:text(loc.websiteUri,300),
  hours_days:new Set((loc.regularHours?.periods||[]).map(p=>p.openDay).filter(Boolean)).size,
  description:text(loc.profile?.description,750),maps_url:text(loc.metadata?.mapsUri,300),
  open_status:text(loc.openInfo?.status,40)||null};
}
// Missing or thin fields, each with a plain fix the owner can make in Google Business Profile.
function completeness(p){
 const checks=[
  ['category',Boolean(p.category),'Pick the main category that best describes your business.'],
  ['address',Boolean(p.address),'Add your address, or the area you serve if customers do not visit you.'],
  ['phone',Boolean(p.phone),'Add a phone number so people can call you straight from Google.'],
  ['website',Boolean(p.website),'Add your website address so people can click through to it.'],
  ['hours',p.hours_days>0,'Add your opening hours so Google can show when you are open.'],
  ['description',p.description.length>=250,p.description?'Make your description longer (aim for 250+ characters): say what you do, where, and for whom.'
   :'Write a description: say what you do, where, and for whom (250+ characters).'],
  ['more_categories',p.additional_categories.length>0,'Add one or two extra categories for other services you offer.']];
 const missing=checks.filter(c=>!c[1]).map(([field,,fix])=>({field,fix}));
 return {score:Math.round(100*(checks.length-missing.length)/checks.length),missing};
}
async function locationsOf(api){
 const out=[];let accountCursor='',accountPages=0;
 do{
  if(++accountPages>MAX_ACCOUNT_PAGES)break;
  const page=await api(ACCOUNTS+'?'+new URLSearchParams({pageSize:'20',...(accountCursor?{pageToken:accountCursor}:{})}));
  for(const account of page.accounts||[]){
   if(!/^accounts\/\d{1,30}$/.test(account.name||''))continue;
   let cursor='',pages=0;
   do{
    if(++pages>MAX_LOCATION_PAGES)break;
    const reply=await api(INFO+account.name+'/locations?'+new URLSearchParams({readMask:READ_MASK,pageSize:'100',...(cursor?{pageToken:cursor}:{})}));
    for(const loc of reply.locations||[]){
     const id=/^locations\/(\d{1,30})$/.exec(loc.name||'');
     if(id)out.push({id:account.name+'/locations/'+id[1],loc});
     if(out.length>=MAX_LOCATIONS)return out;
    }
    cursor=reply.nextPageToken;
   }while(cursor);
  }
  accountCursor=page.nextPageToken;
 }while(accountCursor);
 return out;
}
function label({loc}){const p=profileOf(loc);return [p.name||'Unnamed profile',p.address].filter(Boolean).join(' — ');}
async function scan(api,site){
 const all=await locationsOf(api);
 return {website:hostOf(site),checked:all.length,
  choices:all.filter(x=>matches(x.loc.websiteUri,site)).map(x=>({id:x.id,label:label(x)})),
  unverified:[],others:all.filter(x=>!matches(x.loc.websiteUri,site)).slice(0,MAX_OTHERS)
   .map(x=>label(x)+(x.loc.websiteUri?' ('+text(x.loc.websiteUri,200)+')':' (no website)')),
  rest:all.filter(x=>!matches(x.loc.websiteUri,site)).slice(0,MAX_REST).map(x=>({label:label(x),why:'other'}))};
}
const datePart=day=>{const [year,month,dayOfMonth]=day.split('-').map(Number);return {year,month,day:dayOfMonth};};
const iso=d=>d&&d.year?String(d.year).padStart(4,'0')+'-'+String(d.month).padStart(2,'0')+'-'+String(d.day).padStart(2,'0'):null;
const TOTALS=['views','search_views','maps_views','calls','website_clicks','direction_requests'];
async function performance(api,locationId,startDate,endDate){
 const s=datePart(startDate),e=datePart(endDate);
 const params=new URLSearchParams({'dailyRange.start_date.year':s.year,'dailyRange.start_date.month':s.month,'dailyRange.start_date.day':s.day,
  'dailyRange.end_date.year':e.year,'dailyRange.end_date.month':e.month,'dailyRange.end_date.day':e.day});
 for(const metric of Object.values(METRICS))params.append('dailyMetrics',metric);
 const reply=await api(PERFORMANCE+locationId+':fetchMultiDailyMetricsTimeSeries?'+params);
 const names=Object.fromEntries(Object.entries(METRICS).map(([k,v])=>[v,k]));
 const days={};
 for(const group of reply.multiDailyMetricTimeSeries||[])for(const series of group.dailyMetricTimeSeries||[]){
  const key=names[series.dailyMetric];
  if(!key)continue;
  for(const point of series.timeSeries?.datedValues||[]){
   const day=iso(point.date);
   if(!day||day<startDate||day>endDate)continue;
   const row=days[day]||(days[day]={date:day,...Object.fromEntries(Object.keys(METRICS).map(k=>[k,0]))});
   row[key]+=Number(point.value)||0;
  }
 }
 const daily=Object.values(days).sort((a,b)=>a.date<b.date?-1:1).map(r=>({date:r.date,
  views:r.views_search_desktop+r.views_search_mobile+r.views_maps_desktop+r.views_maps_mobile,
  search_views:r.views_search_desktop+r.views_search_mobile,maps_views:r.views_maps_desktop+r.views_maps_mobile,
  calls:r.calls,website_clicks:r.website_clicks,direction_requests:r.direction_requests}));
 return {daily,totals:Object.fromEntries(TOTALS.map(k=>[k,daily.reduce((n,r)=>n+r[k],0)]))};
}
// The words people typed before the profile showed. Google reports small counts as "under N".
async function keywords(api,locationId,endDate){
 const e=datePart(endDate);
 const start=new Date(Date.UTC(e.year,e.month-2,1));
 const params=new URLSearchParams({'monthlyRange.start_month.year':start.getUTCFullYear(),'monthlyRange.start_month.month':start.getUTCMonth()+1,
  'monthlyRange.end_month.year':e.year,'monthlyRange.end_month.month':e.month,pageSize:'100'});
 const reply=await api(PERFORMANCE+locationId+'/searchkeywords/impressions/monthly?'+params);
 return (reply.searchKeywordsCounts||[]).map(k=>{
  const v=k.insightsValue||{};
  return {term:text(k.searchKeyword,200),views:v.value!=null?Number(v.value):null,under:v.threshold!=null?Number(v.threshold):null};
 }).filter(k=>k.term).sort((a,b)=>(b.views??b.under??0)-(a.views??a.under??0)).slice(0,MAX_KEYWORDS);
}
function reviewOf(r){
 const reply=liveReply(r.reviewReply);
 return {id:text(r.reviewId,200),rating:stars(r.starRating),author:text(r.reviewer?.displayName,100),
  text:text(r.comment),created:text(r.createTime,40),updated:text(r.updateTime,40),
  replied:Boolean(reply),reply:reply?text(reply):null};
}
// The average rating lives in its own summary call. If that call fails the reviews still load, without an average.
async function reviews(api,locationId){
 const summaryReply=api(REVIEWS+locationId+'/reviewSummary').catch(()=>null);
 const list=[];let cursor='',pages=0,first=null;
 do{
  if(++pages>MAX_REVIEW_PAGES)break;
  const reply=await api(REVIEWS+locationId+'/reviews?'+new URLSearchParams({pageSize:'50',orderBy:'updateTime desc',...(cursor?{pageToken:cursor}:{})}));
  first=first||reply;
  list.push(...(reply.reviews||[]).map(reviewOf));
  cursor=reply.nextPageToken;
 }while(cursor);
 const summary=await summaryReply;
 const unanswered=list.filter(r=>!r.replied);
 const count=[first?.totalSize,summary?.reviewCount].find(Number.isInteger);
 // Google reports an average of 0 when there are no reviews; that is "no rating", not a rating of zero.
 return {average:typeof summary?.averageRating==='number'&&summary.averageRating>0?Number(summary.averageRating.toFixed(2)):null,
  total:count??list.length,
  checked:list.length,unanswered:unanswered.length,latest:list.slice(0,LATEST_REVIEWS),
  // Reviews still waiting for a reply, newest first, so the assistant can draft replies for the owner to approve.
  waiting:unanswered.slice(0,LATEST_REVIEWS)};
}
async function report(id,api,site,now=Date.now){
 const parts=ID.exec(id||'');
 if(!parts)throw Error('Invalid location');
 const locationId='locations/'+parts[2];
 const loc=await api(INFO+locationId+'?'+new URLSearchParams({readMask:READ_MASK}));
 if(!matches(loc.websiteUri,site))throw Error('Profile website no longer matches');
 const day=offset=>new Date(now()-offset*86400000).toISOString().slice(0,10);
 const startDate=day(30),endDate=day(3);
 const profile=profileOf(loc);
 const [perf,words,rev]=await Promise.all([performance(api,locationId,startDate,endDate),
  keywords(api,locationId,endDate).catch(()=>null),reviews(api,locationId).catch(()=>null)]);
 const check=completeness(profile);
 // The short summary rides on the import record, so the dashboard's Local card needs no extra read.
 const summary={name:profile.name,category:profile.category,maps_url:profile.maps_url,completeness:check,totals:perf.totals,
  reviews:rev?{average:rev.average,total:rev.total,unanswered:rev.unanswered}:null};
 return {startDate,endDate,count:perf.daily.length,observations:perf.daily,summary,
  extra:{profile,completeness:check,totals:perf.totals,keywords:words,reviews:rev},
  measure:'Google Business Profile: views, calls, website clicks and direction requests by day, plus profile details, top searches and reviews'};
}
module.exports={scope,scan,report,matches,completeness,profileOf,reviewOf,ID};
