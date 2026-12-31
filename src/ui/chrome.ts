// The top of the window, laid out the way Xodo does it:
//   1. a title bar with the logo and the window buttons (the Windows title bar is gone),
//   2. one toolbar row that changes with the mode: Read, Edit or Study,
//   3. the strip of open documents.
// Document tools that are not used every minute sit in one Actions menu, and its search box finds
// every tool, so everything is in one place instead of across many tabs. menus.ts says what goes where.

import { clear, h, icon, safe } from './dom';

export interface Cmd {
  /** Its name in a saved toolbar. Things only listed in a menu, such as the themes, have none. */
  id?: string;
  /** Shown under the icon and in menus. Also how the tests find a command. */
  label: string;
  /** A shorter name for under the toolbar icon. */
  short?: string;
  icon: string;
  title?: string;
  run?: () => unknown;
  /** True when the command only makes sense with a document open. */
  needsDoc?: boolean;
  /** Lights up when this returns true, for tools and switches. */
  on?: () => boolean;
  /** An on/off setting rather than a tool, shown differently so only the tool in hand looks chosen. */
  switch?: boolean;
  /** Greyed out when this returns true. */
  off?: () => boolean;
  /** The id of its keyboard shortcut, so the key can be shown beside it. */
  key?: string;
  /** Other names it was known by, so older habits and tests still find it. */
  aka?: string[];
  /** More words the Actions search finds it by. */
  find?: string;
  /** Stays on the toolbar in a narrow window, while the others move under More. */
  keep?: boolean;
  /** A drop-down of more commands instead of a single action. */
  menu?: () => MenuSpec;
}

/** grid: many short choices, laid out in rows across the whole menu. */
export interface MenuSection { name: string; items: Cmd[]; grid?: boolean }
/**
 * wide: sections side by side across a large menu. grouped: a compact menu with two columns of sections.
 * more: found by the search, but not listed.
 */
export interface MenuSpec { sections: MenuSection[]; more?: MenuSection[]; search?: boolean; wide?: boolean; grouped?: boolean }

export interface ChromeHooks {
  hasDoc(): boolean;
  keyFor(id: string): string;
  /** A right-click on a tool, on a toolbar or in a menu, which offers to put it on the toolbar or take it off. */
  arrange?(c: Cmd, x: number, y: number): void;
}

function onArrange(b: HTMLElement, c: Cmd, hooks: ChromeHooks) {
  if (c.id && hooks.arrange) b.addEventListener('contextmenu', e => { e.preventDefault(); e.stopPropagation(); hooks.arrange!(c, e.clientX, e.clientY); });
}

let openMenu: { close(refocus?: boolean): void; anchor: HTMLElement } | null = null;
export const closeDropdown = () => openMenu?.close();

/** One toolbar button: icon above a short label, like Xodo. */
export function toolButton(c: Cmd, hooks: ChromeHooks): HTMLButtonElement {
  const key = c.key ? hooks.keyFor(c.key) : '';
  const b = h('button', {
    class: `tb-btn${c.menu ? ' has-menu' : ''}`, 'data-label': c.label,
    title: `${c.title ?? c.label}${key ? ` (${key})` : ''}`, 'aria-label': c.label,
    onclick: safe(() => {
      if (c.menu) { showDropdown(b, c.menu(), hooks); return; }
      return c.run?.();
    }, c.label),
  }, icon(c.icon, 20), h('span', { class: 'tb-label' }, c.short ?? c.label, c.menu ? icon('chevDown', 10) : null)) as HTMLButtonElement;
  if (c.aka) b.dataset.aka = c.aka.join('|');
  onArrange(b, c, hooks);
  syncButton(b, c, hooks);
  return b;
}

export function syncButton(b: HTMLButtonElement, c: Cmd, hooks: ChromeHooks) {
  b.disabled = (!!c.needsDoc && !hooks.hasDoc()) || !!c.off?.();
  if (c.on && c.switch) {
    b.setAttribute('role', 'switch');
    b.setAttribute('aria-checked', String(c.on()));
  } else if (c.on) {
    const on = c.on();
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', String(on));
  }
}

/**
 * A toolbar row. Buttons that do not fit move into a "More" menu at the end, so nothing is ever cut
 * off on a small screen.
 */
export class ToolRow {
  readonly el = h('div', { class: 'tb-row', role: 'toolbar' });
  private items: { c: Cmd; b: HTMLButtonElement; fixed: boolean; group: string }[] = [];
  private overflowBtn: HTMLButtonElement;
  private observer: ResizeObserver;

  constructor(private hooks: ChromeHooks, label: string) {
    this.el.setAttribute('aria-label', label);
    this.overflowBtn = toolButton({ label: 'More', icon: 'more', title: 'More tools', menu: () => { const sections = this.hidden(); return { sections, grouped: sections.length > 1 }; } }, hooks);
    this.overflowBtn.classList.add('tb-overflow');
    this.observer = new ResizeObserver(() => this.fit());
    this.observer.observe(this.el);
  }

  /** left: the commands, in order, with '|' or the name of the next group between them. right: kept at the far end, and moved into More only when nothing else is left to move. */
  set(left: (Cmd | string)[], right: (Cmd | string)[] = []) {
    clear(this.el);
    this.items = [];
    const add = (list: (Cmd | string)[], into: HTMLElement, fixed: boolean) => {
      let group = 'More tools';
      for (const c of list) {
        if (typeof c === 'string') {
          if (c !== '|') group = c;
          into.append(h('span', { class: 'tb-sep', role: 'separator' }));
          continue;
        }
        const b = toolButton(c, this.hooks);
        this.items.push({ c, b, fixed, group });
        into.append(b);
      }
    };
    const start = h('div', { class: 'tb-group tb-start' });
    const end = h('div', { class: 'tb-group tb-end' });
    add(left, start, false);
    start.append(this.overflowBtn);
    add(right, end, true);
    this.el.append(start, h('div', { class: 'tb-spacer' }), end);
    this.fit();
  }

  sync() {
    for (const it of this.items) syncButton(it.b, it.c, this.hooks);
    this.markMore();
  }

  /** The tool in hand may be one that moved under More: More then shows it is chosen. */
  private markMore() {
    const inMore = this.items.some(it => it.b.hidden && !it.c.switch && !!it.c.on?.());
    this.overflowBtn.classList.toggle('active', inMore);
    this.overflowBtn.setAttribute('aria-pressed', String(inMore));
  }

  /** The commands under More, in the groups they have on the toolbar. */
  private hidden(): MenuSection[] {
    const out: MenuSection[] = [];
    for (const { c, b, group } of this.items) {
      if (!b.hidden) continue;
      if (out.at(-1)?.name !== group) out.push({ name: group, items: [] });
      out.at(-1)!.items.push(c);
    }
    return out;
  }

  /** Shows as many buttons as fit, from the start, and puts the rest under More: the far end and those marked keep go last. */
  fit() {
    const rank = (it: { c: Cmd; fixed: boolean }) => it.c.keep ? 0 : it.fixed ? 1 : 2;
    const order = [...this.items].sort((a, b) => rank(a) - rank(b));
    for (const it of order) it.b.hidden = false;
    this.overflowBtn.hidden = true;
    this.drawLines();
    if (this.el.isConnected && this.el.scrollWidth > this.el.clientWidth + 1) {
      this.overflowBtn.hidden = false;
      for (let i = order.length - 1; i >= 0 && this.el.scrollWidth > this.el.clientWidth + 1; i--) { order[i].b.hidden = true; this.drawLines(); }
    }
    this.markMore();
  }

  /** One line between two groups that both show a button, and none left dangling at an end. */
  private drawLines() {
    for (const group of this.el.children) {
      let line: HTMLElement | null = null, shown = false;
      for (const el of group.children as HTMLCollectionOf<HTMLElement>) {
        if (el === this.overflowBtn) continue;
        if (el.classList.contains('tb-sep')) { el.hidden = true; if (shown) line = el; }
        else if (!el.hidden) { if (line) line.hidden = false; line = null; shown = true; }
      }
    }
  }

  /** Every command in the row, visible or under More. */
  commands(): Cmd[] { return this.items.map(it => it.c); }
  buttonFor(c: Cmd) { return this.items.find(it => it.c === c)?.b ?? null; }
  isHidden(c: Cmd) { return !!this.items.find(it => it.c === c)?.b.hidden; }
  overflow() { return this.overflowBtn; }
}

export interface Found { c: Cmd; from: string }
/**
 * The commands that have every word typed, best first: by their name, then by their other names, then by
 * their description or group. One that is in several groups is listed once, under the first.
 */
export function findCommands(sections: MenuSection[], query: string): Found[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean), q = words.join(' ');
  const starts = (text: string) => words.every(w => ` ${text}`.includes(` ${w}`));
  const ranks: Found[][] = [[], [], [], [], []], seen = new Set<string>();
  for (const { name: from, items } of sections) for (const c of items) {
    const label = c.label.toLowerCase(), names = [label, ...(c.aka ?? []), c.find ?? ''].join(' ').toLowerCase();
    const all = `${names} ${c.title ?? ''} ${from}`.toLowerCase();
    if (seen.has(c.label) || !words.every(w => all.includes(w))) continue;
    seen.add(c.label);
    ranks[label === q ? 0 : label.startsWith(q) ? 1 : starts(label) ? 2 : starts(names) ? 3 : 4].push({ c, from });
  }
  return ranks.flat();
}

/** A drop-down under a toolbar button. Sections become columns when the menu is wide. */
export function showDropdown(anchor: HTMLElement, spec: MenuSpec, hooks: ChromeHooks): HTMLElement {
  if (openMenu?.anchor === anchor) { openMenu.close(); return document.createElement('div'); }
  const r = anchor.getBoundingClientRect();
  // A menu opened from inside another menu is opened from the same toolbar button, for focus.
  const opener = anchor.closest('.dropdown') ? (openMenu?.anchor ?? anchor) : anchor;
  openMenu?.close(false);
  const panel = h('div', { class: `dropdown${spec.wide ? ' wide' : ''}${spec.grouped ? ' grouped' : ''}`, role: 'menu' });
  const body = h('div', { class: 'dd-body' });
  const search = spec.search ? h('input', { class: 'dd-search', placeholder: 'Find a tool…', 'aria-label': 'Find a tool', spellcheck: false }) : null;

  /** from: in search results, the group a command comes from. What it does is shown too. */
  const entry = (c: Cmd, from?: string) => {
    const key = c.key ? hooks.keyFor(c.key) : '';
    const item = h('button', {
      class: `dd-item${c.on?.() ? ' on' : ''}`, role: c.on ? (c.switch ? 'menuitemcheckbox' : 'menuitemradio') : 'menuitem',
      'aria-checked': c.on ? String(c.on()) : null, 'data-label': c.label, title: c.title ?? c.label,
      disabled: (!!c.needsDoc && !hooks.hasDoc()) || !!c.off?.(),
      onclick: safe(() => {
        if (c.menu) { showDropdown(item, c.menu(), hooks); return; }
        close(false);
        return c.run?.();
      }, c.label),
    }, icon(c.icon, 17), h('span', { class: 'dd-label' }, c.label),
      from ? [h('span', { class: 'dd-hint' }, c.title ?? ''), h('span', { class: 'dd-from' }, from)] : null,
      key ? h('kbd', null, key) : null, c.menu ? icon('chevRight', 12) : null);
    if (c.aka) item.dataset.aka = c.aka.join('|');
    onArrange(item, c, hooks);
    return item;
  };
  const firstItem = () => body.querySelector<HTMLButtonElement>('.dd-item:not(:disabled)');

  const draw = () => {
    clear(body);
    panel.scrollTop = 0;
    const q = search?.value.trim() ?? '';
    body.classList.toggle('dd-found', !!q);
    if (!q) {
      for (const sec of spec.sections) {
        if (sec.items.length) body.append(h('div', { class: `dd-section${sec.grid ? ' dd-grid' : ''}`, role: 'group', 'aria-label': sec.name }, h('div', { class: 'dd-title' }, sec.name), ...sec.items.map(c => entry(c))));
      }
      return;
    }
    const found = findCommands([...spec.sections, ...(spec.more ?? [])], q);
    if (!found.length) { body.append(h('div', { class: 'dd-empty', role: 'status' }, `No tool matches “${q}”.`)); return; }
    body.append(...found.map(f => entry(f.c, f.from)));
    const first = firstItem();
    first?.classList.add('first');
    first?.append(h('kbd', null, 'Enter'));
  };

  if (search) {
    search.addEventListener('input', draw);
    panel.append(h('div', { class: 'dd-head' }, search));
  }
  panel.append(body);
  draw();
  // Keep larger menus next to their button and scroll their contents on short windows.
  const below = Math.max(0, innerHeight - r.bottom - 10);
  const above = Math.max(0, r.top - 10);
  const openAbove = below < 240 && above > below;
  panel.style.maxHeight = `${Math.max(80, openAbove ? above : below)}px`;
  document.body.append(panel);

  const p = panel.getBoundingClientRect();
  panel.style.left = `${Math.max(6, Math.min(r.left, innerWidth - p.width - 6))}px`;
  panel.style.top = `${Math.max(6, openAbove ? r.top - p.height - 4 : r.bottom + 4)}px`;

  const away = (e: Event) => { if (!panel.contains(e.target as Node) && !anchor.contains(e.target as Node)) close(); };
  const key = (e: KeyboardEvent) => {
    if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); close(); return; }
    if (!panel.contains(document.activeElement)) return;
    // Keys pressed in a menu belong to the menu, not to the document behind it.
    e.stopPropagation();
    const typing = !!search && document.activeElement === search;
    // With nothing typed there is no best match to run yet.
    if (typing && e.key === 'Enter') { e.preventDefault(); if (search.value.trim()) firstItem()?.click(); return; }
    const items = [...panel.querySelectorAll<HTMLButtonElement>('.dd-item:not(:disabled)')];
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    const go = (i: number) => { e.preventDefault(); items[(i + items.length) % items.length]?.focus(); };
    if (e.key === 'ArrowDown') go(at + 1);
    else if (e.key === 'ArrowUp' && at === 0 && search) { e.preventDefault(); search.focus(); }
    else if (e.key === 'ArrowUp') go(at < 0 ? items.length - 1 : at - 1);
    else if (typing) return; // Home and End move within the words typed.
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(items.length - 1);
  };
  const onResize = () => close();
  let closed = false;
  function close(refocus = true) {
    if (closed) return;
    closed = true;
    const hadFocus = panel.contains(document.activeElement);
    panel.remove();
    document.removeEventListener('pointerdown', away, true);
    document.removeEventListener('keydown', key, true);
    window.removeEventListener('resize', onResize);
    if (openMenu?.close === close) openMenu = null;
    if (refocus && hadFocus && opener.isConnected) opener.focus();
  }
  openMenu = { close, anchor };
  setTimeout(() => {
    if (closed) return;
    document.addEventListener('pointerdown', away, true);
    document.addEventListener('keydown', key, true);
    window.addEventListener('resize', onResize);
  }, 0);
  (search ?? panel.querySelector('.dd-item:not(:disabled)') as HTMLElement | null)?.focus();
  return panel;
}

// ---- The window buttons, inside the app's own title bar ----

export function windowButtons(changed: () => void): HTMLElement | null {
  const webview = window.chrome?.webview;
  if (!webview) return null;
  const send = (action: string) => webview.postMessage({ type: 'win', action });
  const max = h('button', { class: 'win-btn', title: 'Maximise', 'aria-label': 'Maximise', onclick: () => send('toggle-maximize') }, icon('winMax', 14));
  const box = h('div', { class: 'win-buttons' },
    h('button', { class: 'win-btn', title: 'Minimise', 'aria-label': 'Minimise', onclick: () => send('minimize') }, icon('winMin', 14)),
    max,
    h('button', { class: 'win-btn close', title: 'Close', 'aria-label': 'Close', onclick: () => send('close') }, icon('winClose', 14)));
  webview.addEventListener('message', e => {
    const d = e.data as { type?: string; maximized?: boolean; minimized?: boolean; focused?: boolean };
    if (d?.type !== 'win-state') return;
    max.replaceChildren(icon(d.maximized ? 'winRestore' : 'winMax', 14));
    max.title = d.maximized ? 'Restore' : 'Maximise';
    document.documentElement.classList.toggle('win-max', !!d.maximized);
    document.documentElement.classList.toggle('win-min', !!d.minimized);
    document.documentElement.classList.toggle('win-blur', d.focused === false);
    changed();
  });
  return box;
}
