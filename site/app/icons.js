/* Citebase dashboard icons: one thin-line set (24px grid, 1.5px stroke), built as inline SVG with CB.s.
   No markup strings are parsed: every shape below is a tag name and its attributes.
   Names not in this map fall back to the shared sprite (assets/icons.svg), which uses the same stroke. */
(function () {
  'use strict';
  var CB = window.CB = window.CB || {};
  var SHAPES = {
    chev: [['path',{d:'M9 6l6 6-6 6'}]],
    updown: [['path',{d:'M8 10l4-4 4 4M8 14l4 4 4-4'}]],
    trend: [['path',{d:'M3 17l6-6 4 4 8-8M15 7h6v6'}]],
    clock: [['circle',{cx:'12',cy:'12',r:'9'}],['path',{d:'M12 7v5l3 2'}]],
    send: [['path',{d:'M21 3L10 14M21 3l-7 18-4-7-7-4z'}]],
    eye: [['path',{d:'M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z'}],['circle',{cx:'12',cy:'12',r:'3'}]],
    user: [['circle',{cx:'12',cy:'8',r:'4'}],['path',{d:'M4 21c.8-4 4-6 8-6s7.2 2 8 6'}]],
    bolt: [['path',{d:'M13 2L5 13h6l-1 9 8-11h-6z'}]],
    home: [['path',{d:'M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z'}]],
    spark: [['path',{d:'M12 3l2.2 5.6L20 11l-5.8 2.4L12 19l-2.2-5.6L4 11l5.8-2.4z'}]],
    search: [['circle',{cx:'11',cy:'11',r:'7'}],['path',{d:'M20 20l-4-4'}]],
    wrench: [['path',{d:'M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.6 2.6-2.4-.6-.6-2.4z'}]],
    mail: [['rect',{x:'3',y:'5',width:'18',height:'14',rx:'2'}],['path',{d:'M3 7l9 6 9-6'}]],
    chart: [['path',{d:'M4 20V11M10 20V5M16 20v-7M21 20H3'}]],
    gear: [['circle',{cx:'12',cy:'12',r:'3'}],['path',{d:'M12 2v3M12 19v3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M2 12h3M19 12h3M4.9 19.1L7 17M17 7l2.1-2.1'}]],
    grid: [['rect',{x:'3',y:'3',width:'7',height:'7',rx:'1.5'}],['rect',{x:'14',y:'3',width:'7',height:'7',rx:'1.5'}],['rect',{x:'3',y:'14',width:'7',height:'7',rx:'1.5'}],['rect',{x:'14',y:'14',width:'7',height:'7',rx:'1.5'}]],
    more: [['circle',{cx:'5',cy:'12',r:'1.2'}],['circle',{cx:'12',cy:'12',r:'1.2'}],['circle',{cx:'19',cy:'12',r:'1.2'}]],
    check: [['path',{d:'M5 12.5l4.5 4.5L19 7.5'}]],
    alert: [['path',{d:'M12 8v5M12 16.5v.5'}],['circle',{cx:'12',cy:'12',r:'9'}]],
    plug: [['path',{d:'M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4'}]],
    back: [['path',{d:'M19 12H5M11 6l-6 6 6 6'}]],
    arrow: [['path',{d:'M5 12h14M13 6l6 6-6 6'}]],
    x: [['path',{d:'M6 6l12 12M18 6L6 18'}]],
    copy: [['rect',{x:'8',y:'8',width:'12',height:'12',rx:'2'}],['path',{d:'M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3'}]],
    down: [['path',{d:'M12 4v11M7 10l5 5 5-5M5 20h14'}]],
    ext: [['path',{d:'M9 6h9v9M18 6L6 18'}]],
    out: [['path',{d:'M15 4h4a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-4M10 17l5-5-5-5M15 12H4'}]],
    shield: [['path',{d:'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z'}],['path',{d:'M9 12l2 2 4-4'}]],
    globe: [['circle',{cx:'12',cy:'12',r:'9'}],['path',{d:'M3 12h18M12 3c2.5 2.5 3.8 5.5 3.8 9s-1.3 6.5-3.8 9c-2.5-2.5-3.8-5.5-3.8-9S9.5 5.5 12 3z'}]],
    plus: [['path',{d:'M12 5v14M5 12h14'}]],
    users: [['circle',{cx:'9',cy:'8',r:'3.5'}],['path',{d:'M2.5 20c.8-3.5 3.4-5.5 6.5-5.5s5.7 2 6.5 5.5M16 4.5a3.5 3.5 0 0 1 0 7M18 14.5c2 .7 3.2 2.6 3.5 5.5'}]],
    chat: [['path',{d:'M4 5h16v11H9l-5 4z'}]],
    flag: [['path',{d:'M5 21V4M5 4h12l-2.5 4L17 12H5'}]],
    bulb: [['path',{d:'M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z'}]],
    inbox: [['path',{d:'M3 13l3-8h12l3 8v6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z'}],['path',{d:'M3 13h5l1 3h6l1-3h5'}]],
    share: [['path',{d:'M12 15V4M8 8l4-4 4 4M5 13v6a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-6'}]],
    asc: [['path',{d:'M7 14l5-5 5 5'}]],
    desc: [['path',{d:'M7 10l5 5 5-5'}]]
  };
  // Older sprite names used around the dashboard, mapped to this set so every menu and button matches.
  var ALIASES = { overview: 'home', answers: 'spark', site: 'wrench', outreach: 'mail', results: 'chart', setup: 'gear',
    portfolio: 'grid', 'arrow-right': 'arrow', refresh: 'reload', activity: 'clock', sliders: 'sliders' };
  SHAPES.reload = [['path', { d: 'M20 11a8 8 0 1 0-2.3 6.3' }], ['path', { d: 'M20 4v7h-7' }]];
  SHAPES.calendar = [['rect', { x: '3', y: '5', width: '18', height: '16', rx: '2' }], ['path', { d: 'M3 10h18M8 3v4M16 3v4' }]];
  SHAPES.sliders = [['path', { d: 'M4 7h9M17 7h3M4 17h3M11 17h9' }], ['circle', { cx: '15', cy: '7', r: '2' }], ['circle', { cx: '9', cy: '17', r: '2' }]];
  SHAPES.sun = [['circle', { cx: '12', cy: '12', r: '4' }], ['path', { d: 'M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4' }]];
  SHAPES.edit = [['path', { d: 'M4 20h4L19 9l-4-4L4 16z' }], ['path', { d: 'M13.5 6.5l4 4' }]];
  SHAPES.moon = [['path', { d: 'M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z' }]];

  function has(name) { return Object.prototype.hasOwnProperty.call(SHAPES, name); }
  function build(parent, shapes) {
    shapes.forEach(function (shape) {
      var el = CB.s(shape[0], shape[1]);
      if (shape[2]) build(el, shape[2]);
      parent.appendChild(el);
    });
    return parent;
  }
  // The one icon helper: CB.icon('home') or CB.icon('home', 'own-class'). Decorative: hidden from screen readers.
  CB.icon = function (name, cls) {
    var key = has(name) ? name : ALIASES[name];
    var attrs = { class: cls || 'ic', viewBox: '0 0 24 24', 'aria-hidden': 'true', focusable: 'false' };
    if (!has(key)) return CB.s('svg', attrs, CB.s('use', { href: '../assets/icons.svg#' + name }));
    attrs.fill = 'none'; attrs.stroke = 'currentColor'; attrs['stroke-width'] = '1.5';
    attrs['stroke-linecap'] = 'round'; attrs['stroke-linejoin'] = 'round';
    return build(CB.s('svg', attrs), SHAPES[key]);
  };
  CB.icon.has = function (name) { return has(name) || has(ALIASES[name]); };
  CB.icon.build = build;
})();
