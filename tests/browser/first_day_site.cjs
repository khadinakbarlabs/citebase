/* The built dashboard with the website's own functions behind it, for first_day_journey.py. Nothing leaves this machine:
   what a function asks Apify goes to the practice account the journey serves, and both sign-in pages and Google's
   answers are played here. */
'use strict';
const https = require('node:https');
const path = require('node:path');
const {readFileSync} = require('node:fs');
const {randomBytes} = require('node:crypto');
const {execFileSync} = require('node:child_process');
const [, , dir, account, domain] = process.argv;
const SIGN_IN_PAGES = ['https://console.apify.com/authorize/oauth', 'https://accounts.google.com/o/oauth2/v2/auth'];
const ROW = {keys: ['shipping labels'], clicks: 12, impressions: 340, position: 4.2};
const forward = global.fetch;
let base;
global.fetch = async (url, init = {}) => {
  url = String(url);
  if (url.startsWith('https://api.apify.com/v2/')) return forward(account + url.slice(21), init);
  if (url === 'https://khadinakbar--citebase.apify.actor/run') return forward(account + '/run', init);
  if (url === 'https://console-backend.apify.com/oauth/apps/token') return Response.json({access_token: 'practice', refresh_token: 'practice', expires_in: 3600});
  if (url === 'https://oauth2.googleapis.com/token') return Response.json({access_token: 'google', refresh_token: 'google', scope: 'https://www.googleapis.com/auth/webmasters.readonly'});
  if (url === 'https://www.googleapis.com/webmasters/v3/sites') return Response.json({siteEntry: [{siteUrl: 'sc-domain:' + domain, permissionLevel: 'siteOwner'}]});
  if (url.endsWith('/searchAnalytics/query')) return Response.json({rows: String(JSON.parse(init.body).dimensions) === 'query' ? [ROW] : []});
  throw Error('Unexpected request to ' + url);
};
const mime = {'.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2'};

/** One of the website's functions. The two sign-in pages it sends a person to are replaced by the page below. */
async function run(name, req, res) {
  const chunks = [], {end, setHeader} = res;
  for await (const chunk of req) chunks.push(chunk);
  if (chunks.length) req.body = Buffer.concat(chunks).toString();
  const local = text => SIGN_IN_PAGES.reduce((all, page) => all.replaceAll(page, base + '/allow/'), text);
  res.setHeader = (key, value) => setHeader.call(res, key, typeof value === 'string' ? local(value) : value);
  res.end = data => end.call(res, typeof data === 'string' ? local(data) : data);
  return require(path.join(dir, 'api', name + '.js'))(req, res);
}
async function serve(req, res) {
  const url = new URL(req.url, base), name = /^\/api\/([a-z]+)\/$/.exec(url.pathname)?.[1];
  if (name) return run(name, req, res);
  if (url.pathname === '/allow/') {
    const back = url.searchParams.get('redirect_uri') + '?' + new URLSearchParams({code: 'yes', state: url.searchParams.get('state')});
    res.writeHead(200, {'Content-Type': 'text/html', 'Referrer-Policy': 'no-referrer'});
    return res.end('<a href="' + back.replaceAll('&', '&amp;') + '">Allow</a>');
  }
  const file = path.resolve(dir, '.' + url.pathname + (url.pathname.endsWith('/') ? 'index.html' : ''));
  const known = file.startsWith(dir + path.sep) && !file.startsWith(path.join(dir, 'api') + path.sep) && mime[path.extname(file)];
  try { const data = known && readFileSync(file); res.writeHead(known ? 200 : 404, {'Content-Type': known || 'text/plain'}); return res.end(data || ''); }
  catch { res.writeHead(404); return res.end(); }
}
const [cert, key] = ['cert', 'key'].map(name => path.join(dir, name + '.pem'));
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=localhost', '-out', cert, '-keyout', key], {stdio: 'ignore'});
const server = https.createServer({cert: readFileSync(cert), key: readFileSync(key)}, (req, res) =>
  serve(req, res).catch(error => { process.stderr.write(req.url + ' ' + error.stack + '\n'); res.statusCode = 500; res.end(); }));
server.listen(0, '127.0.0.1', () => {
  base = 'https://localhost:' + server.address().port;
  Object.assign(process.env, {CITEBASE_SESSION_KEY: randomBytes(32).toString('base64'), CITEBASE_GOOGLE_TOKEN_KEY: randomBytes(32).toString('base64'),
    CITEBASE_GOOGLE_CLIENT_ID: 'practice', CITEBASE_GOOGLE_CLIENT_SECRET: 'practice', CITEBASE_GOOGLE_REDIRECT_URI: base + '/api/google/'});
  execFileSync(process.env.PYTHON || 'python3', ['scripts/build_site.py', '--site', base, '--out', dir], {cwd: path.resolve(__dirname, '../..'), stdio: ['ignore', 'ignore', 'inherit']});
  process.stdout.write(base + '\n');
});
