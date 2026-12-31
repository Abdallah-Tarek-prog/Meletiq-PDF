// Tests for videos that play when you stop on a page: when they start and stop, and how the link follows
// its page and file. No browser: the page, the database and the file handles are small stand-ins, and time
// only moves when a test says so.
import { build } from 'esbuild';
import assert from 'node:assert/strict';

const bundle = await build({
  stdin: {
    contents: `export * from './src/features/pageVideo.ts'; export { showVideoPlayer, closeVideoPlayer } from './src/ui/video.ts'; export { Session } from './src/core/session.ts';`,
    resolveDir: process.cwd(), loader: 'ts',
  },
  bundle: true, write: false, format: 'esm', logLevel: 'error',
  plugins: [{ name: 'stand-ins', setup(b) {
    b.onResolve({ filter: /\/(dialogs|location|engine)$/ }, args => ({ path: args.path, namespace: 'stand-in' }));
    b.onLoad({ filter: /.*/, namespace: 'stand-in' }, () => ({
      contents: `export const openDialog = (...a) => globalThis.__dialog(...a), readableHandle = (...a) => globalThis.__readable(...a),
        openPdf = async blob => ({ close: async () => {}, pdf: { numPages: blob.pages, getMetadata: async () => ({ info: {} }), getPage: async () => ({ view: [0, 0, 600, 800], rotate: 0 }) } });`,
    }));
  } }],
});

// ---- The page ----

let blocked = false; // Whether the engine refuses to start a video with sound.
const listeners = new Map();
globalThis.Node = class {};
class El extends Node {
  children = []; parent = null; style = {}; dataset = {}; attrs = {}; className = ''; hidden = false; on = {}; words = ''; muted = false; playing = false;
  constructor(tag) { super(); this.tag = tag; }
  append(...items) { for (const c of items) { if (c instanceof El) { c.remove(); c.parent = this; this.children.push(c); } else this.words += c; } }
  remove() { if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1); this.parent = null; }
  setAttribute(k, v) { this.attrs[k] = v; }
  removeAttribute(k) { delete this.attrs[k]; }
  addEventListener(type, fn) { this.on[type] = fn; }
  contains(el) { return !!el && (el === this || this.contains(el.parent)); }
  getBoundingClientRect() { return { left: 0, top: 0, right: 1000, bottom: 800, width: 440, height: 300 }; }
  get isConnected() { return body.contains(this); }
  get firstElementChild() { return this.children[0]; }
  get text() { return this.words + this.children.map(c => c.text).join(' '); }
  find(test) { return test(this) ? this : this.children.map(c => c.find(test)).find(Boolean) ?? null; }
  async play() {
    if (blocked && !this.muted) throw Object.assign(new Error('blocked'), { name: 'NotAllowedError' });
    this.playing = true;
  }
  pause() { this.playing = false; }
  load() {}
}
const body = new El('body');
globalThis.innerWidth = 1200;
globalThis.innerHeight = 900;
globalThis.document = {
  body, hidden: false, focused: true, hasFocus() { return this.focused; },
  createElement: tag => new El(tag), createElementNS: (_, tag) => new El(tag),
  querySelector: list => list.split(', ').map(sel => {
    const [, name, shown] = /^\.([\w-]+)(:not\(\[hidden\]\))?$/.exec(sel);
    return body.find(el => el.className.split(' ').includes(name) && !(shown && el.hidden));
  }).find(Boolean) ?? null,
  addEventListener: (type, fn) => listeners.set(fn, type), removeEventListener: (_, fn) => listeners.delete(fn),
};
const userActivation = { hasBeenActive: false };
Object.defineProperty(globalThis, 'navigator', { value: { userActivation }, configurable: true });
const press = (type, target, key) => {
  userActivation.hasBeenActive = true;
  for (const [fn, of] of [...listeners]) if (of === type) fn({ target, key, stopPropagation() {} });
};
const show = name => { const el = new El('div'); el.className = name; body.append(el); return el; };
const player = () => document.querySelector('.video-player');
const video = () => player()?.find(el => el.tag === 'video');
const title = () => player()?.attrs['aria-label'];
const button = words => player().find(el => el.tag === 'button' && (el.text === words || el.title === words || el.attrs.title === words));
const messages = () => (document.querySelector('.toasts')?.children ?? []).map(t => t.text);
const forget = () => document.querySelector('.toasts')?.children.splice(0);

// ---- Time ----

const waiting = new Map(), realClear = clearTimeout;
let nextTimer = 1e9;
const windowOn = {};
globalThis.window = { setTimeout: fn => { waiting.set(++nextTimer, fn); return nextTimer; }, addEventListener(type, fn) { windowOn[type] = fn; } };
globalThis.clearTimeout = id => { if (!waiting.delete(id)) realClear(id); };
const rest = () => new Promise(r => setTimeout(r, 3));
/** Lets the page be looked at this many times. */
async function looks(n = 1) {
  while (n-- > 0) { const due = [...waiting.values()]; waiting.clear(); due.forEach(fn => fn()); await rest(); }
}

// ---- The disk ----

const rows = new Map();
let full = false;
const db = {
  close() {}, createObjectStore() {},
  transaction(_, mode) {
    const work = [], t = { objectStore: () => ({
      getAll() { const r = {}; queueMicrotask(() => { r.result = [...rows.values()]; r.onsuccess(); }); return r; },
      delete: id => work.push(() => rows.delete(id)), put: v => work.push(() => rows.set(v.id, v)),
    }) };
    if (mode === 'readwrite') setImmediate(() => { if (full) { t.error = new Error('The disk is full.'); t.onabort(); } else { work.forEach(fn => fn()); t.oncomplete(); } });
    return t;
  },
};
globalThis.indexedDB = { open: () => { const r = { result: db }; queueMicrotask(() => { r.onupgradeneeded(); r.onsuccess(); }); return r; } };

/** A new handle each time, as the browser gives. Two are the same file when their paths match. */
const missing = new Set();
const handle = path => ({
  path, name: path.split('/').pop(), isSameEntry: async other => other.path === path,
  getFile: async () => { if (missing.has(path)) throw new Error('gone'); return new Blob(['film']); },
});
const asked = [];
globalThis.__readable = async (h, quiet) => { asked.push({ name: h.name, quiet }); return h; };

const m = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'));

// ---- The app ----

const scroller = new El('div');
const app = { session: null, sessions: [], pageEditor: { isOpen: false }, viewer: { session: null, current: 0, top: 0, scroller, logicalTop() { return this.top; } } };
m.setupPageVideo(app);
const front = (session, page = 0) => { app.session = app.viewer.session = session; app.viewer.current = page; m.pageVideoInView(); };
const go = page => { app.viewer.current = page; app.viewer.top = page * 800; m.pageVideoInView(); };
/** Away for a moment, then back to stay on page 2, where the video is. */
const revisit = async () => { go(0); await looks(1); go(1); await looks(3); };
async function open(path, count) {
  const s = new m.Session(path.split('/').pop());
  s.pages = await s.addSource(Object.assign(new Blob(['pdf']), { pages: count }), s.name);
  s.handle = handle(path);
  app.sessions.push(s);
  return s;
}
async function answer(value, file) {
  globalThis.__dialog = async () => value;
  window.showOpenFilePicker = async () => [handle(file)];
  await m.showPageVideo(app);
}
const saved = async (s, path = s.handle.path) => { s.handle = handle(path); await m.pageVideosSaved(s, s.pages.map(p => p.id)); };
/** The videos a fresh copy of the file has, by page. */
async function kept(path, count) {
  const before = [app.session, app.viewer.current], s = await open(path, count), out = [];
  m.closeVideoPlayer();
  for (let i = 0; i < count; i++) { front(s, i); await looks(4); out.push(title() ?? null); }
  m.closeVideoPlayer();
  front(...before);
  return out;
}

let passed = 0, failed = 0;
const test = async (name, fn) => {
  try { await fn(); passed++; console.log(`  ok    ${name}`); }
  catch (err) { failed++; console.log(`  FAIL  ${name}\n        ${err.stack}`); }
  m.closeVideoPlayer();
  forget();
};

console.log('Page videos');
const book = await open('a/Book.pdf', 4);

await test('a chosen video plays at once, and again each time you stop on its page', async () => {
  front(book, 1);
  await answer('pick', 'v/Heart.mp4');
  assert.equal(title(), 'Heart');
  assert.equal(video().playing, true);
  go(2);
  assert.equal(player(), null, 'it stops as soon as the page is left');
  await looks(3);
  assert.equal(player(), null);
  go(1);
  await looks(1);
  assert.equal(player(), null, 'not before the page has settled');
  await looks(1);
  assert.equal(title(), 'Heart');
  assert.equal(asked.at(-1).quiet, true, 'it never asks for access by itself');
  assert.equal(book.dirty, false, 'the PDF is not changed');
});

await test('passing by, still scrolling, another program or an open window starts nothing', async () => {
  go(1); go(2); go(3);
  await looks(3);
  assert.equal(player(), null);
  go(1);
  for (let i = 0; i < 4; i++) { app.viewer.top += 5; await looks(1); }
  assert.equal(player(), null, 'scrolling');
  document.focused = false;
  await looks(3);
  assert.equal(player(), null, 'another program');
  assert.equal(waiting.size, 0, 'and nothing keeps looking meanwhile');
  document.focused = true;
  windowOn.focus();
  const dialog = show('overlay-bg');
  await looks(3);
  assert.equal(player(), null, 'a window');
  dialog.remove();
  await looks(2);
  assert.equal(title(), 'Heart', 'it starts once nothing is in the way');
});

await test('a video you close stays closed until you come back', async () => {
  await revisit();
  button('Close').on.click();
  await looks(4);
  assert.equal(player(), null);
  assert.equal(waiting.size, 0, 'nothing keeps looking');
  await revisit();
  assert.equal(title(), 'Heart');
});

await test('Home and the page editor stop it, and it plays again when the page is back', async () => {
  await revisit();
  const home = show('start');
  // The app says so each time the page is covered or shown again.
  const change = async n => { m.pageVideoInView(); await looks(n); };
  await change(1);
  assert.deepEqual([player(), waiting.size], [null, 0], 'and nothing keeps looking while the page is covered');
  home.hidden = true;
  await change(3);
  assert.equal(title(), 'Heart');
  app.pageEditor.isOpen = true;
  await change(1);
  assert.deepEqual([player(), waiting.size], [null, 0]);
  app.pageEditor.isOpen = false;
  await change(3);
  assert.equal(title(), 'Heart');
  home.remove();
});

await test('a video note or reading aloud is not interrupted', async () => {
  go(0);
  const bar = show('speech-bar');
  go(1);
  await looks(4);
  assert.equal(player(), null);
  bar.remove();
  go(0);
  m.showVideoPlayer(new Blob(['note']), 'My note', { x: 0, y: 0 }, { save() {}, remove() {} });
  go(1);
  await looks(4);
  assert.equal(title(), 'My note');
});

await test('the link belongs to that file on disk, not to its name or its length', async () => {
  assert.deepEqual(await kept('a/Book.pdf', 4), [null, 'Heart', null, null]);
  assert.deepEqual(await kept('b/Book.pdf', 4), [null, null, null, null], 'another file with the same name');
  assert.deepEqual(await kept('a/Book.pdf', 5), [null, null, null, null, null], 'the file was changed by another program');
});

await test('the video follows its page when pages are moved, added and saved', async () => {
  const [a, b, c, d] = book.pages, extra = book.blankPage();
  book.pages = [b, d, extra, a, c];
  front(book, 2);
  await answer('pick', 'v/Lungs.webm');
  assert.match(messages().at(-1), /save the document to keep the link/);
  assert.deepEqual(await kept('a/Book.pdf', 4), [null, 'Heart', null, null], 'the file on disk still has the old order');
  await saved(book);
  assert.deepEqual(await kept('a/Book.pdf', 5), ['Heart', null, 'Lungs', null, null]);
  book.pages = [d, extra];
  await saved(book, 'a/Copy.pdf');
  assert.deepEqual(await kept('a/Copy.pdf', 2), [null, 'Lungs']);
  assert.deepEqual(await kept('a/Book.pdf', 5), ['Heart', null, 'Lungs', null, null], 'the first file keeps its own');
});

await test('unlinking forgets the video, and a link that cannot be kept changes nothing', async () => {
  const s = await open('a/Notes.pdf', 1);
  front(s);
  await answer('pick', 'v/One.mp4');
  full = true;
  await assert.rejects(answer('pick', 'v/Two.mp4'), /disk is full/);
  full = false;
  await answer('play');
  assert.equal(title(), 'One');
  await answer('unlink');
  assert.equal(player(), null);
  assert.deepEqual(await kept('a/Notes.pdf', 1), [null]);
});

await test('only a video for a saved document is accepted', async () => {
  const s = await open('a/New.pdf', 1), size = rows.size;
  front(s);
  await answer('pick', 'v/run.exe');
  assert.match(messages().at(-1), /Choose a video file/);
  s.handle = null;
  await answer('pick', 'v/One.mp4');
  assert.match(messages().at(-1), /Save the document first/);
  assert.equal(rows.size, size);
  assert.equal(player(), null);
});

await test('a missing video is mentioned once, not on every visit', async () => {
  const s = await open('a/Lost.pdf', 2);
  front(s);
  await answer('pick', 'v/Lost.mp4');
  missing.add('v/Lost.mp4');
  forget();
  for (let i = 0; i < 3; i++) { go(1); go(0); await looks(3); }
  assert.equal(player(), null);
  assert.equal(messages().length, 1);
  assert.match(messages()[0], /“Lost.mp4” could not be opened/);
});

console.log('The player');
const linked = () => m.showVideoPlayer(new Blob(['film']), 'Film', { x: 0, y: 0 }, { change() {} });
await test('before the first press it starts silently, and that press brings the sound', async () => {
  blocked = true;
  linked();
  await rest();
  assert.deepEqual([video().playing, video().muted], [true, true]);
  press('pointerdown', scroller);
  assert.deepEqual([title(), video().muted], ['Film', false]);
  linked();
  await rest();
  press('pointerdown', video());
  press('pointerdown', scroller);
  assert.equal(video().muted, true, 'its own controls were used, so they decide');
  blocked = false;
  linked();
  await rest();
  assert.deepEqual([video().playing, video().muted], [true, false]);
});

await test('a page video stays while you work, a note closes, and nothing is left listening', async () => {
  linked();
  await rest();
  press('pointerdown', scroller);
  assert.equal(title(), 'Film');
  press('keydown', scroller, 'Escape');
  assert.equal(player(), null);
  m.showVideoPlayer(new Blob(['note']), 'Note', { x: 0, y: 0 }, { save() {}, remove() {} });
  await rest();
  press('pointerdown', scroller);
  assert.equal(player(), null);
  linked()();
  await rest();
  assert.equal(listeners.size, 0);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
