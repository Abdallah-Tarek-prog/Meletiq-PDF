// CLI tests for Copy image. No window and no real clipboard: the real code finds and draws the pictures of real
// small PDFs with the real PDF engine, and a stand-in for the clipboard keeps what it is given.
import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { pathToFileURL } from 'node:url';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';

const canvases = [];
globalThis.window = globalThis;
globalThis.requestAnimationFrame = fn => setTimeout(() => fn(performance.now()), 0);
globalThis.document = { createElement: tag => { assert.equal(tag, 'canvas'); const c = createCanvas(1, 1); canvases.push(c); return c; } };
globalThis.createImageBitmap = async blob => Object.assign(await loadImage(Buffer.from(await blob.arrayBuffer())), { close() {} });
globalThis.__pdfjs = pdfjs;
let clipboard = null;
globalThis.ClipboardItem = class { constructor(parts) { this.parts = parts; } };
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: {
  write([item]) {
    clipboard = { asked: true };
    return (async () => { const parts = {}; for (const [k, v] of Object.entries(item.parts)) { try { parts[k] = await v; } catch { throw new Error('NotAllowedError'); } } clipboard = { parts }; })();
  },
} } });

const made = await build({
  stdin: { resolveDir: process.cwd(), loader: 'ts', contents: `export * from './src/features/copyImage.ts';` },
  bundle: true, write: false, format: 'esm', platform: 'node', logLevel: 'error',
  plugins: [{ name: 'node-engine', setup(b) {
    b.onResolve({ filter: /^pdfjs-dist$/ }, () => ({ path: 'pdfjs', namespace: 'node' }));
    b.onResolve({ filter: /\/(jobs|presets)$/ }, args => ({ path: args.path, namespace: 'none' }));
    b.onLoad({ filter: /.*/, namespace: 'node' }, () => ({ contents: 'module.exports = globalThis.__pdfjs;', loader: 'js' }));
    b.onLoad({ filter: /.*/, namespace: 'none' }, () => ({ contents: 'module.exports = {};', loader: 'js' }));
  } }],
});
const m = await import('data:text/javascript;base64,' + Buffer.from(made.outputFiles[0].contents).toString('base64'));
pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL('node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs').href;

// --- small PDFs ------------------------------------------------------------------------------------------------

const W = 40, H = 20;
/** Every pixel of the test picture is different, so that a turned, moved or resized copy cannot pass. */
const photo = (x, y) => [x * 6, y * 12, 100];
const blue = () => [20, 40, 220];
const hex = bytes => Buffer.from(bytes).toString('hex');
const stream = (dict, body) => `<< ${dict} /Length ${body.length} >>\nstream\n${body}\nendstream`;
const picture = (colour, w = W, h = H, more = '') => {
  const out = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out.push(...colour(x, y));
  return stream(`/Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /ASCIIHexDecode ${more}`, `${hex(out)}>`);
};
/** A see-through mask: clear on the left half, solid on the right. */
const halfMask = stream(`/Type /XObject /Subtype /Image /Width ${W} /Height ${H} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /ASCIIHexDecode`,
  `${hex(Array.from({ length: W * H }, (_, i) => (i % W < W / 2 ? 0 : 255)))}>`);

/** One page of 200 by 300. Objects are numbered from 10, in the order they are given. */
async function pdfOf(content, { objects = [], names = '', page = '', catalog = '', properties = '' } = {}) {
  const all = new Map([
    [1, `<< /Type /Catalog /Pages 2 0 R ${catalog} >>`],
    [2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>'],
    [3, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 300] /Contents 4 0 R /Resources << /XObject << ${names} >> /Font << /F 5 0 R >> /Properties << ${properties} >> /ExtGState << /Half << /ca 0.5 >> >> >> ${page} >>`],
    [4, stream('', content)],
    [5, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'],
    ...objects.map((o, i) => [10 + i, o]),
  ]);
  let text = '%PDF-1.7\n';
  const at = new Map();
  for (const [n, body] of all) { at.set(n, text.length); text += `${n} 0 obj\n${body}\nendobj\n`; }
  const start = text.length, size = 10 + objects.length;
  text += `xref\n0 ${size}\n`;
  for (let n = 0; n < size; n++) text += at.has(n) ? `${String(at.get(n)).padStart(10, '0')} 00000 n \n` : '0000000000 65535 f \n';
  text += `trailer\n<< /Size ${size} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`;
  return pdfjs.getDocument({ data: new Uint8Array(Buffer.from(text, 'latin1')), verbosity: 0 }).promise;
}

const open = async (content, extra, page = {}) => {
  const pdf = content === null ? null : await pdfOf(content, extra);
  const ref = { id: 'p', source: pdf ? 's' : null, index: 0, view: [0, 0, 200, 300], baseRotate: 0, rotate: 0, crop: null, annots: [], removed: [], sized: true, ...page };
  return { page: ref, pdf, session: { pages: [ref], sources: new Map(pdf ? [['s', { id: 's', pdf }]] : []), pdfPage: async p => (p.source ? pdf.getPage(p.index + 1) : null) } };
};
/** Copies as a right-click and Copy image do, and reads back what the clipboard got. Null when there is nothing to copy. */
async function copy(doc, point, annot) {
  const found = m.findPicture(doc.session, doc.page, point, annot);
  if (!await found) return null;
  clipboard = null;
  const done = m.copyPicture(found);
  assert.ok(clipboard?.asked, 'the clipboard is asked in the click itself');
  await done;
  assert.deepEqual(Object.keys(clipboard.parts), ['image/png'], 'only a picture, and no path or text');
  return read(clipboard.parts['image/png']);
}
async function read(blob) {
  assert.equal(blob.type, 'image/png');
  const bytes = Buffer.from(await blob.arrayBuffer());
  assert.equal(bytes.subarray(1, 4).toString(), 'PNG');
  const img = await loadImage(bytes), c = createCanvas(img.width, img.height), ctx = c.getContext('2d');
  ctx.drawImage(img, 0, 0);
  const { data } = ctx.getImageData(0, 0, img.width, img.height);
  return { width: img.width, height: img.height, blob, at: (x, y) => [...data.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 4)] };
}
const close = (got, want, what = '', slack = 3) => assert.ok(want.every((v, i) => Math.abs(v - got[i]) <= slack), `${what}: got ${got}, wanted ${want}`);
/** Checks that a copy is the test picture, pixel for pixel. where says which pixel of it belongs at x, y. */
const same = (copied, w, h, where = (x, y) => [x, y]) => {
  assert.deepEqual([copied.width, copied.height], [w, h]);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) close(copied.at(x, y), [...photo(...where(x, y)), 255], `${x},${y}`);
};
const mark = (kind, rect, more = {}) => ({ id: `${kind}${rect}`, kind, rect, color: '#d92d20', opacity: 1, width: 1, ...more });

let passed = 0, failed = 0;
const test = async (name, fn) => {
  canvases.length = 0;
  try { await fn(); assert.ok(canvases.every(c => c.width <= 1 && c.height <= 1), 'its memory is given back'); passed++; console.log(`  ok    ${name}`); }
  catch (err) { failed++; console.log(`  FAIL  ${name}\n        ${err.stack.replace(/data:text\/javascript[\w;,+/=]+/g, 'bundle')}`); }
};

// --- pictures drawn by the PDF -----------------------------------------------------------------------------------

const ONE = { objects: [picture(photo)], names: '/A 10 0 R' };

await test('a picture in the PDF is copied at its own size, without the page or the words over it', async () => {
  const doc = await open('0.9 g 0 0 200 300 re f q 100 0 0 50 40 100 cm /A Do Q BT /F 20 Tf 45 110 Td (Words) Tj ET', ONE);
  same(await copy(doc, [60, 120]), W, H);
  assert.equal(await copy(doc, [20, 20]), null, 'beside the picture there is nothing to copy');
});

await test('on a turned page it is copied the way up it is seen', async () => {
  const doc = await open('q 100 0 0 50 40 100 cm /A Do Q', ONE, { rotate: 90 });
  same(await copy(doc, [60, 120]), H, W, (x, y) => [y, H - 1 - x]);
  doc.page.rotate = 180;
  same(await copy(doc, [60, 120]), W, H, (x, y) => [W - 1 - x, H - 1 - y]);
  doc.page.rotate = 270;
  same(await copy(doc, [60, 120]), H, W, (x, y) => [W - 1 - y, x]);
});

await test('a scan stored sideways or mirrored comes out as it is seen', async () => {
  same(await copy(await open('q 0 100 -50 0 120 60 cm /A Do Q', ONE), [90, 100]), H, W, (x, y) => [W - 1 - y, x]);
  same(await copy(await open('q -100 0 0 50 140 100 cm /A Do Q', ONE), [60, 120]), W, H, (x, y) => [W - 1 - x, y]);
});

await test('one placed at an angle is straightened, and only its own area answers', async () => {
  const c = Math.cos(0.5), s = Math.sin(0.5);
  const doc = await open(`q ${100 * c} ${100 * s} ${-50 * s} ${50 * c} 70 100 cm /A Do Q`, ONE);
  const got = await copy(doc, [70 + 50 * c - 25 * s, 100 + 50 * s + 25 * c]);
  assert.deepEqual([got.width, got.height], [W, H]);
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) close(got.at(x, y), [...photo(x, y), 255], `${x},${y}`, 8);
  assert.equal(await copy(doc, [150, 105]), null, 'a corner of its box is not the picture');
});

await test('a picture the page stretches keeps the shape it is seen in, without losing detail', async () => {
  const got = await copy(await open('q 100 0 0 100 40 100 cm /A Do Q', ONE), [60, 120]);
  assert.deepEqual([got.width, got.height], [W, W]);
});

const TWO = { objects: [picture(photo), picture(blue)], names: '/A 10 0 R /B 11 0 R' };

await test('where pictures overlap, the one seen under the pointer is copied, and what it hides stays hidden', async () => {
  const doc = await open('q 100 0 0 50 40 100 cm /A Do Q q 50 0 0 50 90 100 cm /B Do Q', TWO);
  const top = await copy(doc, [120, 120]);
  close(top.at(5, 5), [...blue(), 255], 'the top one');
  const under = await copy(doc, [60, 120]);
  assert.deepEqual([under.width, under.height], [W, H]);
  close(under.at(5, 5), [...photo(5, 5), 255], 'the lower one');
  close(under.at(30, 5), [...blue(), 255], 'still covered');
});

await test('through a clear part of a picture, the one that shows is copied', async () => {
  const doc = await open('q 100 0 0 50 40 100 cm /A Do Q q 100 0 0 50 40 100 cm /B Do Q',
    { objects: [picture(photo), picture(blue, W, H, '/SMask 12 0 R'), halfMask], names: '/A 10 0 R /B 11 0 R' });
  close((await copy(doc, [60, 120])).at(5, 5), [...photo(5, 5), 255], 'the one behind');
  const solid = await copy(doc, [120, 120]);
  close(solid.at(30, 5), [...blue(), 255], 'the one in front');
  assert.equal(solid.at(5, 5)[3], 0, 'its clear part stays clear, without the one behind');
});

await test('a box drawn over a picture in the PDF stays on the copy', async () => {
  const doc = await open('q 100 0 0 50 40 100 cm /A Do Q 0 g 90 100 50 50 re f', ONE);
  const got = await copy(doc, [60, 120]);
  close(got.at(5, 5), [...photo(5, 5), 255], 'the open part');
  close(got.at(30, 10), [0, 0, 0, 255], 'the blacked out part');
  assert.equal(await copy(await open('q 100 0 0 50 40 100 cm /A Do Q 1 g 30 90 120 70 re f', ONE), [60, 120]), null, 'a picture that is all covered cannot be copied');
});

await test('redaction and white-out marks made here are part of the copy', async () => {
  const doc = await open('q 100 0 0 50 40 100 cm /A Do Q', ONE);
  doc.page.annots = [mark('redact', [90, 100, 140, 150]), mark('whiteout', [40, 100, 65, 150], { fill: '#ffeecc' }), mark('highlight', [65, 100, 90, 150]), mark('rect', [65, 100, 90, 150], { fill: '#00ff00', hidden: true })];
  const got = await copy(doc, [70, 120]);
  close(got.at(30, 10), [0, 0, 0, 255], 'redacted');
  close(got.at(5, 10), [255, 238, 204, 255], 'whited out');
  close(got.at(15, 10), [...photo(15, 10), 255], 'marked, but open');
  doc.page.annots = [mark('redact', [30, 90, 150, 160])];
  assert.equal(await copy(doc, [70, 120]), null, 'nothing is left to copy');
});

await test('only the part the page shows is copied, whether it is cut in the file or by cropping', async () => {
  same(await copy(await open('q 40 100 50 25 re W n 100 0 0 50 40 100 cm /A Do Q', ONE), [60, 110]), 20, 10, (x, y) => [x, y + 10]);
  same(await copy(await open('q 100 0 0 50 40 100 cm /A Do Q', ONE, { crop: [90, 100, 200, 300] }), [100, 110]), 20, 20, (x, y) => [x + 20, y]);
});

await test('a picture on a layer that is off is not offered', async () => {
  const doc = await open('/OC /Off BDC q 100 0 0 50 40 100 cm /A Do Q EMC', {
    ...ONE, objects: [picture(photo), '<< /Type /OCG /Name (Off) >>'], properties: '/Off 11 0 R', catalog: '/OCProperties << /OCGs [11 0 R] /D << /OFF [11 0 R] >> >>',
  });
  assert.equal(await copy(doc, [60, 120]), null);
});

await test('a black and white scan gets white paper, so it can be read anywhere', async () => {
  const bits = Array.from({ length: H }, () => [0xff, 0xff, 0x0f, 0xff, 0xff]).flat(); // Ink where a bit is 0: the middle of each row.
  const doc = await open('q 0 g 100 0 0 50 40 100 cm /A Do Q', { objects: [stream(`/Type /XObject /Subtype /Image /ImageMask true /Width ${W} /Height ${H} /BitsPerComponent 1 /Filter /ASCIIHexDecode`, `${hex(bits)}>`)], names: '/A 10 0 R' });
  const got = await copy(doc, [40 + 18 * 2.5, 120]);
  assert.deepEqual([got.width, got.height], [W, H]);
  close(got.at(18, 5), [0, 0, 0, 255], 'ink');
  close(got.at(5, 5), [255, 255, 255, 255], 'paper');
});

await test('a small picture used many times, and one inside a see-through group, are found', async () => {
  let many = '';
  for (let i = 0; i < 12; i++) many += `q 10 0 0 5 ${20 + i * 12} 200 cm /A Do Q `;
  same(await copy(await open(many, ONE), [20 + 5 * 12 + 5, 202]), W, H);
  const group = stream('/Type /XObject /Subtype /Form /BBox [0 0 100 50] /Matrix [1 0 0 1 40 100] /Group << /S /Transparency /I true >> /Resources << /XObject << /A 10 0 R >> >>', 'q 100 0 0 50 0 0 cm /A Do Q');
  same(await copy(await open('q /G Do Q', { objects: [picture(photo), group], names: '/G 11 0 R' }), [60, 120]), W, H);
});

await test('where the author does not allow copying, nothing is copied and the reason is given', async () => {
  const doc = await open('q 100 0 0 50 40 100 cm /A Do Q', ONE), found = m.findPicture(doc.session, doc.page, [60, 120]);
  assert.ok(await found);
  doc.pdf.getPermissions = async () => new Set([pdfjs.PermissionFlag.PRINT]);
  await assert.rejects(m.copyPicture(found), /does not allow copying/);
  assert.equal(clipboard.parts, undefined);
  doc.pdf.getPermissions = async () => new Set([pdfjs.PermissionFlag.COPY]);
  await m.copyPicture(found);
  assert.ok(clipboard.parts);
});

// --- pictures put on the page here -------------------------------------------------------------------------------

const asBlob = async (type, w = W, h = H) => {
  const c = createCanvas(w, h), ctx = c.getContext('2d'), data = ctx.createImageData(w, h);
  for (let i = 0; i < w * h; i++) data.data.set([...photo(i % w, Math.floor(i / w)), 255], i * 4);
  ctx.putImageData(data, 0, 0);
  return new Blob([c.toBuffer(type)], { type });
};
const inserted = async (type = 'image/png', more = {}) => { const blob = await asBlob(type); return mark('image', [40, 100, 140, 150], { image: { blob, original: new Blob(['other']), width: W, height: H }, ...more }); };

await test('an inserted picture is copied as it is kept, at full size', async () => {
  const doc = await open(null), a = await inserted();
  doc.page.annots = [a];
  const got = await copy(doc, [60, 120], a);
  assert.equal(got.blob, a.image.blob, 'the very same picture');
  same(got, W, H);
  const jpg = await inserted('image/jpeg');
  doc.page.annots = [jpg];
  assert.deepEqual([(await copy(doc, [60, 120], jpg)).width], [W], 'other kinds become a PNG');
});

await test('a turned one is copied as it is seen, and what covers it stays on', async () => {
  const doc = await open(null), a = await inserted('image/png', { angle: 90 });
  doc.page.annots = [a];
  same(await copy(doc, [90, 125], a), H, W, (x, y) => [W - 1 - y, x]);
  const flat = await inserted();
  doc.page.annots = [mark('redact', [40, 100, 60, 150]), flat, mark('redact', [90, 100, 140, 150])];
  const got = await copy(doc, [60, 120], flat);
  close(got.at(30, 10), [0, 0, 0, 255], 'covered');
  close(got.at(2, 10), [...photo(2, 10), 255], 'a mark under it does not count');
});

await test('merged and locked pictures are found, hidden ones are not, and it wins over the picture under it', async () => {
  const doc = await open('q 100 0 0 50 40 100 cm /B Do Q', TWO), a = await inserted('image/png', { flat: true });
  doc.page.annots = [a];
  same(await copy(doc, [60, 120]), W, H);
  a.hidden = true;
  close((await copy(doc, [60, 120])).at(5, 5), [...blue(), 255], 'the one in the PDF');
  const blank = await open(null);
  blank.page.annots = [a];
  assert.equal(await copy(blank, [60, 120]), null);
});

await test('a picture another program put on the page is copied with all the detail the file has', async () => {
  const look = stream('/Type /XObject /Subtype /Form /BBox [0 0 100 50] /Resources << /XObject << /A 10 0 R >> >>', 'q 100 0 0 50 0 0 cm /A Do Q');
  const doc = await open('q 200 0 0 300 0 0 cm /B Do Q', {
    objects: [picture(photo), look, '<< /Type /Annot /Subtype /Stamp /Rect [40 100 140 150] /F 4 /AP << /N 11 0 R >> >>', picture(blue)], names: '/B 13 0 R', page: '/Annots [12 0 R]',
  });
  const a = await inserted('image/png', { ghost: true, importedFrom: '12R' });
  a.image.blob = await asBlob('image/png', 8, 4);
  doc.page.annots = [a];
  same(await copy(doc, [60, 120], a), W, H);
  // Copying the page's own picture leaves this one on it.
  const own = await copy(doc, [10, 10]);
  close(own.at(1, 1), [...blue(), 255], 'the page');
  // The page makes it 40 by 60. The one over it is a third to half of the way up, and its middle is there.
  close(own.at(18, 35), [...photo(20, 10), 255], 'the picture over it is still there', 20);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
