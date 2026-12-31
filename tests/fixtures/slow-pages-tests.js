// Scrolling past pages that take long to draw: drawn ahead, and kept once drawn. When the thread for drawing cannot start,
// the window draws them itself, and never while the reader scrolls.
const app = window.__pdfy;
const results = [];
const wait = ms => new Promise(r => setTimeout(r, ms));
const ok = (v, m) => { if (!v) throw new Error(m); };
const until = async (fn, ms = 8000, what = 'condition') => { const t0 = performance.now(); while (performance.now() - t0 < ms) { const v = await fn(); if (v) return v; await wait(30); } throw new Error(`Timed out waiting for ${what}`); };
const viewer = () => app.viewer, page = i => app.session.pages[i], view = i => viewer().views.get(page(i).id);
const settled = () => until(() => [...viewer().views.values()].every(v => v.canvas && !v.needsRender && !v.task), 15000, 'pages to be drawn');
const goTo = async i => { viewer().goTo(i); await wait(120); await settled(); };
async function test(name, run) {
  console.log('TEST', name); const t0 = performance.now();
  try { await run(); results.push({ name, ok: true, ms: Math.round(performance.now() - t0) }); } catch (e) { results.push({ name, ok: false, error: String(e.stack ?? e) }); }
  await fetch('/__save/test-progress.json', { method: 'PUT', body: JSON.stringify({ done: results.length, passed: results.filter(r => r.ok).length, heapMB: 0, results }) });
}

const file = await (await fetch('/fixtures/huge-3000.pdf')).blob();
async function open() {
  await app.openFile(new File([file], 'huge-3000.pdf', { type: 'application/pdf' }));
  viewer().setFit('width');
  await until(() => app.session && view(0)?.canvas, 10000, 'the first page');
}
await open();

await test('The whole pages before and after are drawn ahead, even when they are more than a screen away', async () => {
  await goTo(5);
  ok(parseFloat(view(5).el.style.height) > viewer().scroller.clientHeight * 1.5, 'the page is not tall enough for this test');
  ok(view(4)?.canvas && view(6)?.canvas, 'a page beside this one is not drawn');
  ok(viewer().views.size <= 4, `too many pages are drawn: ${viewer().views.size}`);
});

await test('A slow page stays drawn after it scrolls away, and at most two do', async () => {
  await goTo(5);
  const slow = view(5), canvas = slow.canvas;
  slow.slow = true;
  await goTo(12);
  ok(view(5) === slow && slow.canvas === canvas && canvas.width > 0, 'the slow page was thrown away');
  ok(!view(4) && !view(6), 'pages that are quick to draw were kept');
  await goTo(5);
  ok(view(5) === slow && slow.canvas === canvas, 'the slow page was drawn again');
  for (const i of [5, 9, 13, 17]) { await goTo(i); view(i).slow = true; }
  await goTo(30);
  const kept = app.session.pages.slice(0, 27).filter(p => viewer().views.has(p.id)).length;
  ok(kept === 2, `${kept} slow pages were kept`);
});

await test('After a zoom, slow pages far away are let go', async () => {
  viewer().setScale(viewer().scale * 0.9); await wait(500); await settled();
  ok(!app.session.pages.slice(0, 26).some(p => viewer().views.has(p.id)), 'an outdated slow page was kept');
  viewer().setFit('width'); await settled();
});

await test('A page that takes long to draw is remembered as slow', async () => {
  await goTo(40);
  const v = view(40);
  ok(!v.slow, 'a quick page counts as slow');
  const pdfPage = app.session.pdfPage;
  app.session.pdfPage = async p => { await wait(350); return pdfPage.call(app.session, p); };
  try { v.needsRender = true; viewer().schedule(); await until(() => !v.needsRender && v.task === null && v.slow, 5000, 'the slow page to be noticed'); } finally { app.session.pdfPage = pdfPage; }
});

app.session.dirty = false; await app.closeSession(app.session);
const RealWorker = window.Worker;
window.Worker = class extends RealWorker { constructor(url, how) { if (String(url).includes('draw.worker')) throw new Error('Not in this test'); super(url, how); } };
await open();

await test('In the window: a slow page is not drawn while the reader scrolls, and is drawn after a pause', async () => {
  await goTo(20);
  const v = view(20), before = v.canvas, sc = viewer().scroller;
  v.slow = true;
  // Keep moving while the page needs drawing again, as after an edit.
  sc.scrollTop += 5; await wait(30);
  v.needsRender = true;
  for (let i = 0; i < 40; i++) { sc.scrollTop += i % 2 ? 6 : 8; await wait(25); ok(v.canvas === before, `drawn while scrolling, at step ${i}`); }
  await until(() => v.canvas !== before && !v.task, 3000, 'the page to be drawn after scrolling');
});

await test('In the window: other pages are drawn while a slow one waits', async () => {
  await goTo(20);
  const v = view(20), other = view(21), sc = viewer().scroller, was = v.canvas, wasOther = other.canvas;
  v.slow = true; sc.scrollTop += 5; await wait(30);
  v.needsRender = other.needsRender = true;
  for (let i = 0; i < 40 && other.canvas === wasOther; i++) { sc.scrollTop += 4; await wait(25); }
  ok(other.canvas !== wasOther, 'the next page waited for the slow one'); ok(v.canvas === was, 'the slow page did not wait');
});

window.Worker = RealWorker;
app.session.dirty = false; await app.closeSession(app.session);
export default { summary: { passed: results.filter(r => r.ok).length, failed: results.filter(r => !r.ok).length }, results };
