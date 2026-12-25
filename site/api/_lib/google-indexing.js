'use strict';
// Indexing check: which of the site's own pages Google has indexed, from the URL Inspection API.
// Pages come from the sitemaps already submitted in Search Console, on the project's own website only.
// Read-only: it uses the Search Console grant the owner already gave (webmasters.readonly).
const MAX_PAGES=40;
const MAX_SITEMAPS=3;
const MAX_CHILDREN=2;
const MAX_LOCS=5000;
const CONCURRENCY=5;
const TEXT_LIMIT=4*1024*1024;
const FETCH_MS=10000;
const DEADLINE_MS=45000; // whole check, so one click stays inside the function's time limit
const bare=h=>String(h||'').toLowerCase().replace(/^www\./,'');

// The project's own site: https, same host give or take "www.", no credentials in the URL.
function sameSite(raw,site){
 try{const u=new URL(raw);return u.protocol==='https:'&&bare(u.hostname)===bare(site.hostname)&&(u.port||'')===(site.port||'')&&!u.username&&!u.password;}catch{return false;}
}
async function fetchText(url){
 const res=await fetch(url,{redirect:'error',cache:'no-store',signal:AbortSignal.timeout(FETCH_MS),headers:{Accept:'application/xml,text/xml'}});
 if(!res.ok){await res.body?.cancel();throw Error('Sitemap unavailable');}
 const chunks=[];let size=0;
 for await(const chunk of res.body){size+=chunk.byteLength;if(size>TEXT_LIMIT)throw Error('Sitemap too large');chunks.push(chunk);}
 return Buffer.concat(chunks).toString('utf8');
}
const locs=text=>Array.from(text.matchAll(/<loc>\s*(?:<!\[CDATA\[)?\s*([^<\s\]]+)\s*(?:\]\]>)?\s*<\/loc>/gi),m=>m[1].replace(/&amp;/g,'&')).slice(0,MAX_LOCS);
const readable=p=>!/\.gz(\?|$)/i.test(p);
async function pagesIn(map,site,read){
 let text;try{text=await read(map);}catch{return [];}
 if(!/<sitemapindex/i.test(text))return locs(text);
 const kids=locs(text).filter(p=>sameSite(p,site)&&readable(p)).slice(0,MAX_CHILDREN);
 const texts=await Promise.all(kids.map(k=>read(k).catch(()=>'')));
 return texts.filter(t=>!/<sitemapindex/i.test(t)).flatMap(locs); // an index inside an index is skipped
}
// An even spread across the sitemap, so one folder does not fill the sample.
function spread(urls,n){
 if(urls.length<=n)return urls;
 const step=urls.length/n;
 return Array.from({length:n},(_,i)=>urls[Math.floor(i*step)]);
}
async function samplePages(id,google,site,read=fetchText){
 const list=await google('https://www.googleapis.com/webmasters/v3/sites/'+encodeURIComponent(id)+'/sitemaps');
 const maps=(list.sitemap||[]).map(s=>s.path).filter(p=>sameSite(p,site)&&readable(p)).slice(0,MAX_SITEMAPS);
 const found=(await Promise.all(maps.map(m=>pagesIn(m,site,read)))).flat();
 const own=[...new Set(found.filter(p=>sameSite(p,site)))];
 // With "www." or without? Google only answers for pages inside the property. A domain property holds both: there the
 // site's own sitemap says which one it uses.
 const home=new URL(id.startsWith('sc-domain:')?own[0]||site:id).origin+'/';
 const pages=own.filter(p=>p!==home&&p!==home.replace('://','://www.')&&p!==home.replace('://www.','://'));
 return {sitemaps:maps.length,listed:pages.length,pages:[home,...spread(pages,MAX_PAGES-1)]};
}
function verdictOf(url,reply){
 const r=reply?.inspectionResult?.indexStatusResult||{};
 return {url,indexed:r.verdict==='PASS',verdict:r.verdict||'UNKNOWN',coverage:r.coverageState||null,
  last_crawl:r.lastCrawlTime||null,robots:r.robotsTxtState||null,fetch:r.pageFetchState||null,
  google_canonical:r.googleCanonical||null,user_canonical:r.userCanonical||null};
}
async function inspect(id,google,urls,deadline=Infinity){
 const out=new Array(urls.length);let next=0;
 async function worker(){
  while(next<urls.length){
   const i=next++;
   if(Date.now()>deadline){out[i]={url:urls[i],indexed:false,verdict:'UNKNOWN',coverage:'Not checked in time'};continue;}
   try{out[i]=verdictOf(urls[i],await google('https://searchconsole.googleapis.com/v1/urlInspection/index:inspect',{inspectionUrl:urls[i],siteUrl:id}));}
   catch{out[i]={url:urls[i],indexed:false,verdict:'UNKNOWN',coverage:'Could not inspect'};}
  }
 }
 await Promise.all(Array.from({length:Math.min(CONCURRENCY,urls.length)},worker));
 return out;
}
async function indexReport(id,google,site,read,now=Date.now){
 const deadline=now()+DEADLINE_MS;
 const sample=await samplePages(id,google,site,read);
 const rows=await inspect(id,google,sample.pages,deadline);
 const known=rows.filter(r=>r.verdict!=='UNKNOWN');
 const indexed=known.filter(r=>r.indexed).length;
 // With no sitemap pages the sample is the home page alone: too small to say what share of the site is indexed.
 const enough=sample.listed>0&&known.length>1;
 return {checked:rows.length,known:known.length,indexed,share:enough?Number((indexed/known.length).toFixed(3)):null,
  sitemaps:sample.sitemaps,listed:sample.listed,rows,
  note:sample.listed?null:'No sitemap for this website was found in Search Console, so only the home page was checked. Submit your sitemap in Search Console, then check again.'};
}
module.exports={indexReport,samplePages,inspect,spread,sameSite,MAX_PAGES};
