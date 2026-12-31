// The bar for changing what is chosen, or the tool in hand: where it sits, and what happens when it does not
// fit. What goes in it is decided in app.ts.

import { getSettings, type Settings } from '../core/settings';
import type { Tools } from '../view/tools';
import { clear, h, icon } from './dom';

export type BarPlace = Settings['styleBar'];

/** The places to choose from in Settings, the usual one first. */
export const BAR_PLACES: Record<BarPlace, { name: string; about: string }> = {
  title: { name: 'Title bar', about: 'In place of the file name, so it never covers the page' },
  tabs: { name: 'Below the tabs', about: 'In a strip of its own above the page' },
  bottom: { name: 'Bottom', about: 'In a strip of its own under the page' },
  floating: { name: 'Over the page', about: 'Floating at the top of the page' },
};
/** A place that was saved, or the usual one when it means nothing. */
export const barPlace = (saved: unknown): BarPlace => (typeof saved === 'string' && Object.hasOwn(BAR_PLACES, saved) ? saved as BarPlace : 'title');

/** Adds controls that belong together. A thin line sets them apart from what is before them. */
export function section(bar: HTMLElement, ...parts: (HTMLElement | null)[]) {
  const all = parts.filter(p => p !== null);
  if (bar.childElementCount) all[0]?.classList.add('group-start');
  bar.append(...all);
}

const shown = (n: number | null) => (n === null ? '' : String(Math.round(n * 100) / 100));

export interface NumberExtras {
  title?: string;
  /** A slider for the same number. It has a scale of its own, so that small numbers get more of it. */
  slider?: { el: HTMLInputElement; at: (to: number) => number; read: (at: number) => number };
  /** Draws the example beside the control. Null when the chosen objects differ. */
  sample?: (to: number | null) => void;
  /** Shows a number on the page that is not settled yet, and with null the page as it is. */
  show?: (to: number | null) => void;
}

/**
 * A number to type, with its unit. now is null when the chosen objects differ. What is typed is brought within
 * the limits, and nothing or nonsense puts back what was there. pick may answer what it became instead.
 * With live preview, the page follows until the number is settled, once: by letting go of the slider or the key,
 * by Enter, or by leaving the box. Escape puts everything back.
 */
export function numberField(name: string, unit: string, now: number | null, { min = -Infinity, max = Infinity, step = 1 }: { min?: number; max?: number; step?: number | 'any' }, pick: (to: number) => number | null | void, { title = name, slider, sample, show }: NumberExtras = {}) {
  const box = h('input', { type: 'number', step, value: shown(now), placeholder: 'Mixed', 'aria-label': name, title, ...(min === -Infinity ? {} : { min }), ...(max === Infinity ? {} : { max }) });
  /** Where the slider rests, to put it back exactly. */
  let rest = slider?.el.value ?? '';
  let moving = false, held: 'key' | 'pointer' | null = null, waiting: HTMLInputElement | null = null, refused = false;
  const live = () => !!show && getSettings().livePreview;
  const read = (from: HTMLInputElement) => (from === box ? parseFloat(box.value) : slider!.read(+from.value));

  const back = () => {
    moving = false;
    waiting = null;
    box.value = shown(now);
    if (slider) slider.el.value = rest;
    sample?.(now);
    show?.(null);
  };
  const settle = (from: HTMLInputElement) => {
    const to = read(from);
    if (!Number.isFinite(to)) { back(); return; }
    moving = false;
    waiting = null;
    now = Math.min(max, Math.max(min, to));
    const became = pick(now);
    if (became !== undefined) now = became;
    box.value = shown(now);
    if (slider && now !== null) {
      if (from === box) slider.el.value = String(slider.at(now));
      rest = slider.el.value;
    }
    sample?.(now);
  };
  const letGo = () => { held = null; if (waiting) settle(waiting); };

  for (const control of slider ? [box, slider.el] : [box]) {
    control.addEventListener('input', () => {
      // Escape was pressed while the slider is still being dragged.
      if (refused) { back(); return; }
      const to = read(control);
      if (to >= min && to <= max) {
        if (control !== box) box.value = shown(to);
        else if (slider) slider.el.value = String(slider.at(to));
        sample?.(to);
      }
      if (!live()) return;
      moving = true;
      if (to >= min && to <= max) show!(to);
      else if (Number.isNaN(to)) { sample?.(now); show!(null); }
    });
    // A key or an arrow of the box that is held down changes the number many times, but is one step to undo.
    control.addEventListener('change', () => { if (refused) back(); else if (held && live()) waiting = control; else settle(control); });
    control.addEventListener('pointerdown', () => {
      held = 'pointer';
      refused = false;
      const up = () => { for (const type of ['pointerup', 'pointercancel']) window.removeEventListener(type, up, true); letGo(); };
      for (const type of ['pointerup', 'pointercancel']) window.addEventListener(type, up, true);
    });
    control.addEventListener('keydown', e => {
      if (e.key === 'Escape') {
        if (!moving) return;
        e.preventDefault();
        e.stopPropagation();
        refused = held === 'pointer';
        back();
      } else if (/^(Arrow|Page|Home|End)/.test(e.key) && held !== 'pointer') { held = 'key'; refused = false; }
    });
    control.addEventListener('keyup', () => { if (held === 'key') letGo(); });
    // A number typed and then typed back has nothing to settle.
    control.addEventListener('blur', () => { if (held === 'pointer') return; letGo(); if (moving) back(); });
  }
  return { box, el: h('span', { class: 'num' }, box, h('span', { class: 'num-unit', 'aria-hidden': 'true' }, unit)) };
}

export class SelectionBar {
  readonly el = h('div', { class: 'style-bar quiet', role: 'group', 'aria-label': 'Style' });
  /** What does not fit, shown under More. It stays inside the bar, so the keyboard being in it counts as being in the bar. */
  private rest = h('div', { class: 'popover style-rest', role: 'group', 'aria-label': 'More formatting', hidden: true });
  private more: HTMLButtonElement = h('button', {
    class: 'btn small style-more', title: 'More formatting', 'aria-label': 'More formatting', 'aria-haspopup': 'true', 'aria-expanded': 'false', hidden: true,
    onclick: () => { if (this.rest.hidden) this.open(); else this.close(); },
  }, icon('more', 14));
  /** Fits the bar again when there is more or less room, or when it shows again after something covered it. Not when only its own controls change. */
  private observer = new ResizeObserver(() => {
    const room = `${this.host?.clientWidth} ${this.el.clientWidth > 0}`;
    if (room !== this.room) { this.room = room; this.fit(); }
  });
  private room = '';
  private host: HTMLElement | null = null;
  private place: BarPlace = 'title';

  constructor() {
    document.addEventListener('pointerdown', e => {
      // The colour picker and the menus opened from here are outside it, but still part of it.
      if (!this.rest.hidden && !this.rest.contains(e.target as Node) && !this.more.contains(e.target as Node) && !(e.target as Element).closest?.('.popover, .ctx-menu')) this.close();
    }, true);
    this.rest.addEventListener('keydown', e => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      this.close();
      this.more.focus();
    });
  }

  /** Whether there is anything to change now. */
  get quiet() { return this.el.classList.contains('quiet'); }
  /** What the bar shows, not counting More. */
  private get parts() { return ([...this.el.children] as HTMLElement[]).filter(c => c !== this.more && c !== this.rest); }

  /** Puts the bar in its place. put adds it to the window, and is only called when it has to move. */
  dock(place: BarPlace, host: HTMLElement, put: () => void) {
    if (this.el.dataset.place === place && this.el.parentElement === host) return;
    this.place = place;
    this.host = host;
    this.el.dataset.place = place;
    put();
    this.observer.disconnect();
    this.observer.observe(host);
    this.observer.observe(this.el);
    this.fit();
  }

  /** Draws the bar again. While it is about the same objects, what was open under More stays open, and the control in use keeps the keyboard. */
  draw(same: boolean, fill: (bar: HTMLElement) => void) {
    const open = same && !this.rest.hidden, had = document.activeElement as HTMLButtonElement | null;
    // Not after a click in the bar itself: keys such as Delete are for the objects then.
    const at = same && had && ((open && this.rest.contains(had)) || had.matches?.(':focus-visible')) ? this.controls().indexOf(had) : -1;
    this.close();
    clear(this.rest);
    clear(this.el);
    fill(this.el);
    this.el.classList.toggle('quiet', !this.el.childElementCount);
    this.el.append(this.more, this.rest);
    this.fit();
    if (open && !this.more.hidden) this.open(false);
    // A picture's controls are the same ones each time.
    if (had && had !== document.activeElement && this.el.contains(had)) had.focus({ preventScroll: true });
    if (at < 0 || this.el.contains(document.activeElement)) return;
    const all = this.controls();
    // One that just did all it can, like Put it upright, leaves the keyboard to the one before it.
    (all[at]?.disabled ? all[at - 1] : all[at])?.focus({ preventScroll: true });
  }

  /** Everything to use in the bar and under More, in order. */
  private controls = () => [...this.el.querySelectorAll<HTMLButtonElement>('button, input, select')].filter(c => c !== this.more);

  /** Moves what does not fit under More, starting at the end. */
  fit() {
    for (const part of [...this.rest.children]) this.more.before(part);
    this.more.hidden = true;
    const full = () => this.el.scrollWidth > this.el.clientWidth + 1;
    if (!this.quiet && this.el.isConnected && full()) {
      this.more.hidden = false;
      const parts = this.parts;
      while (parts.length && full()) this.rest.prepend(parts.pop()!);
    }
    if (this.more.hidden) this.close();
    else if (!this.rest.hidden) this.settle();
  }

  private open(focus = true) {
    this.rest.hidden = false;
    this.more.setAttribute('aria-expanded', 'true');
    this.settle();
    if (focus) this.controls().find(c => !c.disabled && this.rest.contains(c))?.focus();
  }

  private close() {
    this.rest.hidden = true;
    this.more.setAttribute('aria-expanded', 'false');
  }

  /** Under the button, or over it at the bottom of the window. */
  private settle() {
    const b = this.more.getBoundingClientRect(), p = this.rest.getBoundingClientRect();
    this.rest.style.left = `${Math.max(6, Math.min(b.right - p.width, innerWidth - p.width - 6))}px`;
    this.rest.style.top = `${b.bottom + 6 + p.height < innerHeight - 6 ? b.bottom + 6 : Math.max(6, b.top - p.height - 6)}px`;
  }
}

/** The angle of what is chosen, clockwise: any angle, decimals too, with a button to put it upright. Null when nothing chosen can be turned. */
export function angleControl(tools: Tools): HTMLElement | null {
  const angle = tools.angle();
  if (!angle) return null;
  const upright = h('button', { class: 'icon-btn small', title: 'Put it upright', 'aria-label': 'Put it upright', disabled: angle.now === 0, onclick: () => tools.straightenUp() }, icon('upright', 16));
  // The bar is not drawn again while a number is typed in it, so this shows what the angle became, 370° as 10°.
  const { box, el } = numberField('Angle in degrees, clockwise', '°', angle.now, { step: 'any' }, to => {
    tools.turnTo(to);
    const now = tools.angle()?.now ?? null;
    upright.disabled = now === 0;
    return now;
  }, { title: 'Any angle in degrees, clockwise, such as 27 or 27.5. You can also drag the round handle over what is chosen', show: to => tools.showTurn(to) });
  box.classList.add('style-angle');
  return h('span', { class: 'style-turn' }, h('label', null, 'Angle', el), upright);
}
