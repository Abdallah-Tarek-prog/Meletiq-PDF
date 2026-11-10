// The full-screen page editor, like Xodo's: every page as a large picture with a tick box, drag to
// reorder, and a floating + to insert a PDF, a picture or new pages. Only the pictures on screen
// are drawn, and at most a fixed number are kept, so a long document stays light.
//
// Reordering works the same with a mouse, a pen or a finger: press a page and move it. The pages
// being moved lift off and follow the pointer, the others slide aside to show where they will land,
// and letting go puts them there (one undo step). Near the top or bottom edge the list scrolls.
// The keyboard does the same: arrows move between pages, Space ticks, Ctrl+arrows move the ticked
// pages, and "Move to…" sends them to any page number.

import { isCancelled, renderToCanvas } from '../core/engine';
import { viewportFor, type PageRef } from '../core/model';
import { getSettings, saveSettings } from '../core/settings';
import type { App } from '../app';
import { showDropdown } from './chrome';
import { formDialog } from './dialogs';
import { h, icon, safe, toast } from './dom';
import { drawAnnotsOnCanvas, tallestPage } from './panels';

const CACHE = 90;
const GAP = 22;
const LABEL = 30;
/** How far a press must move before it becomes a drag, in pixels. A pen or finger wobbles more. */
const DRAG_START = { mouse: 5, pen: 8, touch: 10 } as Record<string, number>;

interface Drag {
  pointerId: number;
  /** The pages being moved, in document order. */
  moving: PageRef[];
  /** The order shown while dragging; becomes the real order on release. */
  order: PageRef[];
  /** Where the first moving page would land, counted among all pages. */
  slot: number;
  ghost: HTMLElement;
  x: number;
  y: number;
  scrollFrame: number;
}

export class PageEditor {
  readonly el: HTMLElement;
  isOpen = false;
  private scroll: HTMLElement;
  private sizer: HTMLElement;
  private countEl = h('span', { class: 'pe-count' });
  private live = h('div', { class: 'sr-only', 'aria-live': 'polite' });
  private cells = new Map<string, HTMLElement>();
  private cache = new Map<string, HTMLCanvasElement>();
  private queue: { page: PageRef; key: string; holder: HTMLElement }[] = [];
  private busy = false;
  private frame = 0;
  private anchor = -1;
  /** The page the keyboard is on, shown with a ring. */
  private focus = 0;
  private cols = 1;
  private cellW = 200;
  private cellH = 260;
  private drag: Drag | null = null;
  /** A press that may still become a drag. */
  private press: { page: PageRef; pointerId: number; x: number; y: number; type: string; cell: HTMLElement; timer: number; scrolling: boolean; lastY: number } | null = null;
  /** The click that follows a finished drag is not a click on a page. */
  private swallowClick = false;
  private addBtn: HTMLButtonElement;
  private size: HTMLInputElement;
  private off: (() => void) | null = null;
  private ro: ResizeObserver;

  constructor(private app: App) {
    this.scroll = h('div', { class: 'pe-scroll', tabindex: 0, 'aria-label': 'Pages. Arrow keys move between pages, Space ticks a page, Ctrl with the arrows moves ticked pages, Enter opens a page.' });
    this.sizer = h('div', { class: 'pe-sizer' });
    this.scroll.append(this.sizer);
    const btn = (ic: string, label: string, run: () => unknown, title = label) =>
      h('button', { class: 'pe-btn', title, 'aria-label': label, onclick: safe(run, label) }, icon(ic, 17), h('span', null, label));
    this.size = h('input', { type: 'range', class: 'pe-size', min: 120, max: 360, step: 10, value: getSettings().editorThumb, 'aria-label': 'Picture size', title: 'Picture size' });
    this.size.addEventListener('input', () => { this.layout(); });
    this.size.addEventListener('change', () => saveSettings({ editorThumb: +this.size.value }));
    this.addBtn = h('button', { class: 'pe-fab', title: 'Insert', 'aria-label': 'Insert pages' }, icon('plus', 26));
    this.addBtn.addEventListener('click', () => showDropdown(this.addBtn, { sections: [{ name: 'Insert', items: [
      { icon: 'insertFile', label: 'Insert PDF', title: 'Pages from another PDF, after the last selected page', run: () => this.insertFiles('.pdf') },
      { icon: 'image', label: 'Insert Image', title: 'A picture as a new page', run: () => this.insertFiles('image/*,.heic,.heif') },
      { icon: 'newDoc', label: 'Insert Page', title: 'Blank, lined, grid or dotted pages', run: () => this.app.insertPagesDialog(this.insertAt() - 1) },
    ] }] }, { hasDoc: () => true, keyFor: () => '' }));
    this.el = h('section', { class: 'page-editor', hidden: true, 'aria-label': 'Page editor' },
      h('header', { class: 'pe-bar' },
        h('div', { class: 'pe-title' }, icon('grid', 18), h('strong', null, 'Pages'), this.countEl),
        h('div', { class: 'pe-actions' },
          btn('check2', 'Select all', () => this.selectAll(), 'Select every page (Ctrl+A)'),
          btn('rotL', 'Rotate left', () => this.app.rotatePages(-90)),
          btn('rotR', 'Rotate right', () => this.app.rotatePages(90)),
          btn('reorder', 'Move to…', () => this.moveToDialog(), 'Move the ticked pages to a page number (Ctrl+arrows move them one step)'),
          btn('copy', 'Duplicate', () => this.app.duplicatePages()),
          btn('extract', 'Extract', () => this.app.extractPages(), 'Save the selected pages as a new file'),
          btn('trash', 'Delete', () => this.app.deletePages(), 'Delete the selected pages (Delete)')),
        h('div', { class: 'pe-end' }, icon('zoomOut', 14), this.size, icon('zoomIn', 14),
          h('button', { class: 'btn primary small pe-done', onclick: () => this.close() }, 'Done'))),
      h('p', { class: 'pe-hint' }, 'Drag pages to reorder them. Tick several to move them together.'),
      this.scroll, this.addBtn, this.live);

    this.scroll.addEventListener('scroll', () => this.schedule(), { passive: true });
    this.scroll.addEventListener('pointerdown', e => this.pointerDown(e));
    window.addEventListener('pointermove', e => this.pointerMove(e));
    window.addEventListener('pointerup', e => this.pointerUp(e));
    window.addEventListener('pointercancel', e => { if (this.drag?.pointerId === e.pointerId) this.endDrag(false); if (this.press?.pointerId === e.pointerId) this.clearPress(); });
    window.addEventListener('blur', () => { if (this.drag) this.endDrag(false); this.clearPress(); });
    this.el.addEventListener('keydown', e => this.onKey(e));
    this.ro = new ResizeObserver(() => { if (this.isOpen) this.layout(); });
    this.ro.observe(this.scroll);
  }

  toggle() { if (this.isOpen) this.close(); else this.open(); }

  open() {
    const s = this.app.session;
    if (!s) return;
    this.isOpen = true;
    this.el.hidden = false;
    document.documentElement.classList.add('page-editor-open');
    this.off?.();
    // Pages moved or removed: the Shift+click starting point no longer means the same page.
    this.off = s.on(c => { if (c.kind === 'structure' || c.kind === 'annots') { if (c.kind === 'structure') { this.dropCells(); this.anchor = -1; } this.layout(); } });
    this.focus = Math.max(0, Math.min(s.pages.length - 1, this.app.viewer.current));
    this.layout();
    // Start with the page being read in view.
    const row = Math.floor(this.focus / this.cols);
    this.scroll.scrollTop = Math.max(0, row * (this.cellH + GAP) - 40);
    this.scroll.focus({ preventScroll: true });
    this.app.onPagesView();
  }

  close() {
    if (!this.isOpen) return;
    if (this.drag) this.endDrag(false);
    this.isOpen = false;
    this.el.hidden = true;
    document.documentElement.classList.remove('page-editor-open');
    this.off?.();
    this.off = null;
    this.dropCells();
    for (const c of this.cache.values()) c.width = 0;
    this.cache.clear();
    this.queue.length = 0;
    this.app.onPagesView();
    this.app.viewer.scroller.focus({ preventScroll: true });
  }

  /** Another document became active, or saving replaced the pages. */
  attach() {
    this.anchor = -1; if (this.isOpen) { if (this.app.session) { this.close(); this.open(); } else this.close(); } }

  private dropCells() { for (const c of this.cells.values()) c.remove(); this.cells.clear(); }

  private get selected() { return this.app.panels.thumbs.selected; }

  /** The order shown: the real one, or the one a drag would make. */
  private get shown(): PageRef[] { return this.drag?.order ?? this.app.session?.pages ?? []; }

  private layout() {
    const s = this.app.session;
    if (!s || !this.isOpen) return;
    this.cellW = +this.size.value;
    // Rows are as tall as the pages need: slides get short rows, portrait pages tall ones.
    this.cellH = Math.round(this.cellW * tallestPage(s.pages)) + LABEL;
    const width = this.scroll.clientWidth - GAP * 2;
    this.cols = Math.max(1, Math.floor((width + GAP) / (this.cellW + GAP)));
    const rows = Math.ceil(s.pages.length / this.cols);
    this.sizer.style.height = `${rows * (this.cellH + GAP) + GAP + 90}px`;
    this.focus = Math.max(0, Math.min(s.pages.length - 1, this.focus));
    this.count();
    for (const c of this.cells.values()) c.remove();
    this.cells.clear();
    this.draw();
  }

  private count() {
    const s = this.app.session;
    if (!s) return;
    const n = this.selected.size;
    this.countEl.textContent = n ? `${s.pages.length} pages, ${n} selected` : `${s.pages.length} page${s.pages.length === 1 ? '' : 's'}`;
  }

  private schedule() {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => { this.frame = 0; this.draw(); });
  }

  private pos(i: number) {
    const used = this.cols * this.cellW + (this.cols - 1) * GAP;
    const left = Math.max(GAP, (this.scroll.clientWidth - used) / 2);
    return { x: left + (i % this.cols) * (this.cellW + GAP), y: GAP + Math.floor(i / this.cols) * (this.cellH + GAP) };
  }

  private draw() {
    const s = this.app.session;
    if (!s || !this.isOpen) return;
    const list = this.shown;
    const top = this.scroll.scrollTop, bottom = top + this.scroll.clientHeight;
    const rowH = this.cellH + GAP;
    const first = Math.max(0, (Math.floor(top / rowH) - 1) * this.cols);
    const last = Math.min(list.length - 1, (Math.ceil(bottom / rowH) + 1) * this.cols - 1);
    const keep = new Set<string>();
    const moving = new Set(this.drag?.moving.map(p => p.id));
    this.queue.length = 0;
    for (let i = first; i <= last; i++) {
      const page = list[i];
      keep.add(page.id);
      let cell = this.cells.get(page.id);
      if (!cell) { cell = this.makeCell(page); this.cells.set(page.id, cell); this.sizer.append(cell); }
      const p = this.pos(i);
      cell.style.transform = `translate(${p.x}px, ${p.y}px)`;
      cell.style.width = `${this.cellW}px`;
      cell.style.height = `${this.cellH}px`;
      (cell.querySelector('.pe-num') as HTMLElement).textContent = String(i + 1);
      const sel = this.selected.has(page.id);
      cell.classList.toggle('selected', sel);
      cell.classList.toggle('current', !this.drag && i === this.app.viewer.current);
      cell.classList.toggle('moving', moving.has(page.id));
      cell.classList.toggle('focused', !this.drag && i === this.focus && this.el.contains(document.activeElement));
      cell.setAttribute('aria-label', `Page ${i + 1}`);
      cell.setAttribute('aria-pressed', String(sel));
      const check = cell.querySelector('.pe-check') as HTMLInputElement;
      check.checked = sel;
      check.setAttribute('aria-label', `Select page ${i + 1}`);
      // The picture's own shape, known before it is drawn, so nothing moves when it arrives.
      const holder = cell.querySelector('.pe-holder') as HTMLElement;
      const vp1 = viewportFor(page, 1), k = Math.min(this.cellW / vp1.width, (this.cellH - LABEL) / vp1.height);
      holder.style.width = `${Math.round(vp1.width * k)}px`;
      holder.style.height = `${Math.round(vp1.height * k)}px`;
      this.fill(page, holder);
    }
    for (const [id, c] of this.cells) if (!keep.has(id)) { c.remove(); this.cells.delete(id); }
    void this.pump();
  }

  private cacheKey(p: PageRef) { return `${p.id}:${p.rotate}:${p.crop?.join() ?? ''}:${p.sized}:${p.rev ?? 0}:${p.annots.length}:${this.cellW}`; }

  private fill(page: PageRef, holder: HTMLElement) {
    const key = this.cacheKey(page);
    if (holder.dataset.key === key) return;
    const hit = this.cache.get(key);
    if (hit) { holder.replaceChildren(hit); holder.dataset.key = key; this.cache.delete(key); this.cache.set(key, hit); return; }
    this.queue.push({ page, key, holder });
  }

  private async pump() {
    if (this.busy) return;
    const s = this.app.session;
    const job = this.queue.shift();
    if (!job || !s) return;
    this.busy = true;
    try {
      const pdfPage = await s.pdfPage(job.page);
      const vp1 = viewportFor(job.page, 1);
      const boxH = this.cellH - LABEL;
      const k = Math.min(this.cellW / vp1.width, boxH / vp1.height) * Math.min(window.devicePixelRatio || 1, 2);
      const c = h('canvas', { class: 'pe-canvas' });
      const vp = viewportFor(job.page, k);
      c.width = Math.max(1, Math.round(vp.width));
      c.height = Math.max(1, Math.round(vp.height));
      const ctx = c.getContext('2d')!;
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, c.width, c.height);
      if (pdfPage) await renderToCanvas(pdfPage, job.page, c, k, undefined, job.page.source ? s.sources.get(job.page.source)?.ocg : undefined).promise;
      await drawAnnotsOnCanvas(c, job.page, k);
      this.cache.set(job.key, c);
      while (this.cache.size > CACHE) {
        const oldest = this.cache.keys().next().value!;
        const old = this.cache.get(oldest)!;
        if (!old.isConnected) old.width = 0;
        this.cache.delete(oldest);
      }
      if (job.holder.isConnected) { job.holder.replaceChildren(c); job.holder.dataset.key = job.key; }
    } catch (err) {
      if (!isCancelled(err)) job.holder.textContent = 'This page could not be drawn';
    } finally {
      this.busy = false;
      if (this.isOpen) void this.pump();
    }
  }

  private indexOf(page: PageRef) { return this.app.session?.pages.indexOf(page) ?? -1; }

  private makeCell(page: PageRef): HTMLElement {
    const check = h('input', { type: 'checkbox', class: 'pe-check', 'aria-label': 'Select this page' });
    // The tick box sits on the picture's corner and the number right under it, as one group.
    const cell = h('div', { class: 'pe-cell', role: 'button', tabindex: -1, 'data-page-id': page.id },
      h('div', { class: 'pe-figure' }, h('div', { class: 'pe-holder' }), check), h('div', { class: 'pe-num' }));
    check.addEventListener('pointerdown', e => e.stopPropagation());
    check.addEventListener('click', e => {
      e.stopPropagation();
      if (check.checked) this.selected.add(page.id); else this.selected.delete(page.id);
      this.anchor = this.indexOf(page);
      this.focus = this.anchor;
      this.refreshMarks();
    });
    cell.addEventListener('click', e => {
      if (this.swallowClick) { this.swallowClick = false; return; }
      this.click(page, e);
    });
    cell.addEventListener('dblclick', () => { const i = this.indexOf(page); this.close(); this.app.viewer.goTo(i); });
    cell.addEventListener('contextmenu', e => { if (!this.selected.has(page.id)) { this.selected.clear(); this.selected.add(page.id); this.refreshMarks(); } this.app.panels.thumbs.onMenu?.(e, page); });
    return cell;
  }

  private refreshMarks() {
    this.count();
    this.draw();
    this.app.panels.thumbs.schedule();
  }

  private click(page: PageRef, e: MouseEvent) {
    const s = this.app.session!;
    const i = this.indexOf(page);
    if (this.anchor >= s.pages.length) this.anchor = -1;
    if (e.shiftKey && this.anchor >= 0 && i >= 0) {
      for (let j = Math.min(i, this.anchor); j <= Math.max(i, this.anchor); j++) this.selected.add(s.pages[j].id);
    } else if (e.ctrlKey || e.metaKey) {
      if (this.selected.has(page.id)) this.selected.delete(page.id); else this.selected.add(page.id);
      this.anchor = i;
    } else {
      const only = this.selected.size === 1 && this.selected.has(page.id);
      this.selected.clear();
      if (!only) this.selected.add(page.id);
      this.anchor = i;
      this.app.viewer.goTo(i);
    }
    if (i >= 0) this.focus = i;
    this.refreshMarks();
  }

  private selectAll() {
    const s = this.app.session;
    if (!s) return;
    const all = this.selected.size === s.pages.length;
    this.selected.clear();
    if (!all) for (const p of s.pages) this.selected.add(p.id);
    this.refreshMarks();
  }

  /** New pages go after the last selected page, or after the page being read. */
  private insertAt(): number {
    const s = this.app.session;
    if (!s) return 0;
    let last = -1;
    s.pages.forEach((p, i) => { if (this.selected.has(p.id)) last = i; });
    return (last >= 0 ? last : this.app.viewer.current) + 1;
  }

  private async insertFiles(accept: string) {
    const s = this.app.session;
    if (!s) return;
    await this.app.insertFilesAt(accept, this.insertAt());
  }

  // ---- Moving pages with the pointer ----

  private clearPress() {
    if (this.press) clearTimeout(this.press.timer);
    this.press = null;
  }

  private pointerDown(e: PointerEvent) {
    if (e.button !== 0 || this.drag) return;
    const cell = (e.target as Element).closest('.pe-cell') as HTMLElement | null;
    const page = cell ? this.app.session?.pageById(cell.dataset.pageId ?? '') : null;
    if (!cell || !page) return;
    this.clearPress();
    const press = { page, pointerId: e.pointerId, x: e.clientX, y: e.clientY, type: e.pointerType, cell, timer: 0, scrolling: false, lastY: e.clientY };
    this.press = press;
    // The keyboard follows the click, so Ctrl+arrows move the page just chosen.
    this.scroll.focus({ preventScroll: true });
    const index = this.indexOf(page);
    if (index >= 0) this.focus = index;
    // A mouse or pen drags as soon as it moves. A finger first scrolls the list; holding it still
    // on a page for a moment picks the page up instead.
    if (e.pointerType === 'touch') {
      press.timer = window.setTimeout(() => {
        if (this.press !== press || press.scrolling) return;
        this.press = null;
        this.startDrag(page, cell, { pointerId: press.pointerId, clientX: press.x, clientY: press.y } as PointerEvent);
      }, 380);
    } else e.preventDefault();
  }

  private pointerMove(e: PointerEvent) {
    if (this.drag && e.pointerId === this.drag.pointerId) { this.dragMove(e); return; }
    const p = this.press;
    if (!p || e.pointerId !== p.pointerId) return;
    if (p.type === 'mouse' && (e.buttons & 1) === 0) { this.clearPress(); return; }
    if (p.type === 'touch') {
      if (!p.scrolling && Math.hypot(e.clientX - p.x, e.clientY - p.y) < DRAG_START.touch) return;
      p.scrolling = true;
      clearTimeout(p.timer);
      this.scroll.scrollTop -= e.clientY - p.lastY;
      p.lastY = e.clientY;
      return;
    }
    if (Math.hypot(e.clientX - p.x, e.clientY - p.y) < (DRAG_START[p.type] ?? 6)) return;
    this.clearPress();
    this.startDrag(p.page, p.cell, e);
  }

  private pointerUp(e: PointerEvent) {
    if (this.press?.pointerId === e.pointerId) {
      // A finger that scrolled the list did not mean to click the page it started on.
      if (this.press.scrolling) { this.swallowClick = true; setTimeout(() => { this.swallowClick = false; }, 0); }
      this.clearPress();
    }
    if (this.drag?.pointerId === e.pointerId) this.endDrag(true);
  }

  private startDrag(page: PageRef, cell: HTMLElement, e: PointerEvent) {
    const s = this.app.session;
    if (!s) return;
    // Dragging a page that is not ticked moves just that page.
    if (!this.selected.has(page.id)) { this.selected.clear(); this.selected.add(page.id); this.anchor = this.indexOf(page); }
    const moving = s.pages.filter(p => this.selected.has(p.id));
    // A picture of the page (and a stack behind it when several move) follows the pointer.
    const ghost = h('div', { class: 'pe-ghost', 'aria-hidden': 'true' });
    const pic = cell.querySelector('canvas');
    const holder = cell.querySelector('.pe-holder') as HTMLElement;
    const w = holder.offsetWidth, ht = holder.offsetHeight;
    const scaleDown = Math.min(1, 150 / Math.max(w, ht));
    for (let i = Math.min(2, moving.length - 1); i >= 0; i--) {
      const sheet = h('div', { class: 'pe-ghost-sheet', style: { width: `${w * scaleDown}px`, height: `${ht * scaleDown}px`, transform: `translate(${i * 6}px, ${i * 6}px)` } });
      if (i === 0 && pic) {
        const copy = h('canvas');
        copy.width = pic.width; copy.height = pic.height;
        copy.getContext('2d')!.drawImage(pic, 0, 0);
        sheet.append(copy);
      }
      ghost.append(sheet);
    }
    if (moving.length > 1) ghost.append(h('span', { class: 'pe-ghost-count' }, String(moving.length)));
    document.body.append(ghost);
    try { this.scroll.setPointerCapture(e.pointerId); } catch { /* The pointer is already gone. */ }
    this.drag = { pointerId: e.pointerId, moving, order: [...s.pages], slot: -1, ghost, x: e.clientX, y: e.clientY, scrollFrame: 0 };
    this.el.classList.add('dragging');
    this.count();
    this.countEl.textContent = `Moving ${moving.length === 1 ? 'one page' : `${moving.length} pages`}. Let go to drop, Escape to cancel.`;
    this.dragMove(e);
    this.draw();
    this.autoScroll();
  }

  /** Which slot a point over the list stands for: the page position its first moving page would take. */
  private slotAt(clientX: number, clientY: number): number {
    const d = this.drag!;
    const r = this.scroll.getBoundingClientRect();
    const x = clientX - r.left + this.scroll.scrollLeft - this.pos(0).x, y = clientY - r.top + this.scroll.scrollTop - GAP;
    const total = this.app.session!.pages.length;
    const rows = Math.max(1, Math.ceil(total / this.cols));
    const row = Math.max(0, Math.min(rows - 1, Math.floor((y + GAP / 2) / (this.cellH + GAP))));
    const col = Math.max(0, Math.min(this.cols - 1, Math.floor((x + GAP / 2) / (this.cellW + GAP))));
    return Math.max(0, Math.min(total - d.moving.length, row * this.cols + col));
  }

  private dragMove(e: PointerEvent) {
    const d = this.drag;
    const s = this.app.session;
    if (!d || !s) return;
    d.x = e.clientX; d.y = e.clientY;
    d.ghost.style.transform = `translate(${e.clientX + 14}px, ${e.clientY + 10}px)`;
    const slot = this.slotAt(e.clientX, e.clientY);
    if (slot === d.slot) return;
    d.slot = slot;
    const set = new Set(d.moving);
    const others = s.pages.filter(p => !set.has(p));
    d.order = [...others.slice(0, slot), ...d.moving, ...others.slice(slot)];
    this.draw();
  }

  /** Scrolls the list while a dragged page is held near its top or bottom edge, faster nearer the edge. */
  private autoScroll() {
    const d = this.drag;
    if (!d) return;
    const r = this.scroll.getBoundingClientRect();
    const zone = Math.min(90, r.height / 4);
    const speed = d.y < r.top + zone ? -(r.top + zone - d.y) / zone : d.y > r.bottom - zone ? (d.y - (r.bottom - zone)) / zone : 0;
    if (speed) {
      this.scroll.scrollTop += Math.sign(speed) * Math.ceil(Math.min(1, Math.abs(speed)) ** 2 * 26);
      const slot = this.slotAt(d.x, d.y);
      if (slot !== d.slot) this.dragMove({ clientX: d.x, clientY: d.y } as PointerEvent);
    }
    d.scrollFrame = requestAnimationFrame(() => this.autoScroll());
  }

  private endDrag(drop: boolean) {
    const d = this.drag;
    const s = this.app.session;
    if (!d) return;
    this.drag = null;
    cancelAnimationFrame(d.scrollFrame);
    d.ghost.remove();
    this.el.classList.remove('dragging');
    try { this.scroll.releasePointerCapture(d.pointerId); } catch { /* Already released. */ }
    this.swallowClick = true;
    setTimeout(() => { this.swallowClick = false; }, 0);
    if (drop && s && d.order.length === s.pages.length && d.order.some((p, i) => p !== s.pages[i])) {
      this.commitOrder(d.order, d.moving);
    } else {
      this.count();
      this.draw();
    }
  }

  private commitOrder(order: PageRef[], moving: PageRef[]) {
    const s = this.app.session;
    if (!s) return;
    s.setPages(order, moving.length > 1 ? 'Move pages' : 'Move page');
    const at = s.pages.indexOf(moving[0]);
    this.focus = at;
    this.say(`${moving.length === 1 ? 'Page' : `${moving.length} pages`} moved to position ${at + 1}.`);
  }

  private say(text: string) { this.live.textContent = text; }

  /** Moves the ticked pages (or the focused page) by some places, for the keyboard. */
  private nudge(by: number | 'start' | 'end') {
    const s = this.app.session;
    if (!s) return;
    if (!this.selected.size && s.pages[this.focus]) this.selected.add(s.pages[this.focus].id);
    const set = new Set(s.pages.filter(p => this.selected.has(p.id)));
    const moving = s.pages.filter(p => set.has(p));
    if (!moving.length) return;
    const others = s.pages.filter(p => !set.has(p));
    const from = s.pages.indexOf(moving[0]);
    const slot = by === 'start' ? 0 : by === 'end' ? others.length : Math.max(0, Math.min(others.length, from + by));
    const order = [...others.slice(0, slot), ...moving, ...others.slice(slot)];
    if (order.every((p, i) => p === s.pages[i])) return;
    this.commitOrder(order, moving);
    this.revealFocus();
  }

  /** "Move to…": sends the ticked pages to a page number. */
  private async moveToDialog() {
    const s = this.app.session;
    if (!s) return;
    if (!this.selected.size && s.pages[this.focus]) this.selected.add(s.pages[this.focus].id);
    const moving = s.pages.filter(p => this.selected.has(p.id));
    if (!moving.length) { toast('Tick the pages to move first.', 'info'); return; }
    const f = await formDialog(moving.length === 1 ? 'Move the page' : `Move ${moving.length} pages`, [
      { key: 'to', label: 'Put them at page number', type: 'number', value: 1, min: 1, max: s.pages.length - moving.length + 1, step: 1, hint: `1 puts them first; ${s.pages.length - moving.length + 1} puts them last.` },
    ], 'Move');
    if (!f || this.app.session !== s) return;
    const set = new Set(moving);
    const others = s.pages.filter(p => !set.has(p));
    const slot = Math.max(0, Math.min(others.length, Math.round(Number(f.to) || 1) - 1));
    const order = [...others.slice(0, slot), ...moving, ...others.slice(slot)];
    if (order.some((p, i) => p !== s.pages[i])) this.commitOrder(order, moving);
    this.revealFocus();
  }

  /** Keeps the keyboard's page on screen. */
  private revealFocus() {
    const p = this.pos(this.focus);
    const top = this.scroll.scrollTop, bottom = top + this.scroll.clientHeight;
    if (p.y < top + 8) this.scroll.scrollTop = Math.max(0, p.y - 20);
    else if (p.y + this.cellH > bottom - 8) this.scroll.scrollTop = p.y + this.cellH - this.scroll.clientHeight + 20;
    this.draw();
  }

  private onKey(e: KeyboardEvent) {
    const s = this.app.session;
    if (!s) return;
    if ((e.target as Element).closest('input:not(.pe-check), select, textarea')) return;
    if (e.key === 'Escape') {
      e.preventDefault(); e.stopPropagation();
      if (this.drag) this.endDrag(false); else this.close();
      return;
    }
    if (this.drag) return;
    const ctrl = e.ctrlKey || e.metaKey;
    if (ctrl && e.code === 'KeyA') { e.preventDefault(); e.stopPropagation(); this.selectAll(); return; }
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); e.stopPropagation(); void this.app.deletePages(); return; }
    const steps: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -this.cols, ArrowDown: this.cols };
    if (e.key in steps || e.key === 'Home' || e.key === 'End') {
      e.preventDefault(); e.stopPropagation();
      if (ctrl) {
        // Ctrl+arrows move the ticked pages; Ctrl+Home and Ctrl+End send them to the start or end.
        this.nudge(e.key === 'Home' ? 'start' : e.key === 'End' ? 'end' : steps[e.key]);
        return;
      }
      const next = e.key === 'Home' ? 0 : e.key === 'End' ? s.pages.length - 1 : Math.max(0, Math.min(s.pages.length - 1, this.focus + steps[e.key]));
      if (e.shiftKey) {
        if (this.anchor < 0) this.anchor = this.focus;
        this.selected.clear();
        for (let j = Math.min(next, this.anchor); j <= Math.max(next, this.anchor); j++) this.selected.add(s.pages[j].id);
        this.count();
        this.app.panels.thumbs.schedule();
      }
      this.focus = next;
      this.say(`Page ${next + 1}${this.selected.has(s.pages[next].id) ? ', ticked' : ''}`);
      this.revealFocus();
      return;
    }
    if (e.key === ' ') {
      e.preventDefault(); e.stopPropagation();
      const page = s.pages[this.focus];
      if (!page) return;
      if (this.selected.has(page.id)) this.selected.delete(page.id); else this.selected.add(page.id);
      this.anchor = this.focus;
      this.say(`Page ${this.focus + 1} ${this.selected.has(page.id) ? 'ticked' : 'not ticked'}`);
      this.refreshMarks();
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault(); e.stopPropagation();
      const i = this.focus;
      this.close();
      this.app.viewer.goTo(i);
    }
  }
}
