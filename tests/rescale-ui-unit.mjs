// Tests for the Rescale page window: typing a size, the lock, the scale, ready-made sizes, every page, mistakes and undo.
// The Add space window is at the end.
// No browser: the page is a small stand-in, and drawing the preview picture is left out.
import { build } from 'esbuild';
import assert from 'node:assert/strict';

const bundle = await build({
  stdin: {
    contents: `export * from './src/ui/rescale.ts'; export { showAddSpace } from './src/ui/addSpace.ts'; export { fitPage } from './src/features/rescale.ts'; export { Session } from './src/core/session.ts';`,
    resolveDir: process.cwd(), loader: 'ts',
  },
  bundle: true, write: false, format: 'esm', logLevel: 'error',
  plugins: [{ name: 'stand-ins', setup(b) {
    b.onResolve({ filter: /\/(engine|widgets|panels|colorpicker)$/ }, args => (args.importer.includes('node_modules') ? undefined : { path: args.path, namespace: 'stand-in' }));
    b.onLoad({ filter: /.*/, namespace: 'stand-in' }, () => ({
      contents: `export const openPdf = () => { throw new Error('not here'); }, loadGhosts = async () => {}, pendingLooks = new Set(), colourButton = () => {},
        isCancelled = () => false, drawAnnotsOnCanvas = async () => {}, renderToCanvas = () => ({ promise: Promise.resolve(), cancel() {} });`,
    }));
  } }],
});

// ---- The page ----

const listeners = new Set();
globalThis.Node = class {};
globalThis.Element = class extends Node {};
class El extends Element {
  children = []; parent = null; style = {}; dataset = {}; attrs = {}; className = ''; on = {}; words = '';
  id = ''; type = ''; min = ''; max = ''; step = ''; title = ''; hidden = false; disabled = false; checked = false; selected = false; #value;
  constructor(tag) { super(); this.tag = tag; }
  append(...items) { for (const c of items) { if (c instanceof El) { c.remove(); c.parent = this; this.children.push(c); } else this.words += c; } }
  remove() { if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1); this.parent = null; }
  setAttribute(k, v) { this.attrs[k] = v; }
  addEventListener(type, fn) { this.on[type] = fn; }
  contains(el) { return !!el && (el === this || this.contains(el.parent)); }
  get textContent() { return this.words + this.children.map(c => c.textContent).join(' '); }
  set textContent(v) { for (const c of [...this.children]) c.remove(); this.words = v; }
  get value() { return this.tag === 'select' ? this.#value ?? (this.children.find(o => o.selected) ?? this.children[0]).value : this.#value ?? ''; }
  set value(v) {
    if (this.tag === 'select') assert.ok(this.children.some(o => o.value === v), `${this.id} has no option ${v}`);
    this.#value = String(v);
  }
  get classList() {
    return { toggle: (name, on) => { this.className = [...this.className.split(' ').filter(c => c && c !== name), ...(on ? [name] : [])].join(' '); } };
  }
  is(name) { return name[0] === '.' ? this.className.split(' ').includes(name.slice(1)) : this.tag === name; }
  /** Looks only at the last part of each selector, which is enough here. */
  querySelectorAll(list) {
    const wanted = list.split(', ').map(sel => sel.split(' ').pop());
    return this.children.flatMap(c => [...(wanted.some(w => c.is(w)) ? [c] : []), ...c.querySelectorAll(list)]);
  }
  querySelector(list) { return this.querySelectorAll(list)[0] ?? null; }
  get firstElementChild() { return this.children[0] ?? null; }
  closest(sel) { return this.is(sel) ? this : this.parent?.closest(sel) ?? null; }
  focus() { document.activeElement = this; }
  select() { this.picked = true; }
}
globalThis.HTMLTextAreaElement = class {};
globalThis.HTMLButtonElement = class {};
// Real, because Enter in a search box is left to the search while in any other box it applies.
globalThis.HTMLInputElement = class { static [Symbol.hasInstance](el) { return el instanceof El && el.tag === 'input'; } };
const body = new El('body');
globalThis.document = {
  body, activeElement: null, createElement: tag => new El(tag), createElementNS: (_, tag) => new El(tag),
  querySelectorAll: list => body.querySelectorAll(list),
  addEventListener: (_, fn) => listeners.add(fn), removeEventListener: (_, fn) => listeners.delete(fn),
};

const m = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'));

const rest = () => new Promise(r => setTimeout(r, 2));
const MM = 72 / 25.4, A4 = [210 * MM, 297 * MM];
const find = id => body.querySelectorAll('input, select, small').find(el => el.id === id);
const field = id => find(`rs-${id}`).value;
const type = (id, value) => { const el = find(`rs-${id}`); el.value = value; el.on.input({ target: el }); };
const button = words => body.querySelectorAll('button').find(b => b.textContent === words);
const click = words => { const b = button(words); assert.equal(b.disabled, false, `${words} is on`); b.on.click({}); };
const key = (name, el) => {
  const e = { key: name, target: el, preventDefault() {}, stopPropagation() {} };
  for (const fn of [...listeners]) fn(e);
  el.on.keydown?.(e);
};
const result = () => body.querySelector('.rs-result').textContent;
const isOpen = () => !!body.querySelector('.rescale');
const near = (got, want, label) => got.forEach((v, i) => assert.ok(Math.abs(v - want[i]) < 0.02, `${label}: got ${got}, expected ${want}`));

/** Opens the window on the first of these blank pages. It remembers the last unit, so each test says which it wants. */
async function open(sizes = [A4], unit = 'mm') {
  const s = new m.Session('Blank.pdf');
  s.pages = sizes.map(([w, h]) => s.blankPage(w, h));
  const app = { session: s, sessions: [s], viewer: { current: 0 }, tools: { settle: async () => {} } };
  const done = m.showRescale(app);
  await rest();
  if (unit) type('unit', unit);
  return { s, page: s.pages[0], done };
}
const finish = async ({ done }) => { click('Rescale'); await done; };

let passed = 0, failed = 0;
const test = async (name, fn) => {
  try { await fn(); passed++; console.log(`  ok    ${name}`); }
  catch (err) { failed++; console.log(`  FAIL  ${name}\n        ${err.message}`); }
  if (isOpen()) { click('Cancel'); await rest(); }
};

console.log('Rescale page window');
await test('it opens on the width, with the size now, and nothing to do yet', async () => {
  await open();
  assert.deepEqual([field('width'), field('height'), field('unit'), field('scale')], ['210', '297', 'mm', '100']);
  assert.equal(document.activeElement, find('rs-width'));
  assert.equal(find('rs-width').picked, true);
  assert.equal(button('Rescale').disabled, true);
  assert.match(result(), /This is the size now/);
  assert.deepEqual([button('Portrait').attrs['aria-pressed'], button('Landscape').attrs['aria-pressed']], ['true', 'false']);
  assert.ok(button('Rescale').closest('.dialog-foot').parent.is('.dialog'), 'the buttons are outside the part that scrolls');
});

await test('with the lock on, one side follows the other, and Enter applies it as one undo step', async () => {
  const w = await open();
  type('width', '105');
  assert.deepEqual([field('width'), field('height'), field('scale'), field('size')], ['105', '148.5', '50', 'custom']);
  assert.match(result(), /Content at 50%.*No blank margins/);
  key('Enter', find('rs-width'));
  await w.done;
  near(w.page.view, [0, 0, A4[0] / 2, A4[1] / 2], 'page');
  assert.equal(body.querySelector('.toasts').children.at(-1).textContent, 'Page 1 is now 105 × 148.5 mm. Ctrl+Z to undo.');
  w.s.undo();
  near(w.page.view, [0, 0, ...A4], 'after undo');
  assert.equal(w.s.canUndo, false);
});

await test('with the lock off, the sides are free and the margins are shown', async () => {
  const w = await open([[200, 400]], 'pt');
  find('rs-lock').checked = false;
  type('width', '400');
  assert.deepEqual([field('width'), field('height'), field('scale')], ['400', '400', '100']);
  assert.match(result(), /400 × 400 pt.*Content at 100%.*Blank margins \(striped\): 100 pt left and right/);
  type('height', '900');
  assert.deepEqual([field('width'), field('scale')], ['400', '200']);
  assert.match(result(), /50 pt above and below/);
  const { style } = body.querySelector('.rs-sheet'), inner = body.querySelector('.rs-content').style, was = body.querySelector('.rs-before').style;
  near([style.width, style.height, inner.width, inner.height, was.height].map(parseFloat), [44.44, 100, 100, 88.89, 44.44], 'preview');
  await finish(w);
  assert.deepEqual(w.page.view, [0, 0, 400, 900]);
});

await test('the preview uses the same fit as the page itself', () => {
  const page = { view: [0, 0, 200, 300], crop: null, baseRotate: 90, rotate: 0 }, to = { width: 500, height: 700 };
  const { fit } = m.fitPage(page, to), seen = m.placed({ width: 300, height: 200 }, to);
  near([seen.k, seen.top, seen.side], [fit.k, fit.x, fit.y], 'fit');
});

await test('the scale keeps the shape, by typing or with a button', async () => {
  const w = await open();
  type('scale', '150');
  assert.deepEqual([field('width'), field('height'), field('scale')], ['315', '445.5', '150']);
  click('50%');
  assert.deepEqual([field('width'), field('height'), field('scale')], ['105', '148.5', '50']);
  click('100%');
  assert.equal(button('Rescale').disabled, true);
  type('size', 'letter');
  const [k, shape] = [Number(field('scale')), field('width') / field('height')];
  assert.ok(k < 100 && k > 90, 'A4 on Letter');
  click('200%');
  assert.equal(field('scale'), '200');
  near([field('width') / field('height')], [shape], 'shape');
  await finish(w);
  near([w.page.view[2] / w.page.view[3]], [612 / 792], 'page shape');
});

await test('changing the unit keeps the exact size, and it is remembered', async () => {
  const w = await open([[612, 792]]);
  type('unit', 'in');
  assert.deepEqual([field('width'), field('height'), find('rs-width').step], ['8.5', '11', '0.1']);
  type('size', 'a4');
  type('unit', 'pt');
  type('unit', 'mm');
  assert.deepEqual([field('width'), field('height')], ['210', '297']);
  type('unit', 'in');
  await finish(w);
  near(w.page.view, [0, 0, ...A4], 'exact A4');
  await open([A4], null);
  assert.equal(field('unit'), 'in');
});

await test('a mistake is explained beside its field, and stops Rescale', async () => {
  const w = await open();
  type('width', '5');
  assert.equal(find('rs-size-error').textContent, 'Each side: 12.7 to 5080 mm.');
  assert.deepEqual([find('rs-width').attrs['aria-invalid'], find('rs-height').attrs['aria-invalid']], ['true', 'false']);
  document.activeElement = null;
  click('Rescale');
  assert.ok(isOpen());
  assert.equal(document.activeElement, find('rs-width'));
  type('width', '');
  assert.equal(field('height'), '');
  key('Enter', find('rs-width'));
  assert.ok(isOpen());
  type('scale', '0');
  assert.match(find('rs-scale-error').textContent, /Each side/);
  assert.equal(find('rs-size-error').textContent, '');
  type('scale', '80');
  assert.deepEqual([find('rs-scale-error').textContent, field('width'), field('height')], ['', '168', '237.6']);
  find('rs-lock').checked = false;
  type('width', '12.7');
  type('height', '5080');
  assert.equal(find('rs-size-error').textContent, '', 'the limits themselves are allowed');
  await finish(w);
  near(w.page.view, [0, 0, 36, 14400], 'page');
});

await test('ready-made sizes, and turning them', async () => {
  const w = await open([[800, 600]]);
  type('size', 'a5');
  assert.deepEqual([field('width'), field('height')], ['210', '148'], 'it stays landscape');
  click('Portrait');
  assert.deepEqual([field('width'), field('height'), field('size')], ['148', '210', 'a5']);
  type('width', '100');
  assert.equal(field('size'), 'custom');
  type('size', 'original');
  assert.equal(button('Rescale').disabled, true);
  type('size', 'a5');
  await finish(w);
  near(w.page.view, [0, 0, 210 * MM, 148 * MM], 'A5 landscape');
});

await test('the most common size and another page, with a wrong page number', async () => {
  let w = await open([[300, 400], [600, 800], [600, 800], [500, 500]]);
  assert.match(find('rs-size').textContent, /Most common size in this PDF \(211\.7 × 282\.2 mm\)/);
  type('size', 'common');
  assert.equal(field('scale'), '200');
  await finish(w);
  assert.deepEqual(w.page.view, [0, 0, 600, 800]);

  w = await open([[300, 400], [600, 800], [500, 500]]);
  assert.equal(find('rs-page').closest('.field-row').hidden, true);
  type('size', 'page');
  assert.equal(find('rs-page').closest('.field-row').hidden, false);
  assert.equal(field('page'), '2');
  type('page', '9');
  assert.equal(find('rs-page-error').textContent, 'No such page.');
  type('page', '3');
  assert.equal(find('rs-page-error').textContent, '');
  assert.match(result(), /Blank margins/);
  assert.equal(button('Portrait').disabled, true, 'a square has no orientation');
  await finish(w);
  assert.deepEqual(w.page.view, [0, 0, 500, 500]);
});

await test('a page still being read never replaces what was typed since', async () => {
  const w = await open([[300, 400], [600, 800]]);
  const other = w.s.pages[1];
  let arrive;
  other.sized = false;
  w.s.pdfPage = p => (p === other ? new Promise(r => { arrive = () => { other.sized = true; r(null); }; }) : Promise.resolve(null));
  type('size', 'page');
  assert.match(result(), /Reading page sizes/);
  assert.equal(button('Rescale').disabled, true);
  type('width', '150');
  arrive();
  await rest();
  assert.deepEqual([field('width'), field('size')], ['150', 'custom']);
  other.sized = false;
  type('size', 'page');
  arrive();
  await rest();
  assert.equal(field('scale'), '200');
});

await test('Escape and Cancel change nothing', async () => {
  let w = await open();
  type('width', '100');
  key('Escape', find('rs-width'));
  await w.done;
  assert.equal(isOpen(), false);
  assert.equal(w.s.canUndo, false);
  w = await open();
  type('width', '100');
  click('Cancel');
  await w.done;
  assert.deepEqual([w.s.canUndo, w.s.dirty], [false, false]);
});

await test('every page can get the size, as one undo step', async () => {
  const w = await open([[300, 400], [600, 800], [500, 500]], 'pt');
  assert.deepEqual([button('This page').attrs['aria-pressed'], button('Rescale').disabled], ['true', true]);
  click('All 3 pages');
  assert.match(body.querySelector('.rescale').textContent, /Page 1 is 300 × 400 pt\. All 3 pages get the size below/);
  assert.match(result(), /New size: 300 × 400 pt.*2 of 3 pages will change\. The picture shows page 1/, 'this page has the size, the others do not');
  type('width', '600');
  assert.match(result(), /2 of 3 pages will change/);
  click('This page');
  assert.match(result(), /Content at 200%/);
  click('All 3 pages');
  click('Rescale all pages');
  await w.done;
  assert.deepEqual(w.s.pages.map(p => p.view), Array(3).fill([0, 0, 600, 800]));
  assert.equal(body.querySelector('.toasts').children.at(-1).textContent, '2 pages are now 600 × 800 pt. Ctrl+Z to undo.');
  w.s.undo();
  assert.deepEqual([w.s.pages.map(p => p.view[3]), w.s.canUndo], [[400, 800, 500], false]);
});

await test('a one-page document has no choice of pages, and equal pages have nothing to do', async () => {
  let w = await open();
  assert.equal(button('This page'), undefined);
  click('Cancel');
  await w.done;
  w = await open([A4, A4]);
  click('All 2 pages');
  assert.equal(button('Rescale all pages').disabled, true);
  assert.match(result(), /Every page has this size/);
});

console.log('Add space window');
/** Opens it on the first of these pages, types the amounts in mm and applies them. */
async function addSpace(s, amounts, pages) {
  const app = { session: s, sessions: [s], viewer: { current: 0, session: s, keepPlace: (_, change) => change() }, tools: { settle: async () => {} } };
  const done = m.showAddSpace(app);
  await rest();
  for (const [side, mm] of Object.entries(amounts)) find(`f-${side}`).value = mm;
  if (pages) find('f-pages').value = pages;
  click('Add space');
  await done;
  return body.querySelector('.toasts').children.at(-1).textContent;
}
const blank = (...sizes) => { const s = new m.Session('Blank.pdf'); s.pages = sizes.map(([w, h]) => s.blankPage(w, h)); return s; };
await test('room goes to this page only, and a minus number takes it away again', async () => {
  const s = blank(A4, A4);
  assert.equal(await addSpace(s, { right: 50 }), 'Page 1 is now 260 × 297 mm. Ctrl+Z to undo.');
  near(s.pages[0].crop, [0, 0, A4[0] + 142, A4[1]], 'in whole points');
  assert.equal(s.pages[1].crop, null);
  assert.equal(await addSpace(s, { right: -80 }), 'Page 1 is now 210 × 297 mm. Ctrl+Z to undo.');
  assert.equal(s.pages[0].crop, null, 'the page itself is never cut');
  s.undo(); s.undo();
  assert.deepEqual([s.pages[0].crop, s.canUndo], [null, false]);
});
await test('room goes to every page as one undo step, on the side as it is seen', async () => {
  const s = blank([600, 800], [600, 800]);
  s.pages[1].rotate = 90;
  assert.equal(await addSpace(s, { bottom: 254 }, 'all'), 'The space on 2 pages was changed. Ctrl+Z to undo.');
  assert.deepEqual(s.pages.map(p => p.crop), [[0, -720, 600, 800], [0, 0, 1320, 800]]);
  s.undo();
  assert.deepEqual([s.pages.map(p => p.crop), s.canUndo], [[null, null], false]);
  assert.match(await addSpace(s, {}, 'all'), /Nothing changed/);
  assert.equal(s.canUndo, false);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
