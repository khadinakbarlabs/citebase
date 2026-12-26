/* The apps a customer connects, played on this machine for careful_publisher_journey.py (mail) and careful_websites_journey.py
   (practice_sites.cjs). They keep what they are given and can be told to misbehave: "refuse" a request, be "busy", lose the answer after doing the work ("lost"), or stay silent
   without doing it ("silent"). Nothing here reaches a real mailbox or website. */
'use strict';
const {randomBytes} = require('node:crypto');
const trouble = [];                  // [{app, kind, times}]
const mail = {gmail: [], outlook: []}; // what really went out: {to, subject, body}
const letters = new Map();           // Outlook's own messages, by id
const id = () => randomBytes(12).toString('hex');
const failed = status => Response.json({error: {message: 'Practice trouble'}}, {status});

/** Does the work of one request, spoiled when this app was told so. */
function spoiled(app, step, work) {
  const now = trouble.find(one => one.app === app && one.step === step && one.times > 0);
  if (!now) return work();
  now.times--;
  if (now.kind === 'refuse') return failed(400);
  if (now.kind === 'busy') return failed(503);
  if (now.kind === 'lost') work();
  throw new TypeError('fetch failed');
}

function gmail(init) {
  return spoiled('gmail', 'send', () => {
    const raw = Buffer.from(JSON.parse(init.body).raw, 'base64url').toString();
    const subject = [...raw.matchAll(/=\?UTF-8\?B\?([^?]*)\?=/g)].map(part => Buffer.from(part[1], 'base64')).map(String).join('');
    mail.gmail.push({to: /^To: (.*)$/m.exec(raw)[1].trim(), subject, body: Buffer.from(raw.split('\r\n\r\n')[1], 'base64').toString()});
    return Response.json({id: id()});
  });
}

const shown = m => ({id: m.id, conversationId: m.conversationId, internetMessageId: m.internetMessageId, isDraft: m.isDraft, subject: m.subject,
  bodyPreview: m.body, receivedDateTime: m.at, from: {emailAddress: {address: m.from}}});
function outlook(url, init) {
  const at = new URL(url), where = at.pathname.replace('/v1.0/me', ''), method = init.method || 'GET', filter = at.searchParams.get('$filter') || '';
  if (!where) return Response.json({mail: 'owner@contoso.example'});
  if (where === '/messages' && method === 'POST') return spoiled('outlook', 'draft', () => {
    const asked = JSON.parse(init.body), made = {id: id(), conversationId: id(), internetMessageId: `<${id()}@practice.example>`, isDraft: true,
      subject: asked.subject, body: asked.body.content, to: asked.toRecipients[0].emailAddress.address, from: 'owner@contoso.example', at: new Date().toISOString()};
    letters.set(made.id, made);
    return Response.json(shown(made), {status: 201});
  });
  if (where.endsWith('/send')) return spoiled('outlook', 'send', () => {
    const letter = letters.get(where.split('/')[2]);
    letter.isDraft = false;
    mail.outlook.push({to: letter.to, subject: letter.subject, body: letter.body});
    return new Response(null, {status: 202});
  });
  if (where === '/messages' || where.endsWith('/sentitems/messages')) return spoiled('outlook', 'read', () => {
    const [, field, value] = /^(\w+) eq '(.*)'$/.exec(filter);
    return Response.json({value: [...letters.values()].filter(m => m[field] === value && (where === '/messages' || !m.isDraft)).map(shown)});
  });
  const letter = letters.get(where.split('/')[2]);
  if (!letter) return failed(404);
  if (method === 'DELETE') { letters.delete(letter.id); return new Response(null, {status: 204}); }
  return Response.json(shown(letter));
}

const sites = require('./practice_sites.cjs')(spoiled, process.argv[4]);
exports.pages = sites.pages;
exports.connect = sites.connect;
exports.allowed = sites.allowed;

/** The answer of the app behind this address, or null when no app lives there. */
exports.answer = (url, init) => url === 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send' ? gmail(init)
  : url.startsWith('https://graph.microsoft.com/v1.0/me') ? outlook(url, init) : sites.answer(url, init);

/** What the walk asks for: trouble ahead, an answer to an email, words changed by hand, or a look at everything so far. */
exports.control = asked => {
  if (asked.trouble) trouble.push({step: 'send', times: 1, ...asked.trouble});
  if (asked.reply) {
    const first = [...letters.values()].find(m => m.to === asked.reply.from && !m.isDraft);
    const reply = {...first, id: id(), internetMessageId: `<${id()}@reply.example>`, from: asked.reply.from, body: asked.reply.body,
      subject: 'Re: ' + first.subject, at: new Date(Date.now() + 1000).toISOString()};
    letters.set(reply.id, reply);
  }
  return {...sites.control(asked), mail, drafts: [...letters.values()].filter(m => m.isDraft).length, trouble: trouble.filter(one => one.times > 0)};
};
