const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {runInNewContext} = require('node:vm');
const {join} = require('node:path');

function element(tag, attributes, ...children) {
  return {tag, ...attributes, children,
    replaceChildren(...nodes) { this.children = nodes; },
    append(...nodes) { this.children.push(...nodes); },
    addEventListener() {}, showModal() { this.open=true; this.isConnected=true; }
  };
}
function nodes(root) { return [root,...root.children.flatMap(nodes)]; }
async function setup(send, handoff) {
  const body = element('body'), calls = [], work = [];
  let changed = 0;
  const draft = {approved:true,to:'editor@example.org',subject:'Source',body:'Exact body',version:'abc'};
  const CB = {sessionId:()=>1,h:element, safeUrl:u=>u, work:async (_p,op,data) => { work.push([op,JSON.parse(JSON.stringify(data))]);
      return op === 'outreach_status' ? (handoff || {status:'unclaimed'}) : op === 'outreach_finish' ? {status:'ok',nextFollowUp:'2026-12-27'} : draft; },
    googleUI:{gmail:{status:async () => ({configured:true,connected:true}),
      send:async (project, message) => { calls.push([project,JSON.parse(JSON.stringify(message))]);return send(); }}}};
  runInNewContext(readFileSync(join(__dirname,'../site/app/citation-outreach.js'),'utf8'),{window:{CB},document:{body}});
  CB.citationOutreach.review('example',{sourceUrl:'https://example.org/article',readerFit:'Question',id:'pid',draft},()=>{changed++;});
  await new Promise(resolve=>setImmediate(resolve));
  return {body,calls,draft,CB,work,changed:()=>changed};
}

test('approved preview waits for explicit exact-address click, then shows provider ID', async () => {
  const {body,calls,draft} = await setup(() => ({status:'provider_accepted',messageId:'gmail001',receiptSaved:false}));
  assert.equal(calls.length,0);
  await nodes(body).find(n=>n.text==='Send this email to '+draft.to).onclick();
  assert.deepEqual(calls,[['example',{prospectId:'pid',version:'abc',to:draft.to,subject:'Source',body:'Exact body',confirm:true}]]);
  assert(nodes(body).some(n=>n.text?.includes('gmail001')));
  assert(!nodes(body).some(n=>n.text?.startsWith('Send this email')));
});

test('ambiguous delivery exposes reconciliation only', async () => {
  const {body,calls,draft} = await setup(()=>{throw Error('Connection interrupted');});
  await nodes(body).find(n=>n.text==='Send this email to '+draft.to).onclick();
  const check = nodes(body).find(n=>n.text==='Check handoff status');
  await check.onclick();
  assert.equal(calls.length,1);
  assert(!nodes(body).some(n=>n.text?.startsWith('Send this email') || n.text==='Review in Gmail compose'));
});

test('a sign-in that ended before the send says that nothing went out, with the button for it', async () => {
  for (const name of ['Gmail','Outlook']) {
    const signIns = [], refuse = async () => { throw Object.assign(Error('Your sign-in ended.'),{expired:true}); };
    const {body,draft,CB} = await setup(refuse);
    CB.googleUI.gmail.connect = async (...args) => { signIns.push(['Gmail',args[0]]); };
    CB.outlookUI = {state:async () => ({configured:true,connected:true}),send:refuse,connect:async (...args) => { signIns.push(['Outlook',args[0],args[2]]); }};
    CB.citationOutreach.review('example',{sourceUrl:'https://example.org/article',readerFit:'Question',id:'pid',draft});
    await new Promise(resolve=>setImmediate(resolve)); await new Promise(resolve=>setImmediate(resolve));
    const window = body.children[body.children.length-1];
    await nodes(window).find(n=>n.text===(name==='Gmail' ? 'Send this email to ' : 'Send from Outlook to ')+draft.to).onclick();
    assert(says(window,'Nothing was sent. Your '+name+' sign-in ended.'),JSON.stringify(nodes(window).map(n=>n.text)));
    assert(!says(window,'before taking further action') && !nodes(window).some(n=>n.text==='Check handoff status'));
    await nodes(window).find(n=>n.text==='Sign in to '+name+' again').onclick();
    assert.deepEqual(signIns,[name==='Gmail' ? ['Gmail','example'] : ['Outlook','example','outreach']]);
  }
});

test('cross-tab session change invalidates detached Gmail controls and deferred callbacks', async () => {
  let resolveClaim;
  const {body,calls,CB} = await setup(()=>{throw Error('Unexpected send');});
  CB.work = async () => new Promise(resolve => {resolveClaim=resolve;});
  const dialog = body.children.find(n=>n.tag==='dialog' && n.class.split(' ').includes('dlg'));
  assert(dialog);
  const send = nodes(dialog).find(n=>n.text?.startsWith('Send this email'));
  const pending = nodes(dialog).find(n=>n.text==='Review in Gmail compose').onclick();
  // The shared signedOut handler removes every dialog.dlg after a storage event.
  CB.sessionId=()=>2;
  dialog.open=false; dialog.isConnected=false; body.replaceChildren();
  resolveClaim({to:'old@example.org',subject:'old',body:'private'});
  await pending;
  await send.onclick();
  assert.equal(calls.length,0);
  assert.equal(body.children.length,0);
});

const says = (body, text) => nodes(body).some(n=>n.text?.includes(text));
const finishes = work => work.filter(([op])=>op==='outreach_finish').map(([,data])=>data);

test('a Gmail send says it is marked sent and refreshes the page behind it', async () => {
  const {body,draft,changed,work} = await setup(() => ({status:'provider_accepted',messageId:'gmail001',receiptSaved:true,recorded:true}));
  await nodes(body).find(n=>n.text==='Send this email to '+draft.to).onclick();
  assert(says(body,'It is marked Sent'));
  assert.equal(changed(),1);
  assert.deepEqual(finishes(work),[]);
});

test('a send that was not recorded says so and can be marked with its message id', async () => {
  const {body,draft,changed,work,CB} = await setup(() => ({status:'provider_accepted',messageId:'gmail001',receiptSaved:true,recorded:false}));
  await nodes(body).find(n=>n.text==='Send this email to '+draft.to).onclick();
  assert(says(body,'not marked Sent here yet')); assert.equal(changed(),0);
  const before = CB.work; CB.work = async (p,op,data) => { const r = await before(p,op,data); return op==='outreach_status' ? {status:'claimed',claimId:'c1',recorded:false} : r; };
  await nodes(body).find(n=>n.text==='Mark it as sent').onclick();
  assert.deepEqual(finishes(work),[{prospectId:'pid',version:'abc',claimId:'c1',messageId:'gmail001'}]);
  assert.equal(changed(),1);
});

test('an email sent earlier but never recorded is completed on opening, and nothing is sent', async () => {
  const {body,calls,changed,work} = await setup(null,{status:'provider_accepted',messageId:'gmail001',claimId:'c1',recorded:false});
  assert.deepEqual(finishes(work),[{prospectId:'pid',version:'abc',claimId:'c1',messageId:'gmail001'}]);
  assert(says(body,'Marked as sent. Follow up on')); assert.equal(changed(),1); assert.equal(calls.length,0);
});

test('an email handed to Gmail is marked sent only when the person says so', async () => {
  const {body,calls,changed,work} = await setup(null,{status:'claimed',claimId:'c1',recorded:false});
  assert(says(body,'Did it go out?')); assert.deepEqual(finishes(work),[]);
  assert(!nodes(body).some(n=>n.text?.startsWith('Send this email')));
  await nodes(body).find(n=>n.text==='Yes, it was sent').onclick();
  assert.deepEqual(finishes(work),[{prospectId:'pid',version:'abc',claimId:'c1',sentByMe:true}]);
  assert.equal(changed(),1); assert.equal(calls.length,0);
});

test('closing the window during a send still refreshes the page once the send is in', async () => {
  let answer;
  const {body,draft,changed} = await setup(() => new Promise(resolve => {answer = resolve;}));
  const dialog = body.children.find(n=>n.tag==='dialog');
  const pending = nodes(body).find(n=>n.text==='Send this email to '+draft.to).onclick();
  dialog.open = false; dialog.isConnected = false;
  answer({status:'provider_accepted',messageId:'gmail001',receiptSaved:true,recorded:true});
  await pending;
  assert.equal(changed(),1);
});
