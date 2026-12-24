(function(){
 'use strict';
 const CB=window.CB,h=CB.h;
 const list=items=>items.join(', ');
 // A connected report refreshes itself when the dashboard opens and the last import is a week old or more.
 const SYNC_EVERY_DAYS=7;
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
   if(others.length)lines.push('Properties this account can open: '+list(others)+'. If one of them is the same site under another address, update the website in Setup first.');
  }else{
   lines.push(n?'Citebase checked '+n+' Google Analytics '+(n===1?'property':'properties')+' this Google account can open. None has a web data stream for '+site+'.'
    :'This Google account cannot open any Google Analytics properties, so no web data stream covers '+site+'.');
   lines.push('What you need: in Google Analytics, open Admin, then Data streams, and add a web stream for '+url+', or ask the property owner to give this Google account Viewer access to the property that already measures it.');
   if(others.length)lines.push('Web streams this account can see: '+list(others)+'. If one of them is the same site under another address, update the website in Setup first.');
  }
  lines.push('Signed in with a different Google account? Choose Reconnect.');
  return lines;
 }
 // opts.only shows one service without the card frame; opts.onState(state) hears every status change; opts.returnTo picks the tab after Google sign-in.
 function panel(project,opts){
  opts=opts||{};
  const box=opts.only?h('div',{class:'google-embed'}):h('section',{class:'card'},withLogo(h('h3',{class:'g-title',text:'Google reporting'}),'logo-google'));
  if(CB.demo){box.append(h('p',{text:'Sign in to connect your own Google properties.'}));return box;}
  // Business Profile shows only where asked for by name (Connections), so the Traffic panel keeps its two reports.
  for(const [service,label] of [['gsc','Search Console'],['ga4','Google Analytics 4'],['gbp','Google Business Profile']].filter(([key])=>opts.only?key===opts.only:key!=='gbp')){
   const noun=service==='gbp'?'location':'property',nouns=service==='gbp'?'locations':'properties';
   const S=CB.connectSteps;
   const report=state=>{if(opts.onState)opts.onState(state);};
   const section=h('div',{class:'google-service'}),status=h('p',{'aria-live':'polite'}),steps=h('div',{class:'cs-slot'}),note=h('p',{class:'cs-note','aria-live':'polite'}),help=h('div',{class:'google-help'}),actions=h('div',{class:'actions'});
   section.append(withLogo(h('h4',{text:label}),LOGOS[service]),status,steps,note,help,actions);box.append(section);
   let autoTried=false,recovering=false,chosen=null;
   async function call(action,extra){
    const response=await fetch('/api/google/',{method:'POST',credentials:'same-origin',headers:{'X-Citebase-Session':'1',Authorization:'Bearer '+CB.token,'Content-Type':'application/json'},body:JSON.stringify({action,project,service,...extra})});
    const result=await response.json();
    if(!response.ok){const error=Error(result.error||'Google reporting is unavailable.');error.expired=result.expired===true;throw error;}
    return result;
   }
   const signIn=async()=>{const {url}=await call('connect',opts.returnTo?{return_to:opts.returnTo}:{});S.leave(service,project);location.assign(url);};
   // A failed step keeps its reason in view and offers the way out: try again, or sign in again when the sign-in ended.
   function failed(e){
    status.textContent=opts.onState?'':CB.plainMessage(e.message);report({error:e.message,expired:e.expired});
    if(recovering)return;
    recovering=true;
    if(!e.expired)button('Retry',load);
    button(e.expired?'Sign in again':'Reconnect',signIn,'logo-google');
   }
   function button(text,fn,mark){
    const b=h('button',{type:'button',class:mark==='primary'?'btn':'btn ghost',text});
    if(mark)withLogo(b,mark==='primary'?LOGOS[service]:mark,'g-logo sm');
    b.onclick=async()=>{actions.inert=true;try{await fn();}catch(e){failed(e);}finally{actions.inert=false;}};
    actions.append(b);
   }
   // The chooser lists everything the account holds; only what matches this project's website can be picked.
   const choosing=extra=>({app:LOGOS[service],title:'Choose '+noun,noun,nouns,account:'Google account',current:chosen,
    load:()=>call('properties'),save:id=>call('select',{property:id}),help:found=>emptyHelp(service,found),switchAccount:signIn,
    onSaved:async row=>{await load();note.textContent='Connected: '+row.label;},...extra});
   const choose=()=>{S.choose(choosing());};
   async function load(){
    const state=await call('status');actions.replaceChildren();help.replaceChildren();steps.replaceChildren();note.textContent='';recovering=false;report(state);
    chosen=state.property||null;
    const shown=service==='gbp'&&state.last_import&&state.last_import.summary&&state.last_import.summary.name||state.property;
    status.textContent=state.configured?(shown|| (state.connected?'Choose a '+noun+'.':'Connect to import a read-only report.')):state.error;
    if(state.last_import)status.textContent+=' · Last import covered '+state.last_import.start_date+' to '+state.last_import.end_date+' ('+state.last_import.count+' rows).';
    if(!state.configured)return;
    if(!state.connected){S.arrived(service,project);button('Connect '+label,signIn,'primary');return;}
    const disconnect=()=>{S.confirmDisconnect(service,async()=>{await call('disconnect');await load();status.textContent='Disconnected from this project. You can revoke Google’s permission in your Google Account.';});};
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
     const r=await call('sync');CB.refresh();if(opts.onState)report(await call('status'));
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
    if(!autoTried&&ageDays(state.last_import&&state.last_import.observed_at)>=SYNC_EVERY_DAYS){
     autoTried=true;
     call('sync').then(r=>{CB.refresh();status.textContent='Updated automatically: '+r.startDate+' to '+r.endDate+' · '+r.count+' rows.';})
      .catch(()=>{});
    }
    button('Change',choose);button('Disconnect',disconnect);
   }
   load().catch(e=>{status.textContent=opts.onState?'':CB.plainMessage(e.message);report({error:e.message,unchecked:true});});
  }
  return box;
 }
 async function mail(project,action,draft,returnTo){
  const response=await fetch('/api/google/',{method:'POST',credentials:'same-origin',headers:{'X-Citebase-Session':'1',Authorization:'Bearer '+CB.token,'Content-Type':'application/json'},body:JSON.stringify({project,service:'gmail',action,draft,return_to:returnTo})});
  const data=await response.json();
  if(!response.ok)throw Error(data.error||'Gmail is unavailable.');
  return data;
 }
 CB.googleUI={panel,emptyHelp,gmail:{status:project=>mail(project,'status'),disconnect:project=>mail(project,'disconnect'),connect:async (project,active,returnTo)=>{const account=CB.sessionId(),result=await mail(project,'connect',undefined,returnTo);if(account!==CB.sessionId()||(active&&!active()))return;CB.connectSteps.leave('gmail',project);location.assign(result.url);},send:(project,draft)=>mail(project,'send',draft)}};
})();
