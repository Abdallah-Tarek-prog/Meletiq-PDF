// Tests for reading, drawing, finding and placing Excalidraw figures. No browser: the canvas is a recorder.
import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';

const dir = await mkdtemp(join(tmpdir(), 'pdfy-figures-'));
const out = join(dir, 'bundle.mjs');
await build({
  stdin: { contents: `export * from './src/features/figures.ts'; export * from './src/features/ownFigures.ts'; export { annotBounds } from './src/core/geometry.ts';`, resolveDir: process.cwd(), loader: 'ts' },
  bundle: true, format: 'esm', platform: 'neutral', outfile: out, logLevel: 'error',
  // The image module needs the whole app, so a small stand-in with the same placing takes its place.
  plugins: [{
    name: 'images-stand-in',
    setup(b) {
      b.onResolve({ filter: /^\.\/images$/ }, () => ({ path: 'images', namespace: 'stand-in' }));
      b.onLoad({ filter: /.*/, namespace: 'stand-in' }, () => ({
        resolveDir: process.cwd(), loader: 'ts',
        contents: `import { placeBox, uid } from './src/core/model.ts';
          export const assetFromBlob = async (blob, style = 'neutral') => ({ blob, original: blob, width: blob.w, height: blob.h, theme: 'original', style, keepPhotos: true });
          export const makeImageAnnot = (page, image, sx, sy, w, h, author) => ({ id: uid(), kind: 'image', color: '#000000', opacity: 1, width: 0, image, author, ...placeBox(page, sx, sy, sx + w, sy + h) });`,
      }));
    },
  }],
});

/** Records every canvas call and every property set. Letters are 10 wide. */
const recorder = () => {
  const calls = [];
  const ctx = new Proxy({}, {
    get: (t, k) => k in t ? t[k] : k === 'measureText' ? s => ({ width: s.length * 10 }) : (...a) => { calls.push([k, ...a]); },
    set: (t, k, v) => { t[k] = v; calls.push([k, v]); return true; },
  });
  return { ctx, calls, of: name => calls.filter(c => c[0] === name).map(c => c.slice(1)) };
};
globalThis.OffscreenCanvas = class {
  constructor(w, h) { this.width = w; this.height = h; }
  getContext() { return recorder().ctx; }
  async convertToBlob() { return Object.assign(new Blob(['png']), { w: this.width, h: this.height }); }
};

const rect = { type: 'rectangle', x: -100, y: -50, width: 100, height: 20, strokeWidth: 2, strokeColor: '#ff0000', backgroundColor: 'transparent' };
const files = {
  'index.json': [
    { id: 'dl', title: 'Deep Learning', file: 'deep learning.excalidrawlib', count: 3, names: ['Neuron', '', 'Layer of neurons'] },
    { id: 'old', title: 'Neuron sketches', file: 'old.bin', count: 1, names: ['Box'] },
    { id: 'bad', title: 'Outside', file: '../secret.json', count: 1, names: ['x'] },
    { id: 'dl', title: 'Same id again', file: 'b.json', count: 1, names: ['x'] },
    { id: 'huge', title: 'Huge', file: 'c.json', count: 1e9, names: [] },
  ],
  'deep learning.excalidrawlib': { type: 'excalidrawlib', version: 2, libraryItems: [{ id: 'a', elements: [rect] }, { id: 'b', elements: [] }, { id: 'c', elements: [rect] }] },
  'old.bin': { type: 'excalidrawlib', version: 1, library: [[rect]] },
};
const asked = [];
globalThis.document = { baseURI: 'http://local/' };
globalThis.fetch = async url => {
  asked.push(url);
  const file = files[decodeURIComponent(url.replace('http://local/figures/', ''))];
  if (!file) return new Response('', { status: 404 });
  return new Response(url.endsWith('.bin') ? gzipSync(JSON.stringify(file)) : JSON.stringify(file));
};

const m = await import(pathToFileURL(out).href);
let passed = 0, failed = 0;
const test = async (name, fn) => {
  try { await fn(); passed++; console.log(`  ok    ${name}`); }
  catch (err) { failed++; console.log(`  FAIL  ${name}\n        ${err.message}`); }
};
const near = (got, want, tol = 0.01) => got.forEach((v, i) => assert.ok(Math.abs(v - want[i]) <= tol, `got ${got} expected ${want}`));
const size = f => [f.x, f.y, f.width, f.height];
const draw = (elements, ...more) => { const r = recorder(); m.drawFigure(r.ctx, m.readFigure(elements), 1, ...more); return r; };

console.log('Reading');
await test('both library versions give the same shapes', () => {
  assert.deepEqual(m.readLibrary(files['old.bin']), [[rect]]);
  assert.deepEqual(m.readLibrary(files['deep learning.excalidrawlib'])[0], [rect]);
  assert.throws(() => m.readLibrary({ library: 'x' }), /damaged/);
});
await test('negative coordinates, outlines and rotation count towards the size', () => {
  near(size(m.readFigure([rect])), [-103, -53, 106, 26]);
  near(size(m.readFigure([{ ...rect, angle: Math.PI / 2 }])), [-63, -93, 26, 106]);
  near(size(m.readFigure([{ ...rect, x: 0, y: -30, width: -100, height: -20 }])), [-103, -53, 106, 26]);
  near(size(m.readFigure([rect, { type: 'line', x: 10, y: 10, points: [[0, 0], [-300, 40]], strokeWidth: 2 }])), [-293, -53, 306, 106]);
});
await test('damaged and unknown shapes are left out, and an empty figure is refused', () => {
  const bad = [{ ...rect, x: null }, { ...rect, width: 1e12 }, { ...rect, isDeleted: true }, { type: 'image', x: 0, y: 0, width: 9e5, height: 9 }, { type: 'line', x: 0, y: 0, points: [[0, 0], ['1', 2]] }, null, 'x'];
  near(size(m.readFigure([...bad, rect])), [-103, -53, 106, 26]);
  assert.throws(() => m.readFigure(bad), /nothing/);
  assert.throws(() => m.readFigure('x'), /damaged/);
  assert.throws(() => m.readFigure([{ type: 'line', x: 0, y: 0, points: Array(100_001).fill([0, 0]) }]), /too detailed/);
});

console.log('Drawing');
await test('only plain colours reach the canvas', () => {
  const r = draw([{ ...rect, strokeColor: 'url(http://x/a.svg#b)', backgroundColor: 'rgba(1, 2, 3, .5)', fillStyle: 'solid' }]);
  assert.deepEqual(r.of('strokeStyle'), [['#1e1e1e']]);
  assert.deepEqual(r.of('fillStyle'), [['rgba(1, 2, 3, .5)']]);
});
await test('hatched fills stay inside the shape', () => {
  const r = draw([{ ...rect, backgroundColor: '#00ff00', fillStyle: 'cross-hatch' }]);
  assert.equal(r.of('clip').length, 1);
  assert.equal(r.of('fill').length, 0);
  assert.deepEqual(r.of('strokeStyle'), [['#00ff00'], ['#ff0000']]);
});
await test('arrows get a head unless told not to, and a label breaks the line', () => {
  const arrow = { type: 'arrow', id: 'a', x: 0, y: 0, points: [[0, 0], [100, 0]], strokeWidth: 1 };
  assert.equal(draw([arrow]).of('stroke').length, 2);
  assert.equal(draw([{ ...arrow, endArrowhead: null }]).of('stroke').length, 1);
  const filled = draw([{ ...arrow, startArrowhead: 'triangle', endArrowhead: 'circle_outline' }]);
  assert.deepEqual(filled.of('fillStyle'), [['#1e1e1e'], ['#ffffff']]);
  const labelled = draw([arrow, { type: 'text', containerId: 'a', x: 40, y: -10, width: 20, height: 20, text: 'w' }]);
  assert.deepEqual(labelled.of('clip'), [['evenodd']]);
});
await test('words keep their lines and shrink to their box', () => {
  const r = draw([{ type: 'text', x: 0, y: 0, width: 50, height: 40, text: 'ab\n0123456789', fontSize: 16, fontFamily: 2, textAlign: 'center' }]);
  assert.deepEqual(r.of('fillText'), [['ab', 25, 10], ['0123456789', 25, 30]]);
  assert.match(r.of('font').at(-1)[0], /^8px /);
});
await test('pen strokes, curves, diamonds and ellipses all draw, and thin lines can be kept visible', () => {
  const r = draw([
    { type: 'freedraw', x: 5, y: 5, points: [[0, 0], [-4, 9], [12, 3]], strokeWidth: 1 }, { type: 'freedraw', x: 0, y: 0, points: [[0, 0]], strokeWidth: 1 },
    { type: 'line', x: 0, y: 0, points: [[0, 0], [10, 20], [30, 0]], roundness: { type: 2 }, strokeWidth: 0.1 },
    { ...rect, type: 'diamond', roundness: { type: 2 } }, { ...rect, type: 'ellipse', opacity: 50, strokeStyle: 'dashed' },
  ], 3);
  assert.equal(r.of('stroke').length, 5);
  assert.ok(r.of('lineWidth').every(([w]) => w >= 2.5));
  assert.deepEqual(r.of('globalAlpha').at(-1), [0.5]);
  assert.ok(r.of('setLineDash').some(([d]) => d.length === 2));
});

console.log('Finding');
await test('the catalog drops unsafe, repeated and oversized entries', async () => {
  const list = await m.loadCatalog();
  assert.deepEqual(list.map(l => l.title), ['Deep Learning', 'Neuron sketches']);
  assert.deepEqual(list[0].names, ['Neuron', 'Figure 2', 'Layer of neurons']);
});
await test('plain and packed library files both open', async () => {
  for (const library of await m.loadCatalog()) near(size(await m.loadFigure(library, 1)), [-103, -53, 106, 26]);
  await assert.rejects(m.loadFigure((await m.loadCatalog())[1], 2), /no figure 2/);
});
await test('search_figures lists libraries, then ranked figures with indexes from 1', async () => {
  const all = await m.figureTool('search_figures', { limit: 1 });
  assert.deepEqual(all, { total: 2, offset: 0, next_offset: 1, libraries: [{ library_id: 'dl', title: 'Deep Learning', count: 3 }] });
  const hits = await m.figureTool('search_figures', { query: ' NEURON ' });
  assert.deepEqual(hits.figures.map(f => [f.library_id, f.index]), [['dl', 1], ['dl', 3], ['old', 1]]);
  assert.equal((await m.figureTool('search_figures', { library_id: 'dl' })).total, 3);
  await assert.rejects(m.figureTool('search_figures', { library_id: 'no' }), /library_id/);
  await assert.rejects(m.figureTool('search_figures', { limit: 0 }), /limit/);
  await assert.rejects(m.figureTool('search_figures', { path: 'x' }), /not accepted/);
});

console.log('Placing');
const makePage = (rotate = 0) => ({ id: 'p', view: [0, 0, 600, 800], crop: null, baseRotate: 0, rotate, annots: [], removed: [], sized: true });
const makeSession = () => ({ id: 's', added: [], addAnnots(page, annots, label) { this.added.push({ page, annots, label }); } });
const base = { document_id: 's', page: 1, library_id: 'dl', index: 1 };
await test('insert_figure adds one annotation, in proportion and inside the area, on any page turn', async () => {
  for (const turn of [0, 90, 180, 270]) {
    const s = makeSession(), page = makePage(turn), area = [100, 100, 300, 250];
    const r = await m.figureTool('insert_figure', { ...base, rect: area, as: 'picture' }, s, page, 'Agent: Test');
    assert.equal(s.added.length, 1);
    const [a] = s.added[0].annots;
    assert.equal(r.annotation_id, a.id);
    assert.equal(a.author, 'Agent: Test');
    assert.equal(a.contents, 'Neuron');
    assert.equal(a.angle, turn);
    near([(a.rect[2] - a.rect[0]) / (a.rect[3] - a.rect[1])], [106 / 26], 0.001);
    assert.ok(r.rect[0] >= 99.99 && r.rect[1] >= 99.99 && r.rect[2] <= 300.01 && r.rect[3] <= 250.01, `turn ${turn}: ${r.rect}`);
  }
});
await test('without an area the figure is centred at a readable size', async () => {
  const s = makeSession();
  const { rect: r } = await m.figureTool('insert_figure', { ...base, as: 'picture' }, s, makePage());
  near([(r[0] + r[2]) / 2, (r[1] + r[3]) / 2], [300, 400]);
  near([r[2] - r[0]], [150]);
});
await test('a figure comes in as shapes unless a picture is asked for, in one step', async () => {
  const s = makeSession(), r = await m.figureTool('insert_figure', { ...base, rect: [100, 100, 300, 250] }, s, makePage(), 'Agent: Test');
  assert.deepEqual([s.added.length, s.added[0].annots.map(a => [a.kind, a.name, a.author]), r.type, r.objects.length], [1, [['rect', 'Neuron', 'Agent: Test']], 'shapes', 1]);
  assert.ok(r.rect[0] >= 100 && r.rect[2] <= 300);
  const inspected = await m.figureTool('inspect_figure', { library_id: 'dl', index: 1 });
  assert.deepEqual([inspected.elements, inspected.summary.types], [[rect], { rectangle: 1 }]);
});
await test('drawings are inserted, edited in one undo step that arrows outside follow, and exported', async () => {
  const page = makePage(), undo = [], s = {
    ...makeSession(), sources: new Map(), emit() {}, record(c) { undo.push(c); },
    addAnnots(p, annots) { p.annots = [...p.annots, ...annots]; },
  }, on = { document_id: 's', page: 1 }, call = (name, args) => m.figureTool(name, { ...on, ...args }, s, page, 'Agent: Test');
  const elements = [{ type: 'rectangle', id: 'a', x: 0, y: 0, label: 'One' }, { type: 'ellipse', id: 'b', x: 200, y: 0 }, { type: 'arrow', id: 'go', start: 'a', end: 'b' }];
  const made = await call('insert_excalidraw', { elements });
  assert.deepEqual(made.objects.map(o => o.excalidraw_id).filter(id => id.length < 3), ['a', 'b', 'go']);
  const oval = page.annots.find(a => a.kind === 'ellipse'), outside = { id: 'mine', kind: 'arrow', color: '#000000', opacity: 1, width: 1, rect: [0, 0, 100, 100], pts: [0, 0, 100, 100], binds: { end: { id: oval.id, at: [0.5, 0], gap: 3 } } };
  page.annots = [outside, ...page.annots];
  const before = page.annots, edited = await call('edit_excalidraw', { annotation_ids: [oval.id], edits: [{ op: 'update', id: 'b', set: { y: 80 } }, { op: 'update', id: 'a', set: { label: null } }] });
  assert.deepEqual([edited.changed, edited.removed.length, undo.length, page.annots.length], [true, 1, 1, before.length - 1]);
  assert.notDeepEqual(page.annots[0].pts, outside.pts);
  assert.equal(page.annots.find(a => a.id === oval.id).rect[1] < oval.rect[1], true);
  await call('edit_excalidraw', { annotation_ids: [oval.id], edits: [{ op: 'delete', id: 'b' }] });
  assert.equal(page.annots[0].binds, undefined);
  undo[1].undo(); undo[0].undo();
  assert.deepEqual(page.annots, before);
  undo[0].redo();
  assert.equal(page.annots.length, before.length - 1);
  const out = await call('export_excalidraw', { annotation_ids: [oval.id] });
  assert.deepEqual(out.scene.elements.map(e => e.type), ['rectangle', 'ellipse', 'arrow']);
  assert.equal(out.element_ids[oval.id], 'b');
  assert.equal((await call('export_excalidraw', {})).scene.elements.length, 4);
  await assert.rejects(call('edit_excalidraw', { annotation_ids: ['mine'], edits: [{ op: 'delete', id: 'b' }] }), /added by an agent/);
  await assert.rejects(call('edit_excalidraw', { annotation_ids: [oval.id], edits: [{ op: 'update', id: 'b', set: { x: 9000 } }] }), /does not fit/);
  await assert.rejects(call('insert_excalidraw', { elements, path: 'x' }), /either/);
  await assert.rejects(call('insert_excalidraw', { path: 'C:/a.excalidraw' }), /connector/);
  const file = { getFile: async () => new Blob([JSON.stringify({ type: 'excalidraw', elements: [rect] })]) };
  assert.equal((await m.figureTool('insert_excalidraw', { ...on, path: 'C:/a.excalidraw' }, s, page, 'Agent: Test', () => {}, [file])).objects.length, 1);
});
await test('bad requests add nothing', async () => {
  const s = makeSession(), page = makePage();
  const refuse = (change, why) => assert.rejects(m.figureTool('insert_figure', { ...base, ...change }, s, page), why);
  await refuse({ index: 0 }, /index/);
  await refuse({ index: 4 }, /index/);
  await refuse({ index: 2 }, /nothing/);
  await refuse({ library_id: 'bad' }, /library_id/);
  await refuse({ rect: [0, 0, 700, 100] }, /crop box/);
  await refuse({ rect: [0, 0, NaN, 100] }, /rect/);
  let calls = 0;
  await assert.rejects(m.figureTool('insert_figure', base, s, page, 'Agent: Test', () => { if (++calls > 1) throw new Error('access is off'); }), /access is off/);
  assert.equal(s.added.length, 0);
});
await test('only files in the figures folder are asked for', () => assert.ok(asked.every(u => /^http:\/\/local\/figures\/[^/]+$/.test(u))));

console.log('Figures of your own');
/** The few parts of the browser's database that are used: one store, with each answer coming a moment later. */
const kept = new Map();
const later = fn => { setTimeout(fn, 0); };
const answer = result => ({ result });
globalThis.indexedDB = { open: () => {
  const store = { getAll: () => answer([...kept.values()]), get: id => answer(kept.get(id)), put: v => { kept.set(v.id, v); return answer(v.id); }, delete: id => { kept.delete(id); return answer(undefined); } };
  const req = answer({ close() {}, transaction: () => { const t = { objectStore: () => store }; later(() => t.oncomplete()); return t; } });
  later(() => req.onsuccess());
  return req;
} };
await test('a library you add comes first, works like the others, and can be saved, added to and removed', async () => {
  const added = await m.addLibrary(' My  shapes ', files['deep learning.excalidrawlib']);
  assert.deepEqual([added.title, added.count, added.own, added.names[1]], ['My shapes', 3, true, 'Figure 2']);
  const all = await m.loadCatalog();
  assert.deepEqual(all.map(l => l.title), ['My shapes', 'Deep Learning', 'Neuron sketches']);
  assert.equal(m.figureTopics(m.searchFigures(all))[0].name, 'Added by you');
  near(size(await m.loadFigure(all[0], 1)), [-103, -53, 106, 26]);
  assert.deepEqual(await m.readOwn(added.id), files['deep learning.excalidrawlib']);
  const picture = { p: { id: 'p', mimeType: 'image/png', dataURL: 'data:image/png;base64,AAAA' } };
  await m.saveFigure('First', { elements: [rect], files: {} });
  const mine = await m.saveFigure('Second', { elements: [rect], files: picture });
  assert.deepEqual([mine.title, mine.names], ['My figures', ['First', 'Second']]);
  assert.deepEqual((await m.loadScene(mine, 2)).files, picture);
  await assert.rejects(m.addLibrary('Empty', { libraryItems: [{ elements: [] }] }), /no figures/);
  for (const l of [added, mine]) await m.removeLibrary(l.id);
  assert.equal((await m.loadCatalog()).length, 2);
});
await test('add_figures keeps a drawing from a page or a library file, and refuses anything else', async () => {
  const s = makeSession(), page = makePage(), on = { document_id: 's', page: 1 }, add = (args, files = []) => m.figureTool('add_figures', args, args.path ? undefined : s, args.path ? undefined : page, 'Agent: Test', () => {}, files);
  const file = (name, data) => ({ name, getFile: async () => new Blob([JSON.stringify(data)]) });
  await assert.rejects(add({ ...on, name: 'Empty' }), /nothing here/);
  await m.figureTool('insert_excalidraw', { ...on, elements: [rect] }, s, page, 'Agent: Test');
  page.annots = s.added[0].annots;
  const kept1 = await add({ ...on, name: 'My box' });
  assert.deepEqual([kept1.title, kept1.index, kept1.name, kept1.left_out], ['My figures', 1, 'My box', []]);
  assert.equal((await m.figureTool('insert_figure', { ...on, library_id: kept1.library_id, index: 1 }, s, page, 'Agent: Test')).name, 'My box', 'it can be used at once');
  await assert.rejects(add(on), /name must be/);
  const library = await add({ path: 'C:/a.excalidrawlib' }, [file('my_new-shapes.excalidrawlib', files['deep learning.excalidrawlib'])]);
  assert.deepEqual([library.title, library.count], ['my new shapes', 3]);
  await assert.rejects(add({ path: 'C:/a.excalidrawlib' }, [file('a.excalidrawlib', { type: 'excalidraw', elements: [rect] })]), /not a library/);
  await assert.rejects(add({ path: 'C:/a.excalidrawlib' }), /connector/);
  await assert.rejects(add({ path: 'C:/a.excalidrawlib', name: 'x' }), /not accepted/);
  assert.equal(kept.size, 2);
  for (const id of [...kept.keys()]) await m.removeLibrary(id);
});
await test('get_more_figures lists the public libraries and adds one; adding it again replaces it', async () => {
  const local = globalThis.fetch, wanted = [];
  globalThis.fetch = async (url, how) => {
    if (!String(url).startsWith('https://')) return local(url);
    wanted.push([url, how.credentials, how.referrerPolicy]);
    return new Response(JSON.stringify(url.endsWith('libraries.json') ? [{ name: 'Cells', source: 'ann/cell shapes.excalidrawlib', authors: [{ name: 'Ann' }] }, { name: 'Bad', source: '../../x.excalidrawlib' }] : files['old.bin']));
  };
  const list = await m.figureTool('get_more_figures', { query: 'cell' });
  assert.deepEqual(list.libraries, [{ source: 'ann/cell shapes.excalidrawlib', title: 'Cells', about: '', author: 'Ann', already_here: false }]);
  const { library_id: id, count } = await m.figureTool('get_more_figures', { source: list.libraries[0].source });
  assert.equal(count, 1);
  assert.equal((await m.figureTool('get_more_figures', {})).libraries[0].already_here, true);
  assert.equal((await m.figureTool('get_more_figures', { source: list.libraries[0].source })).library_id, id);
  assert.equal(kept.size, 1);
  assert.ok(wanted.every(([url, credentials, referrer]) => /^https:\/\/libraries\.excalidraw\.com\/(libraries\.json|libraries\/ann\/cell%20shapes\.excalidrawlib)$/.test(url) && credentials === 'omit' && referrer === 'no-referrer'), JSON.stringify(wanted));
  await assert.rejects(m.figureTool('get_more_figures', { source: '../../x.excalidrawlib' }), /No public library/);
  globalThis.fetch = local;
});

await rm(dir, { recursive: true, force: true });
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
