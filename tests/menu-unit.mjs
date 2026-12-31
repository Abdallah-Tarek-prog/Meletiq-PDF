// CLI tests for the toolbars, the Actions menu and the Figures window. No browser: the real code runs on a
// small stand-in for the page, with the real list of commands taken from app.ts.
import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { document, Element, finish, press, room, store, test, tick, type, until } from './fixtures/page.mjs';

// ---- The real code ----

const app = (await readFile('src/app.ts', 'utf8')).replaceAll('\r\n', '\n'), at = app.indexOf('  private defineCommands()');
const commandsSource = app.slice(at, app.indexOf('\n  }\n', at) + 4).replace('private ', '');
const made = await build({
  stdin: {
    resolveDir: process.cwd(), loader: 'ts', contents: `
      import { STACK_MOVES } from './src/core/stack.ts';
      import { actionSections, addSearchWords, everyTool, insertSections, toolbar } from './src/ui/menus.ts';
      const logStep = () => {}, TOOL_HINTS = {}, REST_TOOL = 'hand', UI_THEMES = [{ id: 'paper', name: 'Paper' }], currentUiTheme = () => 'paper', applyUiTheme = () => {};
      const opened = [], showFigures = () => opened.push('figures'), showRescale = () => opened.push('rescale'), showAddSpace = () => opened.push('space'), showPageVideo = () => opened.push('video'), present = () => opened.push('present'), pickFromScreen = async () => null;
      class Commands { ${commandsSource} }
      export const define = host => Commands.prototype.defineCommands.call(host);
      export { opened, actionSections, everyTool, insertSections, toolbar };
      export { findCommands, showDropdown, ToolRow } from './src/ui/chrome.ts';
      export { keyLabel, match, SHORTCUTS } from './src/ui/shortcuts.ts';
      export { ICONS } from './src/ui/icons.ts';
      export { nextTile, showFigures as openFigures } from './src/ui/figures.ts';
      export { figureTopics, recentFigures, rememberFigure, searchFigures } from './src/features/figures.ts';`,
  },
  bundle: true, write: false, format: 'esm', platform: 'node', logLevel: 'error',
  // The image module needs the whole app, so a small stand-in with the same placing takes its place.
  plugins: [{
    name: 'images-stand-in', setup(b) {
      b.onResolve({ filter: /^\.\/images$/ }, () => ({ path: 'images', namespace: 'stand-in' }));
      b.onLoad({ filter: /.*/, namespace: 'stand-in' }, () => ({
        resolveDir: process.cwd(), loader: 'ts', contents: `import { placeBox, uid } from './src/core/model.ts';
          export const assetFromBlob = async blob => ({ blob, original: blob, width: blob.w, height: blob.h });
          export const makeImageAnnot = (page, image, x, y, w, h, author) => ({ id: uid(), kind: 'image', image, author, ...placeBox(page, x, y, x + w, y + h) });`,
      }));
    },
  }],
});
const m = await import('data:text/javascript;base64,' + Buffer.from(made.outputFiles[0].contents).toString('base64'));

const host = {
  mode: 'view', session: {}, reading: 'normal', splitView: false, split: {}, speech: { on: false }, study: { lookupOn: false }, panels: { active: null }, pageEditor: { isOpen: false }, showPage() { this.pageEditor.isOpen = false; },
  viewer: { selection: null, layout: 'continuous' }, tools: { tool: 'hand', setTool(t) { this.tool = t; }, together: () => ({ group: true, ungroup: false }) }, isBookmarked: () => false, setMode(mode) { this.mode = mode; },
};
const C = m.define(host);
const hooks = { hasDoc: () => true, keyFor: m.keyLabel };
const flat = sections => sections.flatMap(s => s.items);
const search = q => { const { sections, more } = C.actions.menu(); return m.findCommands([...sections, ...more], q); };

console.log('Actions');
await test('every command has a place, a drawn icon, and is found by its own name', () => {
  for (const [id, c] of Object.entries(C)) {
    assert.ok(m.ICONS[c.icon], `${id} has no icon called ${c.icon}`);
    if (!c.menu && c !== C.closeMode) assert.equal(search(c.label)[0]?.c.label, c.label, `${id} is not found as ${c.label}`);
  }
  for (const mode of ['view', 'edit']) for (const c of flat([{ items: [...m.toolbar(C, mode).left, ...m.toolbar(C, mode).right] }])) assert.ok(c, `an unknown command is on the ${mode} toolbar`);
});
await test('nothing that was listed before is missing, and nothing is listed twice', () => {
  const before = 'pageEditor rescalePage addSpace rotL rotR delPages dupPages blank insertPage fromFile merge extract split crop numbers headerFooter watermark bates toImages toText toHtml toWord toExcel toPpt wordEditor imagesToPdf officeToPdf webToPdf scan convertImage ocr addPassword removePassword certSign createId findRedact applyRedact cleanMeta properties check pdfa fieldText fieldCheck fieldRadio fieldDropdown fieldList fieldSign fieldButton pageOpen detectFields flattenForms formsHelp figures pageVideo compress flatten flattenSome compare textCompare batch exportNotes importNotes pageTheme allImages toFront forward backward toBack';
  const now = flat(m.actionSections(C, true));
  for (const id of before.split(' ')) assert.ok(now.includes(C[id]), `${id} is missing`);
  assert.equal(new Set(now).size, now.length);
  const insert = flat(m.insertSections(C));
  for (const id of 'figures link attach voice videoNote pageVideo fieldButton pageOpen pasteImage stamper'.split(' ')) assert.ok(insert.includes(C[id]), `${id} is missing from Insert`);
});
await test('figures come first, Rescale is near the top of Pages, and order commands wait for chosen objects', () => {
  const sections = C.actions.menu().sections;
  assert.equal(sections[0].items[0], C.figures);
  assert.deepEqual(sections.find(s => s.name === 'Pages').items.slice(1, 3), [C.rescalePage, C.addSpace]);
  assert.ok(!flat(sections).includes(C.toFront));
  host.viewer.selection = {};
  assert.equal(C.actions.menu().sections[0].items[0], C.toFront);
  host.viewer.selection = null;
});
await test('the search understands everyday words and puts the best match first', () => {
  const first = { figures: 'Excalidraw figures', excalidraw: 'Excalidraw figures', diagram: 'Excalidraw figures', rescale: 'Rescale page', resize: 'Rescale page', 'page size': 'Rescale page', a4: 'Rescale page', margin: 'Add space', 'add space': 'Add space',
    ink: 'Ink', highlight: 'Highlight', settings: 'Settings', combine: 'Merge', 'delete page': 'Delete pages', shrink: 'Compress', docx: 'To Word', 'fit w': 'Fit width', circle: 'Oval', 'rectangle': 'Square' };
  for (const [q, label] of Object.entries(first)) assert.equal(search(q)[0]?.c.label, label, `“${q}” found ${search(q)[0]?.c.label}`);
  assert.deepEqual(search('no such tool'), []);
  const labels = search('page').map(f => f.c.label);
  assert.equal(new Set(labels).size, labels.length);
  assert.equal(search('fit width')[0].from, 'View');
});
await test('a drawing tool found by the search opens Edit with it in hand; opening figures leaves the mode alone', () => {
  search('highlight')[0].c.run();
  assert.deepEqual([host.mode, host.tools.tool], ['edit', 'highlight']);
  host.mode = 'view';
  search('figures')[0].c.run();
  search('rescale')[0].c.run();
  assert.deepEqual([host.mode, m.opened], ['view', ['figures', 'rescale']]);
});
await test('adding something closes the full-screen page editor, which would hide it', () => {
  host.insertImage = host.pasteFromClipboard = host.voiceNoteCmd = host.videoNoteCmd = host.attachFileCmd = host.study.insertEquation = () => {};
  for (const id of ['figures', 'stamper', 'pasteImage', 'equation', 'voice', 'videoNote', 'attach']) {
    host.pageEditor.isOpen = true;
    C[id].run();
    assert.ok(!host.pageEditor.isOpen, `${id} leaves the page editor over the page`);
  }
});

console.log('Shortcuts');
await test('F is for figures, no default key is used twice, and a key you chose yourself still wins', () => {
  const key = letter => m.match({ code: `Key${letter}`, key: letter });
  assert.equal(key('F').id, 'figures');
  const keys = m.SHORTCUTS.filter(s => !s.fixed).flatMap(s => s.keys);
  assert.equal(new Set(keys).size, keys.length);
  store.set('pdfy.shortcuts', JSON.stringify({ lookup: ['F'] }));
  assert.equal(key('F').id, 'lookup');
  assert.deepEqual([m.keyLabel('lookup'), m.keyLabel('figures')], ['F', '']);
  store.clear();
  assert.equal(m.keyLabel('figures'), 'F');
  assert.deepEqual(['H', 'I', 'K', 'S', 'T'].map(l => key(l).id), ['highlight', 'ink', 'stamper', 'signature', 'textbox']);
});

console.log('Toolbars');
const visibleKinds = row => row.el.querySelector('.tb-start').children.filter(k => !k.hidden).map(k => k.classList.contains('tb-sep') ? '|' : k.dataset.label);
await test('Actions, Figures and Insert stay in reach at every width, and lines never dangle', () => {
  const row = new m.ToolRow(hooks, 'Tools');
  document.body.append(row.el);
  for (const mode of ['edit', 'view']) for (const width of [4000, 1536, 1024, 768, 640, 512]) {
    const l = m.toolbar(C, mode);
    room.width = width;
    row.set(l.left, l.right);
    const seen = visibleKinds(row), text = seen.join(' ');
    assert.ok(row.el.scrollWidth <= width + 1, `${mode} is wider than ${width}`);
    for (const label of mode === 'edit' ? ['Actions', 'Excalidraw figures', 'Insert'] : ['Actions']) assert.ok(seen.includes(label), `${label} is hidden in ${mode} at ${width}`);
    assert.ok(!/\| \||^\||\|$|\| More$/.test(text), `a stray line at ${width}: ${text}`);
  }
  row.el.remove();
});
await test('More keeps the groups, and everything comes back when the window grows', () => {
  const row = new m.ToolRow(hooks, 'Tools'), l = m.toolbar(C, 'edit');
  document.body.append(row.el);
  room.width = 1024;
  row.set(l.left, l.right);
  row.overflow().click();
  const menu = document.body.querySelector('.dropdown');
  const titles = menu.querySelectorAll('.dd-title').map(t => t.textContent);
  assert.ok(titles.length > 1 && titles.includes('Pictures and signing') && !titles.includes('More tools'), titles.join(', '));
  const hidden = row.commands().filter(c => row.isHidden(c)).map(c => c.label);
  assert.deepEqual(menu.querySelectorAll('.dd-item').map(b => b.dataset.label), hidden);
  row.overflow().click();
  room.width = 4000;
  row.fit();
  assert.ok(row.commands().every(c => !row.isHidden(c)) && row.overflow().hidden);
  assert.equal(visibleKinds(row).filter(k => k === '|').length, 8);
  row.el.remove();
});

console.log('The Actions window');
const openActions = async () => {
  const button = new Element('button');
  document.body.append(button);
  button.focus();
  const panel = m.showDropdown(button, C.actions.menu(), hooks);
  await tick(5);
  return { button, panel, box: panel.querySelector('.dd-search') };
};
await test('typing lists the best match first, Enter runs it, and Enter alone runs nothing', async () => {
  const { panel, box } = await openActions();
  assert.equal(document.activeElement, box);
  m.opened.length = 0;
  press('Enter');
  assert.deepEqual([m.opened.length, panel.isConnected], [0, true]);
  type(box, 'resize');
  const items = panel.querySelectorAll('.dd-item');
  assert.ok(items[0].classList.contains('first') && items[0].textContent.includes('Enter'));
  assert.match(items[0].textContent, /^Rescale page.*Pages/);
  type(box, 'zzz');
  assert.match(panel.querySelector('.dd-empty').textContent, /No tool matches “zzz”/);
  type(box, '');
  assert.equal(panel.querySelectorAll('.dd-title').length, C.actions.menu().sections.length);
  type(box, 'resize');
  press('Enter');
  assert.deepEqual([m.opened, panel.isConnected], [['rescale'], false]);
});
await test('arrows go through the tools in the order they are seen and back to the search; Escape returns to the button', async () => {
  const { button, panel, box } = await openActions();
  press('ArrowDown');
  assert.equal(document.activeElement.dataset.label, 'Excalidraw figures');
  press('ArrowDown');
  assert.equal(document.activeElement.dataset.label, 'Stamper');
  press('ArrowUp'); press('ArrowUp');
  assert.equal(document.activeElement, box);
  assert.ok(!press('Home').prevented, 'Home belongs to the words typed');
  press('Escape');
  assert.deepEqual([panel.isConnected, document.activeElement === button], [false, true]);
  button.remove();
});

console.log('Finding figures');
const lib = (title, names) => ({ id: title.toLowerCase().replaceAll(' ', '-'), title, file: 'x.bin', count: names.length, names });
await test('libraries are sorted into topics a student would look under', () => {
  const want = {
    'Maths and graphs': ['Graphs', 'Charts', '3d Coordinate Systems Graphs', 'Math Teacher Library', 'Mathematical Symbols', 'Data Viz', '3d Shapes'],
    'Science and medicine': ['Biology', 'Organic Chemistry Basics', 'Periodic Table', 'Science Chemistry Gcse', 'Pathology', 'Medicine', 'Astronomical Symbols'],
    'Electronics and engineering': ['Circuit Components', 'Logic Gates', 'Digital Signal Processing', 'Piping And Instrumentation Diagram P Id', 'Arduino Boards'],
    'Computing and data': ['Data Science', 'Deep Learning', 'Algorithms And Data Structures Arrays Matrices Trees', 'System Design', 'C4 Architecture'],
    'Diagrams and planning': ['Flow Chart Symbols', 'Organization Chart', 'Uml Library Activity Diagram', 'Wardley Mapping Canvas', 'Gantt'],
    'Shapes, arrows and signs': ['Basic Shapes', 'Clouds', 'Post It', 'Simple Sticky Notes'],
    'People and characters': ['Stick Figures', 'Head Builder Kit 1', 'Simple Characters'],
    'Languages and music': ['Japanese Pitch Accent Graphs Template Collection', 'Music Notation'],
    'Everyday things and games': ['Traffic Signs', 'Football Icons', 'Maps', 'Tools'],
    'Screens and interfaces': ['Lo Fi Wireframing Kit', 'Forms', 'Apple Devices Frames'],
    'Cloud and networks': ['Aws Architecture Icons', 'Databricks Architecture Icons', 'Network Topology Icons', 'Cloud'],
    'Other icons and logos': ['Awesome Icons', 'It Logos'],
  };
  const topics = m.figureTopics(m.searchFigures(Object.values(want).flat().map(t => lib(t, ['a', 'b']))));
  assert.deepEqual(Object.fromEntries(topics.map(t => [t.name, t.libraries.map(l => l.library.title).sort()])), Object.fromEntries(Object.entries(want).map(([k, v]) => [k, [...v].sort()])));
  assert.equal(topics[0].count, topics[0].libraries.length * 2);
});
await test('a plural finds the single thing, and short words are left as they are', () => {
  const all = [lib('Biology', ['Cell', 'Gas exchange', 'Mass'])], names = q => m.searchFigures(all, q).map(f => f.name);
  assert.deepEqual([names('cells'), names('gas'), names('mass'), names('biologys cell')], [['Cell'], ['Gas exchange'], ['Mass'], ['Cell']]);
});
await test('recently used figures: newest first, once each, at most eight, and safe with damaged storage', () => {
  const a = lib('A', Array.from({ length: 12 }, (_, i) => `a${i + 1}`)), hit = index => ({ library: a, index, name: a.names[index - 1] });
  for (const i of [1, 2, 3, 1]) m.rememberFigure(hit(i));
  assert.deepEqual(m.recentFigures([a]).map(f => f.name), ['a1', 'a3', 'a2']);
  for (let i = 1; i <= 12; i++) m.rememberFigure(hit(i));
  assert.equal(m.recentFigures([a]).length, 8);
  assert.deepEqual(m.recentFigures([]), []);
  for (const bad of ['{', '{}', '[1,null,["a","x"],["a",99]]']) { store.set('pdfy.recentFigures', bad); assert.deepEqual(m.recentFigures([a]), []); }
  m.rememberFigure(hit(2));
  assert.deepEqual(m.recentFigures([a]).map(f => f.name), ['a2']);
  store.clear();
});
await test('arrow keys follow the rows seen, even after a short row', () => {
  const at = (row, col) => ({ offsetTop: row * 100, offsetLeft: col * 100 }), tiles = [at(0, 0), at(0, 1), at(1, 0), at(1, 1), at(1, 2), at(2, 0)];
  const go = (i, key) => m.nextTile(tiles, i, key);
  assert.deepEqual([go(1, 'ArrowDown'), go(4, 'ArrowUp'), go(4, 'ArrowDown'), go(5, 'ArrowDown'), go(0, 'ArrowUp'), go(0, 'ArrowLeft'), go(5, 'ArrowRight')], [3, 1, 5, 5, -1, -1, 5]);
});

console.log('The Figures window');
const rect = { type: 'rectangle', x: 0, y: 0, width: 100, height: 50, strokeWidth: 2 };
const entry = (id, title, names) => ({ id, title, file: `${id}.json`, count: names.length, names });
const files = { 'index.json': [entry('bio', 'Biology', ['Cell', 'Leaf']), entry('chem', 'Organic Chemistry Basics', ['Benzene']), entry('net', 'Network Elements', ['Router'])] };
for (const id of ['bio', 'chem', 'net']) files[`${id}.json`] = { library: [[rect], [rect]] };
let offline = true;
globalThis.fetch = async url => offline ? new Response('', { status: 404 }) : new Response(JSON.stringify(files[url.split('/').at(-1)]));

const paper = { id: 'p1', view: [0, 0, 600, 800], crop: null, baseRotate: 0, rotate: 0, annots: [], removed: [], sized: true };
const session = { name: 'Notes.pdf', pages: [paper], added: [], addAnnots(_, annots) { this.added.push(...annots); } };
const fakeApp = {
  session, sessions: [session], preferredStyle: () => 'gemini', authorName: () => 'Me', tools: { useReadingTool() {} }, onSelection() {},
  viewer: { pasteTarget: () => ({ page: paper, point: [300, 400] }), views: new Map([['p1', {}]]), extra: new Set(), select(_, id) { this.extra.clear(); this.selected = id; }, drawSelection() {}, selectedAnnots: () => null },
};
const show = async spot => { const done = m.openFigures(fakeApp, spot); await tick(5); return { done, win: document.body.querySelector('.fig-dialog') }; };
const names = win => win.querySelectorAll('.fig-name').map(n => n.textContent);
const rows = win => win.querySelectorAll('.fig-lib').map(r => r.textContent);
const pick = (win, text) => { const b = win.querySelectorAll('.fig-lib').find(r => r.textContent.startsWith(text)); b.focus(); b.click(); };

await test('missing libraries are explained in the window, and Try again loads them', async () => {
  const { done, win } = await show();
  assert.match(win.querySelector('.fig-empty').textContent, /not installed/);
  offline = false;
  win.querySelector('.fig-empty').querySelector('.btn').click();
  assert.equal(document.activeElement, win.querySelector('.fig-search'));
  await until(() => names(win).length);
  assert.deepEqual(names(win), ['Cell', 'Leaf', 'Benzene', 'Router']);
  assert.deepEqual(rows(win), ['All figures4', 'Science and medicine3', 'Cloud and networks1']);
  press('Escape');
  await done;
});
await test('a topic opens its libraries, keeps the keyboard, and gives way when a search finds nothing in it', async () => {
  const { done, win } = await show(), box = win.querySelector('.fig-search');
  pick(win, 'Science');
  assert.deepEqual([names(win), rows(win).length], [['Cell', 'Leaf', 'Benzene'], 5]);
  assert.match(document.activeElement.textContent, /^Science/);
  press('ArrowDown'); document.activeElement.click();
  assert.deepEqual(names(win), ['Cell', 'Leaf']);
  type(box, 'router');
  assert.deepEqual([names(win), rows(win)[0]], [['Router'], 'All figures1']);
  type(box, 'xyz');
  assert.match(win.querySelector('.fig-empty').textContent, /No figure matches “xyz”/);
  type(box, '');
  press('Escape');
  await done;
});
await test('a figure that cannot be drawn is greyed out, and the arrow keys pass over it', async () => {
  files['chem.json'] = { library: [[], [rect]] };
  files['index.json'][1] = entry('chem', 'Organic Chemistry Basics', ['Benzene', 'Ethanol']);
  const fresh = await import('data:text/javascript;base64,' + Buffer.from(made.outputFiles[0].contents).toString('base64') + '#fresh');
  const done = fresh.openFigures(fakeApp);
  const win = document.body.querySelector('.fig-dialog');
  await until(() => win.querySelectorAll('.fig-tile').some(t => t.disabled));
  const tiles = win.querySelectorAll('.fig-tile');
  assert.deepEqual(tiles.filter(t => t.disabled).map(t => t.querySelector('.fig-name').textContent), ['Benzene']);
  tiles[1].focus();
  press('ArrowRight');
  assert.match(document.activeElement.textContent, /^Ethanol/);
  press('Escape');
  await done;
  files['chem.json'] = { library: [[rect], [rect]] };
  files['index.json'][1] = entry('chem', 'Organic Chemistry Basics', ['Benzene']);
});
await test('Enter adds the best match where you clicked, and it comes first next time', async () => {
  const { done, win } = await show({ page: paper, point: [150, 600] });
  assert.match(win.querySelector('.fig-hint').textContent, /where you clicked on page 1/);
  type(win.querySelector('.fig-search'), 'cells');
  press('Enter');
  await done;
  await until(() => fakeApp.viewer.selected);
  const [annot] = session.added;
  assert.deepEqual([annot.kind, annot.name, (annot.rect[0] + annot.rect[2]) / 2, (annot.rect[1] + annot.rect[3]) / 2, fakeApp.viewer.selected], ['rect', 'Cell', 150, 600, annot.id]);
  const again = await show(), box = again.win.querySelector('.fig-search');
  assert.deepEqual([box.value, box.selected], ['cells', true]);
  type(box, '');
  assert.deepEqual(again.win.querySelectorAll('.fig-title').map(t => t.textContent), ['Recently used', 'All figures']);
  assert.deepEqual(names(again.win), ['Cell', 'Cell', 'Leaf', 'Benzene', 'Router']);
  press('Escape');
  await again.done;
});
await test('a figure can be added as one picture instead, and the choice is kept', async () => {
  session.added.length = 0;
  const { done, win } = await show(), choice = () => win.querySelectorAll('.seg-btn').map(b => [b.textContent, b.getAttribute('aria-pressed')]);
  assert.deepEqual(choice(), [['Shapes', 'true'], ['Picture', 'false']]);
  win.querySelectorAll('.seg-btn')[1].click();
  assert.deepEqual(choice(), [['Shapes', 'false'], ['Picture', 'true']]);
  win.querySelector('.fig-tile').click();
  await done;
  assert.deepEqual(session.added.map(a => [a.kind, a.contents]), [['image', 'Cell']]);
  const again = await show();
  again.win.querySelectorAll('.seg-btn')[0].click();
  press('Escape');
  await again.done;
});
await test('what was copied in Excalidraw can be pasted in the window, and comes in as one selected group', async () => {
  session.added.length = 0;
  const { done, win } = await show(), text = JSON.stringify({ type: 'excalidraw/clipboard', elements: [{ ...rect, id: 'a' }, { ...rect, id: 'b', type: 'ellipse', x: 200 }] });
  let stopped = 0;
  const paste = words => win.fire('paste', { clipboardData: { getData: () => words }, preventDefault() { stopped++; }, stopPropagation() { stopped++; } });
  paste('just words');
  assert.equal(stopped, 0);
  paste(text);
  assert.equal(stopped, 2);
  await done;
  const [a, b] = session.added;
  assert.deepEqual([a.kind, b.kind, a.groups.length, a.groups[0]], ['rect', 'ellipse', 1, b.groups[0]]);
  await until(() => fakeApp.viewer.selected === a.id);
  assert.deepEqual([...fakeApp.viewer.extra], [b.id]);
});

finish();
