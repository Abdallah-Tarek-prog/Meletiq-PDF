// Changes the size of pages. Everything on them is scaled evenly and centred, so nothing is stretched or
// cut off. A page is changed inside a copy of the file it came from, so text stays text, and the
// contents list, links, layers and forms of the rest of the document stay connected to their pages.

import type { PDFArray as PdfArray, PDFDict as PdfDict, PDFObject as PdfObject, PDFPage as PdfPage } from '@cantoo/pdf-lib';
import { openPdf } from '../core/engine';
import { remapAnnot } from '../core/geometry';
import { pageRotation, viewportFor, type Annot, type PageRef } from '../core/model';
import type { Session, Source } from '../core/session';
import { onlyRestacked } from '../core/stack';
import { readMarker, withMarker } from '../study/markdown';
import { loadGhosts, pendingLooks } from '../view/widgets';

/** A page's size as it is seen, after turning and cropping, in PDF points. */
export interface Size { width: number; height: number }

export interface RescaleArgs {
  mode: 'common' | 'page' | 'custom';
  /** For 'page': the page to match, counting from 1. */
  reference_page?: number;
  /** For 'custom': the new size as seen on screen, in points. */
  width?: number;
  height?: number;
}

export interface RescaleResult extends Size {
  /** False when the page already had that size, and nothing was touched. */
  changed: boolean;
  document_id: string;
  page: number;
  scale: number;
  box: PageRef['view'];
  rotation: number;
}

/** A page that cannot be rescaled safely. `what` is the reason in a few words, for a list of pages left alone. */
export class Refused extends Error {
  constructor(message: string, readonly what: string) { super(message); }
}

/** Where things move to: every point becomes x * k + this.x, y * k + this.y. */
export interface Fit { k: number; x: number; y: number }

export const MIN_SIDE = 36;
export const MAX_SIDE = 14400;
const SAME = 0.1;
/** Crash recovery keeps no copy of a larger file, and a rescaled one is no longer the file on disk. */
const MAX_FILE = 100 * 1024 * 1024;

const round = (n: number, places = 100) => Math.round(n * places) / places;

export const pageSize = (page: PageRef): Size => { const { width, height } = viewportFor(page, 1); return { width, height }; };

/** The size most pages have. When two are equally common, one this page does not already have wins. */
export async function commonSize(session: Session, page: PageRef, check: () => void = () => {}): Promise<Size> {
  const key = (s: Size) => `${Math.round(s.width)}x${Math.round(s.height)}`;
  const groups = new Map<string, { size: Size; count: number }>();
  for (const p of session.pages) {
    if (!p.sized) {
      try { await session.pdfPage(p); } catch { continue; /* A damaged page has no say. */ }
      check();
    }
    const size = pageSize(p), group = groups.get(key(size));
    if (group) group.count++; else groups.set(key(size), { size, count: 1 });
  }
  const own = key(pageSize(page));
  const [best] = [...groups].sort(([a, x], [b, y]) => y.count - x.count || Number(a === own) - Number(b === own));
  return best ? best[1].size : pageSize(page);
}

async function targetSize(session: Session, page: PageRef, args: RescaleArgs, check: () => void): Promise<Size> {
  if (args.mode === 'common') return commonSize(session, page, check);
  if (args.mode === 'page') {
    const other = session.pages[Number(args.reference_page) - 1];
    if (!other) throw new Error(`Choose a page between 1 and ${session.pages.length}.`);
    await session.pdfPage(other);
    return pageSize(other);
  }
  const { width = NaN, height = NaN } = args;
  if (![width, height].every(n => n >= MIN_SIDE && n <= MAX_SIDE)) throw new Error(`Width and height must be ${MIN_SIDE} to ${MAX_SIDE} points.`);
  return { width, height };
}

/** The new page box, and how the part of the page that shows now fits in the middle of it. */
export function fitPage(page: PageRef, size: Size): { view: PageRef['view']; fit: Fit } {
  const [x0, y0, x1, y1] = page.crop ?? page.view;
  // The box is measured before the page is turned.
  const turned = pageRotation(page) % 180 !== 0;
  const w = turned ? size.height : size.width, h = turned ? size.width : size.height;
  const k = Math.min(w / (x1 - x0), h / (y1 - y0));
  if (!(k > 0) || !Number.isFinite(k)) throw new Refused('This page has no usable size.', 'no usable size');
  return { view: [0, 0, w, h], fit: { k, x: (w - (x1 - x0) * k) / 2 - x0 * k, y: (h - (y1 - y0) * k) / 2 - y0 * k } };
}

const moveRect = (r: number[], { k, x, y }: Fit, pad = 0): Annot['rect'] => [r[0] * k + x - pad, r[1] * k + y - pad, r[2] * k + x + pad, r[3] * k + y + pad];

/** Text boxes have 4 points of padding at any size. A smaller box gets the difference back, so every line still fits. */
const textRect = (r: number[], fit: Fit) => moveRect(r, fit, 4 * Math.max(0, 1 - fit.k));

/** An annotation at its new place and size, with its line width, text size and measurements to match. */
export function scaleAnnot(a: Annot, fit: Fit): Annot {
  const { k, x, y } = fit;
  const out = remapAnnot(a, [0, 0, 1, 1], [x, y, x + k, y + k]);
  const text = a.kind === 'text' || a.kind === 'callout';
  const size = a.fontSize ?? (text ? 12 : a.kind === 'math' ? 16 : 0);
  out.width = a.width * k;
  if (size) out.fontSize = size * k;
  if (a.round) out.round = a.round * k;
  if (a.kind === 'measure') out.measureScale = (a.measureScale ?? 1 / 72) / k;
  if (text && !a.markdown) out.rect = textRect(a.rect, fit);
  return out;
}

// ---- The file ----

interface PageJob {
  index: number;
  /** Another page of the document goes on showing this same page, so the rescaled one is added at the end instead. */
  copy: boolean;
  /** What shows of the page now. */
  box: number[];
  view: PageRef['view'];
  fit: Fit;
}

interface FileJob {
  /** How many pages the viewer sees. The writer must agree, or it would change the wrong page. */
  pages: number;
  password?: string;
  jobs: PageJob[];
}

/** Where a rescaled page is in the file. For a copied page, `ids` leads from its old annotation ids to the new ones. */
interface Placed { index: number; ids: Map<string, string> }

/** Things that work by themselves, and would not survive being resized from the outside. */
const INTERACTIVE: Record<string, string | undefined> = {
  Widget: 'form fields or a signature', Screen: 'embedded media', Movie: 'embedded media', Sound: 'embedded media',
  RichMedia: 'embedded media', '3D': 'a 3D model',
};

/** Which numbers of a link target are across (x) and which are up (y). */
const DEST_AXES: Record<string, string | undefined> = { XYZ: 'xy', FitH: 'y', FitBH: 'y', FitV: 'x', FitBV: 'x', FitR: 'xyxy' };

/** An object's id the way the viewing engine writes it. */
const idOf = (ref: { objectNumber: number; generationNumber: number }) => `${ref.objectNumber}R${ref.generationNumber || ''}`;

/**
 * The same file with some of its pages rescaled, read and written once however many there are. Object numbers
 * do not change, so annotations keep their ids. `placed` follows the order of the jobs, with the reason in the
 * place of a page that was left as it was.
 */
export async function rescaleFile(bytes: Uint8Array, job: FileJob): Promise<{ bytes: Uint8Array; pages: number; placed: (Placed | Refused)[] }> {
  // Loaded on first use, so starting the app does not wait for the PDF writer.
  const { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFInvalidObject, PDFName, PDFNumber, PDFRef, PDFStream, PDFString } = await import('@cantoo/pdf-lib');
  const N = (s: string) => PDFName.of(s);
  const doc = await PDFDocument.load(bytes, { password: job.password ?? '', updateMetadata: false, throwOnInvalidObject: false, parseSpeed: 500 });
  const ctx = doc.context;
  if (doc.getPageCount() !== job.pages || ctx.enumerateIndirectObjects().some(([, o]) => o instanceof PDFInvalidObject)) {
    throw new Refused('This file has damaged parts that could be lost, so nothing was changed.', 'a damaged file');
  }

  const annotsOf = (p: PdfPage) => { const a = p.node.lookup(N('Annots')); return a instanceof PDFArray ? a : PDFArray.withContext(ctx); };
  const seen = new Set<PdfObject | undefined>(), fits = new Map<PdfObject, Fit>();
  const resize = async ({ index, copy, box, view, fit }: PageJob): Promise<Placed | Refused> => {
    const { k, x, y } = fit;
    let page = doc.getPage(index);
    const original = annotsOf(page);
    for (let i = 0; i < original.size(); i++) {
      const a = original.lookup(i), type = a instanceof PDFDict ? a.lookup(N('Subtype')) : undefined;
      const what = type instanceof PDFName ? INTERACTIVE[type.decodeText()] : undefined;
      if (what) return new Refused(`This page has ${what}, which rescaling could break. Nothing was changed.`, what);
    }

    const ids = new Map<string, string>();
    if (copy) {
      const [twin] = await doc.copyPages(doc, [index]);
      doc.addPage(twin);
      twin.node.delete(N('StructParents')); // The reading order for screen readers stays with the first one.
      const copies = annotsOf(twin);
      for (let i = 0; i < original.size(); i++) {
        const was = original.get(i), now = copies.get(i);
        if (was instanceof PDFRef && now instanceof PDFRef) ids.set(idOf(was), idOf(now));
        // Pinned files have an id of their own in the viewing engine.
        const a = original.lookup(i), b = copies.lookup(i);
        const file = a instanceof PDFDict ? a.get(N('FS')) : undefined, copied = b instanceof PDFDict ? b.get(N('FS')) : undefined;
        if (file instanceof PDFRef && copied instanceof PDFRef) ids.set(`attachmentRef:${idOf(file)}`, `attachmentRef:${idOf(copied)}`);
      }
      page = twin;
      index = doc.getPageCount() - 1;
    }
    const node = page.node;

    // 1. Annotations. Their looks are drawn to fit their boxes, so moving the boxes scales the looks too.
    const scaled = (a: PdfArray, at: (n: number, i: number) => number): PdfArray => {
      const out = PDFArray.withContext(ctx);
      for (let i = 0; i < a.size(); i++) {
        const v = a.lookup(i);
        out.push(v instanceof PDFArray ? scaled(v, at) : v instanceof PDFNumber ? PDFNumber.of(at(v.asNumber(), i)) : a.get(i));
      }
      return out;
    };
    const point = (n: number, i: number) => n * k + (i % 2 ? y : x);
    const length = (n: number) => n * k;
    const change = (dict: PdfDict, keys: string[], at: (n: number, i: number) => number) => {
      for (const key of keys) {
        const v = dict.lookup(N(key));
        if (v instanceof PDFArray) dict.set(N(key), scaled(v, at));
        else if (v instanceof PDFNumber) dict.set(N(key), PDFNumber.of(at(v.asNumber(), 0)));
      }
    };
    const annots = annotsOf(page);
    for (let i = 0; i < annots.size(); i++) {
      const a = annots.lookup(i);
      if (!(a instanceof PDFDict) || seen.has(a)) continue;
      seen.add(a);
      change(a, ['Rect', 'QuadPoints', 'L', 'Vertices', 'InkList', 'Path', 'CL'], point);
      change(a, ['RD', 'CO', 'Border', 'LL', 'LLE', 'LLO'], length);
      const border = a.lookup(N('BS'));
      if (border instanceof PDFDict) {
        const own = border.clone(ctx); // Several annotations may share one.
        change(own, ['W', 'D'], length);
        a.set(N('BS'), own);
      }
      const look = a.lookup(N('DA'));
      if (look instanceof PDFString || look instanceof PDFHexString) {
        a.set(N('DA'), PDFString.of(look.decodeText().replace(/([\d.]+)(\s+Tf\b)/, (_, size: string, rest: string) => `${round(+size * k, 1000)}${rest}`)));
      }
      // Boxes this app made remember their own place and text size in the comment field.
      const note = a.lookup(N('Contents'));
      const mark = note instanceof PDFString || note instanceof PDFHexString ? readMarker(note.decodeText()) : null;
      if (mark && Array.isArray(mark.data.r)) {
        const { r, size, font } = mark.data;
        const box = (font ? textRect : moveRect)(r as number[], fit).map(n => round(n));
        a.set(N('Contents'), PDFHexString.fromText(withMarker(mark.text, { ...mark.data, r: box, ...(Number(size) > 0 ? { size: Number(size) * k } : {}) })));
      }
    }

    // 2. Patterns and gradients are placed from the page's corner, whatever the drawing is scaled by. They
    // may be shared with other pages, so this page gets its own.
    const resources = node.Resources(), patterns = resources?.lookup(N('Pattern'));
    if (resources && patterns instanceof PDFDict) {
      const moved = patterns.clone(ctx);
      for (const [name, ref] of patterns.entries()) {
        const copy = ctx.lookup(ref)?.clone(ctx), dict = copy instanceof PDFStream ? copy.dict : copy;
        if (!copy || !(dict instanceof PDFDict)) continue;
        const own = dict.lookup(N('Matrix'));
        dict.set(N('Matrix'), scaled(own instanceof PDFArray ? own : ctx.obj([1, 0, 0, 1, 0, 0]), (n, i) => n * k + (i === 4 ? x : i === 5 ? y : 0)));
        moved.set(name, ctx.register(copy));
      }
      const own = resources.clone(ctx);
      own.set(N('Pattern'), moved);
      node.set(N('Resources'), own);
    }

    // 3. The drawing itself, clipped to what showed before, so cropped parts do not reappear in the margins.
    // The spare q and Q keep it in place in files that restore the drawing state too often, or not enough.
    const contents = node.lookup(N('Contents')), held = node.get(N('Contents'));
    const streams = contents instanceof PDFArray ? contents.asArray() : contents && held ? [held] : [];
    const n = (v: number) => +v.toFixed(6);
    const [left, bottom, right, top] = box;
    const start = `q q q ${n(k)} 0 0 ${n(k)} ${n(x)} ${n(y)} cm ${n(left)} ${n(bottom)} ${n(right - left)} ${n(top - bottom)} re W n q q q\n`;
    node.set(N('Contents'), ctx.obj([ctx.register(ctx.stream(start)), ...streams, ctx.register(ctx.stream('\nQ Q Q Q Q Q\n'))]));
    page.setMediaBox(0, 0, view[2], view[3]);
    page.setCropBox(0, 0, view[2], view[3]);
    for (const key of ['BleedBox', 'TrimBox', 'ArtBox', 'UserUnit', 'Thumb']) node.delete(N(key));
    fits.set(page.ref, fit);
    return { index, ids };
  };
  // Copies are made first, while the page they come from is still as it was.
  const placed: (Placed | Refused)[] = [];
  for (const copy of [true, false]) for (const [i, one] of job.jobs.entries()) if (one.copy === copy) placed[i] = await resize(one);
  if (!fits.size) return { bytes, pages: job.pages, placed };

  // 4. Links and contents entries that lead to a spot on these pages.
  const retarget = (o: PdfObject) => {
    const dict = o instanceof PDFStream ? o.dict : o;
    if (dict instanceof PDFDict) { for (const [, v] of dict.entries()) retarget(v); return; }
    if (!(o instanceof PDFArray)) return;
    const fit = o.size() > 2 ? fits.get(o.get(0)) : undefined, kind = fit && o.lookup(1);
    const axes = kind instanceof PDFName ? DEST_AXES[kind.decodeText()] : undefined;
    if (!fit || !axes) { for (const v of o.asArray()) retarget(v); return; }
    for (let i = 0; i < axes.length && i + 2 < o.size(); i++) {
      const v = o.lookup(i + 2);
      if (v instanceof PDFNumber) o.set(i + 2, PDFNumber.of(v.asNumber() * fit.k + (axes[i] === 'x' ? fit.x : fit.y)));
    }
  };
  for (const [, o] of ctx.enumerateIndirectObjects()) retarget(o);

  if (job.password) (await import('../core/lock')).lock(doc, { userPassword: job.password, ownerPassword: job.password });
  const out = await doc.save({ addDefaultPage: false, updateFieldAppearances: false, objectsPerTick: 500, ...(job.password ? { useObjectStreams: false } : {}) });
  return { bytes: out, pages: doc.getPageCount(), placed };
}

// ---- The open document ----

/**
 * Puts another version of a file in its place. Form answers, hidden annotations and chosen layers live
 * in the viewing engine, not in the file, so they are carried across.
 */
function switchVersion(session: Session, from: Source, to: Source) {
  for (const [key, value] of from.pdf.annotationStorage) to.pdf.annotationStorage.setValue(key, { ...value });
  to.formsEdited = from.formsEdited;
  to.ocg = from.ocg;
  session.sources.set(from.id, to);
}

/** Words from OCR and pictures, and screen-only ink, are kept outside the undo history, so they move both ways. */
function moveExtras(session: Session, id: string, fit: Fit) {
  const { k, x, y } = fit;
  for (const map of [session.ocrWords, session.pictureWords]) {
    const words = map.get(id);
    if (words) map.set(id, words.map(w => ({ ...w, x: w.x * k + x, y: w.y * k + y, w: w.w * k, h: w.h * k })));
  }
  const ink = session.temporaryInk.get(id);
  if (ink) session.temporaryInk.set(id, ink.map(a => scaleAnnot(a, fit)));
  // Search remembers where words are. An entry here, even an empty one, makes it read this page again.
  session.pictureWords.set(id, session.pictureWords.get(id) ?? []);
  session.pictureRevs.set(id, (session.pictureRevs.get(id) ?? 0) + 1);
}

/** Gives a page a new size as one undo step. `check` may throw to stop it, for example when the document has closed. */
export async function rescalePage(session: Session, page: PageRef, args: RescaleArgs, check: () => void): Promise<RescaleResult> {
  const { scales, left } = await rescalePages(session, [page], args, check);
  const refused = left.get(page);
  if (refused) throw refused;
  const { width, height } = pageSize(page), scale = scales.get(page);
  return {
    changed: scale !== undefined, document_id: session.id, page: session.indexOfPage(page) + 1, width: round(width), height: round(height),
    scale: round(scale ?? 1, 10000), box: page.crop ?? page.view, rotation: pageRotation(page),
  };
}

export interface RescaledPages {
  size: Size;
  /** The pages that changed, and by how much. Pages that already had the size are not in here. */
  scales: Map<PageRef, number>;
  /** The pages that could not be rescaled safely. They are as they were. */
  left: Map<PageRef, Refused>;
}

interface Plan { page: PageRef; view: PageRef['view']; fit: Fit; placed?: Placed }

/**
 * Gives pages one size, as one undo step. Pages that cannot be rescaled safely are left as they were, and the
 * rest go on. Nothing changes unless the whole job succeeds and nobody edited the document meanwhile. `basis`
 * is the page that breaks a tie for the most common size.
 */
export async function rescalePages(session: Session, pages: PageRef[], args: RescaleArgs, check: () => void,
  { basis = pages[0], step = () => {} }: { basis?: PageRef; step?: (fraction: number, text: string) => void } = {}): Promise<RescaledPages> {
  const revision = session.revision;
  const sources = new Map<string, Source>();
  for (const { source } of pages) {
    const src = source ? session.sources.get(source) : undefined;
    if (source && !src) throw new Error('The file this page came from is no longer open.');
    if (src) sources.set(src.id, src);
  }
  const guard = () => {
    check();
    if (session.revision !== revision || pages.some(p => session.indexOfPage(p) < 0) || [...sources].some(([id, src]) => session.sources.get(id) !== src)) {
      throw new Error(`The document changed meanwhile, so ${pages.length > 1 ? 'the pages were' : 'the page was'} left as ${pages.length > 1 ? 'they were' : 'it was'}. Try again.`);
    }
  };

  const left = new Map<PageRef, Refused>(), scales = new Map<PageRef, number>();
  for (const [i, page] of pages.entries()) {
    check();
    step((i / pages.length) * 0.4, `Reading page ${i + 1} of ${pages.length}…`);
    try {
      const pdfPage = await session.pdfPage(page);
      if (!pdfPage) continue;
      // Existing annotations must be listed first. Something else may be part-way through reading them.
      await loadGhosts(session, page, pdfPage);
      await pdfPage.getAnnotations({ intent: 'display' }).catch(() => []);
    } catch (err) { left.set(page, new Refused((err as Error).message, 'could not be read')); }
  }
  await Promise.all(pendingLooks);
  const size = await targetSize(session, basis, args, guard);
  guard();

  const plans: Plan[] = [];
  for (const page of pages) {
    const old = pageSize(page);
    if (left.has(page) || (Math.abs(old.width - size.width) < SAME && Math.abs(old.height - size.height) < SAME)) continue;
    try { plans.push({ page, ...fitPage(page, size) }); }
    catch (err) { if (!(err instanceof Refused)) throw err; left.set(page, err); }
  }

  /** The new version of one file, opened and checked. Null when none of its pages could be rescaled. */
  const prepare = async (src: Source, wanted: Plan[]) => {
    if (src.blob.size > MAX_FILE) throw new Refused('This file is over 100 MB, too large to rescale a page safely. Extract the page to its own file and rescale it there.', 'a file over 100 MB');
    // A file on disk may be saved over later, so its bytes are kept for undo.
    const kept = await session.keep(src);
    const bytes = new Uint8Array(await kept.arrayBuffer());
    guard();
    // A page of the file that is also shown elsewhere stays, and so does one already used for another copy.
    const changing = new Set(wanted.map(w => w.page));
    const taken = new Set(session.pages.filter(p => p.source === src.id && !changing.has(p)).map(p => p.index));
    const made = await rescaleFile(bytes, {
      pages: src.pdf.numPages, password: src.password,
      jobs: wanted.map(({ page, view, fit }) => {
        const copy = taken.has(page.index);
        taken.add(page.index);
        return { index: page.index, copy, box: page.crop ?? page.view, view, fit };
      }),
    });
    guard();
    wanted.forEach((w, i) => {
      const at = made.placed[i];
      if (at instanceof Refused) left.set(w.page, at); else w.placed = at;
    });
    if (!wanted.some(w => w.placed)) return null;

    const blob = new Blob([made.bytes as BlobPart], { type: 'application/pdf' });
    const opened = await openPdf(blob, async retry => (retry ? null : src.password ?? null));
    try {
      const indexes = new Map<PageRef, number>();
      for (const { page, view, placed } of wanted) {
        if (!placed) continue;
        indexes.set(page, placed.index);
        const result = await opened.pdf.getPage(placed.index + 1);
        if (opened.pdf.numPages !== made.pages || result.rotate !== page.baseRotate || result.view.some((v, i) => Math.abs(v - view[i]) > 0.01)) {
          throw new Error('The rescaled page did not come out right, so nothing was changed.');
        }
      }
      // The engine only finds a pinned file after reading the annotations of its page, and saving needs them.
      for (const p of session.pages) {
        if (p.source !== src.id || !p.annots.some(a => a.attachment?.fileId && !a.attachment.blob)) continue;
        await (await opened.pdf.getPage((indexes.get(p) ?? p.index) + 1)).getAnnotations();
      }
      guard();
    } catch (err) {
      await opened.close();
      throw err;
    }
    return { src, kept, blob, opened, wanted };
  };

  const ready: NonNullable<Awaited<ReturnType<typeof prepare>>>[] = [];
  try {
    for (const src of sources.values()) {
      const wanted = plans.filter(w => w.page.source === src.id);
      if (!wanted.length) continue;
      step(0.5, wanted.length > 1 ? `Rescaling ${wanted.length} pages…` : `Rescaling page ${session.indexOfPage(wanted[0].page) + 1}…`);
      try {
        const version = await prepare(src, wanted);
        if (version) ready.push(version);
      } catch (err) {
        if (!(err instanceof Refused)) throw err;
        for (const w of wanted) left.set(w.page, err);
      }
    }
    guard();
  } catch (err) {
    await Promise.all(ready.map(v => v.opened.close()));
    throw err;
  }

  // Nothing waits from here on, so the document cannot change under this.
  const swaps = ready.map(({ src, kept, blob, opened, wanted }) => {
    const closeOld = src.close, closeNew = opened.close;
    src.close = async () => { await Promise.all([closeOld(), closeNew()]); }; // Undo needs both, so they close together.
    src.blob = kept;
    const next: Source = { ...src, blob, kept: undefined, readFrom: opened.readFrom, intact: opened.intact, pdf: opened.pdf, password: opened.password };
    for (const { placed } of wanted) for (const [from, to] of placed?.ids ?? []) {
      const state = src.pdf.annotationStorage.getRawValue(from);
      if (state) next.pdf.annotationStorage.setValue(to, { ...state });
    }
    return { src, next };
  });

  type Look = Pick<PageRef, 'index' | 'view' | 'crop' | 'annots' | 'removed'>;
  const changes = plans.filter(w => !left.has(w.page)).map(({ page, view, fit, placed }) => {
    scales.set(page, fit.k);
    const rename = (id: string) => placed?.ids.get(id) ?? id;
    const before: Look = { index: page.index, view: page.view, crop: page.crop, annots: page.annots, removed: page.removed };
    const after: Look = {
      index: placed?.index ?? page.index, view, crop: null, removed: page.removed.map(rename),
      annots: page.annots.map(a => {
        const out = scaleAnnot(a, fit);
        if (out.importedFrom) out.importedFrom = rename(out.importedFrom);
        if (out.importedReplies) out.importedReplies = out.importedReplies.map(rename);
        if (out.attachment?.fileId) out.attachment = { ...out.attachment, fileId: rename(out.attachment.fileId) };
        if (out.drawn) out.drawn = { ...out.drawn, rect: remapAnnot({ ...a, rect: out.drawn.rect }, [0, 0, 1, 1], [fit.x, fit.y, fit.x + fit.k, fit.y + fit.k]).rect };
        // The one in the file is rescaled too, so saving can still move it as it is.
        if (onlyRestacked(a)) out.restacked = { ...out, restacked: undefined };
        return out;
      }),
    };
    return { page, before, after, fit, back: { k: 1 / fit.k, x: -fit.x / fit.k, y: -fit.y / fit.k } };
  });
  if (!changes.length) return { size, scales, left };

  const put = (redo: boolean) => {
    for (const { src, next } of swaps) { if (redo) switchVersion(session, src, next); else switchVersion(session, next, src); }
    for (const { page, before, after, fit, back } of changes) {
      const look = redo ? after : before;
      // A higher rev makes thumbnails draw the page again.
      Object.assign(page, look, { annots: [...look.annots], removed: [...look.removed], rev: (page.rev ?? 0) + 1 });
      moveExtras(session, page.id, redo ? fit : back);
    }
    session.emit({ kind: 'structure' });
  };
  put(true);
  session.record({ label: changes.length > 1 ? 'Rescale pages' : 'Rescale page', undo: () => put(false), redo: () => put(true) });
  return { size, scales, left };
}
