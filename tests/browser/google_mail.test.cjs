'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {dispatch}=require('../../site/api/_lib/google-mail');
const draft={to:'ali@example.org',subject:'Hello',body:'A note',version:'a'.repeat(32)};
const input={prospectId:'fixture',confirm:true,...draft};
const now=()=>new Date('2026-12-23T09:00:00.000Z');
function setup(change={}){
 const ops=[],saved=[];
 return {ops,saved,now,
  async work(op,data){ops.push([op,data]);if(op==='outreach_prepare')return draft;if(op==='outreach_claim')return {...draft,claimId:'b'.repeat(32)};return {status:'provider_accepted'};},
  async send(){return {id:'gmail001'};},async save(r){saved.push(r);},...change};
}
test('a Gmail send is recorded as sent, like Outlook',async()=>{
 const f=setup(),r=await dispatch(input,f);
 assert.deepEqual(r,{status:'provider_accepted',messageId:'gmail001',receiptSaved:true,recorded:true});
 assert.deepEqual(f.ops.map(o=>o[0]),['outreach_prepare','outreach_claim','outreach_finish']);
 assert.deepEqual(f.ops.at(-1)[1],{prospectId:'fixture',version:draft.version,claimId:'b'.repeat(32),messageId:'gmail001'});
 assert.equal(f.saved[0].sentAt,'2026-12-23T09:00:00.000Z');
});
test('a send whose record fails is still reported as sent, and says it was not recorded',async()=>{
 const f=setup(),work=f.work;
 f.work=async(op,data)=>{if(op==='outreach_finish')throw Error('offline');return work(op,data);};
 assert.deepEqual(await dispatch(input,f),{status:'provider_accepted',messageId:'gmail001',receiptSaved:true,recorded:false});
});
test('nothing is marked sent when Gmail did not confirm',async()=>{
 const f=setup({send:async()=>{throw Error('timeout');}}),r=await dispatch(input,f);
 assert.equal(r.status,'outcome_unknown');
 assert.ok(!f.ops.some(o=>o[0]==='outreach_finish')&&!f.saved.length);
});
