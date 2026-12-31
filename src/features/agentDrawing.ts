// Drawing tools for agents. Everything is checked and prepared first, then applied as one undo step.
import { headsOf, quadsBounds, remapAnnot, rotatedCorners } from '../core/geometry';
import { pointsBounds, uid, type Annot, type Kind, type PageRef, type Tip } from '../core/model';
import { BIND_GAP, canBind, routeArrow, spotOn, uprightAngle, wholeTurn, type Edit } from '../core/objects';
import type { Session } from '../core/session';
import { ownCopy, STACK_MOVES, type StackMove } from '../core/stack';
import { fitMarkdown, marksFor } from '../study/box';
import { mathBoxSize, texToSvg } from '../study/math';
import { assetFromBlob, makeImageAnnot } from './images';
import { looksToRead, readLooks } from './looks';

type Args = Record<string, unknown>;
type Rect = Annot['rect'];

const MAX_ELEMENTS = 100;
const MAX_POINTS = 500;
const MAX_IMAGE_MB = 20;
const MIN_FONT = 4, MAX_FONT = 144;
export const COMMON = ['document_id', 'page'];

const TEXT = ['text', 'rect', 'opacity', 'font_size'];
const SHAPE = ['color', 'opacity', 'thickness', 'dash'];
const LINE = [...SHAPE, 'points', 'heads', 'start_tip', 'end_tip', 'start', 'end'];
/** What an agent may set on each type. Any other type, and any other field, is refused. */
const FIELDS: Record<string, string[]> = {
  text: [...TEXT, 'color', 'fill', 'bold', 'italic', 'text_align', 'angle'],
  markdown: TEXT,
  math: [...TEXT, 'color', 'angle'],
  rect: [...SHAPE, 'rect', 'fill', 'round', 'angle'],
  ellipse: [...SHAPE, 'rect', 'fill', 'angle'],
  diamond: [...SHAPE, 'rect', 'fill', 'round', 'angle'],
  line: [...LINE, 'bend'],
  arrow: [...LINE, 'bend'],
  polyline: [...LINE, 'smooth'],
  polygon: [...SHAPE, 'points', 'fill'],
  ink: ['color', 'opacity', 'thickness', 'points'],
  highlight: ['rect', 'color', 'opacity'],
  // These two are made by add_image and add_note, and can only be updated here.
  image: ['rect', 'opacity', 'angle'],
  note: ['text', 'rect', 'color', 'opacity'],
};
const DRAWN = Object.keys(FIELDS).filter(t => t !== 'image' && t !== 'note');
const REMOVABLE = new Set([...DRAWN, 'image', 'note', 'attachment']);
/** What any drawn element may carry besides its look, and what an update may change on any annotation. */
const LABELS = ['name', 'ref', 'group'], LAYER = ['name', 'hidden', 'locked'];
const TIPS: Tip[] = ['triangle', 'triangle-outline', 'arrow', 'bar', 'dot', 'dot-outline', 'diamond', 'diamond-outline', 'crow'];

// ---- Checking what was sent ----

export const isObject = (v: unknown): v is Args => !!v && typeof v === 'object' && !Array.isArray(v);

export function only(a: Args, allowed: string[]) {
  const extra = Object.keys(a).find(k => !allowed.includes(k));
  if (extra !== undefined) throw new Error(`${extra.slice(0, 60)} is not accepted here. Use: ${allowed.join(', ')}.`);
}

/** One of a few words, such as the ways to align. */
export function choice<T extends string>(value: unknown, name: string, options: readonly T[]): T {
  if (!options.includes(value as T)) throw new Error(`${name} must be one of ${options.join(', ')}.`);
  return value as T;
}

export function text(value: unknown, name: string, max = 64000): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new Error(`${name} must be nonempty text, at most ${max} characters.`);
  // The app stores its own box data in this form, so it must not arrive as text.
  if (value.includes('<!-- pdfy:')) throw new Error(`${name} contains a marker reserved by the app.`);
  return value;
}

export function number(value: unknown, name: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) throw new Error(`${name} must be a number from ${min} to ${max}.`);
  return value;
}

export function wholeNumber(value: unknown, name: string, min: number, max: number): number {
  if (!Number.isInteger(value)) throw new Error(`${name} must be a whole number from ${min} to ${max}.`);
  return number(value, name, min, max);
}

export function pair(value: unknown, name: string, min: number, max: number): [number, number] {
  if (!Array.isArray(value) || value.length !== 2) throw new Error(`${name} must be a pair of numbers.`);
  return [number(value[0], name, min, max), number(value[1], name, min, max)];
}

export function flag(value: unknown, name: string): boolean {
  if (typeof value !== 'boolean') throw new Error(`${name} must be true or false.`);
  return value;
}

function colour(value: unknown, name: string): string {
  if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value)) throw new Error(`${name} must be a colour such as #1f3fa8.`);
  return value.toLowerCase();
}

export const pageBox = (page: PageRef) => page.crop ?? page.view;

/** An area of the page. Lines may be perfectly flat, so their area can have no height or no width. */
export function pageArea(page: PageRef, value: unknown, flat = false): Rect {
  if (!Array.isArray(value) || value.length !== 4 || !value.every(v => typeof v === 'number' && Number.isFinite(v))) throw new Error('rect must be [left, bottom, right, top] in PDF points.');
  const [l, b, r, t] = value as Rect, box = pageBox(page);
  const sized = flat ? r >= l && t >= b && (r > l || t > b) : r > l && t > b;
  if (!sized || l < box[0] || b < box[1] || r > box[2] || t > box[3]) throw new Error('rect must have positive size and fit within the page crop box.');
  return [l, b, r, t];
}

export function pagePoint(page: PageRef, value: unknown, name: string): [number, number] {
  const box = pageBox(page);
  if (!Array.isArray(value) || value.length !== 2 || !value.every(Number.isFinite) || value[0] < box[0] || value[0] > box[2] || value[1] < box[1] || value[1] > box[3]) {
    throw new Error(`${name} must be [x, y] in PDF points, within the page crop box.`);
  }
  return [value[0], value[1]];
}

function points(page: PageRef, value: unknown, type: string): number[] {
  const min = type === 'polygon' ? 3 : 2, max = type === 'line' || type === 'arrow' ? 2 : MAX_POINTS;
  if (!Array.isArray(value) || value.length < min || value.length > max) throw new Error(`points must list ${min === max ? min : `${min} to ${max}`} [x, y] pairs.`);
  const box = pageBox(page);
  for (const p of value) {
    if (!Array.isArray(p) || p.length !== 2 || !p.every(v => typeof v === 'number' && Number.isFinite(v))) throw new Error('Each point must be [x, y] in PDF points.');
    if (p[0] < box[0] || p[0] > box[2] || p[1] < box[1] || p[1] > box[3]) throw new Error('points must fit within the page crop box.');
  }
  const flat = (value as number[][]).flat(), b = pointsBounds(flat);
  if (b[0] === b[2] && b[1] === b[3]) throw new Error('points must not all be the same.');
  return flat;
}

function styles(a: Args, type: string): Partial<Annot> {
  const out: Partial<Annot> = {};
  if (a.color !== undefined) {
    out.color = colour(a.color, 'color');
    if (type === 'text') out.textColor = out.color;
  }
  if (a.fill !== undefined) out.fill = a.fill === 'none' ? null : colour(a.fill, 'fill');
  if (a.thickness !== undefined) out.width = number(a.thickness, 'thickness', 0.25, 72);
  if (a.opacity !== undefined) out.opacity = number(a.opacity, 'opacity', 0.05, 1);
  if (a.font_size !== undefined) out.fontSize = number(a.font_size, 'font_size', MIN_FONT, MAX_FONT);
  if (a.bold !== undefined) out.bold = flag(a.bold, 'bold');
  if (a.italic !== undefined) out.italic = flag(a.italic, 'italic');
  if (a.text_align !== undefined) out.align = choice(a.text_align, 'text_align', ['left', 'center', 'right'] as const);
  if (a.dash !== undefined) {
    if (a.dash !== 'solid' && a.dash !== 'dash' && a.dash !== 'dot') throw new Error('dash must be solid, dash or dot.');
    out.dash = a.dash === 'solid' ? undefined : a.dash as Annot['dash'];
  }
  if (a.heads !== undefined) out.heads = choice(a.heads, 'heads', ['none', 'start', 'end', 'both'] as const);
  if (a.smooth !== undefined) out.smooth = flag(a.smooth, 'smooth') || undefined;
  if (a.round !== undefined) out.round = number(a.round, 'round', 0, 200) || undefined;
  if (a.name !== undefined) out.name = a.name === '' ? undefined : text(a.name, 'name', 200).trim();
  if (a.hidden !== undefined) out.hidden = flag(a.hidden, 'hidden') || undefined;
  if (a.locked !== undefined) out.locked = flag(a.locked, 'locked') || undefined;
  return out;
}

// ---- Placing ----

function turned(page: PageRef, type: string, value: unknown): number {
  return wholeTurn(uprightAngle(page, type) + (value === undefined ? 0 : number(value, 'angle', -360, 360)));
}

/** The curve and arrowheads of a line. Choosing how a head looks also puts one there, unless heads says otherwise. */
function lineLook(page: PageRef, a: Annot, args: Args): Annot {
  const out = { ...a };
  if (args.bend !== undefined) out.bend = args.bend === null ? undefined : pagePoint(page, args.bend, 'bend');
  if (args.start_tip === undefined && args.end_tip === undefined) return out;
  out.tips = { ...a.tips };
  if (args.start_tip !== undefined) out.tips.start = choice(args.start_tip, 'start_tip', TIPS);
  if (args.end_tip !== undefined) out.tips.end = choice(args.end_tip, 'end_tip', TIPS);
  if (args.heads === undefined) {
    const has = headsOf(a), start = has.start || args.start_tip !== undefined, end = has.end || args.end_tip !== undefined;
    out.heads = start && end ? 'both' : start ? 'start' : 'end';
  }
  return out;
}

/** The part of the page a box covers, whichever way it is turned. */
const covered = (a: Annot) => pointsBounds(rotatedCorners(a));

/** The rect that covers an area once turned by angle, so text stays upright on rotated pages. Slight turns come on top. */
function boxIn(area: Rect, angle = 0): Rect {
  return Math.round(angle / 90) % 2 ? centred(area, area[3] - area[1], area[2] - area[0]) : area;
}

function centred(area: Rect, w: number, h: number): Rect {
  const cx = (area[0] + area[2]) / 2, cy = (area[1] + area[3]) / 2;
  return [cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2];
}

/** How many times its size a w by h shape can be drawn within an area, once turned. */
function fitScale([l, b, r, t]: Rect, angle = 0, w: number, h: number): number {
  const c = Math.abs(Math.cos((angle * Math.PI) / 180)), s = Math.abs(Math.sin((angle * Math.PI) / 180));
  return Math.min((r - l) / (w * c + h * s), (t - b) / (w * s + h * c));
}

/** The largest w by h shape that fits in the middle of an area, keeping its proportions. */
function fitInto(area: Rect, angle: number | undefined, w: number, h: number): Rect {
  const k = fitScale(area, angle, w, h);
  return centred(area, w * k, h * k);
}

/** Draws the equation again. With an area, the size drops until it fits; without, it keeps its centre. */
async function typeset(a: Annot, area?: Rect): Promise<Annot> {
  const math = await texToSvg(a.latex ?? '', a.mathDisplay !== false);
  let fontSize = a.fontSize ?? 18;
  if (area) {
    fontSize = Math.min(fontSize, fitScale(area, a.angle, math.width, math.height));
    if (fontSize < MIN_FONT) throw new Error('The equation does not fit in rect at a readable size. Give a larger rect.');
  }
  const size = mathBoxSize(math, fontSize);
  return { ...a, fontSize, mathSvg: math.svg, rect: centred(area ?? a.rect, size.w, size.h) };
}

/** Markdown and equations size themselves, so they are checked again once drawn. */
export function mustFit(page: PageRef, a: Annot) {
  const box = pageBox(page), b = a.pts ? pointsBounds(a.pts) : covered(a), slack = 0.01;
  if (b[0] < box[0] - slack || b[1] < box[1] - slack || b[2] > box[2] + slack || b[3] > box[3] + slack) {
    throw new Error('The result does not fit on the page. Move it, give a wider rect, or shorten it.');
  }
}

const quadOf = ([l, b, r, t]: Rect) => [l, t, r, t, l, b, r, b];

export const report = (a: Annot) => ({ annotation_id: a.id, type: a.markdown ? 'markdown' : a.kind, rect: a.pts ? pointsBounds(a.pts) : covered(a) });

// ---- The tools ----

async function element(page: PageRef, value: unknown, author: string): Promise<Annot> {
  if (!isObject(value)) throw new Error('Give an object with a type.');
  const type = value.type;
  if (typeof type !== 'string' || !DRAWN.includes(type)) throw new Error(`type must be one of ${DRAWN.join(', ')}.`);
  only(value, ['type', ...FIELDS[type], ...LABELS]);
  const written = type === 'text' || type === 'markdown' || type === 'math';
  const base: Annot = {
    id: uid(), kind: (type === 'markdown' ? 'text' : type) as Kind, rect: [0, 0, 0, 0], fill: null, author, created: Date.now(),
    ...(type === 'highlight' ? { color: '#ffd400', opacity: 0.55, width: 1 } : written ? { color: '#111111', opacity: 1, width: 0 } : { color: '#1f3fa8', opacity: 1, width: 1.5 }),
    ...styles(value, type),
  };
  if (FIELDS[type].includes('points')) {
    // Connected at both ends, a line gets its points from its shapes.
    if (value.points === undefined && value.start !== undefined && value.end !== undefined) return lineLook(page, base, value);
    const pts = points(page, value.points, type);
    if (type === 'ink') return { ...base, paths: [pts], rect: pointsBounds(pts) };
    return lineLook(page, { ...base, pts, rect: pointsBounds(pts) }, value);
  }
  const area = pageArea(page, value.rect);
  if (type === 'highlight') return { ...base, rect: area, quads: [quadOf(area)] };
  const angle = turned(page, type, value.angle);
  if (!written) return { ...base, rect: area, angle: angle || undefined };
  if (type === 'math') return typeset({ ...base, angle, latex: text(value.text, 'text', 4000).trim(), mathDisplay: true }, area);
  const box: Annot = { ...base, angle, rect: boxIn(area, angle), text: text(value.text, 'text'), fontSize: base.fontSize ?? 12 };
  return type === 'markdown' ? fitMarkdown({ ...box, markdown: true }) : box;
}

async function drawElements(args: Args, page: PageRef, author: string, check: () => void): Promise<Annot[]> {
  only(args, [...COMMON, 'elements']);
  const list = args.elements;
  if (!Array.isArray(list) || !list.length || list.length > MAX_ELEMENTS) throw new Error(`elements must list 1 to ${MAX_ELEMENTS} objects.`);
  const made: Annot[] = [], refs = new Map<string, Annot>(), groups = new Map<string, string>();
  const each = async (fn: (i: number) => Annot | Promise<Annot>) => {
    for (const i of list.keys()) {
      try { made[i] = await fn(i); } catch (err) { throw new Error(`Element ${i + 1}: ${(err as Error).message ?? err} Nothing was drawn.`); }
      check();
    }
  };
  await each(async i => {
    const value = list[i], a = await element(page, value, author);
    if (value.group !== undefined) {
      const label = text(value.group, 'group', 60);
      if (!groups.has(label)) groups.set(label, uid());
      a.groups = [groups.get(label)!];
    }
    if (value.ref !== undefined) {
      const ref = text(value.ref, 'ref', 60);
      if (refs.has(ref)) throw new Error(`Another element already has the ref ${ref}.`);
      refs.set(ref, a);
    }
    return a;
  });
  // Lines come second, because they may connect to shapes listed after them.
  await each(i => {
    const a = connected(page, made[i], list[i], refs);
    mustFit(page, a);
    return a;
  });
  return made;
}

async function addImage(args: Args, page: PageRef, author: string, handle: FileSystemFileHandle | undefined, check: () => void): Promise<Annot> {
  only(args, [...COMMON, 'path', 'rect', 'opacity']);
  const area = pageArea(page, args.rect), style = styles(args, 'image');
  if (!handle) throw new Error('Adding a picture from disk requires the Windows app connector.');
  const file = await handle.getFile();
  check();
  if (!file.size || file.size > MAX_IMAGE_MB * 1024 * 1024) throw new Error(`Pictures must not be empty and are limited to ${MAX_IMAGE_MB} MB.`);
  const bytes = new Uint8Array(await file.arrayBuffer());
  check();
  // The contents decide the type, because a file name can say anything.
  const starts = (...head: number[]) => head.every((b, i) => bytes[i] === b);
  const mime = starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a) ? 'image/png' : starts(0xff, 0xd8, 0xff) ? 'image/jpeg' : '';
  if (!mime) throw new Error('Only PNG and JPEG pictures can be added.');
  const asset = await assetFromBlob(new Blob([bytes], { type: mime })).catch(() => { throw new Error('That picture could not be read. It may be damaged or too large.'); });
  const a = makeImageAnnot(page, asset, 0, 0, 1, 1, author);
  return { ...a, ...style, rect: fitInto(area, a.angle, asset.width, asset.height) };
}

/** The annotations a page still has. Those removed from the file stay in the list until it is saved. */
export const liveAnnots = (page: PageRef) => page.annots.filter(a => !page.removed.includes(a.importedFrom ?? ''));

export function annotOn(page: PageRef, id: unknown): Annot {
  const key = text(id, 'annotation_id', 100), a = liveAnnots(page).find(a => a.id === key);
  if (!a) throw new Error('No annotation with that id on this page. Call read_page again.');
  return a;
}

/** An agent's own annotation that is safe to change: never a button, field, action record or flattened mark, nor a locked one. */
export function ownAnnot(page: PageRef, id: unknown, unlocking = false): Annot {
  const a = annotOn(page, id);
  if (!a.author?.startsWith('Agent: ')) throw new Error('Only annotations added by an agent can be changed.');
  if (a.field || a.flat || a.burn) throw new Error('Buttons, form fields and flattened annotations cannot be changed here.');
  if (a.kind === 'note' && a.contents?.startsWith('Page-open action: ')) throw new Error('This note records a page-open action. Use set_page_open_action to change the action.');
  if (a.locked && !unlocking) throw new Error('This annotation is locked. Unlock it with update_annotation only if the user wants it changed.');
  return a;
}

/** Attaches the ends of a line to the shapes named in start and end. refs are the other elements of a drawing being made. */
function connected(page: PageRef, line: Annot, args: Args, refs?: Map<string, Annot>): Annot {
  const binds = { ...line.binds }, shapes = refs ? [...refs.values()] : [];
  for (const side of ['start', 'end'] as const) {
    const value = args[side];
    if (value === undefined) continue;
    if (value === null && !refs) { delete binds[side]; continue; }
    if (!isObject(value)) throw new Error(`${side} must be an object with ${refs ? 'ref or ' : ''}annotation_id.`);
    only(value, ['annotation_id', ...(refs ? ['ref'] : []), 'at', 'gap']);
    if ((value.annotation_id === undefined) === (value.ref === undefined)) throw new Error(`Give ${side} ${refs ? 'either ref or annotation_id' : 'an annotation_id'}.`);
    const shape = value.ref === undefined ? annotOn(page, value.annotation_id) : refs?.get(text(value.ref, 'ref', 60));
    if (!shape) throw new Error(`No element in this call has the ref ${value.ref}.`);
    if (!canBind(shape)) throw new Error(`${side} must be a visible shape, text, equation or picture, not a ${shape.hidden ? 'hidden one' : shape.kind}.`);
    shapes.push(shape);
    binds[side] = {
      id: shape.id, at: value.at === undefined ? [0.5, 0.5] : pair(value.at, 'at', 0, 1), gap: value.gap === undefined ? BIND_GAP : number(value.gap, 'gap', 0, 72),
    };
  }
  const { start, end } = binds;
  if (!start && !end) return line.binds ? { ...line, binds: undefined } : line;
  const now = new Map([...liveAnnots(page), ...shapes].map(a => [a.id, a]));
  if (line.pts) return routeArrow({ ...line, binds }, now);
  if (start?.id === end?.id) throw new Error('Give points to connect a shape to itself.');
  const pts = [start!, end!].flatMap(b => spotOn(now.get(b.id)!, b.at));
  return routeArrow({ ...line, binds, pts, rect: pointsBounds(pts) }, now);
}

/** Applies edits as one undo step. The session moves the lines connected to them. Gives what the edited annotations became. */
export function commit(s: Session, page: PageRef, edits: Edit[], label: string): Annot[] {
  if (!edits.every(e => page.annots.includes(e.before))) throw new Error('That annotation changed while the call was running. Call read_page again.');
  if (edits.length) s.replaceMany(page, edits, label);
  const ids = new Set(edits.map(e => e.before.id));
  return page.annots.filter(a => ids.has(a.id));
}

async function updated(args: Args, page: PageRef, before: Annot): Promise<Annot> {
  const type = before.markdown ? 'markdown' : before.kind;
  if (!Object.hasOwn(FIELDS, type)) throw new Error(`A ${type} annotation cannot be updated by an agent.`);
  const allowed = [...new Set([...FIELDS[type], 'rect', ...LAYER])];
  only(args, [...COMMON, 'annotation_id', ...allowed]);
  if (!allowed.some(k => args[k] !== undefined)) throw new Error(`Give at least one change: ${allowed.join(', ')}.`);
  if (args.points !== undefined && args.rect !== undefined) throw new Error('Give points or rect, not both.');
  // Names and the like do not change the look, so an annotation from the file stays the file's own.
  if (!allowed.some(k => args[k] !== undefined && !LAYER.includes(k))) return { ...before, ...styles(args, type) };

  let after: Annot = { ...ownCopy(before), ...styles(args, type) };
  if (args.text !== undefined) {
    const body = text(args.text, 'text', type === 'math' ? 4000 : undefined);
    if (type === 'math') after.latex = body.trim();
    else if (type === 'note') after.contents = body;
    // Saving prefers contents over text, so an old copy must not stay behind.
    else after = { ...after, text: body, contents: undefined, ...marksFor(before, body) };
  }
  if (args.points !== undefined) {
    const pts = points(page, args.points, type);
    after = type === 'ink' ? { ...after, paths: [pts] } : { ...after, pts, bend: undefined };
  }
  after = lineLook(page, after, args);
  if (args.angle !== undefined) after.angle = turned(page, type, args.angle) || undefined;

  const area = args.rect === undefined ? undefined : pageArea(page, args.rect, !!before.pts);
  const reflow = !!area || args.text !== undefined || args.font_size !== undefined;
  if (type === 'math') {
    // A new area scales the equation to fill it, unless a size was asked for too.
    if (reflow) after = await typeset(area && args.font_size === undefined ? { ...after, fontSize: MAX_FONT } : after, area);
  } else if (area && type === 'image') after.rect = fitInto(area, after.angle, before.image?.width ?? 1, before.image?.height ?? 1);
  else if (area && (type === 'text' || type === 'markdown')) after.rect = boxIn(area, after.angle);
  // Mapped from the rect the agent was shown, so the points and outline follow it exactly.
  else if (area) after = remapAnnot(after, before.rect, area);
  if (type === 'markdown' && reflow) after = await fitMarkdown(after);

  if (after.pts) after.rect = pointsBounds([...after.pts, ...(after.bend ?? [])]);
  else if (after.paths) after.rect = pointsBounds(after.paths.flat());
  else if (after.quads?.length) after.rect = quadsBounds(after.quads);
  after = connected(page, after, args);
  if (area || ['points', 'angle', 'start', 'end'].some(k => args[k] !== undefined) || (reflow && (type === 'math' || type === 'markdown'))) mustFit(page, after);
  return after;
}

/** Runs one drawing tool. check throws when access is off, or the document or page has gone. */
export async function agentDrawing(name: string, args: Record<string, unknown>, s: Session, page: PageRef, author: string, files: FileSystemFileHandle[], check: () => void) {
  check();
  const where = { document_id: s.id, page: args.page };
  if (name === 'draw_elements') {
    const made = await drawElements(args, page, author, check);
    check();
    s.addAnnots(page, made, 'Agent: draw elements');
    return { ...where, annotations: made.map(report), author };
  }
  if (name === 'add_image') {
    const a = await addImage(args, page, author, files[0], check);
    check();
    mustFit(page, a);
    s.addAnnots(page, [a], 'Agent: add image');
    return { ...where, ...report(a), author };
  }
  if (name === 'update_annotation') {
    const before = ownAnnot(page, args.annotation_id, args.locked === false);
    const after = await updated(args, page, before);
    check();
    const [now] = commit(s, page, [{ before, after }], 'Agent: update annotation');
    return { ...where, ...report(now), author: now.author };
  }
  if (name === 'remove_annotation') {
    only(args, [...COMMON, 'annotation_id', 'with_group']);
    const a = ownAnnot(page, args.annotation_id), group = args.with_group !== undefined && flag(args.with_group, 'with_group') ? a.groups?.at(-1) : undefined;
    const gone = group ? liveAnnots(page).filter(m => m.groups?.at(-1) === group).map(m => ownAnnot(page, m.id)) : [a];
    for (const m of gone) if (!REMOVABLE.has(m.kind)) throw new Error(`A ${m.kind} annotation cannot be removed by an agent.`);
    if (group) s.removeMany(page, gone); else s.removeAnnot(page, a);
    return { ...where, annotation_id: a.id, removed: true, ...(group ? { annotation_ids: gone.map(m => m.id) } : {}) };
  }
  if (name === 'reorder_annotations') {
    only(args, [...COMMON, 'annotation_ids', 'move']);
    const ids = args.annotation_ids, move = args.move as StackMove;
    if (!Array.isArray(ids) || !ids.length || ids.length > MAX_ELEMENTS) throw new Error(`annotation_ids must list 1 to ${MAX_ELEMENTS} ids.`);
    if (typeof move !== 'string' || !Object.hasOwn(STACK_MOVES, move)) throw new Error(`move must be one of ${Object.keys(STACK_MOVES).join(', ')}.`);
    const chosen = () => ids.map(id => ownAnnot(page, id));
    await readLooks(s, page, looksToRead(page, chosen(), move));
    check();
    const annots = chosen();
    const changed = s.restack(page, annots, move, `Agent: ${STACK_MOVES[move].toLowerCase()}`);
    return { ...where, annotation_ids: annots.map(a => a.id), move, changed, author };
  }
  throw new Error(`Unknown tool: ${name}`);
}
