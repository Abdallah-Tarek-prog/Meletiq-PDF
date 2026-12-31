// The few browser parts the app's own code needs when it runs in Node: a small document tree, canvases in
// memory, and the equation engine's script. Nothing here opens a window or reaches the network.
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';

const BASE = 'http://offline.invalid/';
const FIGURE_FILE = /^figures\/([^/\\]+\.(?:json|bin|excalidrawlib))$/i;

// ---- A document tree, enough for equations ----

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = text => text.replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (all, dec, hex, name) =>
  dec ? String.fromCodePoint(Number(dec)) : hex ? String.fromCodePoint(parseInt(hex, 16)) : ENTITIES[name] ?? all);
const encode = text => String(text).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

class TreeNode {
  constructor(nodeType, nodeName) { this.nodeType = nodeType; this.nodeName = nodeName; this.childNodes = []; this.parentNode = null; }
  get firstChild() { return this.childNodes[0] ?? null; }
  get lastChild() { return this.childNodes.at(-1) ?? null; }
  get nextSibling() { return this.parentNode?.childNodes[this.parentNode.childNodes.indexOf(this) + 1] ?? null; }
  get previousSibling() { return this.parentNode?.childNodes[this.parentNode.childNodes.indexOf(this) - 1] ?? null; }
  get textContent() { return this.childNodes.map(n => n.textContent).join(''); }
  set textContent(value) { for (const n of [...this.childNodes]) n.remove(); this.append(String(value)); }
  insertBefore(node, before) {
    node.remove();
    this.childNodes.splice(before ? this.childNodes.indexOf(before) : this.childNodes.length, 0, node);
    node.parentNode = this;
    return node;
  }
  appendChild(node) { return this.insertBefore(node, null); }
  append(...nodes) { for (const n of nodes) this.appendChild(typeof n === 'string' ? new Text(n) : n); }
  removeChild(node) { node.remove(); return node; }
  replaceChild(node, old) { this.insertBefore(node, old); old.remove(); return old; }
  replaceWith(...nodes) { for (const n of nodes) this.parentNode.insertBefore(n, this); this.remove(); }
  remove() { if (this.parentNode) { this.parentNode.childNodes.splice(this.parentNode.childNodes.indexOf(this), 1); this.parentNode = null; } }
  contains(node) { for (let n = node; n; n = n.parentNode) if (n === this) return true; return false; }
}

class Text extends TreeNode {
  constructor(value) { super(3, '#text'); this.nodeValue = value; }
  get textContent() { return this.nodeValue; }
  get outerHTML() { return encode(this.nodeValue); }
  cloneNode() { return new Text(this.nodeValue); }
}

/** One part of a selector such as "svg", ".math-box", "[data-x]" or "*". */
function fits(el, part) {
  if (part === '*') return true;
  if (part.startsWith('.')) return el.classList.contains(part.slice(1));
  if (part.startsWith('[')) return el.hasAttribute(part.slice(1, -1));
  return el.nodeName.toLowerCase() === part.toLowerCase();
}

class Element extends TreeNode {
  constructor(name) { super(1, name); this.values = new Map(); this.style = {}; }
  get tagName() { return this.nodeName; }
  get attributes() { return [...this.values].map(([name, value]) => ({ name, value })); }
  getAttribute(name) { return this.values.get(name) ?? null; }
  setAttribute(name, value) { this.values.set(name, String(value)); }
  setAttributeNS(_ns, name, value) { this.setAttribute(name, value); }
  removeAttribute(name) { this.values.delete(name); }
  hasAttribute(name) { return this.values.has(name); }
  get className() { return this.getAttribute('class') ?? ''; }
  set className(value) { this.setAttribute('class', value); }
  get classList() {
    const names = this.className.split(/\s+/).filter(Boolean), keep = list => { this.className = list.join(' '); };
    return { contains: n => names.includes(n), add: (...more) => keep([...new Set([...names, ...more])]), remove: (...gone) => keep(names.filter(n => !gone.includes(n))) };
  }
  addEventListener() {}
  removeEventListener() {}
  get innerHTML() { return this.childNodes.map(n => n.outerHTML).join(''); }
  set innerHTML(markup) { this.textContent = ''; this.append(...[...parseMarkup(markup).childNodes]); }
  get outerHTML() {
    const name = this.nodeName;
    return `<${name}${this.attributes.map(a => ` ${a.name}="${encode(a.value)}"`).join('')}>${this.innerHTML}</${name}>`;
  }
  *descendants() { for (const n of this.childNodes) if (n instanceof Element) { yield n; yield* n.descendants(); } }
  querySelectorAll(selector) {
    const parts = selector.split(',').map(s => s.trim());
    return [...this.descendants()].filter(el => parts.some(p => fits(el, p)));
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
  getElementsByTagName(name) { return this.querySelectorAll(name); }
  getElementsByTagNameNS(_ns, name) { return this.querySelectorAll(name); }
  cloneNode(deep) {
    const copy = new Element(this.nodeName);
    copy.values = new Map(this.values);
    copy.style = { ...this.style };
    if (deep) copy.append(...this.childNodes.map(n => n.cloneNode(true)));
    return copy;
  }
}

/** Reads the well-formed markup the app builds itself, such as an equation's drawing. */
export function parseMarkup(markup) {
  const root = new Element('root'), open = [root];
  for (const [all, close, name, attrs, single] of markup.matchAll(/<(\/?)([a-zA-Z][\w:-]*)((?:\s+[\w:-]+(?:="[^"]*")?)*)\s*(\/?)>|[^<]+/g)) {
    if (!name) { open.at(-1).append(decode(all)); continue; }
    if (close) { if (open.length > 1) open.pop(); continue; }
    const el = new Element(name);
    for (const [, key, value = ''] of attrs.matchAll(/([\w:-]+)(?:="([^"]*)")?/g)) el.setAttribute(key, decode(value));
    open.at(-1).append(el);
    if (!single) open.push(el);
  }
  return root;
}

// ---- The browser itself ----

/** Puts the stand-ins in place. figuresDir is the only folder the app's code can read files from. */
export function installBrowser({ root, figuresDir }) {
  // A document is not an HTMLElement, and the equation engine tells the two apart.
  class Document extends Element {}
  class HTMLElement extends Element {}
  class DocumentFragment extends TreeNode {}
  const document = new Document('#document'), head = new Element('head');
  head.append = tag => {
    // The app loads its equation engine with a script tag. That one script is the only one allowed.
    try {
      if (tag.src !== `${BASE}vendor/math/tex-svg-full.js`) throw new Error(`Script not allowed: ${tag.src}`);
      const file = join(root, 'vendor-math', 'tex-svg-full.js');
      vm.runInThisContext(readFileSync(file, 'utf8'), { filename: file });
    } catch (err) { console.warn(err); tag.onerror?.(); }
  };
  Object.assign(document, {
    head, body: new Element('body'), documentElement: new Element('html'), baseURI: BASE, readyState: 'complete',
    createElement: tag => (tag === 'canvas' ? createCanvas(1, 1) : new HTMLElement(tag)),
    createElementNS: (_ns, tag) => new Element(tag),
    createTextNode: text => new Text(text),
    getElementById: () => null,
  });

  const stored = new Map();
  Object.assign(globalThis, {
    window: globalThis, document, Document, DocumentFragment, HTMLElement, Element, Node: TreeNode,
    location: { hostname: 'offline', origin: BASE.slice(0, -1), href: BASE },
    addEventListener() {}, removeEventListener() {},
    DOMParser: class { parseFromString(text) { return parseMarkup(text); } },
    requestAnimationFrame: fn => setTimeout(() => fn(performance.now()), 0),
    localStorage: { getItem: k => stored.get(k) ?? null, setItem: (k, v) => stored.set(k, String(v)), removeItem: k => stored.delete(k) },
    OffscreenCanvas: function (width, height) { return createCanvas(width, height); },
    createImageBitmap: async blob => Object.assign(await loadImage(Buffer.from(await blob.arrayBuffer())), { close() {} }),
    FileReader: class {
      readAsDataURL(blob) {
        blob.arrayBuffer().then(b => { this.result = `data:${blob.type};base64,${Buffer.from(b).toString('base64')}`; this.onload?.(); }, err => { this.error = err; this.onerror?.(); });
      }
    },
    // Figure libraries come from their folder. Every other address is refused, so nothing goes online.
    fetch: async address => {
      const url = String(address?.url ?? address), file = url.startsWith(BASE) && FIGURE_FILE.exec(decodeURIComponent(url.slice(BASE.length)));
      if (!file) throw new Error('The offline connector does not use the network.');
      return readFile(join(figuresDir, file[1])).then(bytes => new Response(bytes), () => new Response('', { status: 404 }));
    },
  });
}
