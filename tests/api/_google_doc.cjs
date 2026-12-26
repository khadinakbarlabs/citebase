'use strict';
// A Google Doc for tests, with the rules the Docs API documents: positions count UTF-16 units from 1, a batch is all or
// nothing, a table cannot be filled in the batch that adds it, tabs in front of a list line become its depth.
// units[i] stands at index i + 1. Kinds: a character, an image, or table | row | cell | end around the cells of a table.
const BLANK={named:'NORMAL_TEXT',list:null,level:0};
const refuse=(message,status=400,reason='INVALID_ARGUMENT')=>{throw Object.assign(Error(message),{status,reason});};
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);

class GoogleDoc{
 constructor({id='d'.repeat(44),title='',takes=()=>true}={}){
  Object.assign(this,{id,title,takes,revision:1,batches:[],lists:{},images:{},count:0,reads:0,units:[this.char('\n')]});
 }
 char(c,s={},p=BLANK){return {c,s:{...s},...(c==='\n'?{p:{...p}}:{})};}
 get revisionId(){return 'rev-'+this.revision;}
 isText(i){return i>=0&&i<this.units.length&&(this.units[i].c||this.units[i].img);}
 paraEnd(i){while(this.units[i].c!=='\n')i++;return i;}
 paraStart(i){while(i>0&&this.isText(i-1)&&this.units[i-1].c!=='\n')i--;return i;}
 paragraphs(from=0,to=this.units.length){
  const out=[];
  for(let i=from;i<to;i++){if(!this.isText(i))continue;const end=this.paraEnd(i);out.push([i,end]);i=end;}
  return out;
 }
 touched({startIndex,endIndex}){return this.paragraphs().filter(([a,b])=>a<endIndex-1&&b>=startIndex-1);}
 check({startIndex:a,endIndex:b}){if(!(a>=1&&b>a&&b<=this.units.length+1))refuse('Invalid range '+a+'-'+b+' in a doc that ends at '+(this.units.length+1));}

 batchUpdate({requests,writeControl}){
  if(writeControl?.requiredRevisionId&&writeControl.requiredRevisionId!==this.revisionId)refuse('The required revision is not the latest');
  const before=JSON.stringify([this.units,this.lists,this.images]);
  try{for(const request of requests){const [[kind,value]]=Object.entries(request);if(!this[kind])refuse('Unknown request '+kind);this[kind](value);}}
  catch(error){[this.units,this.lists,this.images]=JSON.parse(before);throw error;}
  for(const u of this.units)delete u.fresh;
  this.revision++;this.batches.push(requests);
  return {documentId:this.id,writeControl:{requiredRevisionId:this.revisionId}};
 }
 insertText({location:{index},text}){
  const i=index-1;
  if(!this.isText(i))refuse('The insertion index must be inside the bounds of an existing paragraph: '+index);
  if(this.units.slice(0,i).some(u=>u.fresh))for(let d=i;d>=0;d--)if(this.units[d].kind){if(this.units[d].kind!=='end')refuse('A new table cannot be filled in the same batch');break;}
  const clean=text.replace(/[\u0000-\u0008\u000c-\u001f\ue000-\uf8ff]/g,c=>c==='\n'?c:''),p=this.units[this.paraEnd(i)].p;
  const s=i>this.paraStart(i)?this.units[i-1].s:this.units[i].s||{};
  this.units.splice(i,0,...clean.split('').map(c=>this.char(c,s,p)));
 }
 deleteContentRange({range}){
  this.check(range);
  const a=range.startIndex-1,b=range.endIndex-1,cut=this.units.slice(a,b);
  if(b>=this.units.length)refuse('The range cannot include the newline character at the end of the segment');
  let depth=0;
  for(const u of cut){if(u.kind==='table')depth++;if(u.kind==='end')depth--;if(depth<0||(!depth&&['row','cell'].includes(u.kind)))refuse('Only a whole table can be deleted');}
  if(depth)refuse('Only a whole table can be deleted');
  if(this.units[b].kind)refuse('The newline before a table or at the end of a cell cannot be deleted');
  this.units.splice(a,b-a);
 }
 updateTextStyle({range,textStyle,fields}){
  this.check(range);
  for(let i=range.startIndex-1;i<range.endIndex-1;i++)if(this.isText(i))for(const field of fields.split(',')){
   delete this.units[i].s[field];if(textStyle[field]!==undefined&&textStyle[field]!==false)this.units[i].s[field]=textStyle[field];
  }
 }
 updateParagraphStyle({range,paragraphStyle,fields}){
  this.check(range);
  if(fields.split(',').includes('namedStyleType'))for(const [,end] of this.touched(range))this.units[end].p.named=paragraphStyle.namedStyleType||'NORMAL_TEXT';
 }
 deleteParagraphBullets({range}){this.check(range);for(const [,end] of this.touched(range))Object.assign(this.units[end].p,{list:null,level:0});}
 createParagraphBullets({range,bulletPreset}){
  this.check(range);
  const ends=this.touched(range).map(([a,b])=>[this.units[a],this.units[b],b]),first=this.touched(range)[0][0];
  const above=first>0&&this.units[first-1].c==='\n'?this.units[first-1].p.list:null;
  const list=above&&this.lists[above]===bulletPreset?above:'list-'+ ++this.count;
  this.lists[list]=bulletPreset;
  for(const [,end] of ends){
   const start=this.paraStart(this.units.indexOf(end));let tabs=0;
   while(this.units[start+tabs].c==='\t')tabs++;
   this.units.splice(start,tabs);Object.assign(end.p,{list,level:tabs});
  }
 }
 insertTable({rows,columns,location:{index}}){
  const i=index-1;
  if(!this.isText(i))refuse('A table must be inserted inside an existing paragraph');
  const p=this.units[this.paraEnd(i)].p,cell=()=>[{kind:'cell'},this.char('\n')];
  this.units.splice(i,0,this.char('\n',{},p),{kind:'table',fresh:true},...Array.from({length:rows},()=>[{kind:'row'},...Array.from({length:columns},cell).flat()]).flat(),{kind:'end'});
 }
 insertInlineImage({uri,location:{index}}){
  if(!this.isText(index-1))refuse('A picture must be inserted inside an existing paragraph');
  if(!this.takes(uri))refuse('There was a problem retrieving the image');
  const id='kix.'+ ++this.count;this.images[id]={sourceUri:uri};
  this.units.splice(index-1,0,{img:id,s:{}});
 }

 /* what the person does in the doc */
 plain(){return this.units.map(u=>u.c||'').join('');}
 find(words){
  const map=[],text=this.units.map((u,i)=>{if(!u.c)return '';map.push(i);return u.c;}).join(''),at=text.indexOf(words);
  if(at<0)throw Error('Not in the doc: '+words);
  return [map[at],map[at+words.length-1]+1];
 }
 type(words,instead){const [a,b]=this.find(words),{s}=this.units[a],p=this.units[this.paraEnd(a)].p;this.units.splice(a,b-a,...instead.split('').map(c=>this.char(c,s,p)));this.revision++;}
 style(words,s){const [a,b]=this.find(words);for(let i=a;i<b;i++)Object.assign(this.units[i].s,s);this.revision++;}
 add(words,named='NORMAL_TEXT'){this.units.splice(-1,0,...('\n'+words).split('').map(c=>this.char(c)));this.units.at(-1).p={...BLANK,named};this.revision++;}
 picture(sourceUri){const id='kix.'+ ++this.count;this.images[id]={sourceUri};this.units.splice(-1,0,{img:id,s:{}});this.revision++;}
 empty(){this.units=[this.char('\n')];this.revision++;}

 content(from,to){
  const out=[];
  for(let i=from;i<to;i++){
   if(this.units[i].kind==='table'){
    const start=i,rows=[];let depth=1;
    for(i++;depth;i++){
     const {kind}=this.units[i];
     if(kind==='end'){depth--;if(!depth)break;}
     if(kind==='row')rows.push({startIndex:i+1,tableCells:[]});
     if(kind==='cell'){let end=i+1;while(!this.units[end].kind)end++;rows.at(-1).tableCells.push({startIndex:i+1,endIndex:end+1,content:this.content(i+1,end)});i=end-1;}
    }
    out.push({startIndex:start+1,endIndex:i+2,table:{rows:rows.length,columns:rows[0].tableCells.length,tableRows:rows}});continue;
   }
   const end=this.paraEnd(i),{p}=this.units[end],elements=[];
   for(let n=i;n<=end;n++){
    const u=this.units[n],last=elements.at(-1);
    if(u.img){elements.push({startIndex:n+1,endIndex:n+2,inlineObjectElement:{inlineObjectId:u.img,textStyle:u.s}});continue;}
    if(last?.textRun&&same(last.textRun.textStyle,u.s)){last.textRun.content+=u.c;last.endIndex++;}
    else elements.push({startIndex:n+1,endIndex:n+2,textRun:{content:u.c,textStyle:{...u.s}}});
   }
   out.push({startIndex:i+1,endIndex:end+2,paragraph:{elements,paragraphStyle:{namedStyleType:p.named},...(p.list?{bullet:{listId:p.list,...(p.level?{nestingLevel:p.level}:{})}}:{})}});
   i=end;
  }
  return out;
 }
 get(){
  this.reads++;
  const level=preset=>({listProperties:{nestingLevels:Array.from({length:9},()=>preset.startsWith('NUM')?{glyphType:'DECIMAL'}:{glyphSymbol:'●'})}});
  return {documentId:this.id,revisionId:this.revisionId,title:this.title,tabs:[{tabProperties:{tabId:'t.0'},documentTab:{
   body:{content:[{endIndex:1,sectionBreak:{}},...this.content(0,this.units.length)]},
   lists:Object.fromEntries(Object.entries(this.lists).map(([id,preset])=>[id,level(preset)])),
   inlineObjects:Object.fromEntries(Object.entries(this.images).map(([id,{sourceUri}])=>[id,{inlineObjectProperties:{embeddedObject:{imageProperties:{contentUri:'https://lh3.googleusercontent.com/'+this.reads,...(sourceUri?{sourceUri}:{})}}}}]))}}]};
 }
}
const down=status=>Object.assign(Error('Upstream unavailable'),status?{status}:{});

/** A Google account with docs in it. `fail` holds faults for the next calls: a status, 'lost' (done, but no answer) or
    'dropped' (never arrived), each as [part of the address, fault]. */
function googleAccount(docs=[]){
 const drive=new Map(docs.map(doc=>[doc.id,doc])),calls=[],fail=[];
 async function google(url,payload){
  calls.push([url,payload]);
  const at=fail.findIndex(([part])=>url.includes(part)&&(part!=='?'||!payload)),fault=at<0?null:fail.splice(at,1)[0][1];
  if(typeof fault==='number')throw down(fault);
  if(fault&&fault.status)throw Object.assign(down(fault.status),fault);
  if(fault==='dropped')throw down();
  const answer=serve(url,payload);
  if(fault==='lost')throw down();
  return answer;
 }
 function serve(url,payload){
  if(url.endsWith('/documents')){const doc=new GoogleDoc({id:String(drive.size)+'n'.repeat(43),title:payload.title,takes:account.takes});drive.set(doc.id,doc);return {documentId:doc.id,title:doc.title,revisionId:doc.revisionId};}
  const id=/documents\/([^:?]+)/.exec(url)[1],doc=drive.get(id);
  if(!doc)refuse('Requested entity was not found.',404,'NOT_FOUND');
  return url.endsWith(':batchUpdate')?doc.batchUpdate(payload):JSON.parse(JSON.stringify(doc.get()));
 }
 const account={google,drive,calls,fail,takes:()=>true,writes:()=>calls.filter(([,payload])=>payload)};
 return account;
}
module.exports={GoogleDoc,googleAccount};
