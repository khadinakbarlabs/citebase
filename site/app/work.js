/* Project workflows use the same authenticated operations as the assistant. */
(function () {
  'use strict';
  const CB = window.CB, h = CB.h, F = CB.flows;
  const UI = CB.workUI = {};
  const lines = value => String(value || '').split('\n').map(item => item.trim()).filter(Boolean);
  const words = value => String(value == null ? '' : value).replace(/_/g, ' ');
  const button = (label, run, primary) => h('button', {type: 'button', class: 'btn ' + (primary ? 'small' : 'tiny'), text: label, onclick: run});
  const note = message => h('p', {class: 'muted', text: message});
  // A sentence the service wrote, without the parts meant for AI assistants or about cost. Nothing when nothing is left.
  const serviceNote = message => CB.plainText(message) ? note(CB.plainText(message)) : null;
  const actions = (...items) => h('div', {class: 'work-buttons'}, ...items);
  const field = (label, control) => h('label', {class: 'field'}, h('span', {text: label}), control);
  const group = (title, ...content) => h('details', {class: 'work-details'}, h('summary', {text: title}), ...content);
  const card = (title, ...content) => h('section', {class: 'card work-card'}, h('h3', {text: title}), ...content);
  const row = (...content) => h('article', {class: 'work-row'}, ...content);
  const heading = title => h('h4', {text: title});
  // Links use the new menu addresses (nav-map.js), so a record link opens without a redirect.
  const sectionLink = (project, tab, label) => h('a', {class: 'ext', href: CB.nav.href(project, tab), text: label});
  const recordRoute = (project, tab, id) => CB.nav.href(project, tab, id ? 'record=' + encodeURIComponent(id) : '');
  function selectedRecord(project, tab) {
    const [path, query] = location.hash.split('?');
    return path === recordRoute(project, tab) ? new URLSearchParams(query || '').get('record') : null;
  }
  // A shared link opens the exact record even when it normally falls beyond the first page.
  function recordList(host, items, opts) {
    const match = opts.id && items.find(item => item.id === opts.id);
    const ordered = match ? [match, ...items.filter(item => item !== match)] : items;
    CB.clear(host);
    if (opts.id && !match) host.appendChild(h('p', {class:'record-notice', role:'status', text:'This ' + opts.noun + ' is no longer in this project.'}));
    if (!ordered.length) { host.appendChild(note(opts.empty)); return; }
    const count = h('p', {class:'record-count', 'aria-live':'polite', 'aria-atomic':'true'});
    const list = h('div', {class:'record-list'});
    const more = button('Show more', () => append(true));
    host.append(count, list, more);
    let shown = 0;
    function append(moveFocus) {
      const end = Math.min(shown + 8, ordered.length);
      let first;
      for (; shown < end; shown++) {
        const item = ordered[shown], el = opts.row(item);
        if (item.id) el.dataset.recordId = item.id;
        el.tabIndex = -1;
        list.appendChild(el);
        if (!first) first = el;
        if (match && item === match) {
          el.setAttribute('data-selected-record', '');
          if (opts.focus) requestAnimationFrame(() => {
            if (el.isConnected && selectedRecord(opts.project, opts.tab) === item.id) {
              el.focus({preventScroll:true});
              el.scrollIntoView({block:'nearest'});
            }
          });
        }
      }
      count.textContent = (shown < ordered.length ? shown + ' of ' : '') + ordered.length + ' ' + opts.noun + (ordered.length === 1 ? '' : 's');
      more.hidden = shown >= ordered.length;
      more.textContent = 'Show ' + Math.min(8, ordered.length - shown) + ' more';
      if (moveFocus && first) first.focus();
    }
    append(false);
  }
  function source(url, label) {
    const href = CB.safeUrl(url);
    return href && h('a', {class: 'ext', href, target: '_blank', rel: 'noopener noreferrer', text: label || href});
  }
  function details(pairs) {
    const visible = pairs.filter(pair => pair[1] != null && pair[1] !== '' && pair[1] !== false);
    return visible.length ? h('dl', {class: 'work-facts'}, visible.map(([label, value]) =>
      h('div', {}, h('dt', {text: label}), h('dd', {}, value)))) : null;
  }
  function select(options, current) {
    return h('select', {}, options.map(opt => {
      const [value, label] = Array.isArray(opt) ? opt : [opt, words(opt)];
      return h('option', {value, selected: value === current, text: label});
    }));
  }
  // Fields with array values use one entry per line.
  function fields(spec, values) {
    const controls = {}, nodes = [];
    spec.forEach(([key, label, type, options]) => {
      const value = values[key];
      let control;
      if (type === 'select') control = select(options, value);
      else if (type === 'textarea' || type === 'lines') {
        control = h('textarea', {rows: 3});
        control.value = Array.isArray(value) ? value.join('\n') : value || '';
      } else {
        control = h('input', {type: type || 'text'});
        if (type === 'checkbox') control.checked = !!value;
        else control.value = value == null ? '' : value;
      }
      control.setAttribute('aria-label',label);
      controls[key] = control;
      nodes.push(type === 'checkbox' ? h('label', {class: 'check'}, control, label) : field(label, control));
    });
    // now(): what stands in the form. data(): the same, once every field is filled in right.
    function now() {
      const out = {};
      spec.forEach(([key, , type]) => {
        const input = controls[key];
        if (type === 'checkbox') out[key] = input.checked;
        else if (type === 'lines') out[key] = lines(input.value);
        else if (type === 'number') out[key] = Number(input.value);
        else out[key] = input.value.trim();
      });
      return out;
    }
    return {nodes, controls, spec, now, data() {
      spec.forEach(([key, label]) => { if (!controls[key].reportValidity()) throw new Error('Please check “' + label + '”.'); });
      return now();
    }};
  }
  function storageRecovery(project) {
    const box = h('div',{class:'storage-recovery'});
    const consoleLink = h('a',{class:'ext',href:'https://console.apify.com/storage/key-value-stores',
      target:'_blank',rel:'noopener noreferrer',text:'Open Apify Storage ↗'});
    const controls = h('div',{}), status = h('p',{role:'status'});
    box.append(h('strong',{text:'Use private storage for this schedule'}),
      h('p',{text:'Apify needs this project’s store set to Restricted before it can pass a storage grant to a scheduled check.'}),controls,status,consoleLink);
    if (!CB.cfg.oauth || CB.cfg.oauth.session === false || CB.demo) return box;
    const session=CB.sessionId();
    const review=button('Review project storage',async()=>{
      review.disabled=true;status.textContent='Checking this project’s store…';CB.clear(controls).append(review);
      try {
        const store=await CB.tool('dashboard_storage_review',{project});
        if (CB.sessionId()!==session || !box.isConnected) return;
        if (store.access==='RESTRICTED') {status.textContent='The store is Restricted. Preview the schedule again.';return;}
        if (store.access!=='FOLLOW_USER_SETTING') {status.textContent='This store has explicit sharing settings. Review them in Apify Storage.';return;}
        status.textContent='Current sharing follows this account’s default.';
        const check=h('input',{type:'checkbox'});
        const confirm=button('Set store to Restricted',async()=>{
          if (!check.checked || CB.sessionId()!==session) return;
          check.disabled=true;confirm.disabled=true;review.disabled=true;
          try {
            const saved=await CB.tool('dashboard_restrict_storage',{project,store_id:store.id,confirmed:true});
            if (CB.sessionId()!==session || !box.isConnected) return;
            if (saved.access!=='RESTRICTED') throw Error('Review the current store access in Apify.');
            CB.clear(controls);status.textContent='Private storage verified. Preview the schedule again.';
          } catch (e) {
            if (CB.sessionId()!==session || !box.isConnected) return;
            CB.clear(controls).append(review);status.textContent=e.message;
          } finally {review.disabled=false;}
        });
        confirm.disabled=true;
        check.addEventListener('change',()=>{confirm.disabled=!check.checked;});
        controls.append(h('label',{class:'check'},check,'I want to restrict '+store.name+' for every project in that store. Older links shared without sign-in may stop working.'),confirm);
      } catch (e) {if (CB.sessionId()===session) status.textContent=e.message;}
      finally {review.disabled=false;}
    });
    controls.append(review);return box;
  }
  // The window of a form. submit: what the main button does, or the record it saves (see record-save.js).
  // opts.typed: the name of the record for typed.js, so nothing typed is lost. opts.goesOn: another window still has to
  // confirm, so the words stay kept until that is done. opts.recovery(error): a node that helps with this error, or null.
  function formDialog(title, nodes, saveLabel, submit, onSaved, opts) {
    opts = opts || {};
    const session = CB.sessionId(), page = F.pagePath && F.pagePath();
    const error = h('div', {class: 'form-err', role: 'alert'}), clash = h('div', {role: 'alert'});
    const record = typeof submit === 'function' ? null : submit;
    const saver = record && CB.recordSave(record, () => dialog.typed);
    const dialog = F.dialog(title, h('div', {class: 'form'}, nodes, error, clash), [
      {label: 'Cancel', ghost: true},
      {label: saveLabel, async onclick(close, btn) {
        error.textContent = ''; CB.clear(clash);
        try {
          const result = await dialog.hold(btn, opts.busy || 'Saving…', record ? saver.save : submit);
          if (session !== CB.sessionId()) return;
          if (dialog.typed && !opts.goesOn) dialog.typed.saved();
          // Left while it was saved, by Back for example: the good news follows the person, the next page does not.
          if (!dialog.el.open && record) CB.toast('“' + title + '” is saved.');
          if (!dialog.el.open && (opts.goesOn || page !== (F.pagePath && F.pagePath()))) return;
          close();
          if (onSaved) onSaved(result);
        } catch (e) {
          if (session !== CB.sessionId()) return;
          const help = CB.usage.errorDetails(e) || opts.recovery && opts.recovery(e);
          if (e.theirs) { otherVersion(clash, saver, e); btn.textContent = 'Save mine'; }
          else if (help) CB.clear(error).appendChild(help);
          else error.textContent = e.message;
        }
      }}
    ], {wide: true, typed: opts.typed});
    // Enter inside a one-line field does the same as the save button.
    if (dialog.el && dialog.el.addEventListener) dialog.el.addEventListener('keydown', e => {
      if (e.key !== 'Enter' || e.isComposing || !e.target.matches || !e.target.matches('input:not([type=checkbox]):not([type=radio]):not([type=button])')) return;
      e.preventDefault(); dialog.foot.lastElementChild.click();
    });
    if (record && !record.base.revision && CB.typed && opts.typed) CB.typed.ready().then(saver.wasSaved).then(saved => {
      if (!saved || !dialog.el.open) return;
      if (record.many) dialog.typed.discard();
      else {
        saver.goOnFrom(saved); dialog.typed.saved();
        if (record.redraw) record.redraw();
      }
      // At the top, where the line about unsaved text stood.
      error.parentNode.prepend(h('p', {class: 'muted', role: 'status', text: 'Your last text was saved after all. ' + (record.many ? 'This window is ready for a new one.' : 'You can go on from here.')}));
    });
    return dialog;
  }
  // Somebody else saved this record first. Nothing goes over their version before the person says so.
  function otherVersion(host, saver, e) {
    const differs = saver.differences(e.theirs);
    const other = h('section', {class: 'other-version', 'aria-label': 'The other version', hidden: true},
      details(differs.map(one => [one.label, one.text])), note('“Save mine” keeps what you changed here. The rest stays as it is in the other version.'));
    const look = button('See the other version', () => {
      other.hidden = !other.hidden;
      look.textContent = other.hidden ? 'See the other version' : 'Hide the other version';
      look.setAttribute('aria-expanded', String(!other.hidden));
      if (!other.hidden) other.scrollIntoView({block: 'nearest'});
    });
    look.classList.add('ghost'); look.setAttribute('aria-expanded', 'false');
    saver.over(e.theirs);
    host.append(h('div', {class: 'clash'}, h('p', {}, h('b', {text: e.message}), ' Your text is still here.'), look, other));
  }
  // A failed section can retry independently. Ignore late results after a newer filter request.
  function reader(section, load, render) {
    const content = h('div', {}); section.appendChild(content);
    let serial = 0;
    async function refresh() {
      const request = ++serial;
      content.setAttribute('aria-busy','true');
      CB.clear(content).appendChild(note('Loading…'));
      try {
        const result = await load();
        if (request === serial) { CB.clear(content); render(content, result, refresh); }
      } catch (e) {
        if (request === serial) CB.clear(content).appendChild(h('div', {role: 'alert'}, note(e.message), button('Try again', refresh)));
      } finally {
        if (request === serial) content.removeAttribute('aria-busy');
      }
    }
    refresh();
    return refresh;
  }
  const get = (project, operation, data) => CB.work(project, operation, data || {});
  function write(project, operation, data) {
    if (CB.demo) {
      const said = 'Sign in with Apify to save changes to your own project. The sample is read-only.';
      throw Object.assign(new Error(said), {raw: said});
    }
    return get(project, operation, data);
  }
  // Shared building blocks for the pages drawn in other files (google-docs.js, linkedin-people.js, outreach-page.js).
  // One object for the whole file: share() only adds to it, so one part can never wipe what another part added.
  Object.defineProperty(UI, 'kit', {value: {}, enumerable: true});
  const share = parts => Object.assign(UI.kit, parts);
  share({button, note, actions, card, row, heading, details, fields, formDialog, reader, get, write});
  function briefEditor(project, brief, refresh) {
    const form = fields([
      ['goal','Business goal'], ['audience','Target customers'], ['offer','Product or service'], ['business_type','Business type'],
      ['market','Market'], ['language','Language'], ['key_pages','Priority page URLs, one per line','lines'],
      ['editorial_rules','Editorial rules','textarea'], ['buyer_vocabulary','Terms your customers use','textarea'],
      ['confirmed_facts','Confirmed facts, one per line','lines'], ['inferred_facts','Facts still to confirm, one per line','lines']
    ], brief);
    formDialog('Edit project brief', form.nodes, 'Save brief', {forms: [form], base: brief, name: 'brief', redraw: refresh,
      find: async () => (await get(project, 'brief_get')).brief,
      send: (values, over) => write(project, 'brief_save', {...values, expected_revision: over.revision || 0})}, refresh, {typed: project + '/brief'});
  }
  UI.brief = function (project) {
    const box = card('Project brief');
    reader(box, () => get(project, 'brief_get'), (content, result, refresh) => {
      const b = result.brief, pages = (b.key_pages || []).map(url => source(url)).filter(Boolean);
      content.appendChild(h('div', {}, details([['Goal', b.goal], ['Customers', b.audience], ['Offer', b.offer],
        ['Market and language', [b.market, b.language].filter(Boolean).join(' · ')],
        ['Priority pages', pages.length ? h('div', {class: 'work-links'}, pages) : null]]),
        b.goal ? null : note('Add a goal and a priority page to guide the work.'),
        button(b.revision ? 'Edit brief' : 'Set project brief', () => briefEditor(project, b, refresh))));
    });
    return box;
  };
  const states = [['open','Open'], ['in_progress','In progress'], ['approved','Approved'], ['done','Done'], ['skipped','Dismissed']];
  UI.actionState = status => (states.find(([key]) => key === status) || ['', words(status)])[1];
  function actionEditor(project, action, refresh, windowTitle) {
    // A new to-do is saved once under its origin, however often it is sent.
    const mark = action.id ? {} : {finding_id: action.finding_id || 'manual/' + crypto.randomUUID()};
    const main = fields([
      ['title','Action'], ['page_url','Affected page URL','url'], ['question','Target customer question'],
      ['evidence','Finding or factual basis','textarea'], ['evidence_url','Source URL','url'],
      ['owner','Responsible person or assistant'], ['due_date','Due date','date'],
      ['status','Work status','select',states], ['outcome','Recorded outcome','textarea']
    ], action);
    const page = fields([
      ['before_title','Current page title'], ['after_title','Expected page title'],
      ['before_description','Current description','textarea'], ['after_description','Expected description','textarea'],
      ['rationale','Reason for the edit','textarea'], ['constraints','Brand or factual constraints','textarea'],
      ['acceptance_condition','Acceptance condition','textarea'],
      ['technical_check','Technical check','select',[['','None'],['canonical','Canonical URL'],['http_status','HTTP status'],['internal_link','Internal link']]],
      ['before_value','Previously observed URL or status'], ['expected_value','Expected URL or status']
    ], action);
    main.controls.title.required = true;
    const inspected = h('div',{ 'aria-live':'polite' });
    const autofilled = new Map();
    const inspect = button('Read current page',async e => {
      const b = e.currentTarget, address = main.controls.page_url.value.trim();
      if (!address || !main.controls.page_url.reportValidity()) {
        CB.clear(inspected).appendChild(note('Enter the affected page URL first.')); return;
      }
      b.disabled = true; CB.clear(inspected).appendChild(note('Reading the page…'));
      try {
        const {page:reading} = await get(project,'page_inspect',{page_url:address});
        if (main.controls.page_url.value.trim() !== address) return;
        CB.clear(inspected);
        if (reading.status !== 'observed') {inspected.appendChild(note(reading.reason || 'The page could not be observed.'));return;}
        inspected.appendChild(h('div',{},details([['Observed URL',source(reading.page_url)], ['Checked',reading.checked_at],
          ['HTTP status',reading.http_status],['Observed title',reading.title || '(absent)'], ['Observed description',reading.description || '(absent)'],
          ['Canonical', source(reading.canonical)],['Headings',(reading.h1 || []).join(' · ')],['Coverage',reading.coverage]]),
          note(({keep_current:'Has a title. Keep it if it fits.',review_heading:'No title. Try its heading.',draft_needed:'No title or heading found. Draft one.'})[reading.title_guidance] || 'Check this against the customer question.')));
        // Preserve every user edit. Use the observation directly only when the current-value field is empty.
        for (const [name,value] of [['before_title',reading.title],['before_description',reading.description]]) {
          const input=page.controls[name];
          if (value && !input.value.trim()) {input.value=value;autofilled.set(input,value);}
        }
        if (reading.suggested_title && !page.controls.after_title.value.trim()) inspected.appendChild(button(reading.title_guidance === 'keep_current' ? 'Keep observed title' : 'Use observed heading',()=>{
          if (main.controls.page_url.value.trim() !== address || page.controls.after_title.value.trim()) return;
          page.controls.after_title.value=reading.suggested_title;autofilled.set(page.controls.after_title,reading.suggested_title);
          page.controls.after_title.closest('details').open=true;page.controls.after_title.focus();
        }));
      } catch (err) {CB.clear(inspected).appendChild(note(err.message));}
      finally {b.disabled=false;}
    });
    main.controls.page_url.addEventListener('input',()=>{
      CB.clear(inspected);
      autofilled.forEach((value,input)=>{if(input.value === value) input.value='';});autofilled.clear();
    });
    const proposed = group('Review page copy and acceptance',
      h('div',{class:'record-form-pair'}, ...page.nodes.slice(0,2)),
      h('div',{class:'record-form-pair'}, ...page.nodes.slice(2,4)), ...page.nodes.slice(4));
    const context = group('Question and supporting evidence',...main.nodes.slice(2,5));
    context.open = !!action.finding_id && !action.id;
    const rest = [h('div',{class:'record-form-pair'},main.nodes[5],main.nodes[6]),main.nodes[7],context,proposed,
      group('Record an outcome',main.nodes[8])];
    // A new to-do starts short: what to do and which page. Everything else waits under "More details".
    const more = group('More details',...rest);
    more.open = !!action.finding_id;
    formDialog(action.id ? 'Review to-do' : windowTitle || 'New to-do', [...main.nodes.slice(0,2),actions(inspect),inspected,
      ...(action.id ? rest : [more])],
      // A finding has one to-do. Without a finding every save is another one.
      'Save to-do', {forms: [main, page], base: action, name: 'action', many: !action.finding_id, mark, handsBack: true, already: 'This is already on your list.',
        find: async (values, mine, tries) => {
          const origins = [mark, ...tries].map(one => one.finding_id);
          return (await get(project, 'actions_list')).actions.find(one => action.id ? one.id === action.id : origins.includes(one.finding_id)) || null;
        },
        send: (values, over, tries) => write(project, 'action_save', {...values, id: over.id || undefined, expected_revision: over.revision || 0,
          finding_id: over.id ? over.finding_id || undefined : (tries[0] || mark).finding_id})},
      refresh, {typed: project + '/todo/' + (action.id || action.finding_id || (windowTitle ? 'page' : 'new'))});
  }
  UI.pageReview = function (project, website) {
    return card('Page check',actions(button('Review a page',()=>actionEditor(project,{page_url:website || ''},
      ()=>{location.hash=recordRoute(project,'todo');},'Review a page'),true),sectionLink(project,'evidence','See saved findings')));
  };
  // One click sets Done or Dismissed; the toast offers Undo, which puts the old status back.
  async function quickStatus(project, item, status, refresh) {
    const before = item.status || 'open';
    try {
      const saved = await write(project, 'action_save', {id:item.id, expected_revision:item.revision, status});
      refresh();
      CB.toast(status === 'done' ? 'Marked as done' : status === 'open' ? 'Back on the list' : 'Dismissed', {action:{label:'Undo', run: async () => {
        try {
          await write(project, 'action_save', {id:item.id, expected_revision:saved.action.revision, status:before});
          refresh(); CB.toast(status === 'open' ? 'Change undone' : 'Back on the list', {tone:'info'});
        } catch (err) { CB.toast(err.message, true); }
      }}});
    } catch (err) { CB.toast(err.message, true); }
  }
  function actionTagLine(tags, who) {
    const chip = (cls, label, title) => h('span', {class:'action-tag ' + cls, text:label, title:title || ''});
    return h('div', {class:'action-tags'},
      tags.priority ? chip('prio prio-' + tags.priority.key, tags.priority.label + ' priority', tags.priority.why) : null,
      chip('kind kind-' + tags.kind, tags.kindLabel),
      who ? chip('owner who-' + who, CB.pageModels.whoLabel(who)) : null,
      tags.size ? h('span', {class:'sr-only', text:tags.size}) : null);
  }
  // Quieter choices for a row sit behind one "..." button, so each row shows the same few buttons.
  function moreMenu(items) {
    const trigger = h('summary',{class:'row-more-btn','aria-label':'More actions',title:'More actions'},h('span',{'aria-hidden':'true',text:'···'}));
    const list = h('div',{class:'row-more-list'}), menu = h('details',{class:'row-more'},trigger,list);
    items.forEach(item => { item.className = 'row-more-item'; item.addEventListener('click',() => { menu.open = false; }); list.appendChild(item); });
    const outside = e => { if (!menu.contains(e.target)) menu.open = false; };
    menu.addEventListener('toggle',() => { document[menu.open ? 'addEventListener' : 'removeEventListener']('pointerdown',outside,true); });
    menu.addEventListener('keydown',e => { if (e.key === 'Escape' && menu.open) { menu.open = false; trigger.focus(); } });
    return menu;
  }
  const statePill = {open:'wait', in_progress:'info', approved:'ok', done:'mute', skipped:'mute'};
  // One main button per row; `lead` marks the single solid button of the list. Every other button is quiet.
  function actionRow(project, item, refresh, lead) {
    const checked = item.recheck, tags = item._tags, PM = CB.pageModels;
    const who = PM && item._who && item._who !== 'unsorted' && CB.actionTags.isOpen(item) ? item._who : null;
    const buttons = actions();
    const main = (label, run) => h('button', {type:'button', class:'btn small' + (lead ? '' : ' ghost'), text:label, onclick:run});
    const review = () => actionEditor(project,item,refresh);
    const next = PM ? PM.fixAction(item) : 'review';
    if (tags && CB.actionTags.isOpen(item) && next === 'done') {
      buttons.append(main('Mark done', () => quickStatus(project,item,'done',refresh)), button('Review or edit', review));
    } else {
      buttons.appendChild(main('Review or edit', review));
      if (tags && CB.actionTags.isOpen(item)) buttons.appendChild(button('Mark done', () => quickStatus(project,item,'done',refresh)));
    }
    // A finished or dismissed to-do goes back on the list in one click.
    if (item.status === 'done' || item.status === 'skipped') buttons.appendChild(button('Reopen', () => quickStatus(project,item,'open',refresh)));
    const extra = [];
    if (tags && CB.actionTags.isOpen(item)) extra.push(button('Dismiss', () => quickStatus(project,item,'skipped',refresh)));
    if (item.technical_ticket) extra.push(button('Copy ticket', e => F.copy(item.technical_ticket, e.currentTarget)));
    if (item.after_title || item.after_description) {
      if (item.after_title) extra.push(button('Copy proposed title',e=>F.copy(item.after_title,e.currentTarget)));
      if (item.status !== 'skipped') extra.push(button('Keep current copy',()=>formDialog('Keep the current page copy?',[
        details([['Current title',item.before_title],['Proposed title',item.after_title],['Current description',item.before_description],['Proposed description',item.after_description]])
      ],'Keep current copy',()=>write(project,'action_save',{id:item.id,expected_revision:item.revision,status:'skipped',outcome:'Reviewed and kept the current copy.'}),refresh)));
    }
    if (CB.webflowUI) { const send = CB.webflowUI.fixButton(project, item, refresh); if (send) buttons.appendChild(send); }
    if (CB.wordpressUI) { const wp = CB.wordpressUI.fixButton(project, item, refresh); if (wp) buttons.appendChild(wp); }
    if (item.page_url && (item.after_title || item.after_description || item.technical_check)) {
      extra.push(button('Recheck page', () => formDialog('Recheck page', [
        note('Read the current HTML at this URL and compare it with the saved expectations.'),
        source(item.page_url), details([['Expected title',item.after_title],['Expected description',item.after_description], ['Check',words(item.technical_check)], ['Expected value',item.expected_value]])],
        'Check this page', () => write(project, 'action_recheck', {id:item.id, expected_revision:item.revision}), refresh, {busy:'Checking…'})));
    }
    if (item.status === 'done' && item.page_url && CB.indexNow && !CB.demo) buttons.appendChild(CB.indexNow.tellButton(project, [item.page_url]));
    if (extra.length) buttons.appendChild(moreMenu(extra));
    const status = UI.actionState(item.status);
    const linkedFinding = /^[0-9a-f]{24}$/.test(item.finding_id) || (CB.demo && (item.finding_id || '').startsWith('sample/'));
    const finding = linkedFinding ?
      h('a',{class:'ext',href:recordRoute(project,'evidence',item.finding_id),text:'Open original finding'}) : null;
    const facts = details([['Page',source(item.page_url)], ['Question',item.question], ['What we saw',item.evidence],
      ['Source',source(item.evidence_url)], ['Reason for the edit',item.rationale], ['Recorded outcome',item.outcome], ['Acceptance',item.acceptance_condition],
      ['Current title',item.before_title], ['Proposed title',item.after_title],
      ['Current description',item.before_description], ['Proposed description',item.after_description],
      ['Observed title',checked && checked.observed_title], ['Observed description',checked && checked.observed_description],
      ['Observed value',checked && checked.observed_value], ['Coverage',checked && checked.reason]]);
    const meta = [item.owner ? h('span',{text:'Owner · '+item.owner}) : null, item.due_date ? h('span',{text:'Due '+CB.day(item.due_date)}) : null].filter(Boolean);
    const canPublish = who === 'web' && !item._unsure && (item.after_title || item.after_description) && item.page_url;
    return row(h('div',{class:'c4-fix-head'},
        h('h4',{},h('span',{class:'todo-dot is-' + (item.status || 'open'), title:status, 'aria-hidden':'true'}),String(item.title || '').trim() || 'To-do without a title'),
        h('span',{class:'sr-only',text:'Status: ' + status})),
      meta.length ? h('div',{class:'record-meta'},...meta) : null,
      tags ? actionTagLine(tags, who) : null,
      canPublish ? h('p',{class:'c4-fix-hint',title:'The new wording is ready. Connect WordPress or Webflow and Citebase can publish it after your yes.'},'New wording ready · ',
        h('a',{class:'ext',href:CB.nav.href(project,'connections'),text:'Connect a site'})) : null,
      checked ? h('p',{class:'record-verification',text:'Page check: '+words(checked.status)+' · '+CB.day(checked.checked_at)}) : null,
      tags && tags.evidence || facts || finding ? group('Details',tags && tags.evidence ? h('p',{class:'action-proof'},h('b',{text:'Why: '}),tags.evidence) : null,tags && tags.size ? h('p',{class:'muted',text:tags.size}) : null,facts,finding) : null,
      item.history && item.history.length ? group('Revision history', h('ol',{},item.history.map(v=> h('li',{text:'Revision '+v.revision+' · '+v.title+' · '+words(v.status)})))) : null, buttons);
  }
  // Which sites Citebase can publish to right now. Asked only when a to-do has new page copy; the sample has none.
  function publishTargets(project, list) {
    const ready = list.some(a => CB.actionTags.isOpen(a) && a.page_url && (a.after_title || a.after_description));
    if (CB.demo || !ready) return Promise.resolve({});
    const ask = ui => ui && ui.isConnected ? Promise.resolve().then(() => ui.isConnected(project)).catch(() => null) : Promise.resolve(false);
    return Promise.all([ask(CB.wordpressUI), ask(CB.webflowUI)]).then(([wordpress, webflow]) => ({wordpress, webflow}));
  }
  UI.actions = function (body, d, project) {
    const box = card('To-do'), filter = {value:'all'};
    body.appendChild(box);
    if (CB.googleDocs && !CB.demo) body.appendChild(CB.googleDocs.contentCard(project));
    const search = h('input',{type:'search',placeholder:'Title, owner, or page'});
    const searchRow = h('div',{class:'todo-search',hidden:true},field('Search to-dos',search));
    const searchBtn = h('button',{type:'button',class:'btn small ghost todo-search-btn','aria-label':'Find a to-do','aria-expanded':'false',title:'Find a to-do',
      onclick:() => { const open = searchRow.hidden; searchRow.hidden = !open; searchBtn.setAttribute('aria-expanded',String(open)); if (open) search.focus(); }},CB.icon('search'));
    const progress = h('div',{class:'todo-progress'}), chips = h('div',{class:'todo-chips'});
    const moreFilters = h('details',{class:'todo-more'},h('summary',{text:'More filters'}));
    let items = [], refresh, enter = true, kind = 'all', who = 'all', missing = '';
    const results = h('div', {}), summary = h('div', {}), tally = h('p', {class:'record-count sr-only'}), kinds = h('div', {}), whos = h('div', {class:'c4-who'});
    const PM = CB.pageModels;
    // "Who can do it" tabs, from the rule in page-models.js. Hidden when no open to-do can be sorted.
    function whoTabs() {
      const groups = PM ? PM.whoGroups(items) : [];
      if (!groups.some(g => g.key !== 'unsorted')) {
        if (who !== 'all') who = 'all';
        return groups.length ? [] : [];
      }
      if (who !== 'all' && !groups.some(g => g.key === who)) who = 'all';
      const total = groups.reduce((n, g) => n + g.count, 0);
      const tab = (key, label, count) => h('button',{type:'button',class:'c4-tab','data-who':key,title:key === 'unsorted' ? 'The saved to-do does not say who should do it.' : '','aria-pressed':String(who === key),
        onclick:() => { who = key; draw(); }}, h('span',{text:label}), h('b',{text:String(count)}));
      return [h('p',{class:'sumbar-label',text:'Who can do it'}),
        h('div',{class:'c4-tabs',role:'group','aria-label':'Filter to-dos by who can do them'}, tab('all','All open',total), ...groups.map(g => tab(g.key,g.label,g.count))),
        ].filter(Boolean);
    }
    const stateTone = {open:'brand', in_progress:'spark', approved:'e1', done:'good', skipped:'muted'};
    const kindTone = {on_page:'brand', off_page:'spark', technical:'e1', general:'muted'};
    const rank = item => CB.actionTags.isOpen(item) ? ({high:0, medium:1, low:2}[(item._tags.priority || {}).key] ?? 3) : 4;
    function draw() {
      // One row of status chips with counts, and a thin bar of how much is done.
      const done = items.filter(item => item.status === 'done').length;
      const bar = h('progress',{class:'todo-bar',value:String(done),max:String(Math.max(1,items.length)),'aria-label':done + ' of ' + items.length + ' done'});
      progress.replaceChildren(...(items.length ? [bar] : []));
      const chipSet = [['all','All',items.length,'ink-2'], ...states.map(([key,label]) => [key,label,items.filter(item => item.status === key).length,stateTone[key] || 'muted'])]
        .filter(([key,,n]) => n > 0 || ['all','open','approved','done'].includes(key) || filter.value === key);
      chips.replaceChildren(...(items.length ? [h('div',{class:'sumbar-chips',role:'group','aria-label':'Filter actions by status'},chipSet.map(([key,label,n,tone]) => {
        const dot = h('i',{'aria-hidden':'true'}); dot.style.background = 'var(--' + tone + ')';
        return h('button',{type:'button',class:'sumbar-chip','aria-pressed':String(filter.value === key),onclick:() => { filter.value = key; draw(); }},
          dot,h('span',{text:label}),h('b',{text:String(n)}));
      }))] : []));
      const kindBar = CB.summaryBar(CB.actionTags.KINDS.map(([key,label]) => ({key,label,tone:kindTone[key],
        count:items.filter(item => item._tags.kind === key).length})), kind, key => { kind = key; draw(); }, 'Filter actions by kind of work');
      kinds.replaceChildren(...(kindBar ? [h('p',{class:'sumbar-label',text:'Kind of work'}), kindBar] : []));
      whos.replaceChildren(...whoTabs());
      moreFilters.hidden = !whos.childNodes.length && !kinds.childNodes.length;
      tally.textContent = PM ? PM.todoTally(items).text : '';
      const term = search.value.trim().toLowerCase();
      const filtered = !!term || filter.value !== 'all' || kind !== 'all' || who !== 'all';
      const shown = items.filter(item => (filter.value === 'all' || item.status === filter.value)
        && (kind === 'all' || item._tags.kind === kind)
        && (who === 'all' || (item._who === who && CB.actionTags.isOpen(item)))
        && (!term || [item.title,item.owner,item.page_url,item.question].some(v => String(v || '').toLowerCase().includes(term))));
      // The one solid button of the list sits on the first open to-do shown.
      const picked = !filtered && selectedRecord(project,'todo');
      const lead = shown.find(item => item.id === picked && CB.actionTags.isOpen(item)) || shown.find(item => CB.actionTags.isOpen(item));
      recordList(results,shown,{project,tab:'todo',id:picked,focus:enter,noun:'action',
        empty:filtered ? 'No actions match your search or status.' : 'There are no saved actions yet. Start with a finding or add an action for this project.',
        row:item=>actionRow(project,item,refresh,item === lead)});
      enter = false;
      if (!shown.length && filtered) results.appendChild(button('Clear filters',()=>{search.value='';filter.value='all';kind='all';who='all';draw();if (!searchRow.hidden) search.focus();}));
    }
    // Findings tell each action what kind of work it is and how strong its proof is.
    // The list still loads when findings cannot be read; tags then come from the action alone.
    async function load() {
      // A failed read must not look like an empty list: the card says so and offers "Try again".
      const [list, found] = await Promise.all([get(project,'actions_list').catch(() => { throw new Error('Couldn’t load your to-dos.'); }),
        Promise.resolve().then(() => get(project,'opportunities_list')).catch(() => ({opportunities:[]}))]);
      missing = [list.left_out ? (list.left_out === 1 ? 'One to-do' : list.left_out + ' to-dos') + ' could not be read. Nothing was deleted.' : '',
        list.not_listed ? 'The ' + list.not_listed + ' oldest finished to-dos are not in this list. The project download holds them.' : ''].filter(Boolean).join(' ');
      const byId = new Map((found.opportunities || []).map(o => [o.id, o]));
      const today = CB.days.today();
      const targets = await publishTargets(project, list.actions || []);
      return (list.actions || []).map((item, order) => ({...item, _order:order,
        _tags:CB.actionTags.describe(item, byId.get(item.finding_id), today)}))
        .map(item => ({...item, _unsure:targets.wordpress === null || targets.webflow === null, _who:PM ? PM.whoCanDo(item, item._tags.kind, targets) : 'unsorted'}))
        .sort((a, b) => rank(a) - rank(b) || a._order - b._order);
    }
    box.append(h('div',{class:'record-toolbar todo-toolbar'},searchBtn,
      button('New to-do', () => actionEditor(project, {}, refresh)),sectionLink(project,'evidence','See findings'),
      CB.githubUI ? CB.githubUI.publishButton(project) : null), searchRow);
    search.oninput = draw;
    refresh = reader(box, load, (content,data) => {items = data; moreFilters.append(whos, kinds); content.append(...(missing ? [note(missing)] : []), tally, progress, chips, moreFilters, results); draw();});
    if (CB.seoPlan) CB.seoPlan.render(body, project);
    if ((d.experiments || []).length) body.appendChild(card('Logged changes', h('ol',{class:'timeline'}, d.experiments.slice().reverse().map(v =>
      h('li',{},h('span',{class:'when',text:CB.day(v.date)}),h('b',{text:v.action}),note(v.mechanism || ''))))));
  };

  function timestamp(value, zone) {
    if (!value) return '';
    try { return new Intl.DateTimeFormat(undefined, {dateStyle:'medium', timeStyle:'short', timeZone:zone}).format(new Date(value)); }
    catch (_) { return String(value); }
  }
  const weekdays = ['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];
  const amountLabel = (n, unit) => CB.num(n)+' '+unit+(n === 1 ? '' : 's');
  function calendarRule(plan) {
    if (plan.cadence) return plan.cadence;
    const day = plan.frequency === 'weekly' ? 'Every '+weekdays[plan.weekday || 0] :
      plan.frequency === 'monthly' ? 'Day '+(plan.month_day || 1)+' of every month' : 'Every day';
    return day+' at '+(plan.local_time || '08:00');
  }
  function planFacts(plan, questions) {
    const asksAi = plan.scope === 'site_and_ai', count = plan.checks_per_occurrence;
    const tracked = plan.tracking || {}, terms = tracked.search_terms || [], rivals = tracked.rivals || [];
    const engines = tracked.search_engines || (terms.length ? ['google'] : []);
    const engineNames = engines.map(e => e === 'bing' ? 'Bing' : 'Google').join(' and ');
    const extra = [terms.length ? engineNames+' positions' : null, tracked.linking_sites ? 'backlinks' : null,
      rivals.length ? 'monthly rival snapshot' : null].filter(Boolean);
    const qNames = new Map((questions || []).map(q=>[q.prompt_id, q.question || q.prompt || q.prompt_id]));
    const ids = plan.prompt_ids || [];
    const allowance = plan.monthly_allowance || count;
    const rounds = count > 0 ? Math.floor(allowance / count) : null;
    return h('div',{}, details([
      ['Checks',asksAi ? ['Website and AI questions',...extra].join(' · ') : extra.length ? ['Website',...extra].join(' · ') : 'Website only'],
      ['Starting page',source(plan.site)],
      ['Website coverage','Up to '+plan.max_pages+' '+(plan.max_pages === 1 ? 'page' : 'pages')],
      ['AI coverage',asksAi ? amountLabel(plan.question_count,'question')+' · '+(plan.engines || []).map(CB.engine).join(', ') : null],
      ['Assistant repeats',asksAi ? plan.repeats : null],
      [(engineNames || 'Google')+' positions',terms.length ? terms.join(', ') : null],
      ['Backlinks',tracked.linking_sites ? 'The strongest '+tracked.linking_sites+' linking sites' : null],
      ['Rival snapshot',rivals.length ? rivals.join(', ')+' · traffic and links for you and each rival, plus their top '+
        (tracked.rival_searches || 10)+' searches. Runs with the first check of each month only. A part that fails shows as not measured until the next month.' : null],
      ['Schedule',calendarRule(plan)+' · '+plan.timezone],
      ['Next planned check',plan.planned_next_check && timestamp(plan.planned_next_check,plan.timezone)+' · '+plan.timezone],
      ['Same-day changes','One set of checks per local calendar day. If the schedule already ran today, the new time applies on the next eligible date.'],
      ['Checks per set', count], ['Checks a month',amountLabel(allowance,'check')+' · '+rounds+' full '+(rounds === 1 ? 'set' : 'sets')+' of checks · UTC'],
      ['End date',plan.stop_date ? CB.day(plan.stop_date)+' (inclusive)' : 'Until paused'],
      ['When this month’s checks are used up','Citebase skips checks until the next UTC month.'],
      ['After the last date',plan.stop_policy ? 'Checks stop, and Citebase asks Apify to pause the schedule.' : null]
    ]), asksAi && ids.length ? group('Selected questions',h('ul',{},ids.map(id=>h('li',{text:qNames.get(id) || id})))) : null);
  }
  const addAbout = dialog => dialog.foot.insertBefore(F.aboutLink(), dialog.foot.firstChild);
  // The service takes a monthly limit only for a plan with AI or tracking checks. A limit that goes is said twice.
  const LIMIT_LOST = 'This removes the monthly limit you saved for this schedule.';
  const limitLost = (text = LIMIT_LOST) => h('p',{class:'banner',role:'status',text});
  function confirmSchedule(title, label, plan, submit, done, questions, warning) {
    // Anything beyond the website check needs its own cap and room in the Apify account. Checked quietly, right before the yes is sent.
    const needsCap = plan.scope === 'site_and_ai' || plan.cap_per_occurrence_usd > 0;
    const dialog = formDialog(title, [warning,planFacts(plan,questions)],label,async () => {
      if (needsCap && !CB.demo) await CB.usage.verify(plan.cap_per_occurrence_usd);
      if (!dialog.el.open) throw new Error('Schedule confirmation closed.');
      return submit();
    },done);
    addAbout(dialog);
    return dialog;
  }
  function scheduleSelection(title, defaultLabel, options, initial) {
    const fixed = new Set(initial || []);
    const picked = options.map(([id,label]) => {
      const input = h('input',{type:'checkbox',checked:fixed.has(id),'data-typed':title+'/'+id});
      return {id,input,node:h('label',{class:'check'},input,label)};
    });
    const mode = select([['default',defaultLabel],['custom','Choose '+title.toLowerCase()]],fixed.size ? 'custom' : 'default');
    mode.setAttribute('aria-label',title);
    const list = h('div',{class:'form'},picked.map(item=>item.node));
    const toggle = () => { list.hidden = mode.value !== 'custom'; };
    mode.onchange = toggle; toggle();
    if (!options.length) mode.lastElementChild.disabled = true;
    return {node:h('div',{class:'form'},field(title,mode),list),value() {
      if (mode.value === 'default') return null;
      const ids = picked.filter(item=>item.input.checked).map(item=>item.id);
      if (!ids.length) throw new Error('Select at least one item under '+title+'.');
      return ids;
    }};
  }
  // Comma or line separated, blank entries dropped.
  const termList = value => String(value || '').split(/[\n,]/).map(item => item.trim()).filter(Boolean);
  function trackingForm(initial) {
    // `chosen` is what the person picked by hand; a list that follows the project stays blank, so it goes on following it.
    const was = initial.tracking || {}, picked = initial.chosen || {rival_domains:was.rivals};
    const engines = was.search_engines || ((was.search_terms || []).length ? ['google'] : []);
    // Every tracking part starts off; an existing schedule shows what it already tracks.
    const track = fields([
      ['track_ranks','Track Google positions','checkbox'],
      ['track_bing','Track Bing positions','checkbox'],
      ['rank_terms','Search terms to track (optional, up to 30, comma or one per line)','textarea'],
      ['track_backlinks','Track backlinks','checkbox'],
      ['backlink_rows','Number of linking sites to track (10–100)','number'],
      ['track_rivals','Monthly rival snapshot (up to 3 rivals)','checkbox'],
      ['rival_domains','Rival websites (optional, up to 3, comma or one per line)','textarea'],
      ['rival_rows','Top searches to keep per rival (5–25)','number']
    ], {track_ranks:engines.includes('google'), track_bing:engines.includes('bing'), track_backlinks:!!was.linking_sites,
      rank_terms:(picked.rank_terms || []).join('\n'),
      backlink_rows:was.linking_sites || 25, track_rivals:(was.rivals || []).length > 0,
      rival_domains:(picked.rival_domains || []).join('\n'), rival_rows:was.rival_searches || 10});
    const c = track.controls, savedTerms = c.rank_terms.value;
    c.rank_terms.placeholder = 'Leave blank to use the project’s saved search terms';
    c.rival_domains.placeholder = 'Leave blank to use the project’s saved rivals';
    c.backlink_rows.min = 10; c.backlink_rows.max = 100; c.backlink_rows.step = 1;
    c.rival_rows.min = 5; c.rival_rows.max = 25; c.rival_rows.step = 1;
    const terms = h('div',{class:'form'},track.nodes[2]), rows = h('div',{class:'form'},track.nodes[4]);
    const rivalFields = h('div',{class:'form'},track.nodes[6],track.nodes[7],
      note('Runs on the first check of each month only: estimated search traffic and linking sites for you and each rival, and each rival’s top searches and pages.'));
    const boxes = [c.track_ranks,c.track_bing,c.track_backlinks,c.track_rivals];
    function toggle() {
      terms.hidden = !c.track_ranks.checked && !c.track_bing.checked; rows.hidden = !c.track_backlinks.checked;
      rivalFields.hidden = !c.track_rivals.checked;
    }
    boxes.forEach(box => { box.onchange = toggle; });
    toggle();
    return {controls:c, boxes, on:() => boxes.some(box => box.checked), track:[track.nodes[0],track.nodes[1],terms,track.nodes[3],rows,track.nodes[5],rivalFields], data() {
      // Only send what the user turned on or filled in.
      const out = {};
      if (c.track_ranks.checked) out.track_ranks = true;
      if (c.track_bing.checked) out.track_bing = true;
      if (c.track_ranks.checked || c.track_bing.checked) {
        // Terms nobody touched go back as they were: one of them may hold a comma.
        const list = savedTerms && c.rank_terms.value === savedTerms ? picked.rank_terms : termList(c.rank_terms.value);
        if (list.length > 30) throw new Error('Use up to 30 search terms.');
        if (list.length) out.rank_terms = list;
      }
      if (c.track_backlinks.checked) {
        const count = Number(c.backlink_rows.value || 25);
        if (!Number.isInteger(count) || count < 10 || count > 100) throw new Error('Choose 10 to 100 linking sites.');
        out.track_backlinks = true; out.backlink_rows = count;
      }
      if (c.track_rivals.checked) {
        const sites = termList(c.rival_domains.value), count = Number(c.rival_rows.value || 10);
        if (sites.length > 3) throw new Error('Use up to 3 rival websites.');
        if (!Number.isInteger(count) || count < 5 || count > 25) throw new Error('Keep 5 to 25 top searches per rival.');
        out.track_rivals = true; out.rival_rows = count;
        if (sites.length) out.rival_domains = sites;
      }
      return out;
    }};
  }
  // The time zones a person can pick from. The one already saved is always in the list.
  function zoneList(saved) {
    let zones = [];
    try { zones = Intl.supportedValuesOf('timeZone'); } catch (e) { zones = []; }
    if (!zones.length) zones = ['America/New_York','America/Chicago','America/Denver','America/Los_Angeles','Europe/London','Europe/Paris','Europe/Berlin','Asia/Dubai','Asia/Karachi','Asia/Kolkata','Asia/Singapore','Asia/Tokyo','Australia/Sydney'];
    const all = new Set(['UTC', ...zones]); if (saved) all.add(saved);
    return [...all].map(zone => [zone, zone === 'UTC' ? 'UTC (no daylight saving)' : zone.replace(/_/g,' ')]);
  }
  // Which check "Turn on" was pressed for: the window opens with that check ticked and says what is being turned on.
  const TURN_ON_TITLES = {ai:'Turn on AI check',positions:'Turn on search positions',links:'Turn on backlinks',rivals:'Turn on rival snapshot'};
  function scheduleEditor(project, done, current, questions, targetPage, turnOn) {
    const initial = current || {};
    const form = fields([
      ['frequency','Frequency','select',[['monthly','Monthly'],['weekly','Weekly'],['daily','Daily']]],
      ['weekday','Day of the week','select',weekdays.map((day,i)=>[String(i),day])],
      ['month_day','Day of the month (1–28)','number'], ['local_time','Local start time','time'], ['timezone','Time zone','select',zoneList(initial.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC')],
      ['url','Starting page (defaults to the project website)','url'], ['max_pages','Maximum pages per site check','number'],
      ['include_ai','Ask the AI tools each time','checkbox'],
      ['monthly_allowance','Most checks a month (optional)','number'], ['stop_date','Last date for site and AI checks (optional)','date']
    ], {frequency:'monthly',timezone:Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',month_day:1,local_time:'08:00',
      ...initial,url:targetPage || initial.site || '',weekday:String(initial.weekday || 0),
      max_pages:targetPage ? 1 : initial.max_pages || 15,include_ai:!targetPage && initial.scope === 'site_and_ai',
      // Exactly one set is what a blank box means, so it comes back blank and grows with what is ticked.
      monthly_allowance:initial.monthly_budget_usd != null || initial.monthly_allowance === initial.checks_per_occurrence ? '' : initial.monthly_allowance});
    const controls = form.controls, tracking = trackingForm(initial);
    controls.month_day.min = 1; controls.month_day.max = 28; controls.month_day.required = true;
    controls.local_time.required = true; controls.timezone.required = true;
    controls.max_pages.min = 1; controls.max_pages.max = 30; controls.max_pages.required = true;
    controls.monthly_allowance.min = 1; controls.monthly_allowance.max = 100000;
    controls.monthly_allowance.placeholder = 'One full set of checks per UTC month';
    const engines = scheduleSelection('AI tools','Use project AI tools',CB.ENGINES,initial.engines);
    const qOptions = new Map((questions || []).filter(q=>q.prompt_id).map(q=>[q.prompt_id,q.question || q.prompt || q.prompt_id]));
    const pickedQuestions = (initial.chosen || initial).prompt_ids || [];
    pickedQuestions.forEach(id=>{if (!qOptions.has(id)) qOptions.set(id,id);});
    const prompts = scheduleSelection('Questions','All saved questions',[...qOptions],pickedQuestions);
    const repeat = fields([['repeats','Repeats per assistant question','number']],{repeats:initial.repeats || 1});
    repeat.controls.repeats.min = 1; repeat.controls.repeats.max = 5; repeat.controls.repeats.required = true;
    const aiFields = h('div',{class:'form'},engines.node,prompts.node,...repeat.nodes,
      note('Google AI Overviews and AI Mode check each eligible buying question once.'));
    const dayFields = {weekday:h('div',{class:'form'},form.nodes[1]),month_day:h('div',{class:'form'},form.nodes[2])};
    function toggle() {
      aiFields.hidden = !controls.include_ai.checked;
      for (const [name,freq] of [['weekday','weekly'],['month_day','monthly']]) {
        controls[name].disabled = controls.frequency.value !== freq;
        dayFields[name].hidden = controls[name].disabled;
      }
    }
    controls.frequency.onchange = toggle; controls.include_ai.onchange = toggle;
    // "Turn on" for one check: tick it here so the button keeps its promise. Nothing is saved until the person confirms.
    const tc = tracking.controls, ticks = {ai:controls.include_ai,positions:tc.track_ranks,links:tc.track_backlinks,rivals:tc.track_rivals};
    if (turnOn && ticks[turnOn]) { ticks[turnOn].checked = true; if (ticks[turnOn].onchange) ticks[turnOn].onchange(); }
    toggle();
    // A monthly limit saved before stays as it is. It sets how many checks run, so the number of checks is not asked with it.
    const hadLimit = initial.monthly_budget_usd != null, keepsLimit = () => hadLimit && (controls.include_ai.checked || tracking.on());
    const counts = h('div',{class:'form'},form.nodes[8],
      note('Leave this blank for one full set of checks a month (UTC). A set is one site check plus the AI and tracking checks you ticked.'));
    const kept = note('This schedule keeps the monthly limit you saved before.');
    const lost = limitLost(LIMIT_LOST+' Tick the AI tools or a tracking check to keep it.');
    const showLimit = () => { counts.hidden = keepsLimit(); kept.hidden = !counts.hidden; lost.hidden = !hadLimit || counts.hidden; };
    [controls.include_ai,...tracking.boxes].forEach(box => { box.addEventListener('change',showLimit); }); showLimit();
    const parts = [current && targetPage ? note('This project already has a schedule. Confirming the revision changes its starting page and coverage.') : null,
      heading('When to run'),form.nodes[0],dayFields.weekday,dayFields.month_day,
      h('div',{class:'record-form-pair'},form.nodes[3],form.nodes[4]),heading('What to check'),...form.nodes.slice(5,8),
      aiFields,heading('Track over time'),...tracking.track,
      heading('Limits'),lost,counts,kept,form.nodes[9]];
    const typed = project + '/schedule/' + (turnOn || targetPage || 'plan');
    const editor = formDialog(TURN_ON_TITLES[turnOn] || (current ? 'Revise schedule' : 'Plan a check'), parts, 'Preview schedule', async () => {
      const data = form.data();
      for (const name of ['stop_date','url','monthly_allowance']) if (!controls[name].value.trim()) delete data[name];
      Object.assign(data, tracking.data());
      if (keepsLimit()) { delete data.monthly_allowance; data.monthly_budget_usd = initial.monthly_budget_usd; }
      if (data.frequency === 'weekly') data.weekday = Number(data.weekday); else delete data.weekday;
      if (data.frequency !== 'monthly') delete data.month_day;
      if (data.include_ai) {
        data.repeats = repeat.data().repeats;
        const platforms = engines.value(), ids = prompts.value();
        if (platforms) data.platforms = platforms;
        if (ids) data.prompt_ids = ids;
      }
      const preview = await get(project,'schedule_preview',data);
      const live = await get(project,'schedule_list');
      const bound = (live.schedules || [])[0];
      if ((bound && bound.plan_id) !== (current && current.plan_id) && (bound || current)) {
        throw new Error('This project’s schedule changed while you were editing. Close this form and open the current schedule to review it.');
      }
      return preview;
    }, plan => {
      confirmSchedule('Confirm schedule', current ? 'Apply revised schedule' : 'Enable this schedule', plan,
        () => write(project,'schedule_apply',{plan_id:plan.plan_id,confirmed:true}), () => {if (CB.typed) CB.typed.drop(typed); CB.toast('Schedule saved'); if (done) done();},questions,
        hadLimit && plan.monthly_budget_usd == null ? limitLost() : null);
    },{typed, goesOn:true, busy:'Preparing…', recovery:e => /needs a Restricted project store/i.test(e.message) ? storageRecovery(project) : null});
    addAbout(editor);
  }
  // The same two confirmation windows are used by the schedule details and by Settings › Automatic checks.
  function pauseSchedule(project, entry, refresh, questions) {
    return formDialog('Pause schedule?', [note('Pausing stops future starts. A check already in progress can finish.'),planFacts(entry,questions)], 'Pause schedule', () =>
      write(project,'schedule_pause',{plan_id:entry.plan_id,schedule_id:entry.schedule_id,confirmed:true}), refresh);
  }
  function resumeSchedule(project, entry, refresh, questions) {
    return confirmSchedule('Resume schedule?', 'Resume schedule',entry, () =>
      write(project,'schedule_resume',{plan_id:entry.plan_id,schedule_id:entry.schedule_id,confirmed:true}), refresh,questions);
  }
  function scheduleRow(project, entry, refresh, questions) {
    const label = entry.enabled ? 'Pause' : 'Resume';
    const statuses = {active:'Active',paused:'Paused',ended:'End date reached',allowance_reached:'Used up this month',
      allowance_unverified:'Needs a look'};
    const checkStatus = entry.check_status || (entry.enabled ? 'active' : 'paused');
    const last = entry.last_occurrence;
    const check = entry.planned_next_check || (!entry.check_status ? entry.next_run : null);
    const next = check ? timestamp(check,entry.timezone)+' · '+entry.timezone :
      checkStatus === 'paused' ? 'Paused' : checkStatus === 'ended' ? 'End date reached' :
      checkStatus === 'allowance_unverified' ? 'Citebase could not count this month’s checks' :
      'No eligible check date reported';
    const checks = entry.checks_remaining == null ? null : CB.num(entry.checks_remaining)+' of '+amountLabel(entry.monthly_allowance,'check')+' remaining'+
      (checkStatus === 'allowance_reached' && entry.checks_remaining > 0 ? '. One set needs '+CB.num(entry.checks_per_occurrence) : '');
    const runHistory = h('a',{class:'ext',href:recordRoute(project,'evidence')+'?view=runs',text:'Open project run history'});
    return row(heading(entry.enabled ? 'Scheduled checks' : 'Paused checks'),
      h('div',{class:'record-meta'},h('strong',{class:'record-state',text:statuses[checkStatus] || words(checkStatus)}),
        h('span',{text:calendarRule(entry)+' · '+entry.timezone})), details([
      ['Next eligible check',next], ['Next Apify trigger',entry.enabled && entry.next_run && (entry.next_run !== check || checkStatus !== 'active') ?
        timestamp(entry.next_run,entry.timezone)+' · '+entry.timezone : null],
      ['Coverage',entry.scope === 'site_and_ai' ? 'Website and '+amountLabel(entry.question_count,'AI question')+' on '+(entry.engines || []).map(CB.engine).join(', ') :
        'Website · up to '+amountLabel(entry.max_pages,'page')],
      ['This UTC month',checks], ['Starts again',checkStatus === 'allowance_reached' && entry.allowance_resets_at ?
        timestamp(entry.allowance_resets_at,'UTC')+' UTC' : null],
      ['Last check',last ? timestamp(last.scheduled_at,entry.timezone)+' · '+CB.settingsModels.resultWord(last.status) : CB.settingsModels.resultWord(entry.last_outcome) || 'No recorded check'],
      ['Why',last && CB.plainText(last.reason) || null],
      ['AI answers saved',last && last.snapshot ? (last.expected_answers != null ?
        (last.matched_answers == null ? last.saved_answers : last.matched_answers)+' of '+last.expected_answers+' planned' : last.saved_answers) : null],
      ['AI datasets with matching answers',last && last.expected_datasets != null ? last.saved_datasets+' of '+last.expected_datasets : null]
    ]), entry.needs_manual_pause ? h('div',{role:'alert'},note('Apify still has this trigger enabled. Pause it to stop further starts.'),
      source('https://console.apify.com/schedules/'+encodeURIComponent(entry.schedule_id),'Pause in Apify Console')) : null,
      group('What runs, and how often',planFacts(entry,questions)),actions(runHistory,
        last && last.run_id ? source('https://console.apify.com/view/runs/'+encodeURIComponent(last.run_id),'View last run in Apify') : null),
      CB.demo ? note('This is a sample schedule. Sign in to manage checks for your website.') :
      actions((entry.enabled || checkStatus !== 'ended') ? button(label+' schedule', () =>
      entry.enabled ? pauseSchedule(project,entry,refresh,questions) : resumeSchedule(project,entry,refresh,questions)) : null,
      button('Revise schedule', () => scheduleEditor(project, refresh, entry, questions))));
  }
  function reminder(project) {
    const when = h('input',{type:'date',required:true});
    formDialog('One-time reminder',[field('Review date',when),note('Download a calendar event. Opening the reminder takes you to the project.')],
      'Download reminder',() => {
        if (!when.reportValidity()) throw new Error('Choose a date.');
        const date = when.value.replace(/-/g,'');
        const link = new URL(location.href); link.search=''; link.hash='/p/'+encodeURIComponent(project)+'/overview';
        const stamp = new Date().toISOString().replace(/[-:]/g,'').replace(/\.\d{3}/,'');
        const text = ['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Citebase//Project review//EN','BEGIN:VEVENT',
          'UID:'+crypto.randomUUID()+'@citebase','DTSTAMP:'+stamp,'DTSTART;VALUE=DATE:'+date,
          'SUMMARY:Review '+project+' in Citebase','URL:'+link.href,'END:VEVENT','END:VCALENDAR',''].join('\r\n');
        const objectURL = URL.createObjectURL(new Blob([text],{type:'text/calendar;charset=utf-8'}));
        const anchor = h('a',{href:objectURL,download:project+'-review.ics'});
        document.body.appendChild(anchor);anchor.click();anchor.remove();setTimeout(()=>URL.revokeObjectURL(objectURL),1000);
      },null,{typed:project + '/reminder'});
  }
  function changeAlert(project, alert) {
    if (!alert || !alert.message) return null;
    const proof = h('a',{class:'ext',href:recordRoute(project,'evidence')+'?view=changes',text:'Review changes'});
    return h('aside',{class:'snapshot-alert'},heading('Recommendation change'),h('p',{text:alert.message}),
      alert.compared_questions ? note('Compared '+alert.compared_questions+' buying '+(alert.compared_questions === 1 ? 'question' : 'questions')+
        ' across '+alert.compared_answers_per_round+' saved '+(alert.compared_answers_per_round === 1 ? 'answer' : 'answers')+' per check.') : null,
      (alert.examples || []).length ? h('ul',{},alert.examples.map(example=>h('li',{text:example}))) : null,
      actions(proof,sectionLink(project,'questions','Open saved questions')));
  }
  const severities = {high:['Needs attention','bad',0], medium:['Worth a look','warn',1], good:['Good news','good',2]};
  const severity = alert => severities[alert.severity] || severities.medium;
  function alertLinks(project, alert) {
    if (alert.kind === 'ai_lost') return actions(h('a',{class:'ext',href:recordRoute(project,'evidence')+'?view=changes',text:'Review changes'}));
    if (/^schedule_/.test(alert.kind || '')) return actions(sectionLink(project,'schedules','Open schedule'));
    return null;
  }
  function alertRow(project, alert) {
    const [label, tone] = severity(alert), items = alert.items || [];
    return h('article',{class:'alert-row alert-'+tone,'data-severity':alert.severity || 'medium'},
      h('div',{class:'record-meta'},h('span',{class:'badge-s '+tone,text:label}),
        alert.checked_on ? h('span',{text:'Checked '+CB.day(alert.checked_on)}) : null),
      heading(alert.title || 'Something changed'),
      items.length ? h('ul',{},items.slice(0,5).map(item=>h('li',{text:String(item)}))) : null,
      items.length > 5 ? note('And '+(items.length-5)+' more.') : null,
      alert.detail || alert.next ? h('details',{class:'alert-more'},h('summary',{text:'What to do'}),
        serviceNote(alert.detail),
        CB.plainText(alert.next) ? h('p',{class:'record-next'},h('strong',{text:'Next step. '}),CB.plainText(alert.next)) : null) : null,
      alertLinks(project,alert));
  }
  // Replaces the single AI-loss notice once the full list loads; keeps it if the list cannot load.
  UI.alerts = function (project, fallback) {
    const box = h('section',{class:'project-alerts','aria-label':'Alerts'});
    if (fallback) box.appendChild(fallback);
    const session = CB.sessionId();
    get(project,'alerts_list').then(result => {
      if (session !== CB.sessionId()) return;
      const list = ((result && result.alerts) || []).slice().sort((a,b)=>severity(a)[2]-severity(b)[2]);
      CB.clear(box);
      if (list.length) { list.forEach(alert=>box.appendChild(alertRow(project,alert))); return; }
      const t = (result && result.tracked) || {};
      const tracked = t.ranks_saved_on || t.backlinks_saved_on || t.ai_rounds;
      if (tracked) {
        // Home puts a big fall first on the page: this line must not say the opposite under it.
        const fell = CB.homeUI && CB.homeUI.falls ? CB.homeUI.falls(project) : Promise.resolve([]);
        return fell.catch(() => []).then(falls => {
          if (session === CB.sessionId()) box.appendChild(h('p',{class:'muted alerts-quiet',text:falls.length ? 'No other alerts.' : 'No alerts.'}));
        });
      }
      return scheduledTracking(project).then(row => {
        if (session !== CB.sessionId()) return;
        const link = text => h('a',{class:'ext',href:'#/schedules?project='+encodeURIComponent(project),text});
        if (!row) {
          box.appendChild(h('p',{class:'muted alerts-quiet'},'No alerts yet. Turn on Google position or backlink tracking in a schedule to get them. ',link('Set up tracking')));
          return;
        }
        const when = row.planned_next_check ? ' on '+timestamp(row.planned_next_check,row.timezone) : '';
        box.appendChild(h('p',{class:'muted alerts-quiet'},'Tracking is on. Alerts start after the first scheduled check'+when+'. ',link('See schedule')));
      });
    }, () => {});
    return box;
  };
  // The active schedule that tracks Google positions or backlinks, or null (also when the list cannot be read).
  function scheduledTracking(project) {
    return get(project,'schedule_list').then(result => ((result && result.schedules) || []).find(row => {
      const tr = row.tracking || {};
      return row.check_status === 'active' && ((tr.search_terms || []).length > 0 || tr.linking_sites > 0 || (tr.rivals || []).length > 0);
    }) || null, () => null);
  }
  function schedulesBox(project, questions, done, listLegacy, alert) {
    const box = card('Next check');
    const change = changeAlert(project,alert); if (change) box.appendChild(change);
    reader(box, () => get(project,'schedule_list'), (content,result,refresh) => {
      const rows = result.schedules || [];
      const reloaded = () => { refresh(); if (done) done(); };
      if (rows.length) rows.forEach(entry => content.appendChild(scheduleRow(project,entry,reloaded,questions)));
      else content.appendChild(h('div', {}, note('No shared schedule for this project. Choose a time for site checks, and add your AI questions if you want.'), actions(button('Plan a check', () => scheduleEditor(project,reloaded,null,questions)),button('One-time reminder',()=>reminder(project)))));
      if (listLegacy) {
        const legacy = h('div',{}); content.appendChild(legacy);
        reader(legacy, async () => {
          const schedules = []; let offset = 0;
          while (true) {
            const page = await CB.apify('GET','schedules?limit=100&offset='+offset);
            const batch = page.items || [];
            schedules.push(...batch.filter(s => s.name === 'citebase-'+project && !rows.some(r => r.schedule_id === s.id)));
            offset += batch.length;
            if (!batch.length || (page.total == null ? batch.length < 100 : offset >= page.total)) return schedules;
          }
        }, (el,old) => old.forEach(s => el.appendChild(row(heading('Earlier Apify schedule'),
          note((s.isEnabled ? 'Enabled' : 'Paused') + ' · Managed in Apify Console'), source('https://console.apify.com/schedules/'+encodeURIComponent(s.id),'Manage in Console')))));
      }
    });
    return box;
  }
  // For Settings › Automatic checks: the existing schedule list, editor and confirmation windows. Nothing new is scheduled here.
  UI.scheduleTools = {list: project => get(project,'schedule_list'), digest: project => get(project,'digest_get'),
    editor: scheduleEditor, pause: pauseSchedule, resume: resumeSchedule};
  UI.schedule = function (project, done) {
    const session = CB.sessionId();
    CB.history(project).then(d => {
      if (session !== CB.sessionId()) return;
      F.dialog('Project schedule', schedulesBox(project, d.questions || [], done, true,d.scheduled_alert), [{label:'Close',ghost:true}]);
    }, e => { if (session === CB.sessionId()) CB.toast(e.message,true); });
  };
  UI.schedules = function (main, projects) {
    main.appendChild(h('div',{class:'head'}, h('h1',{text:'Automatic checks'})));
    if (!projects.length) { main.appendChild(note('Add a project to schedule its next check.')); return; }
    const query = new URLSearchParams(location.hash.split('?')[1] || '');
    const offeredProject = query.get('project');
    const selected = projects.find(p => p.project === offeredProject);
    if (query.has('plan')) {
      const proposal = query.get('plan');
      const exact = query.size === 2 && query.getAll('plan').length === 1 && query.getAll('project').length === 1;
      if (!exact || !selected || !/^[0-9a-f]{64}$/.test(proposal) || CB.demo) {
        main.appendChild(note('This schedule proposal is unavailable in this workspace.'));
      } else {
        reader(main, () => Promise.all([get(offeredProject,'schedule_preview',{plan_id:proposal}),CB.history(offeredProject)]),
          (host,[plan,history]) => {
            const label = plan.revises_existing ? 'Apply revised schedule' : 'Enable this schedule';
            host.appendChild(h('section',{class:'card'},heading('Saved schedule proposal'),
              note((selected.brand || offeredProject) + ' · ' + calendarRule(plan) + ' · ' + plan.timezone),
              button('Review saved proposal', () => confirmSchedule('Confirm schedule',label,plan,
                () => write(offeredProject,'schedule_apply',{plan_id:plan.plan_id,confirmed:true}),
                () => { CB.toast('Schedule saved'); location.hash = '#/schedules?project='+encodeURIComponent(offeredProject); },history.questions || []))));
          });
      }
      main.appendChild(h('a',{class:'ext',href:'#/schedules',text:'View all automatic checks'}));
      return;
    }
    const selector = select(projects.map(p=>[p.project,p.label || p.brand || p.project]), selected ? offeredProject : projects[0].project);
    const results = h('div',{});
    main.append(field('Project',selector), results);
    function show() {
      const project = selector.value;
      CB.clear(results);
      reader(results,()=>CB.history(project),(target,d) => target.appendChild(schedulesBox(project,d.questions || [],null,true,d.scheduled_alert)));
    }
    selector.onchange = show; show();
  };
  function projectEvidence(project, url, label) {
    if (!url) return null;
    const prefix = '#/p/'+encodeURIComponent(project)+'/';
    if (url.startsWith(prefix) && /^\w+$/.test(url.slice(prefix.length))) return sectionLink(project,url.slice(prefix.length),label || 'Review evidence');
    return source(url,label);
  }
  // Site checks are saved under the name of the test ("XML sitemap reachable"), which reads like good news
  // beside a problem. These say what is wrong instead. An unknown name is shown as saved.
  const SITE_CHECK_NAMES = [
    [/^robots\.txt reachable/,'Robots file can’t be found'],[/^Search \+ AI crawler access/,'Search or AI robots are blocked'],
    [/^HTTP redirects to HTTPS/,'Site doesn’t force the secure address'],[/^www \/ non-www/,'Both www and non-www addresses open'],
    [/^XML sitemap reachable/,'Sitemap can’t be found'],[/^Soft 404/,'Missing pages don’t say they are missing'],
    [/^Broken internal pages/,'Some of your pages are broken'],[/^Unreachable pages/,'Some pages can’t be reached'],
    [/^Broken outbound links/,'Links to other sites are broken'],[/^Redirect chains/,'Links hop through several redirects'],
    [/^Server response under/,'Pages respond slowly'],[/^HTML under/,'Pages are too heavy'],[/^Images under/,'Images are too heavy'],
    [/^noindex pages/,'Some pages are hidden from search'],[/^Canonical tag present/,'Preferred page address is missing'],
    [/^Canonical points to another URL/,'Page points search engines to another address'],[/^Canonical targets work/,'Preferred page address redirects'],
    [/^Mobile viewport/,'Page isn’t set up for phones'],[/^<html lang>/,'Page language isn’t declared'],
    [/^Title tag present/,'Page title is missing'],[/^Title length/,'Page title is too short or too long'],[/^Unique title tags/,'Pages share the same title'],
    [/^Meta description present/,'Search description is missing'],[/^Meta description \d/,'Search description is too short or too long'],
    [/^Unique meta descriptions/,'Pages share the same search description'],[/^Exactly one H1/,'Page needs one main heading'],
    [/^Near-empty pages/,'Some pages have almost no text'],[/^Image alt text/,'Images have no description'],
    [/^Open Graph/,'No preview when the page is shared'],[/^Click depth/,'Some pages are buried too deep'],
    [/^Pricing or comparison pages/,'No pricing or comparison page found'],[/^Money pages linked/,'Few links point to your buyer pages'],
    [/^Snippets allowed/,'Search previews are blocked'],[/^JSON-LD structured data/,'No machine-readable business details'],
    [/^Valid JSON-LD/,'Machine-readable details have errors'],[/^Entity schema/,'Search engines can’t tell who runs the site'],
    [/^Published \/ updated date/,'Long articles show no date'],[/^Author byline/,'Long articles show no author'],
    [/^About, contact, privacy/,'About, contact, privacy or terms page isn’t linked']];
  const siteCheckName = CB.siteCheckName = title => { const hit = SITE_CHECK_NAMES.find(([test]) => test.test(String(title || ''))); return hit ? hit[1] : title; };
  // The saved detail is what the check saw, sometimes as shorthand ("1 pages", "a -> b (404, 0 urls)").
  function siteCheckDetail(detail) {
    const text = String(detail || '').trim();
    const sitemap = /^https?:\/\/\S+ -> https?:\/\/\S+ \((\d{3}), 0 urls\)$/.exec(text);
    if (sitemap) return 'The sitemap address returned error '+sitemap[1]+', so no pages are listed.';
    const range = /^(\d+) outside range$/.exec(text);
    if (range) return range[1]+(range[1] === '1' ? ' page is' : ' pages are')+' outside the range.';
    const plain = text.replace(/^(\d+) pages?\b/,(all,n) => 'On '+n+(n === '1' ? ' page' : ' pages'));
    return /[.!?]$/.test(plain) ? plain : plain+'.';
  }
  // A saved site finding carries the audit's own run status ("1 page checked · ok"). It is not a verdict on the finding.
  const SITE_COVERAGE = /^(.*\bchecked|Page count unavailable) · [\w ]+$/;
  function opportunityRow(project,o) {
    const channel = {answers:'AI answers',technical:'Site audit',search:'Google search',off_page:'Cited publishers'}[o.channel] || words(o.channel);
    const audit = o.channel === 'technical' ? SITE_COVERAGE.exec(o.coverage || '') : null;
    const title = o.channel === 'technical' ? siteCheckName(o.title) : o.title;
    const signal = audit ? (o.severity === 'fail' ? 'Needs fixing' : 'Worth a look') : o.coverage;
    const next = o.suggested_action ? h('p',{class:'record-next'},h('strong',{text:audit ? 'Found. ' : 'Next step. '}),
      audit ? siteCheckDetail(o.suggested_action) : o.suggested_action) : null;
    // One tight row: the title, then one quiet line (kind, date, what was seen) that opens the rest.
    const more = h('details',{class:'work-details find-more'},
      h('summary',{},h('span',{class:'sr-only',text:'Details: '}),h('span',{class:'record-state',text:channel}),
        o.observed_on ? h('span',{text:CB.day(o.observed_on)}) : null, audit ? h('span',{text:audit[1]}) : null,
        signal ? h('span',{class:'find-signal',text:signal}) : null),
      next, details([['Finding',o.question ? o.title : null],['Check',title !== o.title ? o.title : null],['Page',source(o.page)],
        ['Saved source',o.source],['Manual alternative',o.manual_alternative]]));
    const item = row(heading(o.question || title),
      actions(button('Add to my to-dos', () => actionEditor(project,{title:o.question || title, page_url:o.page || '',
        finding_id:o.id, evidence:[o.title,o.source,o.observed_on,o.coverage].filter(Boolean).join(' · '),
        rationale:o.suggested_action || '', evidence_url:CB.safeUrl(o.evidence_url) || '', question:o.question || ''},
        result => { location.hash=recordRoute(project,'todo',result.action.id); })),
      projectEvidence(project,o.evidence_url,'Source')), more);
    item.classList.add('find-row'); item.dataset.channel = o.channel || '';
    return item;
  }
  function score(sample) {
    if (!sample || !sample.answers) return 'No sample';
    return sample.recommended + ' recommended · ' + sample.cited + ' cited · ' + sample.answers + ' answers';
  }
  function findingsPanel(project) {
    const opportunities = card('Findings');
    const filter = fields([['channel','Channel','select',[['','All channels'],['answers','AI answers'],['technical','Site audit'],['off_page','Cited publishers'],['search','Google search']]],
      ['page','Page'],['question','Question'],['since','Observed since','date']],{});
    let query = {}, enter = true;
    const reset = button('Clear filters',()=>{filterForm.reset();query={};reload();});
    reset.hidden = true;
    const filterForm = h('form',{class:'work-filters'}, filter.nodes);
    // The type chips already pick the kind, so the same choice is not shown twice.
    const kindField = filter.controls.channel.closest('label'); if (kindField) kindField.hidden = true;
    filterForm.onchange = () => filterForm.requestSubmit();
    opportunities.appendChild(h('div',{class:'find-tools'},h('details',{class:'todo-more find-filters'},h('summary',{text:'Filters'}),filterForm),reset));
    // The kind chips count the whole list (all kinds, same other filters), so picking one never hides the others.
    const reload = reader(opportunities,async()=>{
      const result = await get(project,'opportunities_list', query);
      if (!query.channel) return {...result, everyKind: result.opportunities || []};
      const {channel, ...others} = query;
      const all = await get(project,'opportunities_list', others).catch(() => null);
      // Without the whole list the chips would count every other kind as 0, so they are left out.
      return {...result, everyKind: all ? all.opportunities || [] : null};
    },(el,result) => {
      const filtered = Object.keys(query).length > 0;
      reset.hidden = !filtered;
      const found = result.opportunities || [];
      const channels = [['answers','AI answers','brand'],['technical','Site audit','e1'],['off_page','Cited publishers','e2'],['search','Google search','e3']];
      const bar = result.everyKind && CB.summaryBar(channels.map(([key,label,tone]) => ({key,label,tone,count:result.everyKind.filter(o => o.channel === key).length})),
        query.channel || 'all', key => { filter.controls.channel.value = key === 'all' ? '' : key; filterForm.requestSubmit(); }, 'Filter findings by type');
      const list = h('div',{});
      el.append(...(bar ? [bar] : []), list);
      recordList(list,found,{project,tab:'evidence',id:!filtered && selectedRecord(project,'evidence'),focus:enter,noun:'finding',
        empty:filtered ? 'No saved findings match these filters.' : 'No findings yet. A saved site check or AI check can surface the first opportunity.',
        row:o=>opportunityRow(project,o)});
      enter = false;
    });
    filterForm.onsubmit = e => { e.preventDefault(); query = Object.fromEntries(Object.entries(filter.data()).filter(([,v]) => v)); reload(); };
    return opportunities;
  }
  const movements = new Set(['gained','lost','increased','decreased']);
  const comparisonLabels = {gained:'New recommendation',lost:'Recommendation lost',increased:'Recommended more often',
    decreased:'Recommended less often',unchanged:'Same recommendation count',missing_baseline:'No earlier answer',
    missing_current:'No recent answer',unsampled:'No saved answers',changed_coverage:'Different coverage',changed_panel:'Different questions'};
  function questionChange(project,q) {
    const sources = (q.cited_sources || []).map(cite => {
      if (typeof cite === 'string') return h('span',{text:cite});
      return source(cite.url,cite.site || cite.url) || h('span',{text:cite.site});
    });
    return row(h('div',{class:'record-meta'},h('span',{class:'record-state',text:CB.engine(q.engine)}),
      h('span',{text:comparisonLabels[q.status] || words(q.status)})),
      heading(q.question || q.prompt_id),
      details([['Previous',score(q.before)],['Current',score(q.after)],['Destination page',source(q.destination_page)],
        ['Sources cited',sources.length ? h('div',{class:'work-links'},sources) : null]]),
      projectEvidence(project,q.evidence_url,'Open saved evidence'));
  }
  function changesPanel(project) {
    const weekly = card('Changes between saved AI checks');
    const date = h('input',{type:'date'});
    weekly.appendChild(field('Changes since',date));
    const reloadChanges = reader(weekly,()=>get(project,'changes_list',date.value ? {since:date.value} : {}),(el,r) => {
      const c = r.coverage || {};
      const questions = r.questions || [], changed = r.changes || [];
      el.appendChild(h('p',{class:'record-signal',text:r.from_date && r.to_date ?
        'Comparing '+CB.day(r.from_date)+' with '+CB.day(r.to_date)+'.' : r.current_round ?
          'Only one AI check is available for this comparison.' : 'No saved AI check in this period.'}));
      if (c.stale) el.appendChild(note('The latest observation is over two weeks old.'));
      el.appendChild(group('Dates and coverage',details([['Previous check',r.previous_round && CB.roundName({snapshot:r.previous_round})],['Current check',r.current_round && CB.roundName({snapshot:r.current_round})],
        ['Days apart',r.interval_days], ['Question set',words(c.panel)], ['AI tools',(c.engines || []).map(CB.engine).join(', ')],
        ['Missing questions',(c.unobserved_prompt_ids || []).join(', ')],['Coverage note',c.note]])));
      if (changed.length) el.appendChild(group(changed.length+' change'+(changed.length === 1 ? '' : 's')+' in this period',
        changed.map(v=>row(heading(v.title),note(v.detail),details([['Source',v.source],['Observed',v.observed_on]])))));
      if (!questions.length) { if (!changed.length) el.appendChild(note('No comparable change for this period.')); return; }
      const engines = Array.from(new Set(questions.map(q=>q.engine))).sort().map(key=>[key,CB.engine(key)]);
      const engine = select([['','All AI tools'],...engines],'');
      const movement = select([['','All comparisons'],['changed','Recommendation changed'],['unchanged','No change'],['coverage','Coverage to review']],'');
      const results = h('div',{});
      const draw = () => {
        const list = questions.filter(q=>(!engine.value || q.engine === engine.value) &&
          (!movement.value || (movement.value === 'changed' ? movements.has(q.status) :
            movement.value === 'coverage' ? !movements.has(q.status) && q.status !== 'unchanged' : q.status === 'unchanged')));
        recordList(results,list,{noun:'comparison',row:q=>questionChange(project,q),empty:'No question and AI tool pairs match this selection.'});
      };
      engine.onchange = movement.onchange = draw;
      el.append(h('div',{class:'record-toolbar'},field('AI tool',engine),field('What changed',movement)),results);
      draw();
    });
    date.onchange = reloadChanges;
    return weekly;
  }
  function runsPanel(project) {
    const runs = card('Past checks');
    reader(runs,()=>get(project,'runs_list'),(el,data) => {
      recordList(el,data.runs || [],{noun:'run',empty:'No saved run attributed to this project.',
        row:v=>row(heading(v.snapshot ? CB.roundName(v) : v.id),details([['Status',words(v.status)], ['Date',v.observed_on],
          ['Run ID',v.id],['Evidence',projectEvidence(project,v.evidence_url,'See the source')]]))});
    });
    return runs;
  }
  UI.evidence = function (body,d,project) {
    const views = [['findings','Findings',findingsPanel],['changes','Changes',changesPanel],['runs','Check history',runsPanel]];
    const options = new URLSearchParams(location.hash.split('?')[1] || '');
    const active = !options.has('record') && views.some(([key])=>key === options.get('view')) ? options.get('view') : 'findings';
    const controls = h('div',{class:'record-switch',role:'group','aria-label':'Findings view'});
    const panels = new Map();
    body.appendChild(controls);
    function show(key) {
      for (const [view,,render] of views) {
        const selected = view === key;
        const btn = controls.querySelector('[data-view="'+view+'"]');
        btn.setAttribute('aria-pressed',String(selected));
        if (selected && !panels.has(view)) { const panel = render(project); panels.set(view,panel); body.appendChild(panel); }
        if (panels.has(view)) panels.get(view).hidden = !selected;
      }
    }
    views.forEach(([key,label]) => {
      controls.appendChild(h('button',{type:'button','data-view':key,text:label,onclick:()=>{
        if (controls.querySelector('[data-view="'+key+'"]').getAttribute('aria-pressed') === 'true') return;
        // Keep the subview on reload. A change of evidence view leaves any record selection.
        history.replaceState(history.state,'',recordRoute(project,'evidence')+(key === 'findings' ? '' : '?view='+key));
        if (panels.has('findings') && panels.get('findings').querySelector('[data-selected-record],.record-notice')) {
          panels.get('findings').remove();panels.delete('findings');
        }
        show(key);
      }}));
    });
    show(active);
  };

  // Plain words for the saved values, so nobody reads "hard_bounce" or "opted out".
  const OUTCOME_LABELS = {new:'Not contacted yet',contacted:'Email sent',sent:'Email sent',replied:'Replied',declined:'Said no',
    opted_out:'Asked us to stop',hard_bounce:'Email bounced',complaint:'Marked as spam',placement_verified:'Link is live',paid_offer:'Asked for payment'};
  const TYPE_LABELS = {customer:'Customer',editor:'Editor or writer',partner:'Partner',creator:'Creator',directory:'Directory or listing site'};
  const sentence = value => { const t = words(value); return t.charAt(0).toUpperCase() + t.slice(1); };
  const outcomeLabel = value => OUTCOME_LABELS[value] || sentence(value);
  const typeLabel = value => TYPE_LABELS[value] || sentence(value);
  function prospectEditor(project,p,options,refresh) {
    const isNew = !p.id;
    const form = fields([
      ['recipientType','Who is the recipient?','select',(options.recipientTypes || []).map(v=>[v,typeLabel(v)])],
      ['email','Recipient email','email'],['sourceUrl','Specific source page','url'],['readerFit','Why this fits their readers','textarea'],
      ['asset','What you can offer','textarea'],['contactProvenance','Where you found the contact'],
      ['lastContact','Last contact','date'],['outcome','What happened','select',(options.outcomes || []).map(v=>[v,outcomeLabel(v)])],
      ['proofUrl',isNew ? 'Link to the page that mentions you (once it is live)' : 'Published URL you have verified','url']
    ],p);
    if (isNew) for (const name of ['email','sourceUrl','readerFit']) form.controls[name].required = true;
    form.controls.email.readOnly = !!p.id;
    const guidance = note('');
    const update = () => {guidance.textContent = (options.guidance || {})[form.controls.recipientType.value] || ''; guidance.hidden = !guidance.textContent;};
    form.controls.recipientType.onchange = update; update();
    // A new site needs three things: the contact, the page, and why it fits. The rest can wait.
    const parts = isNew ? [form.nodes[1],form.nodes[2],form.nodes[3],group('More details',form.nodes[0],guidance,form.nodes[4],form.nodes[5],form.nodes[6],form.nodes[7],form.nodes[8])]
      : [form.nodes[0],guidance,...form.nodes.slice(1)];
    formDialog(p.id ? 'Update site to contact' : 'Add a site to contact', parts,
      'Save site',{forms:[form], base:p, name:'prospect', many:true, ignore:['lastContact'], already:'This site is already on your list.',
        tidy:values => ({...values, email:values.email.toLowerCase()}),
        find:async values => (await get(project,'prospects_list')).prospects.find(one => p.id ? one.id === p.id : one.email === values.email) || null,
        send:(values,over) => write(project,'prospect_save',{...values,id:over.id || undefined,expected_revision:over.revision || 0})},
      refresh,{typed:project + '/contact/' + (p.id || 'new/' + (p.sourceUrl || ''))});
  }
  function draftEditor(project,p,refresh) {
    const f = fields([['subject','Subject'],['body','Exact message','textarea']],p.draft || {});
    formDialog('Edit outreach draft',[details([['Recipient',p.email]]),...f.nodes],
      'Save draft',{forms:[f], base:p.draft || {}, name:'draft', redraw:refresh,
        find:async () => ((await get(project,'prospects_list')).prospects.find(one => one.id === p.id) || {}).draft || null,
        send:(values,over) => write(project,'draft_save',{prospectId:p.id,expected_revision:over.revision || 0,...values})},
      refresh,{typed:project + '/outreach-draft/' + p.id});
  }
  // Records the person's yes for this exact draft version. Sending stays a separate step.
  const approveDraft = (project,p) => write(project,'draft_approve',{prospectId:p.id,version:p.draft.version,expected_revision:p.draft.revision});
  const shortText = (text, size) => { const t = String(text || '').replace(/\s+/g,' ').trim(); return t.length > size ? t.slice(0,size-1)+'…' : t; };
  function clientPreview(v) {
    return details([['What changed',v.whatChanged], ['Needs a decision',v.needsDecision], ['Next check',v.nextCheck]]);
  }
  function issueRow(project, issue, result) {
    const v = issue.preview || {};
    const recipients = result.recipients || [];
    const prepare = () => formDialog('Review email copies', [
      clientPreview(v),details([['Recipients',recipients.join(', ')]])
    ], 'Prepare copies', () => write(project,'digest_handoff',{
      week:issue.week,version:issue.version,recipients,confirmed:true
    }), handoff => {
      F.dialog('Prepared email copies', h('div',{},note('Copy each message to your own email account for delivery.'),
        handoff.messages.map(m=>row(heading(m.to), note(m.subject), h('p',{class:'work-preview',text:m.body}),
          button('Copy message',e=>F.copy(m.subject+'\n\n'+m.body,e.currentTarget))))), [{label:'Close',ghost:true}],{wide:true});
    }, {busy:'Preparing…'});
    return group(issue.periodStart+' – '+issue.periodEnd, clientPreview(v),
      issue.status === 'muted' ? note('Muted this week.') : (result.enabled && recipients.length && issue.version ? button('Prepare email copies',prepare) : null));
  }
  function digestBox(project) {
    const box = card('Weekly client summary');
    reader(box,()=>get(project,'digest_get'),(el,result,refresh) => {
      const v = result.preview || {};
      el.appendChild(h('div',{},note(result.enabled ? 'Enabled. Your first visit each week adds the previous week’s summary to the archive.' : 'Optional · currently off.'),
        heading('Current preview'),clientPreview(v),
        result.currentIssue && result.currentIssue.status === 'muted' ? note('The week ending '+result.currentIssue.periodEnd+' was muted because it had no changes.') : null,
        actions(button('Summary settings',()=>{
          const form = fields([['enabled','Enable the weekly summary','checkbox'],['recipients','Recipient emails, one per line','lines'],
            ['muteUnchanged','Mute unchanged weeks','checkbox']],result);
          formDialog('Summary settings',[...form.nodes,note(result.handoff)],'Save settings',{forms:[form], base:result, redraw:refresh, find:() => get(project,'digest_get'),
              tidy:values => ({...values, recipients:values.recipients.map(one => one.toLowerCase())}),
              send:(values,over) => write(project,'digest_save',{...values,expected_revision:over.revision || 0})},refresh,{typed:project + '/digest'});
        }),button('Copy client preview', e=>F.copy([v.whatChanged,v.needsDecision,v.nextCheck].filter(Boolean).join('\n'),e.currentTarget)),
        sectionLink(project,'evidence','Review the signed-in evidence')),
        (result.archive || []).length ? h('div',{},heading('Weekly archive'),result.archive.map(issue=>issueRow(project,issue,result))) : null));
    });
    return box;
  }
  const assistants = [['claude','Claude'],['claude_code','Claude Code'],['chatgpt','ChatGPT'],['cursor','Cursor'],['codex','Codex']];
  UI.weeklyTask = function (project) {
    const box = card('Weekly task for your assistant');
    const who = select(assistants,'claude'), day = select(weekdays.map((name,i)=>[String(i),name]),'0');
    const time = h('input',{type:'time','aria-label':'Time'}); time.value = '09:00';
    who.setAttribute('aria-label','Assistant'); day.setAttribute('aria-label','Day');
    box.append(note('Your assistant can do the outreach for this project once a week: log replies, send approved emails and tell you about alerts. It sends every approved email from your own mail without asking again, so approve only what you want sent. If you turned on autopilot, it can also approve emails itself, inside your daily limit.'),
      h('div',{class:'record-toolbar'},field('Assistant',who),field('Day',day),field('Time',time)));
    const refresh = reader(box,() => {
      if (!/^\d{2}:\d{2}$/.test(time.value)) throw new Error('Choose a time, such as 09:00.');
      return get(project,'assistant_tasks',{assistant:who.value,weekday:Number(day.value),time:time.value});
    },(el,result) => {
      const list = result.assistants || [], chosen = list.find(a=>a.id === who.value) || list[0];
      const task = result.task || '';
      const text = h('textarea',{class:'task-text',rows:12,readonly:true,'aria-label':'Weekly task text'}); text.value = task;
      el.appendChild(h('div',{},chosen ? heading('Set it up in '+chosen.name) : null, chosen ? h('p',{text:chosen.how}) : null,
        chosen && chosen.mail_app ? note(chosen.mail_app) : null,
        actions(button('Copy task',e=>F.copy(task,e.currentTarget),true)),
        group('Show task',heading('Task to paste'), text)));
    });
    who.onchange = refresh; day.onchange = refresh; time.onchange = refresh;
    return box;
  };
  // Shared with outreach-page.js, which draws the Outreach page (UI.outreach) from these same forms and saved operations.
  share({group, source, words, shortText, outcomeLabel, typeLabel, prospectEditor, draftEditor, approveDraft, digestBox});
  UI.overview = function (body,project,questions,done) {
    const projectChecks = schedulesBox(project,questions,done,false);
    const next = card('Suggested follow-on');
    body.appendChild(projectChecks); body.appendChild(next);
    reader(next,()=>get(project,'offers_list'),(el,data,refresh)=>{
      const offer = data.offer;
      if (!offer) { next.hidden = true; return; }
      next.hidden = false;
      el.appendChild(h('div',{},heading(offer.title),serviceNote(offer.detail),serviceNote(offer.manual_alternative),
        actions(button('Preview page recheck',async e=>{
          const b = e.currentTarget, session = CB.sessionId();
          b.disabled = true;
          try {
            const result = await get(project,'schedule_list');
            if (session === CB.sessionId()) scheduleEditor(project,refresh,(result.schedules || [])[0],questions,offer.page);
          } catch (err) { if (session === CB.sessionId()) CB.toast(err.message,true); }
          finally { b.disabled = false; }
        }),sectionLink(project,'todo','Review saved action'),
          button('Dismiss suggestion', async e=>{
            const b = e.currentTarget; b.disabled = true;
            try { await write(project,'offer_dismiss',{id:offer.id}); refresh(); }
            catch(err) { b.disabled=false; CB.toast(err.message,true); }
          }))));
    });
  };

})();
