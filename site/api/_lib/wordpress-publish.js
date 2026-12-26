'use strict';
// Pure helpers for the WordPress connection (site/api/wordpress.js). No network here.
// Requests go to the customer's own site REST API (/wp-json/wp/v2/...), signed in with an application password.
const crypto=require('node:crypto');

const LIMITS={title:300,slug:200,excerpt:2000,content:400000,term:80,terms:20};
// Post meta that SEO tools expose through the REST API on some sites. Citebase writes only keys the site already returns.
const SEO_TITLE_KEYS=['jetpack_seo_html_title','rank_math_title','_yoast_wpseo_title'];
const SEO_DESCRIPTION_KEYS=['advanced_seo_description','rank_math_description','_yoast_wpseo_metadesc'];

// "https://www.Example.com/blog/" -> "example.com". Returns '' for anything unusable.
function siteHost(value){
 if(typeof value!=='string'||!value.trim()||value.length>2000)return '';
 try{
  const url=new URL(value.includes('://')?value.trim():'https://'+value.trim());
  if(!['http:','https:'].includes(url.protocol))return '';
  return url.hostname.toLowerCase().replace(/^www\./,'').replace(/\.$/,'');
 }catch{return '';}
}
function sameSite(projectSite,blogUrl){
 const a=siteHost(projectSite),b=siteHost(blogUrl);
 return Boolean(a&&b&&a===b);
}
// Compare two page addresses ignoring scheme, www, trailing slash, query and fragment.
function samePage(a,b){
 const norm=value=>{
  try{const url=new URL(value);return siteHost(value)+(url.pathname.replace(/\/+$/,'')||'/');}catch{return null;}
 };
 const x=norm(a),y=norm(b);
 return Boolean(x&&y&&x===y);
}
// The last path segment of a page URL, as WordPress stores it. '' for the home page.
function slugFromUrl(value){
 try{
  const parts=new URL(value).pathname.split('/').filter(Boolean);
  return parts.length?decodeURIComponent(parts[parts.length-1]).toLowerCase():'';
 }catch{return '';}
}

const text=(value,max)=>typeof value==='string'&&value.length<=max&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value);
// Basic cleanup before WordPress applies its own filtering: drop scripts, embedded frames, inline handlers and javascript: links.
function cleanHtml(html){
 return html
  .replace(/<(script|style|iframe|object|embed)\b[\s\S]*?<\/\1\s*>/gi,'')
  .replace(/<(script|style|iframe|object|embed)\b[^>]*\/?>/gi,'')
  .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi,'')
  .replace(/(href|src)\s*=\s*("|')\s*javascript:[^"']*\2/gi,(match,name)=>name+'="#"');
}
function terms(value){
 if(value===undefined)return [];
 if(!Array.isArray(value)||value.length>LIMITS.terms)return null;
 const list=value.map(v=>typeof v==='string'?v.trim():'');
 if(list.some(v=>!v||!text(v,LIMITS.term)||v.includes(',')))return null;
 return [...new Set(list)];
}
// Validates one draft from the dashboard. Returns {draft} or {error} in plain words.
function checkDraft(input){
 if(!input||typeof input!=='object'||Array.isArray(input))return {error:'Fill in the draft first.'};
 const allowed=['type','title','slug','content','excerpt','categories','tags'];
 if(Object.keys(input).some(k=>!allowed.includes(k)))return {error:'This draft has fields WordPress does not take.'};
 const type=input.type===undefined?'post':input.type;
 if(!['post','page'].includes(type))return {error:'Choose a post or a page.'};
 const title=typeof input.title==='string'?input.title.trim():'';
 if(!title||!text(title,LIMITS.title))return {error:'Add a title (up to 300 characters).'};
 const content=typeof input.content==='string'?input.content.trim():'';
 if(!content||content.length>LIMITS.content)return {error:'Add the page text (up to 400,000 characters).'};
 const slug=input.slug===undefined||input.slug===''?'':String(input.slug).trim().toLowerCase();
 if(slug&&(!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)||slug.length>LIMITS.slug))return {error:'Use lowercase letters, numbers and dashes for the web address ending, for example best-payroll-app.'};
 const excerpt=input.excerpt===undefined?'':typeof input.excerpt==='string'?input.excerpt.trim():null;
 if(excerpt===null||!text(excerpt,LIMITS.excerpt))return {error:'Keep the summary under 2,000 characters.'};
 const categories=terms(input.categories),tags=terms(input.tags);
 if(!categories||!tags)return {error:'List up to 20 categories and 20 tags, without commas inside a name.'};
 if(type==='page'&&(categories.length||tags.length))return {error:'WordPress pages have no categories or tags. Remove them or send this as a post.'};
 return {draft:{type,title,slug,content:cleanHtml(content),excerpt,categories,tags}};
}
// Fields for POST /wp/v2/posts or /wp/v2/pages. Always a draft: nothing goes live here.
// `terms` holds the category and tag ids already looked up on the site ({categories:[1],tags:[2,3]}).
function draftRequest(draft,terms={}){
 const body={status:'draft',title:draft.title,content:draft.content};
 if(draft.slug)body.slug=draft.slug;
 if(draft.excerpt)body.excerpt=draft.excerpt;
 if(draft.type==='post'&&terms.categories?.length)body.categories=terms.categories;
 if(draft.type==='post'&&terms.tags?.length)body.tags=terms.tags;
 return body;
}
// The REST path for a draft type: 'post' -> 'posts', 'page' -> 'pages'.
const restType=type=>type==='page'?'pages':'posts';
// WordPress returns term names HTML-escaped ("Tips &amp; Tricks"). True when a term is the named one.
function sameTerm(term,name){
 if(!term||!Number.isInteger(term.id)||typeof term.name!=='string')return false;
 const plain=term.name.replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&#0?39;/g,"'");
 return plain.trim().toLowerCase()===name.trim().toLowerCase();
}
const fingerprint=value=>crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0,32);

// Only an approved title or description fix with a page address can be sent. Returns '' or what is wrong.
function checkFix(action){
 if(!action||action.status!=='approved'||!Number.isInteger(action.approval_revision))return 'Approve this fix in To do first.';
 if(!action.page_url||!(action.after_title||action.after_description))return 'This fix has no page address or new title or description to send.';
 return '';
}
const raw=value=>typeof value==='string'?value:typeof value?.raw==='string'?value.raw:typeof value?.rendered==='string'?value.rendered:undefined;
const metaOf=current=>current?.meta&&typeof current.meta==='object'&&!Array.isArray(current.meta)?current.meta:{};
// The words one field of a post holds now, exactly as WordPress keeps them. undefined when the site does not say.
function fieldNow(current,field){
 if(field.key==='headline')return raw(current?.title);
 if(field.key==='summary')return raw(current?.excerpt);
 return raw(metaOf(current)[field.meta]);
}
// What an approved fix can change on one post or page. `current` is the edit-context post. Search fields only where the
// site already exposes them. The headline and the summary are seen by visitors, so they are optional: a person ticks them.
function fixFields(action,current){
 const meta=metaOf(current),notes=[],fields=[];
 const add=(key,kind,label,next,more)=>{const field={key,kind,label,next,...more};fields.push({...field,now:fieldNow(current,field)??''});};
 if(action.after_title){
  const key=SEO_TITLE_KEYS.find(k=>Object.hasOwn(meta,k));
  if(key)add('search_title','title','Search title',action.after_title,{meta:key});
  else notes.push('Your site does not let apps change the search title. Tick the headline to change that, or paste the new title into your SEO plugin by hand.');
  add('headline','title','Headline visitors see',action.after_title,{optional:true});
 }
 if(action.after_description){
  const key=SEO_DESCRIPTION_KEYS.find(k=>Object.hasOwn(meta,k)),summary=Object.hasOwn(current,'excerpt');
  if(key)add('search_description','description','Search description',action.after_description,{meta:key});
  else notes.push('Your site does not let apps change the search description. '+(summary?'Tick the summary to change that, or paste':'Paste')+' the new description into your SEO plugin by hand.');
  if(summary)add('summary','description','Summary (excerpt)',action.after_description,{optional:true});
 }
 return {fields,notes};
}
// What search engines show for this post now, as far as the site says. An SEO plugin's own template ("%title%") says nothing.
function shownNow(current){
 const meta=metaOf(current),head=current?.yoast_head_json||{};
 const own=keys=>keys.map(k=>raw(meta[k])).find(Boolean),plain=value=>typeof value==='string'&&!/%\w+%/.test(value)?value:undefined;
 return {title:plain(own(SEO_TITLE_KEYS)||head.title||raw(current?.title)),description:plain(own(SEO_DESCRIPTION_KEYS)||head.description)};
}
// The wp/v2 update that writes these fields and nothing else.
function fixBody(fields){
 const body={},meta={};
 for(const field of fields){
  if(field.key==='headline')body.title=field.next;
  else if(field.key==='summary')body.excerpt=field.next;
  else meta[field.meta]=field.next;
 }
 if(Object.keys(meta).length)body.meta=meta;
 return body;
}
module.exports={siteHost,sameSite,samePage,slugFromUrl,cleanHtml,checkDraft,draftRequest,restType,sameTerm,fingerprint,checkFix,fixFields,fixBody,fieldNow,shownNow};
