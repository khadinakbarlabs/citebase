'use strict';
const test=require('node:test');
const assert=require('node:assert');
const path=require('node:path');
const gi=require(path.join(__dirname,'..','..','site','api','_lib','google-indexing.js'));

const site=new URL('https://acme.com/');
const urlset=n=>'<urlset>'+Array.from({length:n},(_,i)=>'<url><loc>https://acme.com/p'+i+'</loc></url>').join('')+'</urlset>';

test('spread keeps an even sample',()=>{
 const urls=Array.from({length:100},(_,i)=>'u'+i);
 const out=gi.spread(urls,10);
 assert.equal(out.length,10);assert.equal(out[0],'u0');assert.equal(out[9],'u90');
});

test('only https pages on the same website are sampled',async()=>{
 const google=async()=>({sitemap:[{path:'https://acme.com/sitemap.xml'},{path:'https://evil.com/s.xml'},{path:'http://acme.com/s.xml'}]});
 const reads=[];
 const read=async url=>{reads.push(url);return urlset(3)+'<url><loc>https://other.com/x</loc></url>';};
 const out=await gi.samplePages('https://acme.com/',google,site,read);
 assert.deepEqual(reads,['https://acme.com/sitemap.xml']);
 assert.equal(out.pages[0],'https://acme.com/');
 assert.ok(out.pages.every(p=>p.startsWith('https://acme.com/')));
 assert.equal(out.pages.length,4);
});

test('sitemap index reads its first children and caps the sample',async()=>{
 const google=async()=>({sitemap:[{path:'https://acme.com/index.xml'}]});
 const read=async url=>url.endsWith('index.xml')?'<sitemapindex><sitemap><loc>https://acme.com/a.xml</loc></sitemap></sitemapindex>':urlset(500);
 const out=await gi.samplePages('https://acme.com/',google,site,read);
 assert.equal(out.listed,500);assert.equal(out.pages.length,gi.MAX_PAGES);
});

test('inspection maps verdicts and survives errors',async()=>{
 let n=0;
 const google=async(url,body)=>{n++;if(body.inspectionUrl.endsWith('bad'))throw Error('quota');
  return {inspectionResult:{indexStatusResult:{verdict:body.inspectionUrl.endsWith('ok')?'PASS':'NEUTRAL',coverageState:'Crawled - currently not indexed'}}};};
 const rows=await gi.inspect('https://acme.com/',google,['https://acme.com/ok','https://acme.com/no','https://acme.com/bad']);
 assert.equal(n,3);
 assert.equal(rows[0].indexed,true);assert.equal(rows[1].indexed,false);assert.equal(rows[2].verdict,'UNKNOWN');
});

test('www and non-www count as the same website',async()=>{
 const google=async()=>({sitemap:[{path:'https://www.acme.com/sitemap.xml'}]});
 const read=async()=>'<urlset><url><loc>https://www.acme.com/a</loc></url><url><loc><![CDATA[https://www.acme.com/b]]></loc></url></urlset>';
 const out=await gi.samplePages('https://acme.com/',google,site,read);
 assert.equal(out.listed,2);
 assert.ok(out.pages.includes('https://www.acme.com/b'));
});

test('no sitemap gives no share and a plain note',async()=>{
 const google=async url=>url.includes('/sitemaps')?{sitemap:[]}:{inspectionResult:{indexStatusResult:{verdict:'NEUTRAL'}}};
 const out=await gi.indexReport('https://acme.com/',google,site,async()=>'');
 assert.equal(out.share,null);
 assert.match(out.note,/No sitemap/);
});

test('inspection stops at the deadline and leaves the rest unchecked',async()=>{
 const google=async()=>({inspectionResult:{indexStatusResult:{verdict:'PASS'}}});
 const rows=await gi.inspect('https://acme.com/',google,['https://acme.com/a','https://acme.com/b'],Date.now()-1);
 assert.ok(rows.every(r=>r.coverage==='Not checked in time'));
});
