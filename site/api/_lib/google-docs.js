'use strict';
// "Open in Google Docs" for Citebase drafts, with the user's own drive.file grant (non-sensitive: Citebase can
// only open the docs it created). Export writes one draft into a doc (title, headings, paragraphs, bullet and
// numbered lists, links) and re-export replaces the same doc's body. Import reads the doc back as plain
// Markdown-style text. Doc text is data: it is only stored and checked by Citebase, never acted on.
const DOCS='https://docs.googleapis.com/v1/documents';
const MAX_TEXT=60000;
const MAX_PARAGRAPHS=3000;
const DOC_ID=/^[A-Za-z0-9_-]{20,128}$/;
const CONTROL=/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;
const HEADING=/^(#{1,6})\s+(.*)$/, BULLET=/^\s*[-*•]\s+(.*)$/, NUMBER=/^\s*\d{1,3}[.)]\s+(.*)$/;
const LINK=/\[([^\]\n]{1,500})\]\((https?:\/\/[^\s()]{1,2000})\)/g;
const STYLE={1:'HEADING_1',2:'HEADING_2',3:'HEADING_3',4:'HEADING_4',5:'HEADING_5',6:'HEADING_6'};

function fail(message){const error=new Error(message);error.userMessage=message;return error;}
const clean=text=>String(text||'').replace(/\r\n?/g,'\n').replace(CONTROL,'');

// One paragraph of draft text: its visible words, style, list type and link ranges (relative to the paragraph).
function paragraph(line){
 let style='NORMAL_TEXT',list=null,text=line.trim(),m;
 if((m=HEADING.exec(text))){style=STYLE[m[1].length];text=m[2].trim();}
 else if((m=BULLET.exec(line))){list='BULLET';text=m[1].trim();}
 else if((m=NUMBER.exec(line))){list='NUMBERED';text=m[1].trim();}
 const links=[];let out='',last=0;
 for(const found of text.matchAll(LINK)){
  out+=text.slice(last,found.index);
  links.push({start:out.length,end:out.length+found[1].length,url:found[2]});
  out+=found[1];last=found.index+found[0].length;
 }
 return {text:out+text.slice(last),style,list,links};
}

// Neighbouring paragraphs that share a value (a style, or a list type) become one range.
function runs(paras,key){
 const out=[];
 for(const p of paras){
  const prev=out[out.length-1],end=p.start+p.text.length;
  if(prev&&prev.value===p[key]&&prev.endIndex===p.start-1)prev.endIndex=end;
  else out.push({value:p[key],startIndex:p.start,endIndex:end});
 }
 return out;
}

// The batchUpdate requests that write title + body into an empty document body starting at index 1.
function toRequests(title,body){
 const draft=clean(body);
 if(draft.length>MAX_TEXT)throw fail('This draft is too long for one Google Doc. Shorten it first.');
 const paras=[{text:clean(title).split('\n')[0].trim()||'Untitled draft',style:'TITLE',list:null,links:[]},
  ...draft.split('\n').map(paragraph).filter(p=>p.text)];
 if(paras.length>MAX_PARAGRAPHS)throw fail('This draft has too many paragraphs for one Google Doc.');
 let index=1;
 for(const p of paras){p.start=index;index+=p.text.length+1;}
 const all={startIndex:1,endIndex:index-1};
 const requests=[{insertText:{location:{index:1},text:paras.map(p=>p.text).join('\n')}},
  {deleteParagraphBullets:{range:all}},
  {updateTextStyle:{range:all,textStyle:{},fields:'link,bold,italic,underline'}}];
 for(const r of runs(paras,'style'))requests.push({updateParagraphStyle:{range:{startIndex:r.startIndex,endIndex:r.endIndex},
  paragraphStyle:{namedStyleType:r.value},fields:'namedStyleType'}});
 for(const r of runs(paras,'list'))if(r.value)requests.push({createParagraphBullets:{range:{startIndex:r.startIndex,endIndex:r.endIndex},
  bulletPreset:r.value==='BULLET'?'BULLET_DISC_CIRCLE_SQUARE':'NUMBERED_DECIMAL_ALPHA_ROMAN'}});
 for(const p of paras)for(const l of p.links)requests.push({updateTextStyle:{range:{startIndex:p.start+l.start,endIndex:p.start+l.end},
  textStyle:{link:{url:l.url}},fields:'link'}});
 return requests;
}

// A doc read back as text: Markdown headings, "- " / "1. " list items and [text](url) links; tables as rows.
function runsText(elements){
 const parts=[];
 for(const e of elements||[]){
  const run=e.textRun;if(!run||typeof run.content!=='string')continue;
  const url=run.textStyle?.link?.url,text=run.content.replace(/\n$/,'');
  const prev=parts[parts.length-1];
  if(prev&&prev.url===url)prev.text+=text;else parts.push({text,url});
 }
 return parts.map(p=>p.url&&/^https?:\/\//.test(p.url)&&p.text.trim()?'['+p.text+']('+p.url+')':p.text).join('').replace(/\u000b/g,' ');
}
function fromDoc(doc){
 let title=null;
 const blocks=[],counters=new Map(),lists=doc?.lists||{};
 function numbered(bullet){
  const level=lists[bullet.listId]?.listProperties?.nestingLevels?.[bullet.nestingLevel||0];
  return !!level&&!level.glyphSymbol&&!!level.glyphType&&!['GLYPH_TYPE_UNSPECIFIED','NONE'].includes(level.glyphType);
 }
 function para(p,inTable){
  const text=runsText(p.elements).trim();
  if(!text)return null;
  const style=p.paragraphStyle?.namedStyleType||'NORMAL_TEXT';
  if(!inTable&&style==='TITLE'&&title===null){title=text;return null;}
  if(p.bullet){
   const level=Math.min(p.bullet.nestingLevel||0,5),key=p.bullet.listId+':'+level;
   const mark=numbered(p.bullet)?(counters.set(key,(counters.get(key)||0)+1).get(key))+'. ':'- ';
   return {text:'  '.repeat(level)+mark+text,list:true};
  }
  const m=/^HEADING_([1-6])$/.exec(style);
  return {text:m?'#'.repeat(+m[1])+' '+text:style==='SUBTITLE'||style==='TITLE'?'## '+text:text,list:false};
 }
 for(const el of doc?.body?.content||[]){
  if(el.paragraph){
   const b=para(el.paragraph,false);
   if(b)blocks.push(b);
   if(!b?.list)counters.clear(); // numbering restarts after any non-list paragraph
   continue;
  }
  for(const row of el.table?.tableRows||[]){
   const cells=(row.tableCells||[]).map(c=>(c.content||[]).map(x=>x.paragraph?para(x.paragraph,true)?.text:'').filter(Boolean).join(' '));
   if(cells.some(Boolean))blocks.push({text:cells.join(' | '),list:false});
  }
 }
 const text=clean(blocks.map((b,i)=>(i?(b.list&&blocks[i-1].list?'\n':'\n\n'):'')+b.text).join('')).trim();
 if(text.length>MAX_TEXT)throw fail('This Google Doc is too long to bring back. Shorten it to under 60,000 characters.');
 return {title:title?clean(title).split('\n')[0].slice(0,200):null,text};
}

function target(body){
 const kind=body?.kind,id=body?.id;
 if(!['content','outreach'].includes(kind)||typeof id!=='string'||!/^[A-Za-z0-9-]{3,80}$/.test(id))throw fail('Choose a saved draft.');
 return {kind,id};
}
async function exportDraft(body,{work,google,requireActive}){
 const which=target(body);
 const {draft,google_doc:link}=await work('doc_draft_get',which);
 const requests=toRequests(draft.title,draft.body);
 let docId=link?.doc_id&&DOC_ID.test(link.doc_id)?link.doc_id:null,created=false,end=1;
 if(docId){
  // drive.file opens the doc only while it exists and Citebase made it; otherwise start a fresh one.
  try{const doc=await google(DOCS+'/'+docId+'?fields=body(content(endIndex))');end=doc.body?.content?.at(-1)?.endIndex||1;}
  catch{docId=null;}
 }
 if(!docId){
  const made=await google(DOCS,{title:String(draft.title||'Citebase draft').slice(0,200)});
  if(typeof made?.documentId!=='string'||!DOC_ID.test(made.documentId))throw Error('No document id');
  docId=made.documentId;created=true;end=1;
 }
 const clear=end>2?[{deleteContentRange:{range:{startIndex:1,endIndex:end-1}}}]:[];
 await requireActive();
 await google(DOCS+'/'+docId+':batchUpdate',{requests:[...clear,...requests]});
 const saved=await work('doc_link_save',{...which,doc_id:docId,exported_revision:draft.revision});
 return {exported:true,new_doc:created,url:saved.google_doc.url,google_doc:saved.google_doc};
}
async function importDraft(body,{work,google,requireActive}){
 const which=target(body);
 const {draft,google_doc:link}=await work('doc_draft_get',which);
 if(!link?.doc_id||!DOC_ID.test(link.doc_id))throw fail('Open this draft in Google Docs first.');
 let doc;
 try{doc=await google(DOCS+'/'+link.doc_id+'?fields=title,lists,body(content(paragraph,table))');}
 catch{throw fail('Citebase could not open that Google Doc. It may have been deleted. Open the draft in Google Docs again.');}
 const read=fromDoc(doc);
 if(!read.text)throw fail('The Google Doc is empty. Nothing was brought back.');
 await requireActive();
 const result=await work('doc_import_save',{...which,doc_id:link.doc_id,title:read.title||draft.title,text:read.text,expected_revision:draft.revision});
 return {imported:true,edited_in:'google_docs',checks:result.checks,draft:result.draft};
}
async function docsAction(body,deps){
 if(body.action==='export')return exportDraft(body,deps);
 if(body.action==='import')return importDraft(body,deps);
 throw fail('Unknown Google Docs step.');
}
module.exports={docsAction,exportDraft,importDraft,toRequests,fromDoc,paragraph,MAX_TEXT};
