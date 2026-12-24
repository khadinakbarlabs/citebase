/* The public tour navigates the same project screens as a signed-in workspace. */
(function () {
  'use strict';
  const CB = window.CB, h = CB.h, F = CB.flows;
  const project = '#/p/acme-payroll/';
  const $ = selector => document.querySelector('#main ' + selector);
  const fire = (el, type) => el.dispatchEvent(new Event(type, {bubbles:true}));
  // Each step points at one real control, notices when the visitor uses it, and can do it for them.
  // [route, title, instruction, find target, event that completes it, check, "Show me" action, result]
  const steps = [
    [project + 'home', 'Read your week at a glance', 'Press the highlighted ? next to Site health. It explains the number in one plain sentence.',
      () => $('.home-help[aria-label="What is site health?"]'), 'click', () => true,
      el => el.click(), 'Every score has a ? like this. Below it, Do this next picks the 3 steps that help most.'],
    [project + 'settings', 'Choose the competitors to track', 'Turn on "Try changes in practice", then tick a competitor. Citebase suggests rivals from your site and public sources, and you decide which ones count.',
      () => $('#main input[role=switch]') || $('input[type=checkbox]:not([disabled])'),
      'change', () => true,
      el => { if (el.tagName === 'BUTTON') { el.click(); setTimeout(() => { const box = $('input[type=checkbox]:not([disabled])'); if (box) box.click(); }, 300); } else el.click(); },
      'Citebase now compares answers against your pick. In your workspace it also suggests search terms, markets, buyer types and the questions to track.'],
    [project + 'answers/questions', 'Follow a buyer question', 'Type “10 person” in the highlighted search box. Read across the row to see which assistants recommended Acme.',
      () => $('input.search'), 'input', el => el.value.trim().length >= 2,
      el => { el.value = '10 person'; fire(el, 'input'); }, 'Each row is one buyer question, checked in every assistant.'],
    [project + 'site', 'Inspect a website finding', 'Filter the audit to high-priority findings, then open one to see the page and evidence.',
      () => $('select[aria-label="Filter findings"]'), 'change', el => /high/i.test(el.value + el.selectedOptions[0]?.textContent),
      el => { const option = [...el.options].find(o => /high/i.test(o.textContent)); if (option) el.value = option.value; fire(el, 'change');
        setTimeout(() => { const finding = $('details.audit-finding'); if (finding) finding.open = true; }, 150); },
      'Findings are grouped as on-page, technical and off-page, with the evidence behind each.'],
    [project + 'home/todo', 'Choose the next to-do', 'Open the highlighted proof. See the suggested fix, who owns it and how the team will check the change.',
      () => $('details.work-details'), 'toggle', el => el.open, el => { el.open = true; },
      'Each to-do links back to the finding or AI answer behind it.'],
    ['#/schedules', 'Review a schedule', 'Open the scope of the sample schedule. In your workspace you set limits and an end date before a check runs.',
      () => $('details.work-details'), 'toggle', el => el.open, el => { el.open = true; },
      'Automatic checks repeat a check you already approved, within the limits you set.']
  ].map(([path, title, text, find, event, check, show, result]) => ({path, title, text, find, event, check, show, result}));
  const tourUrl = './?demo=1&tour=1' + steps[0].path;
  const host = document.getElementById('workspace-guide');
  const completed = new Set();
  let previousStep = 0, moveFocus = false, target = null, watcher = null, settleTimer = 0;
  function clearTarget() {
    if (target) target.classList.remove('tour-target');
    target = null;
    clearTimeout(settleTimer);
  }
  // The dashboard re-renders sections asynchronously, so keep looking for the step's control.
  function attachTarget(index) {
    clearTarget();
    if (watcher) watcher.disconnect();
    if (index < 0) return;
    const step = steps[index], main = document.getElementById('main');
    const bind = () => {
      const el = step.find();
      if (!el || el === target) return;
      clearTarget();
      target = el;
      if (!completed.has(index)) el.classList.add('tour-target');
      el.addEventListener(step.event, () => {
        if (!step.check(el) || completed.has(index)) return;
        completed.add(index);
        renderTour();
      });
      reveal(el, index, true);
    };
    // The page above the control can still grow after it appears (lists load late), so look again once things
    // go quiet: if the control is behind the tour card or off screen, bring it to the middle of the free space.
    const reveal = (el, i, now) => {
      if (completed.has(i)) return;
      const smooth = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
      if (now) el.scrollIntoView({block:'center', behavior:smooth});
      clearTimeout(settleTimer);
      settleTimer = setTimeout(() => {
        if (el !== target || completed.has(i)) return;
        const box = el.getBoundingClientRect(), top = host.hidden ? 0 : host.getBoundingClientRect().bottom;
        if (box.top < top + 8 || box.bottom > innerHeight - 70) el.scrollIntoView({block:'center', behavior:smooth});
      }, 700);
    };
    watcher = new MutationObserver(() => { bind(); if (target) reveal(target, index, false); });
    watcher.observe(main, {childList:true, subtree:true});
    bind();
  }
  function tourState(value) {
    const address = new URL(location.href);
    if (value) address.searchParams.set('tour',value);
    else address.searchParams.delete('tour');
    history.replaceState(null,'',address.pathname + address.search + address.hash);
    moveFocus = true;
    renderTour();
    if (host.hidden) document.getElementById('main').focus({preventScroll:true});
  }
  function nav(label, target, primary) {
    return h('a',{class:primary ? 'btn' : 'btn ghost',href:target,text:label,onclick:() => {moveFocus=true;}});
  }
  function renderTour() {
    const state = new URLSearchParams(location.search).get('tour');
    CB.clear(host);
    host.hidden = !CB.demo || !['1','done'].includes(state);
    if (host.hidden) { attachTarget(-1); return; }
    const path = location.hash.split('?')[0] || '#/';
    const index = steps.findIndex(step=>step.path===path), active = index >= 0;
    if (active) previousStep = index;
    const done = state === 'done', finished = active && completed.has(index);
    const title = h('h2',{tabindex:'-1',text:done ? 'Ready to try your website?' : active ? steps[index].title : 'Explore the sample project'});
    const actions = h('div',{class:'guide-actions'});
    const text = done ? 'Sign in with Apify and add your website. Citebase audits it, suggests competitors, search terms and buyer questions, and turns the results into on-page, off-page and technical actions.' :
      active ? (finished ? '✓ ' + steps[index].result : steps[index].text) : 'You can explore any section and return to the walkthrough when you’re ready.';
    const eyebrow = done ? 'Tour complete' : active ? 'Step '+(index+1)+' of '+steps.length + (finished ? ' · done' : ' · your turn') : 'Dashboard tour';
    if (done) {
      actions.append(h('a',{class:'btn',href:'/api/session/?start',text:'Add my website'}),
        h('button',{class:'btn ghost',type:'button',text:'Explore on my own',onclick:()=>tourState(null)}));
    } else {
      if (active && index > 0) actions.append(nav('Back',steps[index-1].path));
      if (active && !finished) actions.append(h('button',{class:'btn ghost',type:'button',text:'Show me',onclick:()=>{
        const el = steps[index].find(); if (el) steps[index].show(el);
      }}));
      if (!active) actions.append(nav('Resume tour',steps[previousStep].path,true));
      else if (index < steps.length-1) actions.append(nav(finished ? 'Next step' : 'Skip',steps[index+1].path,finished));
      else actions.append(h('button',{class:finished ? 'btn' : 'btn ghost',type:'button',text:'Finish tour',onclick:()=>tourState('done')}));
      actions.append(h('button',{class:'guide-exit',type:'button',text:'Exit tour',onclick:()=>tourState(null)}));
    }
    host.classList.toggle('step-done', finished);
    host.append(h('div',{class:'guide-copy','aria-live':'polite'},h('span',{class:'guide-label',text:eyebrow}),title,h('p',{text})),actions);
    if (active && !done) host.append(h('div',{class:'tour-progress','aria-hidden':'true'},steps.map((_,i)=>h('i',{class:completed.has(i)?'filled':i===index?'current':''}))));
    attachTarget(active && !done ? index : -1);
    if (moveFocus) {title.focus({preventScroll:true});moveFocus=false;}
  }

  // With a project, the assistants tab inside that project's Settings; without one, the older account page.
  function assistantRoute(slug) {return slug && CB.nav ? CB.nav.href(slug,'assistants') : '#/assistants' + (slug ? '?project='+encodeURIComponent(slug) : '');}
  function workspaceGuide(projects, fresh) {
    const box=h('section',{class:'welcome-guide','aria-label':'Workspace guide'});
    const name = fresh ? 'Signed in with Apify' : 'Workspace guide';
    const next = projects.find(p=>p.last_site_check);
    box.append(h('div',{class:'guide-copy'},h('span',{class:'guide-label',text:name}),
      h('h2',{text:projects.length ? 'Put your latest audit to work' : 'Start with your website'}),
      h('p',{text:projects.length ? 'Review a saved finding here, or ask your assistant to explain the same result.' :
        'Add a website to save its first audit. You can connect an assistant now or after you have a result.'})),
      h('div',{class:'guide-actions'},
        next ? h('a',{class:'btn ghost',href:'#/p/'+encodeURIComponent(next.project)+'/site',text:'Read a saved audit'}) : null,
        h('a',{class:'btn ghost',href:assistantRoute(next?.project || projects[0]?.project),text:'Connect an AI assistant'})));
    return box;
  }

  const address = F.setupAddress;
  const apifyDocs = 'https://docs.apify.com/platform/integrations/mcp';
  // Same steps and order as the "Set it up" table in README.md, the Store page and the landing page (tests/true-words.test.cjs).
  // ChatGPT and Claude follow the help pages linked under docs, read on 24 December 2026.
  const guides = {
    ChatGPT:{steps:['Use ChatGPT on the web. OpenAI lists this for Business, Enterprise and Edu plans: an admin or owner adds it, or gives you access.',
      'Open Plugins, press the plus button and choose Add custom MCP server.','Name it Citebase, paste the connector address as the server URL and choose OAuth.',
      'Read the warning, tick I understand and want to continue, then choose Create as a plugin. Sign in with the Apify account that owns your project when asked.',
      'Install the plugin, start a new chat, type @ and pick Citebase.'],
      docs:'https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt'},
    Claude:{steps:['Open Customize → Connectors (Plugins in newer versions). Press + Add, then Add custom connector. Some plans allow only one.',
      'Paste the connector address, press Continue, name it Citebase, keep OAuth as the sign-in method and press Add.',
      'Sign in with Apify when asked. In a chat, press +, choose Connectors and turn Citebase on.',
      'On a Team or Enterprise plan, an owner adds it first in Organization settings → Connectors. Then you press Connect.'],
      docs:'https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp'},
    'Claude Code':{steps:['Recommended: install the plugin with claude plugin marketplace add khadinakbarlabs/citebase, then claude plugin install citebase@citebase. Connector only: run the command below.',
      'Enter /mcp in Claude Code, choose plugin:citebase:apify (or citebase), press Authenticate and sign in with Apify.','Ask Claude Code to read your saved audit.'],
      command:'claude mcp add --transport http citebase "'+address+'"',docs:'https://code.claude.com/docs/en/mcp'},
    Cursor:{steps:['Open Cursor settings and find Tools & MCP.','Add the server configuration below.','Connect with Apify, then pick the tools in Agent.'],
      command:JSON.stringify({mcpServers:{citebase:{url:address}}},null,2),config:true,docs:'https://cursor.com/docs/context/mcp'},
    Codex:{steps:['Run the setup command in your terminal.','Run codex mcp login citebase and sign in with Apify.',
      'Open a new Codex chat and use the question below.'],command:'codex mcp add citebase --url "'+address+'"',docs:'https://developers.openai.com/codex/mcp/'},
    'Gemini CLI':{steps:['Open your Gemini CLI settings.json.','Add the server configuration below.','Start Gemini CLI and sign in with Apify if it asks.'],
      command:JSON.stringify({mcpServers:{citebase:{httpUrl:address}}},null,2),config:true,docs:apifyDocs},
    'VS Code':{steps:['Open .vscode/mcp.json in your project (Copilot agent mode).','Add the server configuration below.','Start the server when VS Code asks and sign in with Apify.'],
      command:JSON.stringify({servers:{citebase:{type:'http',url:address}}},null,2),config:true,docs:apifyDocs},
    Windsurf:{steps:['Open mcp_config.json.','Add the server configuration below.','Sign in with Apify if Windsurf asks.'],
      command:JSON.stringify({mcpServers:{citebase:{serverUrl:address}}},null,2),config:true,docs:apifyDocs},
    Hermes:{steps:['Run the setup command where Hermes is installed.','Use hermes mcp login citebase to sign in with Apify if asked.',
      'Start a new Hermes session or use /reload-mcp, then ask about a saved project.'],command:'hermes mcp add citebase --url "'+address+'" --auth oauth',
      docs:'https://hermes-agent.nousresearch.com/docs/user-guide/features/mcp'},
    Other:{steps:['Choose an app that supports remote MCP over HTTP with OAuth.','Add Citebase as a server using the connector address.',
      'Sign in with the same Apify account, then ask the assistant to read your saved results.'],docs:apifyDocs}
  };
  function assistantPage(container, slug) {
    const select=h('select',{'aria-label':'Your assistant'},Object.keys(guides).map(name=>h('option',{value:name,text:name})));
    const instructions=h('section',{class:'connection-card','aria-label':'Connection instructions'});
    const prompt=slug ? 'Open Citebase project '+slug+' in my Apify account. From its latest saved website audit, give me the date, site health score and highest-priority finding. Use saved results only.' :
      'List my saved Citebase projects in this Apify account. Ask which one to open, then summarize its latest saved website audit. Use saved results only.';
    function show() {
      const name=select.value, client=guides[name];
      CB.clear(instructions).append(h('h2',{text:'Set up '+name}),h('ol',{class:'connection-steps'},client.steps.map(s=>h('li',{text:s}))),
        h('div',{class:'guide-code-label',text:client.config ? 'Server configuration' : client.command ? 'Terminal command' : 'Connector address'}),
        F.copyBox(client.command || address,client.config ? 'Copy setup' : client.command ? 'Copy command' : 'Copy address'),
        h('a',{class:'ext',href:client.docs,target:'_blank',rel:'noopener noreferrer',text:client.docs===apifyDocs?'Apify MCP guide ↗':name+' setup guide ↗'}));
    }
    select.addEventListener('change',show);show();
    container.append(h('a',{class:'ext',href:'#/',text:'Back to projects'}),
      h('header',{class:'connection-head'},h('h1',{text:'Connect an AI assistant'}),
        h('p',{text:'Sign in to your assistant with the same Apify account.'})),
      h('div',{class:'connection-layout'},h('div',{},h('label',{class:'assistant-picker'},h('span',{text:'Your assistant'}),select),instructions),
        h('section',{class:'connection-card prompt-card'},h('span',{class:'guide-label',text:'Check the connection'}),
          h('h2',{text:'Ask about a saved result'}),h('p',{text:'Paste this into a new chat with the connector enabled. Compare the answer with your Site fixes page.'}),
          F.copyBox(prompt,'Copy first question'),slug?h('a',{class:'ext',href:'#/p/'+encodeURIComponent(slug)+'/site',text:'Open this project’s audit →'}):null)));
    if (slug && CB.hasProjectWork && CB.workUI) container.append(CB.workUI.weeklyTask(slug));
  }
  CB.guide={tourUrl,renderTour,assistantRoute,workspaceGuide,assistantPage,clients:guides,address};
})();
