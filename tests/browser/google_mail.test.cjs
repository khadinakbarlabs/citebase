'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {dispatch}=require('../../site/api/_lib/google-mail');
const draft={to:'ali@example.org',subject:'Hello',body:'A note',version:'a'.repeat(32)};
const input={prospectId:'fixture',confirm:true,...draft};
const now=()=>new Date('2026-12-23T09:00:00.000Z');
function setup(change={}){
 const ops=[],saved=[],refused=[];
 return {ops,saved,refused,now,
  async work(op,data){ops.push([op,data]);if(op==='outreach_prepare')return draft;if(op==='outreach_claim')return {...draft,claimId:'b'.repeat(32)};return {status:'provider_accepted'};},
  async send(){return {id:'gmail001'};},async save(r){saved.push(r);},async refuse(r){refused.push(r);},...change};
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
test('no clear answer from Gmail stays open: not sent, not refused',async()=>{
 for(const status of [undefined,408,500,503]){
  const f=setup({send:async()=>{throw Object.assign(Error('x'),{status});}}),r=await dispatch(input,f);
  assert.equal(r.status,'outcome_unknown',status);assert.match(r.error,/don’t know/);
  assert.deepEqual(f.ops.map(o=>o[0]),['outreach_prepare','outreach_claim']);assert.equal(f.saved.length+f.refused.length,0);
 }
});
test('a clear no from Gmail says so, keeps the draft and gives the place of today back',async()=>{
 for(const [status,words] of [[400,/did not accept this email/],[401,/did not accept your sign-in/],[403,/does not let Citebase send/],[429,/sent too much for now/]]){
  const f=setup({send:async()=>{throw Object.assign(Error('x'),{status});}}),r=await dispatch(input,f);
  assert.equal(r.status,'refused');assert.match(r.error,/^Nothing was sent\./);assert.match(r.error,words);assert.doesNotMatch(r.error,/unconfirmed/i);
  assert.deepEqual(f.refused.map(x=>[x.provider,x.status,x.claimId,x.version]),[['gmail','refused','b'.repeat(32),draft.version]]);
  assert.deepEqual(f.ops.at(-1),['outreach_release',{prospectId:'fixture',version:draft.version,claimId:'b'.repeat(32)}]);
 }
});
test('a refusal that could not be noted says nothing was sent, and does not promise the draft is open',async()=>{
 const f=setup({send:async()=>{throw Object.assign(Error('x'),{status:400});},refuse:async()=>{throw Error('store down');}}),r=await dispatch(input,f);
 assert.equal(r.released,false);assert.doesNotMatch(r.error,/still here/);assert(!f.ops.some(o=>o[0]==='outreach_release'));
});
test('a rule of Citebase reaches the person word for word',()=>{
 const {trouble,plain}=require('../../site/api/_lib/mail-send');
 assert.deepEqual(trouble(plain('Today’s limit (5) is reached.')),[409,{error:'Today’s limit (5) is reached.'}]);
 assert.deepEqual(trouble(Error('secret detail')),[503,{error:'Nothing was sent. Citebase did not answer. Try again in a minute.'}]);
});
