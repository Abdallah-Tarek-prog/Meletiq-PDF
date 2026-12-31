// CLI tests for groups, connected arrows, arrowheads and what a file keeps about its objects. No browser or
// window: the real document model, save engine and page reader run in Node, and pages are drawn in memory.
import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import * as lib from '@cantoo/pdf-lib';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';

const { PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFString } = lib, N = s => PDFName.of(s);

// ---- The few browser parts the model needs ----

globalThis.window ??= globalThis;
globalThis.requestAnimationFrame = fn => setTimeout(() => fn(performance.now()), 0);
globalThis.location ??= { hostname: 'local', origin: 'http://local' };
globalThis.localStorage = { getItem: () => null, setItem() {} };
globalThis.document = { createElement: tag => { assert.equal(tag, 'canvas'); return createCanvas(1, 1); } };
globalThis.__pdfjs = pdfjs;

const bundle = async (contents, plugins = []) => {
  const made = await build({ stdin: { contents, resolveDir: process.cwd(), loader: 'ts' }, bundle: true, write: false, format: 'esm', platform: 'node', logLevel: 'error', plugins });
  return import('data:text/javascript;base64,' + Buffer.from(made.outputFiles[0].contents).toString('base64'));
};

/** The save engine, answering in this process instead of a background worker. */
const engine = { onmessage: null, postMessage(data) { this.reply?.({ data }); } };
globalThis.self = engine;
await bundle(`import './src/workers/edit.worker.ts';`);
globalThis.Worker = class {
  constructor() { engine.reply = m => this.onmessage(m); }
  postMessage(data) { void engine.onmessage({ data: structuredClone(data) }); }
  terminate() {}
};

const m = await bundle(`
  export * from './src/core/objects.ts';
  export * from './src/core/records.ts';
  export { ownCopy, onlyRestacked } from './src/core/stack.ts';
  export { annotBounds, headSize, linePath, sampleCurve, shapeOf } from './src/core/geometry.ts';
  export { pointsBounds } from './src/core/model.ts';
  export { Session } from './src/core/session.ts';
  export { buildFile } from './src/core/jobs.ts';
  export { loadGhosts } from './src/view/widgets.ts';
  export { rescalePage } from './src/features/rescale.ts';`, [{
  name: 'node', setup(b) {
    // The Node build of the same page reader, and nothing that would run scripts or need a window.
    b.onResolve({ filter: /^pdfjs-dist$/ }, () => ({ path: 'pdfjs', namespace: 'node' }));
    b.onResolve({ filter: /\/(scripts|createdoc)$/ }, args => ({ path: args.path, namespace: 'none' }));
    b.onLoad({ filter: /.*/, namespace: 'node' }, () => ({ contents: 'module.exports = globalThis.__pdfjs;', loader: 'js' }));
    b.onLoad({ filter: /.*/, namespace: 'none' }, () => ({ contents: 'export const fieldCommitted = null, pressFileButton = null, pressOwnButton = null, makePaperPdf = null, PAPERS = [];' }));
  },
}]);
pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL('node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs').href;

// ---- Helpers ----

let passed = 0, failed = 0;
const test = async (name, fn) => {
  try { await fn(); passed++; console.log(`  ok    ${name}`); }
  catch (err) { failed++; console.log(`  FAIL  ${name}\n        ${err.stack.replace(/data:text\/javascript[\w;,+/=]+/g, 'bundle')}`); }
};
const near = (a, b, by = 0.01, what = '') => {
  assert.equal(a?.length, b.length, what);
  a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) <= by, `${what} ${a} is not ${b}`));
};
const shape = (id, rect, more = {}) => ({ id, kind: 'rect', rect, color: '#112233', opacity: 1, width: 2, ...more });
const line = (id, pts, more = {}) => ({ id, kind: 'arrow', pts, rect: m.pointsBounds([...pts, ...(more.bend ?? [])]), color: '#ff0000', opacity: 1, width: 2, ...more });
const start = (annots, view = [400, 400]) => {
  const s = new m.Session('Objects.pdf'), page = s.blankPage(...view);
  s.pages = [page];
  if (annots.length) s.addAnnots(page, annots);
  return { s, page, get: id => page.annots.find(a => a.id === id) };
};
async function save(s, options) {
  const { blob, warnings } = await m.buildFile(await s.snapshotForSave(), options);
  assert.deepEqual(warnings, []);
  return blob;
}
async function open(blob, { load = true, password } = {}) {
  const s = new m.Session('Objects.pdf');
  s.pages = await s.addSource(blob, 'Objects.pdf', async () => password ?? null);
  if (load) for (const p of s.pages) await m.loadGhosts(s, p, await s.pdfPage(p));
  const page = s.pages[0];
  return { s, page, get: id => page.annots.find(a => a.id === id) };
}
const edit = async (blob, change) => {
  const doc = await PDFDocument.load(await blob.arrayBuffer(), { updateMetadata: false }), out = await change(doc);
  return new Blob([await (out ?? doc).save()]);
};
const annotsIn = (doc, page = 0) => { const list = doc.getPage(page).node.lookup(N('Annots')); return Array.from({ length: list?.size() ?? 0 }, (_, i) => list.lookup(i)); };
const infoOf = doc => doc.context.lookup(doc.context.trailerInfo.Info, PDFDict);
const listIn = async blob => infoOf(await PDFDocument.load(await blob.arrayBuffer(), { updateMetadata: false })).lookup(N(m.RECORDS_KEY))?.decodeText();
/** The saved page as pixels, one per point. dark(x, y) tells whether something is drawn there. */
async function drawn(blob, page = 1) {
  const task = pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), verbosity: 0 }), pdf = await task.promise;
  try {
    const sheet = await pdf.getPage(page), viewport = sheet.getViewport({ scale: 1 }), canvas = createCanvas(viewport.width, viewport.height);
    await sheet.render({ canvas, viewport }).promise;
    const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
    return (x, y) => { const i = (Math.floor(canvas.height - y) * canvas.width + Math.floor(x)) * 4; return data[i] + data[i + 1] + data[i + 2] < 600; };
  } finally { await task.destroy(); }
}
const png = async () => {
  const c = createCanvas(40, 20), g = c.getContext('2d');
  g.fillStyle = '#0000ff'; g.fillRect(0, 0, 40, 20);
  const blob = new Blob([await c.encode('png')], { type: 'image/png' });
  return { blob, original: blob, width: 40, height: 20, theme: 'original', style: 'neutral', keepPhotos: true };
};

// ---- Arrowheads ----

console.log('Arrowheads');
const points = segs => segs.flatMap(s => { const out = []; for (let i = 1; i + 1 < s.length; i += 2) out.push([s[i], s[i + 1]]); return out; });
const far = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

await test('the round end of a line never shows past its head, at any width, length, bend and number of heads', () => {
  for (const width of [0.5, 1, 2, 5, 12, 30]) for (const long of [3, 8, 15, 40, 200]) for (const heads of ['end', 'both', 'start']) for (const bend of [undefined, [100 + long / 2, 100 + long / 2]]) {
    const a = line('a', [100, 100, 100 + long, 100], { width, heads, bend }), { fill, stroke } = m.shapeOf(a), what = `width ${width}, length ${long}, ${heads}, ${bend ? 'curved' : 'straight'}`;
    assert.ok([...points(fill), ...points(stroke)].flat().every(Number.isFinite), what);
    const tips = { start: [100, 100], end: [100 + long, 100] }, cuts = points(stroke);
    for (const [i, e] of ['start', 'end'].filter(e => heads === e || heads === 'both').entries()) {
      // Heads are added end first. Each is a triangle: its tip, then its two corners.
      const head = points(fill).slice((heads === 'both' ? 1 - i : 0) * 3).slice(0, 3), tip = tips[e];
      near(head[0], tip, 1e-6, `${what}: the point is where the line ends`);
      const base = [(head[1][0] + head[2][0]) / 2, (head[1][1] + head[2][1]) / 2], length = far(tip, base), half = far(head[1], head[2]) / 2;
      assert.ok(length > 0 && length <= long + 1e-6, `${what}: the head fits`);
      if (!cuts.length) continue;
      const cut = e === 'end' ? cuts.at(-1) : cuts[0], back = far(cut, tip);
      for (let d = 0; d <= width / 2; d += width / 40) {
        assert.ok(back - d > 0 && Math.sqrt(width * width / 4 - d * d) <= (half * (back - d)) / length + 1e-6, `${what}: the round end stays inside`);
      }
    }
    if (heads === 'both') assert.ok(far(points(fill)[0], points(fill)[3]) > 0);
  }
});
await test('short arrows get a smaller head, long ones the full size', () => {
  const size = long => { const p = points(m.shapeOf(line('a', [0, 0, long, 0])).fill); return far(p[0], p[1]); };
  near([size(300)], [m.headSize(2)], 1e-6);
  assert.ok(size(10) < size(16) && size(16) <= size(300));
  assert.ok(size(10) > 4, 'still clearly a head');
});
await test('every kind of head is a closed shape that ends at the tip, and only its line is dashed', () => {
  for (const tip of ['triangle', 'triangle-outline', 'arrow', 'bar', 'dot', 'dot-outline', 'diamond', 'diamond-outline', 'crow']) {
    const { fill, stroke } = m.shapeOf(line('a', [0, 0, 100, 0], { tips: { end: tip }, dash: 'dash' }));
    assert.equal(fill.at(-1)[0], 'Z', tip);
    assert.ok(Math.abs(Math.max(...points(fill).map(p => p[0])) - 100) < 0.01, tip);
    assert.ok(stroke.length === 2 && points(stroke)[1][0] > 60, tip);
  }
});
await test('a dot of an arrow, or one going nowhere, draws nothing odd', () => {
  for (const pts of [[5, 5, 5, 5], [5, 5]]) assert.deepEqual(m.shapeOf(line('a', pts)).fill, []);
  const back = m.shapeOf(line('a', [0, 0, 50, 0, 0, 0], { kind: 'polyline', heads: 'both', smooth: true }));
  assert.ok(points(back.fill).flat().every(Number.isFinite));
});
await test('the saved file draws thick arrows with sharp points, straight, curved and double', async () => {
  const thick = { width: 14, color: '#000000' };
  const { s } = start([line('a', [60, 300, 200, 300], thick), line('b', [60, 200, 200, 200], { ...thick, heads: 'both' }), line('c', [60, 60, 200, 60], { ...thick, bend: [130, 160] })]);
  const dark = await drawn(await save(s));
  const tall = (x, y) => { let n = 0; for (let i = -40; i <= 40; i++) if (dark(x, y + i)) n++; return n; };
  for (const y of [300, 200]) {
    assert.ok(tall(196, y) <= 7 && tall(196, y) >= 1, `the point is narrow, not ${tall(196, y)}`);
    assert.equal(tall(202, y), 0, 'nothing is past the point');
    assert.ok(tall(172, y) > 24, 'and the head is wider than the line');
  }
  assert.ok(tall(64, 200) <= 7 && tall(57, 200) === 0, 'the other end is as sharp');
  // The curve comes down to its point, so this is just past it.
  assert.ok(![[203, 56], [206, 54], [202, 52]].some(p => dark(...p)), 'nor past the point of a curve');
});

// ---- Objects together ----

console.log('Groups, copies and connections');
const at = (id, more) => ({ id, at: [0.5, 0.5], gap: 3, ...more });
const pair = () => [shape('A', [50, 50, 100, 100]), shape('B', [200, 50, 250, 100]), line('L', [103, 75, 197, 75], { binds: { start: at('A'), end: at('B') } })];

await test('grouping, moving and scaling together, one undo step each', () => {
  const { s, page, get } = start([...pair(), shape('C', [300, 300, 340, 340], { kind: 'ellipse' })]);
  s.replaceMany(page, m.group(page.annots, ['A', 'B'], 'G'), 'Group');
  assert.deepEqual([...m.withGroups(page.annots, ['A'])].sort(), ['A', 'B']);
  s.replaceMany(page, m.group(page.annots, ['B', 'C'], 'H'), 'Group');
  assert.deepEqual(get('A').groups, ['G', 'H'], 'innermost first');
  assert.equal(m.group(page.annots, ['A', 'C']), null, 'they are one group already');
  s.replaceMany(page, m.moveObjects(page.annots, m.withGroups(page.annots, ['C']), 10, 20), 'Move');
  near(get('A').rect, [60, 70, 110, 120]); near(get('C').rect, [310, 320, 350, 360]);
  s.undo();
  near(get('A').rect, [50, 50, 100, 100]);
  s.replaceMany(page, m.scaleObjects(page.annots, ['A', 'B', 'C', 'L'], [0, 0, 100, 100], [0, 0, 200, 200]), 'Scale');
  near(get('B').rect, [400, 100, 500, 200]);
  s.undo();
  s.replaceMany(page, m.ungroup(page.annots, ['C']), 'Ungroup');
  assert.deepEqual([get('A').groups, get('C').groups], [['G'], undefined]);
});
await test('an arrow follows its shapes, and undo takes both back', () => {
  const { s, page, get } = start(pair()), move = (id, dx, dy) => s.replaceAnnot(page, get(id), m.moveObjects(page.annots, [id], dx, dy)[0].after, 'Move');
  move('B', 0, 100);
  const [x, y] = get('L').pts.slice(2);
  assert.ok(x < 200 && x > 190 && y > 140 && y < 175, `${x} ${y} is just outside B`);
  near(get('L').rect, m.pointsBounds(get('L').pts));
  s.undo();
  near(get('L').pts, [103, 75, 197, 75]);
  s.redo();
  near(get('L').pts.slice(2), [x, y]);
  // Dragged off by hand, that end lets go and the other holds.
  s.replaceAnnot(page, get('L'), { ...get('L'), pts: [...get('L').pts.slice(0, 2), 300, 300] });
  assert.deepEqual(Object.keys(get('L').binds), ['start']);
});
await test('an arrow stops at the outline, and one put on a side stays on that side', () => {
  const round = shape('E', [100, 100, 200, 200], { kind: 'ellipse' }), box = shape('A', [100, 100, 200, 200], { angle: 90 });
  const middle = m.connect([round], line('L', [0, 150, 90, 150]), 'end', round, 150, 150);
  near(middle.pts, [0, 150, 96, 150], 0.05, 'the gap and half the outline');
  const top = m.connect([box], line('L', [0, 150, 90, 150]), 'end', box, 150, 200);
  near(top.pts, [0, 150, 150, 204], 0.05);
  near(m.spotOn(box, top.binds.end.at), [150, 200]);
  assert.equal(m.bindTarget([round, box], 150, 150, 5, ['A']).id, 'E');
  assert.equal(m.bindTarget([round, box], 300, 300, 5), null);
});
await test('snapping finds edges, middles and equal gaps, and spreading makes them equal', () => {
  const others = [[0, 0, 50, 50], [100, 0, 150, 50]];
  const middle = m.snapBox([103, 200, 143, 240], others, 5);
  assert.deepEqual([middle.dx, middle.guides[0].at], [2, 125], 'the nearest line wins');
  const edge = m.snapBox([103, 200, 133, 240], others, 5);
  assert.deepEqual([edge.dx, edge.dy, edge.guides[0].axis, edge.guides[0].at, edge.guides[0].to], [-3, 0, 'x', 100, 240]);
  const gap = m.snapBox([198, 10, 230, 47], others, 4);
  assert.deepEqual([gap.dx, gap.guides.filter(g => g.kind === 'gap').length], [2, 2]);
  assert.deepEqual(m.snapBox([198, 300, 230, 337], others, 4), { dx: 0, dy: 0, guides: [] }, 'nothing near, nothing done');
  assert.deepEqual(m.spread([[0, 0, 10, 10], [15, 0, 25, 10], [90, 0, 100, 10]], 'x'), [0, 30, 0]);
});
await test('deleting a shape frees its arrow, and undo connects it again', () => {
  for (const how of ['removeAnnot', 'removeMany']) {
    const { s, page, get } = start(pair()), pts = [...get('L').pts];
    s[how](page, how === 'removeMany' ? [get('A')] : get('A'));
    assert.deepEqual([get('A'), get('L').binds.start, get('L').binds.end.id, get('L').pts], [undefined, undefined, 'B', pts]);
    s.undo();
    assert.deepEqual([page.annots.map(a => a.id), get('L').binds.start.id], [['A', 'B', 'L'], 'A']);
  }
});
await test('copies hold on to each other, not to the originals', () => {
  const list = m.group(pair(), ['A', 'B', 'L'], 'G').map(e => e.after);
  const [a, b, l] = m.cloneAnnots(list, 'objects');
  assert.equal(new Set([a.id, b.id, l.id, 'A', 'B', 'L']).size, 6);
  assert.deepEqual([l.binds.start.id, l.binds.end.id], [a.id, b.id]);
  assert.ok(a.groups[0] === b.groups[0] && a.groups[0] === l.groups[0] && a.groups[0] !== 'G');
  assert.equal(m.cloneAnnots([list[2]], 'objects')[0].binds, undefined, 'without its shapes it is a free arrow');
});
await test('hidden and locked objects are left alone, and part of the page cannot be hidden', () => {
  const list = [shape('A', [0, 0, 10, 10], { locked: true }), shape('B', [0, 0, 10, 10], { hidden: true }), shape('W', [0, 0, 10, 10], { kind: 'whiteout', burn: true })];
  assert.deepEqual(m.moveObjects(list, ['A', 'B', 'W'], 5, 5).map(e => e.before.id), ['W']);
  assert.deepEqual(m.retag(list, ['A', 'B', 'W'], { hidden: true }).map(e => e.before.id), ['A', 'B']);
});

// ---- In a file ----

console.log('Saved and opened again');
const KEYS = ['id', 'kind', 'rect', 'angle', 'round', 'width', 'opacity', 'pts', 'bend', 'smooth', 'heads', 'tips', 'dash', 'text', 'contents', 'fontSize', 'font', 'bold', 'italic', 'textColor', 'align',
  'measureUnit', 'measureScale', 'measureType', 'name', 'hidden', 'locked', 'groups', 'binds', 'anim', 'excalidraw', 'color'];
const plain = a => Object.fromEntries(KEYS.filter(k => a[k] !== undefined).map(k => [k, a[k]]));
const drawingOf = id => ({ el: { id, type: 'rectangle', x: 1.5, note: 'a (b) \\ é 日本 "q"' }, m: [0.75, 0, 0, -0.75, 10, 390], groups: { G: 'g:1' }, rest: { elements: [{ after: null, el: { id: 'gone' } }], files: {}, appState: {} } });
const everything = () => [
  shape('rect', [20.123456, 20, 80, 60], { angle: 30, round: 7, fill: '#00ff00', opacity: 0.5, groups: ['G'], name: 'Box (1) \\ é 日本', anim: { step: 2, effect: 'grow', ms: 600, start: 'click' }, excalidraw: drawingOf('x1') }),
  shape('ell', [120, 20, 180, 60], { kind: 'ellipse', angle: 200, width: 0, fill: '#0000ff', groups: ['G'] }),
  shape('dia', [220, 20, 300, 80], { kind: 'diamond', round: 5, dash: 'dash', locked: true }),
  shape('hid', [320, 20, 380, 80], { kind: 'diamond', angle: 45, hidden: true }),
  shape('txt', [20, 100, 160, 140], { kind: 'text', text: 'Two words\nand more', fontSize: 14, font: 'times', bold: true, italic: true, align: 'center', textColor: '#aa0000', width: 0, angle: 15 }),
  shape('call', [200, 100, 300, 140], { kind: 'callout', text: 'Look', contents: 'A comment', fontSize: 11, pts: [350, 160] }),
  line('arr', [390, 200, 300.5, 150.25], { heads: 'both', tips: { start: 'dot', end: 'diamond-outline' }, binds: { start: { id: 'hid', at: [0.25, 1], gap: 4 }, end: at('call') } }),
  line('cur', [20, 200, 120, 200], { kind: 'line', bend: [70.5, 260], opacity: 0.4, heads: 'end', dash: 'dot' }),
  line('smo', [150, 200, 180, 250, 210, 190, 240, 240], { kind: 'polyline', smooth: true, heads: 'both', tips: { end: 'crow' } }),
  line('clo', [20, 300, 80, 300, 80, 350, 20, 350], { kind: 'cloud' }),
  line('mea', [120, 300, 180, 300, 180, 350], { kind: 'measure', measureType: 'area', measureScale: 0.0353, measureUnit: 'cm' }),
  { id: 'ink', kind: 'ink', paths: [[200, 300, 210, 320, 230.5, 310]], rect: [200, 300, 230.5, 320], color: '#123456', opacity: 1, width: 3, name: 'Stroke' },
];

let whole;
await test('every field of every object comes back exactly, and again after a second save', async () => {
  const list = everything();
  whole = await save(start(list).s);
  let { s, page } = await open(whole);
  for (let round = 1; round <= 2; round++) {
    assert.ok(page.annots.every(a => a.ghost && a.filed === 'full'));
    for (const was of list) {
      const now = plain(page.annots.find(a => a.id === was.id) ?? {}), want = plain(was);
      assert.deepEqual(now, want, `${was.id}, round ${round}`);
    }
    near(page.annots.find(a => a.id === 'ink').paths[0], list.at(-1).paths[0]);
    ({ s, page } = await open(await save(s)));
  }
});
await test('hidden objects are not drawn and both states are PDF flags other apps know', async () => {
  const doc = await PDFDocument.load(await whole.arrayBuffer()), flags = annotsIn(doc).map(d => d.lookup(N('F')).asNumber());
  assert.deepEqual([flags[0], flags[2], flags[3]], [4, 4 | 128, 4 | 2]);
  assert.equal((await drawn(whole))(350, 78), false);
  const { s, page, get } = await open(whole);
  s.replaceMany(page, m.retag(page.annots, ['hid'], { hidden: undefined }), 'Show');
  s.replaceMany(page, m.retag(page.annots, ['rect'], { hidden: true }), 'Hide');
  assert.ok(get('hid').ghost && get('rect').ghost, 'they stay as they are in the file');
  const again = await save(s), now = annotsIn(await PDFDocument.load(await again.arrayBuffer())).map(d => d.lookup(N('F')).asNumber());
  assert.deepEqual([now[0], now[3]], [6, 4]);
  const back = await open(again);
  assert.deepEqual([back.get('rect').hidden, back.get('hid').hidden, back.get('hid').angle], [true, undefined, 45]);
  const flat = await save((await open(again)).s, { flattenAnnots: true });
  assert.equal(annotsIn(await PDFDocument.load(await flat.arrayBuffer())).length, 0);
  assert.equal((await drawn(flat))(50, 40), false, 'flattening does not bring it back');
});
await test('a file without our list, as other apps may leave it, still opens with its curves and heads', async () => {
  const bare = await edit(whole, doc => { infoOf(doc).delete(N(m.RECORDS_KEY)); });
  const { page } = await open(bare), kinds = page.annots.map(a => a.kind);
  assert.deepEqual(kinds, ['rect', 'ellipse', 'polygon', 'polygon', 'text', 'text', 'arrow', 'arrow', 'polyline', 'polygon', 'arrow', 'ink'].map((k, i) => (i === 10 ? 'line' : k)));
  near(page.annots[7].bend, [70.5, 260], 0.02);
  assert.ok(page.annots[8].smooth && page.annots[8].pts.length === 8);
  assert.deepEqual([page.annots[6].tips, page.annots[8].tips.end], [{ start: 'dot', end: 'diamond' }, 'crow']);
  assert.ok(page.annots.every(a => !a.filed && !a.binds && !a.groups));
});
await test('after opening, arrows still follow, groups still move, and a saved box keeps its size', async () => {
  const { s, page, get } = await open(await save(start([...m.group(pair(), ['A', 'B'], 'G').map(e => e.after), pair()[2]]).s));
  assert.deepEqual(m.ownCopy(get('A')).rect, [50, 50, 100, 100]);
  s.replaceMany(page, m.moveObjects(page.annots, m.withGroups(page.annots, ['A']), 0, 50), 'Move');
  near(get('L').pts, [103, 125, 197, 125], 1.01);
  const again = await open(await save(s));
  assert.deepEqual([again.get('A').rect, again.get('L').binds.end.id, again.page.annots.length], [[50, 100, 100, 150], 'B', 3]);
  assert.deepEqual(again.get('L').pts, get('L').pts);
  s.undo();
  assert.ok(page.annots.every(a => a.ghost), 'undo leaves the file’s own annotations as they were');
});
await test('pages never opened, copied, moved or merged keep everything, with ids of their own', async () => {
  const { s } = await open(whole, { load: false }), [first] = s.pages;
  s.setPages([{ ...first, id: 'twin' }, s.blankPage(), first], 'Copy');
  const [other] = await s.addSource(whole, 'Again.pdf');
  s.setPages([other, ...s.pages], 'Merge');
  const blob = await save(s), back = await open(blob);
  const pages = back.s.pages.filter(p => p.annots.length), ids = pages.flatMap(p => p.annots.map(a => a.id));
  assert.deepEqual([pages.length, ids.length, new Set(ids).size], [3, 36, 36]);
  for (const p of pages) {
    const by = kind => p.annots.find(a => a.kind === kind), arrow = p.annots.find(a => a.tips?.start === 'dot');
    assert.deepEqual([arrow.binds.end.id, arrow.binds.start.at, by('rect').name], [by('callout').id, [0.25, 1], 'Box (1) \\ é 日本']);
    assert.equal(p.annots.find(a => a.id === arrow.binds.start.id).hidden, true);
  }
  // Deleting pages and objects leaves nothing behind in the list.
  back.s.setPages([pages[0]], 'Delete');
  back.s.removeMany(pages[0], pages[0].annots.filter(a => a.kind !== 'rect'));
  assert.equal(Object.keys(JSON.parse(await listIn(await save(back.s))).objects).length, 1);
});
await test('a turned picture comes back with its box and angle, and is not turned twice', async () => {
  // Dark on its left half only, so it shows which way up it is.
  const c = createCanvas(40, 20), g = c.getContext('2d');
  g.fillStyle = '#0000ff'; g.fillRect(0, 0, 20, 20);
  const blob = new Blob([await c.encode('png')], { type: 'image/png' });
  const base = { kind: 'image', rect: [100, 100, 200, 150], color: '#000000', opacity: 1, width: 0, image: { ...await png(), blob, original: blob } };
  /** Whether the middles of its left and right halves are dark on the page, turned counter-clockwise about its centre. */
  const halves = async (file, angle, dx = 0) => {
    const dark = await drawn(file), t = angle * Math.PI / 180;
    return [-25, 25].map(d => dark(150 + dx + d * Math.cos(t), 125 + d * Math.sin(t)));
  };
  const inkAt = async (picture, ...spots) => {
    const img = await loadImage(Buffer.from(await picture.arrayBuffer())), c = createCanvas(img.width, img.height), g = c.getContext('2d');
    g.drawImage(img, 0, 0);
    return spots.map(([x, y]) => g.getImageData(Math.floor(x * img.width), Math.floor(y * img.height), 1, 1).data[3] > 128);
  };
  for (const angle of [90, 30, 200]) {
    const pic = { ...base, id: 'pic', angle }, arrow = line('L', [20, 20, 120, 60], { binds: { end: { id: 'pic', at: [0, 0.5], gap: 3 } } });
    let file = await save(start([pic, arrow]).s);
    // The second round opens it after a save that left it alone.
    for (const round of [1, 2]) {
      const { s, page, get } = await open(file), back = get('pic');
      assert.deepEqual([back.kind, back.angle, get('L').binds.end.at], ['image', angle, [0, 0.5]], `round ${round}`);
      near(back.rect, base.rect);
      assert.deepEqual(await halves(file, angle), [true, false]);
      assert.deepEqual(await inkAt(back.image.blob, [0.04, 0.08], [0.46, 0.92], [0.54, 0.08], [0.96, 0.92]), [true, true, false, false], 'the picture itself is upright');
      file = await save(s);
      // Moved, so it is drawn anew.
      s.replaceMany(page, [{ before: back, after: { ...m.ownCopy(back), rect: [200, 100, 300, 150] } }], 'Move');
      const moved = await save(s);
      assert.deepEqual(await halves(moved, angle, 100), [true, false], 'turned once');
      assert.equal((await open(moved)).get('pic').angle, angle);
    }
  }
  // A stamp is read back as a picture too: all four sides of its frame are where they were.
  const stamp = (await open(await save(start([{ ...base, image: undefined, id: 'ok', kind: 'stamp', text: 'OK', width: 3, angle: 90 }]).s))).get('ok');
  assert.deepEqual([stamp.kind, stamp.angle, stamp.rect, stamp.image.width / stamp.image.height], ['image', 90, base.rect, 2]);
  assert.deepEqual(await inkAt(stamp.image.blob, [0.012, 0.5], [0.988, 0.5], [0.2, 0.025], [0.2, 0.975], [0.2, 0.5]), [true, true, true, true, false]);
  // With nothing else added to it, and one that is upright.
  const alone = (await open(await save(start([{ ...base, id: 'one', angle: 45 }]).s))).get('one');
  assert.deepEqual([alone.angle, alone.rect], [45, base.rect]);
  assert.equal(await listIn(await save(start([{ ...base, id: 'one' }]).s)), undefined, 'an upright one needs no entry');
});
await test('a turned picture another app has changed comes back upright, and its arrow still aims at the same spot', async () => {
  const pic = { id: 'pic', kind: 'image', rect: [100, 100, 200, 150], angle: 90, color: '#000000', opacity: 1, width: 0, image: await png(), groups: ['G'], name: 'Photo' };
  const arrow = line('L', [20, 20, 120, 60], { binds: { end: { id: 'pic', at: [0, 0.5], gap: 3 } } }), spot = m.spotOn(pic, [0, 0.5]);
  const { get } = await open(await edit(await save(start([pic, arrow]).s), doc => { annotsIn(doc)[0].set(N('M'), PDFString.of('D:20300101000000Z')); }));
  assert.deepEqual([get('pic').kind, get('pic').name, get('pic').groups, get('pic').angle], ['image', 'Photo', ['G'], undefined]);
  near(m.spotOn(get('pic'), get('L').binds.end.at), spot);
});
await test('a password and a damaged or hostile list do no harm', async () => {
  const locked = await save((await open(whole)).s, { encrypt: { userPassword: 'pw', ownerPassword: 'pw' } });
  const inside = await open(locked, { password: 'pw' });
  assert.deepEqual([inside.get('rect').name, inside.get('call').contents, inside.get('arr').binds.end.id], ['Box (1) \\ é 日本', 'A comment', 'call']);
  // Changed and saved with its password again, and a page of it rescaled.
  inside.s.replaceMany(inside.page, m.retag(inside.page.annots, ['ell'], { name: 'New' }), 'Name');
  await m.rescalePage(inside.s, inside.page, { mode: 'custom', width: 800, height: 800 }, () => {});
  const later = await open(await save(inside.s), { password: 'pw' });
  assert.deepEqual([later.get('ell').name, later.get('rect').name, later.get('call').contents], ['New', 'Box (1) \\ é 日本', 'A comment']);
  assert.equal((await locked.text()).includes('MeletiqObjects'), true);
  assert.equal((await locked.text()).includes('A comment'), false, 'nothing readable without the password');
  const put = value => edit(whole, doc => { infoOf(doc).set(N(m.RECORDS_KEY), PDFHexString.fromText(value)); });
  for (const value of ['', '{', '[]', '{"v":2,"objects":{}}', '{"v":1,"objects":{"1R":null,"x":{}}}']) assert.equal((await open(await put(value))).page.annots.length, 12);
  const list = JSON.parse(await listIn(whole)), refs = Object.keys(list.objects);
  Object.assign(list.objects[refs[0]], { id: '"><img src=x>', name: 5 });
  Object.assign(list.objects[refs[1]].full, { rect: [0, 0, null, 1e99] });
  Object.assign(list.objects[refs[2]], { groups: ['ok', '<b>', 7], anim: { step: -1, effect: 'boom' }, binds: { start: { id: 'rect', at: [9, 9], gap: 1 } }, excalidraw: { m: 'no' }, full: { ...list.objects[refs[2]].full, kind: 'link' } });
  const { page } = await open(await put(JSON.stringify(list)));
  assert.deepEqual([page.annots.length, page.annots[0].filed, page.annots[1].filed, page.annots[2].filed], [12, undefined, 'tags', 'tags']);
  assert.match(page.annots[0].id, /^\w+$/);
  assert.deepEqual([page.annots[2].groups, page.annots[2].anim, page.annots[2].binds, page.annots[2].excalidraw, page.annots[2].kind], [['ok'], undefined, undefined, undefined, 'polygon']);
});
await test('what another app changed wins over what was written down', async () => {
  const changed = await edit(whole, doc => {
    const [rect, ell, dia] = annotsIn(doc);
    rect.set(N('M'), PDFString.of('D:20300101000000Z')); rect.set(N('BS'), doc.context.obj({ W: 9 }));
    ell.set(N('Rect'), doc.context.obj([1, 2, 30, 40]));
    dia.set(N('F'), PDFNumber.of(4));
  });
  const { page, get } = await open(changed);
  assert.deepEqual([get('rect').width, get('rect').angle, get('rect').name, get('rect').filed], [9, undefined, 'Box (1) \\ é 日本', 'tags'], 'dated later: its name stays, its shape is the PDF’s');
  assert.deepEqual([get('ell'), page.annots[1].rect], [undefined, [1, 2, 30, 40]], 'moved: nothing written down counts');
  assert.equal(get('dia').locked, undefined, 'unlocked elsewhere');
  // A program that writes the file anew gives every object another number.
  const anew = await edit(whole, async doc => {
    const out = await PDFDocument.create({ updateMetadata: false });
    for (let i = 0; i < 9; i++) out.context.register(out.context.obj({}));
    out.addPage((await out.copyPages(doc, [0]))[0]);
    out.setTitle('Anew');
    infoOf(out).set(N(m.RECORDS_KEY), infoOf(doc).get(N(m.RECORDS_KEY)));
    return out;
  });
  assert.equal((await open(anew)).get('arr').binds.end.id, 'call');
});

console.log('Existing PDFs');
async function foreign(flags) {
  const doc = await PDFDocument.create(), ctx = doc.context, sheet = doc.addPage([400, 400]);
  const add = (fields, rect) => {
    const look = ctx.register(ctx.flateStream('1 0 0 rg 0 0 100 100 re f', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 100, 100] }));
    const d = ctx.obj({ Type: 'Annot', Subtype: 'Square', Rect: rect, Private: 42, AP: { N: look }, ...(flags === undefined ? {} : { F: flags }), ...fields });
    sheet.node.addAnnot(ctx.register(d));
  };
  add({}, [50, 50, 150, 150]); add({}, [200, 50, 300, 150]);
  return new Blob([await doc.save()]);
}
await test('opening and saving one adds nothing to it', async () => {
  for (const flags of [undefined, 4, 4 | 64]) {
    const { s, page } = await open(await foreign(flags)), blob = await save(s), doc = await PDFDocument.load(await blob.arrayBuffer(), { updateMetadata: false });
    assert.ok(page.annots.every(a => a.ghost && !a.filed && !a.locked));
    assert.equal(infoOf(doc).get(N(m.RECORDS_KEY)), undefined);
    assert.deepEqual(annotsIn(doc).map(d => [d.lookup(N('F'))?.asNumber(), d.lookup(N('Private')).asNumber()]), [[flags, 42], [flags, 42]]);
  }
});
await test('naming, grouping and locking its annotations leaves them and their look as they are', async () => {
  const { s, page } = await open(await foreign(4)), [a, b] = page.annots.map(x => x.id);
  s.replaceMany(page, m.group(page.annots, [a, b]), 'Group');
  s.replaceMany(page, m.retag(page.annots, [a], { name: 'Theirs', locked: true }), 'Name');
  assert.ok(page.annots.every(x => x.ghost));
  const blob = await save(s), saved = annotsIn(await PDFDocument.load(await blob.arrayBuffer()));
  assert.deepEqual(saved.map(d => [d.lookup(N('Private')).asNumber(), d.lookup(N('F')).asNumber()]), [[42, 132], [42, 4]]);
  assert.equal((await drawn(blob))(100, 100), true);
  const back = await open(blob), [x, y] = back.page.annots;
  assert.deepEqual([x.name, x.locked, x.groups, x.id, x.filed], ['Theirs', true, y.groups, a, 'tags']);
  assert.ok(m.ownCopy(x).rect[0] > x.rect[0], 'its box still has room for the outline');
  // An arrow can hold on to it, and it can be moved to the front without being written again.
  back.s.addAnnots(back.page, [m.connect(back.page.annots, line('L', [180, 300, 180, 200]), 'end', y, 250, 100)]);
  back.s.restack(back.page, [y], 'front');
  const twice = await open(await save(back.s)), arrow = twice.get('L');
  assert.equal(arrow.binds.end.id, y.id);
  assert.deepEqual([twice.get(y.id).groups, twice.get(a).name], [y.groups, 'Theirs']);
  // Everything taken off again.
  twice.s.replaceMany(twice.page, m.ungroup(twice.page.annots, [a]), 'Ungroup');
  twice.s.replaceMany(twice.page, m.retag(twice.page.annots, [a], { name: undefined, locked: undefined }), 'Clear');
  twice.s.removeAnnot(twice.page, arrow);
  const last = await open(await save(twice.s));
  assert.ok(last.page.annots.every(z => !z.name && !z.groups && !z.locked));
});
await test('unsaved names and groups survive a recovery, on pages opened since and not', async () => {
  const { s, page } = await open(await foreign(4)), [a, b] = page.annots;
  s.replaceMany(page, m.retag(page.annots, [a.id], { name: 'Kept', hidden: true }), 'Name');
  s.addAnnots(page, [m.connect(page.annots, line('L', [180, 300, 180, 200]), 'end', b, 250, 100)]);
  const stored = structuredClone({ ...page, annots: page.annots.filter(x => !x.ghost), ghostTags: m.ghostTags(page.annots), ghostsLoaded: false });
  s.pages = [stored];
  const early = await open(await save(s));
  assert.deepEqual([early.get(a.id).name, early.get(a.id).hidden, early.get('L').binds?.end.id], ['Kept', true, b.id]);
  await m.loadGhosts(s, stored, await s.pdfPage(stored));
  assert.deepEqual(stored.annots.map(x => [x.id, x.name, x.hidden]), [[a.id, 'Kept', true], [b.id, undefined, undefined], ['L', undefined, undefined]]);
});
await test('a rescaled page keeps shapes, names and connections to match', async () => {
  const { s, page } = await open(whole);
  await m.rescalePage(s, page, { mode: 'custom', width: 800, height: 800 }, () => {});
  const { get } = await open(await save(s));
  near(get('dia').rect, [440, 40, 600, 160]); near(get('arr').pts, [780, 400, 601, 300.5]); near(get('cur').bend, [141, 520]);
  assert.deepEqual([get('dia').round, get('dia').kind, get('rect').angle, get('rect').name, get('arr').binds.end.id], [10, 'diamond', 30, 'Box (1) \\ é 日本', 'call']);
});
await test('removing the document information takes our list with it', async () => {
  const blob = await save((await open(whole)).s, { stripMetadata: true }), doc = await PDFDocument.load(await blob.arrayBuffer(), { updateMetadata: false });
  assert.ok(!doc.context.trailerInfo.Info || !infoOf(doc).get(N(m.RECORDS_KEY)));
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
