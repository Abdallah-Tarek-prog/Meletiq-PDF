// Tests for the colours of the Contents and Bookmarks lists: that they follow and read well on every
// theme, and that choices stay with their document. No browser: the page's styles are read from themes.css.
import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const bundle = await build({
  stdin: {
    contents: `export * from './src/ui/navigationColors.ts'; export { contrast, mix, deriveVars, UI_THEMES } from './src/ui/themes.ts';
      export { hexToHsv } from './src/ui/colorpicker.ts'; export { Session } from './src/core/session.ts';`,
    resolveDir: process.cwd(), loader: 'ts',
  },
  bundle: true, write: false, format: 'esm', logLevel: 'error',
  plugins: [{ name: 'engine', setup(b) {
    b.onResolve({ filter: /\/engine$/ }, args => ({ path: args.path, namespace: 'stand-in' }));
    b.onLoad({ filter: /.*/, namespace: 'stand-in' }, () => ({ contents: 'export const openPdf = () => { throw new Error("not here"); };' }));
  } }],
});

const themes = new Map();
for (const [, id, rules] of (await readFile('public/themes.css', 'utf8')).matchAll(/\[data-ui-theme="([\w-]+)"\]\s*\{([^}]*)\}/g)) {
  themes.set(id, Object.fromEntries([...rules.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(r => [r[1], r[2]])));
}
let css = themes.get('daylight'), themeChanged = () => {};
globalThis.document = { documentElement: {} };
globalThis.getComputedStyle = () => ({ getPropertyValue: name => ` ${css[name] ?? ''}` });
globalThis.MutationObserver = class { constructor(fn) { themeChanged = fn; } observe() {} };
const disk = new Map();
globalThis.localStorage = { getItem: k => disk.get(k) ?? null, setItem: (k, v) => disk.set(k, v) };

const m = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
let told = 0;
m.onNavigationColors(() => told++);
const useTheme = vars => { css = vars; themeChanged(); };

const entry = (title, color = [0, 0, 0], items = []) => ({ title, color, items });
/** An open copy of a document. Page and bookmark ids are new each time, as they are in the app. */
function open(name, count, marks = [], outline = []) {
  const s = new m.Session(name);
  s.pages = Array.from({ length: count }, () => s.blankPage());
  s.bookmarks = marks.map(([page, title], i) => ({ id: `${s.id}-${i}`, pageId: s.pages[page - 1].id, title }));
  s.sources.set('file', { pdf: { getOutline: async () => outline } });
  m.attachNavigationColors(s);
  return s;
}
const colours = async s => {
  const { palette, contents, bookmarks } = await m.getNavigationColors(s);
  return { palette, contents: contents.map(c => c.color), bookmarks: bookmarks.map(b => [b.page, b.title, b.color]) };
};
const slots = [...Array(10).keys()];

let passed = 0, failed = 0;
const test = async (name, fn) => {
  try { await fn(); passed++; console.log(`  ok    ${name}`); }
  catch (err) { failed++; console.log(`  FAIL  ${name}\n        ${err.stack}`); }
};

console.log('Fitting the theme');
const palettes = ['auto', 'bright', 'colorblind', 'single'];
await test('every colour reads well on every theme, as a line, as a title and under the pointer', async () => {
  assert.deepEqual([...themes.keys()].sort(), m.UI_THEMES.map(t => t.id).sort());
  const own = [
    { chrome: '#000000', surface: '#000000', canvas: '#000000', text: '#ffffff', accent: '#000080' },
    { chrome: '#ffffff', surface: '#fffbe6', canvas: '#eeeeee', text: '#222222', accent: '#ffff00' },
    { chrome: '#888888', surface: '#ffffff', canvas: '#eeeeee', text: '#111111', accent: '#808080' },
  ].map((base, i) => [`your own ${i + 1}`, m.deriveVars(base)]);
  const s = open('Themes.pdf', 1);
  for (const [id, vars] of [...themes, ...own]) {
    useTheme(vars);
    const surface = vars['--surface'], text = vars['--text'];
    for (const palette of palettes) {
      await m.setNavigationColors(s, { palette });
      for (const slot of slots) {
        const c = m.chapterColour(s, slot, 'Chapter', null), where = `${id}, ${palette}, ${slot}: ${c}`;
        assert.ok(m.contrast(c, surface) >= 3, `line on ${where}`);
        for (const tint of [0.15, 0.22]) assert.ok(m.contrast(m.mix(text, c, 0.36), m.mix(surface, c, tint)) >= 4.5, `title on ${where}`);
      }
    }
  }
});

await test('automatic colours start from the accent, differ from their neighbours and change with the theme', async () => {
  const s = open('Auto.pdf', 1), seen = new Set();
  const apart = (a, b) => { const d = Math.abs(m.hexToHsv(a)[0] - m.hexToHsv(b)[0]); return Math.min(d, 360 - d); };
  for (const [id, vars] of themes) {
    told = 0;
    useTheme(vars);
    assert.equal(told, 1, 'the lists are told');
    const list = slots.map(i => m.chapterColour(s, i, 'x', null));
    assert.ok(apart(list[0], vars['--accent']) < 6, `${id} starts at ${list[0]}`);
    list.forEach((c, i) => assert.ok(apart(c, list[(i + 1) % 10]) > 60, `${id}: ${c} is beside ${list[(i + 1) % 10]}`));
    assert.deepEqual(slots.map(i => m.bookmarkColour(s, i, 'none')), list, 'both lists use the same colours');
    assert.equal(m.chapterColour(s, 10, 'x', null), list[0], 'they start again after the last');
    seen.add(list.join());
  }
  assert.equal(seen.size, themes.size);
  useTheme(themes.get('daylight'));
});

console.log('What the lists show');
await test('chapters with the same title are told apart', () => {
  const keys = m.chapterKeys(['Notes', 'Notes', 'Notes (2)', '', 'Notes', 'x'.repeat(300)].map(t => entry(t)));
  assert.deepEqual(keys.slice(0, 5), ['Notes', 'Notes (2)', 'Notes (2) (2)', 'Untitled', 'Notes (3)']);
  assert.equal(keys[5].length, 200);
});

await test('the author’s colours show only when chosen, and entries inside a chapter carry its colour', async () => {
  assert.equal(m.authorColour(entry('a')), null);
  assert.equal(m.authorColour(entry('a', [0, 128, 9])), '#008009');
  const s = open('Author.pdf', 1), auto = m.chapterColour(s, 0, 'x', '#008009');
  assert.equal(m.chapterColour(s, 0, null, '#008009'), null);
  await m.setNavigationColors(s, { palette: 'file' });
  assert.equal(m.chapterColour(s, 0, 'x', '#008009'), '#008009');
  assert.equal(m.chapterColour(s, 0, null, '#008009'), '#008009');
  assert.equal(m.chapterColour(s, 0, 'x', null), auto, 'the rest stay automatic');
});

await test('one title holding the whole book is not a chapter, and the app’s bookmarks are left out', async () => {
  const parts = [entry('One'), entry('Two')];
  const s = open('Book.pdf', 3, [[2, 'Here']], [entry('Book', undefined, parts), entry('Here', [1, 2, 3])]);
  assert.deepEqual((await m.contentsOf(s)).map(i => i.title), ['Book']);
  assert.deepEqual((await m.getNavigationColors(s)).contents.map(c => c.title), ['One', 'Two']);
});

console.log('Keeping choices');
const outline = [entry('Intro'), entry('Heart'), entry('Lungs')];
const picks = { palette: 'bright', contents: [{ title: 'Heart', color: '#F00' }], bookmarks: [{ page: 2, color: '#00aa00' }, { page: 4, color: '#0000aa' }] };
const marks = [[2, 'Valves'], [4, 'Exam']];
const chosen = { palette: 'bright', contents: [null, '#ff0000', null], bookmarks: [[2, 'Valves', '#00aa00'], [4, 'Exam', '#0000aa']] };

await test('they come back with the same document only, and the PDF is not changed', async () => {
  const s = open('Keep.pdf', 5, marks, outline);
  told = 0;
  await m.setNavigationColors(s, picks);
  assert.equal(told, 1);
  assert.equal(s.dirty, false);
  assert.equal(s.canUndo, false);
  assert.deepEqual(await colours(open('Keep.pdf', 5, marks, outline)), chosen);
  assert.equal((await colours(open('Keep.pdf', 6, marks, outline))).palette, 'auto');
  assert.equal((await colours(open('Other.pdf', 5, marks, outline))).palette, 'auto');
});

await test('a bookmark keeps its colour when it is renamed or its page moves', async () => {
  const s = open('Keep.pdf', 5, marks, outline);
  const colour = m.bookmarkColour(s, 0, s.bookmarks[0].id);
  s.bookmarks[0].title = 'Heart valves';
  s.pages = [s.pages[0], s.pages[2], s.pages[1], s.pages[3], s.pages[4]];
  s.markDirty();
  assert.equal(m.bookmarkColour(s, 0, s.bookmarks[0].id), colour);
  assert.deepEqual(await colours(open('Keep.pdf', 5, marks, outline)), chosen, 'closed without saving');
  s.dirty = false;
  s.emit({ kind: 'meta' });
  assert.deepEqual((await colours(open('Keep.pdf', 5, [[3, 'Heart valves'], [4, 'Exam']], outline))).bookmarks, [[3, 'Heart valves', '#00aa00'], [4, 'Exam', '#0000aa']]);
  assert.deepEqual((await colours(open('Keep.pdf', 5, [[1, 'Exam'], [3, 'New name']], outline))).bookmarks, [[1, 'Exam', '#0000aa'], [3, 'New name', '#00aa00']], 'found by title, then by page');
});

await test('they follow a new file name and new pages', async () => {
  const s = open('Before.pdf', 5, marks, outline);
  await m.setNavigationColors(s, picks);
  s.name = 'After.pdf';
  s.pages.push(s.blankPage());
  s.emit({ kind: 'structure' });
  assert.deepEqual(await colours(open('After.pdf', 6, marks, outline)), chosen);
  assert.deepEqual(await colours(open('Before.pdf', 5, marks, outline)), chosen, 'the first file keeps its own');
});

await test('a request with any mistake changes nothing', async () => {
  const s = open('Keep.pdf', 5, marks, outline), before = await colours(s), stored = disk.get('pdfy.navColours');
  told = 0;
  const refuse = (patch, why) => assert.rejects(m.setNavigationColors(s, { palette: 'single', ...patch }), why);
  await refuse({ palette: 'neon' }, /palette must be one of/);
  await refuse({ contents: [{ title: 'Intro', color: '#111111' }, { title: 'Liver', color: null }] }, /No chapter/);
  await refuse({ contents: [{ title: 'Intro', color: 'red' }] }, /hex code/);
  await refuse({ bookmarks: [{ page: 1, color: '#111111' }] }, /no bookmark/);
  assert.deepEqual(await colours(s), before);
  assert.equal(disk.get('pdfy.navColours'), stored);
  assert.equal(told, 0);
});

await test('null goes back to automatic, and a document with no choices takes no space', async () => {
  const s = open('Keep.pdf', 5, [[3, 'Heart valves'], [4, 'Exam']], outline);
  const size = Object.keys(JSON.parse(disk.get('pdfy.navColours'))).length;
  await m.setNavigationColors(s, { palette: 'auto', contents: [{ title: 'Heart', color: null }], bookmarks: [{ page: 3, color: null }, { page: 4, color: null }] });
  assert.equal(Object.keys(JSON.parse(disk.get('pdfy.navColours'))).length, size - 1);
});

await test('only the latest 200 documents are remembered, and storage may be off', async () => {
  for (let i = 0; i < 205; i++) await m.setNavigationColors(open(`Doc ${i}.pdf`, 1), { palette: 'bright' });
  const keys = Object.keys(JSON.parse(disk.get('pdfy.navColours')));
  assert.deepEqual([keys.length, keys.at(-1)], [200, 'Doc 204.pdf:1']);
  globalThis.localStorage = { getItem() { throw new Error('off'); }, setItem() { throw new Error('off'); } };
  const s = open('Off.pdf', 1);
  assert.equal((await m.setNavigationColors(s, { palette: 'single' })).palette, 'single');
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
