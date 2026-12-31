// CLI tests for bringing objects to the front and sending them back. No browser or window: the real document
// model, save engine and page reader run in Node, and pages are drawn to a canvas in memory to check them.
import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import * as lib from '@cantoo/pdf-lib';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';

const { PDFDocument, PDFHexString, PDFName } = lib, N = s => PDFName.of(s);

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
  export * from './src/core/stack.ts';
  export { annotBounds } from './src/core/geometry.ts';
  export { Session } from './src/core/session.ts';
  export { buildFile } from './src/core/jobs.ts';
  export { loadGhosts } from './src/view/widgets.ts';
  export { looksToRead, readLooks } from './src/features/looks.ts';
  export { agentDrawing } from './src/features/agentDrawing.ts';
  export { pageTool } from './src/features/agentPages.ts';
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
const RED = '#ff0000', BLUE = '#0000ff', GREEN = '#00ff00';
const box = (id, rect, fill = RED, more = {}) => ({ id, kind: 'rect', rect, color: fill, fill, opacity: 1, width: 1, ...more });
const ids = list => list.map(a => a.id).join(' ');
const move = (list, chosen, how) => { const out = m.restack(list, new Set([chosen].flat()), how); return out && ids(out); };

async function picture(colour) {
  const c = createCanvas(40, 40), g = c.getContext('2d');
  g.fillStyle = colour; g.fillRect(0, 0, 40, 40);
  const blob = new Blob([await c.encode('png')], { type: 'image/png' });
  return { blob, original: blob, width: 40, height: 40, theme: 'original', style: 'neutral', keepPhotos: true };
}
const image = async (id, rect, colour = BLUE, more = {}) => ({ id, kind: 'image', rect, color: '#000000', opacity: 1, width: 0, image: await picture(colour), ...more });

async function open(blob) {
  const s = new m.Session('Board.pdf');
  s.pages = await s.addSource(blob, 'Board.pdf');
  for (const p of s.pages) await m.loadGhosts(s, p, await s.pdfPage(p));
  return s;
}
/** Saves through the same copy the app saves from, and fails if the engine fell back to pictures or warned. */
async function save(s, options) {
  const { blob, warnings } = await m.buildFile(await s.snapshotForSave(), options);
  assert.deepEqual(warnings, []);
  return blob;
}
const start = async annots => {
  const s = new m.Session('Board.pdf');
  s.pages = [s.blankPage(300, 300)];
  s.addAnnots(s.pages[0], annots);
  const blob = await save(s);
  return { blob, s: await open(blob) };
};
/** A move as the app makes it: looks are read first, then the order changes at once. */
async function put(s, page, annot, how) {
  await m.readLooks(s, page, m.looksToRead(page, [annot], how));
  return s.restack(page, [annot], how);
}
const hex = d => '#' + [d[0], d[1], d[2]].map(v => (v > 127 ? 'ff' : '00')).join('');
/** The middle of the picture shown on screen for an object that only changed places. */
async function shown(a) {
  const { blob } = m.originalLook(a), img = await loadImage(Buffer.from(await blob.arrayBuffer()));
  const g = createCanvas(img.width, img.height).getContext('2d');
  g.drawImage(img, 0, 0);
  return hex(g.getImageData(img.width >> 1, img.height >> 1, 1, 1).data);
}
/** What someone looking at the saved page sees at a point. */
async function colourAt(blob, x, y, page = 1) {
  const task = pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), verbosity: 0 }), pdf = await task.promise;
  try {
    const sheet = await pdf.getPage(page), viewport = sheet.getViewport({ scale: 1 });
    const canvas = createCanvas(viewport.width, viewport.height);
    await sheet.render({ canvas, viewport }).promise;
    return hex(canvas.getContext('2d').getImageData(x, viewport.height - y, 1, 1).data);
  } finally { await task.destroy(); }
}
const annotsIn = async (blob, page = 0) => {
  const doc = await PDFDocument.load(await blob.arrayBuffer(), { updateMetadata: false }), list = doc.getPage(page).node.lookup(N('Annots'));
  return Array.from({ length: list?.size() ?? 0 }, (_, i) => list.lookup(i));
};
const nameOf = d => d.lookup(N('NM'))?.decodeText().replace('pdfy-', '');
const kinds = page => m.paintOrder(page.annots).map(a => a.kind).join(' ');
const byKind = (page, kind) => page.annots.find(a => a.kind === kind);

// ---- Tests ----

console.log('Order');
const stack = [box('a', [0, 0, 100, 100]), box('b', [50, 50, 150, 150]), box('far', [250, 250, 290, 290]), box('c', [80, 80, 180, 180])];

await test('front and back pass everything, and do nothing at the end already', () => {
  assert.equal(move(stack, 'a', 'front'), 'b far c a');
  assert.equal(move(stack, 'c', 'back'), 'c a b far');
  assert.equal(move(stack, 'c', 'front'), null);
  assert.equal(move(stack, 'a', 'back'), null);
  assert.equal(move(stack, 'nobody', 'front'), null);
  assert.equal(ids(stack), 'a b far c', 'the list given is left alone');
});
await test('a step passes the next object it overlaps, or the next one when it overlaps none', () => {
  assert.equal(move(stack, 'a', 'forward'), 'b a far c');
  assert.equal(move(stack, 'b', 'forward'), 'a far c b');
  assert.equal(move(stack, 'c', 'backward'), 'a c b far');
  assert.equal(move(stack, 'far', 'forward'), 'a b c far');
  assert.equal(move(stack, 'far', 'backward'), 'a far b c');
  assert.equal(move(stack, 'c', 'forward'), null);
});
await test('several objects keep their own order', () => {
  assert.equal(move(stack, ['far', 'a'], 'front'), 'b c a far');
  assert.equal(move(stack, ['c', 'b'], 'back'), 'b c a far');
  assert.equal(move(stack, ['a', 'b'], 'forward'), 'far c a b');
  assert.equal(move(stack, ['b', 'c'], 'backward'), 'b c a far');
  assert.equal(move(stack, ['a', 'b', 'far', 'c'], 'back'), null);
});
await test('form fields stay on top; flattened objects and white-out stay underneath', () => {
  const list = [box('field', [0, 0, 50, 50], RED, { field: { type: 'button', name: 'x' } }), box('a', [0, 0, 100, 100]), box('white', [0, 0, 100, 100], '#ffffff', { kind: 'whiteout', burn: true }), box('b', [0, 0, 100, 100]), box('flat', [0, 0, 100, 100], RED, { flat: true })];
  assert.equal(move(list, 'a', 'front'), 'white flat b a field');
  assert.equal(move(list, 'b', 'back'), 'white flat b a field');
  for (const fixed of ['field', 'white', 'flat']) for (const how of Object.keys(m.STACK_MOVES)) assert.equal(move(list, fixed, how), null, `${fixed} ${how}`);
});
await test('existing annotations are only taken over where the new order needs it', () => {
  const ghost = (id, rect) => box(id, rect, RED, { ghost: true, importedFrom: `${id}R` });
  const list = [box('mine', [0, 0, 100, 100]), ghost('g1', [50, 50, 150, 150]), ghost('g2', [140, 140, 200, 200]), ghost('g3', [250, 250, 290, 290])];
  assert.equal(ids(m.paintOrder(list)), 'g1 g2 g3 mine', 'the engine draws its own under ours, whatever the list says');
  const out = m.restack(list, new Set(['mine']), 'back');
  assert.equal(ids(out), 'g3 mine g1 g2');
  assert.deepEqual(out.filter(a => a.ghost).map(a => a.id), ['g3'], 'g2 follows because g1 is now over it; g3 touches nothing');
  assert.equal(move([ghost('g3', [250, 250, 290, 290]), box('mine', [0, 0, 100, 100])], 'mine', 'back'), null);
  assert.deepEqual(m.restack([ghost('x', [0, 0, 100, 100]), ghost('y', [0, 0, 100, 100])], new Set(['x']), 'front').map(a => !!a.ghost), [true, false]);
});

console.log('In a document');
await test('each move is one undo step, and one that changes nothing leaves none', () => {
  const s = new m.Session('Undo.pdf'), page = s.blankPage(300, 300), said = [];
  s.pages = [page];
  s.addAnnots(page, stack);
  s.on(c => said.push(c.kind));
  assert.equal(s.restack(page, [stack[0]], 'front'), true);
  assert.deepEqual([ids(page.annots), s.undoLabel, said.includes('annots')], ['b far c a', 'Bring to front', true]);
  s.undo();
  assert.deepEqual([ids(page.annots), s.redoLabel], ['a b far c', 'Bring to front']);
  s.redo();
  assert.equal(ids(page.annots), 'b far c a');
  const { revision } = s;
  assert.equal(s.restack(page, [stack[0]], 'front'), false);
  assert.equal(s.revision, revision);
});

const square = [50, 50, 200, 200], over = [100, 100, 250, 250], both = [150, 150];
await test('a picture goes over a drawn rectangle, and it stays so after saving and reopening', async () => {
  const s = new m.Session('Board.pdf'), page = s.blankPage(300, 300);
  s.pages = [page];
  s.addAnnots(page, [await image('pic', over), box('rect', square)]);
  assert.equal(await colourAt(await save(s), ...both), RED);
  s.restack(page, [page.annots[0]], 'front');
  const blob = await save(s);
  assert.equal(await colourAt(blob, ...both), BLUE);
  const again = await open(blob), p = again.pages[0];
  assert.equal(kinds(p), 'rect image', 'the picture is still a picture, listed in the file’s order');
  assert.ok(p.annots.every(a => a.ghost));
});
await test('objects already in the file move too, with undo, redo and another save', async () => {
  const { s } = await start([box('rect', square), await image('pic', over), box('far', [260, 5, 290, 30], GREEN)]);
  const page = s.pages[0], [src] = s.sources.values(), rect = page.annots.find(a => a.color === RED);
  const hidden = a => !!src.pdf.annotationStorage.getRawValue(a.importedFrom)?.noView;
  const before = ids(page.annots);
  assert.deepEqual(m.looksToRead(page, [byKind(page, 'image')], 'back'), [rect], 'only what the picture must go under');
  assert.equal(await put(s, page, byKind(page, 'image'), 'back'), true);
  assert.deepEqual([kinds(page), hidden(rect), hidden(byKind(page, 'image')), hidden(page.annots[0])], ['rect image rect', true, true, false]);
  const taken = page.annots.find(a => a.id === rect.id);
  assert.deepEqual([taken.rect, m.annotBounds(taken)], [square, m.originalLook(taken).rect], 'it is where it was');
  assert.equal(await shown(taken), RED, 'and still filled on screen, which the page reader alone cannot tell');
  assert.equal(await colourAt(await save(s), ...both), RED);
  s.undo();
  assert.deepEqual([ids(page.annots), hidden(rect), page.annots.every(a => a.ghost)], [before, false, true]);
  assert.equal(await colourAt(await save(s), ...both), BLUE);
  s.redo();
  const twice = await open(await save(s));
  assert.equal(kinds(twice.pages[0]), 'rect image rect');
  assert.equal(twice.restack(twice.pages[0], [byKind(twice.pages[0], 'image')], 'forward'), true);
  assert.equal(await colourAt(await save(twice), ...both), BLUE);
});
await test('an object that only changed places is moved in the file, not written again', async () => {
  const doc = await PDFDocument.create(), ctx = doc.context, sheet = doc.addPage([300, 300]);
  const look = fill => ctx.register(ctx.flateStream(`${fill} rg 0 0 100 100 re f`, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 100, 100] }));
  const add = (fields, name) => {
    const d = ctx.obj({ Type: 'Annot', F: 4, ...fields });
    d.set(N('NM'), PDFHexString.fromText(name)); d.set(N('Contents'), PDFHexString.fromText(name));
    const ref = ctx.register(d);
    sheet.node.addAnnot(ref);
    return ref;
  };
  const text = add({ Subtype: 'FreeText', Rect: square, DA: '/Fancy 14 Tf', Private: 42, AP: { N: look('1 0 0') } }, 'text');
  add({ Subtype: 'Text', Rect: square, IRT: text, RT: 'R', F: 28 }, 'reply');
  add({ Subtype: 'Square', Rect: over, IC: [0, 0, 1], AP: { N: look('0 0 1') } }, 'square');
  const s = await open(new Blob([await doc.save()])), page = s.pages[0];
  assert.equal(await colourAt(await save(s), ...both), BLUE);
  s.restack(page, [byKind(page, 'rect')], 'back');
  assert.ok(m.onlyRestacked(byKind(page, 'text')));
  const blob = await save(s), saved = await annotsIn(blob);
  assert.deepEqual(saved.map(nameOf), ['square', 'text', 'reply']);
  assert.equal(saved[1].lookup(N('Private')).asNumber(), 42, 'what this app does not know is kept');
  assert.equal(await colourAt(blob, ...both), RED);
  // Once it is really edited, it is written as ours.
  const t = byKind(page, 'text');
  s.replaceAnnot(page, t, { ...t, opacity: 0.5 });
  assert.equal(m.onlyRestacked(byKind(page, 'text')), false);
  const edited = await annotsIn(await save(s));
  assert.equal(edited.length, 3, 'nothing is there twice');
  assert.equal(edited[1].lookup(N('Private')), undefined);
});
await test('flattening a copy keeps the order', async () => {
  const { s } = await start([box('rect', square), await image('pic', over)]), page = s.pages[0];
  const flat = async () => { const blob = await save(s, { flattenAnnots: true }); assert.equal((await annotsIn(blob)).length, 0); return colourAt(blob, ...both); };
  assert.equal(await flat(), BLUE);
  s.addAnnots(page, [box('new', over, GREEN)]);
  assert.equal(await flat(), GREEN, 'something added is over what was in the file');
  s.restack(page, [page.annots.find(a => a.id === 'new')], 'back');
  assert.equal(await flat(), BLUE);
  s.restack(page, [page.annots.find(a => a.color === RED)], 'front');
  assert.equal(await flat(), RED);
});
await test('objects flattened after a move keep their look and their order', async () => {
  const { s } = await start([box('rect', square), await image('pic', over)]), page = s.pages[0];
  await put(s, page, byKind(page, 'image'), 'back');
  s.replaceAcross(page.annots.map(a => ({ page, before: a, after: { ...a, flat: true } })), 'Flatten');
  assert.equal(await shown(byKind(page, 'rect')), RED);
  const blob = await save(s);
  assert.equal((await annotsIn(blob)).length, 0);
  assert.equal(await colourAt(blob, ...both), RED);
});
await test('after recovering unsaved work, a moved object gets its look back', async () => {
  const { s } = await start([box('rect', square), await image('pic', over)]), page = s.pages[0];
  await put(s, page, byKind(page, 'image'), 'back');
  // As the recovery copy keeps it: without the look, and with the rest of the page still to be read.
  page.annots = page.annots.map(({ drawn, ...a }) => (a.kind === 'rect' ? { ...a, restacked: { ...a.restacked, drawn: undefined } } : a));
  page.ghostsLoaded = false;
  assert.equal(m.originalLook(byKind(page, 'rect')), null);
  await m.loadGhosts(s, page, await s.pdfPage(page));
  assert.equal(kinds(page), 'image rect');
  assert.equal(await shown(byKind(page, 'rect')), RED);
});
await test('a duplicated page and a rescaled page keep the new order', async () => {
  const { s } = await start([box('rect', square), await image('pic', over)]), page = s.pages[0];
  await put(s, page, byKind(page, 'image'), 'back');
  await m.pageTool('duplicate_page', {}, s, page, () => {});
  assert.ok(s.pages[1].annots.every(a => a.ghost || m.onlyRestacked(a)));
  let blob = await save(s);
  assert.deepEqual([await colourAt(blob, ...both), await colourAt(blob, ...both, 2)], [RED, RED]);
  s.undo();
  await m.rescalePage(s, page, { mode: 'custom', width: 600, height: 600 }, () => {});
  assert.deepEqual(m.originalLook(byKind(page, 'rect')).rect.map(Math.round), [98, 98, 402, 402]);
  blob = await save(s);
  assert.equal(await colourAt(blob, 300, 300), RED);
  assert.equal((await annotsIn(blob)).length, 2);
});

console.log('The agent tool');
await test('reorder_annotations moves an agent’s own annotations, as one named undo step', async () => {
  const s = new m.Session('Agent.pdf'), page = s.blankPage(300, 300), author = 'Agent: Test';
  s.pages = [page];
  s.addAnnots(page, [box('pic', over, BLUE, { author }), box('rect', square, RED, { author }), box('owner', square), box('button', square, RED, { author, field: { type: 'button', name: 'x' } })]);
  let on = true;
  const call = args => m.agentDrawing('reorder_annotations', { document_id: s.id, page: 1, ...args }, s, page, author, [], () => { if (!on) throw new Error('access is off'); });
  const done = await call({ annotation_ids: ['pic'], move: 'forward' });
  assert.deepEqual([ids(page.annots), done.changed, done.annotation_ids, s.undoLabel], ['rect pic owner button', true, ['pic'], 'Agent: bring forward']);
  assert.equal((await call({ annotation_ids: ['pic', 'rect'], move: 'front' })).changed, true);
  assert.equal(ids(page.annots), 'owner rect pic button', 'they keep their own order');
  const { revision } = s;
  assert.equal((await call({ annotation_ids: ['pic'], move: 'front' })).changed, false);
  await assert.rejects(call({ annotation_ids: ['owner'], move: 'front' }), /added by an agent/);
  await assert.rejects(call({ annotation_ids: ['pic', 'owner'], move: 'back' }), /added by an agent/);
  await assert.rejects(call({ annotation_ids: ['button'], move: 'back' }), /Buttons/);
  await assert.rejects(call({ annotation_ids: ['gone'], move: 'back' }), /No annotation/);
  await assert.rejects(call({ annotation_ids: [], move: 'back' }), /1 to 100/);
  await assert.rejects(call({ annotation_ids: 'pic', move: 'back' }), /1 to 100/);
  await assert.rejects(call({ annotation_ids: ['pic'], move: 'top' }), /front, forward, backward, back/);
  await assert.rejects(call({ annotation_ids: ['pic'], move: 'constructor' }), /move must be/);
  await assert.rejects(call({ annotation_ids: ['pic'], move: 'back', above: 'rect' }), /not accepted/);
  on = false;
  await assert.rejects(call({ annotation_ids: ['pic'], move: 'back' }), /access is off/);
  assert.equal(s.revision, revision, 'a refused call changes nothing');
});
await test('updating a saved rectangle still leaves it its own size', async () => {
  const { s } = await start([box('rect', square, RED, { author: 'Agent: Test' })]), page = s.pages[0];
  await m.agentDrawing('update_annotation', { annotation_id: page.annots[0].id, color: BLUE }, s, page, 'Agent: Test', [], () => {});
  assert.deepEqual(page.annots[0].rect, square);
});
await test('the Windows connector offers the same moves', async () => {
  const schema = await readFile('host/AgentDrawing.cs', 'utf8');
  assert.match(schema, /Tool\("reorder_annotations"[^\n]*\["document_id", "page", "annotation_ids", "move"\]\)/);
  assert.ok(schema.includes(`new JsonArray(${Object.keys(m.STACK_MOVES).map(k => `"${k}"`).join(', ')})`));
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
