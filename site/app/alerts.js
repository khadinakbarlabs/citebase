/* The alerts of a project, on its Home. Apart from work.js, because Home is the first page and work.js comes later. */
(function () {
  'use strict';
  const CB = window.CB, h = CB.h;
  const note = message => h('p',{class:'p-text',text:message});
  const serviceNote = message => CB.plainText(message) ? note(CB.days.spoken(CB.plainText(message))) : null;
  const get = (project, operation) => CB.work(project,operation,{});
  function timestamp(value, zone) {
    try { return new Intl.DateTimeFormat(undefined, {dateStyle:'medium', timeStyle:'short', timeZone:zone}).format(new Date(value)); }
    catch (_) { return String(value); }
  }
  const severities = {high:['Needs attention','bad',0], medium:['Worth a look','warn',1], good:['Good news','good',2]};
  const severity = alert => severities[alert.severity] || severities.medium;
  function alertLink(project, alert) {
    const P = CB.parts;
    if (alert.kind === 'ai_lost') return P.button('Review changes', CB.nav.href(project,'evidence','view=changes'), {look:'text'});
    if (/^schedule_/.test(alert.kind || '')) return P.button('Open schedule', CB.nav.href(project,'schedules'), {look:'text'});
    return null;
  }
  function alertRow(project, alert) {
    const P = CB.parts, [label, tone] = severity(alert), items = alert.items || [], next = CB.plainText(alert.next);
    return h('article',{class:'alert-row','data-severity':alert.severity || 'medium'},
      h('p',{class:'p-note'},P.tag(label,tone),alert.checked_on ? ' Checked '+CB.day(alert.checked_on) : null),
      h('h3',{class:'p-row-title',text:CB.days.spoken(alert.title) || 'Something changed'}),
      items.length ? h('ul',{},items.slice(0,5).map(item=>h('li',{class:'p-text',text:CB.days.spoken(item)}))) : null,
      items.length > 5 ? note('And '+(items.length-5)+' more.') : null,
      alert.detail || alert.next ? P.fold('What to do', serviceNote(alert.detail), next ? h('p',{class:'p-text',text:next}) : null) : null,
      alertLink(project,alert));
  }
  // Replaces the single AI-loss notice once the full list loads; keeps it if the list cannot load.
  CB.projectAlerts = function (project, fallback) {
    const box = h('section',{class:'project-alerts','aria-label':'Alerts'});
    if (fallback) box.appendChild(fallback);
    const session = CB.sessionId();
    // Home says above that the alerts could not be read. Here they come in by themselves once they can be.
    const read = () => get(project,'alerts_list').then(result => {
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
          if (session === CB.sessionId()) box.appendChild(h('p',{class:'p-text',text:falls.length ? 'No other alerts.' : 'No alerts.'}));
        });
      }
      return scheduledTracking(project).then(row => {
        if (session !== CB.sessionId()) return;
        const link = text => h('a',{href:'#/schedules?project='+encodeURIComponent(project),text});
        if (!row) {
          box.appendChild(h('p',{class:'p-text'},'No alerts yet. Turn on Google position or backlink tracking in a schedule to get them. ',link('Set up tracking')));
          return;
        }
        const when = row.planned_next_check ? ' on '+timestamp(row.planned_next_check,row.timezone) : '';
        box.appendChild(h('p',{class:'p-text'},'Tracking is on. Alerts start after the first scheduled check'+when+'. ',link('See schedule')));
      });
    }, () => { CB.retry.watch(box, read); });
    read();
    return box;
  };
  // The active schedule that tracks Google positions or backlinks, or null (also when the list cannot be read).
  function scheduledTracking(project) {
    return get(project,'schedule_list').then(result => ((result && result.schedules) || []).find(row => {
      const tr = row.tracking || {};
      return row.check_status === 'active' && ((tr.search_terms || []).length > 0 || tr.linking_sites > 0 || (tr.rivals || []).length > 0);
    }) || null, () => null);
  }
})();
