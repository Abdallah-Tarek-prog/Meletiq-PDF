// CLI tests for the offline connector. A real MCP conversation over standard input and output makes, checks and
// saves a three-page PDF, then the saved file is read back. No browser, window or network.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { PDFDocument, PDFName } from '@cantoo/pdf-lib';
import { NOT_OFFLINE, problem, toolList } from '../scripts/offline-mcp/schemas.mjs';
import { pdfName, startOffline } from '../scripts/offline-mcp/runtime.mjs';

const N = s => PDFName.of(s);
let passed = 0, failed = 0;
const test = async (name, fn) => {
  try { await fn(); passed++; console.log(`  ok    ${name}`); }
  catch (err) { failed++; console.log(`  FAIL  ${name}\n        ${String(err.stack).replace(/data:text\/javascript[\w;,+/=]+/g, 'bundle')}`); }
};

const dir = await mkdtemp(join(tmpdir(), 'pdfy-offline-')), out = join(dir, 'out'), figures = join(dir, 'figures');
await mkdir(out);
await mkdir(figures);
const box = { type: 'rectangle', id: 'box', x: 0, y: 0, width: 200, height: 100, strokeWidth: 2, strokeColor: '#1e1e1e', backgroundColor: '#ff0000', fillStyle: 'solid' };
await writeFile(join(figures, 'index.json'), JSON.stringify([{ id: 'lab', title: 'Lab', file: 'lab.excalidrawlib', count: 1, names: ['Red box'] }]));
await writeFile(join(figures, 'lab.excalidrawlib'), JSON.stringify({ type: 'excalidrawlib', version: 2, libraryItems: [{ id: 'a', elements: [box] }] }));

const started = [];
/** An MCP client: one server process, and replies matched to requests by id. */
function connect(...args) {
  const child = spawn(process.execPath, [join(import.meta.dirname, '../scripts/offline-mcp/server.mjs'), ...args], { cwd: dir, stdio: ['pipe', 'pipe', 'pipe'] });
  started.push(child);
  const waiting = new Map(), stray = [];
  let next = 1, errors = '';
  child.stderr.on('data', d => { errors += d; });
  createInterface({ input: child.stdout }).on('line', line => {
    let m;
    try { m = JSON.parse(line); } catch { stray.push(line); return; }
    const done = waiting.get(m.id);
    if (done) { waiting.delete(m.id); done(m); } else stray.push(m);
  });
  const ended = new Promise(res => child.on('close', code => { for (const done of waiting.values()) done({ error: { message: `The server stopped. ${errors}` } }); res(code); }));
  const send = (method, params) => new Promise(res => {
    const id = next++, late = setTimeout(() => res({ error: { message: `No reply to ${params?.name ?? method} in 30 s. ${errors}` } }), 30_000);
    waiting.set(id, m => { clearTimeout(late); res(m); });
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  });
  /** Calls a tool and gives its result: parsed text, or the picture. A refusal is thrown. */
  const call = async (name, args = {}) => {
    const { result, error } = await send('tools/call', { name, arguments: args });
    if (error) throw new Error(error.message);
    const [content] = result.content;
    if (result.isError) throw new Error(content.text);
    return content.type === 'image' ? content : JSON.parse(content.text);
  };
  return { child, send, call, stray, ended, errors: () => errors };
}

/** Reads colours from a rendered page, by PDF position. */
async function sheet({ data, mimeType }, width, height) {
  assert.equal(mimeType, 'image/jpeg');
  const img = await loadImage(Buffer.from(data, 'base64')), g = createCanvas(img.width, img.height).getContext('2d');
  g.drawImage(img, 0, 0);
  const at = (x, y) => [...g.getImageData(Math.round((x * img.width) / width), Math.round(((height - y) * img.height) / height), 1, 1).data.slice(0, 3)];
  const near = (x, y, want) => at(x, y).every((v, i) => Math.abs(v - want[i]) < 40);
  /** How many of the pixels in an area are dark, so text and thin lines can be found. */
  const ink = (l, b, r, t) => { let n = 0; for (let x = l; x < r; x += 0.5) for (let y = b; y < t; y += 0.5) if (at(x, y).every(v => v < 110)) n++; return n; };
  return { img, near, ink };
}

console.log('Schemas');
await test('every connector tool is offered offline or listed as left out, with the same required fields', async () => {
  const host = new Map(), keys = { pageKeys: ['document_id', 'page'], several: ['document_id', 'page', 'annotation_ids'] };
  for (const file of (await readdir('host')).filter(f => /^Agent\w*\.cs$/.test(f))) {
    for (const [, name, required, reads] of (await readFile(join('host', file), 'utf8')).matchAll(/\bTool\("(\w+)", ".*, (\[[^\]\n]*\]|pageKeys|several)(, true)?\)[;,)]*\r?$/gm)) {
      host.set(name, { reads: !!reads, required: [...required.matchAll(/"(\w+)"|\b(pageKeys|several)\b/g)].flatMap(m => keys[m[2]] ?? m[1]) });
    }
  }
  assert.ok(host.size > 35, `found ${host.size} tools in the host`);
  const offline = new Map(toolList(false).map(t => [t.name, t]));
  assert.deepEqual([...host.keys()].filter(n => !offline.has(n) && !NOT_OFFLINE[n] && n !== 'save_document_as'), [], 'add these to scripts/offline-mcp/schemas.mjs');
  assert.deepEqual([...offline.keys()].filter(n => !host.has(n)), []);
  for (const [name, { inputSchema: { required }, annotations }] of offline) {
    // Offline, a drawing or lesson can only be given itself, never as a path.
    assert.deepEqual(required, [...host.get(name).required, ...({ insert_excalidraw: ['elements'], add_lesson: ['lesson'] }[name] ?? [])], name);
    assert.equal(annotations.readOnlyHint, host.get(name).reads, `${name} reads only`);
  }
});
await test('every field a drawing may have is known to the app', async () => {
  // A misspelt or missing name here would only show when an agent uses it.
  const source = await readFile('src/features/agentDrawing.ts', 'utf8'), draw = toolList(false).find(t => t.name === 'draw_elements').inputSchema;
  const parts = Object.fromEntries([...source.matchAll(/^const (TEXT|SHAPE|LINE) = \[(.*)\];$/gm)].map(m => [m[1], m[2]]));
  const names = list => [...list.matchAll(/\.\.\.(\w+)|'(\w+)'/g)].flatMap(m => (m[1] ? names(parts[m[1]]) : [m[2]]));
  const known = Object.fromEntries([...source.matchAll(/^ {2}(\w+): (TEXT|\[.*\]),$/gm)].map(m => [m[1], names(m[2] === 'TEXT' ? parts.TEXT : m[2])]));
  for (const { properties: { type, ...fields } } of draw.properties.elements.items.anyOf) {
    assert.deepEqual(Object.keys(fields).sort(), [...known[type.const], 'name', 'ref', 'group'].sort(), type.const);
  }
});
await test('a wrong argument is named, and only the kind that was meant is checked', () => {
  const draw = toolList(false).find(t => t.name === 'draw_elements').inputSchema, args = (...elements) => ({ document_id: 'd', page: 1, elements });
  const rect = { type: 'rect', rect: [0, 0, 9, 9] };
  assert.equal(problem(draw, args(rect, { ...rect, fill: 'none' })), null);
  assert.match(problem(draw, args(rect, { ...rect, fill: 'red' })), /^elements\[1\]\.fill is not valid/);
  assert.match(problem(draw, args({ type: 'markdown', text: 'x', rect: [0, 0, 9, 9] })), /^elements\[0\] must be an object with type set to one of text, math, rect/);
  assert.match(problem(draw, args({ type: 'text', rect: [0, 0, 9, 9] })), /^elements\[0\]\.text is required/);
  assert.match(problem(draw, args()), /elements must list 1 to 100/);
  assert.match(problem(draw, { ...args(rect), page: 1.5 }), /page must be a whole number/);
  assert.match(problem(draw, { ...args(rect), path: 'C:/x' }), /path is not accepted/);
  assert.match(problem(draw, JSON.parse('{"document_id":"d","page":1,"elements":[],"__proto__":1}')), /elements must list|__proto__ is not accepted/);
  assert.match(problem(draw, null), /arguments must be an object/);
});
await test('a file name cannot leave the output folder or use a reserved name', () => {
  assert.deepEqual([pdfName('Lecture 3'), pdfName('a.PDF')], ['Lecture 3.pdf', 'a.PDF']);
  for (const bad of ['../x.pdf', 'a/b.pdf', 'a\\b.pdf', 'C:x.pdf', 'x.pdf:stream', 'nul.pdf', 'COM1', '', '.', '..', ' x.pdf', 'x .pdf', 'a\u0000.pdf', 'x'.repeat(200), 5]) assert.throws(() => pdfName(bad), /file_name/, String(bad));
});

console.log('Protocol');
const c = connect('--output-dir', out, '--figures-dir', figures);
await test('initialize, ping, tools/list, and clear errors for anything else', async () => {
  const { result } = await c.send('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'offline-test', version: '1' } });
  assert.deepEqual([result.protocolVersion, result.serverInfo.name, result.capabilities.tools.listChanged], ['2025-06-18', 'meletiq-pdf-offline', false]);
  c.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
  assert.deepEqual((await c.send('ping')).result, {});
  const { tools } = (await c.send('tools/list')).result, names = tools.map(t => t.name);
  assert.deepEqual(names, toolList(true).map(t => t.name));
  for (const name of Object.keys(NOT_OFFLINE)) assert.ok(!names.includes(name), name);
  assert.equal((await c.send('resources/list')).error.code, -32601);
  assert.equal((await c.send('tools/call', { name: 'open_document', arguments: { path: 'C:/x.pdf' } })).error.code, -32602);
  assert.deepEqual(c.stray, [], 'only protocol messages reach standard output');
});

console.log('Making a document');
const W = 960, H = 540;
let id, ids;
await test('three pages of a custom size, with shapes, arrows, text, an equation and a figure', async () => {
  const made = await c.call('create_document', { title: 'Offline board', width: W, height: H, pages: 3, background: '#f8f0dc' });
  id = made.document_id;
  assert.deepEqual([made.name, made.page_count], ['Offline board.pdf', 3]);
  const { annotations, author } = await c.call('draw_elements', { document_id: id, page: 1, elements: [
    { type: 'rect', rect: [100, 200, 300, 300], fill: '#0000ff', color: '#000000', thickness: 2 },
    { type: 'ellipse', rect: [500, 200, 700, 300], fill: '#00ff00', color: '#000000' },
    { type: 'arrow', points: [[300, 250], [500, 250]], color: '#000000', thickness: 3 },
    { type: 'polyline', points: [[100, 100], [200, 150], [300, 100]], color: '#000000', dash: 'dash' },
    { type: 'polygon', points: [[750, 200], [850, 200], [800, 300]], fill: '#ffff00' },
    { type: 'text', text: 'Offline title', rect: [100, 440, 600, 500], font_size: 36, bold: true },
  ] });
  ids = annotations.map(a => a.annotation_id);
  assert.deepEqual([ids.length, author], [6, 'Agent: offline-test']);
  await c.call('draw_elements', { document_id: id, page: 2, elements: [
    { type: 'math', text: '\\hat{f}(x) = \\left[ \\begin{matrix} \\frac{a}{b} \\\\ \\sqrt{x} \\end{matrix} \\right]', rect: [200, 200, 700, 400], font_size: 60 },
  ] });
  const found = await c.call('search_figures', { query: 'red' });
  assert.deepEqual(found.figures.map(f => [f.library_id, f.index]), [['lab', 1]]);
  await c.call('insert_figure', { document_id: id, page: 3, library_id: 'lab', index: 1, rect: [300, 150, 700, 350] });
});
await test('a page is seen as it would be saved', async () => {
  const image = await c.call('render_page', { document_id: id, page: 1, max_side: 960 }), { img, near, ink } = await sheet(image, W, H);
  assert.deepEqual([img.width, img.height], [960, 540]);
  assert.ok(near(30, 30, [0xf8, 0xf0, 0xdc]), 'paper');
  assert.ok(near(200, 250, [0, 0, 255]) && near(600, 250, [0, 255, 0]) && near(800, 230, [255, 255, 0]), 'fills');
  assert.ok(ink(380, 245, 420, 255) > 100, 'arrow');
  assert.ok(ink(100, 440, 400, 500) > 500, 'text');
  const two = await sheet(await c.call('render_page', { document_id: id, page: 2, max_side: 960 }), W, H);
  assert.ok(two.ink(200, 200, 700, 400) > 1000, 'equation');
  const three = await sheet(await c.call('render_page', { document_id: id, page: 3, max_side: 960 }), W, H);
  assert.ok(three.near(500, 250, [255, 0, 0]), 'figure');
});
await test('objects are moved, recoloured, restacked and removed', async () => {
  const on = args => ({ document_id: id, page: 1, ...args });
  await c.call('update_annotation', on({ annotation_id: ids[0], rect: [550, 220, 750, 320], fill: '#ff00ff' }));
  assert.equal((await c.call('reorder_annotations', on({ annotation_ids: [ids[0]], move: 'front' }))).changed, true);
  await c.call('remove_annotation', on({ annotation_id: ids[4] }));
  const { annotations } = await c.call('read_page', on({}));
  assert.deepEqual(annotations.map(a => a.id), [ids[1], ids[2], ids[3], ids[5], ids[0]]);
  const { near } = await sheet(await c.call('render_page', on({ max_side: 960 })), W, H);
  assert.ok(near(600, 260, [255, 0, 255]) && near(200, 250, [0xf8, 0xf0, 0xdc]) && near(800, 230, [0xf8, 0xf0, 0xdc]));
});
await test('pages are added with their own size, moved, extended and bookmarked', async () => {
  const added = await c.call('insert_page', { document_id: id, page: 3, width: 400, height: 600, paper: 'grid' });
  assert.deepEqual([added.page, added.page_count, added.box], [4, 4, [0, 0, 400, 600]]);
  assert.deepEqual((await c.call('extend_page', { document_id: id, page: 4, right: 100 })).box, [0, 0, 500, 600]);
  assert.equal((await c.call('move_page', { document_id: id, page: 4, to_page: 1 })).page, 1);
  assert.equal((await c.call('move_page', { document_id: id, page: 1, to_page: 4 })).page, 4);
  await c.call('add_bookmark', { document_id: id, page: 2, title: 'Equation' });
  await c.call('add_button', { document_id: id, page: 4, caption: 'Back to start', action: { kind: 'page', page: 1 } });
});
await test('a diagram with groups, connected arrows, layers and steps is made on a page of its own', async () => {
  const on = args => ({ document_id: id, page: 4, ...args });
  const { annotations } = await c.call('draw_elements', on({ elements: [
    { type: 'rect', rect: [40, 400, 160, 460], ref: 'a', name: 'Input', group: 'top', round: 8, fill: '#a5d8ff' },
    { type: 'diamond', rect: [240, 400, 360, 460], ref: 'b', group: 'top', fill: '#ffec99' },
    { type: 'arrow', start: { ref: 'a' }, end: { ref: 'b' }, end_tip: 'triangle-outline', group: 'top' },
  ] })), all = annotations.map(a => a.annotation_id);
  await c.call('transform_annotations', on({ annotation_ids: [all[0]], move: [10, 20] }));
  await c.call('animate_annotations', on({ annotation_ids: [all[0]], effect: 'draw' }));
  await assert.rejects(c.call('update_annotation', on({ annotation_id: all[2], end: { annotation_id: all[1], to: 'left' } })), /end\.to is not accepted/);
  await c.call('update_annotation', on({ annotation_id: all[1], locked: true }));
  const list = (await c.call('read_page', on({}))).annotations, arrow = list.find(a => a.id === all[2]);
  assert.deepEqual([arrow.start.annotation_id, arrow.end.annotation_id, arrow.end_tip], [all[0], all[1], 'triangle-outline']);
  assert.deepEqual([list.find(a => a.id === all[0]).rect, list.find(a => a.id === all[1]).locked], [[50, 420, 170, 480], true]);
  assert.ok(all.every(i => list.find(a => a.id === i).animation.effect === 'draw'), 'a group is revealed together');
});
await test('an Excalidraw drawing is seen, added, changed and written as its own file', async () => {
  const on = args => ({ document_id: id, page: 4, ...args });
  assert.equal((await c.call('inspect_figure', { library_id: 'lab', index: 1 })).elements[0].id, 'box');
  assert.equal((await c.call('preview_figure', { library_id: 'lab', index: 1 })).mimeType, 'image/jpeg');
  const made = await c.call('insert_excalidraw', on({ rect: [40, 100, 440, 300], elements: [
    { type: 'rectangle', id: 'in', x: 0, y: 0, width: 160, height: 80, label: { text: 'In' }, groupIds: ['g'] },
    { type: 'ellipse', id: 'out', x: 300, y: 0, width: 160, height: 80, groupIds: ['g'] },
    { type: 'arrow', id: 'go', x: 0, y: 0, start: { id: 'in' }, end: { id: 'out' }, groupIds: ['g'] },
  ] }));
  await c.call('edit_excalidraw', on({ annotation_ids: [made.annotation_id], edits: [{ op: 'update', id: 'out', set: { backgroundColor: '#ff0000', fillStyle: 'solid' } }] }));
  const { objects, file, scene } = await c.call('export_excalidraw', on({ annotation_ids: [made.annotation_id], file_name: 'Flow' }));
  assert.deepEqual([objects, scene, file.endsWith('Flow.excalidraw')], [undefined, undefined, true]);
  const written = JSON.parse(await readFile(join(out, 'Flow.excalidraw'), 'utf8'));
  assert.equal(written.type, 'excalidraw');
  assert.equal(written.elements.find(e => e.id === 'out').backgroundColor, '#ff0000');
  assert.equal(written.elements.find(e => e.id === 'go').endBinding.elementId, 'out');
  await assert.rejects(c.call('export_excalidraw', on({ file_name: 'Flow' })), /already exists/);
  await rm(join(out, 'Flow.excalidraw'));
});
await test('a refused call changes nothing and says why', async () => {
  const before = (await c.call('read_page', { document_id: id, page: 1 })).annotations.length;
  const draw = (...elements) => c.call('draw_elements', { document_id: id, page: 1, elements });
  await assert.rejects(draw({ type: 'rect', rect: [0, 0, 50, 50] }, { type: 'rect', rect: [0, 0, 5000, 50] }), /Element 2: .*crop box.*Nothing was drawn/);
  await assert.rejects(draw({ type: 'math', text: '\\frac{a', rect: [0, 0, 200, 50] }), /Element 1/);
  await assert.rejects(c.call('add_button', { document_id: id, page: 1, caption: 'x', action: { kind: 'script', js: 'app.alert(1)' } }), /kind set to one of page, url, message/);
  await assert.rejects(c.call('read_page', { document_id: 'nope', page: 1 }), /No open document/);
  await assert.rejects(c.call('read_page', { document_id: id, page: 9 }), /between 1 and 4/);
  assert.equal((await c.call('read_page', { document_id: id, page: 1 })).annotations.length, before);
});

console.log('Saving');
const path = join(out, 'Board.pdf');
await test('a new file is written once, and an existing one is never replaced', async () => {
  const saved = await c.call('save_document_as', { document_id: id, file_name: 'Board' });
  assert.deepEqual([saved.saved, saved.page_count, saved.annotations_per_page.slice(0, 3), saved.warnings], [true, 4, [5, 1, 1], []]);
  const bytes = await readFile(path);
  assert.equal(bytes.length, saved.bytes);
  await assert.rejects(c.call('save_document_as', { document_id: id, file_name: 'Board.pdf' }), /already exists/);
  await assert.rejects(c.call('save_document_as', { document_id: id, file_name: '../Board2.pdf' }), /plain file name/);
  assert.ok(bytes.equals(await readFile(path)));
  assert.deepEqual(await readdir(out), ['Board.pdf']);
  assert.equal((await c.call('list_documents')).documents[0].unsaved, false);
});
await test('the saved file has the right pages, real annotations and a sharp equation', async () => {
  const doc = await PDFDocument.load(await readFile(path), { updateMetadata: false });
  assert.deepEqual(doc.getPages().map(p => [p.getWidth(), p.getHeight()].map(Math.round)), [[W, H], [W, H], [W, H], [500, 600]]);
  const annots = i => { const list = doc.getPage(i).node.lookup(N('Annots')); return Array.from({ length: list.size() }, (_, k) => list.lookup(k)); };
  const kinds = i => annots(i).map(a => a.lookup(N('Subtype')).decodeText());
  assert.deepEqual(kinds(0), ['Circle', 'Line', 'PolyLine', 'FreeText', 'Square']);
  assert.ok(doc.catalog.has(N('Outlines')));
  const look = annots(1)[0].lookup(N('AP')).lookup(N('N')), images = [];
  const walk = d => { const x = d?.lookup(N('Resources'))?.lookup(N('XObject')); for (const [key] of x?.entries() ?? []) { const s = x.lookup(key); if (s.dict.get(N('Subtype')) === N('Image')) images.push(key); else walk(s.dict); } };
  walk(look.dict);
  assert.deepEqual(images, [], 'the equation is drawn with lines, not a picture');
});
await test('the app opens the saved file with everything still editable', async () => {
  const offline = await startOffline({ figuresDir: figures }), s = await offline.reopen(new Blob([await readFile(path)]));
  const [one, two] = s.pages.map(p => p.annots);
  assert.deepEqual(one.map(a => a.kind), ['ellipse', 'arrow', 'polyline', 'text', 'rect']);
  assert.equal(one.at(-1).fill, '#ff00ff');
  assert.equal(two[0].kind, 'math');
  assert.match(two[0].latex, /\\hat\{f\}/);
  await assert.rejects(offline.call('save_document_as', { document_id: 'x' }), /Saving is off/);
  await assert.rejects(fetch('http://example.com/'), /does not use the network/);
});

if (existsSync('dist/figures/index.json')) await test('a figure from the installed libraries is found, seen and added as shapes', async () => {
  const real = connect();
  const { figures: [hit] } = await real.call('search_figures', { query: 'deep learning' });
  assert.ok(hit, 'found');
  const pick = { library_id: hit.library_id, index: hit.index };
  assert.ok((await real.call('inspect_figure', { ...pick, limit: 5 })).elements.length > 0);
  assert.ok((await real.call('preview_figure', pick)).data.length > 1000);
  const { document_id } = await real.call('create_document', { title: 'Real', width: W, height: H });
  const { rect: [l, b, r, t], objects } = await real.call('insert_figure', { document_id, page: 1, ...pick, rect: [200, 100, 700, 450] });
  assert.ok(objects.length > 0 && l >= 199 && b >= 99 && r <= 701 && t <= 451);
  assert.equal((await real.call('render_page', { document_id, page: 1 })).mimeType, 'image/jpeg');
  real.child.stdin.end();
  assert.equal(await real.ended, 0);
}); else console.log('  skip  the figure libraries are not in dist/figures');

console.log('Starting and stopping');
await test('it stops by itself when the client leaves, after finishing what was asked', async () => {
  const last = c.call('save_document_as', { document_id: id, file_name: 'Last.pdf' });
  c.child.stdin.end();
  assert.equal((await last).saved, true);
  assert.equal(await c.ended, 0);
  assert.deepEqual(c.stray, []);
  assert.deepEqual((await readdir(out)).sort(), ['Board.pdf', 'Last.pdf']);
});
await test('without an output folder saving is not offered, and a wrong folder stops the start', async () => {
  const plain = connect(), names = (await plain.send('tools/list')).result.tools.map(t => t.name);
  assert.ok(!names.includes('save_document_as'));
  plain.child.stdin.end();
  assert.equal(await plain.ended, 0);
  const wrong = connect('--output-dir', join(dir, 'missing'));
  assert.equal(await wrong.ended, 2);
  assert.match(wrong.errors(), /Usage/);
  const unknown = connect('--anything');
  assert.equal(await unknown.ended, 2);
});

// A test that failed half-way may have left its server running. Only the ones started here are stopped.
for (const child of started) if (child.exitCode === null) child.kill();
await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
