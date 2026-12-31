// CLI tests for presenting: which objects each click shows, how much of one shows part-way, and moving through
// a real document with the keys and the connector. No browser: the presentation runs on a small stand-in for the
// page, and pictures of pages are left out.
import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { document, finish, press, test, tick, until } from './fixtures/page.mjs';

const none = {
  // Notes what the PDF engine would leave out at the moment it draws a page.
  engine: `export const openPdf = null, drawn = [];
    export const renderToCanvas = (sheet, page) => { drawn.push({ page: page.id, without: [...(sheet?.storage ?? [])].filter(([, v]) => v.noView).map(([id]) => id) }); return { promise: Promise.resolve() }; };`,
  overlay: `import { segsToSvg, shapeOf } from './src/core/geometry.ts';
    import { s } from './src/ui/dom.ts';
    export const annotNode = a => { const { fill, stroke } = shapeOf(a), g = s('g', { 'data-id': a.id });
      if (fill.length) g.append(s('path', { d: segsToSvg(fill), fill: a.color }));
      if (stroke.length) g.append(s('path', { d: segsToSvg(stroke), fill: 'none' }));
      return g; };`,
  widgets: 'export const loadGhosts = async (s, page) => { page.ghostsLoaded = true; }, pendingLooks = new Set();',
  looks: 'export const lacksLook = a => !a.drawn, readLooks = async (s, page, annots) => { for (const a of annots) a.drawn = { blob: null, rect: a.rect }; };',
};
const made = await build({
  stdin: {
    resolveDir: process.cwd(), loader: 'ts', contents: `
      export * from './src/core/steps.ts';
      export { present, presentControl, presenting } from './src/ui/present.ts';
      export { readLesson } from './src/core/lesson.ts';
      export { lessonFile, mediaAnnot } from './src/features/media.ts';
      export { shapeOf } from './src/core/geometry.ts';
      export { Session } from './src/core/session.ts';
      export { drawn } from './src/core/engine';`,
  },
  bundle: true, write: false, format: 'esm', platform: 'node', logLevel: 'error',
  plugins: [{ name: 'left-out', setup(b) {
    b.onResolve({ filter: /\/(engine|overlay|widgets|looks)$/ }, ({ path }) => ({ path: path.split('/').at(-1), namespace: 'none' }));
    b.onLoad({ filter: /.*/, namespace: 'none' }, ({ path }) => ({ contents: none[path], resolveDir: process.cwd() }));
  } }],
});
const m = await import('data:text/javascript;base64,' + Buffer.from(made.outputFiles[0].contents).toString('base64'));

const box = (id, more = {}) => ({ id, kind: 'rect', rect: [0, 0, 100, 100], color: '#ff0000', opacity: 1, width: 1, ...more });
const anim = (step, more = {}) => ({ step, effect: 'fade', ms: 100, start: 'click', ...more });
const step = (id, ...a) => box(id, { anim: anim(...a) });
const near = (a, b, why) => assert.ok(Math.abs(a - b) < 0.01, `${why ?? ''} ${a} is not ${b}`);
const nearAll = (a, b, why) => { assert.equal(a.length, b.length, why); a.forEach((v, i) => near(v, b[i], why)); };
const UPRIGHT = [1, 0, 0, -1, 0, 0], TURNED = [0, 1, 1, 0, 0, 0];

console.log('Steps');
await test('each step is a click, and objects with the same step come together', () => {
  const builds = m.buildsOf([step('b', 2), step('a', 1), step('c', 2), box('still'), step('gone', 1, {}), { ...step('hid', 1), hidden: true }, { ...step('flat', 1), flat: true }, { ...step('note', 1), kind: 'note' }]);
  assert.deepEqual(builds.map(b => b.cues.map(c => c.annot.id)), [['a', 'gone'], ['b', 'c']]);
  assert.deepEqual(m.buildsOf([]), []);
});
await test('“with” joins the one before it, “after” waits for everything before it, and neither needs a click', () => {
  const [one, two] = m.buildsOf([step('a', 1, { ms: 300 }), step('b', 2, { start: 'with', ms: 500 }), step('c', 3, { start: 'after' }), step('d', 3, { start: 'with' }), step('e', 4)]);
  assert.deepEqual(one.cues.map(c => [c.annot.id, c.at]), [['a', 0], ['b', 0], ['d', 0], ['c', 500]]);
  assert.deepEqual([one.ms, one.auto, two.cues.length, two.auto], [600, false, 1, false]);
  assert.equal(m.buildsOf([step('a', 1, { start: 'after' })])[0].auto, true, 'the first one plays when the page opens');
});
await test('damaged animations are ignored, and missing times are filled in', () => {
  for (const bad of [null, 'fade', {}, anim(0), anim(1.5), anim(1000), anim(1, { effect: 'toString' }), anim(1, { ms: -1 }), anim(1, { ms: NaN }), anim(1, { start: 'later' })]) assert.equal(m.cleanAnim(bad), null, JSON.stringify(bad));
  assert.deepEqual(m.cleanAnim({ step: 1, effect: 'draw' }), { step: 1, effect: 'draw', ms: 900, start: 'click' });
});
await test('going forward and back keeps count across pages', () => {
  const two = m.buildsOf([step('a', 1), step('b', 2)]), auto = m.buildsOf([step('a', 1, { start: 'with' }), step('b', 2)]);
  assert.deepEqual([m.stepForward({ page: 0, shown: 1 }, two, 2), m.stepForward({ page: 0, shown: 2 }, two, 2), m.stepForward({ page: 1, shown: 2 }, two, 2)], [{ page: 0, shown: 2 }, { page: 1, shown: 0 }, null]);
  assert.deepEqual([m.stepBack({ page: 1, shown: 1 }, two), m.stepBack({ page: 1, shown: 0 }, two), m.stepBack({ page: 0, shown: 0 }, two)], [{ page: 1, shown: 0 }, { page: 0, shown: Infinity }, { page: 0, shown: 0 }]);
  assert.deepEqual(m.stepBack({ page: 0, shown: 1 }, auto), { page: 0, shown: 1 }, 'what plays by itself is not taken away');
});
await test('new steps go after the rest, together or one by one, and a wrong value is refused', () => {
  const list = [step('a', 3), box('b'), box('c')], set = (...args) => m.animate(list, ...args).map(e => [e.after.id, e.after.anim?.step, e.after.anim?.effect, e.after.anim?.ms]);
  assert.deepEqual(set(['b', 'c'], { effect: 'draw' }), [['b', 4, 'draw', 900], ['c', 4, 'draw', 900]]);
  assert.deepEqual(set(['c', 'b'], { effect: 'grow' }, 'one_by_one'), [['c', 4, 'grow', 600], ['b', 5, 'grow', 600]]);
  assert.deepEqual(set(['a'], { effect: 'fade' }), [], 'nothing to change');
  assert.deepEqual(set(['a'], { effect: 'draw' }), [['a', 3, 'draw', 900]], 'another effect has its own usual time');
  assert.deepEqual(set(['a', 'b', 'x'], null), [['a', undefined, undefined, undefined]]);
  assert.throws(() => set(['b'], { ms: 99_999 }), /up to 20000 ms/);
});

console.log('Part-way through an effect');
await test('an effect starts at nothing, ends whole, and never goes back', () => {
  for (const effect of ['fade', 'draw', 'grow']) {
    const cue = { annot: box('a'), anim: anim(1, { effect }), at: 50 }, parts = Array.from({ length: 22 }, (_, i) => m.shownPart(cue, i * 10));
    assert.deepEqual([parts[0], parts[4], parts[15], parts.at(-1)], [0, 0, 1, 1], effect);
    assert.ok(parts.every((p, i) => !i || p >= parts[i - 1]), effect);
  }
  assert.deepEqual([49, 50].map(t => m.shownPart({ anim: anim(1, { effect: 'appear', ms: 900 }), at: 50 }, t)), [0, 1]);
});
await test('an outline is drawn by its length, over straight and curved parts alike', () => {
  const half = m.tracePath(m.shapeOf(box('a')).stroke)(0.375);
  assert.deepEqual(half, [['M', 0, 0], ['L', 100, 0], ['L', 100, 50]]);
  assert.deepEqual(m.tracePath(m.shapeOf(box('a')).stroke)(0), []);
  const circle = m.shapeOf(box('a', { kind: 'ellipse' })).stroke, end = m.tipOf(m.tracePath(circle)(0.5));
  near(end.x, 100, 'half of a circle'); near(end.y, 50, 'half of a circle');
  assert.equal(m.tracePath(circle)(1), circle);
});
await test('the head of an arrow rides on the tip, and ends exactly where the finished arrow has it', () => {
  const tips = ['triangle', 'triangle-outline', 'arrow', 'bar', 'dot', 'dot-outline', 'diamond', 'diamond-outline', 'crow'];
  for (const tip of tips) for (const heads of ['start', 'end', 'both']) for (const more of [{}, { bend: [100, 90] }]) {
    const a = box('a', { kind: 'arrow', pts: [0, 0, 200, 0], width: 2, heads, tips: { start: tip, end: tip }, ...more }), { fill, stroke } = m.shapeOf(a), at = m.headsAt(a);
    const flat = segs => segs.map(s => s.slice(1)).sort((p, q) => p.length - q.length || p[0] - q[0] || p[1] - q[1]).flat();
    nearAll(flat(at(stroke)), flat(fill), `${tip} ${heads}`);
    const part = m.tracePath(stroke)(0.4), tipX = m.tipOf(part).x, xs = at(part).flatMap(s => s.slice(1).filter((_, i) => i % 2 === 0));
    assert.ok(xs.every(x => (heads !== 'end' && x < 30) || (heads !== 'start' && Math.abs(x - tipX) < 30)), `${tip} ${heads} is away from the line`);
  }
  assert.deepEqual(m.headsAt(box('l', { kind: 'line', pts: [0, 0, 9, 9] }))([['M', 0, 0], ['L', 9, 9]]), []);
});
await test('text is uncovered the way it is read, also on a turned page, and highlights go line by line', () => {
  const text = more => box('t', { kind: 'text', width: 0, text: 'Hello', rect: [0, 0, 100, 20], ...more });
  assert.deepEqual(m.uncovered(text(), 0.25, UPRIGHT), [[0, 0, 25, 20]]);
  assert.deepEqual(m.uncovered(text({ text: 'مرحبا' }), 0.25, UPRIGHT), [[75, 0, 100, 20]]);
  assert.deepEqual(m.uncovered(text({ rect: [0, 0, 20, 100] }), 0.25, TURNED), [[0, 0, 20, 25]]);
  const line = y => [0, y + 10, 100, y + 10, 0, y, 100, y];
  assert.deepEqual(m.uncovered(box('h', { kind: 'highlight', quads: [line(20), line(0)] }), 0.75, UPRIGHT), [[0, 20, 100, 30], [0, 0, 50, 10]]);
});
await test('bars grow from their foot, wide ones from the left, lines from their start', () => {
  const place = ([a, , , d, e, f], x, y) => [a * x + e, d * y + f];
  const bar = box('b', { rect: [10, 20, 30, 120] }), grow = m.grown(bar, 0.5, UPRIGHT);
  assert.deepEqual([place(grow, 10, 20), place(grow, 30, 120)], [[10, 20], [30, 70]]);
  const wide = m.grown(box('w', { rect: [10, 20, 210, 40] }), 0.5, UPRIGHT);
  assert.deepEqual([place(wide, 10, 20), place(wide, 210, 40)], [[10, 20], [110, 40]]);
  assert.deepEqual(place(m.grown(box('l', { kind: 'line', pts: [5, 6, 50, 60] }), 0.5, UPRIGHT), 5, 6), [5, 6]);
});

console.log('A presentation');
const show = (...pages) => {
  const session = new m.Session('Talk.pdf');
  session.pages = pages.map(annots => ({ ...session.blankPage(400, 300), annots }));
  const app = { session, sessions: [session], tools: { async settle() {} }, stopReading() {}, covered: [], syncReading() { this.covered.push(m.presenting()); }, viewer: { current: 0, goTo(i) { this.current = i; } } };
  const el = () => document.body.querySelector('.present');
  /** The objects that can be seen now. */
  const seen = () => el().querySelectorAll('g').filter(g => { for (let e = g; e; e = e.parent) if (e.style.display === 'none') return false; return g.dataset.id; }).map(g => g.dataset.id).join('');
  return { session, app, control: m.presentControl(app), el, seen };
};
const where = s => [s.page, s.step, s.steps];
await test('clicks show the steps, then the next page, then the end, then the document again', async () => {
  const p = show([box('a'), step('b', 1), { ...box('x'), hidden: true }], [step('c', 1)]), { control } = p;
  assert.deepEqual(await control.status(), { presenting: false });
  assert.deepEqual([where(await control.start()), p.seen()], [[1, 0, 1], 'a']);
  assert.deepEqual(where(await control.next()), [1, 1, 1]);
  await until(() => p.el().querySelectorAll('g').every(g => !g.attrs.opacity));
  assert.equal(p.seen(), 'ab');
  assert.deepEqual([where(await control.next()), p.seen()], [[2, 0, 1], '']);
  assert.deepEqual([where(await control.previous()), p.seen()], [[1, 1, 1], 'ab'], 'back shows the page as it was left');
  await control.next(); await control.next();
  assert.equal((await control.next()).ended, true);
  assert.equal((await control.previous()).ended, false);
  await control.next(); await control.next();
  assert.deepEqual([p.el(), p.app.viewer.current], [null, 1]);
  assert.deepEqual(p.app.covered, [true, false], 'the page behind counts as read only outside the presentation');
  await assert.rejects(control.next(), /Nothing is being presented/);
});
await test('a lesson on the page is gone through before the page is left, and back again the other way', async () => {
  const lesson = m.mediaAnnot([0, 0, 200, 100], { kind: 'lesson' }, m.lessonFile(m.readLesson({ ms: 0, steps: [{ caption: 'one' }, { caption: 'two' }] })), 'Me'), p = show([step('a', 1), lesson], []), { control } = p;
  await control.start();
  const at = () => p.el().querySelector('.media-lesson')?.dataset.step;
  await until(at);
  assert.deepEqual([where(await control.next()), at()], [[1, 1, 1], '1'], 'first the animations of the page');
  assert.deepEqual([where(await control.next()), at()], [[1, 1, 1], '2']);
  assert.deepEqual(where(await control.next()), [2, 0, 0]);
  assert.deepEqual([where(await control.previous()), at()], [[1, 1, 1], '2']);
  assert.deepEqual([where(await control.previous()), at()], [[1, 1, 1], '1']);
  p.el().querySelector('.media-lesson').fire('click');
  assert.deepEqual([where(await control.status()), at()], [[1, 1, 1], '2'], 'a click on it is a step too');
  await control.stop();
});
await test('any page and step can be opened, and one that is not there is refused', async () => {
  const p = show([], [step('a', 1), step('b', 2), step('c', 3)]), { control } = p;
  assert.deepEqual([where(await control.start(2)), p.seen()], [[2, 0, 3], '']);
  assert.deepEqual([where(await control.go(2, 2)), p.seen()], [[2, 2, 3], 'ab']);
  assert.deepEqual([where(await control.go(2, 99)), p.seen()], [[2, 3, 3], 'abc']);
  for (const [page, at, message] of [[3, 0, /from 1 to 2/], [0, 0, /from 1 to 2/], [1.5, 0, /from 1 to 2/], [1, -1, /0 or more/]]) await assert.rejects(control.go(page, at), message);
  await control.stop();
  await assert.rejects(control.start(9), /from 1 to 2/);
  assert.equal(p.el(), null);
});
await test('an edit made meanwhile shows at once, and undo and a deleted page do not break it', async () => {
  const p = show([box('a')], [box('z')]), [page] = p.session.pages;
  await p.control.start();
  p.session.addAnnots(page, [step('b', 1)]);
  await until(() => p.control && p.el().querySelector('.present-count').textContent.includes('of 1'));
  assert.deepEqual([where(await p.control.status()), p.seen()], [[1, 0, 1], 'a']);
  p.session.undo();
  await until(() => !p.el().querySelector('.present-count').textContent.includes('of'));
  p.session.setPages([p.session.pages[1]], 'Delete page');
  await until(() => p.seen() === 'z');
  assert.equal(p.seen(), 'z');
  await p.control.stop();
});
await test('the keys do what people expect, and none reach the window behind', async () => {
  const p = show([step('a', 1)], [box('b')], [box('c')]);
  await p.control.start();
  const at = async (key, more) => { const e = press(key, more); await p.control.status(); await tick(5); await p.control.status(); return e; };
  let behind = 0;
  document.body.addEventListener('keydown', () => behind++);
  await at('ArrowRight'); assert.equal(p.seen(), 'a');
  await at(' ', { code: 'Space' }); assert.equal(p.seen(), 'b');
  await at('PageUp'); assert.equal(p.seen(), 'a');
  await at('b', { code: 'KeyB' });
  assert.ok(p.el().classList.contains('dark'));
  await at('ArrowRight');
  assert.deepEqual([p.el().classList.contains('dark'), p.seen()], [false, 'a'], 'the first press only brings the page back');
  await at('3', { code: 'Digit3' }); await at('Enter'); assert.equal(p.seen(), 'c');
  await at('Home'); assert.equal(p.seen(), '');
  assert.ok(!(await at('s', { code: 'KeyS', ctrlKey: true })).prevented);
  await at('Escape');
  assert.deepEqual([p.el(), behind], [null, 0]);
  document.body.on.keydown = [];
});
await test('objects already in the PDF come in on their own, and the window behind is left as it was', async () => {
  const old = (id, from, more) => box(id, { ghost: true, importedFrom: from, ...more });
  const p = show([]), storage = new Map([['9R', { noView: true }]]), [page] = p.session.pages;
  const pdf = { annotationStorage: { getRawValue: id => storage.get(id), setValue: (id, v) => storage.set(id, { ...storage.get(id), ...v }), remove: id => storage.delete(id) }, getPage: async () => ({ storage }) };
  p.session.sources.set('src', { id: 'src', pdf });
  Object.assign(page, { source: 'src', index: 0, ghostsLoaded: true, annots: [old('a', '1R', { anim: anim(1) }), old('b', '2R'), old('c', '3R', { hidden: true }), old('n', '4R', { kind: 'note' })] });
  const before = page.annots.map(a => ({ ...a }));
  m.drawn.length = 0;
  await p.control.start();
  assert.deepEqual(m.drawn[0].without.sort(), ['1R', '3R', '4R', '9R']);
  assert.deepEqual([...storage], [['9R', { noView: true }]]);
  assert.equal(p.seen(), '');
  await p.control.next();
  assert.equal(p.seen(), 'a');
  assert.deepEqual(page.annots.map(({ drawn: _d, ...a }) => a), before);
  await p.control.stop();
});

finish();
