// Lining things up while they are dragged: what there is to line up with, and where a moved, resized or drawn
// object ends up. The search itself is in core/objects.ts. Everything is in PDF points, so zooming or scrolling
// in the middle of a drag changes nothing.

import type { Kind, PageRef } from '../core/model';
import { boundsOf, follows, snapBox, type Guide, type Rect, type Snap } from '../core/objects';

/** How near, in screen pixels, something must come before it is pulled into line. */
export const SNAP_REACH = 6;
const EXACT = 0.01;

/** Which sides of a box are being dragged: -1 the low one, 1 the high one, 0 neither. */
export interface Side { x: -1 | 0 | 1; y: -1 | 0 | 1 }

/** Drawn by hand or placed along the page's words, so lining up with their boxes would only get in the way. */
const LOOSE = new Set<Kind>(['ink', 'highlight', 'underline', 'strikeout', 'squiggly', 'measure']);
const LINES = new Set<Kind>(['line', 'arrow', 'polyline']);

/** What a dragged object can line up with: the page, and the objects in view that stay where they are. */
export function neighbours(page: PageRef, moving: ReadonlySet<string> = new Set(), seen?: Rect): Rect[] {
  const out: Rect[] = [page.crop ?? page.view];
  for (const a of page.annots) {
    if (a.hidden || LOOSE.has(a.kind) || moving.has(a.id) || follows(a, moving)) continue;
    const b = boundsOf([a]);
    if (!b.every(Number.isFinite)) continue;
    // Only a level or upright line, such as an axis, has a side to line up with.
    if (LINES.has(a.kind) && Math.min(b[2] - b[0], b[3] - b[1]) > 0.5) continue;
    if (!seen || (b[0] <= seen[2] && b[2] >= seen[0] && b[1] <= seen[3] && b[3] >= seen[1])) out.push(b);
  }
  return out;
}

/** The direction a guide pulled in. An even gap is drawn along that direction, any other guide across it. */
const pulledAlong = (g: Guide) => ((g.kind === 'gap') === (g.axis === 'x') ? 'y' : 'x');

/** How far a box moves, pulled into line. Kept straight, it only goes the way it was dragged furthest. */
export function snapMove(box: Rect, dx: number, dy: number, others: Rect[], reach: number, straight = false): Snap {
  const still = !straight ? null : Math.abs(dx) < Math.abs(dy) ? 'x' : 'y';
  if (still === 'x') dx = 0; else if (still === 'y') dy = 0;
  if (!reach) return { dx, dy, guides: [] };
  const pull = snapBox([box[0] + dx, box[1] + dy, box[2] + dx, box[3] + dy], others, reach);
  return {
    dx: still === 'x' ? 0 : dx + pull.dx, dy: still === 'y' ? 0 : dy + pull.dy,
    guides: pull.guides.filter(g => pulledAlong(g) !== still),
  };
}

/** A point pulled into line, such as the end of a line or the corner of a new shape. */
export function snapPoint(x: number, y: number, others: Rect[], reach: number): { x: number; y: number; guides: Guide[] } {
  const side: Side = { x: 1, y: 1 };
  if (reach) { const pull = snapBox([x, y, x, y], others, reach, side); x += pull.dx; y += pull.dy; }
  return { x, y, guides: reach ? snapBox([x, y, x, y], others, EXACT, side).guides : [] };
}

/**
 * A box with some of its sides dragged by (dx, dy), pulled into line. It never turns inside out. Dragged by a
 * corner and kept in proportion, the nearer of its two sides lines up and the other one follows.
 */
export function snapSize(from: Rect, side: Side, dx: number, dy: number, others: Rect[], reach: number, least: number, keep = false): { box: Rect; guides: Guide[] } {
  const was = [from[2] - from[0], from[3] - from[1]], way = [side.x, side.y], even = keep && !!side.x && !!side.y;
  const smallest = was.map(n => Math.min(n, least));
  // The least scale that keeps both sides at their smallest or above.
  const floor = Math.max(...was.map((n, k) => (n > 0 ? smallest[k] / n : 0)));
  const scaled = (k: number) => was.map(n => n * Math.max(k, floor));
  const at = (size: number[]): Rect => {
    const box: Rect = [...from];
    for (const k of [0, 1]) {
      const n = Math.max(size[k], smallest[k]);
      if (way[k] > 0) box[k + 2] = box[k] + n; else if (way[k] < 0) box[k] = box[k + 2] - n;
    }
    return box;
  };
  let size = [was[0] + dx * way[0], was[1] + dy * way[1]];
  if (even) size = scaled(Math.max(...size.map((n, k) => (was[k] > 0 ? n / was[k] : 0))));
  if (!reach) return { box: at(size), guides: [] };

  const pull = snapBox(at(size), others, reach, side), by = [pull.dx * way[0], pull.dy * way[1]];
  if (!even) size = size.map((n, k) => n + by[k]);
  else {
    const hit = [0, 1].filter(k => was[k] > 0 && pull.guides.some(g => g.axis === (k ? 'y' : 'x'))).sort((a, b) => Math.abs(by[a]) - Math.abs(by[b]))[0];
    if (hit !== undefined) size = scaled((size[hit] + by[hit]) / was[hit]);
  }
  const box = at(size);
  return { box, guides: snapBox(box, others, EXACT, side).guides };
}
