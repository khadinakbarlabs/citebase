'use strict';
// Whole months of Google Search data, each saved once into the project. Google keeps about 16 months;
// a month saved here stays after Google drops it, so the project's history keeps growing from the first sync.
const crypto=require('node:crypto');
const DAY=86400000;
const WINDOW_DAYS=480;       // inside the 16 months Google keeps, so no saved month is cut short
const FINAL_DAYS=5;          // a saved month is never fetched again, so leave Google time to finalise it
const MONTH_PAGES=25, MONTH_SEARCHES=250;
const PARALLEL=4, MAX_KEY_PAGES=20, MAX_FAILURES=3;
const ENDPOINT='https://www.googleapis.com/webmasters/v3/sites/';
const round=(value,places)=>typeof value==='number'&&Number.isFinite(value)?Number(value.toFixed(places)):null;
const iso=t=>new Date(t).toISOString().slice(0,10);
function lastDay(month){const [y,m]=month.split('-').map(Number);return iso(Date.UTC(y,m,0));}
// Months whose every day is inside Google's window and final, oldest first.
function savableMonths(now){
 const oldest=new Date(now-WINDOW_DAYS*DAY),newest=iso(now-FINAL_DAYS*DAY),out=[];
 let y=oldest.getUTCFullYear(),m=oldest.getUTCMonth()+(oldest.getUTCDate()===1?0:1);
 for(let i=0;i<24;i++){
  const month=new Date(Date.UTC(y,m,1)).toISOString().slice(0,7);
  if(lastDay(month)>newest)break;
  out.push(month);m+=1;
 }
 return out;
}
// One series per website, Search Console property and way of counting: a change of any of them starts a new series.
const COUNTED='www';// every spelling of the website, with and without www; until 0.5.16 only the saved one
function prefixFor(project,site,property){
 return 'p.'+project+'.google.gsc-month.'+crypto.createHash('sha256').update([site,property,COUNTED].join('|')).digest('hex').slice(0,12)+'.';
}
async function monthRecord(id,google,filter,month){
 const query=(dimension,rowLimit)=>google(ENDPOINT+encodeURIComponent(id)+'/searchAnalytics/query',{startDate:month+'-01',
  endDate:lastDay(month),...(dimension?{dimensions:[dimension]}:{}),dimensionFilterGroups:[filter],rowLimit,dataState:'final'});
 const [all,pages,searches]=await Promise.all([query(null,1),query('page',MONTH_PAGES),query('query',MONTH_SEARCHES)]);
 const total=(all.rows||[])[0]||{};
 const rows=(reply,name,limit)=>(reply.rows||[]).slice(0,limit).map(r=>({[name]:r.keys[0],clicks:r.clicks,impressions:r.impressions,
  position:round(r.position,2)}));
 return {month,start_date:month+'-01',end_date:lastDay(month),clicks:total.clicks||0,impressions:total.impressions||0,
  empty:!(all.rows||[]).length||!total.impressions,position:round(total.position,2),pages:rows(pages,'page',MONTH_PAGES),searches:rows(searches,'term',MONTH_SEARCHES),
  searches_complete:(searches.rows||[]).length<MONTH_SEARCHES};
}
// Keys already saved under a prefix. Pages through the store and keeps only matching keys.
async function savedKeys(api,storeId,prefix){
 const keys=[];let start=null;
 for(let page=0;page<MAX_KEY_PAGES;page++){
  const params=new URLSearchParams({prefix,limit:'1000',...(start?{exclusiveStartKey:start}:{})});
  const data=await api('key-value-stores/'+storeId+'/keys?'+params);
  const items=data?.items||[];
  items.forEach(item=>{if(typeof item?.key==='string'&&item.key.startsWith(prefix))keys.push(item.key);});
  if(!data?.isTruncated||!data.nextExclusiveStartKey)break;
  start=data.nextExclusiveStartKey;
 }
 return keys;
}
// Saves every final month Google still has that the project does not. A month that fails, or that has no data yet
// (before the property existed), is not saved and is tried on a later sync; 3 failures end this sync's attempt.
async function saveMonths({id,google,filter,site,property,project,list,put,now=Date.now()}){
 const prefix=prefixFor(project,site,property);
 const have=new Set((await list(prefix)).map(k=>k.slice(prefix.length)));
 const missing=savableMonths(now).filter(m=>!have.has(m));
 let saved=0,failed=0,empty=0;
 for(let i=0;i<missing.length&&failed<MAX_FAILURES;i+=PARALLEL){
  await Promise.all(missing.slice(i,i+PARALLEL).map(async month=>{
   try{
    const {empty:none,...record}=await monthRecord(id,google,filter,month);
    if(none){empty+=1;return;}
    await put(prefix+month,{service:'gsc',source:'Google Search Console',website:site,property,observed_at:iso(now),...record});
    saved+=1;
   }catch{failed+=1;}
  }));
 }
 return {saved,failed,empty,kept:have.size+saved};
}
module.exports={savableMonths,prefixFor,monthRecord,savedKeys,saveMonths,lastDay};
