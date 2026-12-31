// The page viewer. Only the pages near the screen exist at all, so scrolling a 10,000-page file
// costs the same memory as scrolling a 10-page one.

import { isCancelled, renderToCanvas, type RenderHandle, type PDFPageProxy } from '../core/engine';
import { toScreen, viewportFor, type Annot, type PageRef, type Viewport } from '../core/model';
import { unitsOf } from '../core/objects';
import type { Change, Session } from '../core/session';
import { paintOrder } from '../core/stack';
import { ReadClock, type Visit } from '../core/visits';
import { h, s } from '../ui/dom';
import { canPick } from './diagram';
import { annotNode, groupNode, selectionNode } from './overlay';
import { lookOf, type Reading } from './looks';
import { hasMedia, MediaLayer } from './media';
import { buildOwnFields, buildWidgets, loadGhosts } from './widgets';
import { TextLayer } from 'pdfjs-dist';
import { getSettings } from '../core/settings';
import { segsToSvg, smoothPath } from '../core/geometry';
import type { TextContent, TextItem } from 'pdfjs-dist/types/src/display/api';

const GAP = 14;
const MAX_CANVAS_PIXELS = 12_000_000; // About 48 MB for one page. Above this, a detail view takes over.
const LOW_MEMORY_CANVAS_PIXELS = 3_000_000;
const MAX_DETAIL_PIXELS = 10_000_000;
const SCROLL_WINDOW = 4_000_000;
/** A page is slow when one step of drawing it blocks the window for longer than this, in ms. Soft shadows can take 400. */
const SLOW_STEP = 45;
/** Slow pages wait until scrolling has paused for this long, in ms: one on screen, and one further away. */
const PAUSE_SEEN = 120, PAUSE_AHEAD = 300;
/** A slow page on screen never stays blank longer than this because of scrolling, in ms. One with an older picture, as after a zoom, can wait. */
const LONGEST_WAIT = 1000;
/** A page drawn beside the window that takes longer than this, in ms, is slow too. The others are drawn meanwhile. */
const SLOW_PAGE = 300;
/** Slow pages kept drawn after they scroll away, so coming back does not draw them again. Each is 48 MB at most. */
const KEEP_SLOW = 2;

/** The wheel or the fingers must rest this long before the pages are laid out and drawn sharp at the new zoom, in ms. */
const ZOOM_REST = 180;
/** How closely the pages follow a turn of the wheel: after this many ms, a third of the way is left. */
const ZOOM_GLIDE = 45;
/** Zooming out past this share of the size the pages were laid out for, they are laid out again on the way. Shrinking them further is slow. */
const ZOOM_SHRINK = 0.6;
/** The zoom the invisible text over a page is laid out for. Other zooms stretch it, as laying it out again blocks the window for up to 90 ms. */
const TEXT_SCALE = 2;

/** To a whole pixel of the screen, for a place in something that starts at from. A page between pixels is blurred, and has to be resampled on every scroll frame. */
const onPixel = (n: number, from = 0) => { if (!getSettings().sharpScroll) return n; const k = window.devicePixelRatio || 1; return Math.round((n + from) * k) / k - from; };

export type LayoutMode = 'continuous' | 'facing' | 'single';
export type FitMode = 'width' | 'page' | 'none';

/** A place on a page, from 0 to 1 across and down it. */
interface Spot { index: number; fx: number; fy: number }
interface Row { y: number; h: number; w: number; pages: { index: number; x: number; w: number; h: number }[] }
export interface TabViewState { page: number; top: number; left: number; scale: number; fit: FitMode; layout: LayoutMode }

export class PageView {
  el: HTMLElement;
  canvas: HTMLCanvasElement | null = null;
  detail: HTMLCanvasElement | null = null;
  /** For night and sepia, what is shown in place of the two above. Those keep the page's true colours, which other tools read. */
  looks = new Map<HTMLCanvasElement, HTMLCanvasElement>();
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
  /** Lines that show what something is lined up with or held by while it is dragged. */
  marksG: SVGElement;
  /** Objects as they are while being dragged, until the change is made. */
  live = new Map<string, Annot>();
  widgets: HTMLElement;
  matches: HTMLElement;
  renderedAt = 0;
  /** Screen pixels per page pixel it was drawn for, which changes when the window moves to another screen. */
  renderedRatio = 0;
  needsRender = true;
  /** Each drawing of the page gets a number, so one that was left waiting never replaces a newer one. */
  renderRun = 0;
  /** Drawing it blocks the window long enough to be felt while scrolling. */
  slow = false;
  needsDetail = false;
  textLoaded = false;
  textLayer: TextLayer | null = null;
  widgetsLoaded = false;
  /** What had been taken off the page when its form controls were made. */
  widgetsWithout = '';
  /** Videos and lessons on the page. Only made when it has some. */
  media: MediaLayer | null = null;
  task: RenderHandle | null = null;
  detailTask: RenderHandle | null = null;
  temporary: HTMLCanvasElement | null = null;
  temporaryCache: { canvas: OffscreenCanvas; strokes: Annot[]; key: string } | null = null;
  failed = false;
  vp!: Viewport;

  constructor(readonly page: PageRef) {
    this.el = h('div', { class: 'page', dataset: { pageId: page.id } });
    this.textHost = h('div', { class: 'textLayer' });
    this.textHost.style.setProperty('--total-scale-factor', String(TEXT_SCALE));
    this.svg = s('svg', { class: 'overlay' }) as SVGSVGElement;
    this.annotsG = s('g');
    this.marksG = s('g');
    this.selG = s('g');
    this.svg.append(this.annotsG, this.marksG, this.selG);
    this.widgets = h('div', { class: 'widgets' });
    this.matches = h('div', { class: 'matches' });
    this.el.append(this.textHost, this.matches, this.svg, this.widgets);
  }

  dispose() {
    if (this.temporary) this.temporary.width = this.temporary.height = 0;
    if (this.temporaryCache) this.temporaryCache.canvas.width = this.temporaryCache.canvas.height = 0;
    this.temporaryCache = null;
    this.task?.cancel();
    this.task = null;
    this.releaseCanvas();
    this.textLayer?.cancel();
    this.textLayer = null;
    this.media?.dispose();
    this.media = null;
    this.el.remove();
  }

  /** Setting a canvas to zero size returns its memory straight away. */
  releaseCanvas() {
    if (this.canvas) {
      this.undress(this.canvas);
      this.canvas.width = this.canvas.height = 0;
      this.canvas.remove();
    }
    this.canvas = null;
    this.releaseDetail();
  }

  releaseDetail() {
    this.detailRun++;
    this.detailTask?.cancel();
    this.detailTask = null;
    if (this.detail) {
      this.undress(this.detail);
      this.detail.width = this.detail.height = 0;
      this.detail.remove();
    }
    this.detail = null;
    this.detailBox = null;
    this.detailScale = 0;
  }

  private dressRun = 0;
  /** Gives the page's pictures the night or sepia look, or takes it off again. They keep what they show until it is painted. */
  async dress(reading: Reading) {
    const run = ++this.dressRun;
    for (const from of [this.canvas, this.detail]) {
      if (!from) continue;
      const look = await lookOf(from, reading);
      if (run !== this.dressRun) return;
      if (from === this.canvas || from === this.detail) this.wear(from, look);
    }
  }

  /** Shows this in place of one of the page's pictures, or that picture itself. */
  wear(from: HTMLCanvasElement, look: HTMLCanvasElement | null) {
    this.undress(from);
    if (!look) return;
    look.style.cssText = from.style.cssText;
    if (from === this.detail) look.classList.add('detail');
    from.after(look);
    from.style.display = 'none';
    this.looks.set(from, look);
  }

  undress(from: HTMLCanvasElement) {
    const look = this.looks.get(from);
    if (!look) return;
    look.width = look.height = 0;
    look.remove();
    from.style.removeProperty('display');
    this.looks.delete(from);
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
  /** A document has just been put on screen, at this page. */
  onShown?(session: Session, index: number): void;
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
  private originY = 0;
  private totalHeight = 0;
  private layoutWidth = 0;
  private widest = 0;
  /** Where the scroll area starts on the screen. At 125% that is often half a pixel off. */
  private starts = { x: 0, y: 0 };
  private settling = false;
  private lowMemoryRendering = getSettings().lowMemoryRendering;
  private reading_: Reading = 'normal';
  /** Night, sepia or the page's own colours. */
  setReading(mode: Reading) {
    this.reading_ = mode;
    this.scroller.dataset.reading = mode;
    // Otherwise the stylesheet's filter gives the pages their look.
    this.scroller.classList.toggle('painted', getSettings().fastColours);
    for (const v of this.views.values()) void v.dress(mode);
  }
  private scrolling = { sharp: getSettings().sharpScroll, fast: getSettings().fastColours };
  /** Follows the scrolling choices in Settings on the pages already open. */
  refreshScrolling() {
    const { sharpScroll: sharp, fastColours: fast } = getSettings(), was = this.scrolling;
    if (sharp === was.sharp && fast === was.fast) return;
    this.scrolling = { sharp, fast };
    if (fast !== was.fast) this.setReading(this.reading_);
    if (sharp === was.sharp) return;
    for (const v of this.views.values()) { v.releaseDetail(); v.needsRender = true; }
    this.relayout(false);
  }
  private pixelRatio() { return Math.min(window.devicePixelRatio || 1, this.lowMemoryRendering ? 1 : 2); }
  private outOfDate(v: PageView) { return v.renderedAt !== this.scale || v.renderedRatio !== this.pixelRatio(); }
  logicalTop() { return this.originY + this.scroller.scrollTop; }
  setLogicalTop(top: number) {
    top = Math.max(0, Math.min(top, Math.max(0, this.totalHeight - this.scroller.clientHeight)));
    const old = this.originY;
    if (this.totalHeight <= SCROLL_WINDOW) this.originY = 0;
    else if (top < old + SCROLL_WINDOW / 4 || top > old + SCROLL_WINDOW * 3 / 4)
      this.originY = Math.max(0, Math.min(top - SCROLL_WINDOW / 2, this.totalHeight - SCROLL_WINDOW));
    if (old !== this.originY) for (const v of this.views.values()) {
      const index = this.session?.indexOfPage(v.page) ?? -1;
      if (index >= 0) v.el.style.top = `${this.pageBox(index).y}px`;
    }
    // Writing the same position again cancels a smooth scroll (Space, Page Down), so only write real changes.
    const want = top - this.originY;
    if (old !== this.originY || Math.abs(this.scroller.scrollTop - want) >= 0.5) this.scroller.scrollTop = want;
  }
  private pagesHeight = 0;
  private heldTop = -1;
  /** How much height the formatting bar takes from this pane, when it has a strip in one of these places. */
  private stripHeight(...places: string[]): number {
    const bar = this.scroller.closest('.pane-col')?.querySelector<HTMLElement>('.style-bar');
    return bar && places.includes(bar.dataset.place ?? '') ? bar.offsetHeight : 0;
  }
  /** Sets how far the pages scroll. Under a strip even a short document can, so keepStill has room to work with. */
  private makeRoom() {
    const strip = this.stripHeight('tabs'), least = strip && this.scroller.clientHeight + strip;
    this.totalHeight = Math.max(this.pagesHeight, least);
    this.sizer.style.height = `${Math.min(SCROLL_WINDOW, this.totalHeight)}px`;
    // A scrollbar coming and going would move the page sideways.
    this.scroller.classList.toggle('extra-room', least > this.pagesHeight);
  }
  /** Runs a change that can move or resize the page area, and leaves the pages where they were on screen. */
  keepStill(change: () => void) {
    const at = this.scroller.getBoundingClientRect().top, top = this.logicalTop();
    change();
    const moved = this.scroller.getBoundingClientRect().top - at;
    if (!moved || !this.session) return;
    this.makeRoom();
    this.setLogicalTop(top + moved);
    this.heldTop = this.scroller.scrollTop;
  }
  /** Whether the scroll event being handled comes from keepStill, so nothing moved for the user. */
  wasHeld(): boolean {
    const held = this.scroller.scrollTop === this.heldTop;
    this.heldTop = -1;
    return held;
  }
  private frame = 0;
  private scrolledAt = -Infinity;
  private rendering: PageView | null = null;
  private rerenderTimer = 0;
  private detailTimer = 0;
  private off: (() => void) | null = null;
  private ro: ResizeObserver;
  private sizeLoader = 0;
  /** A zoom under way: what it shows, where it is going, and the spot of a page it holds under a point of the scroll area. */
  private zoomPreview: { scale: number; target: number; spot: Spot | null; x: number; y: number; raf: number; at: number } | null = null;
  private zoomTimer = 0;
  private scaleLimit: { pages: PageRef[]; layout: LayoutMode; limit: number } | null = null;
  constructor(host: HTMLElement, private tabStates = new WeakMap<Session, TabViewState>()) {
    this.scroller = host;
    this.sizer = h('div', { class: 'sizer' });
    host.append(this.sizer);
    host.addEventListener('scroll', () => { this.scrolledAt = performance.now(); this.schedule(); }, { passive: true });
    // The wheel or a click takes over from a glide straight away.
    for (const type of ['wheel', 'pointerdown', 'touchstart']) host.addEventListener(type, () => this.stopGlide(), { passive: true });
    // Scroll bars come and go during a zoom, and the layout follows at its end.
    this.ro = new ResizeObserver(() => { if (this.session && !this.zoomPreview) this.relayout(true); });
    this.ro.observe(host);
    guardTextSelection();
    // Zooming and moving with the wheel, touchpad, middle button and fingers: see gestures.ts.
  }

  attach(session: Session | null) {
    this.finishZoom();
    if (this.session) this.tabStates.set(this.session, this.viewState());
    const saved = session ? this.tabStates.get(session) : undefined;
    this.off?.();
    this.off = null;
    this.clearViews();
    this.landed = null;
    this.session = session;
    this.current = saved && session ? Math.max(0, Math.min(saved.page, session.pages.length - 1)) : 0;
    // Rows belong to the previous document; never use them as the new document's scroll anchor.
    this.rows = [];
    this.rowOf = [];
    this.selection = null;
    this.originY = 0; this.totalHeight = this.pagesHeight = 0;
    this.scroller.scrollTop = 0;
    this.scroller.scrollLeft = 0;
    if (session) {
      if (saved) { this.scale = this.safeScale(saved.scale); this.fit = saved.fit; this.layout = saved.layout; }
      this.off = session.on(c => this.onChange(c));
      this.relayout(true);
      if (saved) { this.setLogicalTop(saved.top + this.stripHeight('tabs')); this.scroller.scrollLeft = saved.left; }
      this.startSizeLoader();
      this.hooks.onShown?.(session, this.current);
    } else {
      this.rows = [];
      this.sizer.style.height = '0';
    }
    this.watch();
  }

  private clearViews() {
    for (const v of this.views.values()) v.dispose();
    this.views.clear();
    this.rendering = null;
  }

  viewState(): TabViewState {
    // As it is without the strip, which can be gone when this is used.
    return { page: this.current, top: this.logicalTop() - this.stripHeight('tabs'), left: this.scroller.scrollLeft, scale: this.scale, fit: this.fit, layout: this.layout };
  }

  restoreView(state: TabViewState) {
    if (!this.session) return;
    this.landed = null;
    this.current = Math.max(0, Math.min(this.session.pages.length - 1, state.page));
    this.layout = state.layout; this.fit = state.fit; this.scale = this.safeScale(state.scale);
    this.relayout(true); this.setLogicalTop(state.top + this.stripHeight('tabs')); this.scroller.scrollLeft = state.left;
    this.hooks.onScale?.(this.scale); this.hooks.onPage?.(this.current); this.schedule();
  }

  /** A geometric answer, independent of the last scroll animation frame or stale pointer target. */
  pasteTarget(pointer: { x: number; y: number } | null): { page: PageRef; point: [number, number] } | null {
    this.finishZoom();
    if (!this.session || !this.rows.length) return null;
    const host = this.scroller.getBoundingClientRect();
    let best: { page: PageRef; point: [number, number] } | null = null, area = -1;
    const top = this.scroller.scrollTop, left = this.scroller.scrollLeft;
    for (const row of this.rows) for (const item of row.pages) {
      if (this.layout === 'single' && item.index !== this.current) continue;
      const b = this.pageBox(item.index);
      const x0 = Math.max(host.left, host.left + b.x - left), y0 = Math.max(host.top, host.top + b.y - top);
      const x1 = Math.min(host.right, host.left + b.x + b.w - left), y1 = Math.min(host.bottom, host.top + b.y + b.h - top);
      if (x1 <= x0 || y1 <= y0) continue;
      const over = pointer && pointer.x >= x0 && pointer.x <= x1 && pointer.y >= y0 && pointer.y <= y1;
      const visible = (x1 - x0) * (y1 - y0);
      if (over || visible > area) {
        const page = this.session.pages[item.index];
        const x = over ? pointer.x : (x0 + x1) / 2, y = over ? pointer.y : (y0 + y1) / 2;
        const vp = viewportFor(page, this.scale);
        const m = vp.m, det = m[0] * m[3] - m[1] * m[2];
        const px = x - host.left - b.x + left - m[4], py = y - host.top - b.y + top - m[5];
        best = { page, point: [(m[3] * px - m[2] * py) / det, (-m[1] * px + m[0] * py) / det] };
        area = visible;
        if (over) return best;
      }
    }
    return best;
  }

  /** Stay below browser scroll-coordinate limits, rather than imposing an arbitrary percentage. */
  private safeScale(scale: number) {
    const pages = this.session?.pages ?? [];
    if (this.scaleLimit?.pages === pages && this.scaleLimit.layout === this.layout) return Math.max(0.1, Math.min(Number.isFinite(scale) ? scale : this.scale, this.scaleLimit.limit));
    const sizes = pages.map(p => viewportFor(p, 1));
    const height = sizes.reduce((n, p) => Math.max(n, p.height), 1);
    const width = sizes.reduce((n, p) => Math.max(n, p.width), 1) * (this.layout === 'facing' ? 2 : 1);
    this.scaleLimit = { pages, layout: this.layout, limit: SCROLL_WINDOW * 0.9 / Math.max(1, height, width) };
    return Math.max(0.1, Math.min(Number.isFinite(scale) ? scale : this.scale, this.scaleLimit.limit));
  }

  /** The zoom the reader has chosen, also while the pages are still on their way there. */
  get zoomScale() { return this.zoomPreview?.target ?? this.scale; }

  /**
   * Zooms by stretching the pages as they are, which costs almost nothing. The layout and the sharp drawing follow when
   * the wheel or the fingers rest. Every page is already where the layout will put it, so nothing moves then.
   * glide: a turn of the wheel, which the pages follow smoothly. fingers: the page stays under the moving fingers.
   */
  previewZoom(scale: number, clientX: number, clientY: number, how: 'glide' | 'fingers' | 'step' = 'step') {
    if (!getSettings().smootherZoom || !this.session || !this.rows.length) { this.zoomAt(scale, clientX, clientY); return; }
    const host = this.scroller.getBoundingClientRect(), x = clientX - host.left, y = clientY - host.top;
    let p = this.zoomPreview;
    if (!p) {
      this.stopGlide();
      p = this.zoomPreview = { scale: this.scale, target: this.scale, spot: null, x, y, raf: 0, at: 0 };
      p.spot = this.spotUnder(x, y);
      this.scroller.classList.add('zooming');
      for (const v of this.views.values()) { v.task?.cancel(); v.detailTask?.cancel(); }
    } else if (how === 'fingers') { p.x = x; p.y = y; }
    else if (Math.hypot(x - p.x, y - p.y) > 3) { p.spot = this.spotUnder(x, y); p.x = x; p.y = y; }
    p.target = this.safeScale(scale);
    this.hooks.onScale?.(p.target);
    if (how === 'glide' && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      if (!p.raf) { p.at = performance.now(); p.raf = requestAnimationFrame(now => this.glideZoom(now)); }
    } else {
      cancelAnimationFrame(p.raf); p.raf = 0;
      p.scale = p.target;
      this.showZoom();
    }
    clearTimeout(this.zoomTimer);
    this.zoomTimer = window.setTimeout(() => this.finishZoom(), ZOOM_REST);
  }

  private glideZoom(now: number) {
    const p = this.zoomPreview;
    if (!p) return;
    const left = Math.log(p.scale / p.target) * Math.exp(-Math.max(1, now - p.at) / ZOOM_GLIDE);
    p.at = now;
    p.scale = Math.abs(left) < 0.001 ? p.target : p.target * Math.exp(left);
    p.raf = p.scale === p.target ? 0 : requestAnimationFrame(t => this.glideZoom(t));
    this.showZoom();
  }

  /** Where the layout puts things at the zoom being shown, and how far it is scrolled then. In a long document, y counts from its start. */
  private zoomedLayout(p: NonNullable<Viewer['zoomPreview']>) {
    const k = p.scale / this.scale, inner = this.layout === 'facing' ? GAP : 0, sc = this.scroller;
    const width = sc.clientWidth, height = sc.clientHeight;
    // The gaps between the pages do not grow.
    const rowAt = (r: number) => { const row = this.rows[r], gaps = GAP * (this.layout === 'single' ? 1 : r + 1); return { y: gaps + (row.y - gaps) * k, h: row.h * k, w: inner + (row.w - inner) * k }; };
    const box = (index: number) => {
      const r = this.rowOf[index], row = rowAt(r), at = this.rows[r].pages.findIndex(q => q.index === index), item = this.rows[r].pages[at];
      const w = item.w * k, ht = item.h * k, start = Math.max(GAP, (Math.max(this.layoutWidth, row.w + GAP * 2) - row.w) / 2);
      return { x: start + GAP * at + (item.x - GAP * at) * k, y: row.y + (row.h - ht) / 2, w, h: ht };
    };
    let left = 0, top = 0;
    if (p.spot) {
      const b = box(p.spot.index), last = rowAt(this.layout === 'single' ? this.rowOf[this.current] : this.rows.length - 1), strip = this.stripHeight('tabs');
      const wide = inner + (this.widest - inner) * k + GAP * 2, tall = Math.max(last.y + last.h + GAP + this.bottomInset, strip && height + strip);
      left = Math.max(0, Math.min(b.x + p.spot.fx * b.w - p.x, wide - width));
      top = Math.max(0, Math.min(b.y + p.spot.fy * b.h - p.y, tall - height));
    }
    return { k, rowAt, box, left, top, height };
  }

  /** The place on a page under a point of the scroll area, as the pages are shown now. */
  private spotUnder(x: number, y: number): Spot | null {
    const at = this.zoomPreview!, z = at.scale === this.scale && !at.spot ? null : this.zoomedLayout(at);
    let best: Spot | null = null, bestD = Infinity;
    for (const v of this.views.values()) {
      const index = this.session!.indexOfPage(v.page);
      if (index < 0 || (this.layout === 'single' && index !== this.current)) continue;
      const b = z ? z.box(index) : this.pageBox(index), bx = b.x - (z ? z.left : this.scroller.scrollLeft), by = b.y - (z ? z.top : this.scroller.scrollTop);
      const d = Math.hypot(Math.max(bx - x, 0, x - bx - b.w), Math.max(by - y, 0, y - by - b.h));
      if (d < bestD) { bestD = d; best = { index, fx: (x - bx) / (b.w || 1), fy: (y - by) / (b.h || 1) }; }
    }
    return best;
  }

  /** Stretches and moves each page to where it is at the zoom being shown. */
  private showZoom() {
    const p = this.zoomPreview, session = this.session;
    if (!p?.spot || !session) return;
    if (p.scale / this.scale < ZOOM_SHRINK) { this.layOutZoom(p, p.scale); return; }
    const z = this.zoomedLayout(p), { scrollLeft, scrollTop } = this.scroller;
    // Zooming out brings more pages into view. They are white until they are drawn.
    const seen = (r: number) => { const row = z.rowAt(r); return row.y < z.top + z.height && row.y + row.h > z.top; };
    if (z.k < 1 && this.layout !== 'single') for (const way of [-1, 1]) {
      for (let r = this.rowOf[p.spot.index] + way; r >= 0 && r < this.rows.length && seen(r) && this.views.size < 40; r += way) {
        for (const item of this.rows[r].pages) if (!this.views.has(session.pages[item.index].id)) this.mount(session.pages[item.index]);
      }
    }
    for (const v of this.views.values()) {
      const index = session.indexOfPage(v.page);
      if (index < 0) continue;
      const b = z.box(index), now = this.pageBox(index);
      v.el.style.willChange = 'transform';
      v.el.style.transform = `translate(${b.x - z.left + scrollLeft - now.x}px, ${b.y - z.top + scrollTop - now.y}px) scale(${z.k})`;
    }
  }

  /** Ends a zoom under way: lays the pages out at the zoom it was going to and draws them sharp. */
  finishZoom() {
    const p = this.zoomPreview;
    if (!p) return;
    clearTimeout(this.zoomTimer); cancelAnimationFrame(p.raf); this.zoomPreview = null;
    for (const v of this.views.values()) v.el.style.removeProperty('will-change');
    this.scroller.classList.remove('zooming');
    this.layOutZoom(p, p.target);
  }

  private layOutZoom(p: NonNullable<Viewer['zoomPreview']>, scale: number) {
    for (const v of this.views.values()) v.el.style.removeProperty('transform');
    if (scale !== this.scale) this.fit = 'none';
    this.scale = scale;
    this.relayout(false);
    if (p.spot) this.hold(p.spot, p.x, p.y);
  }

  /** Scrolls so that this place on a page is at this point of the scroll area, as far as there is room to scroll. */
  private hold(spot: Spot, x: number, y: number) {
    const b = this.pageBox(spot.index);
    this.scroller.scrollLeft = b.x + spot.fx * b.w - x;
    this.setLogicalTop(b.y + this.originY + spot.fy * b.h - y);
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
    // Without the strip, so choosing something does not change the size of the page.
    const availH = this.scroller.clientHeight + this.stripHeight('tabs', 'bottom') - GAP * 2;
    const columnW = this.layout === 'facing' ? vp.width * 2 + GAP : vp.width;
    const byW = availW / (columnW || 1);
    return this.fit === 'width' ? byW : Math.min(byW, availH / (vp.height || 1));
  }

  /** Rebuilds the layout, keeping the same spot on screen. */
  private glide: { target: number; raf: number } | null = null;
  stopGlide() { if (this.glide) { cancelAnimationFrame(this.glide.raf); this.glide = null; } }
  /** Space: glides to the next page at the same zoom, so the whole page shows; a page taller than the window goes a screen at a time. */
  glidePage(dir: 1 | -1) {
    this.finishZoom();
    const rows = this.rows, sc = this.scroller;
    if (!rows.length) return;
    const viewH = sc.clientHeight, m = GAP, step = Math.max(40, viewH - 48);
    // Quick repeated taps carry on from where the glide was heading.
    const top = this.glide?.target ?? this.logicalTop();
    let target: number;
    if (dir > 0) {
      let i = rows.findIndex(r => r.y + r.h > top + 1);
      if (i < 0) i = rows.length - 1;
      const r = rows[i];
      // The rest of a page taller than the window: a screen at a time, ending at the page's bottom edge.
      const rest = Math.min(top + step, r.y + r.h + m - viewH);
      if (r.y >= top + viewH) target = r.y - m;
      else if (rest > top + 1) target = rest;
      else target = rows[i + 1] ? rows[i + 1].y - m : this.totalHeight;
    } else {
      let j = -1;
      for (let k = 0; k < rows.length && rows[k].y < top - 1; k++) j = k;
      if (j < 0) target = 0;
      else {
        const r = rows[j];
        if (r.y + r.h > top + 1) target = Math.max(r.y - m, top - step);
        else target = r.h + 2 * m <= viewH ? r.y - m : r.y + r.h + m - viewH;
      }
    }
    target = Math.max(0, Math.min(target, this.totalHeight - viewH));
    const from = this.logicalTop(), start = performance.now(), dur = Math.min(420, 240 + Math.abs(target - from) / 10);
    this.stopGlide();
    if (Math.abs(target - from) < 1) return;
    const frame = (now: number) => {
      const t = Math.min(1, (now - start) / dur), ease = t < .5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
      this.setLogicalTop(from + (target - from) * ease);
      if (t < 1 && this.glide) this.glide.raf = requestAnimationFrame(frame); else this.glide = null;
    };
    this.glide = { target, raf: requestAnimationFrame(frame) };
  }

  relayout(fitChanged: boolean) {
    this.stopGlide();
    this.scaleLimit = null;
    const session = this.session;
    if (!session) return;
    const anchor = this.anchor();
    if (fitChanged && this.fit !== 'none') {
      this.scale = this.safeScale(this.fitScale());
      this.hooks.onScale?.(this.scale);
    }
    const { left, top } = this.scroller.getBoundingClientRect();
    this.starts = { x: left, y: top };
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
    this.layoutWidth = this.scroller.clientWidth;
    const singleH = this.layout === 'single' ? (rows[this.rowOf[this.current]]?.h ?? 0) + GAP * 2 : y;
    // Room for the page and zoom controls that float over the bottom corners.
    this.pagesHeight = singleH + this.bottomInset;
    this.makeRoom();
    this.originY = Math.min(this.originY, Math.max(0, this.totalHeight - SCROLL_WINDOW));
    this.widest = maxW;
    this.sizer.style.width = `${maxW + GAP * 2}px`;
    for (const v of this.views.values()) { this.placeView(v); v.needsRender = this.outOfDate(v) || v.needsRender; }
    // A scroll bar that came or went leaves the pages off the middle.
    if (this.scroller.clientWidth !== this.layoutWidth) { this.layoutWidth = this.scroller.clientWidth; for (const v of this.views.values()) this.placeView(v); }
    this.restoreAnchor(anchor);
    this.schedule();
  }

  private anchor(): { index: number; dy: number } | null {
    if (!this.rows.length) return null;
    const top = this.logicalTop();
    const r = this.findRow(top);
    const row = this.rows[r];
    if (!row) return null;
    return { index: row.pages[0].index, dy: (top - row.y) / (row.h || 1) };
  }

  private restoreAnchor(a: { index: number; dy: number } | null) {
    if (!a || this.layout === 'single') return;
    const row = this.rows[this.rowOf[a.index]];
    if (row) this.setLogicalTop(row.y + a.dy * row.h);
  }

  private findRow(y: number): number {
    // Past the last row means the last row, not the first: otherwise the end of the document stays blank.
    let lo = 0, hi = this.rows.length - 1, ans = Math.max(0, this.rows.length - 1);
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
    if (this.zoomPreview) return;
    const session = this.session;
    if (!session || !this.rows.length) return;
    this.setLogicalTop(this.logicalTop());
    let first: number, last: number;
    if (this.layout === 'single') {
      first = last = this.rowOf[this.current] ?? 0;
    } else {
      const top = this.logicalTop(), bottom = top + this.scroller.clientHeight;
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
    this.watch();

    const keep = new Set<string>();
    const top = this.logicalTop(), screen = this.scroller.clientHeight;
    // At least the whole page before and after, so they are drawn while the reader is still on this one.
    const beside = this.layout === 'single' || this.lowMemoryRendering ? 0 : 1;
    const lo = this.layout === 'single' ? first : Math.max(0, Math.min(first - beside, this.findRow(Math.max(0, top - screen))));
    const hi = this.layout === 'single' ? last : Math.min(this.rows.length - 1, Math.max(last + beside, this.findRow(top + screen * 2)));
    for (let r = lo; r <= hi; r++) {
      if (this.layout === 'single' && r !== first) continue;
      for (const item of this.rows[r].pages) {
        const page = session.pages[item.index];
        keep.add(page.id);
        if (!this.views.has(page.id)) this.mount(page);
      }
    }
    const away = [...this.views].filter(([id]) => !keep.has(id));
    for (const v of this.slowOnes(away.map(([, v]) => v))) keep.add(v.page.id);
    for (const [id, v] of away) {
      if (!keep.has(id)) {
        if (this.rendering === v) this.rendering = null;
        v.dispose();
        this.views.delete(id);
      }
    }
    this.pump();
    this.drawTemporaryInk();
    clearTimeout(this.detailTimer);
    this.detailTimer = window.setTimeout(() => this.refreshDetails(), 140);
  }

  /** Of the pages that scrolled away, the nearest slow ones that are fully drawn. Videos and lessons must stop, so not those. */
  private slowOnes(away: PageView[]): PageView[] {
    if (this.layout === 'single' || this.lowMemoryRendering) return [];
    const far = (v: PageView) => Math.abs((this.session?.indexOfPage(v.page) ?? 0) - this.current);
    return away.filter(v => v.slow && v.canvas && !v.task && !v.media && !v.needsRender && !this.outOfDate(v)).sort((a, b) => far(a) - far(b)).slice(0, KEEP_SLOW);
  }

  /** Called between the steps of drawing a page. A slow one waits here while the reader scrolls, and lets the others go first. */
  private between(v: PageView, waited: { ms: number }, took: number): Promise<void> | undefined {
    if (took > SLOW_STEP) v.slow = true;
    if (!v.slow) return undefined;
    const left = () => {
      const top = this.scroller.scrollTop, y = parseFloat(v.el.style.top), seen = y < top + this.scroller.clientHeight && y + parseFloat(v.el.style.height) > top;
      if (seen && !v.canvas && waited.ms >= LONGEST_WAIT) return 0;
      return this.scrolledAt + (seen ? PAUSE_SEEN : PAUSE_AHEAD) - performance.now();
    };
    if (left() <= 0 && took <= SLOW_STEP) return undefined;
    return (async () => {
      // A turn of the wheel during a long step is only noticed after it.
      if (took > SLOW_STEP) await new Promise(r => setTimeout(r, 20));
      if (left() > 0 && this.rendering === v) { this.rendering = null; this.pump(); }
      const from = performance.now(), before = waited.ms;
      for (let ms = left(); ms > 0 && this.views.get(v.page.id) === v; ms = left()) {
        await new Promise(r => setTimeout(r, Math.min(ms, 60)));
        waited.ms = before + performance.now() - from;
      }
    })();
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
    const index = session.indexOfPage(v.page);
    if (index < 0) return;
    const box = this.pageBox(index);
    v.vp = viewportFor(v.page, this.scale);
    Object.assign(v.el.style, { left: `${box.x}px`, top: `${box.y}px`, width: `${box.w}px`, height: `${box.h}px` });
    v.svg.setAttribute('width', String(box.w));
    v.svg.setAttribute('height', String(box.h));
    v.annotsG.setAttribute('transform', `matrix(${v.vp.m.join(' ')})`);
    this.fitDetail(v);
    this.positionTextLayer(v);
    this.drawSelection(v);
    this.hooks.drawMatches?.(v);
    if (v.widgetsLoaded) buildWidgets(this, v);
    buildOwnFields(this, v);
    this.placeMedia(v);
  }

  private placeMedia(v: PageView) {
    if (!v.media && this.session && hasMedia(v.page)) {
      v.media = new MediaLayer(this.session, v.page);
      v.svg.before(v.media.el);
    }
    v.media?.place(v.vp);
  }

  /**
   * The sharp part of a page drawn at another zoom is stretched with the page, like the base
   * picture, so it never shows at its old size or place while a new one is drawn.
   */
  private fitDetail(v: PageView) {
    const d = v.detail, b = v.detailBox;
    if (!d || !b || !v.detailScale) return;
    const k = this.scale / v.detailScale;
    for (const el of [d, v.looks.get(d)]) if (el) Object.assign(el.style, { left: `${b.x * k}px`, top: `${b.y * k}px`, width: `${b.w * k}px`, height: `${b.h * k}px` });
  }

  /** Where a page sits in the scroll area. Narrow rows are centred in the window. */
  private pageBox(index: number): { x: number; y: number; w: number; h: number } {
    const row = this.rows[this.rowOf[index]];
    const item = row.pages.find(p => p.index === index)!;
    const centred = Math.max(GAP, (Math.max(this.layoutWidth, row.w + GAP * 2) - row.w) / 2);
    return { x: onPixel(centred + item.x, this.starts.x), y: onPixel(row.y - this.originY + (row.h - item.h) / 2, this.starts.y), w: item.w, h: item.h };
  }

  /** Changes the size of a page while everything on it stays where it is on the screen, as far as there is room to scroll. */
  keepPlace(page: PageRef, change: () => void) {
    const at = () => {
      const b = this.pageBox(this.session!.indexOfPage(page)), [x, y] = toScreen(viewportFor(page, this.scale), 0, 0);
      return { x: b.x + x, y: b.y + this.originY + y };
    };
    const was = at(), left = this.scroller.scrollLeft, top = this.logicalTop();
    change();
    const now = at();
    this.scroller.scrollLeft = left + now.x - was.x;
    this.setLogicalTop(top + now.y - was.y);
    this.schedule();
  }

  /** The page under a point of the scroll area, and where on it the point is. */
  private pageSpot(x: number, y: number): Spot | null {
    if (!this.rows.length) return null;
    const row = this.rows[this.layout === 'single' ? this.rowOf[this.current] : this.findRow(y + this.originY)];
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
    const st = v.textHost.style, k = this.scale / TEXT_SCALE;
    st.left = `${cx - fx}px`;
    st.top = `${cy - fy}px`;
    st.width = `${full.width / k}px`;
    st.height = `${full.height / k}px`;
    st.transform = `scale(${k})`;
  }

  drawAnnots(v: PageView) {
    v.live.clear();
    v.marksG.replaceChildren();
    // In the order they are seen, so a click on overlapping objects reaches the one on top.
    v.annotsG.replaceChildren(...paintOrder(v.page.annots).filter(a => !a.hidden).map(annotNode));
    this.drawSelection(v);
    buildOwnFields(this, v);
    this.placeMedia(v);
    // Buttons taken off the page, or put back by Undo.
    if (v.widgetsLoaded && v.widgetsWithout !== v.page.removed.join()) buildWidgets(this, v);
  }

  temporaryPreview: { pageId: string; stroke: Annot } | null = null;

  clearTemporaryInk() { this.session?.temporaryInk.clear(); this.temporaryPreview = null; this.drawTemporaryInk(); }

  private temporaryPaths = new WeakMap<Annot, Path2D[]>();
  /** Finished strokes are raster-cached. A gesture only paints the cache and its live stroke. */
  drawTemporaryInk() {
    // Runs on every scroll frame; with no screen-only ink anywhere there is nothing to measure or paint.
    if (!this.temporaryPreview && !this.session?.temporaryInk.size) {
      let any = false;
      for (const v of this.views.values()) if (v.temporary || v.temporaryCache) { any = true; break; }
      if (!any) return;
    }
    const host = this.scroller.getBoundingClientRect();
    for (const v of this.views.values()) {
      const strokes = this.session?.temporaryInk.get(v.page.id);
      const preview = this.temporaryPreview?.pageId === v.page.id ? this.temporaryPreview.stroke : null;
      const r = v.el.getBoundingClientRect();
      const x = Math.max(0, host.left-r.left), y = Math.max(0,host.top-r.top);
      const w = Math.max(0,Math.min(r.width,host.right-r.left)-x), ht = Math.max(0,Math.min(r.height,host.bottom-r.top)-y);
      if ((!strokes?.length && !preview) || !w || !ht) {
        if (v.temporary) { v.temporary.width=v.temporary.height=0; v.temporary.remove(); v.temporary=null; }
        if (v.temporaryCache) v.temporaryCache.canvas.width=v.temporaryCache.canvas.height=0;
        v.temporaryCache=null; continue;
      }
      const canvas = v.temporary ??= h('canvas',{class:'temporary-ink','aria-hidden':'true'});
      if (!canvas.isConnected) v.el.append(canvas);
      const dpr = Math.min(2,devicePixelRatio||1,Math.sqrt(4_000_000/(w*ht))), cw=Math.ceil(w*dpr), ch=Math.ceil(ht*dpr);
      if (canvas.width !== cw || canvas.height !== ch) { canvas.width=cw; canvas.height=ch; }
      Object.assign(canvas.style,{left:`${x}px`,top:`${y}px`,width:`${w}px`,height:`${ht}px`});
      const m=v.vp.m, key=[cw,ch,x,y,...m].join(',');
      const transform = (ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D) => {
        ctx.setTransform(dpr*m[0],dpr*m[1],dpr*m[2],dpr*m[3],dpr*(m[4]-x),dpr*(m[5]-y)); ctx.lineCap=ctx.lineJoin='round';
      };
      const paint = (ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,a: Annot, live=false) => {
        ctx.strokeStyle=ctx.fillStyle=a.color; ctx.lineWidth=a.width; ctx.globalAlpha=a.opacity;
        let paths=this.temporaryPaths.get(a);
        if (!paths || live) { paths=(a.paths??[]).map(p=>new Path2D(segsToSvg(smoothPath(p)))); if (!live) this.temporaryPaths.set(a,paths); }
        for (const [i,p] of (a.paths??[]).entries()) {
          if (p.length===2) { ctx.beginPath();ctx.arc(p[0],p[1],a.width/2,0,Math.PI*2);ctx.fill(); }
          else ctx.stroke(paths[i]);
        }
      };
      if (strokes?.length && (v.temporaryCache?.strokes!==strokes || v.temporaryCache.key!==key)) {
        const cache=v.temporaryCache?.canvas ?? new OffscreenCanvas(cw,ch); cache.width=cw;cache.height=ch;
        const ctx=cache.getContext('2d')!;transform(ctx); for (const a of strokes) paint(ctx,a);
        v.temporaryCache={canvas:cache,strokes,key};
      }
      const ctx=canvas.getContext('2d')!;ctx.setTransform(1,0,0,1,0,0);ctx.globalAlpha=1;ctx.clearRect(0,0,cw,ch);
      if (strokes?.length && v.temporaryCache) ctx.drawImage(v.temporaryCache.canvas,0,0);
      if (preview) { transform(ctx);paint(ctx,preview,true); }
    }
  }

  /** Shows objects as they are while being dragged, with the marks that go with it. The document is not changed yet. */
  preview(v: PageView, annots: Annot[], marks: SVGElement[] = []) {
    const now = new Map(annots.filter(a => !a.hidden).map(a => [a.id, a]));
    // An arrow that followed a shape a moment ago may be back where it was.
    const back = v.page.annots.filter(a => v.live.has(a.id) && !now.has(a.id));
    const nodes = new Map(Array.from(v.annotsG.children, n => [n.getAttribute('data-id'), n]));
    for (const a of [...now.values(), ...back]) {
      const old = nodes.get(a.id), node = annotNode(a);
      if (old) old.replaceWith(node); else v.annotsG.append(node);
    }
    v.live = now;
    v.marksG.replaceChildren(...marks);
    this.drawSelection(v);
  }

  drawSelection(v: PageView) {
    const sel = this.selection;
    if (!sel || sel.pageId !== v.page.id) { v.selG.replaceChildren(); return; }
    const all = new Map(v.page.annots.map(a => [a.id, v.live.get(a.id) ?? a]));
    const chosen = [sel.annotId, ...this.extra].flatMap(id => all.get(id) ?? []).filter(a => !a.hidden);
    // While something is dragged, the handle to turn it would only jump around.
    const still = !v.live.size;
    if (chosen.length < 2) { v.selG.replaceChildren(...chosen.map(a => selectionNode(a, v.page, v.vp, true, still))); return; }
    // A group has one frame, and so has everything chosen together, with corners to scale it by.
    const units = unitsOf(chosen), free = chosen.filter(a => canPick(a) && a.kind !== 'highlight');
    v.selG.replaceChildren(
      ...units.filter(u => units.length > 1 || !free.length).map(u => (u.length > 1 ? groupNode(u, v.page, v.vp, false) : selectionNode(u[0], v.page, v.vp, false))),
      ...(free.length ? [groupNode(free, v.page, v.vp, true, still)] : []),
    );
  }

  /** Chooses these objects of one page, the first as the main one. */
  choose(pageId: string, ids: string[]) {
    const all = new Map(this.session?.pageById(pageId)?.annots.map(a => [a.id, a]));
    const [main, ...rest] = new Set(ids.filter(id => { const a = all.get(id); return a && !a.flat && !a.hidden; }));
    this.select(null);
    if (!main) return;
    this.selection = { pageId, annotId: main };
    for (const id of rest) this.extra.add(id);
    const v = this.views.get(pageId);
    if (v) this.drawSelection(v);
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

  setLowMemoryRendering(enabled: boolean) {
    if (this.lowMemoryRendering === enabled) return;
    this.lowMemoryRendering = enabled;
    for (const view of this.views.values()) {
      view.task?.cancel();
      view.releaseCanvas();
      view.renderedAt = 0;
      view.needsRender = true;
      view.needsDetail = false;
    }
    this.pump();
  }

  /** Draws the page nearest the middle of the screen first. Only one render runs at a time. */
  private pump() {
    if (this.rendering || !this.session || this.zoomPreview || this.settling) return;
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
    const scale = this.scale, run = ++v.renderRun, began = performance.now();
    v.task?.cancel();
    const goOn = window.setTimeout(() => { if (v.task?.aside() && this.rendering === v) { this.rendering = null; this.pump(); } }, SLOW_PAGE);
    let canvas: HTMLCanvasElement | null = null;
    try {
      const pdfPage = await session.pdfPage(v.page);
      if (this.views.get(v.page.id) !== v) return;
      this.applyRealSize(v);

      const css = viewportFor(v.page, scale);
      const dpr = this.pixelRatio();
      let pixelScale = scale * dpr;
      const area = css.width * css.height * dpr * dpr;
      const maxPixels = this.lowMemoryRendering ? LOW_MEMORY_CANVAS_PIXELS : MAX_CANVAS_PIXELS;
      v.needsDetail = !this.lowMemoryRendering && area > maxPixels;
      if (area > maxPixels) pixelScale *= Math.sqrt((v.needsDetail && area > maxPixels * 16 ? 4_000_000 : maxPixels) / area);
      pixelScale = Math.min(pixelScale, scale * 8192 / Math.max(css.width, css.height));

      const target = viewportFor(v.page, pixelScale);
      canvas = h('canvas', { class: 'base' });
      // Whole pixels, up to one more than the page, which cuts it off. In shares of the page, so it still stretches with a zoom.
      // One drawn smaller to save memory is stretched anyway, and stays within its limit.
      const exact = pixelScale === scale * dpr && getSettings().sharpScroll, whole = exact ? (n: number) => Math.ceil(n - 0.01) : Math.floor;
      canvas.width = Math.max(1, whole(target.width));
      canvas.height = Math.max(1, whole(target.height));
      if (exact) { canvas.style.width = `${100 * canvas.width / target.width}%`; canvas.style.height = `${100 * canvas.height / target.height}%`; }

      const ocg = v.page.source ? session.sources.get(v.page.source)?.ocg : undefined;
      const waited = { ms: 0 };
      const handle = renderToCanvas(pdfPage, v.page, canvas, pixelScale, undefined, ocg, true, took => this.between(v, waited, took));
      v.task = handle;
      await handle.promise;
      if (run !== v.renderRun) { canvas.width = 0; return; }
      if (handle.aside()) v.slow = performance.now() - began > SLOW_PAGE;
      const reading = this.reading_, look = await lookOf(canvas, reading);
      if (run !== v.renderRun) { canvas.width = 0; return; }
      v.task = null;
      if (this.views.get(v.page.id) !== v || this.session !== session || scale !== this.scale || dpr !== this.pixelRatio()) { canvas.width = 0; v.needsRender = true; return; }

      // Swap only when the new picture is ready, so zooming never flashes blank.
      const old = v.canvas;
      v.el.insertBefore(canvas, v.el.firstChild);
      v.canvas = canvas;
      if (old) { v.undress(old); old.width = 0; old.height = 0; old.remove(); }
      if (v.detail && v.detailScale !== scale) v.releaseDetail();
      else if (v.detail) v.detailStale = true;
      v.renderedAt = scale;
      v.renderedRatio = dpr;
      v.wear(canvas, look);
      if (reading !== this.reading_) void v.dress(this.reading_);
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
      if (run !== v.renderRun) return;
      v.task = null;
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
      clearTimeout(goOn);
      if (this.rendering === v && run === v.renderRun) this.rendering = null;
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
        // Some PDFs paint text twice to imitate bold or a shadow. Two selectable spans in the
        // same place stack translucent selection backgrounds into dark blocks and copy twice.
        // Filter only identical, effectively coincident text; the PDF bitmap is untouched.
        textContentSource: uniqueText(pdfPage.streamTextContent({ includeMarkedContent: true, disableNormalization: true })),
        container: v.textHost,
        viewport: pdfPage.getViewport({ scale: TEXT_SCALE, rotation: (v.page.baseRotate + v.page.rotate) % 360 }),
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
    const session = this.session;
    if (!session || this.zoomPreview || v.renderedAt !== this.scale) return;
    const pageRect = v.el.getBoundingClientRect();
    const host = this.scroller.getBoundingClientRect();
    const x0 = onPixel(Math.max(0, host.left - pageRect.left - 100)), y0 = onPixel(Math.max(0, host.top - pageRect.top - 100));
    const x1 = Math.min(pageRect.width, host.right - pageRect.left + 100), y1 = Math.min(pageRect.height, host.bottom - pageRect.top + 100);
    if (x1 <= x0 || y1 <= y0) { v.releaseDetail(); return; }
    const b = v.detail && v.detailScale === this.scale && !v.detailStale ? v.detailBox : null;
    const hostW = host.right - host.left, hostH = host.bottom - host.top;
    if (b && x0 >= b.x && y0 >= b.y && x1 <= b.x + b.w && y1 <= b.y + b.h && b.w >= Math.min(hostW, pageRect.width)) return;
    const run = ++v.detailRun, scale = this.scale;
    v.detailTask?.cancel();
    v.detailTask = null;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    let k = dpr;
    if ((x1 - x0) * (y1 - y0) * k * k > MAX_DETAIL_PIXELS) k = Math.sqrt(MAX_DETAIL_PIXELS / ((x1 - x0) * (y1 - y0)));

    const current = () => this.session === session && this.views.get(v.page.id) === v &&
      run === v.detailRun && this.scale === scale && v.renderedAt === scale && v.canvas;
    let canvas: HTMLCanvasElement | undefined;
    try {
      const pdfPage = await session.pdfPage(v.page);
      if (!current()) return;
      canvas = h('canvas', { class: 'detail' });
      canvas.width = Math.ceil((x1 - x0) * k);
      canvas.height = Math.ceil((y1 - y0) * k);
      canvas.style.left = `${x0}px`;
      canvas.style.top = `${y0}px`;
      canvas.style.width = `${canvas.width / k}px`;
      canvas.style.height = `${canvas.height / k}px`;
      const ocg = v.page.source ? session.sources.get(v.page.source)?.ocg : undefined;
      const waited = { ms: 0 };
      const handle = renderToCanvas(pdfPage, v.page, canvas, scale * k, { x: x0 * k, y: y0 * k }, ocg, true, took => this.between(v, waited, took));
      v.detailTask = handle;
      await handle.promise;
      const reading = this.reading_, look = await lookOf(canvas, reading);
      // Zoomed again, or a newer sharp part was started meanwhile: this one is out of date.
      const base = current();
      if (!base) { canvas.width = canvas.height = 0; return; }
      const old = v.detail;
      base.after(canvas);
      v.detail = canvas;
      v.detailBox = { x: x0, y: y0, w: canvas.width / k, h: canvas.height / k };
      v.detailScale = scale;
      v.detailStale = false;
      canvas.dataset.scale = String(scale);
      if (old) { v.undress(old); old.width = old.height = 0; old.remove(); }
      v.wear(canvas, look);
      if (reading !== this.reading_) void v.dress(this.reading_);
    } catch (err) {
      if (canvas) canvas.width = canvas.height = 0;
      if (current() && !isCancelled(err)) console.warn('Detail render', err);
    } finally {
      if (run === v.detailRun) v.detailTask = null;
    }
  }

  // ---- Navigation and zoom ----

  setScale(scale: number, keepFit = false) {
    this.finishZoom();
    if (!keepFit) this.fit = 'none';
    this.scale = this.safeScale(scale);
    this.hooks.onScale?.(this.scale);
    this.relayoutSoon();
  }

  setFit(mode: FitMode) {
    this.finishZoom();
    this.fit = mode;
    this.relayout(true);
  }

  /** Stretches what is on screen right away, then redraws sharp once zooming pauses. */
  private relayoutSoon() {
    this.settling = true;
    for (const v of this.views.values()) { v.task?.cancel(); v.detailTask?.cancel(); }
    this.relayoutNoRender();
    clearTimeout(this.rerenderTimer);
    this.rerenderTimer = window.setTimeout(() => {
      this.settling = false;
      for (const v of this.views.values()) {
        if (this.outOfDate(v)) v.needsRender = true;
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
    const k = this.safeScale(next) / this.scale;
    this.setScale(next);
    if (spot && this.rows[this.rowOf[spot.index]]) this.hold(spot, sx, sy);
    else {
      this.scroller.scrollLeft = px * k - sx;
      this.setLogicalTop((py + this.originY) * k - sy);
    }
  }

  /** Pages read are remembered in the document (see visits.ts), for Alt+Left (back) and Alt+Right (forward). */
  private clock = new ReadClock((trail, id) => {
    if (this.session?.visits === trail && this.reading() === id) trail.read(id, this.offsetIn(id));
  });
  private onScreen = false;
  /**
   * Where Back or Forward put the view. Until it moves, that page is the one being read, even when a
   * neighbour is closer to the middle of the screen, as at the end of a document.
   */
  private landed: Visit | null = null;

  /** Whether the reader can see this document: not behind Home, another tab or a minimised window. */
  setOnScreen(on: boolean) { this.onScreen = on; this.watch(); }

  private watch() { this.clock.see(this.onScreen && this.session ? this.session.visits : null, this.reading()); }

  /** The page being read. */
  private reading(): string | null {
    const l = this.landed;
    if (l && this.session?.pageById(l.id) && Math.abs(l.offset - this.offsetIn(l.id)) * this.scale < 2) return l.id;
    this.landed = null;
    return this.session?.pages[this.current]?.id ?? null;
  }

  /** How far down a page's row the view is scrolled, in page points. */
  private offsetIn(id: string): number {
    const page = this.session?.pageById(id), row = page && this.rows[this.rowOf[this.session!.indexOfPage(page)]];
    return (this.logicalTop() - (this.layout === 'single' || !row ? 0 : row.y - GAP)) / this.scale;
  }

  /** Back to the last page read. Returns false when there is nowhere to go back to. */
  back(): boolean { return this.step('back'); }
  forward(): boolean { return this.step('forward'); }

  private step(way: 'back' | 'forward'): boolean {
    const session = this.session, from = this.reading();
    if (!session) return false;
    if (from) session.visits.leave(from, this.offsetIn(from));
    const to = session.visits[way](from);
    if (!to) return false;
    const at = session.indexOfPage(session.pageById(to.id)!), row = this.rows[this.rowOf[at]], half = this.scroller.clientHeight / 2;
    // At another zoom the same place can be past the page's end, so the page stays in the middle of the screen.
    const offset = Math.max(GAP / 2 - half, Math.min(to.offset * this.scale, (row?.h ?? 0) + GAP - half));
    this.goTo(at, offset);
    if (this.layout === 'single') this.setLogicalTop(to.offset * this.scale);
    this.landed = { id: to.id, offset: this.offsetIn(to.id) };
    this.watch();
    return true;
  }

  /** Shows a page. */
  goTo(index: number, offsetTop = 0) {
    this.finishZoom();
    const pages = this.session?.pages;
    if (!pages?.length) return;
    const from = this.reading();
    if (from) this.session!.visits.leave(from, this.offsetIn(from));
    this.landed = null;
    const i = Math.max(0, Math.min(pages.length - 1, index));
    this.current = i;
    this.hooks.onPage?.(i);
    if (this.layout === 'single') {
      this.relayout(this.fit !== 'none');
      this.scroller.scrollTop = 0;
      this.schedule();
    } else {
      const row = this.rows[this.rowOf[i]];
      if (row) this.setLogicalTop(Math.max(0, row.y - GAP + offsetTop));
    }
    this.watch();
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

function uniqueText(source: ReadableStream<TextContent>): ReadableStream<TextContent> {
  const recent = new Map<string, TextItem[]>();
  return source.pipeThrough(new TransformStream<TextContent, TextContent>({
    transform(chunk, controller) {
      const items = chunk.items.filter(item => {
        if (!('str' in item) || !item.str.trim()) return true;
        const key = `${item.fontName}:${item.str}`, previous = recent.get(key) ?? [];
        const duplicate = previous.some(p => Math.abs(p.width - item.width) < 0.25 && Math.abs(p.height - item.height) < 0.25 && p.transform.every((n, i) => Math.abs(n - item.transform[i]) < (i < 4 ? 0.001 : 0.25)));
        if (duplicate) return false;
        recent.set(key, [...previous.slice(-7), item]);
        return true;
      });
      controller.enqueue({ ...chunk, items });
    },
  }));
}
