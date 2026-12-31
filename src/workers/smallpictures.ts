// Smart Compress: makes the pictures inside a PDF smaller while they go on looking the same. Every picture is
// tried in several forms. Those with exactly the same pixels come first: fewer bytes for the same colours. Then
// fewer flat colours, which suits diagrams and screenshots, and JPEG, which suits photos. A changed form is only
// used when it matches the picture block by block, so damage in one small place cannot hide in the average.
// The smallest one wins, and a picture nothing fits stays exactly as it is. Nothing here ever makes one bigger.

import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFRawStream, PDFRef, PDFStream, PDFString, type PDFContext, type PDFObject } from '@cantoo/pdf-lib';
import { unzlibSync, zlibSync } from 'fflate';

const N = (s: string) => PDFName.of(s);
const MIN_BYTES = 2048;
const MAX_PIXELS = 36_000_000;
/** What has to be saved for a picture to be written anew. More when its pixels change. */
const GAIN_SAME = 0.95, GAIN_CHANGED = 0.85;
/** Sizes a JPEG is tried at, and the quality for each. A smaller one is stretched when shown, so its flaws show more. */
const JPEGS = [[0.5, 0.93], [0.67, 0.9], [1, 0.85]];
/** Written on a picture whose pixels were changed here, so that doing it again never takes a little more off. */
const DONE = N('MeletiqSmaller');
const BLOCK = 16;

export interface Shrunk { smaller: number; kept: number }

/** A picture's own values, before any colour profile: 1 (grey) or 3 (red, green, blue) bytes for each pixel. */
export interface Picture { w: number; h: number; comps: 1 | 3; data: Uint8Array }

interface Read extends Picture { ctx: PDFContext; space: PDFObject; device: boolean; jpeg: boolean }
interface Form { bytes: Uint8Array; extra: number; same: boolean; set: Record<string, PDFObject>; interpolate?: boolean }

export async function shrinkPictures(doc: PDFDocument, progress: (part: number) => void): Promise<Shrunk> {
  const ctx = doc.context, out: Shrunk = { smaller: 0, kept: 0 };
  const pictures: [PDFRef, PDFRawStream][] = [], masks = new Set<string>();
  for (const [ref, o] of ctx.enumerateIndirectObjects()) {
    if (!(o instanceof PDFRawStream) || nameOf(o.dict.lookup(N('Subtype'))) !== 'Image') continue;
    pictures.push([ref, o]);
    // See-through parts are pictures of their own, which must stay plain grey.
    for (const key of ['SMask', 'Mask']) { const m = o.dict.get(N(key)); if (m instanceof PDFRef) masks.add(m.tag); }
  }
  for (const [i, [ref, stream]] of pictures.entries()) {
    progress(i / pictures.length);
    if (masks.has(ref.tag)) continue;
    if (stream.dict.has(DONE)) { out.kept++; continue; }
    let best: Form | null = null;
    try {
      const picture = await readPicture(ctx, stream);
      if (picture) best = await smallest(picture, stream.contents.length);
    } catch (err) { console.warn('A picture was left as it was', err); }
    if (!best) { out.kept++; continue; }
    // Everything else about it stays, such as its see-through part and the layer it belongs to.
    const dict = stream.dict.clone(ctx);
    for (const key of ['DecodeParms', 'Decode', 'DL']) dict.delete(N(key));
    for (const [key, value] of Object.entries(best.set)) dict.set(N(key), value);
    if (best.interpolate) dict.set(N('Interpolate'), ctx.obj(true));
    if (!best.same) dict.set(DONE, ctx.obj(true));
    ctx.assign(ref, PDFRawStream.of(dict, best.bytes));
    out.smaller++;
  }
  return out;
}

// ---- Reading a picture ----

const nameOf = (v: unknown) => (v instanceof PDFName ? v.decodeText() : '');
const numberOf = (v: unknown) => (v instanceof PDFNumber ? v.asNumber() : NaN);
const listOf = (v: unknown): unknown[] => (v instanceof PDFArray ? Array.from({ length: v.size() }, (_, i) => v.lookup(i)) : v === undefined ? [] : [v]);

/** Plain colour spaces of 1 or 3 values. Others, such as print colours, are left alone so nothing shifts. */
function spaceOf(cs: unknown): { comps: 1 | 3; device: boolean } | null {
  const name = nameOf(cs);
  if (name === 'DeviceRGB') return { comps: 3, device: true };
  if (name === 'DeviceGray') return { comps: 1, device: true };
  if (!(cs instanceof PDFArray)) return null;
  const kind = nameOf(cs.lookup(0)), inner = cs.size() > 1 ? cs.lookup(1) : undefined;
  if (kind === 'CalRGB') return { comps: 3, device: false };
  if (kind === 'CalGray') return { comps: 1, device: false };
  const n = kind === 'ICCBased' && inner instanceof PDFStream ? numberOf(inner.dict.lookup(N('N'))) : 0;
  return n === 1 || n === 3 ? { comps: n, device: false } : null;
}

function unpack(stream: PDFRawStream): { bytes: Uint8Array; last: string } | null {
  const filters = listOf(stream.dict.lookup(N('Filter'))).map(nameOf), parms = listOf(stream.dict.lookup(N('DecodeParms')));
  let bytes: Uint8Array = stream.contents;
  for (const [i, f] of filters.entries()) {
    if (f === 'DCTDecode' || f === 'DCT') return i === filters.length - 1 ? { bytes, last: 'jpeg' } : null;
    if (f !== 'FlateDecode' && f !== 'Fl') return null;
    bytes = unzlibSync(bytes);
    const p = parms[i], predictor = p instanceof PDFDict ? numberOf(p.lookup(N('Predictor'))) || 1 : 1;
    if (predictor === 1) continue;
    if (predictor < 10) return null;
    const of = (key: string, otherwise: number) => numberOf((p as PDFDict).lookup(N(key))) || otherwise;
    const bits = of('Colors', 1) * of('BitsPerComponent', 8), row = Math.ceil(of('Columns', 1) * bits / 8);
    bytes = undoPng(bytes, row, Math.max(1, bits >> 3));
  }
  return { bytes, last: 'plain' };
}

function undoPng(src: Uint8Array, row: number, bpp: number): Uint8Array {
  const rows = Math.floor(src.length / (row + 1)), out = new Uint8Array(row * rows);
  for (let y = 0; y < rows; y++) {
    const from = y * (row + 1), type = src[from], to = y * row;
    for (let x = 0; x < row; x++) {
      const a = x >= bpp ? out[to + x - bpp] : 0, b = y ? out[to - row + x] : 0, c = y && x >= bpp ? out[to - row + x - bpp] : 0;
      out[to + x] = src[from + 1 + x] + (type === 1 ? a : type === 2 ? b : type === 3 ? (a + b) >> 1 : type === 4 ? paeth(a, b, c) : 0);
    }
  }
  return out;
}
function paeth(a: number, b: number, c: number) {
  const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

/** The picture's values, or null for a kind that is better left alone. */
async function readPicture(ctx: PDFContext, stream: PDFRawStream): Promise<Read | null> {
  const { dict } = stream, w = numberOf(dict.lookup(N('Width'))), h = numberOf(dict.lookup(N('Height')));
  if (stream.contents.length < MIN_BYTES || !(w > 0 && h > 0) || w * h > MAX_PIXELS || String(dict.lookup(N('ImageMask'))) === 'true') return null;
  // One colour that counts as see-through, or colours already mixed with what is behind: other values would show.
  if (dict.lookup(N('Mask')) instanceof PDFArray) return null;
  const soft = dict.lookup(N('SMask'));
  if (soft instanceof PDFStream && soft.dict.has(N('Matte'))) return null;
  let raw = dict.get(N('ColorSpace')), cs = dict.lookup(N('ColorSpace')), palette: Uint8Array | null = null;
  if (cs instanceof PDFArray && ['Indexed', 'I'].includes(nameOf(cs.lookup(0)))) {
    const table = cs.lookup(3);
    if (table instanceof PDFString || table instanceof PDFHexString) palette = table.asBytes();
    else if (table instanceof PDFRawStream) palette = unpack(table)?.bytes ?? null;
    if (!palette) return null;
    raw = cs.get(1); cs = cs.lookup(1);
  }
  const space = spaceOf(cs), got = space && raw ? unpack(stream) : null;
  if (!space || !raw || !got) return null;
  const { comps, device } = space, decode = listOf(dict.lookup(N('Decode'))).map(numberOf), bits = got.last === 'jpeg' ? 8 : numberOf(dict.lookup(N('BitsPerComponent')));
  const most = palette ? 2 ** bits - 1 : 1;
  if (decode.length && !decode.every((v, i) => v === (i % 2 ? most : 0))) return null;
  const about = { ctx, w, h, comps, space: raw, device, jpeg: got.last === 'jpeg' };
  if (got.last === 'jpeg') {
    if (palette) return null;
    const px = await readJpeg(got.bytes, w, h);
    return px && { ...about, data: fromRgba(px, comps) };
  }
  if (![1, 2, 4, 8].includes(bits)) return null;
  const each = palette ? 1 : comps, row = Math.ceil(w * each * bits / 8), src = got.bytes;
  if (src.length < row * h) return null;
  if (!palette && bits === 8) return { ...about, data: src.slice(0, row * h) };
  const data = new Uint8Array(w * h * comps), top = 2 ** bits - 1;
  for (let y = 0, o = 0; y < h; y++) for (let x = 0; x < w * each; x++) {
    const bit = x * bits, v = (src[y * row + (bit >> 3)] >> (8 - bits - (bit & 7))) & top;
    if (!palette) data[o++] = Math.round(v * 255 / top);
    else for (let c = 0; c < comps; c++) data[o++] = palette[v * comps + c] ?? 0;
  }
  return { ...about, data };
}

/** A JPEG's own values: no turning by the camera's note and no colour profile, as a PDF shows it. */
async function readJpeg(bytes: Uint8Array, w: number, h: number): Promise<Uint8ClampedArray | null> {
  const bitmap = await createImageBitmap(new Blob([bytes as BlobPart], { type: 'image/jpeg' }), { colorSpaceConversion: 'none', imageOrientation: 'none', premultiplyAlpha: 'none' });
  try {
    if (bitmap.width !== w || bitmap.height !== h) return null;
    const g = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true })!;
    g.drawImage(bitmap, 0, 0);
    return g.getImageData(0, 0, w, h).data;
  } finally { bitmap.close(); }
}

function fromRgba(px: Uint8ClampedArray, comps: 1 | 3): Uint8Array {
  const out = new Uint8Array(px.length / 4 * comps);
  for (let i = 0, o = 0; i < px.length; i += 4) for (let c = 0; c < comps; c++) out[o++] = px[i + c];
  return out;
}

// ---- Finding the smallest form ----

async function smallest(p: Read, was: number): Promise<Form | null> {
  const forms: Form[] = [];
  const exact = exactColours(p);
  if (exact) forms.push(flatForm(p, exact.palette, exact.index, true));
  // The same pixels, only packed better. A JPEG is packed far better already.
  if (!p.jpeg && !(exact && exact.palette.length <= 16 * p.comps)) forms.push(packedForm(p));
  const flat = fewerColours(p);
  if (flat) forms.push(flatForm(p, flat.palette, flat.index, false));
  if (p.comps === 3 || p.device) { const jpeg = await jpegForm(p); if (jpeg) forms.push(jpeg); }
  const cost = (f: Form) => f.bytes.length + f.extra;
  return forms.filter(f => cost(f) < was * (f.same ? GAIN_SAME : GAIN_CHANGED)).sort((a, b) => cost(a) - cost(b))[0] ?? null;
}

const pack = (bytes: Uint8Array) => zlibSync(bytes, { level: 9, mem: 9 });

/** All colours of a picture that has at most 256, and which each pixel is. */
function exactColours({ data, comps }: Picture): { palette: Uint8Array; index: Uint8Array } | null {
  const seen = new Map<number, number>(), index = new Uint8Array(data.length / comps);
  let last = -1, at = 0;
  for (let i = 0, o = 0; i < data.length; i += comps, o++) {
    const key = comps === 1 ? data[i] : (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
    if (key !== last) {
      last = key;
      const known = seen.get(key);
      if (known === undefined) { if (seen.size === 256) return null; seen.set(key, at = seen.size); } else at = known;
    }
    index[o] = at;
  }
  const palette = new Uint8Array(seen.size * comps);
  for (const [key, i] of seen) for (let c = 0; c < comps; c++) palette[i * comps + c] = key >> (8 * (comps - 1 - c));
  return { palette, index };
}

/** The fewest flat colours that still match, trying 2, 4, 16 and 256. */
function fewerColours(p: Picture): { palette: Uint8Array; index: Uint8Array } | null {
  const { data, comps } = p, n = data.length / comps;
  // Colours close to each other are counted together: 32 levels of each, or every level of grey.
  const bins = comps === 1 ? 256 : 32768, count = new Uint32Array(bins), sum = new Float64Array(bins * comps);
  const binOf = comps === 1 ? (i: number) => data[i] : (i: number) => ((data[i] >> 3) << 10) | ((data[i + 1] >> 3) << 5) | (data[i + 2] >> 3);
  for (let i = 0; i < data.length; i += comps) { const b = binOf(i); count[b]++; for (let c = 0; c < comps; c++) sum[b * comps + c] += data[i + c]; }
  const used = Array.from(count.keys()).filter(b => count[b]).sort((a, b) => count[b] - count[a]);
  const mean = (b: number, c: number) => sum[b * comps + c] / count[b];
  const far = (b: number, colours: number[][], from = 0) => { let best = Infinity, at = 0; for (let k = from; k < colours.length; k++) { let d = 0; for (let c = 0; c < comps; c++) d += (mean(b, c) - colours[k][c]) ** 2; if (d < best) { best = d; at = k; } } return { d: best, at }; };
  for (const [most, apart] of [[2, 40], [4, 30], [16, 18], [256, 7]]) {
    let colours: number[][] = [];
    for (const b of used) { if (colours.length === most) break; if (!colours.length || far(b, colours).d > apart * apart) colours.push(Array.from({ length: comps }, (_, c) => mean(b, c))); }
    const to = new Uint8Array(bins);
    let off = 0;
    for (let round = 0; round < 2; round++) {
      const total = colours.map(() => new Float64Array(comps + 1));
      off = 0;
      for (const b of used) { const { d, at } = far(b, colours); to[b] = at; off += Math.sqrt(d) * count[b]; const t = total[at]; for (let c = 0; c < comps; c++) t[c] += sum[b * comps + c]; t[comps] += count[b]; }
      if (!round) colours = colours.map((old, k) => (total[k][comps] ? old.map((_, c) => total[k][c] / total[k][comps]) : old));
    }
    if (off / n > 8) continue; // Nowhere near, so there is no need to look closer.
    const palette = Uint8Array.from(colours.flat(), v => Math.round(v)), index = new Uint8Array(n), now = new Uint8Array(data.length);
    for (let i = 0, o = 0; i < data.length; i += comps, o++) { const k = index[o] = to[binOf(i)]; for (let c = 0; c < comps; c++) now[i + c] = palette[k * comps + c]; }
    if (looksTheSame(p, now)) return { palette, index };
  }
  return null;
}

function flatForm(p: Read, palette: Uint8Array, index: Uint8Array, same: boolean): Form {
  const colours = palette.length / p.comps, bits = colours <= 2 ? 1 : colours <= 4 ? 2 : colours <= 16 ? 4 : 8, row = Math.ceil(p.w * bits / 8);
  let bytes = index;
  if (bits < 8) {
    bytes = new Uint8Array(row * p.h);
    for (let y = 0, i = 0; y < p.h; y++) for (let x = 0; x < p.w; x++, i++) { const bit = x * bits; bytes[y * row + (bit >> 3)] |= index[i] << (8 - bits - (bit & 7)); }
  }
  const table = PDFHexString.of(Array.from(palette, v => v.toString(16).padStart(2, '0')).join('')), space = PDFArray.withContext(p.ctx);
  for (const part of [N('Indexed'), p.space, PDFNumber.of(colours - 1), table]) space.push(part);
  return { bytes: pack(bytes), extra: palette.length + 60, same, set: { ColorSpace: space, BitsPerComponent: PDFNumber.of(bits), Filter: N('FlateDecode') } };
}

/** The same values, each row written as the difference from its neighbours in whichever way comes out smallest. */
function packedForm(p: Read): Form {
  const { w, h, comps, data } = p, row = w * comps, out = new Uint8Array((row + 1) * h), tries = Array.from({ length: 5 }, () => new Uint8Array(row));
  for (let y = 0; y < h; y++) {
    const at = y * row;
    let best = 0, least = Infinity;
    for (let type = 0; type < 5; type++) {
      const line = tries[type];
      let sum = 0;
      for (let x = 0; x < row; x++) {
        const a = x >= comps ? data[at + x - comps] : 0, b = y ? data[at - row + x] : 0, c = y && x >= comps ? data[at - row + x - comps] : 0;
        line[x] = data[at + x] - (type === 0 ? 0 : type === 1 ? a : type === 2 ? b : type === 3 ? (a + b) >> 1 : paeth(a, b, c));
        sum += line[x] < 128 ? line[x] : 256 - line[x];
      }
      if (sum < least) { least = sum; best = type; }
    }
    out[y * (row + 1)] = best;
    out.set(tries[best], y * (row + 1) + 1);
  }
  const parms = PDFDict.withContext(p.ctx);
  for (const [key, value] of [['Predictor', 15], ['Colors', comps], ['BitsPerComponent', 8], ['Columns', w]] as const) parms.set(N(key), PDFNumber.of(value));
  return { bytes: pack(out), extra: 60, same: true, set: { ColorSpace: p.space, BitsPerComponent: PDFNumber.of(8), Filter: N('FlateDecode'), DecodeParms: parms } };
}

/** The smallest JPEG that still matches: half the size, then two thirds, then all of it. */
async function jpegForm(p: Read): Promise<Form | null> {
  const { w, h, comps, data } = p, full = new OffscreenCanvas(w, h), g = full.getContext('2d', { willReadFrequently: true })!, px = g.createImageData(w, h);
  for (let i = 0, o = 0; i < data.length; i += comps, o += 4) { px.data[o] = data[i]; px.data[o + 1] = data[i + (comps === 3 ? 1 : 0)]; px.data[o + 2] = data[i + (comps === 3 ? 2 : 0)]; px.data[o + 3] = 255; }
  g.putImageData(px, 0, 0);
  for (const [part, quality] of JPEGS) {
    const nw = Math.max(1, Math.round(w * part)), nh = Math.max(1, Math.round(h * part));
    if (part < 1 && Math.min(nw, nh) < 32) continue;
    const small = new OffscreenCanvas(nw, nh), sg = small.getContext('2d')!;
    sg.imageSmoothingQuality = 'high';
    sg.drawImage(full, 0, 0, nw, nh);
    const bytes = new Uint8Array(await (await small.convertToBlob({ type: 'image/jpeg', quality })).arrayBuffer());
    const bitmap = await createImageBitmap(new Blob([bytes as BlobPart], { type: 'image/jpeg' }));
    const back = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true })!;
    back.imageSmoothingQuality = 'high';
    back.drawImage(bitmap, 0, 0, w, h);
    bitmap.close();
    if (!looksTheSame(p, fromRgba(back.getImageData(0, 0, w, h).data, comps))) continue;
    // A browser's JPEG always has three values. Plain grey is the same colour written three times.
    return { bytes, extra: 0, same: false, interpolate: part < 1, set: { Width: PDFNumber.of(nw), Height: PDFNumber.of(nh), ColorSpace: comps === 3 ? p.space : N('DeviceRGB'), BitsPerComponent: PDFNumber.of(8), Filter: N('DCTDecode') } };
  }
  return null;
}

/**
 * Whether a changed picture still looks like the original, judged in blocks of 16 by 16 pixels. No block may shift
 * in colour as a whole (steps in a soft background, squares in a smooth photo), lose its detail (letters, thin lines), or lose the colour of
 * something small and bright.
 */
export function looksTheSame({ w, h, comps, data }: Picture, now: Uint8Array): boolean {
  let total = 0;
  for (let y0 = 0; y0 < h; y0 += BLOCK) for (let x0 = 0; x0 < w; x0 += BLOCK) {
    const y1 = Math.min(h, y0 + BLOCK), x1 = Math.min(w, x0 + BLOCK), n = (y1 - y0) * (x1 - x0), shift = [0, 0, 0];
    let off = 0, bad = 0, faded = 0;
    for (let y = y0; y < y1; y++) for (let x = x0, i = (y * w + x0) * comps; x < x1; x++, i += comps) {
      let sum = 0, most = 0, hi = 0, lo = 255;
      for (let c = 0; c < comps; c++) {
        const v = data[i + c], d = now[i + c] - v, a = d < 0 ? -d : d;
        shift[c] += d; sum += a;
        if (a > most) most = a;
        if (v > hi) hi = v;
        if (v < lo) lo = v;
      }
      off += sum / comps;
      if (sum / comps > 28) bad++;
      if (hi - lo > 70 && most > 50) faded++;
    }
    if (off / n > 9 || bad > Math.max(2, n * 0.06) || faded > Math.max(2, n * 0.03)) return false;
    for (let c = 0; c < comps; c++) if (Math.abs(shift[c]) / n > 2.5) return false;
    total += off;
  }
  return total / (w * h) <= 3;
}
