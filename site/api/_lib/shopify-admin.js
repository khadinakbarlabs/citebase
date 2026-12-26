'use strict';
// Shopify Admin GraphQL calls Citebase makes: find a page by its public address, set its SEO
// title and meta description, list blogs, create a hidden article draft, publish an article.
const VERSION = '2026-10';
const HANDLE = /^[a-z0-9][a-z0-9_-]{0,254}$/i;

// status 409 to 429: Shopify said no and changed nothing. 503: nobody knows.
class ShopifyRefusal extends Error { constructor(message, status = 409) { super(message); this.status = status; } }
const BUSY = 'Shopify is not answering. Nothing was changed. Try again in a minute.';

/** One GraphQL caller bound to a store and a short-lived access token. */
function client(shop, token, request) {
  return async (query, variables) => {
    const reply = await request('https://' + shop + '/admin/api/' + VERSION + '/graphql.json', {method: 'POST',
      headers: {'X-Shopify-Access-Token': token, 'Content-Type': 'application/json', Accept: 'application/json'},
      body: JSON.stringify({query, variables})});
    const code = [].concat(reply?.errors || [])[0]?.extensions?.code;
    if (code === 'ACCESS_DENIED') throw new ShopifyRefusal('Shopify refused access. Choose Reconnect Shopify.');
    if (!reply || reply.errors || !reply.data) throw new ShopifyRefusal(BUSY, code === 'THROTTLED' ? 429 : 503);
    return reply.data;
  };
}

function refused(payload) {
  const errors = payload && payload.userErrors || [];
  if (errors.length) throw new ShopifyRefusal('Shopify did not accept the change: ' + String(errors[0].message || 'unknown reason').slice(0, 200));
  return payload;
}

/** Public store address → which Shopify item it shows. Handles /en/… language prefixes. */
function target(pageUrl) {
  let path;
  try { path = new URL(pageUrl).pathname; } catch { return null; }
  const parts = path.split('/').filter(Boolean).map(p => { try { return decodeURIComponent(p); } catch { return ''; } });
  if (parts.length && /^[a-z]{2}(?:-[a-z]{2})?$/i.test(parts[0]) && ['products', 'collections', 'pages'].includes(parts[1])) parts.shift();
  const [section, handle, sub, subHandle] = parts;
  if (section === 'collections' && sub === 'products' && HANDLE.test(subHandle || '') && parts.length === 4) return {kind: 'product', handle: subHandle};
  if (parts.length !== 2 || !HANDLE.test(handle || '')) return null;
  return ({products: {kind: 'product', handle}, collections: {kind: 'collection', handle}, pages: {kind: 'page', handle}})[section] || null;
}

const SEO_TAGS = 'titleTag: metafield(namespace: "global", key: "title_tag") { value } descriptionTag: metafield(namespace: "global", key: "description_tag") { value }';

/** Finds the item and its current SEO values. Null when the store has no such item. */
async function resolve(gql, {kind, handle}) {
  if (kind === 'product' || kind === 'collection') {
    const field = kind + 'ByIdentifier';
    const data = await gql('query($handle: String!) { item: ' + field + '(identifier: {handle: $handle}) { id handle title seo { title description } } }', {handle});
    const item = data.item;
    return item ? {kind, id: item.id, handle: item.handle, title: item.title, seo: {title: item.seo.title || '', description: item.seo.description || ''}} : null;
  }
  if (kind === 'page') {
    const data = await gql('query($query: String!) { pages(first: 1, query: $query) { nodes { id handle title ' + SEO_TAGS + ' } } }', {query: 'handle:' + handle});
    const item = (data.pages.nodes || []).find(p => p.handle === handle);
    return item ? {kind, id: item.id, handle: item.handle, title: item.title,
      seo: {title: item.titleTag ? item.titleTag.value : '', description: item.descriptionTag ? item.descriptionTag.value : ''}} : null;
  }
  return null;
}

const oneLine = text => String(text || '').replace(/\s+/g, ' ').trim();

function seoMetafields(ownerId, {title, description}) {
  const fields = [];
  if (title) fields.push({ownerId, namespace: 'global', key: 'title_tag', type: 'single_line_text_field', value: title});
  if (description) fields.push({ownerId, namespace: 'global', key: 'description_tag', type: 'single_line_text_field', value: description});
  return fields;
}

const SEO_LIMITS = {title: 255, description: 320};
/** The words as Shopify keeps them: one line, and no longer than its fields. */
const seoWords = (name, text) => oneLine(text).slice(0, SEO_LIMITS[name]);
/** Sets only the values that are given; an empty one removes the store's own words. Returns the values Shopify now holds. */
async function updateSeo(gql, found, change) {
  const seo = {};
  for (const name of ['title', 'description']) if (typeof change[name] === 'string') seo[name] = seoWords(name, change[name]);
  const saved = values => ({title: values?.title || '', description: values?.description || ''});
  if (found.kind === 'product') {
    const data = await gql('mutation($product: ProductUpdateInput!) { productUpdate(product: $product) { product { id seo { title description } } userErrors { field message } } }',
      {product: {id: found.id, seo}});
    return saved(refused(data.productUpdate).product.seo);
  }
  if (found.kind === 'collection') {
    const data = await gql('mutation($collection: CollectionUpdateInput!) { collectionUpdate(collection: $collection) { collection { id seo { title description } } userErrors { field message } } }',
      {collection: {id: found.id, seo}});
    return saved(refused(data.collectionUpdate).collection.seo);
  }
  // Pages keep their search title and description in the "global" metafields Shopify's admin edits. A metafield cannot be empty.
  const now = {...found.seo}, fields = seoMetafields(found.id, seo);
  if (fields.length) {
    const data = await gql('mutation($fields: [MetafieldsSetInput!]!) { metafieldsSet(metafields: $fields) { metafields { key value } userErrors { field message } } }', {fields});
    for (const field of refused(data.metafieldsSet).metafields || []) now[field.key === 'title_tag' ? 'title' : 'description'] = field.value;
  }
  const emptied = ['title', 'description'].filter(name => seo[name] === '');
  if (emptied.length) {
    const data = await gql('mutation($fields: [MetafieldIdentifierInput!]!) { metafieldsDelete(metafields: $fields) { deletedMetafields { key } userErrors { field message } } }',
      {fields: emptied.map(name => ({ownerId: found.id, namespace: 'global', key: name + '_tag'}))});
    refused(data.metafieldsDelete);
    for (const name of emptied) now[name] = '';
  }
  return saved(now);
}

async function blogs(gql) {
  const data = await gql('{ blogs(first: 50, sortKey: TITLE) { nodes { id title handle } } }');
  return (data.blogs.nodes || []).map(b => ({id: b.id, title: b.title, handle: b.handle}));
}

const escape = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
function inline(text) {
  return escape(text)
    .replace(/\*\*([^*]+)\*\*/g, (_, bold) => '<strong>' + bold + '</strong>')
    .replace(/\[([^\]]+)\]\((https:\/\/[^\s)"]+)\)/g, (_, label, href) => '<a href="' + href + '">' + label + '</a>');
}
/** Plain text or simple Markdown → safe HTML. Any HTML typed in is shown as text, never run. */
function toHtml(text) {
  const out = [];
  let list = null, para = [];
  const flushPara = () => { if (para.length) out.push('<p>' + inline(para.join(' ')) + '</p>'); para = []; };
  const flushList = () => { if (list) out.push('<' + list.tag + '>' + list.items.map(i => '<li>' + inline(i) + '</li>').join('') + '</' + list.tag + '>'); list = null; };
  for (const raw of String(text).replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trim();
    const heading = /^(#{1,4})\s+(.+)$/.exec(line), bullet = /^[-*]\s+(.+)$/.exec(line), numbered = /^\d+[.)]\s+(.+)$/.exec(line);
    if (!line) { flushPara(); flushList(); continue; }
    if (heading) { flushPara(); flushList(); const level = Math.min(heading[1].length + 1, 4); out.push('<h' + level + '>' + inline(heading[2]) + '</h' + level + '>'); continue; }
    if (bullet || numbered) {
      flushPara();
      const tag = bullet ? 'ul' : 'ol';
      if (!list || list.tag !== tag) { flushList(); list = {tag, items: []}; }
      list.items.push((bullet || numbered)[1]);
      continue;
    }
    flushList(); para.push(line);
  }
  flushPara(); flushList();
  return out.join('\n');
}

/** Creates the article hidden from shoppers. Publishing is a separate, approved step. */
async function createDraft(gql, draft) {
  const article = {blogId: draft.blogId, title: draft.title, body: toHtml(draft.body), isPublished: false,
    author: {name: draft.author || 'Citebase draft'}};
  if (draft.summary) article.summary = toHtml(draft.summary);
  const tags = seoMetafields(undefined, {title: oneLine(draft.seoTitle), description: oneLine(draft.seoDescription)})
    .map(({ownerId, ...field}) => field);
  if (tags.length) article.metafields = tags;
  const data = await gql('mutation($article: ArticleCreateInput!) { articleCreate(article: $article) { article { id handle title isPublished blog { id title handle } } userErrors { field message } } }', {article});
  return refused(data.articleCreate).article;
}

const ARTICLE_NOW = 'id handle title isPublished createdAt blog { id title handle }';
/** The article as the store holds it now, or null when it is gone. */
async function article(gql, id) {
  return (await gql('query($id: ID!) { article(id: $id) { ' + ARTICLE_NOW + ' } }', {id})).article || null;
}
/** The newest articles of the store, to find one whose answer got lost. */
async function newestArticles(gql) {
  return (await gql('{ articles(first: 20, sortKey: UPDATED_AT, reverse: true) { nodes { ' + ARTICLE_NOW + ' body } } }')).articles.nodes || [];
}

async function publish(gql, id) {
  const data = await gql('mutation($id: ID!, $article: ArticleUpdateInput!) { articleUpdate(id: $id, article: $article) { article { id handle isPublished blog { handle } } userErrors { field message } } }',
    {id, article: {isPublished: true}});
  return refused(data.articleUpdate).article;
}

module.exports = {VERSION, ShopifyRefusal, client, target, resolve, updateSeo, seoWords, blogs, toHtml, createDraft, article, newestArticles, publish};
