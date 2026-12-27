'use strict';
// The dashboard tells which kind of error it showed, and on which page. site/api/_lib/problem-count.js says what is kept.
const {trustedPost} = require('./session');
const {PAGE_KINDS, PAGES, count} = require('./_lib/problem-count');
const MOST = 500;

module.exports = async function problemHandler(req, res) {
  const answer = status => { res.statusCode = status; res.end(); };
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return answer(405); }
  if (!trustedPost(req)) return answer(403);
  if (Number(req.headers['content-length'] || 0) > MOST) return answer(413);
  let told;
  try { told = typeof req.body === 'string' ? JSON.parse(req.body) : req.body; } catch { /* answered below */ }
  if (!told || typeof told !== 'object' || JSON.stringify(told).length > MOST
      || !PAGE_KINDS.includes(told.kind) || !PAGES.includes(told.page)) return answer(400);
  await count(told.kind, told.page, told.version, told.browser);
  return answer(204);
};
