'use strict';
// Export to Google Sheets: one spreadsheet per project, made and later updated by Citebase.
// Uses only the drive.file scope, so Citebase can open the spreadsheets it created and nothing else in the user's Drive.
const SHEETS='https://sheets.googleapis.com/v4/spreadsheets';
const MAX_ROWS=500;      // per tab, header included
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
 return String(Array.isArray(value)?value.join(', '):value).slice(0,MAX_CELL);
}
const list=value=>Array.isArray(value)?value:[];
function table(header,rows){
 const body=rows.slice(0,MAX_ROWS-1).map(r=>r.map(cell));
 return [header,...(body.length?body:[[EMPTY]])];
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
 const cited=table(['Site AI cites','Answers citing it','Answers naming rivals, not you','AI assistants','Rivals named'],sites);
 return [...top,[],...cited].slice(0,MAX_ROWS);
}
function prospectsTab(work){
 // Field names as prospects_list returns them (connector/work_outreach.py).
 const reply=r=>r&&r.classification?String(r.classification).replace(/_/g,' ')+(r.date?' ('+r.date+')':''):'';
 const rows=list(work?.prospects).map(p=>[p.sourceUrl||'',p.email,p.recipientType,p.outcome,p.lastContact||'',p.nextFollowUp||'',
  reply(p.lastReply),p.draft?(p.draft.approved?'Approved':'Drafted'):'',p.readerFit||'']);
 return table(['Their page','Email','Type','Outreach status','Last contact','Next follow-up','Last reply','Email draft','Why them'],rows);
}
function planTab(plan){
 const rows=list(plan?.sections).flatMap(s=>list(s.items).map(i=>[s.label||s.area,i.priority,i.title,i.why,i.how,list(i.pages)]));
 return table(['Area','Priority','What to do','Why','How','Pages'],rows);
}
// Six tabs from the records the dashboard already shows. A source that could not be read says so instead of looking empty.
const FAILED=[['Could not read this part of your project. Try the export again later.']];
function buildTabs({history,gsc,ga4,plan,prospects}){
 const bad=(...values)=>values.some(v=>v instanceof Error);
 return [
  {title:'Search',values:bad(gsc)?FAILED:searchTab(gsc)},
  {title:'Traffic',values:bad(ga4)||(!ga4&&bad(history))?FAILED:trafficTab(ga4,history)},
  {title:'Rankings',values:bad(history)?FAILED:rankingsTab(history)},
  {title:'AI answers',values:bad(history)?FAILED:answersTab(history)},
  {title:'Backlink prospects',values:bad(prospects)?FAILED:prospectsTab(prospects)},
  {title:'Action plan',values:bad(plan)?FAILED:planTab(plan)}];
}
function sheetTitle(site){
 const name=String(site||'').replace(/^https?:\/\//,'').replace(/\/+$/,'').slice(0,80);
 return 'Citebase – '+(name||'project');
}
const quoted=title=>"'"+title.replace(/'/g,"''")+"'";
const urlOf=id=>'https://docs.google.com/spreadsheets/d/'+id+'/edit';
// google(url, payload?) is the signed-in Google request: GET without a payload, POST with one.
// It throws an Error with .status for an HTTP error.
async function existing(google,id){
 if(!ID.test(id||''))return null;
 try{return await google(SHEETS+'/'+id+'?fields=spreadsheetId,sheets.properties(sheetId,title)');}
 catch(error){if(error?.status===404||error?.status===403)return null;throw error;}  // deleted, or made with another Google account
}
async function exportSheet(google,{title,tabs,savedId}){
 let sheet=await existing(google,savedId),created=false;
 if(!sheet){
  sheet=await google(SHEETS,{properties:{title},sheets:tabs.map(t=>({properties:{title:t.title,gridProperties:{frozenRowCount:1}}}))});
  if(!ID.test(sheet?.spreadsheetId||''))throw Error('Spreadsheet not created');
  created=true;
 }else{
  if(sheet.spreadsheetId!==savedId)throw Error('Unexpected spreadsheet');
  const have=new Set(list(sheet.sheets).map(s=>s.properties?.title));
  const missing=tabs.filter(t=>!have.has(t.title));
  if(missing.length)await google(SHEETS+'/'+savedId+':batchUpdate',
   {requests:missing.map(t=>({addSheet:{properties:{title:t.title,gridProperties:{frozenRowCount:1}}}}))});
  await google(SHEETS+'/'+savedId+'/values:batchClear',{ranges:tabs.map(t=>quoted(t.title))});
 }
 const id=sheet.spreadsheetId;
 await google(SHEETS+'/'+id+'/values:batchUpdate',{valueInputOption:'RAW',data:tabs.map(t=>({range:quoted(t.title)+'!A1',values:t.values}))});
 return {spreadsheetId:id,url:urlOf(id),created,tabs:tabs.map(t=>t.title)};
}
module.exports={buildTabs,exportSheet,sheetTitle,aiSource,urlOf,AI_REFERRERS,BARE_NAMES,MAX_ROWS,MAX_CELL,ID};
