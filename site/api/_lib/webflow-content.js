'use strict';
// Pure helpers for the Webflow connection: site and page matching, article checks,
// Markdown to safe HTML, and Webflow CMS field mapping. No network, no storage.
const crypto=require('node:crypto');

const hostOf=value=>{
 if(typeof value!=='string'||!value.trim())return '';
 try{return new URL(value.includes('://')?value:'https://'+value).hostname.toLowerCase().replace(/^www\./,'');}catch{return '';}
};

// Sites the token can open whose custom domain (or webflow.io address) is the project website.
function matchSites(sites,website){
 const want=hostOf(website);
 const view=s=>{
  const domains=(Array.isArray(s.customDomains)?s.customDomains:[]).map(d=>hostOf(d?.url)).filter(Boolean);
  if(typeof s.shortName==='string'&&s.shortName)domains.push(s.shortName.toLowerCase()+'.webflow.io');
  return {id:String(s.id||''),label:String(s.displayName||s.shortName||s.id||'').slice(0,120),domains};
 };
 const all=(Array.isArray(sites)?sites:[]).filter(s=>s&&/^[a-f0-9]{24}$/.test(String(s.id))).map(view);
 const choices=want?all.filter(s=>s.domains.includes(want)):[];
 return {website:want,choices,others:all.filter(s=>!choices.includes(s)).map(s=>s.label).slice(0,10)};
}

// The Webflow page whose published path is the path of an approved fix's page URL.
function pagePath(url,website){
 let parsed;
 try{parsed=new URL(url);}catch{return null;}
 if(!['http:','https:'].includes(parsed.protocol)||hostOf(parsed.hostname)!==hostOf(website))return null;
 let path;
 try{path=decodeURIComponent(parsed.pathname).replace(/\/+$/,'');}catch{return null;}
 return path||'/';
}
function findPage(pages,url,website){
 const path=pagePath(url,website);
 if(!path)return null;
 return (Array.isArray(pages)?pages:[]).find(p=>p&&!p.collectionId&&!p.draft&&!p.archived&&
  ((p.publishedPath||'').replace(/\/+$/,'')||'/')===path)||null;
}

// Approved Citebase fixes that change a page title or description on this website.
function approvedFixes(actions,website){
 return (Array.isArray(actions)?actions:[]).filter(a=>a&&a.status==='approved'&&Number.isInteger(a.approval_revision)&&
  (a.after_title||a.after_description)&&pagePath(a.page_url,website)).map(a=>({id:a.id,title:a.title,page_url:a.page_url,
  revision:a.revision,approval_revision:a.approval_revision,before_title:a.before_title||'',after_title:a.after_title||'',
  before_description:a.before_description||'',after_description:a.after_description||''}));
}
const PAGE_FIELDS=[
 {key:'search_title',kind:'title',part:'seo',name:'title',label:'Search title'},
 {key:'shared_title',kind:'title',part:'openGraph',name:'title',label:'Title when the page is shared',optional:true},
 {key:'search_description',kind:'description',part:'seo',name:'description',label:'Search description'},
 {key:'shared_description',kind:'description',part:'openGraph',name:'description',label:'Description when the page is shared',optional:true}];
const pageWords=(page,f)=>{const {part,name}=PAGE_FIELDS.find(p=>p.key===f.key);const text=page?.[part]?.[name];return typeof text==='string'?text:'';};
// What an approved fix would write. Words for sharing follow the search words by themselves, unless the page has its own.
function pageFields(fix,page){
 return PAGE_FIELDS.filter(f=>fix['after_'+f.kind]&&!(f.optional&&(page.openGraph?.[f.name+'Copied']!==false||!pageWords(page,f))))
  .map(({key,kind,label,optional})=>({key,kind,label,...(optional?{optional}:{}),now:pageWords(page,{key}),next:fix['after_'+kind]}));
}
// The settings to save: only the words that change.
function pageSettings(fields){
 const body={};
 for(const f of fields){
  const {part,name}=PAGE_FIELDS.find(p=>p.key===f.key);
  body[part]={...body[part],[name]:f.next,...(part==='openGraph'?{[name+'Copied']:false}:{})};
 }
 return body;
}

/* ---------- articles ---------- */
const LIMITS={title:256,slug:120,body:100000,seo_title:120,seo_description:320,summary:500};
function slugify(text){
 return String(text||'').normalize('NFKD').replace(/[̀-ͯ]/g,'').toLowerCase()
  .replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').slice(0,LIMITS.slug).replace(/-+$/,'');
}
// Validates a pasted article draft. Returns a clean copy or a plain message to show.
function cleanArticle(input){
 if(!input||typeof input!=='object'||Array.isArray(input))return {error:'Paste the article first.'};
 if(Object.keys(input).some(k=>!Object.hasOwn(LIMITS,k)))return {error:'Check the article fields.'};
 const out={};
 for(const [k,max] of Object.entries(LIMITS)){
  const v=input[k]==null?'':input[k];
  if(typeof v!=='string')return {error:'Check the article fields.'};
  if(v.length>max)return {error:'The '+k.replace('_',' ')+' is too long (limit '+max+' characters).'};
  out[k]=k==='body'?v.replace(/\r\n?/g,'\n').trim():v.replace(/\s+/g,' ').trim();
 }
 if(!out.title||!out.body)return {error:'Give the article a title and some text.'};
 out.slug=slugify(out.slug||out.title);
 if(!out.slug)return {error:'Choose a web address (slug) with letters or numbers.'};
 return {article:out};
}
const versionOf=a=>crypto.createHash('sha256').update(JSON.stringify(Object.keys(LIMITS).map(k=>a[k]||''))).digest('hex').slice(0,32);

const escapeHtml=s=>String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
function inline(text){
 let html=escapeHtml(text);
 html=html.replace(/\[([^\][]{1,300})\]\((https?:\/\/[^\s)"]{1,2000})\)/g,(_,label,href)=>'<a href="'+href+'">'+label+'</a>');
 html=html.replace(/\*\*([^*]+)\*\*/g,(_,t)=>'<strong>'+t+'</strong>').replace(/(^|[^*])\*([^*]+)\*/g,(_,a,t)=>a+'<em>'+t+'</em>');
 return html;
}
// A small, safe Markdown subset: headings, paragraphs, lists, quotes, bold, italic and links. All text is escaped.
function markdownToHtml(markdown){
 const out=[];let list=null,para=[];
 const flushPara=()=>{if(para.length){out.push('<p>'+inline(para.join(' '))+'</p>');para=[];}};
 const flushList=()=>{if(list){out.push('<'+list.tag+'>'+list.items.map(i=>'<li>'+inline(i)+'</li>').join('')+'</'+list.tag+'>');list=null;}};
 for(const raw of String(markdown||'').split('\n')){
  const line=raw.trim();
  let m;
  if(!line){flushPara();flushList();continue;}
  if((m=/^(#{1,6})\s+(.*)$/.exec(line))){flushPara();flushList();const n=Math.max(2,m[1].length);out.push('<h'+n+'>'+inline(m[2])+'</h'+n+'>');continue;}
  if((m=/^[-*+]\s+(.*)$/.exec(line))||(m=/^\d+[.)]\s+(.*)$/.exec(line))){
   flushPara();const tag=/^\d/.test(line)?'ol':'ul';
   if(list&&list.tag!==tag)flushList();
   if(!list)list={tag,items:[]};
   list.items.push(m[1]);continue;
  }
  if((m=/^>\s?(.*)$/.exec(line))){flushPara();flushList();out.push('<blockquote>'+inline(m[1])+'</blockquote>');continue;}
  flushList();para.push(line);
 }
 flushPara();flushList();
 return out.join('\n');
}

// Maps an approved article onto the chosen collection's fields. Webflow requires name and slug.
const RICH_PREFER=['post-body','body','content','article-body','post-content','rich-text'];
const NAMES={summary:['post-summary','summary','excerpt','description','intro'],
 seo_title:['seo-title','meta-title','title-tag'],seo_description:['seo-description','meta-description']};
function mapFields(collection,article){
 const fields=Array.isArray(collection?.fields)?collection.fields.filter(f=>f&&typeof f.slug==='string'):[];
 const rich=fields.filter(f=>f.type==='RichText');
 const body=RICH_PREFER.map(s=>rich.find(f=>f.slug===s)).find(Boolean)||rich[0];
 if(!body)return {error:'This collection has no rich text field for the article body. Choose your blog collection.'};
 const fieldData={name:article.title,slug:article.slug,[body.slug]:markdownToHtml(article.body)};
 const used=new Set(['name','slug',body.slug]);
 for(const [key,slugs] of Object.entries(NAMES)){
  const value=key==='summary'?article.summary||article.seo_description:article[key];
  const field=slugs.map(s=>fields.find(f=>f.slug===s&&['PlainText','RichText'].includes(f.type)&&!used.has(f.slug))).find(Boolean);
  if(field&&value){fieldData[field.slug]=field.type==='RichText'?'<p>'+escapeHtml(value)+'</p>':value;used.add(field.slug);}
 }
 const missing=fields.filter(f=>f.isRequired&&!used.has(f.slug)).map(f=>f.displayName||f.slug);
 if(missing.length)return {error:'This collection needs fields Citebase cannot fill: '+missing.slice(0,5).join(', ')+'. Choose another collection, or make those fields optional in Webflow.'};
 return {fieldData,bodyField:body.slug};
}
function blogCollections(collections){
 return (Array.isArray(collections)?collections:[]).filter(c=>c&&/^[a-f0-9]{24}$/.test(String(c.id)))
  .map(c=>({id:c.id,label:String(c.displayName||c.slug||c.id).slice(0,120)}));
}

module.exports={hostOf,matchSites,pagePath,findPage,approvedFixes,pageWords,pageFields,pageSettings,slugify,cleanArticle,versionOf,markdownToHtml,mapFields,blogCollections};
