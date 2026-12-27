/* Site tab: page-speed results from the owner's PageSpeed Actor. Traffic tab: why search traffic dropped. */
(function () {
  'use strict';
  const CB = window.CB, h = (...args) => CB.h(...args);
  const VERDICT = {PASSED:['Passed', 'good'], FAILED:['Failed', 'bad'], NO_DATA:['Not enough visits', 'muted']};

  const ms = v => Number.isFinite(v) ? (v >= 1000 ? (v / 1000).toFixed(1) + ' s' : Math.round(v) + ' ms') : '–';
  const score = v => Number.isFinite(v) ? h('b', {class:'speed-score ' + (v >= 90 ? 'good' : v >= 50 ? 'warn' : 'bad'), text:String(v)}) : '–';
  const path = url => { try { const u = new URL(url); return u.pathname || '/'; } catch (_) { return url; } };
  const section = (title, sub, ...body) => h('section', {class:'card'},
    h('div', {class:'card-top'}, h('div', {}, h('h3', {text:title}), sub ? h('p', {class:'sub', text:sub}) : null)), ...body);

  function speedTable(out) {
    const rows = out.pages.map(p => {
      const verdict = VERDICT[p.core_web_vitals] || ['–', 'muted'];
      return h('tr', {},
        h('td', {}, h('a', {href:CB.safeUrl(p.url) || '#', target:'_blank', rel:'noopener noreferrer', text:path(p.url)}),
          h('small', {class:'speed-device', text:p.strategy === 'desktop' ? 'Desktop' : 'Mobile'})),
        h('td', {class:'num'}, score(p.performance)),
        h('td', {}, h('span', {class:'speed-verdict ' + verdict[1], text:verdict[0]})),
        h('td', {class:'num', text:ms(p.lcp_ms)}), h('td', {class:'num', text:ms(p.tbt_ms)}),
        h('td', {}, p.fix_first.length ? h('ul', {class:'speed-fixes'}, p.fix_first.map(f => h('li', {text:f}))) : '–'));
    });
    return h('div', {class:'table-scroll'}, h('table', {class:'plan-table speed-table'},
      h('thead', {}, h('tr', {}, ...['Page', 'Score', 'Core Web Vitals', 'Main content shows', 'Blocked time', 'Fix first']
        .map(t => h('th', {text:t})))), h('tbody', {}, ...rows)));
  }

  function speed(slug) {
    const body = h('div', {});
    const card = section('Page speed', 'Real loading speed of your home, pricing and comparison pages.', body);
    const part = CB.retry.load(body, {what:'your speed results', ask:() => CB.work(slug, 'speed_get', {}, true), draw:out => {
      const parts = [];
      if (out.tested) {
        parts.push(h('p', {class:'sub', text:'Checked ' + (out.updated ? CB.day(out.updated) : '') + ' · lowest score ' +
          (out.lowest_score ?? '–') + ' · ' + out.failing_core_web_vitals + ' failing Core Web Vitals'}), speedTable(out));
      } else parts.push(h('p', {class:'note', text:'No speed results yet. Scores, Core Web Vitals and the three fixes to do first appear here.'}));
      parts.push(CB.speedCheck(slug, () => part.refresh()));
      body.replaceChildren(...parts);
    }});
    return card;
  }

  function drop(slug) {
    const body = h('div', {});
    const card = section('Why did search traffic change?', 'Checked in a fixed order from your Search Console report.', body);
    CB.retry.load(body, {what:'why your search traffic changed', ask:() => CB.work(slug, 'drop_diagnosis', {}), draw:out => {
      const list = (out.checks || []).map(c => h('li', {class:'drop-check drop-' + (c.status || 'unknown')},
        h('b', {text:c.check}), h('span', {text:c.finding || ''})));
      body.replaceChildren(h('p', {class:'drop-verdict', text:out.verdict}),
        list.length ? h('ol', {class:'drop-checks'}, list) : '',
        (out.next || []).length ? h('div', {}, h('h4', {text:'What to do'}), h('ul', {}, out.next.map(n => h('li', {text:n})))) : '',
        out.updates_source ? h('small', {class:'note', text:'Google updates read from ' + out.updates_source + '.'}) : '');
    }});
    return card;
  }

  CB.siteHealth = {speed, drop};
})();
