'use strict';
// What Gmail and Outlook sending share: the exact draft is re-read, a single-use claim is taken, the mail service is
// called once, and the end of it is told truthfully. There are three ends:
//   accepted         the service gave a receipt
//   refused          the service said no, or the call never left: the email is not out, the draft stays, nothing is counted
//   outcome_unknown  no clear answer: only then the person is asked to look in their Sent folder
const fields=['to','subject','body','version'];
const EMAIL=/^[a-zA-Z0-9._%+'-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,63}$/;
const HEX32=/^[a-f0-9]{32}$/;
const NOTHING_SENT='Nothing was sent. ';

/** An error whose text may be shown to the person as it is. */
function plain(message){return Object.assign(Error(message),{userMessage:message});}

function validDraft(input){
 return !!input&&typeof input==='object'&&!Object.keys(input).some(k=>!['prospectId','confirm','anyway',...fields].includes(k))&&
  input.confirm===true&&(input.anyway===undefined||typeof input.anyway==='boolean')&&
  typeof input.prospectId==='string'&&!!input.prospectId&&input.prospectId.length<=128&&
  HEX32.test(input.version)&&typeof input.to==='string'&&input.to.length<=254&&EMAIL.test(input.to)&&
  typeof input.subject==='string'&&!!input.subject&&input.subject.length<=500&&!/[\u0000-\u001f\u007f]/.test(input.subject)&&
  typeof input.body==='string'&&!!input.body&&input.body.length<=50000;
}

/** Is it certain that the email did not go out? 408 is a lost request, and 5xx can come after the email left. */
function isRefusal(error){
 return error?.notSent===true||(error?.status>=400&&error.status<500&&error.status!==408);
}
function refusalWords(error,name){
 if(error?.userMessage)return error.userMessage;
 if(error?.code==='GRANT_CHANGED')return name+' was connected again in the meantime. Reload the page, then send.';
 if(error?.status===401)return name+' did not accept your sign-in. Connect '+name+' again, then send.';
 if(error?.status===403)return name+' does not let Citebase send from this account right now. Connect '+name+' again and allow sending.';
 if(error?.status===429)return name+' says you have sent too much for now. Try again later.';
 if(error?.status===400||error?.status===404||error?.status===413||error?.status===422)return name+' did not accept this email. Check the address and the text.';
 return name+' did not take this email.';
}

async function twice(run){try{return await run();}catch{return run();}}

/**
 * Send one approved draft through one mail service.
 * @param {object} input the exact confirmed draft from the browser
 * @param {{provider:string,name:string,work:Function,deliver:Function,save:Function,refuse:Function,now?:Function}} deps
 *  deliver(prepared,claimId) returns the receipt fields ({messageId,…}) or throws
 */
async function sendOnce(input,{provider,name,work,deliver,save,refuse,now=()=>new Date()}){
 if(!validDraft(input))throw plain(NOTHING_SENT+'This draft is not complete. Open it again and read it once more.');
 const selector={prospectId:input.prospectId,version:input.version};
 const prepared=await work('outreach_prepare',selector);
 if(fields.some(k=>input[k]!==prepared[k]))throw plain(NOTHING_SENT+'The draft was changed after you opened it. Open it again and read the new text.');
 const claim=await work('outreach_claim',input);
 if(!HEX32.test(claim.claimId)||fields.some(k=>claim[k]!==prepared[k]))throw plain(NOTHING_SENT+'The draft was changed after you opened it. Open it again and read the new text.');
 const base={provider,...selector,claimId:claim.claimId};
 let sent;
 try{sent=await deliver(prepared,claim.claimId);}
 catch(error){
  if(!isRefusal(error))return {status:'outcome_unknown',error:name+' gave no clear answer, so we don’t know if this email went out.'};
  const reason=refusalWords(error,name);
  let released=true;
  // The proof first, then the draft is opened again. Without the proof the page asks the person instead.
  try{
   await twice(()=>refuse({...base,status:'refused',reason,refusedAt:now().toISOString()}));
   await twice(()=>work('outreach_release',{...selector,claimId:claim.claimId}));
  }catch{released=false;}
  return {status:'refused',released,error:NOTHING_SENT+reason+(released?' Your draft is still here.':'')};
 }
 const receipt={...base,...sent,status:'provider_accepted',sentAt:now().toISOString()};
 let receiptSaved=true,recorded=true;
 try{await twice(()=>save(receipt));}catch{receiptSaved=false;}
 // The email is already out, so a failure here is reported and can be completed later. It never sends again.
 try{await work('outreach_finish',{...selector,claimId:claim.claimId,messageId:receipt.messageId});}catch{recorded=false;}
 return {status:receipt.status,messageId:receipt.messageId,receiptSaved,recorded};
}

/** The answer for the browser: a clear word for each end, and a rule of Citebase in its own words. */
function reply(outcome){return [outcome.status==='provider_accepted'?200:409,outcome];}
function trouble(error,name){
 if(error?.code==='GRANT_CHANGED')return [409,{error:NOTHING_SENT+error.message}];
 if(error?.userMessage)return [409,{error:error.userMessage}];
 return [503,{error:NOTHING_SENT+'Citebase did not answer. Try again in a minute.'}];
}

module.exports={sendOnce,validDraft,isRefusal,refusalWords,reply,trouble,plain,EMAIL,HEX32,NOTHING_SENT};
