const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {runInNewContext}=require('node:vm');
const {join}=require('node:path');
const {covers,scan,report,pageFilter}=require('../../site/api/_lib/google-reporting');
const {samplePages}=require('../../site/api/_lib/google-indexing');
const HOSTS=['https://bakes.example/','https://www.bakes.example/','http://bakes.example/','http://www.bakes.example/'];
const OTHERS=['https://shop.bakes.example/','https://www.shop.bakes.example/','https://bakes.example.evil.test/','https://notbakes.example/','https://bakes.example:8443/','ftp://bakes.example/'];
const filterOf=site=>new RegExp(pageFilter(site).filters[0].expression);
// The chooser's own rules (site/app/connect-steps.js).
function steps(){
 const CB={};
 runInNewContext(readFileSync(join(__dirname,'../../site/app/connect-steps.js'),'utf8'),{window:{CB}});
 return CB.connectSteps;
}

test('www, http and https are one website for every saved spelling; a sub-domain, a look-alike and another port are not',()=>{
 for(const site of HOSTS)for(const property of [...HOSTS,'sc-domain:bakes.example'])assert.equal(covers(property,site),true,property+' for '+site);
 for(const site of HOSTS)for(const property of [...OTHERS,'sc-domain:shop.bakes.example','sc-domain:akes.example'])assert.equal(covers(property,site),false,property+' for '+site);
 assert.equal(covers('sc-domain:www.bakes.example','https://bakes.example/'),true);
 assert.equal(covers('sc-domain:bakes.example','https://shop.bakes.example/'),true,'a domain property holds its sub-domains');
 assert.equal(covers('https://bakes.example/','https://shop.bakes.example/'),false);
});
test('the page filter takes all four spellings and nothing of a neighbour',()=>{
 for(const site of HOSTS){
  const own=filterOf(site);
  for(const host of HOSTS)for(const page of [host,host.slice(0,-1),host+'menu?x=1',host.slice(0,-1)+'?x=1',host.slice(0,-1)+'#top'])assert.ok(own.test(page),page+' for '+site);
  for(const host of OTHERS)for(const page of [host,host+'menu',host+'?u=https://bakes.example/'])assert.ok(!own.test(page),page+' for '+site);
 }
 const shop=filterOf('https://market.example/maker/one');
 for(const page of ['https://www.market.example/maker/one','http://market.example/maker/one/reviews'])assert.ok(shop.test(page),page);
 for(const page of ['https://market.example/','https://market.example/maker','https://market.example/maker/one-more','https://market.example/maker/two'])assert.ok(!shop.test(page),page);
});
test('Search Console and Analytics are asked for both hosts',async()=>{
 let sent;const api=async(_,payload)=>{sent=sent||payload;return {rows:[]};};
 await report('gsc','sc-domain:bakes.example',api,'https://bakes.example/');
 assert.equal(sent.dimensionFilterGroups[0].filters[0].expression,pageFilter('https://bakes.example/').filters[0].expression);
 sent=null;await report('ga4','properties/12',api,'https://www.bakes.example/',['123']);
 assert.deepEqual(sent.dimensionFilter.andGroup.expressions[0].filter,{fieldName:'hostName',inListFilter:{values:['bakes.example','www.bakes.example'],caseSensitive:false}});
});
test('several properties of one website: the domain property is first, then the saved address',async()=>{
 const api=async()=>({siteEntry:['http://bakes.example/','https://www.bakes.example/','https://bakes.example/','sc-domain:bakes.example','https://shop.bakes.example/'].map(siteUrl=>({siteUrl,permissionLevel:'siteOwner'}))});
 const found=await scan('gsc',api,'https://bakes.example/');
 assert.deepEqual(found.choices.map(c=>c.id),['sc-domain:bakes.example','https://bakes.example/','http://bakes.example/','https://www.bakes.example/']);
 assert.deepEqual(found.others,['https://shop.bakes.example/']);
 // Google counts an address property for exactly its own spelling, so another spelling of the saved address is marked.
 assert.deepEqual(found.choices.map(c=>!!c.other),[false,false,true,true]);
});
test('a property for another spelling is offered with that warning and never picked for the person',async()=>{
 const api=async()=>({siteEntry:[{siteUrl:'https://bakes.example/',permissionLevel:'siteOwner'}]});
 const S=steps(),www=await scan('gsc',api,'https://www.bakes.example/'),same=await scan('gsc',api,'https://bakes.example/');
 assert.equal(S.single(www),null);assert.equal(S.single(same).id,'https://bakes.example/');
 assert.deepEqual(S.rows(www).map(r=>[r.id,r.label,r.match,r.note]),[['https://bakes.example/','https://bakes.example/',true,'Counts only this spelling']]);
 assert.equal(S.rows(same)[0].note,undefined);
});
test('the indexing check opens the home page Google can answer for',async()=>{
 const site=new URL('https://bakes.example/'),google=async()=>({sitemap:[{path:'https://www.bakes.example/sitemap.xml'}]});
 const read=async()=>'<urlset><url><loc>https://www.bakes.example/</loc></url><url><loc>https://www.bakes.example/menu</loc></url></urlset>';
 assert.deepEqual((await samplePages('sc-domain:bakes.example',google,site,read)).pages,['https://www.bakes.example/','https://www.bakes.example/menu']);
 assert.equal((await samplePages('https://www.bakes.example/',async()=>({}),site,read)).pages[0],'https://www.bakes.example/');
 assert.equal((await samplePages('sc-domain:bakes.example',async()=>({}),site,read)).pages[0],'https://bakes.example/');
});
test('an app property with the same name is not the website',()=>{
 assert.equal(covers('android-app://bakes.example/','https://bakes.example/'),false);
});
