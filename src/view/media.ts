// Videos and lessons in their place on a page. One layer per page shown, in the viewer and while presenting.
// Everything is sized from the page, so it grows and shrinks with the zoom. In Edit they only show, so that
// they can be chosen, moved and resized like other objects. A lesson's own buttons still work there with Pan.

import { drawLesson, lessonSize, type Lesson, type Pictures } from '../core/lesson';
import { pointsBounds, toScreen, type Annot, type PageRef, type Viewport } from '../core/model';
import type { Session } from '../core/session';
import { closePictures, lessonOf, lessonPictures, pinnedBlob } from '../features/media';
import { h, icon, toast } from '../ui/dom';

const MAX_PIXELS = 8_000_000;

interface Part {
  el: HTMLElement;
  annot: Annot;
  size(w: number, h: number): void;
  /** One step on or back. False when there is none, or when it is not a lesson. */
  advance?(dir: 1 | -1): boolean;
  stop(): void;
}

/** What plays now, on any page. Starting another one stops it. */
let playing: VideoPart | null = null;
export const stopMedia = () => playing?.stop();
/** Set by features/pageVideo.ts, which stops a video when its page is left. */
export const mediaHooks: { playing?(session: Session, page: PageRef, stop: () => void): void } = {};

/** Presses here are for the video or lesson, not for the page under it. The wheel still scrolls the page. */
function keepPresses(el: HTMLElement) {
  el.addEventListener('pointerdown', e => { if (e.button === 0) e.stopPropagation(); });
  el.addEventListener('dblclick', e => e.stopPropagation());
}

// ---- Lessons ----

/** The step each lesson is at, kept while its document is open, also when its page is scrolled away. */
const steps = new WeakMap<Session, Map<string, number>>();
const stepsOf = (session: Session) => { let m = steps.get(session); if (!m) steps.set(session, m = new Map()); return m; };

class LessonPart implements Part {
  private canvas = h('canvas', { 'aria-hidden': 'true' });
  private said = h('p', { class: 'media-said', 'aria-live': 'polite' });
  private restart = this.button('lessonRestart', 'Restart', () => this.go(1));
  private back = this.button('chevLeft', 'Back', () => this.go(this.step - 1));
  private next = this.button('chevRight', 'Next', () => this.go(this.step + 1));
  readonly el = h('section', { class: 'media-part media-lesson', tabindex: 0, 'aria-label': 'Interactive lesson' }, this.canvas, this.said, h('div', { class: 'media-steps' }, this.restart, this.back, this.next));
  private lesson: Lesson | null = null;
  private pictures: Pictures = new Map();
  private step = 1;
  private frame = 0;
  private w = 0;
  private ht = 0;
  private gone = false;

  constructor(private session: Session, page: PageRef, public annot: Annot) {
    keepPresses(this.el);
    this.el.addEventListener('click', e => { e.stopPropagation(); this.go(this.step + 1); });
    this.el.addEventListener('keydown', e => {
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      const press = e.key === 'Enter' || e.key === ' ', dir = press || e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' || e.key === 'Backspace' ? -1 : 0;
      if (!dir && e.key !== 'Home') return;
      e.stopPropagation();
      if (press && e.target !== this.el) return; // The button in use does it.
      e.preventDefault();
      this.go(dir ? this.step + dir : 1);
    });
    void this.load(page);
  }

  private button(ic: string, label: string, run: () => void) {
    return h('button', { class: 'media-step', type: 'button', title: label, 'aria-label': label, disabled: true, onclick: (e: Event) => { e.stopPropagation(); run(); } }, icon(ic, 24));
  }

  private async load(page: PageRef) {
    try {
      const lesson = await lessonOf(this.session, page, this.annot);
      if (this.gone) return;
      this.pictures = await lessonPictures(lesson);
      if (this.gone) { closePictures(this.pictures); return; }
      this.lesson = lesson;
      this.el.setAttribute('aria-label', `Interactive lesson: ${lesson.title}. Press Enter or click for the next step.`);
      this.step = Math.min(lesson.steps.length, stepsOf(this.session).get(this.annot.id) ?? 1);
      this.show();
    } catch (err) {
      console.warn('Lesson', err);
      this.said.textContent = String((err as Error).message ?? err);
      this.el.classList.add('failed');
    }
  }

  private go(to: number) {
    const { lesson } = this;
    if (!lesson || to < 1 || to > lesson.steps.length || to === this.step) return false;
    const forward = to === this.step + 1;
    this.step = to;
    stepsOf(this.session).set(this.annot.id, to);
    this.show(forward && !matchMedia('(prefers-reduced-motion: reduce)').matches);
    return true;
  }
  advance(dir: 1 | -1) { return this.go(this.step + dir); }

  private show(moving = false) {
    const { lesson } = this;
    if (!lesson) return;
    const { title, caption } = lesson.steps[this.step - 1];
    this.said.textContent = [title, caption].filter(Boolean).join('. ');
    this.el.dataset.step = String(this.step);
    this.restart.disabled = this.back.disabled = this.step === 1;
    this.next.disabled = this.step === lesson.steps.length;
    cancelAnimationFrame(this.frame);
    if (!moving || !lesson.ms) { this.draw(1); return; }
    const start = performance.now();
    const tick = () => {
      const part = Math.min(1, (performance.now() - start) / lesson.ms);
      this.draw(part);
      if (part < 1) this.frame = requestAnimationFrame(tick);
    };
    tick();
  }

  private draw(part: number) {
    const { lesson, canvas, w, ht } = this;
    if (!lesson || w < 1 || ht < 1) return;
    const sharp = Math.min(window.devicePixelRatio || 1, Math.sqrt(MAX_PIXELS / (w * ht))), pw = Math.max(1, Math.round(w * sharp)), ph = Math.max(1, Math.round(ht * sharp));
    if (canvas.width !== pw || canvas.height !== ph) { canvas.width = pw; canvas.height = ph; }
    const ctx = canvas.getContext('2d'), size = lessonSize(lesson), k = Math.min(pw / size.w, ph / size.h);
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = lesson.background;
    ctx.fillRect(0, 0, pw, ph);
    ctx.setTransform(k, 0, 0, k, (pw - size.w * k) / 2, (ph - size.h * k) / 2);
    drawLesson(ctx, lesson, this.step, part, this.pictures);
    // The controls sit at the right end of the caption, in the lesson's own units.
    this.el.style.setProperty('--unit', `${k / sharp}px`);
    this.el.style.setProperty('--caption', `${lesson.caption_height}`);
    this.el.style.setProperty('--edge-x', `${(pw - size.w * k) / 2 / sharp}px`);
    this.el.style.setProperty('--edge-y', `${(ph - size.h * k) / 2 / sharp}px`);
  }

  size(w: number, ht: number) { if (w !== this.w || ht !== this.ht) { this.w = w; this.ht = ht; cancelAnimationFrame(this.frame); this.draw(1); } }
  /** Its page is out of reach. A sharp drawing takes up to 32 MB, so that is given back at once. */
  stop() {
    this.gone = true;
    this.lesson = null;
    cancelAnimationFrame(this.frame);
    this.canvas.width = this.canvas.height = 0;
    closePictures(this.pictures);
  }
}

// ---- Videos ----

class VideoPart implements Part {
  private start = h('button', { class: 'media-play', type: 'button', title: 'Play', 'aria-label': 'Play the video', onclick: (e: Event) => { e.stopPropagation(); void this.play(false); } }, h('span', null, icon('play', 34)));
  private fill = h('button', { class: 'media-fill', type: 'button', onclick: (e: Event) => { e.stopPropagation(); this.setFull(!this.full); } }, icon('fullscreen', 16));
  readonly el = h('div', { class: 'media-part media-video', role: 'group' }, this.start);
  private video: HTMLVideoElement | null = null;
  private url = '';
  private run = 0;
  full = false;

  constructor(private session: Session, private page: PageRef, public annot: Annot, private changed: () => void) {
    keepPresses(this.el);
    this.el.setAttribute('aria-label', `Video: ${annot.attachment!.name}`);
    this.el.addEventListener('click', e => e.stopPropagation());
    // Keys such as Space and the arrows are for the player while it is in use.
    this.el.addEventListener('keydown', e => { if (e.key !== 'Escape' && !e.ctrlKey) e.stopPropagation(); });
  }

  /** silent: it starts by itself, without sound. Its own controls bring the sound. */
  async play(silent: boolean) {
    if (this.video) { await this.video.play().catch(() => {}); return; }
    const run = ++this.run, options = this.annot.media!;
    this.el.classList.add('loading');
    const blob = await pinnedBlob(this.session, this.page, this.annot).catch(() => null);
    if (run !== this.run) return;
    this.el.classList.remove('loading');
    if (!blob) { if (!silent) toast('This video could not be read from the PDF.', 'error'); return; }
    if (playing !== this) playing?.stop();
    playing = this;
    this.url = URL.createObjectURL(blob);
    const video = this.video = h('video', { controls: true, playsInline: true, muted: silent, loop: !!options.loop, src: this.url });
    video.addEventListener('ended', () => this.setFull(false));
    video.addEventListener('error', () => { if (this.video !== video) return; this.stop(); if (!silent) toast('This video could not be played here. An MP4 or WebM copy of it may work.', 'error'); });
    this.start.hidden = true;
    this.el.append(video, this.fill);
    this.setFull(!!options.full);
    mediaHooks.playing?.(this.session, this.page, () => this.stop());
    await video.play().catch(err => {
      if ((err as Error).name !== 'NotAllowedError' || this.video !== video) return;
      video.muted = true;
      return video.play();
    }).catch(() => { /* It can still be started by hand. */ });
  }

  private setFull(on: boolean) {
    this.full = on;
    const label = on ? 'Back to its place' : 'Fill the page';
    this.fill.title = label;
    this.fill.setAttribute('aria-label', label);
    this.changed();
  }

  size() { /* The player fills its box by itself. */ }
  stop() {
    this.run++;
    if (playing === this) playing = null;
    this.el.classList.remove('loading');
    const { video } = this;
    if (!video) return;
    this.video = null;
    video.pause();
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(this.url);
    video.remove();
    this.fill.remove();
    this.start.hidden = false;
    this.setFull(false);
  }
}

// ---- The layer ----

export const hasMedia = (page: PageRef) => page.annots.some(a => a.media && a.attachment && !a.hidden && !a.flat);

export class MediaLayer {
  readonly el = h('div', { class: 'page-media' });
  private parts = new Map<string, Part>();
  private vp: Viewport | null = null;

  constructor(private session: Session, private page: PageRef) {}

  /** Follows the page's objects and zoom. What stays keeps its step, and goes on playing. */
  place(vp: Viewport | null = this.vp) {
    if (!vp) return;
    this.vp = vp;
    const annots = this.page.annots.filter(a => a.media && a.attachment && !a.hidden && !a.flat), keep = new Set(annots.map(a => a.id));
    for (const [id, part] of this.parts) {
      const now = annots.find(a => a.id === id);
      // Another file, not just another place, makes it a new one.
      if (!keep.has(id) || now!.attachment!.blob !== part.annot.attachment!.blob || now!.attachment!.name !== part.annot.attachment!.name || now!.media!.kind !== part.annot.media!.kind) { this.drop(id); }
    }
    for (const a of annots) {
      let part = this.parts.get(a.id);
      if (!part) {
        part = a.media!.kind === 'lesson' ? new LessonPart(this.session, this.page, a) : new VideoPart(this.session, this.page, a, () => this.place());
        part.el.dataset.media = a.id;
        this.parts.set(a.id, part);
        this.el.append(part.el);
      }
      part.annot = a;
      const full = part instanceof VideoPart && part.full, [x0, y0, x1, y1] = full ? [0, 0, vp.width, vp.height] : pointsBounds([...toScreen(vp, a.rect[0], a.rect[1]), ...toScreen(vp, a.rect[2], a.rect[3])]);
      part.el.classList.toggle('full', full);
      Object.assign(part.el.style, { left: `${x0}px`, top: `${y0}px`, width: `${x1 - x0}px`, height: `${y1 - y0}px` });
      part.size(x1 - x0, y1 - y0);
    }
  }

  private drop(id: string) {
    const part = this.parts.get(id);
    this.parts.delete(id);
    part?.stop();
    part?.el.remove();
  }

  /** Starts the page's own video without sound, when it has one that should. */
  autoplay(): boolean {
    const part = [...this.parts.values()].find(p => p instanceof VideoPart && p.annot.media?.autoplay) as VideoPart | undefined;
    if (part) void part.play(true);
    return !!part;
  }

  /** Plays one of its videos, as a press of its Play does. */
  play(id: string) { const part = this.parts.get(id); if (part instanceof VideoPart) void part.play(false); }

  /** Takes the first lesson that has one a step on or back, for the keys and clicks of a presentation. */
  advance(dir: 1 | -1): boolean {
    const parts = [...this.parts.values()];
    return (dir > 0 ? parts : parts.reverse()).some(p => p.advance?.(dir));
  }

  stop() { for (const p of this.parts.values()) if (p instanceof VideoPart) p.stop(); }
  dispose() { for (const id of [...this.parts.keys()]) this.drop(id); this.el.remove(); }
}
