// CLI tests for interactive lessons and videos kept in a PDF: reading and drawing a lesson, the connector's tools,
// taking the place of an older way to play a file, and what a saved file brings back. The real connector, save
// engine and page reader run in Node. Clicking through a lesson and playing a video are in media-unit.mjs.
import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { PDFDict, PDFDocument, PDFName } from '@cantoo/pdf-lib';
import { startOffline } from '../scripts/offline-mcp/runtime.mjs';

const made = await build({ stdin: { contents: `export * from './src/core/lesson.ts';`, resolveDir: process.cwd(), loader: 'ts' }, bundle: true, write: false, format: 'esm', platform: 'node', logLevel: 'error' });
const m = await import('data:text/javascript;base64,' + Buffer.from(made.outputFiles[0].contents).toString('base64'));

let passed = 0, failed = 0;
const test = async (name, fn) => {
  try { await fn(); passed++; console.log(`  ok    ${name}`); }
  catch (err) { failed++; console.log(`  FAIL  ${name}\n        ${String(err.stack).replace(/data:text\/javascript[\w;,+/=]+/g, 'bundle')}`); }
};
const red = '#ff0000', green = '#00ff00', blue = '#0000ff';
/** A board that stays, a green square in steps 1 and 2 only, a blue one from step 3, and a line drawn in step 2. */
const plan = {
  title: 'Splitting', width: 400, height: 200, caption_height: 80, caption_size: 16,
  steps: [{ title: 'One', caption: 'First words' }, { caption: 'Second words' }, { caption: 'Third words' }],
  shapes: [{ type: 'grid', x: 0, y: 0, cell: 50, rows: ['01', '10'], colors: ['#ffffff', red] }, { type: 'rect', to: 2, x: 200, y: 0, w: 50, h: 50, fill: green }, { type: 'rect', from: 3, x: 300, y: 0, w: 50, h: 50, fill: blue },
    { type: 'line', from: 2, points: [[0, 150], [400, 150]], color: '#000000', thickness: 10 }],
};
const drawn = (lesson, step, part) => {
  const { w, h } = m.lessonSize(lesson), g = createCanvas(w, h).getContext('2d');
  m.drawLesson(g, lesson, step, part);
  return { at: (x, y) => `#${[...g.getImageData(x, y, 1, 1).data.slice(0, 3)].map(v => v.toString(16).padStart(2, '0')).join('')}`, dark: (x0, y0, x1, y1) => { const d = g.getImageData(x0, y0, x1 - x0, y1 - y0).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] < 110 && d[i + 1] < 110 && d[i + 2] < 110) n++; return n; } };
};

console.log('A lesson');
await test('each step shows only what belongs to it, and its words change in place on white', () => {
  const lesson = m.readLesson(plan), [one, two, three] = [1, 2, 3].map(n => drawn(lesson, n));
  assert.deepEqual([one, two, three].map(d => [d.at(75, 25), d.at(225, 25), d.at(325, 25), d.at(200, 150)]), [[red, green, '#ffffff', '#ffffff'], [red, green, '#ffffff', '#000000'], [red, '#ffffff', blue, '#000000']]);
  for (const d of [one, two, three]) assert.ok(d.dark(20, 200, 200, 280) > 20 && d.at(390, 275) === '#ffffff');
});
await test('a step comes in: lines are drawn along, the rest fades, and what was there stays whole', () => {
  const half = drawn(m.readLesson(plan), 2, 0.5);
  assert.deepEqual([half.at(100, 150), half.at(300, 150), half.at(75, 25)], ['#000000', '#ffffff', red]);
  assert.match(drawn(m.readLesson(plan), 3, 0.5).at(325, 25), /^#(7|8)\w\1\wff$/, 'half way in');
});
await test('long words get smaller letters and keep clear of the controls', () => {
  const lesson = m.readLesson({ ...plan, steps: [{ title: 'A title', caption: 'many words '.repeat(20).trim() }], shapes: [] }), g = createCanvas(10, 10).getContext('2d'), fit = m.captionLines(g, lesson, lesson.steps[0]);
  assert.ok(fit.size < 16 && (fit.title.length + fit.caption.length) * fit.size * 1.34 <= 80);
  assert.equal(drawn(lesson, 1).dark(400 - 20 - 3 * 54, 200, 400, 280), 0);
});
await test('steps are added, removed, repeated and moved, and every shape stays with its steps', () => {
  const lesson = m.readLesson(plan), ranges = order => m.withSteps(lesson, order).shapes.map(s => [s.type, s.from, s.to]);
  assert.deepEqual(ranges([1, 2, 3]), [['grid', 1, undefined], ['rect', 1, 2], ['rect', 3, undefined], ['line', 2, undefined]]);
  assert.deepEqual(ranges([1, 2, 2, 3]), [['grid', 1, undefined], ['rect', 1, 3], ['rect', 4, undefined], ['line', 2, undefined]]);
  assert.deepEqual(ranges([2, 3]), [['grid', 1, undefined], ['rect', 1, 1], ['rect', 2, undefined], ['line', 1, undefined]]);
  assert.deepEqual(ranges([2, 1, 3]), [['grid', 1, undefined], ['rect', 1, 2], ['rect', 3, undefined], ['line', 1, 1], ['line', 3, undefined]]);
  assert.deepEqual(m.withSteps(lesson, [3, 1]).steps.map(s => s.caption), ['Third words', 'First words']);
  m.readLesson(m.withSteps(lesson, [2, 1, 3]));
});
await test('anything that is not plain lesson data is refused, and says where', () => {
  const shape = s => ({ ...plan, shapes: [s] }), step = s => ({ ...plan, steps: [s] });
  for (const [bad, why] of [
    ['<script>', /not a lesson file/], [[], /object with steps/], [{ steps: [] }, /1 to 100 steps/], [{ ...plan, v: 2 }, /newer version/], [{ ...plan, script: 'x' }, /script is not accepted/], [{ ...plan, background: 'url(x)' }, /background must be a colour/],
    [step({ caption: 'x', onclick: 'x' }), /Step 1: onclick is not accepted/], [step({ caption: 'x', picture: 'https://example.com/a.png' }), /Step 1: picture must be a PNG or JPEG/], [step({ caption: 'x', picture: 'data:image/svg+xml;base64,AAAA' }), /picture must be/],
    [shape({ type: 'video' }), /Shape 1: type must be one of/], [shape({ type: 'rect', x: 0, y: 0, w: -1, h: 1 }), /w must be a number/], [shape({ type: 'rect', x: 0, y: 0, w: 1, h: 1, from: 4 }), /from must be/], [shape({ type: 'rect', x: 0, y: 0, w: 1, h: 1, from: 2, to: 1 }), /to must be/],
    [shape({ type: 'grid', x: 0, y: 0, cell: 5, rows: ['02'], colors: [red] }), /rows must list/], [shape({ type: 'line', points: [[0, 0]] }), /points must list/], [shape({ type: 'text', x: 0, y: 0, text: 'a', href: 'x' }), /href is not accepted/],
  ]) assert.throws(() => m.readLesson(typeof bad === 'string' ? bad : JSON.parse(JSON.stringify(bad))), why, JSON.stringify(bad).slice(0, 120));
  assert.equal(m.lessonFileName('../a:b*?'), '.. a b.lesson.json');
});

console.log('The connector');
const dir = await mkdtemp(join(tmpdir(), 'pdfy-lesson-')), offline = await startOffline({ figuresDir: dir, outputDir: dir }), { call, connector, app } = offline;
const { document_id: id } = await call('create_document', { title: 'Slides', width: 960, height: 540, pages: 3 }), s = app.session;
const on = (page, args) => ({ document_id: id, page, ...args }), run = (name, args = {}, page = 1) => call(name, on(page, args));
const near = (a, b, tol = 0.01) => assert.ok(a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) <= tol), `${a} is not ${b}`);
const picture = async ({ data }) => { const img = await loadImage(Buffer.from(data, 'base64')), g = createCanvas(img.width, img.height).getContext('2d'); g.drawImage(img, 0, 0); return { w: img.width, at: (x, y) => [...g.getImageData(Math.round(x * img.width), Math.round(y * img.height), 1, 1).data.slice(0, 3)] }; };
const isNear = (a, b, what) => assert.ok(a.every((v, i) => Math.abs(v - b[i]) < 45), `${what ?? ''} ${a} is not ${b}`);
/** A file as the Windows app hands it over. */
const disk = (name, data, type = '') => [{ name, getFile: async () => new File([data], name, { type }) }];
let lesson;
await test('a lesson is added in proportion, read, seen step by step and changed, one undo step each', async () => {
  const added = await run('add_lesson', { rect: [100, 100, 500, 500], lesson: plan });
  lesson = added.annotation_id;
  near(added.rect, [100, 160, 500, 440]);
  assert.deepEqual([added.steps, added.file, s.undoLabel], [3, 'Splitting.lesson.json', 'Agent: add lesson']);
  const seen = await picture(await run('preview_lesson', { annotation_id: lesson, step: 1, width: 400 }));
  isNear(seen.at(225 / 400, 25 / 280), [0, 255, 0], 'step 1');
  isNear((await picture(await run('preview_lesson', { annotation_id: lesson, step: 3 }))).at(325 / 400, 25 / 280), [0, 0, 255], 'step 3');
  await run('update_lesson', { annotation_id: lesson, step: 2, caption: 'New words' });
  assert.deepEqual((await run('read_lesson', { annotation_id: lesson })).lesson.steps.map(x => x.caption), ['First words', 'New words', 'Third words']);
  s.undo();
  assert.equal((await run('read_lesson', { annotation_id: lesson })).lesson.steps[1].caption, 'Second words');
  await run('update_lesson', { annotation_id: lesson, rect: [0, 0, 800, 280] });
  near((await run('inspect_media')).items[0].rect, [200, 0, 600, 280]);
  s.undo();
});
await test('the page shows the finished lesson where it cannot play, such as in print', async () => {
  const sheet = await picture(await run('render_page')), at = (x, y) => sheet.at((100 + x) / 960, (540 - 440 + y) / 540);
  isNear(at(325, 25), [0, 0, 255], 'step 3');
  isNear(at(225, 25), [255, 255, 255], 'gone by step 3');
});
await test('on a page lying on its side it is upright and in proportion, on screen and in the file', async () => {
  const { document_id: side } = await call('create_document', { title: 'Side', width: 960, height: 540 }), at = args => ({ document_id: side, page: 1, ...args });
  await call('rotate_page', at({ degrees: 90 }));
  const { rect: [x0, y0, x1, y1] } = await call('add_lesson', at({ lesson: plan })), w = y1 - y0, h = x1 - x0;
  assert.ok(Math.abs(w / h - 400 / 280) < 0.01, `${w} by ${h}`);
  const sheet = await picture(await call('render_page', at({}))), seen = (x, y) => sheet.at((y0 + (x / 400) * w) / 540, (x0 + (y / 280) * h) / 960);
  isNear(seen(75, 25), [255, 0, 0], 'the board');
  isNear(seen(325, 25), [0, 0, 255], 'the blue square');
  isNear(seen(25, 25), [255, 255, 255], 'an empty cell');
});
await test('bad calls are refused and change nothing', async () => {
  const was = s.pages[0].annots;
  await assert.rejects(run('add_lesson', {}), /lesson or path/);
  await assert.rejects(run('add_lesson', { lesson: { ...plan, steps: 'x' } }), /steps must list/);
  await assert.rejects(run('add_lesson', { path: 'C:/a.lesson.json' }), /Windows app connector/);
  await assert.rejects(run('update_lesson', { annotation_id: lesson, caption: 'x' }), /go with step/);
  await assert.rejects(run('update_lesson', { annotation_id: lesson, step: 9, caption: 'x' }), /step must be/);
  await assert.rejects(run('preview_lesson', { annotation_id: 'none', step: 1 }), /inspect_media/);
  await assert.rejects(run('update_video', { annotation_id: lesson, loop: true }), /not a video/);
  await assert.rejects(connector.call('add_video', on(1, { path: 'C:/a.mp4' }), 'Test', disk('a.mp4', 'not a video at all')), /Only MP4, MOV and WebM/);
  assert.equal(s.pages[0].annots, was);
  const [mine] = (s.addAnnots(s.pages[2], [{ ...was[0], id: 'mine', author: 'Me' }]), s.pages[2].annots);
  await assert.rejects(run('update_lesson', { annotation_id: mine.id, step: 1, caption: 'x' }, 3), /added by an agent/);
  s.undo();
});
await test('a lesson file is read from the disk, and a video is added with its options', async () => {
  const added = await connector.call('add_lesson', on(3, { path: 'C:/x.lesson.json' }), 'Test', disk('x.lesson.json', JSON.stringify(plan)));
  assert.equal(added.file, 'Splitting (2).lesson.json', 'a name of its own');
  s.undo();
  const film = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3, 4, 5, 6, 7, 8]);
  const video = await connector.call('add_video', on(3, { path: 'C:/Heart.webm', rect: [0, 0, 320, 180], autoplay: true, full: true }), 'Test', disk('Heart.webm', film));
  assert.deepEqual([video.options, s.pages[2].annots[0].attachment.mime, s.pages[2].annots[0].attachment.video], [{ kind: 'video', autoplay: true, full: true }, 'video/webm', true]);
  await call('update_video', on(3, { annotation_id: video.annotation_id, autoplay: false, loop: true }));
  assert.deepEqual(s.pages[2].annots[0].media, { kind: 'video', full: true, loop: true });
});

console.log('In the place of an older video');
const film = new Uint8Array(2000).fill(7);
film.set([0x1a, 0x45, 0xdf, 0xa3]);
const FILE = 'Region-Splitting.webm';
await test('the old way to play it is saved: a pin, a page action with its note, and a replay button', async () => {
  await connector.call('pin_file', on(2, { path: 'C:/f', rect: [900, 10, 920, 34] }), 'Test', disk(FILE, film, 'video/webm'));
  await run('set_page_open_action', { action: { kind: 'play', file: FILE } }, 2);
  await run('add_button', { caption: 'Replay', rect: [700, 10, 800, 40], action: { kind: 'play', file: FILE } }, 2);
  await run('add_button', { caption: 'Next', rect: [820, 10, 880, 40], action: { kind: 'page', page: 3 } }, 2);
  await connector.call('pin_file', on(2, { path: 'C:/o', rect: [10, 10, 30, 34] }), 'Test', disk('Other.webm', film.slice(0, 900), 'video/webm'));
  s.addAnnots(s.pages[1], [{ id: 'own', kind: 'rect', rect: [300, 300, 400, 400], color: red, opacity: 1, width: 2, fill: green, author: 'Me' }]);
  await call('save_document_as', { document_id: id, file_name: 'Old' });
});
const blob = async name => new Blob([await readFile(join(dir, name))], { type: 'application/pdf' });
/** The saved file, opened as its own document that still knows its place on the disk. */
async function open(name) {
  const opened = await app.openPdfBlob(await blob(name), name);
  opened.handle = { name, getFile: async () => blob(opened.handle.name) };
  return opened;
}
let again, items;
await test('opened again, each part is listed with what it does and what an agent may take away', async () => {
  again = await open('Old.pdf');
  const found = await call('inspect_media', { document_id: again.id, page: 2, file: FILE });
  items = found.items;
  assert.deepEqual(items.map(i => i.type).sort(), ['action note', 'button', 'page-open action', 'pinned file']);
  assert.ok(items.every(i => i.removable), JSON.stringify(items.map(i => [i.type, i.removable])));
  assert.deepEqual([items.find(i => i.type === 'button').does, found.elsewhere, found.unsaved], [`Play ${FILE}`, [], false]);
  assert.equal(items.find(i => i.type === 'pinned file').bytes, 2000);
  const all = (await call('inspect_media', { document_id: again.id, page: 2 })).items;
  assert.equal(all.length, 6, 'the other button and pin are there too');
});
const lessonOn = (args, page = 2) => call('add_lesson', { document_id: again.id, page, lesson: plan, ...args });
await test('only the named things that do nothing but play that file can go; anything else stops it all', async () => {
  const page = again.pages[1], was = [page.annots, [...page.removed], page.openAction], all = (await call('inspect_media', { document_id: again.id, page: 2 })).items;
  const other = all.find(i => i.file === 'Other.webm').id, next = all.find(i => i.does === 'Go to a page').id, ids = items.map(i => i.id);
  await assert.rejects(lessonOn({ replaces: { file: FILE, items: [...ids, next] } }), /so it stays\. Nothing was changed/);
  await assert.rejects(lessonOn({ replaces: { file: FILE, items: [...ids, other] } }), /something else/);
  await assert.rejects(lessonOn({ replaces: { file: FILE, items: [page.annots.find(a => a.author === 'Me').id] } }), /Nothing on this page/);
  await assert.rejects(lessonOn({ replaces: { file: FILE, items: [items.find(i => i.type === 'pinned file').id] } }), /still plays Region-Splitting\.webm/);
  await assert.rejects(lessonOn({ replaces: { file: FILE } }), /must list 1 to 20 ids/);
  await assert.rejects(lessonOn({ replaces: { file: FILE, items: ids } }, 1), /Nothing on this page/);
  const pin = page.annots.find(a => a.attachment?.name === FILE), { author } = pin;
  pin.author = 'Me';
  await assert.rejects(lessonOn({ replaces: { file: FILE, items: ids } }), /made by the owner/);
  pin.author = author;
  assert.deepEqual([page.annots, page.removed, page.openAction], was);
  assert.equal(again.dirty, false);
});
await test('the lesson takes their place in one undo step, and everything else stays', async () => {
  const page = again.pages[1], before = page.annots.length;
  const done = await lessonOn({ rect: [100, 60, 860, 500], replaces: { file: FILE, items: items.map(i => i.id) } });
  assert.deepEqual(done.replaced.map(r => r.type).sort(), ['action note', 'button', 'page-open action', 'pinned file']);
  assert.deepEqual([page.openAction, page.annots.length], [null, before - 2 + 1]);
  assert.deepEqual((await call('inspect_media', { document_id: again.id, page: 2, file: FILE })).items, []);
  again.undo();
  assert.deepEqual([page.openAction, page.annots.length, page.removed], [undefined, before, []]);
  assert.equal((await call('inspect_media', { document_id: again.id, page: 2, file: FILE })).items.length, 4, 'one undo brings it all back');
  again.redo();
  assert.equal(page.openAction, null);
});
await test('saved and read again from the disk: the lesson is whole, the old video is gone, and the rest is untouched', async () => {
  await call('save_document_as', { document_id: again.id, file_name: 'New' });
  again.handle.name = 'New.pdf';
  const now = await call('inspect_media', { document_id: again.id, page: 2 }), saved = await call('inspect_media', { document_id: again.id, page: 2, saved: true });
  assert.match(saved.read_from, /disk/);
  assert.deepEqual(saved.items.map(i => i.type).sort(), ['button', 'lesson', 'pinned file']);
  const [here, there] = [now, saved].map(r => r.items.find(i => i.type === 'lesson'));
  assert.deepEqual([there.sha256, there.steps, there.title], [here.sha256, 3, 'Splitting']);
  const file = await readFile(join(dir, 'New.pdf')), doc = await PDFDocument.load(file), fields = doc.getForm().getFields();
  assert.equal(fields.length, 1, 'the replay button has left the form too');
  assert.equal(doc.getPage(1).node.lookupMaybe(PDFName.of('AA'), PDFDict), undefined, 'nothing happens when the page opens');
  assert.equal(file.includes(Buffer.from(film)), false, 'the bytes of the old video are not in the file');
  const fresh = await offline.reopen(await blob('New.pdf')), [one, two, three] = fresh.pages.map(p => p.annots);
  assert.deepEqual([one[0].media, two.find(a => a.media).media, three[0].media], [{ kind: 'lesson' }, { kind: 'lesson' }, { kind: 'video', full: true, loop: true }]);
  assert.deepEqual([three[0].attachment.name, three[0].attachment.video, three[0].attachment.mime], ['Heart.webm', true, 'video/webm']);
  const own = two.find(a => a.author === 'Me');
  assert.deepEqual([own.kind, own.fill, own.rect], ['rect', green, [300, 300, 400, 400]]);
  await call('update_lesson', { document_id: again.id, page: 2, annotation_id: two.find(a => a.media).id, step: 1, caption: 'Changed later' });
});
await test('a lesson that was only opened again can be moved and saved without losing its steps', async () => {
  const doc = await open('New.pdf'), at = (await call('inspect_media', { document_id: doc.id, page: 2 })).items.find(i => i.type === 'lesson');
  await call('update_lesson', { document_id: doc.id, page: 2, annotation_id: at.id, rect: [0, 0, 400, 280] });
  await call('save_document_as', { document_id: doc.id, file_name: 'Moved' });
  const last = await open('Moved.pdf'), [found] = (await call('inspect_media', { document_id: last.id, page: 2 })).items.filter(i => i.type === 'lesson');
  assert.equal(found.sha256, at.sha256);
  near(found.rect, [0, 0, 400, 280]);
});

await rm(dir, { recursive: true, force: true });
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
