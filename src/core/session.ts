// One open document: its sources, pages, annotations and undo history.

import { openPdf, type AskPassword, type PDFDocumentProxy, type PDFPageProxy } from './engine';
import { uid, type Annot, type Bookmark, type BuildOptions, type PageRef, type PdfAction } from './model';
import { linkEdits, unlink, type Edit } from './objects';
import { readRecords, RECORDS_KEY, type Records } from './records';
import { restack, STACK_MOVES, type StackMove } from './stack';
import { VisitTrail } from './visits';

export interface Source {
  id: string;
  name: string;
  blob: Blob;
  fileBacked?: boolean;
  pdf: PDFDocumentProxy;
  password?: string;
  close(): Promise<void>;
  readFrom?(blob: Blob): void;
  intact?(): boolean;
  /** The file's bytes in memory, once read. The file on disk may be rewritten, moved or deleted by any program while it is open here. */
  kept?: Blob;
  formsEdited: boolean;
  /** Which layers are showing. Set only once the user changes a layer. */
  ocg?: Promise<unknown>;
  /** What the file says about its objects besides the annotations themselves. */
  records?: Records;
}

export interface Command { label: string; undo(): void; redo(): void }

export type ChangeKind = 'structure' | 'annots' | 'meta';
export interface Change { kind: ChangeKind; pageIds?: string[] }
type Listener = (c: Change) => void;

/** Files up to this size are copied to memory as they open, and larger ones at the first edit. */
const KEEP_AT_OPEN = 48 * 1024 * 1024;

/** The file on disk was changed, moved or deleted by another program before all of it had been read. */
export class SourceChanged extends Error {
  constructor() { super('Another program changed, moved or deleted the file while it was open, before Meletiq PDF had read all of it.'); this.name = 'SourceChanged'; }
}

const MAX_HISTORY = 300;
export const DEFAULT_PAGE: [number, number, number, number] = [0, 0, 612, 792];

export class Session {
  readonly id = uid();
  name: string;
  /** Stable library order; closing another tab does not shift this value. */
  tabOrder = 0;
  /** The collection shown as this tab's browser-style group. */
  collectionId: string | null = null;
  handle: FileSystemFileHandle | null = null;
  /** The file on disk as this document last read or wrote it, to notice when another program changes it. */
  disk: { size: number; when: number; print: () => Promise<string> } | null = null;
  /** Reload/copy location for an imported File; Save still asks for its destination. */
  reloadHandle: FileSystemFileHandle | null = null;
  sources = new Map<string, Source>();
  pages: PageRef[] = [];
  bookmarks: Bookmark[] = [];
  /** Files to attach on the next save. */
  attachments: { name: string; blob: Blob }[] = [];
  dirty = false;
  /** Choices that apply on the next save, such as edited properties. */
  pendingOptions: BuildOptions = {};
  private undoStack: Command[] = [];
  private redoStack: Command[] = [];
  /** Changes to the working document, used to distinguish edits made during a background save. */
  revision = 0;
  private listeners = new Set<Listener>();
  /** Words found by OCR, per page id. */
  ocrWords = new Map<string, { x: number; y: number; w: number; h: number; text: string }[]>();
  /** Words read from pictures with Read picture, kept for this session so search finds them. Not saved. */
  pictureWords = new Map<string, { x: number; y: number; w: number; h: number; text: string }[]>();
  /** Bumped per page whenever its picture words change, so search reads that page again. */
  pictureRevs = new Map<string, number>();
  /** Screen-only strokes: deliberately excluded from pages, saving, journals and undo. */
  temporaryInk = new Map<string, Annot[]>();
  /** Pages read, for Alt+Left and Alt+Right. Not saved. */
  readonly visits = new VisitTrail(id => !!this.pageById(id));

  addPictureWords(pageId: string, words: { x: number; y: number; w: number; h: number; text: string }[]) {
    if (!words.length) return;
    // Reading the same area twice should not list its words twice.
    const old = (this.pictureWords.get(pageId) ?? []).filter(o => !words.some(n => Math.abs(n.x - o.x) < 1 && Math.abs(n.y - o.y) < 1));
    this.pictureWords.set(pageId, [...old, ...words].slice(-5000));
    this.pictureRevs.set(pageId, (this.pictureRevs.get(pageId) ?? 0) + 1);
  }

  constructor(name: string) { this.name = name; }

  on(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit(c: Change) {
    if (c.kind === 'annots') {
      for (const id of c.pageIds ?? []) {
        const p = this.pageById(id);
        if (p) p.rev = (p.rev ?? 0) + 1;
      }
    }
    for (const fn of this.listeners) { try { fn(c); } catch (err) { console.error(err); } }
  }

  /** Adds a PDF file as a source and returns the new page entries. Does not place them. */
  async addSource(blob: Blob, name: string, ask?: AskPassword, signal?: AbortSignal): Promise<PageRef[]> {
    const opened = await openPdf(blob, ask, signal);
    const src: Source = {
      id: uid(), name, blob, fileBacked: blob instanceof File, pdf: opened.pdf, password: opened.password, close: opened.close, readFrom: opened.readFrom, intact: opened.intact, formsEdited: false,
    };
    this.sources.set(src.id, src);
    if (blob.size <= KEEP_AT_OPEN) void this.keep(src).catch(() => {});
    // Real page sizes load as pages come into view. The first page's size is the placeholder.
    const first = await src.pdf.getPage(1);
    let papers: { paper?: PageRef['paper']; background?: string }[] = [];
    try {
      const meta = (await src.pdf.getMetadata()).info as { Custom?: Map<string, unknown> };
      src.records = readRecords(meta.Custom?.get(RECORDS_KEY));
      const raw = meta.Custom?.get('MeletiqPapers');
      const value: unknown = typeof raw === 'string' && raw.length < 1_000_000 ? JSON.parse(raw) : null;
      if (Array.isArray(value) && value.length === src.pdf.numPages) papers = value.map(p => ({
        paper: p && ['blank', 'lined', 'narrow', 'grid', 'dotted', 'graph', 'cornell', 'music'].includes(p.paper) ? p.paper : undefined,
        background: p && /^#[0-9a-f]{6}$/i.test(p.background) ? p.background : undefined,
      }));
    } catch { /* External PDFs have no Meletiq paper metadata. */ }
    const out: PageRef[] = [];
    for (let i = 0; i < src.pdf.numPages; i++) {
      out.push({
        id: uid(), source: src.id, index: i,
        view: [...first.view] as PageRef['view'],
        baseRotate: first.rotate, rotate: 0, crop: null, annots: [], removed: [], sized: i === 0,
        ...papers[i],
      });
    }
    return out;
  }

  blankPage(w = 612, h = 792): PageRef {
    return {
      id: uid(), source: null, index: -1, view: [0, 0, w, h], baseRotate: 0, rotate: 0, crop: null,
      annots: [], removed: [], sized: true,
    };
  }

  async pdfPage(p: PageRef): Promise<PDFPageProxy | null> {
    if (!p.source) return null;
    const src = this.sources.get(p.source);
    if (!src) return null;
    const page = await src.pdf.getPage(p.index + 1);
    if (!p.sized) {
      p.view = [...page.view] as PageRef['view'];
      p.baseRotate = page.rotate;
      p.sized = true;
    }
    return page;
  }

  /**
   * Page id → position. Every hit is checked against the live page list and the map is rebuilt
   * when the pages have moved, so it is never wrong; lookups on a large file no longer scan it all.
   */
  private pagePos = new Map<string, number>();
  private reindexPages() {
    this.pagePos.clear();
    // The first page with an id wins, as a front-to-back search would find.
    this.pages.forEach((p, i) => { if (!this.pagePos.has(p.id)) this.pagePos.set(p.id, i); });
  }
  indexOfId(id: string): number {
    let i = this.pagePos.get(id);
    if (i === undefined || this.pages[i]?.id !== id) {
      // A deleted page is asked for again and again by the pages visited, and is no reason to rebuild the map.
      if (!this.pages.some(p => p.id === id)) return -1;
      this.reindexPages(); i = this.pagePos.get(id);
    }
    return i ?? -1;
  }
  indexOfPage(p: PageRef): number {
    const i = this.indexOfId(p.id);
    return i >= 0 && this.pages[i] === p ? i : this.pages.indexOf(p);
  }
  pageById(id: string): PageRef | undefined { const i = this.indexOfId(id); return i < 0 ? undefined : this.pages[i]; }

  get canUndo() { return this.undoStack.length > 0; }
  get canRedo() { return this.redoStack.length > 0; }
  get undoLabel() { return this.undoStack[this.undoStack.length - 1]?.label; }
  get redoLabel() { return this.redoStack[this.redoStack.length - 1]?.label; }

  /** Records an edit that has already been applied. */
  record(cmd: Command) {
    if (!this.dirty) this.keepAll();
    this.revision++;
    this.undoStack.push(cmd);
    if (this.undoStack.length > MAX_HISTORY) this.undoStack.shift();
    this.redoStack.length = 0;
    this.dirty = true;
    this.emit({ kind: 'meta' });
  }

  undo() {
    const cmd = this.undoStack.pop();
    if (!cmd) return;
    cmd.undo();
    this.revision++;
    this.redoStack.push(cmd);
    this.dirty = true;
    this.emit({ kind: 'meta' });
  }

  redo() {
    const cmd = this.redoStack.pop();
    if (!cmd) return;
    cmd.redo();
    this.revision++;
    this.undoStack.push(cmd);
    this.dirty = true;
    this.emit({ kind: 'meta' });
  }

  // ---- Annotation edits ----

  addAnnots(page: PageRef, annots: Annot[], label = 'Add annotation') {
    const apply = () => { page.annots = [...page.annots, ...annots]; this.emit({ kind: 'annots', pageIds: [page.id] }); };
    const undo = () => {
      const ids = new Set(annots.map(a => a.id));
      page.annots = page.annots.filter(a => !ids.has(a.id));
      this.emit({ kind: 'annots', pageIds: [page.id] });
    };
    apply();
    this.record({ label, undo, redo: apply });
  }

  /** Swaps an annotation for a changed copy. An unedited existing annotation becomes ours here. */
  replaceAnnot(page: PageRef, before: Annot, after: Annot, label = 'Edit annotation') {
    this.replaceMany(page, [{ before, after }], label);
  }

  /** Moves annotations over or under the others on their page, as one undo step. False when they are already there. */
  restack(page: PageRef, annots: Annot[], move: StackMove, label = STACK_MOVES[move]): boolean {
    const before = [...page.annots];
    const after = restack(before, new Set(annots.map(a => a.id)), move);
    if (!after) return false;
    const ids = new Set(before.map(a => a.id)), ghosts = new Set(before.filter(a => a.ghost).map(a => a.id));
    const adopted = after.filter(a => !a.ghost && !a.hidden && ghosts.has(a.id)).map(a => a.importedFrom!);
    const apply = (list: Annot[], hidden: boolean) => {
      // Existing annotations read from the file in the meantime belong underneath.
      page.annots = [...page.annots.filter(a => !ids.has(a.id)), ...list];
      if (adopted.length) this.hideInEngine(page, adopted, hidden);
      this.emit({ kind: 'annots', pageIds: [page.id] });
    };
    apply(after, true);
    this.record({ label, undo: () => apply(before, false), redo: () => apply(after, true) });
    return true;
  }

  /** Several objects changed together, as one undo step. */
  replaceMany(page: PageRef, pairs: Edit[], label: string) {
    this.replaceAcross(pairs.map(p => ({ page, ...p })), label);
  }

  /**
   * Objects on several pages changed together, as one undo step, such as one answer to a form question.
   * Arrows held by a shape that moves go with it.
   */
  replaceAcross(edits: { page: PageRef; before: Annot; after: Annot }[], label: string) {
    if (!edits.length) return;
    const pages = new Map<PageRef, Edit[]>();
    for (const { page, before, after } of edits) (pages.get(page) ?? pages.set(page, []).get(page)!).push({ before, after });
    const changes = [...pages].flatMap(([page, list]) => linkEdits(page.annots, list).map(e => ({ page, ...e })));
    const swap = (from: 'before' | 'after', to: 'before' | 'after') => {
      const touched = new Map<PageRef, Annot[]>();
      for (const c of changes) {
        let next = touched.get(c.page);
        if (!next) { next = [...c.page.annots]; touched.set(c.page, next); }
        const i = next.findIndex(a => a.id === c[from].id);
        if (i >= 0) next[i] = c[to];
        this.syncGhost(c.page, c[to]);
      }
      for (const [page, next] of touched) page.annots = next;
      this.emit({ kind: 'annots', pageIds: [...touched.keys()].map(page => page.id) });
    };
    swap('before', 'after');
    this.record({ label, undo: () => swap('after', 'before'), redo: () => swap('before', 'after') });
  }

  removeMany(page: PageRef, annots: Annot[]) {
    const before = [...page.annots];
    const removedBefore = [...page.removed];
    const set = new Set(annots);
    const imported = annots.filter(a => a.importedFrom);
    // Arrows let go of what is deleted, and stay where they are.
    const freed = new Map(unlink(before, new Set(annots.map(a => a.id))).map(e => [e.before, e.after]));
    const apply = () => {
      page.annots = before.filter(a => !set.has(a)).map(a => freed.get(a) ?? a);
      page.removed = [...removedBefore, ...imported.map(a => a.importedFrom!), ...imported.flatMap(a => a.importedReplies ?? [])];
      for (const a of imported) this.hideInEngine(page, a.importedFrom!, true);
      this.emit({ kind: 'annots', pageIds: [page.id] });
    };
    const undo = () => {
      page.annots = [...before];
      page.removed = [...removedBefore];
      for (const a of imported) this.syncGhost(page, a);
      this.emit({ kind: 'annots', pageIds: [page.id] });
    };
    apply();
    this.record({ label: annots.length > 1 ? 'Delete objects' : 'Delete annotation', undo, redo: apply });
  }

  removeAnnot(page: PageRef, annot: Annot) {
    const index = page.annots.findIndex(a => a.id === annot.id);
    if (index < 0) return;
    const freed = unlink(page.annots, new Set([annot.id]));
    const swap = (to: 'before' | 'after') => {
      const now = new Map(freed.map(e => [e.before.id, e[to]]));
      if (now.size) page.annots = page.annots.map(a => now.get(a.id) ?? a);
    };
    const apply = () => {
      page.annots = page.annots.filter(a => a.id !== annot.id);
      swap('after');
      if (annot.importedFrom) {
        page.removed = [...page.removed, annot.importedFrom, ...(annot.importedReplies ?? [])];
        this.hideInEngine(page, annot.importedFrom, true);
      }
      this.emit({ kind: 'annots', pageIds: [page.id] });
    };
    const undo = () => {
      page.annots = [...page.annots.slice(0, index), annot, ...page.annots.slice(index)];
      swap('before');
      if (annot.importedFrom) {
        page.removed = page.removed.filter(r => r !== annot.importedFrom && !annot.importedReplies?.includes(r));
        this.syncGhost(page, annot);
      }
      this.emit({ kind: 'annots', pageIds: [page.id] });
    };
    apply();
    this.record({ label: 'Delete annotation', undo, redo: apply });
  }

  /**
   * Puts something in the place of others on a page, as one undo step: objects taken away, form buttons
   * already in the file by their pdf.js ids, and what happens when the page opens.
   */
  exchange(page: PageRef, change: { add: Annot[]; remove: Annot[]; buttons?: string[]; openAction?: PdfAction | null }, label: string) {
    const gone = new Set(change.remove), imported = change.remove.filter(a => a.importedFrom), buttons = change.buttons ?? [];
    const was = { annots: [...page.annots], removed: [...page.removed], openAction: page.openAction };
    const now = {
      annots: [...was.annots.filter(a => !gone.has(a)), ...change.add],
      removed: [...was.removed, ...imported.flatMap(a => [a.importedFrom!, ...(a.importedReplies ?? [])]), ...buttons],
      openAction: 'openAction' in change ? change.openAction : was.openAction,
    };
    const apply = (to: typeof was, away: boolean) => {
      page.annots = [...to.annots];
      page.removed = [...to.removed];
      if (to.openAction === undefined) delete page.openAction; else page.openAction = to.openAction;
      for (const a of imported) if (away) this.hideInEngine(page, a.importedFrom!, true); else this.syncGhost(page, a);
      if (buttons.length) this.hideInEngine(page, buttons, away);
      this.emit({ kind: 'annots', pageIds: [page.id] });
    };
    apply(now, true);
    this.record({ label, undo: () => apply(was, false), redo: () => apply(now, true) });
  }

  previewErasedInk(page: PageRef, before: Annot[], after: Annot[]) {
    for (const a of before) if (a.kind === 'ink' && a.importedFrom && a.ghost)
      this.hideInEngine(page, a.importedFrom, !after.includes(a));
  }

  /** Existing annotations that are shown changed for a moment: the engine must not draw them the old way meanwhile. */
  holdGhosts(page: PageRef, annots: Annot[], held: boolean) {
    const ids = annots.filter(a => a.ghost && !a.hidden && a.importedFrom).map(a => a.importedFrom!);
    if (ids.length) this.hideInEngine(page, ids, held);
  }

  /** A complete eraser gesture is one undo step, including imported ink. */
  eraseInk(page: PageRef, before: Annot[], after: Annot[]) {
    const removed = [...page.removed];
    const changed = before.filter(a => a.kind === 'ink' && a.importedFrom && !after.includes(a));
    const apply = (list: Annot[], erased: boolean) => {
      page.annots = [...list];
      page.removed = erased ? [...new Set([...removed, ...changed.filter(a => !list.some(n => n.importedFrom === a.importedFrom)).flatMap(a => [a.importedFrom!, ...(a.importedReplies ?? [])])])] : [...removed];
      for (const a of changed) this.hideInEngine(page, a.importedFrom!, erased || !a.ghost);
      this.emit({ kind: 'annots', pageIds: [page.id] });
    };
    apply(after, true);
    this.record({ label: 'Erase ink', undo: () => apply(before, false), redo: () => apply(after, true) });
  }

  /** Once an existing annotation is edited, we draw it, so the engine must stop drawing it. It never draws hidden ones. */
  private syncGhost(page: PageRef, a: Annot) {
    if (a.importedFrom) this.hideInEngine(page, a.importedFrom, !a.ghost || !!a.hidden);
  }

  private hideInEngine(page: PageRef, ids: string | string[], hidden: boolean) {
    const src = page.source ? this.sources.get(page.source) : null;
    if (!src) return;
    // Every page view of this source redraws the change.
    const storage = src.pdf.annotationStorage as unknown as { setValue(k: string, v: unknown): void };
    for (const id of [ids].flat()) storage.setValue(id, { noView: hidden });
    this.emit({ kind: 'annots', pageIds: [page.id, `render:${page.id}`] });
  }

  // ---- Page edits ----

  /** Page list changes share one undo shape, so deleting and reordering cost almost nothing. */
  setPages(next: PageRef[], label: string) {
    const before = [...this.pages];
    const apply = (list: PageRef[]) => { this.pages = [...list]; this.emit({ kind: 'structure' }); };
    apply(next);
    this.record({ label, undo: () => apply(before), redo: () => apply(next) });
  }

  rotatePages(ids: string[], delta: number) {
    const targets = this.pages.filter(p => ids.includes(p.id));
    const apply = (d: number) => {
      for (const p of targets) p.rotate = (((p.rotate + d) % 360) + 360) % 360;
      this.emit({ kind: 'structure' });
    };
    apply(delta);
    this.record({ label: 'Rotate page', undo: () => apply(-delta), redo: () => apply(delta) });
  }

  setCrop(ids: string[], crop: (p: PageRef) => PageRef['crop'], label = 'Crop page') {
    const targets = this.pages.filter(p => ids.includes(p.id));
    const before = targets.map(p => p.crop);
    const after = targets.map(crop);
    const apply = (list: PageRef['crop'][]) => {
      targets.forEach((p, i) => { p.crop = list[i]; });
      this.emit({ kind: 'structure' });
    };
    apply(after);
    this.record({ label, undo: () => apply(before), redo: () => apply(after) });
  }

  clearHistory() {
    this.undoStack.length = 0;
    this.redoStack.length = 0;
  }

  private keeping = new WeakMap<Source, Promise<Blob>>();

  /**
   * The file's bytes, in a copy no other program can change. The browser refuses to read a file again once
   * anything has rewritten it, even with the same content, and saving needs all of it.
   */
  keep(source: Source): Promise<Blob> {
    if (source.kept) return Promise.resolve(source.kept);
    if (!(source.blob instanceof File)) return Promise.resolve(source.blob);
    let p = this.keeping.get(source);
    if (!p) {
      p = (async () => {
        let bytes: BlobPart;
        try { bytes = await source.blob.arrayBuffer(); }
        catch {
          // Too late to read it from disk, but the page engine often has all of it already.
          bytes = await source.pdf.getData() as BlobPart;
          if (source.intact && !source.intact()) throw new SourceChanged();
        }
        source.kept = new Blob([bytes], { type: 'application/pdf' });
        source.readFrom?.(source.kept);
        return source.kept;
      })();
      this.keeping.set(source, p);
      p.catch(() => this.keeping.delete(source));
    }
    return p;
  }

  private keepAll() { for (const source of this.sources.values()) void this.keep(source).catch(() => {}); }

  /** Keep the original bytes available for undo and later saves before a disk file is overwritten. */
  async preserveSources() {
    for (const source of this.sources.values()) if (source.blob instanceof File) source.blob = await this.keep(source);
  }

  /** Freeze the model before awaiting any work, so editing can continue during saving. */
  async snapshotForSave(): Promise<Session> {
    const snapshot = new Session(this.name);
    snapshot.sources = new Map([...this.sources].map(([id, source]) => [id, { ...source }]));
    snapshot.pages = structuredClone(this.pages);
    snapshot.bookmarks = structuredClone(this.bookmarks);
    snapshot.attachments = this.attachments.map(a => ({ ...a }));
    snapshot.ocrWords = structuredClone(this.ocrWords);
    snapshot.pendingOptions = structuredClone(this.pendingOptions);
    // saveDocument captures the current form values before its first await.
    await Promise.all([...snapshot.sources.values()].map(async source => {
      const now = this.sources.get(source.id)!;
      if (source.formsEdited) {
        const filled = await source.pdf.saveDocument();
        if (source.intact && !source.intact()) throw new SourceChanged();
        source.blob = new Blob([filled as BlobPart], { type: 'application/pdf' });
        source.formsEdited = false;
      } else source.blob = await this.keep(now);
      source.kept = undefined;
    }));
    return snapshot;
  }

  /** What happens when a page is shown. Null removes the file's own action; undefined puts it back. */
  setOpenAction(page: PageRef, action: PdfAction | null | undefined) {
    const before = page.openAction;
    const apply = (a: PdfAction | null | undefined) => { if (a === undefined) delete page.openAction; else page.openAction = a; this.emit({ kind: 'meta' }); };
    apply(action);
    this.record({ label: action ? 'Set what happens when the page opens' : 'Remove the page-open action', undo: () => apply(before), redo: () => apply(action) });
  }

  markDirty() {
    if (!this.dirty) this.keepAll();
    this.revision++;
    this.dirty = true;
    this.emit({ kind: 'meta' });
  }

  async close() {
    this.temporaryInk.clear();
    for (const s of this.sources.values()) {
      try { await s.close(); } catch { /* Already gone. */ }
    }
    this.sources.clear();
    this.pages = [];
    this.undoStack.length = 0;
    this.redoStack.length = 0;
    this.listeners.clear();
  }
}
