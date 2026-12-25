'use strict';
const test=require('node:test');
const assert=require('node:assert');
const path=require('node:path');
const gm=require(path.join(__dirname,'..','..','site','api','_lib','google-months.js'));

const NOW=Date.UTC(2026,11,15);
const filter={filters:[]};
function fakeGoogle(calls,fail){
 return async(url,payload)=>{
  calls.push(payload);
  if(fail&&payload.startDate.startsWith(fail))throw Error('quota');
  if(!payload.dimensions)return {rows:[{clicks:120,impressions:4000,position:8.123}]};
  if(payload.dimensions[0]==='page')return {rows:[{keys:['https://acme.com/'],clicks:90,impressions:2500,position:4.2}]};
  return {rows:[{keys:['acme pricing'],clicks:40,impressions:300,position:1.4}]};
 };
}

test('only whole, final months inside Google window are saved',()=>{
 const months=gm.savableMonths(NOW);
 assert.equal(months[0],'2025-09');
 assert.equal(months[months.length-1],'2026-11');
 assert.equal(months.length,15);
 assert.deepEqual(gm.savableMonths(Date.UTC(2026,11,2)).slice(-1),['2026-10']);
});

test('saves missing months once, with totals, top pages and searches',async()=>{
 const calls=[],writes={};
 const prefix=gm.prefixFor('acme','https://acme.com','sc-domain:acme.com');
 const out=await gm.saveMonths({id:'sc-domain:acme.com',google:fakeGoogle(calls),filter,site:'https://acme.com',property:'sc-domain:acme.com',
  project:'acme',now:NOW,list:async()=>[prefix+'2025-09',prefix+'2025-10'],put:async(k,v)=>{writes[k]=v;}});
 assert.equal(out.saved,13);assert.equal(out.kept,15);assert.equal(out.failed,0);
 assert.ok(!writes[prefix+'2025-09']);
 const nov=writes[prefix+'2026-11'];
 assert.equal(nov.month,'2026-11');assert.equal(nov.end_date,'2026-11-30');assert.equal(nov.clicks,120);assert.equal(nov.position,8.12);
 assert.equal(nov.pages[0].page,'https://acme.com/');assert.equal(nov.searches[0].term,'acme pricing');
 assert.equal(nov.website,'https://acme.com');assert.equal(nov.property,'sc-domain:acme.com');assert.equal(nov.searches_complete,true);
 assert.ok(calls.every(c=>c.dataState==='final'&&c.dimensionFilterGroups[0]===filter));
});

test('a month that fails is skipped and retried on a later sync',async()=>{
 const writes={};
 const out=await gm.saveMonths({id:'p',google:fakeGoogle([],'2026-03'),filter,site:'https://acme.com',property:'p',project:'acme',now:NOW,
  list:async()=>[],put:async(k,v)=>{writes[k]=v;}});
 assert.equal(out.failed,1);assert.equal(out.saved,14);
 assert.ok(!Object.keys(writes).some(k=>k.endsWith('2026-03')));
});

test('months with no data are not saved, and 3 failures end the attempt',async()=>{
 const writes={};let calls=0;
 const google=async(url,payload)=>{calls++;if(payload.startDate<'2026-01')return {rows:[]};if(payload.startDate>='2026-06')throw Error('quota');
  return payload.dimensions?{rows:[]}:{rows:[{clicks:5,impressions:50,position:3}]};};
 const out=await gm.saveMonths({id:'p',google,filter,site:'https://acme.com',property:'p',project:'acme',now:NOW,list:async()=>[],put:async(k,v)=>{writes[k]=v;}});
 assert.equal(out.empty,4);assert.equal(out.saved,5);assert.ok(out.failed>=3);
 assert.ok(!Object.keys(writes).some(k=>k.endsWith('2025-12')));
 assert.ok(calls<15*3,'stops before asking for every month');
});

test('a different property or website starts its own series',()=>{
 const a=gm.prefixFor('acme','https://acme.com','sc-domain:acme.com');
 assert.notEqual(a,gm.prefixFor('acme','https://acme.com','https://acme.com/'));
 assert.notEqual(a,gm.prefixFor('acme','https://acme.io','sc-domain:acme.com'));
 assert.match(a,/^p\.acme\.google\.gsc-month\.[0-9a-f]{12}\.$/);
 // The engine looks for the months under the same name (test_search_history.py): a slip here would empty every saved history.
 assert.equal(gm.prefixFor('alpha','alpha.org','sc-domain:alpha.org'),'p.alpha.google.gsc-month.'+require('node:crypto').createHash('sha256').update('alpha.org|sc-domain:alpha.org|www').digest('hex').slice(0,12)+'.');
});

test('saved keys page through the store and keep only the prefix',async()=>{
 const seen=[];
 const api=async p=>{
  seen.push(p);
  return p.includes('exclusiveStartKey')?{items:[{key:'x.2'},{key:'other'}],isTruncated:false}:{items:[{key:'x.1'}],isTruncated:true,nextExclusiveStartKey:'x.1'};
 };
 assert.deepEqual(await gm.savedKeys(api,'store1','x.'),['x.1','x.2']);
 assert.equal(seen.length,2);assert.match(seen[0],/^key-value-stores\/store1\/keys\?prefix=x\./);
});
