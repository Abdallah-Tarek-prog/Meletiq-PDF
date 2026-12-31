// Presenting: which objects appear at which click, and how much of one shows part-way through its effect.
// Nothing here needs a window, so the app, the connector and the tests share it.

import { annotBounds, headsOf, shapeOf, type Seg } from './geometry';
import type { Anim, Annot } from './model';
import { canStack, paintOrder } from './stack';

export type { Anim };
export type Effect = Anim['effect'];
export type StepStart = Anim['start'];

export const EFFECTS: Record<Effect, string> = { appear: 'Appear', fade: 'Fade in', draw: 'Draw', grow: 'Grow' };
export const STARTS: Record<StepStart, string> = { click: 'On a click', with: 'With the one before', after: 'After the one before' };
export const DEFAULT_MS: Record<Effect, number> = { appear: 0, fade: 400, draw: 900, grow: 600 };
export const MAX_STEP = 999, MAX_MS = 20_000;

/** An animation from a file or an agent, checked and completed, or null when it makes no sense. */
export function cleanAnim(value: unknown): Anim | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Partial<Anim>;
  if (typeof v.effect !== 'string' || !Object.hasOwn(EFFECTS, v.effect)) return null;
  if (!Number.isInteger(v.step) || v.step! < 1 || v.step! > MAX_STEP) return null;
  if (v.ms !== undefined && (!Number.isFinite(v.ms) || v.ms < 0 || v.ms > MAX_MS)) return null;
  if (v.start !== undefined && (typeof v.start !== 'string' || !Object.hasOwn(STARTS, v.start))) return null;
  return { step: v.step!, effect: v.effect, ms: Math.round(v.ms ?? DEFAULT_MS[v.effect]), start: v.start ?? 'click' };
}

/** Comments, links, pinned files and form boxes are for reading and editing, not for an audience. */
const OFF_STAGE = new Set<Annot['kind']>(['note', 'link', 'attachment']);
export const onStage = (a: Annot) => !a.hidden && !a.field && !OFF_STAGE.has(a.kind);

/** at: when it starts, in milliseconds after its build does. */
export interface Cue { annot: Annot; anim: Anim; at: number }
/** Everything one click shows. An auto build has nothing to click for, so it plays when the page opens. */
export interface Build { cues: Cue[]; ms: number; auto: boolean }

/**
 * A page's animations in order. Objects with the same step share a click. "With" starts together with the
 * one before it, and "after" waits until everything before it is done, even across steps.
 */
export function buildsOf(annots: Annot[]): Build[] {
  const rank: Record<StepStart, number> = { click: 0, with: 1, after: 2 };
  const list = paintOrder(annots).flatMap(annot => {
    const anim = !annot.flat && onStage(annot) ? cleanAnim(annot.anim) : null;
    return anim ? [{ annot, anim }] : [];
  }).sort((a, b) => a.anim.step - b.anim.step || rank[a.anim.start] - rank[b.anim.start]);
  const builds: Build[] = [];
  let last: Cue | null = null;
  for (const { annot, anim } of list) {
    const now = builds.at(-1);
    if (!now || (anim.start === 'click' && anim.step !== last!.anim.step)) {
      last = { annot, anim, at: 0 };
      builds.push({ cues: [last], ms: anim.ms, auto: anim.start !== 'click' });
      continue;
    }
    last = { annot, anim, at: anim.start === 'after' ? now.ms : last!.at };
    now.cues.push(last);
    now.ms = Math.max(now.ms, last.at + anim.ms);
  }
  return builds;
}

/** How much of an object shows this long into its build, from 0 (nothing yet) to 1. "Appear" is there at once. */
export function shownPart({ anim, at }: Cue, elapsed: number): number {
  if (elapsed < at) return 0;
  if (anim.effect === 'appear' || elapsed >= at + anim.ms) return 1;
  const t = (elapsed - at) / anim.ms;
  return anim.effect === 'draw' ? (t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) ** 2) : 1 - (1 - t) ** 3;
}

/** Where a presentation is: a page, counted from 0, and how many of its builds have been shown. */
export interface Spot { page: number; shown: number }
/** What shows as soon as a page opens. */
export const opening = (builds: Build[]) => (builds[0]?.auto ? 1 : 0);

/** The next build or page, or null after the last one. */
export function stepForward({ page, shown }: Spot, builds: Build[], pages: number): Spot | null {
  if (shown < builds.length) return { page, shown: shown + 1 };
  return page + 1 < pages ? { page: page + 1, shown: 0 } : null;
}

/** One build back, or the page before as it was left: with everything on it. */
export function stepBack({ page, shown }: Spot, builds: Build[]): Spot {
  if (shown > opening(builds)) return { page, shown: shown - 1 };
  return page > 0 ? { page: page - 1, shown: Infinity } : { page, shown };
}

// ---- Setting animations ----

/**
 * Gives these objects an animation, or takes it away when patch is null. New ones go on a click of their
 * own after the rest; one_by_one gives each object its own step, in the order of the ids.
 */
export function animate(annots: Annot[], ids: string[], patch: Partial<Anim> | null, sequence: 'together' | 'one_by_one' = 'together'): { before: Annot; after: Annot }[] {
  const wanted = new Set(ids);
  const taken = annots.filter(a => !wanted.has(a.id)).map(a => cleanAnim(a.anim)?.step ?? 0);
  const fresh = Math.min(MAX_STEP, Math.max(0, ...taken) + 1);
  return [...wanted].flatMap((id, i) => {
    const before = annots.find(a => a.id === id);
    // Form fields and white-out are part of the page itself.
    if (!before || !canStack(before)) return [];
    const was = cleanAnim(before.anim);
    let anim: Anim | undefined;
    if (patch) {
      const effect = patch.effect ?? was?.effect ?? 'appear';
      const step = sequence === 'one_by_one' ? (patch.step ?? fresh) + i : patch.step ?? was?.step ?? fresh;
      const ms = patch.ms ?? (was && was.effect === effect ? was.ms : DEFAULT_MS[effect]);
      const next = cleanAnim({ effect, step, ms, start: patch.start ?? was?.start });
      if (!next) throw new Error(`An animation needs a step from 1 to ${MAX_STEP}, a time up to ${MAX_MS} ms, one of ${Object.keys(EFFECTS).join(', ')}, and one of ${Object.keys(STARTS).join(', ')}.`);
      anim = next;
    }
    return JSON.stringify(anim ?? null) === JSON.stringify(was) ? [] : [{ before, after: { ...before, anim } }];
  });
}

// ---- Part of a drawing ----

type Point = [number, number];
const mix = (a: Point, b: Point, t: number): Point => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

/** The first part of a cubic curve, as another cubic. */
function cutCurve(p0: Point, p1: Point, p2: Point, p3: Point, t: number): Seg {
  const a = mix(p0, p1, t), b = mix(p1, p2, t), c = mix(p2, p3, t), d = mix(a, b, t), e = mix(b, c, t);
  return ['C', ...a, ...d, ...mix(d, e, t)];
}

/** Measures an outline once. The result gives its first part, from 0 to 1 of the length, one stroke after another. */
export function tracePath(segs: Seg[]): (part: number) => Seg[] {
  const CHORDS = 16;
  let at: Point = [0, 0], start: Point = [0, 0], total = 0;
  const pieces = segs.map(seg => {
    const from = at;
    let length = 0, chords: number[] | null = null;
    if (seg[0] === 'M') start = at = [seg[1], seg[2]];
    else if (seg[0] === 'C') {
      const c = [[seg[1], seg[2]], [seg[3], seg[4]], [seg[5], seg[6]]] as Point[];
      chords = [0];
      let was = from;
      for (let i = 1; i <= CHORDS; i++) {
        const cut = cutCurve(from, c[0], c[1], c[2], i / CHORDS) as [string, ...number[]], here: Point = [cut[5], cut[6]];
        chords.push(length += Math.hypot(here[0] - was[0], here[1] - was[1]));
        was = here;
      }
      at = c[2];
    } else {
      const to: Point = seg[0] === 'L' ? [seg[1], seg[2]] : start;
      length = Math.hypot(to[0] - from[0], to[1] - from[1]);
      at = to;
    }
    total += length;
    return { seg, from, to: at, length, chords };
  });
  return part => {
    if (part >= 1) return segs;
    let left = total * Math.max(0, part);
    const out: Seg[] = [];
    for (const { seg, from, to, length, chords } of pieces) {
      if (left <= 0) break;
      if (length <= left) { out.push(seg); left -= length; continue; }
      if (seg[0] === 'C') {
        const i = chords!.findIndex(d => d >= left), before = chords![i - 1];
        out.push(cutCurve(from, [seg[1], seg[2]], [seg[3], seg[4]], to, (i - 1 + (left - before) / (chords![i] - before)) / CHORDS));
      } else out.push(['L', ...mix(from, to, left / length)]);
      break;
    }
    // A stroke that has only been placed, not drawn, would show as a dot.
    if (out.at(-1)?.[0] === 'M') out.pop();
    return out;
  };
}

/** The end of an outline and the way it is heading, in radians. */
export function tipOf(segs: Seg[]): { x: number; y: number; angle: number } | null {
  const pts: Point[] = [];
  for (const s of segs) for (let i = 1; i + 1 < s.length; i += 2) pts.push([s[i] as number, s[i + 1] as number]);
  const end = pts.at(-1), before = pts.findLast(p => Math.hypot(p[0] - end![0], p[1] - end![1]) > 1e-6);
  return end && before ? { x: end[0], y: end[1], angle: Math.atan2(end[1] - before[1], end[0] - before[0]) } : null;
}

/** The arrowheads of a line while it is drawn: the one at its end rides on the tip of what is there so far. */
export function headsAt(a: Annot): (drawn: Seg[]) => Seg[] {
  const { fill, stroke } = shapeOf(a), ends = headsOf(a), from = tipOf(stroke);
  // The outline lists the head at the end first. Of two heads, it has as many parts as it would have alone.
  const split = !ends.end ? 0 : ends.start ? shapeOf({ ...a, heads: 'end' }).fill.length : fill.length;
  const riding = fill.slice(0, split), standing = fill.slice(split);
  return drawn => {
    const to = tipOf(drawn);
    if (!from || !to) return [];
    const c = Math.cos(to.angle - from.angle), s = Math.sin(to.angle - from.angle);
    return [...standing, ...riding.map(seg => {
      const moved: (string | number)[] = [seg[0]];
      for (let i = 1; i + 1 < seg.length; i += 2) {
        const x = (seg[i] as number) - from.x, y = (seg[i + 1] as number) - from.y;
        moved.push(to.x + x * c - y * s, to.y + x * s + y * c);
      }
      return moved as Seg;
    })];
  };
}

/** Drawn along their outline. Everything else is uncovered from one side, as if written. */
const TRACED = new Set<Annot['kind']>(['ink', 'rect', 'ellipse', 'diamond', 'line', 'arrow', 'polyline', 'polygon', 'cloud', 'measure', 'underline', 'strikeout', 'squiggly']);
export const isTraced = (a: Annot) => TRACED.has(a.kind);
export const isLine = (a: Annot) => a.kind === 'line' || a.kind === 'arrow' || a.kind === 'polyline';

type Matrix = readonly number[];
type Box = [number, number, number, number];

/**
 * The boxes uncovered so far, in page points. Highlights go line by line. m is the page's matrix to the
 * screen, so it runs left to right as seen on a turned page too, and right to left for Arabic and Hebrew.
 */
export function uncovered(a: Annot, part: number, m: Matrix): Box[] {
  const lines = a.kind === 'highlight' && a.quads?.length ? a.quads.map((q): Box => {
    const xs = [q[0], q[2], q[4], q[6]], ys = [q[1], q[3], q[5], q[7]];
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  }) : [annotBounds(a)];
  const across = Math.abs(m[0]) >= Math.abs(m[2]);
  const rtl = /^[^\p{L}]*[֐-ࣿ]/u.test(a.text ?? '');
  const forward = (across ? m[0] : m[2]) > 0 !== rtl;
  const size = (b: Box) => (across ? b[2] - b[0] : b[3] - b[1]);
  let left = lines.reduce((n, b) => n + size(b), 0) * part;
  const out: Box[] = [];
  for (const b of lines) {
    const d = Math.min(size(b), left);
    if (d <= 0) break;
    left -= d;
    out.push(across ? (forward ? [b[0], b[1], b[0] + d, b[3]] : [b[2] - d, b[1], b[2], b[3]]) : forward ? [b[0], b[1], b[2], b[1] + d] : [b[0], b[3] - d, b[2], b[3]]);
  }
  return out;
}

/**
 * The matrix for an object part-way through growing. Rectangles grow like the bars of a chart: up from their
 * bottom edge, or out from the left when much wider than tall. Lines grow from their start, the rest from the middle.
 */
export function grown(a: Annot, part: number, m: Matrix): [number, number, number, number, number, number] {
  const k = Math.max(0.001, part), [x0, y0, x1, y1] = a.rect;
  let kx = k, ky = k, x = (x0 + x1) / 2, y = (y0 + y1) / 2;
  if (a.kind === 'rect' && !a.angle) {
    const upright = Math.abs(m[0]) >= Math.abs(m[2]);
    const wide = upright ? x1 - x0 : y1 - y0, tall = upright ? y1 - y0 : x1 - x0;
    const alongX = wide > tall * 2 === upright;
    // The edge it stands on is the one furthest left, or furthest down, as seen on screen.
    if (alongX) { ky = 1; x = (upright ? m[0] > 0 : m[1] < 0) ? x0 : x1; }
    else { kx = 1; y = (upright ? m[3] < 0 : m[2] > 0) ? y0 : y1; }
  } else if (isLine(a) && a.pts && a.pts.length >= 4) [x, y] = a.pts;
  return [kx, 0, 0, ky, x - x * kx, y - y * ky];
}
