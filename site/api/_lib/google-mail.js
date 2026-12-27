'use strict';
const {sendOnce}=require('./mail-send');
function encodedSubject(subject){
 const chunks=[]; let word='';
 for(const char of subject){
  if(Buffer.byteLength(word+char)>42){chunks.push(word);word='';}
  word+=char;
 }
 chunks.push(word);
 return chunks.map(s=>'=?UTF-8?B?'+Buffer.from(s).toString('base64')+'?=').join('\r\n ');
}
function mime(draft,claimId){
 const lines=['To: '+draft.to,'Subject: '+encodedSubject(draft.subject),'Date: '+new Date().toUTCString(),
  'Message-ID: <'+claimId+'@citebase.local>','MIME-Version: 1.0','Content-Type: text/plain; charset=UTF-8',
  'Content-Transfer-Encoding: base64','',Buffer.from(draft.body.replace(/\r\n|\r|\n/g,'\r\n')).toString('base64').match(/.{1,76}/g).join('\r\n')];
 return Buffer.from(lines.join('\r\n')).toString('base64url');
}
/** Send one approved draft through Gmail, once. See mail-send.js for the three ends. */
function dispatch(input,{send,...deps}){
 return sendOnce(input,{...deps,provider:'gmail',name:'Gmail',async deliver(prepared,claimId){
  const reply=await send({raw:mime(prepared,claimId)});
  if(typeof reply?.id!=='string'||!/^[A-Za-z0-9_-]{1,160}$/.test(reply.id))throw Error('Missing receipt');
  return {messageId:reply.id};
 }});
}
module.exports={dispatch};
