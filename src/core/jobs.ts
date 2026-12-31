// Talks to the background workers. Workers start on demand and stop when idle, so the memory of
// the save and theme engines is only used while they are working.

import type { BuildJob, BuildResult, Inspection, LookJob, SourceInput } from '../workers/edit.worker';
import { posterOf } from '../features/media';
import { canPrintToPdf } from '../features/office';
import { boxForSave, isRichBox } from '../study/box';
import type { ThemeJob, ThemeResult } from '../workers/theme.worker';
import type { Analysis, Palette } from '../theme/engine';
import type { BuildOptions, SaveAnnot, SavePage } from './model';
import { rgbaLine } from './text-raster';
import type { Annot, PageRef } from './model';
import { SourceChanged, type Session, type Source } from './session';
import { reaim } from './objects';
import { detailsOn, type GhostTag } from './records';
import { onlyRestacked } from './stack';
import { openPdf, renderToCanvas, type PDFDocumentProxy, type PDFPageProxy } from './engine';
import { annotBounds, transformAnnot } from './geometry';
import { pageRotation, toScreen, uid, viewportFor } from './model';
import { logError } from '../ui/dom';
import { getSettings } from './settings';

const IDLE_MS = 20000;

/** The background engine itself stopped, which says nothing about the file: the same job may well work in a new one. */
class EngineStopped extends Error { constructor(message: string) { super(message); this.name = 'EngineStopped'; } }

class WorkerHost<Req extends { id: number }, Res extends { id: number; ok: boolean; error?: string }> {
  private worker: Worker | null = null;
  private timer = 0;
  private next = 1;
  private pending = new Map<number, { resolve(r: Res): void; reject(e: Error): void; progress?: (p: number) => void }>();

  constructor(private url: string, private label: string) {}

  private start(): Worker {
    if (this.worker) return this.worker;
    const w = new Worker(this.url, { type: 'module' });
    w.onmessage = (e: MessageEvent<Res & { progress?: number; log?: string }>) => {
      if (e.data.log) { logError(this.label, new Error(e.data.log)); return; }
      const job = this.pending.get(e.data.id);
      if (!job) return;
      if (e.data.progress !== undefined && e.data.ok === undefined) { job.progress?.(e.data.progress); return; }
      this.pending.delete(e.data.id);
      if (e.data.ok) job.resolve(e.data);
      else job.reject(new Error(e.data.error ?? `${this.label} failed`));
      this.arm();
    };
    // If the worker dies, fail the jobs and let the next job start a new worker. The interface lives on.
    w.onerror = e => this.fail(`${this.label} stopped: ${e.message || 'out of memory or a bad file'}`);
    this.worker = w;
    return w;
  }

  private fail(message: string) {
    logError(this.label, new EngineStopped(message));
    for (const job of this.pending.values()) job.reject(new EngineStopped(message));
    this.pending.clear();
    this.stop();
  }

  private stop() {
    this.worker?.terminate();
    this.worker = null;
  }

  private arm() {
    clearTimeout(this.timer);
    if (this.pending.size === 0) this.timer = window.setTimeout(() => this.stop(), IDLE_MS);
  }

  run(job: Omit<Req, 'id'>, progress?: (p: number) => void): Promise<Res> {
    clearTimeout(this.timer);
    const id = this.next++;
    return new Promise<Res>((resolve, reject) => {
      this.pending.set(id, { resolve, reject, progress });
      try { this.start().postMessage({ ...job, id }); }
      catch (err) { this.pending.delete(id); reject(err as Error); }
    });
  }
}

const theme = new WorkerHost<ThemeJob, ThemeResult>('theme.worker.js', 'Theme engine');
const edit = new WorkerHost<BuildJob, BuildResult>('edit.worker.js', 'Save engine');

export async function analyzeImage(blob: Blob): Promise<Analysis> {
  const r = await theme.run({ blob, target: null, keepPhotos: true });
  return r.analysis!;
}

export async function convertImage(blob: Blob, target: Palette, keepPhotos: boolean, analysis?: Analysis): Promise<{ blob: Blob; analysis: Analysis }> {
  const r = await theme.run({ blob, target, keepPhotos, analysis });
  return { blob: r.blob!, analysis: r.analysis! };
}

export async function inspectFile(blob: Blob, password?: string): Promise<Inspection> {
  const r = await edit.run({ op: 'inspect', sources: [{ id: 'x', blob, password }], pages: [], options: {} });
  return r.inspection!;
}

const RTL = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;

/** Windows fonts in the desktop app, and the test server's copy of them in tests. */
function fontBase(): string | undefined {
  if (window.chrome?.webview) return 'https://fonts.pdfy.local/';
  if (location.hostname === 'localhost') return `${location.origin}/sysfonts/`;
  return undefined;
}

const WIN_ANSI_EXTRA = '€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ';
const fitsStandardFont = (s: string) => {
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    if (c === 10 || c === 13 || c === 9) continue;
    if ((c >= 32 && c <= 126) || (c >= 160 && c <= 255)) continue;
    if (WIN_ANSI_EXTRA.includes(ch)) continue;
    return false;
  }
  return true;
};

/**
 * Whether the words of a box may have to be saved as a picture: symbols, or Arabic mixed with English. That is
 * enough for a box of its own, which keeps its text beside it, but not for one that becomes part of the page.
 */
const mayBePicture = (a: Annot) => (a.kind === 'text' || a.kind === 'callout') && !!a.text && !fitsStandardFont(a.text) && (!RTL.test(a.text) || /[A-Za-z0-9]/.test(a.text));

/** flatten: the whole page is flattened, not only what was chosen for it. */
async function toSaveAnnot(a: Annot, flatten = false): Promise<SaveAnnot | null> {
  if (a.ghost) return null; // Unedited existing annotations stay in the file untouched.
  const { image, restacked: _was, drawn: _look, ...rest } = a;
  if (onlyRestacked(a)) return { ...rest, original: [a.importedFrom!, ...(a.flat ? [] : a.importedReplies ?? [])] };
  if (a.kind === 'attachment' && !a.attachment?.blob) throw new Error('The pinned file could not be read. Saving was stopped to keep the original file safe.');
  const out: SaveAnnot = { ...rest };
  if (isRichBox(a) || ((a.flat || flatten) && canPrintToPdf() && mayBePicture(a))) {
    const box = await boxForSave(a);
    out.rect = box.rect;
    out.contents = box.contents;
    out.vectorPdf = box.vectorPdf;
    out.vectorHeight = box.vectorHeight;
    out.textImage = box.textImage;
    out.mixedDirection = !!box.textImage;
    return out;
  }
  if (image) {
    out.imageBytes = await image.blob.arrayBuffer();
    out.imageType = image.blob.type === 'image/jpeg' ? 'jpg' : 'png';
    // Unchanged pictures from other apps keep their original look; a converted or cropped one is a new picture.
    if (image.look && image.look.of === image.blob) { out.lookPdf = await image.look.pdf.arrayBuffer(); out.lookPage = image.look.page; }
  }
  if (a.attachment?.blob) {
    out.attachmentBytes = await a.attachment.blob.arrayBuffer();
    out.attachment = { name: a.attachment.name, mime: a.attachment.mime, voice: a.attachment.voice, video: a.attachment.video };
    const poster = a.media ? await posterOf(a.media, a.attachment.blob).catch(err => { console.warn('Picture of a video or lesson', err); return null; }) : null;
    if (poster) { out.imageBytes = await poster.arrayBuffer(); out.imageType = poster.type === 'image/jpeg' ? 'jpg' : 'png'; }
  }
  // Arabic, Chinese and emoji do not fit the built-in font, so that text is saved as a sharp picture.
  const text = a.text ?? '';
  if (text && !fitsStandardFont(text) && (a.kind === 'text' || a.kind === 'callout' || a.kind === 'stamp')) {
    out.textImage = await rgbaLine(a);
    out.mixedDirection = RTL.test(text) && /[A-Za-z0-9]/.test(text);
  }
  return out;
}

export async function buildSavePages(session: Session, pages = session.pages, flatten = false): Promise<SavePage[]> {
  const out: SavePage[] = [];
  for (const p of pages) out.push(await toSavePage(session, p, flatten));
  return out;
}

/** The page's objects as they are saved, each with what is written down about it. Its box may have grown to fit its text. */
async function toSaveAnnots(list: Annot[], unread?: string[], flatten = false): Promise<SaveAnnot[]> {
  const annots: SaveAnnot[] = [], detailsOf = detailsOn(list, unread);
  for (const a of list) {
    const s = await toSaveAnnot(a, flatten);
    if (s) annots.push({ ...s, details: detailsOf({ ...a, rect: s.rect }) });
  }
  return annots;
}

/** What changed about annotations the file goes on drawing itself. A page not read since unsaved work was recovered has it from there. */
function toGhostTags(p: PageRef): GhostTag[] {
  if (!p.ghostsLoaded) return Object.entries(p.ghostTags ?? {}).map(([ref, details]) => ({ ref, details }));
  const detailsOf = detailsOn(p.annots);
  return p.annots.flatMap(a => {
    const details = a.ghost && a.importedFrom ? detailsOf(a) : undefined;
    return details ? [{ ref: a.importedFrom!, details }] : [];
  });
}

async function toSavePage(session: Session, p: PageRef, flat = false): Promise<SavePage> {
  const annots = await toSaveAnnots(p.annots, p.ghostsLoaded ? undefined : Object.values(p.ghostTags ?? {}).map(t => t.id), flat);
  for (const a of annots) if (a.media) a.angle = pageRotation(p);
  const removed = [...p.removed];
  for (const a of p.annots) if (!a.ghost && a.importedFrom) removed.push(a.importedFrom, ...(a.importedReplies ?? []));
  // Existing annotations flattened as they are: drawn into the page, and their replies removed.
  const flatten: string[] = [];
  for (const a of p.annots) if (a.ghost && a.flat && a.importedFrom) { flatten.push(a.importedFrom); removed.push(...(a.importedReplies ?? [])); }
  return {
    source: p.source, index: p.index, view: p.view, rotate: p.rotate,
    absoluteRotate: (((p.baseRotate + p.rotate) % 360) + 360) % 360,
    crop: p.crop, annots, removed, flatten, tags: toGhostTags(p),
    paper: p.paper, background: p.background, openAction: p.openAction,
    hiddenText: session.ocrWords.get(p.id),
  };
}

/**
 * The look of existing annotations (such as pictures other apps placed as stamps), each as a small
 * one-page PDF the size of its box. Null where an annotation has no look that can be copied safely.
 * turns: the box and angle of those to be turned back upright.
 */
export async function annotationLooks(source: { id: string; blob: Blob; password?: string }, pageIndex: number, ids: string[], turns?: LookJob['turns']): Promise<NonNullable<BuildResult['looks']>> {
  const r = await edit.run({ op: 'look', sources: [{ id: source.id, blob: source.blob, password: source.password }], pages: [], options: {}, look: { pageIndex, ids, turns } });
  return r.looks ?? { pdf: null, pages: ids.map(() => null) };
}

/**
 * A file or voice note that was already in the PDF only has its bytes read when someone opens it.
 * If it was moved or changed, it is written again, so its bytes are fetched first. Without this,
 * moving a voice note and saving would lose the recording.
 */
async function loadPinnedFiles(session: Session, pages: PageRef[]) {
  for (const p of pages) {
    const src = p.source ? session.sources.get(p.source) : null;
    for (const a of p.annots) {
      const f = a.attachment;
      if (a.ghost || a.kind !== 'attachment' || f?.blob || onlyRestacked(a)) continue;
      if (!f || !src || !f.fileId) throw new Error(`The pinned file "${f?.name ?? 'attachment'}" could not be read. Saving was stopped to keep the original file safe.`);
      try {
        const got = await src.pdf.getAttachmentContent(f.fileId) as unknown as { content?: Uint8Array } | Uint8Array | null;
        const bytes = got instanceof Uint8Array ? got : got?.content;
        if (!bytes) throw new Error('The attachment has no readable bytes.');
        f.blob = new Blob([bytes as BlobPart], { type: f.mime || (f.voice ? 'audio/webm' : f.video ? 'video/webm' : 'application/octet-stream') });
      } catch (err) { throw new Error(`The pinned file "${f.name}" could not be read. Saving was stopped to keep the original file safe.`, { cause: err }); }
    }
  }
}

/** Why a document could not be saved: in plain words for the user, and the technical cause for the log. */
export class SaveProblem extends Error {
  constructor(readonly why: string, readonly detail: string) { super(why); this.name = 'SaveProblem'; }
}

/** Thrown when a save had to go another way and that was not wanted. */
export class SaveDeclined extends Error {
  constructor(readonly problem: SaveProblem) { super(problem.why); this.name = 'SaveDeclined'; }
}

/** Another way a document can still be saved: a copy with its real content, or pictures of its pages if Settings allows them. */
export type OtherWay = 'copy' | 'pictures';

function problemFrom(err: unknown): SaveProblem {
  if (err instanceof SaveProblem) return err;
  const text = String((err as Error)?.message ?? err);
  const seen = /sees (\d+) pages, the viewer (\d+)/.exec(text);
  const why = err instanceof SourceChanged || /could not be read, typically|could not be found at the time|NotReadable|NotFoundError/i.test(text) ? 'Another program changed, moved or deleted the file while it was open.'
    : err instanceof EngineStopped ? 'The save engine stopped twice, most likely because the computer is low on memory.'
    : seen ? `The file is damaged inside: the save engine finds ${seen[1]} pages in it, but ${seen[2]} are shown.`
    : /encrypt|password/i.test(text) ? 'The save engine cannot open this file’s protection.'
    : /Saving was stopped/.test(text) ? text
    : 'The save engine could not read a part of this PDF.';
  return new SaveProblem(why, text);
}

const COPY_NOTE = 'The normal save did not work, so the file was cleaned up first. Its text, pictures and pages are the real ones.';
const UNSURE_NOTE = 'A check found a difference on one page of this copy. Compare it with the original before relying on it.';

/**
 * Produces the final file as a Blob and proves it opens before anyone relies on it. Pages are never turned
 * into pictures unless Settings allows it.
 * another: asked before a result that did not come from the normal way is used. Without it, a copy with the real content is used.
 */
export async function buildFile(
  session: Session,
  options: BuildOptions = {},
  pages: PageRef[] = session.pages,
  progress?: (p: number) => void,
  another?: (problem: SaveProblem, way: OtherWay) => Promise<boolean>,
): Promise<{ blob: Blob; warnings: string[] }> {
  const usedIds = new Set(pages.map(p => p.source).filter(Boolean) as string[]);
  const used = [...usedIds].flatMap(id => session.sources.get(id) ?? []);
  let keepPassword: string | undefined;
  for (const src of used) if (src.password && !options.removePassword) keepPassword = src.password;
  const expectPassword = options.encrypt?.userPassword ?? keepPassword;
  const full = withDocumentParts(session, options, pages);
  const job: Making = { session, options, full, pages, keepPassword, expectPassword, progress };

  let sources: SourceInput[], savePages: SavePage[];
  try {
    sources = await Promise.all(used.map(async src => ({
      id: src.id, password: src.password, pages: src.pdf.numPages,
      // Form values live in the render engine, so ask it for a copy that includes them.
      blob: src.formsEdited ? new Blob([await src.pdf.saveDocument() as BlobPart], { type: 'application/pdf' }) : await session.keep(src),
    })));
    await loadPinnedFiles(session, pages);
    await attachmentsAndMarks(session, full, pages);
    savePages = await buildSavePages(session, pages, !!options.flattenAnnots);
  } catch (err) {
    const problem = problemFrom(err);
    logError(`Save failed: ${problem.why}`, err);
    throw problem;
  }

  const notes: string[] = [];
  for (const src of used) {
    if (src.password) continue;
    const limits = await src.pdf.getPermissions().catch(() => null);
    if (limits) { notes.push('This file had usage restrictions set by its author. The saved copy does not keep them.'); break; }
  }

  let problem: SaveProblem, unsure: BuildResult | null = null;
  try {
    const made = await makeAndCheck(job, sources, savePages);
    if (!made.trouble) return { blob: made.result.blob!, warnings: [...(made.result.warnings ?? []), ...notes] };
    problem = made.trouble;
    if (made.opens) unsure = made.result;
  } catch (err) { problem = problemFrom(err); }
  logError(`The normal save did not work: ${problem.why}`, new Error(problem.detail));
  console.warn('The normal save did not work:', problem.why, problem.detail);

  // The page engine shows the file, so it can also write a clean copy of it with its real content, which the save engine then uses.
  let clean: BuildResult | null = null;
  try {
    const cleaned = await cleanCopies(sources, savePages);
    const made = await makeAndCheck(job, cleaned.sources, cleaned.pages);
    if (made.trouble) throw made.trouble;
    clean = made.result;
  } catch (err) {
    logError('The clean copy did not work either', err);
    console.warn('The clean copy did not work either:', err);
  }
  const copy = clean ?? unsure;
  if (copy) {
    if (another && !(await another(problem, 'copy'))) throw new SaveDeclined(problem);
    return { blob: copy.blob!, warnings: [clean ? COPY_NOTE : UNSURE_NOTE, ...(copy.warnings ?? []), ...notes] };
  }
  if (getSettings().pictureSave) {
    if (another && !(await another(problem, 'pictures'))) throw new SaveDeclined(problem);
    return rebuildFromPictures(session, full, pages, keepPassword, progress);
  }
  throw problem;
}

interface Making { session: Session; options: BuildOptions; full: BuildOptions; pages: PageRef[]; keepPassword?: string; expectPassword?: string; progress?: (p: number) => void }

/** Makes the file, opens it again and compares it with what the viewer shows. */
async function makeAndCheck({ session, options, full, pages, keepPassword, expectPassword, progress }: Making, sources: SourceInput[], savePages: SavePage[]): Promise<{ result: BuildResult; trouble: SaveProblem | null; opens: boolean }> {
  const make = () => edit.run({ op: 'build', sources, pages: savePages, options: full, keepPassword }, progress);
  // A new engine starts by itself after one has stopped.
  const result = await make().catch(err => { if (err instanceof EngineStopped) return make(); throw err; });
  let check: Awaited<ReturnType<typeof openPdf>>;
  try { check = await openPdf(result.blob!, async retry => (retry ? null : expectPassword ?? null)); }
  catch (err) { return { result, opens: false, trouble: new SaveProblem('The new file could not be opened again when it was checked.', String((err as Error).message)) }; }
  try {
    if (check.pdf.numPages !== pages.length && pages.length > 0) {
      return { result, opens: false, trouble: new SaveProblem(`The new file came out with ${check.pdf.numPages} pages instead of ${pages.length}.`, 'page count') };
    }
    const at = await differentPage(session, options, pages, check.pdf, result.suspect ? 20 : 4);
    if (at >= 0) return { result, opens: true, trouble: new SaveProblem(`Page ${at + 1} would look different in the saved file.`, `look check, page ${at + 1}`) };
    await check.pdf.getPage(1);
    return { result, trouble: null, opens: true };
  } finally { await check.close(); }
}

/** The same documents written anew by the page engine, and the pages to save pointed at the annotations' new ids. */
async function cleanCopies(sources: SourceInput[], savePages: SavePage[]): Promise<{ sources: SourceInput[]; pages: SavePage[] }> {
  const ids = new Map<string, Map<string, string>>();
  const cleaned = await Promise.all(sources.map(async src => {
    const old = await openPdf(src.blob, async retry => (retry ? null : src.password ?? null));
    let fresh: typeof old | null = null;
    try {
      const bytes = await old.pdf.extractPages([{ document: null }] as never);
      if (!bytes) throw new Error('The page engine could not write a clean copy.');
      const blob = new Blob([bytes as BlobPart], { type: 'application/pdf' });
      fresh = await openPdf(blob, async retry => (retry ? null : src.password ?? null));
      if (fresh.pdf.numPages !== old.pdf.numPages) throw new Error('The clean copy has another number of pages.');
      const map = new Map<string, string>();
      for (const p of savePages) {
        if (p.source !== src.id || !(p.removed.length || p.flatten?.length || p.tags?.length || p.annots.some(a => a.original))) continue;
        const [was, now] = await Promise.all([old, fresh].map(async f => (await f.pdf.getPage(p.index + 1)).getAnnotations()));
        if (was.length !== now.length || was.some((a, i) => a.subtype !== now[i].subtype)) throw new Error('The annotations of the clean copy could not be matched.');
        was.forEach((a, i) => map.set(a.id, now[i].id));
      }
      ids.set(src.id, map);
      return { ...src, blob, password: fresh.password, pages: fresh.pdf.numPages };
    } finally { await fresh?.close(); await old.close(); }
  }));
  const pages = savePages.map(p => {
    const map = p.source ? ids.get(p.source) : undefined;
    if (!map) return p;
    const to = (id: string) => { const now = map.get(id); if (!now) throw new Error(`Annotation ${id} is not in the clean copy.`); return now; };
    return { ...p, removed: p.removed.map(to), flatten: p.flatten?.map(to), tags: p.tags?.map(t => ({ ...t, ref: to(t.ref) })), annots: p.annots.map(a => (a.original ? { ...a, original: a.original.map(to) } : a)) };
  });
  return { sources: cleaned, pages };
}

function withDocumentParts(session: Session, options: BuildOptions, pages: PageRef[]): BuildOptions {
  const full: BuildOptions = { ...options, fontBase: fontBase() };
  if (pages === session.pages) {
    full.bookmarks = session.bookmarks
      .map(b => ({ title: b.title, pageIndex: pages.findIndex(p => p.id === b.pageId) }))
      .filter(m => m.pageIndex >= 0);
  }
  return full;
}

async function attachmentsAndMarks(session: Session, full: BuildOptions, pages: PageRef[]) {
  if (pages === session.pages && session.attachments.length) {
    full.attachments = await Promise.all(session.attachments.map(async a => ({ name: a.name, mime: a.blob.type, bytes: await a.blob.arrayBuffer() })));
  }
}

const SAMPLE_SIZE = 420;
const SAMPLE_LIMIT_MS = 4000;

/** A page drawn small, without anything placed on it. Null when it takes too long. */
async function sampleOf(page: PDFPageProxy, ref: PageRef, k: number): Promise<{ data: Uint8ClampedArray; w: number; h: number } | null> {
  const canvas = document.createElement('canvas');
  const vp = viewportFor(ref, k);
  canvas.width = Math.max(1, Math.round(vp.width));
  canvas.height = Math.max(1, Math.round(vp.height));
  const task = renderToCanvas(page, ref, canvas, k, undefined, undefined, 'content');
  let timer = 0;
  const late = new Promise<'late'>(res => { timer = window.setTimeout(() => res('late'), SAMPLE_LIMIT_MS); });
  const done = await Promise.race([task.promise.then(() => 'ok' as const), late]);
  clearTimeout(timer);
  if (done === 'late') { task.cancel(); task.promise.catch(() => {}); canvas.width = 0; return null; }
  const out = { data: canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data, w: canvas.width, h: canvas.height };
  canvas.width = 0;
  return out;
}

type Sample = NonNullable<Awaited<ReturnType<typeof sampleOf>>>;
function alike(a: Sample, b: Sample): boolean {
  if (a.w !== b.w || a.h !== b.h) return false;
  let changed = 0;
  for (let j = 0; j < a.data.length; j += 4) {
    if (Math.abs(a.data[j] - b.data[j]) + Math.abs(a.data[j + 1] - b.data[j + 1]) + Math.abs(a.data[j + 2] - b.data[j + 2]) > 60) changed++;
  }
  return changed / (a.w * a.h) <= 0.015;
}

/**
 * Compares a few saved pages with the original's, and returns the first that differs, or -1. Only what is part of
 * the page itself is compared: what was added on top is meant to change, and its edges are never exactly known.
 * Any doubt about the check itself counts as a pass.
 */
async function differentPage(session: Session, options: BuildOptions, pages: PageRef[], saved: PDFDocumentProxy, limit: number): Promise<number> {
  // Smart Compress promises pages that look the same, so they are compared as well.
  if ((options.compress && !('smart' in options.compress)) || options.flattenAnnots || options.flattenForms) return -1;
  const fit = pages.flatMap((p, i) => (p.source && !p.annots.some(a => a.flat || a.burn) ? [i] : []));
  if (!fit.length) return -1;
  // Edited pages carry the most risk, and the ends and the middle show whether the file as a whole is sound.
  const edited = fit.filter(i => pages[i].annots.some(a => !a.ghost) || pages[i].removed.length || pages[i].crop || pages[i].rotate);
  const spread = [fit[0], fit[fit.length >> 1], fit[fit.length - 1], ...fit];
  const chosen = [...new Set([...edited.slice(0, 2), ...spread])].slice(0, limit);
  const originals = new Map<Source, Promise<Awaited<ReturnType<typeof openPdf>> | null>>();
  try {
    for (const i of chosen) {
      const p = pages[i], src = session.sources.get(p.source!);
      if (!src) continue;
      try {
        // This also loads the page's real size, which may differ from the first page's.
        const [before, after] = await Promise.all([session.pdfPage(p), saved.getPage(i + 1)]);
        if (!before) continue;
        const box = p.crop ?? p.view, k = SAMPLE_SIZE / Math.max(box[2] - box[0], box[3] - box[1], 1);
        const refAfter = { ...p, view: [...after.view] as PageRef['view'], baseRotate: after.rotate, rotate: 0, crop: null };
        const [a, b] = await Promise.all([sampleOf(before, p, k), sampleOf(after, refAfter, k)]);
        if (!a || !b || alike(a, b)) continue;
        // A page open for hours can itself be drawn wrong, so a freshly opened original decides.
        let opened = originals.get(src);
        if (!opened) { opened = session.keep(src).then(blob => openPdf(blob, async retry => (retry ? null : src.password ?? null))).catch(() => null); originals.set(src, opened); }
        const again = await (await opened)?.pdf.getPage(p.index + 1), fresh = again && await sampleOf(again, p, k);
        if (fresh && !alike(fresh, b)) return i;
      } catch (err) {
        console.warn('Page comparison skipped', err);
      }
    }
    return -1;
  } finally { for (const o of originals.values()) void o.then(x => x?.close()); }
}

const PICTURES_NOTE = 'Saved as pictures, as allowed in Settings. This file is much bigger, and the original’s real text, links, form fields and bookmarks are not in it.';

/**
 * The last resort, only when it is turned on in Settings. Each page is drawn to a picture with its words laid
 * invisibly on top. It looks right, but the file grows many times over and the original's real content is gone.
 */
async function rebuildFromPictures(session: Session, options: BuildOptions, pages: PageRef[], keepPassword: string | undefined, progress?: (p: number) => void): Promise<{ blob: Blob; warnings: string[] }> {
  const rebuilt: SavePage[] = [];
  for (let i = 0; i < pages.length; i++) {
    progress?.((i / pages.length) * 0.7);
    const p = pages[i];
    let pdfPage: PDFPageProxy | null = null;
    if (p.source) {
      try { pdfPage = await session.pdfPage(p); }
      catch (err) { throw new Error(`Page ${i + 1} could not be read. Saving was stopped to keep the original file safe.`, { cause: err }); }
      if (!pdfPage) throw new Error(`Page ${i + 1} could not be read. Saving was stopped to keep the original file safe.`);
    }
    if (!pdfPage) { rebuilt.push(await toSavePage(session, { ...p, source: null, index: -1, removed: [] })); continue; }
    const vp1 = viewportFor(p, 1);
    const W = vp1.width, H = vp1.height;
    const k = Math.min(200 / 72, Math.sqrt(14_000_000 / (W * H || 1)));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(W * k));
    canvas.height = Math.max(1, Math.round(H * k));
    try { await renderToCanvas(pdfPage, p, canvas, k, undefined, p.source ? session.sources.get(p.source)?.ocg : undefined).promise; }
    catch (err) { canvas.width = 0; throw new Error(`Page ${i + 1} could not be drawn. Saving was stopped to keep the original file safe.`, { cause: err }); }
    const flip = (x: number, y: number) => { const q = toScreen(vp1, x, y); return [q[0], H - q[1]]; };
    const annots: SaveAnnot[] = [];
    try {
      const jpg = await new Promise<Blob>((res, rej) => canvas.toBlob(b => (b ? res(b) : rej(new Error('Could not create the page picture'))), 'image/jpeg', 0.92));
      annots.push({ id: uid(), kind: 'image', rect: [0, 0, W, H], color: '#000000', opacity: 1, width: 0, burn: true, imageBytes: await jpg.arrayBuffer(), imageType: 'jpg' });
    } finally { canvas.width = 0; }
    // Existing annotations are already part of the picture.
    const own = p.annots.filter(a => !a.ghost), turned = own.map(a => transformAnnot(a, flip, pageRotation(p)));
    const was = new Map(own.map(a => [a.id, a])), now = new Map(turned.map(a => [a.id, a]));
    annots.push(...await toSaveAnnots(turned.map(a => reaim(a, was, now, flip))));
    const hiddenText: NonNullable<SavePage['hiddenText']> = [];
    try {
      const content = await pdfPage.getTextContent();
      for (const it of content.items as { str?: string; transform?: number[]; width?: number; height?: number }[]) {
        if (!it.str?.trim() || !it.transform) continue;
        const [x, y] = flip(it.transform[4], it.transform[5]);
        hiddenText.push({ x, y, w: it.width || 1, h: Math.hypot(it.transform[2], it.transform[3]) || it.height || 10, text: it.str });
      }
    } catch { /* The page simply will not be searchable. */ }
    rebuilt.push({ source: null, index: -1, view: [0, 0, W, H], rotate: 0, absoluteRotate: 0, crop: null, annots, removed: [], hiddenText });
  }
  const options2: BuildOptions = { ...options, dropDocLevel: false };
  const result = await edit.run({ op: 'build', sources: [], pages: rebuilt, options: options2, keepPassword }, f => progress?.(0.7 + f * 0.3));
  const notes = [PICTURES_NOTE, ...(result.warnings ?? [])];
  return { blob: result.blob!, warnings: notes };
}
