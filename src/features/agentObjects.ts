// Agent tools for several objects at once: groups, lining up, moving, scaling and animation. No window is needed.
import { toPdf, toScreen, viewportFor, type Annot, type Bind, type PageRef } from '../core/model';
import { boundsOf, canTurn, group, moveObjects, scaleObjects, snapBox, turnChosen, turnOf, ungroup, withGroups, type Edit, type Rect } from '../core/objects';
import type { Session } from '../core/session';
import { cleanAnim, EFFECTS, MAX_MS, MAX_STEP, STARTS } from '../core/steps';
import { fitMarkdown } from '../study/box';
import { ARRANGE, arranged, type Arrange } from '../view/diagram';
import { choice, COMMON, commit, flag, liveAnnots, mustFit, number, only, ownAnnot, pageArea, pageBox, pair, report, wholeNumber } from './agentDrawing';

type Args = Record<string, unknown>;

const MAX_IDS = 100;
/** How near, in points, something must come before snap pulls it into line. */
const REACH = 6;

/** The objects asked for, in that order, each with the rest of its group. Every one must be the agent's to change. */
function unitsOf(page: PageRef, value: unknown): Annot[][] {
  if (!Array.isArray(value) || !value.length || value.length > MAX_IDS) throw new Error(`annotation_ids must list 1 to ${MAX_IDS} ids.`);
  const all = liveAnnots(page), seen = new Set<string>(), units: Annot[][] = [];
  for (const id of value) {
    const member = ownAnnot(page, id).id;
    if (seen.has(member)) continue;
    const ids = withGroups(all, [member]), unit = all.filter(a => ids.has(a.id)).map(a => ownAnnot(page, a.id));
    if (unit.some(a => a.hidden)) throw new Error('One of these is hidden. Show it with update_annotation first.');
    for (const a of unit) seen.add(a.id);
    units.push(unit);
  }
  return units;
}
const idsOf =(annots: Annot[]) => annots.map(a => a.id);

function regroup(args: Args, page: PageRef): Edit[] {
  only(args, [...COMMON, 'annotation_ids', 'action']);
  const joining = choice(args.action, 'action', ['group', 'ungroup'] as const) === 'group', ids = idsOf(unitsOf(page, args.annotation_ids).flat());
  const edits = (joining ? group : ungroup)(liveAnnots(page), ids);
  if (!edits) throw new Error(joining ? 'Give at least two annotations that are not already one group.' : 'None of these is in a group.');
  return edits;
}

function align(args: Args, page: PageRef): Edit[] {
  only(args, [...COMMON, 'annotation_ids', 'align', 'relative_to']);
  const how = choice(args.align, 'align', Object.keys(ARRANGE) as Arrange[]);
  const toPage = choice(args.relative_to ?? 'selection', 'relative_to', ['selection', 'page'] as const) === 'page', chosen = unitsOf(page, args.annotation_ids).flat();
  if (!toPage) return arranged(page, chosen, how);
  if (how === 'across' || how === 'down') throw new Error('across and down space annotations within the selection, not the page.');
  // Together they go to an edge or the middle of the page as it is seen, so left is left on a turned page too.
  const vp = viewportFor(page, 1), box = boundsOf(chosen), k = how === 'left' || how === 'center' || how === 'right' ? 0 : 1;
  const sides = [toScreen(vp, box[0], box[1])[k], toScreen(vp, box[2], box[3])[k]], low = Math.min(...sides), high = Math.max(...sides), size = k ? vp.height : vp.width;
  const by = how === 'left' || how === 'top' ? -low : how === 'right' || how === 'bottom' ? size - high : (size - low - high) / 2;
  const from = toPdf(vp, 0, 0), to = toPdf(vp, k ? 0 : by, k ? by : 0);
  return Math.abs(by) < 0.001 ? [] : moveObjects(liveAnnots(page), idsOf(chosen), to[0] - from[0], to[1] - from[1]);
}

async function transform(args: Args, page: PageRef): Promise<Edit[]> {
  only(args, [...COMMON, 'annotation_ids', 'move', 'rect', 'turn', 'angle', 'snap']);
  if (['move', 'rect', 'turn', 'angle'].filter(k => args[k] !== undefined).length !== 1) throw new Error('Give one of move, rect, turn or angle.');
  const snap = args.snap !== undefined && flag(args.snap, 'snap'), all = liveAnnots(page), chosen = unitsOf(page, args.annotation_ids).flat(), box = boundsOf(chosen);
  if (args.turn !== undefined || args.angle !== undefined) {
    if (snap) throw new Error('snap goes with move. Give the exact angle instead.');
    if (!chosen.some(canTurn)) throw new Error('None of these can be turned. Notes, files, links and highlights stay upright.');
    return turnChosen(page, idsOf(chosen), args.turn !== undefined ? { by: number(args.turn, 'turn', -360, 360) } : { to: number(args.angle, 'angle', -360, 360) });
  }
  if (args.move !== undefined) {
    let [dx, dy] = pair(args.move, 'move', -14400, 14400);
    if (snap) {
      const others = all.filter(a => !chosen.includes(a) && !a.hidden && !a.flat && !a.binds).map(a => boundsOf([a]));
      const pull = snapBox([box[0] + dx, box[1] + dy, box[2] + dx, box[3] + dy], [...others, pageBox(page)], REACH);
      dx += pull.dx; dy += pull.dy;
    }
    return moveObjects(all, idsOf(chosen), dx, dy);
  }
  if (snap) throw new Error('snap goes with move. Give the exact rect instead.');
  const [l, b, r, t] = pageArea(page, args.rect), w = box[2] - box[0], h = box[3] - box[1];
  const k = Math.min(w > 0 ? (r - l) / w : Infinity, h > 0 ? (t - b) / h : Infinity);
  if (!Number.isFinite(k)) throw new Error('These have no size to scale.');
  const x = (l + r - w * k) / 2, y = (b + t - h * k) / 2, to: Rect = [x, y, x + w * k, y + h * k];
  return Promise.all(scaleObjects(all, idsOf(chosen), box, to).map(async e => (e.after.markdown ? { ...e, after: await fitMarkdown(e.after) } : e)));
}

function reveal(args: Args, page: PageRef): Edit[] {
  only(args, [...COMMON, 'annotation_ids', 'effect', 'ms', 'start', 'sequence', 'step']);
  const effect = choice(args.effect, 'effect', [...Object.keys(EFFECTS), 'none']), units = unitsOf(page, args.annotation_ids), chosen = units.flat();
  if (effect === 'none') {
    const extra = ['ms', 'start', 'sequence', 'step'].find(k => args[k] !== undefined);
    if (extra) throw new Error(`${extra} does not go with the effect none.`);
    return chosen.filter(a => a.anim).map(a => ({ before: a, after: { ...a, anim: undefined } }));
  }
  const sequence = choice(args.sequence ?? 'together', 'sequence', ['together', 'one_by_one', 'one_after_another'] as const);
  const start = choice(args.start ?? 'click', 'start', Object.keys(STARTS)), ms = args.ms === undefined ? undefined : number(args.ms, 'ms', 0, MAX_MS);
  const first = args.step === undefined
    ? Math.max(0, ...liveAnnots(page).map(a => (chosen.includes(a) ? 0 : a.anim?.step ?? 0))) + 1
    : wholeNumber(args.step, 'step', 1, MAX_STEP);
  // Members of a group share a step, except in turn: the step is what puts them in order.
  const list = sequence === 'one_after_another' ? chosen.map(a => [a]) : units;
  if (first + (sequence === 'together' ? 0 : list.length - 1) > MAX_STEP) throw new Error(`A page has at most ${MAX_STEP} steps.`);
  return list.flatMap((unit, i) => {
    const anim = cleanAnim({ effect, ms, step: sequence === 'together' ? first : first + i, start: i && sequence === 'one_after_another' ? 'after' : start })!;
    return unit.map(a => ({ before: a, after: { ...a, anim } }));
  });
}

/** What read_page tells about an object besides its look. Only what is set is there, to keep long pages short. */
export function objectDetails(page: PageRef, a: Annot) {
  const end = (b?: Bind) => b && { annotation_id: b.id, at: b.at, gap: b.gap };
  return {
    name: a.name, on_page: a.media, hidden: a.hidden, locked: a.locked, groups: a.groups, animation: a.anim, thickness: a.width || undefined, dash: a.dash,
    round: a.round, text_align: a.align, angle: turnOf(page, a) || undefined, heads: a.heads, start_tip: a.tips?.start, end_tip: a.tips?.end, bend: a.bend, smooth: a.smooth,
    start: end(a.binds?.start), end: end(a.binds?.end), excalidraw_id: a.excalidraw?.el?.id,
  };
}

const TOOLS: Record<string, (args: Args, page: PageRef) => Edit[] | Promise<Edit[]>> = {
  group_annotations: regroup, align_annotations: align, transform_annotations: transform, animate_annotations: reveal,
};
export const OBJECT_TOOLS = Object.keys(TOOLS);

/** Runs one of the tools above. check throws when access is off, or the document or page has gone. */
export async function agentObjects(name: string, args: Args, s: Session, page: PageRef, author: string, check: () => void) {
  check();
  if (!Object.hasOwn(TOOLS, name)) throw new Error(`Unknown tool: ${name}`);
  const edits = await TOOLS[name](args, page);
  check();
  if (name === 'align_annotations' || name === 'transform_annotations') for (const e of edits) mustFit(page, e.after);
  const changed = commit(s, page, edits, `Agent: ${name.replaceAll('_', ' ')}`);
  return { document_id: s.id, page: args.page, changed: changed.length > 0, annotations: changed.map(a => ({ ...report(a), groups: a.groups, animation: a.anim })), author };
}
