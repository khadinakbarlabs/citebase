'use strict';
// A small page for tests without a browser: enough for the forms, lists, cards and windows of site/app.
class El {
  constructor(tag) {
    this.tag = tag; this.children = []; this.attrs = {}; this.listeners = {}; this.dataset = {};
    this.parentNode = null; this.hidden = false; this.disabled = false; this.checked = false; this._value = '';
  }
  get firstChild() { return this.children[0] || null; }
  get lastElementChild() { return this.children[this.children.length - 1] || null; }
  get childElementCount() { return this.children.length; }
  get textContent() { return (this._text || '') + this.children.map(c => c.textContent).join(''); }
  set textContent(v) { this.children = []; this._text = String(v); }
  get value() {
    if (this.tag !== 'select' || this._valueSet) return this._value;
    const options = this.children.filter(c => c.tag === 'option');
    const picked = options.find(o => o.selected) || options[0];
    return picked ? picked.attrs.value : '';
  }
  set value(v) { this._value = String(v); this._valueSet = true; }
  appendChild(node) { if (node.parentNode) node.parentNode.removeChild(node); node.parentNode = this; this.children.push(node); return node; }
  append(...nodes) { nodes.forEach(n => this.appendChild(typeof n === 'string' ? text(n) : n)); }
  removeChild(node) { this.children = this.children.filter(c => c !== node); node.parentNode = null; return node; }
  insertBefore(node, next) { const at = this.children.indexOf(next); node.parentNode = this; this.children.splice(at < 0 ? this.children.length : at, 0, node); return node; }
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
  replaceChildren(...nodes) { this.children.slice().forEach(c => this.removeChild(c)); this.append(...nodes); }
  setAttribute(k, v) {
    this.attrs[k] = String(v);
    if (k === 'checked') this.checked = true;
    if (k === 'selected') this.selected = true;
    if (k === 'readonly') this.readOnly = true;
    if (k === 'value') this._value = String(v);
  }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  removeAttribute(k) { delete this.attrs[k]; }
  addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); }
  async fire(type) {
    const event = {currentTarget: this, target: this, preventDefault() {}};
    for (const fn of [...(this.listeners[type] || []), ...(this['on' + type] ? [this['on' + type]] : [])]) await fn(event);
  }
  get classList() {
    const names = () => (this.attrs.class || '').split(' ').filter(Boolean);
    return {contains: name => names().includes(name), add: name => { this.classList.toggle(name, true); },
      toggle: (name, on) => { this.attrs.class = [...names().filter(n => n !== name), ...(on ? [name] : [])].join(' '); }};
  }
  reportValidity() { return true; }
  closest() { return null; }
  focus() {}
}
function text(value) { const node = new El('#text'); node._text = String(value); return node; }
const all = root => [root, ...root.children.flatMap(all)];
// Prefer the innermost match: a wrapper holding only one button has the same text.
const byText = (root, value) => all(root).filter(n => n.tag !== '#text' && n.textContent === value).pop();
const byLabel = (root, label) => all(root).find(n => n.attrs['aria-label'] === label);
const settle = async () => { for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve)); };

function setAttrs(el, attrs) {
  Object.keys(attrs || {}).forEach(k => {
    const v = attrs[k];
    if (v == null || v === false) return;
    if (k === 'text') el.textContent = v;
    else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  });
}
function add(el, kid) {
  if (kid == null || kid === false) return;
  if (Array.isArray(kid)) { kid.forEach(k => add(el, k)); return; }
  el.appendChild(typeof kid === 'string' || typeof kid === 'number' ? text(kid) : kid);
}
// The page's own h(tag, attributes, ...children).
const h = (tag, attrs, ...kids) => { const el = new El(tag); setAttrs(el, attrs); kids.forEach(k => add(el, k)); return el; };
// A window of flows.js: what its files ask of it, without a page to draw it on.
function standInWindow(title, body, buttons) {
  const win = {title, body, buttons: buttons || [], el: h('dialog', {}), foot: h('div', {}), typed: null, busy() {}, leave(then) { then(); }, watch() { return null; },
    close() { this.closed = true; this.el.open = false; },
    async hold(btn, word, work) { btn.disabled = true; btn.textContent = word; try { return await work(); } finally { btn.disabled = false; } }};
  win.el.open = true;
  return win;
}
const clear = el => { el.children.slice().forEach(c => el.removeChild(c)); el._text = ''; return el; };

module.exports = {El, text, all, byText, byLabel, settle, h, clear, standInWindow};
