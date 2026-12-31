// CLI tests for turning objects: the shared rules, the connector's turn and angle, and what a saved file brings
// back. The real document model, connector, save engine and page reader run in Node, without a window. Dragging
// the handle is tested in canvas-unit.mjs.
import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startOffline } from '../scripts/offline-mcp/runtime.mjs';

const made = await build({
  stdin: { contents: `export * from './src/core/objects.ts'; export { pointsBounds } from './src/core/model.ts'; export { annotBounds } from './src/core/geometry.ts';`, resolveDir: process.cwd(), loader: 'ts' },
  bundle: true, write: false, format: 'esm', platform: 'node', logLevel: 'error',
});
const m = await import('data:text/javascript;base64,' + Buffer.from(made.outputFiles[0].contents).toString('base64'));

let passed = 0, failed = 0;
const test = async (name, fn) => {
  try { await fn(); passed++; console.log(`  ok    ${name}`); }
  catch (err) { failed++; console.log(`  FAIL  ${name}\n        ${String(err.stack).replace(/data:text\/javascript[\w;,+/=]+/g, 'bundle')}`); }
};
const near = (a, b, tol = 0.01, what = '') => assert.ok(a?.length === b.length && a.every((v, i) => Math.abs(v - b[i]) <= tol), `${what} ${a} is not ${b}`);
const obj = (id, kind, rect, more = {}) => ({ id, kind, rect, color: '#112233', opacity: 1, width: 2, ...more });
const pageOf = (annots, rotate = 0) => ({ view: [0, 0, 600, 600], crop: null, baseRotate: 0, rotate, annots });
const turned = (page, ids, how) => { const edits = new Map(m.turnChosen(page, ids, how).map(e => [e.before.id, e.after])); return { ...page, annots: page.annots.map(a => edits.get(a.id) ?? a) }; };

console.log('Rules');
await test('any number of turns and back leaves every kind of shape exactly where it was', () => {
  const start = pageOf([
    obj('e', 'ellipse', [100, 100, 300, 160]), obj('p', 'polygon', [300, 300, 400, 380], { pts: [300, 300, 400, 310, 320, 380] }),
    obj('i', 'ink', [50, 400, 150, 440], { paths: [[50, 400, 100, 440, 150, 410]] }), obj('c', 'callout', [400, 100, 500, 140], { pts: [380, 60], text: 'x' }),
    obj('l', 'arrow', [200, 450, 300, 500], { pts: [200, 450, 300, 450], bend: [250, 500] }),
  ]);
  for (const ids of [['e'], ['p'], ['i'], ['c'], ['e', 'p', 'i', 'c', 'l']]) {
    let now = start;
    for (const by of [17, 200.5, -73.25, 45, 90]) now = turned(now, ids, { by });
    assert.ok(Math.abs(m.angleOfAll(now, now.annots.filter(a => ids.includes(a.id))) - 279.25) < 0.001, ids.join());
    now = turned(now, ids, { to: 0 });
    for (const [i, a] of now.annots.entries()) {
      near(a.rect, start.annots[i].rect, 0.01, `${ids} ${a.id}`);
      if (a.pts) near(a.pts, start.annots[i].pts, 0.01, `${ids} ${a.id}`);
      assert.deepEqual([a.angle || 0, a.turned], [0, undefined], a.id);
    }
  }
});
await test('text and pictures count from the way the page is seen, other shapes from the page itself', () => {
  const page = pageOf([obj('t', 'text', [100, 100, 200, 130], { angle: 90, text: 'x' }), obj('r', 'rect', [300, 300, 400, 330])], 90);
  assert.deepEqual(page.annots.map(a => m.turnOf(page, a)), [0, 0]);
  assert.deepEqual(turned(page, ['t', 'r'], { to: 30 }).annots.map(a => a.angle), [120, 30]);
});
await test('the size and shape of a turned oval stay the same, and its bounds follow it', () => {
  const [a] = turned(pageOf([obj('e', 'ellipse', [200, 260, 400, 340])]), ['e'], { to: 90 }).annots;
  near(a.rect, [200, 260, 400, 340]);
  near(m.boundsOf([a]), [260, 200, 340, 400], 0.5);
});
await test('icons, links and fields go along with a group but stay upright; locked and hidden ones do not move', () => {
  const page = pageOf([obj('r', 'rect', [100, 100, 300, 200]), obj('n', 'note', [290, 145, 310, 155]), obj('k', 'link', [90, 140, 110, 160]), obj('x', 'rect', [100, 100, 120, 120], { locked: true })]);
  const [r, n, k, x] = turned(page, ['r', 'n', 'k', 'x'], { by: 90 }).annots;
  assert.equal(r.angle, 90);
  assert.deepEqual([n.angle, k.angle, n.rect[2] - n.rect[0], n.rect[3] - n.rect[1]], [undefined, undefined, 20, 10]);
  assert.ok(n.rect[1] > 220, 'the note went from the right to the top');
  assert.equal(x, page.annots[3]);
  assert.deepEqual(m.turnChosen(page, ['n', 'k'], { by: 90 }), [], 'nothing to turn');
});
await test('inside one group the angle most parts have counts, so a turned part never breaks the drawing', () => {
  const page = pageOf([obj('a', 'rect', [100, 100, 200, 150], { groups: ['g'] }), obj('b', 'rect', [300, 100, 400, 150], { groups: ['g'] }), obj('c', 'text', [200, 200, 300, 220], { groups: ['g'], angle: 45, text: 'x' })]);
  assert.equal(m.angleOfAll(page, page.annots), 0);
  const now = turned(page, ['a', 'b', 'c'], { to: 20 });
  assert.deepEqual(now.annots.map(a => a.angle), [20, 20, 65]);
  const back = turned(now, ['a', 'b', 'c'], { to: 0 });
  back.annots.forEach((a, i) => near(a.rect, page.annots[i].rect));
  assert.deepEqual(back.annots.map(a => a.angle), [0, 0, 45]);
});

console.log('The connector');
const dir = await mkdtemp(join(tmpdir(), 'pdfy-turn-')), offline = await startOffline({ figuresDir: dir, outputDir: dir }), { call, app, reopen } = offline;
const { document_id } = await call('create_document', { title: 'Turn', width: 600, height: 600 }), s = app.session;
const run = (name, args = {}) => call(name, { document_id, page: 1, ...args });
const read = async () => (await run('read_page')).annotations;
let ids;
await test('a group is turned by degrees and to an exact angle, arrows from outside follow, and undo takes it back', async () => {
  const { annotations } = await run('draw_elements', { elements: [
    { type: 'ellipse', rect: [200, 260, 400, 340], ref: 'o', group: 'g' }, { type: 'text', rect: [250, 285, 350, 315], text: 'Cell', text_align: 'center', group: 'g' },
    { type: 'polygon', points: [[280, 350], [320, 350], [300, 380]], group: 'g' }, { type: 'arrow', points: [[100, 300], [190, 300]], end: { ref: 'o', at: [0, 0.5] } },
  ] });
  ids = annotations.map(a => a.annotation_id);
  const before = await read();
  await run('transform_annotations', { annotation_ids: [ids[0]], turn: 30 });
  let now = await read();
  assert.deepEqual(now.map(a => a.angle), [30, 30, 30, undefined]);
  assert.equal(now[1].text_align, 'center');
  assert.ok(Math.hypot(now[3].points[1][0] - before[3].points[1][0], now[3].points[1][1] - before[3].points[1][1]) > 20, 'the arrow follows');
  await run('transform_annotations', { annotation_ids: [ids[1]], angle: 0 });
  now = await read();
  now.forEach((a, i) => near(a.rect, before[i].rect, 0.05, a.kind));
  assert.equal((await run('transform_annotations', { annotation_ids: [ids[1]], angle: 0 })).changed, false);
  s.undo();
  assert.equal((await read())[0].angle, 30);
});
await test('a bad or impossible turn is refused and changes nothing', async () => {
  const was = [...s.pages[0].annots], several = { annotation_ids: [ids[0]] };
  await assert.rejects(run('transform_annotations', { ...several, turn: 10, angle: 5 }), /one of move, rect, turn or angle/);
  await assert.rejects(run('transform_annotations', { ...several, turn: 'x' }), /turn must be/);
  await assert.rejects(run('transform_annotations', { ...several, turn: 500 }), /-360 to 360/);
  await assert.rejects(run('transform_annotations', { ...several, turn: 10, snap: true }), /snap goes with move/);
  await run('draw_elements', { elements: [{ type: 'rect', rect: [100, 0, 500, 20] }, { type: 'highlight', rect: [10, 500, 90, 512] }] });
  const [bar, mark] = s.pages[0].annots.slice(-2);
  await assert.rejects(run('transform_annotations', { annotation_ids: [bar.id], turn: 90 }), /does not fit on the page/);
  await assert.rejects(run('transform_annotations', { annotation_ids: [mark.id], turn: 90 }), /can be turned/);
  s.undo();
  assert.deepEqual(s.pages[0].annots, was);
});

console.log('Saved and opened again');
await test('a turned oval, group, polygon and pen stroke come back turned, and can still be put upright', async () => {
  await run('draw_elements', { elements: [{ type: 'ink', points: [[50, 100], [80, 130], [110, 100]] }, { type: 'diamond', rect: [450, 100, 550, 150], angle: 15, round: 4 }] });
  const ink = s.pages[0].annots.at(-2);
  await run('transform_annotations', { annotation_ids: [ink.id], turn: 40 });
  await call('save_document_as', { document_id, file_name: 'Turned' });
  const again = await reopen(new Blob([await readFile(join(dir, 'Turned.pdf'))])), page = again.pages[0], was = s.pages[0];
  assert.equal(page.annots.length, was.annots.length);
  for (const a of was.annots) {
    const b = page.annots.find(x => x.id === a.id);
    assert.equal(m.turnOf(page, b), m.turnOf(was, a), a.kind);
    near(b.rect, a.rect, 0.01, a.kind);
  }
  const all = page.annots.filter(a => a.groups).map(a => a.id);
  again.replaceMany(page, m.turnChosen(page, all, { to: 0 }), 'Turn');
  near(page.annots.find(a => a.id === ids[0]).rect, [200, 260, 400, 340], 0.05);
  again.undo();
  assert.equal(m.turnOf(page, page.annots.find(a => a.id === ids[0])), 30);
});
await test('ovals at 27°, 27.5° and 133.25° come back at that angle, size and place, and are turned again from there', async () => {
  const at = [27, 27.5, 133.25], rects = at.map((_, i) => [60 + 180 * i, 420, 180 + 180 * i, 470]);
  const { annotations } = await run('draw_elements', { elements: rects.map(rect => ({ type: 'ellipse', rect })) }), ovals = annotations.map(a => a.annotation_id);
  for (const [i, angle] of at.entries()) await run('transform_annotations', { annotation_ids: [ovals[i]], angle });
  await call('save_document_as', { document_id, file_name: 'Any angle' });
  let file = await reopen(new Blob([await readFile(join(dir, 'Any angle.pdf'))])), page = file.pages[0];
  const oval = i => page.annots.find(a => a.id === ovals[i]);
  at.forEach((angle, i) => { assert.equal(m.turnOf(page, oval(i)), angle); near(oval(i).rect, rects[i], 0.01, `${angle}°`); });
  // Turned by a bit more, then upright: still the same oval.
  file.replaceMany(page, m.turnChosen(page, [ovals[0]], { by: 0.25 }), 'Turn');
  assert.equal(m.turnOf(page, oval(0)), 27.25);
  file.replaceMany(page, m.turnChosen(page, [ovals[2]], { to: 0 }), 'Turn');
  near([...oval(2).rect, m.turnOf(page, oval(2))], [...rects[2], 0], 0.01);
  file.undo();
  assert.equal(m.turnOf(page, oval(2)), 133.25);
});

await rm(dir, { recursive: true, force: true });
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
