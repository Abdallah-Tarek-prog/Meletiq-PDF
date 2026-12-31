// CLI tests for making and changing lessons and videos by hand: the lesson window, a video's options, and how
// both get onto the page. No browser: the real windows run on a small stand-in for the page.
import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { document, finish, store, test, type, until } from './fixtures/page.mjs';

const made = await build({
  stdin: {
    resolveDir: process.cwd(), loader: 'ts', contents: `
      export * from './src/ui/mediaEditor.ts';
      export { readLesson } from './src/core/lesson.ts';
      export { lessonOf } from './src/features/media.ts';
      export { Session } from './src/core/session.ts';`,
  },
  bundle: true, write: false, format: 'esm', platform: 'node', logLevel: 'error',
  plugins: [{ name: 'without-the-window', setup(b) {
    b.onResolve({ filter: /\/engine$/ }, args => ({ path: args.path, namespace: 'none' }));
    b.onLoad({ filter: /.*/, namespace: 'none' }, () => ({ contents: 'export const openPdf = null;' }));
  } }],
});
const m = await import('data:text/javascript;base64,' + Buffer.from(made.outputFiles[0].contents).toString('base64'));
globalThis.createImageBitmap = async () => ({ width: 800, height: 400, close() {} });
globalThis.FileReader = class { readAsDataURL() { this.result = 'data:image/png;base64,AAAA'; queueMicrotask(() => this.onload()); } };

/** The next file a file window gives. */
let chosen = [];
const createElement = document.createElement;
document.createElement = tag => { const el = createElement(tag); if (tag === 'input') el.click = () => { if (el.type === 'file') { el.files = chosen; el.fire('change'); } }; return el; };

function open() {
  const session = new m.Session('Slides.pdf'), page = session.blankPage(960, 540);
  session.pages = [page];
  const app = {
    session, sessions: [session], mode: 'view', setMode(mode) { this.mode = mode; }, onSelection() {}, authorName: () => 'Me', tools: { useReadingTool() {} },
    viewer: { pasteTarget: () => ({ page, point: [0, 0] }), choose(_, ids) { app.now = ids; } },
  };
  return { app, session, page };
}
const dialog = () => document.body.querySelector('.dialog'), button = text => dialog().querySelectorAll('button').find(b => b.textContent.trim() === text || b.attrs['aria-label'] === text);
const steps = () => dialog().querySelectorAll('.le-step').map(b => b.textContent), field = label => dialog().querySelectorAll('.le-field').find(l => l.children[0].textContent === label).children[1];
const fresh = (name, fn) => test(name, async () => { store.clear(); document.body.replaceChildren(); chosen = []; await fn(); });

console.log('The lesson window');
let kept;
await fresh('steps are written, added, moved and deleted, and the lesson goes on the page as one undo step', async () => {
  const { app, session, page } = open(), done = m.insertLesson(app);
  await until(dialog);
  assert.deepEqual(steps(), ['1. No words yet']);
  type(field('Name'), 'Quadtree');
  type(field('Heading'), 'Start'); type(field('Caption'), 'The whole image');
  button('Add step').click();
  assert.equal(field('Caption').value, '', 'a new step starts without words');
  type(field('Caption'), 'Split it');
  button('Add step').click(); type(field('Caption'), 'Stop');
  assert.deepEqual(steps(), ['1. Start', '2. Split it', '3. Stop']);
  button('Up').click();
  assert.deepEqual([steps(), field('Caption').value], [['1. Start', '2. Stop', '3. Split it'], 'Stop'], 'the moved step stays open');
  button('Delete step').click();
  assert.deepEqual(steps(), ['1. Start', '2. Split it']);
  button('Put on the page').click();
  await done;
  const [a] = page.annots;
  kept = { session, page, app };
  assert.deepEqual([a.media, a.attachment.name, app.mode, app.now, session.undoLabel], [{ kind: 'lesson' }, 'Quadtree.lesson.json', 'edit', [a.id], 'Add lesson']);
  const { steps: saved } = await m.lessonOf(session, page, a);
  assert.deepEqual(saved, [{ title: 'Start', caption: 'The whole image' }, { caption: 'Split it' }]);
  const [x0, y0, x1, y1] = a.rect;
  assert.ok(Math.abs((x1 - x0) / (y1 - y0) - 1280 / 768) < 0.01 && x0 > 0 && y0 > 0, 'in proportion, inside the page');
});
await fresh('it is opened again and changed, a picture gives a step its look, and Cancel changes nothing', async () => {
  const { app, session, page } = kept, [a] = page.annots;
  let done = m.editMedia(app, session, page, a);
  await until(dialog);
  assert.deepEqual([steps(), field('Name').value], [['1. Start', '2. Split it'], 'Quadtree']);
  type(field('Caption'), 'Changed');
  button('Cancel').click();
  await done;
  assert.equal(page.annots[0], a);
  done = m.editMedia(app, session, page, a);
  await until(dialog);
  chosen = [new File(['x'], 'one.png', { type: 'image/png' })];
  button('Picture for this step…').click();
  await until(() => !button('Remove picture').hidden);
  dialog().querySelectorAll('.le-step')[1].click();
  assert.equal(button('Remove picture').hidden, true, 'only that step');
  button('Done').click();
  await done;
  const lesson = await m.lessonOf(session, page, page.annots[0]);
  assert.deepEqual([lesson.steps[0].picture, lesson.steps[1].picture, lesson.height, page.annots[0].id, session.undoLabel], ['data:image/png;base64,AAAA', undefined, 640, a.id, 'Edit lesson']);
});
await fresh('shapes can be typed as data, a mistake is explained and leaves the drawing as it was', async () => {
  const done = m.editLesson(m.readLesson({ steps: [{ caption: 'x' }], shapes: [{ type: 'rect', x: 0, y: 0, w: 5, h: 5 }] }));
  await until(dialog);
  const box = dialog().querySelector('.le-shapes'), warn = () => dialog().querySelector('.st-warn').textContent;
  box.value = '[{"type":"script"}]'; box.fire('change');
  assert.match(warn(), /Shape 1: type must be one of.*left as it was/);
  box.value = '[{'; box.fire('change');
  assert.match(warn(), /not valid data/);
  box.value = '[{"type":"line","points":[[0,0],[9,9]]}]'; box.fire('change');
  assert.equal(warn(), '');
  button('Done').click();
  assert.deepEqual((await done).shapes, [{ type: 'line', from: 1, points: [[0, 0], [9, 9]] }]);
});
await fresh('a lesson file is opened into the window, and another file is refused', async () => {
  const done = m.editLesson(null);
  await until(dialog);
  chosen = [new File(['{"steps":[{"caption":"from a file"}],"title":"Mine"}'], 'a.lesson.json')];
  button('Open lesson file…').click();
  await until(() => field('Name').value === 'Mine');
  assert.deepEqual(steps(), ['1. from a file']);
  button('Cancel').click();
  assert.equal(await done, null);
});

console.log('A video');
await fresh('it is copied into the PDF with the options chosen, and they can be changed later', async () => {
  const { app, session, page } = open();
  chosen = [new File([new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 1, 2])], 'Region.webm')];
  let done = m.insertVideo(app);
  await until(dialog);
  const boxes = () => dialog().querySelectorAll('input').filter(i => i.type === 'checkbox');
  boxes()[0].checked = true;
  button('Put on the page').click();
  await done;
  const [a] = page.annots;
  assert.deepEqual([a.media, a.attachment.video, a.attachment.mime, a.attachment.blob.size], [{ kind: 'video', autoplay: true }, true, 'video/webm', 6]);
  done = m.editMedia(app, session, page, a);
  await until(dialog);
  boxes()[0].checked = false; boxes()[1].checked = true;
  button('Done').click();
  await done;
  assert.deepEqual([page.annots[0].media, session.undoLabel], [{ kind: 'video', full: true }, 'Change video']);
});
await fresh('a file that is not a video is refused, and a pinned one can be shown on the page', async () => {
  const { app, session, page } = open();
  chosen = [new File(['MZ not a video'], 'film.mp4')];
  const refused = m.insertVideo(app);
  await until(dialog);
  assert.match(dialog().textContent, /MP4, MOV or WebM/);
  dialog().querySelectorAll('button').at(-1).click();
  await refused;
  assert.equal(page.annots.length, 0);
  const pin = { id: 'pin', kind: 'attachment', rect: [10, 10, 30, 34], color: '#ffd3dc', opacity: 1, width: 1, attachment: { name: 'a.webm', mime: 'video/webm', blob: new Blob(['x']) } };
  page.annots = [pin];
  const done = m.editMedia(app, session, page, pin);
  await until(dialog);
  button('Done').click();
  await done;
  assert.deepEqual([page.annots[0].media, page.annots[0].rect[2] - page.annots[0].rect[0] > 300], [{ kind: 'video' }, true]);
});
finish();
