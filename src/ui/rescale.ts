// The Rescale page window: type a width and height, scale by a percentage, or start from a ready-made size.
// The width and height always show the size the page will get, wherever it came from.

import type { App } from '../app';
import { isCancelled, renderToCanvas, type RenderHandle } from '../core/engine';
import { commonSize, MAX_SIDE, MIN_SIDE, pageSize, rescalePages, type RescaleArgs, type Size } from '../features/rescale';
import { SIZES } from './createdoc';
import { openDialog, progressDialog } from './dialogs';
import { h, reportError, toast } from './dom';
import { drawAnnotsOnCanvas } from './panels';

const UNITS = { mm: 72 / 25.4, in: 72, pt: 1 };
type Unit = keyof typeof UNITS;
/** Kept for the next time the window opens. */
let unit: Unit = 'mm';

const PERCENTS = [50, 75, 100, 150, 200];

const same = (a: Size, b: Size) => Math.abs(a.width - b.width) < 0.1 && Math.abs(a.height - b.height) < 0.1;
const inUnit = (points: number, places = 2) => String(+(points / UNITS[unit]).toFixed(places));
const percent = (k: number) => String(+(k * 100).toFixed(1));

/** Such as "A4 landscape, 297 × 210 mm". */
function describe({ width, height }: Size): string {
  const near = (a: number, b: number) => Math.abs(a - b) < 1.5;
  const known = SIZES.find(s => (near(s.w, width) && near(s.h, height)) || (near(s.w, height) && near(s.h, width)));
  const name = known ? `${known.name.split(' ')[0]}${width > height ? ' landscape' : ''}, ` : '';
  const places = unit === 'in' ? 2 : known ? 0 : 1;
  return `${name}${inUnit(width, places)} × ${inUnit(height, places)} ${unit}`;
}

/** How a page sits in the middle of a new size: its scale, and the blank margin on each side and above and below. */
export function placed(from: Size, to: Size): { k: number; side: number; top: number } {
  const k = Math.min(to.width / from.width, to.height / from.height);
  return { k, side: (to.width - from.width * k) / 2, top: (to.height - from.height * k) / 2 };
}

/** The size with this shape (width over height) that shows the page at scale k. */
export function atScale(from: Size, shape: number, k: number): Size {
  const width = Math.max(from.width, from.height * shape) * k;
  return { width, height: width / shape };
}

/** Asks for a size and applies it to one page, the current one unless told otherwise, or to every page. */
export async function showRescale(app: App, pageIndex = app.viewer.current): Promise<void> {
  const session = app.session, page = session?.pages[pageIndex];
  if (!session || !page) { toast('Open a PDF first.'); return; }
  await app.tools.settle();
  const pdfPage = await session.pdfPage(page);
  const now = pageSize(page), total = session.pages.length;

  /** The new size in points. It is null while a page is still being read. */
  let size: Size | null = now;
  let shape = now.width / now.height;
  let common: Size | null = null;
  /** Whether every page gets the size, or only this one. */
  let all = false;
  let unreadable: unknown = null;
  /** The field being typed in, which is left as it is. */
  let typing: HTMLInputElement | null = null;
  let open = true, close: (ok: boolean) => void = () => {};

  // ---- The controls ----

  const number = (id: string, error: string) => h('input', { id, type: 'number', min: 0, step: 1, 'aria-describedby': error });
  const width = number('rs-width', 'rs-size-error'), height = number('rs-height', 'rs-size-error');
  const unitPick = h('select', { id: 'rs-unit' }, ...Object.keys(UNITS).map(u => h('option', { value: u, selected: u === unit }, u)));
  const lock = h('input', { id: 'rs-lock', type: 'checkbox', checked: true });
  const scale = number('rs-scale', 'rs-scale-error');
  const commonOption = h('option', { value: 'common' });
  const preset = h('select', { id: 'rs-size' }, h('option', { value: 'original', selected: true }, "This page's original size"),
    commonOption, h('option', { value: 'page' }, 'Same as another page'), ...SIZES.map(s => h('option', { value: s.id }, s.name)),
    h('option', { value: 'custom' }, 'Custom size'));
  const other = number('rs-page', 'rs-page-error');
  other.value = String(pageIndex ? 1 : Math.min(2, session.pages.length));
  const turnTo = (name: string, wide: boolean) => h('button', { type: 'button', class: 'seg-btn', onclick: () => turn(wide) }, name);
  const portrait = turnTo('Portrait', false), landscape = turnTo('Landscape', true);
  const forPages = (name: string, every: boolean) => h('button', { type: 'button', class: 'seg-btn', onclick: () => { all = every; update(); } }, name);
  const one = forPages('This page', false), every = forPages(`All ${total} pages`, true);

  const errorFor = (id: string) => h('small', { id, class: 'rs-error', 'aria-live': 'polite' });
  const sizeError = errorFor('rs-size-error'), scaleError = errorFor('rs-scale-error'), pageError = errorFor('rs-page-error');
  const row = (label: string, id: string, control: HTMLElement, error?: HTMLElement) =>
    h('div', { class: 'field-row' }, h('div', { class: 'rs-label' }, h('label', { for: id }, label), error), control);
  const pageRow = row(`Page to match (1 to ${session.pages.length})`, 'rs-page', other, pageError);

  const intro = h('p', { class: 'rs-intro muted' });
  const content = h('div', { class: 'rs-content' }), sheet = h('div', { class: 'rs-sheet' }, content), before = h('div', { class: 'rs-before' });
  const stage = h('div', { class: 'rs-stage', 'aria-hidden': 'true' }, h('div', { class: 'rs-room' }, sheet, before));
  const headline = h('strong'), detail = h('p', { class: 'muted' }), legend = h('p', { class: 'muted' }, 'Dashed line: the size now.');
  const body = h('div', { class: 'rescale' }, intro,
    h('div', { class: 'rs-fields' },
      total > 1 ? h('div', { class: 'field-row' }, h('div', { class: 'rs-label' }, h('span', { id: 'rs-pages' }, 'Pages to rescale')),
        h('div', { class: 'seg', role: 'group', 'aria-labelledby': 'rs-pages' }, one, every)) : null,
      h('div', null,
        h('div', { class: 'rs-dims' }, row('Width', 'rs-width', width), row('Height', 'rs-height', height), row('Unit', 'rs-unit', unitPick)),
        h('div', { class: 'rs-lock' }, h('label', { class: 'check-row' }, lock, 'Lock proportions'), sizeError)),
      row('Scale (% of the original)', 'rs-scale', h('div', { class: 'rs-scale' }, h('span', { class: 'rs-percent' }, scale, '%'),
        ...PERCENTS.map(p => h('button', { type: 'button', class: 'btn small', 'aria-label': `Scale to ${p}%`, onclick: () => rescaleTo(p / 100) }, `${p}%`))), scaleError),
      row('Start from a ready-made size', 'rs-size', preset), pageRow,
      h('div', { class: 'field-row' }, h('div', { class: 'rs-label' }, h('span', { id: 'rs-turn' }, 'Orientation')),
        h('div', { class: 'seg', role: 'group', 'aria-labelledby': 'rs-turn' }, portrait, landscape))),
    h('div', { class: 'rs-side' }, stage, h('div', { class: 'rs-result' }, h('div', { 'aria-live': 'polite' }, headline, detail), legend)));
  const rescale = h('button', { class: 'btn primary', onclick: () => submit() }, 'Rescale');
  const foot = h('div', { class: 'dialog-foot' }, h('button', { class: 'btn', onclick: () => close(false) }, 'Cancel'), rescale);

  // ---- What they show ----

  const matched = () => session.pages[Number(other.value) - 1];
  const problem = (): { el: HTMLInputElement; error: HTMLElement; text: string } | null => {
    if (preset.value === 'page') {
      const match = matched();
      if (!match) return { el: other, error: pageError, text: 'No such page.' };
      return match === unreadable ? { el: other, error: pageError, text: 'That page could not be read.' } : null;
    }
    if (preset.value === 'common' || !size) return null;
    const fits = (n: number) => n >= MIN_SIDE && n <= MAX_SIDE;
    if (fits(size.width) && fits(size.height)) return null;
    const text = `Each side: ${inUnit(MIN_SIDE)} to ${inUnit(MAX_SIDE)} ${unit}.`;
    return typing === scale ? { el: scale, error: scaleError, text } : { el: fits(size.width) ? height : width, error: sizeError, text };
  };

  const update = () => {
    const bad = problem(), fit = size && placed(now, size), changed = !!size && !same(now, size);
    // A page that has not been read yet may well change.
    const others = all && size ? session.pages.filter(p => !p.sized || !same(pageSize(p), size!)) : [];
    const will = all ? others.length > 0 : changed;
    const fill = (el: HTMLInputElement, n: number | undefined, text: (n: number) => string) => { if (el !== typing) el.value = n && n > 0 ? text(n) : ''; };
    fill(width, size?.width, inUnit);
    fill(height, size?.height, inUnit);
    fill(scale, fit?.k, percent);
    width.step = height.step = unit === 'in' ? '0.1' : '1';
    commonOption.textContent = `Most common size in this PDF${common ? ` (${describe(common)})` : ''}`;
    pageRow.hidden = preset.value !== 'page';
    for (const [el, on] of [[portrait, !!size && size.width < size.height], [landscape, !!size && size.width > size.height]] as const) {
      el.classList.toggle('active', on);
      el.setAttribute('aria-pressed', String(on));
      el.disabled = !size || size.width === size.height;
    }
    for (const [el, on] of [[one, !all], [every, all]] as const) {
      el.classList.toggle('active', on);
      el.setAttribute('aria-pressed', String(on));
    }
    for (const el of [sizeError, scaleError, pageError]) el.textContent = bad?.error === el ? bad.text : '';
    for (const el of [width, height, scale, other]) el.setAttribute('aria-invalid', String(bad?.el === el));

    intro.textContent = `Page ${pageIndex + 1} is ${describe(now)}. ${all ? `All ${total} pages get the size below. Everything on them` : 'Everything on it'} is resized evenly and centred, never stretched or cut off.`;
    const usable = !bad && size && fit;
    stage.classList.toggle('off', !usable);
    if (usable) {
      const room = Math.max(now.width, now.height, size!.width, size!.height);
      const place = (el: HTMLElement, w: number, ht: number) => { el.style.width = `${w * 100}%`; el.style.height = `${ht * 100}%`; };
      place(sheet, size!.width / room, size!.height / room);
      place(before, now.width / room, now.height / room);
      place(content, now.width * fit.k / size!.width, now.height * fit.k / size!.height);
    }
    before.hidden = legend.hidden = !usable || !changed;
    const margin = !fit ? '' : fit.side > 1 ? `${inUnit(fit.side, 1)} ${unit} left and right` : fit.top > 1 ? `${inUnit(fit.top, 1)} ${unit} above and below` : '';
    headline.textContent = bad ? '' : !usable ? 'Reading page sizes…' : will ? `New size: ${describe(size!)}` : all ? 'Every page has this size.' : 'This is the size now.';
    detail.textContent = !usable ? '' : !will ? 'Change the width, height or scale, or pick a ready-made size.'
      : all ? `${others.every(p => p.sized) ? `${others.length} of ${total} pages will change. ` : ''}The picture shows page ${pageIndex + 1}.`
      : `Content at ${percent(fit.k)}% of its size now. ${margin ? `Blank margins (striped): ${margin}.` : 'No blank margins.'}`;
    // With a mistake in a field the button stays on, and leads to that field.
    rescale.disabled = !bad && !will;
    rescale.textContent = all ? 'Rescale all pages' : 'Rescale';
  };

  // ---- What they do ----

  const set = (next: Size | null, from: HTMLInputElement | null = null) => {
    size = next;
    typing = from;
    if (next && next.width > 0 && next.height > 0) shape = next.width / next.height;
    update();
  };
  const typeSide = (el: HTMLInputElement) => {
    preset.value = 'custom';
    // Rounded, so the smallest and largest sizes typed in mm are not a hair outside the limits.
    const side = Math.round(Number(el.value) * UNITS[unit] * 1e6) / 1e6;
    set(el === width ? { width: side, height: lock.checked ? side / shape : size?.height ?? 0 }
      : { width: lock.checked ? side * shape : size?.width ?? 0, height: side }, el);
  };
  const rescaleTo = (k: number, from: HTMLInputElement | null = null) => {
    preset.value = 'custom';
    set(atScale(now, shape, k), from);
  };
  const turn = (wide: boolean) => {
    if (!size || size.width > size.height === wide) return;
    if (!SIZES.some(s => s.id === preset.value)) preset.value = 'custom';
    set({ width: size.height, height: size.width });
  };
  const pick = () => {
    const paper = SIZES.find(s => s.id === preset.value), match = preset.value === 'page' ? matched() : undefined;
    const from = preset.value === 'page' ? other : null;
    if (paper) {
      const long = Math.max(paper.w, paper.h), short = Math.min(paper.w, paper.h);
      set(shape > 1 ? { width: long, height: short } : { width: short, height: long });
    } else if (preset.value === 'original') set(now);
    else if (preset.value === 'common') set(common);
    else if (preset.value === 'custom') set(size ?? now);
    else if (!match || match.sized) set(match ? pageSize(match) : null, from);
    else {
      unreadable = null;
      set(null, from);
      const still = () => open && preset.value === 'page' && matched() === match;
      session.pdfPage(match).then(() => { if (still()) set(pageSize(match), from); }, () => { unreadable = match; if (still()) update(); });
    }
  };
  const submit = () => {
    const bad = problem();
    if (bad) bad.el.focus();
    else if (!rescale.disabled) close(true);
  };

  for (const el of [width, height]) el.addEventListener('input', () => typeSide(el));
  scale.addEventListener('input', () => rescaleTo(Number(scale.value) / 100, scale));
  preset.addEventListener('input', pick);
  other.addEventListener('input', pick);
  unitPick.addEventListener('input', () => { unit = unitPick.value as Unit; set(size); });
  for (const el of [width, height, lock, scale, other]) el.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); submit(); } });
  update();

  // The page itself in the preview. Without it, the preview still shows the shapes.
  let drawing = null as RenderHandle | null;
  const drawPage = async () => {
    const k = 400 / Math.max(now.width, now.height);
    const canvas = h('canvas', { width: Math.max(1, Math.round(now.width * k)), height: Math.max(1, Math.round(now.height * k)) });
    drawing = renderToCanvas(pdfPage, page, canvas, k, undefined, page.source ? session.sources.get(page.source)?.ocg : undefined);
    await drawing.promise.finally(() => { drawing = null; });
    await drawAnnotsOnCanvas(canvas, page, k);
    content.append(canvas);
  };
  drawPage().catch(err => { if (!isCancelled(err)) console.warn('Page preview', err); });

  // A long document takes a moment to measure, so the window opens first.
  commonSize(session, page, () => { if (!open) throw new Error('closed'); }).then(found => {
    common = found;
    if (preset.value === 'common') set(found); else update();
  }, err => { if (open) console.warn('Page sizes', err); });

  const ok = await openDialog('Rescale page', body, [], false, done => {
    close = done;
    // Outside the part that scrolls, so the buttons are always in view.
    body.closest('.dialog')!.append(foot);
    width.select();
  }, true);
  open = false;
  drawing?.cancel();
  if (!ok || !size) return;
  const args: RescaleArgs = preset.value === 'common' ? { mode: 'common' }
    : preset.value === 'page' ? { mode: 'page', reference_page: Number(other.value) }
    : { mode: 'custom', width: size.width, height: size.height };

  const progress = progressDialog(all ? 'Rescale all pages' : 'Rescale page');
  try {
    const { size: got, scales, left } = await rescalePages(session, all ? [...session.pages] : [page], args, () => {
      if (progress.cancelled()) throw new Error('cancelled');
      if (!app.sessions.includes(session)) throw new Error('The document was closed.');
    }, { basis: page, step: (fraction, text) => progress.set(fraction, text) });
    const refused = left.get(page), n = scales.size;
    if (!all && refused) throw refused;
    // Pages left as they were are worth more time to read.
    const why = [...new Set([...left.values()].map(e => e.what))].join(', ');
    const kept = left.size ? ` ${left.size === 1 ? '1 page was' : `${left.size} pages were`} left as before (${why}).` : '';
    if (!all) toast(n ? `Page ${pageIndex + 1} is now ${describe(got)}. Ctrl+Z to undo.` : `Page ${pageIndex + 1} is already ${describe(got)}.`, n ? 'ok' : 'info');
    else toast(`${n === 1 ? '1 page is' : `${n || 'No'} pages are`} now ${describe(got)}.${n ? ' Ctrl+Z to undo.' : ''}${kept}`, n ? 'ok' : 'info', kept ? 9000 : undefined);
  } catch (err) {
    if ((err as Error).message !== 'cancelled') reportError('Rescaling the page', err);
  } finally {
    progress.close();
  }
}
