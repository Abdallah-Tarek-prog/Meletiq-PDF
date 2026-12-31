// CLI tests for the connector's diagram tools: connected arrows, groups, lining up, layers, animation and
// Excalidraw drawings. The real connector and document model run in Node, without a browser or window.
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { startOffline } from '../scripts/offline-mcp/runtime.mjs';

let passed = 0, failed = 0;
const test = async (name, fn) => {
  try { await fn(); passed++; console.log(`  ok    ${name}`); }
  catch (err) { failed++; console.log(`  FAIL  ${name}\n        ${String(err.stack).replace(/data:text\/javascript[\w;,+/=]+/g, 'bundle')}`); }
};

const dir = await mkdtemp(join(tmpdir(), 'pdfy-objects-'));
/** Two joined shapes, one with a label and one hatched, as Excalidraw writes them. */
const whole = (type, id, fields) => ({
  type, id, angle: 0, strokeColor: '#1e1e1e', backgroundColor: 'transparent', fillStyle: 'solid', strokeWidth: 2, strokeStyle: 'solid', roughness: 1, opacity: 100,
  groupIds: ['g'], frameId: null, roundness: null, seed: 1, version: 3, versionNonce: 4, isDeleted: false, boundElements: null, updated: 5, link: null, locked: false, ...fields,
});
const flow = [
  whole('rectangle', 'a', { x: 0, y: 0, width: 160, height: 80, backgroundColor: '#a5d8ff', boundElements: [{ id: 't', type: 'text' }, { id: 'j', type: 'arrow' }] }),
  whole('text', 't', { x: 60, y: 27.5, width: 40, height: 25, text: 'Start', originalText: 'Start', fontSize: 20, fontFamily: 1, textAlign: 'center', verticalAlign: 'middle', containerId: 'a', lineHeight: 1.25 }),
  whole('ellipse', 'b', { x: 300, y: 0, width: 120, height: 80, backgroundColor: '#ffc9c9', fillStyle: 'hachure', boundElements: [{ id: 'j', type: 'arrow' }] }),
  whole('arrow', 'j', { x: 164, y: 40, width: 132, height: 0, points: [[0, 0], [132, 0]], startBinding: { elementId: 'a', focus: 0, gap: 4 }, endBinding: { elementId: 'b', focus: 0, gap: 4 }, startArrowhead: null, endArrowhead: 'arrow' }),
];
await writeFile(join(dir, 'index.json'), JSON.stringify([{ id: 'lab', title: 'Lab', file: 'lab.bin', count: 2, names: ['Flow', 'Box'] }]));
await writeFile(join(dir, 'lab.bin'), gzipSync(JSON.stringify({ type: 'excalidrawlib', version: 2, libraryItems: [{ id: '1', elements: flow }, { id: '2', elements: [flow[0]] }] })));

const { call, connector, app, reopen } = await startOffline({ figuresDir: dir });
const { document_id } = await call('create_document', { title: 'Objects', width: 960, height: 540 }), s = app.session, p = s.pages[0];
const on = args => ({ document_id, page: 1, ...args });
const run = (name, args = {}) => call(name, on(args));
const read = async () => (await run('read_page')).annotations;
const get = async id => (await read()).find(a => a.id === id);
const clear = () => { p.annots = []; };
const near = (a, b, tol = 0.01) => assert.ok(a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) <= tol), `${a} is not ${b}`);
const left = a => a.rect[0];

console.log('Diagrams');
let ids;
await test('arrows are drawn between shapes by ref, and follow them when they move', async () => {
  const { annotations } = await run('draw_elements', { elements: [
    { type: 'arrow', start: { ref: 'a' }, end: { ref: 'b' }, end_tip: 'dot', name: 'Link' },
    { type: 'rect', rect: [100, 200, 200, 260], ref: 'a', group: 'left', round: 8, fill: '#a5d8ff' },
    { type: 'text', rect: [110, 215, 190, 245], text: 'Start', group: 'left' },
    { type: 'diamond', rect: [400, 200, 500, 260], ref: 'b', angle: 45 },
    { type: 'ink', points: [[20, 20], [30, 40], [40, 20]] },
  ] });
  ids = annotations.map(a => a.annotation_id);
  const arrow = await get(ids[0]), box = await get(ids[1]);
  assert.deepEqual([arrow.start.annotation_id, arrow.end.annotation_id, arrow.end_tip, arrow.name], [ids[1], ids[3], 'dot', 'Link']);
  assert.ok(arrow.points[0][0] > 200 && arrow.points[0][0] < 210 && Math.abs(arrow.points[0][1] - 230) < 0.01, `starts beside the box, at ${arrow.points[0]}`);
  assert.deepEqual([box.round, (await get(ids[2])).groups], [8, box.groups]);
  await run('update_annotation', { annotation_id: ids[3], rect: [400, 400, 500, 460] });
  const moved = await get(ids[0]);
  assert.ok(moved.points[1][1] > 380, `the end followed to ${moved.points[1]}`);
  s.undo();
  assert.deepEqual((await get(ids[0])).points, arrow.points, 'one undo takes both back');
});
await test('an end is let go with null, and held again by id', async () => {
  await run('update_annotation', { annotation_id: ids[0], end: null });
  assert.equal((await get(ids[0])).end, undefined);
  await run('update_annotation', { annotation_id: ids[0], end: { annotation_id: ids[3], at: [0, 0.5], gap: 10 } });
  assert.deepEqual((await get(ids[0])).end, { annotation_id: ids[3], at: [0, 0.5], gap: 10 });
  await assert.rejects(run('update_annotation', { annotation_id: ids[0], end: { annotation_id: 'none' } }), /No annotation with that id/);
  await assert.rejects(run('draw_elements', { elements: [{ type: 'arrow', start: { ref: 'x' }, points: [[1, 1], [9, 9]] }] }), /Element 1: No element in this call has the ref x\. Nothing was drawn/);
  await assert.rejects(run('draw_elements', { elements: [{ type: 'arrow', start: { ref: 'a' } }] }), /Element 1: points must list/);
});
await test('a group moves, scales and is removed as one, from any member', async () => {
  const before = await get(ids[2]);
  await run('transform_annotations', { annotation_ids: [ids[1]], move: [10, 5] });
  near((await get(ids[2])).rect, before.rect.map((v, i) => v + (i % 2 ? 5 : 10)));
  await run('transform_annotations', { annotation_ids: [ids[2]], rect: [100, 100, 300, 300] });
  const box = await get(ids[1]);
  near(box.rect, [100, 140, 300, 260], 0.5);
  assert.ok(Math.abs(box.round - 16) < 0.1, 'corners scale too');
  await assert.rejects(run('transform_annotations', { annotation_ids: [ids[1]], move: [5000, 0] }), /does not fit on the page/);
  s.undo(); s.undo();
  const { annotation_ids } = await run('remove_annotation', { annotation_id: ids[1], with_group: true });
  assert.deepEqual(annotation_ids.sort(), [ids[1], ids[2]].sort());
  s.undo();
  assert.equal((await read()).length, 5);
});
await test('objects are grouped and ungrouped, and a group in a group stays', async () => {
  await run('group_annotations', { annotation_ids: [ids[1], ids[3]], action: 'group' });
  assert.deepEqual([(await get(ids[1])).groups.length, (await get(ids[2])).groups.length, (await get(ids[3])).groups.length], [2, 2, 1]);
  await assert.rejects(run('group_annotations', { annotation_ids: [ids[1]], action: 'group' }), /at least two/);
  await run('group_annotations', { annotation_ids: [ids[3]], action: 'ungroup' });
  assert.deepEqual([(await get(ids[1])).groups.length, (await get(ids[3])).groups], [1, undefined]);
  await assert.rejects(run('group_annotations', { annotation_ids: [ids[3]], action: 'ungroup' }), /None of these is in a group/);
});
await test('objects are lined up, spaced, centred on the page and snapped', async () => {
  clear();
  const { annotations } = await run('draw_elements', { elements: [[50, 60], [200, 90], [450, 20]].map(([x, y]) => ({ type: 'rect', rect: [x, y, x + 100, y + 50] })) }), all = annotations.map(a => a.annotation_id);
  await run('align_annotations', { annotation_ids: all, align: 'bottom' });
  assert.deepEqual((await read()).map(a => a.rect[1]), [20, 20, 20]);
  await run('align_annotations', { annotation_ids: all, align: 'across' });
  near((await read()).map(left), [50, 250, 450]);
  await run('align_annotations', { annotation_ids: all, align: 'center', relative_to: 'page' });
  near((await read()).map(left), [230, 430, 630]);
  assert.equal((await run('align_annotations', { annotation_ids: all, align: 'center', relative_to: 'page' })).changed, false);
  await run('transform_annotations', { annotation_ids: [all[0]], move: [197, 63], snap: true });
  assert.equal(left(await get(all[0])), 430, 'pulled into line with the next one');
  await assert.rejects(run('align_annotations', { annotation_ids: all, align: 'across', relative_to: 'page' }), /within the selection/);
  ids = all;
});
await test('names, visibility and locks are set, and a locked or hidden object is left alone', async () => {
  await run('update_annotation', { annotation_id: ids[0], name: 'Input', locked: true });
  assert.deepEqual([(await get(ids[0])).name, (await get(ids[0])).locked], ['Input', true]);
  await assert.rejects(run('transform_annotations', { annotation_ids: ids, move: [1, 1] }), /locked/);
  await assert.rejects(run('update_annotation', { annotation_id: ids[0], fill: '#ff0000' }), /locked/);
  await run('update_annotation', { annotation_id: ids[0], locked: false, name: '' });
  assert.equal((await get(ids[0])).name, undefined);
  await run('update_annotation', { annotation_id: ids[1], hidden: true });
  await assert.rejects(run('align_annotations', { annotation_ids: ids, align: 'left' }), /hidden/);
  await run('update_annotation', { annotation_id: ids[1], hidden: false });
});
await test('objects are revealed in order, and only for presenting', async () => {
  const steps = async () => (await read()).map(a => a.animation && [a.animation.step, a.animation.effect, a.animation.start]);
  await run('animate_annotations', { annotation_ids: ids, effect: 'fade', sequence: 'one_by_one' });
  assert.deepEqual(await steps(), [[1, 'fade', 'click'], [2, 'fade', 'click'], [3, 'fade', 'click']]);
  await run('animate_annotations', { annotation_ids: [ids[0]], effect: 'none' });
  await run('animate_annotations', { annotation_ids: [ids[0]], effect: 'draw', ms: 1500 });
  assert.deepEqual((await get(ids[0])).animation, { step: 4, effect: 'draw', ms: 1500, start: 'click' });
  await assert.rejects(run('animate_annotations', { annotation_ids: ids, effect: 'spin' }), /effect must be one of/);
  const away = await call('present_document', { document_id, action: 'status' });
  assert.equal(away.presenting, false);
  await assert.rejects(call('present_document', { document_id, action: 'next' }), /Nothing is being presented/);
  await assert.rejects(call('present_document', { document_id, action: 'go' }), /needs a page/);
});
await test('the toolbars are read and arranged, and a bad request changes nothing', async () => {
  const command = label => ({ label, icon: 'x' });
  Object.assign(app, { mode: 'edit', setMode() {}, cmd: { actions: command('Actions'), closeMode: command('Close'), ink: command('Pen'), eraser: command('Eraser'), undo: command('Undo') } });
  const usual = await call('read_toolbars', {});
  assert.ok(usual.edit.includes('ink') && usual.commands.some(c => c.id === 'ink' && c.name === 'Pen'));
  const mine = await call('arrange_toolbar', { toolbar: 'edit', add: ['ink'], remove: ['eraser'] });
  assert.equal(mine.edit[mine.edit.indexOf('|Favourites') + 1], 'ink');
  assert.ok(!mine.edit.includes('eraser'));
  await assert.rejects(call('arrange_toolbar', { toolbar: 'edit', add: ['nope'] }), /not a command/);
  await assert.rejects(call('arrange_toolbar', { toolbar: 'edit', remove: ['actions'] }), /cannot be taken off/);
  await assert.rejects(call('arrange_toolbar', { toolbar: 'edit', hide: true }), /not accepted/);
  assert.deepEqual((await call('arrange_toolbar', { toolbar: 'edit', reset: true })).edit, usual.edit);
});
await test('a colour is read from the page as it looks now', async () => {
  await run('update_annotation', { annotation_id: ids[0], fill: '#336699' });
  const { rect: [l, b, r, t] } = await get(ids[0]), { color } = await run('read_color', { point: [(l + r) / 2, (b + t) / 2], size: 10 });
  near([1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16)), [0x33, 0x66, 0x99], 3);
});

console.log('Excalidraw');
let main;
/** Annotation ids by the element each came from. */
const named = list => Object.fromEntries(list.filter(a => a.excalidraw_id).map(a => [a.excalidraw_id, a.id]));
const file = data => [{ getFile: async () => new Blob([JSON.stringify(data)]) }];
const load = data => connector.call('insert_excalidraw', on({ path: 'C:/x.excalidraw' }), 'Test', file(data));
await test('a library figure is read and seen before it is added', async () => {
  const one = await call('inspect_figure', { library_id: 'lab', index: 1, limit: 3 });
  assert.deepEqual([one.name, one.total, one.elements.length, one.next_offset], ['Flow', 4, 3, 3]);
  assert.equal(one.summary.joined_arrows, 1);
  assert.deepEqual((await call('inspect_figure', { library_id: 'lab', index: 1, offset: 3 })).elements[0].id, 'j');
  const bytes = Buffer.from((await call('preview_figure', { library_id: 'lab', index: 1 })).data, 'base64');
  assert.deepEqual([bytes[0], bytes[1], bytes.length > 1000], [0xff, 0xd8, true]);
  await assert.rejects(call('inspect_figure', { library_id: 'no', index: 1 }), /search_figures/);
  await assert.rejects(call('preview_figure', { library_id: 'lab', index: 3 }), /from 1 to 2/);
});
await test('it goes on the page as shapes that stay joined, in one undo step, or as a picture', async () => {
  clear();
  const made = await run('insert_figure', { library_id: 'lab', index: 1, rect: [100, 100, 520, 300] }), list = await read();
  assert.deepEqual([made.name, made.objects.map(a => a.excalidraw_id)], ['Flow', ['a', 't', 'b', 'j']]);
  assert.equal(new Set(list.map(a => a.groups.at(-1))).size, 1, 'one group');
  main = named(list);
  const arrow = await get(main.j);
  assert.deepEqual([arrow.start.annotation_id, arrow.end.annotation_id], [main.a, main.b]);
  assert.ok(made.rect[0] >= 99.9 && made.rect[2] <= 520.1);
  s.undo();
  assert.equal(p.annots.length, 0);
  assert.equal((await run('insert_figure', { library_id: 'lab', index: 1, as: 'picture' })).type, 'image');
  s.undo(); s.redo(); s.undo();
  const box = await run('insert_figure', { library_id: 'lab', index: 2 });
  assert.equal((await get(box.annotation_id)).name, 'Box');
  s.undo();
  await run('insert_figure', { library_id: 'lab', index: 1, rect: [100, 100, 520, 300] });
  main = named(await read());
});
await test('its elements are changed by id: labels and arrows follow, ids stay, and one undo takes it all back', async () => {
  const { annotations: [outside] } = await run('draw_elements', { elements: [{ type: 'arrow', points: [[700, 500], [600, 400]], end: { annotation_id: main.b } }] });
  const before = [...p.annots], at = (await get(main.b)).rect, tip = (await get(outside.annotation_id)).points[1];
  await run('edit_excalidraw', { annotation_ids: [main.a], edits: [
    { op: 'update', id: 'b', set: { y: 60, backgroundColor: '#b2f2bb', fillStyle: 'solid' } },
    { op: 'update', id: 'a', set: { label: 'Begin' } },
    { op: 'add', element: { type: 'diamond', id: 'c', x: 0, y: 160, width: 160, height: 80, label: 'Why?' } },
    { op: 'add', element: { type: 'arrow', id: 'k', x: 0, y: 0, start: { id: 'a' }, end: { id: 'c' } } },
  ] });
  const list = await read(), by = id => list.find(a => a.excalidraw_id === id);
  assert.deepEqual([by('a').id, by('b').id, by('t').text, by('b').fill], [main.a, main.b, 'Begin', '#b2f2bb']);
  assert.ok(by('b').rect[1] < at[1] - 5, 'the ellipse went down');
  assert.deepEqual([by('k').start.annotation_id, by('k').end.annotation_id], [main.a, by('c').id]);
  assert.ok(list.every(a => a.id === outside.annotation_id || a.groups.at(-1) === by('a').groups.at(-1)), 'new shapes join the group');
  assert.notDeepEqual((await get(outside.annotation_id)).points[1], tip, 'an arrow from outside follows');
  s.undo();
  assert.deepEqual(p.annots, before);
  s.redo();
  assert.equal((await read()).length, list.length);
  await run('edit_excalidraw', { annotation_ids: [main.a], edits: [{ op: 'delete', id: 'b' }] });
  assert.equal(await get(main.b), undefined);
  assert.deepEqual([(await get(main.j)).end, (await get(outside.annotation_id)).end], [undefined, undefined], 'arrows let go of what is gone');
  await assert.rejects(run('edit_excalidraw', { annotation_ids: [main.a], edits: [{ op: 'update', id: 'zz', set: {} }] }), /no element with the id/);
  p.annots.find(a => a.id === main.a).author = 'Owner';
  await assert.rejects(run('edit_excalidraw', { annotation_ids: [main.a], edits: [{ op: 'delete', id: 'a' }] }), /added by an agent/);
});
await test('a drawing is written by hand, or read from a file the app hands over', async () => {
  clear();
  const made = await run('insert_excalidraw', { rect: [50, 50, 450, 450], elements: [
    { type: 'rectangle', id: 'in', x: 0, y: 0, width: 160, height: 80, label: { text: 'In' }, backgroundColor: '#a5d8ff', groupIds: ['pair'] },
    { type: 'ellipse', id: 'out', x: 320, y: 0, width: 160, height: 80, groupIds: ['pair'] },
    { type: 'arrow', id: 'go', x: 0, y: 0, start: { id: 'in' }, end: { id: 'out' }, label: 'next', endArrowhead: 'diamond' },
  ] });
  assert.equal(made.objects.length, 5);
  const list = await read(), arrow = list.find(a => a.excalidraw_id === 'go');
  assert.ok(arrow.start && arrow.end);
  const count = list.length;
  await assert.rejects(run('insert_excalidraw', { elements: [{ type: 'rectangle' }] }), /Element 1: x and y/);
  await assert.rejects(run('insert_excalidraw', { elements: [{ type: 'arrow', x: 0, y: 0, start: { id: 'nowhere' } }] }), /nowhere/);
  await assert.rejects(run('insert_excalidraw', {}), /either elements or path/);
  await assert.rejects(run('insert_excalidraw', { path: 'C:/x.excalidraw' }), /requires the Windows app/);
  assert.equal(p.annots.length, count);
  assert.equal((await load({ type: 'excalidraw', version: 2, elements: flow, files: {} })).objects.length, 4);
  await assert.rejects(load({ a: 1 }), /not an Excalidraw drawing/);
});
await test('what was not touched is given back exactly, and drawn shapes become elements too', async () => {
  clear();
  await load({ elements: flow });
  const { scene } = await run('export_excalidraw');
  assert.deepEqual(scene.elements, flow);
  assert.deepEqual([scene.type, scene.version], ['excalidraw', 2]);
  const { annotations: [drawn] } = await run('draw_elements', { elements: [{ type: 'rect', rect: [600, 400, 700, 450], fill: '#ffec99', round: 6 }] });
  await run('add_note', { text: 'A sticky note', style: 'sticky', rect: [10, 10, 30, 30] });
  const one = await run('export_excalidraw', { annotation_ids: [drawn.annotation_id] }), all = await run('export_excalidraw');
  assert.deepEqual([one.scene.elements.length, one.scene.elements[0].type, one.scene.elements[0].backgroundColor], [1, 'rectangle', '#ffec99']);
  assert.equal(all.element_ids[drawn.annotation_id], all.scene.elements.at(-1).id);
  assert.deepEqual(all.left_out.map(a => a.type), ['note']);
  await run('insert_figure', { library_id: 'lab', index: 1, as: 'picture' });
  const short = await run('export_excalidraw'), full = await run('export_excalidraw', { pictures: true });
  assert.deepEqual([short.pictures_left_out, Object.keys(short.scene.files).length, Object.keys(full.scene.files).length], [1, 0, 1]);
  clear();
});
await test('a copied page has its own connections and groups', async () => {
  await run('insert_excalidraw', { elements: flow });
  await run('duplicate_page');
  const [one, two] = s.pages.map(page => page.annots), own = new Set(two.map(a => a.id)), arrow = two.find(a => a.binds);
  assert.ok(own.has(arrow.binds.start.id) && own.has(arrow.binds.end.id));
  assert.notEqual(two[0].groups.at(-1), one[0].groups.at(-1));
  s.undo();
});
await test('groups, connections, names, steps and Excalidraw shapes are still there after saving and reopening', async () => {
  const list = await read(), id = list.find(a => a.excalidraw_id === 'a').id;
  await run('update_annotation', { annotation_id: id, name: 'First' });
  await run('animate_annotations', { annotation_ids: [id], effect: 'grow' });
  const { blob } = await saved(), again = await reopen(blob), annots = again.pages[0].annots, arrow = annots.find(a => a.binds);
  assert.equal(annots.length, list.length);
  assert.ok(annots.some(a => a.id === arrow?.binds.start.id) && annots.some(a => a.id === arrow.binds.end.id), 'connections');
  assert.equal(new Set(annots.map(a => a.groups?.at(-1))).size, 1, `one group, not ${JSON.stringify(annots.map(a => [a.kind, a.groups]))}`);
  assert.ok(annots.some(a => a.name === 'First' && a.anim?.effect === 'grow'), 'name and step');
  assert.deepEqual(annots.flatMap(a => a.excalidraw?.el?.id ?? []).sort(), ['a', 'b', 'j', 't'], 'Excalidraw elements');
});

/** The document as it would be saved now. */
async function saved() {
  const out = await mkdtemp(join(dir, 'out-')), offline = await startOffline({ figuresDir: dir, outputDir: out });
  offline.app.sessions.push(s);
  const { file } = await offline.call('save_document_as', { document_id, file_name: 'Saved' });
  const { readFile } = await import('node:fs/promises');
  return { blob: new Blob([await readFile(file)]) };
}

await rm(dir, { recursive: true, force: true });
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
