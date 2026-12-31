// CLI tests for working with objects on a page: the real viewer, tools and document model, driven by pointer
// events. No browser or window: the page is a small stand-in, and drawing the PDF itself is left out.
import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// How the formatting bar changes what is chosen is part of app.ts, which needs the whole window. Only those methods are taken from it.
const source = (await readFile('src/app.ts', 'utf8')).replaceAll('\r\n', '\n');
const method = name => { const at = source.search(new RegExp(`\\n  (private )?(async )?${name}\\(`)) + 1; assert.ok(at, name); return source.slice(at, source.indexOf('\n  }\n', at) + 4); };
const made = await build({
  stdin: {
    contents: `import { canChange } from './src/core/objects.ts'; import { headsOf } from './src/core/geometry.ts'; import { getSettings, saveSettings } from './src/core/settings.ts';
      import { DASHABLE, ROUNDABLE } from './src/view/tools.ts'; import { fitMarkdown } from './src/study/box'; import { mathBoxSize, texToSvg } from './src/study/math';
      ${source.slice(source.indexOf('const COLOURS = '), source.indexOf('const TOOL_HINTS'))}
      export class App { ${['showStyle', 'styled', 'applyStyle', 'changeStyle'].map(method).join('\n')} }
      export { getSettings, saveSettings };
      export { Viewer } from './src/view/viewer.ts'; export { Tools } from './src/view/tools.ts'; export { installGestures } from './src/view/gestures.ts';
      export { Session } from './src/core/session.ts'; export { toScreen, toPdf } from './src/core/model.ts'; export { annotBounds } from './src/core/geometry.ts';
      export { holdAt } from './src/view/diagram.ts';`,
    resolveDir: process.cwd(), loader: 'ts',
  },
  bundle: true, write: false, format: 'esm', platform: 'node', logLevel: 'error',
  plugins: [{ name: 'stand-ins', setup(b) {
    b.onResolve({ filter: /(^pdfjs-dist$|\/(engine|widgets|scripts|fonts|markdown|math|mdthemes|box|words|md-editor|autocorrect)$)/ }, args => (args.importer.includes('node_modules') ? undefined : { path: args.path, namespace: 'stand-in' }));
    b.onLoad({ filter: /.*/, namespace: 'stand-in' }, () => ({ contents: `
      const none = () => {}, later = async () => {};
      export const openPdf = none, loadGhosts = later, buildWidgets = later, buildOwnFields = none, isCancelled = () => false, renderToCanvas = none, fieldCommitted = none, pressFileButton = none, pressOwnButton = none;
      export const fontCss = f => f, renderMarkdownInto = later, texToSvg = later, mathBoxSize = none, ensureRichCss = none, themeById = () => ({}), themeVars = () => '', attachAutocorrect = none, createMarkdownEditor = none;
      export const fitMarkdown = async a => ({ ...a, rect: [a.rect[0], a.rect[3] - 77, a.rect[2], a.rect[3]] });
      export const marksFor = () => ({}), dressWords = none, boxOfWords = () => null, caretNear = () => null, lettersChosen = () => null, placesChosen = () => [], wordAround = () => null;
      export class TextLayer {}` }));
  } }],
});

// ---- The page ----

const part = /^([a-z]+)?((?:\.[\w-]+|\[[\w-]+(?:="?[^\]"]*"?)?\]|\*)*)$/i;
class El {
  children = []; parent = null; attrs = {}; dataset = {}; on = {}; hidden = false; textContent = ''; scrollLeft = 0; scrollTop = 0; clientWidth = 1000; clientHeight = 800; scrollHeight = 20;
  style = { setProperty(k, v) { this[k] = v; }, removeProperty(k) { delete this[k]; } };
  constructor(tag) { this.tag = tag; }
  set className(v) { this.attrs.class = v; }
  get className() { return this.attrs.class ?? ''; }
  get classList() {
    const now = () => this.className.split(' ').filter(Boolean), set = list => { this.className = list.join(' '); };
    return { add: n => set([...new Set([...now(), n])]), remove: n => set(now().filter(c => c !== n)), contains: n => now().includes(n), toggle: (n, on) => set([...now().filter(c => c !== n), ...(on ? [n] : [])]) };
  }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k] ?? null; }
  hasAttribute(k) { return k in this.attrs; }
  addEventListener(type, fn) { (this.on[type] ??= []).push(fn); }
  removeEventListener(type, fn) { this.on[type] = (this.on[type] ?? []).filter(f => f !== fn); }
  append(...items) { for (const c of items) if (c instanceof El) { c.remove(); c.parent = this; this.children.push(c); } else this.textContent += c; }
  remove() { if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1); this.parent = null; }
  replaceChildren(...items) { for (const c of [...this.children]) c.remove(); this.append(...items); }
  replaceWith(el) { const { parent } = this, i = parent.children.indexOf(this); el.remove(); parent.children[i] = el; el.parent = parent; this.parent = null; }
  before(el) { const { parent } = this; el.remove(); parent.children.splice(parent.children.indexOf(this), 0, el); el.parent = parent; }
  after(el) { const { parent } = this; el.remove(); parent.children.splice(parent.children.indexOf(this) + 1, 0, el); el.parent = parent; }
  contains(el) { for (; el; el = el.parent) if (el === this) return true; return false; }
  is(simple) {
    const [, tag, rest] = part.exec(simple) ?? assert.fail(`selector ${simple}`);
    return (!tag || tag === this.tag) && (rest.match(/\.[\w-]+|\[[^\]]+\]/g) ?? []).every(r => {
      if (r[0] === '.') return this.classList.contains(r.slice(1));
      const [k, v] = r.slice(1, -1).split('=');
      return v === undefined ? k in this.attrs : this.attrs[k] === v.replaceAll('"', '');
    });
  }
  matches(list) {
    return list.split(', ').some(sel => {
      const steps = sel.split(' ').reverse();
      if (!this.is(steps[0])) return false;
      let el = this.parent;
      for (const s of steps.slice(1)) { while (el && !el.is(s)) el = el.parent; if (!el) return false; el = el.parent; }
      return true;
    });
  }
  closest(list) { return this.matches(list) ? this : this.parent?.closest(list) ?? null; }
  querySelectorAll(list) { return this.children.flatMap(c => [...(c.matches(list) ? [c] : []), ...c.querySelectorAll(list)]); }
  querySelector(list) { return this.querySelectorAll(list)[0] ?? null; }
  focus() {}
  getBoundingClientRect() {
    if (this === host) return { left: 0, top: 0, right: 1000, bottom: 800, width: 1000, height: 800 };
    const [left, top, width, height] = ['left', 'top', 'width', 'height'].map(k => parseFloat(this.style[k]) || 0), l = left - host.scrollLeft, t = top - host.scrollTop;
    return { left: l, top: t, width, height, right: l + width, bottom: t + height };
  }
}
const host = new El('div'), atWindow = new El('window');
host.className = 'viewer';
globalThis.window = globalThis;
globalThis.Element = El;
globalThis.Node = El;
globalThis.addEventListener = (type, fn) => atWindow.addEventListener(type, fn);
globalThis.removeEventListener = (type, fn) => atWindow.removeEventListener(type, fn);
globalThis.getSelection = () => ({ removeAllRanges() {}, isCollapsed: true, rangeCount: 0 });
globalThis.requestAnimationFrame = () => 1;
globalThis.cancelAnimationFrame = () => {};
globalThis.ResizeObserver = class { observe() {} };
globalThis.localStorage = { getItem: () => null, setItem() {} };
globalThis.location = { hostname: 'local', origin: 'http://local' };
globalThis.document = {
  body: new El('body'), activeElement: null, documentElement: new El('html'), createElement: tag => new El(tag), createElementNS: (_, tag) => new El(tag),
  addEventListener() {}, removeEventListener() {}, querySelectorAll: () => [], elementsFromPoint: (x, y) => under(x, y), getSelection: () => null,
};
const problems = [];
console.error = (...all) => { problems.push(all.map(a => a?.stack ?? a).join(' ')); };

const m = await import('data:text/javascript;base64,' + Buffer.from(made.outputFiles[0].contents).toString('base64'));

const viewer = new m.Viewer(host), tools = new m.Tools(viewer);
viewer.fit = 'none';
viewer.pump = () => {};
m.installGestures(viewer, { drawsWith: type => tools.drawsWith(type), cancelDrawing: () => tools.cancel() });

/** What is under the pointer, the topmost first, as the page's styles let it be pressed. */
function under(x, y) {
  const out = [];
  for (const v of viewer.views.values()) {
    const r = v.el.getBoundingClientRect(), px = x - r.left, py = y - r.top;
    if (px < 0 || py < 0 || px > r.width || py > r.height) continue;
    if (tools.tool === 'hand') {
      const n = (el, k) => +el.getAttribute(k);
      out.push(...v.selG.querySelectorAll('.sel-handle').filter(h => (h.tag === 'circle' ? Math.hypot(px - n(h, 'cx'), py - n(h, 'cy')) <= n(h, 'r') : px >= n(h, 'x') && py >= n(h, 'y') && px <= n(h, 'x') + n(h, 'width') && py <= n(h, 'y') + n(h, 'height'))));
      const [dx, dy] = m.toPdf(v.vp, px, py);
      out.push(...[...v.annotsG.children].reverse().filter(node => {
        const a = v.page.annots.find(o => o.id === node.getAttribute('data-id'));
        if (!a || node.classList.contains('locked') || node.classList.contains('flat')) return false;
        const b = m.annotBounds(a);
        return dx >= b[0] && dy >= b[1] && dx <= b[2] && dy <= b[3];
      }));
    }
    out.push(v.el);
  }
  return [...out, host];
}

// ---- Helpers ----

let s, page, v;
const obj = (id, kind, rect, more = {}) => ({ id, kind, rect, color: '#112233', opacity: 1, width: 2, fill: '#ffffff', ...more });
const get = id => page.annots.find(a => a.id === id);
const last = () => page.annots[page.annots.length - 1];
const drawn = id => v.annotsG.children.find(n => n.getAttribute('data-id') === id);
const guides = () => v.marksG.querySelectorAll('.snap-guide').length;
const held = () => v.marksG.querySelectorAll('.hold-mark').length;
const chosen = () => viewer.selectedAnnots()?.annots.map(a => a.id).sort().join(' ') ?? '';
const near = (got, want, label = '') => { assert.equal(got?.length, want.length, label); got.forEach((n, i) => assert.ok(Math.abs(n - want[i]) < 0.02, `${label} got ${got}, expected ${want}`)); };
const mounted = () => { viewer.update(); v = viewer.views.get(page.id); };

/** A page of 600 by 600 points at 100%, so that a point is a pixel. */
function open(annots = [], more = {}) {
  s = new m.Session('Canvas.pdf');
  page = Object.assign(s.blankPage(600, 600), more);
  s.pages = [page];
  page.annots = annots;
  tools.setTool('hand');
  viewer.attach(s);
  host.scrollTop = host.scrollLeft = 0;
  mounted();
}
const client = (x, y) => { const r = v.el.getBoundingClientRect(), [px, py] = m.toScreen(v.vp, x, y); return [r.left + px, r.top + py]; };
let at = [0, 0], keys = {};
const fire = (el, type, [x, y], more) => {
  const e = { type, clientX: x, clientY: y, button: 0, buttons: 1, pointerId: 1, isPrimary: true, pointerType: 'mouse', ctrlKey: false, shiftKey: false, metaKey: false, altKey: false, target: under(x, y)[0], preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() {}, ...keys, ...more };
  for (const fn of [...(el.on[type] ?? [])]) fn(e);
};
const downAt = spot => { at = spot; fire(host, 'pointerdown', at); };
const moveAt = spot => { at = spot; fire(atWindow, 'pointermove', at); };
const down = (x, y) => downAt(client(x, y));
const move = (x, y) => moveAt(client(x, y));
const up = () => { fire(atWindow, 'pointerup', at, { buttons: 0 }); keys = {}; };
const drag = (from, to, held = {}) => { down(...from); keys = held; move(...to); up(); };
const click = (x, y, held = {}) => { keys = held; down(x, y); up(); };
const double = (x, y) => { click(x, y); click(x, y); fire(host, 'dblclick', client(x, y)); };
/** Drags one of the handles around what is chosen, by how far it goes on the screen. */
const pull = (sel, dx, dy, held = {}) => {
  const h = v.selG.querySelector(sel) ?? assert.fail(`no handle ${sel}`), r = v.el.getBoundingClientRect(), n = k => +h.getAttribute(k);
  const from = h.tag === 'circle' ? [r.left + n('cx'), r.top + n('cy')] : [r.left + n('x') + n('width') / 2, r.top + n('y') + n('height') / 2];
  downAt(from); keys = held; moveAt([from[0] + dx, from[1] + dy]); up();
};

let passed = 0, failed = 0;
const test = async (name, fn) => {
  problems.length = 0; keys = {};
  try { await fn(); assert.deepEqual(problems, []); passed++; console.log(`  ok    ${name}`); }
  catch (err) { failed++; console.log(`  FAIL  ${name}\n        ${err.stack.replace(/data:text\/javascript[\w;,+/=]+/g, 'bundle')}${problems.length ? `\n        ${problems.join('\n').replace(/data:text\/javascript[\w;,+/=]+/g, 'bundle')}` : ''}`); }
};
const arrow = (id, pts, binds, more = {}) => obj(id, 'arrow', [Math.min(pts[0], pts[2]), Math.min(pts[1], pts[3]), Math.max(pts[0], pts[2]), Math.max(pts[1], pts[3])], { pts, fill: null, ...(binds ? { binds } : {}), ...more });
const to = (id, u, w) => ({ id, at: [u, w], gap: 0 });

// ---- Tests ----

console.log('Moving in line');
await test('a dragged box is pulled into line, shows why, and is one undo step', () => {
  open([obj('a', 'rect', [100, 400, 200, 500]), obj('b', 'rect', [330, 90, 370, 130])]);
  down(350, 110); move(125, 113);
  assert.equal(guides() > 0, true, 'a line shows while it is dragged');
  near(v.live.get('b').rect, [100, 90, 140, 130].map((n, i) => n + (i % 2 ? 3 : 0)), 'left edges meet');
  assert.deepEqual(get('b').rect, [330, 90, 370, 130], 'nothing changes before the pointer is let go');
  up();
  near(get('b').rect, [100, 93, 140, 133]);
  assert.deepEqual([guides(), v.live.size, s.undoLabel], [0, 0, 'Move']);
  s.undo();
  assert.deepEqual(get('b').rect, [330, 90, 370, 130]);
});
await test('Ctrl leaves it free, and Shift keeps it level', () => {
  open([obj('a', 'rect', [100, 400, 200, 500]), obj('b', 'rect', [330, 90, 370, 130])]);
  drag([350, 110], [125, 113], { ctrlKey: true });
  near(get('b').rect, [105, 93, 145, 133]);
  s.undo();
  drag([350, 110], [240, 123], { shiftKey: true });
  near(get('b').rect, [220, 90, 260, 130]);
});
await test('a click changes nothing, and Escape puts a dragged object back', () => {
  open([obj('a', 'rect', [100, 100, 200, 200])]);
  click(150, 150);
  assert.deepEqual([chosen(), s.canUndo], ['a', false]);
  down(150, 150); move(300, 300); tools.cancel();
  assert.deepEqual([get('a').rect, v.live.size, s.canUndo], [[100, 100, 200, 200], 0, false]);
});
await test('when an agent changes the object meanwhile, that wins', () => {
  open([obj('a', 'rect', [100, 100, 200, 200])]);
  down(150, 150); move(300, 300);
  s.replaceAnnot(page, get('a'), { ...get('a'), color: '#ff0000' });
  move(310, 310); up();
  assert.deepEqual([get('a').color, get('a').rect, v.live.size], ['#ff0000', [100, 100, 200, 200], 0]);
});

console.log('Arrows that hold on');
const pair = () => [obj('a', 'rect', [100, 300, 200, 360]), obj('b', 'rect', [400, 300, 500, 360])];
await test('an arrow drawn from one shape to another is held by both, and follows', () => {
  open(pair());
  tools.setTool('arrow');
  move(203, 331);
  assert.equal(held(), 1, 'the shape it would start from is marked before drawing');
  down(203, 331); move(300, 200);
  assert.equal(held(), 1);
  move(396, 329);
  assert.equal(held(), 2);
  up();
  const line = last();
  assert.deepEqual([line.binds.start.id, line.binds.end.id, held()], ['a', 'b', 0]);
  near([...line.binds.start.at, ...line.binds.end.at], [1, 0.5, 0, 0.5], 'the middle of each side');
  near([line.pts[1], line.pts[3]], [330, 330]);
  assert.ok(line.pts[0] > 200 && line.pts[2] < 400, 'with a gap');
  assert.equal(tools.tool, 'hand');
  down(450, 350); move(450, 470);
  assert.ok(v.live.get(line.id).pts[3] > 440, 'it follows while the shape is dragged');
  up();
  near([get(line.id).pts[3]], [450]);
  near(get(line.id).pts.slice(0, 2), line.pts.slice(0, 2), 'its other end stays');
  assert.ok(get(line.id).binds.end);
  s.undo();
  near(get(line.id).pts, line.pts, 'one undo takes both back');
});
await test('Ctrl draws an arrow that holds nothing, and a plain line never does', () => {
  open(pair());
  tools.setTool('arrow');
  keys = { ctrlKey: true }; down(203, 331); move(396, 329); up();
  assert.deepEqual([last().binds, last().pts], [undefined, [203, 331, 396, 329]]);
  tools.setTool('line');
  drag([203, 250], [396, 330]);
  assert.equal(last().binds, undefined);
});
await test('Shift draws at 45° steps', () => {
  open();
  tools.setTool('arrow');
  drag([100, 100], [200, 108], { shiftKey: true });
  near(last().pts, [100, 100, 200.32, 100]);
});
await test('an end brought to a shape holds on, and dragged away it lets go', () => {
  open([...pair(), arrow('l', [240, 100, 340, 100])]);
  click(290, 100);
  pull('[data-end="1"]', 60, -230);
  assert.equal(get('l').binds.end.id, 'b');
  assert.equal(get('l').binds.start, undefined);
  pull('[data-end="1"]', -40, 150);
  assert.equal(get('l').binds, undefined);
});
await test('dragging the free end or the bend keeps the end that is held to the middle of a shape', () => {
  open([...pair(), arrow('l', [200, 330, 300, 330], { start: to('a', 0.5, 0.5) })]);
  click(250, 330);
  pull('[data-end="1"]', 0, 200);
  assert.deepEqual([get('l').binds?.start?.id, get('l').pts.slice(2).map(Math.round)], ['a', [300, 130]]);
  assert.ok(Math.abs(get('l').pts[1] - 299) < 0.5, 'and it now leaves from the side it points to');
  pull('[data-bend]', 60, 10);
  assert.ok(get('l').bend);
  assert.equal(get('l').binds?.start?.id, 'a');
  s.undo();
  assert.equal(get('l').bend, undefined);
});
await test('an arrow moved by itself lets go, and moved with a shape stays held', () => {
  const make = () => [...pair(), arrow('l', [201, 330, 399, 330], { start: to('a', 1, 0.5), end: to('b', 0, 0.5) })];
  open(make());
  drag([300, 330], [300, 200]);
  assert.equal(get('l').binds, undefined);
  open(make());
  click(150, 330); click(450, 330, { ctrlKey: true }); click(300, 330, { ctrlKey: true });
  assert.equal(chosen(), 'a b l');
  drag([150, 330], [150, 197], { ctrlKey: false });
  assert.deepEqual([get('l').binds.start.id, get('l').binds.end.id], ['a', 'b']);
  near([get('l').pts[1], get('l').pts[3]], [get('a').rect[1] + 30, get('b').rect[1] + 30]);
});
await test('a label means its shape, a large frame does not catch arrows inside it, and locked shapes are passed over', () => {
  const list = [obj('frame', 'rect', [0, 0, 600, 600], { fill: null }), obj('box', 'rect', [100, 100, 200, 160]), obj('word', 'text', [120, 115, 180, 145], { fill: null }), obj('shut', 'rect', [400, 100, 500, 160], { locked: true })];
  assert.equal(m.holdAt(list, 150, 130, 6).shape.id, 'box');
  assert.equal(m.holdAt(list, 300, 300, 6), null);
  assert.equal(m.holdAt(list, 300, 3, 6).shape.id, 'frame');
  assert.equal(m.holdAt(list, 450, 130, 6), null);
  assert.equal(m.holdAt(list, 150, 130, 6, ['box']).shape.id, 'word');
});

console.log('Groups');
const three = () => [obj('a', 'rect', [100, 100, 150, 150]), obj('b', 'text', [200, 100, 260, 130], { text: 'Hi', fontSize: 12 }), obj('c', 'rect', [400, 400, 450, 450])];
await test('grouped objects are chosen, moved and undone together', () => {
  open(three());
  click(125, 125);
  assert.deepEqual(tools.together(), { align: false, space: false, group: false, ungroup: false });
  click(230, 115, { ctrlKey: true });
  assert.deepEqual(tools.together(), { align: true, space: false, group: true, ungroup: false });
  assert.equal(tools.group(), true);
  assert.deepEqual([get('a').groups, s.undoLabel], [get('b').groups, 'Group']);
  assert.equal(tools.together().group, false, 'a group is not grouped again');
  viewer.select(null);
  click(125, 125);
  assert.equal(chosen(), 'a b');
  assert.equal(v.selG.querySelectorAll('.sel-frame').length, 1, 'one frame around the group');
  drag([125, 125], [125, 290], { ctrlKey: false });
  assert.deepEqual([get('a').rect[1] - 100, get('b').rect[1] - 100], [get('a').rect[1] - 100, get('a').rect[1] - 100]);
  assert.ok(get('a').rect[1] > 250);
  s.undo();
  assert.deepEqual([get('a').rect, get('b').rect], [three()[0].rect, three()[1].rect]);
});
await test('a double-click goes into a group, and Ungroup takes it apart', () => {
  open(three().map(a => ({ ...a, groups: a.id === 'c' ? ['out'] : ['in', 'out'] })));
  click(125, 125);
  assert.equal(chosen(), 'a b c');
  double(125, 125);
  assert.equal(chosen(), 'a b');
  double(125, 125);
  assert.equal(chosen(), 'a');
  click(230, 115);
  assert.equal(chosen(), 'b', 'inside the group, a click chooses only what it is on');
  click(550, 50); click(425, 425);
  assert.equal(tools.ungroup(), true);
  assert.deepEqual(page.annots.map(a => a.groups), [['in'], ['in'], undefined]);
  click(550, 50); click(125, 125);
  assert.equal(chosen(), 'a b');
});
await test('Ctrl+click adds and takes away whole groups, and a box around part of one chooses it all', () => {
  open(three().map(a => (a.id === 'c' ? a : { ...a, groups: ['g'] })));
  click(425, 425); click(125, 125, { ctrlKey: true });
  assert.equal(chosen(), 'a b c');
  click(230, 115, { ctrlKey: true });
  assert.equal(chosen(), 'c');
  click(550, 50);
  tools.setTool('multiselect');
  drag([90, 160], [120, 90]);
  assert.deepEqual([chosen(), tools.tool], ['a b', 'hand']);
});

console.log('Resizing');
await test('several objects scale together from a corner, letters too', () => {
  open(three());
  click(125, 125); click(230, 115, { ctrlKey: true });
  pull('[data-fx="1"][data-fy="0"]', 160, -3, { ctrlKey: true });
  near(get('a').rect, [100, 100, 200, 200]);
  near([...get('b').rect, get('b').fontSize], [300, 100, 420, 160, 24]);
  assert.equal(s.undoLabel, 'Resize');
  assert.equal(chosen(), 'a b');
});
await test('one box stretches in line, keeps its proportions with Shift, and its letters keep their size', () => {
  open([obj('t', 'text', [100, 100, 200, 150], { text: 'Hi', fontSize: 12 }), obj('x', 'rect', [300, 400, 400, 500])]);
  click(150, 125);
  pull('[data-fx="1"][data-fy="0.5"]', 96, 40);
  near([...get('t').rect, get('t').fontSize], [100, 100, 300, 150, 12], 'the right side meets the other box');
  s.undo();
  pull('[data-fx="1"][data-fy="0"]', 100, 0, { shiftKey: true, ctrlKey: true });
  near(get('t').rect, [100, 100, 300, 200]);
});
await test('on a turned page, the side that is dragged is the side that moves', () => {
  open([obj('a', 'rect', [100, 100, 200, 150])], { rotate: 90 });
  click(150, 125);
  pull('[data-fx="1"][data-fy="0.5"]', 33, 0, { ctrlKey: true });
  near(get('a').rect, [100, 100, 200, 183]);
});
await test('an object from the file is taken over without growing', () => {
  open([obj('a', 'rect', [98.5, 98.5, 201.5, 201.5], { ghost: true, importedFrom: '9R', width: 2 })]);
  click(150, 150);
  pull('[data-fx="1"][data-fy="0.5"]', 50, 0, { ctrlKey: true });
  near(get('a').rect, [100, 100, 250, 200]);
  assert.equal(get('a').ghost, undefined);
});
await test('a Markdown note gets the height its new width needs', async () => {
  open([obj('n', 'text', [100, 100, 200, 150], { text: '# Hi', markdown: true, fontSize: 12 })]);
  click(150, 125);
  pull('[data-fx="1"][data-fy="0.5"]', 50, 0, { ctrlKey: true });
  await tools.settle();
  near([...get('n').rect, get('n').fontSize], [100, 73, 250, 150, 12]);
});

await test('a video on the page is chosen, moved and resized in proportion like a picture, and follows the zoom', () => {
  open([obj('v', 'attachment', [100, 100, 300, 200], { media: { kind: 'video' }, attachment: { name: 'a.mp4', mime: 'video/mp4', blob: new Blob(['x']) } })]);
  const at = () => { const { style } = v.el.querySelector('.media-video'); return ['left', 'top', 'width', 'height'].map(k => parseFloat(style[k])); };
  near(at(), [100, 400, 200, 100]);
  click(200, 150);
  assert.deepEqual([chosen(), v.selG.querySelector('[data-turn]')], ['v', null]);
  pull('[data-fx="1"][data-fy="0"]', 100, -50, { ctrlKey: true });
  near(get('v').rect, [100, 100, 400, 250]);
  near(at(), [100, 350, 300, 150], 'it shows in its new place');
  drag([200, 150], [210, 150], { ctrlKey: true });
  near(get('v').rect, [110, 100, 410, 250]);
  viewer.setScale(2); mounted();
  near(at(), [220, 700, 600, 300]);
  viewer.setScale(1);
  s.removeAnnot(page, get('v')); mounted();
  assert.equal(v.el.querySelector('.media-video'), null);
});

console.log('Turning');
/** Drags the round handle to an angle around a point of the page, clockwise from straight up. */
const swing = (centre, degrees, held = {}) => {
  const h = v.selG.querySelector('[data-turn]') ?? assert.fail('no handle to turn by'), r = v.el.getBoundingClientRect(), t = (degrees * Math.PI) / 180, [cx, cy] = client(...centre);
  downAt([r.left + +h.getAttribute('cx'), r.top + +h.getAttribute('cy')]); keys = held; moveAt([cx + 90 * Math.sin(t), cy - 90 * Math.cos(t)]);
};
await test('an oval is turned by its round handle, shows the angle, and is one undo step', () => {
  open([obj('o', 'ellipse', [200, 260, 400, 340])]);
  click(210, 300);
  swing([300, 300], 30);
  assert.equal(v.marksG.querySelector('.turn-angle').textContent, '30°');
  assert.equal(get('o').angle, undefined, 'nothing changes before the pointer is let go');
  assert.equal(v.selG.querySelector('[data-turn]'), null, 'the handle does not jump about meanwhile');
  up();
  near([...get('o').rect, get('o').angle], [200, 260, 400, 340, 330]);
  assert.deepEqual([s.undoLabel, tools.angle(), !!v.selG.querySelector('[data-turn]')], ['Turn', { now: 30 }, true]);
  assert.equal(v.selG.querySelector('.sel-frame').tag, 'path', 'the frame is turned with it');
  s.undo();
  assert.equal(get('o').angle, undefined);
});
await test('it is dragged to any angle, near the usual ones too, and goes in steps only with Shift', () => {
  const at = (degrees, held) => { open([obj('o', 'ellipse', [200, 260, 400, 340])]); click(210, 300); swing([300, 300], degrees, held); up(); return tools.angle().now; };
  for (const free of [27, 2, 43.5, 46, 87, 91, 133.2, 179, 268, 359]) near([at(free)], [free]);
  assert.deepEqual([at(27, { shiftKey: true }), at(52, { shiftKey: true }), at(87, { shiftKey: true }), at(87, { ctrlKey: true })], [30, 45, 90, 87]);
  // From 27° it goes on to another angle, and back to upright exactly.
  at(27); swing([300, 300], 64.5); up();
  near([...get('o').rect, tools.angle().now], [200, 260, 400, 340, 64.5]);
  swing([300, 300], 2, { shiftKey: true }); up();
  near([...get('o').rect, get('o').angle], [200, 260, 400, 340, 0]);
});
await test('an exact angle is set as the page is seen, and a double-click on the handle puts it upright', () => {
  for (const rotate of [0, 90]) {
    open([obj('t', 'text', [200, 280, 400, 320], { text: 'Hi', fontSize: 12, angle: rotate })], { rotate });
    viewer.choose(page.id, ['t']);
    assert.deepEqual(tools.angle(), { now: 0 });
    assert.equal(tools.turnTo(370), true);
    assert.equal(get('t').angle, (rotate + 350) % 360);
    const h = v.selG.querySelector('[data-turn]'), r = v.el.getBoundingClientRect(), spot = [r.left + +h.getAttribute('cx'), r.top + +h.getAttribute('cy')];
    downAt(spot); up(); fire(host, 'dblclick', spot);
    assert.deepEqual([get('t').angle, tools.angle().now, tools.turnTo(0)], [rotate, 0, false]);
  }
});
await test('a turned oval is resized along its own sides, and the other side stays where it is', () => {
  open([obj('o', 'ellipse', [200, 260, 400, 340], { angle: 30 })]);
  click(300, 300);
  // The right end, 30° up, is pulled 50 further out.
  pull('[data-fx="1"][data-fy="0.5"]', 50 * Math.cos(Math.PI / 6), -50 * Math.sin(Math.PI / 6));
  const { rect: [x0, y0, x1, y1], angle } = get('o'), c = Math.cos(Math.PI / 6), sn = Math.sin(Math.PI / 6), cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  near([x1 - x0, y1 - y0, angle], [250, 80, 30]);
  near([cx - 125 * c, cy - 125 * sn], [300 - 100 * c, 300 - 100 * sn], 'the left end');
});
await test('a group turns as one with its arrows, comes back exactly, and keeps its shape when scaled turned', () => {
  const shapes = () => [obj('a', 'rect', [100, 300, 200, 350], { groups: ['g'] }), obj('b', 'ellipse', [300, 300, 380, 350], { groups: ['g'] }), obj('p', 'polygon', [220, 200, 280, 260], { pts: [220, 200, 280, 200, 250, 260], groups: ['g'] }),
    arrow('l', [201, 325, 299, 325], { start: to('a', 1, 0.5), end: to('b', 0, 0.5) }, { groups: ['g'] })];
  open([...shapes(), arrow('out', [340, 500, 340, 351], { end: to('b', 0.5, 1) })]);
  const was = structuredClone(page.annots);
  click(110, 340);
  assert.equal(chosen(), 'a b l p');
  tools.turnTo(90);
  // The middle of them all is 240, 275. The box was 90 left of it and 50 over it.
  const box = get('a').rect;
  near([(box[0] + box[2]) / 2, (box[1] + box[3]) / 2], [240 + 50, 275 + 90], 'the box went to the top right');
  assert.deepEqual([tools.angle().now, get('p').turned], [90, 270]);
  assert.ok(Math.hypot(get('out').pts[2] - 340, get('out').pts[3] - 350) > 20, 'an arrow from outside follows');
  assert.ok(tools.straightenUp());
  for (const a of was.slice(0, 4)) { near(get(a.id).rect, a.rect, a.id); if (a.pts) near(get(a.id).pts, a.pts, a.id); }
  assert.equal(get('p').turned, undefined);
  tools.turnTo(30);
  const wide = get('a').rect[2] - get('a').rect[0];
  pull('[data-fx="1"][data-fy="1"]', 60, 60);
  const k = (get('a').rect[2] - get('a').rect[0]) / wide;
  assert.ok(k > 1.05, 'it grew');
  near([get('b').rect[2] - get('b').rect[0], get('b').angle, get('a').angle], [80 * k, 330, 330]);
});
await test('loose objects at different angles are each brought to one angle, and what cannot turn has no handle', () => {
  open([obj('a', 'rect', [100, 100, 200, 150]), obj('b', 'rect', [300, 300, 400, 350], { angle: 40 }), obj('n', 'note', [500, 500, 518, 518]), obj('l', 'arrow', [100, 400, 200, 400], { pts: [200, 400, 100, 400] })]);
  viewer.choose(page.id, ['a', 'b']);
  assert.deepEqual(tools.angle(), { now: null });
  tools.turnTo(20);
  near([...get('a').rect, get('a').angle, ...get('b').rect, get('b').angle], [100, 100, 200, 150, 340, 300, 300, 400, 350, 340]);
  viewer.choose(page.id, ['n']);
  assert.deepEqual([tools.angle(), v.selG.querySelector('[data-turn]')], [null, null]);
  viewer.choose(page.id, ['l']);
  assert.equal(tools.angle().now, 180, 'a line has the direction it points in');
  tools.turnTo(225);
  near(get('l').pts, [150 + 50 * Math.SQRT1_2, 400 - 50 * Math.SQRT1_2, 150 - 50 * Math.SQRT1_2, 400 + 50 * Math.SQRT1_2]);
  tools.straightenUp();
  near(get('l').pts, [200, 400, 100, 400], 'level again, pointing the same way');
});
await test('at the top of the page the handle sits on another side, never where it cannot be reached', () => {
  open([obj('a', 'rect', [200, 540, 300, 598]), obj('all', 'rect', [1, 1, 599, 599])]);
  for (const id of ['a', 'all']) {
    viewer.choose(page.id, [id]);
    const h = v.selG.querySelector('[data-turn]'), [x, y] = [+h.getAttribute('cx'), +h.getAttribute('cy')];
    assert.ok(x > 9 && y > 9 && x < 591 && y < 591, `${id}: ${x}, ${y}`);
  }
});

console.log('Shapes, locked and hidden objects');
await test('a diamond is drawn with rounded corners, and Shift makes it even', () => {
  open();
  tools.setStyle({ round: 9 }, 'diamond');
  tools.setTool('diamond');
  down(100, 300); move(200, 260);
  assert.equal(v.annotsG.children.length, 1, 'it shows while it is drawn');
  keys = { shiftKey: true }; move(200, 260); up();
  assert.deepEqual([last().kind, last().round, chosen()], ['diamond', 9, last().id]);
  near(last().rect, [100, 200, 200, 300]);
});
await test('a drawn shape lines up with what is there, and an empty click draws nothing', () => {
  open([obj('a', 'rect', [100, 400, 200, 500])]);
  tools.setTool('rect');
  click(300, 300);
  assert.equal(page.annots.length, 1);
  tools.setTool('rect');
  drag([103, 300], [196, 220]);
  near([last().rect[0], last().rect[2]], [100, 200]);
});
await test('locked objects are shown but cannot be chosen, moved or erased; hidden ones are not there', () => {
  const ink = (id, more) => obj(id, 'ink', [100, 100, 200, 101], { paths: [[100, 100, 200, 100]], fill: null, ...more });
  open([obj('a', 'rect', [100, 300, 200, 400], { locked: true }), obj('h', 'rect', [300, 300, 400, 400], { hidden: true }), ink('i', { locked: true }), ink('j', { hidden: true }), ink('k')]);
  assert.deepEqual([!!drawn('a'), !!drawn('h'), !!drawn('i')], [true, false, true]);
  assert.ok(drawn('a').classList.contains('locked'));
  click(150, 350); click(350, 350);
  assert.equal(chosen(), '');
  tools.setTool('multiselect');
  drag([50, 550], [550, 50]);
  assert.equal(chosen(), 'k');
  viewer.choose(page.id, ['a', 'h']);
  assert.equal(chosen(), 'a', 'the Layers list may choose a locked one');
  assert.equal(v.selG.querySelector('.sel-handle'), null);
  assert.equal(tools.nudge(5, 5), false);
  tools.setTool('eraser');
  drag([150, 110], [150, 90]);
  assert.deepEqual(['i', 'j'].map(id => get(id).paths), [[[100, 100, 200, 100]], [[100, 100, 200, 100]]]);
  assert.notDeepEqual(get('k')?.paths, [[100, 100, 200, 100]]);
  assert.equal(drawn('j'), undefined, 'erasing does not bring a hidden one back');
});

console.log('Ctrl draws one after another');
const ctrl = { ctrlKey: true };
/** Draws from one spot to another with Ctrl held the whole time. */
const drawOn = (from, to, more = {}) => { keys = { ...ctrl, ...more }; down(...from); move(...to); up(); };
const letGo = () => fire(atWindow, 'keyup', at, { key: 'Control' });
/** The tool is still in hand, nothing is chosen and there is nothing to pull at. */
const drawingOn = (tool, label = '') => assert.deepEqual([tools.tool, chosen(), v.selG.querySelectorAll('.sel-handle').length, v.live.size, held()], [tool, '', 0, 0, 0], label);
await test('lines drawn from the end of the one before all join there, and none is moved or bent', () => {
  open();
  tools.setTool('line');
  drawOn([100, 100], [200, 200]); drawingOn('line', 'after the first');
  drawOn([200, 200], [300, 100]); drawingOn('line', 'from its end');
  drawOn([200, 200], [200, 400]); drawingOn('line', 'from the same end again');
  drawOn([150, 150], [400, 150]); drawingOn('line', 'from the middle of a line');
  assert.deepEqual(page.annots.map(a => a.pts.map(Math.round)), [[100, 100, 200, 200], [200, 200, 300, 100], [200, 200, 200, 400], [150, 150, 400, 150]]);
  assert.equal(new Set(page.annots.map(a => a.id)).size, 4);
});
await test('each one is its own step to undo, and to bring back', () => {
  open();
  tools.setTool('arrow');
  drawOn([100, 100], [200, 200]); drawOn([200, 200], [300, 100]); drawOn([200, 200], [200, 400]);
  const all = page.annots.map(a => a.id);
  s.undo(); assert.deepEqual(page.annots.map(a => a.id), all.slice(0, 2));
  s.undo(); s.undo(); assert.deepEqual([page.annots.length, s.canUndo], [0, false]);
  s.redo(); s.redo(); s.redo(); assert.deepEqual(page.annots.map(a => a.id), all);
});
await test('letting go of Ctrl puts the tool away with nothing chosen, and objects can be chosen and moved again', () => {
  open();
  tools.setTool('line');
  drawOn([100, 100], [200, 100]); drawOn([200, 100], [200, 200]);
  letGo();
  assert.deepEqual([tools.tool, chosen()], ['hand', '']);
  const first = page.annots[0];
  click(150, 100);
  assert.equal(chosen(), first.id);
  assert.ok(v.selG.querySelectorAll('.sel-handle').length > 0, 'its handles are back');
  drag([125, 100], [125, 140], ctrl);
  near(get(first.id).pts, [100, 140, 200, 140]);
  assert.equal(page.annots.length, 2);
});
await test('without Ctrl nothing is different: one object, chosen, and Pan again', () => {
  for (const tool of ['line', 'arrow', 'curve', 'rect', 'ellipse', 'diamond']) {
    open();
    tools.setTool(tool);
    drag([100, 300], [200, 200]);
    assert.deepEqual([page.annots.length, tools.tool, chosen()], [1, 'hand', last().id], tool);
    letGo();
    assert.equal(chosen(), last().id, 'a Ctrl pressed for something else later leaves it chosen');
  }
});
await test('the last one drawn after Ctrl was let go is chosen as always, also when that was not seen', () => {
  open();
  tools.setTool('rect');
  drawOn([100, 300], [200, 200]);
  keys = ctrl; down(300, 300); move(380, 240); letGo(); keys = {}; move(400, 200); up();
  assert.deepEqual([page.annots.length, tools.tool, chosen()], [2, 'hand', last().id]);
  open();
  tools.setTool('rect');
  drawOn([100, 300], [200, 200]);
  move(300, 300);
  assert.deepEqual([tools.tool, chosen()], ['hand', ''], 'the pointer moving without Ctrl says the same');
});
await test('shapes, arrows and curves are drawn on top of each other, held by nothing', () => {
  for (const tool of ['line', 'arrow', 'double-arrow', 'curve', 'curve-arrow', 'rect', 'ellipse', 'diamond']) {
    open([obj('a', 'rect', [100, 300, 200, 360]), obj('b', 'rect', [400, 300, 500, 360])]);
    const before = JSON.stringify(page.annots);
    tools.setTool(tool);
    keys = ctrl; move(203, 331); assert.equal(held(), 0, 'no shape is offered to hold on to');
    drawOn([200, 330], [400, 310]); drawingOn(tool, tool);
    drawOn([200, 330], [350, 200]); drawingOn(tool, tool);
    assert.equal(page.annots.length, 4, tool);
    assert.equal(JSON.stringify(page.annots.slice(0, 2)), before, `${tool} leaves what was there alone`);
    assert.ok(page.annots.slice(2).every(a => !a.binds));
  }
});
await test('Shift still keeps it even, and Ctrl still keeps it out of line', () => {
  open([obj('a', 'rect', [100, 400, 200, 500])]);
  tools.setTool('rect');
  drawOn([103, 300], [196, 220]);
  near(last().rect, [103, 220, 196, 300], 'not pulled to the box above');
  drawOn([300, 300], [400, 260], { shiftKey: true });
  near(last().rect, [300, 200, 400, 300]);
  drawingOn('rect');
});
await test('what was chosen before is let go, an empty press adds nothing, and Escape stops only the one being drawn', () => {
  open([obj('a', 'rect', [100, 400, 200, 500])]);
  click(150, 450);
  assert.equal(chosen(), 'a');
  tools.setTool('line');
  drawOn([150, 450], [300, 450]); drawingOn('line');
  click(400, 400, ctrl); drawingOn('line');
  assert.equal(page.annots.length, 2);
  keys = ctrl; down(300, 450); move(400, 300); tools.cancel(); up();
  assert.deepEqual([page.annots.length, tools.tool, v.live.size], [2, 'line', 0]);
  drawOn([300, 450], [400, 300]); drawingOn('line');
  assert.equal(page.annots.length, 3);
});
await test('a shape of many clicks is finished with Enter or a double-click, and the next can start where it ended', () => {
  open();
  tools.setTool('polyline');
  click(100, 100, ctrl); click(200, 200, ctrl); click(300, 100, ctrl);
  assert.equal(page.annots.length, 0, 'it is still being drawn');
  keys = ctrl; assert.equal(tools.finishClickShape(), true); drawingOn('polyline');
  click(300, 100, ctrl); click(400, 200, ctrl); keys = ctrl; fire(host, 'dblclick', client(400, 200)); drawingOn('polyline');
  assert.deepEqual(page.annots.map(a => a.pts.map(Math.round)), [[100, 100, 200, 200, 300, 100], [300, 100, 400, 200]]);
  // Ctrl let go half way: the shape goes on, and is chosen when it is finished.
  click(400, 200, ctrl); letGo(); click(450, 300); click(500, 200);
  assert.equal(tools.finishClickShape(), true);
  assert.deepEqual([page.annots.length, tools.tool, chosen()], [3, 'hand', last().id]);
  assert.equal(tools.finishClickShape(), false, 'Enter does what it always does when nothing is being drawn');
});
await test('text is still typed: Ctrl and a press elsewhere places it and opens the next', () => {
  open();
  tools.setTool('text');
  const box = () => v.el.querySelectorAll('.inline-editor');
  click(100, 500, ctrl); assert.equal(box().length, 1);
  letGo();
  assert.equal(box().length, 1, 'letting go of Ctrl to type leaves the box open');
  box()[0].value = 'First';
  click(100, 300, ctrl);
  assert.deepEqual([page.annots.map(a => a.text).join(), box().length, tools.tool, chosen()], ['First', 1, 'text', '']);
  letGo(); box()[0].value = 'Second';
  click(400, 100);
  assert.deepEqual([page.annots.map(a => a.text).join(), box().length, tools.tool], ['First,Second', 0, 'hand']);
});
await test('Pan and the choosing tools do not know about it: Ctrl still adds to what is chosen', () => {
  open([obj('a', 'rect', [100, 100, 200, 200]), obj('b', 'rect', [300, 300, 400, 400])]);
  click(150, 150); click(350, 350, ctrl);
  assert.equal(chosen(), 'a b');
  letGo();
  assert.deepEqual([chosen(), tools.tool], ['a b', 'hand']);
  tools.setTool('multiselect');
  drag([250, 450], [450, 250], ctrl); letGo();
  assert.equal(chosen().includes('b'), true);
});

console.log('Lining up and nudging');
await test('the commands work as the page is seen and are single undo steps', () => {
  open(three(), { rotate: 90 });
  viewer.choose(page.id, ['a', 'b', 'c']);
  assert.deepEqual(tools.together(), { align: true, space: true, group: true, ungroup: false });
  tools.nudge(0, 10);
  assert.deepEqual([get('a').rect, s.undoLabel], [[110, 100, 160, 150], 'Move objects']);
  s.undo();
  assert.equal(tools.arrange('left'), true);
  assert.deepEqual([page.annots.map(a => a.rect[1]), s.undoLabel], [[100, 100, 100], 'Align objects']);
  assert.equal(tools.arrange('left'), false, 'already in line');
  s.undo();
  assert.deepEqual(page.annots.map(a => a.rect), three().map(a => a.rect));
  assert.equal(chosen(), 'a b c');
});

console.log('Page size');
await test('a page gets more room while everything stays where it is on the screen', () => {
  open([obj('a', 'rect', [100, 100, 200, 200])]);
  host.clientHeight = 300;
  viewer.relayout(false); viewer.setLogicalTop(200); mounted();
  const [, was] = client(100, 100);
  viewer.keepPlace(page, () => s.setCrop([page.id], () => [0, 0, 600, 650], 'Add space'));
  mounted();
  assert.deepEqual([page.crop, s.undoLabel], [[0, 0, 600, 650], 'Add space']);
  near([client(100, 100)[1]], [was]);
  s.undo(); mounted();
  assert.equal(page.crop, null);
  host.clientHeight = 800;
});
await test('nothing beside a page changes its size when it is dragged', () => {
  open([]);
  assert.equal(host.children[0].children.length, 1, 'only the page itself is there');
  const r = v.el.getBoundingClientRect();
  downAt([r.right + 3, 200]); moveAt([r.right + 60, 200]); up();
  assert.deepEqual([page.crop, s.undoStack.length], [null, 0]);
});

console.log('Seeing a change while its control is used');
const frames = new Map(), app = Object.assign(new m.App(), { viewer, tools, styleChanges: Promise.resolve(), drawStyleBar() { tools.live.check(); } });
let asked = 0, shows = 0, stored = 0;
globalThis.requestAnimationFrame = fn => { frames.set(++asked, fn); return asked; };
globalThis.cancelAnimationFrame = id => { frames.delete(id); };
const kept = new Map();
Object.assign(globalThis.localStorage, { getItem: k => kept.get(k) ?? null, setItem(k, text) { stored++; kept.set(k, text); } });
const preview = viewer.preview.bind(viewer);
viewer.preview = (...all) => { shows++; preview(...all); };
/** The next picture on the screen, and what it sets going. */
const frame = async () => { const now = [...frames.values()]; frames.clear(); for (const fn of now) fn(0); await new Promise(r => setTimeout(r, 0)); };
/** Everything about how an object looks on the page. */
const look = id => { const all = n => [n.tag, n.attrs, n.style, n.textContent, n.children.map(all)]; return JSON.stringify(all(drawn(id))); };
const choose = (annots, ...ids) => { open(annots); Object.assign(app, { session: s, sessions: [s] }); viewer.choose(page.id, ids); frames.clear(); shows = stored = 0; };
await test('the object follows the slider at most once a frame, and letting go is one change to undo', async () => {
  choose([obj('a', 'rect', [100, 300, 200, 400]), obj('b', 'rect', [300, 300, 400, 400])], 'a');
  assert.equal(m.getSettings().livePreview, true, 'it is on from the start');
  const before = look('a'), other = look('b');
  for (const width of [3, 4, 5]) app.showStyle({ width });
  assert.deepEqual([shows, look('a')], [0, before]);
  await frame();
  assert.deepEqual([shows, v.live.get('a').width, look('a') !== before, look('b')], [1, 5, true, other]);
  for (const width of [6, 7, 9]) { app.showStyle({ width }); await frame(); }
  assert.deepEqual([shows, get('a').width, s.canUndo, stored], [4, 2, false, 0], 'the document and the settings are not touched meanwhile');
  const shown = look('a');
  await app.applyStyle({ width: 9 });
  assert.deepEqual([get('a').width, look('a'), v.live.size, s.undoLabel], [9, shown, 0, 'Change style'], 'letting go changes nothing that is seen');
  s.undo();
  assert.deepEqual([get('a').width, look('a'), s.canUndo], [2, before, false]);
});
await test('opacity, corners, colour, fill and the size of letters are shown the way they will be', async () => {
  for (const patch of [{ opacity: 0.4 }, { round: 20 }, { color: '#00aa00' }, { fill: '#ffee00' }, { fontSize: 30 }]) {
    choose([patch.fontSize ? obj('a', 'text', [100, 300, 200, 400], { text: 'Hi', fontSize: 12 }) : obj('a', 'rect', [100, 300, 200, 400])], 'a');
    const before = look('a');
    app.showStyle(patch); await frame();
    const shown = look('a');
    assert.notEqual(shown, before, Object.keys(patch)[0]);
    await app.applyStyle(patch);
    assert.equal(look('a'), shown);
    s.undo();
    assert.deepEqual([look('a'), s.canUndo], [before, false]);
  }
});
await test('Escape shows it as it was, with nothing to undo, also when the picture was still to come', async () => {
  choose([obj('a', 'rect', [100, 300, 200, 400])], 'a');
  const before = look('a');
  app.showStyle({ width: 20 }); await frame(); app.showStyle(null);
  assert.deepEqual([look('a'), v.live.size, s.canUndo], [before, 0, false]);
  app.showStyle({ width: 20 }); app.showStyle(null); await frame();
  assert.deepEqual([look('a'), v.live.size, get('a').width], [before, 0, 2]);
});
await test('an angle is shown with the arrows that hold on, and is one change too', async () => {
  const link = arrow('l', [200, 350, 400, 350], { start: to('a', 1, 0.5) });
  choose([obj('a', 'rect', [100, 300, 200, 400]), link], 'a');
  const before = [look('a'), look('l')];
  tools.showTurn(90); await frame();
  const shown = [look('a'), look('l')];
  assert.ok(shown[0] !== before[0] && shown[1] !== before[1]);
  assert.deepEqual([get('l').pts, s.canUndo], [link.pts, false]);
  tools.showTurn(null);
  assert.deepEqual([look('a'), look('l')], before);
  tools.showTurn(90); await frame(); tools.turnTo(90);
  assert.deepEqual([[look('a'), look('l')], v.live.size, s.undoLabel], [shown, 0, 'Turn']);
  s.undo();
  assert.deepEqual([look('a'), look('l'), s.canUndo], [...before, false]);
});
await test('switched off, nothing moves until the control is let go', async () => {
  choose([obj('a', 'rect', [100, 300, 200, 400])], 'a');
  m.saveSettings({ livePreview: false });
  try {
    const before = look('a');
    app.showStyle({ width: 20 }); tools.showTurn(45); await frame();
    assert.deepEqual([shows, look('a'), tools.live.active], [0, before, false]);
    await app.applyStyle({ width: 20 });
    assert.deepEqual([get('a').width, s.undoLabel], [20, 'Change style']);
  } finally { m.saveSettings({ livePreview: true }); }
});
await test('locked and hidden objects are never shown changed, nor changed', async () => {
  choose([obj('a', 'rect', [100, 300, 200, 400]), obj('k', 'rect', [300, 300, 400, 400], { locked: true }), obj('h', 'rect', [300, 100, 400, 200], { hidden: true })], 'a', 'k', 'h');
  const lockedOne = look('k');
  app.showStyle({ width: 9 }); tools.live.check(); await frame();
  assert.deepEqual([[...v.live.keys()], look('k'), drawn('h')], [['a'], lockedOne, undefined]);
  await app.applyStyle({ width: 9 });
  assert.deepEqual(['a', 'k', 'h'].map(id => get(id).width), [9, 2, 2]);
  // Hidden or locked from the Layers list while its slider is being dragged.
  for (const more of [{ hidden: true }, { locked: true }]) {
    choose([obj('a', 'rect', [100, 300, 200, 400])], 'a');
    app.showStyle({ width: 9 }); await frame();
    s.replaceAnnot(page, get('a'), { ...get('a'), ...more });
    const now = drawn('a') && look('a');
    app.showStyle({ width: 12 }); await frame();
    assert.deepEqual([drawn('a') && look('a'), get('a').width], [now, 2]);
    await app.applyStyle({ width: 12 });
    assert.equal(get('a').width, 2);
  }
});
await test('what the file itself draws is held back once, and drawn by it again after Escape', async () => {
  const start = () => {
    choose([obj('a', 'rect', [98.5, 98.5, 201.5, 201.5], { ghost: true, importedFrom: '9R' })], 'a');
    const calls = [], hold = s.holdGhosts.bind(s);
    s.holdGhosts = (on, list, held) => { calls.push(`${list.map(a => a.id)} ${held}`); hold(on, list, held); };
    return calls;
  };
  let calls = start();
  for (const width of [4, 5, 6]) { app.showStyle({ width }); await frame(); }
  assert.deepEqual([calls, get('a').ghost], [['a true'], true]);
  app.showStyle(null);
  assert.deepEqual([calls, get('a').ghost, s.canUndo], [['a true', 'a false'], true, false]);
  calls = start();
  app.showStyle({ width: 6 }); await frame(); await app.applyStyle({ width: 6 });
  assert.deepEqual([calls, get('a').ghost, get('a').width], [['a true'], undefined, 6], 'from now on it is drawn here');
});
await test('choosing something else or another document lets go of it, and an agent changing the object wins', async () => {
  const two = () => [obj('a', 'rect', [100, 300, 200, 400]), obj('b', 'rect', [300, 300, 400, 400])];
  choose(two(), 'a');
  let before = look('a');
  app.showStyle({ width: 9 }); await frame();
  viewer.choose(page.id, ['b']); app.drawStyleBar();
  assert.deepEqual([look('a'), v.live.size, tools.live.active], [before, 0, false]);
  app.showStyle({ width: 9 }); viewer.choose(page.id, ['a']); await frame();
  assert.deepEqual([look('a'), v.live.size], [before, 0], 'not even with the next frame');
  app.showStyle({ width: 9 }); await frame();
  s.replaceAnnot(page, get('a'), { ...get('a'), color: '#ff0000' });
  app.showStyle({ width: 10 }); await frame();
  assert.deepEqual([v.live.get('a').color, v.live.get('a').width], ['#ff0000', 10]);
  await app.applyStyle({ width: 10 });
  assert.deepEqual([get('a').color, get('a').width], ['#ff0000', 10]);
  app.showStyle({ width: 30 }); const old = page; choose(two(), 'a'); await frame();
  assert.deepEqual([old.annots.find(a => a.id === 'a').width, v.live.size], [10, 0]);
});
await test('something slow to work out is never done twice at once, and only the latest is shown', async () => {
  choose([obj('a', 'rect', [100, 300, 200, 400])], 'a');
  const waiting = [], slow = width => () => new Promise(done => waiting.push(() => done([{ before: get('a'), after: { ...get('a'), width } }])));
  tools.live.show(slow(3)); await frame();
  tools.live.show(slow(4)); await frame(); tools.live.show(slow(5)); await frame();
  assert.deepEqual([waiting.length, shows], [1, 0]);
  waiting.shift()(); await frame(); await frame();
  assert.deepEqual([waiting.length, v.live.get('a').width], [1, 3]);
  waiting.shift()(); await frame(); await frame();
  assert.deepEqual([waiting.length, v.live.get('a').width], [0, 5]);
  // The slider is picked up again while the first change is still being made.
  const first = app.applyStyle({ width: 5 });
  app.showStyle({ width: 8 });
  await first; await frame();
  assert.deepEqual([get('a').width, v.live.get('a').width], [5, 8]);
  await app.applyStyle({ width: 8 });
  assert.deepEqual([get('a').width, v.live.size, tools.live.active, frames.size], [8, 0, false, 0]);
});

console.log('The formatting bar comes and goes');
// The bar in a strip of 40 above or below the page area of 800, which scrolls no further than a window lets it.
const bar = new El('div'), column = new El('div'), stage = new El('div'), HEIGHT = 40;
column.className = 'pane-col'; bar.className = 'style-bar';
Object.defineProperties(bar, { offsetHeight: { get: () => (bar.hidden ? 0 : HEIGHT) } });
let scrolled = 0;
/** Runs tests with the page area in its column, then puts it back as the other tests have it. */
const inColumn = async run => {
  const home = host.parent, above = () => (bar.hidden || bar.dataset.place !== 'tabs' ? 0 : HEIGHT), sizer = viewer.sizer;
  const most = () => Math.max(0, parseFloat(sizer.style.height) - host.clientHeight);
  stage.append(host); column.append(bar, stage); bar.hidden = true; scrolled = 0;
  Object.defineProperties(host, {
    clientHeight: { configurable: true, get: () => 800 - (bar.hidden || !['tabs', 'bottom'].includes(bar.dataset.place) ? 0 : HEIGHT) },
    scrollTop: { configurable: true, get: () => Math.min(scrolled, most()), set: top => { scrolled = Math.max(0, Math.min(top, most())); } },
    getBoundingClientRect: { configurable: true, value: () => ({ left: 0, top: above(), right: 1000, bottom: above() + host.clientHeight, width: 1000, height: host.clientHeight }) },
  });
  try { await run(); } finally {
    viewer.fit = 'none'; viewer.scale = 1; bar.hidden = true;
    for (const [k, value] of [['clientHeight', 800], ['scrollTop', 0]]) Object.defineProperty(host, k, { configurable: true, writable: true, value });
    delete host.getBoundingClientRect;
    host.remove(); home?.append(host);
  }
};
const show = on => viewer.keepStill(() => { bar.hidden = !on; });
/** Where the first page is on the screen. */
const onScreen = () => Math.round(host.getBoundingClientRect().top + viewer.pageBox(0).y - viewer.logicalTop());
const paper = (pages, place) => {
  bar.dataset.place = place; bar.hidden = true;
  const doc = new m.Session('Book.pdf');
  doc.pages = Array.from({ length: pages }, () => doc.blankPage(600, 600));
  viewer.attach(doc); viewer.setLogicalTop(0);
  return doc;
};
await inColumn(async () => {
  await test('the page stays where it is on screen, at the start, in the middle and at the end, long and short', () => {
    for (const place of ['tabs', 'bottom']) for (const pages of [1, 6]) for (const top of [0, 25, 900, 1e6]) {
      paper(pages, place); viewer.setLogicalTop(top);
      const at = onScreen(), from = viewer.logicalTop(), why = `${place}, ${pages} pages, from ${from}`;
      show(true); assert.equal(onScreen(), at, `${why}: chosen`);
      // The window says a moment later that the page area has another size.
      viewer.relayout(true); assert.equal(onScreen(), at, `${why}: settled`);
      show(false); viewer.relayout(true);
      assert.deepEqual([onScreen(), viewer.logicalTop()], [at, from], `${why}: let go`);
    }
  });
  await test('no scrollbar comes for a short page, and nothing of the extra room is left afterwards', () => {
    paper(1, 'tabs');
    const height = viewer.sizer.style.height;
    show(true); assert.deepEqual([host.classList.contains('extra-room'), viewer.sizer.style.height], [true, '800px']);
    show(false); assert.deepEqual([host.classList.contains('extra-room'), viewer.sizer.style.height], [false, height]);
    paper(6, 'tabs'); show(true);
    assert.equal(host.classList.contains('extra-room'), false, 'a long one has its scrollbar already');
  });
  await test('a page fitted to the window keeps its size', () => {
    for (const place of ['tabs', 'bottom']) {
      paper(3, place); viewer.fit = 'page'; viewer.relayout(true);
      const { scale } = viewer;
      show(true); viewer.relayout(true); assert.equal(viewer.scale, scale, place);
      show(false); viewer.relayout(true); assert.equal(viewer.scale, scale, place);
      viewer.fit = 'none'; viewer.scale = 1;
    }
  });
  await test('changing tabs back and forth never makes a page drift, with or without the bar', () => {
    const first = paper(6, 'tabs');
    viewer.setLogicalTop(1000);
    const at = onScreen(), second = new m.Session('Other.pdf');
    second.pages = [second.blankPage(600, 600)];
    for (let i = 0; i < 4; i++) {
      show(true); viewer.attach(second); show(i % 2 === 0); viewer.attach(first); show(false);
      assert.equal(onScreen(), at, `round ${i + 1}`);
    }
    const kept = viewer.viewState(); show(true);
    assert.deepEqual(viewer.viewState(), kept, 'kept for the next start as it is without the bar');
    viewer.restoreView(kept); show(false);
    assert.equal(onScreen(), at);
  });
  await test('its own scrolling is told from the user\'s, so a menu that was just opened stays', () => {
    paper(6, 'tabs'); viewer.setLogicalTop(500);
    assert.equal(viewer.wasHeld(), false);
    show(true); assert.deepEqual([viewer.wasHeld(), viewer.wasHeld()], [true, false], 'only once');
    show(false); viewer.setLogicalTop(700); assert.equal(viewer.wasHeld(), false);
    // In the title bar and over the page it takes no room, so nothing is moved.
    for (const place of ['title', 'floating']) { paper(6, place); viewer.setLogicalTop(500); show(true); assert.deepEqual([viewer.logicalTop(), viewer.wasHeld()], [500, false], place); }
  });
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
