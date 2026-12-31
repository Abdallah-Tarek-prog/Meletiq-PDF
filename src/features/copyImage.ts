// Copying one picture off a page, for use in any program: one drawn by the PDF itself, or one put on it here.
// It is drawn again at its own size, without the page around it. What hides a part of it stays on it, so that
// a copy never shows what the page does not.

import { OPS, PermissionFlag, type PDFPageProxy } from 'pdfjs-dist';
import { AnnotationMode, invert, multiply } from '../core/engine';
import { annotBounds, polyPath, rotatedCorners, segsToSvg, shapeOf } from '../core/geometry';
import { viewportFor, type Annot, type PageRef } from '../core/model';
import type { Session } from '../core/session';
import { paintOrder } from '../core/stack';
import { sourceOcg } from './images';

/** A picture that was found, to be drawn as a PNG when it is asked for. */
export interface FoundPicture { png(): Promise<Blob> }

/** Where a picture is: its matrix takes the unit square, with the top of the picture at y = 1, to page points. */
interface Placed { m: number[]; w: number; h: number }
/** A picture drawn by the PDF. */
interface Spot extends Placed {
  /** The operation that draws it. */
  at: number;
  /** Its name in the file, when it has one. Some operations only give that, and not the size. */
  id: string | null;
  /** Only a shape to fill with a colour, as black and white scans often are. */
  stencil: boolean;
  /** The box it is cut to, in page points. */
  clip: number[];
}
interface Frame { to: number[]; width: number; height: number }
interface Ops { fnArray: number[]; argsArray: any[] }

const MAX_PIXELS = 64_000_000, MAX_SIDE = 16384;
const LOOK = 48;      // Pixels along each side when checking what shows of a picture.
const MAX_TRIES = 8;  // Pictures on top of each other that are looked at.
const NOTHING = [1, 1, 0, 0];

/** What a copy does with an operation: always run it, run it only when it comes after the picture, or leave it out. */
const KEEP = 0, OVER = 1, SKIP = 2;

const at = (m: number[], x: number, y: number) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
const holds = (r: number[], x: number, y: number) => x >= r[0] && x <= r[2] && y >= r[1] && y <= r[3];
const common = (a: number[], b: number[]) => [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])];

function boxUnder(m: number[], r: number[]): number[] {
  const p = [at(m, r[0], r[1]), at(m, r[2], r[1]), at(m, r[2], r[3]), at(m, r[0], r[3])];
  const x = p.map(q => q[0]), y = p.map(q => q[1]);
  return [Math.min(...x), Math.min(...y), Math.max(...x), Math.max(...y)];
}

function isOver(m: number[], point: number[]): boolean {
  if (!(Math.abs(m[0] * m[3] - m[1] * m[2]) > 1e-9)) return false;
  const [u, v] = at(invert(m), point[0], point[1]);
  return holds([0, 0, 1, 1], u, v);
}

/** Where an object put on the page here is, as for a picture in the PDF. */
function placeOf(a: Annot): number[] {
  const c = rotatedCorners(a);
  return [c[2] - c[0], c[3] - c[1], c[6] - c[0], c[7] - c[1], c[0], c[1]];
}

/** True for what hides what is under it, rather than marking it. */
const hides = (a: Annot) => a.kind === 'redact' || a.kind === 'whiteout' || (a.opacity >= 1 && !!(a.image ?? a.fill));

/** Everything that hides a part of a picture: over the one given, or put on the page here, over what the PDF draws. */
function marksOver(page: PageRef, below?: Annot): Annot[] {
  const all = paintOrder(page.annots);
  return all.slice(below ? all.indexOf(below) + 1 : 0).filter(a => (below || !a.ghost) && !a.hidden && hides(a));
}

/** Stops when the author of the file a page came from does not allow copying from it. */
async function mayCopy(session: Session, page: PageRef) {
  const limits = page.source ? await session.sources.get(page.source)?.pdf.getPermissions() : null;
  if (limits && !limits.has(PermissionFlag.COPY)) throw new Error('The author of this PDF does not allow copying from it.');
}

/**
 * A picture at its own size and the way up it is seen, to the nearest quarter turn. One the page stretches is
 * stretched the same way, by making it larger. clip cuts it to what the page shows of it.
 */
function frameOf(page: PageRef, p: Placed, clip: number[] | null): Frame | null {
  const [a, b, c, d] = multiply(viewportFor(page, 1).m, p.m);
  const level = Math.abs(a) >= Math.abs(b), mirrored = a * d - b * c > 0;
  const stretch = Math.hypot(a, b) / Math.hypot(c, d) / (p.w / p.h);
  let w = p.w, h = p.h;
  if (stretch > 1.02) w *= stretch;
  else if (stretch < 0.98) h /= stretch;
  const k = Math.min(1, Math.sqrt(MAX_PIXELS / (w * h)), MAX_SIDE / Math.max(w, h));
  w = Math.max(1, Math.round(w * k));
  h = Math.max(1, Math.round(h * k));
  const ahead = level ? a > 0 : b > 0, rising = ahead !== mirrored;
  const unit = level
    ? [ahead ? w : -w, 0, 0, rising ? -h : h, ahead ? 0 : w, rising ? h : 0]
    : [0, ahead ? w : -w, rising ? h : -h, 0, rising ? 0 : h, ahead ? 0 : w];
  const to = multiply(unit, invert(p.m));
  const size = [0, 0, level ? w : h, level ? h : w];
  const r = clip ? common(size, boxUnder(to, clip)) : size;
  // A hair over the edge is rounding, not another row of pixels.
  const x = Math.floor(r[0] + 0.02), y = Math.floor(r[1] + 0.02), width = Math.ceil(r[2] - 0.02) - x, height = Math.ceil(r[3] - 0.02) - y;
  return width > 0 && height > 0 ? { to: multiply([1, 0, 0, 1, -x, -y], to), width, height } : null;
}

const TEXT = new Set<number>([OPS.showText, OPS.showSpacedText, OPS.nextLineShowText, OPS.nextLineSetSpacingShowText]);
const PAINT = new Set<number>([
  OPS.stroke, OPS.closeStroke, OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke,
  OPS.rawFillPath, OPS.shadingFill, OPS.constructPath, OPS.paintImageMaskXObject, OPS.paintImageMaskXObjectGroup, OPS.paintImageXObject,
  OPS.paintInlineImageXObject, OPS.paintInlineImageXObjectGroup, OPS.paintImageXObjectRepeat, OPS.paintImageMaskXObjectRepeat, OPS.paintSolidColorImageMask,
]);

/** Follows a page being drawn, noting the pictures at a point, from the top one down, and what a copy does with each operation. */
function follow({ fnArray, argsArray }: Ops, box: number[], point: number[], shows: (layer: unknown) => boolean, hidesHere: (annot: string) => boolean, within?: string) {
  const roles = new Uint8Array(fnArray.length), spots: Spot[] = [];
  const start = { m: [1, 0, 0, 1, 0, 0], clip: box, cutting: false };
  let now = start, saved: typeof start[] = [];
  const layers: boolean[] = [], groups: boolean[] = [];
  let cut = false, owner: string | null = null, words: number[] = [], cutting = false;

  const unseen = () => layers.includes(false);
  const move = (m: number[] | null) => { if (m) now = { ...now, m: multiply(now.m, m) }; };
  const clip = (r: ArrayLike<number> | null | undefined, m = now.m) => { now = { ...now, clip: common(now.clip, r ? boxUnder(m, Array.from(r)) : NOTHING) }; };
  const back = () => { now = saved.pop() ?? now; };

  for (let i = 0; i < fnArray.length; i++) {
    const fn = fnArray[i], args = argsArray[i] ?? [];
    const spot = (m: number[], w: number, h: number, stencil: boolean) => {
      if (roles[i] !== OVER || unseen() || (within && owner !== within)) return;
      if (isOver(m, point) && holds(now.clip, point[0], point[1])) spots.push({ at: i, id: typeof args[0] === 'string' ? args[0] : null, m, w, h, stencil, clip: now.clip });
    };
    if (PAINT.has(fn) || TEXT.has(fn)) {
      // What a soft mask is made of is needed to draw what it is for.
      if (groups.includes(true)) roles[i] = KEEP;
      else roles[i] = TEXT.has(fn) || (owner && !hidesHere(owner)) ? SKIP : OVER;
    }
    switch (fn) {
      case OPS.save: saved.push(now); break;
      case OPS.restore: back(); break;
      case OPS.transform: move(args); break;
      case OPS.clip: case OPS.eoClip: cut = true; break;
      case OPS.constructPath:
        if (cut) clip(args[2]);
        if (cut || args[0] === OPS.endPath) roles[i] = KEEP;
        cut = false;
        break;
      // Letters can be what a picture is cut to. The ones before them on the line decide where they are.
      case OPS.beginText: words = []; cutting = false; break;
      case OPS.setTextRenderingMode: now = { ...now, cutting: args[0] >= 4 }; break;
      case OPS.showText: case OPS.showSpacedText: case OPS.nextLineShowText: case OPS.nextLineSetSpacingShowText:
        words.push(i);
        cutting ||= now.cutting;
        break;
      case OPS.endText: if (cutting) for (const w of words) roles[w] = KEEP; break;
      case OPS.beginMarkedContent: layers.push(true); break;
      case OPS.beginMarkedContentProps: layers.push(args[0] !== 'OC' || shows(args[1])); break;
      case OPS.endMarkedContent: layers.pop(); break;
      case OPS.paintFormXObjectBegin:
        if (unseen()) break;
        saved.push(now);
        move(args[0]);
        if (args[1]) clip(args[1]);
        break;
      case OPS.paintFormXObjectEnd: if (!unseen()) back(); break;
      case OPS.beginGroup:
        if (unseen()) break;
        saved.push(now);
        groups.push(!!args[0].smask);
        // Its matrix is for the box only. The form inside brings the same one for what it draws.
        if (args[0].bbox) clip(args[0].bbox, args[0].matrix ? multiply(now.m, args[0].matrix) : now.m);
        break;
      case OPS.endGroup: if (!unseen()) { groups.pop(); back(); } break;
      case OPS.beginAnnotation:
        saved = [];
        now = start;
        owner = args[0];
        if (args[1]) clip(args[1]);
        move(args[2]);
        move(args[3]);
        break;
      case OPS.endAnnotation: saved = []; now = start; owner = null; break;
      case OPS.paintImageXObject: spot(now.m, args[1], args[2], false); break;
      case OPS.paintInlineImageXObject: spot(now.m, args[0].width, args[0].height, false); break;
      case OPS.paintImageMaskXObject: spot(now.m, args[0].width, args[0].height, true); break;
      case OPS.paintInlineImageXObjectGroup:
        for (const e of args[1]) spot(multiply(now.m, e.transform), e.w, e.h, false);
        break;
      case OPS.paintImageMaskXObjectGroup:
        for (const e of args[0]) spot(multiply(now.m, e.transform), e.width, e.height, true);
        break;
      case OPS.paintImageXObjectRepeat: {
        const [, sx, sy, spread] = args;
        for (let k = 0; k < spread.length; k += 2) spot(multiply(now.m, [sx, 0, 0, sy, spread[k], spread[k + 1]]), 0, 0, false);
        break;
      }
      case OPS.paintImageMaskXObjectRepeat: {
        const [img, sx, kx, ky, sy, spread] = args;
        for (let k = 0; k < spread.length; k += 2) spot(multiply(now.m, [sx, kx ?? 0, ky ?? 0, sy, spread[k], spread[k + 1]]), img.width, img.height, true);
      }
    }
  }
  spots.reverse();
  return { roles, spots: [...spots.filter(s => !s.stencil), ...spots.filter(s => s.stencil)].slice(0, MAX_TRIES) };
}

/** Draws what hides a part of the picture over it. */
async function coverUp(ctx: CanvasRenderingContext2D, to: number[], marks: Annot[]) {
  const seen = boxUnder(invert(to), [0, 0, ctx.canvas.width, ctx.canvas.height]);
  for (const a of marks) {
    const r = common(annotBounds(a), seen);
    if (r[0] >= r[2] || r[1] >= r[3]) continue;
    ctx.setTransform(...to as [number, number, number, number, number, number]);
    if (a.image) {
      const bitmap = await createImageBitmap(a.image.blob);
      ctx.transform(...placeOf(a) as [number, number, number, number, number, number]);
      ctx.transform(1, 0, 0, -1, 0, 1);
      ctx.drawImage(bitmap, 0, 0, 1, 1);
      bitmap.close();
      continue;
    }
    const shape = shapeOf(a).fill;
    ctx.fillStyle = a.kind === 'redact' ? '#000000' : a.fill ?? '#ffffff';
    ctx.fill(new Path2D(segsToSvg(shape.length ? shape : polyPath(rotatedCorners(a), true))));
  }
}

/** Runs work with a canvas, and gives its memory back. */
async function withCanvas<T>(width: number, height: number, work: (canvas: HTMLCanvasElement) => Promise<T>): Promise<T> {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  try { return await work(canvas); } finally { canvas.width = 0; canvas.height = 0; }
}

const toPng = (canvas: HTMLCanvasElement) => new Promise<Blob>((res, rej) => canvas.toBlob(b => (b ? res(b) : rej(new Error('The picture is too large to copy.'))), 'image/png'));

/** The picture drawn by the PDF at a point of the page, or only by one of its annotations. */
async function inPage(session: Session, page: PageRef, point: number[], within?: string): Promise<FoundPicture | null> {
  const sheet = await session.pdfPage(page), pdf = page.source ? session.sources.get(page.source)?.pdf : null;
  if (!sheet || !pdf) return null;
  const layers = sourceOcg(session, page) ?? pdf.getOptionalContentConfig();
  const viewport = sheet.getViewport({ scale: 1 }), marks = marksOver(page);

  const draw = async (canvas: HTMLCanvasElement, to: number[], keep: (i: number, ops: Ops) => boolean, paper?: string) => {
    const ctx = canvas.getContext('2d')!;
    // Given only the canvas, the reader makes it solid, and see-through parts would come out black.
    await sheet.render({
      canvas: null, canvasContext: ctx, viewport, transform: multiply(to, invert(viewport.transform as number[])), background: paper ?? 'rgba(0,0,0,0)',
      annotationMode: AnnotationMode.ENABLE_STORAGE, optionalContentConfigPromise: layers as never, operationsFilter: keep as (i: number) => boolean,
    }).promise;
    await coverUp(ctx, to, marks);
  };

  // Drawing the page without any of its operations only reads what they are.
  let ops: Ops | null = null;
  await withCanvas(1, 1, canvas => sheet.render({
    canvas: null, canvasContext: canvas.getContext('2d')!, viewport, annotationMode: AnnotationMode.ENABLE_STORAGE,
    optionalContentConfigPromise: layers as never, operationsFilter: ((_: number, all: Ops) => { ops = all; return false; }) as (i: number) => boolean,
  }).promise);
  if (!ops) return null;
  const config = await layers as { isVisible(layer: unknown): boolean };
  const hidesHere = (id: string) => { const a = page.annots.find(x => x.ghost && x.importedFrom === id); return !a || a.kind === 'stamp' || a.kind === 'image' || hides(a); };
  const { roles, spots } = follow(ops, page.crop ?? page.view, point, layer => config.isVisible(layer), hidesHere, within);

  /** What shows of a picture, from the page with it and without it: how much at the point, whether it does anywhere, and whether it is dark. */
  const look = async (s: Spot, f: Frame) => {
    const width = Math.min(LOOK, f.width), height = Math.min(LOOK, f.height);
    const to = multiply([width / f.width, 0, 0, height / f.height, 0, 0], f.to);
    const read = (withIt: boolean) => withCanvas(width, height, async canvas => {
      await draw(canvas, to, i => roles[i] === KEEP || (roles[i] === OVER && (i > s.at || (withIt && i === s.at))));
      return canvas.getContext('2d')!.getImageData(0, 0, width, height).data;
    });
    const a = await read(true), b = await read(false);
    const differs = (i: number) => {
      let most = Math.abs(a[i + 3] - b[i + 3]);
      for (let c = i; c < i + 3; c++) most = Math.max(most, Math.abs(a[c] * a[i + 3] - b[c] * b[i + 3]) / 255);
      return most;
    };
    const p = at(to, point[0], point[1]).map((v, i) => Math.max(0, Math.min((i ? height : width) - 1, Math.floor(v))));
    let anywhere = false, light = 0, solid = 0;
    for (let i = 0; i < a.length; i += 4) {
      anywhere ||= differs(i) >= 8;
      light += (a[i] * 0.3 + a[i + 1] * 0.59 + a[i + 2] * 0.11) * a[i + 3];
      solid += a[i + 3];
    }
    return { here: differs((p[1] * width + p[0]) * 4) >= 100, anywhere, dark: light < solid * 128 };
  };

  let best: { s: Spot; f: Frame; dark: boolean } | null = null;
  for (const s of spots) {
    if (!s.w) Object.assign(s, await sizeOf(sheet, s.id!));
    const f = s.w > 0 && s.h > 0 ? frameOf(page, s, s.clip) : null;
    if (!f) continue;
    const { here, anywhere, dark } = await look(s, f);
    if (here) { best = { s, f, dark }; break; }
    if (anywhere) best ??= { s, f, dark };
  }
  if (!best) return null;

  const { s, f, dark } = best, fn = (ops as Ops).fnArray[s.at];
  return {
    async png() {
      await mayCopy(session, page);
      let same = true;
      return withCanvas(f.width, f.height, async canvas => {
        await draw(canvas, f.to, (i, all) => {
          if (i === s.at) same = all.fnArray[i] === fn && (s.id === null || all.argsArray[i][0] === s.id);
          return roles[i] === KEEP || (roles[i] === OVER && i >= s.at);
        // A black and white scan has no paper of its own, and would be black on black in some programs.
        }, s.stencil && dark ? '#ffffff' : undefined);
        if (!same) throw new Error('The page has changed. Try again.');
        return toPng(canvas);
      });
    },
  };
}

const sizeOf = (sheet: PDFPageProxy, id: string) => new Promise<{ w: number; h: number }>(res => {
  const store = (id.startsWith('g_') ? sheet.commonObjs : sheet.objs) as { get(id: string, got: (img: { width: number; height: number } | null) => void): void };
  store.get(id, img => res({ w: img?.width ?? 0, h: img?.height ?? 0 }));
});

/** A picture put on the page here, turned the way it is seen. */
function putHere(session: Session, page: PageRef, a: Annot): FoundPicture {
  return {
    async png() {
      if (a.ghost) await mayCopy(session, page);
      const blob = a.image!.blob, bitmap = await createImageBitmap(blob);
      try {
        const { width: w, height: h } = bitmap, m = placeOf(a), f = frameOf(page, { m, w, h }, null)!;
        const upright = multiply(f.to, m).every((v, i) => Math.abs(v - [w, 0, 0, -h, 0, h][i]) < 0.01);
        const marks = marksOver(page, a).filter(x => { const r = common(annotBounds(x), annotBounds(a)); return r[0] < r[2] && r[1] < r[3]; });
        if (blob.type === 'image/png' && upright && !marks.length) return blob;
        return await withCanvas(f.width, f.height, async canvas => {
          const ctx = canvas.getContext('2d')!;
          ctx.imageSmoothingQuality = 'high';
          ctx.setTransform(...multiply(multiply(f.to, m), [1 / w, 0, 0, -1 / h, 0, 1]) as [number, number, number, number, number, number]);
          ctx.drawImage(bitmap, 0, 0);
          await coverUp(ctx, f.to, marks);
          return toPng(canvas);
        });
      } finally { bitmap.close(); }
    },
  };
}

/** Looks for the picture at a point of the page, or behind an object that was chosen there. */
export async function findPicture(session: Session, page: PageRef, point: number[], annot?: Annot): Promise<FoundPicture | null> {
  // Merged and locked pictures cannot be chosen, but they are still seen.
  const a = annot ?? paintOrder(page.annots).reverse().find(x => x.kind === 'image' && x.image && !x.media && !x.hidden && isOver(placeOf(x), point));
  if (!a) return inPage(session, page, point);
  // One the file came with has more detail there than in what is kept for showing it.
  return (a.ghost && a.importedFrom ? await inPage(session, page, point, a.importedFrom) : null) ?? putHere(session, page, a);
}

/** Puts the picture on the clipboard as a PNG. This has to run straight from the click, or the clipboard stays closed. */
export async function copyPicture(found: Promise<FoundPicture | null>): Promise<void> {
  let why: unknown;
  const png = found.then(p => { if (!p) throw new Error('There is no picture here.'); return p.png(); }).catch(err => { why = err; throw err; });
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
  } catch (err) {
    throw why ?? err;
  }
}
