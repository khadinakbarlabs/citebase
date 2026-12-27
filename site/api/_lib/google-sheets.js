'use strict';
// Export to Google Sheets: one spreadsheet per project, made and later updated by Citebase.
// Uses only the drive.file scope, so Citebase can open the spreadsheets it created and nothing else in the user's Drive.
const {say,nothingChanged,passing,gone,plainly,twice}=require('./google-busy');
const SHEETS='https://sheets.googleapis.com/v4/spreadsheets';
const MAX_ROWS=500;      // per table, header included. Two tables with a line between them fit in the 1,000 rows of a new tab.
const MAX_CELL=1000;     // characters per cell, well under Google's 50,000 limit
const EMPTY='Nothing saved yet.';
const ID=/^[A-Za-z0-9_-]{20,100}$/;
// Mirrors site/app/traffic-sources.js (tests/api/google_sheets.test.cjs keeps them equal).
const AI_REFERRERS={'chatgpt.com':'ChatGPT','chat.openai.com':'ChatGPT','openai.com':'ChatGPT','perplexity.ai':'Perplexity','claude.ai':'Claude',
 'gemini.google.com':'Gemini','copilot.microsoft.com':'Copilot','copilot.com':'Copilot','you.com':'You.com','phind.com':'Phind','meta.ai':'Meta AI',
 'grok.com':'Grok','chat.mistral.ai':'Mistral','chat.deepseek.com':'DeepSeek','duckduckgo.com/aichat':'DuckDuckGo AI'};
const BARE_NAMES={chatgpt:'ChatGPT',perplexity:'Perplexity',claude:'Claude',gemini:'Gemini',copilot:'Copilot',grok:'Grok',deepseek:'DeepSeek'};
const escapeRegex=text=>text.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
function aiSource(value){
 const text=String(value==null?'':value).trim().toLowerCase().replace(/^https?:\/\//,'').replace(/^www\./,'');
 if(Object.hasOwn(BARE_NAMES,text))return BARE_NAMES[text];
 for(const host in AI_REFERRERS)if(new RegExp('^([a-z0-9-]+\\.)*'+escapeRegex(host)+'(\\s|/|\\?|$)').test(text))return AI_REFERRERS[host];
 return null;
}
// A cell value Sheets stores as typed: numbers stay numbers, everything else is short plain text.
// Values are written RAW, so text starting with "=" is never run as a formula.
function cell(value){
 if(typeof value==='number')return Number.isFinite(value)?value:'';
 if(typeof value==='boolean')return value?'Yes':'No';
 if(value==null)return '';
 const text=String(Array.isArray(value)?value.join(', '):value);
 return text.length>MAX_CELL?text.slice(0,MAX_CELL-1)+'…':text;
}
const list=value=>Array.isArray(value)?value:[];
// A table that was cut says so at the end of its first line, which stays in view.
function table(header,rows,most=MAX_ROWS-1){
 const body=rows.slice(0,most).map(r=>r.map(cell));
 return [rows.length>most?[...header,'Showing '+most+' of '+rows.length]:header,...(body.length?body:[[EMPTY]])];
}
function searchTab(gsc){
 const rows=list(gsc?.rows).map(r=>[r.term,r.clicks,r.impressions,r.position]);
 return table(['Search','Clicks','Views','Average position'+(gsc?.start_date?' ('+gsc.start_date+' to '+gsc.end_date+')':'')],rows);
}
function trafficTab(ga4,history){
 if(ga4){
  const visits=list(ga4.rows).map(r=>({...r,assistant:typeof r.assistant==='string'?r.assistant:aiSource(r.source)})).filter(r=>r.assistant)
   .sort((a,b)=>(b.sessions||0)-(a.sessions||0)).map(r=>[r.assistant,r.source,r.sessions]);
  return table(['AI assistant','Source','Visits'+(ga4.start_date?' ('+ga4.start_date+' to '+ga4.end_date+')':'')],visits);
 }
 const months=list(history?.ai_traffic?.by_month).map(m=>[m.month,m.ai_visits??m.ai??null,m.visits??m.total??null]);
 return table(['Month','Visits from AI','All visits'],months);
}
function rankingsTab(history){
 const rows=list(history?.ranks?.positions).map(r=>[r.keyword,r.engine,r.now??'Not found',r.before??'',r.moved_up_by??'']);
 return table(['Search','Search engine','Position now','Position before','Moved up by'],rows);
}
function answersTab(history){
 const questions=list(history?.questions).map(q=>[q.question,q.type,q.answers,q.recommended,q.before?q.before.recommended:'',q.before?(q.before.now_recommended??q.recommended):'']);
 const sites=list(history?.citation_gap).map(s=>[s.site,s.answers_citing_it,s.answers_for_rivals_without_you,s.engines,s.rivals_named]);
 const top=table(['Question','Type','AI answers','Answers that recommend you','Recommended in the round before','Recommended now, counted the same way'],questions);
 const cited=table(['Site AI cites','Answers citing it','Answers naming rivals, not you','AI assistants','Rivals named'],sites,MAX_ROWS-2);
 return [...top,[],...cited];
}
// Addresses of other people go into the sheet only when the person ticked the box for this export.
const ADDRESS=/[\w.+'-]+(?:@|%40)[a-z0-9-]+(?:\.[a-z0-9-]+)+/gi;
const withoutAddresses=values=>values.map(row=>row.map(value=>typeof value==='string'?value.replace(ADDRESS,'(email left out)'):value));
function prospectsTab(work,contacts){
 // Field names as prospects_list returns them (connector/work_outreach.py).
 const reply=r=>r&&r.classification?String(r.classification).replace(/_/g,' ')+(r.date?' ('+r.date+')':''):'';
 const rows=list(work?.prospects).map(p=>[p.sourceUrl||'',...(contacts?[p.email]:[]),p.recipientType,p.outcome,p.lastContact||'',p.nextFollowUp||'',
  reply(p.lastReply),p.draft?(p.draft.approved?'Approved':'Drafted'):'',p.readerFit||'']);
 return table(['Their page',...(contacts?['Email']:[]),'Type','Outreach status','Last contact','Next follow-up','Last reply','Email draft','Why them'],rows);
}
function planTab(plan){
 const rows=list(plan?.sections).flatMap(s=>list(s.items).map(i=>[s.label||s.area,i.priority,i.title,i.why,i.how,list(i.pages)]));
 return table(['Area','Priority','What to do','Why','How','Pages'],rows);
}
// Six tabs from the records the dashboard already shows. A source that could not be read says so instead of looking empty.
const FAILED=[['Could not read this part of your project. Try the export again later.']];
function buildTabs({history,gsc,ga4,plan,prospects,contacts}){
 const asked=contacts===true,safe=asked?values=>values:withoutAddresses;
 const bad=(...values)=>values.some(v=>v instanceof Error);
 return [
  {title:'Search',values:bad(gsc)?FAILED:searchTab(gsc)},
  {title:'Traffic',values:bad(ga4)||(!ga4&&bad(history))?FAILED:trafficTab(ga4,history)},
  {title:'Rankings',values:bad(history)?FAILED:rankingsTab(history)},
  {title:'AI answers',values:bad(history)?FAILED:answersTab(history)},
  {title:'Backlink prospects',values:bad(prospects)?FAILED:safe(prospectsTab(prospects,asked))},
  {title:'Action plan',values:bad(plan)?FAILED:safe(planTab(plan))}];
}
function sheetTitle(site){
 const name=String(site||'').replace(/^https?:\/\//,'').replace(/\/+$/,'').slice(0,80);
 return 'Citebase – '+(name||'project');
}
const quoted=title=>"'"+title.replace(/'/g,"''")+"'";
const urlOf=id=>'https://docs.google.com/spreadsheets/d/'+id+'/edit';
// google(url, payload?) is the signed-in Google request (client in google-busy.js): GET without a payload, POST with one.
async function existing(google,id){
 if(!ID.test(id||''))return null;
 try{return await twice(()=>google(SHEETS+'/'+id+'?fields=spreadsheetId,sheets.properties(sheetId,title)'));}
 catch(error){if(gone(error))return null;throw plainly(error);}  // deleted, or made with another Google account
}
const newTab=t=>({properties:{title:t.title,gridProperties:{frozenRowCount:1}}});
// Making a spreadsheet is never tried twice: when the answer got lost, the first one may be there.
async function make(google,title,tabs){
 let sheet;
 try{sheet=await google(SHEETS,{properties:{title},sheets:tabs.map(newTab)});}
 catch(error){
  if(error?.status)throw plainly(error);
  throw say('We don’t know if Google made the sheet. Look in your Google Drive before you try again.',{unsure:true,
   look:{url:'https://drive.google.com/drive/search?q='+encodeURIComponent(title),label:'Look in Google Drive'}});
 }
 if(!ID.test(sheet?.spreadsheetId||''))throw nothingChanged();
 return sheet;
}
async function addMissing(google,sheet,tabs){
 const missing=of=>{const have=new Set(list(of.sheets).map(s=>s.properties?.title));return tabs.filter(t=>!have.has(t.title));};
 const add=wanted=>google(SHEETS+'/'+sheet.spreadsheetId+':batchUpdate',{requests:wanted.map(t=>({addSheet:newTab(t)}))});
 if(!missing(sheet).length)return;
 try{await add(missing(sheet));}
 catch(error){
  if(!passing(error))throw plainly(error);
  const left=missing(await existing(google,sheet.spreadsheetId)||sheet);  // the answer may have got lost, not the tabs
  if(left.length)await add(left).catch(again=>{throw plainly(again);});
 }
}
// made(id): keeps the id of a new spreadsheet before anything is written, so the next export finds it whatever happens.
async function exportSheet(google,{title,tabs,savedId,made=async()=>{}}){
 let sheet=await existing(google,savedId);
 const created=!sheet;
 if(created){
  sheet=await make(google,title,tabs);
  await twice(()=>made(sheet.spreadsheetId)).catch(()=>{throw say('Citebase could not save the link to your new Google Sheet. The sheet is still empty: delete it, then export again.',{look:{url:urlOf(sheet.spreadsheetId),label:'Open the empty sheet'}});});
 }else{
  if(sheet.spreadsheetId!==savedId)throw Error('Unexpected spreadsheet');
  await addMissing(google,sheet,tabs);
  await twice(()=>google(SHEETS+'/'+savedId+'/values:batchClear',{ranges:tabs.map(t=>quoted(t.title))})).catch(error=>{
   if(error?.status)throw plainly(error);
   throw say('We don’t know if your Google Sheet was cleared. Export again in a minute to fill it.',{unsure:true});
  });
 }
 const id=sheet.spreadsheetId;
 try{await twice(()=>google(SHEETS+'/'+id+'/values:batchUpdate',{valueInputOption:'RAW',data:tabs.map(t=>({range:quoted(t.title)+'!A1',values:t.values}))}));}
 catch{throw say('Google stopped answering halfway. Your Google Sheet may be empty now. Export again in a minute.',{status:503});}
 return {spreadsheetId:id,url:urlOf(id),created,tabs:tabs.map(t=>t.title)};
}
module.exports={buildTabs,exportSheet,sheetTitle,aiSource,urlOf,AI_REFERRERS,BARE_NAMES,MAX_ROWS,MAX_CELL,ID};
