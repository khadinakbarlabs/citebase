const {test}=require('node:test');
const assert=require('node:assert/strict');
const {dispatch,settle,client}=require('../../site/api/_lib/outlook-mail');
const draft={prospectId:'fixture',version:'a'.repeat(32),to:'editor@example.test',subject:'Citation',body:'A fixture only.',confirm:true};
// send: undefined (accepted), an HTTP status, or 'lost' (no answer at all)
function fixture({failCreate=false,send,inSent=false,isDraft=false,lookFails=false}={}){
 let claimed=false;const calls=[],ops=[],saved=[],refused=[],attempts=[];
 const bad=status=>status==='lost'?Error('timeout'):Object.assign(Error('no'),{status});
 return {calls,ops,saved,refused,attempts,
  async work(op,data){ops.push([op,data]);if(op==='outreach_prepare')return draft;if(op!=='outreach_claim')return {status:'provider_accepted'};
   if(claimed)throw Error('Claimed');claimed=true;return {...draft,claimId:'b'.repeat(32)};},
  async graph(method,path,payload){calls.push([method,path,payload]);
   if(method==='POST'&&path==='/me/messages'){if(failCreate)throw Error('down');return {id:'AAMk+id/1=',conversationId:'AAQk=conv',internetMessageId:'<sent@outlook.test>'};}
   if(path.endsWith('/send')){if(send)throw bad(send);return null;}
   if(method==='DELETE')return null;
   if(lookFails)throw Error('down');
   if(path.includes('sentitems'))return {value:inSent?[{id:'x'}]:[]};
   if(isDraft)return {isDraft:true};
   throw bad(404);},
  async save(r){saved.push(r);},async refuse(r){refused.push(r);},async attempt(r){attempts.push(r);},now:()=>new Date('2026-12-15T10:00:00Z')};
}
test('one Outlook send per approved draft, with a reply-matchable receipt',async()=>{
 const f=fixture(),r=await dispatch(draft,f);
 assert.equal(r.status,'provider_accepted');assert.match(r.messageId,/^[a-f0-9]{40}$/);assert.equal(r.receiptSaved,true);
 assert.deepEqual(f.calls.map(c=>c[0]+' '+c[1]),['POST /me/messages','POST /me/messages/AAMk%2Bid%2F1%3D/send']);
 assert.deepEqual(f.calls[0][2],{subject:'Citation',body:{contentType:'Text',content:'A fixture only.'},toRecipients:[{emailAddress:{address:'editor@example.test'}}]});
 assert.deepEqual(f.saved,[{provider:'outlook',prospectId:'fixture',version:draft.version,claimId:'b'.repeat(32),messageId:r.messageId,
  status:'provider_accepted',to:'editor@example.test',sentAt:'2026-12-15T10:00:00.000Z',conversationId:'AAQk=conv',internetMessageId:'<sent@outlook.test>'}]);
 assert.deepEqual(f.ops.at(-1),['outreach_finish',{prospectId:'fixture',version:draft.version,claimId:'b'.repeat(32),messageId:r.messageId}]);
 await assert.rejects(dispatch(draft,f));assert.equal(f.calls.length,2,'a repeat never reaches Outlook');
});
const PATHS=f=>f.calls.map(c=>c[0]+' '+c[1].replace(/\?.*/,''));
test('Outlook that cannot make the message sent nothing: the draft is opened again',async()=>{
 const f=fixture({failCreate:true}),r=await dispatch(draft,f);
 assert.equal(r.status,'refused');assert.match(r.error,/^Nothing was sent\. .*Your draft is still here\.$/);
 assert.equal(f.refused[0].claimId,'b'.repeat(32));assert.deepEqual(f.ops.at(-1)[0],'outreach_release');assert.equal(f.saved.length,0);
});
test('Outlook that says no to sending keeps the draft and takes its own unsent copy away',async()=>{
 const f=fixture({send:429}),r=await dispatch(draft,f);
 assert.equal(r.status,'refused');assert.match(r.error,/sent too much for now/);
 assert.deepEqual(PATHS(f).at(-1),'DELETE /me/messages/AAMk%2Bid%2F1%3D');
});
test('a lost answer is looked up: found in Sent Items means sent',async()=>{
 const f=fixture({send:'lost',inSent:true}),r=await dispatch(draft,f);
 assert.equal(r.status,'provider_accepted');assert.equal(f.saved.length,1);assert.equal(f.refused.length,0);
});
test('a lost answer with the message still unsent proves nothing yet: Outlook can be sending it',async()=>{
 const f=fixture({send:504,isDraft:true}),r=await dispatch(draft,f);
 assert.equal(r.status,'outcome_unknown');assert(!PATHS(f).some(p=>p.startsWith('DELETE')));assert(!f.ops.some(o=>o[0]==='outreach_release'));
});
test('a fault of our own, or a new connection, is not blamed on Outlook',async()=>{
 const at=error=>dispatch(draft,Object.assign(fixture(),{attempt:async()=>{throw error;}}));
 let r=await at(Object.assign(Error('storage'),{status:403}));
 assert.equal(r.status,'refused');assert.match(r.error,/^Nothing was sent\. Citebase could not save/);
 r=await at(Object.assign(Error('changed'),{code:'GRANT_CHANGED'}));assert.match(r.error,/connected again in the meantime/);
});
test('a lost answer that cannot be looked up stays open, and nothing is guessed',async()=>{
 for(const lost of [{send:'lost'},{send:504,lookFails:true}]){
  const f=fixture(lost),r=await dispatch(draft,f);
  assert.equal(r.status,'outcome_unknown');assert.match(r.error,/don’t know/);
  assert.equal(f.saved.length+f.refused.length,0);assert(!f.ops.some(o=>o[0]==='outreach_release'));
 }
});
test('later, one press looks in Outlook and settles it',async()=>{
 const open=(options,read,state={onItsWay:false})=>{const f=fixture(options);return Object.assign(f,{read,
  async work(op,data){f.ops.push([op,data]);return op==='outreach_status'?{status:'claimed',claimId:'b'.repeat(32),...state}:{status:'ok'};}});};
 const kept={provider:'outlook',prospectId:'fixture',version:draft.version,claimId:'b'.repeat(32),id:'AAMk+id/1=',conversationId:'AAQk=conv',internetMessageId:'<sent@outlook.test>',to:draft.to};
 const ask={prospectId:'fixture',version:draft.version};
 let f=open({inSent:true},async()=>kept);
 assert.equal((await settle(ask,f)).status,'provider_accepted');assert.equal(f.ops.at(-1)[0],'outreach_finish');
 f=open({isDraft:true},async()=>kept);
 assert.equal((await settle(ask,f)).status,'refused');assert.equal(f.ops.at(-1)[0],'outreach_release');
 assert(PATHS(f).includes('DELETE /me/messages/AAMk%2Bid%2F1%3D'),'and it can no longer go out');
 for(const state of [{onItsWay:true},{}]){ // too early, or an engine that does not say
  f=open({isDraft:true},async()=>kept,state);const r=await settle(ask,f);
  assert.equal(r.status,'outcome_unknown');assert.match(r.error,/Look again in two minutes/);assert.equal(f.ops.length,1);assert(!PATHS(f).some(p=>p.startsWith('DELETE')));
 }
 f=open({inSent:true},async()=>kept,{version:draft.version});
 await settle({...ask,version:'d'.repeat(32)},f);assert.equal(f.ops.at(-1)[1].version,draft.version,'the question was about an earlier text');
 for(const read of [async()=>null,async()=>({...kept,version:'c'.repeat(32)}),async()=>kept]){
  f=open({},read);
  assert.equal((await settle(ask,f)).status,'outcome_unknown');assert.equal(f.ops.length,1);
 }
});
test('tampering and missing confirmation prevent all delivery',async()=>{
 for(const patch of [{to:'x@example.test'},{subject:'Hi\r\nBcc: victim@example.test'},{confirm:false},{raw:'x'},{to:'not an address'},{anyway:'yes'}]){
  const f=fixture();await assert.rejects(dispatch({...draft,...patch},f),/Nothing was sent/);assert.equal(f.calls.length,0);
 }
});
test('Graph client sends the bearer token and accepts an empty 202',async()=>{
 const seen=[];
 const g=client('tok',async(url,opts)=>{seen.push([url,opts.headers.Authorization,opts.redirect]);return new Response(null,{status:202});});
 assert.equal(await g('POST','/me/messages/x/send'),null);
 assert.deepEqual(seen,[['https://graph.microsoft.com/v1.0/me/messages/x/send','Bearer tok','error']]);
 const bad=client('tok',async()=>new Response('{}',{status:401}));
 await assert.rejects(bad('GET','/me'));
});
