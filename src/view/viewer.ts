// The page viewer. Only the pages near the screen exist at all, so scrolling a 10,000-page file
// costs the same memory as scrolling a 10-page one.

import { isCancelled, renderToCanvas, type RenderHandle, type PDFPageProxy } from '../core/engine';
import { toScreen, viewportFor, type Annot, type PageRef, type Viewport } from '../core/model';
import type { Change, Session } from '../core/session';
import { h, s } from '../ui/dom';
import { annotNode, selectionNode } from './overlay';
import { buildOwnFields, buildWidgets, loadGhosts } from './widgets';
import { TextLayer } from 'pdfjs-dist';

const GAP = 14;
const MAX_CANVAS_PIXELS = 12_000_000; // About 48 MB for one page. Above this, a detail view takes over.
const MAX_DETAIL_PIXELS = 10_000_000;
const OVERSCAN_ROWS = 1;

export type LayoutMode = 'continuous' | 'facing' | 'single';
export type FitMode = 'width' | 'page' | 'none';

interface Row { y: number; h: number; w: number; pages: { index: number; x: number; w: number; h: number }[] }
export interface TabViewState { page: number; top: number; left: number; scale: number; fit: FitMode; layout: LayoutMode }

export class PageView {
  el: HTMLElement;
  canvas: HTMLCanvasElement | null = null;
  detail: HTMLCanvasElement | null = null;
  /** Where the sharp part sits, in page pixels at the zoom it was drawn for (detailScale). */
  detailBox: { x: number; y: number; w: number; h: number } | null = null;
  detailScale = 0;
  /** The page changed under the sharp part (a picture moved, say), so it must be drawn again. */
  detailStale = false;
  /** Each sharp-part drawing gets a number, so one that finishes late never replaces a newer one. */
  detailRun = 0;
  textHost: HTMLElement;
  svg: SVGSVGElement;
  annotsG: SVGElement;
  selG: SVGElement;
  previewG: SVGElement;
  widgets: HTMLElement;
  matches: HTMLElement;
  renderedAt = 0;
  needsRender = true;
  needsDetail = false;
  textLoaded = false;
  textLayer: TextLayer | null = null;
  widgetsLoaded = false;
  task: RenderHandle | null = null;
  failed = false;
  vp!: Viewport;

  constructor(readonly page: PageRef) {
    this.el = h('div', { class: 'page', dataset: { pageId: page.id } });
    this.textHost = h('div', { class: 'textLayer' });
    this.svg = s('svg', { class: 'overlay' }) as SVGSVGElement;
    this.annotsG = s('g');
    this.previewG = s('g', { class: 'preview' });
    this.selG = s('g');
    this.svg.append(this.annotsG, this.selG);
    this.widgets = h('div', { class: 'widgets' });
    this.matches = h('div', { class: 'matches' });
    this.el.append(this.textHost, this.matches, this.svg, this.widgets);
  }

  dispose() {
    this.task?.cancel();
    this.task = null;
    this.releaseCanvas();
    this.textLayer?.cancel();
    this.textLayer = null;
    this.el.remove();
  }

  /** Setting a canvas to zero size returns its memory straight away. */
  releaseCanvas() {
    for (const c of [this.canvas, this.detail]) {
      if (c) { c.width = 0; c.height = 0; c.remove(); }
    }
    this.canvas = null;
    this.detail = null;
    this.detailBox = null;
    this.detailScale = 0;
    this.detailRun++;
  }
}

/**
 * Keeps a text selection steady while dragging over the gaps between words and lines. Without it
 * the browser snaps the selection to the start or end of the page whenever the pointer is over
 * blank space. The same approach as the PDF engine's own viewer: while selecting, an invisible
 * end-of-text block covers the page and sits right after the words being selected.
 */
let selectionGuard = false;
function guardTextSelection() {
  if (selectionGuard) return;
  selectionGuard = true;
  let previous: Range | null = null;
  const reset = (layer: Element) => {
    layer.classList.remove('selecting');
    const end = layer.querySelector(':scope .endOfContent') as HTMLElement | null;
    if (end && end.parentElement !== layer) layer.append(end);
  };
  const resetAll = () => { for (const l of document.querySelectorAll('.textLayer.selecting')) reset(l); previous = null; };
  document.addEventListener('pointerdown', e => {
    const layer = (e.target as Element | null)?.closest?.('.textLayer');
    if (layer && (e.target as Element).closest('span')) layer.classList.add('selecting');
  }, true);
  document.addEventListener('pointerup', resetAll);
  window.addEventListener('blur', resetAll);
  document.addEventListener('selectionchange', () => {
    const sel = document.getSelection();
    if (!sel || !sel.rangeCount) { resetAll(); return; }
    const range = sel.getRangeAt(0);
    const layers = [...document.querySelectorAll('.textLayer')];
    const active = new Set(layers.filter(l => range.intersectsNode(l)));
    for (const l of layers) { if (!active.has(l)) reset(l); }
    if (!active.size || ![...active].some(l => l.classList.contains('selecting'))) { previous = range.cloneRange(); return; }
    const moveStart = !!previous && (range.compareBoundaryPoints(Range.END_TO_END, previous) === 0 || range.compareBoundaryPoints(Range.START_TO_END, previous) === 0);
    let anchor: Node | null = moveStart ? range.startContainer : range.endContainer;
    if (anchor?.nodeType === Node.TEXT_NODE) anchor = anchor.parentNode;
    if (!moveStart && range.endOffset === 0 && anchor) {
      // The selection ends at the very start of a word: the end block goes after the previous word.
      do {
        while (anchor && !anchor.previousSibling) anchor = anchor.parentNode;
        anchor = anchor?.previousSibling ?? null;
      } while (anchor && !anchor.childNodes.length);
    }
    const parent = (anchor as Element | null)?.parentElement;
    const layer = parent?.closest('.textLayer');
    const end = layer?.querySelector('.endOfContent') as HTMLElement | null;
    if (anchor && parent && layer && end && layer.contains(parent) && layer.classList.contains('selecting')) {
      parent.insertBefore(end, moveStart ? anchor : anchor.nextSibling);
    }
    previous = range.cloneRange();
  });
}

export interface ViewerHooks {
  onScale?(scale: number): void;
  onPage?(index: number): void;
  onMounted?(v: PageView): void;
  drawMatches?(v: PageView): void;
}

export class Viewer {
  readonly scroller: HTMLElement;
  readonly sizer: HTMLElement;
  session: Session | null = null;
  scale = 1;
  fit: FitMode = 'width';
  layout: LayoutMode = 'continuous';
  rows: Row[] = [];
  rowOf: number[] = [];
  views = new Map<string, PageView>();
  current = 0;
  bottomInset = 56;
  selection: { pageId: string; annotId: string } | null = null;
  hooks: ViewerHooks = {};
  private frame = 0;
  private rendering: PageView | null = null;
  private rerenderTimer = 0;
  private detailTimer = 0;
  private off: (() => void) | null = null;
  private ro: ResizeObserver;
  private sizeLoader = 0;
  constructor(host: HTMLElement, private tabStates = new WeakMap<Session, TabViewState>()) {
    this.scroller = host;
    this.sizer = h('div', { class: 'sizer' });
    host.append(this.sizer);
    host.addEventListener('scroll', () => this.schedule(), { passive: true });
    this.ro = new ResizeObserver(() => { if (this.session) this.relayout(true); });
    this.ro.observe(host);
    guardTextSelection();
    // Zooming and moving with the wheel, touchpad, middle button and fingers: see gestures.ts.
  }

  attach(session: Session | null) {
    if (this.session) {
      this.tabStates.set(this.session, {
        page: this.current, top: this.scroller.scrollTop, left: this.scroller.scrollLeft,
        scale: this.scale, fit: this.fit, layout: this.layout,
      });
    }
    const saved = session ? this.tabStates.get(session) : undefined;
    this.off?.();
    this.off = null;
    this.clearViews();
    // Back and forward belong to the document they were made in.
    this.backStack = [];
    this.forwardStack = [];
    this.session = session;
    this.current = saved && session ? Math.max(0, Math.min(saved.page, session.pages.length - 1)) : 0;
    // Rows belong to the previous document; never use them as the new document's scroll anchor.
    this.rows = [];
    this.rowOf = [];
    this.selection = null;
    this.scroller.scrollTop = 0;
    this.scroller.scrollLeft = 0;
    if (session) {
      if (saved) { this.scale = saved.scale; this.fit = saved.fit; this.layout = saved.layout; }
      this.off = session.on(c => this.onChange(c));
      this.relayout(true);
      if (saved) { this.scroller.scrollTop = saved.top; this.scroller.scrollLeft = saved.left; }
      this.startSizeLoader();
    } else {
      this.rows = [];
      this.sizer.style.height = '0';
    }
  }

  private clearViews() {
    for (const v of this.views.values()) v.dispose();
    this.views.clear();
    this.rendering = null;
  }

  private onChange(c: Change) {
    if (c.kind === 'structure') {
      for (const v of this.views.values()) { v.dispose(); }
      this.views.clear();
      this.rendering = null;
      this.relayout(false);
      this.startSizeLoader();
    } else if (c.kind === 'annots') {
      for (const id of c.pageIds ?? []) {
        if (id.startsWith('render:')) {
          const v = this.views.get(id.slice(7));
          // The sharp part still shows the old page (a picture's old place), so it is redrawn too.
          if (v) { v.needsRender = true; v.detailStale = true; v.detailRun++; this.pump(); }
          continue;
        }
        const v = this.views.get(id);
        if (v) this.drawAnnots(v);
      }
    }
  }

  private fitScale(): number {
    const pages = this.session?.pages;
    if (!pages?.length) return 1;
    const p = pages[Math.min(this.current, pages.length - 1)];
    const vp = viewportFor(p, 1);
    const availW = this.scroller.clientWidth - GAP * 2 - 4;
    const availH = this.scroller.clientHeight - GAP * 2;
    const columnW = this.layout === 'facing' ? vp.width * 2 + GAP : vp.width;
    const byW = availW / (columnW || 1);
    return this.fit === 'width' ? byW : Math.min(byW, availH / (vp.height || 1));
  }

  /** Rebuilds the layout, keeping the same spot on screen. */
  relayout(fitChanged: boolean) {
    const session = this.session;
    if (!session) return;
    const anchor = this.anchor();
    if (fitChanged && this.fit !== 'none') {
      this.scale = Math.max(0.1, Math.min(8, this.fitScale()));
      this.hooks.onScale?.(this.scale);
    }
    const pages = session.pages;
    const rows: Row[] = [];
    this.rowOf = new Array(pages.length);
    let y = GAP, maxW = 0;
    const step = this.layout === 'facing' ? 2 : 1;
    for (let i = 0; i < pages.length; i += step) {
      const items: Row['pages'] = [];
      let rowW = 0, rowH = 0;
      for (let j = i; j < Math.min(i + step, pages.length); j++) {
        const vp = viewportFor(pages[j], this.scale);
        items.push({ index: j, x: rowW, w: vp.width, h: vp.height });
        rowW += vp.width + (j < i + step - 1 ? GAP : 0);
        rowH = Math.max(rowH, vp.height);
        this.rowOf[j] = rows.length;
      }
      rows.push({ y, h: rowH, w: rowW, pages: items });
      if (rowW > maxW) maxW = rowW;
      if (this.layout !== 'single') y += rowH + GAP;
      else y = GAP;
    }
    this.rows = rows;
    const singleH = this.layout === 'single' ? (rows[this.rowOf[this.current]]?.h ?? 0) + GAP * 2 : y;
    // Room for the page and zoom controls that float over the bottom corners.
    this.sizer.style.height = `${singleH + this.bottomInset}px`;
    this.sizer.style.width = `${maxW + GAP * 2}px`;
    for (const v of this.views.values()) { this.placeView(v); v.needsRender = v.renderedAt !== this.scale || v.needsRender; }
    this.restoreAnchor(anchor);
    this.schedule();
  }

  private anchor(): { index: number; dy: number } | null {
    if (!this.rows.length) return null;
    const top = this.scroller.scrollTop;
    const r = this.findRow(top);
    const row = this.rows[r];
    if (!row) return null;
    return { index: row.pages[0].index, dy: (top - row.y) / (row.h || 1) };
  }

  private restoreAnchor(a: { index: number; dy: number } | null) {
    if (!a || this.layout === 'single') return;
    const row = this.rows[this.rowOf[a.index]];
    if (row) this.scroller.scrollTop = row.y + a.dy * row.h;
  }

  private findRow(y: number): number {
    let lo = 0, hi = this.rows.length - 1, ans = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (this.rows[mid].y + this.rows[mid].h + GAP > y) { ans = mid; hi = mid - 1; } else lo = mid + 1;
    }
    return ans;
  }

  schedule() {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => { this.frame = 0; this.update(); });
  }

  private update() {
    const session = this.session;
    if (!session || !this.rows.length) return;
    let first: number, last: number;
    if (this.layout === 'single') {
      first = last = this.rowOf[this.current] ?? 0;
    } else {
      const top = this.scroller.scrollTop, bottom = top + this.scroller.clientHeight;
      first = this.findRow(top);
      last = first;
      while (last + 1 < this.rows.length && this.rows[last + 1].y < bottom) last++;
      // The page closest to the middle of the screen counts as current.
      const mid = (top + bottom) / 2;
      let best = first, bestD = Infinity;
      for (let r = first; r <= last; r++) {
        const d = Math.abs(this.rows[r].y + this.rows[r].h / 2 - mid);
        if (d < bestD) { bestD = d; best = r; }
      }
      const idx = this.rows[best].pages[0].index;
      if (idx !== this.current) { this.current = idx; this.hooks.onPage?.(idx); }
    }

    const keep = new Set<string>();
    const lo = Math.max(0, first - OVERSCAN_ROWS), hi = Math.min(this.rows.length - 1, last + OVERSCAN_ROWS);
    for (let r = lo; r <= hi; r++) {
      if (this.layout === 'single' && r !== first) continue;
      for (const item of this.rows[r].pages) {
        const page = session.pages[item.index];
        keep.add(page.id);
        if (!this.views.has(page.id)) this.mount(page);
      }
    }
    for (const [id, v] of this.views) {
      if (!keep.has(id)) {
        if (this.rendering === v) this.rendering = null;
        v.dispose();
        this.views.delete(id);
      }
    }
    this.pump();
    clearTimeout(this.detailTimer);
    this.detailTimer = window.setTimeout(() => this.refreshDetails(), 140);
  }

  private mount(page: PageRef) {
    const v = new PageView(page);
    this.views.set(page.id, v);
    this.placeView(v);
    this.sizer.append(v.el);
    this.drawAnnots(v);
    this.hooks.onMounted?.(v);
  }

  private placeView(v: PageView) {
    const session = this.session!;
    const index = session.pages.indexOf(v.page);
    if (index < 0) return;
    const box = this.pageBox(index);
    v.vp = viewportFor(v.page, this.scale);
    const st = v.el.style;
    st.left = `${box.x}px`;
    st.top = `${box.y}px`;
    st.width = `${box.w}px`;
    st.height = `${box.h}px`;
    v.svg.setAttribute('width', String(box.w));
    v.svg.setAttribute('height', String(box.h));
    v.annotsG.setAttribute('transform', `matrix(${v.vp.m.join(' ')})`);
    this.fitDetail(v);
    v.textHost.style.setProperty('--total-scale-factor', String(this.scale));
    this.positionTextLayer(v);
    this.drawSelection(v);
    this.hooks.drawMatches?.(v);
    if (v.widgetsLoaded) buildWidgets(this, v);
    buildOwnFields(this, v);
  }

  /**
   * The sharp part of a page drawn at another zoom is stretched with the page, like the base
   * picture, so it never shows at its old size or place while a new one is drawn.
   */
  private fitDetail(v: PageView) {
    const d = v.detail, b = v.detailBox;
    if (!d || !b || !v.detailScale) return;
    const k = this.scale / v.detailScale;
    d.style.left = `${b.x * k}px`;
    d.style.top = `${b.y * k}px`;
    d.style.width = `${b.w * k}px`;
    d.style.height = `${b.h * k}px`;
  }

  /** Where a page sits in the scroll area. Narrow rows are centred in the window. */
  private pageBox(index: number): { x: number; y: number; w: number; h: number } {
    const row = this.rows[this.rowOf[index]];
    const item = row.pages.find(p => p.index === index)!;
    const centred = Math.max(GAP, (Math.max(this.scroller.clientWidth, row.w + GAP * 2) - row.w) / 2);
    return { x: centred + item.x, y: row.y + (row.h - item.h) / 2, w: item.w, h: item.h };
  }

  /** The page under a point of the scroll area, and where on it the point is, from 0 to 1. */
  private pageSpot(x: number, y: number): { index: number; fx: number; fy: number } | null {
    if (!this.rows.length) return null;
    const row = this.rows[this.layout === 'single' ? this.rowOf[this.current] : this.findRow(y)];
    if (!row) return null;
    let best = row.pages[0].index, bestD = Infinity;
    for (const p of row.pages) {
      const b = this.pageBox(p.index);
      const d = Math.max(b.x - x, 0, x - (b.x + b.w));
      if (d < bestD) { bestD = d; best = p.index; }
    }
    const b = this.pageBox(best);
    return { index: best, fx: (x - b.x) / (b.w || 1), fy: (y - b.y) / (b.h || 1) };
  }

  /** Text and widgets are laid out against the full page, so a cropped page shifts them. */
  private positionTextLayer(v: PageView) {
    const p = v.page;
    const full = viewportFor({ ...p, crop: null }, this.scale);
    const [cx, cy] = toScreen(v.vp, 0, 0);
    const [fx, fy] = toScreen(full, 0, 0);
    const st = v.textHost.style;
    st.left = `${cx - fx}px`;
    st.top = `${cy - fy}px`;
    st.width = `${full.width}px`;
    st.height = `${full.height}px`;
  }

  drawAnnots(v: PageView) {
    v.annotsG.replaceChildren(...v.page.annots.map(annotNode));
    this.drawSelection(v);
    buildOwnFields(this, v);
  }

  replaceAnnotNode(v: PageView, a: Annot) {
    const old = v.annotsG.querySelector(`[data-id="${a.id}"]`);
    const node = annotNode(a);
    if (old) old.replaceWith(node); else v.annotsG.append(node);
    this.drawSelection(v, a);
  }

  drawSelection(v: PageView, live?: Annot) {
    v.selG.replaceChildren();
    const sel = this.selection;
    if (!sel || sel.pageId !== v.page.id) return;
    const a = live ?? v.page.annots.find(x => x.id === sel.annotId);
    if (a) v.selG.append(selectionNode(a, v.page, v.vp, this.extra.size === 0));
    for (const id of this.extra) {
      const other = v.page.annots.find(x => x.id === id);
      if (other) v.selG.append(selectionNode(other, v.page, v.vp, false));
    }
  }

  /** Other selected objects on the same page, alongside the main one. */
  extra = new Set<string>();

  /** Adds to or takes away from the selection, as Ctrl+click does. */
  toggleSelect(pageId: string, annotId: string) {
    if (this.session?.pageById(pageId)?.annots.find(a => a.id === annotId)?.flat) return;
    if (!this.selection || this.selection.pageId !== pageId) { this.select(pageId, annotId); return; }
    if (this.selection.annotId === annotId) {
      const next = [...this.extra][0];
      this.extra.delete(next);
      this.selection = next ? { pageId, annotId: next } : null;
    } else if (this.extra.has(annotId)) this.extra.delete(annotId);
    else this.extra.add(annotId);
    const v = this.views.get(pageId);
    if (v) this.drawSelection(v);
  }

  selectedAnnots(): { page: PageRef; annots: Annot[] } | null {
    const main = this.selectedAnnot();
    if (!main) return null;
    const annots = [main.annot, ...[...this.extra].map(id => main.page.annots.find(a => a.id === id)).filter(Boolean) as Annot[]];
    return { page: main.page, annots };
  }

  select(pageId: string | null, annotId?: string) {
    // A flattened object is part of the page now, so it cannot be chosen (from a list, say).
    if (pageId && annotId && this.session?.pageById(pageId)?.annots.find(a => a.id === annotId)?.flat) { pageId = null; annotId = undefined; }
    const prev = this.selection;
    this.extra.clear();
    this.selection = pageId && annotId ? { pageId, annotId } : null;
    if (prev) { const v = this.views.get(prev.pageId); if (v) this.drawSelection(v); }
    if (pageId) { const v = this.views.get(pageId); if (v) this.drawSelection(v); }
  }

  selectedAnnot(): { page: PageRef; annot: Annot } | null {
    if (!this.selection || !this.session) return null;
    const page = this.session.pageById(this.selection.pageId);
    const annot = page?.annots.find(a => a.id === this.selection!.annotId);
    return page && annot ? { page, annot } : null;
  }

  /** Draws the page nearest the middle of the screen first. Only one render runs at a time. */
  private pump() {
    if (this.rendering || !this.session) return;
    const mid = this.scroller.scrollTop + this.scroller.clientHeight / 2;
    let best: PageView | null = null, bestD = Infinity;
    for (const v of this.views.values()) {
      if (!v.needsRender) continue;
      const top = parseFloat(v.el.style.top);
      const d = Math.abs(top + parseFloat(v.el.style.height) / 2 - mid);
      if (d < bestD) { bestD = d; best = v; }
    }
    if (best) void this.renderView(best);
  }

  private async renderView(v: PageView) {
    const session = this.session!;
    this.rendering = v;
    v.needsRender = false;
    const scale = this.scale;
    let canvas: HTMLCanvasElement | null = null;
    try {
      const pdfPage = await session.pdfPage(v.page);
      if (this.views.get(v.page.id) !== v) return;
      this.applyRealSize(v);

      const css = viewportFor(v.page, scale);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      let pixelScale = scale * dpr;
      const area = css.width * css.height * dpr * dpr;
      v.needsDetail = area > MAX_CANVAS_PIXELS;
      if (v.needsDetail) pixelScale *= Math.sqrt(MAX_CANVAS_PIXELS / area);

      const target = viewportFor(v.page, pixelScale);
      canvas = h('canvas', { class: 'base' });
      canvas.width = Math.max(1, Math.floor(target.width));
      canvas.height = Math.max(1, Math.floor(target.height));

      const ocg = v.page.source ? session.sources.get(v.page.source)?.ocg : undefined;
      const handle = renderToCanvas(pdfPage, v.page, canvas, pixelScale, undefined, ocg);
      v.task = handle;
      await handle.promise;
      v.task = null;
      if (this.views.get(v.page.id) !== v || this.session !== session) { canvas.width = 0; return; }

      // Swap only when the new picture is ready, so zooming never flashes blank.
      const old = v.canvas;
      v.el.insertBefore(canvas, v.el.firstChild);
      v.canvas = canvas;
      if (old) { old.width = 0; old.height = 0; old.remove(); }
      if (v.detail && v.detailScale !== scale) { v.detail.width = 0; v.detail.remove(); v.detail = null; v.detailBox = null; v.detailScale = 0; v.detailRun++; }
      else if (v.detail) v.detailStale = true;
      v.renderedAt = scale;
      v.failed = false;
      v.el.classList.remove('failed');
      if (scale !== this.scale) v.needsRender = true;

      if (pdfPage) {
        void this.loadText(v, pdfPage);
        if (!v.page.ghostsLoaded) await loadGhosts(session, v.page, pdfPage).then(() => { if (this.views.has(v.page.id)) this.drawAnnots(v); });
        if (!v.widgetsLoaded) await buildWidgets(this, v, pdfPage);
      }
    } catch (err) {
      if (canvas) { canvas.width = 0; }
      // A document closed while its page was being drawn is not a failure.
      if (this.session !== session) return;
      if (!isCancelled(err)) {
        console.error('Page render failed', v.page.index, err);
        v.failed = true;
        v.el.classList.add('failed');
      } else if (this.views.has(v.page.id)) {
        v.needsRender = true;
      }
    } finally {
      if (this.rendering === v) this.rendering = null;
      this.pump();
      if (v.needsDetail && this.views.has(v.page.id)) this.refreshDetail(v);
    }
  }

  /** A page may turn out to be a different size from the placeholder. Fix the layout if so. */
  private applyRealSize(v: PageView) {
    const vp = viewportFor(v.page, this.scale);
    if (Math.abs(vp.width - parseFloat(v.el.style.width)) > 0.5 || Math.abs(vp.height - parseFloat(v.el.style.height)) > 0.5) {
      this.relayout(false);
    }
  }

  private async loadText(v: PageView, pdfPage: PDFPageProxy) {
    if (v.textLoaded) return;
    v.textLoaded = true;
    try {
      const layer = new TextLayer({
        textContentSource: pdfPage.streamTextContent({ includeMarkedContent: true, disableNormalization: true }),
        container: v.textHost,
        viewport: pdfPage.getViewport({ scale: this.scale, rotation: (v.page.baseRotate + v.page.rotate) % 360 }),
      });
      // The engine sizes the layer with a formula of its own, which left it squashed into the top of
      // the page until the next zoom: words could not be selected where they show, and a press on
      // them panned instead. The layer gets the page's real size back straight away.
      this.positionTextLayer(v);
      v.textLayer = layer;
      await layer.render();
      v.textHost.append(h('div', { class: 'endOfContent' }));
    } catch (err) {
      if ((err as Error)?.name !== 'AbortException') console.warn('Text layer', err);
    }
  }

  private refreshDetails() {
    for (const v of this.views.values()) if (v.needsDetail) this.refreshDetail(v);
  }

  /** At very high zoom a whole-page canvas would be enormous, so only the visible part is sharp. */
  private async refreshDetail(v: PageView) {
    if (!this.session || v.renderedAt !== this.scale) return;
    const pageRect = v.el.getBoundingClientRect();
    const host = this.scroller.getBoundingClientRect();
    const x0 = Math.max(0, host.left - pageRect.left - 100), y0 = Math.max(0, host.top - pageRect.top - 100);
    const x1 = Math.min(pageRect.width, host.right - pageRect.left + 100), y1 = Math.min(pageRect.height, host.bottom - pageRect.top + 100);
    if (x1 <= x0 || y1 <= y0) return;
    const b = v.detail && v.detailScale === this.scale && !v.detailStale ? v.detailBox : null;
    const hostW = host.right - host.left, hostH = host.bottom - host.top;
    if (b && x0 >= b.x && y0 >= b.y && x1 <= b.x + b.w && y1 <= b.y + b.h && b.w >= Math.min(hostW, pageRect.width)) return;
    const run = ++v.detailRun, scale = this.scale;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    let k = dpr;
    if ((x1 - x0) * (y1 - y0) * k * k > MAX_DETAIL_PIXELS) k = Math.sqrt(MAX_DETAIL_PIXELS / ((x1 - x0) * (y1 - y0)));

    const canvas = h('canvas', { class: 'detail' });
    canvas.width = Math.ceil((x1 - x0) * k);
    canvas.height = Math.ceil((y1 - y0) * k);
    canvas.style.left = `${x0}px`;
    canvas.style.top = `${y0}px`;
    canvas.style.width = `${x1 - x0}px`;
    canvas.style.height = `${y1 - y0}px`;
    try {
      const pdfPage = await this.session.pdfPage(v.page);
      const ocg = v.page.source ? this.session.sources.get(v.page.source)?.ocg : undefined;
      const handle = renderToCanvas(pdfPage, v.page, canvas, scale * k, { x: x0 * k, y: y0 * k }, ocg);
      await handle.promise;
      // Zoomed again, or a newer sharp part was started meanwhile: this one is out of date.
      if (this.views.get(v.page.id) !== v || run !== v.detailRun || this.scale !== scale || v.renderedAt !== scale || !v.canvas) { canvas.width = 0; return; }
      const old = v.detail;
      v.canvas.after(canvas);
      v.detail = canvas;
      v.detailBox = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
      v.detailScale = scale;
      v.detailStale = false;
      canvas.dataset.scale = String(scale);
      if (old) { old.width = 0; old.remove(); }
    } catch (err) {
      canvas.width = 0;
      if (!isCancelled(err)) console.warn('Detail render', err);
    }
  }

  // ---- Navigation and zoom ----

  setScale(scale: number, keepFit = false) {
    if (!keepFit) this.fit = 'none';
    this.scale = Math.max(0.1, Math.min(8, scale));
    this.hooks.onScale?.(this.scale);
    this.relayoutSoon();
  }

  setFit(mode: FitMode) {
    this.fit = mode;
    this.relayout(true);
  }

  /** Stretches what is on screen right away, then redraws sharp once zooming pauses. */
  private relayoutSoon() {
    this.relayoutNoRender();
    clearTimeout(this.rerenderTimer);
    this.rerenderTimer = window.setTimeout(() => {
      for (const v of this.views.values()) {
        if (v.renderedAt !== this.scale) v.needsRender = true;
      }
      this.pump();
    }, 130);
  }

  private relayoutNoRender() {
    const views = [...this.views.values()];
    const rendering = this.rendering;
    this.rendering = rendering;
    this.relayout(false);
    for (const v of views) v.needsRender = false;
  }

  /**
   * Zooms keeping the same spot of the page under the pointer. The spot is held on its page,
   * because the gaps between pages and the centring of narrow pages do not grow with zoom.
   */
  zoomAt(next: number, clientX: number, clientY: number) {
    const host = this.scroller.getBoundingClientRect();
    const sx = clientX - host.left, sy = clientY - host.top;
    const px = sx + this.scroller.scrollLeft, py = sy + this.scroller.scrollTop;
    const spot = this.pageSpot(px, py);
    const k = Math.max(0.1, Math.min(8, next)) / this.scale;
    this.setScale(next);
    if (spot && this.rows[this.rowOf[spot.index]]) {
      const b = this.pageBox(spot.index);
      this.scroller.scrollLeft = b.x + spot.fx * b.w - sx;
      this.scroller.scrollTop = b.y + spot.fy * b.h - sy;
    } else {
      this.scroller.scrollLeft = px * k - sx;
      this.scroller.scrollTop = py * k - sy;
    }
  }

  /** Places visited before a jump, for Alt+Left (back) and Alt+Right (forward). */
  private backStack: { page: number; offset: number }[] = [];
  private forwardStack: { page: number; offset: number }[] = [];

  /** Where the view is now: a page, and how far down that page's row it is scrolled. */
  private spot(): { page: number; offset: number } {
    const row = this.rows[this.rowOf[this.current]];
    return { page: this.current, offset: this.layout === 'single' || !row ? this.scroller.scrollTop : this.scroller.scrollTop - (row.y - GAP) };
  }

  /** Back to where the view was before the last jump. Returns false when there is nowhere to go back to. */
  back(): boolean {
    const to = this.backStack.pop();
    if (!to) return false;
    this.forwardStack.push(this.spot());
    this.goTo(to.page, to.offset, false);
    if (this.layout === 'single') this.scroller.scrollTop = to.offset;
    return true;
  }

  forward(): boolean {
    const to = this.forwardStack.pop();
    if (!to) return false;
    this.backStack.push(this.spot());
    this.goTo(to.page, to.offset, false);
    if (this.layout === 'single') this.scroller.scrollTop = to.offset;
    return true;
  }

  /**
   * Shows a page. A jump of more than one page (a link, the outline, search, a page number) is
   * remembered, so Alt+Left comes back; pass remember to choose explicitly.
   */
  goTo(index: number, offsetTop = 0, remember?: boolean) {
    const pages = this.session?.pages;
    if (!pages?.length) return;
    const i = Math.max(0, Math.min(pages.length - 1, index));
    if (remember ?? Math.abs(i - this.current) >= 2) {
      this.backStack.push(this.spot());
      if (this.backStack.length > 50) this.backStack.shift();
      this.forwardStack.length = 0;
    }
    this.current = i;
    this.hooks.onPage?.(i);
    if (this.layout === 'single') {
      this.relayout(this.fit !== 'none');
      this.scroller.scrollTop = 0;
      this.schedule();
      return;
    }
    const row = this.rows[this.rowOf[i]];
    if (row) this.scroller.scrollTop = Math.max(0, row.y - GAP + offsetTop);
  }

  setLayout(mode: LayoutMode) {
    const at = this.current;
    this.layout = mode;
    for (const v of this.views.values()) v.dispose();
    this.views.clear();
    this.rendering = null;
    this.relayout(this.fit !== 'none');
    this.goTo(at);
  }

  /** Loads real page sizes in the background, a few at a time, so the scrollbar settles. */
  private startSizeLoader() {
    const session = this.session;
    if (!session) return;
    const run = ++this.sizeLoader;
    const pending = session.pages.filter(p => !p.sized);
    if (!pending.length || pending.length > 2000) return;
    let i = 0, changed = false;
    const step = async () => {
      if (run !== this.sizeLoader || this.session !== session) return;
      const end = Math.min(i + 12, pending.length);
      for (; i < end; i++) {
        const p = pending[i];
        const w = p.view[2] - p.view[0], ht = p.view[3] - p.view[1];
        try { await session.pdfPage(p); } catch { /* Shown as a failed page when it scrolls in. */ }
        if (w !== p.view[2] - p.view[0] || ht !== p.view[3] - p.view[1]) changed = true;
      }
      if (changed) { changed = false; this.relayout(false); }
      if (i < pending.length) setTimeout(step, 30);
    };
    setTimeout(step, 200);
  }

  /** Called when the document goes to the background. Returns its image memory. */
  releaseAll() {
    for (const v of this.views.values()) v.dispose();
    this.views.clear();
    this.rendering = null;
  }

  liveCanvasCount(): number {
    let n = 0, px = 0;
    for (const v of this.views.values()) {
      if (v.canvas) { n++; px += v.canvas.width * v.canvas.height; }
      if (v.detail) { n++; px += v.detail.width * v.detail.height; }
    }
    this.lastPixels = px;
    return n;
  }
  lastPixels = 0;
}
