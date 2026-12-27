(function () {
  'use strict';
  const CB = window.CB, h = CB.h;
  function number(value) {
    return typeof value === 'number' ? value.toLocaleString(undefined, {maximumFractionDigits:2}) : 'Unmeasured';
  }
  function metric(label, value) {
    return h('div', {}, h('dt', {text:label}), h('dd', {text:value}));
  }
  // One connected Google report: totals, a top-rows chart, quick wins and a searchable table.
  function sum(rows, key) { return rows.reduce((n, r) => n + (typeof r[key] === 'number' ? r[key] : 0), 0); }
  function googleLogo(service) {
    return CB.logo ? CB.logo(service === 'ga4' ? 'ga4' : 'gsc', 18, 'g-logo') : null;
  }
  function tile(label, value, hint) {
    return h('div', {class:'gr-kpi'}, h('span', {class:'gr-k', text:label}), h('b', {class:'gr-v', text:value}), hint ? h('span', {class:'gr-hint', text:hint}) : null);
  }
  // Searches seen often on page one or two but rarely clicked: a better title or answer can win clicks.
  function quickWin(row) {
    return typeof row.impressions === 'number' && row.impressions >= 50 && typeof row.position === 'number' &&
      row.position > 3 && row.position <= 20 && (row.clicks || 0) / row.impressions < 0.02;
  }
  CB.renderGoogleReports = function (container, reports, nativeOnly) {
    for (const [service, report] of Object.entries(reports || {})) {
      if (!report || (nativeOnly && report.provenance !== 'google_sync')) continue;
      const analytics = service === 'ga4';
      const title = analytics ? 'Your website traffic' : 'Your Google Search performance';
      const heading = h('h3', {class:'gr-title', text:title});
      const logo = googleLogo(service);
      if (logo) heading.append(logo);
      const card = h('section', {class:'setup-card gr-card'}, heading);
      const period = report.start_date && report.end_date ? report.start_date+' – '+report.end_date : 'Measurement period unavailable';
      const description = [report.source, report.property, report.observed_at, period,
        report.provenance === 'google_sync' ? 'Synced from Google' : 'Imported report'];
      card.append(h('p', {class:'gr-meta', text:description.filter(Boolean).join(' · ')}));
      const rows = report.rows || [];
      const label = row => String(analytics ? row.source : row.term);
      const valueKey = analytics ? 'sessions' : 'clicks';
      // Analytics rows: which come from AI assistants and which are visitors back from checkout or sign-in.
      const kinds = new Map(analytics && CB.trafficSources ? rows.map(r => [r, CB.trafficSources.label(r)]) : []);
      const kindOf = row => kinds.get(row) || {assistant:null, returningFrom:null};
      const traffic = rows.filter(r => !kindOf(r).returningFrom);
      const returns = rows.filter(r => kindOf(r).returningFrom);
      // Headline numbers.
      if (rows.length || report.clicks != null || report.all_visits != null) {
        const kpis = h('div', {class:'gr-kpis'});
        if (analytics) {
          const sessions = rows.length ? sum(rows, 'sessions') : report.all_visits;
          const fromAi = rows.length && kinds.size ? sum(rows.filter(r => kindOf(r).assistant), 'sessions') : report.ai_visits;
          const top = traffic.slice().sort((a, b) => (b.sessions || 0) - (a.sessions || 0))[0];
          kpis.append(...[tile('Sessions', number(sessions)),
            fromAi != null ? tile('Visits from AI', number(fromAi),
              typeof sessions === 'number' && sessions ? Math.round(fromAi / sessions * 100) + '% of sessions' : null) : null,
            tile('Traffic sources', number(traffic.length), returns.length ? 'Not counting checkout or sign-in' : null),
            top ? tile('Top source', label(top), kindOf(top).assistant ? 'An AI assistant' : null) : null].filter(Boolean));
        } else {
          const clicks = report.clicks != null ? report.clicks : sum(rows, 'clicks');
          const views = report.impressions != null ? report.impressions : sum(rows, 'impressions');
          const weighted = rows.filter(r => typeof r.position === 'number' && typeof r.impressions === 'number');
          const shown = sum(weighted, 'impressions');
          const position = shown ? weighted.reduce((n, r) => n + r.position * r.impressions, 0) / shown : null;
          kpis.append(tile('Total clicks', number(clicks)), tile('Total impressions', number(views), 'Times your site was shown'),
            tile('Click rate', views ? (clicks / views * 100).toFixed(1) + '%' : 'Unmeasured'),
            tile('Average position', position == null ? 'Unmeasured' : position.toFixed(1), '1 is the top result'));
        }
        card.append(kpis);
      }
      // Top rows as a chart.
      const top = (analytics ? traffic : rows).filter(r => typeof r[valueKey] === 'number' && r[valueKey] > 0)
        .sort((a, b) => b[valueKey] - a[valueKey]).slice(0, 8);
      if (top.length > 1 && CB.barChart) {
        card.append(h('div', {class:'gr-chart'}, h('h4', {text:analytics ? 'Top traffic sources' : 'Top searches by clicks'}),
          CB.barChart({aria:analytics ? 'Sessions by traffic source' : 'Clicks by search', width:640, labelWidth:200,
            items:top.map(r => ({label:label(r), value:r[valueKey], tip:analytics ? [number(r.sessions)+' sessions']
              .concat(kindOf(r).assistant ? ['Sent by '+kindOf(r).assistant] : []) :
              [number(r.clicks)+' clicks', number(r.impressions)+' impressions', 'Average position '+number(r.position)]}))})));
      }
      // Quick wins for Search Console.
      const wins = analytics ? [] : rows.filter(quickWin).sort((a, b) => b.impressions - a.impressions).slice(0, 5);
      if (wins.length) {
        card.append(h('div', {class:'gr-wins'}, h('h4', {text:'Quick wins'}),
          h('p', {text:'People see you for these searches but rarely click. A clearer page title or a page that answers the search can win those clicks.'}),
          h('ul', {}, wins.map(r => h('li', {}, h('b', {text:label(r)}),
            h('span', {text:number(r.impressions)+' views · '+number(r.clicks)+' clicks · position '+number(r.position)}))))));
      }
      // Visitors back from paying or signing in are the site's own visitors, not new traffic.
      if (returns.length) {
        const back = returns.slice().sort((a, b) => (b.sessions || 0) - (a.sessions || 0));
        card.append(h('div', {class:'gr-returns'}, h('h4', {text:'Back from checkout or sign-in'}),
          h('p', {text:number(sum(back, 'sessions'))+' sessions are your own visitors coming back after paying or signing in. '+
            'They are not new traffic, so they are left out of traffic sources.'}),
          h('ul', {}, back.map(r => h('li', {}, h('b', {text:label(r)}),
            h('span', {text:kindOf(r).returningFrom+' · '+number(r.sessions)+' sessions'}))))));
      }
      // Searchable table.
      const records = h('div', {class:'gr-rows'});
      const filter = h('input', {type:'search', 'aria-label':analytics ? 'Filter traffic sources' : 'Filter Google queries',
        placeholder:analytics ? 'Find a traffic source' : 'Find a search query'});
      function renderRows() {
        records.replaceChildren();
        const query = filter.value.trim().toLowerCase();
        const matches = rows.filter(row => label(row).toLowerCase().includes(query))
          .sort((x, y) => (Number(y[valueKey]) || 0) - (Number(x[valueKey]) || 0));
        if (matches.length > 10 || query) {
          records.append(h('small', {text:'Showing '+Math.min(10, matches.length)+' of '+matches.length+' matching rows'}));
        }
        if (!matches.length) return;
        const head = analytics ? ['Source', 'Sessions'] : ['Search', 'Clicks', 'Impressions', 'Click rate', 'Average position'];
        const table = h('table', {class:'gr-table'}, h('thead', {}, h('tr', {}, head.map((t, i) => h('th', {scope:'col', class:i ? 'n' : null, text:t})))));
        const body = h('tbody', {});
        for (const row of matches.slice(0,10)) {
          const kind = kindOf(row);
          // A space before each tag keeps screen readers from joining it to the name.
          const tag = (cls, text) => [' ', h('span', {class:cls, text:text})];
          const name = h('td', {}, h('span', {text:label(row)}), !analytics && quickWin(row) ? tag('gr-tag', 'Quick win') : null,
            kind.assistant ? tag('gr-tag is-ai', 'AI · '+kind.assistant) : null,
            kind.returningFrom ? tag('gr-tag is-return', 'Back from '+kind.returningFrom) : null);
          body.append(h('tr', {}, name, ...(analytics ? [h('td', {class:'n', text:number(row.sessions)})] : [
            h('td', {class:'n', text:number(row.clicks)}), h('td', {class:'n', text:number(row.impressions)}),
            h('td', {class:'n', text:typeof row.impressions === 'number' && row.impressions ? ((row.clicks || 0) / row.impressions * 100).toFixed(1) + '%' : 'Unmeasured'}),
            h('td', {class:'n', text:number(row.position)})])));
        }
        table.append(body);
        records.append(h('div', {class:'scroll'}, table));
      }
      filter.addEventListener('input', renderRows);
      if (rows.length > 10) card.append(filter);
      card.append(records);
      renderRows();
      if (!rows.length) {
        const msg = analytics && report.all_visits != null ?
          number(report.all_visits)+' reported visits · '+number(report.ai_visits)+' AI visits' : 'No individual measurements available.';
        card.append(h('p', {text:msg}));
      }
      container.append(card);
    }
  };
  // The service's own limits (connector/work_onboarding.py): 20 competitors or search terms, each up to 160 characters.
  const MAX_CHOICES = 20, MAX_CHOICE = 160;
  // What a step sends: the ticked rows and the typed lines, each once.
  function chosen(ticked, typed) {
    const seen = new Set();
    return ticked.concat(typed.split(/\n/).map(v => v.trim()).filter(Boolean)).filter(v => {
      const key = v.toLowerCase();
      return !seen.has(key) && seen.add(key);
    });
  }
  function tooMuch(names) {
    const over = names.length - MAX_CHOICES, long = names.find(n => n.length > MAX_CHOICE);
    if (over > 0) return names.length+' chosen. Citebase keeps up to '+MAX_CHOICES+'. Take out '+over+' to save.';
    return long ? 'Keep each one under '+MAX_CHOICE+' characters: “'+long.slice(0, 40)+'…”.' : '';
  }
  CB.setupChoices = {chosen, tooMuch, MAX: MAX_CHOICES};
  CB.onboarding = function (body, project, slug, reload) {
    const root = h('section', {class:'setup-work'}), status = h('p',{role:'status'}), content = h('div',{class:'setup-work'});
    body.appendChild(root);
    let state, step, sequence = 0, practice=false, words=null;
    const stale = e => /revision has changed/i.test(String(e && (e.raw || e.message) || ''));
    const stages = ['competitors','terms','research'];
    const names = ['Competitors','Search terms','Questions and plan'];
    // The inner tab lives in the address (…/settings/setup?step=terms), so reload, Back and shared links keep it.
    const stepRequest = () => { const v = new URLSearchParams((location.hash.split('?')[1]) || '').get('step'); return stages.includes(v) ? v : null; };
    function syncAddress() {
      if (typeof history === 'undefined' || !CB.nav) return;
      const [path, query] = location.hash.split('?');
      if (path !== CB.nav.href(slug, 'setup').split('?')[0]) return;
      const params = new URLSearchParams(query || '');
      if (params.get('step') === step) return;
      params.set('step', step);
      history.replaceState(null, '', location.pathname + location.search + path + '?' + params);
    }
    // Tracked questions: the same editor as AI answers › Questions. It keeps this page's saved revision in step.
    function questionsCard() {
      return CB.questionsEditor.card({slug, state, cls:'setup-card questions-card', onState:next=>{state=next;}});
    }
    function button(text, action) { return h('button',{type:'button',class:'btn ghost',text,onclick:action}); }
    function work(op, data) { return CB.work(slug, op, data || {}); }
    function error(e) { status.textContent = e.message || 'Could not load this project.'; }
    async function load() {
      try {
        state = await work('onboarding_get');
        if(CB.newSetupProject===slug && !CB.demo){
          CB.newSetupProject=null;
          if(state.stage==='competitors' && state.pages_checked===undefined){
            status.textContent='Reading your website to suggest competitors and search terms…';
            try{state=await work('onboarding_suggest',{revision:state.revision});}
            catch(e){step='competitors';draw();error(e);return;}
          }
        }
        about.seed(state.profile);
        step = stepRequest() || (stages.includes(state.stage) ? state.stage : 'competitors');
        draw();
        CB.retry.forget(content);
      } catch(e) {status.textContent=''; content.replaceChildren(CB.retry.note(e,'the setup of this project',load)); CB.retry.watch(content,load);}
    }
    const ideaBox=h('div',{});
    const about=CB.aboutWebsite.mount(slug,project,reload);
    root.append(h('h2',{text:'Project setup'}),about.el,ideaBox,status,content);
    // A link that promises the suggestions lands on them, not at the top of the page. Once: a reload stays where it was.
    let show = stepRequest() && /[?&]show=1(&|$)/.test(location.hash);
    function landOn(panel) {
      if (!show) return;
      show = false;
      history.replaceState(null, '', location.pathname + location.search + location.hash.replace(/&show=1/, ''));
      requestAnimationFrame(() => { panel.scrollIntoView({block:'start'}); panel.focus({preventScroll:true}); });
    }
    function draw() {
      const token = ++sequence;
      status.textContent='';
      syncAddress();
      const idea=CB.brandDetails.suggestion(slug,project,state.brand_name_idea,reload);
      ideaBox.replaceChildren(...(idea?[idea]:[]));
      const nav=h('nav',{class:'setup-steps','aria-label':'Project setup steps'});
      stages.forEach((s,i)=>{const b=button(names[i],()=>{step=s;draw();});if(step===s)b.setAttribute('aria-current','page');nav.append(b);});
      const panel=h('section',{class:'setup-card',tabindex:'-1'});
      content.replaceChildren(nav,panel);
      landOn(panel);
      // What is typed or ticked here and not saved yet is kept per step (typed.js) and comes back when the step is drawn again.
      if(words)words.stop();
      words=null;
      const keep=()=>{words=CB.addBox.guard(panel,slug+'/setup/'+(state.stage==='website'?'website':step));};
      if(CB.demo){
        // A switch, not a tab: it unlocks the boxes below so a visitor can try choosing rivals. Nothing is saved.
        const sw=h('input',{type:'checkbox',role:'switch'});sw.checked=practice;
        sw.onchange=async()=>{practice=sw.checked;state=structuredClone(await work('onboarding_get'));step='competitors';draw();};
        content.insertBefore(h('div',{class:'setup-practice'},h('label',{class:'check'},sw,h('span',{text:'Try changes in practice'})),
          h('small',{title:practice?'Practice is on. Nothing is saved.':'The boxes below are locked in the sample. Turn this on to try picking rivals. Nothing is saved.',text:practice?'Nothing is saved.':'Boxes are locked. Nothing is saved.'}),
          practice?button('Reset practice',async()=>{practice=false;state=structuredClone(await work('onboarding_get'));step='competitors';draw();}):null),panel);
      }
      if(step==='research'){research(panel,token);return;}
      const terms=step==='terms', key=step;
      panel.append(h('h3',{text:terms?'Choose search terms':'Choose competitors'}),h('p',{class:'muted',title:terms?'Choose the searches you want to track.':'Choose the businesses buyers compare with yours.',text:terms?'Searches to track.':'Rivals buyers compare you with.'}));
      if(state.stage==='website'){const site=h('input',{type:'text',placeholder:'example.com','aria-label':'Project website'});
        panel.append(site,button('Save website and continue',async e=>{
          const b=e.currentTarget;b.disabled=true;
          try{const url=CB.flows.projectWebsite(site.value);
            await CB.tool('save_results',{project:slug,brand:{...project.brand,site:url.href,domain:url.hostname,name:project.brand?.name || slug}});
            words.saved();
            state=await work('onboarding_get');if(!state.website)throw Error('The saved website could not be confirmed.');
            state=await work('onboarding_suggest',{revision:state.revision});step='competitors';draw();
          }catch(err){error(err);}finally{b.disabled=false;}
        }));keep();return;}
      if(!terms && state.competitor_help)panel.append(h('p',{text:state.competitor_help}));
      const inputs=[],domains=new Map();
      for(const row of state[key] || []) {
        const value=terms?row.term:row.name || row.domain;
        const input=h('input',{type:'checkbox',value,'data-typed':'pick '+value});input.checked=row.selected!==false;inputs.push(input);
        // A rival gets a letter tile. In the sample, the reason is the row's hover text and is read out with it, not printed.
        const why=row.reason && CB.demo ? 'why-'+inputs.length : '';
        panel.append(h('label',{title:why?row.reason:null,'aria-describedby':why||null,class:terms?'':'rival-row'},input,terms || !CB.journey?null:CB.journey.badge(value,'sm'),
          h('span',{},value,row.reason?(why?h('span',{id:why,hidden:true,text:row.reason}):h('small',{text:' · '+row.reason})):null,row.ai_checked?h('small',{text:row.recommended?' · Recommended for your website':' · Checked against your website'}):null)));
        if(row.url && CB.safeUrl(row.url))panel.append(h('a',{href:CB.safeUrl(row.url),target:'_blank',rel:'noopener noreferrer',text:'Source for '+value}));
        if(!terms && !CB.demo){const field=h('input',{value:row.domain || '',placeholder:'rival.example','aria-label':'Website domain for '+value});domains.set(value,field);panel.append(h('label',{},'Website domain for '+value+' (enables traffic estimates)',field));}
      }
      if((CB.demo && !practice) || stages.indexOf(step)>stages.indexOf(state.stage)){
        inputs.forEach(input=>input.disabled=true);
        panel.append(h('p',{class:CB.demo?'muted':'',title:CB.demo?'This sample is read-only. Sign in to save your project choices.':'',text:CB.demo?'Sample: sign in to save.':stages.indexOf(step)<stages.indexOf(state.stage)?'These selections are saved to your project.':'Finish the previous step to save these choices.'}),button(terms?'View research':'View search terms',()=>{step=terms?'research':'terms';draw();}));
        return;
      }
      const custom=h('textarea',{id:'setup-custom',name:key});
      const total=h('p',{id:'setup-total',class:'setup-total','aria-live':'polite'});
      custom.setAttribute('aria-describedby','setup-total');
      panel.append(h('label',{for:'setup-custom',text:terms?'Additional search terms (one per line)':'Additional competitors (one per line)'}),custom,total);
      const choices=()=>chosen(inputs.filter(i=>i.checked).map(i=>i.value),custom.value);
      const count=()=>{const all=choices(),problem=tooMuch(all);total.textContent=problem || all.length+' of '+MAX_CHOICES+' chosen';total.classList.toggle('is-over',!!problem);return problem;};
      panel.addEventListener('input',count);
      count();
      async function save(defaults) {
        const payload={revision:state.revision,step:key};
        if(defaults)payload.use_recommended=true;
        else payload[key]=choices();
        if(practice){if(payload[key])state[key]=payload[key].map(v=>terms?{term:v,selected:true}:{name:v,selected:true});step=state.stage=terms?'research':'terms';draw();return;}
        if(!terms){const selected=payload[key] || [];payload.competitor_domains=Object.fromEntries([...domains].filter(([v,f])=>selected.includes(v)&&f.value.trim()).map(([v,f])=>[v,f.value.trim()]));}
        const own=custom.value;
        await work('onboarding_save',payload);
        words.saved();
        // The recommended terms were saved, not the ones typed here: those wait for the next visit to this step.
        if(defaults && own.trim() && CB.typed)CB.typed.keep(slug+'/setup/'+key,{[key]:{now:own,was:''}});
        state=await work('onboarding_get');step=terms?'research':'terms';draw();
      }
      // Changed in another tab or by an assistant: the step is drawn from what is saved now, and the typed words are filled in again.
      async function changedElsewhere(e) {
        try{state=await work('onboarding_get');draw();}catch(_){error(e);return;}
        status.textContent='This project changed somewhere else. It is up to date now, and your text is still here. Save again.';
      }
      function action(text, fn, primary, problem) {
        const b=button(text,async()=>{
          if(problem && problem()){error(Error(problem()));custom.focus();return;}
          const buttons=Array.from(content.querySelectorAll('button:not(:disabled)'));
          buttons.forEach(x=>x.disabled=true);panel.inert=true; // Nothing can be typed that this save would not hold.
          try{await fn();}catch(e){if(stale(e))await changedElsewhere(e);else error(e);}finally{buttons.forEach(x=>x.disabled=false);panel.inert=false;}
        });
        if(primary)b.classList.remove('ghost');
        panel.append(b);
      }
      keep();
      action('Save and continue',()=>save(false),true,count);
      if(terms && state.terms.some(row=>row.selected))action('Use recommended terms',()=>save(true));
      if(!CB.demo && !terms && CB.researchCollection && state.pages_checked!==undefined){
        const holder=h('details',{},h('summary',{text:'Optional competitor search check'})); panel.append(holder);
        holder.addEventListener('toggle',async()=>{
          if(!holder.open || holder.children.length>1)return;
          const area=h('div',{});holder.append(area);
          let refreshing=false;
          const current=()=>root.isConnected && sequence===token;
          async function refresh(){
            if(refreshing || !current())return;refreshing=true;panel.inert=true;
            try{const latest=await work('onboarding_get');if(!current())return;
              const result=await work('onboarding_suggest',{revision:latest.revision});
              if(current()){state=result;draw();status.textContent='Review the Google search competitors and confirm which are business rivals.';}
            }catch(err){if(current())error(err);}finally{refreshing=false;panel.inert=false;}
          }
          CB.retry.load(area,{what:'the collection plan',current,ask:()=>work('research_plan'),draw:plan=>area.append(CB.researchCollection.panel(slug,plan,refresh,{discovery:true}))});
        });
      }
      if(!CB.demo && !terms)action('Analyze website for suggestions',async()=>{status.textContent='Reading website pages and saved project evidence…';state=await work('onboarding_suggest',{revision:state.revision});draw();status.textContent=(state.pages_checked || 0)+' website pages reviewed.';});
    }
    // The answers per AI tool and the links they cite grow with every AI check, so they come in parts, newest first.
    // An engine from before this sends both lists whole and does not know the question, hence the second call.
    const longLists=['ai','citations'];
    async function readResearch() {
      if(CB.demo)return work('research_get');
      try { return await work('research_get',{lists:longLists}); }
      catch(e) {
        const whole=await work('research_get');
        if(whole.long_lists)throw e; // it does know the question, so the first answer failed for another reason
        return whole;
      }
    }
    async function research(panel,token) {
      const redraw=()=>Promise.resolve(draw());
      panel.append(h('h3',{text:'Questions, plan and research'}));
      if(CB.demo)panel.append(h('p',{text:'Fictional sample research. Sign in to collect evidence for your own project.'}));
      if(state.tracking_note)panel.append(h('p',{text:state.tracking_note}));
      content.insertBefore(questionsCard(),panel);
      content.append(h('p',{},h('a',{class:'ext',href:CB.nav.href(slug,'todo'),text:'See the jobs your checks found'})));
      if(CB.googleUI){
        const google=h('details',{},h('summary',{text:'Connect Google Search Console or Analytics (optional)'}));
        google.addEventListener('toggle',()=>{if(google.open && google.children.length===1)google.append(CB.googleUI.panel(slug));});
        panel.append(google);
      }
      try {
        const [data,plan]=await Promise.all([readResearch(),work('research_plan')]);
        if(token!==sequence)return;
        if(CB.researchCollection)panel.append(CB.researchCollection.panel(slug,plan,draw));
        CB.renderGoogleReports(content,data.first_party);
        const sections={
          keywords:['Search traffic','Import a search report or collect monthly search volumes.'],
          competitors:['Competitor research','Collect or import a traffic estimate for a confirmed rival.'],
          pages:['Ranking pages','Collect search results for a selected term to see which pages rank.'],
          ai:['AI rank by AI tool','Run an AI check to measure answers for your tracked questions.'],
          citations:['Citations and outreach','Import a measured citation or run an AI check with source links.']
        };
        const long=data.long_lists || {}, totalOf=key=>long[key]?.total ?? (data[key] || []).length;
        const coverage=h('section',{class:'setup-card'},h('h3',{text:'Research coverage'}),h('div',{class:'setup-metrics'},
          Object.entries(sections).map(([key,[title]])=>h('div',{},h('b',{text:totalOf(key).toLocaleString()}),h('small',{text:title})))));
        content.append(coverage);
        // The end of a long list: how much of it is on the page, and the next part on a press.
        const nextPart=(key,total,from,shown,add)=>{
          let next=from;
          const count=h('p',{role:'status'}),row=h('div',{class:'setup-next'},count);
          const say=()=>{count.textContent=next==null?'All '+total.toLocaleString()+' are shown.':
            'Showing the newest '+shown().toLocaleString()+' of '+total.toLocaleString()+'. The project download Everything (JSON) holds all saved answers.';};
          const press=button('Show more',async()=>{
            press.disabled=true;
            try {
              const part=await work('research_get',{lists:[key],offset:next});
              if(token!==sequence)return;
              if(part.long_lists[key].total!==total){draw();return;} // a new check came in meanwhile: start again from the newest
              const list=row.parentNode;
              add(part[key]);list.append(row);next=part.long_lists[key].next;
              say();if(next==null)press.remove();
            } catch(e){count.textContent=e.message;}
            finally{press.disabled=false;}
          });
          say();row.append(press);
          return row;
        };
        for(const [key,[title,emptyHelp]] of Object.entries(sections)){
          const list=data[key] || [],group=h('section',{class:'setup-card'},h('h3',{text:title}));
          if(key==='ai'){
            const missing=['ChatGPT','Claude','Gemini'].filter(engine=>long.ai?.tools?!long.ai.tools.includes(engine):!list.some(row=>row.engine===engine));
            if(missing.length)group.append(h('p',{text:'No saved answers from '+missing.join(', ')+'.'}));
          }
          const total=totalOf(key);
          if(!total)group.append(h('p',{text:emptyHelp}), key==='ai'||key==='citations'?
            h('a',{href:'#/p/'+encodeURIComponent(slug)+'/answers',text:'Open AI answers'}):
            button('View collection options',()=>{panel.scrollIntoView();panel.focus();}));
          const more=total>6?h('details',{},h('summary',{text:'Show '+(total-6).toLocaleString()+' more records'})):null;
          let shown=0;
          const addRecords=rows=>rows.forEach(row=>{
            const record=h('article',{class:'setup-record'}),metrics=h('dl',{});
            record.append(h('h4',{text:row.term || row.name || row.domain}));
            if(key==='keywords'){
              if(row.impressions!=null)metrics.append(metric('Impressions',number(row.impressions)),metric('Clicks',number(row.clicks)));
              else metrics.append(metric('Monthly searches',number(row.search_volume)));
            }
            if(key==='competitors')metrics.append(metric('Domain',row.domain || 'Unknown'),metric('Estimated organic visits',number(row.estimated_organic_traffic)));
            if(key==='pages')metrics.append(metric('Search position',number(row.position)),metric('Estimated page visits',number(row.estimated_traffic)));
            if(key==='ai')metrics.append(metric('AI engine',row.engine),metric('Brand',row.brand || state.brand),metric('Observed rank',number(row.position)),metric('Mentioned in',row.answers==null?(row.mentions==null?'Unknown':number(row.mentions)+' observed mentions')+' · total answers unknown':number(row.mentions)+' of '+number(row.answers)+' answers'),
              metric('Cited pages',String(row.cited_pages ?? (data.citations || []).filter(c=>c.term===row.term && c.engine===row.engine && (!row.snapshot || c.snapshot===row.snapshot)).length)));
            if(key==='ai' && row.position_samples!=null)metrics.append(metric('Ranked answers',number(row.position_samples)));
            if(row.position_evidence?.length)record.append(h('details',{},h('summary',{text:'View ranking evidence'}),h('ul',{},row.position_evidence.map(line=>h('li',{text:line})))));
            if(key==='citations')metrics.append(metric('AI engine',row.engine));
            if(row.url && CB.safeUrl(row.url))record.append(h('a',{href:CB.safeUrl(row.url),target:'_blank',rel:'noopener noreferrer',text:row.url}));
            record.append(metrics);
            const source=h('small',{class:'setup-source'},h('span',{text:row.source || 'Source unavailable'}));
            [row.observed_at,row.country || row.market || (row.location_code===2840?'United States':row.location_code),row.language].filter(Boolean).forEach(v=>source.append(' · '+v));
            record.append(source);
            if(key==='citations' && CB.citationOutreach)record.append(button('Review author and outreach',()=>CB.citationOutreach.open(slug,{url:row.url,term:row.term})));
            (shown++>=6 && more?more:group).append(record);
          });
          addRecords(list);
          if(more)group.append(more);
          if(long[key]?.next!=null)more.append(nextPart(key,total,long[key].next,()=>shown,addRecords));
          content.append(group);
        }
      } catch(e){if(token===sequence){const host=panel.appendChild(h('div',{}));host.append(CB.retry.note(e,'the saved research',redraw));CB.retry.watch(host,redraw,CB.redraw.free);}}
    }
    load();
  };
})();
