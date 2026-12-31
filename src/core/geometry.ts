// Shape outlines, shared by the on-screen overlay and the saved PDF so both look the same.

import { NOTE_SIZE, pointsBounds, type Annot, type Tip } from './model';

export type Seg =
  | ['M', number, number]
  | ['L', number, number]
  | ['C', number, number, number, number, number, number]
  | ['Z'];

const KAPPA = 0.5522847498;

export function rectPath(r: number[]): Seg[] {
  return [['M', r[0], r[1]], ['L', r[2], r[1]], ['L', r[2], r[3]], ['L', r[0], r[3]], ['Z']];
}

export function ellipsePath(r: number[]): Seg[] {
  const cx = (r[0] + r[2]) / 2, cy = (r[1] + r[3]) / 2;
  const rx = (r[2] - r[0]) / 2, ry = (r[3] - r[1]) / 2;
  const kx = rx * KAPPA, ky = ry * KAPPA;
  return [
    ['M', cx - rx, cy],
    ['C', cx - rx, cy + ky, cx - kx, cy + ry, cx, cy + ry],
    ['C', cx + kx, cy + ry, cx + rx, cy + ky, cx + rx, cy],
    ['C', cx + rx, cy - ky, cx + kx, cy - ry, cx, cy - ry],
    ['C', cx - kx, cy - ry, cx - rx, cy - ky, cx - rx, cy],
    ['Z'],
  ];
}

const eachPoint = (segs: Seg[], map: (x: number, y: number) => number[]): Seg[] => segs.map(s => {
  const out: number[] = [];
  for (let i = 1; i + 1 < s.length; i += 2) out.push(...map(s[i] as number, s[i + 1] as number));
  return [s[0], ...out] as Seg;
});

/** A closed shape with its corners rounded. Two roundings never meet past the middle of a side. */
export function roundedPath(pts: number[], radius: number): Seg[] {
  const n = pts.length / 2, out: Seg[] = [];
  const at = (i: number) => { const k = (i + n) % n; return [pts[k * 2], pts[k * 2 + 1]]; };
  for (let i = 0; i < n; i++) {
    const [x, y] = at(i);
    const [ax, ay, bx, by] = [at(i - 1), at(i + 1)].flatMap(([ox, oy]) => {
      const side = Math.hypot(ox - x, oy - y) || 1, k = Math.min(radius, side / 2) / side;
      return [x + (ox - x) * k, y + (oy - y) * k];
    });
    out.push([i ? 'L' : 'M', ax, ay], ['C', ax + (x - ax) * KAPPA, ay + (y - ay) * KAPPA, bx + (x - bx) * KAPPA, by + (y - by) * KAPPA, bx, by]);
  }
  return [...out, ['Z']];
}

/** The four corners of a diamond, turned by its angle. */
export function diamondPoints(a: Pick<Annot, 'rect' | 'angle'>): number[] {
  const [x0, y0, x1, y1] = a.rect, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  return turnedBox(polyPath([cx, y0, x1, cy, cx, y1, x0, cy], false), a).flatMap(s => s.slice(1) as number[]);
}

/** A shape drawn in its box, turned around the middle of it. */
function turnedBox(segs: Seg[], a: Pick<Annot, 'rect' | 'angle'>): Seg[] {
  const t = ((a.angle ?? 0) * Math.PI) / 180;
  if (!t) return segs;
  const cx = (a.rect[0] + a.rect[2]) / 2, cy = (a.rect[1] + a.rect[3]) / 2, c = Math.cos(t), s = Math.sin(t);
  return eachPoint(segs, (x, y) => [cx + (x - cx) * c - (y - cy) * s, cy + (x - cx) * s + (y - cy) * c]);
}

export function polyPath(pts: number[], close: boolean): Seg[] {
  const out: Seg[] = [];
  for (let i = 0; i + 1 < pts.length; i += 2) out.push([i === 0 ? 'M' : 'L', pts[i], pts[i + 1]] as Seg);
  if (close && out.length) out.push(['Z']);
  return out;
}

/** Smooth pen stroke through midpoints, using cubic curves that PDF understands natively. */
export function smoothPath(p: number[]): Seg[] {
  if (p.length < 4) return p.length === 2 ? [['M', p[0], p[1]], ['L', p[0] + 0.01, p[1]]] : [];
  const out: Seg[] = [['M', p[0], p[1]]];
  if (p.length === 4) { out.push(['L', p[2], p[3]]); return out; }
  let cx = p[0], cy = p[1];
  for (let i = 2; i + 3 < p.length; i += 2) {
    const qx = p[i], qy = p[i + 1];
    const ex = (p[i] + p[i + 2]) / 2, ey = (p[i + 1] + p[i + 3]) / 2;
    out.push(['C', cx + (2 / 3) * (qx - cx), cy + (2 / 3) * (qy - cy), ex + (2 / 3) * (qx - ex), ey + (2 / 3) * (qy - ey), ex, ey]);
    cx = ex; cy = ey;
  }
  out.push(['L', p[p.length - 2], p[p.length - 1]]);
  return out;
}

/** Drops points that barely change the line, so long strokes stay light. */
export function simplify(p: number[], tol = 0.35): number[] {
  const n = p.length / 2;
  if (n < 3) return p;
  const keep = new Uint8Array(n);
  keep[0] = keep[n - 1] = 1;
  const stack: [number, number][] = [[0, n - 1]];
  const t2 = tol * tol;
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const ax = p[a * 2], ay = p[a * 2 + 1], dx = p[b * 2] - ax, dy = p[b * 2 + 1] - ay;
    const len = dx * dx + dy * dy || 1;
    let best = 0, at = -1;
    for (let i = a + 1; i < b; i++) {
      const t = Math.max(0, Math.min(1, ((p[i * 2] - ax) * dx + (p[i * 2 + 1] - ay) * dy) / len));
      const ex = p[i * 2] - (ax + t * dx), ey = p[i * 2 + 1] - (ay + t * dy);
      const d = ex * ex + ey * ey;
      if (d > best) { best = d; at = i; }
    }
    if (best > t2 && at > 0) { keep[at] = 1; stack.push([a, at], [at, b]); }
  }
  const out: number[] = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(p[i * 2], p[i * 2 + 1]);
  return out;
}

/** Length of an arrowhead's sides for a given stroke width, when its line is long enough. Shared by drawing, bounds and saving. */
export const headSize = (width: number) => 8 + width * 2.2;

/** A curve from one point to another, bent towards a third, as PDF's cubic form. */
export function bentPath(x0: number, y0: number, cx: number, cy: number, x1: number, y1: number): Seg[] {
  return [['M', x0, y0], ['C', x0 + (2 / 3) * (cx - x0), y0 + (2 / 3) * (cy - y0), x1 + (2 / 3) * (cx - x1), y1 + (2 / 3) * (cy - y1), x1, y1]];
}

/** A smooth curve passing through every point (Catmull-Rom), as cubic pieces. */
export function throughPath(p: number[]): Seg[] {
  const n = p.length / 2;
  if (n < 3) return polyPath(p, false);
  const at = (i: number): [number, number] => { const k = Math.max(0, Math.min(n - 1, i)); return [p[k * 2], p[k * 2 + 1]]; };
  const out: Seg[] = [['M', p[0], p[1]]];
  for (let i = 0; i < n - 1; i++) {
    const [ax, ay] = at(i - 1), [bx, by] = at(i), [cx, cy] = at(i + 1), [dx, dy] = at(i + 2);
    out.push(['C', bx + (cx - ax) / 6, by + (cy - ay) / 6, cx - (dx - bx) / 6, cy - (dy - by) / 6, cx, cy]);
  }
  return out;
}

/** Where a new curve bends: a quarter of its length to one side of the middle. */
export function defaultBend(x0: number, y0: number, x1: number, y1: number): [number, number] {
  return [(x0 + x1) / 2 - (y1 - y0) * 0.25, (y0 + y1) / 2 + (x1 - x0) * 0.25];
}

/** The point halfway along a line or curve, where its bend handle sits. */
export function bendHandle(a: Pick<Annot, 'pts' | 'bend'>): [number, number] {
  const p = a.pts ?? [0, 0, 0, 0];
  const c = a.bend ?? [(p[0] + p[2]) / 2, (p[1] + p[3]) / 2];
  return [0.25 * p[0] + 0.5 * c[0] + 0.25 * p[2], 0.25 * p[1] + 0.5 * c[1] + 0.25 * p[3]];
}

/** The bend that puts the halfway point of a curve exactly at (x, y). */
export function bendThrough(a: Pick<Annot, 'pts'>, x: number, y: number): [number, number] {
  const p = a.pts ?? [0, 0, 0, 0];
  return [2 * x - (p[0] + p[2]) / 2, 2 * y - (p[1] + p[3]) / 2];
}

/**
 * Points along a curve, 16 steps per curved piece, rounded to a thousandth of a point. Curves are
 * saved this way as a polyline other PDF apps can read.
 */
export function sampleCurve(segs: Seg[]): number[] {
  const out: number[] = [];
  let x = 0, y = 0;
  for (const s of segs) {
    if (s[0] === 'M' || s[0] === 'L') { x = s[1]; y = s[2]; out.push(x, y); }
    else if (s[0] === 'C') {
      for (let i = 1; i <= 16; i++) {
        const t = i / 16, u = 1 - t;
        out.push(u * u * u * x + 3 * u * u * t * s[1] + 3 * u * t * t * s[3] + t * t * t * s[5],
          u * u * u * y + 3 * u * u * t * s[2] + 3 * u * t * t * s[4] + t * t * t * s[6]);
      }
      x = s[5]; y = s[6];
    }
  }
  return out.map(n => Math.round(n * 1000) / 1000);
}

/**
 * Recognises a curve this app saved as sample points, so it opens again as the curve it was: a
 * bent line with its bend, or a control arrow with its own few points. Anything else, including
 * polylines from other apps, is left as it is.
 */
export function curveFromSamples(v: number[]): { bend: [number, number] } | { points: number[] } | null {
  const n = v.length / 2;
  if (n < 17 || (n - 1) % 16 !== 0) return null;
  const same = (segs: Seg[]) => {
    const s = sampleCurve(segs);
    return s.length === v.length && s.every((x, i) => Math.abs(x - v[i]) < 0.02);
  };
  if (n === 17) {
    const bend: [number, number] = [2 * v[16] - (v[0] + v[32]) / 2, 2 * v[17] - (v[1] + v[33]) / 2];
    if (same(bentPath(v[0], v[1], bend[0], bend[1], v[32], v[33]))) return { bend };
    return null;
  }
  const points: number[] = [];
  for (let i = 0; i < n; i += 16) points.push(v[i * 2], v[i * 2 + 1]);
  return same(throughPath(points)) ? { points } : null;
}

/** Which ends of a line, arrow or polyline carry a head. */
export function headsOf(a: Pick<Annot, 'kind' | 'heads'>): { start: boolean; end: boolean } {
  const h = a.heads ?? (a.kind === 'arrow' ? 'end' : 'none');
  return { start: h === 'start' || h === 'both', end: h === 'end' || h === 'both' };
}

/** The whole line of a line, arrow or polyline, straight or curved, from end to end. This is what a file keeps. */
export function linePath(a: Pick<Annot, 'kind' | 'pts' | 'bend' | 'smooth'>): Seg[] {
  const p = a.pts ?? [];
  if (a.kind !== 'polyline' && a.bend && p.length === 4) return bentPath(p[0], p[1], a.bend[0], a.bend[1], p[2], p[3]);
  return a.smooth && p.length >= 6 ? throughPath(p) : polyPath(p, false);
}

// ---- Arrowheads ----
//
// The line stops where its head begins, so the tip stays sharp however thick the line is. A head never
// takes more than its share of a short line, and on a curve it lies along the stretch it covers.

/** Half the angle at the tip. */
const SPREAD = 0.45;

/** One stretch of a line as a cubic: x and y of its start, two handles and end. */
interface Piece { p: number[]; straight: boolean }

function piecesOf(segs: Seg[]): Piece[] {
  const out: Piece[] = [];
  let x = 0, y = 0;
  for (const s of segs) {
    if (s[0] === 'Z') continue;
    const [ex, ey] = s.slice(-2) as number[];
    if (s[0] === 'C') out.push({ p: [x, y, ...s.slice(1) as number[]], straight: false });
    else if (s[0] === 'L' && (ex !== x || ey !== y)) out.push({ p: [x, y, x + (ex - x) / 3, y + (ey - y) / 3, x + ((ex - x) * 2) / 3, y + ((ey - y) * 2) / 3, ex, ey], straight: true });
    x = ex; y = ey;
  }
  return out;
}

const pointAt = (p: number[], t: number): [number, number] => {
  const u = 1 - t, a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
  return [a * p[0] + b * p[2] + c * p[4] + d * p[6], a * p[1] + b * p[3] + c * p[5] + d * p[7]];
};

/** The part of a cubic between two of its positions. */
function between(p: number[], from: number, to: number): number[] {
  const first = (q: number[], t: number) => {
    const mix = (i: number, j: number, l: number[]) => [l[i] + (l[j] - l[i]) * t, l[i + 1] + (l[j + 1] - l[i + 1]) * t];
    const a = mix(0, 2, q), b = mix(2, 4, q), c = mix(4, 6, q), d = mix(0, 2, [...a, ...b]), e = mix(0, 2, [...b, ...c]);
    return [q[0], q[1], ...a, ...d, ...mix(0, 2, [...d, ...e])];
  };
  const back = (q: number[]) => [q[6], q[7], q[4], q[5], q[2], q[3], q[0], q[1]];
  const head = to < 1 ? first(p, to) : p;
  return from > 0 ? back(first(back(head), 1 - from / to)) : head;
}

const lengthOf = ({ p, straight }: Piece): number => {
  if (straight) return Math.hypot(p[6] - p[0], p[7] - p[1]);
  let sum = 0, [x, y] = p;
  for (let i = 1; i <= 24; i++) { const [nx, ny] = pointAt(p, i / 24); sum += Math.hypot(nx - x, ny - y); x = nx; y = ny; }
  return sum;
};

/** A place on a line: its position there, counted in pieces, such as 1.5 for the middle of the second one. */
interface Cut { at: number; x: number; y: number }

/** Going back from an end of the line, the first place that is this far from its tip in a straight line. */
function backFrom(line: Piece[], end: boolean, reach: number): Cut {
  const n = line.length, tip = end ? pointAt(line[n - 1].p, 1) : pointAt(line[0].p, 0);
  const place = (d: number): Cut => {
    const at = end ? n - d : d, i = Math.min(n - 1, Math.floor(at)), [x, y] = pointAt(line[i].p, at - i);
    return { at, x, y };
  };
  const far = (d: number) => { const c = place(d); return Math.hypot(c.x - tip[0], c.y - tip[1]) >= reach; };
  for (let k = 1; k <= n * 32; k++) {
    if (!far(k / 32)) continue;
    let lo = (k - 1) / 32, hi = k / 32;
    for (let i = 0; i < 24; i++) { const mid = (lo + hi) / 2; if (far(mid)) hi = mid; else lo = mid; }
    return place(hi);
  }
  return place(n);
}

/**
 * A head pointing right with its tip at the origin: x runs back along the line, y across it. Line widths
 * are drawn as filled outlines, so a dashed line still has a solid head. The line stops at cut.
 */
function tipShape(tip: Tip, long: number, half: number, width: number): { segs: Seg[]; cut: number } {
  const poly = (...p: number[]) => polyPath(p, true), edge = Math.min(long * 0.6, width / Math.sin(SPREAD));
  // An outline is the shape with a smaller one of itself cut out, which runs the other way round.
  const hollow = (segs: Seg[], middle: number, inner: number, cut: number) => {
    const k = (inner - width) / inner;
    return { segs: k > 0.15 ? [...segs, ...eachPoint(segs, (x, y) => [middle + (x - middle) * k, -y * k])] : segs, cut };
  };
  switch (tip) {
    case 'arrow': return { segs: poly(0, 0, long, half, long + edge, half, edge, 0, long + edge, -half, long, -half), cut: edge / 2 };
    case 'crow': { const e = (edge * half) / long; return { segs: poly(long, 0, 0, half, 0, half - e, long - edge, 0, 0, e - half, 0, -half), cut: 0 }; }
    case 'bar': { const w = Math.max(1, width); return { segs: poly(0, half, w, half, w, -half, 0, -half), cut: w / 2 }; }
    case 'dot': case 'dot-outline': {
      const r = half * 0.85, segs = ellipsePath([0, -r, 2 * r, r]);
      return tip === 'dot' ? { segs, cut: r } : hollow(segs, r, r, 2 * r);
    }
    case 'diamond': case 'diamond-outline': {
      const b = half * 0.8, segs = poly(0, 0, long / 2, b, long, 0, long / 2, -b);
      return tip === 'diamond' ? { segs, cut: long * 0.75 } : hollow(segs, long / 2, ((long / 2) * b) / Math.hypot(long / 2, b), long);
    }
    default: {
      const segs = poly(0, 0, long, half, long, -half), inner = (long * half) / (half + Math.hypot(long, half));
      return tip === 'triangle-outline' ? hollow(segs, long - inner, inner, long) : { segs, cut: long };
    }
  }
}

/** The outline of a line, arrow or polyline, with its arrowheads as fill and the line cut to meet them. */
function lineShape(a: Annot): Shape {
  const path = linePath(a), heads = headsOf(a), line = heads.start || heads.end ? piecesOf(path) : [];
  if (!line.length) return { fill: [], stroke: path };
  const total = line.reduce((sum, piece) => sum + lengthOf(piece), 0), both = heads.start && heads.end;
  const long = headSize(a.width) * Math.cos(SPREAD), half = headSize(a.width) * Math.sin(SPREAD);
  const fill: Seg[] = [];

  /** Adds a head and returns where the line stops for it. */
  const add = (end: boolean): number => {
    // Room for the head: the last straight stretch, or all of a curve, less some line left to see.
    const piece = line[end ? line.length - 1 : 0], room = piece.straight ? lengthOf(piece) : total, shared = both && (line.length === 1 || !piece.straight);
    // Smaller on a short line, but always clearly wider than it, and never past its share of the length.
    const wanted = Math.max((room * (shared ? 0.35 : 0.65)) / long, (a.width * 1.1) / half, room < total ? 0.5 : 0);
    const k = Math.min(1, wanted, (total * (both ? 0.5 : 1)) / long);
    const tip = end ? pointAt(line[line.length - 1].p, 1) : pointAt(line[0].p, 0), base = backFrom(line, end, long * k);
    const d = Math.hypot(tip[0] - base.x, tip[1] - base.y);
    if (!d) return end ? line.length : 0;
    // Shrinks once more when a line that doubles back never gets that far from its own tip.
    const fit = Math.min(k, d / long), { segs, cut } = tipShape(a.tips?.[end ? 'end' : 'start'] ?? 'triangle', long * fit, half * fit, a.width);
    const ux = (tip[0] - base.x) / d, uy = (tip[1] - base.y) / d;
    fill.push(...eachPoint(segs, (x, y) => [tip[0] - ux * x - uy * y, tip[1] - uy * x + ux * y]));
    return cut > 0 ? backFrom(line, end, cut).at : end ? line.length : 0;
  };
  const to = heads.end ? add(true) : line.length, from = heads.start ? add(false) : 0;

  const stroke: Seg[] = [];
  line.forEach(({ p, straight }, i) => {
    const t0 = Math.max(0, from - i), t1 = Math.min(1, to - i);
    // A sliver left by rounding would still be drawn as a dot, because lines have round ends.
    if (t1 - t0 < 1e-4) return;
    const q = between(p, t0, t1);
    if (!stroke.length) stroke.push(['M', q[0], q[1]]);
    stroke.push(straight ? ['L', q[6], q[7]] : ['C', q[2], q[3], q[4], q[5], q[6], q[7]]);
  });
  return { fill, stroke };
}

/**
 * How many lines of text fit in a text box: its height less 4 points of padding at top and bottom,
 * at a line height of 1.2. Text past this is cut and ends in "…", on screen and in the saved file.
 */
export function visibleLines(a: Pick<Annot, 'rect' | 'fontSize'>): number {
  const size = a.fontSize ?? 12;
  return Math.max(1, Math.floor((a.rect[3] - a.rect[1] - 8 + 0.01) / (size * 1.2)));
}

/** Cuts a list of laid-out lines to what fits, ending the last kept line with "…" when text was cut. */
export function clampLines(lines: string[], max: number, fits: (line: string) => boolean, mark = '…'): string[] {
  // Blank lines at the very end do not count as hidden text.
  let end = lines.length;
  while (end > max && !lines[end - 1].trim()) end--;
  if (end <= max) return lines.slice(0, end);
  const kept = lines.slice(0, max);
  let last = kept[max - 1].replace(/\s+$/, '');
  while (last && !fits(`${last}${mark}`)) last = last.slice(0, -1).replace(/\s+$/, '');
  kept[max - 1] = `${last}${mark}`;
  return kept;
}

/** A dash pattern for a stroke of this width, as on/off lengths. Empty means solid. */
export function dashPattern(dash: Annot['dash'], width: number): number[] {
  const w = Math.max(0.5, width);
  if (dash === 'dash') return [Math.max(3, w * 3.2), Math.max(2.5, w * 2.2)];
  if (dash === 'dot') return [0.001, Math.max(2.2, w * 2.4)];
  return [];
}

export function cloudPath(pts: number[]): Seg[] {
  if (pts.length < 6) return polyPath(pts, true);
  const out: Seg[] = [];
  const count = pts.length / 2;
  const bump = 9;
  for (let e = 0; e < count; e++) {
    const x0 = pts[e * 2], y0 = pts[e * 2 + 1];
    const x1 = pts[((e + 1) % count) * 2], y1 = pts[((e + 1) % count) * 2 + 1];
    const len = Math.hypot(x1 - x0, y1 - y0);
    const n = Math.max(1, Math.round(len / bump));
    const ux = (x1 - x0) / n, uy = (y1 - y0) / n;
    const nx = -uy * 0.75, ny = ux * 0.75;
    if (e === 0) out.push(['M', x0, y0]);
    for (let i = 0; i < n; i++) {
      const ax = x0 + ux * i, ay = y0 + uy * i, bx = ax + ux, by = ay + uy;
      out.push(['C', ax + nx, ay + ny, bx + nx, by + ny, bx, by]);
    }
  }
  out.push(['Z']);
  return out;
}

function squiggle(x0: number, y0: number, x1: number, y1: number, amp: number): Seg[] {
  const len = Math.hypot(x1 - x0, y1 - y0);
  const n = Math.max(2, Math.round(len / (amp * 2)));
  const ux = (x1 - x0) / n, uy = (y1 - y0) / n;
  const nx = (-uy / (Math.hypot(ux, uy) || 1)) * amp, ny = (ux / (Math.hypot(ux, uy) || 1)) * amp;
  const out: Seg[] = [['M', x0, y0]];
  for (let i = 1; i <= n; i++) {
    const s = i % 2 ? 1 : 0;
    out.push(['L', x0 + ux * i + nx * s, y0 + uy * i + ny * s]);
  }
  return out;
}

export interface Shape { fill: Seg[]; stroke: Seg[] }

/** What to draw for an annotation, in PDF coordinates. */
export function shapeOf(a: Annot): Shape {
  const r = a.rect;
  switch (a.kind) {
    case 'highlight': {
      const fill: Seg[] = [];
      for (const q of a.quads ?? []) {
        fill.push(['M', q[0], q[1]], ['L', q[2], q[3]], ['L', q[6], q[7]], ['L', q[4], q[5]], ['Z']);
      }
      return { fill, stroke: [] };
    }
    case 'underline':
    case 'strikeout':
    case 'squiggly': {
      const stroke: Seg[] = [];
      for (const q of a.quads ?? []) {
        if (a.kind === 'underline') stroke.push(['M', q[4], q[5]], ['L', q[6], q[7]]);
        else if (a.kind === 'strikeout') {
          stroke.push(['M', (q[0] + q[4]) / 2, (q[1] + q[5]) / 2], ['L', (q[2] + q[6]) / 2, (q[3] + q[7]) / 2]);
        } else stroke.push(...squiggle(q[4], q[5], q[6], q[7], Math.max(1, a.width)));
      }
      return { fill: [], stroke };
    }
    case 'ink': {
      const stroke: Seg[] = [];
      for (const p of a.paths ?? []) stroke.push(...smoothPath(p));
      return { fill: [], stroke };
    }
    case 'redact':
    case 'whiteout': {
      const p = rectPath(r);
      return { fill: p, stroke: p };
    }
    case 'rect': {
      const p = turnedBox(a.round ? roundedPath(rotatedCorners({ rect: r }), a.round) : rectPath(r), a);
      return { fill: p, stroke: p };
    }
    case 'diamond': {
      const pts = diamondPoints(a), p = a.round ? roundedPath(pts, a.round) : polyPath(pts, true);
      return { fill: p, stroke: p };
    }
    case 'ellipse': {
      const p = turnedBox(ellipsePath(r), a);
      return { fill: p, stroke: p };
    }
    case 'line':
    case 'arrow':
    case 'polyline': return lineShape(a);
    case 'polygon': {
      const p = polyPath(a.pts ?? [], true);
      return { fill: p, stroke: p };
    }
    case 'cloud': {
      const p = cloudPath(a.pts ?? []);
      return { fill: p, stroke: p };
    }
    case 'measure': {
      const p = polyPath(a.pts ?? [], a.measureType === 'area');
      return { fill: a.measureType === 'area' ? p : [], stroke: p };
    }
    case 'callout': return { fill: [], stroke: calloutLeader(a) };
    case 'note': return notePath(r);
    case 'attachment': return tabPath(r);
    default: return { fill: [], stroke: [] };
  }
}

export function calloutLeader(a: Annot): Seg[] {
  const tip = a.pts;
  if (!tip || tip.length < 2) return [];
  const [x0, y0, x1, y1] = a.rect;
  const px = Math.max(x0, Math.min(x1, tip[0])), py = Math.max(y0, Math.min(y1, tip[1]));
  return [['M', px, py], ['L', tip[0], tip[1]]];
}

function tabPath(r: number[]): Shape {
  const x = r[0], y = r[1], w = r[2] - r[0], h = r[3] - r[1];
  const body: Seg[] = [['M', x + w * 0.2, y], ['L', x + w * 0.8, y], ['L', x + w * 0.8, y + h * 0.7], ['L', x + w * 0.5, y + h], ['L', x + w * 0.2, y + h * 0.7], ['Z']];
  return { fill: body, stroke: body };
}

function notePath(r: number[]): Shape {
  const x = r[0], y = r[1], w = r[2] - r[0], h = r[3] - r[1];
  const body: Seg[] = [
    ['M', x, y + h * 0.28], ['L', x, y + h], ['L', x + w, y + h], ['L', x + w, y + h * 0.28],
    ['L', x + w * 0.5, y + h * 0.28], ['L', x + w * 0.22, y], ['L', x + w * 0.26, y + h * 0.28], ['Z'],
  ];
  return { fill: body, stroke: body };
}

export function segsToSvg(segs: Seg[]): string {
  let out = '';
  for (const s of segs) {
    if (s[0] === 'Z') out += 'Z';
    else out += s[0] + s.slice(1).map(n => +(n as number).toFixed(2)).join(' ');
  }
  return out;
}

const f2 = (n: number) => +n.toFixed(3);

export function segsToPdf(segs: Seg[]): string {
  let out = '';
  for (const s of segs) {
    if (s[0] === 'M') out += `${f2(s[1])} ${f2(s[2])} m\n`;
    else if (s[0] === 'L') out += `${f2(s[1])} ${f2(s[2])} l\n`;
    else if (s[0] === 'C') out += `${f2(s[1])} ${f2(s[2])} ${f2(s[3])} ${f2(s[4])} ${f2(s[5])} ${f2(s[6])} c\n`;
    else out += 'h\n';
  }
  return out;
}

/** Tightest box around a set of quads, used as the annotation's rect. */
export function quadsBounds(quads: number[][]): [number, number, number, number] {
  return pointsBounds(quads.flat());
}

/** Corners of rect after rotation, for selection frames and saved bounds. */
export function rotatedCorners(a: Pick<Annot, 'rect' | 'angle'>): number[] {
  const [x0, y0, x1, y1] = a.rect;
  const ang = ((a.angle ?? 0) * Math.PI) / 180;
  if (!ang) return [x0, y0, x1, y0, x1, y1, x0, y1];
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const c = Math.cos(ang), s = Math.sin(ang);
  const out: number[] = [];
  for (const [x, y] of [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]) {
    out.push(cx + (x - cx) * c - (y - cy) * s, cy + (x - cx) * s + (y - cy) * c);
  }
  return out;
}

export function annotBounds(a: Annot): [number, number, number, number] {
  let pad = 0;
  const headed = (a.kind === 'line' || a.kind === 'arrow' || a.kind === 'polyline') && (() => { const h = headsOf(a); return h.start || h.end; })();
  if (headed) pad = headSize(a.width);
  else if (a.kind === 'ink' || a.kind === 'line' || a.kind === 'polyline' || a.kind === 'polygon') pad = Math.max(a.width, 1);
  else if (a.kind === 'cloud') pad = 8;
  else if (a.kind === 'measure') pad = Math.max(a.width, 1) + 14;
  else if (a.kind === 'rect' || a.kind === 'ellipse' || a.kind === 'diamond' || a.kind === 'callout' || a.kind === 'stamp') pad = a.width / 2 + 0.5;
  const pts: number[] = rotatedCorners(a);
  if (a.pts && a.kind === 'callout') pts.push(...a.pts);
  // A curve stays inside the triangle of its ends and its bend, and a smooth line bulges a little past its points.
  if (a.bend && (a.kind === 'line' || a.kind === 'arrow')) pts.push(a.bend[0], a.bend[1]);
  if (a.smooth && a.pts && a.pts.length >= 6) {
    for (const s of throughPath(a.pts)) if (s[0] === 'C') pts.push(s[1], s[2], s[3], s[4]);
  }
  const b = pointsBounds(pts);
  return [b[0] - pad, b[1] - pad, b[2] + pad, b[3] + pad];
}

/** Moves and scales an annotation between two rects. Used for dragging and resizing. */
export function remapAnnot(a: Annot, from: number[], to: number[]): Annot {
  const sx = (to[2] - to[0]) / ((from[2] - from[0]) || 1);
  const sy = (to[3] - to[1]) / ((from[3] - from[1]) || 1);
  const mx = (x: number) => to[0] + (x - from[0]) * sx;
  const my = (y: number) => to[1] + (y - from[1]) * sy;
  const mapList = (p: number[]) => p.map((v, i) => (i % 2 ? my(v) : mx(v)));
  const out: Annot = { ...a };
  out.rect = [mx(a.rect[0]), my(a.rect[1]), mx(a.rect[2]), my(a.rect[3])];
  if (a.quads) out.quads = a.quads.map(mapList);
  if (a.paths) out.paths = a.paths.map(mapList);
  if (a.pts) out.pts = mapList(a.pts);
  if (a.bend) out.bend = [mx(a.bend[0]), my(a.bend[1])];
  return out;
}

export function noteRect(x: number, y: number): [number, number, number, number] {
  return [x, y - NOTE_SIZE, x + NOTE_SIZE, y];
}

export function polygonArea(p: number[]): number {
  let s = 0;
  const n = p.length / 2;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    s += p[i * 2] * p[j * 2 + 1] - p[j * 2] * p[i * 2 + 1];
  }
  return Math.abs(s) / 2;
}

export function polylineLength(p: number[], close = false): number {
  let s = 0;
  for (let i = 2; i + 1 < p.length; i += 2) s += Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]);
  if (close && p.length >= 6) s += Math.hypot(p[0] - p[p.length - 2], p[1] - p[p.length - 1]);
  return s;
}

export function measureLabel(a: Annot): string {
  const p = a.pts ?? [];
  const k = a.measureScale ?? 1 / 72;
  const unit = a.measureUnit ?? 'in';
  const fmt = (n: number) => (n >= 100 ? n.toFixed(1) : n.toFixed(2));
  if (a.measureType === 'area') return `${fmt(polygonArea(p) * k * k)} ${unit}²`;
  return `${fmt(polylineLength(p) * k)} ${unit}`;
}

/** Moves an annotation onto a new page layout, for pages rebuilt from pictures. */
export function transformAnnot(a: Annot, map: (x: number, y: number) => number[], rotation: number): Annot {
  const flat = (p: number[]) => { const out: number[] = []; for (let i = 0; i + 1 < p.length; i += 2) out.push(...map(p[i], p[i + 1])); return out; };
  const c0 = map(a.rect[0], a.rect[1]), c1 = map(a.rect[2], a.rect[3]);
  const out: Annot = { ...a };
  const cx = (c0[0] + c1[0]) / 2, cy = (c0[1] + c1[1]) / 2;
  const w = a.rect[2] - a.rect[0], ht = a.rect[3] - a.rect[1];
  if (a.angle !== undefined && a.angle % 360 === rotation) {
    out.rect = [cx - w / 2, cy - ht / 2, cx + w / 2, cy + ht / 2];
    out.angle = 0;
  } else if (a.angle) {
    // Turned some other way: it keeps its size, and the page's own turn comes off its angle.
    out.rect = [cx - w / 2, cy - ht / 2, cx + w / 2, cy + ht / 2];
    out.angle = a.angle - rotation;
  } else {
    out.rect = [Math.min(c0[0], c1[0]), Math.min(c0[1], c1[1]), Math.max(c0[0], c1[0]), Math.max(c0[1], c1[1])];
  }
  if (a.quads) out.quads = a.quads.map(flat);
  if (a.paths) out.paths = a.paths.map(flat);
  if (a.pts) out.pts = flat(a.pts);
  if (a.bend) out.bend = map(a.bend[0], a.bend[1]) as [number, number];
  return out;
}
