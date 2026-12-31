// The words of text boxes: selecting, copying and marking them with Pan and the marking tools, in live, saved,
// locked, turned and flattened boxes. Pointer input goes through the browser itself (window.__cdp).
const app = window.__pdfy;
const results = [];
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const ok = (value, message) => { if (!value) throw new Error(message); };
const eq = (a, b, what) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: got ${JSON.stringify(a)}, expected ${JSON.stringify(b)}`); };
const near = (a, b, by, what) => { if (Math.abs(a - b) > by) throw new Error(`${what}: got ${a}, expected about ${b}`); };
const closeAll = async () => { app.tools.cancel(); for (const s of [...app.sessions]) { s.dirty = false; await app.closeSession(s); } };
async function settle() {
  for (let i = 0; i < 150; i++) { const views = [...app.viewer.views.values()]; if (views.length && views.every(v => !v.needsRender && !v.task && v.page.ghostsLoaded !== false)) break; await wait(40); }
  await wait(150);
}
async function openBlob(blob, name = 'file.pdf') { await closeAll(); await app.openFile(new File([blob], name, { type: 'application/pdf' })); await settle(); app.setMode('view'); app.tools.setTool('hand'); return app.session; }
const open = async (name = 'normal.pdf') => openBlob(await (await fetch(`/fixtures/${name}`)).blob(), name);
const saved = async s => (await window.__api.buildFile(s, {})).blob;
const mouse = (type, x, y, extra = {}) => window.__cdp('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, ...extra });
async function drag(x0, y0, x1, y1) {
  await mouse('mouseMoved', x0, y0, { button: 'none', buttons: 0 });
  await mouse('mousePressed', x0, y0);
  for (let i = 1; i <= 8; i++) await mouse('mouseMoved', x0 + (x1 - x0) * i / 8, y0 + (y1 - y0) * i / 8);
  await mouse('mouseReleased', x1, y1);
  await wait(60);
}
async function click(x, y) { await mouse('mouseMoved', x, y, { button: 'none', buttons: 0 }); await mouse('mousePressed', x, y); await mouse('mouseReleased', x, y); await wait(60); }
async function dblclick(x, y) { await click(x, y); await mouse('mousePressed', x, y, { clickCount: 2 }); await mouse('mouseReleased', x, y, { clickCount: 2 }); await wait(80); }
function screen(page, px, py) {
  const v = app.viewer.views.get(page.id), r = v.el.getBoundingClientRect(), m = v.vp.m;
  return [r.left + m[0] * px + m[2] * py + m[4], r.top + m[1] * px + m[3] * py + m[5]];
}
const TEXT = 'Gradient descent moves the weights downhill';
const box = (extra = {}) => ({ id: 'bw', kind: 'text', rect: [150, 560, 450, 590], text: TEXT, color: '#111111', textColor: '#111111', opacity: 1, width: 0, fill: null, fontSize: 14, created: Date.now(), ...extra });
const nodeOf = id => app.viewer.scroller.querySelector(`.annot[data-id="${id}"]`);
/** Where some words of a box are in the window. */
function place(id, words) {
  const walk = document.createTreeWalker(nodeOf(id), NodeFilter.SHOW_TEXT), r = document.createRange(), parts = [];
  let all = '';
  while (walk.nextNode()) { parts.push({ n: walk.currentNode, at: all.length }); all += walk.currentNode.data; }
  const at = all.indexOf(words), end = at + words.length;
  if (at < 0) throw new Error(`"${words}" is not in the box: ${all}`);
  const spot = (i, last) => { const p = parts.find(p => (last ? i <= p.at + p.n.length : i < p.at + p.n.length)); return [p.n, i - p.at]; };
  r.setStart(...spot(at, false)); r.setEnd(...spot(end, true));
  return r.getBoundingClientRect();
}
const over = async (id, words) => { const r = place(id, words), y = r.top + r.height / 2; await drag(r.left + 0.5, y, r.right - 0.5, y); return getSelection().toString(); };
const bar = () => document.querySelector('.sel-bar');
const press = async label => { bar().querySelector(`[aria-label^="${label}"]`).click(); await wait(80); };
const now = (page, id = 'bw') => page.annots.find(a => a.id === id);
const marked = a => (a.marks ?? []).map(m => `${m.kind}:${a.text.slice(m.from, m.to)}`);
async function setup(extra, name) { const s = await open(name), page = s.pages[app.viewer.current]; app.viewer.setScale(1.4); app.viewer.goTo(0); await settle(); s.addAnnots(page, [box(extra)], 'Add'); await wait(80); return { s, page }; }

const progress = () => fetch('/__save/test-progress.json', { method: 'PUT', body: JSON.stringify({ done: results.length, passed: results.filter(r => r.ok).length, results, heapMB: 0 }) }).catch(() => {});
async function test(name, fn) {
  if (window.__only && !name.toLowerCase().includes(window.__only.toLowerCase())) return;
  console.log('TEST', name);
  const t0 = performance.now();
  try { const note = await fn(); results.push({ name, ok: true, note, ms: Math.round(performance.now() - t0) }); }
  catch (err) { results.push({ name, ok: false, error: String(err?.stack ?? err), ms: Math.round(performance.now() - t0) }); }
  getSelection()?.removeAllRanges();
  await progress();
}

await test('Dragging over the words of a text box selects them and leaves the box where it is', async () => {
  const { page } = await setup(), rect = JSON.stringify(now(page).rect);
  eq(await over('bw', 'moves the weights'), 'moves the weights', 'selected');
  eq(JSON.stringify(now(page).rect), rect, 'the box moved');
  ok(!bar().hidden, 'the bar for selected text shows');
  ok(!app.viewer.selection, 'the box is not chosen while its words are');
  await window.__shot('box-words-selected');
  // Dragging out of the box keeps the selection inside it.
  const r = place('bw', 'descent');
  await drag(r.left + 1, r.top + r.height / 2, r.left + 5, r.top + 260);
  eq(getSelection().toString(), TEXT.slice(9), 'dragged below the box');
});

await test('A click chooses the box; its edge and its empty space move it', async () => {
  const { page } = await setup();
  const r = place('bw', 'descent');
  await click(r.left + 10, r.top + r.height / 2);
  eq(app.viewer.selectedAnnot()?.annot.id, 'bw', 'chosen by a click on its words');
  ok(!getSelection().toString(), 'a click selects no words');
  let was = now(page).rect[0];
  const b = nodeOf('bw').querySelector('.annot-text').getBoundingClientRect();
  await drag(b.left + b.width * 0.3, b.top - 6, b.left + b.width * 0.3 + 60, b.top - 6);
  ok(now(page).rect[0] > was + 20, 'the band around it moved it');
  // Words can also be selected while the box is chosen.
  eq(await over('bw', 'weights'), 'weights', 'selected in a chosen box');
  app.viewer.select(null);
  was = now(page).rect[0];
  const e = nodeOf('bw').querySelector('.annot-text').getBoundingClientRect(), end = place('bw', 'downhill');
  ok(e.right - end.right > 12, 'there is empty space beside the words');
  await drag(e.right - 6, e.top + e.height / 2, e.right - 66, e.top + e.height / 2);
  ok(now(page).rect[0] < was - 20, 'the empty space moved it');
});

await test('A highlight belongs to its words: it moves, turns and undoes with the box, and comes off again', async () => {
  const { s, page } = await setup();
  await over('bw', 'the weights');
  await press('Highlight');
  eq(marked(now(page)), ['highlight:the weights'], 'marked');
  eq(page.annots.length, 1, 'no separate object lies on the box');
  const span = () => nodeOf('bw').querySelector('.words span[style*="background"]');
  eq(span().textContent, 'the weights', 'drawn on the words');
  await window.__shot('box-words-highlight');
  const a = now(page);
  s.replaceAnnot(page, a, { ...a, rect: [100, 460, 260, 520], angle: 20 }, 'Move');
  await wait(60);
  eq([...nodeOf('bw').querySelectorAll('.words span[style*="background"]')].map(x => x.textContent).join(''), 'the weights', 'still on the words after moving, narrowing and turning');
  s.undo(); await wait(60);
  await over('bw', 'the weights');
  await press('Highlight');
  eq(now(page).marks, undefined, 'the same again takes it off');
  s.undo(); await wait(60);
  eq(marked(now(page)), ['highlight:the weights'], 'undo brings it back');
});

await test('The Highlight and Underline tools work inside a text box', async () => {
  const { page } = await setup();
  app.tools.setTool('highlight');
  await over('bw', 'Gradient');
  app.tools.setTool('underline');
  await over('bw', 'Gradient descent');
  eq(marked(now(page)), ['highlight:Gradient', 'underline:Gradient descent'], 'marked with both tools');
  eq(app.tools.tool, 'underline', 'the tool stays in hand');
});

await test('Editing the text keeps the highlight on its words', async () => {
  const { page } = await setup();
  await over('bw', 'weights');
  await press('Highlight');
  const r = place('bw', 'descent');
  await dblclick(r.left + 10, r.top + r.height / 2);
  const ta = document.querySelector('textarea.inline-editor');
  ok(ta, 'a double-click still opens the box for typing');
  ta.value = `Remember: ${TEXT}`;
  ta.dispatchEvent(new Event('input', { bubbles: true }));
  app.tools.commitEdit(); await wait(80);
  eq(marked(now(page)), ['highlight:weights'], 'after typing in front of it');
});

for (const angle of [0, 27]) await test(`Words of a flattened box can be selected and highlighted, turned ${angle}°`, async () => {
  const { s, page } = await setup({ angle });
  app.flattenObjects([{ page, annots: [now(page)] }]); await wait(80);
  const w = place('bw', 'weights');
  if (!angle) eq(await over('bw', 'the weights'), 'the weights', 'selected in the flattened box');
  else {
    // Along the turned line of writing.
    const a = place('bw', 'm'), b = place('bw', 'w');
    await drag(a.left + 2, a.top + a.height / 2, b.left + 2, b.top + b.height / 2);
    ok(/^(m|o)oves the $|^moves the $/.test(getSelection().toString()), `selected “${getSelection().toString()}”`);
  }
  const chosen = getSelection().toString().trim();
  await press('Highlight');
  const mark = page.annots.find(a => a.kind === 'highlight');
  eq(mark?.contents, chosen, 'a highlight lies on the flattened words');
  const q = mark.quads[0], lean = Math.atan2(q[3] - q[1], q[2] - q[0]) * 180 / Math.PI;
  near(lean, angle, 0.6, 'it lies along the writing');
  near(Math.hypot(q[4] - q[0], q[5] - q[1]), 16, 3, 'it is one line high');
  await window.__shot(`box-words-flat-${angle}`);
  await dblclick(w.left + w.width / 2, w.top + w.height / 2);
  eq(getSelection().toString(), 'weights', 'a double-click selects a word');
  ok(!document.querySelector('textarea.inline-editor'), 'a flattened box does not open');
  eq(app.viewer.selectedAnnot()?.annot.id === 'bw', false, 'a flattened box cannot be chosen');
  s.dirty = false;
});

await test('Flattened, saved and opened again, the words are the page’s own', async () => {
  const { s, page } = await setup();
  app.flattenObjects([{ page, annots: [now(page)] }]);
  const at = s.pages.indexOf(page), again = await openBlob(await saved(s));
  app.viewer.goTo(at); await settle();
  const span = [...app.viewer.views.get(again.pages[at].id).textHost.querySelectorAll('span')].find(x => x.textContent.includes('Gradient descent'));
  ok(span, 'the words are in the page text');
  const r = span.getBoundingClientRect();
  await drag(r.left + 1, r.top + r.height / 2, r.right - 1, r.top + r.height / 2);
  ok(getSelection().toString().includes('radient descent'), `selected “${getSelection().toString()}”`);
});

await test('In a saved and reopened file the words of a box can be selected, and highlights are kept', async () => {
  const { s, page } = await setup();
  await over('bw', 'downhill'); await press('Highlight');
  s.addAnnots(page, [box({ id: 'plain', rect: [150, 500, 450, 530] })], 'Add');
  const at = s.pages.indexOf(page), again = await openBlob(await saved(s)), p = again.pages[at];
  app.viewer.goTo(at); await settle();
  const texts = p.annots.filter(a => a.kind === 'text');
  eq(texts.map(a => !!a.ghost), [true, true], 'both are read from the file');
  const was = texts.find(a => a.marks), plain = texts.find(a => !a.marks);
  eq(marked(was), ['highlight:downhill'], 'the highlight came back');
  eq(await over(plain.id, 'moves the'), 'moves the', 'selected in a box from the file');
  ok(getComputedStyle(nodeOf(plain.id).querySelector('.words')).color === 'rgba(0, 0, 0, 0)', 'the words are not drawn twice');
  await window.__shot('box-words-reopened');
  await press('Highlight');
  eq(marked(now(p, plain.id)), ['highlight:moves the'], 'and highlighted');
  await over(was.id, 'downhill'); await press('Highlight');
  eq(now(p, was.id).marks, undefined, 'an old highlight comes off');
});

await test('A Markdown note, a callout and Arabic text can be marked too', async () => {
  const { page, s } = await setup({ id: 'md', markdown: true, rect: [150, 400, 450, 590], text: '## Main idea\n\nThe **loss** goes down $x^2$ slowly\n\n- [x] first point\n- second point', fontSize: 13 });
  await wait(600);
  eq(await over('md', 'loss goes'), 'loss goes', 'selected across bold and plain words');
  await press('Highlight');
  await over('md', 'second'); await press('Underline');
  const spans = () => [...nodeOf('md').querySelectorAll('.words span[style]')].map(x => x.textContent);
  eq(spans(), ['loss', ' goes', 'second'], 'marked in the note');
  await window.__shot('box-words-note');
  const a = now(page, 'md');
  app.tools.openEditor(app.viewer.views.get(page.id), a, false); await wait(300);
  [...document.querySelectorAll('.md-editor-action')].find(b => b.textContent.includes('Source')).click();
  const src = document.querySelector('.md-editor-source'); src.value = src.value.replace('Main idea', 'The main idea of it'); src.dispatchEvent(new Event('input'));
  await app.tools.settle(); await wait(300);
  eq(spans(), ['loss', ' goes', 'second'], 'still on the same words after an edit');
  s.addAnnots(page, [box({ id: 'co', kind: 'callout', rect: [150, 640, 400, 670], pts: [120, 630], width: 1 }), box({ id: 'ar', rect: [150, 600, 400, 630], text: 'مرحبا بالعالم الجديد' })], 'Add'); await wait(80);
  eq(await over('co', 'moves'), 'moves', 'selected in a callout');
  const r = place('ar', 'بالعالم'), y = r.top + r.height / 2;
  await drag(r.right - 0.5, y, r.left + 0.5, y);
  eq(getSelection().toString().trim(), 'بالعالم', 'selected in Arabic');
});

await test('Selecting the page’s own words across a text box is not broken off by it', async () => {
  const s = await open(), page = s.pages[app.viewer.current], v = app.viewer.views.get(page.id);
  const lines = [...v.textHost.querySelectorAll('span')].filter(x => !x.children.length && x.textContent.trim().length > 12).map(x => ({ x, r: x.getBoundingClientRect() })).filter(l => l.r.top > 120 && l.r.bottom < innerHeight - 160);
  ok(lines.length > 2, 'the page has lines on the screen');
  const a = lines[0], b = lines[Math.min(3, lines.length - 1)], pageBox = v.el.getBoundingClientRect(), k = app.viewer.scale;
  // A box in the way between the first line and the last.
  const mid = (a.r.bottom + b.r.top) / 2, h = page.view[3];
  s.addAnnots(page, [box({ rect: [(a.r.left - pageBox.left) / k, h - (mid + 8 - pageBox.top) / k, (a.r.left - pageBox.left) / k + 260, h - (mid - 8 - pageBox.top) / k], fontSize: 10 })], 'Add'); await wait(80);
  await drag(a.r.left + 2, a.r.top + a.r.height / 2, b.r.left + 60, b.r.top + b.r.height / 2);
  const got = getSelection().toString();
  ok(got.includes(a.x.textContent.trim().slice(3, 10)) && !got.includes('Gradient'), `selected “${got.slice(0, 80)}”`);
});

await test('A frame around a box, several chosen boxes and a locked box', async () => {
  const { s, page } = await setup();
  s.addAnnots(page, [box({ id: 'frame', kind: 'rect', rect: [140, 550, 460, 600], width: 2, text: undefined }), box({ id: 'two', rect: [150, 480, 450, 510] })], 'Add'); await wait(80);
  eq(await over('bw', 'weights'), 'weights', 'selected inside a frame');
  app.viewer.choose(page.id, ['bw', 'two']);
  const r = place('two', 'weights'), was = now(page, 'bw').rect[0];
  await drag(r.left + 4, r.top + r.height / 2, r.left + 64, r.top + r.height / 2);
  ok(now(page, 'bw').rect[0] > was + 20 && now(page, 'two').rect[0] > was + 20, 'boxes chosen together move together');
  app.viewer.select(null);
  const two = now(page, 'two');
  s.replaceAnnot(page, two, { ...two, locked: true }, 'Lock'); await wait(60);
  eq(await over('two', 'weights'), 'weights', 'selected in a locked box');
  await press('Highlight');
  ok(!now(page, 'two').marks && page.annots.some(a => a.kind === 'highlight'), 'a locked box is not changed; the highlight lies on it');
});

await closeAll();
const summary = { done: results.length, passed: results.filter(r => r.ok).length, failed: results.filter(r => !r.ok).length };
await progress();
export default { summary, results };
