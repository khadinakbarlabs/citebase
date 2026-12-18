'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const gb=require('../../site/api/_lib/google-business');

const NOW=()=>Date.parse('2026-12-15T12:00:00Z');
const full={name:'locations/22',title:'Acme Plumbing',websiteUri:'https://www.acme.test/',
 storefrontAddress:{addressLines:['1 Main St'],locality:'Springfield',administrativeArea:'IL',postalCode:'62701'},
 phoneNumbers:{primaryPhone:'+1 555 0100'},categories:{primaryCategory:{displayName:'Plumber'},additionalCategories:[{displayName:'Drainage service'}]},
 regularHours:{periods:[{openDay:'MONDAY'},{openDay:'TUESDAY'}]},profile:{description:'x'.repeat(260)},metadata:{mapsUri:'https://maps.google.com/?cid=1'}};
const day=(y,m,d,v)=>({date:{year:y,month:m,day:d},value:String(v)});
function google(overrides={}){
 const calls=[];
 const api=async url=>{
  calls.push(url);
  for(const [part,reply] of Object.entries(overrides))if(url.includes(part)){if(reply instanceof Error)throw reply;return reply;}
  if(url.startsWith('https://mybusinessaccountmanagement.googleapis.com/v1/accounts'))return {accounts:[{name:'accounts/1'}]};
  if(url.includes('/accounts/1/locations?'))return {locations:[full,{name:'locations/33',title:'Other Shop',websiteUri:'https://other.test'},{name:'locations/44',title:'No Site'}]};
  if(url.includes('mybusinessbusinessinformation.googleapis.com/v1/locations/22?'))return full;
  if(url.includes(':fetchMultiDailyMetricsTimeSeries'))return {multiDailyMetricTimeSeries:[{dailyMetricTimeSeries:[
   {dailyMetric:'BUSINESS_IMPRESSIONS_MOBILE_MAPS',timeSeries:{datedValues:[day(2026,11,20,10),day(2026,11,21,5),day(2025,1,1,999)]}},
   {dailyMetric:'BUSINESS_IMPRESSIONS_DESKTOP_SEARCH',timeSeries:{datedValues:[day(2026,11,20,4)]}},
   {dailyMetric:'CALL_CLICKS',timeSeries:{datedValues:[day(2026,11,20,2),{date:{year:2026,month:11,day:21}}]}},
   {dailyMetric:'WEBSITE_CLICKS',timeSeries:{datedValues:[day(2026,11,21,3)]}},
   {dailyMetric:'BUSINESS_DIRECTION_REQUESTS',timeSeries:{datedValues:[day(2026,11,21,1)]}}]}]};
  if(url.includes('/searchkeywords/'))return {searchKeywordsCounts:[{searchKeyword:'drain',insightsValue:{threshold:'15'}},{searchKeyword:'plumber near me',insightsValue:{value:'40'}}]};
  if(url.includes('/reviewSummary'))return {name:'locations/22/reviewSummary',averageRating:4.6,reviewCount:12};
  if(url.includes('/reviews?'))return {totalSize:12,reviews:[
   {reviewId:'r1',starRating:5,comment:'Great job',reviewer:{displayName:'Ann'},createTime:'2026-12-01T00:00:00Z'},
   {reviewId:'r2',starRating:2,comment:'Late',reviewer:{displayName:'Bob'},reviewReply:{comment:'Sorry Bob',reviewReplyState:'APPROVED'}}]};
  throw Error('Unexpected '+url);
 };
 return {api,calls};
}

test('only a profile whose website is the project host is a choice',async()=>{
 assert.equal(gb.matches('https://www.acme.test/x','acme.test'),true);
 assert.equal(gb.matches('https://acme.test.evil.com','acme.test'),false);
 assert.equal(gb.matches('','acme.test'),false);
 const found=await gb.scan(google().api,'https://acme.test/');
 assert.deepEqual(found.choices,[{id:'accounts/1/locations/22',label:'Acme Plumbing — 1 Main St, Springfield, IL, 62701'}]);
 assert.equal(found.checked,3);
 assert.deepEqual(found.others,['Other Shop (https://other.test)','No Site (no website)']);
});

test('the location list asks Google for the fields it reads',async()=>{
 const {api,calls}=google();
 await gb.scan(api,'acme.test');
 const listing=new URL(calls.find(u=>u.includes('/locations?')));
 assert.match(listing.searchParams.get('readMask'),/title.*websiteUri.*regularHours.*profile/);
 assert.equal(listing.searchParams.get('pageSize'),'100');
});

test('a report adds up 28 days, checks the profile and counts unanswered reviews',async()=>{
 const {api,calls}=google();
 const r=await gb.report('accounts/1/locations/22',api,'acme.test',NOW);
 assert.equal(r.startDate,'2026-11-15');assert.equal(r.endDate,'2026-12-12');
 assert.deepEqual(r.extra.totals,{views:19,search_views:4,maps_views:15,calls:2,website_clicks:3,direction_requests:1});
 assert.equal(r.count,2,'days outside the window are dropped');
 assert.equal(r.extra.completeness.score,100);
 assert.equal(r.extra.reviews.average,4.6);
 assert.equal(r.extra.reviews.total,12);
 assert.deepEqual(r.extra.reviews.latest.map(x=>x.rating),[5,2]);
 assert.equal(r.extra.reviews.unanswered,1);
 assert.deepEqual(r.extra.reviews.waiting.map(x=>x.id),['r1']);
 assert.equal(r.extra.reviews.latest[1].reply,'Sorry Bob');
 assert.deepEqual(r.extra.keywords[0],{term:'plumber near me',views:40,under:null});
 assert.equal(r.summary.name,'Acme Plumbing');
 assert.deepEqual(r.summary.reviews,{average:4.6,total:12,unanswered:1});
 const perf=new URL(calls.find(u=>u.includes(':fetch')));
 assert.equal(perf.searchParams.getAll('dailyMetrics').length,7);
 assert.equal(perf.searchParams.get('dailyRange.start_date.day'),'15');
 const listing=new URL(calls.find(u=>u.includes('/reviews?')));
 assert.equal(listing.origin+listing.pathname,'https://businessprofilereviews.googleapis.com/v1alpha/locations/22/reviews');
 assert.equal(listing.searchParams.get('pageSize'),'50');
 assert.equal(listing.searchParams.get('orderBy'),'updateTime desc');
 assert.ok(calls.includes('https://businessprofilereviews.googleapis.com/v1alpha/locations/22/reviewSummary'));
 assert.ok(calls.every(u=>!u.includes('mybusiness.googleapis.com/v4')),'the old reviews service is never called');
 assert.ok(calls.every(u=>!/updateReply|\/reply\b/.test(u)),'read-only: never touches replies');
});

test('reviews still load when the rating summary fails, with no average',async()=>{
 const {api}=google({'/reviewSummary':Error('denied')});
 const r=await gb.report('accounts/1/locations/22',api,'acme.test',NOW);
 assert.equal(r.extra.reviews.average,null);
 assert.equal(r.extra.reviews.total,12);
 assert.equal(r.extra.reviews.unanswered,1);
});

test('a profile with no reviews shows zero reviews and no average',async()=>{
 const {api}=google({'/reviewSummary':{averageRating:0,reviewCount:0},'/reviews?':{reviews:[],totalSize:0}});
 const r=await gb.report('accounts/1/locations/22',api,'acme.test',NOW);
 assert.deepEqual(r.summary.reviews,{average:null,total:0,unanswered:0});
});

test('the review count falls back to the summary, then to the reviews read',async()=>{
 const reviews=[{reviewId:'r1',starRating:4}];
 const fromSummary=await gb.report('accounts/1/locations/22',google({'/reviews?':{reviews}}).api,'acme.test',NOW);
 assert.equal(fromSummary.extra.reviews.total,12);
 const counted=await gb.report('accounts/1/locations/22',google({'/reviews?':{reviews},'/reviewSummary':Error('denied')}).api,'acme.test',NOW);
 assert.equal(counted.extra.reviews.total,1);
});

test('a star rating is read as a number from 1 to 5, or the older word form',()=>{
 assert.equal(gb.reviewOf({starRating:5}).rating,5);
 assert.equal(gb.reviewOf({starRating:1}).rating,1);
 assert.equal(gb.reviewOf({starRating:'FOUR'}).rating,4);
 for(const bad of [0,6,2.5,'5','toString','constructor',null,undefined])assert.equal(gb.reviewOf({starRating:bad}).rating,null);
});

test('a reply Google rejected leaves the review waiting; a pending or approved one answers it',()=>{
 const rejected=gb.reviewOf({reviewId:'r',reviewReply:{comment:'Hi',reviewReplyState:'REJECTED'}});
 assert.equal(rejected.replied,false);assert.equal(rejected.reply,null);
 for(const state of ['APPROVED','PENDING',undefined])assert.equal(gb.reviewOf({reviewReply:{comment:'Hi',reviewReplyState:state}}).replied,true);
});

test('a second page of reviews is read with the page token, and no further',async()=>{
 const pages=[];
 const {api}=google();
 const paged=async url=>{
  if(!url.includes('/reviews?'))return api(url);
  pages.push(new URL(url).searchParams.get('pageToken'));
  return {totalSize:500,nextPageToken:'next'+pages.length,reviews:[{reviewId:'p'+pages.length,starRating:3}]};
 };
 const r=await gb.report('accounts/1/locations/22',paged,'acme.test',NOW);
 assert.deepEqual(pages,[null,'next1']);
 assert.equal(r.extra.reviews.checked,2);
 assert.equal(r.extra.reviews.total,500);
});

test('reviews failing on both calls still saves the performance report',async()=>{
 const {api}=google({'/reviewSummary':Error('denied'),'/reviews?':Error('denied')});
 const r=await gb.report('accounts/1/locations/22',api,'acme.test',NOW);
 assert.equal(r.extra.reviews,null);
 assert.deepEqual(r.extra.totals.views,19);
});

test('missing profile details become plain fixes',()=>{
 const c=gb.completeness(gb.profileOf({title:'Bare',profile:{description:'short'}}));
 assert.equal(c.score,0);
 assert.deepEqual(c.missing.map(m=>m.field),['category','address','phone','website','hours','description','more_categories']);
 assert.match(c.missing.find(m=>m.field==='description').fix,/longer/);
});

test('keywords or reviews failing still saves the performance report',async()=>{
 const {api}=google({'/searchkeywords/':Error('denied'),'/reviews?':Error('denied')});
 const r=await gb.report('accounts/1/locations/22',api,'acme.test',NOW);
 assert.equal(r.extra.keywords,null);assert.equal(r.extra.reviews,null);assert.equal(r.summary.reviews,null);
});

test('a profile that no longer points at the project website is refused',async()=>{
 const {api}=google({'v1/locations/22?':{...full,websiteUri:'https://moved.test'}});
 await assert.rejects(gb.report('accounts/1/locations/22',api,'acme.test',NOW),/no longer matches/);
 await assert.rejects(gb.report('locations/22',api,'acme.test',NOW),/Invalid location/);
 await assert.rejects(gb.report('accounts/1/locations/22/../9',api,'acme.test',NOW),/Invalid location/);
});
