// The few parts of a web page the menus, panels and presentations need, so their real code runs in the CLI tests.

const TOKENS = /^[\w-]+|\.[\w-]+|:not\([^)]*\)|\[[\w-]+(?:="[^"]*")?\]/g;
const matches = (el, selector) => selector.split(',').some(one => [...one.trim().split(' ').at(-1).matchAll(TOKENS)].every(([t]) => {
  if (t[0] === '.') return el.classList.contains(t.slice(1));
  if (t === ':not(:disabled)') return !el.disabled;
  if (t[0] === ':') return !matches(el, t.slice(5, -1));
  if (t[0] !== '[') return el.tagName === t.toUpperCase();
  const [, name, value] = /^\[([\w-]+)(?:="([^"]*)")?\]$/.exec(t), has = name.startsWith('data-') ? el.dataset[name.slice(5)] : el.attrs[name];
  return has !== undefined && (value === undefined || has === value);
}));
const recorder = () => new Proxy({}, { get: (t, k) => t[k] ?? (k === 'measureText' ? s => ({ width: s.length * 10 }) : () => {}), set: (t, k, v) => { t[k] = v; return true; } });
/** How wide the toolbar has room to be. */
export const room = { width: 1536 };

export class Node {}
class Text extends Node { constructor(text) { super(); this.textContent = text; } }
export class Element extends Node {
  kids = []; attrs = {}; dataset = {}; style = { setProperty(k, v) { this[k] = v; } }; on = {}; parent = null;
  className = ''; title = ''; value = ''; type = ''; min = ''; draggable = false; hidden = false; disabled = false; scrollTop = 0; offsetTop = 0; offsetLeft = 0;
  constructor(tag) { super(); this.tagName = tag.toUpperCase(); }
  get children() { return this.kids.filter(k => k instanceof Element); }
  get firstChild() { return this.kids[0] ?? null; }
  get textContent() { return this.kids.map(k => k.textContent).join(''); }
  set textContent(text) { this.replaceChildren(text); }
  get isConnected() { return this === document.body || !!this.parent?.isConnected; }
  get classList() {
    const list = this.className.split(' ').filter(Boolean), save = l => { this.className = l.join(' '); };
    return {
      contains: c => list.includes(c), add: c => save([...new Set([...list, c])]), remove: c => save(list.filter(x => x !== c)),
      toggle: (c, on = !list.includes(c)) => save(on ? [...new Set([...list, c])] : list.filter(x => x !== c)),
    };
  }
  setAttribute(k, v) { if (k.startsWith('data-')) this.dataset[k.slice(5)] = String(v); else this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k] ?? null; }
  removeAttribute(k) { delete this.attrs[k]; }
  append(...nodes) { for (const n of nodes) { const node = n instanceof Node ? n : new Text(String(n)); node.remove?.(); node.parent = this; this.kids.push(node); } }
  before(...nodes) { for (const n of nodes) { n.remove?.(); n.parent = this.parent; this.parent.kids.splice(this.parent.kids.indexOf(this), 0, n); } }
  after(node) { node.remove(); node.parent = this.parent; this.parent.kids.splice(this.parent.kids.indexOf(this) + 1, 0, node); }
  prepend(node) { node.remove(); node.parent = this; this.kids.unshift(node); }
  get parentElement() { return this.parent; }
  get childElementCount() { return this.children.length; }
  replaceWith(node) { this.before(node); this.remove(); }
  replaceChildren(...nodes) { for (const k of this.kids) k.parent = null; this.kids = []; this.append(...nodes); }
  remove() { if (this.parent) this.parent.kids = this.parent.kids.filter(k => k !== this); this.parent = null; }
  contains(el) { for (let e = el; e; e = e.parent) if (e === this) return true; return false; }
  closest(sel) { for (let e = this; e; e = e.parent) if (matches(e, sel)) return e; return null; }
  querySelectorAll(sel) { return this.children.flatMap(k => [...(matches(k, sel) ? [k] : []), ...k.querySelectorAll(sel)]); }
  querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; }
  addEventListener(type, fn, capture = false) { (this.on[type] ??= []).push({ fn, capture }); }
  removeEventListener(type, fn) { this.on[type] = (this.on[type] ?? []).filter(l => l.fn !== fn); }
  fire(type, event = {}) { for (const l of [...(this.on[type] ?? [])]) l.fn({ target: this, stopPropagation() {}, preventDefault() {}, ...event }); }
  click() { if (!this.disabled) this.fire('click'); }
  focus() { document.activeElement = this; }
  select() { this.selected = true; }
  getContext() { return recorder(); }
  getBoundingClientRect() { return { left: 10, top: 40, right: 60, bottom: 88, width: 50, height: 48 }; }
  /** Every button is 56 wide and every line between groups 17, as on the toolbar. */
  get scrollWidth() { return this.hidden ? 0 : this.classList.contains('tb-btn') ? 56 : this.classList.contains('tb-sep') ? 17 : this.children.reduce((n, k) => n + k.scrollWidth, 0); }
  get clientWidth() { return this.classList.contains('tb-row') ? room.width : 120; }
  get clientHeight() { return 104; }
}

const page = new Element('document');
export const document = Object.assign(page, { baseURI: 'http://local/', activeElement: null, body: new Element('body'), head: new Element('head'), createElement: tag => new Element(tag), createElementNS: (_, tag) => new Element(tag) });
page.append(document.head, document.body);
/** What localStorage holds. */
export const store = new Map();
const windowOn = new Map();
Object.assign(globalThis, {
  document, Node, Element, HTMLTextAreaElement: class {}, HTMLButtonElement: class {}, HTMLInputElement: class {}, window: globalThis, innerWidth: 1536, innerHeight: 800,
  addEventListener: (type, fn) => windowOn.set(type, (windowOn.get(type) ?? new Set()).add(fn)), removeEventListener: (type, fn) => windowOn.get(type)?.delete(fn),
  requestAnimationFrame: fn => setTimeout(fn, 0), cancelAnimationFrame: clearTimeout, matchMedia: () => ({ matches: false }),
  localStorage: { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) },
  CSS: { escape: text => text }, ResizeObserver: class { observe() {} disconnect() {} }, MutationObserver: class { observe() {} },
  IntersectionObserver: class { constructor(fn) { this.fn = fn; } observe(target) { if (target.tagName === 'CANVAS') queueMicrotask(() => this.fn([{ target, isIntersecting: true }])); } unobserve() {} disconnect() {} },
  OffscreenCanvas: class { constructor(w, h) { this.width = w; this.height = h; } getContext() { return recorder(); } async convertToBlob() { return Object.assign(new Blob(['png']), { w: this.width, h: this.height }); } },
});

export const tick = (ms = 0) => new Promise(r => setTimeout(r, ms));
/** Waits for something to happen, for two seconds at most. The check after it says what is missing. */
export const until = async ready => { for (const end = Date.now() + 2000; !ready() && Date.now() < end;) await tick(5); };
/** A key press where the keyboard is: the window's own listeners first, then up from the focused part. */
export const press = (key, more = {}) => {
  let stopped = false;
  const target = document.activeElement ?? document.body;
  const event = { key, code: key, target, preventDefault() { this.prevented = true; }, stopPropagation() { stopped = true; }, ...more };
  for (const fn of [...(windowOn.get('keydown') ?? [])]) fn(event);
  if (!stopped) for (const l of [...(page.on.keydown ?? [])]) if (l.capture) l.fn(event);
  for (let el = target; el && !stopped; el = el.parent) for (const l of [...(el.on.keydown ?? [])]) l.fn(event);
  return event;
};
/** Something the whole window hears, such as the pointer being let go. */
export const fireWindow = (type, event = {}) => { for (const fn of [...(windowOn.get(type) ?? [])]) fn(event); };
export const type = (box, text) => { box.focus(); box.value = text; box.fire('input'); };

let passed = 0, failed = 0;
export const test = async (name, fn) => {
  try { await fn(); passed++; console.log(`  ok    ${name}`); }
  catch (err) { failed++; console.log(`  FAIL  ${name}\n        ${err.stack.replace(/data:text\/javascript[\w;,+/=]+/g, 'bundle')}`); }
};
export const finish = () => { console.log(`\n${passed} passed, ${failed} failed`); process.exit(failed ? 1 : 0); };
