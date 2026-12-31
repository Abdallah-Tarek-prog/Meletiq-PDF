// CLI tests for the Objects list in the Layers panel: what it lists, and what hiding, locking, renaming and
// dragging do to a real document. No browser: the real panel runs on a small stand-in for the page.
import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { document, finish, press, test, tick } from './fixtures/page.mjs';

/** Parts that read or draw PDF files, or belong to other panels, are left out. */
const none = {
  engine: 'export const openPdf = null, renderToCanvas = null, isCancelled = () => false;',
  widgets: 'export const followDest = null, loadGhosts = null;',
  looks: 'export const looksToRead = () => [], readLooks = async () => {};',
  search: 'export const searchDocument = null;',
  present: 'export const present = null;',
};
const made = await build({
  stdin: {
    resolveDir: process.cwd(), loader: 'ts', contents: `
      export * from './src/ui/layerlist.ts';
      export { Panels } from './src/ui/panels.ts';
      export { onlyRestacked, paintOrder } from './src/core/stack.ts';
      export { Session } from './src/core/session.ts';`,
  },
  bundle: true, write: false, format: 'esm', platform: 'node', logLevel: 'error',
  plugins: [{ name: 'left-out', setup(b) {
    b.onResolve({ filter: /\/(engine|widgets|looks|search|present)$/ }, ({ path }) => ({ path: path.split('/').at(-1), namespace: 'none' }));
    b.onLoad({ filter: /.*/, namespace: 'none' }, ({ path }) => ({ contents: none[path] }));
  } }],
});
const m = await import('data:text/javascript;base64,' + Buffer.from(made.outputFiles[0].contents).toString('base64'));

const box = (id, more = {}) => ({ id, kind: 'rect', rect: [0, 0, 100, 100], color: '#ff0000', opacity: 1, width: 1, ...more });
const keys = rows => rows.map(r => `${'>'.repeat(r.depth)}${r.key}`).join(' ');
const open = annots => {
  const s = new m.Session('Layers.pdf'), page = s.blankPage(300, 300);
  s.pages = [page];
  s.addAnnots(page, annots);
  return { s, page };
};
/** Drags rows as the panel does, one restack for each move, and gives the order from back to front. */
const drag = (annots, ids, over) => {
  const { s, page } = open(annots), steps = m.movesTo(page.annots, ids, over);
  for (const { ids: move, move: how } of steps) s.restack(page, page.annots.filter(a => move.includes(a.id)), how, 'Reorder objects');
  return { order: m.paintOrder(page.annots).map(a => a.id).join(''), moves: steps.length, s, page };
};

console.log('The list');
await test('objects are listed from front to back, and flattened ones are left out', () => {
  assert.equal(keys(m.layerRows([box('a'), box('b'), box('gone', { flat: true }), box('c')])), 'c b a');
  assert.equal(keys(m.layerRows([box('mine'), box('file', { ghost: true })])), 'mine file', 'what is in the file is under what was added');
  assert.deepEqual(m.layerRows([]), []);
});
await test('groups are one row each, groups inside groups too, and they fold away', () => {
  const list = [box('a', { groups: ['in', 'out'] }), box('b', { groups: ['in', 'out'] }), box('c', { groups: ['out'] }), box('d'), box('e', { groups: ['alone'] })];
  const rows = m.layerRows(list);
  assert.equal(keys(rows), 'e d out >c >in >>b >>a');
  assert.deepEqual([rows[2].label, rows[2].ids, rows[0].group], ['Group of 3', ['c', 'b', 'a'], false]);
  assert.equal(keys(m.layerRows(list, new Set(['in']))), 'e d out >c >in');
  assert.equal(keys(m.layerRows(list, new Set(['out']))), 'e d out');
});
await test('a row is called by its name, or what it says, or what it is', () => {
  const name = more => m.layerRows([box('x', more)])[0].label;
  assert.equal(name({ name: 'Sun', contents: 'A note' }), 'Sun');
  assert.equal(name({ kind: 'text', text: '\n  Newton’s laws \nmore' }), 'Newton’s laws');
  assert.equal(name({ kind: 'math', latex: 'E=mc^2' }), 'E=mc^2');
  assert.equal(name({ kind: 'math' }), 'Equation');
  assert.equal(name({ kind: 'attachment', attachment: { name: 'talk.mp4' } }), 'talk.mp4');
  assert.equal(name({}), 'Rectangle');
  assert.equal(name({ kind: 'text', text: 'x'.repeat(200) }).length, 60);
});
await test('a group is hidden or locked only when all of it is, and shows the step it shares', () => {
  const anim = step => ({ step, effect: 'fade', ms: 100, start: 'click' });
  const head = (...parts) => m.layerRows(parts.map((p, i) => box(`g${i}`, { groups: ['g'], ...p })))[0];
  assert.deepEqual([head({ hidden: true }, {}).hidden, head({ hidden: true }, { hidden: true }).hidden, head({ locked: true }, { locked: true }).locked], [false, true, true]);
  assert.deepEqual([head({ anim: anim(2) }, { anim: anim(2) }).step, head({ anim: anim(2) }, { anim: anim(3) }).step, head({ anim: anim(2) }, {}).step], [2, null, null]);
});

console.log('Names, hiding and locking');
await test('each change is one undo step, and an unchanged object is not touched', () => {
  const { s, page } = open([box('a'), box('b', { hidden: true })]);
  const pairs = m.changeDetails(page.annots, ['a', 'b'], { hidden: true });
  assert.deepEqual(pairs.map(p => p.before.id), ['a']);
  s.replaceMany(page, pairs, 'Hide objects');
  assert.deepEqual([page.annots.map(a => !!a.hidden), s.undoLabel], [[true, true], 'Hide objects']);
  s.undo();
  assert.deepEqual(page.annots.map(a => !!a.hidden), [false, true]);
  assert.deepEqual(m.changeDetails(page.annots, ['a'], { hidden: false }), []);
  assert.equal(m.changeDetails(page.annots, ['b'], { hidden: false })[0].after.hidden, undefined, 'shown again is the same as never hidden');
});
await test('a name is trimmed and kept short, and an empty one brings back the usual name', () => {
  const rename = (a, name) => m.changeDetails([a], [a.id], { name })[0]?.after;
  assert.equal(rename(box('a'), '  Moon ').name, 'Moon');
  assert.equal(rename(box('a'), 'x'.repeat(500)).name.length, 120);
  assert.equal(m.objectLabel(rename(box('a', { name: 'Moon' }), ' ')), 'Rectangle');
  assert.equal(rename(box('a', { name: 'Moon' }), 'Moon'), undefined);
});
await test('an existing object stays the file’s own when it is only named, hidden or locked', () => {
  const file = box('f', { ghost: true, importedFrom: '7R', kind: 'text', text: 'Hi' });
  const [{ after }] = m.changeDetails([file], ['f'], { name: 'Title', hidden: true });
  assert.deepEqual(after, { ...file, name: 'Title', hidden: true });
});
await test('one that was only moved over another keeps its exact look, until it is really edited', () => {
  const { ghost: _g, ...own } = box('f', { ghost: true, importedFrom: '7R', kind: 'text', text: 'Hi', drawn: { blob: new Blob(['x']), rect: [0, 0, 100, 100] } });
  const [{ after }] = m.changeDetails([{ ...own, restacked: own }], ['f'], { name: 'Title', locked: true });
  assert.deepEqual([after.name, after.locked, m.onlyRestacked(after)], ['Title', true, true]);
  assert.ok(!m.onlyRestacked({ ...after, opacity: 0.5 }));
});

console.log('Dragging');
await test('one object goes to any place in a single undo step', () => {
  const list = ['a', 'b', 'c', 'd', 'e'].map(id => box(id));
  for (const [id, over, order] of [['a', 'c', 'bcade'], ['e', 'b', 'abecd'], ['d', null, 'dabce'], ['b', 'e', 'acdeb'], ['c', 'a', 'acbde']]) {
    const got = drag(list, [id], over && [over]);
    assert.deepEqual([got.order, got.moves], [order, 1], `${id} over ${over}`);
    got.s.undo();
    assert.equal(m.paintOrder(got.page.annots).map(a => a.id).join(''), 'abcde');
  }
});
await test('dropping something where it is changes nothing', () => {
  const list = ['a', 'b', 'c'].map(id => box(id));
  assert.deepEqual([m.movesTo(list, ['b'], ['a']), m.movesTo(list, ['a'], null), m.movesTo(list, ['gone'], ['a'])], [[], [], []]);
});
await test('several objects keep their own order, even when they were spread out', () => {
  const list = ['a', 'b', 'c', 'd', 'e'].map(id => box(id));
  assert.equal(drag(list, ['a', 'b'], ['d']).order, 'cdabe');
  assert.equal(drag(list, ['a', 'e'], ['c']).order, 'bcaed');
  assert.equal(drag(list, ['d', 'b'], null).order, 'bdace');
});
await test('over a form field means the front, and over white-out means just above it', () => {
  const list = [box('w', { kind: 'whiteout', burn: true }), box('a'), box('b'), box('f', { field: { type: 'text', name: 'x' } })];
  assert.equal(drag(list, ['a'], ['f']).order, 'wbaf');
  assert.equal(drag(list, ['b'], ['w']).order, 'wbaf');
  assert.deepEqual(m.layerRows(list).map(r => r.movable), [false, true, true, false]);
});

console.log('The panel');
/** The real panel on a document, with a viewer that only keeps what is chosen. */
const panelFor = async (...annots) => {
  const { s, page } = open(annots), told = [];
  const viewer = {
    current: 0, ids: [], relayout() {}, select() { this.ids = []; },
    choose(_, ids) { this.ids = [...new Set(ids)]; },
    selectedAnnots() { const list = page.annots.filter(a => this.ids.includes(a.id)); return list.length ? { page, annots: list } : null; },
  };
  const app = { session: s, sessions: [s], viewer, tools: { useReadingTool() {} }, syncRibbon() {}, onSelection: () => told.push([...viewer.ids]), redrawMatches() {} };
  const panels = new m.Panels(app);
  document.body.replaceChildren(panels.host);
  s.on(c => panels.change(c.kind));
  panels.show('layers');
  await tick();
  const rows = () => panels.host.querySelectorAll('.obj-row'), row = label => rows().find(r => r.querySelector('.obj-label')?.textContent === label);
  const part = (label, name) => row(label).querySelector(`[data-part="${name}"]`);
  return { s, page, viewer, panels, rows, row, part, told, at: id => page.annots.find(a => a.id === id), setting: name => panels.host.querySelector(`[data-anim="${name}"]`) };
};
const click = (el, more) => el.fire('click', { detail: 1, ...more });
await test('hiding, locking and renaming work from the list, and what is hidden is not left chosen', async () => {
  const p = await panelFor(box('a', { name: 'Sun' }), box('b', { name: 'Moon' }));
  assert.deepEqual(p.rows().map(r => r.querySelector('.obj-label').textContent), ['Moon', 'Sun']);
  click(p.part('Sun', 'name'));
  assert.deepEqual([p.viewer.ids, p.row('Sun').classList.contains('on')], [['a'], true]);
  click(p.part('Sun', 'hidden'));
  assert.deepEqual([p.at('a').hidden, p.viewer.ids, p.part('Sun', 'hidden').attrs['aria-pressed']], [true, [], 'true']);
  click(p.part('Moon', 'locked'));
  assert.equal(p.at('b').locked, true);
  p.part('Moon', 'name').focus();
  press('F2');
  const input = document.activeElement;
  assert.deepEqual([input.tagName, input.value], ['INPUT', 'Moon']);
  input.value = 'Earth';
  press('Enter');
  assert.deepEqual([p.at('b').name, document.activeElement === p.part('Earth', 'name')], ['Earth', true]);
  click(p.part('Earth', 'name'), { detail: 2 });
  document.activeElement.value = 'Mars';
  press('Escape');
  assert.equal(p.at('b').name, 'Earth', 'Escape leaves the name alone');
});
await test('a group is chosen, hidden and folded as one, and Ctrl+click adds to what is chosen', async () => {
  const p = await panelFor(box('a', { groups: ['g'] }), box('b', { groups: ['g'] }), box('c', { name: 'Sun' }));
  click(p.part('Group of 2', 'name'));
  assert.deepEqual(p.viewer.ids.sort(), ['a', 'b']);
  click(p.part('Sun', 'name'), { ctrlKey: true });
  assert.equal(p.viewer.ids.length, 3);
  click(p.part('Group of 2', 'name'), { ctrlKey: true });
  assert.deepEqual(p.viewer.ids, ['c'], 'and again takes it away');
  click(p.part('Group of 2', 'fold'));
  assert.equal(p.rows().length, 2);
  click(p.part('Group of 2', 'hidden'));
  assert.deepEqual([p.at('a').hidden, p.at('b').hidden, p.at('c').hidden, p.s.undoLabel], [true, true, undefined, 'Hide']);
});
await test('form fields and white-out are listed, but are part of the page: nothing to hide, lock, rename or animate', async () => {
  const p = await panelFor(box('w', { kind: 'whiteout', burn: true }), box('f', { field: { type: 'text', name: 'Age' } }));
  assert.deepEqual([p.part('Age', 'hidden'), p.part('White-out', 'locked')], [null, null]);
  click(p.part('Age', 'name'));
  assert.deepEqual([p.viewer.ids, p.setting('Effect')], [['f'], null]);
  p.part('Age', 'name').focus();
  press('F2');
  assert.equal(document.activeElement, p.part('Age', 'name'));
  assert.deepEqual(m.changeDetails(p.page.annots, ['w', 'f'], { hidden: true }), []);
});
await test('Alt with the arrows changes the order, and the keyboard stays on the object', async () => {
  const p = await panelFor(box('a', { name: 'A' }), box('b', { name: 'B' }), box('c', { name: 'C' })), order = () => m.paintOrder(p.page.annots).map(a => a.id).join('');
  p.part('A', 'name').focus();
  press('ArrowUp', { altKey: true });
  await tick();
  assert.deepEqual([order(), document.activeElement === p.part('A', 'name')], ['bac', true]);
  p.part('C', 'name').focus();
  press('ArrowDown', { altKey: true });
  await tick();
  assert.equal(order(), 'bca');
});
await test('a chosen object gets an effect, a click and a time, and gives them up again', async () => {
  const p = await panelFor(box('a', { name: 'A' }), box('b', { name: 'B', anim: { step: 2, effect: 'appear', ms: 0, start: 'click' } }));
  assert.equal(p.setting('Effect'), null);
  click(p.part('A', 'name'));
  const pick = (name, value) => { const el = p.setting(name); el.value = value; el.blur = () => {}; el.fire('change'); };
  pick('Effect', 'draw');
  assert.deepEqual(p.at('a').anim, { step: 3, effect: 'draw', ms: 900, start: 'click' });
  pick('Click', '2'); pick('Seconds', '1.5'); pick('Starts', 'after');
  assert.deepEqual(p.at('a').anim, { step: 2, effect: 'draw', ms: 1500, start: 'after' });
  pick('Seconds', '99');
  assert.equal(p.at('a').anim.ms, 1500, 'a time that is too long is not taken');
  assert.equal(p.row('A').querySelector('.obj-step').textContent, '2');
  pick('Effect', 'none');
  assert.equal(p.at('a').anim, undefined);
});

finish();
