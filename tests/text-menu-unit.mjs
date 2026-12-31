// CLI tests for the right-click menu of a page: on selected text it is only about that text, and elsewhere it is
// what it always was, with Copy image. No browser and no real clipboard: the real menu, with the methods that
// fill it taken from app.ts, runs on a small stand-in for the page and its text.
import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { document, Element, finish, press, test, tick } from './fixtures/page.mjs';

const source = (await readFile('src/app.ts', 'utf8')).replaceAll('\r\n', '\n');
const method = name => { const at = source.search(new RegExp(`\\n  (private )?(async )?${name}\\(`)) + 1; assert.ok(at, name); return source.slice(at, source.indexOf('\n  }\n', at) + 4); };
const did = globalThis.did = { asked: [], copied: [], told: [], found: Promise.resolve(null) };
const made = await build({
  stdin: {
    resolveDir: process.cwd(), loader: 'ts', contents: `
      import { makeViewport, toPdf, uid } from './src/core/model.ts';
      import { safe } from './src/ui/dom.ts';
      import { showMenu } from './src/ui/menu.ts';
      import { keyLabel } from './src/ui/shortcuts.ts';
      import { onSelectedText } from './src/ui/textmenu.ts';
      ${/^const TEXT_MARKS.*$/m.exec(source)[0]}
      const pageColourAt = () => null, canFlatten = () => true, toast = text => did.told.push(text);
      const findPicture = (session, page, point, annot) => { did.asked.push({ page: page.id, point: point.map(Math.round), annot: annot?.id }); return did.found; };
      const copyPicture = async found => { did.copied.push(await found); };
      export class App { ${['onPageMenu', 'copyImageItem'].map(method).join('\n')} }
      export { makeViewport, onSelectedText };`,
  },
  bundle: true, write: false, format: 'esm', platform: 'node', logLevel: 'error',
});
const m = await import('data:text/javascript;base64,' + Buffer.from(made.outputFiles[0].contents).toString('base64'));

// ---- The text of a page ----

const clipboard = [];
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: { writeText: async text => { clipboard.push(text); } } } });
globalThis.NodeFilter = { SHOW_TEXT: 4 };
/** A line of text: every letter is 10 wide and 12 high. */
const line = (data, left, top) => ({ data, length: data.length, left, top });
let words = [], range = null, let_go = 0;
document.createTreeWalker = root => { let i = -1; return { get currentNode() { return root.texts[i]; }, nextNode: () => ++i < root.texts.length }; };
document.createRange = () => ({
  setStart(node, at) { this.node = node; this.from = at; }, setEnd(node, at) { assert.equal(node, this.node); this.to = at; },
  getClientRects() { const { node: n, from, to } = this; return [{ left: n.left + from * 10, right: n.left + to * 10, top: n.top, bottom: n.top + 12, width: (to - from) * 10, height: 12 }]; },
});
globalThis.getSelection = () => ({
  rangeCount: range ? 1 : 0, isCollapsed: !range, getRangeAt: () => range, removeAllRanges() { let_go++; range = null; },
  toString: () => (range ? words.slice(words.indexOf(range.startContainer), words.indexOf(range.endContainer) + 1).map(w => w.data.slice(w === range.startContainer ? range.startOffset : 0, w === range.endContainer ? range.endOffset : w.length)).join('\n') : ''),
});
const select = (from, a, to, b) => { range = { startContainer: from, startOffset: a, endContainer: to, endOffset: b, intersectsNode: n => words.indexOf(n) >= words.indexOf(from) && words.indexOf(n) <= words.indexOf(to) }; };

/** Two pages, one beside the other. The first has three lines of text, the second of which is short. */
function open(annots = [], more = {}) {
  document.body.replaceChildren();
  range = null; let_go = 0; clipboard.length = did.asked.length = did.copied.length = did.told.length = 0; did.found = Promise.resolve(null);
  const [one, two, three, other] = words = [line('Images are made of pixels', 100, 200), line('and noise', 100, 216), line('which a filter takes away', 100, 232), line('Another page', 800, 200)];
  const pageEl = (id, left, texts) => { const el = new Element('div'); el.className = 'page'; el.dataset.pageId = id; el.texts = texts; el.getBoundingClientRect = () => ({ left, top: 0, right: left + 600, bottom: 800, width: 600, height: 800 }); document.body.append(el); return el; };
  const first = pageEl('p1', 0, [one, { data: '  ', length: 2 }, two, three]), second = pageEl('p2', 700, [other]);
  const pages = [{ id: 'p1', source: 'file', annots, ...more }, { id: 'p2', annots: [] }], marked = [], picked = [];
  const app = Object.assign(new m.App(), {
    session: { pages, pageById: id => pages.find(p => p.id === id) }, selBar: { hidden: false }, stackItems: () => [{ label: 'Bring to front', run() {} }], togetherItems: () => [{ label: 'Group', run() {} }],
    readAloud: spot => { marked.push(['read', spot.page.id, spot.point.map(Math.round)]); }, study: { lookupSelection: () => marked.push(['look up', getSelection().toString()]) },
    viewer: { scale: 1, views: new Map(pages.map(p => [p.id, { vp: m.makeViewport([0, 0, 600, 800], 0, 1) }])), selectedAnnots: () => null },
    tools: { annotNodeAt: () => (app.over ? { getAttribute: () => app.over, contains: () => !!app.inside } : null), useReadingTool() {}, pick: (_, a) => picked.push(a.id), markSelection: kind => marked.push([kind, getSelection().toString()]) },
  });
  /** Right-clicks a spot, and lists what the menu says. */
  const menu = (x, y, over = null) => {
    app.over = over;
    const target = x < 600 ? first : second;
    let prevented = false;
    app.onPageMenu({ target, clientX: x, clientY: y, preventDefault: () => { prevented = true; } });
    assert.ok(prevented, 'the menu of the browser itself never shows as well');
    const all = document.body.querySelectorAll('.ctx-menu');
    assert.equal(all.length, 1, 'one menu');
    const labels = all[0].querySelectorAll('.ctx-label').map(l => l.textContent);
    assert.equal(new Set(labels).size, labels.length, `something is there twice: ${labels}`);
    const kids = all[0].children.map(k => k.className);
    assert.ok(kids[0] !== 'ctx-sep' && kids.at(-1) !== 'ctx-sep' && !kids.some((k, i) => k === 'ctx-sep' && kids[i + 1] === k), 'no line dangles');
    return labels;
  };
  return { one, two, three, other, app, menu, marked, picked, item: label => document.body.querySelectorAll('.ctx-item').find(b => b.querySelector('.ctx-label').textContent === label) };
}
const SIX = ['Copy text', 'Look up', 'Highlight', 'Underline', 'Strikeout', 'Read aloud from here'];
const PAGE = ['Read aloud from here', 'Insert figure…', 'Insert image…', 'Insert note', 'Insert voice note…', 'Insert video note…', 'When this page opens…', 'Paste', 'Insert page after (same size)', 'Insert page before (same size)', 'Rescale page…', 'Rotate page right', 'Rotate page left', 'Bookmark this page', 'Delete page'];

// ---- Tests ----

console.log('On the selected text');
await test('the menu has the six things to do with text, Copy text first, and ends there', () => {
  const w = open();
  select(w.one, 0, w.one, 6);
  assert.deepEqual(w.menu(130, 206), SIX);
  assert.deepEqual([did.asked.length, let_go, w.app.selBar.hidden], [0, 0, true], 'no picture is looked for, and the text stays selected');
});
await test('each of them is for all the lines that are selected', () => {
  const all = 'made of pixels\nand noise\nwhich a filter';
  for (const [label, want] of [['Look up', ['look up', all]], ['Highlight', ['highlight', all]], ['Underline', ['underline', all]], ['Strikeout', ['strikeout', all]], ['Read aloud from here', ['read', 'p1', [130, 578]]]]) {
    const w = open();
    select(w.one, 11, w.three, 14);
    assert.deepEqual(w.menu(130, 222), SIX);
    w.item(label).click();
    assert.deepEqual([w.marked, let_go, document.body.querySelector('.ctx-menu')], [[want], 0, null], label);
  }
  const w = open();
  select(w.one, 11, w.three, 14); w.menu(130, 222); w.item('Copy text').click();
  assert.deepEqual([clipboard, let_go], [[all], 0]);
});
await test('every selected line counts, with the gaps between the lines, but not what is beside them', () => {
  const w = open();
  select(w.one, 11, w.three, 14);
  for (const [x, y] of [[215, 206], [340, 206], [105, 222], [180, 222], [105, 238], [230, 238], [140, 214], [140, 230]]) assert.deepEqual(w.menu(x, y), SIX, `${x}, ${y}`);
  // Before where it starts, after where it ends, beside the short line, above and below.
  for (const [x, y] of [[120, 206], [300, 238], [300, 222], [215, 180], [140, 260], [500, 600]]) assert.ok(w.menu(x, y).includes('Delete page'), `${x}, ${y}`);
  assert.equal(let_go, 0);
});
await test('text that is marked already has the same menu, and an object lying over the text keeps its own', () => {
  const w = open([{ id: 'm', kind: 'highlight' }, { id: 'n', kind: 'rect' }]);
  select(w.one, 0, w.one, 20);
  assert.deepEqual(w.menu(130, 206, 'm'), SIX);
  assert.deepEqual(w.picked, [], 'the selection is not given up for the mark');
  const own = w.menu(130, 206, 'n');
  assert.ok(own.includes('Duplicate') && own.includes('Delete') && !own.includes('Copy text'));
  w.app.inside = true;
  assert.deepEqual(w.menu(130, 206, 'n'), SIX, 'selected words of a text box have it too');
  w.app.inside = false;
  range = null;
  assert.ok(w.menu(130, 206, 'm').includes('Delete'), 'with nothing selected, a mark has its own menu too');
});

console.log('Anywhere else');
await test('away from the selection the menu is what it was, and starts with Copy image', () => {
  const w = open();
  select(w.one, 0, w.one, 6);
  assert.deepEqual(w.menu(300, 500), ['Copy image', ...SIX.slice(0, 5), ...PAGE]);
  assert.deepEqual(w.menu(850, 206), [...SIX.slice(0, 5), ...PAGE], 'on another page, which is empty and has no picture');
  range = null;
  assert.deepEqual(w.menu(130, 206), ['Copy image', ...PAGE]);
});
await test('Copy image can be used once a picture is found there, and stays grey when there is none', async () => {
  const w = open();
  let found;
  did.found = new Promise(done => { found = done; });
  w.menu(300, 500);
  assert.deepEqual([w.item('Copy image').disabled, did.asked], [true, [{ page: 'p1', point: [300, 300], annot: undefined }]], 'it is looked for once, when the menu opens');
  found('the picture'); await tick();
  assert.equal(w.item('Copy image').disabled, false);
  w.item('Copy image').click(); await tick();
  assert.deepEqual([did.copied, did.told, did.asked.length], [['the picture'], ['Image copied.'], 1]);
  did.found = Promise.resolve(null);
  w.menu(300, 500); await tick();
  assert.equal(w.item('Copy image').disabled, true);
  did.found = Promise.reject(new Error('damaged'));
  w.menu(300, 500); await tick();
  assert.deepEqual([w.item('Copy image').disabled, w.item('Paste').disabled], [true, false]);
  press('Escape');
  assert.equal(document.body.querySelector('.ctx-menu'), null);
});
await test('a picture that was added has it first in its own menu; a video and a shape do not', () => {
  const w = open([{ id: 'i', kind: 'image', image: {} }, { id: 'v', kind: 'image', image: {}, media: { kind: 'video' } }, { id: 'r', kind: 'rect' }]);
  const own = w.menu(300, 500, 'i');
  assert.deepEqual([own[0], own.includes('Duplicate'), own.includes('Delete'), did.asked], ['Copy image', true, true, [{ page: 'p1', point: [300, 300], annot: 'i' }]]);
  for (const id of ['v', 'r']) assert.ok(!w.menu(300, 500, id).includes('Copy image'), id);
  assert.equal(did.asked.length, 1);
});
finish();
