// The left side panels. Lists only build what is on screen, so a huge file stays smooth.

import { isCancelled, renderToCanvas, type PDFDocumentProxy } from '../core/engine';
import { segsToSvg, shapeOf } from '../core/geometry';
import { uid, viewportFor, type Annot, type PageRef } from '../core/model';
import type { Session } from '../core/session';
import { canStack, originalLook } from '../core/stack';
import { animate, cleanAnim, EFFECTS, isLine, MAX_MS, MAX_STEP, STARTS, type Anim, type Effect, type StepStart } from '../core/steps';
import { looksToRead, readLooks } from '../features/looks';
import { searchDocument, type Match } from '../features/search';
import { followDest, loadGhosts } from '../view/widgets';
import type { App } from '../app';
import { clear, downloadBlob, h, icon, pickFiles, reportError, safe } from './dom';
import { dragRows } from './draglist';
import { besideRow, changeDetails, KIND_NAMES, layerRows, movesTo, type LayerRow } from './layerlist';
import { present } from './present';
import { getSettings } from '../core/settings';
import { attachAutocorrect } from '../study/autocorrect';
import { attachNavigationColors, authorColour, bookmarkColour, chapterColour, chapterKeys, colourDot, contentsOf, onNavigationColors, paletteButton } from './navigationColors';

export type PanelId = 'thumbs' | 'outline' | 'comments' | 'bookmarks' | 'search' | 'layers' | 'attachments';

interface Panel { el: HTMLElement; show(): void; hide?(): void; attach?(s: Session | null): void; change?(kind: string): void }

const PANELS: { id: PanelId; icon: string; label: string }[] = [
  { id: 'thumbs', icon: 'thumbs', label: 'Pages' },
  { id: 'outline', icon: 'outline', label: 'Contents' },
  { id: 'comments', icon: 'comments', label: 'Comments' },
  { id: 'bookmarks', icon: 'bookmark', label: 'Bookmarks' },
  { id: 'search', icon: 'search', label: 'Search' },
  { id: 'layers', icon: 'layers', label: 'Layers' },
  { id: 'attachments', icon: 'attach', label: 'Attachments' },
];

export class Panels {
  readonly rail: HTMLElement;
  readonly host: HTMLElement;
  private panels: Record<PanelId, Panel>;
  /** With the full-screen page editor chosen, the window opens with the whole width for the page, as Xodo does. */
  active: PanelId | null = getSettings().pagesView === 'sidebar' ? 'thumbs' : null;
  private buttons = new Map<PanelId, HTMLButtonElement>();
  search: SearchPanel;
  thumbs: ThumbPanel;

  constructor(private app: App) {
    this.thumbs = new ThumbPanel(app);
    this.search = new SearchPanel(app);
    this.panels = {
      thumbs: this.thumbs, outline: new OutlinePanel(app), comments: new CommentsPanel(app),
      bookmarks: new BookmarksPanel(app), search: this.search, layers: new LayersPanel(app), attachments: new AttachmentsPanel(app),
    };
    this.rail = h('nav', { class: 'rail', 'aria-label': 'Side panels' }, ...PANELS.map(p => {
      const b = h('button', { class: 'rail-btn', title: p.label, 'aria-label': p.label, onclick: () => this.show(p.id) }, icon(p.icon, 17));
      this.buttons.set(p.id, b);
      return b;
    }));
    // Like Xodo, the panel opens from the toolbar. Its tabs switch between the lists, and × closes it.
    this.rail.append(h('span', { class: 'rail-gap' }), h('button', { class: 'rail-btn', title: 'Close the panel', 'aria-label': 'Close the panel', onclick: () => this.show(null) }, icon('close', 15)));
    this.host = h('aside', { class: 'side' }, this.rail, h('div', { class: 'side-body' }, ...Object.values(this.panels).map(p => p.el)));
    this.sync();
  }

  toggle(id: PanelId) { this.show(this.active === id ? null : id); }

  show(id: PanelId | null) {
    if (this.active && this.active !== id) this.panels[this.active].hide?.();
    this.active = id;
    this.sync();
    if (id) this.panels[id].show();
    this.app.viewer.relayout(this.app.viewer.fit !== 'none');
    // The toolbar's panel buttons follow, however the panel was opened or closed.
    this.app.syncRibbon();
  }

  private sync() {
    for (const [id, p] of Object.entries(this.panels) as [PanelId, Panel][]) p.el.hidden = id !== this.active;
    for (const [id, b] of this.buttons) {
      b.classList.toggle('active', id === this.active);
      b.setAttribute('aria-pressed', String(id === this.active));
    }
    this.host.hidden = !this.active;
  }

  attach(s: Session | null) {
    attachNavigationColors(s);
    for (const p of Object.values(this.panels)) p.attach?.(s);
    if (this.active) this.panels[this.active].show();
  }

  change(kind: string) { if (this.active) this.panels[this.active].change?.(kind); }
}

// ---- Thumbnails ----

/** Paints edits onto a thumbnail, so pasted images and markups show in the page list. */
export async function drawAnnotsOnCanvas(c: HTMLCanvasElement, page: PageRef, k: number) {
  const ctx = c.getContext('2d');
  if (!ctx) return;
  const [a0, b0, c0, d0, e0, f0] = viewportFor(page, k).m;
  for (const a of page.annots) {
    if (a.ghost || a.hidden) continue;
    ctx.save();
    ctx.setTransform(a0, b0, c0, d0, e0, f0);
    const look = originalLook(a), picture = look?.blob ?? (a.kind === 'image' ? a.image?.blob : undefined);
    ctx.globalAlpha = look ? 1 : a.opacity;
    if (a.kind === 'highlight' || a.marker) ctx.globalCompositeOperation = 'multiply';
    if (picture) {
      try {
        const bmp = await createImageBitmap(picture, { resizeWidth: Math.max(8, Math.min(260, a.image?.width ?? 260)), resizeQuality: 'low' });
        const [x0, y0, x1, y1] = look?.rect ?? a.rect;
        const w = x1 - x0, ht = y1 - y0;
        ctx.translate(x0 + w / 2, y0 + ht / 2);
        ctx.rotate(((look ? 0 : a.angle ?? 0) * Math.PI) / 180);
        ctx.scale(1, -1);
        ctx.drawImage(bmp, -w / 2, -ht / 2, w, ht);
        bmp.close();
      } catch { /* A thumbnail can live without it. */ }
    } else {
      const shape = shapeOf(a);
      // The filled part of any line is its arrowheads.
      const ownColour = a.kind === 'highlight' || a.kind === 'note' || isLine(a);
      if (shape.fill.length && (ownColour || a.fill)) {
        ctx.fillStyle = ownColour ? a.color : a.fill!;
        ctx.fill(new Path2D(segsToSvg(shape.fill)));
      }
      if (shape.stroke.length) {
        ctx.strokeStyle = a.color;
        ctx.lineWidth = Math.max(a.width, 1 / k);
        ctx.stroke(new Path2D(segsToSvg(shape.stroke)));
      }
      if ((a.kind === 'text' || a.kind === 'callout' || a.kind === 'stamp') && a.text) {
        const [x0, y0, x1, y1] = a.rect;
        const w = x1 - x0, ht = y1 - y0;
        ctx.translate(x0 + w / 2, y0 + ht / 2);
        ctx.rotate(((a.angle ?? 0) * Math.PI) / 180);
        ctx.scale(1, -1);
        const size = a.kind === 'stamp' ? ht * 0.55 : a.fontSize ?? 12;
        ctx.font = `${a.bold || a.kind === 'stamp' ? 'bold ' : ''}${size}px Arial, sans-serif`;
        ctx.fillStyle = a.textColor ?? a.color;
        ctx.textBaseline = 'middle';
        if (a.kind === 'stamp') {
          ctx.textAlign = 'center';
          ctx.fillText(a.text, 0, 0, w);
          ctx.strokeStyle = a.color;
          ctx.lineWidth = Math.max(1.5, a.width);
          ctx.strokeRect(-w / 2, -ht / 2, w, ht);
        } else {
          a.text.split('\n').slice(0, 12).forEach((line, i) => ctx.fillText(line, -w / 2 + 4, -ht / 2 + 4 + size * (i + 0.6) * 1.2, w - 8));
        }
      }
    }
    ctx.restore();
  }
}

const THUMB_W = 132;
const THUMB_H = 164;
const THUMB_CACHE = 64; // About 20 MB at most, however long the document.

/**
 * How tall the tallest page is for its width, so a deck of wide slides is not spaced out for
 * portrait pages. Long documents are sampled, so this stays quick.
 */
export function tallestPage(pages: PageRef[]): number {
  let r = 0;
  const step = Math.max(1, Math.floor(pages.length / 500));
  for (let i = 0; i < pages.length; i += step) { const vp = viewportFor(pages[i], 1); r = Math.max(r, vp.height / (vp.width || 1)); }
  return Math.min(1.5, Math.max(0.4, r || 1.3));
}

class ThumbPanel implements Panel {
  el: HTMLElement;
  private scroll: HTMLElement;
  private sizer: HTMLElement;
  private cache = new Map<string, HTMLCanvasElement>();
  private cells = new Map<string, HTMLElement>();
  private queue: { page: PageRef; key: string; holder: HTMLElement }[] = [];
  private busy = false;
  private frame = 0;
  selected = new Set<string>();
  onMenu?: (e: MouseEvent, page: PageRef) => void;
  private anchor = -1;
  private dropLine: HTMLElement;
  private dragging = false;
  /** Room for one thumbnail and its number, set by the shape of the pages. */
  private cellH = THUMB_H + 32;

  constructor(private app: App) {
    this.scroll = h('div', { class: 'thumbs-scroll', tabindex: 0, 'aria-label': 'Page thumbnails' });
    this.sizer = h('div', { class: 'thumbs-sizer' });
    this.dropLine = h('div', { class: 'drop-line', hidden: true });
    this.sizer.append(this.dropLine);
    this.scroll.append(this.sizer);
    const tb = (i: string, t: string, f: () => void) => h('button', { class: 'icon-btn', title: t, 'aria-label': t, onclick: safe(f) }, icon(i, 16));
    this.el = h('section', { class: 'panel' },
      h('header', { class: 'panel-head' }, h('h3', null, 'Pages'),
        h('div', { class: 'panel-tools' },
          tb('rotL', 'Rotate selected left', () => app.rotatePages(-90)),
          tb('rotR', 'Rotate selected right', () => app.rotatePages(90)),
          tb('copy', 'Duplicate selected', () => app.duplicatePages()),
          tb('extract', 'Extract selected to a new file', () => app.extractPages()),
          tb('trash', 'Delete selected', () => app.deletePages()))),
      this.scroll);
    this.scroll.addEventListener('scroll', () => this.schedule(), { passive: true });
    this.scroll.addEventListener('dragover', e => this.dragOver(e));
    this.scroll.addEventListener('drop', e => this.drop(e));
    this.scroll.addEventListener('dragleave', () => { this.dropLine.hidden = true; });
    new ResizeObserver(() => { if (!this.el.hidden) this.schedule(); }).observe(this.scroll);
  }

  attach() { this.clear(); this.selected.clear(); this.anchor = -1; }

  private clear() {
    for (const c of this.cache.values()) { c.width = 0; }
    this.cache.clear();
    for (const c of this.cells.values()) c.remove();
    this.cells.clear();
    this.queue.length = 0;
  }

  show() { this.schedule(); }

  hide() {
    this.clear();
  }

  change(kind: string) {
    if (kind === 'structure') { for (const c of this.cells.values()) c.remove(); this.cells.clear(); }
    if (kind === 'structure' || kind === 'page' || kind === 'annots') this.schedule();
  }

  schedule() {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => { this.frame = 0; this.draw(); });
  }

  private draw() {
    const session = this.app.session;
    if (!session || this.el.hidden) return;
    const pages = session.pages;
    const boxH = Math.min(THUMB_H, Math.round(THUMB_W * tallestPage(pages)));
    const cellH = this.cellH = boxH + 32;
    this.sizer.style.height = `${pages.length * cellH + 8}px`;
    const top = this.scroll.scrollTop, height = this.scroll.clientHeight;
    const first = Math.max(0, Math.floor(top / cellH) - 2);
    const last = Math.min(pages.length - 1, Math.ceil((top + height) / cellH) + 2);
    const keep = new Set<string>();
    this.queue.length = 0;
    for (let i = first; i <= last; i++) {
      const page = pages[i];
      keep.add(page.id);
      let cell = this.cells.get(page.id);
      if (!cell) { cell = this.makeCell(page); this.cells.set(page.id, cell); this.sizer.append(cell); }
      cell.style.top = `${i * cellH + 6}px`;
      cell.style.height = `${cellH - 8}px`;
      (cell.querySelector('.thumb-holder') as HTMLElement).style.height = `${boxH}px`;
      (cell.querySelector('.thumb-num') as HTMLElement).textContent = String(i + 1);
      cell.setAttribute('aria-label', `Page ${i + 1}`);
      cell.classList.toggle('current', i === this.app.viewer.current);
      cell.classList.toggle('selected', this.selected.has(page.id));
      cell.setAttribute('aria-pressed', String(this.selected.has(page.id)));
      this.fill(page, cell.querySelector('.thumb-holder') as HTMLElement);
    }
    for (const [id, c] of this.cells) if (!keep.has(id)) { c.remove(); this.cells.delete(id); }
    void this.pump();
  }

  private key(p: PageRef) { return `${p.id}:${p.rotate}:${p.crop?.join() ?? ''}:${p.sized}:${p.rev ?? 0}`; }

  private fill(page: PageRef, holder: HTMLElement) {
    const key = this.key(page);
    if (holder.dataset.key === key) return;
    const hit = this.cache.get(key);
    if (hit) {
      holder.replaceChildren(hit);
      holder.dataset.key = key;
      this.cache.delete(key);
      this.cache.set(key, hit);
      return;
    }
    this.queue.push({ page, key, holder });
  }

  private async pump() {
    if (this.busy) return;
    const session = this.app.session;
    const job = this.queue.shift();
    if (!job || !session) return;
    this.busy = true;
    try {
      const pdfPage = await session.pdfPage(job.page);
      const vp1 = viewportFor(job.page, 1);
      const k = Math.min(THUMB_W / vp1.width, THUMB_H / vp1.height) * Math.min(window.devicePixelRatio || 1, 2);
      const c = h('canvas', { class: 'thumb' });
      const vp = viewportFor(job.page, k);
      c.width = Math.max(1, Math.round(vp.width));
      c.height = Math.max(1, Math.round(vp.height));
      await renderToCanvas(pdfPage, job.page, c, k, undefined, job.page.source ? session.sources.get(job.page.source)?.ocg : undefined).promise;
      await drawAnnotsOnCanvas(c, job.page, k);
      this.cache.set(job.key, c);
      if (this.cache.size > THUMB_CACHE) {
        const oldest = this.cache.keys().next().value!;
        const old = this.cache.get(oldest)!;
        if (!old.isConnected) old.width = 0;
        this.cache.delete(oldest);
      }
      if (job.holder.isConnected) { job.holder.replaceChildren(c); job.holder.dataset.key = job.key; }
    } catch (err) {
      if (!isCancelled(err)) job.holder.textContent = '!';
    } finally {
      this.busy = false;
      void this.pump();
    }
  }

  private indexOf(page: PageRef) { return this.app.session?.indexOfPage(page) ?? -1; }

  private makeCell(page: PageRef): HTMLElement {
    const cell = h('div', { class: 'thumb-cell', draggable: true, role: 'button', tabindex: 0 },
      h('div', { class: 'thumb-holder' }), h('div', { class: 'thumb-num' }));
    cell.addEventListener('click', e => this.click(page, e));
    cell.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); cell.click(); } });
    cell.addEventListener('contextmenu', e => this.onMenu?.(e, page));
    cell.addEventListener('dragstart', e => {
      if (!this.selected.has(page.id)) { this.selected.clear(); this.selected.add(page.id); this.schedule(); }
      this.dragging = true;
      e.dataTransfer!.effectAllowed = 'move';
      e.dataTransfer!.setData('application/x-pdfy-pages', '1');
    });
    cell.addEventListener('dragend', () => { this.dragging = false; this.dropLine.hidden = true; });
    return cell;
  }

  private click(page: PageRef, e: MouseEvent) {
    const session = this.app.session!;
    const i = this.indexOf(page);
    if (e.shiftKey && this.anchor >= 0) {
      this.selected.clear();
      for (let j = Math.min(i, this.anchor); j <= Math.max(i, this.anchor); j++) this.selected.add(session.pages[j].id);
    } else if (e.ctrlKey || e.metaKey) {
      if (this.selected.has(page.id)) this.selected.delete(page.id); else this.selected.add(page.id);
      this.anchor = i;
    } else {
      this.selected.clear();
      this.selected.add(page.id);
      this.anchor = i;
      this.app.viewer.goTo(i);
    }
    this.schedule();
  }

  private dropIndex(e: DragEvent): number {
    const r = this.scroll.getBoundingClientRect();
    const y = e.clientY - r.top + this.scroll.scrollTop;
    const count = this.app.session?.pages.length ?? 0;
    return Math.max(0, Math.min(count, Math.round(y / this.cellH)));
  }

  private dragOver(e: DragEvent) {
    if (!this.dragging) return;
    e.preventDefault();
    const r = this.scroll.getBoundingClientRect();
    // Scroll when dragging near the top or bottom edge.
    if (e.clientY - r.top < 30) this.scroll.scrollTop -= 14;
    else if (r.bottom - e.clientY < 30) this.scroll.scrollTop += 14;
    this.dropLine.hidden = false;
    this.dropLine.style.top = `${this.dropIndex(e) * this.cellH + 2}px`;
  }

  private drop(e: DragEvent) {
    if (!this.dragging) return;
    e.preventDefault();
    this.dropLine.hidden = true;
    const session = this.app.session;
    if (!session) return;
    const at = this.dropIndex(e);
    const moving = session.pages.filter(p => this.selected.has(p.id));
    const before = session.pages.slice(0, at).filter(p => !this.selected.has(p.id));
    const after = session.pages.slice(at).filter(p => !this.selected.has(p.id));
    const next = [...before, ...moving, ...after];
    if (next.some((p, i) => p !== session.pages[i])) session.setPages(next, 'Move page');
  }

  selectedPages(): PageRef[] {
    const session = this.app.session;
    if (!session) return [];
    const list = session.pages.filter(p => this.selected.has(p.id));
    if (list.length) return list;
    const cur = session.pages[this.app.viewer.current];
    return cur ? [cur] : [];
  }
}

// ---- Outline ----

/* eslint-disable @typescript-eslint/no-explicit-any */

class OutlinePanel implements Panel {
  el: HTMLElement;
  private body = h('div', { class: 'panel-body' });
  private loadedFor: Session | null = null;
  /** The file the list was read from. Rescaling a page, or undoing it, puts another version in its place. */
  private loadedPdf: PDFDocumentProxy | undefined;
  /** The rows that can have a colour of their own: every chapter, and entries the author coloured. */
  private marks: { row: HTMLElement; slot: number; key: string | null; author: string | null }[] = [];
  private palette = paletteButton(() => this.loadedFor, () => this.marks.some(m => m.author));

  constructor(private app: App) {
    this.el = h('section', { class: 'panel' }, h('header', { class: 'panel-head' }, h('h3', null, 'Contents'), h('div', { class: 'panel-tools' }, this.palette)), this.body);
    onNavigationColors(() => this.recolour());
  }

  /** Each filling of the list gets a number, so a slow one never adds its rows to a newer list. */
  private run = 0;

  attach() { this.run++; this.loadedFor = null; this.empty(); }

  private empty() { clear(this.body); this.marks = []; this.palette.hidden = true; }

  /** Repaints the rows where they are, so opened chapters and the scroll position stay. */
  private recolour() {
    const s = this.loadedFor;
    if (!s) return;
    for (const m of this.marks) {
      const colour = chapterColour(s, m.slot, m.key, m.author);
      if (colour) m.row.style.setProperty('--toc', colour); else m.row.style.removeProperty('--toc');
    }
  }

  change(kind: string) { if (kind === 'structure') void this.show(); }

  async show() {
    const session = this.app.session;
    const pdf = session?.sources.values().next().value?.pdf;
    if (!session || (this.loadedFor === session && this.loadedPdf === pdf)) return;
    this.loadedFor = session;
    this.loadedPdf = pdf;
    const run = ++this.run;
    this.empty();
    let items: any[] = [];
    try { items = await contentsOf(session); } catch { /* Shown as empty. */ }
    // Another document was chosen meanwhile; its own list is on the way.
    if (run !== this.run) return;
    if (!items.length || !pdf) { this.body.append(h('p', { class: 'empty' }, 'This document has no contents list.')); return; }
    const tree = this.list(items, pdf);
    this.recolour();
    this.palette.hidden = !this.marks.length;
    this.body.append(tree);
  }

  /**
   * Each chapter has its own colour, shared by everything inside it; rows get quieter with depth.
   * A single title holding the whole book is not a chapter, so the colours start one level below it.
   */
  private list(items: any[], pdf: PDFDocumentProxy, depth = 0, coloured = false): HTMLElement {
    const chapters = !coloured && items.length > 1;
    const keys = chapters ? chapterKeys(items) : [];
    return h('ul', { class: 'tree' }, ...items.map((it, i) => {
      const key = chapters ? keys[i] : null, author = authorColour(it);
      const row = this.row(it, pdf, chapters ? 0 : coloured ? depth : -1, coloured || chapters, key);
      if (chapters || author) this.marks.push({ row, slot: i, key, author });
      return row;
    }));
  }

  private row(it: any, pdf: PDFDocumentProxy, depth: number, coloured: boolean, key: string | null): HTMLElement {
    const level = depth < 0 ? 'book' : String(Math.min(depth, 3));
    const link = h('button', {
      class: 'tree-link', title: it.title,
      onclick: safe(() => {
        if (it.dest) return followDest(this.app.viewer, pdf, it.dest);
        if (it.url) window.open(it.url, '_blank', 'noopener');
      }),
    }, it.title || 'Untitled');
    const dot = key === null ? null : colourDot(this.loadedFor!, 'contents', key, `Colour of ${it.title || 'Untitled'}`);
    if (!it.items?.length) return h('li', { 'data-level': level }, h('div', { class: 'tree-row' }, h('span', { class: 'tree-toggle leaf', 'aria-hidden': 'true' }), link, dot));
    const kids = this.list(it.items, pdf, depth + 1, coloured);
    const toggle = h('button', { class: 'tree-toggle', 'aria-label': 'Expand', onclick: () => { kids.hidden = !kids.hidden; toggle.classList.toggle('closed', kids.hidden); } }, icon('chevDown', 14));
    return h('li', { 'data-level': level }, h('div', { class: 'tree-row' }, toggle, link, dot), kids);
  }
}

// ---- Comments ----

class CommentsPanel implements Panel {
  el: HTMLElement;
  private body = h('div', { class: 'panel-body' });
  private timer = 0;
  private token = 0;

  constructor(private app: App) {
    this.el = h('section', { class: 'panel' }, h('header', { class: 'panel-head' }, h('h3', null, 'Comments')), this.body);
  }

  show() { void this.loadAll(); }

  change(kind: string) {
    if (kind !== 'annots' && kind !== 'structure') return;
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.draw(), 120);
  }

  /** Reads annotations from pages not visited yet, a few at a time so nothing freezes. */
  private async loadAll() {
    const session = this.app.session;
    const run = ++this.token;
    this.draw();
    if (!session || session.pages.length > 2000) return;
    for (let i = 0; i < session.pages.length; i++) {
      if (run !== this.token || this.el.hidden || this.app.session !== session) return;
      const p = session.pages[i];
      if (p.ghostsLoaded || !p.source) continue;
      try {
        const pdfPage = await session.pdfPage(p);
        if (pdfPage) await loadGhosts(session, p, pdfPage);
      } catch { /* A damaged page is just skipped here. */ }
      if (i % 25 === 24) { this.draw(); await new Promise(r => setTimeout(r, 0)); }
    }
    this.draw();
  }

  private draw() {
    const session = this.app.session;
    clear(this.body);
    if (!session) return;
    const rows: HTMLElement[] = [];
    session.pages.forEach((page, i) => {
      for (const a of page.annots) {
        if (a.burn || a.flat || (a.kind === 'whiteout')) continue;
        rows.push(this.row(page, i, a));
        if (rows.length > 2000) return;
      }
    });
    if (!rows.length) { this.body.append(h('p', { class: 'empty' }, 'No comments or markups yet.')); return; }
    this.body.append(...rows);
  }

  private row(page: PageRef, index: number, a: Annot): HTMLElement {
    const open = () => {
      this.app.viewer.goTo(index);
      this.app.tools.useReadingTool();
      requestAnimationFrame(() => { this.app.viewer.select(page.id, a.id); this.app.onSelection(); });
    };
    return h('div', { class: 'comment', role: 'button', tabindex: 0, onclick: open },
      h('div', { class: 'comment-head' },
        h('span', { class: 'swatch', style: { background: a.color } }),
        h('strong', null, a.attachment?.video ? 'Video note' : a.attachment?.voice ? 'Voice note' : KIND_NAMES[a.kind] ?? a.kind),
        a.kind === 'attachment' ? h('button', {
          class: 'icon-btn small', title: a.attachment?.voice || a.attachment?.video ? 'Play' : 'Open', 'aria-label': a.attachment?.video ? 'Play the video note' : a.attachment?.voice ? 'Play the voice note' : 'Open the file',
          onclick: (e: Event) => { e.stopPropagation(); open(); requestAnimationFrame(() => this.app.openAttachment(a)); },
        }, icon(a.attachment?.voice || a.attachment?.video ? 'play' : 'attach', 13)) : null,
        h('span', { class: 'muted' }, `Page ${index + 1}`),
        h('button', {
          class: 'icon-btn small', title: 'Delete', 'aria-label': 'Delete',
          onclick: (e: Event) => { e.stopPropagation(); this.app.session?.removeAnnot(page, a); },
        }, icon('trash', 14))),
      a.contents || a.text ? h('p', { dir: 'auto' }, (a.contents || a.text || '').slice(0, 280)) : null,
      a.author ? h('small', { class: 'muted' }, a.author) : null,
      ...(a.replies ?? []).map(r => h('div', { class: 'reply' }, h('p', { dir: 'auto' }, r.text), r.author ? h('small', { class: 'muted' }, r.author) : null)),
      this.threadControls(page, a));
  }

  /** Reply box and review status, which sit under each comment. */
  private threadControls(page: PageRef, a: Annot): HTMLElement {
    const status = h('select', { class: 'status-select', 'aria-label': 'Review status', onclick: (e: Event) => e.stopPropagation() },
      ...[['none', 'No status'], ['accepted', 'Accepted'], ['rejected', 'Rejected'], ['completed', 'Completed'], ['cancelled', 'Cancelled']].map(([v, t]) => h('option', { value: v, selected: (a.status ?? 'none') === v }, t)));
    status.addEventListener('change', () => {
      const current = page.annots.find(x => x.id === a.id) ?? a;
      const { ghost: _g, ...rest } = current;
      this.app.session?.replaceAnnot(page, current, { ...rest, status: status.value as Annot['status'] }, 'Set review status');
    });
    const reply = h('input', { class: 'reply-input', placeholder: 'Reply…', 'aria-label': 'Reply', onclick: (e: Event) => e.stopPropagation() });
    attachAutocorrect(reply);
    reply.addEventListener('keydown', e => {
      e.stopPropagation();
      if (e.key !== 'Enter' || !reply.value.trim()) return;
      const current = page.annots.find(x => x.id === a.id) ?? a;
      const { ghost: _g, ...rest } = current;
      const entry = { id: uid(), author: this.app.authorName(), text: reply.value.trim(), when: Date.now() };
      this.app.session?.replaceAnnot(page, current, { ...rest, replies: [...(current.replies ?? []), entry] }, 'Reply');
    });
    return h('div', { class: 'thread-tools' }, reply, status);
  }
}

// ---- Bookmarks ----

class BookmarksPanel implements Panel {
  el: HTMLElement;
  private body = h('div', { class: 'panel-body' });
  private palette = paletteButton(() => this.app.session);

  constructor(private app: App) {
    onNavigationColors(() => this.recolour());
    this.el = h('section', { class: 'panel' },
      h('header', { class: 'panel-head' }, h('h3', null, 'Bookmarks'),
        h('div', { class: 'panel-tools' }, this.palette, h('button', { class: 'icon-btn', title: 'Bookmark this page (Ctrl+B)', 'aria-label': 'Bookmark this page', onclick: () => this.add() }, icon('bookmarkAdd', 16)))),
      this.body);
  }

  show() { this.draw(); }
  change(kind: string) { if (kind === 'structure' || kind === 'bookmarks' || kind === 'page') this.draw(); }

  private add() {
    if (!this.app.isBookmarked()) this.app.toggleBookmark();
    this.draw();
    // Ready to be named straight away.
    const s = this.app.session;
    const page = s?.pages[this.app.viewer.current];
    const b = page && s?.bookmarks.find(x => x.pageId === page.id);
    if (b) (this.body.querySelector(`[data-bm="${b.id}"] .bm-title`) as HTMLInputElement | null)?.select();
  }

  private draw() {
    const s = this.app.session;
    if (this.el.hidden) return;
    clear(this.body);
    this.palette.hidden = true;
    if (!s) return;
    const rows = s.bookmarks.map(b => ({ b, index: s.indexOfId(b.pageId) })).filter(r => r.index >= 0).sort((x, y) => x.index - y.index);
    this.palette.hidden = !rows.length;
    if (!rows.length) {
      this.body.append(h('div', { class: 'empty bm-empty' }, icon('bookmark', 28),
        h('p', null, 'No bookmarks yet.'),
        h('p', { class: 'muted' }, 'Press Ctrl+B, or the ribbon beside the page number, to bookmark the page you are on. Bookmarks are saved inside the PDF, so other apps show them too.')));
      return;
    }
    for (const { b, index } of rows) {
      const title = h('input', { class: 'bm-title', value: b.title, 'aria-label': 'Bookmark name', title: 'Click to rename' });
      title.addEventListener('change', () => { b.title = title.value.trim() || `Page ${index + 1}`; s.markDirty(); });
      title.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter' || e.key === 'Escape') title.blur(); });
      const row = h('div', { class: `bm-row${index === this.app.viewer.current ? ' current' : ''}`, 'data-bm': b.id },
        h('button', { class: 'bm-go', title: `Go to page ${index + 1}`, 'aria-label': `Go to page ${index + 1}`, onclick: () => this.app.viewer.goTo(index) },
          icon('bookmark', 14), h('span', { class: 'bm-page' }, String(index + 1))),
        title,
        colourDot(s, 'bookmarks', b.id, `Colour of the bookmark on page ${index + 1}`),
        h('button', {
          class: 'icon-btn small', title: 'Remove', 'aria-label': 'Remove',
          onclick: () => { s.bookmarks = s.bookmarks.filter(x => x !== b); s.markDirty(); this.draw(); this.app.syncBookmarks(); },
        }, icon('close', 14)));
      this.body.append(row);
    }
    this.recolour();
  }

  /** Bookmarks take the colours in page order, as chapters do. Only the colour changes, so a name being typed stays. */
  private recolour() {
    const s = this.app.session;
    if (!s) return;
    this.body.querySelectorAll<HTMLElement>('[data-bm]').forEach((row, i) => row.style.setProperty('--toc', bookmarkColour(s, i, row.dataset.bm!)));
  }
}

// ---- Search ----

class SearchPanel implements Panel {
  el: HTMLElement;
  input: HTMLInputElement;
  private body = h('div', { class: 'panel-body' });
  private status = h('div', { class: 'search-status', 'aria-live': 'polite' });
  private caseBox = h('input', { type: 'checkbox' });
  private wordBox = h('input', { type: 'checkbox' });
  matches: Match[] = [];
  private byPage = new Map<string, Match[]>();
  current = -1;
  private run = 0;
  private redactBtn: HTMLButtonElement;

  constructor(private app: App) {
    this.input = h('input', { class: 'search-input', type: 'search', placeholder: 'Search this document', 'aria-label': 'Search this document' });
    let timer = 0;
    this.input.addEventListener('input', () => { clearTimeout(timer); timer = window.setTimeout(() => this.start(), 260); });
    this.input.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); this.step(e.shiftKey ? -1 : 1); }
      e.stopPropagation();
    });
    this.caseBox.addEventListener('change', () => this.start());
    this.wordBox.addEventListener('change', () => this.start());
    this.redactBtn = h('button', { class: 'btn small', hidden: true, onclick: () => this.markRedactions() }, 'Mark all for redaction');
    this.el = h('section', { class: 'panel' },
      h('header', { class: 'panel-head' }, h('h3', null, 'Search')),
      h('div', { class: 'search-box' }, this.input,
        h('div', { class: 'search-opts' },
          h('label', null, this.caseBox, 'Match case'),
          h('label', null, this.wordBox, 'Whole word')),
        h('div', { class: 'search-nav' },
          this.status,
          h('button', { class: 'icon-btn small', title: 'Previous (Shift+Enter)', 'aria-label': 'Previous', onclick: () => this.step(-1) }, icon('chevLeft', 14)),
          h('button', { class: 'icon-btn small', title: 'Next (Enter)', 'aria-label': 'Next', onclick: () => this.step(1) }, icon('chevRight', 14))),
        this.redactBtn),
      this.body);
  }

  attach() { this.input.value = ''; this.reset(); }

  /** Reopening keeps the words typed and finds them again. */
  show() {
    this.input.focus();
    this.input.select();
    if (this.input.value.trim() && !this.matches.length) this.start();
  }

  /** Closing the panel takes its highlights off the pages and drops a search still running. */
  hide() { this.reset(); }

  private reset() {
    this.run++;
    this.matches = [];
    this.byPage.clear();
    this.current = -1;
    clear(this.body);
    this.status.textContent = '';
    this.redactBtn.hidden = true;
    this.app.redrawMatches();
  }

  start() {
    const q = this.input.value.trim();
    const session = this.app.session;
    this.reset();
    // Typing just before the panel closed must not put highlights back afterwards.
    if (!q || !session || this.el.hidden) return;
    const run = this.run;
    void searchDocument(session, q, { caseSensitive: this.caseBox.checked, wholeWord: this.wordBox.checked }, (found, done, total) => {
      if (run !== this.run) return;
      for (const m of found) {
        this.matches.push(m);
        (this.byPage.get(m.pageId) ?? this.byPage.set(m.pageId, []).get(m.pageId)!).push(m);
        if (this.matches.length <= 800) this.body.append(this.row(m, this.matches.length - 1));
      }
      this.status.textContent = done < total ? `Searching… ${done}/${total}` : `${this.matches.length} found`;
      this.redactBtn.hidden = !this.matches.length;
      if (this.current < 0 && this.matches.length) this.step(1);
      if (found.length) this.app.redrawMatches();
    }, () => run !== this.run);
  }

  private row(m: Match, index: number): HTMLElement {
    const lower = m.context.toLowerCase(), at = lower.indexOf(m.text.toLowerCase());
    return h('button', { class: 'result', onclick: () => this.goto(index) },
      h('small', { class: 'muted' }, `Page ${m.pageIndex + 1}`),
      h('span', { dir: 'auto' }, at >= 0 ? [m.context.slice(0, at), h('mark', null, m.context.slice(at, at + m.text.length)), m.context.slice(at + m.text.length)] : m.context));
  }

  step(d: number) {
    if (!this.matches.length) return;
    this.goto((this.current + d + this.matches.length) % this.matches.length);
  }

  private goto(i: number) {
    this.current = i;
    const m = this.matches[i];
    const session = this.app.session;
    if (!session) return;
    const at = session.pages.findIndex(p => p.id === m.pageId);
    if (at < 0) return;
    this.app.viewer.goTo(at);
    this.status.textContent = `${i + 1} of ${this.matches.length}`;
    this.app.redrawMatches();
    requestAnimationFrame(() => {
      const hit = this.app.viewer.views.get(m.pageId)?.matches.querySelector('.match.current');
      hit?.scrollIntoView({ block: 'center', inline: 'nearest' });
    });
  }

  matchesFor(pageId: string) { return this.byPage.get(pageId) ?? []; }

  private markRedactions() {
    const session = this.app.session;
    if (!session) return;
    const byPage = new Map<string, Annot[]>();
    for (const m of this.matches) {
      for (const b of m.boxes) {
        const list = byPage.get(m.pageId) ?? [];
        list.push({ id: uid(), kind: 'redact', rect: [b.x, b.y, b.x + b.w, b.y + b.h], color: '#000000', opacity: 1, width: 0, contents: m.text, created: Date.now() });
        byPage.set(m.pageId, list);
      }
    }
    for (const [id, annots] of byPage) {
      const page = session.pageById(id);
      if (page) session.addAnnots(page, annots, 'Mark for redaction');
    }
    this.app.tellRedactionsMarked(this.matches.length);
  }
}

// ---- Attachments ----

class AttachmentsPanel implements Panel {
  el: HTMLElement;
  private body = h('div', { class: 'panel-body' });

  constructor(private app: App) {
    this.el = h('section', { class: 'panel' },
      h('header', { class: 'panel-head' }, h('h3', null, 'Attachments'),
        h('div', { class: 'panel-tools' }, h('button', { class: 'icon-btn', title: 'Attach a file', 'aria-label': 'Attach a file', onclick: safe(() => this.add(), 'Attaching') }, icon('plus', 16)))),
      this.body);
  }

  attach() { clear(this.body); }

  private async add() {
    const s = this.app.session;
    if (!s) return;
    const files = await pickFiles('*/*', true);
    for (const f of files) s.attachments.push({ name: f.name, blob: f });
    if (files.length) { s.markDirty(); void this.show(); }
  }

  async show() {
    const s = this.app.session;
    clear(this.body);
    if (!s) return;
    const row = (name: string, size: number, get: () => Blob, remove?: () => void) => h('div', { class: 'bm-row' },
      h('button', { class: 'icon-btn small', title: 'Save a copy', 'aria-label': `Save ${name}`, onclick: () => downloadBlob(get(), name) }, icon('xfdfOut', 14)),
      h('span', { class: 'attach-name', title: name }, name),
      h('small', { class: 'muted' }, size > 1048576 ? `${(size / 1048576).toFixed(1)} MB` : `${Math.ceil(size / 1024)} KB`),
      remove ? h('button', { class: 'icon-btn small', title: 'Remove', 'aria-label': `Remove ${name}`, onclick: remove }, icon('close', 14)) : null);
    let any = false;
    for (const src of s.sources.values()) {
      let list: { id: string; filename: string }[] = [];
      try {
        const map = await src.pdf.getAttachments();
        list = [...(map?.entries() ?? [])].map(([id, a]) => ({ id, filename: (a as { filename: string }).filename }));
      } catch { /* Shown as empty. */ }
      for (const a of list) {
        any = true;
        // The file's bytes are only read when someone asks for them.
        this.body.append(h('div', { class: 'bm-row' },
          h('button', {
            class: 'icon-btn small', title: 'Save a copy', 'aria-label': `Save ${a.filename}`,
            onclick: safe(async () => {
              const got = await src.pdf.getAttachmentContent(a.id) as unknown as { content?: Uint8Array } | Uint8Array;
              const bytes = got instanceof Uint8Array ? got : got.content;
              if (bytes) downloadBlob(new Blob([bytes as BlobPart]), a.filename);
            }, 'Saving the attachment'),
          }, icon('xfdfOut', 14)),
          h('span', { class: 'attach-name', title: a.filename }, a.filename)));
      }
    }
    for (const a of s.attachments) {
      any = true;
      this.body.append(row(a.name, a.blob.size, () => a.blob, () => {
        s.attachments = s.attachments.filter(x => x !== a);
        void this.show();
      }));
    }
    if (!any) this.body.append(h('p', { class: 'empty' }, 'No attached files. Use + to attach one.'));
  }
}

// ---- Layers ----

/** The objects on the page being read, how they appear when presenting, and the layers the PDF came with. */
class LayersPanel implements Panel {
  el: HTMLElement;
  private title = h('h4', { class: 'layer-title' });
  private objects = h('div', { class: 'obj-list', role: 'list', 'aria-label': 'Objects, front to back' });
  private anim = h('div', { class: 'obj-anim' });
  private layers = h('div', { class: 'pdf-layers' });
  private rows: LayerRow[] = [];
  /** Groups whose objects are folded away. */
  private closed = new Set<string>();

  constructor(private app: App) {
    this.el = h('section', { class: 'panel' }, h('header', { class: 'panel-head' }, h('h3', null, 'Layers')),
      h('div', { class: 'panel-body' }, this.title, this.objects), this.anim, this.layers);
    this.objects.addEventListener('keydown', e => this.key(e));
    dragRows(this.objects, (key, above) => {
      const row = this.rows.find(r => r.key === key), over = this.rows.find(r => r.key === above);
      if (row) this.reorder(row.ids, over ? over.ids.filter(id => !row.ids.includes(id)) : null);
    });
  }

  show() { this.draw(); void this.showLayers(); }

  attach() { this.closed.clear(); }

  /** Added pages can bring layers, and a rescaled page comes from a new version of the file. */
  change(kind: string) {
    if (kind === 'structure') void this.showLayers();
    if (kind !== 'bookmarks') this.draw();
  }

  private page() { return this.app.session?.pages[this.app.viewer.current]; }

  /** The objects chosen on this page. */
  private chosen(): Annot[] {
    const now = this.app.viewer.selectedAnnots();
    return now && now.page === this.page() ? now.annots : [];
  }

  private draw() {
    const page = this.page(), focused = document.activeElement as HTMLElement | null;
    // A name or a time being typed stays; leaving its box draws the list again.
    if (this.el.hidden || (focused?.tagName === 'INPUT' && this.el.contains(focused))) return;
    const at = this.objects.contains(focused) ? { key: focused!.closest<HTMLElement>('[data-key]')?.dataset.key, part: focused!.dataset.part } : null;
    const setting = this.anim.contains(focused) ? focused!.dataset.anim : undefined;
    const chosen = new Set(this.chosen().map(a => a.id));
    this.rows = page ? layerRows(page.annots, this.closed) : [];
    this.title.textContent = page ? `Objects on page ${this.app.viewer.current + 1}` : '';
    this.objects.replaceChildren(...this.rows.map(r => this.row(r, r.ids.every(id => chosen.has(id)))));
    if (page && !this.rows.length) this.objects.append(h('p', { class: 'empty' }, 'Nothing has been added to this page yet.'));
    this.drawAnim();
    // The keyboard stays on the row or the setting it was on.
    if (setting) this.anim.querySelector<HTMLElement>(`[data-anim="${setting}"]`)?.focus();
    if (at) [...this.objects.querySelectorAll<HTMLElement>('[data-part]')].find(b => b.dataset.part === at.part && b.closest<HTMLElement>('[data-key]')!.dataset.key === at.key)?.focus();
  }

  private row(r: LayerRow, on: boolean): HTMLElement {
    const flip = (part: 'hidden' | 'locked', ic: string, title: string) => h('button', {
      class: `icon-btn small obj-${part}`, 'data-part': part, title, 'aria-label': `${title}: ${r.label}`, 'aria-pressed': String(r[part]),
      onclick: () => this.setDetails(r.ids, { [part]: !r[part] }, title),
    }, icon(ic, 14));
    const fold = this.closed.has(r.key);
    return h('div', { class: `obj-row${on ? ' on' : ''}${r.hidden ? ' is-hidden' : ''}`, role: 'listitem', 'data-key': r.key, draggable: r.movable, style: { paddingInlineStart: `${r.depth * 14}px` } },
      r.group ? h('button', {
        class: `tree-toggle${fold ? ' closed' : ''}`, 'data-part': 'fold', 'aria-label': fold ? 'Show its objects' : 'Fold its objects away', 'aria-expanded': String(!fold),
        onclick: () => { if (fold) this.closed.delete(r.key); else this.closed.add(r.key); this.draw(); },
      }, icon('chevDown', 14)) : null,
      h('button', {
        class: 'obj-name', 'data-part': 'name', 'aria-pressed': String(on), title: `${r.label}\n${r.group || !r.movable ? '' : 'Double-click or F2 to rename. '}Ctrl+click to choose several.${r.movable ? ' Drag, or Alt+Up and Alt+Down, to change the order' : ''}`,
        // The list is drawn again after the first click, so the second one is told apart by its count.
        onclick: (e: MouseEvent) => { const add = e.ctrlKey || e.metaKey || e.shiftKey; if (e.detail === 2 && !add) this.rename(r); else this.choose(r, add); },
      }, icon(r.icon, 15), h('span', { class: 'obj-label', dir: 'auto' }, r.label), r.step ? h('span', { class: 'obj-step', title: `Appears on click ${r.step} when presenting` }, String(r.step)) : null),
      ...(r.movable ? [flip('locked', r.locked ? 'lock' : 'unlock', r.locked ? 'Unlock' : 'Lock'), flip('hidden', 'view', r.hidden ? 'Show' : 'Hide')] : []));
  }

  private choose(r: LayerRow, add: boolean) {
    const page = this.page(), now = this.chosen().map(a => a.id);
    if (!page) return;
    this.app.tools.useReadingTool();
    this.app.viewer.choose(page.id, !add ? r.ids : r.ids.every(id => now.includes(id)) ? now.filter(id => !r.ids.includes(id)) : [...now, ...r.ids]);
    this.app.onSelection();
    this.draw();
  }

  private rename(r: LayerRow) {
    const label = this.objects.querySelector(`[data-key="${CSS.escape(r.key)}"] .obj-name`), page = this.page();
    if (r.group || !r.movable || !label || !page) return;
    const name = page.annots.find(a => a.id === r.key)?.name;
    const input = h('input', { class: 'bm-title obj-rename', value: name ?? '', placeholder: r.label, maxlength: 120, 'aria-label': 'Object name' });
    let done = false;
    const finish = (keep: boolean) => {
      if (done) return;
      done = true;
      input.replaceWith(label);
      if (keep) this.setDetails(r.ids, { name: input.value }, 'Rename object');
      this.draw();
    };
    input.addEventListener('keydown', e => {
      e.stopPropagation();
      if (e.key !== 'Enter' && e.key !== 'Escape') return;
      finish(e.key === 'Enter');
      this.objects.querySelector<HTMLElement>(`[data-key="${CSS.escape(r.key)}"] .obj-name`)?.focus();
    });
    input.addEventListener('blur', () => finish(true));
    label.replaceWith(input);
    input.focus();
    input.select();
  }

  private key(e: KeyboardEvent) {
    const row = (e.target as Element).closest<HTMLElement>('[data-key]'), r = this.rows.find(x => x.key === row?.dataset.key);
    if (!row || !r) return;
    const dir = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
    if (e.key === 'F2') this.rename(r);
    else if (dir && e.altKey) {
      const beside = besideRow(this.rows, r.key, dir);
      // Going behind the next row is the same as that row coming in front.
      if (beside) { if (dir < 0) this.reorder(r.ids, beside.ids); else this.reorder(beside.ids, r.ids); }
    } else if (dir) (dir < 0 ? row.previousElementSibling : row.nextElementSibling)?.querySelector<HTMLElement>('.obj-name')?.focus();
    else return;
    e.preventDefault();
    e.stopPropagation();
  }

  /** Changes objects on this page as one undo step. work gives the objects as they are and as they should be. */
  private edit(work: (annots: Annot[]) => { before: Annot; after: Annot }[], label: string) {
    const s = this.app.session, page = this.page(), pairs = page ? work(page.annots) : [];
    if (!s || !page || !pairs.length) return;
    s.replaceMany(page, pairs, label);
    this.app.onSelection();
    this.draw();
  }

  private setDetails(ids: string[], details: Parameters<typeof changeDetails>[2], label: string) {
    // What cannot be seen should not stay chosen, where a key could still move or delete it.
    if (details.hidden && this.chosen().some(a => ids.includes(a.id))) this.app.viewer.select(null);
    this.edit(annots => changeDetails(annots, ids, details), label);
  }

  /**
   * Puts objects just in front of others, or behind everything when over is null. Those the engine still draws
   * may have to be drawn here from now on, so how they look is read first.
   */
  private reorder = safe(async (ids: string[], over: string[] | null) => {
    const s = this.app.session, page = this.page();
    if (!s || !page || !ids.length || over?.length === 0) return;
    const steps = () => movesTo(page.annots, ids, over).map(m => ({ move: m.move, annots: page.annots.filter(a => m.ids.includes(a.id)) }));
    await readLooks(s, page, [...new Set(steps().flatMap(m => looksToRead(page, m.annots, m.move)))]);
    if (!this.app.sessions.includes(s) || !s.pages.includes(page)) return;
    for (const m of steps()) s.restack(page, m.annots, m.move, 'Reorder objects');
    this.app.onSelection();
    this.draw();
  }, 'Changing the order');

  // ---- How the chosen objects appear when presenting ----

  private drawAnim() {
    const chosen = this.chosen().filter(canStack);
    clear(this.anim);
    this.anim.hidden = !this.rows.length;
    if (this.anim.hidden) return;
    this.anim.append(h('div', { class: 'obj-anim-head' }, h('h4', { class: 'layer-title' }, 'When presenting'),
      h('button', { class: 'btn small', title: 'Present from this page', onclick: safe(() => present(this.app), 'Presenting') }, icon('play', 12), 'Present')));
    if (!chosen.length) { this.anim.append(h('p', { class: 'muted' }, 'Choose objects to make them appear step by step.')); return; }
    const ids = chosen.map(a => a.id), anims = chosen.map(a => cleanAnim(a.anim)), first = anims.find(Boolean);
    const set = (patch: Partial<Anim> | null) => this.edit(annots => animate(annots, ids, patch), patch ? 'Animate objects' : 'Remove the animation');
    const mixed = new Set(anims.map(a => a?.effect)).size > 1;
    const pick = <T extends string>(label: string, names: [T, string][], value: string, change: (v: T) => void) => {
      const sel = h('select', { class: 'ib-select', 'data-anim': label, 'aria-label': label }, ...names.map(([v, t]) => h('option', { value: v, selected: v === value, disabled: v === 'mixed' }, t)));
      sel.addEventListener('change', () => change(sel.value as T));
      return h('label', null, h('span', null, label), sel);
    };
    const number = (label: string, value: number, max: number, step: number, title: string, change: (v: number) => void) => {
      const box = h('input', { type: 'number', min: step === 1 ? 1 : 0, max, step, value, title, 'data-anim': label, 'aria-label': label });
      box.addEventListener('change', () => { const v = +box.value; if (box.value && v >= +box.min && v <= max) change(v); box.blur(); });
      box.addEventListener('blur', () => this.draw());
      return h('label', null, h('span', null, label), box);
    };
    this.anim.append(pick('Effect', [...(mixed ? [['mixed', 'Mixed']] as ['mixed', string][] : []), ['none', 'None'], ...(Object.entries(EFFECTS) as [Effect, string][])], mixed ? 'mixed' : first?.effect ?? 'none',
      v => { if (v !== 'mixed') set(v === 'none' ? null : { effect: v }); }));
    if (!first) return;
    this.anim.append(
      pick('Starts', Object.entries(STARTS) as [StepStart, string][], first.start, v => set({ start: v })),
      number('Click', first.step, MAX_STEP, 1, 'The click it appears on. Objects with the same number appear together', v => set({ step: Math.round(v) })),
      number('Seconds', first.ms / 1000, MAX_MS / 1000, 0.1, 'How long the effect takes', v => set({ ms: v * 1000 })));
  }

  // ---- The PDF's own layers ----

  /** Each filling of the list gets a number, so two at once never show every layer twice. */
  private run = 0;

  private async showLayers() {
    const session = this.app.session, run = ++this.run;
    clear(this.layers);
    if (!session) return;
    for (const src of session.sources.values()) {
      let config: any;
      try { config = await (src.ocg ?? src.pdf.getOptionalContentConfig()); } catch { /* Shown as having none. */ }
      if (run !== this.run) return;
      const groups: [string, any][] = config?.getGroup ? [...config] : [];
      if (groups.length && !this.layers.childElementCount) this.layers.append(h('h4', { class: 'layer-title' }, 'Layers in this PDF'));
      for (const [id, g] of groups) {
        const box = h('input', { type: 'checkbox', checked: g.visible });
        box.addEventListener('change', () => {
          config.setVisibility(id, box.checked);
          src.ocg = Promise.resolve(config);
          this.app.redrawAllPages();
        });
        this.layers.append(h('label', { class: 'layer-row' }, box, g.name || 'Layer'));
      }
    }
  }
}
