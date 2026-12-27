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
  for (let i=0;i<4;i++) await new Promise(resolve=>setImmediate(resolve));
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

const texts = body => nodes(body).map(n=>n.text).filter(Boolean).join(' | ');
const settle = async () => { for (let i=0;i<4;i++) await new Promise(resolve=>setImmediate(resolve)); };
// After a send whose answer got lost, the engine knows of an open handoff.
const later = (CB, state) => { const before = CB.work; CB.work = async (p,op,data) => { const r = await before(p,op,data); return op==='outreach_status' ? state : r; }; };

test('a lost answer asks one question, and offers no second send', async () => {
  const {body,calls,draft,CB} = await setup(()=>{throw Error('Failed to fetch');});
  later(CB,{status:'claimed',claimId:'c1',recorded:false});
  await nodes(body).find(n=>n.text==='Send this email to '+draft.to).onclick();
  await settle();
  assert.equal(calls.length,1);
  assert(says(body,'We don’t know if this email went out.'));
  assert(!nodes(body).some(n=>n.text?.startsWith('Send this email') || n.text==='Open it in Gmail to send there'));
});

test('no, it did not go out: the draft can be sent again', async () => {
  let state = {status:'claimed',claimId:'c1',recorded:false};
  const {body,work,CB,changed} = await setup(null,state);
  const before = CB.work; CB.work = async (p,op,data) => { const r = await before(p,op,data); if (op==='outreach_release') state = {status:'unclaimed'}; return op==='outreach_status' ? state : r; };
  await nodes(body).find(n=>n.text==='No, it did not go out').onclick();
  await settle();
  assert.deepEqual(work.find(([op])=>op==='outreach_release')[1],{prospectId:'pid',version:'abc',claimId:'c1',notSent:true});
  assert(nodes(body).some(n=>n.text?.startsWith('Send this email'))); assert.equal(changed(),1);
});

test('a clear no shows its own reason and nothing about an unknown end', async () => {
  for (const [outcome,message] of [['refused','Nothing was sent. Gmail did not accept this email. Your draft is still here.'],[undefined,'Today\'s send limit (5) is reached. Send the rest tomorrow.']]) {
    const {body,draft} = await setup(()=>{throw Object.assign(Error(message),{answered:true,outcome});});
    await nodes(body).find(n=>n.text==='Send this email to '+draft.to).onclick();
    await settle();
    assert(says(body,message),texts(body)); assert.doesNotMatch(texts(body),/don’t know|unconfirmed|Sent folder/i);
    await nodes(body).find(n=>n.text==='Go back to the email').onclick();
    assert(nodes(body).some(n=>n.text?.startsWith('Send this email')));
  }
});

test('a reason that stands already is said before anybody presses Send', async () => {
  const {body,draft,CB} = await setup(()=>{throw Error('not used');});
  const open = async extra => { const before = CB.work; CB.work = async (p,op,data) => op==='outreach_prepare' ? {...draft,...extra} : before(p,op,data);
    CB.citationOutreach.review('example',{sourceUrl:'https://example.org/article',readerFit:'Question',id:'pid',draft}); await settle(); CB.work = before; return body.children.at(-1); };
  const held = await open({hold:'Their reply may ask you to stop.'});
  assert(says(held,'Their reply may ask you to stop.')); assert(!nodes(held).some(n=>/^Send|Gmail to send/.test(n.text||'')));
  let sent; CB.googleUI.gmail.send = async (_p,message) => { sent = message; return {status:'provider_accepted',messageId:'g2'}; };
  const twice = await open({emailedElsewhere:{project:'bravo',name:'Bravo shop',date:'2026-12-07'}});
  assert(says(twice,'You already emailed this person from your project Bravo shop on 2026-12-07.'));
  await nodes(twice).find(n=>n.text==='Send anyway to '+draft.to).onclick();
  assert.equal(sent.anyway,true);
});

test('the window says which mailbox sends', async () => {
  const {body,draft,CB} = await setup(()=>({}));
  assert(says(body,'the Google account you chose'));
  CB.outlookUI = {state:async () => ({configured:true,connected:true,account:'owner@contoso.test'})};
  CB.citationOutreach.review('example',{sourceUrl:'https://example.org/article',readerFit:'Question',id:'pid',draft}); await settle();
  assert(says(body.children.at(-1),'Outlook sends from owner@contoso.test.'));
});

test('Outlook can look for itself when nobody knows', async () => {
  let state = {status:'claimed',claimId:'c1'};
  const {body,draft,CB} = await setup(()=>({}));
  const before = CB.work; CB.work = async (p,op,data) => op==='outreach_status' ? state : before(p,op,data);
  CB.outlookUI = {state:async () => ({configured:true,connected:true}),look:async (_p,email) => { assert.deepEqual({...email},{prospectId:'pid',version:'abc'}); state = {status:'unclaimed'}; return {status:'refused',error:'Nothing was sent. It was still in your Drafts, unsent.'}; }};
  CB.citationOutreach.review('example',{sourceUrl:'https://example.org/article',readerFit:'Question',id:'pid',draft}); await settle();
  await nodes(body.children.at(-1)).find(n=>n.text==='Look in Outlook').onclick(); await settle();
  assert(says(body.children.at(-1),'still in your Drafts'));
});

test('an earlier text nobody was sure about is asked about first, and answered under its own number', async () => {
  for (const [button, op] of [['Yes, it was sent','outreach_finish'],['No, it did not go out','outreach_release']]) {
    const {body,work} = await setup(null,{status:'claimed',claimId:'c1',recorded:false,version:'old'});
    assert(says(body,'We don’t know if your earlier email to this person went out.'));
    assert(!nodes(body).some(n=>n.text?.startsWith('Send this email')));
    await nodes(body).find(n=>n.text===button).onclick(); await settle();
    assert.equal(work.find(([name])=>name===op)[1].version,'old');
  }
});

test('"Yes, it was sent" by mistake can be taken back', async () => {
  let state = {status:'sent_by_person',claimId:'c1',recorded:true};
  const {body,work,CB} = await setup(null,state);
  const before = CB.work; CB.work = async (p,op,data) => { const r = await before(p,op,data); if (op==='outreach_undo') state = {status:'unclaimed'}; return op==='outreach_status' ? state : r; };
  await nodes(body).find(n=>n.text==='It was not sent. Undo').onclick(); await settle();
  assert.deepEqual(work.find(([op])=>op==='outreach_undo')[1],{prospectId:'pid',version:'abc'});
  assert(nodes(body).some(n=>n.text?.startsWith('Send this email')));
});

test('a sign-in that ended before the send says that nothing went out, with the button for it', async () => {
  for (const name of ['Gmail','Outlook']) {
    const signIns = [], refuse = async () => { throw Object.assign(Error('Your sign-in ended.'),{expired:true}); };
    const {body,draft,CB} = await setup(refuse);
    CB.googleUI.gmail.connect = async (...args) => { signIns.push(['Gmail',args[0]]); };
    CB.outlookUI = {state:async () => ({configured:true,connected:true}),send:refuse,connect:async (...args) => { signIns.push(['Outlook',args[0],args[2]]); }};
    CB.citationOutreach.review('example',{sourceUrl:'https://example.org/article',readerFit:'Question',id:'pid',draft});
    await settle();
    const window = body.children[body.children.length-1];
    await nodes(window).find(n=>n.text===(name==='Gmail' ? 'Send this email to ' : 'Send from Outlook to ')+draft.to).onclick();
    assert(says(window,'Nothing was sent. Your '+name+' sign-in ended.'),JSON.stringify(nodes(window).map(n=>n.text)));
    assert(!says(window,'don’t know') && !nodes(window).some(n=>n.text==='Look again'));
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
  const pending = nodes(dialog).find(n=>n.text==='Open it in Gmail to send there').onclick();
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
  assert(!says(body,'gmail001') && !says(body,'Message ID'), 'a long code tells the person nothing when all went well');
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
  assert(says(body,'Is it there?')); assert.deepEqual(finishes(work),[]);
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
