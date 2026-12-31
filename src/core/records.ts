// What a PDF has no place for: an object's name, group, steps and connections, and the exact shape of those
// made here. It is kept as one list in the document information, which the page reader hands over with the
// file. An entry counts only while its annotation still has the type and the box it was written for.

import { cleanAnim } from './steps';
import type { ExcalidrawSource } from '../features/excalidraw';
import type { Annot, Bind, Kind, Media, Tags, Tip } from './model';
import { cleanMarks } from './marks';
import { canStack, onlyRestacked } from './stack';

type Raw = Record<string, unknown>;

/** What is written down about one object. Whether it is hidden or locked goes into the PDF's own flags. */
export interface Details extends Tags {
  excalidraw?: ExcalidrawSource;
  /** Everything about its shape. Only for objects as this app draws them. */
  full?: Partial<Annot>;
}
/** Details in a file, with the PDF type, box and date of the annotation they are about. */
export interface Entry extends Omit<Details, 'hidden' | 'locked'> { type: string; box: number[]; when?: string }
/** Details of an annotation that otherwise stays as it is in the file. ref is its pdf.js id. */
export interface GhostTag { ref: string; details: Details }
export interface Records { byRef: Map<string, Entry>; byPlace: Map<string, Entry | null> }

export const RECORDS_KEY = 'MeletiqObjects';
export const TAG_KEYS = ['name', 'hidden', 'locked', 'groups', 'binds', 'anim', 'media'] as const;

/** PDF's flags for "not shown" and "cannot be changed". */
export const HIDDEN = 2, LOCKED = 128;
const USUAL_FLAGS = 4; // Prints.
export const flagsWith = (flags: number | undefined, a: Pick<Annot, 'hidden' | 'locked'>) =>
  ((flags ?? USUAL_FLAGS) & ~(HIDDEN | LOCKED)) | (a.hidden ? HIDDEN : 0) | (a.locked ? LOCKED : 0);

// ---- Checking values. A file can say anything. ----

const isObject = (v: unknown): v is Raw => !!v && typeof v === 'object' && !Array.isArray(v);
const number = (lo: number, hi: number) => (v: unknown) => (typeof v === 'number' && v >= lo && v <= hi ? v : undefined);
const oneOf = <T extends string>(...list: T[]) => (v: unknown) => (list.includes(v as T) ? v as T : undefined);
const words = (max: number) => (v: unknown) => (typeof v === 'string' && v.length <= max ? v : undefined);
const colour = (v: unknown) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v : undefined);
const yes = (v: unknown) => (v === true ? true : undefined);
const coord = number(-1e7, 1e7);
const numbers = (v: unknown, least: number, most = 200_000) =>
  (Array.isArray(v) && v.length >= least && v.length <= most && v.every(n => coord(n) !== undefined) ? v as number[] : undefined);
const box = (v: unknown) => { const r = numbers(v, 4, 4); return r && r[0] <= r[2] && r[1] <= r[3] ? r as Annot['rect'] : undefined; };
const id = (v: unknown) => (typeof v === 'string' && /^[\w.:-]{1,80}$/.test(v) ? v : undefined);

const TIPS: Tip[] = ['triangle', 'triangle-outline', 'arrow', 'bar', 'dot', 'dot-outline', 'diamond', 'diamond-outline', 'crow'];
const tip = oneOf(...TIPS);
const ends = <T>(v: unknown, clean: (end: unknown) => T | undefined): { start?: T; end?: T } | undefined => {
  if (!isObject(v)) return undefined;
  const start = clean(v.start), end = clean(v.end);
  return start || end ? { ...(start && { start }), ...(end && { end }) } : undefined;
};
const bind = (v: unknown): Bind | undefined => {
  if (!isObject(v)) return undefined;
  const to = id(v.id), at = numbers(v.at, 2, 2), gap = number(0, 1000)(v.gap);
  return to && at?.every(n => n >= 0 && n <= 1) && gap !== undefined ? { id: to, at: at as Bind['at'], gap } : undefined;
};
const groups = (v: unknown) => {
  const list = Array.isArray(v) && v.length <= 50 ? v.filter(g => id(g)) as string[] : [];
  return list.length ? list : undefined;
};

/** How a pinned file is shown on the page. Null when it makes no sense. */
export function cleanMedia(v: unknown): Media | null {
  if (!isObject(v) || (v.kind !== 'video' && v.kind !== 'lesson')) return null;
  return { kind: v.kind, ...(v.kind === 'video' && { ...(v.autoplay === true && { autoplay: true }), ...(v.loop === true && { loop: true }), ...(v.full === true && { full: true }) }) };
}

/** Which objects each PDF type can stand for. */
const KINDS: Record<string, Kind[] | undefined> = {
  Square: ['rect'], Circle: ['ellipse'], Polygon: ['polygon', 'cloud', 'diamond'], Line: ['line', 'arrow', 'measure'], PolyLine: ['polyline', 'line', 'arrow'],
  FreeText: ['text', 'callout'], Stamp: ['math', 'image', 'stamp'], Ink: ['ink'], Text: ['note'], FileAttachment: ['attachment'],
  Highlight: ['highlight'], Underline: ['underline'], StrikeOut: ['strikeout'], Squiggly: ['squiggly'],
};

/** The parts of an object's shape that are written down, each with its check. Points of ink and text markup are exact in the PDF. */
const EXACT: { [K in keyof Annot]?: (v: unknown) => Annot[K] | undefined } = {
  kind: oneOf(...Object.values(KINDS).flatMap(k => k!)), rect: box, angle: number(-1e6, 1e6), turned: number(0, 360), round: number(0, 1e5), width: number(0, 1000), opacity: number(0, 1),
  pts: v => (Array.isArray(v) && v.length % 2 === 0 ? numbers(v, 2) : undefined), bend: v => numbers(v, 2, 2) as Annot['bend'],
  smooth: yes, heads: oneOf('none', 'start', 'end', 'both'), tips: v => ends(v, tip), dash: oneOf('dash', 'dot'),
  // The page reader never hands over the inside colour of a shape.
  fill: colour,
  fontSize: number(0.1, 5000), font: oneOf('helvetica', 'times', 'courier'), fontName: words(200), bold: yes, italic: yes,
  textColor: colour, align: oneOf('left', 'center', 'right'),
  measureUnit: words(40), measureScale: number(1e-12, 1e12), measureType: oneOf('distance', 'perimeter', 'area'),
};
/** A PDF text box says little about its text, so for those this is written down too. */
const EXACT_TEXT: typeof EXACT = { text: words(1e6), contents: words(1e6), marks: cleanMarks };

/** Shapes that are nothing without their points. */
const POINTED = new Set<unknown>(['line', 'arrow', 'measure', 'polyline', 'polygon', 'cloud', 'callout']);
const isText = (kind: unknown) => kind === 'text' || kind === 'callout';
const checksFor = (kind: unknown) => Object.entries(isText(kind) ? { ...EXACT, ...EXACT_TEXT } : EXACT) as [string, (v: unknown) => unknown][];

/** An object's exact shape, or nothing when a part it cannot do without is missing or makes no sense. */
function exact(from: object): Partial<Annot> | undefined {
  const out: Raw = {};
  for (const [key, check] of checksFor((from as Raw).kind)) { const v = check((from as Raw)[key]); if (v !== undefined) out[key] = v; }
  const whole = ['kind', 'rect', 'width', 'opacity'].every(k => out[k] !== undefined) && (!POINTED.has(out.kind) || !!out.pts);
  return whole ? out as Partial<Annot> : undefined;
}

/** The Excalidraw element an object came from. Its own values are checked by features/excalidraw.ts where they are used. */
function drawing(v: unknown): ExcalidrawSource | undefined {
  if (!isObject(v) || !numbers(v.m, 6, 6) || (v.el !== undefined && !isObject(v.el))) return undefined;
  const file = (f: unknown) => isObject(f) && typeof f.id === 'string' && typeof f.mimeType === 'string' && typeof f.dataURL === 'string' && f.dataURL.startsWith('data:');
  const rest = v.rest;
  const good = (v.of === undefined || typeof v.of === 'string') && (v.part === undefined || ['hatch', 'head-start', 'head-end', 'title'].includes(v.part as string))
    && (v.groups === undefined || (isObject(v.groups) && Object.values(v.groups).every(g => typeof g === 'string')))
    && (v.file === undefined || file(v.file))
    && (rest === undefined || (isObject(rest) && isObject(rest.appState) && isObject(rest.files) && Object.values(rest.files).every(file)
      && Array.isArray(rest.elements) && rest.elements.every(e => isObject(e) && isObject(e.el) && (e.after === null || typeof e.after === 'string'))));
  return good ? v as unknown as ExcalidrawSource : undefined;
}

// ---- Writing ----

/** Known in full from the PDF alone, so these need an entry only when something was added to them or a picture was turned. */
const PLAIN = new Set<Kind>(['highlight', 'underline', 'strikeout', 'squiggly', 'ink', 'note', 'attachment', 'image', 'stamp']);

/**
 * What to write down about each object of a page, if anything. A shape that is part of the page, or will be
 * once saved, has nothing left to hold an arrow by. unread: ids of others on the page, still only in the file.
 */
export function detailsOn(annots: Annot[], unread: string[] = []): (a: Annot) => Details | undefined {
  const there = new Set([...annots.filter(a => canStack(a) && a.kind !== 'link' && a.kind !== 'redact').map(a => a.id), ...unread]);
  const holding = new Set(annots.flatMap(a => [a.binds?.start?.id, a.binds?.end?.id]));
  return a => {
    if (!there.has(a.id)) return undefined;
    const binds = ends(a.binds, end => { const b = bind(end); return b && there.has(b.id) ? b : undefined; });
    const tags: Details = { id: a.id, name: a.name || undefined, hidden: a.hidden, locked: a.locked, groups: a.groups?.length ? a.groups : undefined, binds, anim: a.anim, media: a.media, excalidraw: a.excalidraw };
    // An annotation from another app is drawn by its own look, so its shape is not ours to describe.
    const kept = a.ghost || onlyRestacked(a), ours = !kept || a.filed === 'full';
    const added = !!a.filed || holding.has(a.id) || !!a.excalidraw || !!a.turned || (!kept && !!a.angle) || TAG_KEYS.some(k => tags[k]);
    if (!added && (kept ? flagsWith(a.flags, a) === (a.flags ?? USUAL_FLAGS) : PLAIN.has(a.kind))) return undefined;
    return { ...tags, full: ours ? exact(a) : undefined };
  };
}

/** The list as plain ASCII, ready to go between the brackets of a PDF string. */
export function writeRecords(entries: Map<string, Entry>): string {
  return JSON.stringify({ v: 1, objects: Object.fromEntries(entries) })
    .replace(/[\x7f-￿]/g, c => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)
    .replace(/[\\()]/g, '\\$&');
}

// ---- Reading ----

const MAX_SIZE = 200e6;
const place = (type: string, r: number[], when?: string | null) => `${type} ${r.map(n => Math.round(n * 10)).join(' ')} ${when ?? ''}`;

/** The list from a file, with everything in it checked. */
export function readRecords(raw: unknown): Records | undefined {
  if (typeof raw !== 'string' || raw.length > MAX_SIZE) return undefined;
  let data: unknown;
  try { data = JSON.parse(raw); } catch { return undefined; }
  if (!isObject(data) || data.v !== 1 || !isObject(data.objects)) return undefined;
  const out: Records = { byRef: new Map(), byPlace: new Map() };
  for (const [ref, e] of Object.entries(data.objects)) {
    if (!isObject(e) || !/^\d+R\d*$/.test(ref)) continue;
    const own = id(e.id), at = box(e.box), type = words(40)(e.type), when = words(80)(e.when);
    if (!own || !at || !type) continue;
    const full = isObject(e.full) ? exact(e.full) : undefined;
    const entry: Entry = {
      type, box: at, when, id: own, name: words(1e4)(e.name)?.slice(0, 500), groups: groups(e.groups), binds: ends(e.binds, bind), anim: cleanAnim(e.anim) ?? undefined, media: (type === 'FileAttachment' && cleanMedia(e.media)) || undefined,
      excalidraw: drawing(e.excalidraw), full: full && KINDS[type]?.includes(full.kind!) ? full : undefined,
    };
    out.byRef.set(ref, entry);
    const spot = place(type, at, when);
    out.byPlace.set(spot, out.byPlace.has(spot) ? null : entry);
  }
  return out.byRef.size ? out : undefined;
}

/** What the file says about an annotation. When another app has numbered everything anew, its place and date still tell. */
export function recordFor(records: Records | undefined, ref: string, type: string, rect: number[], when?: string | null): Entry | undefined {
  const e = records?.byRef.get(ref);
  if (e && e.type === type && e.box.every((n, i) => Math.abs(n - rect[i]) < 0.01)) return e;
  return records?.byPlace.get(place(type, rect, when)) ?? undefined;
}

/** Puts what the file says onto an annotation just read from it. */
export function applyRecord(a: Annot, e: Entry, when?: string | null) {
  Object.assign(a, { id: e.id, name: e.name, groups: e.groups, binds: e.binds, anim: e.anim, media: e.media ?? a.media, excalidraw: e.excalidraw, filed: 'tags' });
  // Another app dates what it changes. The PDF is then right, and the shape we wrote down is not.
  if (!e.full || (e.when ?? null) !== (when ?? null)) return;
  if ((e.full.kind === 'math') !== (a.kind === 'math')) return;
  // A picture's look is in the PDF. Only how it is turned is not, since its box there goes around the turned picture.
  if (a.kind === 'stamp' || a.kind === 'image') {
    if (e.full.angle) Object.assign(a, { rect: e.full.rect, angle: e.full.angle, filed: 'full' });
    return;
  }
  for (const [key] of checksFor(e.full.kind)) (a as unknown as Raw)[key] = (e.full as Raw)[key];
  a.filed = 'full';
}

/** The names, groups and the like of existing annotations, kept with unsaved work. */
export function ghostTags(annots: Annot[]): Record<string, Tags> {
  const say = detailsOn(annots), out: Record<string, Tags> = {};
  for (const a of annots) {
    if (!a.ghost || !a.importedFrom || !say(a)) continue;
    const { id: own, name, hidden, locked, groups: g, binds, anim, media } = a;
    out[a.importedFrom] = { id: own, name, hidden, locked, groups: g, binds, anim, media };
  }
  return out;
}
