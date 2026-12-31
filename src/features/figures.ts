// Ready-made figures from Excalidraw libraries, and drawings of your own. The files are only ever read as
// data: every shape is checked, then drawn here or made into objects, so nothing inside can load or run anything.
import { annotBounds, type Seg } from '../core/geometry';
import { FONT_CSS, type Annot, type ImageAsset, type PageRef } from '../core/model';
import { boundsOf, linkEdits, unlink, withGroups } from '../core/objects';
import type { Session } from '../core/session';
import {
  areaOf, colour, completeElements, describeScene, editNative, fitOnPage, formOf, headsOnLine, INK, isObject, libraryItems, MAX_FIGURES, MAX_FILE_MB, MAX_POINTS, MAX_TEXT, num, ok,
  readExcalidraw, readScene, sceneFile, showsNothing, TEXT_PAD, toNative, toScene, type LibraryItem, type Note, type Raw, type Scene, type Where,
} from './excalidraw';
import { assetFromBlob, makeImageAnnot } from './images';
import { addLibrary, addOnline, alreadyHere, onlineLibraries, ownLibraries, readOwn, saveFigure, searchOnline } from './ownFigures';

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

const LIBRARIES_KEPT = 12;   // Read libraries held in memory.
const PICTURE_SIDE = 2000;   // Pixels, enough to stay sharp when printed or enlarged.

// ---- The catalog ----

/** own is set for libraries you added, and from is their place on the public list. */
export interface FigureLibrary { id: string; title: string; file: string; count: number; names: string[]; own?: boolean; from?: string }
/** One figure in a library. Its index counts from 1. */
export interface FigureHit { library: FigureLibrary; index: number; name: string }

async function readJson(file: string): Promise<unknown> {
  const r = await fetch(new URL(`figures/${encodeURIComponent(file)}`, document.baseURI).href);
  if (!r.ok) throw new Error(file === 'index.json' ? 'The figure libraries are not installed with this copy of the app.' : 'That figure library is missing.');
  const blob = await r.blob();
  if (blob.size > MAX_FILE_MB * 1024 * 1024) throw new Error('That figure library is too large.');
  try {
    if (!file.endsWith('.bin')) return JSON.parse(await blob.text());
    const unpacked = blob.stream().pipeThrough(new DecompressionStream('gzip'));
    return JSON.parse(await new Response(unpacked).text());
  } catch { throw new Error('That figure library is damaged.'); }
}

/** Keeps the entries that are complete, and gives every figure a name. */
export function readCatalog(data: unknown): FigureLibrary[] {
  if (!Array.isArray(data)) throw new Error('The list of figure libraries is damaged.');
  const out = new Map<string, FigureLibrary>();
  for (const e of data) {
    if (!isObject(e) || typeof e.id !== 'string' || !e.id || typeof e.title !== 'string' || out.has(e.id)) continue;
    // A plain file name only, so an entry cannot point outside the figures folder.
    if (typeof e.file !== 'string' || !/^[^/\\]+\.(excalidrawlib|json|bin)$/i.test(e.file)) continue;
    if (!Number.isInteger(e.count) || Number(e.count) < 1 || Number(e.count) > MAX_FIGURES) continue;
    const names: unknown[] = Array.isArray(e.names) ? e.names : [], count = Number(e.count);
    out.set(e.id, {
      id: e.id, title: e.title.trim().slice(0, 200) || e.id, file: e.file, count,
      names: Array.from({ length: count }, (_, i) => { const n = names[i]; return (typeof n === 'string' && n.trim().slice(0, 200)) || `Figure ${i + 1}`; }),
    });
  }
  return [...out.values()];
}

let installed: Promise<FigureLibrary[]> | null = null;
/** Your own libraries, then those that came with the app. */
export async function loadCatalog(): Promise<FigureLibrary[]> {
  installed ??= readJson('index.json').then(readCatalog).catch(err => { installed = null; throw err; });
  const own = await ownLibraries();
  // Libraries of your own work without the installed ones.
  return [...own, ...await installed.catch(err => { if (own.length) return []; throw err; })];
}

/**
 * Every word must be in the figure's name or its library's title. Matches in the name come first. A
 * plural also finds the single thing, so "neurons" finds a neuron.
 */
export function searchFigures(libraries: FigureLibrary[], query = '', libraryId = ''): FigureHit[] {
  const q = query.trim().toLowerCase(), words = q.split(/\s+/).filter(Boolean).map(w => w.replace(/(?<=..[^s])s$/, ''));
  const found: FigureHit[][] = [[], [], []];
  for (const library of libraries) {
    if (libraryId && library.id !== libraryId) continue;
    const title = library.title.toLowerCase();
    library.names.forEach((name, i) => {
      const n = name.toLowerCase();
      if (!words.every(w => n.includes(w) || title.includes(w))) return;
      found[n.includes(q) ? 0 : words.some(w => n.includes(w)) ? 1 : 2].push({ library, index: i + 1, name });
    });
  }
  return found.flat();
}

/** Topics to browse, by words in a library's title. The last one that fits wins, so the broad ones come first. */
const TOPICS: [name: string, words: RegExp][] = [
  ['Shapes, arrows and signs', /\b(shapes?|arrows?|banners?|bubbles?|checkmarks?|clouds|hearts?|stars?|post it|sticky|box|signs|emojis?)\b/i],
  ['Maths and graphs', /\b(math\w*|coordinates?|graphs?|charts|polygons?|3d|visualizations|macroeconomics)\b|\bdata viz\b/i],
  ['Science and medicine', /\b(science|biolog\w*|chemi\w*|physics|medic\w*|anatom\w*|patholog\w*|periodic|astronom\w*)\b/i],
  ['Diagrams and planning', /\b(flow|chart|diagrams?|gantt|bpmn|uml|c4|archimate|organization|journey|journal|calendar|storming|wardley|scrum|canvas(es)?|topologies|strategy|slides|presentation)\b/i],
  ['Electronics and engineering', /\b(electr\w*|circuits?|logic gates|schematic|signal|arduino|raspberrypi\w*|instrumentation)\b/i],
  ['Computing and data', /\b(algorithms?|data(?! viz)|db|deep learning|software|code|javascript|architecture|systems? ?design\w*|domain\w*|integration patterns|collective operation|computers?)\b/i],
  ['People and characters', /\b(characters?|heads?|body|stick (figures|people)|figure drawings|line drawings|robots|gophers|storytelling|genealogy|chickens)\b/i],
  ['Languages and music', /\b(japanese|grammar|alphabet|music|synths)\b/i],
  ['Everyday things and games', /\b(boardgame|chess|playing cards|dnd|ttrpg|christmas|halloween|valentine|football|frisbee|clocks|traffic|office items|gadgets|printers|retail)\b|^(maps|tools)$/i],
  ['Screens and interfaces', /\b(ui|ux|wirefram\w*|web kit|webpage|mobile|android|apple|screen|resolutions|dropdowns|forms|html)\b/i],
  ['Cloud and networks', /\b(aws|azure|gcp|google|oracle|cloud|kubernetes|network\w*|internet|servers|vmware|veeam|fortinet|cyberark|databricks|snowflake|microsoft|red hat|redis|hashicorp|kafka|mq|elk|dev ops|github|atlassian|camunda)\b/i],
];
const OWN_TOPIC = 'Added by you', OTHER_TOPIC = 'Other icons and logos';
const topicOf = ({ own, title }: FigureLibrary) => (own ? OWN_TOPIC : TOPICS.findLast(([, words]) => words.test(title))?.[0] ?? OTHER_TOPIC);

export interface FigureTopic { name: string; count: number; libraries: { library: FigureLibrary; count: number }[] }
/** The figures found, counted by topic and library. Topics with none are left out. */
export function figureTopics(hits: FigureHit[]): FigureTopic[] {
  const counts = new Map<FigureLibrary, number>();
  for (const { library } of hits) counts.set(library, (counts.get(library) ?? 0) + 1);
  const topics = [OWN_TOPIC, ...TOPICS.map(([name]) => name), OTHER_TOPIC].map((name): FigureTopic => ({ name, count: 0, libraries: [] }));
  for (const [library, count] of [...counts].sort(([a], [b]) => a.title.localeCompare(b.title))) {
    const name = topicOf(library), topic = topics.find(t => t.name === name)!;
    topic.count += count;
    topic.libraries.push({ library, count });
  }
  return topics.filter(t => t.count);
}

const RECENT_KEY = 'pdfy.recentFigures';
const RECENT_KEPT = 8;
function savedRecent(): unknown[] {
  try { const list: unknown = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]'); return Array.isArray(list) ? list : []; } catch { return []; }
}

/** The figures you added last, newest first. Those whose library has gone are left out. */
export function recentFigures(libraries: FigureLibrary[]): FigureHit[] {
  return savedRecent().flatMap(entry => {
    const [id, index] = Array.isArray(entry) ? entry : [], library = libraries.find(l => l.id === id), name = library?.names[index - 1];
    return library && name ? [{ library, index, name }] : [];
  });
}

export function rememberFigure({ library, index }: FigureHit) {
  const entry = [library.id, index], same = JSON.stringify(entry);
  try { localStorage.setItem(RECENT_KEY, JSON.stringify([entry, ...savedRecent().filter(e => JSON.stringify(e) !== same)].slice(0, RECENT_KEPT))); } catch { /* Storage may be off. */ }
}

/** The shapes of each figure in a library file. */
export const readLibrary = (data: unknown): unknown[] => libraryItems(data).map(item => item.elements);

const loaded = new Map<string, Promise<LibraryItem[]>>();
function loadLibrary(library: FigureLibrary): Promise<LibraryItem[]> {
  // Your own library can gain figures, so it is read again when it has.
  const key = library.own ? `${library.id}/${library.count}` : library.id;
  let items = loaded.get(key);
  // Put back at the end, so the library used longest ago is the one let go.
  if (items) loaded.delete(key);
  else {
    items = (library.own ? readOwn(library.id) : readJson(library.file)).then(libraryItems);
    items.catch(() => loaded.delete(key));
  }
  loaded.set(key, items);
  if (loaded.size > LIBRARIES_KEPT) loaded.delete(loaded.keys().next().value!);
  return items;
}

async function loadItem(library: FigureLibrary, index: number): Promise<LibraryItem> {
  const items = await loadLibrary(library);
  if (!(index >= 1 && index <= items.length)) throw new Error(`${library.title} has no figure ${index}.`);
  return items[index - 1];
}

/** A figure ready to draw as a picture. */
export const loadFigure = async (library: FigureLibrary, index: number) => readFigure((await loadItem(library, index)).elements);

/** A figure as the drawing it is, with its raw elements. */
export async function loadScene(library: FigureLibrary, index: number): Promise<Scene> {
  const { elements, raw } = await loadItem(library, index);
  if (!Array.isArray(elements)) throw new Error('This figure is damaged.');
  return readScene({ elements, files: isObject(raw) ? raw.files : undefined });
}

// ---- A figure as a picture ----

interface Part { box: number[]; draw(ctx: Ctx, thinnest: number): void }
/** Shapes ready to draw, and the area they cover in the library's own units. missing counts those a picture cannot show. */
export interface Figure { parts: Part[]; x: number; y: number; width: number; height: number; missing: number }

/** Installed fonts closest to Excalidraw's, by its font number. Anything else is handwriting. */
const FONTS: Record<number, string> = {
  2: FONT_CSS.helvetica, 3: `"Cascadia Code", ${FONT_CSS.courier}`, 6: `Nunito, "Segoe UI", ${FONT_CSS.helvetica}`,
  8: `"Cascadia Code", ${FONT_CSS.courier}`, 9: FONT_CSS.helvetica,
};
const HANDWRITING = 'Excalifont, Virgil, "Segoe Print", "Comic Sans MS", cursive';
const DRAWN = new Set(['rectangle', 'diamond', 'ellipse', 'text', 'line', 'arrow', 'freedraw']);

function trace(ctx: Ctx, segs: Seg[]) {
  ctx.beginPath();
  for (const s of segs) {
    if (s[0] === 'M') ctx.moveTo(s[1], s[2]);
    else if (s[0] === 'L') ctx.lineTo(s[1], s[2]);
    else if (s[0] === 'C') ctx.bezierCurveTo(s[1], s[2], s[3], s[4], s[5], s[6]);
    else ctx.closePath();
  }
}

function paintFill(ctx: Ctx, segs: Seg[], paint: string, style: unknown, width: number, [x0, y0, x1, y1]: number[]) {
  trace(ctx, segs);
  if (style !== 'hachure' && style !== 'cross-hatch' && style !== 'zigzag') { ctx.fillStyle = paint; ctx.fill('evenodd'); return; }
  const reach = Math.hypot(x1 - x0, y1 - y0) / 2, gap = Math.max(width * 4, 2, reach / 200);
  ctx.save();
  ctx.clip('evenodd');
  ctx.translate((x0 + x1) / 2, (y0 + y1) / 2);
  ctx.rotate((-41 * Math.PI) / 180);
  ctx.strokeStyle = paint;
  ctx.lineWidth = Math.max(width / 2, 0.5);
  ctx.beginPath();
  for (let d = -reach; d <= reach; d += gap) {
    ctx.moveTo(-reach, d); ctx.lineTo(reach, d);
    if (style === 'cross-hatch') { ctx.moveTo(d, -reach); ctx.lineTo(d, reach); }
  }
  ctx.stroke();
  ctx.restore();
}

/** Prepares one shape. Damaged and unknown shapes, and those that show nothing, give null and are left out. */
function readPart(el: Raw, labels: Map<unknown, number[]>): Part | null {
  const f = formOf(el);
  if (!f || !DRAWN.has(f.type) || showsNothing(el, f)) return null;
  const stroke = colour(el.strokeColor, INK), fill = f.fill && colour(el.backgroundColor, null);
  const broken = el.strokeStyle === 'dashed' || el.strokeStyle === 'dotted';
  const width = num(el.strokeWidth, 1, 0, 200) + (broken ? 0.5 : 0), line = f.width + (broken ? 0.5 : 0);
  const dash = !broken ? [] : el.strokeStyle === 'dashed' ? [8, 8 + width] : [1.5, 6 + width];
  const opacity = num(el.opacity, 100, 0, 100) / 100, box = areaOf(el, f, line), [cx, cy] = f.centre, heads = headsOnLine(el, f, width);
  const gap = f.type === 'arrow' ? labels.get(el.id) : undefined;

  const write = (ctx: Ctx) => {
    const lines = String(el.text).slice(0, MAX_TEXT).split(/\r?\n/), [x0, y0, x1, y1] = f.box;
    const size = num(el.fontSize, 20, 1, 2000), step = (y1 - y0) / lines.length || size * 1.25;
    const family = (typeof el.fontFamily === 'number' && FONTS[el.fontFamily]) || HANDWRITING;
    const align = el.textAlign === 'center' || el.textAlign === 'right' ? el.textAlign : 'left';
    ctx.font = `${size}px ${family}`;
    // The original font may be narrower than the one on this PC, so the words shrink to fit their box.
    const widest = lines.reduce((n, l) => Math.max(n, ctx.measureText(l).width), 0);
    if (x1 > x0 && widest > x1 - x0) ctx.font = `${(size * (x1 - x0)) / widest}px ${family}`;
    ctx.fillStyle = stroke!;
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    lines.forEach((l, i) => ctx.fillText(l, align === 'left' ? x0 : align === 'right' ? x1 : cx, y0 + (i + 0.5) * step));
  };
  return {
    box,
    draw(ctx, thinnest) {
      ctx.globalAlpha = opacity;
      if (gap) {
        ctx.beginPath();
        ctx.rect(box[0] - 1, box[1] - 1, box[2] - box[0] + 2, box[3] - box[1] + 2);
        ctx.rect(gap[0], gap[1], gap[2], gap[3]);
        ctx.clip('evenodd');
      }
      // Each shape turns about the middle of its own outline.
      ctx.translate(cx, cy); ctx.rotate(f.angle); ctx.translate(-cx, -cy);
      if (f.type === 'text') { write(ctx); return; }
      ctx.lineCap = ctx.lineJoin = 'round';
      if (fill) paintFill(ctx, f.segs, fill, el.fillStyle, width, f.box);
      if (!stroke || !width) return;
      ctx.strokeStyle = stroke;
      ctx.lineWidth = Math.max(line, thinnest);
      ctx.setLineDash(dash);
      trace(ctx, f.segs);
      ctx.stroke();
      ctx.setLineDash([]);
      for (const head of heads) {
        trace(ctx, head.segs);
        if (head.fill) { ctx.fillStyle = head.fill === 'white' ? '#ffffff' : stroke; ctx.fill(); }
        ctx.stroke();
      }
    },
  };
}

/** Reads one figure's shapes, in drawing order. Groups need nothing more: their shapes keep their places. */
export function readFigure(elements: unknown): Figure {
  if (!Array.isArray(elements)) throw new Error('This figure is damaged.');
  const list = elements.filter(isObject).filter(el => el.isDeleted !== true);
  if (list.reduce((n, el) => n + (Array.isArray(el.points) ? el.points.length : 1), 0) > MAX_POINTS) throw new Error('This figure is too detailed to draw.');
  // An arrow is broken where its label sits, so the words stay readable.
  const labels = new Map<unknown, number[]>();
  for (const el of list) {
    if (el.type !== 'text' || typeof el.containerId !== 'string') continue;
    const place = [el.x, el.y, el.width, el.height];
    if (place.every(ok)) labels.set(el.containerId, place);
  }
  const parts: Part[] = [];
  let missing = 0;
  for (const el of list) {
    const part = readPart(el, labels), f = part ? null : formOf(el);
    if (part) parts.push(part);
    else if (!f || !showsNothing(el, f)) missing++;
  }
  if (!parts.length) throw new Error('This figure has nothing that can be drawn.');
  const box = parts.reduce((b, { box: p }) => [Math.min(b[0], p[0]), Math.min(b[1], p[1]), Math.max(b[2], p[2]), Math.max(b[3], p[3])], [Infinity, Infinity, -Infinity, -Infinity]);
  return { parts, x: box[0] - 2, y: box[1] - 2, width: box[2] - box[0] + 4, height: box[3] - box[1] + 4, missing };
}

/** Draws a figure with its top left corner at the origin. Lines are never thinner than minLine pixels. */
export function drawFigure(ctx: Ctx, figure: Figure, scale: number, minLine = 0) {
  ctx.save();
  ctx.scale(scale, scale);
  ctx.translate(-figure.x, -figure.y);
  for (const part of figure.parts) { ctx.save(); part.draw(ctx, minLine / scale); ctx.restore(); }
  ctx.restore();
}

/** The figure as a picture with a clear background, stored like any inserted image. */
export async function figureAsset(figure: Figure, style?: string): Promise<ImageAsset> {
  const k = PICTURE_SIDE / Math.max(figure.width, figure.height);
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(figure.width * k)), Math.max(1, Math.round(figure.height * k)));
  drawFigure(canvas.getContext('2d')!, figure, k);
  const asset = await assetFromBlob(await canvas.convertToBlob({ type: 'image/png' }), style);
  // Figures are drawn for white paper. Looking at the pixels would take the dark lines for the background.
  return { ...asset, analysis: { bg: [255, 255, 255], surface: null, text: [30, 30, 30], isDark: false, photos: [] } };
}

// ---- Placing ----

/** Shapes can be edited one by one. A picture looks more hand-drawn, but is one flat object. */
export type InsertAs = 'shapes' | 'picture';
export interface Placed { annots: Annot[]; notes: Note[] }

/** A drawing ready to put on a page, upright and in proportion: filling an area, or at a readable size around a point. */
export async function placeScene(page: PageRef, scene: Scene, as: InsertAs, name: string, where: Where = {}, author?: string, style?: string): Promise<Placed> {
  if (as === 'shapes') {
    const { annots, notes } = await toNative(page, scene, { where, author, decode: assetFromBlob });
    // Alone, the object is the figure. The parts of a larger one are told apart by what they are.
    if (annots.length === 1 && name) annots[0].name ??= name;
    return { annots, notes };
  }
  const figure = readFigure(scene.elements), asset = await figureAsset(figure, style), { k, left, top } = fitOnPage(page, figure.width, figure.height, where);
  const annot = { ...makeImageAnnot(page, asset, left, top, figure.width * k, figure.height * k, author), contents: name };
  return { annots: [annot], notes: figure.missing ? [{ note: 'Shape that a picture cannot show: left out.', count: figure.missing }] : [] };
}

const livingOn = (page: PageRef) => page.annots.filter(a => !page.removed.includes(a.importedFrom ?? ''));

/** The drawing to save or copy for Excalidraw: the chosen objects with the rest of their groups, or all that is on the page. */
export function exportScene(page: PageRef, ids?: string[]) {
  const live = livingOn(page), chosen = ids?.length ? withGroups(live, ids) : null;
  return toScene(page, chosen ? live.filter(a => chosen.has(a.id)) : live);
}

/** Puts objects in the place of others as one undo step. Arrows held by them follow, or let go of those that are gone. */
export function swapObjects(session: Session, page: PageRef, before: Annot[], after: Annot[], label: string) {
  const old = [...page.annots], removed = [...page.removed], out = new Set(before), now = new Map(after.map(a => [a.id, a]));
  const pairs = before.flatMap(b => { const a = now.get(b.id); return a && a !== b ? [{ before: b, after: a }] : []; });
  const outside = new Map(linkEdits(old, pairs).filter(e => !out.has(e.before)).map(e => [e.before.id, e.after]));
  const others = old.filter(a => !out.has(a)).map(a => outside.get(a.id) ?? a);
  for (const e of unlink(others, new Set(before.filter(b => !now.has(b.id)).map(b => b.id)))) others[others.indexOf(e.before)] = e.after;
  // The new ones go where the first of the old ones was.
  const next = [...others];
  next.splice(old.findIndex(a => out.has(a)), 0, ...after);

  const kept = new Set(next.map(a => a.importedFrom)), gone = before.filter(a => a.importedFrom && !kept.has(a.importedFrom)).flatMap(a => [a.importedFrom!, ...(a.importedReplies ?? [])]);
  // The PDF engine draws the ones still as they are in the file, so it has to stop, and start again on Undo.
  const filed = old.filter(a => a.importedFrom && !next.includes(a)).map(a => a.importedFrom!);
  const storage = page.source ? session.sources.get(page.source)?.pdf.annotationStorage as unknown as { setValue(id: string, value: object): void } | undefined : undefined;
  const apply = (list: Annot[], away: string[]) => {
    page.annots = [...list];
    page.removed = [...away];
    const drawn = new Set(list.filter(a => a.ghost).map(a => a.importedFrom));
    for (const id of filed) storage?.setValue(id, { noView: !drawn.has(id) });
    session.emit({ kind: 'annots', pageIds: filed.length ? [page.id, `render:${page.id}`] : [page.id] });
  };
  const done = [...removed, ...gone];
  apply(next, done);
  session.record({ label, undo: () => apply(old, removed), redo: () => apply(next, done) });
}

// ---- The agent's tools ----

/** Those that need no document, and those that work on a page. */
export const LIBRARY_TOOLS = ['search_figures', 'inspect_figure', 'get_more_figures'];
export const FIGURE_TOOLS = ['insert_figure', 'insert_excalidraw', 'export_excalidraw', 'edit_excalidraw', 'add_figures'];
const MAX_IDS = 1500;

function only(args: Raw, allowed: string[]) {
  const extra = Object.keys(args).find(k => !allowed.includes(k));
  if (extra !== undefined) throw new Error(`${extra.slice(0, 60)} is not accepted here. Use: ${allowed.join(', ')}.`);
}

function whole(value: unknown, name: string, min: number, max: number): number {
  if (!Number.isInteger(value) || Number(value) < min || Number(value) > max) throw new Error(`${name} must be a whole number from ${min} to ${max}.`);
  return Number(value);
}

function libraryOf(libraries: FigureLibrary[], id: unknown): FigureLibrary {
  const library = libraries.find(l => l.id === id);
  if (!library) throw new Error('No figure library with that library_id. Call search_figures first.');
  return library;
}

function pageArea(page: PageRef, value: unknown): Annot['rect'] {
  if (!Array.isArray(value) || value.length !== 4 || !value.every(v => typeof v === 'number' && Number.isFinite(v))) throw new Error('rect must be [left, bottom, right, top] in PDF points.');
  const [l, b, r, t] = value as Annot['rect'], box = page.crop ?? page.view;
  if (r <= l || t <= b || l < box[0] || b < box[1] || r > box[2] || t > box[3]) throw new Error('rect must have positive size and fit within the page crop box.');
  return [l, b, r, t];
}

/** The words to look for and the part of the results to give. */
function paging(args: Raw) {
  const query = args.query ?? '';
  if (typeof query !== 'string' || query.length > 200) throw new Error('query must be text, at most 200 characters.');
  const offset = whole(args.offset ?? 0, 'offset', 0, 1_000_000), limit = whole(args.limit ?? 50, 'limit', 1, 200);
  return { query, page: <T>(all: T[]) => ({ total: all.length, offset, next_offset: offset + limit < all.length ? offset + limit : null, items: all.slice(offset, offset + limit) }) };
}

async function searchTool(args: Raw, check: () => void) {
  only(args, ['query', 'library_id', 'offset', 'limit']);
  const { query, page } = paging(args), libraries = await loadCatalog();
  check();
  const id = args.library_id === undefined ? '' : libraryOf(libraries, args.library_id).id;
  if (!id && !query.trim()) {
    const { items, ...rest } = page(libraries);
    return { ...rest, libraries: items.map(l => ({ library_id: l.id, title: l.title, count: l.count })) };
  }
  const { items, ...rest } = page(searchFigures(libraries, query, id));
  return { ...rest, figures: items.map(f => ({ library_id: f.library.id, library: f.library.title, index: f.index, name: f.name })) };
}

/** Goes online: lists the public libraries, or adds the one named by source to those on this computer. */
async function moreTool(args: Raw, check: () => void) {
  only(args, ['query', 'offset', 'limit', 'source']);
  const { query, page } = paging(args), list = await onlineLibraries();
  check();
  if (args.source !== undefined) {
    const found = list.find(l => l.source === args.source);
    if (!found) throw new Error('No public library with that source. Call get_more_figures without it first.');
    const { id, title, count } = await addOnline(found);
    return { added: true, library_id: id, title, count };
  }
  const here = await loadCatalog().catch(() => []), { items, ...rest } = page(searchOnline(list, query));
  return { ...rest, libraries: items.map(l => ({ source: l.source, title: l.title, about: l.about, author: l.author, already_here: alreadyHere(here, l) })) };
}

async function pickFigure(args: Raw) {
  const library = libraryOf(await loadCatalog(), args.library_id), index = whole(args.index, 'index', 1, library.count);
  return { library, index, name: library.names[index - 1], scene: await loadScene(library, index) };
}

/** The drawing given as elements, which may be short ones, or as a file. */
async function givenScene(args: Raw, file?: FileSystemFileHandle): Promise<Scene> {
  if ((args.elements === undefined) === (args.path === undefined)) throw new Error('Give either elements or path.');
  if (args.elements !== undefined) return readScene(completeElements(args.elements));
  if (!file) throw new Error('Opening a disk path requires the Windows app connector. Give its elements instead.');
  return readScene(await (await file.getFile()).text());
}

/** The objects named, each with the rest of its group, in the order they are drawn. */
function named(page: PageRef, value: unknown): Annot[] {
  if (!Array.isArray(value) || !value.length || value.length > MAX_IDS || !value.every(id => typeof id === 'string')) throw new Error(`annotation_ids must list 1 to ${MAX_IDS} ids.`);
  const live = livingOn(page), ids = withGroups(live, value);
  if (!value.every(id => live.some(a => a.id === id))) throw new Error('No annotation with that id on this page. Call read_page again.');
  return live.filter(a => ids.has(a.id));
}

/** What each object is, so that an agent can connect, animate or change it. Hatching and the like only complete another one. */
const listed = (annots: Annot[]) => annots.filter(a => !a.excalidraw?.of).map(a => ({ annotation_id: a.id, type: a.kind, excalidraw_id: a.excalidraw?.el?.id, text: a.text?.slice(0, 80) }));

async function editTool(args: Raw, session: Session, page: PageRef, author: string, check: () => void) {
  only(args, ['document_id', 'page', 'annotation_ids', 'edits']);
  const before = named(page, args.annotation_ids);
  if (before.some(a => !a.author?.startsWith('Agent: '))) throw new Error('Only annotations added by an agent can be changed.');
  if (before.some(a => a.locked)) throw new Error('One of these is locked. Unlock it with update_annotation only if the user wants it changed.');
  const { after, notes } = await editNative(page, before, args.edits, { author, decode: assetFromBlob });
  check();
  if (!before.every(a => page.annots.includes(a))) throw new Error('These annotations changed while the call was running. Call read_page again.');
  if (after.length) {
    // The empty edge of a text box may lie outside the page.
    const [l, b, r, t] = boundsOf(after), box = page.crop ?? page.view, slack = TEXT_PAD + 1;
    if (l < box[0] - slack || b < box[1] - slack || r > box[2] + slack || t > box[3] + slack) throw new Error('The result does not fit on the page. Move it or make it smaller.');
  }
  const changed = after.length !== before.length || after.some((a, i) => a !== before[i]);
  if (changed) swapObjects(session, page, before, after, 'Agent: edit drawing');
  return { document_id: session.id, page: args.page, changed, objects: listed(after), removed: before.filter(b => !after.some(a => a.id === b.id)).map(b => b.id), notes, author };
}

/** Reads any annotations, not only the agent's own, because it changes nothing. */
async function exportTool(args: Raw, session: Session, page: PageRef) {
  only(args, ['document_id', 'page', 'annotation_ids']);
  const { scene, skipped, notes, ids } = await toScene(page, args.annotation_ids === undefined ? livingOn(page) : named(page, args.annotation_ids));
  if (!scene.elements.length) throw new Error('There is nothing here that Excalidraw can show.');
  return { document_id: session.id, page: args.page, scene: sceneFile(scene), element_ids: Object.fromEntries(ids), left_out: skipped.map(s => ({ annotation_id: s.id, type: s.kind })), notes };
}

/** Adds to the libraries kept on this computer: a library file, or what is drawn on a page as a figure to use again. */
async function addTool(args: Raw, session: Session | undefined, page: PageRef | undefined, check: () => void, file?: FileSystemFileHandle) {
  if (args.path !== undefined) {
    only(args, ['path']);
    if (!file) throw new Error('Opening a disk path requires the Windows app connector.');
    const read = readExcalidraw(await (await file.getFile()).text());
    if (read.kind !== 'library') throw new Error('That file is a drawing, not a library. Put it on a page with insert_excalidraw.');
    check();
    const { id, title, count } = await addLibrary(file.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' '), read.data);
    return { added: true, library_id: id, title, count };
  }
  only(args, ['document_id', 'page', 'annotation_ids', 'name']);
  if (!session || !page) throw new Error('Give path, or document_id and page.');
  if (typeof args.name !== 'string' || !args.name.trim() || args.name.length > 200) throw new Error('name must be nonempty text, at most 200 characters.');
  const { scene, skipped } = await toScene(page, args.annotation_ids === undefined ? livingOn(page) : named(page, args.annotation_ids));
  if (!scene.elements.length) throw new Error('There is nothing here that Excalidraw can show.');
  check();
  const { id, title, count, names } = await saveFigure(args.name, scene);
  return { added: true, library_id: id, title, index: count, name: names[count - 1], left_out: skipped.map(s => ({ annotation_id: s.id, type: s.kind })) };
}

/** Runs one figure tool. check throws when access is off, or the document or page has gone. files holds the file that path names. */
export async function figureTool(name: string, args: Record<string, unknown>, session?: Session, page?: PageRef, author = 'Agent: MCP client', check: () => void = () => {}, files: FileSystemFileHandle[] = []) {
  check();
  if (name === 'search_figures') return searchTool(args, check);
  if (name === 'get_more_figures') return moreTool(args, check);
  if (name === 'inspect_figure') {
    only(args, ['library_id', 'index']);
    const { library, index, name: label, scene } = await pickFigure(args);
    return { library_id: library.id, library: library.title, index, name: label, summary: await describeScene(scene), elements: scene.elements };
  }
  if (!FIGURE_TOOLS.includes(name)) throw new Error(`Unknown tool: ${name}`);
  if (name === 'add_figures') return addTool(args, session, page, check, files[0]);
  if (!session || !page) throw new Error(`${name} needs document_id and page.`);
  if (name === 'edit_excalidraw') return editTool(args, session, page, author, check);
  if (name === 'export_excalidraw') return exportTool(args, session, page);

  const library = name === 'insert_figure';
  only(args, ['document_id', 'page', 'rect', 'as', ...(library ? ['library_id', 'index'] : ['elements', 'path'])]);
  if (args.as !== undefined && args.as !== 'shapes' && args.as !== 'picture') throw new Error('as must be shapes or picture.');
  // A page not shown yet still has a guessed size. Reading it gives the real one.
  if (!page.sized) await session.pdfPage(page);
  const area = args.rect === undefined ? undefined : pageArea(page, args.rect), as = args.as ?? 'shapes';
  const figure = library ? await pickFigure(args) : { name: 'Excalidraw drawing', scene: await givenScene(args, files[0]) };
  check();
  const { annots, notes } = await placeScene(page, figure.scene, as, figure.name, { area }, author);
  check();
  session.addAnnots(page, annots, library ? 'Agent: insert figure' : 'Agent: insert drawing');
  return {
    document_id: session.id, page: args.page, annotation_id: annots[0].id, type: as === 'shapes' ? 'shapes' : 'image', rect: as === 'shapes' ? boundsOf(annots) : annotBounds(annots[0]), objects: listed(annots),
    ...('library' in figure ? { library_id: figure.library.id, index: figure.index } : {}), name: figure.name, notes, author,
  };
}
