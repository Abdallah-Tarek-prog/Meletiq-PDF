// CLI tests for "Insert page after" taking the page's colour under the pointer. No browser: the real menu and
// insert code cut from app.ts, the real document model, save engine and page reader run in Node, and pages are
// drawn in memory.
import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { createCanvas } from '@napi-rs/canvas';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';

// ---- The real code ----

const app = (await readFile('src/app.ts', 'utf8')).replaceAll('\r\n', '\n');
const method = name => {
  const at = app.search(new RegExp(`^  (?:private )?(?:async )?${name}\\(`, 'm'));
  assert.ok(at >= 0, `app.ts has no ${name}`);
  return app.slice(at, app.indexOf('\n  }\n', at) + 5);
};
const bundle = async (contents, plugins = []) => {
  const made = await build({ stdin: { contents, resolveDir: process.cwd(), loader: 'ts' }, bundle: true, write: false, format: 'esm', platform: 'node', logLevel: 'error', plugins });
  return import('data:text/javascript;base64,' + Buffer.from(made.outputFiles[0].contents).toString('base64'));
};

globalThis.window = globalThis;
globalThis.requestAnimationFrame = fn => setTimeout(() => fn(performance.now()), 0);
globalThis.location ??= { hostname: 'local', origin: 'http://local' };
globalThis.localStorage = { getItem: () => null, setItem() {} };
/** Reads of the copies that page colours are read from: how big each copy was, and what was read of it. */
let reads = [], unreadable = false;
globalThis.document = { createElement: tag => {
  assert.equal(tag, 'canvas');
  const c = createCanvas(1, 1), get = c.getContext.bind(c);
  c.getContext = (...how) => {
    const g = get(...how), read = g.getImageData.bind(g);
    g.getImageData = (...at) => { if (unreadable) throw new Error('lost'); reads.push([c.width, c.height, ...at.slice(2)]); return read(...at); };
    return g;
  };
  return c;
} };
globalThis.getSelection = () => null;
globalThis.__pdfjs = pdfjs;

/** The save engine, answering in this process instead of a background worker. */
const engine = { postMessage(data) { this.reply?.({ data }); } };
globalThis.self = engine;
await bundle(`import './src/workers/edit.worker.ts';`);
globalThis.Worker = class {
  constructor() { engine.reply = m => this.onmessage(m); }
  postMessage(data) { void engine.onmessage({ data: structuredClone(data) }); }
  terminate() {}
};

const m = await bundle(`
  import { toPdf, viewportFor } from './src/core/model.ts';
  import { samplePageColour } from './src/features/images.ts';
  import { makePaperPdf } from './src/ui/createdoc.ts';
  import { pageColourAt, pixelAt } from './src/view/pageColour.ts';
  const showMenu = (x, y, items) => { globalThis.__menu = items; }, toast = () => {}, keyLabel = () => '', safe = fn => fn, findPicture = async () => null;
  export class App { ${['onPageMenu', 'copyImageItem', 'insertBlank', 'pageDefaults'].map(method).join('\n')} }
  export { makePaperPdf, pageColourAt, pixelAt, viewportFor };
  export { Session } from './src/core/session.ts';
  export { buildFile } from './src/core/jobs.ts';`, [{
  name: 'node', setup(b) {
    b.onResolve({ filter: /^pdfjs-dist$/ }, () => ({ path: 'pdfjs', namespace: 'node' }));
    b.onResolve({ filter: /\/scripts$/ }, args => ({ path: args.path, namespace: 'none' }));
    b.onLoad({ filter: /.*/, namespace: 'node' }, () => ({ contents: 'module.exports = globalThis.__pdfjs;', loader: 'js' }));
    b.onLoad({ filter: /.*/, namespace: 'none' }, () => ({ contents: 'export const fieldCommitted = null, pressFileButton = null, pressOwnButton = null;' }));
  },
}]);
// After the app's own code, which points this at the installed copy.
pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL('node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs').href;

let passed = 0, failed = 0;
const test = async (name, fn) => {
  try { await fn(); passed++; console.log(`  ok    ${name}`); }
  catch (err) { failed++; console.log(`  FAIL  ${name}\n        ${err.stack.replace(/data:text\/javascript[\w;,+/=]+/g, 'bundle')}`); }
};

// ---- A page on screen ----

/** A drawn picture: a ground colour, then coloured boxes given as shares of it. Like a page's, it only shows, and cannot be read itself. */
function picture(w, h, ground, boxes = []) {
  const c = createCanvas(w, h), g = c.getContext('2d');
  if (ground) { g.fillStyle = ground; g.fillRect(0, 0, w, h); }
  for (const [colour, x, y, bw, bh] of boxes) { g.fillStyle = colour; g.fillRect(x * w, y * h, bw * w, bh * h); }
  g.getImageData = () => { throw new Error('a page picture cannot be read'); };
  c.getContext = () => null;
  return c;
}
globalThis.DOMPoint = class { constructor(x, y) { this.x = x; this.y = y; } matrixTransform(f) { return f(this); } };
globalThis.getComputedStyle = el => ({ fill: 'none', fillOpacity: '1', opacity: '1', ...el.look });
/** A locked or flattened shape on the page: its classes, its box on screen, and how it is filled. */
const over = (classes, [x, y, w, h], look, group = {}) => {
  const el = { look, getScreenCTM: () => ({ inverse: () => p => p }), isPointInFill: p => p.x >= x && p.x < x + w && p.y >= y && p.y < y + h, closest: () => ({ look: group }) };
  return { classes, el };
};
const shapes = (...list) => ({ querySelectorAll: selector => {
  const [, any, none] = /^:is\((.+?)\):not\((.+?)\) /.exec(selector).map(s => s.match(/\.[\w-]+/g)?.map(c => c.slice(1)));
  return list.filter(s => any.some(c => s.classes.includes(c)) && !none.some(c => s.classes.includes(c))).map(s => s.el);
} });
/** A page as the viewer keeps it: where it is on screen, its picture, and the sharper part when zoomed far in. */
const view = (canvas, { left = 100, top = 50, w = 400, h = 600, shown = 1, detail = null, box = null, detailScale = 0, stale = false, above = shapes() } = {}) => ({
  el: { style: { width: w + 'px', height: h + 'px' }, getBoundingClientRect: () => ({ left, top, width: w * shown, height: h * shown }) },
  canvas, detail, detailBox: box, detailScale, detailStale: stale, annotsG: above,
});
/** Left half red, right half blue, with a green band along the bottom tenth. */
const BANDS = ['#ff0000', [['#0000ff', 0.5, 0, 0.5, 1], ['#00ff00', 0, 0.9, 1, 0.1]]];
const RED = '#ff0000', BLUE = '#0000ff', GREEN = '#00ff00';

console.log('The colour under the pointer');

await test('it is the colour where the pointer is, at any zoom, scroll position and screen scale', () => {
  for (const zoom of [0.25, 1, 1.37, 4]) for (const dpr of [1, 1.25, 2.5]) for (const [left, top] of [[100, 50], [-300, -900.5], [12.4, 7.7]]) {
    const w = 400 * zoom, h = 600 * zoom, v = view(picture(Math.round(w * dpr), Math.round(h * dpr), ...BANDS), { left, top, w, h });
    const at = (fx, fy) => m.pageColourAt(v, left + w * fx, top + h * fy, zoom), what = `zoom ${zoom}, screen ${dpr}, page at ${left}, ${top}`;
    assert.equal(at(0.25, 0.4), RED, what); assert.equal(at(0.75, 0.4), BLUE, what); assert.equal(at(0.25, 0.95), GREEN, what);
    assert.equal(at(0.48, 0.4), RED, what); assert.equal(at(0.52, 0.4), BLUE, what);
  }
});

await test('it holds while the page is stretched for a moment during a zoom, and at the page\'s very edges', () => {
  const v = view(picture(400, 600, ...BANDS), { shown: 1.5 });
  assert.equal(m.pageColourAt(v, 100 + 600 * 0.25, 50 + 10, 1), RED);
  assert.equal(m.pageColourAt(v, 100 + 600 * 0.75, 50 + 10, 1), BLUE);
  assert.equal(m.pageColourAt(v, 100, 50, 1), RED);
  assert.equal(m.pageColourAt(v, 699.99, 949.99, 1), GREEN);
});

await test('one pixel is read, never the whole page', () => {
  reads = [];
  m.pageColourAt(view(picture(2000, 3000, ...BANDS)), 200, 200, 1);
  assert.deepEqual(reads, [[1, 1, 1, 1]]);
});

await test('zoomed far in, the sharp part is read where it is up to date, and the page itself everywhere else', () => {
  // The page picture is all grey, so what comes from the sharp part is easy to tell apart.
  const base = picture(400, 600, '#808080'), sharp = picture(1000, 800, ...BANDS), box = { x: 800, y: 1000, w: 1000, h: 800 };
  const zoomed = more => view(base, { left: -700, top: -900, w: 4000, h: 6000, detail: sharp, box, detailScale: 10, ...more });
  const at = (v, x, y, scale = 10) => m.pageColourAt(v, -700 + x, -900 + y, scale);
  assert.equal(at(zoomed(), 900, 1100), RED); assert.equal(at(zoomed(), 1700, 1100), BLUE); assert.equal(at(zoomed(), 900, 1790), GREEN);
  assert.equal(at(zoomed(), 700, 1100), '#808080', 'left of the sharp part');
  assert.equal(at(zoomed(), 900, 1100, 8), '#808080', 'made for another zoom');
  assert.equal(at(zoomed({ stale: true }), 900, 1100), '#808080', 'out of date');
});

await test('off the page, or on a page not drawn yet, there is no colour', () => {
  const v = view(picture(400, 600, ...BANDS));
  for (const [x, y] of [[99, 100], [501, 100], [200, 49], [200, 651], [0, 0], [NaN, 100]]) assert.equal(m.pageColourAt(v, x, y, 1), null, `${x}, ${y}`);
  assert.equal(m.pageColourAt(view(null), 200, 200, 1), null);
  assert.equal(m.pageColourAt(view(createCanvas(0, 0)), 200, 200, 1), null);
  assert.equal(m.pageColourAt(view(picture(400, 600, null)), 200, 200, 1), null, 'nothing painted');
  assert.equal(m.pageColourAt(view(picture(400, 600, RED), { w: 0, h: 0 }), 100, 50, 1), null, 'a page with no size');
  unreadable = true;
  try { assert.equal(m.pageColourAt(view(picture(400, 600, RED)), 200, 200, 1), null, 'a picture that cannot be read'); } finally { unreadable = false; }
});

await test('locked and flattened shapes count as part of the page; highlights and what is outside them do not', () => {
  const at = (...list) => m.pageColourAt(view(picture(400, 600, '#ffffff'), { above: shapes(...list) }), 200, 200, 1), here = [150, 150, 100, 100];
  assert.equal(at(over(['locked'], here, { fill: 'rgb(18, 52, 86)' })), '#123456');
  assert.equal(at(over(['flat'], here, { fill: 'rgb(18, 52, 86)' })), '#123456');
  assert.equal(at(over(['locked'], here, { fill: 'rgba(0, 0, 0, 0.5)' })), '#808080', 'see-through');
  assert.equal(at(over(['locked'], here, { fill: 'rgb(0, 0, 0)', fillOpacity: '0.5' }, { opacity: '0.5' })), '#bfbfbf', 'see-through twice');
  assert.equal(at(over(['locked'], here, { fill: 'rgb(255, 0, 0)' }), over(['flat'], here, { fill: 'rgb(0, 0, 255)' })), BLUE, 'the one on top');
  assert.equal(at(over(['locked'], [0, 0, 50, 50], { fill: 'rgb(18, 52, 86)' })), '#ffffff', 'elsewhere');
  assert.equal(at(over(['locked'], here, { fill: 'none' })), '#ffffff', 'only an outline');
  assert.equal(at(over(['locked', 'highlighter'], here, { fill: 'rgb(255, 255, 0)' })), '#ffffff', 'a highlight');
  assert.equal(at(over([], here, { fill: 'rgb(18, 52, 86)' })), '#ffffff', 'an ordinary object has its own menu');
});

await test('the night and sepia looks are only laid over the picture, so the page keeps its real colour', async () => {
  const rules = (await readFile('public/styles.css', 'utf8')).split('\n').filter(l => /^\.viewer\[data-reading/.test(l) && /canvas/.test(l));
  assert.ok(rules.length >= 2); for (const rule of rules) assert.match(rule, /\{[^}]*filter:/, rule);
});

console.log('The new page');

/** A file open in the real app code, with a page on screen drawn in one colour. */
async function start({ w = 720, h = 405, pages = 2, ground = '#0f1b2d', rotate = 0, drawn = '#0f1b2d', boxes = [] } = {}) {
  const s = new m.Session('Slides.pdf');
  s.pages = await s.addSource(m.makePaperPdf({ title: 'Slides', paper: 'blank', w, h, pages, background: ground }), 'Slides.pdf');
  for (const p of s.pages) { await s.pdfPage(p); p.paper = p.background = undefined; p.rotate = rotate; } // As in a file made elsewhere.
  const page = s.pages[0], vp = m.viewportFor(page, 1), v = { ...view(picture(vp.width, vp.height, drawn, boxes), { w: vp.width, h: vp.height }), vp };
  const el = { dataset: { pageId: page.id }, getBoundingClientRect: v.el.getBoundingClientRect };
  const a = Object.assign(new m.App(), { session: s, sessions: [s], selBar: {}, viewer: { views: new Map([[page.id, v]]), scale: 1, current: 0 }, tools: { annotNodeAt: () => null } });
  const inserted = [], real = a.insertBlank.bind(a);
  a.insertBlank = (...args) => { const done = real(...args); inserted.push(done); return done; };
  return {
    s, a, vp, page,
    /** Right-click at a place on the page, then the entry whose name starts like this. */
    async choose(fx, fy, label) {
      a.onPageMenu({ clientX: 100 + fx * vp.width, clientY: 50 + fy * vp.height, preventDefault() {}, target: { closest: sel => sel === '.page' ? el : null } });
      const found = globalThis.__menu.filter(i => i?.label.startsWith(label));
      assert.equal(found.length, 1, `one "${label}"`);
      found[0].run(); await Promise.all(inserted);
      return s.pages;
    },
  };
}
const reopen = async s => {
  const { blob, warnings } = await m.buildFile(await s.snapshotForSave()); assert.deepEqual(warnings, []);
  const next = new m.Session('Slides.pdf'); next.pages = await next.addSource(blob, 'Slides.pdf');
  return { blob, s: next };
};
/** The colour in the middle of a page of the saved file, drawn by the real page reader. */
async function painted(blob, n) {
  const task = pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), verbosity: 0 }), pdf = await task.promise;
  try {
    const sheet = await pdf.getPage(n), viewport = sheet.getViewport({ scale: 1 }), canvas = createCanvas(viewport.width, viewport.height);
    await sheet.render({ canvas, viewport }).promise;
    const [r, g, b] = canvas.getContext('2d').getImageData(canvas.width >> 1, canvas.height >> 1, 1, 1).data;
    return { colour: '#' + [r, g, b].map(c => c.toString(16).padStart(2, '0')).join(''), size: [viewport.width, viewport.height] };
  } finally { await task.destroy(); }
}

await test('"Insert page after" makes a page in the colour that was right-clicked, the same size, as one undo step', async () => {
  const { s, page, choose } = await start({ boxes: [['#e8c547', 0.5, 0, 0.5, 1]] }), before = [...s.pages];
  const after = await choose(0.75, 0.5, 'Insert page after');
  assert.deepEqual(after.map(p => before.indexOf(p)), [0, -1, 1], 'right after the page');
  const made = after[1], size = m.viewportFor(made, 1);
  assert.equal(made.background, '#e8c547'); assert.deepEqual([size.width, size.height], [720, 405]);
  assert.equal(page.background, undefined, 'the page itself is not changed');
  s.undo(); assert.deepEqual(s.pages, before);
  s.redo(); assert.equal(s.pages[1].background, '#e8c547');
});

await test('the colour is taken when the menu opens, so what happens to the page meanwhile does not matter', async () => {
  const { a, page, vp, choose } = await start({ boxes: [['#e8c547', 0.5, 0, 0.5, 1]] }), run = a.onPageMenu;
  a.onPageMenu = function (e) { run.call(this, e); this.viewer.views.get(page.id).canvas = picture(vp.width, vp.height, '#ffffff'); };
  assert.equal((await choose(0.75, 0.5, 'Insert page after'))[1].background, '#e8c547');
});

await test('the colour and size are the same after saving and opening again, for awkward colours too', async () => {
  for (const colour of ['#0f1b2d', '#010203', '#fefdfc', '#7f8081', '#e8c547']) {
    const { s, choose } = await start({ drawn: colour }); await choose(0.5, 0.5, 'Insert page after');
    const again = await reopen(s), shown = await painted(again.blob, 2);
    assert.equal(again.s.pages.length, 3); assert.equal(again.s.pages[1].background, colour);
    assert.equal(shown.colour, colour, 'as other apps draw it'); assert.deepEqual(shown.size, [720, 405]);
  }
});

await test('a page turned on its side gives a new page with the same shape on screen', async () => {
  const { choose } = await start({ rotate: 90, boxes: [['#e8c547', 0, 0.5, 1, 0.5]] }), made = (await choose(0.5, 0.75, 'Insert page after'))[1], size = m.viewportFor(made, 1);
  assert.equal(made.background, '#e8c547'); assert.deepEqual([size.width, size.height], [405, 720]);
});

await test('lined paper stays lined, in the colour that was picked', async () => {
  const { page, choose } = await start(); page.paper = 'lined'; page.background = '#ffffff';
  const made = (await choose(0.5, 0.5, 'Insert page after'))[1];
  assert.equal(made.paper, 'lined'); assert.equal(made.background, '#0f1b2d');
});

await test('with no colour under the pointer, the page\'s main colour is used as before', async () => {
  const main = (await (async () => { const t = await start({ ground: '#336699' }); await t.a.insertBlank(0); return t.s.pages; })())[1].background;
  assert.equal(main, '#336699');
  const { choose } = await start({ ground: '#336699', drawn: null });
  assert.equal((await choose(0.5, 0.5, 'Insert page after'))[1].background, '#336699');
});

await test('"Insert page before" still takes the page\'s main colour, wherever the click was', async () => {
  const { s, choose } = await start({ ground: '#336699', drawn: '#e8c547' }), before = [...s.pages], after = await choose(0.5, 0.5, 'Insert page before');
  assert.deepEqual(after.map(p => before.indexOf(p)), [-1, 0, 1]); assert.equal(after[0].background, '#336699');
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
