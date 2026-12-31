'use strict';
// The first setup screen asks "is it saved already?" with what this browser kept of the same address.
const {test}=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs'),vm=require('node:vm');
const root=path.join(__dirname,'..');
function node(tag,attrs={},...kids){
 const el={tag,attrs,kids:kids.flat(9).filter(Boolean),listeners:{},value:'',textContent:attrs.text||'',disabled:false,
  addEventListener(name,run){this.listeners[name]=run;},appendChild(k){this.kids.push(k);return k;},setAttribute(k,v){this.attrs[k]=v;},focus(){}};
 for(const [k,v] of Object.entries(attrs))if(k.startsWith('on')&&typeof v==='function')el.listeners[k.slice(2)]=v;
 return el;
}
const texts=el=>typeof el==='string'?[el]:[el.textContent,...el.kids.flatMap(texts)].filter(Boolean);  // a kid may be plain words
test('a forwarded address that was saved on another computer is asked about before it is read again',async()=>{
 const window={CB:{h:node,clear:el=>{el.kids=[];return el;},icon:()=>null,waitNote:()=>node('p'),journey:{badge:()=>node('span')},day:String,
  flows:{projectWebsite:text=>new URL(/^https?:/.test(text)?text:'https://'+text)},aiReading:{offered:async()=>false}}};
 const box=vm.createContext({window,URL,Set,Object,Array,String,JSON,Math,Date,navigator:{onLine:true},console});
 for(const f of ['business-model.js','question-drafts.js','audit-words.js','site-findings.js','host-name.js','setup-report-model.js','setup-screens.js'])vm.runInContext(fs.readFileSync(path.join(root,'site/app',f),'utf8'),box);
 const S=window.CB.setupModel,audit={site:'https://oat.agency',status:'ok',pages_checked:3,key_pages:['https://oat.agency/'],business:{name:'Oat'}};
 const kept=S.withRead(S.start('https://oldoat.example/'),S.reading(null,audit));  // read here, not saved here
 window.CB.setupDraft={read:async()=>kept,drop(){}};
 let read=0;
 const screen=window.CB.setupScreens.address('',{practice:false,withAi:true,active:()=>true,projects:async()=>[{project:'oat-agency',site:'https://oat.agency/',label:'Oat Agency'}],
  read:()=>{read+=1;},resume(){},openSaved(){}});
 const input=(function find(el){if(el.tag==='input')return el;for(const k of el.kids){const f=find(k);if(f)return f;}return null;})(screen.el);
 input.value='oldoat.example';
 await screen.el.listeners.submit({preventDefault(){}});
 assert.equal(read,0,'nothing is read before the person answered');
 assert.ok(texts(screen.el).includes('oldoat.example is already saved as Oat Agency.'),texts(screen.el).join(' | '));
});
