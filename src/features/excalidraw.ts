// Excalidraw drawings as objects you can edit on the page, and back again. It is all plain data: nothing in
// a drawing is run, fetched or shown from here, so the app, the connector and the tests share this file.
//
// Every object keeps the Excalidraw element it came from. Going back, an element that was not touched comes
// out exactly as it went in, and a changed one only has its changed parts written over.

import { bendHandle, ellipsePath, headsOf, polyPath, roundedPath, sampleCurve, simplify, smoothPath, throughPath, type Seg } from '../core/geometry';
import { clampRect, pointsBounds, toPdf, toScreen, uid, viewportFor, type Annot, type Bind, type FontFamily, type ImageAsset, type PageRef, type Tip } from '../core/model';
import { canBind, outlineOf, placeOn, spotOn, type End, type Rect } from '../core/objects';
import { ownCopy } from '../core/stack';
import { cleanAnim } from '../core/steps';

export type Raw = Record<string, unknown>;
/** From the drawing's own units to PDF points. */
export type Matrix = [number, number, number, number, number, number];

declare module '../core/model' {
  interface Annot {
    /** The Excalidraw element this object came from. See features/excalidraw.ts. */
    excalidraw?: ExcalidrawSource;
    /** Which side the lines of a text box line up on. Left unless this says otherwise. */
    align?: 'left' | 'center' | 'right';
  }
}

export interface ExcalidrawSource {
  /** The element as it was read. Objects that only complete another one have none. */
  el?: Raw;
  /** For those: the element they belong to, and which part of it they draw. */
  of?: string;
  part?: 'hatch' | 'title';
  /** Where the drawing was put. */
  m: Matrix;
  /** What each of the object's groups stands for: "g:" and an Excalidraw group, or one made here. */
  groups?: Record<string, string>;
  /** Ends joined to something that cannot hold an arrow here. Those joins are kept as they were. */
  loose?: End[];
  /** A picture's own file, when it had to be converted to be shown. */
  file?: SceneFile;
  /** Kept with a drawing's first object: what has no object of its own. */
  rest?: { elements: { after: string | null; el: Raw }[]; files: Record<string, SceneFile>; appState: Raw };
}

export interface SceneFile { id: string; mimeType: string; dataURL: string; created?: number }
export interface Scene { elements: Raw[]; files: Record<string, SceneFile>; appState: Raw }

export const MAX_FILE_MB = 40;
export const MAX_FIGURES = 5000;     // In one library.
export const MAX_POINTS = 100_000;   // In one drawing, where a shape without points counts as one.
export const MAX_OBJECTS = 1500;     // On a page from one drawing. The largest library figure needs about 550.
const MAX_COORD = 1_000_000;
export const MAX_TEXT = 10_000;
const PIXEL_TO_POINT = 0.75;
export const INK = '#1e1e1e';
export const TEXT_PAD = 4; // Space inside the edge of every text box.
const LINE = 1.2;         // Line height of a text box.
const TITLE_SIZE = 14;    // Letters of a frame's name, above it.
const SAME = 0.05;        // Points closer than this are the same place.

// ---- Reading values safely ----

export const isObject = (v: unknown): v is Raw => !!v && typeof v === 'object' && !Array.isArray(v);
export const ok = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= MAX_COORD;
export const num = (v: unknown, fallback: number, min: number, max: number) => (ok(v) ? Math.max(min, Math.min(max, v)) : fallback);
const words = (v: unknown): v is string => typeof v === 'string' && !!v;
const tidy = (n: number) => Math.round(n * 1000) / 1000 || 0;
const copy = <T>(v: T): T => structuredClone(v);

export function colour(value: unknown, fallback: string | null): string | null {
  if (typeof value !== 'string' || !/^(#[0-9a-f]{3,8}|[a-z]{3,24}|(rgb|hsl)a?\([\d\s.,%/]{3,40}\))$/i.test(value)) return fallback;
  return value.toLowerCase() === 'transparent' ? null : value;
}

const NAMED: Record<string, string> = {
  black: '#000000', white: '#ffffff', red: '#ff0000', green: '#008000', lime: '#00ff00', blue: '#0000ff', navy: '#000080', yellow: '#ffff00', orange: '#ffa500', gold: '#ffd700',
  purple: '#800080', violet: '#ee82ee', magenta: '#ff00ff', pink: '#ffc0cb', brown: '#a52a2a', maroon: '#800000', gray: '#808080', grey: '#808080', silver: '#c0c0c0',
  lightgray: '#d3d3d3', lightgrey: '#d3d3d3', darkgray: '#a9a9a9', darkgrey: '#a9a9a9', cyan: '#00ffff', aqua: '#00ffff', teal: '#008080', olive: '#808000',
  lightblue: '#add8e6', lightgreen: '#90ee90', darkblue: '#00008b', darkgreen: '#006400', darkred: '#8b0000', beige: '#f5f5dc', tomato: '#ff6347', salmon: '#fa8072', coral: '#ff7f50',
};

/** A colour as #rrggbb, the only kind an object on the page can have. See-through ones are mixed with white paper. */
export function solidColour(value: unknown, fallback: string | null): string | null {
  const text = colour(value, fallback)?.toLowerCase();
  if (!text) return null;
  const mix = (rgb: number[], alpha = 1) => (alpha <= 0 ? null : `#${rgb.map(c => Math.round(255 + (Math.max(0, Math.min(255, c)) - 255) * Math.min(1, alpha)).toString(16).padStart(2, '0')).join('')}`);
  if (text[0] === '#') {
    const digits = text.slice(1), full = digits.length < 5 ? [...digits].map(d => d + d).join('') : digits;
    if (full.length !== 6 && full.length !== 8) return fallback;
    const [r, g, b, a = 255] = full.match(/../g)!.map(p => parseInt(p, 16));
    return mix([r, g, b], a / 255);
  }
  const parts = [...text.matchAll(/([\d.]+)(%?)/g)].map(p => ({ n: Number(p[1]), percent: !!p[2] }));
  if (!text.includes('(')) return NAMED[text] ?? fallback;
  if (parts.length < 3 || parts.some(p => !Number.isFinite(p.n))) return fallback;
  const alpha = parts[3] ? parts[3].n / (parts[3].percent ? 100 : 1) : 1;
  if (text.startsWith('rgb')) return mix(parts.slice(0, 3).map(p => (p.percent ? p.n * 2.55 : p.n)), alpha);
  const [hue, s, l] = [parts[0].n, parts[1].n / 100, parts[2].n / 100], a = s * Math.min(l, 1 - l);
  return mix([0, 8, 4].map(n => { const k = (n + hue / 30) % 12; return 255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))); }), alpha);
}

// ---- Outlines, shared with the picture of a figure ----

/** How far a corner is rounded, for a side of this length. The rules are Excalidraw's own. */
export function cornerSize(el: Raw, side: number): number {
  const r = el.roundness;
  if (isObject(r) && r.type === 3) return Math.min(side / 4, num(r.value, 32, 0, MAX_COORD));
  return isObject(r) || el.strokeSharpness === 'round' ? side / 4 : 0;
}

const cornered = (pts: number[], cut: number) => (cut ? roundedPath(pts, cut) : polyPath(pts, true));

/** A pen stroke has one width here: the average of its pressure, or that of a quick mouse stroke. */
export function penWidth(el: Raw, width: number): number {
  const pressures = el.simulatePressure === false && Array.isArray(el.pressures) ? el.pressures.filter(ok) : [];
  const pressure = pressures.length ? num(pressures.reduce((a, b) => a + b, 0) / pressures.length, 0.5, 0, 1) : 0.15;
  return width * 8.5 * Math.sin(((0.2 + 0.6 * pressure) * Math.PI) / 2);
}

/** Excalidraw fills a line only when its ends meet. */
export const isLoop = (p: number[]) => p.length >= 6 && Math.hypot(p[p.length - 2] - p[0], p[p.length - 1] - p[1]) <= 8;

export interface Head { segs: Seg[]; fill: 'stroke' | 'white' | null }

/** The end of an arrow. back is a point just behind the tip, and room the length of the last stretch. */
function headAt(kind: string, tip: number[], back: number[], room: number, width: number): Head {
  const diamond = kind.startsWith('diamond'), foot = kind.startsWith('crowfoot') || kind.startsWith('cardinality');
  const size = Math.min(diamond ? 12 : foot ? 20 : /^(bar|dot|circle|triangle)/.test(kind) ? 15 : 30, room * (diamond ? 0.25 : 0.5));
  const dir = Math.atan2(tip[1] - back[1], tip[0] - back[0]), square = Math.PI / 2, wide = (25 * Math.PI) / 180, narrow = (20 * Math.PI) / 180;
  const at = (distance: number, turn = 0) => [tip[0] - distance * Math.cos(dir + turn), tip[1] - distance * Math.sin(dir + turn)];
  const fill = kind.endsWith('_outline') ? 'white' : 'stroke';
  if (kind.startsWith('dot') || kind.startsWith('circle')) {
    const r = Math.max(1, (size + width - 2) / 2);
    return { segs: ellipsePath([tip[0] - r, tip[1] - r, tip[0] + r, tip[1] + r]), fill };
  }
  if (kind.startsWith('triangle')) return { segs: polyPath([...tip, ...at(size, wide), ...at(size, -wide)], true), fill };
  if (diamond) return { segs: polyPath([...tip, ...at(size, wide), ...at(size * 2), ...at(size, -wide)], true), fill };
  if (kind === 'bar' || (foot && kind.endsWith('_one'))) return { segs: polyPath([...at(size, square), ...at(size, -square)], false), fill: null };
  if (foot) return { segs: polyPath([...at(size / 2, square), ...at(size), ...at(size / 2, -square)], false), fill: null };
  return { segs: polyPath([...at(size, narrow), ...tip, ...at(size, -narrow)], false), fill: null };
}

const headKind = (el: Raw, end: End) => {
  const kind = el[`${end}Arrowhead`];
  return kind === undefined && el.type === 'arrow' && end === 'end' ? 'arrow' : words(kind) ? kind : null;
};

/** The heads of a line or arrow. They follow the last stretch of a curve, about a third of the way back from its end. */
export function headsOnLine(el: Raw, { type, pts, segs, curved }: Form, width: number): Head[] {
  if (type !== 'line' && type !== 'arrow') return [];
  const path = sampleCurve(segs), m = path.length, n = pts.length, step = curved ? 10 : 2, start = headKind(el, 'start'), end = headKind(el, 'end');
  return [
    ...(start ? [headAt(start, path.slice(0, 2), path.slice(step, step + 2), Math.hypot(pts[2] - pts[0], pts[3] - pts[1]), width)] : []),
    ...(end ? [headAt(end, path.slice(m - 2), path.slice(m - 2 - step, m - step), Math.hypot(pts[n - 2] - pts[n - 4], pts[n - 1] - pts[n - 3]), width)] : []),
  ];
}

/** Excalidraw's arrowheads as ours. Database ones that count come out as the nearest of these. */
const TIP_OF: Record<string, Tip> = {
  arrow: 'arrow', bar: 'bar', dot: 'dot', circle: 'dot', circle_outline: 'dot-outline', triangle: 'triangle', triangle_outline: 'triangle-outline', diamond: 'diamond', diamond_outline: 'diamond-outline',
  crowfoot_many: 'crow', cardinality_many: 'crow', crowfoot_one_or_many: 'crow', cardinality_one_or_many: 'crow', cardinality_zero_or_many: 'crow',
  crowfoot_one: 'bar', cardinality_one: 'bar', cardinality_exactly_one: 'bar', cardinality_zero_or_one: 'bar',
};
const HEAD_OF: Record<Tip, string> = {
  triangle: 'triangle', 'triangle-outline': 'triangle_outline', arrow: 'arrow', bar: 'bar', dot: 'circle', 'dot-outline': 'circle_outline', diamond: 'diamond', 'diamond-outline': 'diamond_outline', crow: 'crowfoot_many',
};
/** Those that look the same in both. */
const SAME_HEADS = new Set([...Object.values(HEAD_OF), 'dot']);
const ENDS: End[] = ['start', 'end'];
/** The look of one end of a line, or null when it has no head. */
const tipAt = (a: Annot, end: End): Tip | null => (headsOf(a)[end] ? a.tips?.[end] ?? 'triangle' : null);
const arrowheads = (a: Annot): Raw => Object.fromEntries(ENDS.map(end => { const tip = tipAt(a, end); return [`${end}Arrowhead`, tip && HEAD_OF[tip]]; }));

// ---- One element, checked ----

/** Boxes with a line and a fill of their own. */
const DRAWN_BOXES = new Set(['rectangle', 'diamond', 'ellipse']);
const BOXES = new Set([...DRAWN_BOXES, 'text', 'image', 'frame', 'magicframe', 'embeddable', 'iframe']);
const PATHS = new Set(['line', 'arrow', 'freedraw']);
const FRAMES = new Set(['frame', 'magicframe']);
const typeOf = (el: Raw) => (el.type === 'draw' ? 'line' : el.type as string);

export interface Form {
  type: string;
  /** In the drawing's own units, before it is turned about its middle. */
  segs: Seg[];
  pts: number[];
  box: Rect;
  centre: [number, number];
  angle: number;
  /** How much of each corner is rounded off. */
  round: number;
  /** Its outline once turned, as a list of points. */
  outline: number[];
  stroke: string | null;
  fill: string | null;
  width: number;
  curved: boolean;
}

const turned = (list: number[], [cx, cy]: number[], angle: number) => {
  if (!angle) return list;
  const c = Math.cos(angle), s = Math.sin(angle), out: number[] = [];
  for (let i = 0; i + 1 < list.length; i += 2) out.push(cx + (list[i] - cx) * c - (list[i + 1] - cy) * s, cy + (list[i] - cx) * s + (list[i + 1] - cy) * c);
  return out;
};

/** Reads one shape. Damaged ones and types not known here give null. */
export function formOf(el: Raw): Form | null {
  const type = typeOf(el), { x, y, width: w, height: ht } = el;
  if (!ok(x) || !ok(y)) return null;
  const stroke = solidColour(el.strokeColor, INK), angle = num(el.angle, 0, -1000, 1000), width = num(el.strokeWidth, 1, 0, 200);
  let segs: Seg[], pts: number[] = [], fill = solidColour(el.backgroundColor, null), curved = false, round = 0, box: Rect | undefined;
  if (BOXES.has(type)) {
    if (!ok(w) || !ok(ht)) return null;
    box = clampRect([x, y, x + w, y + ht]);
    const [x0, y0, x1, y1] = box, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    if (type === 'ellipse') segs = ellipsePath(box);
    else if (type === 'diamond') { round = cornerSize(el, Math.hypot(x1 - x0, y1 - y0) / 2); segs = cornered([cx, y0, x1, cy, cx, y1, x0, cy], round); }
    else { round = type === 'rectangle' ? cornerSize(el, Math.min(x1 - x0, y1 - y0)) : 0; segs = cornered([x0, y0, x1, y0, x1, y1, x0, y1], round); }
    if (!DRAWN_BOXES.has(type)) fill = null;
  } else if (PATHS.has(type)) {
    const list: unknown[] = Array.isArray(el.points) ? el.points : [];
    if (!list.length || !list.every(p => Array.isArray(p) && ok(p[0]) && ok(p[1]))) return null;
    pts = (list as number[][]).flatMap(p => [x + p[0], y + p[1]]);
    if (type !== 'freedraw' && pts.length < 4) return null;
    curved = type !== 'freedraw' && pts.length >= 6 && el.elbowed !== true && (isObject(el.roundness) || el.strokeSharpness === 'round');
    segs = type === 'freedraw' ? smoothPath(pts) : curved ? throughPath(pts) : polyPath(pts, false);
    if (type === 'arrow' || !isLoop(pts)) fill = null;
  } else return null;
  const path = sampleCurve(segs);
  box ??= pointsBounds(path);
  const centre: [number, number] = [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2];
  return { type, segs, pts, box, centre, angle, round, outline: turned(path, centre, angle), stroke, fill, curved, width: type === 'freedraw' ? penWidth(el, width) : width };
}

export const showsNothing = (el: Raw, f: Form) =>
  f.type === 'text' ? !f.stroke || !words(el.text) || !el.text.trim() : PATHS.has(f.type) || DRAWN_BOXES.has(f.type) ? !f.fill && !(f.stroke && f.width) : false;

/** The area a shape covers with its line and arrowheads, in the drawing's own units. */
export function areaOf(el: Raw, f: Form, width = f.width): Rect {
  const more = FRAMES.has(f.type) ? [f.box[0], f.box[1] - TITLE_SIZE * 1.6] : headsOnLine(el, f, width).flatMap(head => sampleCurve(head.segs));
  return pointsBounds([...f.outline, ...turned(more, f.centre, f.angle)], f.type === 'text' ? 1 : f.type === 'image' ? 0 : width / 2);
}
const areaOfAll = (list: { el: Raw; f: Form }[]) => pointsBounds(list.flatMap(({ el, f }) => areaOf(el, f)), 2);

// ---- Files ----

export interface LibraryItem { id: string; name: string; elements: unknown; raw: unknown }

/** The figures of a library file. Version 1 lists their shapes directly; version 2 wraps each list. */
export function libraryItems(data: unknown): LibraryItem[] {
  const items = isObject(data) ? data.libraryItems ?? data.library : null;
  if (!Array.isArray(items) || items.length > MAX_FIGURES) throw new Error('That figure library is damaged.');
  return items.map(raw => ({ id: isObject(raw) && words(raw.id) ? raw.id : newId(), name: isObject(raw) && words(raw.name) ? raw.name.trim().slice(0, 200) : '', elements: isObject(raw) ? raw.elements : raw, raw }));
}

/** A name for a figure that has none: its own words. */
export const figureName = (item: LibraryItem) => item.name || (Array.isArray(item.elements) ? item.elements : []).filter(isObject)
  .filter(e => e.type === 'text' && words(e.text)).map(e => e.text).join(' ').replace(/\s+/g, ' ').trim().slice(0, 120);

export type ExcalidrawData = { kind: 'scene'; scene: Scene } | { kind: 'library'; data: Raw };

/** True for text copied in Excalidraw, or the contents of one of its files. */
export const looksLikeExcalidraw = (text: string) => /^\s*\{/.test(text) && /"type"\s*:\s*"excalidraw(lib|\/clipboard)?"/.test(text.slice(0, 500));

/** Reads a drawing, a library, what Excalidraw puts on the clipboard, or just a list of elements. */
export function readExcalidraw(data: unknown): ExcalidrawData {
  if (typeof data === 'string') {
    if (data.length > MAX_FILE_MB * 1024 * 1024) throw new Error(`Excalidraw files are limited to ${MAX_FILE_MB} MB.`);
    try { data = JSON.parse(data); } catch { throw new Error('That is not an Excalidraw drawing or library.'); }
  }
  if (isObject(data) && (Array.isArray(data.libraryItems) || Array.isArray(data.library))) return { kind: 'library', data };
  const elements = Array.isArray(data) ? data : isObject(data) ? data.elements : null;
  if (!Array.isArray(elements)) throw new Error('That is not an Excalidraw drawing or library.');
  const files = isObject(data) && isObject(data.files) ? data.files : {}, state = isObject(data) ? data.appState : null;
  return { kind: 'scene', scene: {
    elements: elements.filter((el): el is Raw => isObject(el) && el.isDeleted !== true),
    files: Object.fromEntries(Object.entries(files).filter((e): e is [string, SceneFile & Raw] => isObject(e[1]) && words(e[1].dataURL) && words(e[1].mimeType))),
    appState: isObject(state) ? state : {},
  } };
}

export function readScene(data: unknown): Scene {
  const read = readExcalidraw(data);
  if (read.kind === 'library') throw new Error('That is a library with several figures, not one drawing.');
  return read.scene;
}

const SOURCE = 'https://excalidraw.com';
/** The contents of an .excalidraw file. */
export const sceneFile = ({ elements, files, appState }: Scene) => ({ type: 'excalidraw', version: 2, source: SOURCE, elements, appState: { gridSize: null, viewBackgroundColor: '#ffffff', ...appState }, files });
/** A figure to put in a library. Excalidraw's own libraries have no place for pictures, so files is an extra that only this app reads. */
export interface LibraryEntry { id?: string; name: string; elements: unknown[]; created?: number; files?: Scene['files'] }
/** The contents of an .excalidrawlib file. */
export const libraryFile = (items: LibraryEntry[]) => ({
  type: 'excalidrawlib', version: 2, source: SOURCE,
  libraryItems: items.map(i => ({
    status: 'unpublished', elements: i.elements, id: i.id ?? newId(), created: i.created ?? Date.now(), name: i.name, ...(i.files && Object.keys(i.files).length ? { files: i.files } : {}),
  })),
});

// ---- Pictures inside a drawing ----

function bytesOf(file: SceneFile | undefined): Uint8Array<ArrayBuffer> | null {
  const body = file && /^data:image\/[\w.+-]+(?:;[\w=-]+)*;base64,([A-Za-z0-9+/=\s]+)$/.exec(file.dataURL)?.[1];
  try { return body ? Uint8Array.from(atob(body), c => c.charCodeAt(0)) : null; } catch { return null; }
}

/** PNG and JPEG say how large they are near their start, so they need no window to be read. */
function plainPicture(bytes: Uint8Array<ArrayBuffer>): ImageAsset | null {
  const v = new DataView(bytes.buffer), size = bytes.length;
  let type = '', width = 0, height = 0;
  if (size > 24 && v.getUint32(0) === 0x89504e47) { type = 'image/png'; width = v.getUint32(16); height = v.getUint32(20); }
  else if (size > 4 && v.getUint16(0) === 0xffd8) {
    for (let i = 2; i + 9 < size && bytes[i] === 0xff;) {
      const mark = bytes[i + 1];
      if (mark >= 0xc0 && mark <= 0xcf && mark !== 0xc4 && mark !== 0xc8 && mark !== 0xcc) { type = 'image/jpeg'; height = v.getUint16(i + 5); width = v.getUint16(i + 7); break; }
      i += 2 + v.getUint16(i + 2);
    }
  }
  if (!width || !height) return null;
  const blob = new Blob([bytes], { type });
  return { blob, original: blob, width, height, theme: 'original', style: 'neutral', keepPhotos: true };
}

async function dataUrl(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let text = '';
  for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return `data:${blob.type || 'image/png'};base64,${btoa(text)}`;
}

// ---- Words ----

/** Letter widths of Helvetica and Arial, in thousandths of the text size, from the space to the tilde. */
const WIDTHS = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
  1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
  333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];

/** How wide a line of text is at size 1. Letters outside plain Latin are taken as wide rather than narrow. */
function lineWidth(text: string, font: FontFamily = 'helvetica'): number {
  let sum = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0)!, own = code < 127 && code >= 32;
    sum += font === 'courier' && code < 0x1100 ? 0.6 : own ? WIDTHS[code - 32] / 1000 : code < 0x1100 ? 0.62 : 1.05;
  }
  return sum;
}

const linesOf = (text: unknown) => String(text ?? '').slice(0, MAX_TEXT).split(/\r?\n/);
/** Excalidraw's code fonts are 3 and 8. Its handwriting and the rest become Helvetica, which every PDF app has. */
const fontFor = (family: unknown): FontFamily => (family === 3 || family === 8 ? 'courier' : 'helvetica');
const lineHeight = (el: Raw) => num(el.lineHeight, 1.25, 0.5, 4);
function textSize(text: string, size: number, el: Raw): { width: number; height: number } {
  const lines = linesOf(text), font = fontFor(el.fontFamily);
  return { width: tidy(Math.max(...lines.map(l => lineWidth(l, font))) * size), height: tidy(lines.length * size * lineHeight(el)) };
}

/** Breaks words into lines no wider than this. A longer word keeps a line of its own. */
function wrap(text: string, width: number, size: number, font: FontFamily): string {
  return linesOf(text).map(line => {
    let out = '', now = '';
    for (const word of line.split(' ')) {
      const next = now ? `${now} ${word}` : word;
      if (now && lineWidth(next, font) * size > width) { out += `${now}\n`; now = word; } else now = next;
    }
    return out + now;
  }).join('\n');
}

// ---- From elements to objects ----

interface Place { m: Matrix; k: number; turn: number }
const placeOf = (m: Matrix): Place => ({ m, k: Math.hypot(m[0], m[1]), turn: (Math.atan2(m[1], m[0]) * 180) / Math.PI });
const apply = (m: Matrix, x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
const applyAll = (m: Matrix, list: number[]) => { const out: number[] = []; for (let i = 0; i + 1 < list.length; i += 2) out.push(...apply(m, list[i], list[i + 1]).map(tidy)); return out; };
function inverse([a, b, c, d, e, f]: Matrix): Matrix {
  const det = a * d - b * c;
  return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
}
const quarter = (deg: number) => { const d = ((deg % 360) + 360) % 360; return Math.abs(d - 360) < 0.005 ? 0 : tidy(d); };
const degrees = (rad: number) => (rad * 180) / Math.PI;
const near = (a: number, b: number, tol = SAME) => Math.abs(a - b) <= tol;
const nearAll = (a: number[] | undefined, b: number[] | undefined, tol = SAME) => (a?.length ?? 0) === (b?.length ?? 0) && (a ?? []).every((v, i) => near(v, b![i], tol));

export interface Where { area?: Rect; point?: [number, number] }

/**
 * Where a drawing goes: filling an area of the page in proportion, or at a readable size around a point,
 * which is the middle of the page unless given. In points from the top left of the page as it is seen.
 */
export function fitOnPage(page: PageRef, width: number, height: number, where: Where = {}): { k: number; left: number; top: number } {
  const vp = viewportFor(page, 1);
  let k: number, cx = vp.width / 2, cy = vp.height / 2;
  if (where.area) {
    const a = toScreen(vp, where.area[0], where.area[1]), b = toScreen(vp, where.area[2], where.area[3]);
    k = Math.min(Math.abs(b[0] - a[0]) / width, Math.abs(b[1] - a[1]) / height);
    cx = (a[0] + b[0]) / 2; cy = (a[1] + b[1]) / 2;
  } else {
    // Its own size, but at least a quarter of the page across and never more than about half of it.
    const least = (Math.min(vp.width, vp.height) * 0.25) / Math.max(width, height);
    k = Math.min(Math.max(PIXEL_TO_POINT, least), (vp.width * 0.6) / width, (vp.height * 0.5) / height);
    if (where.point) [cx, cy] = toScreen(vp, ...where.point);
  }
  return { k, left: Math.max(0, Math.min(cx - (width * k) / 2, vp.width - width * k)), top: Math.max(0, Math.min(cy - (height * k) / 2, vp.height - height * k)) };
}

/** Puts a drawing on the page upright, however the page is turned. */
function matrixFor(page: PageRef, box: Rect, where?: Where): Matrix {
  const { k, left, top } = fitOnPage(page, box[2] - box[0], box[3] - box[1], where), vp = viewportFor(page, 1);
  const o = toPdf(vp, left, top), x = toPdf(vp, left + k, top), y = toPdf(vp, left, top + k);
  const [a, b, c, d] = [x[0] - o[0], x[1] - o[1], y[0] - o[0], y[1] - o[1]];
  return [a, b, c, d, o[0] - a * box[0] - c * box[1], o[1] - b * box[0] - d * box[1]];
}

interface Shapes { under: Annot[]; main: Annot; over: Annot[] }
interface Look { asset?: ImageAsset; onArrow?: boolean; paper?: string }

/** A box in the middle of c, turned by angle. Shapes that look the same after a quarter turn lie flat instead. */
function boxAt(c: number[], w: number, h: number, angle: number, folds: boolean): Pick<Annot, 'rect' | 'angle'> {
  if (folds && near(angle % 90, 0, 0.01)) { if (near(angle % 180, 90, 0.01)) [w, h] = [h, w]; angle = 0; }
  return { rect: [c[0] - w / 2, c[1] - h / 2, c[0] + w / 2, c[1] + h / 2].map(tidy) as Rect, angle: folds && !angle ? undefined : angle };
}

/** The sloping lines of a hatched fill, cut to the shape. */
function hatchLines(outline: number[], gap: number, slope: number): number[][] {
  const flat = turned(outline, [0, 0], -slope), b = pointsBounds(flat), out: number[][] = [], n = flat.length;
  for (let y = b[1] + gap / 2; y < b[3] && out.length < 2000; y += gap) {
    const cuts: number[] = [];
    for (let i = 0; i < n; i += 2) {
      const x0 = flat[i], y0 = flat[i + 1], x1 = flat[(i + 2) % n], y1 = flat[(i + 3) % n];
      if (y0 <= y !== y1 <= y) cuts.push(x0 + ((y - y0) / (y1 - y0)) * (x1 - x0));
    }
    cuts.sort((p, q) => p - q);
    for (let i = 0; i + 1 < cuts.length; i += 2) if (cuts[i + 1] - cuts[i] > 0.1) out.push(turned([cuts[i], y, cuts[i + 1], y], [0, 0], slope));
  }
  return out;
}

/** The objects that draw one element: usually one, with extra ones for hatching and a frame's name. */
function shapesOf(el: Raw, f: Form, { m, k, turn }: Place, look: Look = {}): Shapes {
  const opacity = num(el.opacity, 100, 0, 100) / 100, locked = el.locked === true || undefined;
  const blank: Annot = {
    id: uid(), kind: 'rect', rect: [0, 0, 0, 0], color: f.stroke ?? '#000000', opacity, width: f.stroke ? f.width * k : 0, fill: f.fill, locked,
    dash: el.strokeStyle === 'dashed' ? 'dash' : el.strokeStyle === 'dotted' ? 'dot' : undefined,
    angle: undefined, round: f.round * k || undefined, pts: undefined, paths: undefined, bend: undefined, smooth: undefined, heads: undefined, tips: undefined,
  };
  const path = (pts: number[], more: Partial<Annot>): Annot => ({ ...blank, ...more, pts, rect: pointsBounds(pts) });
  const under: Annot[] = [], over: Annot[] = [];
  const middle = apply(m, ...f.centre), w = f.box[2] - f.box[0], ht = f.box[3] - f.box[1], angle = quarter(turn - degrees(f.angle));
  const done = (main: Annot): Shapes => {
    if (main.fill && ['hachure', 'cross-hatch', 'zigzag'].includes(el.fillStyle as string)) {
      const line = num(el.strokeWidth, 1, 0, 200), gap = Math.max(line * 4, 2, Math.hypot(w, ht) / 400), slope = (-41 * Math.PI) / 180;
      const lines = [slope, ...(el.fillStyle === 'cross-hatch' ? [slope + Math.PI / 2] : [])].flatMap(s => hatchLines(f.outline, gap, s)).map(l => applyAll(m, l));
      if (lines.length) under.push({ ...blank, id: uid(), kind: 'ink', color: main.fill, fill: null, round: undefined, width: Math.max(line / 2, 0.5) * k, dash: undefined, paths: lines, rect: pointsBounds(lines.flat()) });
      main.fill = null;
    }
    return { under, main, over };
  };

  if (f.type === 'text') return { under, over, main: textObject(el, f, blank, middle, w * k, angle, k, look) };
  if (f.type === 'image' && look.asset) return { under, over, main: { ...blank, kind: 'image', image: look.asset, color: '#000000', width: 0, dash: undefined, ...boxAt(middle, w * k, ht * k, angle, false) } };
  if (BOXES.has(f.type)) {
    const main: Annot = { ...blank, ...boxAt(middle, w * k, ht * k, angle, true) };
    if (DRAWN_BOXES.has(f.type)) return done({ ...main, kind: f.type === 'rectangle' ? 'rect' : f.type as 'ellipse' | 'diamond' });
    // Frames, and pictures and web pages that cannot be shown, are an outline with a name.
    Object.assign(main, { color: '#999999', width: (FRAMES.has(f.type) ? 2 : 1) * k, dash: FRAMES.has(f.type) ? undefined : 'dash', round: FRAMES.has(f.type) ? 8 * k : undefined });
    main.name = (words(el.name) && el.name.slice(0, 200)) || (FRAMES.has(f.type) ? 'Frame' : f.type === 'image' ? 'Missing picture' : 'Web page');
    const size = TITLE_SIZE, title = { type: 'text', text: main.name, fontSize: size, width: lineWidth(main.name) * size, height: size * 1.25, x: f.box[0], y: f.box[1] - size * 1.6, strokeColor: '#999999' };
    if (!angle || !f.angle) over.push(shapesOf(title, formOf(title)!, { m, k, turn }).main);
    return { under, main, over };
  }

  const pts = applyAll(m, turned(f.pts, f.centre, f.angle));
  if (f.type === 'freedraw') {
    if (f.fill) return done(path(simplify(applyAll(m, f.outline), 0.05), { kind: 'polygon' }));
    const line = simplify(pts, 0.1);
    return { under, over, main: { ...blank, kind: 'ink', paths: [line], rect: pointsBounds(line) } };
  }
  const tips: Annot['tips'] = {};
  for (const end of ENDS) { const kind = headKind(el, end); if (kind) tips[end] = TIP_OF[kind] ?? 'arrow'; }
  const headed = !!(tips.start || tips.end);
  if (isLoop(f.pts) && f.type === 'line' && (f.fill || (!f.curved && !headed))) {
    const ring = f.curved ? simplify(applyAll(m, f.outline), 0.05) : pts, n = ring.length;
    const again = n > 6 && Math.hypot(ring[n - 2] - ring[0], ring[n - 1] - ring[1]) < SAME;
    return done(path(again ? ring.slice(0, -2) : ring, { kind: 'polygon' }));
  }
  const kind = pts.length > 4 ? 'polyline' : f.type === 'arrow' ? 'arrow' : 'line';
  return { under, over, main: path(pts, {
    kind, fill: null, smooth: f.curved || undefined, tips: headed ? tips : undefined,
    heads: headed ? (tips.start && tips.end ? 'both' : tips.start ? 'start' : 'end') : kind === 'arrow' ? 'none' : undefined,
  }) };
}

/** Words in a box just large enough for them, placed so that they sit where Excalidraw has them. */
function textObject(el: Raw, f: Form, blank: Annot, middle: number[], width: number, angle: number, k: number, { onArrow, paper }: Look): Annot {
  const lines = linesOf(el.text), font = fontFor(el.fontFamily), widest = Math.max(...lines.map(l => lineWidth(l, font)));
  // Helvetica may be wider than the handwriting was, so the words shrink to fit their place.
  const size = num(el.fontSize, 20, 1, 2000) * k, fontSize = width > 0 && widest * size > width ? Math.max(width / widest, size * 0.6) : size;
  const w = widest * fontSize + TEXT_PAD * 2 + 1, ht = lines.length * fontSize * LINE + TEXT_PAD * 2 + 0.02;
  const align = el.textAlign === 'center' || el.textAlign === 'right' ? el.textAlign : 'left';
  const aside = align === 'center' ? 0 : (width / 2 + TEXT_PAD - w / 2) * (align === 'right' ? 1 : -1), rad = (angle * Math.PI) / 180;
  return {
    ...blank, kind: 'text', text: lines.join('\n'), font, fontSize: tidy(fontSize), textColor: blank.color, width: 0, dash: undefined, align,
    // An arrow is broken where its label sits, so the words stay readable.
    fill: onArrow ? paper ?? '#ffffff' : null,
    ...boxAt([middle[0] + aside * Math.cos(rad), middle[1] + aside * Math.sin(rad)], w, ht, angle, false),
  };
}

/** Counts of what could not be shown exactly, in words for the person or agent who asked. */
class Notes {
  private list = new Map<string, number>();
  add(note: string) { this.list.set(note, (this.list.get(note) ?? 0) + 1); }
  get all() { return [...this.list].map(([note, count]) => ({ note, count })); }
}
export interface Note { note: string; count: number }

export interface NativeOptions {
  where?: Where;
  /** Put the drawing exactly here instead, as when part of it is edited. */
  m?: Matrix;
  author?: string;
  /** False leaves loose shapes loose. Otherwise a drawing of several is one group, so it moves as one. */
  group?: boolean;
  /** Turns pictures other than PNG and JPEG into ones a PDF can hold. Only the app's window can. */
  decode?: (blob: Blob) => Promise<ImageAsset>;
}
export interface NativeDrawing { annots: Annot[]; notes: Note[]; m: Matrix }

/** How a shape holds an arrow whose tip is at (x, y): at the nearest spot of its outline, so the arrow stays right there. */
function holdAt(shape: Annot, x: number, y: number): Bind | null {
  const line = outlineOf(shape), n = line.length;
  let best = Infinity, spot = [x, y], within = false;
  for (let i = 0; i < n; i += 2) {
    const ax = line[i], ay = line[i + 1], dx = line[(i + 2) % n] - ax, dy = line[(i + 3) % n] - ay;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1))), p = [ax + t * dx, ay + t * dy], d = Math.hypot(p[0] - x, p[1] - y);
    if (d < best) { best = d; spot = p; }
    if (ay > y !== ay + dy > y && x < ax + ((y - ay) / dy) * dx) within = !within;
  }
  // A gap starts at the outer edge of the shape's line. A tip that is well inside cannot be held where it is.
  const gap = (within ? -best : best) - shape.width / 2;
  return gap < -shape.width - 1 ? null : { id: shape.id, at: placeOn(shape, spot[0], spot[1]), gap: tidy(Math.max(0, gap)) };
}

const CUSTOM = 'meletiq';
/** What Excalidraw has no place for travels in the element's own customData, which it keeps. */
function ownDetails(el: Raw): Partial<Annot> {
  const d = isObject(el.customData) ? el.customData[CUSTOM] : null;
  if (!isObject(d)) return {};
  const anim = cleanAnim(d.anim);
  return { ...(words(d.name) ? { name: d.name.slice(0, 200) } : {}), ...(d.hidden === true ? { hidden: true, opacity: num(d.opacity, 1, 0, 1) } : {}), ...(anim ? { anim } : {}) };
}

/** Turns a drawing into objects on a page, each one still knowing the element it came from. */
export async function toNative(page: PageRef, scene: Scene, options: NativeOptions = {}): Promise<NativeDrawing> {
  const { elements, files } = scene, notes = new Notes();
  if (elements.reduce((n, el) => n + (Array.isArray(el.points) ? el.points.length : 1), 0) > MAX_POINTS) throw new Error('This figure is too detailed to draw.');
  const drawn: { el: Raw; f: Form }[] = [], rest: { after: string | null; el: Raw }[] = [];
  const keep = (el: Raw, note: string) => { notes.add(note); rest.push({ after: (drawn.at(-1)?.el.id as string) ?? null, el }); };
  for (const el of elements) {
    if (el.isDeleted === true) continue;
    const f = formOf(el);
    if (!f) keep(el, BOXES.has(typeOf(el)) || PATHS.has(typeOf(el)) ? 'Damaged shape: not shown, but kept.' : `Unknown shape type “${String(el.type).slice(0, 40)}”: not shown, but kept.`);
    else if (showsNothing(el, f)) keep(el, 'Invisible shape: not shown, but kept.');
    else drawn.push({ el, f });
  }
  if (!drawn.length) throw new Error('This figure has nothing that can be drawn.');
  const m = options.m ?? matrixFor(page, areaOfAll(drawn), options.where), place = placeOf(m);

  const byId = new Map<string, Raw>();
  for (const { el } of drawn) if (words(el.id) && !byId.has(el.id)) byId.set(el.id, el);
  const has = (id: unknown): id is string => typeof id === 'string' && byId.has(id);
  const labelled = new Set(drawn.filter(({ el }) => el.type === 'text' && has(el.containerId)).map(({ el }) => el.containerId));

  // Each group gets a new id, so the same figure can be added twice.
  const made = new Map<string, string>();
  const group = (key: string) => { let id = made.get(key); if (!id) { id = uid(); made.set(key, id); } return id; };
  const annots: Annot[] = [], byElement = new Map<string, Annot>(), used = new Set<string>();
  for (const { el, f } of drawn) {
    const file = f.type === 'image' && words(el.fileId) ? files[el.fileId] : undefined;
    let asset: ImageAsset | undefined, original: SceneFile | undefined;
    if (f.type === 'image') {
      const bytes = bytesOf(file);
      asset = (bytes && plainPicture(bytes)) ?? undefined;
      if (bytes && !asset && options.decode) {
        asset = await options.decode(new Blob([bytes], { type: file!.mimeType })).catch(() => undefined);
        original = asset && file;
      }
      if (asset) used.add(el.fileId as string);
      else notes.add('Picture that could not be read: shown as an empty frame, but kept.');
      if (asset && (isObject(el.crop) || (Array.isArray(el.scale) && el.scale.some(s => s === -1)))) notes.add('Picture shown whole and unflipped: its crop and flip are kept for Excalidraw.');
    }
    const onArrow = f.type === 'text' && has(el.containerId) && PATHS.has(typeOf(byId.get(el.containerId)!));
    const { under, main, over } = shapesOf(el, f, place, { asset, onArrow, paper: page.background });
    if (f.type === 'freedraw' && el.simulatePressure === false && Array.isArray(el.pressures) && new Set(el.pressures).size > 1) notes.add('Pen stroke shown with one width: its pressure is kept.');
    if (f.type === 'embeddable' || f.type === 'iframe') notes.add('Web page shown as an empty frame. Nothing is loaded.');
    if (words(el.link)) notes.add('Link on a shape: kept, but not clickable here.');
    if (has(el.frameId)) notes.add('Shape in a frame: grouped with it, but not cut off at its edge.');
    for (const end of ENDS) {
      const kind = headKind(el, end);
      if (kind && main.kind === 'polygon') notes.add('Arrowhead on a filled shape: not shown, but kept.');
      else if (kind && !SAME_HEADS.has(kind)) notes.add('Arrowhead shown as the nearest one here: the original is kept.');
    }

    // Innermost first: the shape with its own label and extra parts, its groups, its frame.
    const id = words(el.id) ? el.id : newId(), holder = has(el.containerId) ? el.containerId : under.length || over.length || labelled.has(id) ? id : null;
    const frame = has(el.frameId) ? el.frameId : FRAMES.has(f.type) ? id : null;
    const keys = [...(holder ? [`own:${holder}`] : []), ...(Array.isArray(el.groupIds) ? el.groupIds.filter(words).map(g => `g:${g}`) : []), ...(frame ? [`frame:${frame}`] : [])];
    const groups = keys.length ? keys.map(group) : undefined, kinds = groups && Object.fromEntries(groups.map((g, i) => [g, keys[i]]));
    const own = ownDetails(el);
    // The parts of a shape come and go with it.
    const part = (a: Annot, name: ExcalidrawSource['part']): Annot => ({ ...a, hidden: own.hidden, opacity: own.opacity ?? a.opacity, anim: own.anim, groups, excalidraw: { of: id, part: name, m, groups: kinds } });
    Object.assign(main, own, { groups, excalidraw: { el: words(el.id) ? el : { ...el, id }, m, groups: kinds, ...(original ? { file: original } : {}) } });
    annots.push(...under.map(a => part(a, 'hatch')), main, ...over.map(a => part(a, 'title')));
    if (!byElement.has(id)) byElement.set(id, main);
  }
  if (annots.length > MAX_OBJECTS) throw new Error(`This drawing needs ${annots.length.toLocaleString('en')} objects; ${MAX_OBJECTS.toLocaleString('en')} is the most. Add it as a picture instead.`);

  // Arrows stay joined to the shapes they were joined to.
  for (const { el, f } of drawn) {
    if (f.type !== 'arrow' && f.type !== 'line') continue;
    const main = byElement.get(el.id as string), binds: Annot['binds'] = {}, loose: End[] = [];
    if (!main?.pts || main.kind === 'polygon') continue;
    for (const end of ENDS) {
      const join = el[`${end}Binding`], to = isObject(join) ? join.elementId : null, target = words(to) ? byElement.get(to) : undefined;
      if (!isObject(join)) continue;
      const [x, y] = end === 'start' ? main.pts : main.pts.slice(-2), bind = target && target !== main && canBind({ ...target, hidden: false }) ? holdAt(target, x, y) : null;
      if (bind) binds[end] = bind; else loose.push(end);
      if (!bind && target) notes.add('Arrow that ends inside a shape: not connected to it here.');
    }
    if (binds.start || binds.end) main.binds = binds;
    if (loose.length) main.excalidraw!.loose = loose;
  }

  const outer = annots[0].groups?.at(-1);
  if (options.group !== false && annots.length > 1 && !(outer && annots.every(a => a.groups?.at(-1) === outer))) {
    const whole = uid();
    for (const a of annots) { a.groups = [...(a.groups ?? []), whole]; a.excalidraw!.groups = { ...a.excalidraw!.groups, [whole]: 'all:' }; }
  }
  const spare = Object.fromEntries(Object.entries(files).filter(([id]) => !used.has(id)));
  if (rest.length || Object.keys(spare).length || Object.keys(scene.appState).length) annots.find(a => a.excalidraw!.el)!.excalidraw!.rest = { elements: rest, files: spare, appState: scene.appState };
  for (const a of annots) { a.author = options.author; a.created = Date.now(); }
  return { annots, notes: notes.all, m };
}

// ---- From objects to elements ----

export const newId = () => uid() + uid().slice(0, 9);
const seed = () => Math.floor(Math.random() * 2 ** 31);

const COMMON = () => ({
  id: newId(), angle: 0, strokeColor: INK, backgroundColor: 'transparent', fillStyle: 'solid', strokeWidth: 2, strokeStyle: 'solid', roughness: 1, opacity: 100,
  groupIds: [], frameId: null, roundness: null, seed: seed(), version: 1, versionNonce: seed(), isDeleted: false, boundElements: null, updated: Date.now(), link: null, locked: false,
});
const LINE_FIELDS = { startBinding: null, endBinding: null, lastCommittedPoint: null, startArrowhead: null, endArrowhead: null };
const SPECIAL: Record<string, Raw> = {
  text: { fontSize: 20, fontFamily: 5, textAlign: 'left', verticalAlign: 'top', containerId: null, autoResize: true, lineHeight: 1.25 },
  line: { ...LINE_FIELDS, polygon: false }, arrow: { ...LINE_FIELDS, endArrowhead: 'arrow', elbowed: false },
  freedraw: { pressures: [], simulatePressure: true, lastCommittedPoint: null },
  image: { status: 'saved', fileId: null, scale: [1, 1], crop: null }, frame: { name: null }, magicframe: { name: null },
};
/** An element with everything Excalidraw expects. What is given wins. */
const newElement = (type: string, fields: Raw): Raw => ({ type, x: 0, y: 0, width: 0, height: 0, ...COMMON(), ...copy(SPECIAL[type] ?? {}), ...fields });

/** Points as Excalidraw keeps them: from the first one, which is where the element is. */
function pointFields(flat: number[]): Raw {
  const points: number[][] = [], b = pointsBounds(flat);
  for (let i = 0; i + 1 < flat.length; i += 2) points.push([tidy(flat[i] - flat[0]), tidy(flat[i + 1] - flat[1])]);
  return { x: tidy(flat[0]), y: tidy(flat[1]), width: tidy(b[2] - b[0]), height: tidy(b[3] - b[1]), angle: 0, points };
}

interface Out { place: Place; back: Matrix }
/** The box of an object in the drawing's units. */
function boxFields(a: Annot, { place, back }: Out): Raw {
  const [x0, y0, x1, y1] = a.rect, [cx, cy] = apply(back, (x0 + x1) / 2, (y0 + y1) / 2);
  let w = (x1 - x0) / place.k, h = (y1 - y0) / place.k, deg = quarter(place.turn - (a.angle ?? 0));
  if ((a.kind === 'rect' || a.kind === 'ellipse' || a.kind === 'diamond') && near(deg % 90, 0, 0.01)) { if (near(deg % 180, 90, 0.01)) [w, h] = [h, w]; deg = 0; }
  return { x: tidy(cx - w / 2), y: tidy(cy - h / 2), width: tidy(w), height: tidy(h), angle: (deg * Math.PI) / 180 };
}

const linePoints = (a: Annot): number[] => (a.bend && a.pts?.length === 4 ? [...a.pts.slice(0, 2), ...bendHandle(a), ...a.pts.slice(2)] : a.pts ?? []);

/** The shape of a changed line, polygon or pen stroke, from its points as they are now. */
function pathFields(a: Annot, { back }: Out): Raw {
  if (a.kind === 'ink') return { type: 'freedraw', ...pointFields(applyAll(back, a.paths?.[0] ?? [0, 0])), pressures: [], simulatePressure: true };
  const closed = a.kind === 'polygon' || a.kind === 'cloud', pts = applyAll(back, linePoints(a)), heads = headsOf(a);
  if (closed) return { type: 'line', ...pointFields([...pts, pts[0], pts[1]]), roundness: null, polygon: true };
  return { type: a.kind === 'arrow' || heads.start || heads.end ? 'arrow' : 'line', ...pointFields(pts), roundness: a.smooth || a.bend ? { type: 2 } : null };
}

/** Elements for an object that was drawn here, or null for one that Excalidraw has nothing like. */
async function drawElements(a: Annot, out: Out, files: Scene['files']): Promise<Raw[] | null> {
  const { k } = out.place;
  const style: Raw = {
    strokeColor: a.width ? a.color : 'transparent', backgroundColor: a.fill ?? 'transparent', strokeWidth: tidy(a.width / k) || 1, roughness: 0,
    strokeStyle: a.dash === 'dash' ? 'dashed' : a.dash === 'dot' ? 'dotted' : 'solid', opacity: a.hidden ? 0 : Math.round(a.opacity * 100), locked: !!a.locked,
  };
  const details = detailsOf(a), custom = details && { customData: { [CUSTOM]: details } };
  Object.assign(style, custom);
  const text = (value: string, more: Raw = {}) => {
    const fontSize = tidy((a.fontSize ?? 12) / k), el = { fontSize, fontFamily: a.font === 'courier' ? 3 : 2, ...more }, size = textSize(value, fontSize, el), box = boxFields(a, out);
    return newElement('text', { ...style, ...box, ...el, ...size, x: tidy((box.x as number) + TEXT_PAD / k), y: tidy((box.y as number) + TEXT_PAD / k), strokeColor: a.textColor ?? a.color, backgroundColor: 'transparent', strokeWidth: 1, textAlign: a.align ?? 'left', text: value, originalText: value });
  };
  switch (a.kind) {
    case 'rect': return a.field ? null : [newElement('rectangle', { ...style, ...boxFields(a, out), roundness: a.round ? { type: 3, value: tidy(a.round / k) } : null })];
    case 'diamond': return [newElement('diamond', { ...style, ...boxFields(a, out), roundness: a.round ? { type: 3, value: tidy(a.round / k) } : null })];
    case 'ellipse': return [newElement('ellipse', { ...style, ...boxFields(a, out) })];
    case 'whiteout': return [newElement('rectangle', { ...style, ...boxFields(a, out), strokeColor: 'transparent', backgroundColor: a.fill ?? '#ffffff' })];
    case 'highlight': return (a.quads ?? []).map(q => newElement('line', { ...style, ...pointFields(applyAll(out.back, [q[0], q[1], q[2], q[3], q[6], q[7], q[4], q[5], q[0], q[1]])), polygon: true, strokeColor: 'transparent', backgroundColor: a.color }));
    case 'polygon': case 'cloud': case 'line': case 'arrow': case 'polyline': {
      const fields = pathFields(a, out);
      return [newElement(fields.type as string, { ...style, ...fields, ...arrowheads(a) })];
    }
    case 'ink': {
      // A mouse stroke in Excalidraw is about four times as wide as its number says.
      const strokeWidth = tidy(a.width / k / penWidth({}, 1)) || 1, groupIds = (a.paths?.length ?? 0) > 1 ? [newId()] : [];
      return (a.paths ?? []).map(p => newElement('freedraw', { ...style, ...pathFields({ ...a, paths: [p] }, out), strokeWidth, groupIds }));
    }
    case 'text': return [text(a.text ?? a.contents ?? '')];
    case 'math': return [text(`$${a.latex ?? ''}$`)];
    case 'image': {
      if (!a.image) return null;
      const id = newId();
      files[id] = { id, mimeType: a.image.blob.type || 'image/png', dataURL: await dataUrl(a.image.blob), created: Date.now() };
      return [newElement('image', { ...style, strokeColor: 'transparent', ...boxFields(a, out), fileId: id })];
    }
    default: return null;
  }
}

/** What Excalidraw has no place for. See ownDetails, which reads it back. */
function detailsOf(a: Annot, named = true): Raw | null {
  const out: Raw = { ...(a.name && named ? { name: a.name } : {}), ...(a.hidden ? { hidden: true, opacity: a.opacity } : {}), ...(a.anim ? { anim: a.anim } : {}) };
  return Object.keys(out).length ? out : null;
}

/** Where the words of a text box start, and the middle of their height, on the page. */
function textSpot(a: Annot): [number, number] {
  const [x0, y0, x1, y1] = a.rect, w = x1 - x0, h = y1 - y0, lines = linesOf(a.text).length;
  const x = a.align === 'center' ? 0 : (w / 2 - TEXT_PAD) * (a.align === 'right' ? 1 : -1), y = h / 2 - TEXT_PAD - (lines * (a.fontSize ?? 12) * LINE) / 2;
  const c = [(x0 + x1) / 2, (y0 + y1) / 2];
  return turned([c[0] + x, c[1] + y], c, ((a.angle ?? 0) * Math.PI) / 180) as [number, number];
}

/** An element with the changes made to its object written over it. The same element when there are none. */
function changedElement(now: Annot, parts: Annot[], out: Out): Raw[] {
  const src = now.excalidraw!, before = src.el!, f = formOf(before);
  if (!f) return [before];
  const from = placeOf(src.m), shapes = shapesOf(before, f, from, { asset: now.image, paper: now.fill ?? undefined, onArrow: now.kind === 'text' && !!now.fill }), was = shapes.main;
  const set: Raw = {}, extra: Raw[] = [];
  const ratio = (a: number, b: number) => (b > 0 ? (a / b) * (from.k / out.place.k) : 1), differs = (r: number) => Math.abs(r - 1) > 0.005;

  // Colours, lines and words.
  const text = now.kind === 'text', ink = (a: Annot) => (text ? a.textColor ?? a.color : a.width > 0 ? a.color : 'transparent');
  // Frames and pictures have no line or fill of their own to change.
  const outlined = BOXES.has(f.type) && !DRAWN_BOXES.has(f.type) && !text;
  if (!outlined && ink(now) !== ink(was)) set.strokeColor = ink(now);
  if (!outlined && !text && now.width > 0 && was.width > 0 && differs(ratio(now.width, was.width))) set.strokeWidth = tidy(num(before.strokeWidth, 1, 0, 200) * ratio(now.width, was.width));
  if (!outlined && now.dash !== was.dash) set.strokeStyle = now.dash === 'dash' ? 'dashed' : now.dash === 'dot' ? 'dotted' : 'solid';
  const hatch = shapes.under[0], hatched = parts.find(p => p.excalidraw!.part === 'hatch');
  const fill = now.fill ?? (hatch ? hatched?.color : null) ?? null, filled = was.fill ?? hatch?.color ?? null;
  if (!text && !outlined && fill !== filled) set.backgroundColor = fill ?? 'transparent';
  if (!text && !outlined && now.fill && now.fill !== was.fill) set.fillStyle = 'solid';
  if (!near(now.opacity, was.opacity, 0.004) || now.hidden) set.opacity = now.hidden ? 0 : Math.round(now.opacity * 100);
  if (!!now.locked !== !!was.locked) set.locked = !!now.locked;
  if (DRAWN_BOXES.has(f.type) && (was.round ? differs(ratio(now.round ?? 0, was.round)) : now.round)) set.roundness = now.round ? { type: 3, value: tidy(now.round / out.place.k) } : null;
  if (FRAMES.has(f.type) && now.name !== was.name) set.name = now.name ?? null;

  // Place and shape.
  const moved = (fields: Raw, tol = SAME / out.place.k) => { for (const [key, v] of Object.entries(fields)) if (!(ok(v) && ok(before[key]) && near(v, before[key], tol))) set[key] = v; };
  if (text) {
    const words = now.text ?? '', same = words === was.text, r = ratio(now.fontSize ?? 12, was.fontSize ?? 12);
    const size = num(before.fontSize, 20, 1, 2000) * (differs(r) ? r : 1), old = [f.box[2] - f.box[0], f.box[3] - f.box[1]];
    const next = same ? { width: old[0] * (differs(r) ? r : 1), height: old[1] * (differs(r) ? r : 1) } : textSize(words, size, before);
    if (!same) Object.assign(set, { text: words, originalText: words });
    if (differs(r)) set.fontSize = tidy(size);
    // The side the words are aligned to stays where it is while they grow or shrink.
    const a = apply(out.back, ...textSpot(now)), b = apply(inverse(src.m), ...textSpot(was)), side = now.align === 'center' ? 0 : now.align === 'right' ? 0.5 : -0.5;
    const angle = f.angle + ((quarter((was.angle ?? 0) - (now.angle ?? 0)) - (quarter(from.turn - out.place.turn))) * Math.PI) / 180;
    const [ox, oy] = turned([f.centre[0] + side * old[0], f.centre[1]], f.centre, f.angle), px = ox + a[0] - b[0], py = oy + a[1] - b[1];
    const [cx, cy] = turned([px - side * next.width, py], [px, py], angle);
    moved({ x: tidy(cx - next.width / 2), y: tidy(cy - next.height / 2), width: tidy(next.width), height: tidy(next.height) });
    if (!near(Math.cos(angle), Math.cos(f.angle), 1e-4) || !near(Math.sin(angle), Math.sin(f.angle), 1e-4)) set.angle = angle;
  } else if (now.kind === was.kind && !now.pts && !now.paths) {
    const next = boxFields(now, out), old = boxFields(was, { place: from, back: inverse(src.m) });
    // A quarter turn may have been folded into the box, so the turn is told by its change.
    if (!near(next.angle as number, old.angle as number, 1e-4)) moved({ ...next, angle: next.angle }, 0);
    else if (near(Math.sin(2 * ((old.angle as number) - f.angle)), 0, 1e-3) && Math.abs(Math.cos((old.angle as number) - f.angle)) < 0.5) moved({ x: tidy((next.x as number) + ((next.width as number) - (next.height as number)) / 2), y: tidy((next.y as number) + ((next.height as number) - (next.width as number)) / 2), width: next.height, height: next.width });
    else moved({ x: next.x, y: next.y, width: next.width, height: next.height });
  } else {
    const scaled = now.kind === was.kind && !now.bend && (now.paths?.length ?? 1) === 1 ? stretched(before, f, now, was, src.m, out) : null;
    if (scaled) moved(scaled);
    else {
      Object.assign(set, pathFields(now, out));
      // An arrow without heads is still an arrow. One with corners of its own is no longer laid out by Excalidraw.
      if (before.type === 'arrow' && set.type === 'line' && now.kind !== 'polygon') set.type = 'arrow';
      if (before.elbowed === true) Object.assign(set, { elbowed: false, fixedSegments: null });
      if (now.kind === 'ink') extra.push(...(now.paths ?? []).slice(1).map(p => ({ ...copy(before), ...pathFields({ ...now, paths: [p] }, out), id: newId(), seed: seed() })));
    }
  }
  const type = (set.type ?? typeOf(before)) as string;
  if (type === 'line' || type === 'arrow') {
    const heads = arrowheads(now);
    for (const end of ENDS) if (tipAt(now, end) !== tipAt(was, end)) set[`${end}Arrowhead`] = heads[`${end}Arrowhead`];
  }

  // A frame, and a picture that cannot be shown, are named by their own title.
  const old = isObject(before.customData) ? before.customData : null, details = detailsOf(now, now.name !== was.name && !FRAMES.has(f.type));
  const custom = details ? { ...old, [CUSTOM]: details } : old && CUSTOM in old ? Object.fromEntries(Object.entries(old).filter(([key]) => key !== CUSTOM)) : old;
  set.customData = custom ?? before.customData;
  for (const key of Object.keys(set)) if (JSON.stringify(set[key]) === JSON.stringify(before[key])) delete set[key];
  if (!Object.keys(set).length && !extra.length) return [before];
  return [touched({ ...copy(before), ...set }), ...extra];
}

const touched = (el: Raw): Raw => ({ ...el, version: num(el.version, 0, 0, MAX_COORD) + 1, versionNonce: seed(), updated: Date.now() });

/** A line, polygon or pen stroke that was only moved or resized: its own points, moved the same way. Null when its shape changed. */
function stretched(el: Raw, f: Form, now: Annot, was: Annot, m: Matrix, out: Out): Raw | null {
  const a = was.pts ?? was.paths![0], b = now.pts ?? now.paths?.[0] ?? [], p = pointsBounds(a), q = pointsBounds(b);
  if (a.length !== b.length) return null;
  const flat = [p[2] - p[0] < 0.01, p[3] - p[1] < 0.01], kx = flat[0] ? 0 : (q[2] - q[0]) / (p[2] - p[0]), ky = flat[1] ? kx || 1 : (q[3] - q[1]) / (p[3] - p[1]), sx = flat[0] ? ky : kx;
  const to = (x: number, y: number): [number, number] => [q[0] + (x - p[0]) * sx, q[1] + (y - p[1]) * ky];
  for (let i = 0; i < a.length; i += 2) { const [x, y] = to(a[i], a[i + 1]); if (!near(x, b[i], 0.1) || !near(y, b[i + 1], 0.1)) return null; }
  const { back } = out, xx = back[0] * sx * m[0] + back[2] * ky * m[1], yx = back[0] * sx * m[2] + back[2] * ky * m[3], xy = back[1] * sx * m[0] + back[3] * ky * m[1], yy = back[1] * sx * m[2] + back[3] * ky * m[3];
  if (Math.abs(yx) > 1e-3 || Math.abs(xy) > 1e-3 || (f.angle && Math.abs(xx - yy) > 1e-3)) return null;
  const [cx, cy] = apply(back, ...to(...apply(m, ...f.centre))), x = tidy(cx + ((el.x as number) - f.centre[0]) * xx), y = tidy(cy + ((el.y as number) - f.centre[1]) * yy);
  if (Math.abs(xx - 1) < 1e-3 && Math.abs(yy - 1) < 1e-3) return { x, y };
  const size = { x, y, width: tidy(num(el.width, 0, -MAX_COORD, MAX_COORD) * xx), height: tidy(num(el.height, 0, -MAX_COORD, MAX_COORD) * yy) };
  return Array.isArray(el.points) ? { ...size, points: (el.points as number[][]).map(([px, py, ...more]) => [tidy(px * xx), tidy(py * yy), ...more]) } : size;
}

export interface SceneExport {
  scene: Scene;
  /** Objects Excalidraw has nothing like, such as notes, links and form boxes. They stay on the page. */
  skipped: { id: string; kind: string }[];
  /** What Excalidraw shows in a simpler way. */
  notes: Note[];
  /** The element each object became, by the object's id. */
  ids: Map<string, string>;
  /** The rest of the elements, for objects that became several, such as a drawing with many strokes. */
  more: Map<string, string[]>;
  /** The Excalidraw name of each group on the page. */
  groups: Map<string, string>;
  m: Matrix;
}

const share = (a: Annot, b: Annot) => !!a.groups?.some(g => b.groups?.includes(g));

/** Turns objects into a drawing Excalidraw can open. Untouched elements come out exactly as they came in. */
export async function toScene(page: PageRef, list: Annot[]): Promise<SceneExport> {
  const annots = list.map(ownCopy), notes = new Notes();
  const first = annots.find(a => a.excalidraw?.el)?.excalidraw, m = first?.m ?? defaultMatrix(page, pointsBounds(annots.length ? annots.flatMap(a => a.rect) : [0, 0])), out: Out = { place: placeOf(m), back: inverse(m) };
  const scene: Scene = { elements: [], files: {}, appState: { ...first?.rest?.appState } }, skipped: SceneExport['skipped'] = [], ids: SceneExport['ids'] = new Map(), more: SceneExport['more'] = new Map(), taken = new Set<string>();
  const made: { a: Annot; el: Raw; raw?: Raw }[] = [];

  for (const a of annots) {
    const src = a.excalidraw;
    if (a.flat || a.burn) { skipped.push({ id: a.id, kind: a.kind }); continue; }
    // Extra parts are drawn again by Excalidraw itself, as long as the shape they belong to is here.
    if (src?.of && annots.some(b => b.excalidraw?.el?.id === src.of && share(a, b))) continue;
    let els: Raw[] | null;
    if (src?.el) {
      els = changedElement(a, annots.filter(b => b.excalidraw?.of === src.el!.id && share(a, b)), out);
      if (a.kind === 'image' && a.image) {
        const id = (els[0].fileId as string) || newId();
        scene.files[id] = src.file && a.image.theme === 'original' ? src.file : { id, mimeType: a.image.blob.type || 'image/png', dataURL: await dataUrl(a.image.blob), created: Date.now() };
        if (els[0].fileId !== id) els[0] = { ...els[0], fileId: id };
      }
    } else els = await drawElements(a, out, scene.files);
    if (!els?.length) { skipped.push({ id: a.id, kind: a.kind }); continue; }
    if (a.kind === 'math') notes.add('Equation written as its LaTeX text.');
    if (a.markdown) notes.add('Formatted text written as plain Markdown.');
    if (a.kind === 'cloud') notes.add('Cloud written with straight sides.');
    if (a.kind === 'text' && a.fill && !(src?.el && words(src.el.containerId))) notes.add('Text written without its background colour.');
    const [own, ...others] = els.map(el => {
      // A copy of an object gets an id of its own.
      const id = !taken.has(el.id as string) ? el.id as string : newId();
      taken.add(id);
      made.push({ a, el: id === el.id ? el : { ...el, id }, raw: src?.el });
      return id;
    });
    ids.set(a.id, own);
    if (others.length) more.set(a.id, others);
  }

  // Groups, labels, frames and arrows point at each other by id, so they are joined up once all ids are known.
  const byId = new Map(annots.map(a => [a.id, a])), elements = new Map(made.map(o => [o.el.id, o.el]));
  // A shape that is gone lets go of what was on it. One that was never here as an object is still named.
  const holderOf = (a: Annot, kind: 'own' | 'frame', id: unknown) => {
    const all = made.filter(o => o.raw?.id === id && o.raw !== a.excalidraw?.el), found = all.find(o => share(o.a, a)) ?? all[0];
    return found ? found.el.id : Object.values(a.excalidraw?.groups ?? {}).includes(`${kind}:${id}`) ? null : id;
  };
  // A copied group is a group of its own, so it cannot keep the name of the first one.
  const groups = new Map<string, string>(), named = new Set<string>();
  const nameOf = (a: Annot, g: string) => {
    let name = groups.get(g);
    if (!name) { name = a.excalidraw?.groups?.[g]?.slice(2) ?? g; if (named.has(name)) name = newId(); named.add(name); groups.set(g, name); }
    return name;
  };
  scene.elements = made.map(({ a, el, raw }) => {
    const set: Raw = {}, kinds = a.excalidraw?.groups ?? {};
    const groupIds = [...(raw ? [] : (el.groupIds as string[])), ...(a.groups ?? []).filter(g => !kinds[g] || kinds[g].startsWith('g:')).map(g => nameOf(a, g))];
    if (groupIds.length || el.groupIds) set.groupIds = groupIds;
    if (raw && words(el.containerId)) set.containerId = holderOf(a, 'own', el.containerId);
    if (raw && words(el.frameId)) set.frameId = holderOf(a, 'frame', el.frameId);
    if (el.type === 'arrow' || el.type === 'line') for (const end of ENDS) {
      const key = `${end}Binding`, bind = a.binds?.[end], shape = bind && byId.get(bind.id), to = shape && ids.get(shape.id), was = isObject(el[key]) ? el[key] : null;
      if (!to) { if (was && !a.excalidraw?.loose?.includes(end)) set[key] = null; continue; }
      if (was && shape.excalidraw?.el?.id === was.elementId) { if (was.elementId !== to) set[key] = { ...was, elementId: to }; continue; }
      const f = formOf(elements.get(to)!)!, [x, y] = turned(apply(out.back, ...spotOn(shape, bind.at)), f.centre, -f.angle), [x0, y0, x1, y1] = f.box;
      set[key] = { elementId: to, focus: 0, gap: tidy(Math.max(0, bind.gap / out.place.k)), fixedPoint: [tidy((x - x0) / (x1 - x0 || 1)), tidy((y - y0) / (y1 - y0 || 1))] };
    }
    for (const key of Object.keys(set)) if (JSON.stringify(set[key]) === JSON.stringify(el[key])) delete set[key];
    return Object.keys(set).length ? { ...el, ...set } : el;
  });
  // What was never shown goes back to its place in the order.
  for (const a of annots) for (const { after, el } of [...a.excalidraw?.rest?.elements ?? []].reverse()) {
    if (taken.has(el.id as string)) continue;
    const at = scene.elements.findIndex(e => e.id === after);
    scene.elements.splice(after === null ? 0 : at < 0 ? scene.elements.length : at + 1, 0, el);
    taken.add(el.id as string);
  }
  for (const a of annots) for (const [id, file] of Object.entries(a.excalidraw?.rest?.files ?? {})) scene.files[id] ??= file;
  scene.elements = relink(scene.elements);
  return { scene, skipped, notes: notes.all, ids, more, groups, m };
}

/** For objects that never were a drawing: 4 pixels for every 3 points, from the top left of what they cover. */
function defaultMatrix(page: PageRef, box: Rect): Matrix {
  const k = PIXEL_TO_POINT, vp = viewportFor(page, 1), a = toScreen(vp, box[0], box[1]), b = toScreen(vp, box[2], box[3]);
  const left = Math.min(a[0], b[0]), top = Math.min(a[1], b[1]), o = toPdf(vp, left, top), x = toPdf(vp, left + k, top), y = toPdf(vp, left, top + k);
  return [x[0] - o[0], x[1] - o[1], y[0] - o[0], y[1] - o[1], o[0], o[1]];
}

/** Every shape lists the labels and arrows on it. Those lists follow from the labels and arrows, so they are kept right here. */
function relink(elements: Raw[]): Raw[] {
  const on = new Map<string, { id: string; type: string }[]>(), join = (to: unknown, id: unknown, type: string) => {
    if (!words(to) || !words(id)) return;
    const list = on.get(to) ?? [];
    if (!list.some(l => l.id === id)) list.push({ id, type });
    on.set(to, list);
  };
  for (const el of elements) {
    if (el.type === 'text') join(el.containerId, el.id, 'text');
    for (const b of [el.startBinding, el.endBinding]) if (isObject(b)) join(b.elementId, el.id, 'arrow');
  }
  return elements.map(el => {
    const want = on.get(el.id as string) ?? [], have = Array.isArray(el.boundElements) ? el.boundElements.filter(isObject) : [];
    const same = want.length === have.length && want.every(w => have.some(b => b.id === w.id));
    return same ? el : { ...el, boundElements: want.length ? want : null };
  });
}

// ---- Making and editing drawings ----

const absolute = (el: Raw) => (el.points as number[][]).flatMap(p => [(el.x as number) + p[0], (el.y as number) + p[1]]);

/** Where the line from one point to another first meets an outline, or null. */
function crossing(outline: number[], from: number[], to: number[]): [number, number] | null {
  let best = Infinity;
  const dx = to[0] - from[0], dy = to[1] - from[1];
  for (let i = 0, n = outline.length; i < n; i += 2) {
    const ax = outline[i], ay = outline[i + 1], ex = outline[(i + 2) % n] - ax, ey = outline[(i + 3) % n] - ay, det = dx * ey - dy * ex;
    if (Math.abs(det) < 1e-9) continue;
    const t = ((ax - from[0]) * ey - (ay - from[1]) * ex) / det, u = ((ax - from[0]) * dy - (ay - from[1]) * dx) / det;
    if (t >= 0 && t <= 1 && u >= 0 && u <= 1) best = Math.min(best, t);
  }
  return best <= 1 ? [from[0] + dx * best, from[1] + dy * best] : null;
}

/** Runs an arrow between the shapes it is joined to, stopping just short of their outlines. */
function route(el: Raw, byId: Map<string, Raw>): Raw {
  const pts = absolute(el), n = pts.length, end = (key: string) => {
    const b = el[key], target = isObject(b) && words(b.elementId) ? byId.get(b.elementId) : undefined, f = target && formOf(target);
    if (!f) return null;
    const p = (b as Raw).fixedPoint, u = Array.isArray(p) && ok(p[0]) && ok(p[1]) ? p as number[] : [0.5, 0.5], box = f.box;
    return { f, gap: num((b as Raw).gap, 4, 0, 100), aim: turned([box[0] + (box[2] - box[0]) * u[0], box[1] + (box[3] - box[1]) * u[1]], f.centre, f.angle) };
  };
  const a = end('startBinding'), b = end('endBinding');
  const stop = (s: NonNullable<typeof a>, from: number[]) => {
    const hit = crossing(s.f.outline, from, s.aim) ?? s.aim, len = Math.hypot(hit[0] - from[0], hit[1] - from[1]) || 1, k = Math.min(s.gap, len / 3) / len;
    return [hit[0] + (from[0] - hit[0]) * k, hit[1] + (from[1] - hit[1]) * k];
  };
  const first = a?.aim ?? pts.slice(0, 2), last = b?.aim ?? pts.slice(n - 2);
  const head = a ? stop(a, n > 4 ? pts.slice(2, 4) : last) : first, tail = b ? stop(b, n > 4 ? pts.slice(n - 4, n - 2) : first) : last;
  return { ...el, ...pointFields([...head, ...pts.slice(2, n - 2), ...tail]), angle: el.angle ?? 0 };
}

/** Puts a label in the middle of its shape or on its arrow, breaking its lines to fit. The shape grows if it must. */
function settleLabel(label: Raw, holder: Raw): { label: Raw; holder: Raw } {
  const type = typeOf(holder), size = num(label.fontSize, 20, 1, 2000), full = String(label.originalText ?? label.text ?? '');
  if (PATHS.has(type)) {
    const path = sampleCurve(formOf(holder)?.segs ?? []), text = textSize(full, size, label), i = Math.floor(path.length / 4) * 2;
    const p = path.length === 4 ? [(path[0] + path[2]) / 2, (path[1] + path[3]) / 2] : path.slice(i, i + 2);
    return { holder, label: { ...label, ...text, text: full, x: tidy(p[0] - text.width / 2), y: tidy(p[1] - text.height / 2) } };
  }
  // A diamond and an ellipse have less room inside than their box.
  const inside = type === 'diamond' ? 0.5 : type === 'ellipse' ? Math.SQRT1_2 : 1, [x, y, w, h] = [holder.x, holder.y, holder.width, holder.height] as number[];
  const room = Math.max(size, w * inside - 10), text = wrap(full, room, size, fontFor(label.fontFamily)), now = textSize(text, size, label);
  const tall = Math.max(h, (now.height + 10) / inside), grown = tall > h + 0.01 ? { ...holder, height: tidy(tall) } : holder;
  const left = label.textAlign === 'left' ? x + (w * (1 - inside)) / 2 + 5 : label.textAlign === 'right' ? x + w - (w * (1 - inside)) / 2 - 5 - now.width : x + (w - now.width) / 2;
  const top = label.verticalAlign === 'top' ? y + (tall * (1 - inside)) / 2 + 5 : label.verticalAlign === 'bottom' ? y + tall - (tall * (1 - inside)) / 2 - 5 - now.height : y + (tall - now.height) / 2;
  return { holder: grown, label: { ...label, ...now, text, x: tidy(left), y: tidy(top), angle: holder.angle ?? 0 } };
}

const TYPES = [...BOXES, ...PATHS];
const NUMBERS = ['x', 'y', 'width', 'height', 'angle', 'strokeWidth', 'opacity', 'fontSize', 'lineHeight'];

function checkFields(el: Raw, where: string) {
  for (const key of NUMBERS) if (el[key] !== undefined && !ok(el[key])) throw new Error(`${where}: ${key} must be a number.`);
  for (const key of ['strokeColor', 'backgroundColor']) if (el[key] !== undefined && el[key] !== 'transparent' && !solidColour(el[key], null)) throw new Error(`${where}: ${key} must be a colour such as #1971c2, or transparent.`);
  if (el.text !== undefined && (typeof el.text !== 'string' || el.text.length > MAX_TEXT)) throw new Error(`${where}: text must be text, at most ${MAX_TEXT} characters.`);
  if (el.points !== undefined && !(Array.isArray(el.points) && el.points.length && el.points.length <= MAX_POINTS && el.points.every(p => Array.isArray(p) && ok(p[0]) && ok(p[1])))) throw new Error(`${where}: points must be a list of [x, y].`);
  if (el.groupIds !== undefined && !(Array.isArray(el.groupIds) && el.groupIds.every(words))) throw new Error(`${where}: groupIds must be a list of names, innermost first.`);
}

const joinTo = (value: unknown, where: string): Raw | null => {
  if (value === null) return null;
  const id = isObject(value) ? value.id ?? value.elementId : value;
  if (!words(id)) throw new Error(`${where} must name an element, such as { "id": "a" }.`);
  return { focus: 0, gap: 4, ...(isObject(value) ? value : {}), id: undefined, elementId: id };
};

/**
 * Whole elements from short ones, so a drawing can be written by hand. Only type and place are needed.
 * Shortcuts: label (words in a shape or on an arrow), start and end (the shapes an arrow joins), and
 * children (the ids in a frame). Elements that are already whole come out as they are.
 */
export function completeElements(list: unknown): Raw[] {
  if (!Array.isArray(list) || !list.length || list.length > MAX_FIGURES) throw new Error(`elements must list 1 to ${MAX_FIGURES} Excalidraw elements.`);
  const out: Raw[] = [], ids = new Set<string>(), arrows: string[] = [], labels: [string, string][] = [], frames: [string, string[]][] = [];
  list.forEach((value, i) => {
    const where = `Element ${i + 1}`;
    if (!isObject(value) || !words(value.type)) throw new Error(`${where} must be an object with a type: ${TYPES.join(', ')}.`);
    checkFields(value, where);
    const { label, start, end, children, ...fields } = value, type = value.type, id = words(value.id) ? value.id : newId();
    if (ids.has(id)) throw new Error(`${where}: the id “${id.slice(0, 60)}” is used twice.`);
    ids.add(id);
    for (const key of Object.keys(fields)) if (fields[key] === undefined) delete fields[key];
    const joined = start !== undefined || end !== undefined;
    if (!joined && (fields.x === undefined || fields.y === undefined) && TYPES.includes(type)) throw new Error(`${where}: x and y must be numbers.`);
    const el = newElement(type, { ...fields, id });
    if (type === 'text') {
      if (!words(el.text)) throw new Error(`${where}: text must not be empty.`);
      el.originalText ??= el.text;
      if (fields.width === undefined || fields.height === undefined) Object.assign(el, textSize(el.text, el.fontSize as number, el), fields.width === undefined ? {} : { width: fields.width });
    } else if (PATHS.has(type)) {
      if (!fields.points) el.points = [[0, 0], [fields.width ?? 100, fields.height ?? 0]];
      if (fields.width === undefined || fields.height === undefined || !fields.points) { const { width, height } = pointFields((el.points as number[][]).flatMap(p => [p[0], p[1]])); Object.assign(el, { width, height }); }
    } else if (BOXES.has(type)) { if (fields.width === undefined) el.width = 100; if (fields.height === undefined) el.height = 100; }
    if (joined) {
      if (type !== 'arrow' && type !== 'line') throw new Error(`${where}: only arrows and lines can have a start or an end.`);
      if (start !== undefined) el.startBinding = joinTo(start, `${where}: start`);
      if (end !== undefined) el.endBinding = joinTo(end, `${where}: end`);
      arrows.push(id);
    }
    if (children !== undefined) {
      if (!FRAMES.has(type) || !Array.isArray(children) || !children.every(words)) throw new Error(`${where}: children must list the ids inside a frame.`);
      frames.push([id, children]);
    }
    out.push(el);
    if (label !== undefined) { const text = labelFor(label, el, where); ids.add(text.id as string); out.push(text); labels.push([text.id as string, id]); }
  });
  const byId = new Map(out.map(el => [el.id as string, el])), put = (el: Raw) => { byId.set(el.id as string, el); };
  for (const [frame, children] of frames) for (const id of children) { if (!byId.has(id)) throw new Error(`No element “${id.slice(0, 60)}” to put in the frame.`); put({ ...byId.get(id)!, frameId: frame }); }
  const settle = (on: (type: string) => boolean) => { for (const [id, holder] of labels) if (on(typeOf(byId.get(holder)!))) { const s = settleLabel(byId.get(id)!, byId.get(holder)!); put(s.label); put(s.holder); } };
  settle(type => !PATHS.has(type));
  for (const id of arrows) {
    const el = byId.get(id)!;
    for (const b of [el.startBinding, el.endBinding]) if (isObject(b) && !byId.has(b.elementId as string)) throw new Error(`No element “${String(b.elementId).slice(0, 60)}” for the arrow to join.`);
    put(route(el, byId));
  }
  settle(type => PATHS.has(type));
  return relink(out.map(el => byId.get(el.id as string)!)).map(el => JSON.parse(JSON.stringify(el)));
}

function labelFor(label: unknown, holder: Raw, where: string): Raw {
  const given = isObject(label) ? label : { text: label };
  if (!words(given.text)) throw new Error(`${where}: label needs text.`);
  checkFields(given, `${where}: label`);
  return newElement('text', {
    textAlign: 'center', verticalAlign: 'middle', strokeColor: holder.strokeColor === 'transparent' ? INK : holder.strokeColor, groupIds: holder.groupIds ?? [], frameId: holder.frameId ?? null,
    ...given, originalText: given.text, containerId: holder.id, x: holder.x, y: holder.y,
  });
}

/**
 * Changes a drawing. Each edit is { op: "add", element, before? }, { op: "update", id, set } or { op: "delete", id }.
 * Labels stay in the middle of a shape that changed, joined arrows follow it, and a deleted shape takes its label along.
 */
export function editElements(elements: Raw[], edits: unknown): Raw[] {
  if (!Array.isArray(edits) || !edits.length || edits.length > MAX_FIGURES) throw new Error('edits must list at least one change.');
  let list = [...elements];
  const at = (id: unknown, where: string) => { const i = list.findIndex(el => el.id === id); if (i < 0) throw new Error(`${where}: no element with the id “${String(id).slice(0, 60)}”.`); return i; };
  const shifted = new Set<string>(), routed = new Set<string>(), added: { element: Raw; before?: string }[] = [];
  edits.forEach((edit, i) => {
    const where = `Edit ${i + 1}`;
    if (!isObject(edit)) throw new Error(`${where} must be an object with an op.`);
    if (edit.op === 'add') {
      if (!isObject(edit.element)) throw new Error(`${where}: give the element to add.`);
      if (edit.before !== undefined) at(edit.before, where);
      added.push({ element: { id: newId(), ...edit.element }, before: edit.before as string | undefined });
    } else if (edit.op === 'delete') {
      const { id } = list[at(edit.id, where)];
      list = list.filter(el => el.id !== id && el.containerId !== id).map(el => {
        const set: Raw = {};
        for (const key of ['startBinding', 'endBinding']) if (isObject(el[key]) && (el[key] as Raw).elementId === id) set[key] = null;
        if (el.frameId === id) set.frameId = null;
        return Object.keys(set).length ? touched({ ...el, ...set }) : el;
      });
    } else if (edit.op === 'update') {
      const n = at(edit.id, where), was = list[n];
      if (!isObject(edit.set)) throw new Error(`${where}: set must hold the fields to change.`);
      const { label, start, end, ...set } = edit.set;
      if ('id' in set && set.id !== was.id) throw new Error(`${where}: an id cannot be changed.`);
      if ('type' in set && set.type !== was.type && !['rectangle', 'diamond', 'ellipse'].includes(String(set.type)) ) throw new Error(`${where}: only rectangle, diamond and ellipse can take each other's place.`);
      checkFields(set, where);
      const next: Raw = touched({ ...was, ...copy(set) });
      if (start !== undefined) next.startBinding = joinTo(start, `${where}: start`);
      if (end !== undefined) next.endBinding = joinTo(end, `${where}: end`);
      if ((start !== undefined || end !== undefined) && !('points' in set)) routed.add(was.id as string);
      if (was.type === 'text' && !words(was.containerId) && ('text' in set || 'fontSize' in set)) {
        if ('text' in set) next.originalText = set.text;
        const size = textSize(String(next.text), num(next.fontSize, 20, 1, 2000), next), aside = next.textAlign === 'center' ? 0.5 : next.textAlign === 'right' ? 1 : 0;
        if (!('width' in set)) { if (!('x' in set)) next.x = tidy((next.x as number) + ((was.width as number) - size.width) * aside); next.width = size.width; }
        if (!('height' in set)) next.height = size.height;
      } else if (was.type === 'text' && 'text' in set) next.originalText = set.text;
      if (PATHS.has(typeOf(was)) && 'points' in set) { const { width, height } = pointFields((next.points as number[][]).flatMap(p => [p[0], p[1]])); Object.assign(next, { width, height }); }
      list[n] = next;
      shifted.add((was.type === 'text' && words(was.containerId) ? was.containerId : was.id) as string);
      if (label !== undefined) {
        const old = list.findIndex(el => el.type === 'text' && el.containerId === was.id);
        if (label === null) list = list.filter((_, j) => j !== old);
        else if (old < 0) list.splice(n + 1, 0, labelFor(label, next, where));
        else { const given = isObject(label) ? label : { text: label }; checkFields(given, `${where}: label`); list[old] = touched({ ...list[old], ...given, id: list[old].id, ...(words(given.text) ? { originalText: given.text } : {}) }); }
      }
    } else throw new Error(`${where}: op must be add, update or delete.`);
  });

  if (added.length) {
    // New elements may join old ones, so they are completed together with stand-ins for those they name.
    const known = new Set(added.map(a => a.element.id)), wanted = new Set(added.flatMap(({ element: e }) => [e.start, e.end].map(v => (isObject(v) ? v.id ?? v.elementId : v)).filter(id => words(id) && !known.has(id))));
    const stand = [...wanted].map(id => list[at(id, 'Edit')]), whole = completeElements([...stand, ...added.map(a => a.element)]).filter(el => !wanted.has(el.id));
    for (const { element, before } of added) {
      const own = whole.filter(el => el.id === element.id || el.containerId === element.id), i = before === undefined ? list.length : list.findIndex(el => el.id === before);
      list.splice(i < 0 ? list.length : i, 0, ...own);
    }
  }
  const byId = new Map(list.map(el => [el.id as string, el])), put = (el: Raw) => { byId.set(el.id as string, el); };
  const settle = (el: Raw) => { const holder = byId.get(el.containerId as string); if (holder && shifted.has(holder.id as string)) { const s = settleLabel(byId.get(el.id as string)!, holder); put(s.label); put(s.holder); } };
  const labels = list.filter(el => el.type === 'text' && words(el.containerId)), onArrow = (el: Raw) => { const h = byId.get(el.containerId as string); return !!h && PATHS.has(typeOf(h)); };
  labels.filter(el => !onArrow(el)).forEach(settle);
  for (const el of list) {
    if ((el.type !== 'arrow' && el.type !== 'line') || !Array.isArray(el.points)) continue;
    const joined = [el.startBinding, el.endBinding].some(b => isObject(b) && shifted.has(b.elementId as string));
    if (!routed.has(el.id as string) && (!joined || shifted.has(el.id as string))) continue;
    for (const b of [el.startBinding, el.endBinding]) if (routed.has(el.id as string) && isObject(b) && !byId.has(b.elementId as string)) throw new Error(`No element “${String(b.elementId).slice(0, 60)}” for the arrow to join.`);
    put(touched(route(el, byId)));
    shifted.add(el.id as string);
  }
  labels.filter(onArrow).forEach(settle);
  const before = new Set(elements);
  return relink(list.map(el => byId.get(el.id as string)!)).map(el => (before.has(el) ? el : JSON.parse(JSON.stringify(el))));
}

/** The objects on the page after editing their drawing. Those that did not change are the very same ones. */
export async function editNative(page: PageRef, annots: Annot[], edits: unknown, options: Pick<NativeOptions, 'author' | 'decode'> = {}): Promise<{ after: Annot[]; notes: Note[] }> {
  const { scene, skipped, ids, more, groups: names, m } = await toScene(page, annots);
  if (skipped.length) throw new Error(`A ${skipped[0].kind} cannot be edited as Excalidraw. Leave out ${skipped[0].id}.`);
  const elements = editElements(scene.elements, edits), before = new Set(scene.elements), same = new Set(elements.filter(el => before.has(el)).map(el => el.id as string));
  if (!elements.length) return { after: [], notes: [] };
  const { annots: fresh, notes } = await toNative(page, { ...scene, elements }, { ...options, m, group: false });

  // The object each element came from. One drawn as several elements stays whole unless one of them changed.
  const owners = new Map<string, Annot>(), whole = new Set<Annot>();
  for (const a of annots) {
    const id = ids.get(a.id), own = id ? [id, ...more.get(a.id) ?? []] : [];
    for (const id of own) owners.set(id, a);
    if (id && own.every(id => same.has(id))) whole.add(a);
  }
  const idOf = (a: Annot) => (a.excalidraw!.el?.id ?? a.excalidraw!.of) as string;
  const pairs = fresh.map(a => {
    const id = idOf(a), part = a.excalidraw!.part, owner = owners.get(id), first = !!owner && ids.get(owner.id) === id;
    // Parts are matched to the shape they complete.
    return { a, owner, was: !first ? undefined : part ? annots.find(p => p.excalidraw?.part === part && p.excalidraw.of === owner.excalidraw?.el?.id && share(p, owner)) : owner };
  });
  const renamed = new Map(pairs.flatMap(({ a, was }) => (was ? [[a.id, was.id]] : [])));

  // Groups that were there keep their ids, so new shapes can join them.
  const known = new Map([...names].map(([g, name]) => [`g:${name}`, g])), sort = (key: string) => key.slice(0, key.indexOf(':'));
  for (const { a, was } of pairs) for (const key of Object.values(a.excalidraw!.groups ?? {})) {
    const g = sort(key) === 'g' ? undefined : was?.groups?.find(g => was.excalidraw?.groups?.[g] && sort(was.excalidraw.groups[g]) === sort(key));
    if (g) known.set(key, g);
  }
  const last = annots[0].groups?.at(-1), outer = last && annots.every(a => a.groups?.at(-1) === last) ? last : null, outerKind = outer && annots.find(a => a.excalidraw?.groups?.[outer])?.excalidraw!.groups![outer];
  const after = pairs.flatMap(({ a, owner, was }): Annot[] => {
    if (owner && whole.has(owner)) return was ? [was] : [];
    const src = a.excalidraw!, keys = src.groups ?? {}, groups = (a.groups ?? []).map(g => known.get(keys[g]) ?? g), kinds = Object.fromEntries((a.groups ?? []).map((g, i) => [groups[i], keys[g]]));
    if (outer && !groups.includes(outer)) { groups.push(outer); if (outerKind) kinds[outer] = outerKind; }
    const binds = a.binds && Object.fromEntries(Object.entries(a.binds).map(([end, b]) => [end, { ...b, id: renamed.get(b.id) ?? b.id }]));
    const next: Annot = { ...a, groups: groups.length ? groups : undefined, binds, excalidraw: { ...src, groups: kinds } };
    // Its id, comments and link to the file stay with it.
    return [was ? { ...ownCopy(was), ...next, id: was.id, author: was.author, created: was.created, image: next.image ?? was.image } : next];
  });
  return { after, notes };
}

// ---- Looking before adding ----

const PREVIEW_PAGE: PageRef = { id: 'preview', source: null, index: -1, view: [0, 0, 1000, 1000], baseRotate: 0, rotate: 0, crop: null, annots: [], removed: [], sized: true };

/** What is in a drawing, and what adding it would make, without adding anything. */
export async function describeScene(scene: Scene) {
  const { annots, notes } = await toNative(PREVIEW_PAGE, scene), types: Record<string, number> = {}, colours = new Set<string>(), groups = new Set<string>();
  for (const el of scene.elements) {
    types[String(el.type)] = (types[String(el.type)] ?? 0) + 1;
    for (const c of [el.strokeColor, el.backgroundColor]) if (words(c) && c !== 'transparent') colours.add(c);
    if (Array.isArray(el.groupIds)) el.groupIds.filter(words).forEach(g => groups.add(g));
  }
  const drawn = scene.elements.flatMap(el => { const f = el.isDeleted === true ? null : formOf(el); return f && !showsNothing(el, f) ? [{ el, f }] : []; }), box = areaOfAll(drawn);
  return {
    elements: scene.elements.length, types, width: tidy(box[2] - box[0]), height: tidy(box[3] - box[1]), colors: [...colours].slice(0, 40), groups: groups.size,
    texts: scene.elements.filter(el => el.type === 'text' && words(el.text)).map(el => String(el.text).slice(0, 200)).slice(0, 100),
    joined_arrows: annots.filter(a => a.binds).length, objects: annots.length, notes,
  };
}
