(function(){
 'use strict';
 const CB=window.CB,h=CB.h;
 const list=items=>items.join(', ');
 // A connected report refreshes itself when the dashboard opens and the last import is a week old or more.
 const SYNC_EVERY_DAYS=7;
 const EMPTY_AGAIN_DAYS=1; // An import that brought nothing is tried again the next day.
 const ageDays=day=>day?(Date.now()-Date.parse(day+'T00:00:00Z'))/86400000:Infinity;
 // Product logo placed before an element's text (CSS order), skipped where SVG helpers are unavailable.
 const withLogo=(el,name,cls)=>{const mark=CB.logo&&CB.logo(name,18,cls||'g-logo');if(mark)el.append(mark);return el;};
 const LOGOS={gsc:'logo-gsc',ga4:'logo-ga',gbp:'logo-google'};
 // Plain-language explanation when no Google property covers the project's website.
 function emptyHelp(service,found){
  const site=found.website||'this project’s website',url='https://'+(found.website||'your-site')+'/';
  const n=Number(found.checked)||0,others=found.others||[],unverified=found.unverified||[];
  const lines=[];
  if(service==='gbp'){
   lines.push(n?'Citebase checked '+n+' Business Profile '+(n===1?'location':'locations')+' this Google account manages. None lists '+site+' as its website.'
    :'This Google account does not manage any Google Business Profile, so nothing matches '+site+'.');
   lines.push('What you need: in Google Business Profile, edit your profile and set its website to '+url+', or ask the profile owner to add this Google account as a manager.');
   if(others.length)lines.push('Profiles this account manages: '+list(others)+'. If one of them is your business, change its website to match this project.');
  }else if(service==='gsc'){
   lines.push(n?'Citebase checked '+n+' Search Console '+(n===1?'property':'properties')+' this Google account can open. None of them covers '+site+'.'
    :'This Google account cannot open any Search Console properties, so nothing covers '+site+'.');
   if(unverified.length)lines.push(list(unverified)+' is added to this Google account but not verified yet. Finish verification in Search Console, then choose Check again.');
   else lines.push('What you need: in Search Console, add a URL-prefix property for '+url+' and verify it (an HTML tag or file works on any host), or ask the property owner to add this Google account as a user.');
   if(others.length)lines.push('Properties this account can open: '+list(others)+'. If one of them is your website under another address, start a new project with that address.');
  }else{
   lines.push(n?'Citebase checked '+n+' Google Analytics '+(n===1?'property':'properties')+' this Google account can open. None has a web data stream for '+site+'.'
    :'This Google account cannot open any Google Analytics properties, so no web data stream covers '+site+'.');
   lines.push('What you need: in Google Analytics, open Admin, then Data streams, and add a web stream for '+url+', or ask the property owner to give this Google account Viewer access to the property that already measures it.');
   if(others.length)lines.push('Web streams this account can see: '+list(others)+'. If one of them is your website under another address, start a new project with that address.');
  }
  lines.push('Signed in with a different Google account? Choose Reconnect.');
  return lines;
 }
 // What a page may ask for after a look at one service. '' while nobody knows: then no page says "Connect".
 const asks=state=>!state||state.unchecked||state.error||!state.configured?'':CB.connectSteps.over(state)?'again':!state.connected?'connect':!state.property?'choose':'import';
 // opts.only shows one service without the card frame; opts.onState(state) hears every status change and shows it itself; opts.heard(service,state) only listens; opts.returnTo picks the tab after Google sign-in: Connections, unless this panel stands open on another page.
 function panel(project,opts){
  opts=opts||{};
  const box=opts.only?h('div',{class:'google-embed'}):h('section',{class:'card'},withLogo(h('h3',{class:'g-title',text:'Google reporting'}),'logo-google'));
  if(CB.demo){box.append(h('p',{text:'Sign in to connect your own Google properties.'}));return box;}
  // Business Profile shows only where asked for by name (Connections), so the Traffic panel keeps its two reports.
  for(const [service,label] of [['gsc','Search Console'],['ga4','Google Analytics 4'],['gbp','Google Business Profile']].filter(([key])=>opts.only?key===opts.only:key!=='gbp')){
   const noun=service==='gbp'?'location':'property',nouns=service==='gbp'?'locations':'properties';
   const S=CB.connectSteps;
   const report=state=>{if(opts.onState)opts.onState(state);if(opts.heard)opts.heard(service,state);};
   const section=h('div',{class:'google-service'}),status=h('p',{'aria-live':'polite'}),steps=h('div',{class:'cs-slot'}),note=h('p',{class:'cs-note','aria-live':'polite'}),help=h('div',{class:'google-help'}),actions=h('div',{class:'actions'});
   section.append(withLogo(h('h4',{text:label}),LOGOS[service]),status,steps,note,help,actions);box.append(section);
   let autoTried=false,recovering=false,chosen=null,known={};
   async function call(action,extra){
    const response=await fetch('/api/google/',{method:'POST',credentials:'same-origin',headers:{'X-Citebase-Session':'1',Authorization:'Bearer '+CB.token,'Content-Type':'application/json'},body:JSON.stringify({action,project,service,...extra})});
    const result=await response.json();
    if(!response.ok){const error=Error(result.error||'Google reporting is unavailable.');error.expired=result.expired===true;error.store=result.store;if(error.expired&&CB.report)CB.report('ended');throw error;}
    return result;
   }
   const signIn=async()=>{const {url}=await call('connect',{return_to:opts.returnTo||'connections'});S.leave(service,project);location.assign(url);};
   const disconnect=()=>{S.confirmDisconnect(service,async()=>{await call('disconnect');await load().catch(unread);status.textContent='Disconnected from this project. You can revoke Google’s permission in your Google Account.';});};
   // A failed step keeps its reason in view and offers the way out: try again, or sign in again when the sign-in ended.
   function failed(e){
    if(e.store)return unread(e);
    if(e.expired)return ended({...known,access:'ended'});
    status.textContent=opts.onState?'':CB.plainMessage(e.message);report({error:e.message});
    if(recovering)return;
    recovering=true;
    button('Retry',load);button('Reconnect',signIn,'logo-google');
   }
   // Nothing else works after a sign-in that ended, so nothing else is offered.
   function ended(state){
    actions.replaceChildren();help.replaceChildren();steps.replaceChildren();note.textContent='';report(state);
    status.textContent=opts.onState?'':S.trouble(state,'Google').detail;
    button('Sign in again',signIn,'primary');button('Disconnect',disconnect);
   }
   // A check that failed says nothing about the sign-in: it only offers to check again.
   function unread(e){
    const state={error:e.message,store:e.store,unchecked:true};
    actions.replaceChildren();report(state);
    if(opts.onState)return;
    status.textContent=CB.checkFailed(state);button('Try again',()=>load().catch(unread));
   }
   function button(text,fn,mark){
    const b=h('button',{type:'button',class:mark==='primary'?'btn':'btn ghost',text});
    if(mark)withLogo(b,mark==='primary'?LOGOS[service]:mark,'g-logo sm');
    b.onclick=async()=>{actions.inert=true;try{await fn();}catch(e){failed(e);}finally{actions.inert=false;}};
    actions.append(b);
   }
   // The chooser lists everything the account holds; only what matches this project's website can be picked.
   const choosing=extra=>({app:LOGOS[service],title:'Choose '+noun,noun,nouns,account:'Google account',current:chosen,
    load:()=>call('properties'),...(service==='ga4'?{find:search=>call('properties',{search})}:{}),save:id=>call('select',{property:id}),help:found=>emptyHelp(service,found),switchAccount:signIn,
    onSaved:async row=>{await load().catch(unread);note.textContent='Connected: '+row.label;},...extra});
   const choose=()=>{S.choose(choosing());};
   async function load(){
    const state=await call('status');actions.replaceChildren();help.replaceChildren();steps.replaceChildren();note.textContent='';recovering=false;known=state;chosen=state.property||null;
    if(state.configured&&S.over(state)){S.arrived(service,project);return ended(state);}
    report(state);
    const shown=service==='gbp'&&state.last_import&&state.last_import.summary&&state.last_import.summary.name||state.property;
    status.textContent=state.configured?(shown|| (state.connected?'Choose a '+noun+'.':'Connect to import a read-only report.')):state.error;
    if(state.last_import)status.textContent+=' · Last import covered '+state.last_import.start_date+' to '+state.last_import.end_date+' ('+state.last_import.count+' rows).';
    if(!state.configured)return;
    if(!state.connected){S.arrived(service,project);button('Connect '+label,signIn,'primary');return;}
    if(!state.property){
     steps.append(S.indicator(2));
     button('Choose '+noun,choose,'primary');button('Disconnect',disconnect);
     // Straight back from Google's sign-in: one match is picked and named, anything else opens the chooser.
     if(S.arrived(service,project)){
      try{await S.afterSignIn(choosing({onPicked:async only=>{await load();note.textContent='Picked for you: '+only.label;if(opts.onOpen)opts.onOpen();S.picked(only.label,choose);}}));}
      catch(e){failed(e);}
     }
     return;
    }
    button('Import 28 days',async()=>{
     status.textContent='Bringing in the last 28 days…';
     // The import is in. A check after it that gets no answer does not undo that.
     const r=await call('sync');CB.refresh();if(opts.onState)await call('status').then(report,()=>{});
     status.textContent=r.measure+' · '+r.startDate+' to '+r.endDate+' · '+r.count+' rows'+(r.saved?' imported.':'. No data to import.');
    });
    if(service==='gsc')button('Check indexing',async()=>{
     status.textContent='Asking Google about up to 40 pages from your sitemap…';
     const r=await call('inspect');help.replaceChildren();
     status.textContent=r.note?r.note:typeof r.share==='number'?('Google has indexed '+r.indexed+' of '+r.known+' pages checked ('+Math.round(100*r.share)+'%).'):
      'Google could not report on these pages. Check that your sitemap is submitted in Search Console.';
     (r.not_indexed||[]).forEach(p=>help.append(h('p',{text:p.url+' — '+(p.coverage||'not indexed')})));
     CB.refresh();
    });
    if(!autoTried&&ageDays(state.last_import&&state.last_import.observed_at)>=(state.last_import&&state.last_import.count===0?EMPTY_AGAIN_DAYS:SYNC_EVERY_DAYS)){
     autoTried=true;
     // Nobody pressed anything, so a failure stays quiet, except a sign-in that ended: nothing works until it is renewed.
     call('sync').then(r=>{CB.refresh();status.textContent='Updated automatically: '+r.startDate+' to '+r.endDate+' · '+r.count+' rows.';if(opts.onState)return call('status').then(report);})
      .catch(e=>{if(e.expired)failed(e);});
    }
    button('Change',choose);button('Disconnect',disconnect);
   }
   load().catch(unread);
  }
  return box;
 }
 async function mail(project,action,draft,returnTo){
  const response=await fetch('/api/google/',{method:'POST',credentials:'same-origin',headers:{'X-Citebase-Session':'1',Authorization:'Bearer '+CB.token,'Content-Type':'application/json'},body:JSON.stringify({project,service:'gmail',action,draft,return_to:returnTo})});
  const data=await response.json();
  if(data.expired&&action!=='status')CB.connectSteps.ended('gmail',project);
  if(!response.ok)throw Object.assign(Error(data.error||'Gmail is unavailable.'),{store:data.store,expired:data.expired===true,answered:true,outcome:data.status,released:data.released===true});
  return data;
 }
 // How a connection of this project stands, without drawing its card: Home asks it when no report is there.
 async function report(project,service){
  const response=await fetch('/api/google/',{method:'POST',credentials:'same-origin',headers:{'X-Citebase-Session':'1',Authorization:'Bearer '+CB.token,'Content-Type':'application/json'},body:JSON.stringify({action:'status',project,service})});
  if(!response.ok)throw Error('The connection could not be checked.');
  return response.json();
 }
 CB.googleUI={panel,asks,emptyHelp,report,gmail:{status:project=>mail(project,'status'),disconnect:project=>mail(project,'disconnect'),connect:async (project,active,returnTo)=>{const account=CB.sessionId(),result=await mail(project,'connect',undefined,returnTo);if(account!==CB.sessionId()||(active&&!active()))return;CB.connectSteps.leave('gmail',project);location.assign(result.url);},send:(project,draft)=>mail(project,'send',draft)}};
})();
