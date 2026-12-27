const PLAIN_WORDS = require('./_plain_words.cjs');
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {runInNewContext}=require('node:vm');
const {join}=require('node:path');

function element(tag,attributes,...children){
 return {tag,...attributes,children,
  replaceChildren(...nodes){this.children=nodes;},
  append(...nodes){this.children.push(...nodes);}};
}
const nodes=root=>[root,...(root.children||[]).flatMap(nodes)];
const texts=root=>nodes(root).map(n=>n.textContent??n.text).filter(Boolean);
const settle=()=>new Promise(resolve=>setTimeout(resolve,0));

const read=name=>readFileSync(join(__dirname,'../../site/app/'+name),'utf8');
// The page's own session storage, as one tab keeps it across the trip to Google and back.
function tabStorage(){
 const kept=new Map();
 return {getItem:k=>kept.has(k)?kept.get(k):null,setItem:(k,v)=>{kept.set(k,String(v));},removeItem:k=>{kept.delete(k);}};
}
// Loads the shared steps helper and the Google panel. The chooser and the disconnect question are windows, so here they
// are recorded and answered by the test; the real windows are walked in tests/browser/connections_journey.py.
function load(fetch,extra){
 const CB={...PLAIN_WORDS,h:element,token:'t',refresh(){},demo:false},asked={choose:[],disconnect:[],went:[]};
 const context={window:{CB},fetch,location:{assign(url){asked.went.push(url);}},sessionStorage:tabStorage(),...extra};
 runInNewContext(read('connect-steps.js'),context);
 CB.connectSteps.choose=opts=>{asked.choose.push(opts);};
 CB.connectSteps.confirmDisconnect=(app,run)=>{asked.disconnect.push({app,run});};
 runInNewContext(read('google.js'),context);
 return {CB,asked};
}
async function mount(service,replies,opts){
 const calls=[];
 const fetch=async(_,request)=>{
  const body=JSON.parse(request.body);
  if(body.service!==service)return {ok:true,json:async()=>({configured:false,error:'off'})};
  calls.push(body);
  const reply=replies[body.action];
  return reply&&reply.refused?{ok:false,json:async()=>reply.refused}:{ok:true,json:async()=>reply};
 };
 const {CB,asked}=load(fetch);
 if(opts&&opts.back)CB.connectSteps.leave(service,'featured-forge');
 const seen=[];
 const box=CB.googleUI.panel('featured-forge',{only:service,returnTo:'connections',onState:s=>seen.push(s)});
 await settle();await settle();
 const buttons=()=>nodes(box).filter(n=>n.tag==='button').map(n=>n.text);
 const click=async text=>{await nodes(box).find(n=>n.tag==='button'&&n.text===text).onclick();await settle();};
 return {box,calls,click,asked,seen,buttons,CB};
}

for(const [service,label,need] of [['gsc','Search Console','URL-prefix property for https://featuredforge.vercel.app/'],['ga4','Google Analytics 4','web stream for https://featuredforge.vercel.app/']])
test(label+' empty state names the website checked and the next step',async()=>{
 const {click,asked,CB}=await mount(service,{
  status:{configured:true,connected:true,property:null},
  properties:{choices:[],website:'featuredforge.vercel.app',checked:2,unverified:[],others:['sc-domain:featuredforge.com'],rest:[{label:'sc-domain:featuredforge.com',why:'other'}]}});
 await click('Choose property');
 const chooser=asked.choose[0],found=await chooser.load();
 assert.equal(chooser.account,'Google account');
 assert.equal(CB.connectSteps.emptyLine(chooser.account,chooser.noun,found.website),'This Google account has no property for featuredforge.vercel.app.');
 const shown=chooser.help(found).join('\n');
 assert.match(shown,/Citebase checked 2 /);
 assert.ok(shown.includes(need),shown);
 assert.match(shown,/sc-domain:featuredforge\.com/);
 assert.deepEqual(CB.connectSteps.rows(found).map(r=>[r.label,r.match,r.why]),[['sc-domain:featuredforge.com',false,'Different website']]);
 assert.equal(typeof chooser.switchAccount,'function','the empty state can switch to another Google account');
});

test('an unverified Search Console match asks to finish verification',async()=>{
 const {click,asked}=await mount('gsc',{status:{configured:true,connected:true},
  properties:{choices:[],website:'featuredforge.vercel.app',checked:1,unverified:['https://featuredforge.vercel.app/'],others:[]}});
 await click('Choose property');
 const found=await asked.choose[0].load();
 assert.ok(asked.choose[0].help(found).some(t=>t.startsWith('https://featuredforge.vercel.app/ is added to this Google account but not verified')));
});

test('a matching property can be selected and then imported',async()=>{
 const replies={status:{configured:true,connected:true,property:null},
  properties:{choices:[{id:'sc-domain:featuredforge.com',label:'sc-domain:featuredforge.com'}],website:'featuredforge.com',checked:1,unverified:[],others:[]},
  select:{property:'sc-domain:featuredforge.com'}};
 const {box,calls,click,asked,buttons}=await mount('gsc',replies);
 assert.deepEqual(buttons(),['Choose property','Disconnect'],'signed in with nothing chosen: one next step');
 assert.equal(calls.some(c=>c.action==='properties'),false,'nothing opens by itself on an ordinary visit');
 await click('Choose property');
 await asked.choose[0].save('sc-domain:featuredforge.com');
 assert.equal(calls.find(c=>c.action==='select').property,'sc-domain:featuredforge.com');
 replies.status={configured:true,connected:true,property:'sc-domain:featuredforge.com'};
 await asked.choose[0].onSaved({id:'sc-domain:featuredforge.com',label:'sc-domain:featuredforge.com'});
 assert.ok(texts(box).includes('Connected: sc-domain:featuredforge.com'));
 assert.deepEqual(buttons(),['Import 28 days','Check indexing','Change','Disconnect']);
 replies.sync={measure:'Up to 1,000 Google Search queries by clicks',startDate:'2026-10-21',endDate:'2026-11-17',count:12,saved:true};
 const press=nodes(box).find(n=>n.tag==='button'&&n.text==='Import 28 days').onclick();
 assert.ok(texts(box).includes('Bringing in the last 28 days…'),'the press is answered at once');await press;await settle();
 assert.ok(texts(box).includes('Up to 1,000 Google Search queries by clicks · 2026-10-21 to 2026-11-17 · 12 rows imported.'));
 await click('Change');
 assert.equal(asked.choose[1].current,'sc-domain:featuredforge.com','Change opens the chooser on the current property');
});

test('back from Google with one match: it is picked, named and can be changed',async()=>{
 const replies={status:{configured:true,connected:true,property:null},select:{property:'properties/12'},
  properties:{choices:[{id:'properties/12',label:'Shop (properties/12)'}],website:'shop.example',checked:3,unverified:[],others:[],rest:[{label:'Blog',why:'other'}]},
  sync:{measure:'m',startDate:'2026-10-21',endDate:'2026-11-17',count:3,saved:true}};
 const fetchReplies={...replies};
 const calls=[];
 const {CB,asked}=load(async(_,request)=>{
  const body=JSON.parse(request.body);calls.push(body);
  if(body.action==='select')fetchReplies.status={configured:true,connected:true,property:body.property};
  return {ok:true,json:async()=>fetchReplies[body.action]};
 });
 CB.connectSteps.leave('ga4','featured-forge');
 let opened=0;
 const box=CB.googleUI.panel('featured-forge',{only:'ga4',returnTo:'connections',onOpen:()=>{opened++;}});
 await settle();await settle();await settle();
 // The first import then starts by itself, as it does after any choice.
 assert.deepEqual(calls.map(c=>c.action),['status','properties','select','status','sync']);
 assert.equal(calls[2].property,'properties/12');
 assert.equal(asked.choose.length,0,'no window when there is nothing to decide');
 assert.ok(texts(box).includes('Picked for you: Shop (properties/12)'));
 assert.equal(opened,1,'the card opens so the pick is in view');
 assert.ok(nodes(box).some(n=>n.tag==='button'&&n.text==='Change'));
 assert.equal(CB.connectSteps.arrived('ga4','featured-forge'),false,'the return is used once');
});

test('back from Google with several matches, or none: the chooser opens by itself with the list',async()=>{
 for(const choices of [[{id:'sc-domain:a.example',label:'sc-domain:a.example'},{id:'https://a.example/',label:'https://a.example/'}],[]]){
  const {asked,calls}=await mount('gsc',{status:{configured:true,connected:true,property:null},
   properties:{choices,website:'a.example',checked:2,unverified:[],others:[]}},{back:true});
  assert.equal(asked.choose.length,1);
  assert.equal(asked.choose[0].found.choices.length,choices.length,'the list already loaded is handed to the window');
  assert.equal(calls.some(c=>c.action==='select'),false,'nothing is chosen for the person');
 }
});

test('a report is read again after a week, and after a day when the last one brought nothing',async()=>{
 const readAgain=async(days,count)=>{
  const observed_at=new Date(Date.now()-days*86400000).toISOString().slice(0,10);
  const {calls}=await mount('gsc',{status:{configured:true,connected:true,property:'sc-domain:featuredforge.com',last_import:{property:'sc-domain:featuredforge.com',observed_at,count}},
   sync:{startDate:'2026-11-01',endDate:'2026-11-28',count:3}});
  return calls.filter(c=>c.action==='sync').length;
 };
 assert.deepEqual([await readAgain(0,0),await readAgain(1,0),await readAgain(3,12),await readAgain(7,12)],[0,1,0,1]);
});

test('a return meant for another project or service opens nothing',async()=>{
 const {CB,asked}=load(async()=>({ok:true,json:async()=>({configured:true,connected:true,property:null})}));
 CB.connectSteps.leave('gsc','another-project');
 CB.googleUI.panel('featured-forge',{only:'gsc'});
 await settle();await settle();
 assert.equal(asked.choose.length,0);
});

test('Connect remembers the trip to Google; a cancelled sign-in forgets it',async()=>{
 const replies={status:{configured:true,connected:false},connect:{url:'https://accounts.google.com/x'}};
 const {click,asked,calls,CB}=await mount('gsc',replies);
 await click('Connect Search Console');
 assert.deepEqual(asked.went,['https://accounts.google.com/x']);
 assert.equal(calls.at(-1).return_to,'connections');
 assert.equal(CB.connectSteps.arrived('gsc','featured-forge'),true);
});

test('Disconnect asks first and does nothing until the person agrees',async()=>{
 const replies={status:{configured:true,connected:true,property:'sc-domain:a.example'},disconnect:{disconnected:true}};
 const {click,asked,calls,box}=await mount('gsc',replies);
 await click('Disconnect');
 assert.equal(asked.disconnect[0].app,'gsc');
 assert.equal(calls.some(c=>c.action==='disconnect'),false,'Cancel leaves the connection as it was');
 replies.status={configured:true,connected:false};
 await asked.disconnect[0].run();
 assert.equal(calls.filter(c=>c.action==='disconnect').length,1);
 assert.ok(texts(box).some(t=>t.startsWith('Disconnected from this project.')));
});

test('a failed step offers Retry and Reconnect; an ended sign-in offers Sign in again',async()=>{
 const replies={status:{configured:true,connected:true,property:'sc-domain:a.example'},
  sync:{refused:{error:'Could not confirm this Google operation.'}},connect:{url:'https://accounts.google.com/x'}};
 const {click,seen,buttons,asked,calls}=await mount('gsc',replies);
 await click('Import 28 days');
 assert.equal(seen.at(-1).error,'Could not confirm this Google operation.');
 assert.deepEqual(buttons().slice(-2),['Retry','Reconnect']);
 await click('Retry');
 assert.deepEqual(buttons(),['Import 28 days','Check indexing','Change','Disconnect'],'Retry checks again and clears the trouble');
 replies.sync={refused:{error:'Your Google sign-in ended. Open Connections and choose Sign in again.',expired:true}};
 await click('Import 28 days');
 assert.equal(seen.at(-1).access,'ended');
 assert.equal(seen.at(-1).property,'sc-domain:a.example','what is known about the connection stays');
 assert.deepEqual(buttons(),['Sign in again','Disconnect'],'only what still works, the way back first');
 await click('Sign in again');
 assert.equal(calls.at(-1).action,'connect');assert.deepEqual(asked.went,['https://accounts.google.com/x']);
});
