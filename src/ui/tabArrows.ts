// The two arrows left of the open files. They slide the tab strip along to show files that do not fit.
// The open file never changes, and there are no arrows while every file fits.

import { h, icon } from './dom';

export class TabArrows {
  readonly el: HTMLElement;
  private back: HTMLButtonElement;
  private next: HTMLButtonElement;
  /** The open file, and whether its tab is in sight. The reader may slide it away, and then it is left there. */
  private open: string | undefined;
  private inSight = true;

  constructor(private tabs: HTMLElement, side = '') {
    const arrow = (step: -1 | 1, ic: string, label: string) => h('button', {
      class: 'icon-btn tab-arrow', disabled: true, 'aria-label': `${label}${side}`, title: `${label}. The open file stays open`,
      // Most of a strip at a time, so a file cut off at the edge is whole after the slide.
      onclick: () => this.tabs.scrollBy({ left: step * this.tabs.clientWidth * 0.8, behavior: 'smooth' }),
      // A tab held over an arrow slides the strip, so it can be dropped beside a file that was hidden.
      ondragover: (e: DragEvent) => {
        if (!e.dataTransfer?.types.includes('application/x-pdfy-tab')) return;
        e.preventDefault(); this.tabs.scrollLeft += step * 16;
      },
    }, icon(ic, 16)) as HTMLButtonElement;
    this.back = arrow(-1, 'chevLeft', 'Show the files to the left');
    this.next = arrow(1, 'chevRight', 'Show the files to the right');
    this.el = h('div', { class: 'tab-arrows', role: 'group', hidden: true, 'aria-label': `Slide the open files${side}` }, this.back, this.next);
    tabs.addEventListener('scroll', () => this.sync(), { passive: true });
    new ResizeObserver(() => this.settle()).observe(tabs);
  }

  /** After the tabs are drawn again or the strip changes size: a newly opened file is brought into sight, and one that was in sight stays there. */
  settle(open = this.open) {
    const keep = this.inSight || open !== this.open;
    this.sync();
    if (keep) this.reveal(open);
  }

  reveal(open: string | undefined) {
    this.open = open;
    this.tab()?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    this.sync();
  }

  /** Shows the arrows only when files are hidden, and turns one off at its end of the strip. */
  private sync() {
    const { tabs, el } = this;
    // The room there would be without the arrows, so that showing them never changes the answer. The pixel
    // either way keeps rounding on scaled screens from switching them on and off.
    const room = tabs.getBoundingClientRect().right - (el.hidden ? tabs : el).getBoundingClientRect().left;
    el.hidden = tabs.scrollWidth <= room + (el.hidden ? 1 : -1);
    this.back.disabled = tabs.scrollLeft <= 1;
    this.next.disabled = tabs.scrollLeft >= tabs.scrollWidth - tabs.clientWidth - 1;
    const strip = tabs.getBoundingClientRect(), tab = this.tab()?.getBoundingClientRect();
    this.inSight = !tab || (tab.left >= strip.left - 1 && tab.right <= strip.right + 1);
  }

  private tab() { return this.open ? this.tabs.querySelector<HTMLElement>(`[data-session-id="${CSS.escape(this.open)}"]`) : null; }
}
