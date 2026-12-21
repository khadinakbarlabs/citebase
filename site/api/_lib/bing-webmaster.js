'use strict';
// Bing Webmaster Tools reporting: pick the verified Bing site that covers the project website,
// then build one dated report in the same shape as the Search Console import, so the dashboard
// can read both. Every call goes through an injected `api(method, params)` so tests need no network.
const API_BASE = 'https://ssl.bing.com/webmaster/api.svc/json/';
const SCOPE = 'webmaster.read';
const DAY = 86400000;
const WINDOW_DAYS = 28;
const LIMITS = {query: 1000, page: 100, issues: 100, others: 5, rest: 100};

function siteUrl(site) {
  const url = new URL(String(site).includes('://') ? site : 'https://' + site);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw Error('Invalid website');
  return url;
}
const pathOf = url => url.pathname.replace(/\/+$/, '');
const bareHost = host => host.toLowerCase().replace(/^www\./, '');
// Bing lists sites as URL prefixes. http/https and www count as the same site; the path must be an ancestor.
function within(prefix, url) {
  if (bareHost(prefix.hostname) !== bareHost(url.hostname) || prefix.port !== url.port) return false;
  const base = pathOf(prefix);
  return !base || pathOf(url) === base || url.pathname.startsWith(base + '/');
}
function covers(entry, site) {
  try { return within(siteUrl(entry), siteUrl(site)); } catch { return false; }
}
function website(site) { const url = siteUrl(site); return url.host + pathOf(url); }
const list = reply => Array.isArray(reply?.d) ? reply.d : Array.isArray(reply) ? reply : [];

async function scan(api, site) {
  const sites = list(await api('GetUserSites')).filter(s => typeof s?.Url === 'string');
  const matching = sites.filter(s => covers(s.Url, site));
  return {website: website(site), checked: sites.length,
    choices: matching.filter(s => s.IsVerified !== false).map(s => ({id: s.Url, label: s.Url})),
    unverified: matching.filter(s => s.IsVerified === false).map(s => s.Url).slice(0, LIMITS.others),
    others: sites.filter(s => !covers(s.Url, site)).map(s => s.Url).slice(0, LIMITS.others),
    // What else the account holds, for the picker: names only, never selectable.
    rest: [...matching.filter(s => s.IsVerified === false).map(s => ({label: s.Url, why: 'unverified'})),
      ...sites.filter(s => !covers(s.Url, site)).map(s => ({label: s.Url, why: 'other'}))].slice(0, LIMITS.rest)};
}

// Bing's JSON dates look like "/Date(1316156400000-0700)/": milliseconds plus the zone they were written in.
function dateOf(value) {
  const m = /^\/Date\((-?\d+)([+-]\d{4})?\)\/$/.exec(String(value || ''));
  let t;
  if (m) {
    t = Number(m[1]);
    if (m[2]) { const sign = m[2][0] === '-' ? -1 : 1; t += sign * (Number(m[2].slice(1, 3)) * 60 + Number(m[2].slice(3))) * 60000; }
  } else {
    const iso = /^(\d{4}-\d{2}-\d{2})/.exec(String(value || ''));
    if (!iso) return null;
    t = Date.parse(iso[1] + 'T00:00:00Z');
  }
  return Number.isFinite(t) ? new Date(t).toISOString().slice(0, 10) : null;
}
const isNum = v => typeof v === 'number' && Number.isFinite(v);
const round = (v, places) => isNum(v) ? Number(v.toFixed(places)) : null;
const num = v => isNum(v) ? v : Number.isFinite(Number(v)) ? Number(v) : 0;
const inside = (date, w) => !!date && date >= w.start && date <= w.end;

// Sum Bing's weekly rows per search (or page) inside one window. Position is weighted by impressions.
function aggregate(rows, window, name, limit, keep = () => true) {
  const by = new Map();
  for (const r of rows) {
    const key = typeof r?.Query === 'string' ? r.Query : null, date = dateOf(r?.Date);
    if (!key || !inside(date, window) || !keep(key)) continue;
    const b = by.get(key) || {key, clicks: 0, impressions: 0, weighted: 0};
    const impressions = num(r.Impressions);
    by.set(key, {key, clicks: b.clicks + num(r.Clicks), impressions: b.impressions + impressions,
      weighted: b.weighted + num(r.AvgImpressionPosition) * impressions});
  }
  return [...by.values()].sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions).slice(0, limit)
    .map(b => ({[name]: b.key, clicks: b.clicks, impressions: b.impressions, position: b.impressions ? round(b.weighted / b.impressions, 2) : null}));
}
function daily(rows, window) {
  return rows.map(r => ({date: dateOf(r?.Date), clicks: num(r?.Clicks), impressions: num(r?.Impressions)}))
    .filter(d => inside(d.date, window)).sort((a, b) => a.date < b.date ? -1 : 1);
}
function totalsOf(days, rows) {
  const source = days.length ? days : rows;
  const clicks = source.reduce((n, d) => n + d.clicks, 0), impressions = source.reduce((n, d) => n + d.impressions, 0);
  const shown = rows.filter(r => isNum(r.position) && r.impressions > 0), weight = shown.reduce((n, r) => n + r.impressions, 0);
  return {clicks, impressions, ctr: impressions ? round(clicks / impressions, 4) : null,
    position: weight ? round(shown.reduce((n, r) => n + r.position * r.impressions, 0) / weight, 2) : null};
}
// Bing's crawl issue flags, in plain words.
const ISSUES = [[1, 'Moved permanently (301)'], [2, 'Moved temporarily (302)'], [4, 'Page not found or refused (4xx)'],
  [8, 'Server error (5xx)'], [16, 'Blocked by robots.txt'], [32, 'Contains malware'], [64, 'Important page blocked by robots.txt'],
  [128, 'DNS error'], [256, 'Timed out']];
function issueNames(flags) {
  const n = num(flags), names = ISSUES.filter(([bit]) => (n & bit) === bit).map(([, label]) => label);
  return names.length ? names : n ? ['Other crawl issue'] : [];
}
function crawlSummary(stats, issues, window, onSite) {
  const days = (stats || []).map(r => ({date: dateOf(r?.Date), crawled: num(r?.CrawledPages), errors: num(r?.CrawlErrors),
    in_index: num(r?.InIndex), blocked: num(r?.BlockedByRobotsTxt), server_errors: num(r?.Code5xx), not_found: num(r?.Code4xx)}))
    .filter(d => inside(d.date, window)).sort((a, b) => a.date < b.date ? -1 : 1);
  const latest = days[days.length - 1];
  const rows = (issues || []).filter(r => typeof r?.Url === 'string' && onSite(r.Url)).slice(0, LIMITS.issues)
    .map(r => ({url: r.Url, http_code: isNum(r.HttpCode) ? r.HttpCode : null, issues: issueNames(r.Issues), in_links: num(r.InLinks)}));
  return {daily: days, in_index: latest ? latest.in_index : null,
    crawled: days.reduce((n, d) => n + d.crawled, 0), errors: days.reduce((n, d) => n + d.errors, 0),
    issues: rows, issue_count: rows.length};
}
function windows(now) {
  const day = offset => new Date(now - offset * DAY).toISOString().slice(0, 10);
  return {current: {start: day(WINDOW_DAYS), end: day(1)}, previous: {start: day(WINDOW_DAYS * 2), end: day(WINDOW_DAYS + 1)}};
}
// The optional reports (daily totals, crawl) never block the import: Bing may not have them for a new site.
async function report(api, siteId, site, now = Date.now()) {
  const url = siteUrl(site);
  const onSite = page => { try { return within(url, siteUrl(page)); } catch { return false; } };
  const optional = name => api(name, {siteUrl: siteId}).then(list, () => null);
  const [queries, pages, traffic, crawl, issues] = await Promise.all([api('GetQueryStats', {siteUrl: siteId}).then(list),
    api('GetPageStats', {siteUrl: siteId}).then(list), optional('GetRankAndTrafficStats'), optional('GetCrawlStats'), optional('GetCrawlIssues')]);
  const w = windows(now);
  const rows = aggregate(queries, w.current, 'term', LIMITS.query), before = aggregate(queries, w.previous, 'term', LIMITS.query);
  const pageRows = aggregate(pages, w.current, 'page', LIMITS.page, onSite), pagesBefore = aggregate(pages, w.previous, 'page', LIMITS.page, onSite);
  const days = traffic ? daily(traffic, w.current) : [], daysBefore = traffic ? daily(traffic, w.previous) : [];
  return {startDate: w.current.start, endDate: w.current.end, count: rows.length, observations: rows,
    extra: {totals: totalsOf(days, rows), daily: days, pages: pageRows,
      previous: {start_date: w.previous.start, end_date: w.previous.end, totals: totalsOf(daysBefore, before), daily: daysBefore, rows: before, pages: pagesBefore},
      crawl: crawl || issues ? crawlSummary(crawl, issues, w.current, onSite) : null},
    measure: 'Up to 1,000 Bing searches and 100 pages for the last 28 days and the 28 days before, with crawl and index checks where Bing has them'};
}
module.exports = {API_BASE, SCOPE, covers, scan, report, dateOf, issueNames, website};
