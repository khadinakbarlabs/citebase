'use strict';
// Outlook / Microsoft 365 mail through Microsoft Graph: send one approved draft, and find out later what happened to it.
// Reading replies is in outlook-replies.js.
const crypto=require('node:crypto');
const {sendOnce,isRefusal,plain,NOTHING_SENT}=require('./mail-send');
const GRAPH='https://graph.microsoft.com/v1.0';
const GRAPH_ID=/^[A-Za-z0-9+/=_-]{1,512}$/;
const INTERNET_ID=/^<[^<>\s]{1,500}>$/;
const MAX_REPLY=2*1024*1024;

/** Graph call bounded in time and size. Accepts empty 202/204 replies (sending returns no body). */
function client(accessToken,fetcher=fetch){
 return async (method,path,payload)=>{
  const res=await fetcher(path.startsWith(GRAPH+'/')?path:GRAPH+path,{method,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(20000),
   headers:{Authorization:'Bearer '+accessToken,'Content-Type':'application/json',Accept:'application/json'},
   body:payload?JSON.stringify(payload):undefined});
  if(!res.ok){await res.body?.cancel();const e=Error('Outlook unavailable');e.status=res.status;throw e;}
  if(res.status===202||res.status===204||!res.body)return null;
  const chunks=[];let size=0;
  for await(const chunk of res.body){size+=chunk.byteLength;if(size>MAX_REPLY)throw Object.assign(Error('Reply too large'),{tooLarge:true});chunks.push(chunk);}
  const text=Buffer.concat(chunks).toString('utf8');
  return text?JSON.parse(text):null;
 };
}

const message=id=>'/me/messages/'+encodeURIComponent(id);
// A short, stable receipt id: the Graph id itself has characters the project records do not accept.
const receiptOf=made=>({messageId:crypto.createHash('sha256').update(made.id).digest('hex').slice(0,40),to:made.to,
 conversationId:made.conversationId,internetMessageId:made.internetMessageId});

/**
 * Where is this message now? 'sent' when it is in Sent Items. 'draft' while it is still an unsent draft: Outlook may be
 * sending it at this moment. With `settled` (long enough after the handover) that draft is removed, so it cannot go out
 * any more: 'not_sent'. Anything else is 'unknown'.
 */
async function look(made,graph,settled=false){
 if(made.internetMessageId){
  const q=new URLSearchParams({$filter:"internetMessageId eq '"+made.internetMessageId.replace(/'/g,"''")+"'",$select:'id',$top:'1'});
  const found=await graph('GET','/me/mailFolders/sentitems/messages?'+q.toString().replace(/\+/g,'%20'));
  if(found?.value?.length)return 'sent';
 }
 let state;
 try{state=await graph('GET',message(made.id)+'?$select=isDraft');}catch(error){if(error?.status===404)return 'unknown';throw error;}
 if(state?.isDraft!==true)return 'unknown';
 if(!settled)return 'draft';
 await graph('DELETE',message(made.id));
 return 'not_sent';
}

/**
 * Send one approved draft. A Graph draft is made first so the sent message has ids we can match replies against, and look
 * for when an answer gets lost; it is then sent (Outlook keeps a copy in Sent Items).
 * @param {{work:Function,graph:Function,save:Function,refuse:Function,attempt:Function,now?:Function}} deps
 */
function dispatch(input,{graph,attempt,...deps}){
 return sendOnce(input,{...deps,provider:'outlook',name:'Outlook',async deliver(prepared,claimId){
  let made;
  try{
   const draft=await graph('POST','/me/messages',{subject:prepared.subject,body:{contentType:'Text',content:prepared.body},
    toRecipients:[{emailAddress:{address:prepared.to}}]});
   if(!GRAPH_ID.test(draft?.id||'')||!GRAPH_ID.test(draft?.conversationId||''))throw Error('Missing draft');
   made={id:draft.id,conversationId:draft.conversationId,to:prepared.to,
    internetMessageId:INTERNET_ID.test(draft.internetMessageId||'')?draft.internetMessageId:null};
   // Kept so that a lost answer can be looked up later, also after this page is closed.
   await attempt({provider:'outlook',prospectId:input.prospectId,version:input.version,claimId,...made})
    .catch(error=>{throw error?.code==='GRANT_CHANGED'?error:plain('Citebase could not save this step. Try again in a minute.');});
  }catch(error){
   // Making a draft sends nothing, so whatever went wrong here, the email is not out.
   if(made)await graph('DELETE',message(made.id)).catch(()=>{});
   const silent=!error?.userMessage&&error?.code!=='GRANT_CHANGED'&&(!error?.status||error.status>=500||error.status===408);
   throw Object.assign(error,{notSent:true},silent?{userMessage:'Outlook is not answering just now. Try again in a minute.'}:{});
  }
  try{await graph('POST',message(made.id)+'/send');}
  catch(error){
   if(isRefusal(error)){await graph('DELETE',message(made.id)).catch(()=>{});throw error;}
   // A draft that is still there proves nothing yet: Outlook can be sending it. The person is asked, and can look again.
   if(await look(made,graph).catch(()=>'unknown')!=='sent')throw error;
  }
  return receiptOf(made);
 }});
}

/**
 * "We don't know if it arrived": looks in Outlook and settles it when the answer is clear.
 * @returns {{status:'provider_accepted'|'refused'|'outcome_unknown'|'unclaimed',messageId?:string,recorded?:boolean,error?:string}}
 */
async function settle({prospectId,version:shown},{work,graph,read,save,refuse,now=()=>new Date()}){
 const state=await work('outreach_status',{prospectId,version:shown});
 if(state.status!=='claimed')return state;
 // The open question can be about an earlier text of this draft.
 const version=state.version||shown,selector={prospectId,version};
 const made=await read(state.claimId);
 const known=made&&made.claimId===state.claimId&&made.prospectId===prospectId&&made.version===version&&GRAPH_ID.test(made.id||'');
 const where=known?await look(made,graph,state.onItsWay===false):'unknown';
 const base={provider:'outlook',...selector,claimId:state.claimId};
 if(where==='sent'){
  const receipt={...base,...receiptOf(made),status:'provider_accepted',sentAt:state.handedOverAt||now().toISOString()};
  await save(receipt);
  await work('outreach_finish',{...selector,claimId:state.claimId,messageId:receipt.messageId});
  return {status:'provider_accepted',messageId:receipt.messageId,recorded:true};
 }
 if(where==='not_sent'){
  const reason='It was still in your Drafts, unsent.';
  await refuse({...base,status:'refused',reason,refusedAt:now().toISOString()});
  await work('outreach_release',{...selector,claimId:state.claimId});
  return {status:'refused',released:true,error:NOTHING_SENT+reason+' Your draft is still here.'};
 }
 if(where==='draft')return {status:'outcome_unknown',error:'This email is still in your Drafts, and Outlook can be sending it right now. Look again in two minutes.'};
 return {status:'outcome_unknown',error:'This email is not in your Sent Items and not in your Drafts. Look in Outlook yourself, then answer here.'};
}

module.exports={client,dispatch,look,settle,GRAPH_ID,INTERNET_ID};
