// What the canvas decides about objects that belong together: which ones a click chooses, what the end of an
// arrow holds on to, and what is lined up. The changes themselves are made in core/objects.ts.

import { headsOf, remapAnnot } from '../core/geometry';
import { pointsBounds, toPdf, toScreen, viewportFor, type Annot, type Kind, type PageRef } from '../core/model';
import { bindTarget, boundsOf, canBind, follows, outlineOf, placeOn, scaleObject, spotOn, spread, turnObject, unitsOf, withGroups, type Edit, type Frame, type Rect } from '../core/objects';
import { ownCopy } from '../core/stack';

// ---- Choosing ----

/** Whether an object can be picked on the page. Hidden, locked and flattened ones are passed over. */
export const canPick = (a: Annot) => !a.flat && !a.hidden && !a.locked;

/** An object with everything in the same group, or only in the next group inside the one given. */
const around = (all: Annot[], a: Annot, inside?: string) => {
  const ids = withGroups(all, [a.id], inside);
  return all.filter(x => ids.has(x.id) && canPick(x));
};
const shares = (list: Annot[], group: string) => list.every(a => a.groups?.includes(group));
const same = (a: Annot[], b: Annot[]) => a.length === b.length && a.every(x => b.includes(x));

/** These objects, each with the rest of its group. */
export const wholeGroups = (all: Annot[], chosen: Annot[]): Annot[] => [...new Set(chosen.filter(canPick).flatMap(a => [a, ...around(all, a)]))];

/** What a click on an object chooses: its group, or only its part of the group something is already chosen in. */
export const pickedWith = (all: Annot[], chosen: Annot[], a: Annot): Annot[] =>
  around(all, a, chosen.length ? a.groups?.find(g => shares(chosen, g)) : undefined);

/** A second click on a chosen group goes one step into it. Null when what is chosen is not a group around the object. */
export function stepInto(all: Annot[], chosen: Annot[], a: Annot): Annot[] | null {
  const steps = [undefined, ...[...(a.groups ?? [])].reverse()].map(g => around(all, a, g)), at = steps.findIndex(l => same(l, chosen));
  return at < 0 ? null : steps.slice(at).find(l => !same(l, chosen)) ?? null;
}

// ---- What the end of an arrow holds on to ----

/** Shapes that are often drawn around something else, and are empty unless filled. */
const OUTLINED = new Set<Kind>(['rect', 'ellipse', 'diamond', 'polygon', 'cloud']);
const WORDS = new Set<Kind>(['text', 'math']);
/** Up to this size, in points, pointing anywhere in a shape means the shape. In a larger one it may mean what is in it. */
const SMALL = 160;

const across = (a: Annot) => Math.min(a.rect[2] - a.rect[0], a.rect[3] - a.rect[1]);

/** Lines with an arrowhead connect to what they are drawn to. A plain line, such as an underline, does not. */
export function connects(a: Annot): boolean {
  const heads = headsOf(a);
  return (a.kind === 'arrow' || a.kind === 'line' || a.kind === 'polyline') && (heads.start || heads.end);
}

/** The nearest spot of a closed outline to a point. */
function nearest(p: number[], x: number, y: number): { x: number; y: number; far: number } {
  let best = { x, y, far: Infinity };
  for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
    const dx = p[i] - p[j], dy = p[i + 1] - p[j + 1];
    const t = Math.max(0, Math.min(1, ((x - p[j]) * dx + (y - p[j + 1]) * dy) / (dx * dx + dy * dy || 1)));
    const qx = p[j] + dx * t, qy = p[j + 1] + dy * t, far = Math.hypot(x - qx, y - qy);
    if (far < best.far) best = { x: qx, y: qy, far };
  }
  return best;
}

/** Words in the middle of a shape are its label, so pointing at them means the shape. */
function labels(shape: Annot, words: Annot): boolean {
  const [u, v] = placeOn(shape, (words.rect[0] + words.rect[2]) / 2, (words.rect[1] + words.rect[3]) / 2);
  return Math.max(Math.abs(u - 0.5), Math.abs(v - 0.5)) < 0.25 && across(shape) >= across(words);
}

/**
 * The shape an arrow's end would hold on to at a point, and the spot to give to connect(). Near an outline it
 * is that spot of it, pulled to the middle of a side. Further in, it is the shape as a whole, but only for a
 * small or labelled one: an arrow to a detail in a screenshot or inside a large frame stays free.
 */
export function holdAt(annots: Annot[], x: number, y: number, reach: number, skip: Iterable<string> = []): { shape: Annot; x: number; y: number } | null {
  const close = ({ rect: [x0, y0, x1, y1] }: Annot) => Math.hypot(x - (x0 + x1) / 2, y - (y0 + y1) / 2) <= Math.hypot(x1 - x0, y1 - y0) / 2 + reach;
  const near = annots.filter(a => canBind(a) && canPick(a) && close(a)), not = new Set(skip);
  for (let label: Annot | null = null; ;) {
    const shape = bindTarget(near, x, y, reach, not);
    if (!shape) return label && { shape: label, ...middleOr(label, x, y, reach) };
    not.add(shape.id);
    if (label && !labels(shape, label)) continue;
    const edge = nearest(outlineOf(shape), x, y), size = across(shape);
    if (edge.far <= reach) return { shape, ...magnet(shape, edge.x, edge.y, reach) };
    if (label) return { shape, ...middleOr(shape, x, y, reach) };
    if (WORDS.has(shape.kind)) { label = shape; continue; }
    const hollow = OUTLINED.has(shape.kind) && (!shape.fill || shape.fill === 'none' || shape.fill === 'transparent');
    if (size <= SMALL && (!hollow || edge.far <= size / 4)) return { shape, ...middleOr(shape, x, y, reach) };
  }
}

const SIDES: [number, number][] = [[0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5]];

/** A spot on an outline, or the middle of the side or the corner it is close to. */
function magnet(shape: Annot, x: number, y: number, reach: number): { x: number; y: number } {
  const line = shape.kind === 'polygon' ? shape.pts ?? [] : [];
  const marks = shape.kind === 'cloud' || shape.kind === 'polygon' ? line.flatMap((v, i): [number, number][] => (i % 2 ? [] : [[v, line[i + 1]]])) : SIDES.map(at => spotOn(shape, at));
  const mark = marks.find(m => Math.hypot(m[0] - x, m[1] - y) <= reach);
  return mark ? { x: mark[0], y: mark[1] } : { x, y };
}

function middleOr(shape: Annot, x: number, y: number, reach: number): { x: number; y: number } {
  const [cx, cy] = spotOn(shape, [0.5, 0.5]);
  return Math.hypot(cx - x, cy - y) <= reach ? { x: cx, y: cy } : { x, y };
}

// ---- Moving, scaling and lining up ----

export const moved = (a: Annot, dx: number, dy: number): Annot => remapAnnot(ownCopy(a), [0, 0, 1, 1], [dx, dy, dx + 1, dy + 1]);

/** One of several objects scaled together. Pinned notes and files are icons, so they only move. */
export function resized(a: Annot, from: Rect, to: Rect): Annot {
  if (a.kind !== 'note' && (a.kind !== 'attachment' || a.media)) return scaleObject(a, from, to);
  const [x0, y0, x1, y1] = a.rect, at = remapAnnot(a, from, to).rect;
  return moved(a, (at[0] + at[2] - x0 - x1) / 2, (at[1] + at[3] - y0 - y1) / 2);
}

/** One object stretched by itself: its words and rounded corners keep their size. */
export function stretched(a: Annot, from: Rect, to: Rect): Annot {
  const out = scaleObject(a, from, to);
  if (a.fontSize) out.fontSize = a.fontSize;
  if (a.round) out.round = a.round;
  return out;
}

/** One object scaled along the sides of a turned frame, rather than along the page. */
export const inFrame = (a: Annot, { angle, cx, cy, box }: Frame, to: Rect, scale: typeof resized): Annot =>
  turnObject(scale(turnObject(a, -angle, cx, cy), box, to), angle, cx, cy);

export type Arrange = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom' | 'across' | 'down';
export const ARRANGE: Record<Arrange, string> = {
  left: 'Left', center: 'Centre', right: 'Right', top: 'Top', middle: 'Middle', bottom: 'Bottom',
  across: 'Space evenly across', down: 'Space evenly down',
};

/** What there is to line up: a group is one thing, and arrows held to a chosen shape go where it goes. */
export function blocksOf(chosen: Annot[]): Annot[][] {
  const ids = new Set(chosen.map(a => a.id)), free = chosen.filter(a => canPick(a) && a.kind !== 'highlight');
  // Inside one group, its parts are lined up with each other.
  const inside = chosen[0]?.groups?.find(g => shares(chosen, g));
  const part = (a: Annot) => (inside ? { ...a, groups: a.groups!.slice(0, a.groups!.indexOf(inside)) } : a);
  const own = new Map(free.map(a => [a.id, a]));
  return unitsOf(free.map(part)).map(u => u.map(a => own.get(a.id)!)).filter(u => !u.every(a => follows(a, ids)));
}

/** Lines objects up, or spaces them evenly between the two outer ones, as the page is seen. */
export function arranged(page: PageRef, chosen: Annot[], how: Arrange): Edit[] {
  const units = blocksOf(chosen), even = how === 'across' || how === 'down';
  if (units.length < (even ? 3 : 2)) return [];
  const vp = viewportFor(page, 1), zero = toPdf(vp, 0, 0);
  const boxes = units.map((u): Rect => { const b = boundsOf(u); return pointsBounds([...toScreen(vp, b[0], b[1]), ...toScreen(vp, b[2], b[3])]); });
  const k = how === 'left' || how === 'center' || how === 'right' || how === 'across' ? 0 : 1, whole = pointsBounds(boxes.flat());
  const by = even ? spread(boxes, k ? 'y' : 'x') : boxes.map(b => (how === 'left' || how === 'top' ? whole[k] - b[k]
    : how === 'right' || how === 'bottom' ? whole[k + 2] - b[k + 2] : (whole[k] + whole[k + 2] - b[k] - b[k + 2]) / 2));
  return units.flatMap((unit, i) => {
    if (Math.abs(by[i]) < 0.001) return [];
    const [x, y] = toPdf(vp, k ? 0 : by[i], k ? by[i] : 0);
    return unit.map(before => ({ before, after: moved(before, x - zero[0], y - zero[1]) }));
  });
}
