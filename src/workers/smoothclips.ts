/// <reference lib="webworker" />
// A page's canvas smooths the edge of a clip. A canvas in a worker cuts it off at whole pixels, so a minus sign inside a
// tight clip can vanish and a picture cut to a curve gets a jagged edge. This makes the worker's canvases do as the page's.
// The drawing goes on, clipped to the whole pixels the shape touches. When the clip ends, the part outside the shape is put
// back. For a straight rectangle that is only the row or column of pixels along each edge.

type Ctx = OffscreenCanvasRenderingContext2D;
type Box = [x0: number, y0: number, x1: number, y1: number];
/** Part of a canvas as it was when a clip began, and how much of each pixel the shape covers, from 0 to 1. */
interface Part { x: number; y: number; before: ImageData; cover(): ArrayLike<number> }
interface Level { box: Box; parts: Part[] }

/** How many pixels of a canvas may be copied for this, and how often. Past that, shapes keep their hard edge, so a map is not drawn for minutes. */
const MOST = 60_000_000, MOST_TIMES = 6000;
const EVERYWHERE: Box = [-Infinity, -Infinity, Infinity, Infinity];

const Native = self.Path2D;
/** A path that remembers its extent, and its corners while it has few. */
class KnownPath extends Native {
  box: Box = [Infinity, Infinity, -Infinity, -Infinity];
  corners: number[] | null = [];
  constructor(from?: Path2D | string) {
    super(from as Path2D);
    if (from instanceof KnownPath) { this.box = [...from.box]; this.corners = from.corners && [...from.corners]; }
    else if (from) this.lose();
  }
  /** Its extent is not known. */
  private lose() { this.box = EVERYWHERE; this.corners = null; }
  private reach(x: number, y: number) {
    const b = this.box;
    if (x < b[0]) b[0] = x;
    if (y < b[1]) b[1] = y;
    if (x > b[2]) b[2] = x;
    if (y > b[3]) b[3] = y;
  }
  private corner(x: number, y: number) { this.reach(x, y); if (this.corners && this.corners.push(x, y) > 12) this.corners = null; }
  override moveTo(x: number, y: number) { this.corner(x, y); super.moveTo(x, y); }
  override lineTo(x: number, y: number) { this.corner(x, y); super.lineTo(x, y); }
  override bezierCurveTo(a: number, b: number, c: number, d: number, x: number, y: number) { this.corners = null; this.reach(a, b); this.reach(c, d); this.reach(x, y); super.bezierCurveTo(a, b, c, d, x, y); }
  override quadraticCurveTo(a: number, b: number, x: number, y: number) { this.corners = null; this.reach(a, b); this.reach(x, y); super.quadraticCurveTo(a, b, x, y); }
  override rect(x: number, y: number, w: number, h: number) { for (const [u, v] of [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]) this.corner(u, v); super.rect(x, y, w, h); }
  override arc(...a: Parameters<Path2D['arc']>) { this.lose(); super.arc(...a); }
  override arcTo(...a: Parameters<Path2D['arcTo']>) { this.lose(); super.arcTo(...a); }
  override ellipse(...a: Parameters<Path2D['ellipse']>) { this.lose(); super.ellipse(...a); }
  override roundRect(...a: Parameters<Path2D['roundRect']>) { this.lose(); super.roundRect(...a); }
  override addPath(path: Path2D, m?: DOMMatrix2DInit) {
    super.addPath(path, m);
    this.corners = null;
    if (!(path instanceof KnownPath) || path.box === EVERYWHERE) { this.lose(); return; }
    if (this.box === EVERYWHERE || path.box[0] > path.box[2]) return;
    const b = onCanvas(path.box, DOMMatrix.fromMatrix(m));
    this.reach(b[0], b[1]); this.reach(b[2], b[3]);
  }
}
self.Path2D = KnownPath;

function onCanvas([x0, y0, x1, y1]: Box, m: DOMMatrix): Box {
  const xs = [m.a * x0 + m.c * y0, m.a * x1 + m.c * y0, m.a * x0 + m.c * y1, m.a * x1 + m.c * y1], ys = [m.b * x0 + m.d * y0, m.b * x1 + m.d * y0, m.b * x0 + m.d * y1, m.b * x1 + m.d * y1];
  return [Math.min(...xs) + m.e, Math.min(...ys) + m.f, Math.max(...xs) + m.e, Math.max(...ys) + m.f];
}

/** Whether a path is one rectangle that lies straight on the canvas. */
function straight(path: KnownPath, m: DOMMatrix): boolean {
  const c = path.corners;
  if (!c || (c.length !== 8 && !(c.length === 10 && c[0] === c[8] && c[1] === c[9]))) return false;
  if (!((m.b === 0 && m.c === 0) || (m.a === 0 && m.d === 0))) return false;
  return (c[0] === c[2] && c[3] === c[5] && c[4] === c[6] && c[7] === c[1]) || (c[1] === c[3] && c[2] === c[4] && c[5] === c[7] && c[6] === c[0]);
}

const whole = (n: number) => Math.abs(n - Math.round(n)) < 0.001;
const levels = new WeakMap<OffscreenCanvas, { stack: Level[]; copied: number; times: number }>();
const levelsOf = (canvas: OffscreenCanvas) => { let l = levels.get(canvas); if (!l) levels.set(canvas, l = { stack: [{ box: [0, 0, canvas.width, canvas.height], parts: [] }], copied: 0, times: 0 }); return l; };
const both = (a: Box, b: Box): Box => [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])];

const own = OffscreenCanvasRenderingContext2D.prototype as Ctx;
const { save, restore, clip } = own;

/** Clips to whole pixels. */
function clipTo(ctx: Ctx, m: DOMMatrix, [x0, y0, x1, y1]: Box) {
  const r = new Native();
  r.rect(x0, y0, x1 - x0, y1 - y0);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  clip.call(ctx, r);
  ctx.setTransform(m);
}

/** How much of each pixel of a part this rectangle covers. */
function covered([x0, y0, x1, y1]: Box, by: Box): Float32Array {
  const w = x1 - x0, cover = new Float32Array(w * (y1 - y0));
  for (let y = y0, i = 0; y < y1; y++) {
    const down = Math.max(0, Math.min(y + 1, by[3]) - Math.max(y, by[1]));
    for (let x = x0; x < x1; x++) cover[i++] = down * Math.max(0, Math.min(x + 1, by[2]) - Math.max(x, by[0]));
  }
  return cover;
}

/** The same for any shape. */
function coveredBy([x0, y0, x1, y1]: Box, path: Path2D, rule: CanvasFillRule, m: DOMMatrix): Float32Array {
  const ctx = new OffscreenCanvas(x1 - x0, y1 - y0).getContext('2d', { willReadFrequently: true })!, cover = new Float32Array((x1 - x0) * (y1 - y0));
  ctx.setTransform(m.a, m.b, m.c, m.d, m.e - x0, m.f - y0);
  ctx.fill(path, rule);
  const { data } = ctx.getImageData(0, 0, x1 - x0, y1 - y0);
  for (let i = 0; i < cover.length; i++) cover[i] = data[i * 4 + 3] / 255;
  return cover;
}

/** Puts back what was there before, as far as the shape does not cover it. */
function putBack(ctx: Ctx, { x, y, before, cover }: Part) {
  const now = ctx.getImageData(x, y, before.width, before.height), a = before.data, b = now.data;
  let share: ArrayLike<number> | null = null, changed = false;
  for (let i = 0; i < b.length; i += 4) {
    if (a[i] === b[i] && a[i + 1] === b[i + 1] && a[i + 2] === b[i + 2] && a[i + 3] === b[i + 3]) continue;
    const c = (share ??= cover())[i / 4];
    if (c >= 1) continue;
    changed = true;
    const was = a[i + 3] * (1 - c), is = b[i + 3] * c, all = was + is;
    for (let k = 0; k < 3; k++) b[i + k] = all ? (a[i + k] * was + b[i + k] * is) / all : 0;
    b[i + 3] = all;
  }
  if (changed) ctx.putImageData(now, x, y);
}

own.save = function () {
  const { stack } = levelsOf(this.canvas);
  stack.push({ box: stack[stack.length - 1].box, parts: [] });
  save.call(this);
};

own.clip = function (this: Ctx, a?: Path2D | CanvasFillRule, b?: CanvasFillRule) {
  if (!(a instanceof KnownPath)) { clip.apply(this, arguments as never); return; }
  const m = this.getTransform(), known = levelsOf(this.canvas), level = known.stack[known.stack.length - 1], box = a.box === EVERYWHERE ? level.box : onCanvas(a.box, m);
  const at = both(level.box, [Math.floor(box[0] + 0.001), Math.floor(box[1] + 0.001), Math.ceil(box[2] - 0.001), Math.ceil(box[3] - 0.001)]);
  const [x0, y0, x1, y1] = at, outer = level.box;
  level.box = at;
  // Nothing to smooth: nothing shows, or every corner is on a whole pixel.
  if (!(x1 > x0 && y1 > y0) || box[2] - box[0] < 1e-6 || box[3] - box[1] < 1e-6
    || a.corners?.every((_, i, c) => i % 2 || (whole(m.a * c[i] + m.c * c[i + 1] + m.e) && whole(m.b * c[i] + m.d * c[i + 1] + m.f)))) { clip.call(this, a, b); return; }
  let parts: Box[] = [at];
  if (straight(a, m)) {
    // The rows and columns that an edge runs through, without counting a corner twice.
    const top = box[1] > outer[1] && !whole(box[1]) ? 1 : 0, bottom = box[3] < outer[3] && !whole(box[3]) && y1 - 1 >= y0 + top ? 1 : 0;
    const left = box[0] > outer[0] && !whole(box[0]), right = box[2] < outer[2] && !whole(box[2]) && x1 - 1 >= x0 + (left ? 1 : 0);
    parts = ([top && [x0, y0, x1, y0 + 1], bottom && [x0, y1 - 1, x1, y1], left && [x0, y0 + top, x0 + 1, y1 - bottom], right && [x1 - 1, y0 + top, x1, y1 - bottom]] as (Box | false | 0)[])
      .filter((p): p is Box => !!p && p[2] > p[0] && p[3] > p[1]);
  }
  const area = parts.reduce((n, p) => n + (p[2] - p[0]) * (p[3] - p[1]), 0);
  if (known.copied + area > MOST || known.times + parts.length > MOST_TIMES) { if (parts[0] === at) clip.call(this, a, b); else clipTo(this, m, at); return; }
  known.copied += area; known.times += parts.length;
  const path = parts[0] === at ? new Native(a) : null;
  for (const part of parts) {
    level.parts.push({ x: part[0], y: part[1], before: this.getImageData(part[0], part[1], part[2] - part[0], part[3] - part[1]),
      cover: () => path ? coveredBy(part, path, b ?? 'nonzero', m) : covered(part, box) });
  }
  clipTo(this, m, at);
};

own.restore = function () {
  const { stack } = levelsOf(this.canvas), parts = stack.length > 1 ? stack.pop()!.parts : [];
  restore.call(this);
  // The last clip was inside the ones before it.
  for (const part of parts.reverse()) putBack(this, part);
};

// A new size clears a canvas and all its clips.
for (const side of ['width', 'height'] as const) {
  const was = Object.getOwnPropertyDescriptor(OffscreenCanvas.prototype, side)!;
  Object.defineProperty(OffscreenCanvas.prototype, side, { ...was, set(this: OffscreenCanvas, n: number) { levels.delete(this); was.set!.call(this, n); } });
}
