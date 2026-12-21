'use strict';
const PLAIN_WORDS = require('./_plain_words.cjs');
// Local card (site/app/local-profile.js) and the Business Profile Connections card wording.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {runInNewContext}=require('node:vm');
const {join}=require('node:path');

function load(file){
 const CB={...PLAIN_WORDS, num:x=>x==null?'–':Math.round(Number(x)).toLocaleString('en-US'),day:d=>d};
 runInNewContext(readFileSync(join(__dirname,'../../site/app',file),'utf8'),{window:{CB}});
 return CB;
}
const local=load('local-profile.js').localProfile;
const connections=load('connections.js').connectionsUI.status;
const summary={name:'Acme Plumbing',category:'Plumber',totals:{views:1200,calls:14,website_clicks:31,direction_requests:9},
 reviews:{average:4.56,total:38,unanswered:3},completeness:{score:71,missing:[{field:'hours',fix:'Add your opening hours so Google can show when you are open.'}]}};

test('the card stays hidden when Business Profile is off or failing',()=>{
 assert.equal(local.mode(null),'hidden');
 assert.equal(local.mode({configured:false}),'hidden');
 assert.equal(local.mode({error:'x'}),'hidden');
 assert.equal(local.mode({configured:true,connected:false}),'connect');
 assert.equal(local.mode({configured:true,connected:true,property:null}),'connect');
 assert.equal(local.mode({configured:true,connected:true,property:'accounts/1/locations/2'}),'import');
 assert.equal(local.mode({configured:true,connected:true,property:'accounts/1/locations/2',last_import:{summary}}),'report');
});

test('four numbers, a review line and plain fixes',()=>{
 assert.equal(JSON.stringify(local.facts(summary).map(f=>[f.label,f.value])),JSON.stringify(
  [['Views on Google',1200],['Calls',14],['Website clicks',31],['Direction requests',9]]));
 assert.equal(local.facts({}).every(f=>f.value===null),true);
 assert.equal(local.reviewLine(summary),'4.6 stars from 38 reviews. 3 recent reviews are waiting for your reply.');
 assert.equal(local.reviewLine({reviews:{average:5,total:1,unanswered:1}}),'5.0 stars from 1 review. 1 recent review is waiting for your reply.');
 assert.match(local.reviewLine({reviews:{total:0}}),/No Google reviews yet/);
 assert.match(local.reviewLine({}),/could not be read/);
 assert.equal(JSON.stringify(local.fixes(summary)),JSON.stringify(['Add your opening hours so Google can show when you are open.']));
});

test('Connections: Business Profile speaks of locations and shows the business name',()=>{
 const off=connections.google({configured:false},'location');
 assert.equal(off.label,'Not available');
 assert.match(off.detail,/Business Profile is not switched on/);
 assert.match(connections.google({configured:true,connected:true,property:null},'location').detail,/Choose location/);
 const on=connections.google({configured:true,connected:true,property:'accounts/1/locations/2',
  last_import:{start_date:'2026-11-15',end_date:'2026-12-12',observed_at:'2026-12-15',count:28,summary}},'location');
 assert.equal(on.account,'Acme Plumbing');
 assert.equal(connections.google({configured:false}).detail,'Google connections are not switched on for this Citebase website yet.');
});
