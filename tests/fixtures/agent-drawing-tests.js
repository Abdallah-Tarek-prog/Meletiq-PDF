// Drawing tools exercise the real sessions, equation engine, picture import, saving and undo.
const app = window.__pdfy, A = window.__api, connector = window.__agentConnector;
const results = [];
const ok = (v, message) => { if (!v) throw new Error(message); };
const wait = ms => new Promise(r => setTimeout(r, ms));
async function until(fn) { for (let i = 0; i < 100; i++) { if (await fn()) return; await wait(60); } throw new Error('Timed out'); }
const settings = patch => window.__ownerBatch.saveSettings(patch);
const call = (tool, args = {}, files = []) => connector.call(tool, args, 'Drawing test', files);
const args = (s, more = {}) => ({ document_id: s.id, page: 1, ...more });
const near = (a, b, slack = 0.02) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) <= slack);
const find = (s, id, page = 0) => s.pages[page].annots.find(a => a.id === id);
const draw = async (s, ...elements) => (await call('draw_elements', args(s, { elements }))).annotations.map(a => find(s, a.annotation_id));
const update = (s, a, more) => call('update_annotation', args(s, { annotation_id: a.id, ...more }));
async function rejects(fn, message) { let error; try { await fn(); } catch (e) { error = e; } ok(error && String(error.message).includes(message), `Expected ${message}, got ${error?.message}`); }
async function close() { for (const s of [...app.sessions]) { s.dirty = false; await app.closeSession(s); } }
async function open(name, pages = 1) {
  await app.openFile(new File([A.makePaperPdf({ title: name, w: 612, h: 792, pages, paper: 'blank', background: '#ffffff' })], `${name}.pdf`, { type: 'application/pdf' }));
  return app.session;
}
async function picture(type, w = 40, h = 20) {
  const canvas = new OffscreenCanvas(w, h), ctx = canvas.getContext('2d');
  ctx.fillStyle = '#c02020'; ctx.fillRect(0, 0, w, h);
  return canvas.convertToBlob({ type });
}
const handleFor = (blob, name) => ({ getFile: async () => new File([blob], name) });
async function test(name, fn) {
  try { await fn(); results.push({ name, ok: true }); }
  catch (e) { results.push({ name, ok: false, error: String(e.message ?? e) }); }
  finally { document.querySelectorAll('.overlay-bg,.toast').forEach(e => e.remove()); }
  await fetch('/__save/test-progress.json', { method: 'PUT', body: JSON.stringify({ done: results.length, passed: results.filter(r => r.ok).length, results }) });
}
await close();
settings({ agentAccess: true });
let s = await open('Drawing', 2);

await test('draw_elements draws every type in order as one undo step', async () => {
  const made = await draw(s,
    { type: 'text', rect: [40, 700, 240, 740], text: 'Plain', color: '#112233', fill: '#FFEEDD', font_size: 16, bold: true, italic: true },
    { type: 'markdown', rect: [40, 560, 300, 680], text: '**Bold** and $x^2$' },
    { type: 'math', rect: [320, 600, 560, 700], text: '\\frac{a}{b}', color: '#0b57d0' },
    { type: 'rect', rect: [40, 400, 140, 460], fill: 'none', dash: 'dash', thickness: 3 },
    { type: 'ellipse', rect: [160, 400, 260, 460], fill: '#00ff00', opacity: 0.5 },
    { type: 'line', points: [[40, 380], [240, 380]], dash: 'dot' },
    { type: 'arrow', points: [[40, 360], [240, 340]] },
    { type: 'polygon', points: [[300, 400], [400, 400], [350, 460]], fill: '#abcdef' },
    { type: 'polyline', points: [[300, 300], [350, 350], [400, 300]] },
    { type: 'highlight', rect: [40, 200, 200, 215] });
  ok(made.map(a => a.markdown ? 'markdown' : a.kind).join() === 'text,markdown,math,rect,ellipse,line,arrow,polygon,polyline,highlight', 'kinds and order');
  ok(made.every(a => a.author === 'Agent: Drawing test'), 'author');
  const [plain, , math, rect, ellipse, line, , , , highlight] = made;
  ok(plain.textColor === '#112233' && plain.fill === '#ffeedd' && plain.fontSize === 16 && plain.bold && plain.italic, 'text style');
  ok(math.latex === '\\frac{a}{b}' && math.mathSvg.includes('<svg') && math.fontSize === 18, 'equation');
  ok(rect.fill === null && rect.dash === 'dash' && rect.width === 3, 'outline only');
  ok(ellipse.opacity === 0.5 && line.dash === 'dot', 'opacity and dots');
  ok(near(line.rect, [40, 380, 240, 380]) && near(highlight.quads[0], [40, 215, 200, 215, 40, 200, 200, 200]), 'geometry');
  ok(s.undoLabel === 'Agent: draw elements', 'label');
  await until(() => document.querySelector(`.annot[data-id="${ellipse.id}"]`));
  s.undo(); ok(!s.pages[0].annots.length, 'one undo removes all');
  s.redo(); ok(s.pages[0].annots.length === 10, 'one redo restores all');
  s.undo();
});
await test('One bad element means nothing is drawn', async () => {
  const revision = s.revision, good = { type: 'rect', rect: [40, 40, 90, 90] };
  const bad = (extra, message) => rejects(() => call('draw_elements', args(s, { elements: [good, extra] })), message);
  await bad({ type: 'stamp', rect: [0, 0, 9, 9] }, 'Element 2: type must');
  await bad({ type: 'constructor' }, 'type must');
  await bad(null, 'Give an object');
  await bad({ ...good, url: 'https://example.com' }, 'url is not accepted');
  await bad({ ...good, field: { type: 'button' } }, 'field is not accepted');
  await bad({ ...good, rect: [40, 40, 700, 90] }, 'rect must');
  await bad({ ...good, rect: [90, 40, 40, 90] }, 'rect must');
  await bad({ ...good, rect: ['0', 0, 9, 9] }, 'rect must');
  await bad({ ...good, color: 'red' }, 'color must');
  await bad({ ...good, fill: 'url(#x)' }, 'fill must');
  await bad({ ...good, thickness: 0 }, 'thickness must');
  await bad({ ...good, opacity: 2 }, 'opacity must');
  await bad({ ...good, dash: 'wavy' }, 'dash must');
  await bad({ type: 'line', points: [[1, 1], [2, 2], [3, 3]] }, 'points must');
  await bad({ type: 'line', points: [[5, 5], [5, 5]] }, 'all be the same');
  await bad({ type: 'polygon', points: [[1, 1], [2, 2]] }, 'points must');
  await bad({ type: 'polyline', points: [[1, 1], [2, null]] }, 'Each point');
  await bad({ type: 'text', rect: [40, 40, 90, 90], text: ' ' }, 'nonempty');
  await bad({ type: 'text', rect: [40, 40, 90, 90], text: 'x', bold: 'yes' }, 'bold must');
  await bad({ type: 'text', rect: [40, 40, 90, 90], text: 'x <!-- pdfy:{"md":1} -->' }, 'reserved');
  await bad({ type: 'math', rect: [40, 40, 90, 90], text: '\\frac{a' }, 'Element 2');
  await bad({ type: 'markdown', rect: [40, 5, 90, 20], text: 'Too tall for the space left. '.repeat(20) }, 'does not fit');
  await rejects(() => call('draw_elements', args(s, { elements: [] })), '1 to 100');
  await rejects(() => call('draw_elements', args(s, { elements: Array(101).fill(good) })), '1 to 100');
  ok(s.revision === revision && !s.pages[0].annots.length, 'document untouched');
});
await test('update_annotation changes text and style, keeps identity and undoes once', async () => {
  const [plain, math, box] = await draw(s,
    { type: 'text', rect: [40, 700, 240, 740], text: 'Before' },
    { type: 'math', rect: [300, 600, 560, 700], text: 'x' },
    { type: 'rect', rect: [40, 400, 140, 460], fill: '#ffffff', dash: 'dash' });
  await update(s, plain, { text: 'After', color: '#aa0000', bold: true });
  const now = find(s, plain.id);
  ok(now.text === 'After' && !now.contents && now.textColor === '#aa0000' && now.bold, 'text and style');
  ok(now.author === plain.author && now.created === plain.created && near(now.rect, plain.rect), 'identity');
  ok(s.undoLabel === 'Agent: update annotation', 'label');
  s.undo(); ok(find(s, plain.id).text === 'Before', 'one undo');
  await update(s, math, { text: '\\sqrt{y}' });
  ok(find(s, math.id).latex === '\\sqrt{y}' && find(s, math.id).mathSvg !== math.mathSvg, 'equation drawn again');
  await update(s, box, { fill: 'none', dash: 'solid' });
  ok(find(s, box.id).fill === null && !find(s, box.id).dash, 'fill and dash removed');
});
await test('Moving and resizing keeps points, highlights and equations together', async () => {
  const [line, polygon, highlight, math] = await draw(s,
    { type: 'line', points: [[40, 100], [140, 100]] },
    { type: 'polygon', points: [[200, 100], [300, 100], [250, 200]] },
    { type: 'highlight', rect: [40, 200, 140, 220] },
    { type: 'math', rect: [300, 600, 400, 700], text: 'x+y' });
  await update(s, line, { rect: [60, 150, 260, 150] });
  ok(near(find(s, line.id).pts, [60, 150, 260, 150]), 'flat line');
  await update(s, line, { points: [[10, 10], [20, 30]] });
  ok(near(find(s, line.id).rect, [10, 10, 20, 30]), 'rect follows points');
  await update(s, polygon, { rect: [200, 100, 400, 300] });
  ok(near(find(s, polygon.id).pts, [200, 100, 400, 100, 300, 300]), 'polygon scaled');
  await update(s, highlight, { rect: [50, 300, 250, 320] });
  ok(near(find(s, highlight.id).quads[0], [50, 320, 250, 320, 50, 300, 250, 300]), 'highlight moved');
  await update(s, math, { rect: [100, 500, 400, 700] });
  const m = find(s, math.id);
  ok(m.fontSize > math.fontSize && m.rect[0] >= 99.9 && m.rect[2] <= 400.1, 'equation scaled into its area');
  await rejects(() => update(s, line, { rect: [0, 0, 9, 9], points: [[1, 1], [2, 2]] }), 'not both');
  await rejects(() => update(s, polygon, { rect: [0, 0, 700, 9] }), 'rect must');
});
await test('update_annotation and remove_annotation refuse everything that is not a safe agent mark', async () => {
  const [mine] = await draw(s, { type: 'rect', rect: [40, 40, 90, 90] });
  const owners = { ...mine, id: 'owners-mark', author: 'Owner' };
  s.addAnnots(s.pages[0], [owners]);
  const button = await call('add_button', args(s, { caption: 'Go', action: { kind: 'page', page: 1 }, rect: [400, 40, 500, 80] }));
  await call('set_page_open_action', args(s, { action: { kind: 'page', page: 2 } }));
  const record = s.pages[0].annots.at(-1), revision = s.revision;
  for (const tool of ['update_annotation', 'remove_annotation']) {
    const change = tool === 'update_annotation' ? { color: '#000000' } : {};
    const on = id => () => call(tool, args(s, { annotation_id: id, ...change }));
    await rejects(on('owners-mark'), 'added by an agent');
    await rejects(on(button.annotation_id), 'Buttons');
    await rejects(on(record.id), 'page-open action');
    await rejects(on('gone'), 'No annotation');
    await rejects(on(7), 'annotation_id');
  }
  await rejects(() => update(s, mine, {}), 'at least one change');
  await rejects(() => update(s, mine, { text: 'No' }), 'text is not accepted');
  await rejects(() => update(s, mine, { author: 'Owner' }), 'author is not accepted');
  ok(s.revision === revision, 'refused calls change nothing');
  s.undo();
});
await test('remove_annotation removes one mark and undo puts it back in the same place', async () => {
  const [first] = await draw(s, { type: 'rect', rect: [40, 40, 90, 90] }, { type: 'ellipse', rect: [100, 40, 150, 90] });
  const order = s.pages[0].annots.map(a => a.id).join();
  await call('remove_annotation', args(s, { annotation_id: first.id }));
  ok(!find(s, first.id), 'removed');
  s.undo(); ok(s.pages[0].annots.map(a => a.id).join() === order, 'same order');
});
await test('add_image keeps proportions, trusts contents over names, and undoes once', async () => {
  const add = (blob, name, more = {}) => call('add_image', args(s, { path: `C:\\test\\${name}`, rect: [100, 100, 200, 200], ...more }), [handleFor(blob, name)]);
  for (const type of ['image/png', 'image/jpeg']) {
    const r = await add(await picture(type), 'picture.bin', { opacity: 0.8 });
    const a = find(s, r.annotation_id);
    ok(a.kind === 'image' && a.image.blob.type === type && a.opacity === 0.8, 'stored type');
    ok(near(a.rect, [100, 125, 200, 175]), 'twice as wide as tall, centred');
    ok(s.undoLabel === 'Agent: add image', 'label');
    if (type === 'image/png') {
      await update(s, a, { rect: [300, 300, 340, 400] });
      ok(near(find(s, a.id).rect, [300, 340, 340, 360]), 'resize keeps proportions');
      s.undo();
    }
    s.undo(); ok(!find(s, a.id), 'one undo');
  }
  const revision = s.revision, png = await picture('image/png');
  await rejects(() => add(new Blob(['GIF89a']), 'fake.png'), 'Only PNG');
  await rejects(() => add(png.slice(0, 20), 'cut.png'), 'could not be read');
  await rejects(() => add(new Blob([]), 'empty.png'), 'must not be empty');
  await rejects(() => add(new Blob([new Uint8Array(20 * 1024 * 1024 + 1)]), 'big.png'), '20 MB');
  await rejects(() => add(png, 'a.png', { rect: undefined }), 'rect must');
  await rejects(() => call('add_image', args(s, { path: 'x', rect: [1, 1, 9, 9] })), 'Windows app');
  ok(s.revision === revision, 'refused pictures change nothing');
});
await test('On a rotated page, text stays upright and covers the requested area', async () => {
  s.rotatePages([s.pages[1].id], 90);
  const area = [100, 100, 150, 300];
  const r = await call('draw_elements', args(s, { page: 2, elements: [{ type: 'text', rect: area, text: 'Upright' }] }));
  const a = find(s, r.annotations[0].annotation_id, 1);
  ok(a.angle === 90 && near(a.rect, [25, 175, 225, 225]) && near(r.annotations[0].rect, area), 'turned box');
  await call('update_annotation', args(s, { page: 2, annotation_id: a.id, rect: [200, 100, 250, 300] }));
  ok(near(find(s, a.id, 1).rect, [125, 175, 325, 225]), 'moved, not turned');
});
await test('Marks reopened from a saved file move without growing', async () => {
  const saved = await open('Reopen');
  await draw(saved, { type: 'rect', rect: [100, 100, 200, 160], thickness: 2 }, { type: 'line', points: [[50, 300], [250, 340]] });
  const handle = await (await navigator.storage.getDirectory()).getFileHandle('agent-drawing.pdf', { create: true });
  saved.handle = handle;
  ok((await call('save_document', { document_id: saved.id })).saved, 'saved');
  await app.closeSession(saved);
  await call('open_document', { path: 'C:\\test\\agent-drawing.pdf' }, [handle]);
  const again = app.session;
  const shown = (await call('read_page', args(again))).annotations;
  const shift = r => [r[0] + 10, r[1] + 20, r[2] + 10, r[3] + 20];
  const rect = find(again, shown.find(a => a.kind === 'rect').id), line = find(again, shown.find(a => a.kind === 'line').id);
  ok(rect.ghost && line.ghost, 'still drawn by the PDF');
  await update(again, rect, { rect: shift(rect.rect) });
  await update(again, line, { rect: shift(line.rect) });
  ok(near(find(again, rect.id).rect, [110, 120, 210, 180]), 'rectangle keeps its size');
  ok(near(find(again, line.id).pts, [60, 320, 260, 360]), 'line keeps its size');
  ok(!find(again, rect.id).ghost && find(again, rect.id).importedFrom === rect.importedFrom, 'replaces the saved mark');
  await call('remove_annotation', args(again, { annotation_id: rect.id }));
  ok(again.pages[0].removed.includes(rect.importedFrom), 'removed from the file on the next save');
  again.undo(); ok(find(again, rect.id) && !again.pages[0].removed.includes(rect.importedFrom), 'undo');
});
await test('A document closed while a picture is read cannot receive a late edit', async () => {
  const late = await open('Late');
  let release, reading = false;
  const waiting = new Promise(r => { release = r; });
  const job = call('add_image', args(late, { path: 'C:\\test\\late.png', rect: [10, 10, 90, 90] }), [{ getFile: () => { reading = true; return waiting; } }]);
  await until(() => reading);
  late.dirty = false; await app.closeSession(late);
  release(new File([await picture('image/png')], 'late.png'));
  await rejects(() => job, 'document has closed');
});
await test('Turning agent access off while drawing leaves the page untouched', async () => {
  let release, reading = false;
  const waiting = new Promise(r => { release = r; }), revision = s.revision;
  const job = call('add_image', args(s, { path: 'C:\\test\\off.png', rect: [10, 10, 90, 90] }), [{ getFile: () => { reading = true; return waiting; } }]);
  await until(() => reading);
  settings({ agentAccess: false });
  release(new File([await picture('image/png')], 'off.png'));
  await rejects(() => job, 'access is off');
  await rejects(() => call('draw_elements', args(s, { elements: [{ type: 'rect', rect: [1, 1, 9, 9] }] })), 'access is off');
  ok(s.revision === revision, 'untouched');
});
await close();
export default { summary: { passed: results.filter(r => r.ok).length, failed: results.filter(r => !r.ok).length }, results };
