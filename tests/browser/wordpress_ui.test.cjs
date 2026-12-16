'use strict';
// Plain status lines for the WordPress card. Run: node --test tests/browser/wordpress_ui.test.cjs
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {runInNewContext}=require('node:vm');
const {join}=require('node:path');

const CB={day:d=>String(d).slice(0,10),host:u=>new URL(u).host.replace(/^www\./,'')};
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
 const ctx={CB:{h:el,sessionId:()=>'s1',token:'t',flows:{dialog:(title,body,buttons)=>{seen.title=title;seen.body=body;seen.buttons=buttons;}}},
  location:{assign:u=>{seen.went=u;}},
  fetch:async(url,o)=>{seen.request=JSON.parse(o.body);return {ok:true,json:async()=>({url:'https://www.example.com/wp-admin/authorize-application.php?app_name=Citebase'})};}};
 ctx.window=ctx;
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
