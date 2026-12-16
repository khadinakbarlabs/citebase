'use strict';
// Slack alerts: sealing the webhook, building short Block Kit messages and choosing what to send.
// Pure functions only (no network), covered by tests/api/slack.test.cjs.
const crypto=require('node:crypto');

const WEBHOOK=/^https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9_/-]{10,200}$/;
const PER_FLUSH=4;          // alerts sent one by one per dashboard visit; the rest are counted in one line
const PER_DAY=20;           // Slack messages per project per day, test messages included
const TEST_GAP_MS=60000;    // one test message per minute
const MAX_AGE_MS=14*86400000; // queued alerts older than two weeks are dropped, not sent late
const KEEP_SENT=300;
const ORDER={weekly:0,high:1,medium:2,reply:3,good:4};
const MARK={high:':red_circle:',medium:':large_yellow_circle:',good:':large_green_circle:'};
const REPLY={interested:'interested',replied:'replied',placement_verified:'link placed',declined:'declined',later:'maybe later',
 paid_offer:'asked for payment',unsubscribed:'asked to stop',question:'has a question',out_of_office:'out of office',other:'replied'};

function crypt(key,binding,value,open=false){
 const buf=open?Buffer.from(value,'base64url'):null;
 const iv=open?buf.subarray(0,12):crypto.randomBytes(12);
 const c=open?crypto.createDecipheriv('aes-256-gcm',key,iv):crypto.createCipheriv('aes-256-gcm',key,iv);
 c.setAAD(Buffer.from(binding));
 if(open){c.setAuthTag(buf.subarray(12,28));return JSON.parse(Buffer.concat([c.update(buf.subarray(28)),c.final()]));}
 const sealed=Buffer.concat([c.update(JSON.stringify(value)),c.final()]);
 return Buffer.concat([iv,c.getAuthTag(),sealed]).toString('base64url');
}
const validWebhook=url=>typeof url==='string'&&WEBHOOK.test(url);
// Slack treats &, < and > as markup. Text from the project is shown as plain words.
const esc=(value,max=200)=>String(value==null?'':value).replace(/\s+/g,' ').trim().slice(0,max).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
const pct=n=>Math.round(100*n)+'%';
const plural=(n,one,many)=>n+' '+(n===1?one:many);

function frame(text,lines,link,label){
 const blocks=[{type:'section',text:{type:'mrkdwn',text:lines.join('\n').slice(0,2900)}}];
 if(link)blocks.push({type:'actions',elements:[{type:'button',text:{type:'plain_text',text:label||'Open Citebase'},url:link}]});
 return {text:text.slice(0,300),blocks,unfurl_links:false,unfurl_media:false};
}
function weekly(m,link){
 const lines=['*Weekly check for '+esc(m.project,60)+'*'];
 if(m.status==='failed')lines.push('The check did not finish. Open Schedules in Citebase to see why.');
 else if(m.status==='partial')lines.push('The check finished only in part.');
 if(typeof m.health_score==='number')lines.push('Site health: '+Math.round(m.health_score)+'/100');
 const counts=[m.high?plural(m.high,'urgent alert','urgent alerts'):'',m.medium?plural(m.medium,'thing to watch','things to watch'):'',m.good?plural(m.good,'piece of good news','pieces of good news'):''].filter(Boolean);
 lines.push(counts.length?counts.join(' · '):'Nothing got worse since the last check.');
 const ai=m.ai||{};
 for(const [name,word] of [['mentioned','mention'],['cited','cite']]){
  const r=ai[name];
  if(r&&typeof r.now==='number'&&typeof r.before==='number')lines.push('AI answers '+word+' you: '+pct(r.now)+' (was '+pct(r.before)+')');
 }
 if(m.tracking==='failed')lines.push('Google positions and backlinks could not be checked this time.');
 return frame('Citebase weekly check: '+(counts.join(', ')||'no new problems'),lines,link,'Open dashboard');
}
function alert(m,link){
 const items=(Array.isArray(m.items)?m.items:[]).slice(0,3).map(i=>'• '+esc(i,140));
 const title=esc(m.title)||'Something changed in your project.';
 return frame('Citebase: '+title,[(MARK[m.severity]||MARK.medium)+' *'+title+'*',...items],link,'See what to do');
}
function reply(m,link){
 const who=esc(m.from,120)||'A contact', site=esc(m.prospect,120);
 const kind=REPLY[m.classification]||REPLY.other;
 return frame('New outreach reply ('+kind+')',[':envelope_with_arrow: *New outreach reply*',who+(site?' ('+site+')':'')+' · '+kind,'Read it in your mail app.'],link,'Open Outreach');
}
function more(n,link){return frame('Citebase: '+plural(n,'more alert','more alerts'),[plural(n,'more alert is','more alerts are')+' waiting in Citebase.'],link,'Open dashboard');}
function testMessage(project,link){
 return frame('Citebase is connected to this channel',[':white_check_mark: *Citebase is connected to this channel.*','Alerts for '+esc(project,60)+' will show up here: drops in Google or AI answers, new outreach replies and a weekly summary.'],link,'Open dashboard');
}
// base is the project's dashboard address, e.g. https://site/app/#/p/<project>
function render(m,base){
 if(m.kind==='weekly')return weekly(m,base);
 if(m.kind==='reply')return reply(m,base+'/outreach');
 return alert(m,base);
}
function rank(m){return m.kind==='alert'?ORDER[m.severity]??ORDER.medium:ORDER[m.kind]??9;}
const today=now=>new Date(now).toISOString().slice(0,10);
// Daily budget left, counting messages already sent today.
function budget(state,now){return state.day===today(now)?Math.max(0,PER_DAY-(state.count||0)):PER_DAY;}
// queued: [{key,value}] from the outbox. Returns what to send now, which records to remove, and the new state.
// Every queued record is removed: unsent ones are duplicates, too old, or over today's budget (then counted in one line).
function plan(queued,state,now){
 state=state||{};
 const sent=new Set(state.sent||[]),fresh=[],remove=[];
 for(const q of queued){
  remove.push(q.key);
  const m=q.value;
  if(!m||typeof m!=='object'||!['weekly','alert','reply'].includes(m.kind))continue;
  const id=typeof m.id==='string'?m.id:null;
  if(!id||sent.has(id))continue;
  if(!(Date.parse(m.created_at)>now-MAX_AGE_MS))continue;
  sent.add(id);fresh.push(m);
 }
 fresh.sort((a,b)=>rank(a)-rank(b)||String(a.created_at).localeCompare(String(b.created_at)));
 const room=budget(state,now);
 const individual=fresh.slice(0,Math.min(PER_FLUSH,room));
 const rest=fresh.length-individual.length;
 const send=individual.map(m=>({kind:m.kind,message:m}));
 if(rest>0&&room>individual.length)send.push({kind:'more',count:rest});
 const day=today(now);
 const next={...state,sent:[...sent].slice(-KEEP_SENT),day,count:(state.day===day?state.count||0:0)+send.length};
 return {send,remove,state:next};
}
function canTest(state,now){state=state||{};return budget(state,now)>0&&now-(state.test_at||0)>=TEST_GAP_MS;}

module.exports={crypt,validWebhook,render,more,testMessage,plan,canTest,budget,esc,PER_FLUSH,PER_DAY,TEST_GAP_MS,MAX_AGE_MS};
