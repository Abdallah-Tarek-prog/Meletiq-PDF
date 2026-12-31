// CLI tests for lessons and videos on the page: clicking through a lesson, its size at any zoom, playing a video
// in its place, and when one starts and stops by itself. No browser: the real code runs on a small stand-in.
import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { document, Element, finish, store, test, tick, until } from './fixtures/page.mjs';

const made = await build({
  stdin: {
    resolveDir: process.cwd(), loader: 'ts', contents: `
      export { MediaLayer, stopMedia } from './src/view/media.ts';
      export { mediaAnnot, lessonFile, freeName, fitBox, videoType } from './src/features/media.ts';
      export { readLesson } from './src/core/lesson.ts';
      export { setupPageVideo, pageVideoInView } from './src/features/pageVideo.ts';
      export { Session } from './src/core/session.ts';
      export { viewportFor } from './src/core/model.ts';`,
  },
  bundle: true, write: false, format: 'esm', platform: 'node', logLevel: 'error',
  plugins: [{ name: 'without-the-window', setup(b) {
    b.onResolve({ filter: /\/(engine|location|dialogs)$/ }, args => ({ path: args.path, namespace: 'none' }));
    b.onLoad({ filter: /.*/, namespace: 'none' }, () => ({ contents: 'const none = async () => null; export { none as openPdf, none as readableHandle, none as openDialog };' }));
  } }],
});
const m = await import('data:text/javascript;base64,' + Buffer.from(made.outputFiles[0].contents).toString('base64'));

console.warn = () => {}; // A damaged lesson is also noted there, with the whole bundle as its place.

// ---- What a video element does ----

let blocked = false;
const made3 = new Set();
Object.assign(Element.prototype, {
  muted: false, controls: false, loop: false, src: '',
  async play() { if (blocked && !this.muted) throw Object.assign(new Error('blocked'), { name: 'NotAllowedError' }); this.playing = true; },
  pause() { this.playing = false; }, load() { this.playing = false; },
});
URL.createObjectURL = () => { const u = `blob:${made3.size + 1}`; made3.add(u); return u; };
URL.revokeObjectURL = u => made3.delete(u);

const plan = m.readLesson({ title: 'Tree', width: 400, height: 200, caption_height: 100, ms: 40, steps: [{ title: 'A', caption: 'one' }, { caption: 'two' }, { caption: 'three' }] });
const film = () => ({ name: 'Heart.mp4', mime: 'video/mp4', blob: new Blob(['film']) });
function page(...annots) {
  const s = new m.Session('Slides.pdf'), p = s.blankPage(600, 400);
  s.pages = [p, s.blankPage(600, 400)];
  p.annots = annots;
  return { s, p };
}
const lesson = (rect = [100, 100, 300, 250]) => m.mediaAnnot(rect, { kind: 'lesson' }, m.lessonFile(plan), 'Me');
const video = (options = {}, rect = [50, 50, 250, 150]) => m.mediaAnnot(rect, { kind: 'video', ...options }, film(), 'Me');
function layer(s, p, scale = 1) { const l = new m.MediaLayer(s, p); document.body.append(l.el); l.place(m.viewportFor(p, scale)); return l; }
const box = el => ['left', 'top', 'width', 'height'].map(k => parseFloat(el.style[k]));
const button = (el, label) => el.querySelectorAll('button').find(b => b.attrs['aria-label'] === label);
const key = (el, k, target = el) => { const e = { key: k, target, preventDefault() { this.prevented = true; }, stopPropagation() { this.stopped = true; } }; for (const l of el.on.keydown) l.fn(e); return e; };
const fresh = (name, fn) => test(name, async () => { store.clear(); m.stopMedia(); document.body.replaceChildren(); blocked = false; await fn(); });

console.log('Lessons');
await fresh('a click anywhere on it, Next or a key goes one step on; Back and Restart go back; the ends stop there', async () => {
  const { s, p } = page(lesson()), l = layer(s, p), el = l.el.children[0], step = () => +el.dataset.step;
  await until(() => el.dataset.step);
  const said = el.querySelector('.media-said');
  assert.deepEqual([step(), said.textContent, button(el, 'Back').disabled, button(el, 'Restart').disabled, button(el, 'Next').disabled], [1, 'A. one', true, true, false]);
  const click = {}; el.fire('click', { stopPropagation() { click.stopped = true; } });
  assert.deepEqual([step(), said.textContent, click.stopped], [2, 'two', true], 'and the page under it is not clicked');
  button(el, 'Next').click();
  assert.deepEqual([step(), button(el, 'Next').disabled], [3, true]);
  el.fire('click');
  assert.equal(step(), 3, 'it does not start over by itself');
  button(el, 'Back').click();
  assert.equal(step(), 2);
  button(el, 'Restart').click();
  assert.equal(step(), 1);
  assert.deepEqual([key(el, 'ArrowRight').stopped, step(), key(el, ' ').prevented, step()], [true, 2, true, 3]);
  key(el, 'ArrowLeft'); assert.equal(step(), 2);
  key(el, 'Enter', button(el, 'Next')); assert.equal(step(), 2, 'Enter on a button is that button’s own click');
  key(el, 'Home'); assert.equal(step(), 1);
  assert.equal(key(el, 'ArrowDown').stopped, undefined, 'the page still scrolls');
});
await fresh('there is no title bar and no count of steps, only the three controls', async () => {
  const { s, p } = page(lesson()), el = layer(s, p).el.children[0];
  await until(() => el.dataset.step);
  assert.deepEqual(el.querySelectorAll('button').map(b => b.attrs['aria-label']), ['Restart', 'Back', 'Next']);
  assert.equal(el.textContent, 'A. one', 'words for screen readers, not shown');
});
await fresh('it is placed and drawn from the page at any zoom and page turn, and keeps its step', async () => {
  const { s, p } = page(lesson()), l = layer(s, p), el = l.el.children[0], canvas = el.querySelector('canvas');
  await until(() => el.dataset.step);
  el.fire('click');
  assert.deepEqual([box(el), canvas.width, el.style['--unit']], [[100, 150, 200, 150], 200, '0.5px']);
  l.place(m.viewportFor(p, 3));
  assert.deepEqual([box(el), canvas.width, el.style['--unit'], el.dataset.step], [[300, 450, 600, 450], 600, '1.5px', '2'], 'sharp again, on the same step');
  l.place(m.viewportFor({ ...p, rotate: 90 }, 1));
  assert.deepEqual(box(el), [100, 100, 150, 200]);
  l.dispose();
  const later = layer(s, p).el.children[0];
  await until(() => later.dataset.step);
  assert.equal(later.dataset.step, '2', 'also after its page was scrolled away');
});
await fresh('a lesson scrolled away gives its drawing and pictures back at once, also when it was still loading', async () => {
  let open = 0, hold = null;
  globalThis.createImageBitmap = async () => { open++; await hold; return { width: 4, height: 4, close() { open--; } }; };
  const drawn = m.readLesson({ title: 'Cells', width: 400, height: 200, steps: [{ caption: 'one', picture: 'data:image/png;base64,iVBORw0KGgo=' }, { caption: 'two' }] });
  const { s, p } = page(m.mediaAnnot([100, 100, 300, 250], { kind: 'lesson' }, m.lessonFile(drawn), 'Me'));
  const l = layer(s, p), el = l.el.children[0], canvas = el.querySelector('canvas');
  await until(() => el.dataset.step);
  assert.deepEqual([open, canvas.width > 0], [1, true]);
  l.dispose();
  assert.deepEqual([open, canvas.width, canvas.height], [0, 0, 0]);
  el.fire('click');
  assert.equal(el.dataset.step, '1', 'and it is not drawn again');
  let go; hold = new Promise(r => { go = r; });
  const early = layer(s, p), part = early.el.children[0];
  await until(() => open);
  early.dispose();
  go();
  await until(() => !open);
  assert.equal(part.dataset.step, undefined);
  delete globalThis.createImageBitmap;
});
await fresh('an edited lesson starts with its new words, one taken away goes, and a damaged one says so', async () => {
  const { s, p } = page(lesson()), l = layer(s, p);
  s.on(() => l.place());
  await until(() => l.el.children[0].dataset.step);
  const [a] = p.annots;
  s.replaceAnnot(p, a, { ...a, attachment: m.lessonFile({ ...plan, steps: [{ caption: 'new' }] }) }, 'Edit lesson');
  await until(() => l.el.children[0].dataset.step);
  assert.equal(l.el.querySelector('.media-said').textContent, 'new');
  s.removeAnnot(p, p.annots[0]);
  assert.equal(l.el.children.length, 0);
  s.undo();
  assert.equal(l.el.children.length, 1);
  p.annots = [m.mediaAnnot([0, 0, 100, 100], { kind: 'lesson' }, { name: 'x.lesson.json', mime: '', blob: new Blob(['{"steps":[{"caption":"x","onclick":"y"}]}']) }, 'Me')];
  l.place();
  await until(() => l.el.children[0].classList.contains('failed'));
  assert.match(l.el.textContent, /onclick is not accepted/);
  assert.equal(l.advance(1), false);
});

console.log('Videos');
await fresh('it plays in its place with the player’s own controls, and only one plays at a time', async () => {
  const { s, p } = page(video({ loop: true }), video({}, [300, 50, 500, 150])), l = layer(s, p, 2), [one, two] = l.el.children, film1 = () => one.querySelector('video');
  assert.deepEqual([box(one), film1()], [[100, 500, 400, 200], null], 'nothing is read before it is asked for');
  button(one, 'Play the video').click();
  await until(() => film1()?.playing);
  const v = film1();
  assert.deepEqual([v.controls, v.loop, v.muted, button(one, 'Play the video').hidden], [true, true, false, true]);
  button(two, 'Play the video').click();
  await until(() => two.querySelector('video')?.playing);
  assert.deepEqual([film1(), button(one, 'Play the video').hidden, made3.size], [null, false, 1], 'the first one stopped and gave its memory back');
  l.dispose();
  assert.equal(made3.size, 0);
});
await fresh('it can fill the page while it plays, and goes back to its place at the end', async () => {
  const { s, p } = page(video({ full: true })), l = layer(s, p), el = l.el.children[0];
  button(el, 'Play the video').click();
  await until(() => el.querySelector('video')?.playing);
  assert.deepEqual([box(el), el.classList.contains('full')], [[0, 0, 600, 400], true]);
  button(el, 'Back to its place').click();
  assert.deepEqual(box(el), [50, 250, 200, 100]);
  button(el, 'Fill the page').click();
  l.place(m.viewportFor(p, 2));
  assert.deepEqual(box(el), [0, 0, 1200, 800], 'also after zooming');
  el.querySelector('video').fire('ended');
  assert.deepEqual([box(el), el.classList.contains('full')], [[100, 500, 400, 200], false]);
});
await fresh('moving it or changing how it plays does not stop it, and one that cannot play says so', async () => {
  const { s, p } = page(video()), l = layer(s, p), el = l.el.children[0];
  s.on(() => l.place());
  button(el, 'Play the video').click();
  await until(() => el.querySelector('video')?.playing);
  const [a] = p.annots;
  s.replaceAnnot(p, a, { ...a, rect: [0, 0, 100, 50], media: { kind: 'video', autoplay: true } }, 'Move');
  assert.deepEqual([el.querySelector('video').playing, box(el)], [true, [0, 350, 100, 50]]);
  el.querySelector('video').fire('error');
  assert.equal(el.querySelector('video'), null);
  assert.match(document.body.textContent, /could not be played/);
});

console.log('By itself');
/** The parts of the app that say which page is on screen. */
function screen(s) {
  const views = new Map(s.pages.map(p => [p.id, { media: null }])), app = { session: s, sessions: [s], pageEditor: { isOpen: false }, viewer: { session: s, current: 0, views, logicalTop: () => 0, scroller: document.body } };
  for (const p of s.pages) if (p.annots.some(a => a.media)) views.get(p.id).media = layer(s, p);
  m.setupPageVideo(app);
  return { app, go: n => { app.viewer.current = n; m.pageVideoInView(); }, film: () => document.body.querySelector('video') };
}
Object.assign(document, { hidden: false, hasFocus: () => true });
await fresh('a video set to start by itself does so without sound once you stop on its page, and stops when you leave', async () => {
  const { s, p } = page(video({ autoplay: true })), at = screen(s);
  at.go(0);
  await until(() => at.film()?.playing);
  assert.equal(at.film().muted, true);
  at.go(1);
  assert.equal(at.film(), null);
  at.go(0);
  await until(() => at.film()?.playing);
  at.app.pageEditor.isOpen = true;
  await until(() => !at.film());
  assert.equal(at.film(), null, 'and when the page is covered');
  void p;
});
await fresh('one that is not stays still, one started by hand also stops with its page, and Off in Settings wins', async () => {
  const { s, p } = page(video()), at = screen(s);
  at.go(0);
  await tick(900);
  assert.equal(at.film(), null);
  button(document.body, 'Play the video').click();
  await until(() => at.film()?.playing);
  assert.equal(at.film().muted, false);
  at.go(1);
  assert.equal(at.film(), null);
  store.set('pdfy.settings', JSON.stringify({ pdfScripts: 'off' }));
  p.annots = [{ ...p.annots[0], media: { kind: 'video', autoplay: true } }];
  at.go(0);
  await tick(900);
  assert.equal(at.film(), null);
});

console.log('Files');
await fresh('names stay different, boxes keep their proportions, and a video is known by its contents', async () => {
  const { s } = page(video());
  assert.deepEqual(['Heart.mp4', 'Tree.lesson.json'].map(n => m.freeName(s, n)), ['Heart (2).mp4', 'Tree.lesson.json']);
  assert.deepEqual([m.fitBox([0, 0, 100, 100], 200, 100), m.fitBox([0, 0, 100, 100], 200, 100, true)], [[0, 25, 100, 75], [25, 0, 75, 100]]);
  assert.deepEqual(await Promise.all([[0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70], [0x1a, 0x45, 0xdf, 0xa3], [0x3c, 0x68]].map(b => m.videoType(new Blob([new Uint8Array(b)])))), ['video/mp4', 'video/webm', null]);
});
finish();
