/* A local site and fake token issuer for the persistent-browser regression. No upstream requests. */
'use strict';
const http = require('node:http');
const https = require('node:https');
const path = require('node:path');
const {readFileSync} = require('node:fs');
const {randomBytes} = require('node:crypto');
const {execFileSync} = require('node:child_process');
const dir = process.argv[2];
let handle, relay, base;
let consents = 0, starts = 0;
let refuse = {tool:'', times:0};  // Apify refuses a new sign-in's first requests for a while
// What signin_end_journey.py changes while it runs. over: Apify ends every sign-in. shift: the seconds that passed.
// owner: who signs in next. delay: how long a renewal takes. lose: answers to a renewal that never reach the browser.
const lab = {over:false, shift:0, owner:0, delay:0, lose:0, renewed:0, refused:0, lines:[]};
const grants = new Map();  // owner -> the one renewal key that works
let serial = 0;
const realNow = Date.now.bind(Date), realLog = console.log;
Date.now = () => realNow() + lab.shift * 1000;
console.log = (...parts) => { if (String(parts[0]).startsWith('citebase sign-in')) lab.lines.push(parts.join(' ')); else realLog(...parts); };
const OWNER = /^Bearer fixture-access-(\d+)(?:-r\d+)?$/;
const directories = new Map();
const stores = new Map();  // id -> {store, records}
const STORE_NAMES = ['citebase-dashboard-settings'];
function storageReply(url,init) {
  const owner = OWNER.exec(init.headers.Authorization || '')?.[1];
  if (!owner) return Response.json({}, {status:401});
  const username='fixture-owner-'+owner, path = new URL(url).pathname.slice(4);
  const data = value => Response.json({data:value});
  const missing = () => Response.json({}, {status:404});
  if (path==='users/me') return data({id:owner,username});
  if (path==='key-value-stores' && init.method==='POST') {
    const id='MockStore'+owner+'x'+stores.size;
    stores.set(id,{store:{id,userId:owner},records:new Map()});
    return data(stores.get(id).store);
  }
  const named = STORE_NAMES.find(name => path==='key-value-stores/'+username+'~'+name);
  if (named) {
    const found=[...stores.values()].find(row => row.store.userId===owner && row.store.name===named);
    return found ? data(found.store) : missing();
  }
  const [, id, rest] = /^key-value-stores\/([^/]+)(?:\/(.+))?$/.exec(path) || [], bucket=stores.get(id);
  if (!bucket || bucket.store.userId!==owner) return missing();
  if (!rest && init.method==='PUT') return data(Object.assign(bucket.store,JSON.parse(init.body)));
  if (bucket.store.generalAccess!=='RESTRICTED') return missing();
  if (rest==='keys') return data({items:[...bucket.records.keys()].sort().slice(0,1).map(key=>({key}))});
  const key = /^records\/(.+)$/.exec(rest || '')?.[1];
  if (key && init.method==='PUT') {
    bucket.records.set(key,JSON.parse(init.body));
    return new Response(null,{status:201});
  }
  return key && bucket.records.has(key) ? Response.json(bucket.records.get(key)) : missing();
}
function actorReply(init) {
  const applied = init.headers['X-Citebase-Authorization'];
  if (lab.over || !OWNER.test(applied) || applied !== init.headers['X-Apify-Authorization']) {
    return Response.json({error:'unauthorized'}, {status:401});
  }
  const person = OWNER.exec(applied)[1];
  if (!directories.has(person)) directories.set(person, new Map());
  const projects = directories.get(person), {tool, arguments:args} = JSON.parse(init.body);
  if (refuse.times > 0 && refuse.tool === tool) {
    refuse.times--;
    return Response.json({error:{type:'insufficient-permissions',message:'The Actor cannot be run.'}}, {status:403});
  }
  let result;
  if (tool === 'get_history') {
    result = args.project ? projects.get(args.project) || {} : {projects:[...projects.values()]};
  } else if (tool === 'save_results' && args.create_only) {
    if (projects.has(args.project)) return Response.json({ok:false,error:'Project already exists'}, {status:400});
    projects.set(args.project, {project:args.project, brand:args.brand.name, site:args.brand.site, rounds:0, due:[]});
    result = {created:true};
  } else if (tool === 'audit_site' && args.url) {
    result = {status:'ok',site:args.url,health_score:78,pages_checked:args.max_pages === 1 ? 1 : 3,problems:[],subscores:{technical:78},counts:{fail:0,warn:0,pass:2},
      business:{name:'First Relay',name_source:'site',offers:[{name:'Relay desk',type:'product'}],questions:[],rivals:[]}};
  } else if (tool === 'project_work') result = {result:{}};
  else return Response.json({ok:false,error:'Unsupported fixture operation'}, {status:400});
  return Response.json({ok:true, tool, result});
}
process.env.CITEBASE_SESSION_KEY = randomBytes(32).toString('base64');
global.fetch = async (url, init) => {
  if (url.startsWith('https://api.apify.com/v2/')) return storageReply(url,init);
  if (url === 'https://khadinakbar--citebase.apify.actor/run' && init.method === 'POST') return actorReply(init);
  if (url !== 'https://console-backend.apify.com/oauth/apps/token') throw Error('Unexpected outbound request');
  const body = new URLSearchParams(init.body);
  if (body.get('grant_type') === 'refresh_token') {
    const old = body.get('refresh_token'), owner = /^fixture-refresh-(\d+)/.exec(old)?.[1];
    // Like many services: a renewal key works once, and using it again ends the whole sign-in.
    if (lab.over || grants.get(owner) !== old) { grants.delete(owner); lab.refused++; return Response.json({error:'invalid_grant'}, {status:400}); }
    const next = {access_token:'fixture-access-' + owner + '-r' + (++serial), refresh_token:'fixture-refresh-' + owner + '-r' + serial, expires_in:3600};
    grants.set(owner, next.refresh_token); lab.renewed++;
    if (lab.delay) await new Promise(done => setTimeout(done, lab.delay));
    return Response.json(next);
  }
  const login = /^local-consent-(\d+)$/.exec(body.get('code'));
  if (body.get('grant_type') !== 'authorization_code' || !body.get('code_verifier')
      || !login || Number(login[1]) !== consents || body.get('redirect_uri') !== base + '/app/') {
    return Response.json({error:'invalid_grant'}, {status:400});
  }
  const owner = String(lab.owner || login[1]);
  grants.set(owner, 'fixture-refresh-' + owner);
  return Response.json({access_token:'fixture-access-' + owner, refresh_token:'fixture-refresh-' + owner, expires_in:3600});
};
const mime = {'.js':'text/javascript', '.css':'text/css', '.html':'text/html', '.json':'application/json', '.svg':'image/svg+xml'};
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, base);
  if (url.pathname === '/api/actor/') return relay(req, res);
  if (url.pathname === '/api/session/') {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    req.body = Buffer.concat(chunks).toString();
    const before = lab.renewed, end = res.end.bind(res);
    res.end = (...parts) => { if (!lab.lose || lab.renewed === before) return end(...parts); lab.lose--; req.socket.destroy(); return res; };
    return handle(req, res);
  }
  if (url.pathname === '/fixture-refuse') {
    refuse = {tool:url.searchParams.get('tool'), times:Number(url.searchParams.get('times'))};
    return res.end('ok');
  }
  if (url.pathname === '/fixture-lab') {
    for (const [name, value] of url.searchParams) lab[name] = JSON.parse(value);
    return res.end(JSON.stringify(lab));
  }
  if (url.pathname === '/fixture-count') return res.end(JSON.stringify({consents, starts}));
  const file = path.resolve(dir, '.' + url.pathname + (url.pathname.endsWith('/') ? 'index.html' : ''));
  if (!file.startsWith(dir + path.sep) || file.startsWith(path.join(dir,'api') + path.sep) || path.extname(file) === '.pem') {
    res.writeHead(404); return res.end();
  }
  try { const data = readFileSync(file); res.writeHead(200, {'Content-Type':mime[path.extname(file)] || 'application/octet-stream'}); res.end(data); }
  catch { res.writeHead(404); res.end(); }
});
const certificate = path.join(dir, 'fixture-cert.pem'), privateKey = path.join(dir, 'fixture-key.pem');
execFileSync('openssl', ['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=console.apify.com',
  '-out', certificate, '-keyout', privateKey], {stdio:'ignore'});
const apify = https.createServer({cert:readFileSync(certificate), key:readFileSync(privateKey)}, (req, res) => {
  const url = new URL(req.url, 'https://' + req.headers.host);
  if (url.hostname === 'console.apify.com' && url.pathname === '/authorize/oauth') {
    consents++;
    const back = new URL('/app/', base);
    back.search = new URLSearchParams({code:'local-consent-' + consents, state:url.searchParams.get('state')});
    res.writeHead(200, {'Content-Type':'text/html', 'Referrer-Policy':'no-referrer'});
    return res.end('<a href="' + back.href + '">Allow fixture</a>');
  }
  const paid = url.pathname === '/v2/acts/fixture~offline/runs';
  if (url.hostname === 'api.apify.com' && (paid || ['/v2/users/me', '/v2/users/me/limits', '/v2/users/me/usage/monthly', '/v2/actor-runs'].includes(url.pathname))) {
    res.setHeader('Access-Control-Allow-Origin', base);
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
    const owner = OWNER.exec(req.headers.authorization || '');
    if (paid && req.method === 'POST') starts++;
    res.writeHead(owner && !lab.over ? 200 : 401, {'Content-Type':'application/json'});
    const data = url.pathname === '/v2/users/me' ? {username:'fixture-owner-' + owner?.[1]}
      : url.pathname === '/v2/actor-runs' ? {items:[],total:0} : {};
    return res.end(JSON.stringify({data}));
  }
  res.writeHead(404); res.end();
});
apify.listen(0, '127.0.0.1', () => server.listen(0, '127.0.0.1', () => {
  base = 'http://127.0.0.1:' + server.address().port;
  execFileSync(process.env.PYTHON || 'python3', ['scripts/build_site.py', '--site', base, '--out', dir],
    {cwd:path.resolve(__dirname, '../..')});
  handle = require(path.join(dir,'api/session.js'));
  relay = require(path.join(dir,'api/actor.js'));
  process.stdout.write(JSON.stringify([base, apify.address().port]) + '\n');
}));
