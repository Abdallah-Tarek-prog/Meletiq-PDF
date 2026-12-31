// Colours of the Contents and Bookmarks lists: automatic from the interface theme, a chosen set, or one
// picked for a single chapter or bookmark. Kept on this PC per document; the PDF itself is never changed.

import type { Session } from '../core/session';
import { hexToHsv, hsvToHex, normaliseHex, openColourPicker, placeNear } from './colorpicker';
import { h, icon } from './dom';
import { contrast, luminance, mix } from './themes';

export type NavigationPalette = 'auto' | 'bright' | 'colorblind' | 'single' | 'file';
type ListName = 'contents' | 'bookmarks';

/** In an order that keeps neighbours easy to tell apart. */
const BRIGHT: [hex: string, name: string][] = [
  ['#3b82f6', 'Blue'], ['#f97316', 'Orange'], ['#10b981', 'Green'], ['#a855f7', 'Purple'], ['#eab308', 'Yellow'],
  ['#ec4899', 'Pink'], ['#06b6d4', 'Cyan'], ['#ef4444', 'Red'], ['#84cc16', 'Lime'], ['#6366f1', 'Indigo'],
];
/** From the Okabe-Ito set, without the yellow, which would have to turn olive on light themes. */
const COLOUR_BLIND = ['#0072b2', '#e69f00', '#009e73', '#cc79a7', '#56b4e9', '#d55e00'];

const PALETTES: { id: NavigationPalette; name: string; colours: () => string[] }[] = [
  { id: 'auto', name: 'Automatic (theme)', colours: () => themeColours().auto },
  { id: 'bright', name: 'Bright', colours: () => BRIGHT.map(([hex]) => hex) },
  { id: 'colorblind', name: 'Colour-blind friendly', colours: () => COLOUR_BLIND },
  { id: 'single', name: 'One theme colour', colours: () => [themeColours().accent] },
  // Offered when the author coloured the contents list; everything without a colour stays automatic.
  { id: 'file', name: 'Colours from the PDF', colours: () => themeColours().auto },
];
const isPalette = (v: unknown): v is NavigationPalette => PALETTES.some(p => p.id === v);

// ---- Fitting the theme ----

/** Steps around the colour wheel from the theme's accent, so neighbours are far apart. */
const TURNS = [0, 180, 72, 252, 144, 324, 36, 216, 108, 288];

interface ThemeColours { surface: string; text: string; accent: string; auto: string[] }
let theme: ThemeColours | null = null;
/** Colours already fitted to the theme on screen. */
const fitted = new Map<string, string>();

function themeColours(): ThemeColours {
  if (theme) return theme;
  const css = getComputedStyle(document.documentElement);
  const read = (name: string, other: string) => normaliseHex(css.getPropertyValue(name)) ?? other;
  const surface = read('--surface', '#ffffff'), text = read('--text', '#263247'), accent = read('--accent', '#3263c9');
  const dark = luminance(text) > luminance(surface);
  const [hue, sat] = hexToHsv(accent);
  const s = Math.min(0.8, Math.max(dark ? 0.45 : 0.6, sat));
  theme = { surface, text, accent, auto: TURNS.map(t => hsvToHex((hue + t) % 360, s, dark ? 0.88 : 0.75)) };
  return theme;
}

/**
 * The nearest shade that reads well on the theme: 3 to 1 for the line and dot, 4.5 to 1 for the title.
 * The mixes are the ones the .tree rules in styles.css use, with the stronger tint shown under the pointer.
 */
function readable(hex: string): string {
  let c = fitted.get(hex);
  if (c) return c;
  const { surface, text } = themeColours();
  const end = luminance(text) > luminance(surface) ? '#ffffff' : '#000000';
  const fits = (x: string) => contrast(x, surface) >= 3 && contrast(mix(text, x, 0.36), mix(surface, x, 0.22)) >= 4.6;
  c = hex;
  for (let i = 1; i <= 20 && !fits(c); i++) c = mix(hex, end, i / 20);
  fitted.set(hex, c);
  return c;
}

const listeners = new Set<() => void>();
let watching = false;
/** Called after a colour choice or the interface theme changes, so the lists can follow. */
export function onNavigationColors(fn: () => void): () => void {
  if (!watching) {
    watching = true;
    new MutationObserver(() => { theme = null; fitted.clear(); notify(); })
      .observe(document.documentElement, { attributes: true, attributeFilter: ['data-ui-theme', 'data-theme'] });
  }
  listeners.add(fn);
  return () => listeners.delete(fn);
}
function notify() { for (const fn of listeners) { try { fn(); } catch (err) { console.warn('Navigation colours', err); } } }

// ---- Choices, per document ----

const KEY = 'pdfy.navColours';
const MAX_DOCS = 200;

/** Ids are new each time a file opens, so chapters are kept by title and bookmarks by page and title. */
interface Saved { palette: NavigationPalette; contents: [title: string, hex: string][]; bookmarks: [page: number, title: string, hex: string][] }
interface Choice { key: string; palette: NavigationPalette; contents: Map<string, string>; bookmarks: Map<string, string> }

const choices = new WeakMap<Session, Choice>();
/** The same name for a document as its last page is remembered by. */
const docKey = (s: Session) => `${s.name}:${s.pages.length}`;
const isPlain = (c: Choice) => c.palette === 'auto' && !c.contents.size && !c.bookmarks.size;

function readAll(): Record<string, Saved> {
  try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {}; } catch { return {}; }
}

function choiceOf(s: Session): Choice {
  const known = choices.get(s);
  if (known) return known;
  const key = docKey(s), saved = readAll()[key];
  const c: Choice = { key, palette: isPalette(saved?.palette) ? saved.palette : 'auto', contents: new Map(saved?.contents ?? []), bookmarks: new Map() };
  // A bookmark that was renamed, or whose page moved, is still found by the other half.
  const at = (id: string) => s.indexOfId(id);
  let left = saved?.bookmarks ?? [];
  for (const same of [
    (page: number, title: string, b: Session['bookmarks'][number]) => b.title === title && at(b.pageId) === page,
    (_page: number, title: string, b: Session['bookmarks'][number]) => b.title === title,
    (page: number, _title: string, b: Session['bookmarks'][number]) => at(b.pageId) === page,
  ]) {
    left = left.filter(([page, title, hex]) => {
      const b = s.bookmarks.find(x => !c.bookmarks.has(x.id) && same(page, title, x));
      if (b) c.bookmarks.set(b.id, hex);
      return !b;
    });
  }
  choices.set(s, c);
  s.on(() => {
    if (isPlain(c)) { c.key = docKey(s); return; }
    // A new name or page count is a new key. Moved or renamed bookmarks are written once the file is
    // saved, so closing without saving still matches the file on disk.
    if (docKey(s) !== c.key || (!s.dirty && c.bookmarks.size)) store(s, c);
  });
  return c;
}

function store(s: Session, c: Choice) {
  c.key = docKey(s);
  try {
    const all = readAll();
    delete all[c.key];
    if (!isPlain(c)) {
      all[c.key] = {
        palette: c.palette, contents: [...c.contents],
        bookmarks: s.bookmarks.filter(b => c.bookmarks.has(b.id)).map((b): Saved['bookmarks'][number] => [s.indexOfId(b.pageId), b.title, c.bookmarks.get(b.id)!]),
      };
    }
    const keys = Object.keys(all);
    for (const k of keys.slice(0, Math.max(0, keys.length - MAX_DOCS))) delete all[k];
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch { /* Storage may be off. The choice still holds while the file is open. */ }
}

const put = (picks: Map<string, string>, key: string, hex: string | null) => { if (hex) picks.set(key, hex); else picks.delete(key); };
function changed(s: Session) { store(s, choiceOf(s)); notify(); }

/** Another document is in front. Its saved colours are matched to its bookmarks before those are edited. */
export function attachNavigationColors(s: Session | null) {
  shown?.close();
  picker?.close();
  if (s) choiceOf(s);
}

// ---- What the lists show ----

export interface ContentsItem { title: string; color?: ArrayLike<number> | null; items?: ContentsItem[] }

/** The file's own contents list. PDFy's bookmarks (drawn in rgb(1, 2, 3)) are shown under Bookmarks instead. */
export async function contentsOf(s: Session): Promise<ContentsItem[]> {
  const src = [...s.sources.values()][0];
  const items: ContentsItem[] | null = src ? await src.pdf.getOutline() : null;
  return (items ?? []).filter(it => !(it.color && it.color[0] === 1 && it.color[1] === 2 && it.color[2] === 3));
}

/** Each chapter's lasting name: its title, numbered when several share one. */
export function chapterKeys(chapters: ContentsItem[]): string[] {
  const seen = new Map<string, number>(), used = new Set<string>();
  return chapters.map(it => {
    const title = (it.title || 'Untitled').slice(0, 200);
    let n = (seen.get(title) ?? 0) + 1, key = n > 1 ? `${title} (${n})` : title;
    while (used.has(key)) key = `${title} (${++n})`; // A chapter may really be called "Notes (2)".
    seen.set(title, n);
    used.add(key);
    return key;
  });
}

/** The colour the author gave an entry in the file. Black is what an entry without one has. */
export function authorColour(it: ContentsItem): string | null {
  const c = it.color;
  if (!c || !(c[0] || c[1] || c[2])) return null;
  return `#${[c[0], c[1], c[2]].map(v => v.toString(16).padStart(2, '0')).join('')}`;
}

function fromPalette(c: Choice, slot: number): string {
  const list = PALETTES.find(p => p.id === c.palette)!.colours();
  return readable(list[slot % list.length]);
}

/** A chapter's colour, or null for an entry that carries its chapter's. Only chapters have a key. */
export function chapterColour(s: Session, slot: number, key: string | null, author: string | null): string | null {
  const c = choiceOf(s), picked = key === null ? undefined : c.contents.get(key);
  if (picked) return readable(picked);
  if (c.palette === 'file' && author) return readable(author);
  return key === null ? null : fromPalette(c, slot);
}

export function bookmarkColour(s: Session, slot: number, id: string): string {
  const c = choiceOf(s), picked = c.bookmarks.get(id);
  return picked ? readable(picked) : fromPalette(c, slot);
}

// ---- Choosing ----

let shown: { anchor: HTMLElement; close(): void } | null = null;
/** The full colour picker, once Other… was pressed. */
let picker: ReturnType<typeof openColourPicker> | null = null;

/** A small window under a button. Arrows and Tab move inside it; Escape goes back to the button. */
function popover(anchor: HTMLElement, label: string, ...children: HTMLElement[]) {
  const again = shown?.anchor === anchor;
  shown?.close();
  picker?.close();
  if (again) return;
  const panel = h('div', { class: 'popover nav-colours', role: 'dialog', 'aria-label': label }, h('div', { class: 'cp-row-title' }, label), ...children);
  const close = () => {
    panel.remove();
    anchor.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', outside, true);
    document.removeEventListener('keydown', key, true);
    shown = null;
  };
  const outside = (e: Event) => { if (!panel.contains(e.target as Node) && !anchor.contains(e.target as Node)) close(); };
  const key = (e: KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); anchor.focus(); return; }
    const back = e.key === 'ArrowUp' || e.key === 'ArrowLeft' || (e.key === 'Tab' && e.shiftKey);
    if (!back && e.key !== 'ArrowDown' && e.key !== 'ArrowRight' && e.key !== 'Tab') return;
    if (e.ctrlKey || e.altKey || !panel.contains(e.target as Node)) return;
    e.preventDefault();
    e.stopPropagation();
    const buttons = [...panel.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    buttons[(at + (back ? -1 : 1) + buttons.length) % buttons.length].focus();
  };
  shown = { anchor, close };
  anchor.setAttribute('aria-expanded', 'true');
  document.body.append(panel);
  placeNear(panel, anchor);
  document.addEventListener('pointerdown', outside, true);
  document.addEventListener('keydown', key, true);
  (panel.querySelector<HTMLElement>('[aria-pressed=true]') ?? panel.querySelector('button'))?.focus();
}

const press = (el: HTMLElement, on: boolean) => { el.classList.toggle('on', on); el.setAttribute('aria-pressed', String(on)); };

function choosePalette(anchor: HTMLElement, s: Session, authored: boolean) {
  const c = choiceOf(s);
  const rows = PALETTES.filter(p => p.id !== 'file' || authored || c.palette === 'file').map(p => ({
    id: p.id,
    el: h('button', { class: 'nav-palette', onclick: () => { c.palette = p.id; changed(s); sync(); } }, p.name,
      p.id === 'file' ? null : h('span', { class: 'nav-strip', 'aria-hidden': 'true' }, ...p.colours().slice(0, 6).map(hex => h('i', { style: { background: readable(hex) } })))),
  }));
  const reset = h('button', {
    class: 'btn small', title: 'Automatic colours, without the ones picked for single chapters and bookmarks',
    onclick: () => { c.palette = 'auto'; c.contents.clear(); c.bookmarks.clear(); changed(s); sync(); rows[0].el.focus(); },
  }, 'Reset all');
  const sync = () => { for (const r of rows) press(r.el, r.id === c.palette); reset.disabled = isPlain(c); };
  sync();
  popover(anchor, 'Contents and Bookmarks colours', ...rows.map(r => r.el), h('div', { class: 'nav-foot' }, reset));
}

function chooseOne(anchor: HTMLElement, s: Session, list: ListName, key: string) {
  const picks = choiceOf(s)[list];
  const set = (hex: string | null) => { put(picks, key, hex); changed(s); sync(); };
  const swatches = BRIGHT.map(([hex, name]) => ({ hex, el: h('button', { class: 'cp-sw', style: { background: readable(hex) }, title: name, 'aria-label': name, onclick: () => set(hex) }) }));
  const auto = h('button', { class: 'btn small', onclick: () => set(null) }, 'Automatic');
  const other = h('button', {
    class: 'btn small',
    onclick: () => {
      shown?.close();
      picker = openColourPicker(anchor, picks.get(key) ?? getComputedStyle(anchor).getPropertyValue('--toc'), set, () => anchor.focus());
      picker.el.querySelector<HTMLElement>('.cp-field')?.focus();
    },
  }, 'Other…');
  const sync = () => { for (const w of swatches) press(w.el, picks.get(key) === w.hex); press(auto, !picks.has(key)); };
  sync();
  popover(anchor, list === 'contents' ? 'Colour of this chapter' : 'Colour of this bookmark',
    h('div', { class: 'cp-swatches' }, ...swatches.map(w => w.el)), h('div', { class: 'nav-foot' }, auto, other));
}

/** The button in a list's header. It stays hidden until the list has something to colour. */
export function paletteButton(session: () => Session | null, authored: () => boolean = () => false): HTMLButtonElement {
  const btn: HTMLButtonElement = h('button', {
    class: 'icon-btn', title: 'Colours', 'aria-label': 'Contents and Bookmarks colours', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', hidden: true,
    onclick: () => { const s = session(); if (s) choosePalette(btn, s, authored()); },
  }, icon('palette', 16));
  return btn;
}

/** The dot on a chapter or bookmark: it shows the colour, and pressing it changes that one. */
export function colourDot(s: Session, list: ListName, key: string, label: string): HTMLButtonElement {
  const dot: HTMLButtonElement = h('button', {
    class: 'nav-dot', title: 'Colour', 'aria-label': label, 'aria-haspopup': 'dialog', 'aria-expanded': 'false',
    onclick: () => chooseOne(dot, s, list, key),
  });
  return dot;
}

// ---- For agents ----

/** Colours are the ones picked by hand; null means automatic. Pages count from 1. */
export interface NavigationColors {
  palette: NavigationPalette;
  contents: { title: string; color: string | null }[];
  bookmarks: { page: number; title: string; color: string | null }[];
}
export interface NavigationColorsPatch {
  palette?: NavigationPalette;
  contents?: { title: string; color: string | null }[];
  bookmarks?: { page: number; color: string | null }[];
}

/** The level that carries the colours: a single title holding the whole book is not a chapter. */
async function chapterTitles(s: Session): Promise<string[]> {
  let items = await contentsOf(s);
  while (items.length === 1 && items[0].items?.length) items = items[0].items;
  return items.length > 1 ? chapterKeys(items) : [];
}

export async function getNavigationColors(s: Session): Promise<NavigationColors> {
  const titles = await chapterTitles(s), c = choiceOf(s);
  return {
    palette: c.palette,
    contents: titles.map(title => ({ title, color: c.contents.get(title) ?? null })),
    bookmarks: s.bookmarks.map(b => ({ page: s.indexOfId(b.pageId) + 1, title: b.title, color: c.bookmarks.get(b.id) ?? null })).filter(b => b.page > 0).sort((x, y) => x.page - y.page),
  };
}

/** Changes only what is given, and nothing at all if any part is wrong. The PDF is not marked as edited. */
export async function setNavigationColors(s: Session, patch: NavigationColorsPatch): Promise<NavigationColors> {
  const colour = (v: unknown): string | null => {
    if (v === null) return null;
    const hex = typeof v === 'string' ? normaliseHex(v) : null;
    if (!hex) throw new Error('color must be a hex code such as #3b82f6, or null for automatic.');
    return hex;
  };
  if (patch.palette !== undefined && !isPalette(patch.palette)) throw new Error(`palette must be one of: ${PALETTES.map(p => p.id).join(', ')}.`);
  const titles = new Set(patch.contents?.length ? await chapterTitles(s) : []);
  const contents = (patch.contents ?? []).map(e => {
    if (!titles.has(e.title)) throw new Error(`No chapter is called "${e.title}". Use a title from getNavigationColors.`);
    return { key: e.title, hex: colour(e.color) };
  });
  const bookmarks = (patch.bookmarks ?? []).flatMap(e => {
    const here = s.bookmarks.filter(b => s.indexOfId(b.pageId) === e.page - 1), hex = colour(e.color);
    if (!here.length) throw new Error(`Page ${e.page} has no bookmark.`);
    return here.map(b => ({ key: b.id, hex }));
  });
  const c = choiceOf(s);
  if (patch.palette !== undefined) c.palette = patch.palette;
  for (const e of contents) put(c.contents, e.key, e.hex);
  for (const e of bookmarks) put(c.bookmarks, e.key, e.hex);
  changed(s);
  return getNavigationColors(s);
}
