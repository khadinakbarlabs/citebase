/* Brand marks used only to name a tool or a connection (AI tools, Google, Outlook, WordPress, …).
   One map, reused everywhere. Marks belong to their owners; Citebase is not affiliated with them.
   Built as inline SVG with CB.s from tag names and attributes: no markup strings are parsed.
   Needs icons.js (CB.icon.build). */
(function () {
  'use strict';
  var CB = window.CB = window.CB || {};
  var MARKS = {
    openai: [['path',{fill:'#0D0D0D',d:'M22.2819 9.8211a5.9847 5.9847 0 0 0-.5157-4.9108 6.0462 6.0462 0 0 0-6.5098-2.9A6.0651 6.0651 0 0 0 4.9807 4.1818a5.9847 5.9847 0 0 0-3.9977 2.9 6.0462 6.0462 0 0 0 .7427 7.0966 5.98 5.98 0 0 0 .511 4.9107 6.051 6.051 0 0 0 6.5146 2.9001A5.9847 5.9847 0 0 0 13.2599 24a6.0557 6.0557 0 0 0 5.7718-4.2058 5.9894 5.9894 0 0 0 3.9977-2.9001 6.0557 6.0557 0 0 0-.7475-7.0729zm-9.022 12.6081a4.4755 4.4755 0 0 1-2.8764-1.0408l.1419-.0804 4.7783-2.7582a.7948.7948 0 0 0 .3927-.6813v-6.7369l2.02 1.1686a.071.071 0 0 1 .038.052v5.5826a4.504 4.504 0 0 1-4.4945 4.4944zm-9.6607-4.1254a4.4708 4.4708 0 0 1-.5346-3.0137l.142.0852 4.783 2.7582a.7712.7712 0 0 0 .7806 0l5.8428-3.3685v2.3324a.0804.0804 0 0 1-.0332.0615L9.74 19.9502a4.4992 4.4992 0 0 1-6.1408-1.6464zM2.3408 7.8956a4.485 4.485 0 0 1 2.3655-1.9728V11.6a.7664.7664 0 0 0 .3879.6765l5.8144 3.3543-2.0201 1.1685a.0757.0757 0 0 1-.071 0l-4.8303-2.7865A4.504 4.504 0 0 1 2.3408 7.872zm16.5963 3.8558L13.1038 8.364 15.1192 7.2a.0757.0757 0 0 1 .071 0l4.8303 2.7913a4.4944 4.4944 0 0 1-.6765 8.1042v-5.6772a.79.79 0 0 0-.407-.667zm2.0107-3.0231l-.142-.0852-4.7735-2.7818a.7759.7759 0 0 0-.7854 0L9.409 9.2297V6.8974a.0662.0662 0 0 1 .0284-.0615l4.8303-2.7866a4.4992 4.4992 0 0 1 6.6802 4.66zM8.3065 12.863l-2.02-1.1638a.0804.0804 0 0 1-.038-.0567V6.0742a4.4992 4.4992 0 0 1 7.3757-3.4537l-.142.0805L8.704 5.459a.7948.7948 0 0 0-.3927.6813zm1.0976-2.3654l2.602-1.4998 2.6069 1.4998v2.9994l-2.5974 1.4997-2.6067-1.4997z'}]],
    gemini: [['path',{fill:'url(#gGem)',d:'M12 1.5c.7 5.9 4.6 9.8 10.5 10.5-5.9.7-9.8 4.6-10.5 10.5C11.3 16.6 7.4 12.7 1.5 12 7.4 11.3 11.3 7.4 12 1.5z'}]],
    perplexity: [['g',{fill:'none',stroke:'#20808D','stroke-width':'1.5','stroke-linejoin':'round'},[['path',{d:'M12 2v20M5.5 8.5h13v8h-13zM5.5 8.5L12 3l6.5 5.5M5.5 16.5V21l6.5-5.5 6.5 5.5v-4.5'}]]]],
    google: [['path',{fill:'#4285F4',d:'M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z'}],['path',{fill:'#34A853',d:'M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z'}],['path',{fill:'#FBBC05',d:'M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z'}],['path',{fill:'#EA4335',d:'M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z'}]],
    gsc: [['rect',{x:'2.5',y:'3.5',width:'19',height:'17',rx:'3.5',fill:'#4285F4'}],['rect',{x:'2.5',y:'3.5',width:'19',height:'5',rx:'2.5',fill:'#1A56C4'}],['circle',{cx:'11',cy:'13.8',r:'3',fill:'none',stroke:'#fff','stroke-width':'1.7'}],['path',{d:'M13.3 16.1l2.7 2.6',stroke:'#fff','stroke-width':'1.7','stroke-linecap':'round'}]],
    ga4: [['rect',{x:'15.5',y:'3',width:'5.5',height:'18',rx:'2.75',fill:'#F9AB00'}],['rect',{x:'9.25',y:'9',width:'5.5',height:'12',rx:'2.75',fill:'#E37400'}],['circle',{cx:'5.75',cy:'18.25',r:'2.75',fill:'#E37400'}]],
    gbp: [['path',{fill:'#4285F4',d:'M4 10.5h16V19a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 19z'}],['path',{fill:'#8AB4F8',d:'M2.5 9l1.8-5.5h15.4L21.5 9a3.17 3.17 0 0 1-6.33 0 3.17 3.17 0 0 1-6.34 0A3.17 3.17 0 0 1 2.5 9z'}],['circle',{cx:'15.5',cy:'15.5',r:'2.3',fill:'#fff'}]],
    gmail: [['path',{fill:'#4285F4',d:'M2 18V7.5l4 3V19.5H3.5A1.5 1.5 0 0 1 2 18z'}],['path',{fill:'#34A853',d:'M18 19.5v-9l4-3V18a1.5 1.5 0 0 1-1.5 1.5z'}],['path',{fill:'#EA4335',d:'M6 10.5v-5l6 4.5 6-4.5v5L12 15z'}],['path',{fill:'#FBBC04',d:'M18 5.5l.900-.700C20.2 3.8 22 4.8 22 6.4V7.5l-4 3z'}],['path',{fill:'#C5221F',d:'M6 5.5v5l-4-3V6.4c0-1.6 1.8-2.6 3.1-1.6z'}]],
    docs: [['path',{fill:'#4285F4',d:'M6 2h8l5 5v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z'}],['path',{fill:'#A1C2FA',d:'M14 2l5 5h-5z'}],['path',{d:'M8 12h8M8 15h8M8 18h5',stroke:'#fff','stroke-width':'1.4'}]],
    sheets: [['path',{fill:'#0F9D58',d:'M6 2h8l5 5v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z'}],['path',{fill:'#87CEAC',d:'M14 2l5 5h-5z'}],['path',{d:'M8 11.5h8v6.5H8zM8 14.75h8M12 11.5V18',stroke:'#fff','stroke-width':'1.3',fill:'none'}]],
    outlook: [['path',{fill:'#28A8EA',d:'M13 7h8a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1h-8z'}],['path',{d:'M13.5 9l4.25 3.2L22 9',stroke:'#fff','stroke-width':'1.1',fill:'none'}],['rect',{x:'2',y:'5',width:'12',height:'14',rx:'2',fill:'#0078D4'}],['ellipse',{cx:'8',cy:'12',rx:'2.9',ry:'3.5',fill:'none',stroke:'#fff','stroke-width':'1.7'}]],
    wp: [['circle',{cx:'12',cy:'12',r:'10',fill:'#21759B'}],['path',{d:'M5.8 8.8l3.1 8.7L11.8 9.5l3.1 8 2.9-8.7M4.8 8.8h3.4M10 8.8h3.6M16 8.8h3.2',stroke:'#fff','stroke-width':'1.5',fill:'none','stroke-linejoin':'round','stroke-linecap':'round'}]],
    github: [['path',{fill:'#181717',d:'M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12'}]],
    shopify: [['path',{fill:'#95BF47',d:'M5.5 7.2L7 3.7l8.8-1.2 3.2 3.3 1 14.2-13.5 2.5z'}],['path',{fill:'#5E8E3E',d:'M15.8 2.5l3.2 3.3 1 14.2-4.2.800z'}],['path',{d:'M13.3 9.3c-1.7-.800-3.4 0-3.4 1.5 0 2 3 1.8 3 3.6 0 1.3-1.9 1.7-3.4.600',stroke:'#fff','stroke-width':'1.5',fill:'none','stroke-linecap':'round'}]],
    webflow: [['path',{fill:'#146EF5',d:'M1.5 7H6l2 6 2.5-6H14l2 6 2-6h4.5L18 17h-3.8l-2-5.4L9.8 17H6z'}]],
    indexnow: [['path',{d:'M13 2L5 13h6l-1 9 8-11h-6z',fill:'none',stroke:'#3C3C4A','stroke-width':'1.5','stroke-linejoin':'round','stroke-linecap':'round'}]],
    bing: [['path',{fill:'#008373',d:'M6 2l4 1.4v12.3l5.3-3.1-2.6-1.2-1.6-4.1 8.1 2.9v4.3L10 20.6l-4-2.3z'}]],
    cf: [['path',{fill:'#F38020',d:'M17.8 18.5H6A4.2 4.2 0 0 1 5.3 10.2a6.2 6.2 0 0 1 11.9-1 4.7 4.7 0 0 1 .600 9.3z'}],['path',{fill:'#FAAD3F',d:'M17.8 18.5h-3.3l1.4-5.2a3 3 0 0 1 4 .400 4.7 4.7 0 0 1-2.1 4.8z'}]],
    slack: [['rect',{x:'8.5',y:'2',width:'3',height:'8',rx:'1.5',fill:'#36C5F0'}],['rect',{x:'2',y:'8.5',width:'5',height:'3',rx:'1.5',fill:'#36C5F0'}],['rect',{x:'14',y:'8.5',width:'8',height:'3',rx:'1.5',fill:'#2EB67D'}],['rect',{x:'12.5',y:'2',width:'3',height:'5',rx:'1.5',fill:'#2EB67D'}],['rect',{x:'12.5',y:'14',width:'3',height:'8',rx:'1.5',fill:'#ECB22E'}],['rect',{x:'17',y:'12.5',width:'5',height:'3',rx:'1.5',fill:'#ECB22E'}],['rect',{x:'2',y:'12.5',width:'8',height:'3',rx:'1.5',fill:'#E01E5A'}],['rect',{x:'8.5',y:'17',width:'3',height:'5',rx:'1.5',fill:'#E01E5A'}]],
    apify: [['path',{fill:'#97D700',d:'M2.5 19.5L7.2 5.3l4.3 6.9z'}],['path',{fill:'#71C5E8',d:'M12.2 3.5l4.6 1.9-3.3 6.5-3.9-6.2z'}],['path',{fill:'#FF9013',d:'M21.5 19.5l-8.2-6.2 4.3-7.2z'}]],
    claude: [['g',{stroke:'#D97757','stroke-width':'2.3','stroke-linecap':'round'},[['path',{d:'M12 3v18M3 12h18M5.6 5.6l12.8 12.8M18.4 5.6L5.6 18.4'}]]]]
  };
  // Dashboard names (AI tool keys, connection card keys, older sprite names) mapped to a mark.
  var FOR = { chatgpt: 'openai', 'google-aio': 'google', 'google-aimode': 'google', aio: 'google',
    'logo-google': 'google', 'logo-gsc': 'gsc', 'logo-ga': 'ga4', analytics: 'ga4', wordpress: 'wp', cloudflare: 'cf',
    replies: 'gmail', copilot: 'bing' };
  // Tools the dashboard names that have no mark here yet show a plain letter tile instead.
  var LETTERS = { grok: 'G', deepseek: 'D' };
  var gradientReady = false;
  function key(id) { return Object.prototype.hasOwnProperty.call(MARKS, id) ? id : FOR[id]; }
  // The Gemini mark uses one shared colour blend, added to the page once.
  function gradient() {
    if (gradientReady || !document.body) return;
    gradientReady = true;
    var stop = function (offset, colour) { return CB.s('stop', { offset: offset, 'stop-color': colour }); };
    document.body.appendChild(CB.s('svg', { class: 'logo-defs', width: '0', height: '0', 'aria-hidden': 'true', focusable: 'false' },
      CB.s('defs', {}, CB.s('linearGradient', { id: 'gGem', x1: '0', y1: '1', x2: '1', y2: '0' },
        stop('0', '#4285F4'), stop('.55', '#9B72CB'), stop('1', '#D96570')))));
  }
  CB.logos = MARKS;
  CB.logo = function (id, size, cls) {
    var k = key(id);
    if (!k) return null;
    if (k === 'gemini') gradient();
    size = String(size || 18);
    return CB.icon.build(CB.s('svg', { class: 'lg' + (cls ? ' ' + cls : ''), width: size, height: size, viewBox: '0 0 24 24', 'aria-hidden': 'true', focusable: 'false' }), MARKS[k]);
  };
  CB.logo.has = function (id) { return !!key(id); };
  // A small white tile with the mark inside, so dark marks stay readable on the dark theme.
  // size: 'sm' (24px), '' (32px) or 'xl' (40px). Unknown tools get a letter.
  CB.logoTile = function (id, size) {
    var mark = CB.logo(id, size === 'sm' ? 14 : size === 'xl' ? 22 : 18);
    var letter = LETTERS[id];
    if (!mark && !letter) return null;
    return CB.h('span', { class: 'lt' + (size ? ' ' + size : '') + (mark ? '' : ' lt-letter'), 'aria-hidden': 'true' }, mark || letter);
  };
})();
