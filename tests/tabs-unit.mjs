// CLI tests for the two arrows left of the open files. No browser: the real arrows and the real tab code
// cut from app.ts run on the small stand-in for the page, with the widths and scrolling worked out here.
import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { document, Element, finish, test, tick } from './fixtures/page.mjs';

// ---- The real code ----

const app = (await readFile('src/app.ts', 'utf8')).replaceAll('\r\n', '\n');
const method = name => {
  const at = app.search(new RegExp(`^  (?:private )?${name}\\(`, 'm'));
  assert.ok(at >= 0, `app.ts has no ${name}`);
  return app.slice(at, app.indexOf('\n  }\n', at) + 5);
};
const methods = ['stepTab', 'makeTabs', 'drawTabs', 'drawPaneTabs', 'clearTabDrop', 'tabDropIndex', 'dragTabOver', 'dropTab', 'moveTab', 'updateTabOrder', 'keepCollectionTabsTogether', 'activate'];
const made = await build({
  stdin: {
    resolveDir: process.cwd(), loader: 'ts', contents: `
      import { clear, h, icon, reportError, safe } from './src/ui/dom.ts';
      const updateCollection = async () => {}, closeWordLayer = () => {}, closeDictionary = closeWordLayer, closeVoicePlayer = closeWordLayer, closeVideoPlayer = closeWordLayer;
      export class Tabs { ${methods.map(method).join('\n')} }
      export { TabArrows } from './src/ui/tabArrows.ts';
      export { match } from './src/ui/shortcuts.ts';`,
  },
  bundle: true, write: false, format: 'esm', platform: 'node', logLevel: 'error',
});
const { match, TabArrows, Tabs } = await import('data:text/javascript;base64,' + Buffer.from(made.outputFiles[0].contents).toString('base64'));

// ---- Widths and scrolling ----

const HOME = 30, ARROWS = 62, ADD = 40, TAB = 100, TOGGLE = 60;
const setAttribute = Element.prototype.setAttribute;
Element.prototype.setAttribute = function (k, v) { setAttribute.call(this, k, v); if (k === 'data-session-id') this.dataset.sessionId = String(v); };
const box = (left, width) => ({ left, right: left + width, top: 0, bottom: 30, width, height: 30 });
const observers = new Map();
globalThis.ResizeObserver = class { constructor(fn) { this.fn = fn; } observe(el) { observers.set(el, this.fn); } disconnect() {} };

/** A tab bar of a given width: Home, the arrows when shown, the strip of files, then the add button. */
function lay(tabs, arrows, bar) {
  let scroll = 0, seen = null;
  const left = () => HOME + (arrows.el.hidden ? 0 : ARROWS), width = () => Math.max(0, bar.width - left() - ADD);
  const parts = () => tabs.querySelectorAll('.tab-group-toggle, .doc-tab');
  const wide = el => el.classList.contains('doc-tab') ? (el.closest('.collapsed') ? 0 : TAB) : TOGGLE;
  const content = () => parts().reduce((n, el) => n + wide(el), 0), end = () => Math.max(0, content() - width());
  const at = el => { const all = parts(); return all.slice(0, all.indexOf(el)).reduce((n, k) => n + wide(k), 0); };
  Object.defineProperties(tabs, {
    clientWidth: { get: width }, scrollWidth: { get: () => Math.max(width(), content()) },
    scrollLeft: { get: () => scroll = Math.min(scroll, end()), set: v => { const to = Math.max(0, Math.min(end(), v)); if (to !== scroll) { scroll = to; queueMicrotask(() => tabs.fire('scroll')); } } },
  });
  tabs.getBoundingClientRect = () => box(left(), width());
  tabs.scrollBy = ({ left: by }) => { tabs.scrollLeft += by; };
  tabs.place = el => { const w = wide(el); return w ? box(left() + at(el) - tabs.scrollLeft, w) : box(0, 0); };
  tabs.show = el => {
    const w = wide(el), x = at(el); if (!w) return;
    if (x < tabs.scrollLeft) tabs.scrollLeft = x; else if (x + w > tabs.scrollLeft + width()) tabs.scrollLeft = x + w - width();
  };
  arrows.el.getBoundingClientRect = () => arrows.el.hidden ? box(0, 0) : box(HOME, ARROWS);
  /** What the browser does between frames. Arrows that flick on and off would never come to rest. */
  bar.rest = async () => {
    for (let i = 0; i < 6; i++) { await tick(); if (width() === seen) return; seen = width(); observers.get(tabs)(); }
    throw new Error('The arrows never came to rest');
  };
}
Element.prototype.getBoundingClientRect = function () { return this.closest('.doc-tabs')?.place(this) ?? box(0, 0); };
Element.prototype.scrollIntoView = function () { this.closest('.doc-tabs').show(this); };

// ---- An app with some files open ----

const nothing = () => {}, stub = new Proxy({}, { get: () => nothing });
function start(count, width, side = '') {
  const t = new Tabs(), bar = { width };
  Object.assign(t, {
    sessions: [], paneOf: new Map(), tabGroups: new Map(), panes: [], activePane: 0, session: null, recentTabs: [], tabOrder: 0, nextTabOrder: 0, home: stub, tools: stub, panels: stub, pageEditor: stub, imageBar: stub,
    viewer: { attach: nothing, scale: 1 }, zoomInput: {}, scheduleWorkspace: nothing, endTabCycle: nothing, hideHome: nothing, stopReading: nothing, drawStart: nothing, rememberOpenTabs: async () => {}, refresh() { this.drawTabs(); },
  });
  const tabs = t.tabsEl = t.makeTabs(), arrows = new TabArrows(tabs, side);
  const header = new Element('div'); header.className = 'pane-tabbar'; header.append(arrows.el, tabs); document.body.replaceChildren(header);
  t.panes.push({ tabs, arrows, session: null });
  lay(tabs, arrows, bar);
  const [back, next] = arrows.el.children;
  const ui = {
    t, bar, tabs, arrows, back, next,
    open: async name => { const s = { id: name, name, dirty: false }; t.sessions.push(s); t.activate(s); await bar.rest(); return s; },
    close: async name => {
      const at = t.sessions.findIndex(s => s.id === name), [gone] = t.sessions.splice(at, 1);
      if (gone === t.session) t.activate(t.sessions[Math.min(at, t.sessions.length - 1)] ?? null); else t.drawTabs();
      await bar.rest();
    },
    resize: async to => { bar.width = to; await bar.rest(); },
    press: async arrow => { arrow.click(); await bar.rest(); },
    go: async name => { t.activate(t.sessions.find(s => s.id === name)); await bar.rest(); },
    tab: name => tabs.querySelector(`[data-session-id="${name}"]`),
    seen: name => { const r = ui.tab(name).getBoundingClientRect(), s = tabs.getBoundingClientRect(); return r.width > 0 && r.left >= s.left && r.right <= s.right; },
    order: () => t.sessions.map(s => s.id).join(''),
  };
  return (async () => { for (const name of 'abcdefghijklmnopqrstuvwxyz'.slice(0, count)) await ui.open(name); return ui; })();
}
const shown = ui => !ui.arrows.el.hidden;

// ---- Tests ----

await test('there are no arrows while every file fits', async () => {
  const none = await start(0, 600); assert.ok(!shown(none), 'arrows with no file open');
  const ui = await start(5, HOME + ADD + 5 * TAB);
  assert.ok(!shown(ui), 'arrows although all five files fit exactly');
  await ui.open('z'); assert.ok(shown(ui), 'no arrows although a file is hidden');
});

await test('an arrow slides the files along and the open file stays open', async () => {
  const ui = await start(10, 600); await ui.go('a');
  const open = ui.t.session, attached = []; ui.t.viewer.attach = s => attached.push(s);
  assert.ok(ui.seen('a') && !ui.seen('j'));
  await ui.press(ui.next);
  assert.ok(ui.tabs.scrollLeft > 0 && !ui.seen('a'), 'the strip did not move');
  for (let i = 0; i < 5; i++) await ui.press(ui.next);
  assert.ok(ui.seen('j'), 'the last file never came into sight');
  assert.ok(ui.t.session === open && ui.t.panes[0].session === open && !attached.length, 'an arrow changed the open file');
  assert.equal(ui.tab('a').attrs['aria-selected'], 'true');
});

await test('no file is jumped over by a slide', async () => {
  const ui = await start(12, 600), met = new Set(); await ui.go('a');
  const look = () => { for (const s of ui.t.sessions) if (ui.seen(s.id)) met.add(s.id); };
  look(); while (!ui.next.disabled) { await ui.press(ui.next); look(); }
  assert.equal(met.size, 12);
});

await test('each arrow is off at its own end only', async () => {
  const ui = await start(10, 600); await ui.go('a');
  assert.ok(ui.back.disabled && !ui.next.disabled, 'wrong at the start');
  await ui.press(ui.next); assert.ok(!ui.back.disabled && !ui.next.disabled, 'wrong in the middle');
  while (!ui.next.disabled) await ui.press(ui.next);
  assert.ok(!ui.back.disabled && ui.seen('j'), 'wrong at the end');
  while (!ui.back.disabled) await ui.press(ui.back);
  assert.ok(!ui.next.disabled && ui.seen('a'), 'wrong back at the start');
});

await test('making the window wider or narrower shows and hides the arrows, and they always come to rest', async () => {
  const ui = await start(6, 1200); assert.ok(!shown(ui));
  await ui.resize(500); assert.ok(shown(ui)); assert.ok(ui.seen('f'), 'the open file was lost when the window got narrower');
  await ui.resize(1200); assert.ok(!shown(ui)); assert.equal(ui.tabs.scrollLeft, 0);
  // Every width around the point where the files just fit, both ways, with one pixel of give.
  const fits = HOME + ADD + 6 * TAB;
  for (let w = fits - 110; w <= fits + 110; w++) { await ui.resize(w); assert.equal(shown(ui), w <= fits, `growing, ${w}`); }
  for (let w = fits + 110; w >= fits - 110; w--) { await ui.resize(w); assert.equal(shown(ui), w < fits - 1, `shrinking, ${w}`); }
});

await test('a file slid out of sight is left there by a resize or a redraw', async () => {
  const ui = await start(10, 600); await ui.go('a'); await ui.press(ui.next); await ui.press(ui.next);
  const at = ui.tabs.scrollLeft; assert.ok(at > 0);
  ui.t.sessions[0].dirty = true; ui.t.drawTabs(); await ui.bar.rest();
  assert.equal(ui.tabs.scrollLeft, at, 'a redraw undid the slide');
  await ui.resize(590); assert.ok(!ui.seen('a'), 'a resize undid the slide');
});

await test('opening a file and going to a hidden one bring it into sight', async () => {
  const ui = await start(10, 600); assert.ok(ui.seen('j'), 'the newest file is hidden');
  await ui.go('a'); assert.ok(ui.seen('a'));
  await ui.go('f'); assert.ok(ui.seen('f'));
  while (!ui.back.disabled) await ui.press(ui.back);
  assert.ok(!ui.seen('f')); await ui.go('f'); assert.ok(ui.seen('f'), 'going to the file that is already open did not show it');
  await ui.open('z'); assert.ok(ui.seen('z') && ui.next.disabled);
});

await test('closing files keeps the open one in sight and takes the arrows away once all fit', async () => {
  const ui = await start(8, 600); assert.ok(shown(ui));
  await ui.close('h'); assert.ok(ui.t.session.id === 'g' && ui.seen('g'));
  await ui.close('a'); assert.ok(ui.t.session.id === 'g' && ui.seen('g') && shown(ui));
  await ui.close('b'); assert.ok(!shown(ui), 'arrows although the five files left fit'); assert.equal(ui.tabs.scrollLeft, 0);
  for (const s of 'cdefg') await ui.close(s);
  assert.ok(!shown(ui) && ui.t.session === null);
});

await test('a dragged file held over an arrow slides the strip and can be dropped beside a hidden one', async () => {
  const ui = await start(10, 600); await ui.go('a');
  const data = new Map(), dataTransfer = { types: ['application/x-pdfy-tab'], setData: (k, v) => data.set(k, v) }, on = more => ({ dataTransfer, currentTarget: ui.tabs, ...more });
  ui.tab('a').fire('dragstart', { dataTransfer });
  let taken = 0;
  for (let i = 0; i < 80 && !ui.next.disabled; i++) { ui.next.fire('dragover', { dataTransfer, preventDefault: () => taken++ }); await tick(); }
  assert.ok(taken > 0 && ui.seen('j') && ui.t.session.id === 'a', 'the last file never came into sight');
  const x = ui.tab('j').getBoundingClientRect().left + 5;
  ui.tabs.fire('dragover', on({ clientX: x, target: ui.tab('j') })); assert.ok(ui.tab('j').classList.contains('drop-before'));
  ui.tabs.fire('drop', on({ clientX: x, target: ui.tab('j') })); await ui.bar.rest();
  assert.equal(ui.order(), 'bcdefghiaj'); assert.equal(ui.t.session.id, 'a');
  const before = ui.tabs.scrollLeft;
  ui.back.fire('dragover', { dataTransfer: { types: ['Files'] }, preventDefault: () => assert.fail('a file from Windows was taken for a tab') });
  assert.equal(ui.tabs.scrollLeft, before);
});

await test('moving the open file with the keyboard keeps it in sight', async () => {
  const ui = await start(10, 600); await ui.go('a');
  for (let i = 0; i < 9; i++) {
    ui.tab('a').focus(); ui.tab('a').fire('keydown', { target: ui.tab('a'), key: 'ArrowRight', ctrlKey: true, shiftKey: true }); await ui.bar.rest();
    assert.ok(ui.seen('a'), `lost after ${i + 1} moves`);
  }
  assert.equal(ui.order(), 'bcdefghija');
});

await test('a folded group takes less room, and going to a file inside it shows the file', async () => {
  const ui = await start(8, 600), group = { id: 'g', name: 'Week 1', colour: '#888', collapsed: false };
  ui.t.tabGroups.set('g', group); for (const s of ui.t.sessions.slice(0, 5)) s.collectionId = 'g';
  ui.t.drawTabs(); await ui.bar.rest(); assert.ok(shown(ui));
  ui.tabs.querySelector('.tab-group-toggle').click(); await ui.bar.rest();
  assert.ok(group.collapsed && !shown(ui), 'arrows although the folded group fits');
  await ui.go('b'); assert.ok(!group.collapsed && shown(ui) && ui.seen('b'));
});

await test('Ctrl+Page Up and Ctrl+Page Down still go from file to file, around the ends', async () => {
  const key = (key, more) => ({ key, code: key, ctrlKey: true, shiftKey: false, altKey: false, metaKey: false, ...more });
  assert.equal(match(key('PageUp')).id, 'tab-left'); assert.equal(match(key('PageDown')).id, 'tab-right');
  const ui = await start(10, 600); assert.equal(ui.t.session.id, 'j');
  ui.t.stepTab(1); await ui.bar.rest(); assert.ok(ui.t.session.id === 'a' && ui.seen('a'));
  ui.t.stepTab(-1); await ui.bar.rest(); assert.ok(ui.t.session.id === 'j' && ui.seen('j'));
});

await test('the arrows say what they do, and which side of a split view they are for', async () => {
  const ui = await start(1, 600, ' in right pane');
  assert.equal(ui.back.attrs['aria-label'], 'Show the files to the left in right pane'); assert.equal(ui.next.attrs['aria-label'], 'Show the files to the right in right pane');
  assert.match(ui.next.title, /stays open/);
});

finish();
