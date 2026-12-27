'use strict';
// Replies to the emails Citebase sent, found only by the sent message's conversation. Mail content is untrusted data:
// only short plain fields leave this file. Every conversation is read, the one that waited longest first.
const crypto=require('node:crypto');
const {EMAIL,HEX32}=require('./mail-send');
const {GRAPH_ID,INTERNET_ID}=require('./outlook-mail');
const {classify}=require('./reply-words');
const PER_PAGE=50, MAX_PAGES=10, SNIPPET=240, AT_ONCE=4, SAVE_AT_ONCE=100, TIME_FOR_MAIL=90000;
const RECEIPT='.outlook-receipt.', CHECKED='.outlook-checked';

const clean=(value,limit)=>String(value||'').replace(/[\u0000-\u001f\u007f​-‏‪-‮⁦-⁩]+/g,' ').replace(/\s+/g,' ').trim().slice(0,limit);
const mark=conversation=>crypto.createHash('sha256').update(conversation).digest('hex').slice(0,16);
/** Microsoft is slow, busy or down. Never a reason to ask for a new sign-in. */
const isBusy=error=>!error?.status||error.status===408||error.status===429||error.status>=500;
/** This one conversation cannot be read. The others still can, so it never holds them up. */
const isItself=error=>error?.tooLarge===true||(!isBusy(error)&&error.status!==401&&error.status!==403&&!error.code);

/** Runs `one` for each item, `size` at a time. Stops starting new ones after the first error, or when `more` says no. */
async function eachOf(items,size,one,more=()=>true){
 let next=0,failed=null;
 await Promise.all(Array.from({length:Math.min(size,items.length)},async()=>{
  while(next<items.length&&!failed&&more()){const item=items[next++];try{await one(item);}catch(error){failed=failed||error;}}
 }));
 return failed;
}

/** Everything in one conversation that somebody else wrote. Our email began it, and an answer or a bounce can carry an
 *  earlier time than our receipt, so times are not compared. */
async function readConversation(receipt,graph,me){
 const filter="conversationId eq '"+receipt.conversationId.replace(/'/g,"''")+"'";
 const q=new URLSearchParams({$filter:filter,$select:'from,subject,receivedDateTime,bodyPreview,internetMessageId',$top:String(PER_PAGE)});
 let path='/me/messages?'+q.toString().replace(/\+/g,'%20');const found=[];
 for(let page=0;path&&page<MAX_PAGES;page++){
  const reply=await graph('GET',path);
  for(const m of Array.isArray(reply?.value)?reply.value:[]){
   const from=clean(m?.from?.emailAddress?.address,254).toLowerCase();
   const id=INTERNET_ID.test(m?.internetMessageId||'')?m.internetMessageId:null,received=Date.parse(m?.receivedDateTime);
   if(!id||id===receipt.internetMessageId||!EMAIL.test(from)||from===me||!Number.isFinite(received))continue;
   const subject=clean(m.subject,300);
   found.push({prospectId:receipt.prospectId,from,subject,receivedDate:new Date(received).toISOString(),
    snippet:clean(m.bodyPreview,SNIPPET),messageId:id,threadId:receipt.conversationId,classification:classify(from,subject,m.bodyPreview)});
  }
  const next=reply?.['@odata.nextLink'];
  path=typeof next==='string'&&next.startsWith('https://graph.microsoft.com/v1.0/me/')?next:null;
 }
 return found;
}

/**
 * Reads the conversations of all sent emails and saves what is new.
 * @param {{project:string,keys:Function,read:Function,write:Function,graph:Function,work:Function,self:string,now?:Function}} deps
 *  keys(prefix) lists saved record names; read(name) and write(name,value) are this project's own records
 * @returns {{checked:number,left:number,unreadable:number,busy:boolean,found:number,added:number,stopped:number,to_read:number,replies:object[]}}
 */
async function checkReplies({project,keys,read,write,graph,work,self,now=()=>Date.now()}){
 const me=String(self||'').toLowerCase(),start=now(),prefix='p.'+project+RECEIPT;
 const names=(await keys(prefix)).filter(k=>HEX32.test(k.slice(prefix.length))),receipts=[];
 const unread=await eachOf(names,8,async name=>{
  const r=await read(name);
  if(r?.provider==='outlook'&&r.status==='provider_accepted'&&GRAPH_ID.test(r.conversationId||'')&&typeof r.prospectId==='string')receipts.push(r);
 });
 if(unread)throw unread;
 const saved=await read('p.'+project+CHECKED),before=saved&&typeof saved.conversations==='object'&&saved.conversations||{};
 const when=r=>before[mark(r.conversationId)]||'';
 const waiting=[...new Map(receipts.map(r=>[r.conversationId,r])).values()]
  .sort((a,b)=>when(a).localeCompare(when(b))||String(b.sentAt).localeCompare(String(a.sentAt)));
 const found=[],done=[],seen=new Set();let unreadable=0,refused=null;
 const failed=await eachOf(waiting,AT_ONCE,async r=>{
  const at=new Date(now()).toISOString();let replies;
  try{replies=await readConversation(r,graph,me);}catch(error){if(!isItself(error))throw error;refused=error;unreadable++;return;}
  replies.forEach(one=>{if(!seen.has(one.messageId)){seen.add(one.messageId);found.push(one);}});
  done.push([mark(r.conversationId),at]);
 },()=>now()-start<TIME_FOR_MAIL);
 // Nothing at all could be read: that is a failure. Otherwise what was read is kept, and the rest is named.
 if(failed&&(!done.length||!isBusy(failed)))throw failed;
 if(refused&&!done.length&&!failed)throw refused;
 const total={added:0,stopped:0,to_read:0};let replies=[];
 for(let i=0;i===0||i<found.length;i+=SAVE_AT_ONCE){
  const answer=await work('outlook_replies_save',{replies:found.slice(i,i+SAVE_AT_ONCE)});
  for(const key of Object.keys(total))total[key]+=answer[key]||0;
  replies=answer.replies||[];
 }
 const current=new Set(waiting.map(r=>mark(r.conversationId)));
 const conversations=Object.fromEntries([...Object.entries(before),...done].filter(([key])=>current.has(key)));
 // Only an order for the next check: losing it means that everything is read again.
 await write('p.'+project+CHECKED,{conversations}).catch(()=>{});
 return {checked:done.length,left:waiting.length-done.length-unreadable,unreadable,busy:!!failed,found:found.length,...total,replies};
}

module.exports={checkReplies,readConversation,isBusy};
