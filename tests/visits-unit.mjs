// CLI tests for Alt+Left and Alt+Right: the pages read in each document. No browser and no waiting: the real
// trail, the real document model, and the real code cut from viewer.ts and app.ts run on a clock moved by hand.
import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { document, finish, test } from './fixtures/page.mjs';

// ---- The real code ----

const read = async file => (await readFile(file, 'utf8')).replaceAll('\r\n', '\n');
const app = await read('src/app.ts'), viewer = await read('src/view/viewer.ts');
const cut = (text, from, to) => {
  const at = text.indexOf(from), end = text.indexOf(to, at);
  assert.ok(at >= 0 && end > at, `no longer there: ${from.trim()}`);
  return text.slice(at, end);
};
const method = name => {
  const at = app.search(new RegExp(`^  (?:private )?${name}\\(`, 'm'));
  assert.ok(at >= 0, `app.ts has no ${name}`);
  return app.slice(at, app.indexOf('\n  }\n', at) + 5);
};
const made = await build({
  stdin: {
    resolveDir: process.cwd(), loader: 'ts', contents: `
      import { ReadClock, type Visit } from './src/core/visits.ts';
      import { match } from './src/ui/shortcuts.ts';
      const safe = fn => fn, GAP = 14, SCROLL_WINDOW = 4_000_000;
      let presentingNow = false;
      const presenting = () => presentingNow;
      export const told = { times: 0 };
      const pageVideoInView = () => { told.times++; };
      export const present = on => { presentingNow = on; };
      /** Pages under one another (or one at a time), a screen 800 high, and the real choice of page and history. */
      export class Viewer {
        session = null; current = 0; rows = []; rowOf = []; scale = 1; layout = 'continuous'; fit = 'none';
        originY = 0; totalHeight = 0; zoomPreview = null; hooks = {}; scroller = { clientHeight: 800, scrollTop: 0 };
        relayout() {
          let y = GAP;
          this.rows = this.session.pages.map((p, index) => { const h = p.view[3] * this.scale, row = { y: this.layout === 'single' ? GAP : y, h, pages: [{ index }] }; y += h + GAP; return row; });
          this.rowOf = this.rows.map((_, i) => i);
          this.totalHeight = this.layout === 'single' ? this.rows[this.current].h + 2 * GAP : y;
        }
        schedule() { this.update(); }
        finishZoom() {}
        scroll(y) { this.setLogicalTop(y); this.update(); }
        show(session) { this.landed = null; this.session = session; this.current = 0; if (session) { this.relayout(); this.scroll(0); } else this.watch(); }
        zoom(scale) { const at = this.current; this.scale = scale; this.relayout(); this.setLogicalTop(this.rows[at].y - GAP); this.update(); }
        ${cut(viewer, '  logicalTop() {', '\n  }\n')}\n  }
        ${cut(viewer, '  private findRow(', '\n  }\n')}\n  }
        ${cut(viewer, '  private update() {', '\n    const keep = new Set')} }
        ${cut(viewer, '  /** Pages read are remembered', '  setLayout(mode')}
      }
      export class App { ${['syncReading', 'onKey', 'runShortcut'].map(method).join('\n')} }
      ${cut(await read('src/features/agents.ts'), 'function readingPlace(', '\n}\n').replace('(app: App, s: Session)', '(app: any, s: any)')}\n}
      export { readingPlace };
      export { VisitTrail, READ_MS } from './src/core/visits.ts';
      export { Session } from './src/core/session.ts';`,
  },
  bundle: true, write: false, format: 'esm', platform: 'node', logLevel: 'error',
  plugins: [{ name: 'engine', setup(b) {
    b.onResolve({ filter: /\/engine$/ }, args => ({ path: args.path, namespace: 'stand-in' }));
    b.onLoad({ filter: /.*/, namespace: 'stand-in' }, () => ({ contents: 'module.exports = {};' }));
  } }],
});
const { App, present, READ_MS, readingPlace, Session, told, Viewer, VisitTrail } = await import('data:text/javascript;base64,' + Buffer.from(made.outputFiles[0].contents).toString('base64'));

document.documentElement ??= document.createElement('html');
document.hidden = false;

// ---- A clock moved by hand ----

let now = 0, last = 0, started = 0;
const waiting = new Map();
globalThis.setTimeout = (fn, ms = 0) => { started++; waiting.set(++last, { at: now + ms, fn }); return last; };
globalThis.clearTimeout = id => { waiting.delete(id); };
const wait = ms => {
  for (const end = now + ms; ;) {
    const next = [...waiting].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
    if (!next) { now = end; return; }
    waiting.delete(next[0]); now = next[1].at; next[1].fn();
  }
};

const paper = (pages, height = 1000) => {
  const s = new Session('Notes.pdf');
  s.pages = Array.from({ length: pages }, () => s.blankPage(700, height));
  return s;
};
/** A window with the document open, as the app holds it. */
const open = (s = paper(10)) => {
  waiting.clear(); // The window of the test before.
  const v = new Viewer(), a = Object.assign(new App(), {
    session: s, viewer: v, panes: [{ viewer: v }], activePane: 0, startEl: { hidden: true }, pageEditor: { isOpen: false }, sessions: [s], paneOf: new Map(),
  });
  v.show(s); a.syncReading();
  return { s, v, a };
};
const pageOf = (s, id) => s.pages.findIndex(p => p.id === id);
const trail = s => s.visits.list.map(v => pageOf(s, v.id));
/** Goes to each page and reads it. */
const readPages = (v, ...pages) => { for (const n of pages) { v.goTo(n); wait(READ_MS); } };

// ---- When a page counts ----

await test('a page counts after five seconds on screen, not a moment earlier', () => {
  const { s, v } = open();
  assert.equal(READ_MS, 5000);
  wait(4999); assert.deepEqual(trail(s), []);
  wait(1); assert.deepEqual(trail(s), [0]);
  v.goTo(4); wait(4999); assert.deepEqual(trail(s), [0]);
  wait(1); assert.deepEqual(trail(s), [0, 4]);
});
await test('pages passed on the way do not count, by scrolling or by jumping', () => {
  const { s, v } = open(paper(100));
  wait(5000);
  for (let y = 0; y <= 80 * 1014; y += 300) { v.scroll(y); wait(100); }
  for (const n of [3, 50, 7]) { v.goTo(n); wait(4000); }
  assert.deepEqual(trail(s), [0]);
  wait(1000); assert.deepEqual(trail(s), [0, 7]);
});
await test('scrolling within a page does not start its five seconds again, leaving it does', () => {
  const { s, v } = open();
  for (let i = 0; i < 5; i++) { v.scroll(i * 40); wait(1000); }
  assert.deepEqual(trail(s), [0]);
  v.goTo(5); wait(3000); v.goTo(6); wait(1000); v.goTo(5); wait(3000);
  assert.deepEqual(trail(s), [0], 'three and three seconds are not five without a break');
  wait(2000); assert.deepEqual(trail(s), [0, 5]);
});
await test('hidden, minimised, Home, the page editor and presenting stop the time and start it again', () => {
  const { s, a } = open();
  const root = document.documentElement;
  const covers = [
    on => { document.hidden = on; }, on => root.classList.toggle('win-min', on), on => { a.startEl.hidden = !on; },
    on => { a.pageEditor.isOpen = on; }, present, on => { a.activePane = on ? 1 : 0; },
  ];
  for (const cover of covers) {
    wait(3000); cover(true); a.syncReading();
    assert.equal(waiting.size, 0, 'nothing runs while the page is covered');
    wait(60_000); cover(false); a.syncReading();
    assert.deepEqual(trail(s), []);
  }
  wait(4999); assert.deepEqual(trail(s), []);
  wait(1); assert.deepEqual(trail(s), [0]);
  const { times } = told;
  a.startEl.hidden = false; a.syncReading(); a.syncReading();
  assert.equal(told.times, times + 1, 'the video of the page is told once that the page is covered');
  a.startEl.hidden = true; a.syncReading(); a.syncReading();
  assert.equal(told.times, times + 2, 'and once that it is back');
});
await test('a file in the background does not count, and each file has its own pages', () => {
  const a = paper(5), b = paper(5), { v } = open(a);
  readPages(v, 0, 1);
  v.goTo(2); wait(2000);
  v.show(b); wait(4000); assert.deepEqual([trail(a), trail(b)], [[0, 1], []]);
  wait(1000); readPages(v, 3);
  assert.deepEqual([trail(a), trail(b)], [[0, 1], [0, 3]]);
  assert.equal(v.back(), true); assert.equal(v.current, 0);
  v.show(a); assert.equal(v.back(), true); assert.equal(v.current, 1, 'the first file kept its own place');
});

// ---- Back and forward ----

await test('back and forward walk the pages read, in order, and stop at the ends', () => {
  const { v } = open();
  readPages(v, 0, 4, 7);
  const seen = [];
  while (v.back()) seen.push(v.current);
  while (v.forward()) seen.push(v.current);
  assert.deepEqual(seen, [4, 0, 4, 7]);
});
await test('from a page not read yet, back goes to the last page read', () => {
  const { s, v } = open();
  readPages(v, 0, 4);
  v.goTo(8); wait(1000);
  v.back(); assert.equal(v.current, 4);
  v.back(); assert.equal(v.current, 0);
  v.goTo(9); v.forward(); assert.equal(v.current, 4, 'the way forward is still there');
  assert.deepEqual(trail(s), [0, 4]);
});
await test('waiting on a page after going back keeps the way forward and adds nothing', () => {
  const { s, v } = open();
  readPages(v, 0, 4, 7);
  v.back(); wait(20_000); v.back(); wait(20_000);
  assert.deepEqual(trail(s), [0, 4, 7]);
  v.forward(); wait(6000); v.forward();
  assert.equal(v.current, 7); assert.equal(v.forward(), false);
});
await test('reading a new page after going back starts a new way forward', () => {
  const { s, v } = open();
  readPages(v, 0, 4, 7);
  v.back(); v.back();
  v.goTo(2); wait(4999); assert.deepEqual(trail(s), [0, 4, 7], 'only passing by changes nothing');
  wait(1); assert.deepEqual(trail(s), [0, 2]);
  assert.equal(v.forward(), false); v.back(); assert.equal(v.current, 0);
});
await test('reading the next page forward by scrolling there keeps the rest of the way', () => {
  const { s, v } = open();
  readPages(v, 0, 1, 7);
  v.back(); v.back(); v.goTo(1); wait(5000);
  assert.deepEqual(trail(s), [0, 1, 7]);
  v.forward(); assert.equal(v.current, 7);
});
await test('a page is never listed twice', () => {
  const { s, v } = open();
  readPages(v, 0, 1, 0, 1, 2, 0);
  assert.deepEqual(trail(s), [1, 2, 0]);
  const seen = [];
  while (v.back()) seen.push(v.current);
  assert.deepEqual(seen, [2, 1]);
});
await test('nothing read yet: both keys do nothing', () => {
  const { v } = open();
  v.goTo(3);
  assert.equal(v.back(), false); assert.equal(v.forward(), false); assert.equal(v.current, 3);
  v.show(null); assert.equal(v.back(), false); assert.equal(waiting.size, 0);
});

// ---- The place on the page ----

await test('back returns to the same place on the page, also at another zoom', () => {
  const { v } = open();
  v.scroll(3 * 1014 + 250); wait(5000);
  v.scroll(3 * 1014 + 330); // Moved a little after it counted: the last place is the one to return to.
  v.goTo(8); wait(5000);
  v.back(); assert.equal(v.current, 3); assert.equal(v.logicalTop(), 3 * 1014 + 330);
  v.forward(); v.zoom(2); v.back();
  assert.equal(v.current, 3); assert.equal(v.logicalTop(), v.rows[3].y - 14 + 660);
});
await test('the last pages, too short to reach the top, still go back and forward one by one', () => {
  const { v } = open(paper(6, 300));
  readPages(v, 0, 2);
  v.goTo(5); wait(5000);
  const end = v.current;
  v.back(); v.schedule(); assert.equal(v.reading(), v.session.pages[2].id);
  v.forward(); v.schedule(); v.back(); v.schedule(); v.back(); v.schedule();
  assert.equal(v.reading(), v.session.pages[0].id);
  assert.ok(end >= 3);
});
await test('one page at a time: back and forward turn to the page and its place', () => {
  const { s, v } = open(paper(6, 2000));
  v.layout = 'single'; v.relayout();
  v.goTo(1); v.scroll(500); wait(5000);
  v.goTo(4); wait(5000);
  v.back(); assert.equal(v.current, 1); assert.equal(v.logicalTop(), 500);
  v.forward(); assert.equal(v.current, 4); assert.equal(v.logicalTop(), 0);
  assert.deepEqual(trail(s), [1, 4]);
});

// ---- Changing pages ----

await test('moving pages keeps the history on the pages themselves', () => {
  const { s, v } = open();
  readPages(v, 0, 4, 7);
  const [, four] = s.visits.list.map(x => x.id);
  s.setPages([...s.pages].reverse(), 'Move pages'); v.relayout(); v.goTo(pageOf(s, s.visits.list[2].id));
  v.back(); assert.equal(s.pages[v.current].id, four); assert.equal(v.current, 5);
});
await test('deleted pages are skipped, and undoing the delete brings them back', () => {
  const { s, v } = open();
  readPages(v, 0, 4, 7);
  s.setPages(s.pages.filter((_, i) => i !== 4), 'Delete page'); v.relayout(); v.goTo(6);
  v.back(); assert.equal(v.current, 0); v.forward(); assert.equal(v.current, 6);
  s.undo(); v.relayout(); v.goTo(7);
  v.back(); assert.equal(v.current, 4);
});
await test('the page being timed is deleted: it is not added and nothing breaks', () => {
  const { s, v } = open();
  v.goTo(5); wait(3000);
  s.setPages(s.pages.filter((_, i) => i !== 5), 'Delete page'); v.relayout(); v.schedule();
  wait(4999); assert.deepEqual(trail(s), []);
  wait(1); assert.deepEqual(trail(s), [5], 'the page that took its place has its own five seconds');
});

// ---- Size and time ----

await test('the history stays at 100 pages and one timeout, whatever happens', () => {
  const { s, v } = open(paper(400));
  let most = 0;
  for (let n = 0; n < 400; n++) { v.goTo(n); most = Math.max(most, waiting.size); wait(5000); }
  assert.equal(s.visits.list.length, 100); assert.equal(trail(s)[0], 300); assert.equal(most, 1);
  let steps = 0;
  while (v.back()) steps++;
  assert.equal(steps, 99);
  v.show(null); assert.equal(waiting.size, 0, 'closing the file leaves nothing behind');
});
await test('scrolling inside a page starts no new timeouts', () => {
  const { v } = open();
  const before = started;
  for (let i = 0; i < 1000; i++) v.scroll(i % 200);
  assert.equal(started, before);
});
await test('a trail keeps no page objects, only their names and places', () => {
  const t = new VisitTrail(() => true);
  t.read('a', 1); t.read('b', 2);
  assert.deepEqual(t.list, [{ id: 'a', offset: 1 }, { id: 'b', offset: 2 }]);
});

// ---- The keys ----

const box = type => { const el = { closest: () => el, matches: sel => type === 'textarea' || !sel.includes(`:not([type=${type}])`) }; return el; };
const key = (a, code, target = { closest: () => null }, more = { altKey: true }) => {
  const e = { key: code, code, target, ctrlKey: false, shiftKey: false, altKey: false, prevented: false, preventDefault() { this.prevented = true; }, ...more };
  a.onKey(e);
  return e.prevented;
};
await test('Alt+Left and Alt+Right move through the pages read', () => {
  const { v, a } = open();
  readPages(v, 0, 4, 7);
  assert.ok(key(a, 'ArrowLeft')); assert.equal(v.current, 4);
  assert.ok(key(a, 'ArrowLeft')); assert.equal(v.current, 0);
  assert.ok(key(a, 'ArrowRight')); assert.equal(v.current, 4);
  assert.ok(key(a, 'ArrowLeft', box('range'))); assert.equal(v.current, 0, 'a slider types no letters');
});
await test('while typing, Alt+Left and Alt+Right are left to the text box', () => {
  const { v, a } = open();
  readPages(v, 0, 4);
  for (const type of ['text', 'search', 'textarea']) {
    assert.equal(key(a, 'ArrowLeft', box(type)), false); assert.equal(v.current, 4);
  }
});
await test('an open window over the page keeps both keys', () => {
  const { v, a } = open();
  readPages(v, 0, 4);
  const over = document.createElement('div'); over.className = 'overlay-bg'; document.body.append(over);
  assert.equal(key(a, 'ArrowLeft'), false); assert.equal(v.current, 4);
  over.remove(); key(a, 'ArrowLeft'); assert.equal(v.current, 0);
});

// ---- For agents ----

await test('list_documents gives an agent the page on screen and the pages read', () => {
  const { s, a } = open(), other = paper(3);
  readPages(a.viewer, 0, 4, 7);
  a.viewer.goTo(2);
  assert.deepEqual(readingPlace(a, s), { current_page: 3, pages_read: [1, 5, 8] });
  s.setPages(s.pages.filter((_, i) => i !== 4), 'Delete page');
  assert.deepEqual(readingPlace(a, s).pages_read, [1, 7], 'numbers follow the pages, deleted ones are left out');
  assert.deepEqual(readingPlace(a, other), { pages_read: [] }, 'a file behind has no page on screen');
  assert.deepEqual(readingPlace({ sessions: [s], session: s }, s), {}, 'made without a window');
});

finish();
