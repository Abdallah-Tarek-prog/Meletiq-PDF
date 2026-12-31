// Tests for the 2026-11-10 additions, with real mouse and keyboard input: curved, double and
// control arrows and dashed lines; "…" in text boxes that are too small; word lookup only when
// asked; page reordering in the page editor; Pan that cannot get stuck and selects text beside
// words; flattening single objects and kinds; pictures from other apps that stay pictures when
// moved; auto-correct; resizable and floating panes; and keyboard navigation.
// Run: node tests/browser-run.mjs --fixture new-features-tests.js
const app = window.__pdfy, A = window.__api;
const results = [];
const wait = ms => new Promise(r => setTimeout(r, ms));
const fx = async name => { const r = await fetch(`/fixtures/${name}`); return new File([await r.blob()], name, { type: 'application/pdf' }); };
const closeAll = async () => { if (app.splitView) app.toggleSplitView(); for (const s of [...app.sessions]) { s.dirty = false; await app.closeSession(s); } };
const only = window.__only ? new RegExp(window.__only, 'i') : null;

async function test(name, fn) {
  if (only && !only.test(name)) return;
  console.log('TEST', name);
  const t0 = performance.now();
  try {
    const note = await fn();
    results.push({ ok: true, name, ms: Math.round(performance.now() - t0), note });
  } catch (err) {
    results.push({ ok: false, name, error: String(err?.message ?? err) });
  }
  for (const s of app.sessions) s.dirty = false;
  document.querySelectorAll('.overlay-bg, .dict-pop, .dropdown, .ctx-menu, .pe-ghost').forEach(d => d.remove());
  app.pageEditor.close();
  await fetch('/__save/test-progress.json', { method: 'PUT', body: JSON.stringify({ done: results.length, passed: results.filter(r => r.ok).length, heapMB: Math.round(performance.memory.usedJSHeapSize / 1048576), results }, null, 1) });
}
const ok = (v, msg) => { if (!v) throw new Error(msg ?? 'check failed'); };
const near = (a, b, tol, msg) => { if (Math.abs(a - b) > tol) throw new Error(`${msg}: got ${Math.round(a * 100) / 100}, expected about ${Math.round(b * 100) / 100}`); };
async function settle(ms = 4000) {
  const start = performance.now();
  while (performance.now() - start < ms) {
    const views = [...app.viewer.views.values()];
    if (views.length && views.every(v => !v.needsRender && !v.task)) break;
    await wait(40);
  }
  await wait(80);
}
const until = async (fn, ms = 6000, what = 'condition') => {
  const t0 = performance.now();
  while (performance.now() - t0 < ms) { const v = await fn(); if (v) return v; await wait(50); }
  throw new Error(`Timed out waiting for ${what}`);
};
async function openFixture(name, keep = false) {
  if (!keep) await closeAll();
  await app.openFile(await fx(name));
  await until(() => app.session?.name === name, 6000, 'the document');
  await settle();
  return app.session;
}
const mouse = (type, x, y, o = {}) => window.__cdp('Input.dispatchMouseEvent', { type, x, y, button: o.button ?? 'left', buttons: type === 'mouseReleased' || (type === 'mouseMoved' && o.up) ? 0 : (o.buttons ?? 1), clickCount: o.clickCount ?? 1, modifiers: o.modifiers ?? 0 });
async function drag(x0, y0, x1, y1, steps = 10, o = {}) {
  await mouse('mouseMoved', x0, y0, { up: true });
  await mouse('mousePressed', x0, y0, o);
  for (let i = 1; i <= steps; i++) { await mouse('mouseMoved', x0 + ((x1 - x0) * i) / steps, y0 + ((y1 - y0) * i) / steps, o); await wait(12); }
  await mouse('mouseReleased', x1, y1, o);
  await wait(60);
}
async function click(x, y, count = 1) {
  for (let c = 1; c <= count; c++) { await mouse('mousePressed', x, y, { clickCount: c }); await mouse('mouseReleased', x, y, { clickCount: c }); }
  await wait(60);
}
const VK = { Backspace: 8, Tab: 9, Enter: 13, Escape: 27, ' ': 32, PageUp: 33, PageDown: 34, End: 35, Home: 36, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Delete: 46 };
async function press(key, modifiers = 0) {
  const code = key === ' ' ? 'Space' : key.length === 1 ? `Key${key.toUpperCase()}` : key;
  const vk = VK[key] ?? key.toUpperCase().charCodeAt(0);
  const text = key === ' ' && !(modifiers & 2) ? ' ' : key === 'Enter' ? '\r' : undefined;
  await window.__cdp('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', key, code, windowsVirtualKeyCode: vk, modifiers, text, unmodifiedText: text });
  await window.__cdp('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, modifiers });
  await wait(40);
}
async function typeText(text) { for (const ch of text) { await window.__cdp('Input.insertText', { text: ch }); await wait(8); } await wait(40); }
const centre = el => { const r = el.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };
/** Screen point of a PDF point on a mounted page. */
function screenAt(page, px, py) {
  const v = app.viewer.views.get(page.id);
  const r = v.el.getBoundingClientRect(), m = v.vp.m;
  return [r.left + m[0] * px + m[2] * py + m[4], r.top + m[1] * px + m[3] * py + m[5]];
}
/** Scrolls so a PDF point on a page sits in the middle of the view, then returns its screen point. */
async function reveal(page, px, py) {
  const index = app.session.pages.indexOf(page);
  if (!app.viewer.views.get(page.id)) { app.viewer.goTo(index); await settle(); }
  const sc = app.viewer.scroller, host = sc.getBoundingClientRect();
  const [, y] = screenAt(page, px, py);
  sc.scrollTop += y - (host.top + host.height * 0.45);
  await settle();
  return screenAt(page, px, py);
}
async function savedCopy(session, options = {}) { return (await A.buildFile(session, options)).blob; }
async function reopen(blob) { const r = await A.openPdf(blob, async () => null); return { pdf: r.pdf, close: () => r.close() }; }
async function pixel(pdf, pageNo, px, py, scale = 1) {
  const page = await pdf.getPage(pageNo);
  const vp = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(vp.width); canvas.height = Math.ceil(vp.height);
  await page.render({ canvas, viewport: vp }).promise;
  const [x, y] = vp.convertToViewportPoint(px, py);
  const d = canvas.getContext('2d').getImageData(Math.round(x), Math.round(y), 1, 1).data;
  canvas.width = 0;
  return [d[0], d[1], d[2]];
}

await closeAll();
localStorage.removeItem('pdfy.splitLayout');
localStorage.removeItem('pdfy.autocorrectIgnore');

// ---- 1. Curved, double and control arrows, and dashed lines ----

await test('Curved, double and control arrows draw with the mouse, bend, take dashes and survive saving', async () => {
  const s = await openFixture('normal.pdf');
  app.viewer.setFit('width'); await settle();
  const page = s.pages[0];
  app.setMode('edit');
  const count = () => page.annots.length;
  // Curved arrow: drag from start to end.
  app.tools.setTool('curve-arrow');
  await reveal(page, 300, 470);
  let [x0, y0] = screenAt(page, 120, 480), [x1, y1] = screenAt(page, 330, 520);
  await drag(x0, y0, x1, y1);
  const curved = page.annots[page.annots.length - 1];
  ok(curved?.kind === 'arrow' && curved.bend && curved.pts.length === 4, `a curved arrow was made: ${JSON.stringify(curved && { kind: curved.kind, bend: curved.bend })}`);
  // Its middle handle bends it further.
  const handle = await until(() => document.querySelector('.sel-bend'), 2000, 'the bend handle');
  const before = [...curved.bend];
  const [hx, hy] = centre(handle);
  await drag(hx, hy, hx + 10, hy + 70);
  const bent = page.annots.find(a => a.id === curved.id);
  ok(bent.bend && Math.hypot(bent.bend[0] - before[0], bent.bend[1] - before[1]) > 20, 'dragging the middle handle changed the bend');
  // Double-clicking the handle makes it straight again, and undo bends it back.
  await click(...centre(document.querySelector('.sel-bend')), 2);
  ok(!page.annots.find(a => a.id === curved.id).bend, 'double-click straightened it');
  s.undo();
  ok(page.annots.find(a => a.id === curved.id).bend, 'undo bent it again');
  // Double arrow.
  app.tools.setTool('double-arrow');
  [x0, y0] = screenAt(page, 360, 470); [x1, y1] = screenAt(page, 540, 470);
  await drag(x0, y0, x1, y1);
  const dbl = page.annots[page.annots.length - 1];
  ok(dbl.kind === 'arrow' && dbl.heads === 'both', 'a double arrow has heads at both ends');
  // Dashed, from the style bar.
  const lineSel = await until(() => document.querySelector('.style-bar select[aria-label="Line style"]'), 2000, 'the line style list');
  lineSel.value = 'dash'; lineSel.dispatchEvent(new Event('change'));
  await until(() => page.annots.find(a => a.id === dbl.id)?.dash === 'dash', 2000, 'the dash');
  ok(document.querySelector(`[data-id="${dbl.id}"] path[stroke-dasharray]`), 'the dashes show on screen');
  // Heads can be changed for any line.
  const headSel = document.querySelector('.style-bar select[aria-label="Arrowheads"]');
  ok(headSel && headSel.value === 'both', 'the heads list shows both ends');
  // Control arrow: click points, double-click to finish.
  app.tools.setTool('control-arrow');
  const n0 = count();
  for (const [px, py] of [[100, 420], [200, 380], [300, 430]]) await click(...screenAt(page, px, py));
  await click(...screenAt(page, 420, 390), 2);
  const ctl = page.annots[page.annots.length - 1];
  ok(count() === n0 + 1 && ctl.kind === 'polyline' && ctl.smooth && ctl.heads === 'end' && ctl.pts.length === 8, `a control arrow through 4 points: ${JSON.stringify(ctl && { kind: ctl.kind, n: ctl.pts?.length, heads: ctl.heads })}`);
  ok(document.querySelectorAll('.sel-point').length === 4, 'each point has a handle');
  // Move its second point.
  const [px2, py2] = centre(document.querySelectorAll('.sel-point')[1]);
  await drag(px2, py2, px2, py2 - 40);
  ok(page.annots.find(a => a.id === ctl.id).pts[3] > ctl.pts[3] + 10, 'dragging a point moved it');
  await window.__shot('new-shapes');
  // Saved: curves become polylines other apps can read, with their arrowheads and dashes.
  const blob = await savedCopy(s);
  const doc = await reopen(blob);
  try {
    const annots = await (await doc.pdf.getPage(1)).getAnnotations();
    const polys = annots.filter(a => a.subtype === 'PolyLine');
    ok(polys.length >= 2 && polys.every(p => p.lineEndings?.[1] === 'ClosedArrow'), `curved and control arrows saved with heads: ${JSON.stringify(polys.map(p => p.lineEndings))}`);
    const line = annots.find(a => a.subtype === 'Line');
    ok(line && line.lineEndings?.join() === 'ClosedArrow,ClosedArrow' && line.borderStyle?.style === 2, `double arrow saved with two heads and dashes: ${JSON.stringify(line && { le: line.lineEndings, bs: line.borderStyle?.style })}`);
  } finally { await doc.close(); }
  // Reopened in this app, they are curves again: the bend handle, and the control arrow's own 4 points.
  app.tools.setTool('hand'); app.setMode('view');
  const again = await app.openPdfBlob(blob, 'shapes-reopened.pdf');
  await settle();
  const p1 = again.pages[0];
  await until(() => p1.ghostsLoaded && p1.annots.length >= 3, 6000, 'the reopened shapes');
  const bentBack = p1.annots.find(a => a.kind === 'arrow' && a.bend);
  ok(bentBack && bentBack.pts.length === 4, 'the curved arrow reopens with its bend');
  near(bentBack.bend[0], page.annots.find(a => a.id === curved.id).bend[0], 0.05, 'at the same bend');
  const smoothBack = p1.annots.find(a => a.kind === 'polyline' && a.smooth);
  ok(smoothBack && smoothBack.pts.length === 8 && smoothBack.heads === 'end', `the control arrow reopens with its 4 points (${smoothBack?.pts.length / 2})`);
  ok(p1.annots.some(a => a.kind === 'arrow' && a.heads === 'both' && a.dash === 'dash'), 'the dashed double arrow reopens dashed with two heads');
  again.dirty = false;
  return `${page.annots.length} shapes`;
});

// ---- 2. Text boxes too small for their text ----

await test('Text that does not fit its box ends in "…" on screen and in the saved file', async () => {
  const s = await openFixture('normal.pdf');
  const page = s.pages[0];
  const text = 'Alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigma tau upsilon ENDWORD';
  s.addAnnots(page, [{ id: 'tight', kind: 'text', rect: [60, 300, 260, 330], color: '#111111', textColor: '#111111', opacity: 1, width: 0, fontSize: 12, text }]);
  await wait(100);
  const div = document.querySelector('[data-id="tight"] .annot-text');
  ok(div && getComputedStyle(div).webkitLineClamp === '1', `one line fits, so one line shows: ${div && getComputedStyle(div).webkitLineClamp}`);
  ok(div.scrollHeight > div.clientHeight, 'the rest is hidden');
  await window.__shot('textbox-ellipsis');
  // A taller box shows more lines.
  s.replaceAnnot(page, page.annots.find(a => a.id === 'tight'), { ...page.annots.find(a => a.id === 'tight'), rect: [60, 270, 260, 330] }, 'Resize');
  await wait(60);
  ok(getComputedStyle(document.querySelector('[data-id="tight"] .annot-text')).webkitLineClamp === '3', 'a taller box shows three lines');
  // Saved and flattened, the page text ends in "…" and the hidden words are not there.
  const doc = await reopen(await savedCopy(s, { flattenAnnots: true }));
  try {
    const words = (await (await doc.pdf.getPage(1)).getTextContent()).items.map(i => i.str).join(' ');
    ok(words.includes('…'), 'the saved box ends in …');
    ok(!words.includes('ENDWORD'), 'hidden words are not printed past the box');
    ok(words.includes('Alpha'), 'the visible start is there');
  } finally { await doc.close(); }
});

// ---- 3. Word lookup ----

await test('Selecting text never opens the dictionary; a double-click does, only with Word lookup on', async () => {
  const s = await openFixture('normal.pdf');
  app.setMode('view'); app.tools.setTool('hand');
  app.study.toggleLookup(true);
  try {
    const v = app.viewer.views.get(s.pages[0].id);
    await until(() => v.textHost.querySelector('span'), 4000, 'page text');
    const span = [...v.textHost.querySelectorAll('span')].find(sp => sp.textContent.startsWith('The quick'));
    const r = span.getBoundingClientRect();
    // Drag over the first word, exactly as selecting does.
    await drag(r.left + 1, r.top + r.height / 2, r.left + 24, r.top + r.height / 2, 6);
    await wait(400);
    ok(window.getSelection().toString().trim().length >= 2, `text was selected: "${window.getSelection().toString()}"`);
    ok(!document.querySelector('.dict-pop'), 'selecting did not open the dictionary');
    ok(!document.querySelector('.sel-bar').hidden, 'the selection bar offers Look up instead');
    window.getSelection().removeAllRanges();
    // A double-click on a word opens it.
    await click(r.left + 40, r.top + r.height / 2, 2);
    await until(() => document.querySelector('.dict-pop'), 3000, 'the dictionary after a double-click');
    document.querySelectorAll('.dict-pop').forEach(d => d.remove());
    // With Word lookup off, a double-click only selects.
    app.study.toggleLookup(false);
    window.getSelection().removeAllRanges();
    await click(r.left + 80, r.top + r.height / 2, 2);
    await wait(400);
    ok(!document.querySelector('.dict-pop'), 'no dictionary with Word lookup off');
  } finally { app.study.toggleLookup(false); window.getSelection().removeAllRanges(); }
});

// ---- 4. Page editor ----

await test('Page editor: drag pages with the mouse, move them with the keyboard and with Move to…', async () => {
  const s = await openFixture('normal.pdf');
  const first = s.pages[0];
  app.pageEditor.open();
  await until(() => document.querySelectorAll('.pe-cell canvas').length >= 4, 8000, 'page pictures');
  const cells = () => [...document.querySelectorAll('.pe-cell')];
  const cellFor = page => document.querySelector(`.pe-cell[data-page-id="${page.id}"]`);
  // Drag page 1 onto the fourth place.
  const [sx, sy] = centre(cellFor(first).querySelector('.pe-holder'));
  const target = cellFor(s.pages[3]).querySelector('.pe-holder');
  const [tx, ty] = centre(target);
  await mouse('mouseMoved', sx, sy, { up: true });
  await mouse('mousePressed', sx, sy);
  for (let i = 1; i <= 12; i++) { await mouse('mouseMoved', sx + ((tx - sx) * i) / 12, sy + ((ty - sy) * i) / 12); await wait(16); }
  await wait(250);
  ok(document.querySelector('.pe-ghost'), 'a picture of the page follows the pointer');
  ok(cellFor(first).classList.contains('moving'), 'the page being moved is marked');
  await window.__shot('page-editor-dragging');
  await mouse('mouseReleased', tx, ty);
  await wait(200);
  ok(!document.querySelector('.pe-ghost'), 'the picture goes when dropped');
  ok(s.pages.indexOf(first) === 3, `page 1 is now page ${s.pages.indexOf(first) + 1}`);
  s.undo();
  ok(s.pages.indexOf(first) === 0, 'one undo puts it back');
  // Keyboard: choose page 2, then Ctrl+Right moves it one place on.
  const second = s.pages[1];
  await click(...centre(cellFor(second).querySelector('.pe-holder')));
  document.querySelector('.pe-scroll').focus();
  await press('ArrowRight', 2);
  ok(s.pages.indexOf(second) === 2, `Ctrl+Right moved page 2 to ${s.pages.indexOf(second) + 1}`);
  await press('End', 2);
  ok(s.pages.indexOf(second) === s.pages.length - 1, 'Ctrl+End moved it to the end');
  // Arrow keys move the keyboard ring, Space ticks.
  await press('Home');
  await press('ArrowRight');
  ok(document.querySelector('.pe-cell.focused .pe-num')?.textContent === '2', 'the ring is on page 2');
  // Move to…: tick the last page and send it to page 1.
  app.panels.thumbs.selected.clear(); app.panels.thumbs.selected.add(second.id);
  [...document.querySelectorAll('.pe-btn')].find(b => b.textContent === 'Move to…').click();
  const input = await until(() => document.querySelector('.overlay-bg input[type=number]'), 2000, 'Move to…');
  input.value = '1';
  [...document.querySelectorAll('.dialog-foot .btn')].find(b => b.textContent === 'Move').click();
  await until(() => s.pages[0] === second, 2000, 'the page at the start');
  // Escape closes the editor.
  document.querySelector('.pe-scroll').focus();
  await press('Escape');
  ok(!app.pageEditor.isOpen, 'Escape closes it');
});

// ---- 5. Pan ----

await test('Pan cannot get stuck after a lost release, and pressing beside text selects it', async () => {
  const s = await openFixture('normal.pdf');
  app.setMode('view'); app.tools.setTool('hand');
  const v = app.viewer.views.get(s.pages[0].id);
  await until(() => v.textHost.querySelector('span'), 4000, 'page text');
  const sc = app.viewer.scroller;
  // A press on blank space starts panning; its release is lost (let go outside the window).
  const [bx, by] = await reveal(s.pages[0], 470, 420);
  const blank = document.elementFromPoint(bx, by);
  blank.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, clientX: bx, clientY: by, button: 0, buttons: 1, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
  ok(sc.classList.contains('panning'), 'panning started');
  // The mouse comes back with no button held: the pan ends instead of following the pointer.
  const top = sc.scrollTop;
  window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: bx, clientY: by - 80, button: -1, buttons: 0, pointerId: 1, pointerType: 'mouse' }));
  ok(!sc.classList.contains('panning') && sc.scrollTop === top, 'a move with no button down ended the pan without moving the page');
  // A second press with the same pointer, release lost again, still works.
  blank.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, clientX: bx, clientY: by, button: 0, buttons: 1, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
  blank.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, clientX: bx, clientY: by, button: 0, buttons: 1, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
  window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: bx, clientY: by, button: 0, buttons: 0, pointerId: 1, pointerType: 'mouse' }));
  ok(!sc.classList.contains('panning'), 'a press after a lost release is handled normally');
  // Real mouse: press just past the end of a line of text and drag left: text is selected, the page does not move.
  await reveal(s.pages[0], 300, 600);
  const span = [...v.textHost.querySelectorAll('span')].filter(sp => sp.textContent.startsWith('The quick')).pop();
  const r = span.getBoundingClientRect();
  const before = sc.scrollTop;
  await drag(r.right + 8, r.top + r.height / 2, r.right - 120, r.top + r.height / 2, 8);
  const picked = window.getSelection().toString();
  ok(picked.trim().length > 5, `pressing beside the line selected "${picked}"`);
  ok(Math.abs(sc.scrollTop - before) < 2, 'the page did not pan');
  window.getSelection().removeAllRanges();
  // Words inside a circled passage stay selectable: the circle only takes clicks on its stroke.
  const p0 = s.pages[0];
  s.addAnnots(p0, [{ id: 'circle-ink', kind: 'ink', rect: [40, 600, 560, 720], color: '#d92d20', opacity: 1, width: 2, paths: [[50, 660, 300, 715, 550, 660, 300, 605, 50, 660]] }]);
  await wait(80);
  const line2 = [...v.textHost.querySelectorAll('span')].find(sp => sp.textContent.startsWith('The quick'));
  const r2 = line2.getBoundingClientRect();
  await drag(r2.left + 30, r2.top + r2.height / 2, r2.left + 110, r2.top + r2.height / 2, 6);
  ok(window.getSelection().toString().trim().length > 3 && !app.viewer.selection, `text inside the circle was selected ("${window.getSelection().toString()}"), not the circle`);
  window.getSelection().removeAllRanges();
});

// ---- 6. Flatten ----

await test('Flatten one object, flatten by kind, and flatten existing annotations, leaving the rest editable', async () => {
  const s = await openFixture('other-editor.pdf');
  const page = s.pages[0];
  await until(() => page.annots.some(a => a.importedFrom && a.kind === 'image'), 8000, 'the existing annotations');
  // Our own drawing and box.
  const ink = { id: 'own-ink', kind: 'ink', rect: [380, 180, 520, 260], color: '#0b8a4f', opacity: 1, width: 4, paths: [[390, 190, 450, 250, 510, 190]] };
  const box = { id: 'own-box', kind: 'rect', rect: [400, 450, 500, 520], color: '#d92d20', opacity: 1, width: 2 };
  s.addAnnots(page, [ink, box]);
  await wait(80);
  // Right-click the drawing: Flatten into the page.
  app.tools.setTool('hand');
  const node = document.querySelector('[data-id="own-ink"] path');
  const [nx, ny] = await reveal(page, 442, 227);
  node.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: nx, clientY: ny }));
  const item = await until(() => [...document.querySelectorAll('.ctx-item')].find(i => i.textContent.includes('Flatten into the page')), 2000, 'Flatten in the menu');
  item.click();
  ok(page.annots.find(a => a.id === 'own-ink').flat, 'the drawing is flattened');
  ok(!A.exportXfdf(s).includes('own-ink'), 'a flattened drawing is not exported as a note');
  ok(getComputedStyle(document.querySelector('[data-id="own-ink"]')).pointerEvents === 'none', 'a flattened object can no longer be chosen');
  s.undo();
  ok(!page.annots.find(a => a.id === 'own-ink').flat, 'undo brings it back');
  s.redo();
  // Flatten some: only lines and arrows on this page (the line from the other app).
  const dialog = app.flattenSomeDialog();
  const tick = await until(() => document.querySelector('#f-lines'), 3000, 'Flatten some');
  tick.checked = true;
  [...document.querySelectorAll('.dialog-foot .btn')].find(b => b.textContent === 'Flatten').click();
  await dialog;
  const ghostLine = page.annots.find(a => a.importedFrom && a.kind === 'line');
  ok(ghostLine?.flat, 'the existing line is flattened');
  ok(!page.annots.find(a => a.importedFrom && a.kind === 'ink').flat, 'the existing ink stroke is not');
  ok(!page.annots.find(a => a.id === 'own-box').flat, 'our own box is not');
  // Saved: flattened ones are part of the page; the rest are still annotations.
  const doc = await reopen(await savedCopy(s));
  try {
    const subs = (await (await doc.pdf.getPage(1)).getAnnotations()).map(a => a.subtype).sort();
    ok(JSON.stringify(subs) === JSON.stringify(['Ink', 'Square', 'Stamp']), `left as annotations: ${subs.join(', ')}`);
    const blue = await pixel(doc.pdf, 1, 250, 150, 2);
    ok(blue[2] > 150 && blue[0] < 90, `the flattened line is drawn into the page: ${blue}`);
    const green = await pixel(doc.pdf, 1, 442.5, 227.5, 2);
    ok(green[1] > 100 && green[0] < 90, `the flattened drawing is drawn into the page: ${green}`);
  } finally { await doc.close(); }
});

// ---- 7. Pictures from other apps ----

await test('A picture another app placed as a stamp stays a picture when moved, and keeps its look when saved', async () => {
  const s = await openFixture('other-editor.pdf');
  const page = s.pages[0];
  const pic = await until(() => page.annots.find(a => a.importedFrom && a.kind === 'image'), 8000, 'the picture');
  ok(pic.ghost && pic.image?.look?.pdf, 'the stamp was read as a picture with its own look');
  app.setMode('view'); app.tools.setTool('hand');
  // Drag it 100 points to the left with the mouse.
  const [cx, cy] = await reveal(page, 380, 348);
  const [dx] = screenAt(page, 280, 348);
  await drag(cx, cy, dx, cy, 10);
  const moved = page.annots.find(a => a.id === pic.id);
  ok(!moved.ghost && moved.kind === 'image', 'it moved as a picture');
  near(moved.rect[0], 200, 6, 'its new left edge');
  const g = document.querySelector(`[data-id="${pic.id}"]`);
  ok(g.querySelector('image') && !g.querySelector('text'), 'it shows as the picture, not as a "Stamp" box');
  await window.__shot('stamp-picture-moved');
  const doc = await reopen(await savedCopy(s));
  try {
    const stamps = (await (await doc.pdf.getPage(1)).getAnnotations()).filter(a => a.subtype === 'Stamp');
    ok(stamps.length === 1, `one picture stamp in the saved file (${stamps.length})`);
    near(Math.min(stamps[0].rect[0], stamps[0].rect[2]), 200, 6, 'saved at the new place');
    const red = await pixel(doc.pdf, 1, 230, 348, 2), blueSide = await pixel(doc.pdf, 1, 330, 348, 2), old = await pixel(doc.pdf, 1, 440, 348, 2);
    ok(red[0] > 180 && red[2] < 90, `left half is still red: ${red}`);
    ok(blueSide[2] > 160 && blueSide[0] < 80, `right half is still blue: ${blueSide}`);
    ok(old.every(c => c > 230), `nothing is left at the old place: ${old}`);
  } finally { await doc.close(); }
});

// ---- 8. Auto-correct ----

await test('Auto-correct fixes slips while typing, Backspace puts back what was typed, and Settings turns it off', async () => {
  const s = await openFixture('normal.pdf');
  app.setMode('edit'); app.tools.setTool('text');
  await click(...await reveal(s.pages[0], 80, 450));
  const ta = await until(() => document.querySelector('textarea.inline-editor'), 2000, 'the text box');
  await typeText('i dont think teh answer is wrong. it works ');
  ok(ta.value === "I don't think the answer is wrong. It works ", `typed: "${ta.value}"`);
  await typeText('teh ');
  ok(ta.value.endsWith('the '), 'corrected again');
  await press('Backspace');
  ok(ta.value.endsWith('teh '), `Backspace put back what was typed: "${ta.value}"`);
  await typeText('teh ');
  ok(ta.value.endsWith('teh teh '), 'a word put back is not corrected again');
  const mark = ta.value.length;
  await typeText('we use i.e. this at 5 GHz and MHz with a BSc ');
  ok(ta.value.slice(mark) === 'we use i.e. this at 5 GHz and MHz with a BSc ', `short forms and units are left alone: "${ta.value.slice(mark)}"`);
  await typeText('so i ');
  await press('Backspace');
  ok(ta.value.endsWith('so i '), 'Backspace put back a lone i');
  await typeText('think i ');
  ok(ta.value.endsWith('think I '), 'a capital that was put back is still corrected the next time');
  // Arabic and other words are left alone.
  await typeText('كتاب THe ');
  ok(ta.value.endsWith('كتاب The '), `Arabic left as typed: "${ta.value.slice(-12)}"`);
  localStorage.removeItem('pdfy.autocorrectIgnore');
  // Off in Settings: nothing changes.
  const settings = JSON.parse(localStorage.getItem('pdfy.settings') ?? '{}');
  localStorage.setItem('pdfy.settings', JSON.stringify({ ...settings, autocorrect: false }));
  await typeText('teh ');
  ok(ta.value.endsWith('teh '), 'with auto-correct off nothing is changed');
  localStorage.setItem('pdfy.settings', JSON.stringify({ ...settings, autocorrect: true }));
  await press('Escape');
  // The Settings page has the switches.
  const open = app.settingsDialog('typing');
  await until(() => document.querySelector('input[aria-label="Correct spelling as I type"]'), 2000, 'the Typing settings');
  ok(document.querySelector('input[aria-label="Capital letter at the start of each sentence"]'), 'the capital letter switch is there');
  await window.__shot('settings-typing');
  document.querySelector('.overlay-bg .dialog-foot .btn, .overlay-bg [aria-label=Close]')?.click();
  document.querySelectorAll('.overlay-bg').forEach(d => d.remove());
  void open;
  // The formatted Markdown note corrects too.
  app.tools.setTool('markdown');
  await click(...await reveal(s.pages[0], 80, 250));
  const rich = await until(() => document.querySelector('.md-editable'), 3000, 'the Markdown editor');
  rich.focus();
  await typeText('teh cat sat. it purred ');
  ok(/The cat sat\. It purred/.test(rich.textContent), `Markdown note: "${rich.textContent}"`);
  await press('Escape');
  app.tools.setTool('hand'); app.setMode('view');
});

// ---- 9. Two panes ----

await test('Two panes: drag the divider, use the keyboard on it, stack them, and float one as a movable, resizable window', async () => {
  await openFixture('normal.pdf');
  await openFixture('report.pdf', true);
  app.toggleSplitView(); await wait(250);
  const cols = () => [...document.querySelectorAll('.pane-col')];
  const divider = document.querySelector('.pane-divider');
  ok(divider && !divider.hidden, 'a divider sits between the panes');
  const w0 = cols()[0].getBoundingClientRect().width;
  const [dx, dy] = centre(divider);
  await drag(dx, dy, dx - 180, dy, 8);
  await wait(150);
  near(cols()[0].getBoundingClientRect().width, w0 - 180, 12, 'the left pane is narrower by the drag');
  for (const [i, pane] of app.panes.entries()) {
    const head = pane.header.getBoundingClientRect(), body = pane.el.getBoundingClientRect();
    ok(Math.abs(head.left - body.left) < 2 && Math.abs(head.width - body.width) < 2, `tab bar ${i} follows its pane`);
  }
  divider.focus();
  const before = app.split.ratio;
  await press('ArrowRight');
  near(app.split.ratio, before + 0.02, 0.001, 'Right arrow on the divider widens the left pane');
  await click(...centre(divider), 2);
  near(app.split.ratio, 0.5, 0.001, 'double-click shares the space equally');
  // Top and bottom.
  app.setSplitLayout('stack'); await wait(150);
  ok(cols()[1].getBoundingClientRect().top >= cols()[0].getBoundingClientRect().bottom - 1, 'the second pane is below the first');
  // Floating window.
  app.setSplitLayout('float'); await wait(150);
  const col = cols()[1];
  ok(col.classList.contains('floating'), 'the second pane floats');
  const r0 = col.getBoundingClientRect();
  const bar = col.querySelector('.doc-tabs').getBoundingClientRect();
  await drag(bar.right - 8, bar.top + bar.height / 2, bar.right - 208, bar.top + bar.height / 2 + 60, 8);
  const r1 = col.getBoundingClientRect();
  near(r1.left, r0.left - 200, 6, 'dragging its tab bar moved it left');
  near(r1.top, r0.top + 60, 6, 'and down');
  const corner = col.querySelector('.float-edge.e-se');
  const [kx, ky] = centre(corner);
  await drag(kx, ky, kx + 70, ky - 120, 8);
  const r2 = col.getBoundingClientRect();
  near(r2.width, r1.width + 70, 8, 'the corner made it wider');
  near(r2.height, r1.height - 120, 8, 'and shorter');
  await drag(...centre(corner), 0, 0, 6);
  const r3 = col.getBoundingClientRect();
  ok(r3.width >= 279 && r3.height >= 199, `it cannot become smaller than 280 × 200 (${Math.round(r3.width)} × ${Math.round(r3.height)})`);
  await window.__shot('floating-pane');
  ok(JSON.parse(localStorage.getItem('pdfy.splitLayout')).layout === 'float', 'the layout is remembered');
  // Double-click its tab bar docks it again.
  const bar2 = col.querySelector('.doc-tabs').getBoundingClientRect();
  await click(bar2.right - 8, bar2.top + bar2.height / 2, 2);
  ok(!col.classList.contains('floating') && app.split.layout === 'side', 'double-clicking the tab bar docks it');
  // Narrow windows still fit.
  await window.__cdp('Emulation.setDeviceMetricsOverride', { width: 640, height: 800, deviceScaleFactor: 1, mobile: false }); await wait(200);
  ok(document.documentElement.scrollWidth <= innerWidth + 1, 'nothing spills out of a narrow window');
  await window.__cdp('Emulation.clearDeviceMetricsOverride'); await wait(150);
  app.toggleSplitView();
  ok(cols()[1].hidden && document.querySelector('.pane-divider').hidden, 'one pane again: the divider goes');
  localStorage.removeItem('pdfy.splitLayout');
});

// ---- 10. Keyboard ----

await test('Keyboard: arrows work from the toolbar, Left and Right turn pages, Space, Ctrl+G, Alt+Left back, Tab between objects', async () => {
  const s = await openFixture('normal.pdf');
  app.setMode('view'); app.tools.setTool('hand');
  app.viewer.setFit('width'); await settle();
  const sc = app.viewer.scroller;
  // Focus left on a toolbar button: Down still scrolls the document.
  const btn = document.querySelector('.toolbar button');
  btn.focus();
  let top = sc.scrollTop;
  await press('ArrowDown'); await wait(150);
  ok(sc.scrollTop > top, 'Down scrolled although a toolbar button had the keyboard');
  // Right turns the page when the page fits the width.
  sc.focus();
  app.viewer.goTo(0); await wait(100);
  await press('ArrowRight'); await wait(120);
  ok(app.viewer.current === 1, `Right went to page ${app.viewer.current + 1}`);
  await press('ArrowLeft'); await wait(120);
  ok(app.viewer.current === 0, 'Left came back');
  // Space taps scroll a screen.
  top = sc.scrollTop;
  await press(' '); await wait(700);
  ok(sc.scrollTop - top > sc.clientHeight * 0.6, `Space scrolled a screen (${Math.round(sc.scrollTop - top)} px)`);
  // Ctrl+G jumps to the page number box. Alt+Left goes back to a page that was read; the five seconds of
  // reading are tested in visits-unit.mjs, so here the pages are only marked as read.
  app.viewer.goTo(1); await wait(100);
  s.visits.read(s.pages[1].id, 0);
  await press('g', 2);
  ok(document.activeElement?.getAttribute('aria-label') === 'Page number', 'Ctrl+G puts the keyboard in the page number box');
  document.activeElement.value = '9';
  document.activeElement.dispatchEvent(new Event('change'));
  await wait(150);
  ok(app.viewer.current === 8, `went to page ${app.viewer.current + 1}`);
  s.visits.read(s.pages[8].id, 0);
  await press('ArrowLeft', 1); await wait(150);
  ok(app.viewer.current === 1, `Alt+Left came back to page ${app.viewer.current + 1}`);
  await press('ArrowRight', 1); await wait(150);
  ok(app.viewer.current === 8, 'Alt+Right went forward again');
  // Tab moves between objects once one is chosen; Enter opens a text box.
  app.viewer.goTo(0); await settle();
  const p = s.pages[0];
  s.addAnnots(p, [
    { id: 'k1', kind: 'rect', rect: [60, 600, 120, 640], color: '#d92d20', opacity: 1, width: 1.5 },
    { id: 'k2', kind: 'text', rect: [200, 600, 320, 640], color: '#111111', textColor: '#111111', opacity: 1, width: 0, fontSize: 12, text: 'Second' },
    { id: 'k3', kind: 'ellipse', rect: [400, 600, 460, 640], color: '#1a56db', opacity: 1, width: 1.5 },
  ]);
  app.viewer.select(p.id, 'k1'); app.onSelection();
  sc.focus();
  await press('Tab');
  ok(app.viewer.selection?.annotId === 'k2', `Tab chose ${app.viewer.selection?.annotId}`);
  await press('Tab', 8);
  ok(app.viewer.selection?.annotId === 'k1', 'Shift+Tab went back');
  await press('Tab');
  await press('Enter');
  ok(document.querySelector('textarea.inline-editor')?.value === 'Second', 'Enter opened the text box');
  await press('Escape');
  // Enter on a menu item runs that item; it is not taken over by the chosen object.
  app.viewer.select(p.id, 'k1'); app.onSelection();
  const [rx, ry] = screenAt(p, 90, 620);
  document.querySelector('[data-id="k1"]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: rx, clientY: ry }));
  const first = await until(() => document.querySelector('.ctx-item'), 2000, 'the menu');
  first.focus();
  const label = first.textContent;
  await press('Enter');
  await wait(100);
  ok(!document.querySelector('.ctx-menu .ctx-item'), `Enter ran "${label}" and closed the menu`);
  document.querySelectorAll('textarea.inline-editor').forEach(t => t.blur());
  await press('Escape');
  // One page view: Down at the end of a page goes to the next.
  app.viewer.select(null); app.onSelection();
  app.viewer.setLayout('single'); await settle();
  sc.focus();
  sc.scrollTop = sc.scrollHeight;
  await wait(100);
  const at = app.viewer.current;
  await press('ArrowDown'); await wait(150);
  ok(app.viewer.current === at + 1, 'Down at the end of a page turned to the next one');
  app.viewer.setLayout('continuous');
});

// ---- 11. Zooming far in and out ----

await test('Zooming in and out never leaves a page drawn at the wrong size, and a moved picture leaves no copy', async () => {
  const s = await openFixture('other-editor.pdf');
  const page = s.pages[0];
  await until(() => page.annots.some(a => a.kind === 'image'), 8000, 'the picture');
  const sc = app.viewer.scroller;
  const wrong = () => {
    const bad = [];
    for (const v of app.viewer.views.values()) {
      const details = v.el.querySelectorAll('canvas.detail'), bases = v.el.querySelectorAll('canvas.base');
      if (details.length > 1 || bases.length > 1) bad.push(`${bases.length} pictures and ${details.length} sharp parts on one page`);
      const d = details[0], b = v.detailBox;
      if (d && b) {
        const k = app.viewer.scale / v.detailScale;
        if (Math.abs(parseFloat(d.style.left) - b.x * k) > 1 || Math.abs(parseFloat(d.style.width) - b.w * k) > 1) bad.push('the sharp part is not in step with the zoom');
      }
    }
    return bad;
  };
  // Hold Ctrl (as a mouse user does) and turn the wheel in bursts, far in and back out.
  await window.__cdp('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Control', code: 'ControlLeft', windowsVirtualKeyCode: 17, modifiers: 2 });
  let seed = 11; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const problems = [];
  let sawSharp = false;
  for (let round = 0; round < 30; round++) {
    const r = sc.getBoundingClientRect();
    const x = r.left + r.width * (0.3 + 0.4 * rnd()), y = r.top + r.height * (0.3 + 0.4 * rnd());
    const dir = app.viewer.scale > 7 ? 1 : app.viewer.scale < 1.5 ? -1 : (rnd() < 0.5 ? -1 : 1);
    for (let i = 0, n = 1 + Math.floor(rnd() * 5); i < n; i++) { await window.__cdp('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY: dir * 120, modifiers: 2 }); await wait(rnd() * 50); }
    await wait(rnd() * 450);
    sawSharp ||= [...app.viewer.views.values()].some(v => v.detail);
    problems.push(...wrong());
  }
  await window.__cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Control', code: 'ControlLeft', windowsVirtualKeyCode: 17 });
  ok(sawSharp, 'the zoom reached the range where a sharp part is drawn');
  ok(!problems.length, `drawn wrongly: ${[...new Set(problems)].join('; ')}`);
  // At high zoom, move the picture: the sharp part is drawn again, so its old place is empty.
  const pic = page.annots.find(a => a.kind === 'image');
  const r = sc.getBoundingClientRect();
  app.viewer.zoomAt(6, r.left + r.width / 2, r.top + r.height / 2);
  await reveal(page, 380, 348);
  await settle(); await wait(800);
  const v = app.viewer.views.get(page.id);
  await until(() => v.detail && !v.detailStale, 6000, 'the sharp part at 600%');
  const before = v.detail;
  s.replaceAnnot(page, pic, { ...pic, ghost: undefined, rect: [pic.rect[0] - 120, pic.rect[1], pic.rect[2] - 120, pic.rect[3]] }, 'Move');
  await until(() => v.detail && v.detail !== before && !v.detailStale, 6000, 'the sharp part drawn again');
  await window.__shot('zoom-picture-moved');
  ok(!wrong().length, 'still drawn in step after the move');
  app.viewer.setFit('width');
});

// ---- 12. Scrolling with the wheel pressed, and wheel turns while panning ----

await test('Holding the wheel and moving scrolls until it is let go; a click keeps scrolling; turning the wheel while panning does not jump back', async () => {
  const s = await openFixture('normal.pdf');
  app.setMode('view'); app.tools.setTool('hand');
  const sc = app.viewer.scroller, r = sc.getBoundingClientRect();
  const x = r.left + r.width / 2, y = r.top + r.height / 2;
  const mid = (type, px, py, held) => window.__cdp('Input.dispatchMouseEvent', { type, x: px, y: py, button: type === 'mouseMoved' ? 'none' : 'middle', buttons: held ? 4 : 0, clickCount: 1 });
  // Hold and move: scrolls while held, stops when let go.
  await mid('mouseMoved', x, y, false);
  await mid('mousePressed', x, y, true);
  for (let i = 1; i <= 6; i++) { await mid('mouseMoved', x, y + i * 15, true); await wait(30); }
  await wait(400);
  const during = sc.scrollTop;
  ok(during > 20, `it scrolled while held (${Math.round(during)} px)`);
  const cur = sc.style.getPropertyValue('--auto-cursor');
  ok(cur.includes('rotate(90'), `the pointer is one small arrow pointing down, not a second scroll symbol (${cur.slice(0, 60)})`);
  const src = /url\("([^"]+)"\)/.exec(cur)?.[1];
  const shape = new Image(); shape.src = src ?? '';
  ok(await new Promise(res => { shape.onload = () => res(shape.width === 24); shape.onerror = () => res(false); }), 'the arrow picture is valid');
  await mid('mouseReleased', x, y + 90, false);
  await wait(80);
  const atRelease = sc.scrollTop;
  await mid('mouseMoved', x, y + 120, false);
  await wait(400);
  ok(Math.abs(sc.scrollTop - atRelease) < 3 && !document.querySelector('.auto-scroll-origin'), `letting go stopped it (moved ${Math.round(sc.scrollTop - atRelease)} px more)`);
  // A quick click: keeps scrolling after release until the next click.
  sc.scrollTop = 0; await wait(100);
  await mid('mouseMoved', x, y, false);
  await mid('mousePressed', x, y, true);
  await mid('mouseReleased', x, y, false);
  await mid('mouseMoved', x, y + 80, false);
  await wait(500);
  const a = sc.scrollTop;
  ok(a > 20 && document.querySelector('.auto-scroll-origin'), `a click keeps scrolling (${Math.round(a)} px)`);
  await mid('mousePressed', x, y + 80, true);
  await mid('mouseReleased', x, y + 80, false);
  await wait(300);
  const b = sc.scrollTop; await wait(300);
  ok(Math.abs(sc.scrollTop - b) < 2 && !document.querySelector('.auto-scroll-origin'), 'a second click stops it');
  // Panning with the left button while turning the wheel: the page does not jump back.
  sc.scrollTop = 400; await wait(100);
  const [bx, by] = await reveal(s.pages[0], 470, 420);
  await mouse('mouseMoved', bx, by, { up: true });
  await mouse('mousePressed', bx, by);
  await mouse('mouseMoved', bx, by - 20);
  const before = sc.scrollTop;
  await window.__cdp('Input.dispatchMouseEvent', { type: 'mouseWheel', x: bx, y: by - 20, deltaX: 0, deltaY: 300, buttons: 1 });
  await wait(250);
  const afterWheel = sc.scrollTop;
  await mouse('mouseMoved', bx, by - 30);
  await mouse('mouseReleased', bx, by - 30);
  ok(afterWheel > before + 100, `the wheel scrolled during the drag (${Math.round(afterWheel - before)} px)`);
  ok(Math.abs(sc.scrollTop - (afterWheel + 10)) < 4, `the drag carried on from there instead of jumping back (${Math.round(sc.scrollTop - afterWheel)} px)`);
});

await closeAll();
export default { summary: { passed: results.filter(r => r.ok).length, failed: results.filter(r => !r.ok).length }, results };
