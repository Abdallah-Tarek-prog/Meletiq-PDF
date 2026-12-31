// CLI tests for Excalidraw drawings as editable objects, and back again. No browser and no network. When the
// installed libraries are there (dist/figures, or the folder in MELETIQ_FIGURES), every figure in them is tried too.
import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';

const made = await build({
  stdin: {
    resolveDir: process.cwd(), loader: 'ts', contents: `
      export * from './src/features/excalidraw.ts';
      export { boundsOf, linkEdits, moveObjects, scaleObjects, cloneAnnots, spotOn } from './src/core/objects.ts';
      export { alreadyHere, readOnlineList, searchOnline } from './src/features/ownFigures.ts';`,
  },
  bundle: true, write: false, format: 'esm', platform: 'neutral', logLevel: 'error',
});
const m = await import('data:text/javascript;base64,' + Buffer.from(made.outputFiles[0].contents).toString('base64'));

let passed = 0, failed = 0;
const test = async (name, fn) => {
  try { await fn(); passed++; console.log(`  ok    ${name}`); }
  catch (err) { failed++; console.log(`  FAIL  ${name}\n        ${String(err.stack).replace(/data:text\/javascript[\w;,+/=]+/g, 'bundle').split('\n').slice(0, 30).join('\n        ')}`); }
};
const near = (got, want, tol = 0.05) => { assert.equal(got.length, want.length); got.forEach((v, i) => assert.ok(Math.abs(v - want[i]) <= tol, `got ${got} expected ${want}`)); };

const page = (rotate = 0) => ({ id: 'p', source: null, index: -1, view: [0, 0, 600, 800], crop: null, baseRotate: 0, rotate, annots: [], removed: [], sized: true });
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAADCAYAAAC56t6BAAAAEklEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC';
let n = 0;
const el = (type, fields) => ({
  id: `${type}${++n}`, type, x: 0, y: 0, width: 100, height: 60, angle: 0, strokeColor: '#1e1e1e', backgroundColor: 'transparent', fillStyle: 'solid', strokeWidth: 2, strokeStyle: 'solid', roughness: 1, opacity: 100,
  groupIds: [], frameId: null, roundness: null, seed: n, version: 3, versionNonce: n, isDeleted: false, boundElements: null, updated: 1, link: null, locked: false, ...fields,
});
const text = (id, words, fields) => el('text', { id, text: words, originalText: words, width: words.length * 9, height: 25, fontSize: 20, fontFamily: 5, textAlign: 'left', verticalAlign: 'top', containerId: null, lineHeight: 1.25, ...fields });
const scene = (elements, more = {}) => m.readScene({ type: 'excalidraw', elements, ...more });
/** A drawing with one of everything. */
const everything = () => scene([
  el('rectangle', { id: 'box', x: 10, y: 20, groupIds: ['inner', 'outer'], roundness: { type: 3 }, boundElements: [{ id: 'boxText', type: 'text' }, { id: 'link', type: 'arrow' }] }),
  text('boxText', 'Hello', { x: 37, y: 37, textAlign: 'center', verticalAlign: 'middle', containerId: 'box', groupIds: ['inner', 'outer'] }),
  el('diamond', { id: 'choice', x: 300, y: 20, width: 80, height: 80, backgroundColor: '#ffec99', fillStyle: 'hachure', groupIds: ['outer'], boundElements: [{ id: 'link', type: 'arrow' }] }),
  el('arrow', { id: 'link', x: 114, y: 50, width: 182, height: 10, points: [[0, 0], [182, 10]], startArrowhead: null, endArrowhead: 'arrow', startBinding: { elementId: 'box', focus: 0, gap: 4 }, endBinding: { elementId: 'choice', focus: 0.1, gap: 4, fixedPoint: [0, 0.5] } }),
  el('ellipse', { id: 'oval', x: 20, y: 150, width: 90, height: 40, angle: 0.5, strokeStyle: 'dashed', opacity: 50 }),
  el('line', { id: 'curve', x: 150, y: 200, points: [[0, 0], [50, -40], [100, 0]], height: 40, roundness: { type: 2 }, strokeStyle: 'dotted' }),
  el('line', { id: 'solid', x: 300, y: 200, points: [[0, 0], [60, 0], [30, 50], [0, 0]], backgroundColor: '#a5d8ff', angle: 0.3 }),
  el('arrow', { id: 'many', x: 20, y: 300, points: [[0, 0], [40, 30], [100, 0]], startArrowhead: 'crowfoot_one_or_many', endArrowhead: 'circle_outline' }),
  el('freedraw', { id: 'pen', x: 200, y: 300, points: [[0, 0], [5, 12], [14, 9], [30, 30]], pressures: [0.2, 0.5, 0.9, 0.4], simulatePressure: false }),
  el('frame', { id: 'frame', x: 400, y: 200, width: 120, height: 120, name: 'Part 1' }),
  el('rectangle', { id: 'framed', x: 420, y: 220, width: 40, height: 40, frameId: 'frame', locked: true, link: 'https://example.com' }),
  el('image', { id: 'pic', x: 470, y: 220, width: 40, height: 60, fileId: 'f1', status: 'saved', scale: [1, 1] }),
  el('rectangle', { id: 'ghost', strokeColor: 'transparent' }),
  el('hologram', { id: 'future', wow: 1 }),
  text('last', 'Two\nlines', { x: 20, y: 380, width: 60, height: 50, textAlign: 'right', fontFamily: 3 }),
], { files: { f1: { id: 'f1', mimeType: 'image/png', dataURL: PNG, created: 1 }, spare: { id: 'spare', mimeType: 'image/png', dataURL: PNG, created: 1 } }, appState: { viewBackgroundColor: '#fafafa' } });
const of = (annots, id, part) => annots.find(a => (part ? a.excalidraw.of === id && a.excalidraw.part === part : a.excalidraw.el?.id === id));
const from = (out, id) => out.scene.elements.find(e => e.id === id);
/** What saving and opening the file does to an object. */
const reopened = annots => annots.map(({ image, ...a }) => ({ ...JSON.parse(JSON.stringify(a)), ...(image ? { image } : {}) }));

console.log('Into objects');
await test('every kind of element becomes the matching object, and what cannot be shown is named', async () => {
  const { annots, notes } = await m.toNative(page(), everything());
  const kinds = Object.fromEntries(annots.filter(a => a.excalidraw.el).map(a => [a.excalidraw.el.id, a.kind]));
  assert.deepEqual(kinds, { box: 'rect', boxText: 'text', choice: 'diamond', link: 'arrow', oval: 'ellipse', curve: 'polyline', solid: 'polygon', many: 'polyline', pen: 'ink', frame: 'rect', framed: 'rect', pic: 'image', last: 'text' });
  assert.ok(of(annots, 'choice', 'hatch').paths.length > 5);
  assert.equal(of(annots, 'frame', 'title').text, 'Part 1');
  assert.deepEqual([of(annots, 'curve').smooth, of(annots, 'curve').dash, of(annots, 'oval').dash, of(annots, 'oval').opacity, of(annots, 'framed').locked], [true, 'dot', 'dash', 0.5, true]);
  assert.deepEqual([of(annots, 'link').heads, of(annots, 'link').tips, of(annots, 'many').heads, of(annots, 'many').tips], ['end', { end: 'arrow' }, 'both', { start: 'crow', end: 'dot-outline' }]);
  assert.deepEqual([of(annots, 'boxText').align, of(annots, 'last').align, of(annots, 'last').font, of(annots, 'last').text], ['center', 'right', 'courier', 'Two\nlines']);
  assert.deepEqual([of(annots, 'pic').image.width, of(annots, 'pic').image.height], [2, 3]);
  const said = notes.map(x => x.note).join('\n');
  for (const word of ['hologram', 'Invisible', 'Arrowhead', 'pressure', 'Link', 'frame']) assert.match(said, new RegExp(word), said);
});
await test('groups nest as in Excalidraw: a shape with its label, its groups, then the whole drawing', async () => {
  const { annots } = await m.toNative(page(), everything()), g = id => of(annots, id).groups;
  assert.deepEqual(g('box'), g('boxText'));
  assert.equal(g('box').length, 4);
  assert.equal(g('box')[2], g('choice')[1]);
  assert.ok(annots.every(a => a.groups.at(-1) === annots[0].groups.at(-1)));
  assert.equal(of(annots, 'choice', 'hatch').groups[0], g('choice')[0]);
  const again = await m.toNative(page(), everything());
  assert.notEqual(again.annots[0].groups[0], annots[0].groups[0]);
  assert.equal((await m.toNative(page(), scene([el('ellipse')]))).annots[0].groups, undefined);
});
await test('arrows hold on to their shapes: moving one pulls the arrow, moving all changes nothing else', async () => {
  for (const turn of [0, 90, 180, 270]) {
    const { annots } = await m.toNative(page(turn), everything()), box = of(annots, 'box'), arrow = of(annots, 'link'), choice = of(annots, 'choice');
    assert.deepEqual([arrow.binds.start.id, arrow.binds.end.id], [box.id, choice.id]);
    const all = m.linkEdits(annots, m.moveObjects(annots, annots.filter(a => !a.locked).map(a => a.id), 7, -5));
    near(all.find(e => e.before === arrow).after.pts, arrow.pts.map((v, i) => v + (i % 2 ? -5 : 7)));
    const one = m.linkEdits(annots, m.moveObjects(annots, [choice.id], 30, 20)).find(e => e.before === arrow).after;
    near(one.pts.slice(0, 2), arrow.pts.slice(0, 2), 1.5);
    near(one.pts.slice(2), [arrow.pts[2] + 30, arrow.pts[3] + 20], 1.5);
  }
});
await test('a drawing lands upright inside its area on any page turn, in proportion', async () => {
  for (const turn of [0, 90, 180, 270]) {
    const { annots } = await m.toNative(page(turn), everything(), { where: { area: [100, 100, 300, 250] } }), b = m.boundsOf(annots);
    // The empty edge of a text box may lie a little outside.
    assert.ok(b[0] >= 95 && b[1] >= 95 && b[2] <= 305 && b[3] <= 255, `${turn}: ${b}`);
    assert.ok(b[2] - b[0] > 196 || b[3] - b[1] > 146, `${turn} is too small: ${b}`);
    assert.equal(of(annots, 'boxText').angle, turn);
  }
});

console.log('Back to Excalidraw');
await test('an untouched drawing comes back exactly, on every page turn, even after saving and opening the file', async () => {
  for (const turn of [0, 90, 180, 270]) {
    const was = everything(), { annots } = await m.toNative(page(turn), was), out = await m.toScene(page(turn), reopened(annots));
    assert.deepEqual(out.scene.elements, was.elements);
    assert.deepEqual(out.scene.files.spare, was.files.spare);
    assert.equal(out.scene.files.f1.dataURL, PNG);
    assert.equal(out.scene.appState.viewBackgroundColor, '#fafafa');
    assert.deepEqual(out.skipped, []);
  }
});
await test('a moved drawing changes places only; a scaled one changes sizes too, and nothing else', async () => {
  for (const turn of [0, 90]) {
    const was = scene(everything().elements.filter(e => !e.locked && e.id !== 'ghost' && e.id !== 'future')), p = page(turn), { annots } = await m.toNative(p, was), ids = annots.map(a => a.id);
    const moved = m.moveObjects(annots, ids, 15, 30).map(e => e.after), out = await m.toScene(p, moved), first = out.scene.elements[0], dx = first.x - was.elements[0].x, dy = first.y - was.elements[0].y;
    assert.ok(Math.hypot(dx, dy) > 20);
    out.scene.elements.forEach((e, i) => {
      near([e.x, e.y], [was.elements[i].x + dx, was.elements[i].y + dy], 0.1);
      const { x, y, version, versionNonce, updated, ...rest } = e, { x: _x, y: _y, version: _v, versionNonce: _n, updated: _u, ...old } = was.elements[i];
      assert.deepEqual(rest, old);
    });
    const b = m.boundsOf(annots), big = m.scaleObjects(annots, ids, b, [b[0], b[1], b[0] + (b[2] - b[0]) / 2, b[1] + (b[3] - b[1]) / 2]).map(e => e.after), half = await m.toScene(p, big);
    for (const id of ['box', 'choice', 'oval', 'curve', 'solid', 'pen', 'pic']) near([from(half, id).width, from(half, id).height], [was.elements.find(e => e.id === id).width / 2, was.elements.find(e => e.id === id).height / 2], 0.6);
    near([from(half, 'last').fontSize, from(half, 'oval').angle], [10, 0.5], 0.1);
  }
});
await test('changes made on the page reach the element: colour, line, words, corners, heads, lock and shape', async () => {
  const { annots } = await m.toNative(page(), everything()), change = { box: { color: '#ff0000', width: 6, round: undefined }, boxText: { text: 'Bye now' }, choice: { fill: '#00ff00' }, link: { tips: { end: 'diamond' } }, oval: { dash: undefined, opacity: 1 }, framed: { locked: undefined }, curve: { pts: [...of(annots, 'curve').pts.slice(0, 4), 200, 200] } };
  const out = await m.toScene(page(), annots.map(a => ({ ...a, ...(change[a.excalidraw.el?.id] ?? {}) })));
  assert.deepEqual([from(out, 'box').strokeColor, from(out, 'box').roundness], ['#ff0000', null]);
  assert.ok(from(out, 'box').strokeWidth > 2);
  assert.deepEqual([from(out, 'boxText').text, from(out, 'boxText').originalText], ['Bye now', 'Bye now']);
  assert.deepEqual([from(out, 'choice').backgroundColor, from(out, 'choice').fillStyle], ['#00ff00', 'solid']);
  assert.deepEqual([from(out, 'link').endArrowhead, from(out, 'oval').strokeStyle, from(out, 'oval').opacity, from(out, 'framed').locked, from(out, 'curve').points.length], ['diamond', 'solid', 100, false, 3]);
  assert.deepEqual(from(out, 'many').startArrowhead, 'crowfoot_one_or_many');
  assert.ok(from(out, 'box').version === 4 && from(out, 'pen').version === 3);
});
await test('names, hidden shapes and animation travel with the drawing and come back', async () => {
  const { annots } = await m.toNative(page(), everything()), anim = { step: 2, effect: 'draw', ms: 500, start: 'click' };
  const out = await m.toScene(page(), annots.map(a => (a.excalidraw.el?.id === 'oval' ? { ...a, name: 'Cell', hidden: true, anim } : a)));
  assert.equal(from(out, 'oval').opacity, 0);
  const back = (await m.toNative(page(), m.readScene(JSON.stringify(m.sceneFile(out.scene))))).annots, oval = of(back, 'oval');
  assert.deepEqual([oval.name, oval.hidden, oval.opacity, oval.anim], ['Cell', true, 0.5, anim]);
  assert.deepEqual(from(await m.toScene(page(), back), 'oval'), from(out, 'oval'));
});
await test('objects drawn here become whole elements, with their arrows joined, and the rest is listed', async () => {
  const base = { opacity: 1, width: 1.5, color: '#1f3fa8' };
  const mine = [
    { ...base, id: 'a', kind: 'rect', rect: [100, 600, 200, 660], round: 9, groups: ['g'] }, { ...base, id: 'b', kind: 'diamond', rect: [300, 600, 380, 680], angle: 30, fill: '#ffffff', groups: ['g'] },
    { ...base, id: 'c', kind: 'arrow', rect: [203, 630, 297, 640], pts: [203, 630, 297, 640], bend: [250, 670], binds: { start: { id: 'a', at: [1, 0.5], gap: 3 }, end: { id: 'b', at: [0, 0.5], gap: 3 } } },
    { ...base, id: 'd', kind: 'ink', rect: [0, 0, 10, 10], paths: [[0, 0, 10, 10], [5, 5, 9, 1]] }, { ...base, id: 'e', kind: 'text', rect: [50, 50, 150, 80], text: 'Hi', fontSize: 12 }, { ...base, id: 'f', kind: 'math', rect: [50, 90, 150, 120], latex: 'x^2' }, { ...base, id: 'note', kind: 'note', rect: [0, 0, 20, 20] },
  ];
  const out = await m.toScene(page(), mine), types = out.scene.elements.map(e => e.type);
  assert.deepEqual(types, ['rectangle', 'diamond', 'arrow', 'freedraw', 'freedraw', 'text', 'text']);
  const [a, b, c] = out.scene.elements;
  assert.deepEqual([a.groupIds, b.groupIds, c.groupIds, c.startBinding.elementId, c.endBinding.elementId, c.points.length], [['g'], ['g'], [], a.id, b.id, 3]);
  near(c.startBinding.fixedPoint, [1, 0.5], 0.01);
  assert.deepEqual(a.boundElements, [{ id: c.id, type: 'arrow' }]);
  assert.deepEqual(out.skipped, [{ id: 'note', kind: 'note' }]);
  assert.match(out.notes[0].note, /LaTeX/);
  assert.equal(out.scene.elements[3].groupIds[0], out.scene.elements[4].groupIds[0]);
  const back = await m.toNative(page(), m.readScene(m.sceneFile(out.scene)), { m: out.m });
  near(of(back.annots, a.id).rect, mine[0].rect); near(of(back.annots, b.id).rect, mine[1].rect); near([of(back.annots, b.id).angle], [30]);
});
await test('a copy of a drawing gets ids and groups of its own', async () => {
  const { annots } = await m.toNative(page(), everything()), copy = m.cloneAnnots(annots, 'objects'), { scene: out } = await m.toScene(page(), [...annots, ...copy]);
  const ids = out.elements.map(e => e.id);
  assert.equal(new Set(ids).size, ids.length);
  const arrows = out.elements.filter(e => e.type === 'arrow' && e.points.length === 2), labels = out.elements.filter(e => e.containerId);
  assert.deepEqual([arrows.length, labels.length], [2, 2]);
  assert.notEqual(arrows[0].startBinding.elementId, arrows[1].startBinding.elementId);
  assert.notEqual(labels[0].containerId, labels[1].containerId);
  const groupsOf = i => new Set(out.elements.slice(i * (out.elements.length / 2 | 0)).slice(0, 3).flatMap(e => e.groupIds));
  assert.ok(![...groupsOf(0)].some(g => out.elements.find(e => e.id === labels[1].id).groupIds.includes(g)));
});

console.log('Writing and editing by hand');
const flow = () => m.completeElements([
  { type: 'rectangle', id: 'a', x: 0, y: 0, width: 120, height: 60, label: 'Start' }, { type: 'diamond', id: 'b', x: 260, y: -20, width: 140, height: 100, label: { text: 'Is it a long question?', fontSize: 16 } },
  { type: 'arrow', id: 'go', start: 'a', end: { id: 'b' }, label: 'next' }, { type: 'text', id: 't', x: 0, y: 150, text: 'Free' },
]);
await test('short elements become whole ones: labels centred, arrows run from edge to edge', async () => {
  const list = flow(), get = id => list.find(e => e.id === id), label = id => list.find(e => e.containerId === id);
  assert.equal(list.length, 7);
  near([label('a').x + label('a').width / 2, label('a').y + label('a').height / 2], [60, 30], 0.1);
  assert.ok(label('b').text.includes('\n') && label('b').originalText === 'Is it a long question?');
  // The words made the diamond taller, so its middle is a little lower and the arrow slopes.
  near([get('go').x, get('go').y, get('go').x + get('go').width], [124, 33, 259], 4);
  assert.ok(get('b').height > 100);
  assert.deepEqual(get('a').boundElements.map(b => b.type).sort(), ['arrow', 'text']);
  const { annots } = await m.toNative(page(), m.readScene(list));
  assert.ok(of(annots, 'go').binds.start && of(annots, 'go').binds.end);
  assert.ok(annots.find(a => a.text === 'next').fill, 'a label on an arrow covers the line');
});
await test('bad input is refused with the element that is wrong', () => {
  const bad = (list, why) => assert.throws(() => m.completeElements(list), why);
  bad([], /1 to/); bad('x', /1 to/); bad([{ x: 0 }], /Element 1.*type/); bad([{ type: 'rectangle' }], /x and y/); bad([{ type: 'rectangle', x: 0, y: NaN }], /y must be a number/);
  bad([{ type: 'text', x: 0, y: 0, text: '' }], /text/); bad([{ type: 'arrow', start: 'nope' }], /No element/); bad([{ type: 'line', x: 0, y: 0, points: [[0, 'a']] }], /points/);
  bad([{ type: 'rectangle', x: 0, y: 0, strokeColor: 'url(x)' }], /strokeColor/); bad([{ type: 'ellipse', id: 'a', x: 0, y: 0 }, { type: 'ellipse', id: 'a', x: 0, y: 0 }], /used twice/);
  for (const junk of ['{', '5', '{}', '{"elements":1}']) assert.throws(() => m.readScene(junk), /not an Excalidraw/);
  assert.throws(() => m.readScene({ library: [[]] }), /library/);
});
await test('edits change only what they name; labels and arrows follow, and unchanged objects are the same ones', async () => {
  const { annots } = await m.toNative(page(), m.readScene(flow()), { author: 'Agent: Test' });
  const { after } = await m.editNative(page(), annots, [{ op: 'update', id: 'a', set: { y: 100, backgroundColor: '#a5d8ff', label: 'Begin' } }, { op: 'add', element: { type: 'ellipse', id: 'new', x: 0, y: 300 } }]);
  const was = id => of(annots, id), now = id => of(after, id);
  assert.equal(now('t'), was('t'));
  assert.equal(now('b'), was('b'));
  assert.deepEqual([now('a').id, now('a').fill, now('a').groups, now('a').author], [was('a').id, '#a5d8ff', was('a').groups, 'Agent: Test']);
  assert.ok(after.some(a => a.text === 'Begin') && !after.some(a => a.text === 'Start'));
  assert.ok(now('go').pts[1] < was('go').pts[1] - 20, 'the arrow follows');
  assert.equal(now('go').binds.start.id, was('a').id);
  assert.equal(now('new').groups.at(-1), was('a').groups.at(-1));
  assert.equal(after.length, annots.length + 1);
  const gone = (await m.editNative(page(), after, [{ op: 'delete', id: 'b' }])).after;
  assert.ok(!of(gone, 'b') && !gone.some(a => a.text?.includes('long')) && !of(gone, 'go').binds.end && of(gone, 'go').binds.start);
  await assert.rejects(m.editNative(page(), annots, [{ op: 'update', id: 'zz', set: {} }]), /no element/);
  await assert.rejects(m.editNative(page(), annots, [{ op: 'paint', id: 'a' }]), /op must be/);
});
await test('a drawing of several strokes stays one object unless one of its strokes is edited', async () => {
  const ink = { id: 'i', kind: 'ink', rect: [0, 0, 60, 60], paths: [[0, 0, 60, 60], [5, 50, 50, 5]], opacity: 1, width: 2, color: '#000000' }, oval = { id: 'o', kind: 'ellipse', rect: [100, 100, 200, 200], opacity: 1, width: 2, color: '#000000' };
  const out = await m.toScene(page(), [ink, oval]);
  const { after } = await m.editNative(page(), [ink, oval], [{ op: 'add', element: { type: 'rectangle', x: 0, y: 0 } }]);
  assert.deepEqual(after.map(a => a.kind), ['ink', 'ellipse', 'rect']);
  assert.equal(after[0], ink);
  assert.equal(out.more.get('i').length, 1);
});

console.log('Libraries');
await test('library files of both versions are read, and one written here reads back', () => {
  const shape = el('ellipse'), items = m.libraryItems(JSON.parse(JSON.stringify(m.libraryFile([{ name: 'Cell', elements: [shape] }, { name: '', elements: [text('t', 'My words')] }]))));
  assert.deepEqual(items.map(m.figureName), ['Cell', 'My words']);
  assert.deepEqual(items[0].elements, [shape]);
  assert.deepEqual(m.libraryItems({ library: [[shape]] })[0].elements, [shape]);
  assert.equal(m.readExcalidraw({ library: [[shape]] }).kind, 'library');
  assert.throws(() => m.libraryItems({ library: 'x' }), /damaged/);
});
await test('the public list keeps only plain places inside its own folder', () => {
  const good = { name: 'Shapes', description: 'Basic', authors: [{ name: 'Ann' }], source: 'ann/my shapes.excalidrawlib', preview: 'ann/shapes.png' };
  const list = m.readOnlineList([good, { ...good, source: '../x.excalidrawlib' }, { ...good, source: 'https://evil.test/x.excalidrawlib' }, { ...good, source: 'ann/x.js' }, { ...good, source: '//evil.test/x.excalidrawlib' }, null, 5]);
  assert.deepEqual(list, [{ source: good.source, title: 'Shapes', about: 'Basic', author: 'Ann', preview: 'https://libraries.excalidraw.com/libraries/ann/shapes.png' }]);
  assert.equal(m.searchOnline(list, 'ANN basic').length, 1);
  assert.equal(m.searchOnline(list, 'circuit').length, 0);
  assert.ok(m.alreadyHere([{ id: 'ann-my-shapes' }], list[0]) && !m.alreadyHere([{ id: 'other' }], list[0]));
  assert.throws(() => m.readOnlineList({}), /could not be read/);
});

const dir = process.env.MELETIQ_FIGURES ?? 'dist/figures', packed = (await readdir(dir).catch(() => [])).filter(f => f.endsWith('.bin'));
if (!packed.length) console.log(`  --    the installed libraries were not tried: none in ${dir}`);
else await test(`every figure in the ${packed.length} installed libraries becomes objects and comes back the same`, async () => {
  // Older files leave these out or keep them in an older form. They are brought up to date, as Excalidraw does.
  const plain = ({ boundElements, groupIds, ...e }) => ({ ...e, groupIds: groupIds ?? [] }), wrong = [], started = Date.now();
  let figures = 0, empty = 0, elements = 0, joined = 0, loose = 0, most = 0;
  for (const file of packed) for (const [i, item] of m.libraryItems(JSON.parse(gunzipSync(await readFile(`${dir}/${file}`)))).entries()) {
    const was = m.readScene(item.elements), label = `${file} ${i + 1}`;
    let native;
    try { native = await m.toNative(page(), was); } catch (err) { if (/nothing/.test(err.message)) { empty++; continue; } wrong.push(`${label}: ${err.message}`); continue; }
    figures++; elements += was.elements.length; most = Math.max(most, native.annots.length);
    for (const a of native.annots) {
      if (![...a.rect, ...(a.pts ?? []), a.width, a.opacity].every(Number.isFinite)) wrong.push(`${label}: a ${a.kind} has no place`);
      joined += +!!a.binds?.start + +!!a.binds?.end; loose += a.excalidraw.loose?.length ?? 0;
    }
    const unique = new Set(was.elements.map(e => e.id)).size === was.elements.length;
    const back = (await m.toScene(page(), native.annots)).scene.elements;
    if (back.length !== was.elements.length) wrong.push(`${label}: ${was.elements.length} elements became ${back.length}`);
    else if (unique) back.forEach((e, k) => { try { assert.deepEqual(plain(e), plain(was.elements[k])); } catch (err) { wrong.push(`${label}: ${e.type} ${err.message.split('\n').filter(l => /^[+-] /.test(l)).slice(0, 4).join(' ')}`); } });
  }
  console.log(`        ${figures} figures, ${elements} elements, ${empty} empty, ${joined} arrow ends joined, ${loose} not, at most ${most} objects, ${Date.now() - started} ms`);
  assert.equal(wrong.length, 0, `${wrong.length} went wrong, such as:\n${wrong.slice(0, 12).join('\n')}`);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
