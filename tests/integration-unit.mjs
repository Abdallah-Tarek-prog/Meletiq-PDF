// CLI tests for how app.ts uses the parts made for it: copies, copied pages, locked objects, the right-click
// menu, keys, the eyedropper, and Excalidraw drawings that are pasted, dropped or opened. No browser: those
// methods are taken from app.ts and run with the real document model on a small stand-in for the page.
import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { document, finish, store, test, tick } from './fixtures/page.mjs';

const source = (await readFile('src/app.ts', 'utf8')).replaceAll('\r\n', '\n');
const method = name => { const at = source.search(new RegExp(`\\n  (private )?(async )?${name}\\(`)) + 1; assert.ok(at, name); return source.slice(at, source.indexOf('\n  }\n', at) + 4); };
const METHODS = ['pasteClip', 'deleteSelection', 'duplicatePages', 'togetherItems', 'arrangeItems', 'tagSelection', 'pickColour', 'openFile', 'onPaste', 'runShortcut'];
const made = await build({
  stdin: {
    resolveDir: process.cwd(), loader: 'ts', contents: `
      import { annotBounds } from './src/core/geometry.ts';
      import { placeBox, toPdf, toScreen, uid, viewportFor } from './src/core/model.ts';
      import { cloneAnnots, scaleObject } from './src/core/objects.ts';
      import { canStack } from './src/core/stack.ts';
      import { ARRANGE } from './src/view/diagram.ts';
      import { keyLabel } from './src/ui/shortcuts.ts';
      import { changeDetails } from './src/ui/layerlist.ts';
      import { openExcalidraw, pasteExcalidraw } from './src/ui/figureFiles.ts';
      const said = [], toast = text => said.push(text), reportError = (what, err) => { throw err; }, present = async () => { said.push('present'); };
      let picked = null;
      const pickFromScreen = async () => picked, pick = colour => { picked = colour; }, REST_TOOL = 'hand', isHeic = () => false, isDicom = () => false, locateFile = async () => ({ ok: false });
      export class App { ${METHODS.map(method).join('\n')} }
      export { said, pick };
      export { Session } from './src/core/session.ts';
      export { match } from './src/ui/shortcuts.ts';
      export { group } from './src/core/objects.ts';`,
  },
  bundle: true, write: false, format: 'esm', platform: 'node', logLevel: 'error',
  plugins: [{ name: 'without-the-window', setup(b) {
    b.onResolve({ filter: /\/(engine|images|widgets)$/ }, args => ({ path: args.path, namespace: 'none' }));
    b.onLoad({ filter: /.*/, namespace: 'none' }, () => ({ contents: 'const none = () => {}; export { none as openPdf, none as assetFromBlob, none as makeImageAnnot, none as loadGhosts, none as renderToCanvas, none as isCancelled };' }));
  } }],
});
const m = await import('data:text/javascript;base64,' + Buffer.from(made.outputFiles[0].contents).toString('base64'));

const obj = (id, kind, rect, more = {}) => ({ id, kind, rect, color: '#112233', opacity: 1, width: 2, ...more });
/** Two joined boxes in one group. */
const pair = () => [obj('a', 'rect', [100, 100, 200, 150], { groups: ['g'] }), obj('b', 'ellipse', [300, 100, 400, 150], { groups: ['g'], angle: 30 }),
  obj('l', 'arrow', [201, 125, 299, 125], { pts: [201, 125, 299, 125], groups: ['g'], binds: { start: { id: 'a', at: [1, 0.5], gap: 0 }, end: { id: 'b', at: [0, 0.5], gap: 0 } } })];

function open(annots = pair(), chosen = []) {
  m.said.length = 0; store.clear(); document.body.replaceChildren();
  const app = new m.App(), session = new m.Session('App.pdf'), page = session.blankPage(600, 600);
  session.pages = [page];
  page.annots = annots;
  const selected = () => page.annots.filter(a => app.now.includes(a.id));
  Object.assign(app, {
    session, sessions: [session], now: chosen, pages: [page], selections: 0,
    selectedPages: () => app.pages, onSelection() { this.selections++; }, pasteSpot: () => (app.session ? { session: app.session, page, point: [300, 300] } : null), pasteText(text) { this.typed = text; },
    applyStyle: async patch => { app.applied = patch; }, authorName: () => 'Me', preferredStyle: () => 'gemini', openPdfBlob: async (_, name) => { app.pdf = name; },
    newDocument: () => { app.session = session; return session; },
    viewer: {
      current: 0, views: new Map([[page.id, {}]]), extra: new Set(), get selection() { return app.now[0] ? { pageId: page.id, annotId: app.now[0] } : null; },
      selectedAnnots: () => (selected().length ? { page, annots: selected() } : null), select(_, id) { app.now = id ? [id] : []; this.extra.clear(); }, choose(_, ids) { app.now = ids; }, drawSelection() {},
    },
    tools: { tool: 'hand', did: [], drawingTool: () => app.tools.tool !== 'hand', useReadingTool() {}, group() { this.did.push('group'); }, ungroup() { this.did.push('ungroup'); }, straightenUp() { this.did.push('upright'); }, arrange(how) { this.did.push(how); },
      together: () => ({ align: true, space: false, group: false, ungroup: true }), angle: () => ({ now: 30 }) },
  });
  return { app, session, page, get: id => page.annots.find(a => a.id === id) };
}
const paste = text => ({ target: { closest: () => null }, preventDefault() { this.stopped = true; }, clipboardData: { files: [], getData: type => (type === 'text/plain' ? text : '') } });
const drawing = JSON.stringify({ type: 'excalidraw/clipboard', elements: [{ type: 'rectangle', id: 'r', x: 0, y: 0, width: 100, height: 60 }, { type: 'ellipse', id: 'e', x: 200, y: 0, width: 80, height: 60 }] });

console.log('Copies');
await test('pasted objects are a group of their own, joined to each other, turned the same and all chosen', () => {
  const { app, session, page } = open();
  app.clip = { annots: [...page.annots], pageId: page.id };
  app.pasteClip();
  const copies = page.annots.slice(3), [a, b, l] = copies;
  assert.equal(new Set(page.annots.map(x => x.id)).size, 6);
  assert.deepEqual([l.binds.start.id, l.binds.end.id, b.angle], [a.id, b.id, 30]);
  assert.ok(a.groups[0] !== 'g' && copies.every(c => c.groups[0] === a.groups[0]));
  assert.deepEqual(app.now, copies.map(c => c.id));
  assert.equal(Math.round((copies[0].rect[2] - copies[0].rect[0]) * 100), 10000, 'the same size');
  session.undo();
  assert.equal(page.annots.length, 3);
});
await test('a duplicated page has everything on it, with groups and joined arrows of its own', () => {
  const { app, session, page } = open([...pair(), obj('f', 'rect', [10, 10, 50, 50], { ghost: true, importedFrom: '9R' })]);
  app.duplicatePages();
  const copy = session.pages[1], [a, b, l, f] = copy.annots;
  assert.deepEqual([copy.annots.length, l.binds.start.id === a.id, l.binds.end.id === b.id, f.importedFrom, f.ghost], [4, true, true, '9R', true]);
  assert.ok(copy.annots.every(x => !page.annots.some(y => y.id === x.id)) && a.groups[0] !== 'g');
});

console.log('Locked, hidden and grouped');
await test('Delete leaves locked objects, says so, and deletes the rest in one step', () => {
  const { app, session, page, get } = open([...pair(), obj('k', 'rect', [10, 10, 50, 50], { locked: true })], ['a', 'b', 'k']);
  app.deleteSelection();
  assert.deepEqual([page.annots.map(x => x.id), get('l').binds, m.said.length], [['l', 'k'], undefined, 1]);
  session.undo();
  assert.deepEqual([page.annots.length, get('l').binds.start.id], [4, 'a'], 'one undo brings them back, joined');
  app.now = ['k']; app.deleteSelection();
  assert.deepEqual([page.annots.length, app.now], [4, ['k']]);
});
await test('the right-click menu offers only what does something, and lock and hide are single undo steps', () => {
  const { app, session, get } = open(pair(), ['a', 'b', 'l']), items = app.togetherItems(session.pages[0].annots), run = label => items.find(i => i.label === label).run();
  assert.deepEqual(items.map(i => i.label), ['Ungroup', 'Put upright', 'Lock', 'Hide']);
  run('Ungroup'); run('Put upright');
  assert.deepEqual(app.tools.did, ['ungroup', 'upright']);
  run('Lock');
  assert.ok(['a', 'b', 'l'].every(id => get(id).locked));
  session.undo();
  run('Hide');
  assert.deepEqual([get('a').hidden, app.now], [true, []]);
  session.undo();
  assert.equal(get('a').hidden, undefined);
  assert.deepEqual(app.arrangeItems().filter(i => i.disabled).map(i => i.label), ['Space evenly across', 'Space evenly down']);
});
await test('the keys for grouping and presenting do that', async () => {
  const { app } = open(pair(), ['a']), key = (code, more) => m.match({ code, key: '', ctrlKey: false, altKey: false, shiftKey: false, ...more })?.id;
  assert.deepEqual([key('KeyG', { ctrlKey: true, altKey: true }), key('KeyG', { ctrlKey: true, altKey: true, shiftKey: true }), key('F5', { key: 'F5' }), key('KeyG', { ctrlKey: true })], ['group', 'ungroup', 'present', 'go-to-page']);
  for (const id of ['group', 'ungroup', 'present']) app.runShortcut(id);
  assert.deepEqual([app.tools.did, m.said], [['group', 'ungroup'], ['present']]);
});
await test('a colour from the screen goes to what is chosen or the tool in hand, or waits in the picker', async () => {
  const { app } = open(pair(), ['a']);
  await app.pickColour();
  assert.equal(app.applied, undefined, 'cancelled');
  m.pick('#1a56db');
  await app.pickColour();
  assert.deepEqual(app.applied, { color: '#1a56db' });
  app.applied = undefined; app.now = [];
  await app.pickColour();
  assert.deepEqual([app.applied, m.said.length], [undefined, 1]);
  app.tools.tool = 'text';
  await app.pickColour();
  assert.deepEqual(app.applied, { color: '#1a56db', textColor: '#1a56db' });
});

console.log('Excalidraw');
await test('what was copied in Excalidraw is pasted on the page as shapes, and other text as before', async () => {
  const { app, page } = open([]), event = paste(drawing);
  await app.onPaste(event);
  assert.ok(event.stopped);
  assert.deepEqual(page.annots.map(a => a.kind), ['rect', 'ellipse']);
  assert.equal(page.annots[0].groups.at(-1), page.annots[1].groups.at(-1), 'one group');
  assert.equal(app.typed, undefined);
  await app.onPaste(paste('{"just": "text"}'));
  assert.deepEqual([page.annots.length, app.typed], [2, '{"just": "text"}']);
});
await test('a drawing dropped or opened goes on the page, also when no document was open', async () => {
  for (const none of [false, true]) {
    const { app, session, page } = open([]);
    if (none) app.session = null;
    await app.openFile(new File([drawing.replace('excalidraw/clipboard', 'excalidraw')], 'Heart-cycle.excalidraw'));
    assert.deepEqual([page.annots.length, session.undoLabel, app.pdf], [2, 'Insert drawing', undefined]);
    session.undo();
    assert.equal(page.annots.length, 0);
  }
  await tick(5);
});
await test('a damaged drawing is refused with a reason and adds nothing, and a PDF still opens as one', async () => {
  const { app, page } = open([]);
  await assert.rejects(app.openFile(new File(['not a drawing'], 'x.excalidraw')), Error);
  assert.equal(page.annots.length, 0);
  await app.openFile(new File(['%PDF'], 'Notes.pdf'));
  assert.equal(app.pdf, 'Notes.pdf');
});
finish();
