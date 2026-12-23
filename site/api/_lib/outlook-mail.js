'use strict';
// Outlook / Microsoft 365 mail through Microsoft Graph: send one approved draft, and look up replies
// to messages Citebase sent. Mail content is untrusted data: only short plain fields leave this file.
const crypto=require('node:crypto');
const GRAPH='https://graph.microsoft.com/v1.0';
const fields=['to','subject','body','version'];
const GRAPH_ID=/^[A-Za-z0-9+/=_-]{1,512}$/;
const INTERNET_ID=/^<[^<>\s]{1,500}>$/;
const EMAIL=/^[a-zA-Z0-9._%+'-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,63}$/;
const MAX_REPLY=2*1024*1024;
// How many recent sent emails one reply check looks at, and how many messages per conversation.
const MAX_THREADS=25, PER_THREAD=10, SNIPPET=240;

/** Graph call bounded in time and size. Accepts empty 202/204 replies (sending returns no body). */
function client(accessToken,fetcher=fetch){
 return async (method,path,payload)=>{
  const res=await fetcher(GRAPH+path,{method,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(20000),
   headers:{Authorization:'Bearer '+accessToken,'Content-Type':'application/json',Accept:'application/json'},
   body:payload?JSON.stringify(payload):undefined});
  if(!res.ok){await res.body?.cancel();const e=Error('Outlook unavailable');e.status=res.status;throw e;}
  if(res.status===202||res.status===204||!res.body)return null;
  const chunks=[];let size=0;
  for await(const chunk of res.body){size+=chunk.byteLength;if(size>MAX_REPLY)throw Error('Reply too large');chunks.push(chunk);}
  const text=Buffer.concat(chunks).toString('utf8');
  return text?JSON.parse(text):null;
 };
}

function validDraft(input){
 return !!input&&!Object.keys(input).some(k=>!['prospectId','confirm',...fields].includes(k))&&
  input.confirm===true&&typeof input.prospectId==='string'&&!!input.prospectId&&input.prospectId.length<=128&&
  /^[a-f0-9]{32}$/.test(input.version)&&typeof input.to==='string'&&input.to.length<=254&&EMAIL.test(input.to)&&
  typeof input.subject==='string'&&!!input.subject&&input.subject.length<=500&&!/[\u0000-\u001f\u007f]/.test(input.subject)&&
  typeof input.body==='string'&&!!input.body&&input.body.length<=50000;
}

/**
 * Send one approved draft. Same safety as Gmail: the exact draft is re-read, a single-use claim is taken,
 * then Outlook is called once. A Graph draft is created first so the sent message has ids we can match
 * replies against; it is then sent (Outlook keeps a copy in Sent Items).
 * @param {object} input exact confirmed draft from the browser
 * @param {{work:Function,graph:Function,save:Function,now?:Function}} deps
 */
async function dispatch(input,{work,graph,save,now=()=>new Date()}){
 if(!validDraft(input))throw Error('Invalid confirmation');
 const prepared=await work('outreach_prepare',{prospectId:input.prospectId,version:input.version});
 if(fields.some(k=>input[k]!==prepared[k]))throw Error('Draft changed');
 const claim=await work('outreach_claim',input);
 if(!/^[a-f0-9]{32}$/.test(claim.claimId)||fields.some(k=>claim[k]!==prepared[k]))throw Error('Invalid claim');
 let made;
 try{
  made=await graph('POST','/me/messages',{subject:prepared.subject,body:{contentType:'Text',content:prepared.body},
   toRecipients:[{emailAddress:{address:prepared.to}}]});
  if(!GRAPH_ID.test(made?.id||'')||!GRAPH_ID.test(made?.conversationId||''))throw Error('Missing draft');
  await graph('POST','/me/messages/'+encodeURIComponent(made.id)+'/send');
 }catch{
  return {status:'outcome_unknown',error:'Outlook did not confirm sending. Check your Sent Items and Drafts folders. This draft version is closed.'};
 }
 // A short, stable receipt id: the Graph id itself has characters the project records do not accept.
 const messageId=crypto.createHash('sha256').update(made.id).digest('hex').slice(0,40);
 const receipt={provider:'outlook',prospectId:input.prospectId,version:input.version,claimId:claim.claimId,messageId,
  status:'provider_accepted',to:prepared.to,sentAt:now().toISOString(),conversationId:made.conversationId,
  internetMessageId:INTERNET_ID.test(made.internetMessageId||'')?made.internetMessageId:null};
 let receiptSaved=true,recorded=true;
 try{await save(receipt);}catch{receiptSaved=false;}
 // Records the send against limits and follow-up timing. Best effort: the receipt above is the source of truth.
 try{await work('outreach_finish',{prospectId:input.prospectId,version:input.version,claimId:claim.claimId,messageId});}catch{recorded=false;}
 return {status:receipt.status,messageId,receiptSaved,recorded};
}

const clean=(value,limit)=>String(value||'').replace(/[\u0000-\u001f\u007f​-‏‪-‮⁦-⁩]+/g,' ').replace(/\s+/g,' ').trim().slice(0,limit);
const AUTO=/^(automatic reply|auto(?:matic)?[- ]?reply|out of (?:the )?office|abwesend|réponse automatique|respuesta automática)\b/i;
const BOUNCE=/^(undeliverable|delivery (?:status notification|has failed|failure)|mail delivery (?:failed|subsystem)|returned mail)\b/i;
/** Plain rule, no AI: auto replies and bounces are told apart from real replies. */
function classify(from,subject){
 if(/^(mailer-daemon|postmaster|microsoftexchange[^@]*)@/i.test(from)||BOUNCE.test(subject))return 'bounced';
 if(AUTO.test(subject))return 'auto_reply';
 return 'other';
}

/**
 * Replies to messages Citebase sent, found only by the sent message's conversation.
 * Returns from / subject / date / short snippet / message id / thread / classification (replies_import words). Nothing else is read.
 * @param {object[]} receipts saved Outlook receipts ({prospectId, conversationId, internetMessageId, sentAt})
 * @param {Function} graph Graph client
 * @param {string} self the signed-in mailbox address, so the user's own messages are skipped
 */
async function findReplies(receipts,graph,self){
 const me=String(self||'').toLowerCase();
 const recent=receipts.filter(r=>r&&GRAPH_ID.test(r.conversationId||'')&&typeof r.prospectId==='string')
  .sort((a,b)=>String(b.sentAt).localeCompare(String(a.sentAt))).slice(0,MAX_THREADS);
 const found=[],seen=new Set();
 for(const r of recent){
  const filter="conversationId eq '"+r.conversationId.replace(/'/g,"''")+"'";
  const q=new URLSearchParams({$filter:filter,$select:'from,subject,receivedDateTime,bodyPreview,internetMessageId',$top:String(PER_THREAD)});
  const page=await graph('GET','/me/messages?'+q.toString().replace(/\+/g,'%20'));
  for(const m of Array.isArray(page?.value)?page.value:[]){
   const from=clean(m?.from?.emailAddress?.address,254).toLowerCase();
   const id=INTERNET_ID.test(m?.internetMessageId||'')?m.internetMessageId:null;
   const received=Date.parse(m?.receivedDateTime);
   if(!id||id===r.internetMessageId||seen.has(id)||!EMAIL.test(from)||from===me||!Number.isFinite(received))continue;
   if(r.sentAt&&received<Date.parse(r.sentAt))continue;
   seen.add(id);
   const subject=clean(m.subject,300);
   found.push({prospectId:r.prospectId,from,subject,receivedDate:new Date(received).toISOString(),
    snippet:clean(m.bodyPreview,SNIPPET),messageId:id,threadId:r.conversationId,classification:classify(from,subject)});
  }
 }
 return found;
}

module.exports={client,dispatch,findReplies,classify,validDraft,GRAPH_ID};
