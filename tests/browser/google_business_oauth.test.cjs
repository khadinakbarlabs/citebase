'use strict';
// Google Business Profile through /api/google/: off until switched on, its own consent, one matching location, dated snapshot.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const actor=require('../../site/api/actor');
const session=require('../../site/api/session');
const records=new Map();
actor.projectStorage=async()=>({id:'store1',access:'RESTRICTED'});
actor.apifyStorage=async(_,path,opt)=>{
 if(path.endsWith('.meta'))return {brand:{domain:'acme.test'}};
 if(opt){records.set(path,opt.body);return null;}
 return records.get(path);
};
session.trustedPost=req=>req.headers.origin==='https://citebase.test';
session.actorCredential=()=> 'apify-fixture';
session.googleCallbackCredential=()=> 'apify-fixture';
const handler=require('../../site/api/google');
const SCOPE='https://www.googleapis.com/auth/business.manage';
async function run(method,url,body,headers={}){
 const res={headers:{},setHeader(k,v){this.headers[k]=v;},end(v){this.data=v?JSON.parse(v):null;}};
 await handler({method,url,body,headers:{origin:'https://citebase.test',...headers}},res);
 return res;
}
const post=(action,extra)=>run('POST','/api/google/',{project:'acme',service:'gbp',action,...extra});
const location={name:'locations/22',title:'Acme Plumbing',websiteUri:'https://acme.test/',categories:{primaryCategory:{displayName:'Plumber'}}};
Object.assign(process.env,{CITEBASE_GOOGLE_CLIENT_ID:'test',CITEBASE_GOOGLE_CLIENT_SECRET:'secret',
 CITEBASE_GOOGLE_TOKEN_KEY:crypto.randomBytes(32).toString('base64'),CITEBASE_GOOGLE_REDIRECT_URI:'https://citebase.test/api/google/'});

test('Business Profile is not available until the owner switches it on',async t=>{
 delete process.env.CITEBASE_GOOGLE_GBP_ENABLED;
 t.mock.method(global,'fetch',async()=>{throw Error('no network expected');});
 const status=await post('status');
 assert.equal(status.statusCode,200);
 assert.equal(status.data.configured,false);
 assert.match(status.data.error,/Business Profile is not switched on/);
 assert.equal((await post('connect')).statusCode,503);
 assert.equal((await run('POST','/api/google/',{project:'acme',service:'gsc',action:'status'})).data.configured,true,'other Google services are unaffected');
});

test('switched on: separate consent, matching location only, dated snapshot with summary',async t=>{
 process.env.CITEBASE_GOOGLE_GBP_ENABLED='1';
 const urls=[];
 t.mock.method(global,'fetch',async url=>{
  url=String(url);urls.push(url);
  if(url.includes('oauth2.googleapis.com/token'))return Response.json({refresh_token:'r',access_token:'a',scope:SCOPE});
  if(url.startsWith('https://mybusinessaccountmanagement.googleapis.com/v1/accounts'))return Response.json({accounts:[{name:'accounts/1'}]});
  if(url.includes('/accounts/1/locations?'))return Response.json({locations:[location,{name:'locations/9',title:'Elsewhere',websiteUri:'https://other.test'}]});
  if(url.includes('v1/locations/22?'))return Response.json(location);
  if(url.includes(':fetchMultiDailyMetricsTimeSeries'))return Response.json({multiDailyMetricTimeSeries:[]});
  if(url.includes('/searchkeywords/'))return Response.json({});
  if(url.includes('/reviews?'))return Response.json({averageRating:5,totalReviewCount:1,reviews:[{reviewId:'r1',starRating:'FIVE',comment:'Great'}]});
  throw Error('Unexpected '+url);
 });
 const flow=await post('connect',{return_to:'connections'});
 const consent=new URL(flow.data.url);
 assert.equal(consent.searchParams.get('scope'),SCOPE,'asks for Business Profile alone');
 const cookie=flow.headers['Set-Cookie'].split(';')[0];
 const back=await run('GET','/api/google/?code=c&state='+consent.searchParams.get('state'),null,{cookie});
 assert.equal(back.statusCode,303);
 assert.match(back.headers.Location,/#\/p\/acme\/connections$/);
 const listed=(await post('properties')).data;
 assert.deepEqual(listed.choices,[{id:'accounts/1/locations/22',label:'Acme Plumbing'}]);
 assert.equal((await post('select',{property:'accounts/1/locations/9'})).statusCode,409);
 assert.equal((await post('select',{property:'accounts/1/locations/22'})).statusCode,200);
 const synced=await post('sync');
 assert.equal(synced.statusCode,200);
 const snapshot=records.get('key-value-stores/store1/records/p.acme.google.gbp.'+synced.data.endDate);
 assert.equal(snapshot.source,'Google Business Profile');
 assert.equal(snapshot.service,'gbp');
 assert.equal(snapshot.website,'acme.test');
 assert.equal(snapshot.property,'accounts/1/locations/22');
 assert.equal(snapshot.reviews.unanswered,1);
 assert.equal(snapshot.profile.name,'Acme Plumbing');
 const status=(await post('status')).data;
 assert.equal(status.last_import.summary.name,'Acme Plumbing');
 assert.equal(status.last_import.summary.reviews.total,1);
 assert.ok(urls.every(u=>!/updateReply|\/reply\b/.test(u)));
 assert.equal((await post('inspect')).statusCode,400,'indexing checks stay with Search Console');
});
