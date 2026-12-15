'use strict';
// Shopify Admin GraphQL calls Citebase makes: find a page by its public address, set its SEO
// title and meta description, list blogs, create a hidden article draft, publish an article.
const VERSION = '2026-10';
const HANDLE = /^[a-z0-9][a-z0-9_-]{0,254}$/i;

class ShopifyRefusal extends Error {}

/** One GraphQL caller bound to a store and a short-lived access token. */
function client(shop, token, request) {
  return async (query, variables) => {
    const reply = await request('https://' + shop + '/admin/api/' + VERSION + '/graphql.json', {method: 'POST',
      headers: {'X-Shopify-Access-Token': token, 'Content-Type': 'application/json', Accept: 'application/json'},
      body: JSON.stringify({query, variables})});
    if (!reply || reply.errors || !reply.data) throw new ShopifyRefusal('Shopify could not answer this request. Try again in a minute.');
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

/** Sets only the values the approved fix gives. Returns the values Shopify now holds. */
async function updateSeo(gql, found, change) {
  const seo = {};
  if (oneLine(change.title)) seo.title = oneLine(change.title).slice(0, 255);
  if (oneLine(change.description)) seo.description = oneLine(change.description).slice(0, 320);
  if (!seo.title && !seo.description) throw new ShopifyRefusal('This fix has no new title or description to send.');
  if (found.kind === 'product') {
    const data = await gql('mutation($product: ProductUpdateInput!) { productUpdate(product: $product) { product { id seo { title description } } userErrors { field message } } }',
      {product: {id: found.id, seo}});
    return refused(data.productUpdate).product.seo;
  }
  if (found.kind === 'collection') {
    const data = await gql('mutation($collection: CollectionUpdateInput!) { collectionUpdate(collection: $collection) { collection { id seo { title description } } userErrors { field message } } }',
      {collection: {id: found.id, seo}});
    return refused(data.collectionUpdate).collection.seo;
  }
  // Pages keep their search title and description in the "global" metafields Shopify's admin edits.
  const data = await gql('mutation($fields: [MetafieldsSetInput!]!) { metafieldsSet(metafields: $fields) { metafields { key value } userErrors { field message } } }',
    {fields: seoMetafields(found.id, seo)});
  const saved = refused(data.metafieldsSet).metafields || [];
  const value = key => (saved.find(m => m.key === key) || {}).value;
  return {title: value('title_tag') || found.seo.title, description: value('description_tag') || found.seo.description};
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

async function publish(gql, id) {
  const data = await gql('mutation($id: ID!, $article: ArticleUpdateInput!) { articleUpdate(id: $id, article: $article) { article { id handle isPublished blog { handle } } userErrors { field message } } }',
    {id, article: {isPublished: true}});
  return refused(data.articleUpdate).article;
}

module.exports = {VERSION, ShopifyRefusal, client, target, resolve, updateSeo, blogs, toHtml, createDraft, publish};
