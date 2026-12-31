// What objects do together: groups, connected arrows, snapping, scaling and copies.
// Nothing here touches the screen or the document, so the app, the connector and the tests share it.
//
// Functions that change objects return edits. Give those to Session.replaceMany, which also moves the
// arrows held by what changed.

import { linePath, remapAnnot, rotatedCorners, sampleCurve, shapeOf } from './geometry';
import { pageRotation, pointsBounds, uid, type Annot, type Bind, type PageRef } from './model';
import { canStack, ownCopy, paintOrder } from './stack';

export type Rect = Annot['rect'];
export interface Edit { before: Annot; after: Annot }

const ENDS = ['start', 'end'] as const;
export type End = (typeof ENDS)[number];

/** Space between a shape and the arrow it holds, unless another is given. */
export const BIND_GAP = 3;

const OUTLINED = new Set(['rect', 'ellipse', 'diamond', 'polygon', 'cloud']);
const BINDABLE = new Set([...OUTLINED, 'text', 'callout', 'image', 'stamp', 'math', 'note']);
const isLine = (a: Annot) => a.kind === 'line' || a.kind === 'arrow' || a.kind === 'polyline';
const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

/** False for what must be left alone when others are chosen, moved or erased. */
export const canChange = (a: Annot) => !a.hidden && !a.locked && !a.flat;

// ---- Where an object is ----

/** An object's outline as points: the shape itself, along a line, or the corners of a turned box. */
export function outlineOf(a: Annot): number[] {
  if (isLine(a) && a.pts && a.pts.length >= 4) return sampleCurve(linePath(a));
  if (OUTLINED.has(a.kind)) return sampleCurve(shapeOf(a).stroke);
  if (a.kind === 'measure' && a.pts?.length) return a.pts;
  if (a.paths?.length) return a.paths.flat();
  if (a.quads?.length) return a.quads.flat();
  return rotatedCorners(a);
}

/** The exact box around these objects, without room for line widths and arrowheads. Snapping and scaling use this one. */
export const boundsOf = (annots: Annot[]): Rect => pointsBounds(annots.flatMap(outlineOf));

export const turn = (x: number, y: number, cx: number, cy: number, degrees: number): [number, number] => {
  const t = (degrees * Math.PI) / 180, c = Math.cos(t), s = Math.sin(t);
  return [cx + (x - cx) * c - (y - cy) * s, cy + (x - cx) * s + (y - cy) * c];
};

// ---- Groups ----

/** The group an object moves with: its outermost, or once inside a group, the next one in. */
export function groupOf(a: Annot, inside?: string): string | undefined {
  const g = a.groups ?? [];
  return inside === undefined ? g[g.length - 1] : g[g.indexOf(inside) - 1];
}

/** These ids and everyone they are grouped with. */
export function withGroups(annots: Annot[], ids: Iterable<string>, inside?: string): Set<string> {
  const out = new Set(ids), groups = new Set<string>();
  for (const a of annots) { const g = out.has(a.id) ? groupOf(a, inside) : undefined; if (g) groups.add(g); }
  if (groups.size) for (const a of annots) if (a.groups?.some(g => groups.has(g))) out.add(a.id);
  return out;
}

/** The chosen objects as things to line up or spread out, where a group counts as one. */
export function unitsOf(annots: Annot[]): Annot[][] {
  const units = new Map<string, Annot[]>();
  for (const a of annots) {
    const key = groupOf(a) ?? `#${a.id}`, unit = units.get(key);
    if (unit) unit.push(a); else units.set(key, [a]);
  }
  return [...units.values()];
}

/** Puts these objects, with the groups they are in, into one new group. Null when there is nothing to join. */
export function group(annots: Annot[], ids: Iterable<string>, id = uid()): Edit[] | null {
  const all = withGroups(annots, ids), chosen = annots.filter(a => all.has(a.id) && canStack(a));
  if (unitsOf(chosen).length < 2) return null;
  return chosen.map(before => ({ before, after: { ...before, groups: [...(before.groups ?? []), id] } }));
}

/** Takes apart the outermost group of each of these objects. Null when none is in a group. */
export function ungroup(annots: Annot[], ids: Iterable<string>): Edit[] | null {
  const all = withGroups(annots, ids), chosen = annots.filter(a => all.has(a.id) && a.groups?.length);
  if (!chosen.length) return null;
  return chosen.map(before => {
    const groups = before.groups!.slice(0, -1);
    return { before, after: { ...before, groups: groups.length ? groups : undefined } };
  });
}

/**
 * Changes a name, lock, visibility or step. An existing annotation stays as it is in the file. What is, or
 * will be, part of the page itself has none of these.
 */
export function retag(annots: Annot[], ids: Iterable<string>, tags: Pick<Partial<Annot>, 'name' | 'hidden' | 'locked' | 'anim'>): Edit[] {
  const all = new Set(ids);
  return annots.filter(a => all.has(a.id) && canStack(a)).map(before => ({ before, after: { ...before, ...tags } }));
}

// ---- Moving, scaling and turning ----

const chosenFrom = (annots: Annot[], ids: Iterable<string>) => {
  const all = new Set(ids);
  // A text highlight belongs to its words.
  return annots.filter(a => all.has(a.id) && canChange(a) && a.kind !== 'highlight');
};

export function moveObjects(annots: Annot[], ids: Iterable<string>, dx: number, dy: number): Edit[] {
  return chosenFrom(annots, ids).map(before => {
    const own = ownCopy(before);
    return { before, after: remapAnnot(own, [0, 0, 1, 1], [dx, dy, dx + 1, dy + 1]) };
  });
}

/** One object scaled as part of a larger area. Text follows the smaller scale, so its lines still fit. */
export function scaleObject(a: Annot, from: Rect, to: Rect): Annot {
  const sx = (to[2] - to[0]) / (from[2] - from[0] || 1), sy = (to[3] - to[1]) / (from[3] - from[1] || 1), k = Math.min(sx, sy);
  const own = ownCopy(a), out = remapAnnot(own, from, to);
  if (own.angle && !own.pts && !own.paths) {
    // A turned box keeps its angle. Its sides grow by how far each one points across and up.
    const t = (own.angle * Math.PI) / 180, c = Math.cos(t), s = Math.sin(t);
    const w = (own.rect[2] - own.rect[0]) * Math.hypot(c * sx, s * sy) / 2, h = (own.rect[3] - own.rect[1]) * Math.hypot(s * sx, c * sy) / 2;
    const cx = (out.rect[0] + out.rect[2]) / 2, cy = (out.rect[1] + out.rect[3]) / 2;
    out.rect = [cx - w, cy - h, cx + w, cy + h];
  }
  if (a.fontSize) out.fontSize = a.fontSize * k;
  if (a.round) out.round = a.round * k;
  return out;
}

/** Scales objects together, from the box around them to a new one. */
export const scaleObjects = (annots: Annot[], ids: Iterable<string>, from: Rect, to: Rect): Edit[] =>
  chosenFrom(annots, ids).map(before => ({ before, after: scaleObject(before, from, to) }));

/** Kinds that can be turned. Icons, links, fields and what marks or covers the page stay upright and are only carried along. */
const TURNS = new Set(['rect', 'ellipse', 'diamond', 'polygon', 'cloud', 'line', 'arrow', 'polyline', 'ink', 'measure', 'text', 'callout', 'image', 'stamp', 'math']);
export const canTurn = (a: Annot) => TURNS.has(a.kind) && !a.field;

/** Kinds that are put upright on a turned page, so their angle counts from there. The others follow the page. */
const UPRIGHT = new Set(['text', 'markdown', 'callout', 'image', 'stamp', 'math']);
export const uprightAngle = (page: PageRef, kind: string) => (UPRIGHT.has(kind) ? pageRotation(page) : 0);

/** An angle from 0 up to 360, without the dust that turning back and forth leaves. */
export const wholeTurn = (degrees: number) => { const n = Math.round((((degrees % 360) + 360) % 360) * 1e4) / 1e4; return n === 360 ? 0 : n; };

/** Shapes made of points are turned by their points, so only boxes have an angle. */
const ofPoints = (a: Annot) => !!a.paths || (!!a.pts && a.kind !== 'callout');

/** How far an object is turned from upright, in degrees counter-clockwise. */
export const turnOf = (page: PageRef, a: Annot) => wholeTurn(ofPoints(a) ? a.turned ?? 0 : (a.angle ?? 0) - uprightAngle(page, a.kind));

/** One object turned counter-clockwise around a point. Lines and pen strokes turn their points, boxes their angle. */
export function turnObject(a: Annot, degrees: number, cx: number, cy: number): Annot {
  const own = ownCopy(a), out: Annot = { ...own };
  if (!canTurn(a)) {
    const [x0, y0, x1, y1] = own.rect, mx = (x0 + x1) / 2, my = (y0 + y1) / 2, [x, y] = turn(mx, my, cx, cy, degrees);
    return remapAnnot(own, [0, 0, 1, 1], [x - mx, y - my, x - mx + 1, y - my + 1]);
  }
  const all = (p: number[]) => { const q: number[] = []; for (let i = 0; i + 1 < p.length; i += 2) q.push(...turn(p[i], p[i + 1], cx, cy, degrees)); return q; };
  if (own.pts) out.pts = all(own.pts);
  if (own.bend) out.bend = turn(own.bend[0], own.bend[1], cx, cy, degrees);
  if (own.paths) out.paths = own.paths.map(all);
  if (ofPoints(own)) out.turned = wholeTurn((own.turned ?? 0) + degrees) || undefined;
  if (own.paths) out.rect = pointsBounds(out.paths!.flat());
  else if (own.pts && own.kind !== 'callout') out.rect = pointsBounds([...out.pts!, ...(out.bend ?? [])]);
  else {
    const [x0, y0, x1, y1] = own.rect, w = (x1 - x0) / 2, h = (y1 - y0) / 2, [x, y] = turn(x0 + w, y0 + h, cx, cy, degrees);
    out.rect = [x - w, y - h, x + w, y + h];
    out.angle = wholeTurn((own.angle ?? 0) + degrees);
  }
  return out;
}

export const turnObjects = (annots: Annot[], ids: Iterable<string>, degrees: number, cx: number, cy: number): Edit[] =>
  chosenFrom(annots, ids).map(before => ({ before, after: turnObject(before, degrees, cx, cy) }));

/** Whether a line goes where the shapes among these go, rather than being placed by itself. */
export const follows = (a: Annot, ids: ReadonlySet<string>) => [a.binds?.start, a.binds?.end].some(b => b && ids.has(b.id));

/** Those that decide the place and angle of the rest: arrows held by the others go where those go. */
function leading(annots: Annot[]): Annot[] {
  const ids = new Set(annots.map(a => a.id)), lead = annots.filter(a => !follows(a, ids));
  return lead.length ? lead : annots;
}

/**
 * The angle these objects have together, counter-clockwise: the one they share or, inside one group, the one
 * most of them have. A straight line by itself has the direction it points in, as the page is seen. Null when
 * they differ, or when nothing here can be turned.
 */
export function angleOfAll(page: PageRef, annots: Annot[]): number | null {
  const [one] = annots, p = one?.pts;
  if (annots.length === 1 && p?.length === 4 && canTurn(one) && one.kind !== 'callout') return wholeTurn((Math.atan2(p[3] - p[1], p[2] - p[0]) * 180) / Math.PI - pageRotation(page));
  const counts = new Map<number, number>();
  for (const a of leading(annots).filter(canTurn)) { const t = turnOf(page, a); counts.set(t, (counts.get(t) ?? 0) + 1); }
  if (!counts.size || (counts.size > 1 && unitsOf(annots).length > 1)) return null;
  return [...counts].reduce((best, c) => (c[1] > best[1] ? c : best))[0];
}

/**
 * Where objects are and how they are turned: the box around them as it would be upright, and its middle.
 * Turning them around that middle never moves it, so turning back brings back the same place.
 */
export interface Frame { angle: number; cx: number; cy: number; box: Rect }
export function frameOf(page: PageRef, annots: Annot[]): Frame {
  const angle = angleOfAll(page, annots) ?? 0, outline = leading(annots).flatMap(outlineOf), level: number[] = [];
  for (let i = 0; i + 1 < outline.length; i += 2) level.push(...turn(outline[i], outline[i + 1], 0, 0, -angle));
  const [x0, y0, x1, y1] = pointsBounds(level), w = (x1 - x0) / 2, h = (y1 - y0) / 2, [cx, cy] = turn(x0 + w, y0 + h, 0, 0, angle);
  return { angle, cx, cy, box: [cx - w, cy - h, cx + w, cy + h] };
}

/**
 * Turns objects as one around their middle, by some degrees or to an exact angle, counter-clockwise. Loose
 * objects at different angles are each brought to an exact angle around their own middle.
 */
export function turnChosen(page: PageRef, ids: Iterable<string>, how: { by: number } | { to: number }): Edit[] {
  const chosen = chosenFrom(page.annots, ids);
  if (!chosen.some(canTurn)) return [];
  const now = angleOfAll(page, chosen);
  if ('to' in how && now === null) return unitsOf(chosen).flatMap(u => turnChosen(page, u.map(a => a.id), how));
  const { cx, cy } = frameOf(page, chosen), by = wholeTurn('by' in how ? how.by : how.to - now!);
  return by ? chosen.map(before => ({ before, after: turnObject(before, by, cx, cy) })) : [];
}

/** How far to move each box so the space between them is equal. The first and last stay. */
export function spread(boxes: Rect[], axis: 'x' | 'y'): number[] {
  const lo = axis === 'x' ? 0 : 1, hi = lo + 2, out = boxes.map(() => 0);
  const order = boxes.map((_, i) => i).sort((a, b) => boxes[a][lo] + boxes[a][hi] - boxes[b][lo] - boxes[b][hi]);
  if (order.length < 3) return out;
  const first = boxes[order[0]], last = boxes[order[order.length - 1]];
  const filled = order.reduce((n, i) => n + boxes[i][hi] - boxes[i][lo], 0), gap = (last[hi] - first[lo] - filled) / (order.length - 1);
  let at = first[lo];
  for (const i of order) { out[i] = at - boxes[i][lo]; at += boxes[i][hi] - boxes[i][lo] + gap; }
  return out;
}

// ---- Snapping ----

/** A line to show while snapped. On axis x it stands upright at x = at, running from one y to the other. */
export interface Guide { axis: 'x' | 'y'; at: number; from: number; to: number; kind: 'line' | 'gap' }
export interface Snap { dx: number; dy: number; guides: Guide[] }

/**
 * The small move that lines a box up with others, within reach: their edges and middles first, then equal
 * spacing. While resizing, side says which edges are being dragged (-1 low, 1 high, 0 none) and only those
 * snap. Give the page's own box as one of the others to snap to the page.
 */
export function snapBox(box: Rect, others: Rect[], reach: number, side?: { x: -1 | 0 | 1; y: -1 | 0 | 1 }): Snap {
  const [dx, gx] = snapAxis(box, others, reach, 0, side?.x), [dy, gy] = snapAxis(box, others, reach, 1, side?.y);
  // Guides reach to where the box ends up, not to where it was.
  const shift = (g: Guide, d: number): Guide => (g.kind === 'line' ? g : { ...g, at: g.at + d });
  const now: Rect = side ? [...box] : [box[0] + dx, box[1] + dy, box[2] + dx, box[3] + dy];
  const span = (g: Guide): Guide => {
    if (g.kind !== 'line') return g;
    const lo = g.axis === 'x' ? 1 : 0;
    return { ...g, from: Math.min(g.from, now[lo]), to: Math.max(g.to, now[lo + 2]) };
  };
  return { dx, dy, guides: [...gx.map(g => span(shift(g, dy))), ...gy.map(g => span(shift(g, dx)))] };
}

function snapAxis(box: Rect, others: Rect[], reach: number, lo: 0 | 1, side?: -1 | 0 | 1): [number, Guide[]] {
  if (side === 0) return [0, []];
  const hi = lo + 2, cross = 1 - lo, axis = lo ? 'y' : 'x';
  const lines = (r: Rect) => [r[lo], (r[lo] + r[hi]) / 2, r[hi]];
  const mine = side === undefined ? lines(box) : [side < 0 ? box[lo] : box[hi]];
  let best = Infinity;
  for (const o of others) for (const l of lines(o)) for (const m of mine) if (Math.abs(l - m) <= reach && Math.abs(l - m) < Math.abs(best)) best = l - m;
  if (Number.isFinite(best)) {
    const found = new Map<number, Guide>();
    for (const o of others) for (const l of lines(o)) {
      if (!mine.some(m => Math.abs(m + best - l) < 0.01)) continue;
      const key = Math.round(l * 100), g = found.get(key);
      found.set(key, { axis, at: l, from: Math.min(g?.from ?? Infinity, o[cross]), to: Math.max(g?.to ?? -Infinity, o[cross + 2]), kind: 'line' });
    }
    return [best, [...found.values()]];
  }
  if (side !== undefined) return [0, []];

  // Equal spacing with the neighbours in the same row or column.
  const row = others.filter(o => o[cross] < box[cross + 2] && o[cross + 2] > box[cross]).sort((a, b) => a[lo] - b[lo]);
  const size = box[hi] - box[lo], middle = (box[cross] + box[cross + 2]) / 2;
  let gaps: [number, number][] = [];
  const offer = (start: number, shown: [number, number][]) => {
    const d = start - box[lo];
    if (Math.abs(d) <= reach && Math.abs(d) < Math.abs(best)) { best = d; gaps = shown; }
  };
  for (let i = 0; i + 1 < row.length; i++) {
    const a = row[i], b = row[i + 1], gap = b[lo] - a[hi];
    if (gap <= 0) continue;
    if (gap > size) { const g = (gap - size) / 2; offer(a[hi] + g, [[a[hi], a[hi] + g], [b[lo] - g, b[lo]]]); }
    offer(b[hi] + gap, [[a[hi], b[lo]], [b[hi], b[hi] + gap]]);
    offer(a[lo] - gap - size, [[a[lo] - gap, a[lo]], [a[hi], b[lo]]]);
  }
  // A gap guide runs along the axis it was measured on, so it lies across the other one.
  return Number.isFinite(best) ? [best, gaps.map(([from, to]) => ({ axis: lo ? 'x' : 'y', at: middle, from, to, kind: 'gap' }))] : [0, []];
}

// ---- Connected arrows ----

export const canBind = (a: Annot) => BINDABLE.has(a.kind) && !a.field && !a.flat && !a.burn && !a.hidden;
export const canHold = (a: Annot) => isLine(a) && (a.pts?.length ?? 0) >= 4;

const centreOf = (a: Annot): [number, number] => [(a.rect[0] + a.rect[2]) / 2, (a.rect[1] + a.rect[3]) / 2];
const angleOf = (a: Annot) => (a.pts && a.kind !== 'callout' ? 0 : a.angle ?? 0);

/** The spot on the page that a place on a shape stands for. */
export function spotOn(shape: Annot, at: [number, number]): [number, number] {
  const [x0, y0, x1, y1] = shape.rect;
  return turn(x0 + (x1 - x0) * at[0], y0 + (y1 - y0) * at[1], ...centreOf(shape), angleOf(shape));
}

/** The place on a shape nearest to a spot on the page, for Bind.at. */
export function placeOn(shape: Annot, x: number, y: number): [number, number] {
  const [x0, y0, x1, y1] = shape.rect, [px, py] = turn(x, y, ...centreOf(shape), -angleOf(shape));
  const part = (v: number, lo: number, hi: number) => (hi > lo ? Math.max(0, Math.min(1, (v - lo) / (hi - lo))) : 0.5);
  return [part(px, x0, x1), part(py, y0, y1)];
}

function inside(poly: number[], x: number, y: number): boolean {
  let hit = false;
  for (let i = 0, j = poly.length - 2; i < poly.length; j = i, i += 2) {
    if ((poly[i + 1] > y) !== (poly[j + 1] > y) && x < ((poly[j] - poly[i]) * (y - poly[i + 1])) / (poly[j + 1] - poly[i + 1]) + poly[i]) hit = !hit;
  }
  return hit;
}

function distanceTo(poly: number[], x: number, y: number): number {
  let best = Infinity;
  for (let i = 0, j = poly.length - 2; i < poly.length; j = i, i += 2) {
    const dx = poly[i] - poly[j], dy = poly[i + 1] - poly[j + 1];
    const t = Math.max(0, Math.min(1, ((x - poly[j]) * dx + (y - poly[j + 1]) * dy) / (dx * dx + dy * dy || 1)));
    best = Math.min(best, Math.hypot(x - poly[j] - t * dx, y - poly[j + 1] - t * dy));
  }
  return best;
}

/** The shape an arrow's end would connect to at a point: the smallest one there or within reach. */
export function bindTarget(annots: Annot[], x: number, y: number, reach: number, skip?: Iterable<string>): Annot | null {
  const not = new Set(skip);
  let best: Annot | null = null, size = Infinity;
  for (const a of [...paintOrder(annots)].reverse()) {
    if (!canBind(a) || not.has(a.id)) continue;
    const poly = outlineOf(a), b = pointsBounds(poly), area = (b[2] - b[0]) * (b[3] - b[1]);
    if (area < size && (inside(poly, x, y) || distanceTo(poly, x, y) <= reach)) { best = a; size = area; }
  }
  return best;
}

/** The way out of a shape from a spot on its outline, as a direction of length 1. Null away from the outline. */
function wayOut(poly: number[], shape: Annot, [x, y]: [number, number]): [number, number] | null {
  const near = Math.max(0.5, Math.min(shape.rect[2] - shape.rect[0], shape.rect[3] - shape.rect[1]) / 100);
  let nx = 0, ny = 0;
  for (let i = 0, j = poly.length - 2; i < poly.length; j = i, i += 2) {
    const ex = poly[i] - poly[j], ey = poly[i + 1] - poly[j + 1], side = Math.hypot(ex, ey);
    // Both sides of a corner count, so an arrow leaves a corner along its middle.
    if (side && distanceTo([poly[j], poly[j + 1], poly[i], poly[i + 1]], x, y) <= near) { nx += ey / side; ny -= ex / side; }
  }
  const n = Math.hypot(nx, ny);
  if (n < 1e-6) return null;
  const out: [number, number] = [nx / n, ny / n];
  return inside(poly, x + out[0] * near * 2, y + out[1] * near * 2) ? [-out[0], -out[1]] : out;
}

/**
 * Where an arrow's end goes. Aimed at a spot on the outline, it stays on that side, a gap away from it. Aimed
 * further in, it follows the line from the other end and stops a gap short of where that meets the outline.
 */
function meet(shape: Annot, aim: [number, number], from: [number, number], space: number): [number, number] {
  const poly = outlineOf(shape), dx = aim[0] - from[0], dy = aim[1] - from[1];
  const gap = space + (OUTLINED.has(shape.kind) ? shape.width / 2 : 0), out = wayOut(poly, shape, aim);
  if (out) return [aim[0] + out[0] * gap, aim[1] + out[1] * gap];
  if (inside(poly, ...from) || !(Math.hypot(dx, dy) > 0)) return aim;
  let t = 1;
  for (let i = 0, j = poly.length - 2; i < poly.length; j = i, i += 2) {
    const ex = poly[i] - poly[j], ey = poly[i + 1] - poly[j + 1], det = dx * ey - dy * ex;
    if (Math.abs(det) < 1e-12) continue;
    const px = poly[j] - from[0], py = poly[j + 1] - from[1], along = (px * ey - py * ex) / det, on = (px * dy - py * dx) / det;
    if (along >= 0 && along < t && on >= -1e-9 && on <= 1 + 1e-9) t = along;
  }
  const length = Math.hypot(dx, dy) * t, back = Math.min(gap, length / 2);
  const k = length > 0 ? (t * (length - back)) / length : 0;
  return [from[0] + dx * k, from[1] + dy * k];
}

/** A point carried along when a line's two ends move, keeping its place beside the line. */
function carry(p: [number, number], a0: number[], a1: number[], b0: number[], b1: number[]): [number, number] {
  const ox = a1[0] - a0[0], oy = a1[1] - a0[1], nx = b1[0] - b0[0], ny = b1[1] - b0[1], d = ox * ox + oy * oy;
  if (!d) return [p[0] + b0[0] - a0[0], p[1] + b0[1] - a0[1]];
  const c = (ox * nx + oy * ny) / d, s = (ox * ny - oy * nx) / d, x = p[0] - a0[0], y = p[1] - a0[1];
  return [b0[0] + x * c - y * s, b0[1] + x * s + y * c];
}

/**
 * An arrow with its held ends where they belong. The shapes come from now; edits, when given, tell how far
 * each one moved, so that a curve bends along with it. Returns the same arrow when nothing moves.
 */
export function routeArrow(a: Annot, now: ReadonlyMap<string, Annot>, edits?: ReadonlyMap<string, Edit>): Annot {
  const p = a.pts, binds = a.binds;
  if (!p || !binds || !canHold(a)) return a;
  const last = p.length - 2, at = [0, last], shapes = ENDS.map(e => (binds[e] ? now.get(binds[e].id) : undefined));
  if (!shapes[0] && !shapes[1]) return a;
  const point = (list: number[], i: number): [number, number] => [list[i], list[i + 1]];
  const aims = ENDS.map((e, i) => (shapes[i] ? spotOn(shapes[i], binds[e]!.at) : point(p, at[i])));
  const before = edits?.get(a.id)?.before.pts, old = before?.length === p.length ? before : p;
  const guess = ENDS.map((e, i) => {
    const moved = shapes[i] && edits?.get(binds[e]!.id);
    if (!moved) return point(p, at[i]);
    const was = spotOn(moved.before, binds[e]!.at);
    return [old[at[i]] + aims[i][0] - was[0], old[at[i] + 1] + aims[i][1] - was[1]];
  });
  const bend = a.bend && p.length === 4 && a.kind !== 'polyline' ? a.bend : undefined;
  const via = bend && carry(bend, point(p, 0), point(p, last), guess[0], guess[1]);
  const pts = [...p];
  ENDS.forEach((e, i) => {
    if (!shapes[i]) return;
    // What the end looks towards: the bend, the next point, or the other end's shape.
    const from = via ?? (p.length > 4 ? point(p, i ? last - 2 : 2) : aims[1 - i]);
    [pts[at[i]], pts[at[i] + 1]] = meet(shapes[i], aims[i], from, binds[e]!.gap);
  });
  if (pts.every((v, i) => Math.abs(v - p[i]) < 1e-6)) return a;
  const out: Annot = { ...ownCopy(a), pts };
  if (bend) out.bend = carry(bend, point(p, 0), point(p, last), point(pts, 0), point(pts, last));
  out.rect = pointsBounds([...pts, ...(out.bend ?? [])]);
  return out;
}

/** Holds one end of an arrow to a shape at the place nearest to (x, y), or lets it go when there is no shape. */
export function connect(annots: Annot[], arrow: Annot, end: End, shape: Annot | null, x = 0, y = 0, gap = BIND_GAP): Annot {
  const binds: { start?: Bind; end?: Bind } = { ...arrow.binds };
  if (shape && canBind(shape) && shape.id !== arrow.id) binds[end] = { id: shape.id, at: placeOn(shape, x, y), gap };
  else delete binds[end];
  const out: Annot = { ...ownCopy(arrow), binds: binds.start || binds.end ? binds : undefined };
  return routeArrow(out, new Map(annots.map(a => [a.id, a])));
}

/**
 * An arrow whose shapes were redrawn another way up, such as on a page that was turned: each end goes on
 * aiming at the same spot. to leads from a point on the page before to the same one now.
 */
export function reaim(a: Annot, was: ReadonlyMap<string, Annot>, now: ReadonlyMap<string, Annot>, to = (x: number, y: number) => [x, y]): Annot {
  const binds = { ...a.binds };
  for (const e of ENDS) {
    const b = binds[e], before = b && was.get(b.id), after = b && now.get(b.id);
    if (before && after) binds[e] = { ...b, at: placeOn(after, ...to(...spotOn(before, b.at)) as [number, number]) };
  }
  return a.binds ? { ...a, binds } : a;
}

const without = (a: Annot, ends: End[]): Annot => {
  const binds = { ...a.binds };
  for (const e of ends) delete binds[e];
  return { ...a, binds: binds.start || binds.end ? binds : undefined };
};

const SHAPE_KEYS = ['kind', 'rect', 'pts', 'angle', 'round', 'width'] as const;

/**
 * The same edits, with the arrows that must follow them. An arrow follows the shapes that hold it; one that
 * was itself moved off a shape lets go of it. Only for showing a change while it is still being dragged:
 * Session.replaceAnnot and replaceMany do this by themselves, and doing it twice can make an arrow let go.
 */
export function linkEdits(annots: Annot[], edits: Edit[]): Edit[] {
  if (!annots.some(a => a.binds) && !edits.some(e => e.after.binds)) return edits;
  const map = new Map(edits.map(e => [e.before.id, e])), now = new Map(annots.map(a => [a.id, map.get(a.id)?.after ?? a]));
  const moved = new Set(edits.filter(e => SHAPE_KEYS.some(k => !same(e.before[k], e.after[k]))).map(e => e.before.id));
  for (const [id, live] of [...now]) {
    if (!live.binds || live.flat || !canHold(live)) continue;
    const e = map.get(id), held = ENDS.filter(k => live.binds![k]);
    let arrow = live;
    if (!held.some(k => moved.has(live.binds![k]!.id))) {
      if (!e || (!moved.has(id) && same(e.before.bend, live.bend) && same(e.before.binds, live.binds))) continue;
      if (same(e.before.binds, live.binds) && e.before.pts && live.pts) {
        const was = e.before.pts, is = live.pts;
        const off = (end: End) => { const i = end === 'start' ? 0 : is.length - 2, j = end === 'start' ? 0 : was.length - 2; return Math.hypot(is[i] - was[j], is[i + 1] - was[j + 1]) > 0.01; };
        const gone = held.filter(off);
        if (gone.length) arrow = without(live, gone);
      }
    }
    arrow = routeArrow(arrow, now, map);
    if (arrow !== live) map.set(id, { before: e?.before ?? live, after: arrow });
  }
  return [...map.values()];
}

/** Arrows let go of shapes that are being removed, and stay where they are. */
export function unlink(annots: Annot[], gone: ReadonlySet<string>): Edit[] {
  const out: Edit[] = [];
  for (const a of annots) {
    if (!a.binds || gone.has(a.id)) continue;
    const ends = ENDS.filter(e => a.binds![e] && gone.has(a.binds![e]!.id));
    if (ends.length) out.push({ before: a, after: without(a, ends) });
  }
  return out;
}

// ---- Copies ----

/** Gives objects new ids where the map has one. Links to anything not in here are dropped, or kept with keep. */
export function relink(a: Annot, ids: ReadonlyMap<string, string>, groups?: Map<string, string>, keep = false): Annot {
  const out: Annot = { ...a, id: ids.get(a.id) ?? a.id };
  if (a.binds) {
    const lost = ENDS.filter(e => a.binds![e] && !ids.has(a.binds![e]!.id) && !keep);
    out.binds = without(a, lost).binds;
    for (const e of ENDS) { const b: Bind | undefined = out.binds?.[e]; if (b) out.binds = { ...out.binds, [e]: { ...b, id: ids.get(b.id) ?? b.id } }; }
  }
  if (a.groups && groups) {
    out.groups = a.groups.map(g => { if (!groups.has(g)) groups.set(g, uid()); return groups.get(g)!; });
  }
  return out;
}

/**
 * Copies with ids of their own, whose groups and arrows hold on to each other and not to the originals.
 * 'page' is for a copied page, whose existing annotations stay the file's own. 'objects' is for paste and
 * duplicate: every copy is a new object.
 */
export function cloneAnnots(annots: Annot[], as: 'page' | 'objects'): Annot[] {
  const ids = new Map(annots.map(a => [a.id, uid()])), groups = new Map<string, string>();
  return annots.map(a => {
    const copy = relink(a, ids, groups);
    if (as === 'page') return copy;
    const { ghost: _g, importedFrom: _f, importedReplies: _r, restacked: _s, drawn: _d, flags: _l, filed: _k, ...own } = { ...copy, rect: ownCopy(a).rect };
    return own;
  });
}

/** Objects just read from a file. An id already in use, as when the same file was added twice, is changed along with the links to it. */
export function distinct(found: Annot[], taken: ReadonlySet<string>): Annot[] {
  const ids = new Map(found.filter(a => taken.has(a.id)).map(a => [a.id, uid()])), seen = new Set<string>();
  return found.map(a => {
    const again = seen.has(a.id), own = relink(a, ids, undefined, true);
    seen.add(a.id);
    return again ? { ...own, id: uid() } : own;
  });
}
