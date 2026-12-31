// Zooming: nothing moves when it ends, the wheel is followed smoothly, words stay under their text, and pages are drawn
// beside the window exactly as the window would draw them.
const app = window.__pdfy, A = window.__api, B = window.__ownerBatch;
const results = [];
const wait = ms => new Promise(r => setTimeout(r, ms));
const ok = (v, m) => { if (!v) throw new Error(m); };
const until = async (fn, ms = 8000, what = 'condition') => { const t0 = performance.now(); while (performance.now() - t0 < ms) { const v = await fn(); if (v) return v; await wait(20); } throw new Error(`Timed out waiting for ${what}`); };
const v = () => app.viewer, view = i => v().views.get(app.session.pages[i].id);
const sharp = () => until(() => !v().zoomPreview && [...v().views.values()].every(p => p.canvas && !p.needsRender && !p.task && p.renderedAt === v().scale), 15000, 'sharp pages');
const at = () => Object.fromEntries([...v().views.values()].map(p => { const r = p.el.getBoundingClientRect(); return [app.session.indexOfPage(p.page), [r.left, r.top, r.width, r.height]]; }));
const spot = (fx, fy) => { const r = v().scroller.getBoundingClientRect(); return [r.left + r.width * fx, r.top + r.height * fy]; };
async function test(name, run) {
  console.log('TEST', name); const t0 = performance.now();
  try { await run(); results.push({ name, ok: true, ms: Math.round(performance.now() - t0) }); } catch (e) { results.push({ name, ok: false, error: String(e.stack ?? e) }); }
  await fetch('/__save/test-progress.json', { method: 'PUT', body: JSON.stringify({ done: results.length, passed: results.filter(r => r.ok).length, heapMB: 0, results }) });
}
async function open(name) {
  if (app.session) { app.session.dirty = false; await app.closeSession(app.session); }
  await app.openFile(new File([await (await fetch(`/fixtures/${name}`)).blob()], name, { type: 'application/pdf' }));
  await until(() => app.session && view(0)?.canvas, 10000, 'the first page');
}
const settings = { ...B.getSettings() };

await open('huge-3000.pdf');
for (const [name, layout, page, start, down] of [
  ['one narrow page in the middle of the window', 'continuous', 3, 0.7, 60], ['the start of the document', 'continuous', 0, 0.9, 0], ['the end of the document', 'continuous', 2999, 0.9, 1e6],
  ['wide pages', 'continuous', 40, 2, 300], ['two pages side by side', 'facing', 6, 0.6, 40], ['one page at a time', 'single', 5, 0.8, 0],
]) await test(`Nothing moves when a zoom ends: ${name}`, async () => {
  v().setLayout(layout); v().setScale(start); await wait(200); v().goTo(page, down); await wait(80); await sharp();
  for (const [k, x, y] of [[1.7, .3, .7], [0.45, .8, .2], [1.31, .5, .5], [0.8, .1, .9]]) {
    const [px, py] = spot(x, y);
    // In steps, as a gesture arrives.
    const from = v().zoomScale; for (let i = 1; i <= 5; i++) v().previewZoom(from * k ** (i / 5), px, py);
    ok(v().zoomPreview, 'the zoom was not shown first');
    const before = at(), bars = [v().scroller.clientWidth, v().scroller.clientHeight];
    v().finishZoom();
    const after = at();
    // A scroll bar that goes away gives the pages more room, so they may move by half its width.
    const slack = bars[0] === v().scroller.clientWidth && bars[1] === v().scroller.clientHeight ? 1.6 : 20;
    for (const i of Object.keys(before)) if (after[i]) before[i].forEach((n, j) => ok(Math.abs(n - after[i][j]) < slack, `page ${+i + 1} moved by ${(after[i][j] - n).toFixed(1)} (${['left', 'top', 'width', 'height'][j]}) at ${k}`));
    await sharp();
  }
});
v().setLayout('continuous');

await test('The spot under the pointer stays there, also when the pointer moves during a zoom', async () => {
  v().setScale(2.6); await wait(200); v().goTo(10, 200); await wait(80); await sharp();
  const under = (x, y) => { for (const [i, r] of Object.entries(at())) if (y >= r[1] && y <= r[1] + r[3]) return [i, (x - r[0]) / r[2], (y - r[1]) / r[3]]; };
  let [x, y] = spot(.4, .4); let was = under(x, y);
  v().previewZoom(3.1, x, y); let now = under(x, y);
  ok(was[0] === now[0] && Math.abs(was[1] - now[1]) < .002 && Math.abs(was[2] - now[2]) < .002, `the spot moved: ${was} to ${now}`);
  [x, y] = spot(.6, .55); was = under(x, y); v().previewZoom(3.6, x, y); v().finishZoom(); now = under(x, y);
  ok(was[0] === now[0] && Math.abs(was[1] - now[1]) < .002 && Math.abs(was[2] - now[2]) < .002, `the spot moved after the pointer did: ${was} to ${now}`);
  // Two fingers that move take the page along.
  await sharp(); [x, y] = spot(.5, .5); was = under(x, y); v().previewZoom(3.6, x, y, 'fingers'); v().previewZoom(3.7, x + 60, y - 40, 'fingers'); now = under(x + 60, y - 40);
  ok(was[0] === now[0] && Math.abs(was[1] - now[1]) < .002 && Math.abs(was[2] - now[2]) < .002, `the page did not follow the fingers: ${was} to ${now}`);
  v().finishZoom(); await sharp();
});

await test('A turn of the wheel is followed smoothly, without a layout for each step', async () => {
  v().setScale(1); await wait(200); await sharp();
  const wide = () => view(v().current).el.getBoundingClientRect().width, start = wide(), rows = v().rows, [x, y] = spot(.5, .5), seen = [];
  v().previewZoom(1.5, x, y, 'glide');
  for (let t0 = performance.now(); performance.now() - t0 < 150;) { await new Promise(r => requestAnimationFrame(r)); seen.push(wide() / start); }
  ok(v().rows === rows && v().scale === 1, 'the pages were laid out on the way');
  ok(v().zoomScale === 1.5, 'the zoom shown is not the one chosen');
  ok(seen.length < 4 || new Set(seen.map(n => n.toFixed(3))).size > 3, `it jumped: ${seen.map(n => n.toFixed(2))}`);
  ok(seen.every((n, i) => !i || n >= seen[i - 1] - 1e-6) && seen.at(-1) <= 1.501, `it did not grow steadily: ${seen.map(n => n.toFixed(2))}`);
  await until(() => !v().zoomPreview, 1000, 'the zoom to end'); ok(v().scale === 1.5, `it ended at ${v().scale}`);
});

await test('Zooming far out shows the pages that come into view', async () => {
  v().setScale(3); await wait(200); v().goTo(20, 400); await wait(80); await sharp();
  const [x, y] = spot(.5, .5); for (let s = 3; s > .25; s *= .9) v().previewZoom(s, x, y);
  const host = v().scroller.getBoundingClientRect(), shown = Object.values(at()).filter(r => r[1] < host.bottom && r[1] + r[3] > host.top);
  const top = Math.min(...shown.map(r => r[1])), bottom = Math.max(...shown.map(r => r[1] + r[3]));
  ok(top <= host.top + 30 && bottom >= host.bottom - 30, `empty space above or below: ${top}..${bottom} in ${host.top}..${host.bottom}`);
  v().finishZoom(); await sharp(); ok(v().views.size < 40, 'too many pages are kept');
});

await test('A zoom ends straight away for scrolling, going to a page and Space', async () => {
  v().setScale(1.2); await wait(200); await sharp();
  const [x, y] = spot(.5, .5);
  v().previewZoom(1.4, x, y); v().scroller.dispatchEvent(new WheelEvent('wheel', { deltaY: 40, clientX: x, clientY: y, bubbles: true, cancelable: true })); ok(!v().zoomPreview && v().scale === 1.4, 'the wheel');
  v().previewZoom(1.6, x, y); v().goTo(50); ok(!v().zoomPreview && v().scale === 1.6 && v().current === 50, 'going to a page');
  v().previewZoom(1.3, x, y); v().glidePage(1); ok(!v().zoomPreview && v().scale === 1.3, 'Space'); v().stopGlide();
});

await open('reading.pdf');
await test('Words stay under their text at every zoom, and are not laid out again', async () => {
  const word = () => [...view(0).textHost.querySelectorAll('span')].find(s => s.textContent.trim().length > 5);
  await until(word, 8000, 'the text'); const el = word(), size = getComputedStyle(el).fontSize;
  const share = () => { const p = view(0).el.getBoundingClientRect(), r = el.getBoundingClientRect(); return [(r.left - p.left) / p.width, (r.top - p.top) / p.height, r.width / p.width, r.height / p.height]; };
  v().setScale(1); await wait(200); const was = share();
  for (const s of [.5, 1.7, 4, 9]) { v().setScale(s); await wait(160); const now = share(); ok(now.every((n, i) => Math.abs(n - was[i]) < .002), `at ${s}: ${now.map(n => n.toFixed(4))} from ${was.map(n => n.toFixed(4))}`); ok(el.isConnected && getComputedStyle(el).fontSize === size, 'the text was laid out again'); }
  v().setScale(1.5); await wait(200); await sharp();
  const r = el.getBoundingClientRect(), hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  ok(hit === el || !(r.top > 0 && r.bottom < innerHeight), 'the word cannot be pointed at where it shows');
});

/** A page of clips: curves, one inside another, turned, thin, with a hole, and see-through. */
function clipsPdf() {
  const circle = (x, y, r) => { const k = .5523 * r; return `${x + r} ${y} m ${x + r} ${y + k} ${x + k} ${y + r} ${x} ${y + r} c ${x - k} ${y + r} ${x - r} ${y + k} ${x - r} ${y} c ${x - r} ${y - k} ${x - k} ${y - r} ${x} ${y - r} c ${x + k} ${y - r} ${x + r} ${y - k} ${x + r} ${y} c h `; };
  const bands = (x, y, w, h) => Array.from({ length: 10 }, (_, i) => `${i / 10} ${1 - i / 10} .4 rg ${x} ${y + i * h / 10} ${w} ${h / 10 + .3} re f`).join(' ');
  const minus = (x, y) => `q ${x} ${y} 9 .72 re W n 0 g ${x} ${y} 9 .72 re f Q`;
  const body = ['.9 .95 1 rg 0 0 400 500 re f', `q ${circle(100, 400, 60)} W n ${bands(30, 330, 140, 140)} Q`, `q ${circle(280, 400, 60)} W n ${circle(310, 420, 50)} W n ${bands(200, 330, 160, 140)} Q`,
    `q .866 .5 -.5 .866 100 200 cm 0 0 80 50 re W n ${bands(-20, -20, 140, 110)} Q`, `q ${circle(280, 240, 60)} W n ${bands(200, 170, 160, 140)} q ${circle(280, 240, 30)} W n 1 0 0 rg 200 170 160 140 re f Q 0 0 1 rg 270 200 60 6 re f Q`,
    'q 40 100 .5 60 re W n 0 g 0 0 400 500 re f Q q 60 100.3 80 .6 re W n 0 g 0 0 400 500 re f Q', ...Array.from({ length: 8 }, (_, i) => minus(20 + i * 14, 20.13 + i * 1.37)),
    `q ${circle(280, 90, 45)} ${circle(280, 90, 25)} W* n ${bands(200, 30, 160, 140)} Q`, `q /G gs ${circle(100, 60, 30)} W n 1 .5 0 rg 0 0 400 500 re f Q`].join('\n');
  const objs = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>', '<</Type/Page/Parent 2 0 R/MediaBox[0 0 400 500]/Contents 4 0 R/Resources<</ExtGState<</G<</ca .5/BM/Multiply>>>>>>>>', `<</Length ${body.length}>>stream\n${body}\nendstream`];
  let pdf = '%PDF-1.4\n'; const from = objs.map((o, i) => { const n = pdf.length; pdf += `${i + 1} 0 obj${o}endobj\n`; return n; }), x = pdf.length;
  return pdf + `xref\n0 5\n0000000000 65535 f \n${from.map(n => String(n).padStart(10, '0') + ' 00000 n \n').join('')}trailer<</Size 5/Root 1 0 R>>startxref\n${x}\n%%EOF`;
}
app.session.dirty = false; await app.closeSession(app.session);
await app.openFile(new File([clipsPdf()], 'clips.pdf', { type: 'application/pdf' })); await until(() => view(0)?.canvas, 8000, 'the page of clips');

await test('Pages drawn beside the window look as if the window drew them: curves, thin lines and minus signs', async () => {
  const page = await app.session.pdfPage(app.session.pages[0]);
  for (const scale of [1, 1.25, 1.6, 2.5]) {
    const viewport = page.getViewport({ scale }), w = Math.ceil(viewport.width), ht = Math.ceil(viewport.height);
    const draw = async aside => { const c = document.createElement('canvas'); c.width = w; c.height = ht; const ctx = aside ? null : c.getContext('2d', { alpha: false }); const task = page.render(aside ? { canvas: c, viewport } : { canvas: null, canvasContext: ctx, viewport }); await task.promise; ok(!!task.isWorkerRendering === aside, `drawn ${aside ? 'in' : 'beside'} the window`); return A.pixelsOf(c, 0, 0, w, ht); };
    const a = await draw(false), b = await draw(true); let far = 0, most = 0;
    for (let i = 0; i < a.length; i += 4) { const d = Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2])); most = Math.max(most, d); if (d > 24) far++; }
    // The window rounds how much of a pixel a clip covers to quarters.
    ok(most < 90 && far < w * ht * .0015, `at ${scale}: ${far} pixels differ, by up to ${most}`);
  }
});

await test('The page on screen is drawn beside the window, and its colours can be read', async () => {
  v().setScale(1.5); await wait(200); await sharp();
  const p = view(0), k = p.canvas.width / 400, [r, g, b] = A.pixelsOf(p.canvas, 5 * k, 5 * k);
  ok(Math.abs(r - 230) < 3 && Math.abs(g - 242) < 3 && b > 250, `the background reads as ${r}, ${g}, ${b}`);
  ok(p.canvas.getContext('2d') === null, 'the finished picture was copied instead of handed over');
});

await test('Night: a zoom never shows a page in its own bright colours', async () => {
  app.setReading('night'); await until(() => view(0).looks.size, 4000, 'the night look');
  v().setScale(1); await wait(200); await sharp(); let bright = 0, frames = 0, on = true;
  const watch = () => { const p = view(0); if (p?.canvas && getComputedStyle(p.canvas).display !== 'none') bright++; frames++; if (on) requestAnimationFrame(watch); }; requestAnimationFrame(watch);
  const [x, y] = spot(.5, .4); for (let i = 1; i <= 6; i++) { v().previewZoom(1 + i * .1, x, y, 'glide'); await wait(40); }
  await until(() => !v().zoomPreview, 2000, 'the zoom to end'); await sharp(); await wait(100); on = false; app.setReading('normal');
  ok(frames > 5 && !bright, `bright in ${bright} of ${frames} frames`);
  await until(() => !view(0).looks.size, 3000, 'the normal look');
});

B.saveSettings(settings);
app.session.dirty = false; await app.closeSession(app.session);
export default { summary: { passed: results.filter(r => r.ok).length, failed: results.filter(r => !r.ok).length }, results };
