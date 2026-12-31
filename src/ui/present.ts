// Presenting: one page at a time on a black screen, with its objects appearing click by click. The pages are
// drawn apart from the window behind, so nothing in the document or on its toolbars changes.

import type { App } from '../app';
import { renderToCanvas, type PDFPageProxy } from '../core/engine';
import { segsToSvg, shapeOf } from '../core/geometry';
import { viewportFor, type PageRef, type Viewport } from '../core/model';
import type { Change, Session } from '../core/session';
import { ownCopy, paintOrder } from '../core/stack';
import {
  buildsOf, grown, headsAt, isLine, isTraced, onStage, opening, shownPart, stepBack, stepForward, tracePath, uncovered, type Build, type Cue, type Spot,
} from '../core/steps';
import { lacksLook, readLooks } from '../features/looks';
import { mayStartItself } from '../features/scripts';
import { hasMedia, MediaLayer, stopMedia } from '../view/media';
import { annotNode } from '../view/overlay';
import { loadGhosts, pendingLooks } from '../view/widgets';
import { h, icon, reportError, s } from './dom';

const MAX_PIXELS = 12_000_000;
const IDLE_MS = 2200;
let clips = 0;

/** One object with an effect, which can be shown part-way through it. */
class Actor {
  readonly el: SVGElement;
  private body = s('g');
  private whole: SVGElement;
  private clip = s('path');
  private clipId = `present-clip-${++clips}`;
  /** Draws the object as far as this. Only for what is drawn along its outline. */
  private trace: ((part: number) => SVGElement) | null = null;

  constructor(readonly cue: Cue, private vp: Viewport) {
    const a = cue.annot;
    this.whole = annotNode(a);
    this.el = s('g', { class: a.kind === 'highlight' || a.marker ? 'highlighter' : null }, s('clipPath', { id: this.clipId }, this.clip), this.body);
    if (cue.anim.effect === 'draw' && isTraced(a) && a.width > 0) this.prepareTrace();
  }

  private prepareTrace() {
    // The look read from the file is a picture, so the outline comes from what is known about the object.
    const { restacked: _r, drawn: _d, ...a } = this.cue.annot, outline = shapeOf(a).stroke;
    const node = annotNode(a), line = node.querySelector('path[fill="none"]:not(.hit-band)');
    if (!outline.length || !line) return;
    node.querySelector('.hit-band')?.remove();
    const fill = node.querySelector('path:not([fill="none"])'), words = [...node.querySelectorAll('text')], cut = tracePath(outline), heads = headsAt(a);
    this.trace = part => {
      const drawn = cut(part), late = String(Math.max(0, (part - 0.6) / 0.4));
      line.setAttribute('d', segsToSvg(drawn));
      if (isLine(a)) fill?.setAttribute('d', segsToSvg(heads(drawn))); else fill?.setAttribute('fill-opacity', late);
      for (const w of words) w.setAttribute('opacity', late);
      return node;
    };
  }

  show(part: number) {
    const { body, cue: { annot, anim } } = this;
    this.el.style.display = part > 0 ? '' : 'none';
    for (const k of ['opacity', 'transform', 'clip-path']) body.removeAttribute(k);
    const node = part < 1 && this.trace ? this.trace(part) : this.whole;
    if (body.firstChild !== node) body.replaceChildren(node);
    if (part <= 0 || part >= 1 || node !== this.whole) return;
    if (anim.effect === 'fade') body.setAttribute('opacity', String(part));
    else if (anim.effect === 'grow') body.setAttribute('transform', `matrix(${grown(annot, part, this.vp.m).join(' ')})`);
    else {
      this.clip.setAttribute('d', uncovered(annot, part, this.vp.m).map(([x0, y0, x1, y1]) => `M${x0} ${y0}H${x1}V${y1}H${x0}Z`).join(''));
      body.setAttribute('clip-path', `url(#${this.clipId})`);
    }
  }
}

interface Slide { media?: MediaLayer | null; el: HTMLElement; canvas: HTMLCanvasElement | null; builds: Build[]; actors: Actor[][]; key: string; annots: PageRef['annots'] }

/** Changes whenever the page itself has to be drawn again. Its annotations are compared separately. */
const pageKey = (p: PageRef) => JSON.stringify([p.source, p.index, p.view, p.crop, p.baseRotate, p.rotate]);

/**
 * Draws with these existing annotations left out. The engine reads its list at the moment drawing starts, so
 * the list is put back straight after and the window behind never notices.
 */
function without<T>(session: Session, page: PageRef, ids: string[], draw: () => T): T {
  const src = page.source ? session.sources.get(page.source) : null;
  if (!src || !ids.length) return draw();
  const storage = src.pdf.annotationStorage as unknown as { getRawValue(k: string): object | undefined; setValue(k: string, v: object): void; remove(k: string): void };
  const before = ids.map(id => { const v = storage.getRawValue(id); return v && { noView: false, ...v }; });
  for (const id of ids) storage.setValue(id, { noView: true });
  try { return draw(); } finally { ids.forEach((id, i) => { const v = before[i]; if (v) storage.setValue(id, v); else storage.remove(id); }); }
}

async function makeSlide(session: Session, page: PageRef, room: { w: number; h: number }): Promise<Slide> {
  const sheet: PDFPageProxy | null = await session.pdfPage(page);
  if (sheet && !page.ghostsLoaded) await loadGhosts(session, page, sheet);
  await Promise.all(pendingLooks);
  const { annots } = page, key = pageKey(page), builds = buildsOf(annots);
  // Objects already in the file are taken out of the engine's picture, so they can appear on their own.
  const cues = builds.flatMap(b => b.cues), existing = cues.filter(c => c.annot.ghost);
  const left = [...existing.map(c => c.annot), ...annots.filter(a => a.ghost && !onStage(a))].flatMap(a => a.importedFrom ?? []);
  await readLooks(session, page, existing.map(c => c.annot).filter(lacksLook));
  for (const c of existing) { const own = ownCopy(c.annot); c.annot = { ...own, restacked: own }; }

  const one = viewportFor(page, 1), scale = Math.min(room.w / one.width, room.h / one.height), vp = viewportFor(page, scale);
  const sharp = scale * Math.min(window.devicePixelRatio || 1, Math.sqrt(MAX_PIXELS / (vp.width * vp.height)), 8192 / Math.max(vp.width, vp.height));
  const target = viewportFor(page, sharp), canvas = h('canvas');
  canvas.width = Math.max(1, Math.round(target.width));
  canvas.height = Math.max(1, Math.round(target.height));
  const layers = page.source ? session.sources.get(page.source)?.ocg : undefined;
  await without(session, page, left, () => renderToCanvas(sheet, page, canvas, sharp, undefined, layers)).promise;

  const actors = builds.map(b => b.cues.map(c => new Actor(c, vp)));
  const acting = new Map(actors.flat().map(a => [a.cue.annot.id, a]));
  const nodes = paintOrder(annots).flatMap(a => acting.get(a.id)?.el ?? (a.ghost || !onStage(a) ? [] : annotNode(a)));
  const objects = s('g', { transform: `matrix(${vp.m.join(' ')})` }, ...nodes);
  const el = h('div', { class: 'present-page', style: { width: `${vp.width}px`, height: `${vp.height}px` } }, canvas, s('svg', { class: 'overlay', width: vp.width, height: vp.height }, objects));
  // Lessons and videos work here as they do on the page.
  const media = hasMedia(page) ? new MediaLayer(session, page) : null;
  if (media) { media.place(vp); el.append(media.el); }
  return { el, canvas, builds, actors, key, annots, media };
}

export interface PresentStatus {
  presenting: boolean; document_id?: string; page?: number; pages?: number;
  /** Clicks done on this page, of how many. */
  step?: number; steps?: number;
  /** Past the last page, on the closing screen. */
  ended?: boolean; full_screen?: boolean;
}

class Presentation {
  private spot: Spot = { page: 0, shown: 0 };
  private slide: Slide | null = null;
  private slides = new Map<string, Promise<Slide>>();
  private ended = false;
  private closed = false;
  private wasFull = false;
  private frame = 0;
  private timer = 0;
  private resizeTimer = 0;
  private typed = '';
  private wheel = 0;
  private pointer = '';
  /** One thing at a time and in order, so quick presses are never lost while a page is being drawn. */
  private queue: Promise<unknown> = Promise.resolve();
  private lock: { release(): Promise<void> } | null = null;
  private off: () => void;
  private previous = document.activeElement as HTMLElement | null;
  private stage = h('div', { class: 'present-stage' });
  private counter = h('span', { class: 'present-count', role: 'status' });
  private bar = h('div', { class: 'present-bar', role: 'toolbar', 'aria-label': 'Presentation' },
    this.button('chevLeft', 'Back (← or right-click)', () => this.previousStep()), this.counter,
    this.button('chevRight', 'Next (→, Space or click)', () => this.next()),
    this.button('moon', 'Black screen (B)', () => this.black()),
    this.button('fullscreen', 'Full screen on or off (F)', () => this.toggleFull()),
    this.button('close', 'Stop presenting (Escape)', () => this.stop()));
  readonly el = h('div', { class: 'present', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Presentation', tabindex: -1 }, this.stage,
    h('div', { class: 'present-end' }, h('strong', null, 'End of the presentation'), h('span', null, 'Click to go back to your document')), this.bar);

  constructor(private app: App, readonly session: Session) {
    this.off = session.on(c => this.changed(c));
    this.el.addEventListener('click', e => { if (!this.bar.contains(e.target as Node)) this.run(() => this.next()); });
    this.el.addEventListener('contextmenu', e => { e.preventDefault(); if (!this.bar.contains(e.target as Node)) this.run(() => this.previousStep()); });
    this.el.addEventListener('pointermove', e => { const at = `${e.clientX},${e.clientY}`; if (at !== this.pointer) this.wake(); this.pointer = at; });
    this.el.addEventListener('wheel', e => { e.preventDefault(); this.turn(e); }, { passive: false });
    window.addEventListener('keydown', this.key, true);
    window.addEventListener('resize', this.resized);
    document.addEventListener('fullscreenchange', this.fullChanged);
    document.body.append(this.el);
    this.el.focus({ preventScroll: true });
    // Asked for at once, because the browser only allows it right after a click or a key.
    void this.toggleFull();
    navigator.wakeLock?.request('screen').then(l => { if (this.closed) void l.release(); else this.lock = l; }).catch(() => { /* The screen may dim, as usual. */ });
    this.wake();
  }

  private button(ic: string, title: string, run: () => unknown) {
    return h('button', { class: 'icon-btn', title, 'aria-label': title, onclick: () => this.run(run) }, icon(ic, 18));
  }

  private run(job: () => unknown) { void this.do(job).catch(err => reportError('Presenting', err)); }

  /** Runs after everything asked for before it. */
  do<T>(job: () => T | Promise<T>): Promise<T | undefined> {
    const next = this.queue.then(() => (this.closed ? undefined : job()));
    this.queue = next.catch(() => {});
    return next;
  }

  // ---- Moving through it ----

  async open(index: number) { await this.show({ page: index, shown: 0 }, true); }

  async next() {
    if (this.lit()) return;
    if (this.ended) { await this.stop(); return; }
    const to = stepForward(this.spot, this.slide?.builds ?? [], this.session.pages.length);
    // Before the page is left, the lessons on it are gone through.
    if ((!to || to.page !== this.spot.page) && this.slide?.media?.advance(1)) return;
    if (!to) this.setEnded(true);
    else if (to.page !== this.spot.page) await this.show(to, true);
    else { this.spot = to; this.play(to.shown - 1); }
  }

  async previousStep() {
    if (this.lit()) return;
    if (this.ended) { this.setEnded(false); return; }
    if (this.spot.shown === (this.slide?.builds.length ?? 0) && this.slide?.media?.advance(-1)) return;
    const to = stepBack(this.spot, this.slide?.builds ?? []);
    if (to.page !== this.spot.page) await this.show(to, false);
    else { this.spot = to; this.paint(); }
  }

  /** Counts from 0. With a step, the page shows as it is after that many clicks. */
  async go(page: number, step?: number) {
    this.el.classList.remove('dark');
    if (step === undefined) { await this.show({ page, shown: 0 }, true); return; }
    await this.show({ page, shown: Infinity }, false);
    this.spot.shown = Math.min(this.spot.shown, step + opening(this.slide!.builds));
    this.paint();
  }

  private async show(spot: Spot, arriving: boolean) {
    const { pages } = this.session;
    if (!pages.length || !this.app.sessions.includes(this.session)) { await this.stop(); return; }
    const index = Math.max(0, Math.min(pages.length - 1, spot.page)), page = pages[index];
    const slide = await this.slideFor(page);
    if (this.closed) return;
    const first = opening(slide.builds), film = page.annots.find(a => a.media?.autoplay);
    if (this.slide !== slide) {
      this.slide?.media?.stop();
      if (film && slide.media) void mayStartItself(this.session, page, !!film.ghost).then(may => { if (may && !this.closed && this.slide === slide) slide.media!.autoplay(); });
    }
    this.slide = slide;
    this.spot = { page: index, shown: Math.min(slide.builds.length, Math.max(spot.shown, first)) };
    if (this.stage.firstChild !== slide.el) this.stage.replaceChildren(slide.el);
    this.setEnded(false);
    if (arriving && first && spot.shown === 0) this.play(0); else this.paint();
    // The neighbours are kept ready, and everything further away gives its memory back.
    const near = [pages[index + 1], pages[index - 1]].filter(Boolean);
    for (const id of this.slides.keys()) if (id !== page.id && !near.some(p => p.id === id)) this.drop(id);
    if (near[0]) void this.slideFor(near[0]).catch(() => { /* Reported when it is shown. */ });
  }

  private async slideFor(page: PageRef): Promise<Slide> {
    for (;;) {
      let made = this.slides.get(page.id);
      if (!made) {
        made = makeSlide(this.session, page, { w: this.el.clientWidth, h: this.el.clientHeight }).catch((err): Slide => {
          console.error('Presenting a page', err);
          return { el: h('div', { class: 'present-failed' }, 'This page could not be drawn.'), canvas: null, builds: [], actors: [], key: pageKey(page), annots: page.annots };
        });
        this.slides.set(page.id, made);
      }
      const slide = await made;
      if (this.closed || (slide.annots === page.annots && slide.key === pageKey(page))) return slide;
      if (this.slides.get(page.id) === made) this.drop(page.id);
    }
  }

  private drop(id: string) {
    const made = this.slides.get(id);
    this.slides.delete(id);
    void made?.then(({ canvas, media }) => { media?.dispose(); if (canvas) canvas.width = canvas.height = 0; });
  }

  /** Everything as it is after the clicks so far. */
  private paint() {
    cancelAnimationFrame(this.frame);
    this.slide?.actors.forEach((list, i) => { for (const a of list) a.show(i < this.spot.shown ? 1 : 0); });
    this.count();
  }

  private play(index: number) {
    this.paint();
    const actors = this.slide!.actors[index], { ms } = this.slide!.builds[index];
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const start = performance.now();
    const tick = () => {
      const elapsed = performance.now() - start;
      for (const a of actors) a.show(shownPart(a.cue, elapsed));
      if (elapsed < ms) this.frame = requestAnimationFrame(tick);
    };
    tick();
  }

  private setEnded(on: boolean) { this.ended = on; this.el.classList.toggle('ended', on); this.count(); }

  private count() {
    const { page, pages, step, steps } = this.status();
    this.counter.textContent = this.ended ? 'End' : `${page} / ${pages}${steps ? ` · ${step} of ${steps}` : ''}`;
  }

  private black() { this.el.classList.toggle('dark'); }
  /** On a black screen, the first press only brings the page back. */
  private lit() { const dark = this.el.classList.contains('dark'); this.el.classList.remove('dark'); return dark; }

  status(): PresentStatus {
    const builds = this.slide?.builds ?? [], first = opening(builds);
    return {
      presenting: true, document_id: this.session.id, page: this.spot.page + 1, pages: this.session.pages.length,
      step: Math.max(0, this.spot.shown - first), steps: builds.length - first, ended: this.ended, full_screen: document.fullscreenElement === this.el,
    };
  }

  // ---- What happens around it ----

  /** An edit made meanwhile, by an agent for example, shows straight away. */
  private changed(c: Change) {
    const now = this.session.pages[this.spot.page];
    if (!this.slide || (c.kind !== 'structure' && !(c.kind === 'annots' && now && c.pageIds?.includes(now.id)))) return;
    if (c.kind === 'annots' && this.slide.annots === now.annots) return;
    this.run(() => this.refresh());
  }

  private async refresh() { if (this.slide) { const { ended } = this; await this.show({ ...this.spot }, false); if (ended && !this.closed) this.setEnded(true); } }

  private resized = () => {
    clearTimeout(this.resizeTimer);
    this.resizeTimer = window.setTimeout(() => this.run(async () => { for (const id of [...this.slides.keys()]) this.drop(id); await this.refresh(); }), 80);
  };

  private async toggleFull() {
    try {
      if (document.fullscreenElement === this.el) { this.wasFull = false; await document.exitFullscreen(); }
      else await this.el.requestFullscreen({ navigationUI: 'hide' });
    } catch { /* It then fills the window instead. */ }
  }

  /** Escape in full screen is handled by the browser, which only says that full screen has ended. */
  private fullChanged = () => {
    const full = document.fullscreenElement === this.el;
    if (this.wasFull && !full) void this.stop();
    this.wasFull = full;
  };

  private wake() {
    this.el.classList.remove('idle');
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.el.classList.add('idle'), IDLE_MS);
  }

  /** One notch of a wheel, or a clear swipe on a touchpad, is one step. */
  private turn(e: WheelEvent) {
    const now = performance.now();
    if (now < this.wheel || Math.abs(e.deltaY) < 12) return;
    this.wheel = now + 260;
    this.run(() => (e.deltaY > 0 ? this.next() : this.previousStep()));
  }

  /** Keys are matched by their place on the keyboard, so they work with an Arabic layout too. */
  private key = (e: KeyboardEvent) => {
    e.stopPropagation();
    if (e.ctrlKey || e.altKey || e.metaKey || ['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return;
    const focused = document.activeElement, buttons = [...this.bar.querySelectorAll('button')], at = buttons.indexOf(focused as HTMLButtonElement);
    if (at >= 0 && (e.code === 'Space' || e.key === 'Enter')) return;
    e.preventDefault();
    if (e.key === 'Tab') { this.wake(); buttons[(at + (e.shiftKey ? -1 : 1) + buttons.length) % buttons.length].focus(); return; }
    if (e.repeat) return;
    const digit = /^(?:Digit|Numpad)(\d)$/.exec(e.code)?.[1];
    if (digit) { this.typed = (this.typed + digit).slice(-5); return; }
    const typed = +this.typed;
    this.typed = '';
    if (e.key === 'Enter' && typed) { this.run(() => this.go(typed - 1)); return; }
    switch (e.code) {
      case 'Space': this.run(() => (e.shiftKey ? this.previousStep() : this.next())); return;
      case 'ArrowRight': case 'ArrowDown': case 'PageDown': case 'Enter': case 'NumpadEnter': case 'KeyN': this.run(() => this.next()); return;
      case 'ArrowLeft': case 'ArrowUp': case 'PageUp': case 'Backspace': case 'KeyP': this.run(() => this.previousStep()); return;
      case 'Home': this.run(() => this.go(0)); return;
      case 'End': this.run(() => this.go(this.session.pages.length - 1)); return;
      case 'KeyB': case 'Period': this.black(); return;
      case 'KeyF': void this.toggleFull(); return;
      case 'Escape': case 'F11': void this.stop();
    }
  };

  async stop() {
    if (this.closed) return;
    this.closed = true;
    if (current === this) current = null;
    this.off();
    window.removeEventListener('keydown', this.key, true);
    window.removeEventListener('resize', this.resized);
    document.removeEventListener('fullscreenchange', this.fullChanged);
    cancelAnimationFrame(this.frame);
    clearTimeout(this.timer);
    clearTimeout(this.resizeTimer);
    for (const id of [...this.slides.keys()]) this.drop(id);
    void this.lock?.release().catch(() => {});
    if (document.fullscreenElement === this.el) await document.exitFullscreen().catch(() => {});
    this.el.remove();
    if (this.app.session === this.session) this.app.viewer.goTo(this.spot.page);
    this.app.syncReading();
    this.previous?.focus?.({ preventScroll: true });
  }
}

let current: Presentation | null = null;

/** Whether a presentation is covering the pages. */
export const presenting = () => !!current;

/** Presents the open document full screen from a page, counted from 0. The page on screen when not said. */
export async function present(app: App, page = app.viewer.current): Promise<void> {
  const { session } = app;
  if (!session?.pages.length) return;
  if (current && current.session !== session) await current.stop();
  if (current) { const now = current; await now.do(() => now.go(page)); return; }
  const now = current = new Presentation(app, session);
  app.syncReading();
  await now.do(async () => { app.stopReading(); stopMedia(); await app.tools.settle(); await now.open(page); });
}

/** The same controls for the connector. Pages and steps count from 1, and every answer says where it is now. */
export function presentControl(app: App) {
  const status = (): PresentStatus => current?.status() ?? { presenting: false };
  const moving = async (move: (p: Presentation) => Promise<void>): Promise<PresentStatus> => {
    const now = current;
    if (!now) throw new Error('Nothing is being presented. Start the presentation first.');
    await now.do(() => move(now));
    return status();
  };
  const index = (page: number, session: Session | null) => {
    const pages = session?.pages.length ?? 0;
    if (!Number.isInteger(page) || page < 1 || page > pages) throw new Error(pages ? `page must be from 1 to ${pages}.` : 'No document is open.');
    return page - 1;
  };
  return {
    status: async () => status(),
    start: async (page?: number) => { await present(app, page === undefined ? undefined : index(page, app.session)); return status(); },
    next: () => moving(p => p.next()),
    previous: () => moving(p => p.previousStep()),
    go: (page: number, step?: number) => moving(async p => {
      if (step !== undefined && (!Number.isInteger(step) || step < 0)) throw new Error('step must be 0 or more.');
      await p.go(index(page, p.session), step);
    }),
    stop: async () => { await current?.stop(); return status(); },
  };
}
