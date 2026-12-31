// CLI tests for arranging the toolbars, by hand and by the connector, and for the eyedropper. No browser: the
// real code runs on a small stand-in for the page, with the real list of commands taken from app.ts.
import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { document, finish, press, store, test, type } from './fixtures/page.mjs';

const source = (await readFile('src/app.ts', 'utf8')).replaceAll('\r\n', '\n'), at = source.indexOf('  private defineCommands()');
const commands = source.slice(at, source.indexOf('\n  }\n', at) + 4).replace('private ', '');
const made = await build({
  stdin: {
    resolveDir: process.cwd(), loader: 'ts', contents: `
      import { STACK_MOVES } from './src/core/stack.ts';
      import { actionSections, addSearchWords, everyTool, insertSections } from './src/ui/menus.ts';
      const TOOL_HINTS = {}, REST_TOOL = 'hand', UI_THEMES = [{ id: 'paper', name: 'Paper' }], currentUiTheme = () => 'paper', applyUiTheme = () => {};
      const nothing = () => {}, showFigures = nothing, showRescale = nothing, showAddSpace = nothing, showPageVideo = nothing, present = nothing, pickFromScreen = nothing;
      class Commands { ${commands} }
      export const define = host => Commands.prototype.defineCommands.call(host);
      export * from './src/ui/menus.ts';
      export * from './src/ui/toolbarEditor.ts';
      export { findCommands, showDropdown, ToolRow } from './src/ui/chrome.ts';
      export { pickFromScreen } from './src/ui/colorpicker.ts';
      export { getSettings } from './src/core/settings.ts';`,
  },
  bundle: true, write: false, format: 'esm', platform: 'node', logLevel: 'error',
});
const m = await import('data:text/javascript;base64,' + Buffer.from(made.outputFiles[0].contents).toString('base64'));

const app = {
  mode: 'edit', session: {}, reading: 'normal', splitView: false, split: {}, speech: { on: false }, study: { lookupOn: false }, panels: { active: null }, pageEditor: { isOpen: false }, showPage() {},
  viewer: { selection: null, layout: 'continuous' }, tools: { tool: 'hand' }, isBookmarked: () => false, setMode(mode) { this.mode = mode; this.drawn = (this.drawn ?? 0) + 1; }, settingsDialog(section) { this.section = section; },
};
const C = app.cmd = m.define(app);
const names = list => list.map(c => (typeof c === 'string' ? c : c.id));
const left = mode => names(m.toolbar(C, mode).left);
const fresh = (name, fn) => test(name, async () => { store.clear(); app.mode = 'edit'; document.body.replaceChildren(); await fn(); });

console.log('Saved toolbars');
await fresh('nothing changes until you arrange something', () => {
  assert.deepEqual(left('view'), ['open', 'save', 'saveAs', 'print', '|', 'actions', '|', 'pan']);
  assert.deepEqual(left('edit').slice(0, 7), ['closeMode', 'actions', 'Move', 'pan', 'Mark up', 'sticky', 'highlight']);
  assert.deepEqual(names(m.toolbar(C, 'edit').right).slice(-2), ['undo', 'redo']);
  m.saveToolbar(C, 'edit', m.toolbarIds(C, 'edit'));
  assert.equal(m.getSettings().toolbars.edit, undefined, 'the usual toolbar is not kept as your own');
});
await fresh('an arranged toolbar comes back in the same order, and the other one is left alone', () => {
  m.saveToolbar(C, 'edit', ['closeMode', 'actions', '|Mine', 'ink', 'save', '>', 'undo']);
  assert.deepEqual([left('edit'), names(m.toolbar(C, 'edit').right)], [['closeMode', 'actions', 'Mine', 'ink', 'save'], ['undo']]);
  assert.equal(left('view').length, 8);
  m.saveToolbar(C, 'edit', null);
  assert.equal(m.getSettings().toolbars.edit, undefined);
  assert.ok(left('edit').length > 20);
});
await fresh('unknown and repeated commands are dropped, and the ways to other tools always stay', () => {
  assert.deepEqual(m.cleanToolbar(C, 'edit', ['ink', 'nonsense', 'constructor', 7, null, 'ink', '|  My   tools ', '>', '>']), ['closeMode', 'actions', 'ink', '|My   tools', '>']);
  assert.deepEqual(m.cleanToolbar(C, 'view', ['closeMode', 'print']), ['actions', 'print', '>', 'editMode', 'moreMenu']);
  assert.equal(m.cleanToolbar(C, 'edit', [`|${'x'.repeat(99)}`])[2].length, 41);
  for (const bad of ['"ink"', '{"edit":"ink"}', '{"edit":{"0":"ink"}}', 'null']) {
    store.set('pdfy.settings', `{"toolbars":${bad}}`);
    assert.ok(left('edit').length > 20, `${bad} breaks the toolbar`);
  }
});

console.log('Favourites');
await fresh('the first favourite starts a group beside Actions, and the next ones join it', () => {
  const ids = m.withFavourite(m.toolbarIds(C, 'edit'), 'ink');
  assert.deepEqual(ids.slice(0, 5), ['closeMode', 'actions', '|Favourites', 'ink', '|Move']);
  assert.equal(ids.filter(id => id === 'ink').length, 1, 'it moves there from its usual place');
  assert.deepEqual(m.withFavourite(ids, 'merge').slice(2, 6), ['|Favourites', 'ink', 'merge', '|Move']);
  assert.deepEqual(m.withFavourite(['actions', '>', 'undo'], 'merge'), ['actions', '|Favourites', 'merge', '>', 'undo']);
});
await fresh('a right-click on a tool in a menu adds it, and one on the toolbar takes it off again', () => {
  const hooks = { hasDoc: () => true, keyFor: () => '', arrange: (c, x, y) => m.toolMenu(app, c, x, y) };
  const item = label => document.body.querySelectorAll('.ctx-item').find(b => b.textContent.startsWith(label));
  const button = document.createElement('button');
  document.body.append(button);
  const panel = m.showDropdown(button, { sections: [{ name: 'Whole file', items: [C.merge] }] }, hooks);
  panel.querySelector('.dd-item').fire('contextmenu', { clientX: 1, clientY: 2 });
  assert.ok(item('Take off').disabled);
  item('Add to Favourites on the Edit toolbar').click();
  assert.ok(left('edit').includes('merge') && app.drawn);
  const row = new m.ToolRow(hooks, 'Tools'), l = m.toolbar(C, 'edit');
  document.body.append(row.el);
  row.set(l.left, l.right);
  row.buttonFor(C.merge).fire('contextmenu', { clientX: 1, clientY: 2 });
  item('Take off').click();
  assert.ok(!left('edit').includes('merge'));
  row.buttonFor(C.actions).fire('contextmenu', { clientX: 1, clientY: 2 });
  assert.ok(item('Add').disabled && item('Take off').disabled, 'Actions cannot be taken off');
  item('Arrange toolbars').click();
  assert.equal(app.section, 'toolbars');
});
await fresh('a tool taken off its toolbar is still found by the search, and says so', () => {
  const find = q => m.findCommands(m.everyTool(C, c => ({ ...c, inEdit: true })), q)[0];
  assert.equal(find('highlight').from, 'Edit toolbar');
  m.saveToolbar(C, 'edit', ['ink', 'save']);
  m.saveToolbar(C, 'view', ['print', 'highlight']);
  assert.deepEqual([find('underline').from, find('underline').c.inEdit], ['Not on a toolbar', true]);
  assert.equal(find('polygon').from, 'Shapes', 'so is everything in a menu that was taken off');
  assert.deepEqual([find('save').from, find('save').c.inEdit], ['Edit toolbar', undefined], 'saving does not need Edit');
  for (const c of Object.values(C)) if (!c.menu && c.id !== 'closeMode') assert.ok(m.findCommands([...m.actionSections(C, true), ...m.everyTool(C, x => x)], c.label).length, `${c.label} is lost`);
});

console.log('The page in Settings');
const open = () => {
  const el = m.toolbarSettings(app);
  document.body.replaceChildren(el);
  const list = el.querySelector('.te-list'), rows = () => list.children, row = id => rows()[m.toolbarIds(C, mode()).indexOf(id)];
  const mode = () => el.querySelectorAll('.seg-btn').find(b => b.classList.contains('active')).dataset.mode;
  return { el, list, rows, row, mode, search: el.querySelector('.te-search'), button: text => el.querySelectorAll('.btn').find(b => b.textContent === text) };
};
await fresh('tools are found, added, moved with the keyboard and taken off', () => {
  const p = open();
  assert.ok(p.button('Back to the usual toolbar').disabled);
  type(p.search, 'merge');
  assert.deepEqual(p.el.querySelectorAll('.te-add').map(b => b.querySelector('.te-label').textContent)[0], 'Merge');
  press('Enter');
  assert.deepEqual(left('edit').slice(2, 4), ['Favourites', 'merge']);
  assert.equal(document.activeElement, p.search, 'ready to add another');
  p.row('merge').focus();
  press('ArrowUp', { altKey: true });
  assert.deepEqual([left('edit').slice(1, 4), document.activeElement === p.row('merge')], [['actions', 'merge', 'Favourites'], true]);
  press('Delete');
  assert.ok(!left('edit').includes('merge'));
  p.row('actions').focus();
  press('Delete');
  assert.ok(left('edit').includes('actions') && !p.row('actions').querySelector('button'));
  p.button('Back to the usual toolbar').click();
  assert.equal(m.getSettings().toolbars.edit, undefined);
});
await fresh('rows are dragged to a new place, also past the start of the far end', () => {
  const p = open(), before = m.toolbarIds(C, 'edit');
  const drag = (id, y) => {
    p.rows().forEach((r, i) => { r.getBoundingClientRect = () => ({ top: i * 10, height: 10 }); });
    p.list.fire('dragstart', { target: p.row(id), dataTransfer: { setData() {} } });
    p.list.fire('drop', { clientY: y });
  };
  drag('ink', 1);
  assert.equal(m.toolbarIds(C, 'edit')[0], 'ink');
  drag('ink', 9999);
  assert.deepEqual(m.toolbarIds(C, 'edit'), [...before.filter(id => id !== 'ink'), 'ink']);
  assert.equal(names(m.toolbar(C, 'edit').right).at(-1), 'ink');
});
await fresh('each toolbar has its own list, and groups are added and named', () => {
  const p = open();
  p.el.querySelector('[data-mode="view"]').click();
  assert.equal(p.rows().length, m.toolbarIds(C, 'view').length);
  p.button('New group').click();
  const box = p.row('|New group').querySelector('.te-name');
  type(box, 'Reading');
  assert.deepEqual([left('view').at(-1), left('edit').includes('Reading')], ['Reading', false]);
  assert.ok(box.isConnected, 'the box stays while typing');
});

console.log('The connector');
await fresh('it reads both toolbars and every command, and arranges them', () => {
  const bars = m.toolbarControl(app), now = bars.read();
  assert.ok(now.edit.includes('ink') && now.read.includes('open') && now.commands.some(c => c.id === 'merge' && c.name === 'Merge'));
  assert.deepEqual(bars.change({ toolbar: 'read', add: ['merge', 'split'] }).read.slice(6, 9), ['|Favourites', 'merge', 'split']);
  assert.ok(!bars.change({ toolbar: 'read', remove: ['merge'] }).read.includes('merge'));
  assert.deepEqual(bars.change({ toolbar: 'edit', items: ['ink', '|', 'marker', '>', 'undo'] }).edit, ['closeMode', 'actions', 'ink', '|', 'marker', '>', 'undo']);
  assert.deepEqual(bars.change({ toolbar: 'edit', reset: true }).edit, now.edit);
});
await fresh('it reads and moves the bar for what is chosen, and reset puts it back in the title bar', () => {
  const bars = m.toolbarControl(app);
  assert.equal(bars.read().selection_position, 'title');
  assert.equal(bars.change({ toolbar: 'selection', position: 'bottom' }).selection_position, 'bottom');
  assert.equal(JSON.parse(store.get('pdfy.settings')).styleBar, 'bottom', 'kept on this computer');
  assert.equal(bars.change({ toolbar: 'selection', reset: true }).selection_position, 'title');
});
await fresh('it refuses what does not make sense, and changes nothing then', () => {
  const { change } = m.toolbarControl(app);
  for (const [request, message] of [[{ toolbar: 'top', reset: true }, /read, edit or selection/], [{ toolbar: 'edit', position: 'title' }, /goes with the selection/],
    [{ toolbar: 'selection' }, /position or reset/], [{ toolbar: 'selection', position: 'left' }, /one of title, tabs, bottom, floating/], [{ toolbar: 'selection', position: 'toString' }, /one of/], [{ toolbar: 'selection', add: ['ink'] }, /takes only position/], [{ toolbar: 'edit' }, /Give items/], [{ toolbar: 'edit', add: 'ink' }, /list/], [{ toolbar: 'edit', add: ['nope'] }, /"nope" is not a command/],
    [{ toolbar: 'read', add: ['closeMode'] }, /not a command/], [{ toolbar: 'edit', add: ['|'] }, /not a command/], [{ toolbar: 'edit', remove: ['actions'], reset: true }, /cannot be taken off/]]) assert.throws(() => change(request), message);
  assert.equal(store.size, 0);
});

console.log('The eyedropper');
await fresh('it gives the colour picked and remembers it, and null when cancelled', async () => {
  await assert.rejects(m.pickFromScreen(), /cannot be read/);
  globalThis.EyeDropper = class { async open() { return { sRGBHex: '#1A56DB' }; } };
  assert.equal(await m.pickFromScreen(), '#1a56db');
  assert.deepEqual(JSON.parse(store.get('pdfy.colourRecent')), ['#1a56db']);
  globalThis.EyeDropper = class { async open() { throw new Error('AbortError'); } };
  assert.equal(await m.pickFromScreen(), null);
  delete globalThis.EyeDropper;
});

finish();
