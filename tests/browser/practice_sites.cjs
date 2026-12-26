/* The places a customer publishes to, played on this machine for careful_websites_journey.py: a WordPress site, a Shopify
   store and Google Docs. The owner can change a page or a doc at any moment. spoiled() is the trouble of practice_apps.cjs. */
'use strict';
const {createHmac} = require('node:crypto');
const {googleAccount} = require('../api/_google_doc.cjs');
const APPROVED = {wordpress: '/wp-admin/authorize-application.php', shopify: '/admin/oauth/authorize'};
const SHOP = 'pigeon-labels.myshopify.com', PASSWORD = 'abcdEFGH1234ijklMNOP5678', META = {title: '_yoast_wpseo_title', description: '_yoast_wpseo_metadesc'};

module.exports = (spoiled, domain) => {
  const home = 'https://' + domain, wp = home + '/wp-json/', posts = [], changes = {wordpress: [], shopify: []};
  const page = {id: 9, status: 'publish', link: home + '/pricing/', title: {raw: 'Simple pricing'}, excerpt: {raw: ''}, content: {raw: ''},
    meta: {[META.title]: 'Pricing | Parcel Pigeon', [META.description]: 'Plans start at 19 dollars.'}};
  const product = {id: 'gid://shopify/Product/9', handle: 'label-kit', title: 'Label kit', seo: {title: 'Label kit', description: ''}};
  const drive = googleAccount();

  function wordpress(url, init) {
    if (url === wp) return Response.json({name: 'Parcel Pigeon', url: home, home, namespaces: ['wp/v2'],
      authentication: {'application-passwords': {endpoints: {authorization: home + APPROVED.wordpress}}}});
    const at = new URL(url), where = at.pathname.replace('/wp-json/wp/v2/', ''), method = init.method || 'GET', body = init.body ? JSON.parse(init.body) : null;
    if (where === 'users/me') return Response.json({id: 2, name: 'Sam Reed', capabilities: {edit_posts: true, edit_pages: true}});
    if (where.startsWith('users/me/application-passwords')) return Response.json({uuid: '11111111-2222-4333-8444-555555555555', app_id: '109f75d2-cead-4aef-a4c7-47fb7efa7f74'});
    if (where === 'pages/9') return method === 'GET' ? Response.json(page) : spoiled('wordpress', 'save', () => {
      changes.wordpress.push(body);
      Object.assign(page.meta, body.meta);
      if (body.title !== undefined) page.title = {raw: body.title};
      return Response.json(page);
    });
    if (where === 'pages') return Response.json(at.searchParams.get('slug') === 'pricing' ? [page] : []);
    if (where === 'posts' && method === 'POST') return spoiled('wordpress', 'draft', () => {
      const post = {id: 41 + posts.length, status: 'draft', link: home + '/?p=' + (41 + posts.length), title: {raw: body.title}, content: {raw: body.content},
        modified_gmt: new Date().toISOString().slice(0, 19)};
      posts.push(post);
      return Response.json(post, {status: 201});
    });
    if (where === 'posts') return Response.json(at.searchParams.get('slug') ? [] : posts);
    const post = posts.find(one => where === 'posts/' + one.id);
    return post ? Response.json(post) : Response.json({code: 'rest_post_invalid_id'}, {status: 404});
  }

  function shopify(url, init) {
    if (url.endsWith('/access_token')) return Response.json({access_token: 'practice', refresh_token: 'practice', expires_in: 3600, scope: 'write_products,write_content'});
    const {query, variables} = JSON.parse(init.body);
    if (query.includes('ByIdentifier')) return Response.json({data: {item: variables.handle === product.handle ? product : null}});
    if (query.includes('productUpdate')) return spoiled('shopify', 'save', () => {
      changes.shopify.push(variables.product.seo);
      Object.assign(product.seo, variables.product.seo);
      return Response.json({data: {productUpdate: {product, userErrors: []}}});
    });
    if (query.includes('blogs(')) return Response.json({data: {blogs: {nodes: []}}});
    throw Error('Shopify was asked something new: ' + query);
  }

  async function docs(url, init) {
    const payload = init.body ? JSON.parse(init.body) : undefined;
    return spoiled('docs', url.endsWith('/documents') ? 'make' : payload ? 'write' : 'read', () => drive.google(url, payload).then(Response.json,
      error => Response.json({error: {status: error.reason}}, {status: error.status || 500})));
  }

  const answer = (url, init) => url.startsWith(wp) ? wordpress(url, init) : url.startsWith(`https://${SHOP}/`) ? shopify(url, init)
    : url.startsWith('https://docs.googleapis.com/') ? docs(url, init) : null;
  return {
    pages: [home + APPROVED.wordpress, `https://${SHOP}${APPROVED.shopify}`],
    answer,
    /** WordPress is reached through its own guarded connection, not through fetch. */
    connect(site) {
      site.transport = async (url, init = {}) => {
        const reply = await answer(String(url), init);
        return {status: reply.status, headers: Object.fromEntries(reply.headers), body: Buffer.from(await reply.arrayBuffer())};
      };
    },
    /** Where "Allow" leads on the site's or the store's own page, or null for the other sign-in pages. */
    allowed(asked, secret) {
      if (asked.has('success_url')) return asked.get('success_url') + '&' + new URLSearchParams({site_url: home, user_login: 'sam', password: PASSWORD});
      if (!(asked.get('scope') || '').includes('write_products')) return null;
      const reply = new URLSearchParams({code: 'practice', shop: SHOP, state: asked.get('state'), timestamp: '1'});
      reply.append('hmac', createHmac('sha256', secret).update(new URLSearchParams([...reply].sort()).toString()).digest('hex'));
      return asked.get('redirect_uri') + '?' + reply;
    },
    /** What the owner does by hand meanwhile, and what everything looks like now. */
    control({page: words, product: seo, doc: typed}) {
      const doc = [...drive.drive.values()].at(-1);
      if (words) { if (words.headline) page.title = {raw: words.headline}; if (words.title) page.meta[META.title] = words.title; }
      if (seo) Object.assign(product.seo, seo);
      if (typed) doc.type(typed.words, typed.instead);
      return {page: {headline: page.title.raw, title: page.meta[META.title]}, product: product.seo, posts: posts.map(one => one.title.raw), changes,
        docs: [...drive.drive.values()].map(one => one.plain())};
    },
  };
};
