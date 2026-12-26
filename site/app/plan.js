/* The project's SEO plan: on-page, off-page and technical work, each with evidence, steps and guidelines. */
(function () {
  'use strict';
  const CB = window.CB, h = CB.h;
  const PRIORITY = {high:'High priority', medium:'Worth doing', low:'Minor'};
  const FIRST_ITEMS = 5, MORE_ITEMS = 10, MIN_GROUP = 3, ANSWER = /^Answer: /;
  // Site checks are saved under the name of the test; show what is wrong instead.
  const plainTitle = title => CB.siteCheckName ? CB.siteCheckName(title) : title;

  // A site problem has one to-do, whichever page of the dashboard it was added on and whatever it was called then.
  const tracked = (item, saved) => saved.some(a => a.finding_id === item.id) || (!!item.check && !!CB.siteFindings.todoFor(item.check, saved));

  function itemCard(slug, area, item, saved, shortTitle) {
    const title = plainTitle(item.title);
    const card = h('article', {class:'plan-item plan-' + item.priority},
      h('span', {class:'plan-priority', text:PRIORITY[item.priority] || item.priority}),
      h('h4', {text:shortTitle || title}),
      h('details', {class:'plan-more'}, h('summary', {text:'Details'}),
        h('p', {class:'plan-why', text:item.why}),
        h('p', {class:'plan-how'}, h('b', {text:'How: '}), item.how),
        h('small', {class:'plan-source', text:item.source + (item.observed_on ? ' · ' + item.observed_on : '')}),
        item.pages && item.pages.length ? h('small', {class:'plan-pages', text:'Pages: ' + item.pages.join(', ')}) : null));
    const actions = h('div', {class:'plan-actions'});
    const link = item.evidence_url && (item.evidence_url.startsWith('#/') ? item.evidence_url : CB.safeUrl(item.evidence_url));
    if (link) actions.append(h('a', {class:'ext', href:link, target:link.startsWith('#/') ? null : '_blank',
      rel:'noopener noreferrer', text:'View evidence'}));
    if (CB.demo) {
      actions.append(h('small', {text:'Sign in to save', title:'Sign in to track this as a to-do.'}));
    } else if (item.next_step === 'citation_contact' && CB.citationOutreach && link && !link.startsWith('#/')) {
      actions.append(h('button', {type:'button', class:'btn small', text:'Find the author and draft a pitch',
        onclick:() => CB.citationOutreach.open(slug, {url:link, term:title})}));
    } else if (!saved) {
      // The saved to-dos could not be read, so this card cannot say whether the item is tracked already.
    } else if (tracked(item, saved)) {
      actions.append(h('span', {class:'plan-tracked', text:'✓ Tracked in To-do'}));
    } else {
      const track = h('button', {type:'button', class:'btn small', text:'Track as a to-do', onclick:async () => {
        track.disabled = true;
        try {
          const payload = {title:title.slice(0, 200), finding_id:item.id, evidence:item.why, rationale:item.how};
          if (link && !link.startsWith('#/')) payload.evidence_url = link;
          if (area !== 'off_page' && item.pages && item.pages[0]) payload.page_url = item.pages[0];
          await CB.work(slug, 'action_save', payload);
          saved.push({title, finding_id:item.id, status:'open'});
          track.replaceWith(h('span', {class:'plan-tracked', text:'✓ Tracked in To-do'}));
        } catch (e) { track.disabled = false; track.textContent = e.message || 'Could not save. Try again.'; }
      }});
      actions.append(track);
    }
    card.append(actions);
    return card;
  }

  // Which page Google shows for each search, pages that compete, and buyer searches with no page yet.
  function keywordMap(map) {
    if (!map || (!map.rows.length && !map.to_build.length)) return '';
    const rows = map.rows.slice(0, 15).map(r => h('tr', {},
      h('td', {text:r.term}), h('td', {text:r.page}), h('td', {text:r.position == null ? '–' : String(r.position)}),
      h('td', {text:String(r.impressions)}),
      h('td', {text:r.competing_pages.length ? 'Competes with ' + r.competing_pages.join(', ') : ''})));
    return h('details', {class:'plan-guidelines keyword-map'},
      h('summary', {text:'Search-to-page map (' + map.total + ' searches' + (map.competing ? ', ' + map.competing + ' competing' : '') + ')'}),
      ...map.notes.map(n => h('p', {class:'small-note', text:n})),
      rows.length ? h('table', {class:'plan-table'}, h('thead', {}, h('tr', {}, ...['Search', 'Main page', 'Position', 'Seen', ''].map(t => h('th', {text:t})))),
        h('tbody', {}, ...rows)) : '',
      map.to_build.length ? h('ul', {}, map.to_build.map(r => h('li', {text:'No page yet: ' + r.term}))) : '');
  }

  // Pages that lost clicks (refresh with real changes) and pages Google will not index (improve, merge or remove).
  function contentQueue(queue) {
    if (!queue || (!queue.refresh.length && !queue.prune.length)) return '';
    const refresh = queue.refresh.slice(0, 15).map(p => h('li', {text:p.page + ' · ' + p.clicks_before + ' → ' +
      (p.left_report ? 'not in report' : p.clicks_now) + ' clicks'}));
    const prune = queue.prune.slice(0, 15).map(r => h('li', {text:r.url + ' · ' + r.reason}));
    return h('details', {class:'plan-guidelines content-queue'},
      h('summary', {text:'Pages to refresh (' + queue.refresh.length + ') and to improve, merge or remove (' + queue.prune.length + ')'}),
      refresh.length ? h('div', {}, h('h4', {text:'Refresh: lost 30% or more of their clicks'}), h('ul', {}, refresh)) : '',
      prune.length ? h('div', {}, h('h4', {text:'Google will not index these'}), h('ul', {}, prune)) : '');
  }

  function render(container, slug) {
    const box = h('section', {class:'card seo-plan', 'aria-label':'Your plan'},
      h('h3', {text:'Your plan'}), h('p', {class:'loading', text:'Building your plan from saved results…'}));
    container.append(box);
    // A failed to-do read is not an empty list: the plan still shows, with a line that says so and a retry.
    Promise.all([CB.work(slug, 'seo_plan'), CB.demo ? Promise.resolve({actions:[]}) : CB.work(slug, 'actions_list').catch(() => null)])
      .then(([plan, read]) => {
        const saved = read ? [...(read.actions || [])] : null;
        const unread = saved ? '' : h('div', {class:'plan-unread read-failed', role:'alert'}, h('p', {class:'small-note', text:'Couldn’t load your saved to-dos.'}),
          h('button', {type:'button', class:'btn small ghost', text:'Try again', onclick:() => { box.replaceWith(render(container, slug)); }}));
        const tabs = h('div', {class:'plan-tabs', role:'tablist', 'aria-label':'Plan area'});
        const panel = h('div', {class:'plan-panel', role:'tabpanel'});
        function show(section) {
          for (const tab of tabs.children) tab.setAttribute('aria-selected', String(tab.dataset.area === section.area));
          // Many "Answer: <question>" items are one job repeated, so they fold into a single card that lists the questions.
          const asked = section.items.filter(item => ANSWER.test(item.title));
          const grouped = asked.length >= MIN_GROUP;
          const cards = section.items.filter(item => !grouped || !ANSWER.test(item.title)).map(item => itemCard(slug, section.area, item, saved));
          if (grouped) {
            const first = section.items.findIndex(item => ANSWER.test(item.title));
            const before = section.items.slice(0, first).filter(item => !ANSWER.test(item.title)).length;
            cards.splice(before, 0, h('article', {class:'plan-item plan-medium plan-group'},
              h('span', {class:'plan-priority', text:PRIORITY.medium}),
              h('h4', {text:asked.length + ' buyer questions where AI never recommends you'}),
              h('details', {class:'plan-more'}, h('summary', {text:'See the questions'}),
                asked.map(item => itemCard(slug, section.area, item, saved, item.title.replace(ANSWER, ''))))));
          }
          const list = cards.length ? cards :
            [h('p', {class:'plan-empty', text:section.missing_evidence || 'Nothing to fix here in the saved results.'})];
          // A long plan opens on its first few items; the rest wait behind one button.
          const capped = section.total > section.items.length ?
            h('p', {class:'small-note', text:'Showing ' + section.items.length + ' of ' + section.total + '.'}) : '';
          // One item past the limit is shown too: a "Show 1 more" button would take the same room.
          let shown = list.length <= FIRST_ITEMS + 1 ? list.length : FIRST_ITEMS;
          list.forEach((card, i) => { card.hidden = i >= shown; });
          if (capped) capped.hidden = shown < list.length;
          const more = h('button', {type:'button', class:'btn ghost small plan-show-more', hidden:shown >= list.length});
          const label = () => { more.textContent = 'Show ' + Math.min(MORE_ITEMS, list.length - shown) + ' more'; };
          more.onclick = () => {
            const first = list[shown];
            shown = Math.min(list.length, shown + MORE_ITEMS);
            list.forEach((card, i) => { card.hidden = i >= shown; });
            more.hidden = shown >= list.length;
            if (capped) capped.hidden = !more.hidden;
            label();
            const target = first.querySelector('summary, a, button');
            if (target) target.focus();
          };
          label();
          panel.replaceChildren(...list, more, capped,
            h('details', {class:'plan-guidelines'}, h('summary', {text:section.label + ' guidelines'}),
              h('ul', {}, section.guidelines.map(line => h('li', {text:line})))));
        }
        plan.sections.forEach((section, i) => {
          tabs.append(h('button', {type:'button', role:'tab', class:'plan-tab', 'data-area':section.area,
            'aria-selected':String(i === 0), onclick:() => show(section)},
            section.label, h('span', {class:'plan-count', text:String(section.total)})));
        });
        box.replaceChildren(h('h3', {text:'Your plan'}), h('details', {class:'plan-guidelines'}, h('summary', {text:'About this plan'}), h('p', {class:'small-note', text:plan.note})), unread, tabs, panel,
          keywordMap(plan.keyword_map), contentQueue(plan.content_queue));
        show(plan.sections[0]);
      })
      .catch(e => { box.replaceChildren(h('h3', {text:'Your plan'}), h('p', {text:e.message || 'Could not build the plan.'})); });
    return box;
  }

  const guidelines = {
    on_page:['Put the main search words at the start of the title, the address, the H1 and the first sentence.',
      'Write a short description for the home page and the pages that sell; other pages do not need one.',
      'Answer each tracked buyer question on a real page, with prices, limits and named sources an assistant can quote.',
      'Add a visible author and updated date to long pages, and valid structured data that matches the page.'],
    off_page:['Start with the sites AI answers already cite for your competitors.',
      'Read the actual article first and pitch only where your product genuinely fits its readers.',
      'Offer something useful: corrected facts, original data, a quote or a product to test. Never pay for links.'],
    technical:['Let search engines and AI crawlers read your pages: check robots.txt, noindex tags and server errors first.',
      'Serve the main content in the HTML, not only after JavaScript runs.',
      'Use one canonical address per page, with HTTPS and no redirect chains.']};

  // Sample projects build the same plan from their fictional saved results.
  function demo(d) {
    const audit = (d.audits || []).slice(-1)[0] || {}, round = (d.snapshots || []).slice(-1)[0] || {};
    const site = '#/p/' + encodeURIComponent(d.project) + '/';
    const item = (area, title, why, how, priority, extra) => ({id:'sample/plan/' + area + '/' + title, title, why, how, priority,
      source:extra.source, observed_on:extra.on, pages:[], evidence_url:extra.url, next_step:extra.next});
    const onPage = (d.questions || []).filter(q => CB.compare.judgedAnswers(q) && !q.recommended).map(q =>
      item('on_page', 'Answer: ' + q.question, 'No assistant recommended you in ' + q.answers + ' sample answers.',
        'Point one page at this question with prices, limits and sources an assistant can cite.', 'medium',
        {source:'Sample AI answers', on:round.saved_on, url:site + 'questions', next:'action_save'}));
    const offPage = ((d.citation_gap || {}).sites || []).map(s =>
      item('off_page', 'Get included on ' + s.site, 'AI answers cited this site ' + s.answers_for_rivals_without_you + ' times for competitors but not for you.',
        'Open the cited article, confirm it fits, find the editor, then review a short pitch.', s.answers_for_rivals_without_you >= 3 ? 'high' : 'medium',
        {source:'Sample cited domains', on:round.saved_on, url:site + 'answers', next:'citation_contact'}));
    const problems = CB.siteFindings.list(d.latest_audit).map(f => ({...item('technical', f.title, f.where ? 'Found on: ' + f.where.toLowerCase() + '.' : 'The latest sample site audit lists this.',
      f.fix, f.first ? 'high' : 'medium', {source:'Sample site audit', on:audit.date, url:site + 'site', next:'action_save'}), id:CB.siteFindings.todoId(f.check), check:f.check, area:f.area}));
    const technical = problems.filter(p => p.area === 'technical');
    onPage.unshift(...problems.filter(p => p.area !== 'technical'));
    const section = (area, label, items) => ({area, label, items, total:items.length, guidelines:guidelines[area], missing_evidence:''});
    return {note:'Fictional sample plan. Signed in, it is built from your own saved results.',
      sections:[section('on_page', 'On your pages', onPage), section('off_page', 'On other sites', offPage), section('technical', 'Technical fixes', technical)],
      keyword_map:{total:3, competing:1, notes:['1 search shows two of your pages. Pick one page for it; merge the other into it.',
        '1 tracked buyer search has no page in Google yet.'],
        rows:[{term:'payroll software for small business', page:'/payroll', position:6.2, impressions:840, competing_pages:['/blog/payroll-guide']},
          {term:'payroll app pricing', page:'/pricing', position:3.1, impressions:310, competing_pages:[]},
          {term:'run payroll online', page:'/payroll', position:11.4, impressions:190, competing_pages:[]}],
        to_build:[{term:'payroll for restaurants', why:'No page of yours shows in Google for this buyer search yet.'}]}};
  }

  CB.seoPlan = {render, demo, guidelines};
})();
