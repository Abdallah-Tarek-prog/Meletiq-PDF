// Which object sits over which on a page: bringing objects to the front and sending them back.

import { annotBounds } from './geometry';
import type { Annot } from './model';

export type StackMove = 'front' | 'forward' | 'backward' | 'back';

export const STACK_MOVES: Record<StackMove, string> = {
  front: 'Bring to front', forward: 'Bring forward', backward: 'Send backward', back: 'Send to back',
};

/** Flattened objects and white-out become part of the page itself, and form fields always sit on top. */
export const canStack = (a: Annot) => !a.flat && !a.burn && !a.field;

/**
 * Annotations from back to front, as they are shown and saved. Those the PDF engine still draws are
 * under everything added or edited here, wherever they are in the list.
 */
export const paintOrder = (annots: Annot[]) => [...annots.filter(a => a.ghost), ...annots.filter(a => !a.ghost)];

/**
 * An existing annotation as one of ours. Its box in the file has room for the outline too, so that comes off
 * or it would grow, unless the exact box is known.
 */
export function ownCopy(a: Annot): Annot {
  if (!a.ghost) return a;
  const { ghost: _g, ...own } = a;
  if (a.filed !== 'full' && (a.kind === 'rect' || a.kind === 'ellipse')) {
    const pad = a.width / 2 + 0.5, [l, b, r, t] = a.rect;
    if (r - l > pad * 2 && t - b > pad * 2) own.rect = [l + pad, b + pad, r - pad, t - pad];
  }
  return own;
}

/**
 * A copied page gives its annotations new ids, flattening uses the look as it is, and drawn and mathSvg are
 * pictures made for showing it. The rest is written next to the original, which keeps its look.
 */
const NOT_EDITS = new Set(['id', 'restacked', 'flat', 'drawn', 'mathSvg', 'name', 'hidden', 'locked', 'groups', 'binds', 'anim', 'media', 'flags', 'filed']);

/** True while an existing annotation has only changed places. Saving then moves the original instead of writing it again. */
export function onlyRestacked(a: Annot): boolean {
  const was = a.restacked;
  return !!was && (Object.keys({ ...was, ...a }) as (keyof Annot)[]).every(k => NOT_EDITS.has(k) || a[k] === was[k]);
}

/** The exact look of an annotation that only changed places. Once it is edited we draw it ourselves. */
export const originalLook = (a: Annot) => (a.drawn && onlyRestacked(a) ? a.drawn : null);

/** The chosen objects moved past the others, keeping their own order. Going down is going up in the reversed list. */
function moved(list: Annot[], ids: ReadonlySet<string>, move: StackMove, touch: (a: Annot, b: Annot) => boolean): Annot[] {
  const up = move === 'front' || move === 'forward';
  const from = up ? list : [...list].reverse();
  let at = from.length - 1;
  if (move === 'forward' || move === 'backward') {
    // A step passes the next object the chosen ones overlap, so that it shows, or just the next one.
    const chosen: Annot[] = [];
    let next = -1, near = -1;
    for (let i = 0; i < from.length && near < 0; i++) {
      if (ids.has(from[i].id)) chosen.push(from[i]);
      else if (chosen.length) {
        if (next < 0) next = i;
        if (chosen.some(c => touch(c, from[i]))) near = i;
      }
    }
    at = near < 0 ? next : near;
  }
  const passed = from.slice(0, at + 1);
  const out = [...passed.filter(a => !ids.has(a.id)), ...passed.filter(a => ids.has(a.id)), ...from.slice(at + 1)];
  return up ? out : out.reverse();
}

/**
 * The page's annotations after a move, or null when it would change nothing. The engine draws existing
 * annotations under ours, so one that must now be over something else becomes ours; the rest stay as they are.
 */
export function restack(annots: Annot[], ids: ReadonlySet<string>, move: StackMove): Annot[] | null {
  const painted = paintOrder(annots), list = painted.filter(canStack);
  const boxes = new Map(list.map(a => [a, annotBounds(a)]));
  const touch = (a: Annot, b: Annot) => {
    const p = boxes.get(a)!, q = boxes.get(b)!;
    return p[0] < q[2] && q[0] < p[2] && p[1] < q[3] && q[1] < p[3];
  };
  const kept: Annot[] = [], ours: Annot[] = [];
  for (const a of moved(list, ids, move, touch)) (a.ghost && !ids.has(a.id) && !ours.some(b => touch(a, b)) ? kept : ours).push(a);
  if ([...kept, ...ours].every((a, i) => a === list[i])) return null;

  const above = new Set(ours);
  return [
    ...painted.filter(a => a.ghost && !above.has(a)),
    ...painted.filter(a => !a.ghost && (a.flat || a.burn)),
    ...ours.map(a => {
      if (!a.ghost) return a;
      const own = ownCopy(a);
      return { ...own, restacked: own };
    }),
    ...painted.filter(a => a.field && !a.flat && !a.burn),
  ];
}
