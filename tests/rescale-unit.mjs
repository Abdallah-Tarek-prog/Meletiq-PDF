// CLI tests for Rescale page: the file it writes, and undo in a live session. No browser is needed; a
// small stand-in built on pdf-lib takes the place of the viewing engine.
import { build } from 'esbuild';
import assert from 'node:assert/strict';

const bundle = await build({
  stdin: {
    contents: `export * from './src/features/rescale.ts'; export { Session } from './src/core/session.ts';
      export { visibleLines, measureLabel } from './src/core/geometry.ts'; export { readMarker, withMarker } from './src/study/markdown.ts';
      export * as lib from '@cantoo/pdf-lib';`,
    resolveDir: process.cwd(), loader: 'ts',
  },
  bundle: true, write: false, format: 'esm', logLevel: 'error',
  plugins: [{ name: 'engine', setup(b) {
    b.onResolve({ filter: /\/(engine|widgets)$/ }, args => (args.importer.includes('node_modules') ? undefined : { path: args.path, namespace: 'stand-in' }));
    b.onLoad({ filter: /.*/, namespace: 'stand-in' }, () => ({
      contents: 'export const openPdf = (...a) => globalThis.__openPdf(...a), loadGhosts = async () => {}, pendingLooks = new Set();',
    }));
  } }],
});
const m = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
const { PDFDocument, PDFHexString, PDFName } = m.lib;
const N = s => PDFName.of(s);

let closed = 0;
globalThis.__openPdf = async blob => {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const store = new Map();
  return {
    close: async () => { closed++; },
    pdf: {
      numPages: doc.getPageCount(),
      getData: async () => bytes,
      getMetadata: async () => ({ info: {} }),
      annotationStorage: {
        setValue: (k, v) => { store.set(k, { ...store.get(k), ...v }); },
        getRawValue: k => store.get(k),
        [Symbol.iterator]: () => store[Symbol.iterator](),
      },
      getPage: async n => {
        const p = doc.getPage(n - 1), b = p.getCropBox();
        return { view: [b.x, b.y, b.x + b.width, b.y + b.height], rotate: p.getRotation().angle, getAnnotations: async () => [] };
      },
    },
  };
};

/** Page 1 is 400 x 600 with a form field. Page 2 is 200 x 300 with a square, a gradient and a link target. */
async function sample() {
  const doc = await PDFDocument.create(), ctx = doc.context;
  const a = doc.addPage([400, 600]), b = doc.addPage([200, 300]);
  doc.getForm().createTextField('name').addToPage(a, { x: 10, y: 10, width: 100, height: 20 });
  b.drawRectangle({ x: 20, y: 30, width: 50, height: 40 });
  const square = ctx.obj({ Type: 'Annot', Subtype: 'Square', Rect: [20, 30, 70, 70], BS: { W: 2, S: 'S' } });
  square.set(N('Contents'), PDFHexString.fromText(m.withMarker('Note', { md: 1, size: 12, r: [20, 30, 70, 70] })));
  const ref = ctx.register(square);
  b.node.addAnnot(ref);
  b.node.Resources().set(N('Pattern'), ctx.obj({ P1: { PatternType: 2, Matrix: [1, 0, 0, 1, 10, 10] } }));
  doc.catalog.set(N('OpenAction'), ctx.obj([b.ref, 'XYZ', 20, 300, null]));
  return { bytes: await doc.save(), id: `${ref.objectNumber}R` };
}
const numbers = a => a.asArray().map(v => v.asNumber());
const near = (got, want, label) => {
  assert.equal(got.length, want.length, label);
  got.forEach((v, i) => assert.ok(Math.abs(v - want[i]) < 0.01, `${label}: got ${got}, expected ${want}`));
};
const load = blob => blob.arrayBuffer().then(b => PDFDocument.load(new Uint8Array(b), { updateMetadata: false }));
async function open() {
  const { bytes, id } = await sample();
  const s = new m.Session('Example.pdf');
  s.pages = await s.addSource(new Blob([bytes]), 'Example.pdf');
  return { s, id, source: s.pages[0].source };
}
const base = { color: '#000000', opacity: 1, width: 1 };
const nothing = () => {};

let passed = 0, failed = 0;
const test = async (name, fn) => {
  try { await fn(); passed++; console.log(`  ok    ${name}`); }
  catch (err) { failed++; console.log(`  FAIL  ${name}\n        ${err.stack}`); }
};

console.log('Rescale page');
await test('a turned and cropped page fits by what shows', () => {
  const page = { view: [0, 0, 500, 500], crop: [100, 50, 300, 150], baseRotate: 90, rotate: 0 };
  // It shows as 100 x 200, so 300 x 400 is 400 x 300 before turning.
  const { view, fit } = m.fitPage(page, { width: 300, height: 400 });
  assert.deepEqual(view, [0, 0, 400, 300]);
  near([fit.k, fit.x, fit.y], [2, -200, -50], 'fit');
});

await test('smaller text boxes keep every line, and measurements keep their value', () => {
  const box = { ...base, id: 'a', kind: 'text', text: 'One\nTwo', fontSize: 12, rect: [0, 0, 100, 36.8] };
  const small = m.scaleAnnot(box, { k: 0.5, x: 0, y: 0 });
  assert.equal(small.fontSize, 6);
  assert.equal(m.visibleLines(small), m.visibleLines(box));
  const line = { ...base, id: 'b', kind: 'measure', measureType: 'distance', measureScale: 1 / 72, measureUnit: 'in', pts: [0, 0, 72, 0], rect: [0, 0, 72, 0] };
  assert.equal(m.measureLabel(m.scaleAnnot(line, { k: 2, x: 5, y: 5 })), m.measureLabel(line));
});

await test('the file keeps its form, ids and links, and everything moves together', async () => {
  const { bytes, id } = await sample();
  const made = await m.rescaleFile(bytes, { pages: 2, jobs: [{ index: 1, copy: false, box: [0, 0, 200, 300], view: [0, 0, 500, 600], fit: { k: 2, x: 50, y: 0 } }] });
  const doc = await PDFDocument.load(made.bytes, { updateMetadata: false }), node = doc.getPage(1).node;
  assert.equal(made.placed[0].index, 1);
  near(numbers(node.lookup(N('MediaBox'))), [0, 0, 500, 600], 'page box');
  near(numbers(doc.getPage(0).node.lookup(N('MediaBox'))), [0, 0, 400, 600], 'other page');
  assert.ok(doc.getForm().getFieldMaybe('name'), 'form field kept');
  const at = node.lookup(N('Annots')), square = at.lookup(0);
  assert.equal(`${at.get(0).objectNumber}R`, id);
  near(numbers(square.lookup(N('Rect'))), [90, 60, 190, 140], 'annotation');
  assert.equal(square.lookup(N('BS')).lookup(N('W')).asNumber(), 4);
  const { data } = m.readMarker(square.lookup(N('Contents')).decodeText());
  assert.deepEqual([data.r, data.size], [[90, 60, 190, 140], 24]);
  near(numbers(node.Resources().lookup(N('Pattern')).lookup(N('P1')).lookup(N('Matrix'))), [2, 0, 0, 2, 70, 20], 'gradient');
  const target = doc.catalog.lookup(N('OpenAction'));
  near([target.lookup(2).asNumber(), target.lookup(3).asNumber()], [90, 600], 'link target');
  assert.match(node.lookup(N('Contents')).lookup(0).getContentsString(), /2 0 0 2 50 0 cm 0 0 200 300 re W n/);
});

await test('a page with form fields is refused', async () => {
  const { s } = await open();
  await assert.rejects(m.rescalePage(s, s.pages[0], { mode: 'page', reference_page: 2 }, nothing), /form fields/);
  assert.equal(s.canUndo, false);
  assert.equal(s.dirty, false);
});

await test('a password stays on the file', async () => {
  const { bytes } = await sample();
  const made = await m.rescaleFile(bytes, { pages: 2, password: 'secret', jobs: [{ index: 1, copy: false, box: [0, 0, 200, 300], view: [0, 0, 400, 600], fit: { k: 2, x: 0, y: 0 } }] });
  await assert.rejects(PDFDocument.load(made.bytes));
  assert.equal((await PDFDocument.load(made.bytes, { password: 'secret' })).getPageCount(), 2);
});

await test('undo and redo restore the page, its objects and its words, and keep typed answers', async () => {
  const { s, source } = await open();
  const page = s.pages[1], before = s.sources.get(source);
  page.annots = [{ ...base, id: 'a', kind: 'rect', rect: [10, 10, 50, 50], width: 2 }];
  s.ocrWords.set(page.id, [{ x: 10, y: 20, w: 30, h: 5, text: 'word' }]);
  before.pdf.annotationStorage.setValue('9R', { value: 'typed' });
  before.formsEdited = true;
  const done = await m.rescalePage(s, page, { mode: 'page', reference_page: 1 }, nothing);
  assert.deepEqual([done.changed, done.page, done.width, done.height, done.scale], [true, 2, 400, 600, 2]);
  const after = s.sources.get(source);
  assert.notEqual(after, before);
  assert.equal(s.sources.size, 1);
  assert.deepEqual([page.view, page.annots[0].rect, page.annots[0].width], [[0, 0, 400, 600], [20, 20, 100, 100], 4]);
  near(Object.values(s.ocrWords.get(page.id)[0]).slice(0, 4), [20, 40, 60, 10], 'words');
  assert.equal(after.formsEdited, true);
  assert.equal(after.pdf.annotationStorage.getRawValue('9R').value, 'typed');
  after.pdf.annotationStorage.setValue('9R', { value: 'typed later' });
  s.undo();
  assert.equal(s.sources.get(source), before);
  assert.equal(before.pdf.annotationStorage.getRawValue('9R').value, 'typed later');
  assert.deepEqual([page.view, page.annots[0].rect], [[0, 0, 200, 300], [10, 10, 50, 50]]);
  near(Object.values(s.ocrWords.get(page.id)[0]).slice(0, 4), [10, 20, 30, 5], 'words after undo');
  s.redo();
  assert.equal(s.sources.get(source), after);
  assert.deepEqual(page.view, [0, 0, 400, 600]);
  closed = 0;
  await s.close();
  assert.equal(closed, 2, 'both versions are closed');
});

await test('only the chosen copy of a duplicated page changes', async () => {
  const { s, id, source } = await open();
  const first = s.pages[1];
  await s.pdfPage(first);
  const twin = { ...first, id: 'twin', annots: [], removed: [id] };
  s.pages = [...s.pages, twin];
  await m.rescalePage(s, twin, { mode: 'page', reference_page: 1 }, nothing);
  assert.deepEqual([first.index, first.view, twin.index, twin.view], [1, [0, 0, 200, 300], 2, [0, 0, 400, 600]]);
  assert.notEqual(twin.removed[0], id);
  const doc = await load(s.sources.get(source).blob);
  assert.equal(`${doc.getPage(2).node.lookup(N('Annots')).get(0).objectNumber}R`, twin.removed[0]);
  near(numbers(doc.getPage(1).node.lookup(N('Annots')).lookup(0).lookup(N('Rect'))), [20, 30, 70, 70], 'first copy');
});

await test('an edit made meanwhile wins, and nothing is half done', async () => {
  const { s, source } = await open();
  const page = s.pages[1], before = s.sources.get(source);
  let calls = 0;
  await assert.rejects(m.rescalePage(s, page, { mode: 'page', reference_page: 1 }, () => { if (++calls === 4) s.markDirty(); }), /changed meanwhile/);
  assert.equal(s.sources.get(source), before);
  assert.deepEqual(page.view, [0, 0, 200, 300]);
  assert.equal(s.canUndo, false);
});

await test('blank pages, the most common size, and a page that already fits', async () => {
  const s = new m.Session('Blank.pdf');
  s.pages = [s.blankPage(300, 400), s.blankPage(600, 800), s.blankPage(600, 800)];
  assert.equal((await m.rescalePage(s, s.pages[0], { mode: 'common' }, nothing)).changed, true);
  assert.deepEqual(s.pages[0].view, [0, 0, 600, 800]);
  const { revision } = s;
  assert.equal((await m.rescalePage(s, s.pages[1], { mode: 'common' }, nothing)).changed, false);
  assert.equal(s.revision, revision);
  s.pages = [s.blankPage(300, 400), s.blankPage(600, 800)];
  assert.equal((await m.commonSize(s, s.pages[0])).width, 600, 'on a tie, the other size');
  await assert.rejects(m.rescalePage(s, s.pages[0], { mode: 'custom', width: 10, height: 500 }, nothing), /36 to 14400/);
  await assert.rejects(m.rescalePage(s, s.pages[0], { mode: 'page', reference_page: 3 }, nothing), /between 1 and 2/);
});

await test('every page at once: one undo step, and pages that cannot be changed are left alone', async () => {
  const { s, id, source } = await open();
  const [form, square] = s.pages, blank = s.blankPage(300, 300), fits = s.blankPage(500, 500), before = s.sources.get(source);
  await s.pdfPage(form); await s.pdfPage(square);
  square.annots = [{ ...base, id: 'a', kind: 'rect', rect: [10, 10, 50, 50], width: 2 }];
  s.pages = [form, square, blank, fits];
  const steps = [];
  const { scales, left, size } = await m.rescalePages(s, [...s.pages], { mode: 'custom', width: 500, height: 500 }, nothing, { step: f => steps.push(f) });
  assert.deepEqual([[...scales.keys()], [...left.keys()], left.get(form).what], [[square, blank], [form], 'form fields or a signature']);
  assert.deepEqual([size, steps.every((f, i) => !i || f >= steps[i - 1])], [{ width: 500, height: 500 }, true]);
  assert.deepEqual(s.pages.map(p => p.view), [[0, 0, 400, 600], ...Array(3).fill([0, 0, 500, 500])]);
  const doc = await load(s.sources.get(source).blob);
  near(numbers(doc.getPage(0).node.lookup(N('MediaBox'))), [0, 0, 400, 600], 'the page with a form');
  const at = doc.getPage(1).node.lookup(N('Annots'));
  assert.equal(`${at.get(0).objectNumber}R`, id);
  near(numbers(at.lookup(0).lookup(N('Rect'))), [20 * 5 / 3 + 250 / 3, 50, 70 * 5 / 3 + 250 / 3, 350 / 3], 'annotation in the file');
  assert.equal(s.undoLabel, 'Rescale pages');
  s.undo();
  assert.deepEqual([s.canUndo, s.sources.get(source) === before, square.view, blank.view, square.annots[0].rect], [false, true, [0, 0, 200, 300], [0, 0, 300, 300], [10, 10, 50, 50]]);
  s.redo();
  assert.deepEqual([square.view, blank.view], [[0, 0, 500, 500], [0, 0, 500, 500]]);
});

await test('several pages of a file change in one go, each with its own links and its own fit', async () => {
  const doc = await PDFDocument.create(), a = doc.addPage([200, 300]), b = doc.addPage([400, 400]);
  a.drawRectangle({ x: 1, y: 1, width: 5, height: 5 }); b.drawRectangle({ x: 1, y: 1, width: 5, height: 5 });
  doc.catalog.set(N('A'), doc.context.obj([a.ref, 'XYZ', 10, 20, null]));
  doc.catalog.set(N('B'), doc.context.obj([b.ref, 'XYZ', 10, 20, null]));
  const s = new m.Session('Two.pdf');
  s.pages = await s.addSource(new Blob([await doc.save()]), 'Two.pdf');
  // The first page is there twice. One stays in its place in the file and the other becomes a new page.
  await s.pdfPage(s.pages[0]);
  s.pages = [...s.pages, { ...s.pages[0], id: 'twin', annots: [], removed: [] }];
  await m.rescalePages(s, [...s.pages], { mode: 'custom', width: 600, height: 600 }, nothing);
  assert.deepEqual(s.pages.map(p => [p.index, p.view]), [0, 1, 2].map(i => [i, [0, 0, 600, 600]]));
  const made = await load([...s.sources.values()][0].blob);
  assert.equal(made.getPageCount(), 3);
  for (const p of made.getPages()) near(numbers(p.node.lookup(N('MediaBox'))), [0, 0, 600, 600], 'page box');
  const spot = key => { const o = made.catalog.lookup(N(key)); return [o.lookup(2).asNumber(), o.lookup(3).asNumber()]; };
  near(spot('A'), [120, 40], 'link to the first page');
  near(spot('B'), [15, 30], 'link to the second page');
  const starts = made.getPages().map(p => p.node.lookup(N('Contents')).lookup(0).getContentsString().match(/q q q (\S+)/)[1]);
  assert.deepEqual(starts, ['2', '1.5', '2'], 'each page is scaled once');
});

await test('stopping half way through every page changes nothing', async () => {
  const { s, source } = await open();
  const before = s.sources.get(source);
  let calls = 0;
  await assert.rejects(m.rescalePages(s, [...s.pages], { mode: 'custom', width: 500, height: 500 }, () => { if (++calls === 5) throw new Error('cancelled'); }), /cancelled/);
  assert.deepEqual([s.canUndo, s.sources.get(source) === before, s.pages[1].view], [false, true, [0, 0, 200, 300]]);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
