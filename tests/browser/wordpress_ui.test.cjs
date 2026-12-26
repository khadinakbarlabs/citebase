'use strict';
const PLAIN_WORDS = require('./_plain_words.cjs');
// Plain status lines for the WordPress card. Run: node --test tests/browser/wordpress_ui.test.cjs
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {runInNewContext}=require('node:vm');
const {join}=require('node:path');

const CB={...PLAIN_WORDS, day:d=>String(d).slice(0,10),host:u=>new URL(u).host.replace(/^www\./,'')};
runInNewContext(readFileSync(join(__dirname,'../../site/app/wordpress.js'),'utf8'),{window:{CB}});
const {status,list,fixButton,connectDialog}=CB.wordpressUI;

test('not switched on reads as not available',()=>{
 const s=status({configured:false});
 assert.equal(s.label,'Not available');assert.equal(s.tone,'off');
});
test('not connected explains approving on your own site, with nothing to paste',()=>{
 const s=status({configured:true,connected:false,website:'example.com'});
 assert.equal(s.label,'Not set up');assert.match(s.detail,/example\.com/);assert.match(s.detail,/nothing to install or paste/);
 assert.match(s.detail,/5\.6/);assert.doesNotMatch(s.detail,/Jetpack|WordPress\.com/);
});
test('a refused or wrong-site sign-in needs action and shows why',()=>{
 const s=status({configured:true,connected:false,notice:'You picked other.com, but this project is for example.com.'});
 assert.equal(s.tone,'action');assert.match(s.detail,/other\.com/);
 assert.equal(status({configured:true,connected:true,site:{url:'https://other.com',matches:false}}).tone,'action');
});
test('connected shows the site, the last thing sent and that nothing goes live alone',()=>{
 const s=status({configured:true,connected:true,site:{name:'Example',url:'https://www.example.com',matches:true},
  recent:[{kind:'draft',title:'Payroll',at:'2026-12-15T10:00:00Z'}]});
 assert.equal(s.label,'Connected');assert.equal(s.account,'Example (example.com)');
 assert.equal(status({configured:true,connected:true,site:{name:'Example',url:'https://example.com',user:'Edith',matches:true}}).account,'Example (example.com) · Edith');
 assert.equal(s.sync,'Last sent 2026-12-15 · Draft: Payroll');assert.match(s.detail,/Nothing goes live/);
});
test('checking while loading, and comma lists',()=>{
 assert.equal(status(null).tone,'checking');
 assert.deepEqual(Array.from(list(' SEO, Guides ,, ')),['SEO','Guides']);
});
test('only approved title or description fixes get a WordPress button',()=>{
 assert.equal(fixButton('p',{status:'open',page_url:'https://e.com/a',after_title:'T'}),null);
 assert.equal(fixButton('p',{status:'approved',page_url:'https://e.com/a'}),null);
});

test('Connect asks for the site address, prefilled with the project website, then opens WordPress',async()=>{
 const seen={};
 const el=(tag,attrs,...kids)=>({tag,attrs:attrs||{},kids,get value(){return this.attrs.value;}});
 const ctx={CB:{...PLAIN_WORDS, h:el,sessionId:()=>'s1',token:'t',flows:{dialog:(title,body,buttons)=>{seen.title=title;seen.body=body;seen.buttons=buttons;return {hold:(btn,word,work)=>work()};}}},
  location:{assign:u=>{seen.went=u;}},
  fetch:async(url,o)=>{seen.request=JSON.parse(o.body);return {ok:true,json:async()=>({url:'https://www.example.com/wp-admin/authorize-application.php?app_name=Citebase'})};}};
 ctx.window=ctx;
 runInNewContext(readFileSync(join(__dirname,'../../site/app/connect-steps.js'),'utf8'),ctx);
 runInNewContext(readFileSync(join(__dirname,'../../site/app/wordpress.js'),'utf8'),ctx);
 ctx.CB.wordpressUI.connectDialog('site-one',{website:'example.com',address:'https://example.com'});
 assert.equal(seen.title,'Connect your WordPress site');
 const find=(node,tag)=>!node||typeof node!=='object'?null:node.tag===tag?node:[].concat(node.kids||[],Array.isArray(node)?node:[]).map(k=>find(k,tag)).find(Boolean)||null;
 const input=find(seen.body,'input');
 assert.equal(input.attrs.value,'https://example.com');
 await seen.buttons[1].onclick(()=>{}, {disabled:false});
 assert.equal(seen.request.action,'connect');assert.equal(seen.request.site,'https://example.com');
 assert.match(seen.went,/^https:\/\/www\.example\.com\/wp-admin\/authorize-application\.php/);
});

/* ---------- copy-code fallback ---------- */
// A tiny DOM stand-in: enough for dialogs and the Connections card.
function fakeUI(replies){
 const seen={dialogs:[],requests:[]};
 const el=(tag,attrs,...kids)=>({tag,attrs:attrs||{},kids:kids.flat(),isConnected:true,textContent:attrs&&attrs.text||'',
  get value(){return this.attrs.value??'';},set value(v){this.attrs.value=v;},
  append(...k){this.kids.push(...k);},replaceChildren(){this.kids=[];},addEventListener(){}});
 const ctx={CB:{...PLAIN_WORDS, h:el,sessionId:()=>'s1',token:'t',safeUrl:u=>u,day:d=>d,host:u=>u,
  flows:{dialog:(title,body,buttons)=>{const d={title,body,buttons,closed:false,close(){d.closed=true;},hold:(btn,word,work)=>work()};seen.dialogs.push(d);return d;}}},
  location:{assign:u=>{seen.went=u;},reload:()=>{seen.reloaded=true;}},
  fetch:async(url,o)=>{const body=JSON.parse(o.body);seen.requests.push({url,method:o.method,body});
   return {ok:true,json:async()=>replies[body.action]};}};
 ctx.window=ctx;
 runInNewContext(readFileSync(join(__dirname,'../../site/app/connect-steps.js'),'utf8'),ctx);
 runInNewContext(readFileSync(join(__dirname,'../../site/app/wordpress.js'),'utf8'),ctx);
 return {ctx,seen,ui:ctx.CB.wordpressUI};
}
const walk=(node,fn,out=[])=>{if(!node||typeof node!=='object')return out;if(node.tag&&fn(node))out.push(node);
 [].concat(Array.isArray(node)?node:node.kids||[]).forEach(k=>walk(k,fn,out));return out;};
const text=node=>walk(node,()=>true).map(n=>n.textContent).join(' ');

test('the Connect dialog explains a blank Forbidden page and links the code route',()=>{
 const {seen,ui}=fakeUI({});
 ui.connectDialog('site-one',{website:'example.com'});
 const body=seen.dialogs[0].body;
 assert.match(text(body),/blank “Forbidden” page/);
 const link=walk(body,n=>n.textContent===ui.BLOCKED)[0];
 assert.equal(link.attrs.class,'btn link','a secondary link, not the main button');
 link.attrs.onclick();
 assert.equal(seen.dialogs[0].closed,true);assert.equal(seen.dialogs[1].title,'Connect with a code');
});

test('the WordPress card shows the code link while not connected, and hides it once connected',async()=>{
 for(const [state,shows] of [[{configured:true,connected:false,website:'example.com'},true],
  [{configured:true,connected:false,notice:'Blocked.'},true],
  [{configured:true,connected:true,site:{url:'https://example.com',matches:true},recent:[]},false]]){
  const {ctx,ui}=fakeUI({status:state});
  const card={slot:ctx.CB.h('div'),set(){}};
  ui.manage(card,'site-one');
  await new Promise(r=>setTimeout(r,0));
  assert.equal(walk(card.slot,n=>n.textContent===ui.BLOCKED).length,shows?1:0,JSON.stringify(state));
  assert.equal(/Forbidden/.test(text(card.slot)),shows);
 }
});

test('the code route opens WordPress in a new tab and sends the username and code only in a POST body',async()=>{
 const {seen,ui}=fakeUI({code_start:{url:'https://www.example.com/wp-admin/authorize-application.php?app_name=Citebase&app_id=x',site:'example.com'},code_finish:{connected:true}});
 let done=false;
 ui.codeDialog('site-one',{website:'example.com',address:'https://example.com'},()=>{done=true;});
 await seen.dialogs[0].buttons[1].onclick(()=>{seen.dialogs[0].closed=true;},{disabled:false});
 assert.deepEqual(seen.requests[0].body,{action:'code_start',project:'site-one',site:'https://example.com'});
 const paste=seen.dialogs[1];
 const link=walk(paste.body,n=>n.tag==='a')[0];
 assert.equal(link.attrs.target,'_blank');assert.equal(link.attrs.rel,'noopener noreferrer');assert.match(link.attrs.href,/authorize-application\.php/);
 const [user,code]=walk(paste.body,n=>n.tag==='input');
 assert.equal(code.attrs.type,'password');assert.equal(code.attrs.autocomplete,'off');
 user.value='editor';code.value='abcd EFGH 1234 ijkl MNOP 5678';
 await paste.buttons[1].onclick(()=>{},{disabled:false});
 const sent=seen.requests[1];
 assert.equal(sent.url,'/api/wordpress/');assert.equal(sent.method,'POST');
 assert.deepEqual(sent.body,{action:'code_finish',project:'site-one',user:'editor',code:'abcd EFGH 1234 ijkl MNOP 5678'});
 assert.equal(code.value,'','the code is cleared from the form');
 assert.equal(done,true);
});
