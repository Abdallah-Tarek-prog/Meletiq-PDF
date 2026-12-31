// What the Layers panel lists for a page: its objects from front to back, with grouped ones under one heading.
// Only lists and changes are worked out here; panels.ts shows them.

import type { Annot, Kind } from '../core/model';
import { canStack, paintOrder, type StackMove } from '../core/stack';
import { retag, type Edit } from '../core/objects';
import { cleanAnim } from '../core/steps';

export const KIND_NAMES: Record<Kind, string> = {
  highlight: 'Highlight', underline: 'Underline', strikeout: 'Strikeout', squiggly: 'Squiggly', ink: 'Drawing', rect: 'Rectangle',
  ellipse: 'Ellipse', diamond: 'Diamond', line: 'Line', arrow: 'Arrow', polygon: 'Polygon', polyline: 'Polyline', cloud: 'Cloud', text: 'Text', callout: 'Callout',
  attachment: 'File', note: 'Note', stamp: 'Stamp', image: 'Image', measure: 'Measurement', redact: 'Redaction', whiteout: 'White-out', link: 'Link', math: 'Equation',
};

const ICONS: Partial<Record<Kind, string>> = {
  strikeout: 'strike', ink: 'pen', note: 'sticky', stamp: 'rubberStamp', attachment: 'attach', math: 'sigma',
};

export interface LayerRow {
  /** The object's id, or its group's. */
  key: string;
  /** Every object the row stands for. */
  ids: string[];
  group: boolean;
  depth: number;
  icon: string;
  label: string;
  hidden: boolean;
  locked: boolean;
  /** The click it appears on while presenting. */
  step: number | null;
  /** False for form fields and white-out. They are part of the page itself, so they only have a place in the list. */
  movable: boolean;
}

/** Its own name, or else the start of what it says, or else what it is. */
export function objectLabel(a: Annot): string {
  const said = a.field?.label || a.field?.name || a.attachment?.name || a.latex || a.text || a.contents || '';
  const line = said.split('\n').map(l => l.trim()).find(Boolean) ?? '';
  return a.name || (line.length > 60 ? `${line.slice(0, 59)}…` : line) || KIND_NAMES[a.kind];
}

const rowOf = (a: Annot, depth: number): LayerRow => ({
  key: a.id, ids: [a.id], group: false, depth, icon: ICONS[a.kind] ?? a.kind, label: objectLabel(a),
  hidden: !!a.hidden, locked: !!a.locked, step: cleanAnim(a.anim)?.step ?? null, movable: canStack(a),
});

/** The rows, frontmost first. closed: groups whose objects are folded away. */
export function layerRows(annots: Annot[], closed: ReadonlySet<string> = new Set()): LayerRow[] {
  const rows = (list: Annot[], level: number, depth: number): LayerRow[] => {
    const at = (a: Annot) => a.groups?.at(-1 - level);
    const done = new Set<string>();
    return list.flatMap(a => {
      const id = at(a);
      if (!id) return [rowOf(a, depth)];
      if (done.has(id)) return [];
      done.add(id);
      const members = list.filter(x => at(x) === id);
      // What is left of a group after the rest were deleted is just an object.
      if (members.length === 1) return [rowOf(a, depth)];
      const steps = new Set(members.map(x => cleanAnim(x.anim)?.step ?? null));
      const head: LayerRow = {
        key: id, ids: members.map(x => x.id), group: true, depth, icon: 'layers', label: `Group of ${members.length}`,
        hidden: members.every(x => x.hidden), locked: members.every(x => x.locked), step: steps.size === 1 ? [...steps][0] : null, movable: members.some(canStack),
      };
      return closed.has(id) ? [head] : [head, ...rows(members, level + 1, depth + 1)];
    });
  };
  return rows(paintOrder(annots).filter(a => !a.flat).reverse(), 0, 0);
}

/** The row in front of this one, or behind it, inside the same group. */
export function besideRow(rows: LayerRow[], key: string, dir: -1 | 1): LayerRow | null {
  const at = rows.findIndex(r => r.key === key), { depth } = rows[at] ?? { depth: 0 };
  for (let i = at + dir; at >= 0 && rows[i] && rows[i].depth >= depth; i += dir) if (rows[i].depth === depth) return rows[i];
  return null;
}

/** These objects with a new name, or hidden, locked or shown again. Objects already like that are left alone. */
export function changeDetails(annots: Annot[], ids: string[], details: { name?: string; hidden?: boolean; locked?: boolean }): Edit[] {
  const next = { ...details };
  if ('name' in next) next.name = next.name?.trim().slice(0, 120) || undefined;
  if ('hidden' in next) next.hidden = next.hidden || undefined;
  if ('locked' in next) next.locked = next.locked || undefined;
  const same = (a: Annot) => (Object.keys(next) as (keyof typeof next)[]).every(k => (a[k] || undefined) === next[k]);
  return retag(annots.filter(a => !same(a)), ids, next);
}

/**
 * The moves that put these objects just over some others, or under everything when over is null. One move is
 * enough unless the objects are spread around their new place, and none when they are there already.
 */
export function movesTo(annots: Annot[], ids: string[], over: string[] | null): { ids: string[]; move: StackMove }[] {
  const painted = paintOrder(annots), order = painted.filter(canStack).map(a => a.id);
  const chosen = order.filter(id => ids.includes(id)), rest = order.filter(id => !ids.includes(id));
  const under = new Set(over ? painted.slice(0, painted.findLastIndex(a => over.includes(a.id)) + 1).map(a => a.id) : []);
  const below = rest.filter(id => under.has(id)), above = rest.filter(id => !under.has(id));
  const isNow = (wanted: string[]) => { const set = new Set(wanted); return order.filter(id => set.has(id)).every((id, i) => id === wanted[i]); };
  if (!chosen.length || isNow([...below, ...chosen, ...above])) return [];
  if (isNow([...chosen, ...above])) return [{ ids: [...chosen, ...above], move: 'front' }];
  if (isNow([...below, ...chosen])) return [{ ids: [...below, ...chosen], move: 'back' }];
  return [{ ids: chosen, move: 'front' }, { ids: above, move: 'front' }];
}
