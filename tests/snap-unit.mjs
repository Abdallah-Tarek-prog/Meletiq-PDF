// CLI tests for lining objects up, resizing them in line, and adding room at the edges of a page. Only the maths:
// no browser or window.
import { build } from 'esbuild';
import assert from 'node:assert/strict';

const made = await build({
  stdin: {
    contents: `export * from './src/view/snap.ts'; export * from './src/view/pageEdges.ts';
      export { arranged, resized, stretched } from './src/view/diagram.ts'; export { boundsOf } from './src/core/objects.ts'; export { viewportFor } from './src/core/model.ts';`,
    resolveDir: process.cwd(), loader: 'ts',
  },
  bundle: true, write: false, format: 'esm', platform: 'node', logLevel: 'error',
});
const m = await import('data:text/javascript;base64,' + Buffer.from(made.outputFiles[0].contents).toString('base64'));

let passed = 0, failed = 0;
const test = (name, fn) => {
  try { fn(); passed++; console.log(`  ok    ${name}`); }
  catch (err) { failed++; console.log(`  FAIL  ${name}\n        ${err.stack.replace(/data:text\/javascript[\w;,+/=]+/g, 'bundle')}`); }
};
const near = (got, want, label = '') => {
  assert.equal(got.length, want.length, label);
  got.forEach((v, i) => assert.ok(Math.abs(v - want[i]) < 0.01, `${label} got ${got}, expected ${want}`));
};
const obj = (id, kind, rect, more = {}) => ({ id, kind, rect, color: '#000000', opacity: 1, width: 2, ...more });
const pageOf = (annots = [], more = {}) => ({ id: 'p', source: null, index: 0, view: [0, 0, 600, 800], baseRotate: 0, rotate: 0, crop: null, annots, removed: [], sized: true, ...more });

console.log('What there is to line up with');
test('the page and still objects, but not what moves, follows, is hidden or is drawn by hand', () => {
  const page = pageOf([
    obj('a', 'rect', [10, 10, 60, 60]), obj('b', 'rect', [100, 10, 160, 60]), obj('gone', 'rect', [1, 2, 3, 4], { hidden: true }), obj('locked', 'image', [200, 200, 300, 300], { locked: true }),
    obj('pen', 'ink', [0, 0, 9, 9], { paths: [[0, 0, 9, 9]] }), obj('slope', 'line', [0, 0, 50, 50], { pts: [0, 0, 50, 50] }), obj('axis', 'line', [20, 400, 500, 400], { pts: [20, 400, 500, 400] }),
    obj('held', 'arrow', [60, 35, 100, 35], { pts: [60, 35, 100, 35], binds: { start: { id: 'a', at: [1, 0.5], gap: 0 } } }),
  ]);
  assert.deepEqual(m.neighbours(page, new Set(['a'])), [[0, 0, 600, 800], [100, 10, 160, 60], [200, 200, 300, 300], [20, 400, 500, 400]]);
  assert.deepEqual(m.neighbours(page, new Set(), [90, 0, 170, 70]).slice(1), [[100, 10, 160, 60], [60, 35, 100, 35]], 'only what is on the screen');
  assert.deepEqual(m.neighbours(pageOf([], { crop: [-50, 0, 600, 800] })), [[-50, 0, 600, 800]], 'a larger page counts as it is now');
});

console.log('Moving');
const still = [[0, 0, 600, 800], [100, 100, 200, 200]];
test('a box is pulled to an edge within reach, with a line that shows it', () => {
  const at = m.snapMove([0, 0, 30, 30], 104, 300, still, 6);
  assert.deepEqual([at.dx, at.dy], [100, 300]);
  assert.deepEqual(at.guides, [{ axis: 'x', at: 100, from: 100, to: 330, kind: 'line' }]);
  assert.deepEqual(m.snapMove([0, 0, 30, 30], 107, 300, still, 6), { dx: 107, dy: 300, guides: [] }, 'too far');
  assert.deepEqual(m.snapMove([0, 0, 30, 30], 104, 300, still, 0), { dx: 104, dy: 300, guides: [] }, 'left free');
});
test('it lines up with the middle of the page', () => {
  const at = m.snapMove([0, 0, 60, 60], 272, 368, still, 6);
  assert.deepEqual([at.dx, at.dy, at.guides.map(g => g.at)], [270, 370, [300, 400]]);
});
test('even gaps are found and marked', () => {
  const at = m.snapMove([0, 0, 40, 40], 257, 13, [[0, 0, 100, 60], [130, 0, 230, 70]], 6);
  assert.equal(at.dx, 260);
  assert.deepEqual(at.guides.filter(g => g.kind === 'gap').map(g => [g.axis, g.from, g.to]), [['y', 100, 130], ['y', 230, 260]]);
});
test('kept straight, it goes one way only and shows nothing for the other', () => {
  const at = m.snapMove([0, 103, 30, 133], 97, 4, still, 6, true);
  assert.deepEqual([at.dx, at.dy, at.guides.map(g => g.axis)], [100, 0, ['x']]);
  assert.deepEqual([m.snapMove([0, 0, 50, 50], 4, 300, still, 6, true).dx], [0]);
  const gap = m.snapMove([0, 0, 40, 40], 3, 257, [[0, 0, 60, 100], [0, 130, 70, 230]], 6, true);
  assert.deepEqual([gap.dx, gap.dy, gap.guides.length], [0, 260, 2], 'gaps that lie along the way it goes are still marked');
});
test('a point is pulled both ways, and its lines meet it', () => {
  const at = m.snapPoint(203, 296, [[100, 100, 200, 200], [300, 300, 300, 300]], 6);
  assert.deepEqual([at.x, at.y], [200, 300]);
  assert.deepEqual(at.guides, [{ axis: 'x', at: 200, from: 100, to: 300, kind: 'line' }, { axis: 'y', at: 300, from: 200, to: 300, kind: 'line' }]);
  assert.deepEqual(m.snapPoint(203, 296, still, 0), { x: 203, y: 296, guides: [] });
});

console.log('Resizing');
const from = [300, 300, 400, 350];
test('only the dragged sides move and line up', () => {
  assert.deepEqual(m.snapSize(from, { x: 1, y: 0 }, 50, 99, [], 0, 4).box, [300, 300, 450, 350]);
  assert.deepEqual(m.snapSize(from, { x: -1, y: -1 }, -97, 20, still, 6, 4).box, [200, 320, 400, 350]);
  const at = m.snapSize(from, { x: -1, y: 1 }, -97, 47, still, 6, 4);
  assert.deepEqual(at.box, [200, 300, 400, 400], 'the left side meets the box, the top the middle of the page');
  assert.deepEqual(at.guides.map(g => [g.axis, g.at]), [['x', 200], ['y', 400]]);
});
test('it never turns inside out or vanishes', () => {
  assert.deepEqual(m.snapSize(from, { x: 1, y: 1 }, -500, -500, still, 6, 4).box, [300, 300, 304, 304]);
  assert.deepEqual(m.snapSize(from, { x: -1, y: -1 }, 500, 500, [], 0, 4).box, [396, 346, 400, 350]);
  const small = m.snapSize(from, { x: 1, y: 1 }, -500, -500, [], 0, 4, true).box;
  near([(small[2] - small[0]) / (small[3] - small[1]), small[3] - small[1]], [2, 4], 'proportions hold at the smallest size');
});
test('in proportion, the nearer side lines up and the other follows', () => {
  assert.deepEqual(m.snapSize(from, { x: 1, y: 1 }, 100, 10, [], 0, 4, true).box, [300, 300, 500, 400]);
  const at = m.snapSize(from, { x: 1, y: 1 }, 96, 0, [[500, 0, 520, 20], [0, 403, 20, 420]], 6, 4, true);
  near(at.box, [300, 300, 500, 400]);
  assert.deepEqual(at.guides.map(g => [g.axis, g.at]), [['x', 500]], 'no line for the side that only follows');
  assert.deepEqual(m.snapSize(from, { x: 1, y: 0 }, 50, 0, [], 0, 4, true).box, [300, 300, 450, 350], 'a side alone stretches');
});
test('a flat line can be stretched', () => {
  assert.deepEqual(m.snapSize([10, 50, 110, 50], { x: 1, y: 1 }, 100, 0, [], 0, 4, true).box, [10, 50, 210, 50]);
  const line = obj('l', 'polyline', [10, 50, 110, 50], { pts: [10, 50, 60, 50, 110, 50] });
  assert.deepEqual(m.stretched(line, [10, 50, 110, 50], [10, 50, 210, 50]).pts, [10, 50, 110, 50, 210, 50]);
});
test('one text box keeps its letter size, several scale together, and a pinned note only moves', () => {
  const text = obj('t', 'text', [0, 0, 100, 20], { fontSize: 12, round: 4 }), to = [0, 0, 200, 40], was = [0, 0, 100, 20];
  assert.deepEqual([m.stretched(text, was, to).fontSize, m.stretched(text, was, to).round, m.stretched(text, was, to).rect], [12, 4, to]);
  assert.deepEqual([m.resized(text, was, to).fontSize, m.resized(text, was, to).round], [24, 8]);
  assert.deepEqual(m.resized(obj('n', 'note', [40, 0, 60, 20]), was, to).rect, [90, 10, 110, 30]);
});

console.log('Lining up what is chosen');
test('groups count as one, held arrows stay out, and sides are as the page is seen', () => {
  const list = [
    obj('a', 'rect', [10, 10, 60, 60]), obj('b', 'rect', [100, 100, 150, 150], { groups: ['g'] }), obj('c', 'rect', [160, 100, 200, 120], { groups: ['g'] }),
    obj('h', 'arrow', [60, 35, 100, 125], { pts: [60, 35, 100, 125], binds: { start: { id: 'a', at: [1, 0.5], gap: 0 }, end: { id: 'b', at: [0, 0.5], gap: 0 } } }),
  ];
  const rects = (page, how) => Object.fromEntries(m.arranged(page, page.annots, how).map(e => [e.after.id, e.after.rect]));
  assert.deepEqual(rects(pageOf(list), 'left'), { b: [10, 100, 60, 150], c: [70, 100, 110, 120] });
  assert.deepEqual(rects(pageOf(list), 'top'), { a: [10, 100, 60, 150] });
  assert.deepEqual(rects(pageOf(list, { rotate: 90 }), 'left'), { b: [100, 10, 150, 60], c: [160, 10, 200, 30] }, 'on a page turned right, left is the bottom');
  assert.deepEqual(m.arranged(pageOf(list), list, 'across'), [], 'two things have nothing to space');
});
test('three are spaced evenly between the outer two', () => {
  const list = [obj('a', 'rect', [0, 0, 10, 10]), obj('b', 'rect', [12, 50, 32, 60]), obj('c', 'rect', [90, 0, 100, 10])];
  assert.deepEqual(m.arranged(pageOf(list), list, 'across').map(e => [e.after.id, e.after.rect]), [['b', [40, 50, 60, 60]]]);
});

console.log('Page edges');
test('each edge on the screen is the right side of a turned page', () => {
  const sides = rotate => ['left', 'bottom', 'right', 'top'].map(e => m.sideAt(m.viewportFor(pageOf([], { rotate }), 1.5), e));
  assert.deepEqual([0, 90, 180, 270].map(sides), [[0, 1, 2, 3], [1, 2, 3, 0], [2, 3, 0, 1], [3, 0, 1, 2]]);
});
test('a page grows, gives back only what was added, and has a largest size', () => {
  const page = pageOf();
  assert.deepEqual(m.pulledBox(page, 2, 100.4), [0, 0, 700, 800]);
  assert.deepEqual(m.pulledBox(page, 1, 50), [0, -50, 600, 800]);
  assert.deepEqual(m.pulledBox(page, 0, -80), [0, 0, 600, 800], 'the page itself is never cut');
  const grown = pageOf([], { crop: [-30, 0, 700, 800] });
  assert.deepEqual(m.pulledBox(grown, 0, -100), [0, 0, 700, 800]);
  assert.deepEqual(m.pulledBox(grown, 2, -40), [-30, 0, 660, 800]);
  assert.deepEqual(m.pulledBox(page, 3, 1e9), [0, 0, 600, m.PAGE_LIMIT]);
  assert.deepEqual(m.pulledBox(page, 3, NaN), [0, 0, 600, 800]);
  assert.deepEqual(m.pulledBox(pageOf([], { crop: [100, 100, 500, 700] }), 2, -50), [100, 100, 500, 700], 'a cropped page is not cropped further');
  const none = { left: 0, bottom: 0, right: 0, top: 0 };
  assert.deepEqual(m.withSpace(page, { ...none, right: 50, top: 20 }), [0, 0, 650, 820]);
  assert.deepEqual(m.withSpace(pageOf([], { rotate: 90 }), { ...none, right: 40 }), [0, 0, 600, 840], 'the right of a turned page');
  assert.equal(m.withSpace(page, none), null);
  assert.equal(m.withSpace(pageOf([], { crop: [0, 0, 700, 800] }), { ...none, right: -500 }), null, 'back to the page as it was');
  assert.deepEqual(m.withSpace(pageOf([], { crop: [100, 100, 500, 700] }), none), [100, 100, 500, 700], 'a crop stays');
  assert.equal(m.pageSize([0, 0, 595.28, 841.89], false), '210 × 297 mm');
  assert.equal(m.pageSize([0, 0, 595.28, 841.89], true), '297 × 210 mm');
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
