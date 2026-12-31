// The Settings window. Each section changes something you can see straight away, and says plainly
// what it affects. Nothing here changes another section behind your back. What is easier to see than
// to read has a picture, and the scrolling and zoom settings have a short film of off beside on.

import { readAloudSettings } from './speechbar';
import { DEFAULTS, getSettings, saveSettings, DEFAULT_PEN, type PenSettings, type Settings } from '../core/settings';
import { CLOSED_DAYS, clearClosed } from '../features/library';
import { updateControls } from '../features/updates';
import { allThemes } from '../study/mdthemes';
import { allSets, customSets, saveCustomSets } from '../study/prefsets';
import { agentSetupLine } from '../features/agents';
import { clearIgnoredWords, ignoredWords } from '../study/autocorrect';
import { OCR_LANGUAGES } from '../study/ui';
import type { App } from '../app';
import { colourButton } from './colorpicker';
import { confirmDialog, formDialog, openDialog } from './dialogs';
import { clear, h, icon, safe, toast } from './dom';
import { closeFilms, film, playOver, type FilmName } from './film';
import { tellGraphics } from './graphics';
import {
  allUiThemes, applyUiTheme, contrast, currentUiTheme, deleteCustomUiTheme, deriveVars, saveCustomUiTheme, UI_THEMES, type CustomBase, type UiTheme,
} from './themes';
import { BAR_PLACES, barPlace, type BarPlace } from './selectionbar';
import { keyLabel } from './shortcuts';
import { toolbarSettings } from './toolbarEditor';

export type SettingsSection = 'appearance' | 'scrolling' | 'toolbars' | 'pen' | 'files' | 'study' | 'typing' | 'setups' | 'general';

const SECTIONS: { id: SettingsSection; icon: string; name: string }[] = [
  { id: 'appearance', icon: 'palette', name: 'Appearance' },
  { id: 'scrolling', icon: 'continuous', name: 'Scrolling and zoom' },
  { id: 'toolbars', icon: 'panel', name: 'Window and toolbars' },
  { id: 'pen', icon: 'tablet', name: 'Pen and tablet' },
  { id: 'files', icon: 'folder', name: 'Opening and saving' },
  { id: 'study', icon: 'book', name: 'Study tools' },
  { id: 'typing', icon: 'text', name: 'Typing and auto-correct' },
  { id: 'setups', icon: 'sparkle', name: 'Quick setups' },
  { id: 'general', icon: 'settings', name: 'General and help' },
];

/** A row with a label, a short explanation and its control. */
function setting(label: string, about: string | HTMLElement, control: HTMLElement) {
  return h('div', { class: 'st-row st-item' }, h('div', { class: 'st-text' }, h('div', { class: 'st-label' }, label), about ? h('div', { class: 'st-about' }, about) : null), h('div', { class: 'st-control' }, control));
}

function toggle(on: boolean, change: (v: boolean) => void, label: string) {
  const box = h('input', { type: 'checkbox', class: 'st-switch', checked: on, 'aria-label': label, role: 'switch' });
  box.addEventListener('change', () => change(box.checked));
  return box;
}

function choice<T extends string>(value: T, options: [T, string][], change: (v: T) => void, label: string) {
  const sel = h('select', { class: 'st-select', 'aria-label': label }, ...options.map(([v, t]) => h('option', { value: v, selected: v === value }, t)));
  sel.addEventListener('change', () => change(sel.value as T));
  return sel;
}

/** A setting that is easier to choose from pictures. */
function picks(label: string, about: string, choices: HTMLElement) {
  choices.setAttribute('aria-label', label);
  return h('div', { class: 'st-pick st-item' }, h('div', { class: 'st-label' }, label), about ? h('div', { class: 'st-about' }, about) : null, choices);
}

/** Big clickable cards for a few clear choices, with a small picture each. */
function cards<T extends string>(value: T, options: { id: T; name: string; about?: string; art: HTMLElement | SVGElement }[], change: (v: T) => void, kind = '') {
  const box = h('div', { class: `st-cards ${kind}`, role: 'radiogroup' });
  for (const o of options) {
    const b = h('button', { class: `st-card${o.id === value ? ' on' : ''}`, role: 'radio', 'aria-checked': String(o.id === value), onclick: () => {
      box.querySelectorAll('.st-card').forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-checked', String(x === b)); });
      change(o.id);
    } }, h('span', { class: 'st-card-art' }, o.art), h('span', { class: 'st-card-name' }, o.name), o.about ? h('span', { class: 'st-card-about' }, o.about) : null);
    box.append(b);
  }
  return box;
}

/** A few choices that need a sentence each. */
function options<T extends string>(value: T, list: { id: T; name: string; about: string }[], change: (v: T) => void) {
  const name = `st-${++groups}`;
  return h('div', { class: 'st-options', role: 'radiogroup' }, ...list.map(o => h('label', { class: 'st-option' },
    h('input', { type: 'radio', name, value: o.id, checked: o.id === value, onchange: () => change(o.id) }), h('span', null, h('span', { class: 'st-option-name' }, o.name), h('span', { class: 'st-about' }, o.about)))));
}
let groups = 0;

type Spot = 'title' | 'tabs' | 'bottom' | 'over' | 'corners' | 'side' | 'full' | 'none';
/** A small drawing of the window, with the part a choice is about in the accent colour. */
function where(spot: Spot) {
  const box = (cls: string, ...inside: HTMLElement[]) => h('span', { class: cls }, ...inside);
  return h('span', { class: 'wh', 'data-spot': spot, 'aria-hidden': 'true' }, box('wh-title', box('wh-name')), box('wh-tabs'), box('wh-strip'),
    box('wh-body', box('wh-side', box('wh-thumb'), box('wh-thumb'), box('wh-thumb')), box('wh-page', box('wh-line'), box('wh-line'), box('wh-line short')), box('wh-over'), box('wh-corner'), box('wh-corner end'),
      box('wh-grid', ...Array.from({ length: 8 }, () => box('wh-thumb')))), box('wh-foot'));
}

/** A small picture of the whole window in a theme's colours. */
function themeMini(t: UiTheme, live = false) {
  return h('span', { class: `theme-scope theme-mini${live ? ' live' : ''}`, 'data-ui-theme': t.id, 'aria-hidden': 'true' },
    h('span', { class: 'tm-title' }, h('span', { class: 'tm-dot' }), h('span', { class: 'tm-dot' }), h('span', { class: 'tm-dot' })),
    h('span', { class: 'tm-tools' }, ...Array.from({ length: 6 }, (_, i) => h('span', { class: `tm-tool${i === 2 ? ' on' : ''}` }))),
    h('span', { class: 'tm-body' },
      h('span', { class: 'tm-side' }, h('span', { class: 'tm-line' }), h('span', { class: 'tm-line short' }), h('span', { class: 'tm-line' })),
      h('span', { class: 'tm-canvas' }, h('span', { class: 'tm-page' }, h('span', { class: 'tm-text' }), h('span', { class: 'tm-text' }), h('span', { class: 'tm-text short' }), h('span', { class: 'tm-mark' })))));
}

export async function openSettings(app: App, start: SettingsSection = 'appearance') {
  let section = start;
  const search = h('input', { type: 'search', class: 'st-input st-search', placeholder: 'Find a setting', 'aria-label': 'Find a setting', dataset: { escape: 'empties' } });
  const list = h('nav', { class: 'st-list', 'aria-label': 'Settings sections' });
  const nav = h('div', { class: 'st-nav' }, search, list);
  const main = h('div', { class: 'st-main' });
  const bodyOf = (id: SettingsSection): HTMLElement => id === 'appearance' ? appearance(app, draw) : id === 'scrolling' ? scrolling(draw) : id === 'toolbars' ? toolbars(app) : id === 'pen' ? penAndTablet(app, draw) : id === 'files' ? files()
    : id === 'study' ? study(app) : id === 'typing' ? typing(draw) : id === 'setups' ? setups(app, draw) : general(app);
  /** The settings that have every word that was typed, from all the sections. They work as they do in their own. */
  const found = (words: string[]) => {
    const parts: HTMLElement[] = [];
    for (const s of SECTIONS) {
      const hits = [...bodyOf(s.id).querySelectorAll<HTMLElement>('.st-item')].filter(el => { const text = `${el.textContent} ${el.dataset.find ?? ''} ${s.name}`.toLowerCase(); return words.every(w => text.includes(w)); });
      if (hits.length) parts.push(h('div', { class: 'st-section' }, h('h3', { class: 'st-sub' }, h('button', { class: 'st-go', onclick: () => { search.value = ''; section = s.id; draw(); } }, s.name, icon('chevRight', 14))), ...hits));
    }
    return parts;
  };
  function draw() {
    const words = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean), at = main.scrollTop, same = main.dataset.shows === section && !words.length;
    clear(list);
    for (const s of SECTIONS) {
      const on = !words.length && s.id === section;
      list.append(h('button', { class: `st-nav-item${on ? ' on' : ''}`, 'aria-current': on ? 'page' : undefined, onclick: () => { search.value = ''; section = s.id; delete main.dataset.shows; draw(); } }, icon(s.icon, 17), h('span', null, s.name)));
    }
    closeFilms();
    clear(main);
    if (words.length) {
      const parts = found(words);
      main.append(h('h2', { class: 'st-h' }, 'Found'), ...(parts.length ? parts : [h('p', { class: 'st-lead' }, `No setting has “${search.value.trim()}” in it. Try one shorter word, such as “zoom” or “memory”.`)]));
    } else main.append(h('h2', { class: 'st-h' }, SECTIONS.find(s => s.id === section)!.name), bodyOf(section));
    main.dataset.shows = words.length ? '' : section;
    main.scrollTop = same ? at : 0;
  }
  search.addEventListener('input', draw);
  search.addEventListener('keydown', e => { if (e.key === 'Escape' && search.value) { e.preventDefault(); e.stopPropagation(); search.value = ''; draw(); } });
  draw();
  await openDialog('Settings', h('div', { class: 'settings' }, nav, main), [{ label: 'Done', value: true, primary: true }], true, () => {
    // Start at the top of the section, with the keyboard on its name rather than on a control further down.
    (list.querySelector('.st-nav-item.on') as HTMLElement | null)?.focus();
    main.scrollTop = 0;
  }, true);
  closeFilms();
  app.refreshStudy();
}

// ---- Appearance ----

function appearance(app: App, redraw: () => void): HTMLElement {
  const now = currentUiTheme();
  const gallery = h('div', { class: 'st-themes st-item', 'data-find': 'theme interface dark light colours' });
  const drawGallery = () => {
    clear(gallery);
    const current = currentUiTheme();
    for (const t of allUiThemes()) {
      const card = h('button', { class: `st-theme${t.id === current ? ' on' : ''}`, title: `Use ${t.name}`, onclick: () => { applyUiTheme(t.id); app.refreshStudy(); drawGallery(); } },
        themeMini(t), h('span', { class: 'st-theme-name' }, icon(t.dark ? 'moon' : 'sun', 13), t.name, t.id === current ? h('span', { class: 'st-badge' }, 'In use') : null));
      gallery.append(t.custom ? h('div', { class: 'st-theme-wrap' }, card,
        h('div', { class: 'st-theme-tools' },
          h('button', { class: 'btn small', onclick: () => { void themeEditor(app, t).then(() => redraw()); } }, 'Edit'),
          h('button', { class: 'btn small', onclick: safe(async () => { if (await confirmDialog(`Delete “${t.name}”?`, 'Your other themes stay.', 'Delete', true)) { deleteCustomUiTheme(t.id); app.refreshStudy(); redraw(); } }) }, 'Delete'))) : card);
    }
    gallery.append(h('button', { class: 'st-theme new', onclick: () => { void themeEditor(app).then(() => redraw()); } },
      h('span', { class: 'st-theme-plus' }, icon('plus', 22), h('span', null, 'Make your own')), h('span', { class: 'st-theme-name' }, 'Five colours, every shade worked out for you')));
  };
  drawGallery();
  void now;
  return h('div', { class: 'st-section' },
    h('p', { class: 'st-lead' }, 'The interface theme colours the window around your document: the title bar, toolbars, panels and menus. Click a theme to try it straight away.'),
    gallery,
    h('h3', { class: 'st-sub' }, 'Page colours'),
    picks('While you read', 'Changes only how the pages look, never the saved file.', cards(app.reading, ([['normal', 'Normal', 'As the author made them'], ['night', 'Night', 'Dark pages, light words'], ['sepia', 'Sepia', 'Warm, like old paper']] as const)
      .map(([id, name, about]) => ({ id, name, about, art: h('img', { src: `settings/colour-${id}.webp`, alt: '', draggable: false }) })), v => app.setReading(v), 'pictures')));
}

/** Make or edit a theme from five colours, with a live picture of the window. */
async function themeEditor(app: App, editing?: UiTheme) {
  const startFrom = editing?.custom ?? { chrome: '#202325', surface: '#25292b', canvas: '#141718', text: '#ebeeeb', accent: '#9ac5ae' };
  const base: CustomBase = { ...startFrom };
  const name = h('input', { type: 'text', class: 'st-input', value: editing?.name ?? 'My theme', 'aria-label': 'Theme name' });
  const preview = h('div', { class: 'st-editor-preview' });
  const warn = h('p', { class: 'st-warn', role: 'status' });
  const paint = () => {
    const vars = deriveVars(base);
    const mini = themeMini({ id: 'editing', name: '', dark: false, swatch: [base.chrome, base.canvas, base.accent] }, true);
    for (const [k, v] of Object.entries(vars)) if (k.startsWith('--')) mini.style.setProperty(k, v);
    preview.replaceChildren(mini);
    const c = contrast(base.text, base.surface);
    warn.textContent = c < 4.5 ? `The text is hard to read on the panels (contrast ${c.toFixed(1)} to 1, aim for at least 4.5). Try a lighter or darker text colour.` : '';
  };
  const pick = (key: keyof CustomBase, label: string, about: string) => setting(label, about, colourButton(base[key], c => { base[key] = c; paint(); }, label));
  const startList = h('div', { class: 'st-starts' }, h('span', { class: 'muted' }, 'Start from:'), ...UI_THEMES.map(t => h('button', {
    class: 'st-start', title: `Start from ${t.name}`, style: { background: `linear-gradient(135deg, ${t.swatch[0]} 0 50%, ${t.swatch[2]} 50%)` }, 'aria-label': `Start from ${t.name}`,
    onclick: () => {
      const probe = h('div', { class: 'theme-scope', 'data-ui-theme': t.id, style: { display: 'none' } });
      document.body.append(probe);
      const cs = getComputedStyle(probe);
      const get = (v: string) => cs.getPropertyValue(v).trim();
      Object.assign(base, { chrome: get('--chrome'), surface: get('--surface'), canvas: get('--canvas-bg'), text: get('--text'), accent: get('--accent') });
      probe.remove();
      editorBody.replaceWith(editorBody = buildBody());
      paint();
    },
  })));
  const buildBody = () => h('div', { class: 'st-editor-fields' },
    setting('Name', '', name),
    pick('chrome', 'Title bar and toolbar', 'The strip at the top of the window'),
    pick('surface', 'Panels and menus', 'Side lists, dialogs and drop-downs'),
    pick('canvas', 'Behind the pages', 'The area around each page'),
    pick('text', 'Text', 'Words on panels and menus'),
    pick('accent', 'Accent', 'Chosen buttons, links and highlights'));
  let editorBody = buildBody();
  paint();
  const ok = await openDialog(editing ? `Edit “${editing.name}”` : 'Make your own theme',
    h('div', { class: 'st-editor' }, h('div', null, startList, editorBody, warn), preview),
    [{ label: 'Cancel', value: false }, { label: 'Save and use', value: true, primary: true }], false, undefined, true);
  if (!ok) return;
  const id = saveCustomUiTheme({ id: editing?.id, name: name.value, base });
  applyUiTheme(id);
  app.refreshStudy();
  toast(`“${name.value.trim() || 'My theme'}” is in use.`, 'ok');
}

// ---- Scrolling and zoom ----

/** The choices with a film, and what we recommend: the settings a new copy of the app has. */
const FILMED: { key: 'smootherZoom' | 'fastColours' | 'graphicsCard' | 'lowMemoryRendering'; film: FilmName; slowed?: boolean; label: string; about: string; costs: string[]; find: string }[] = [
  { key: 'smootherZoom', film: 'smooth-zoom', label: 'Smooth zoom', find: 'wheel pinch jump', costs: [],
    about: 'The page follows the wheel as it grows and shrinks, then turns sharp when you stop. Off, it jumps from size to size.' },
  { key: 'fastColours', film: 'night', slowed: true, label: 'Fast night and sepia', find: 'dark colours speed smooth scroll', costs: ['About 10 MB more memory for each page on screen'],
    about: 'Dark and sepia pages scroll as fast as white ones. Off, their colours are worked out again for every movement, which is slower.' },
  { key: 'graphicsCard', film: 'graphics-card', slowed: true, label: 'Use the graphics card', find: 'GPU speed smooth scroll zoom memory', costs: ['About 800 MB more memory', 'Starts the next time you open Meletiq PDF'],
    about: 'Zooming gets a little smoother. Scrolling is usually at your screen’s full speed without it, so turn it on only if pages still stutter, as on a 4K screen.' },
  { key: 'lowMemoryRendering', film: 'memory', label: 'Save memory', find: 'less memory page rendering soft', costs: ['About 70 to 100 MB less memory'],
    about: 'For a PC that is short of memory. Pages look softer when you zoom in.' },
];

function scrolling(redraw: () => void): HTMLElement {
  const s = getSettings(), changed = FILMED.filter(f => s[f.key] !== DEFAULTS[f.key]);
  const set = (key: keyof Settings, v: boolean) => {
    saveSettings({ [key]: v });
    if (key === 'graphicsCard') { tellGraphics(); toast(`The graphics card will be ${v ? 'used' : 'off'} the next time Meletiq PDF starts.`, 'ok'); }
  };
  const state = h('div', { class: `st-state${changed.length ? ' changed' : ''}`, role: 'status' }, icon(changed.length ? 'settings' : 'check', 18), h('span', null, changed.length
    ? `Changed from what we recommend: ${changed.map(f => f.label).join(', ')}.` : 'You have the recommended settings: smooth scrolling and zoom, without extra memory.'),
  changed.length ? h('button', { class: 'btn small', onclick: () => { for (const f of changed) set(f.key, DEFAULTS[f.key]); redraw(); } }, 'Use the recommended settings') : null);
  const rows = FILMED.map(f => {
    const on = s[f.key], best = DEFAULTS[f.key], view = film(f.film, `${f.label}, off beside on`, { both: true, slowed: f.slowed });
    const row = h('div', { class: 'st-film st-item', 'data-find': f.find }, view.el, h('div', { class: 'st-text' }, h('div', { class: 'st-label' }, f.label), h('div', { class: 'st-about' }, f.about),
      h('ul', { class: 'st-facts' }, h('li', { class: on === best ? 'ok' : 'differs' }, `Recommended: ${best ? 'on' : 'off'}`), ...f.costs.map(c => h('li', null, c)))),
    h('div', { class: 'st-control' }, toggle(on, v => { set(f.key, v); redraw(); refocus(f.label); }, f.label)));
    playOver(row, view);
    return row;
  });
  const wheel = (id: 'scrolls' | 'zooms', name: string, about: string) => { const view = film(`wheel-${id}`, name); return { id, name, about, view, art: view.el }; };
  const turns = [wheel('scrolls', 'Scrolls the pages', 'Hold Ctrl while you turn it to zoom.'), wheel('zooms', 'Zooms', 'Hold Shift while you turn it to scroll.')];
  const choose = cards(s.wheelZooms ? 'zooms' : 'scrolls', turns, v => saveSettings({ wheelZooms: v === 'zooms' }), 'films');
  turns.forEach((o, i) => playOver(choose.children[i] as HTMLElement, o.view));
  const key = (id: string) => keyLabel(id).split(', ')[0].replace(/\+\+$/, '+Plus').replace(/\+[−-]$/, '+Minus'), keys = (...names: string[]) => names.map(n => h('kbd', null, n)), or = (...parts: (Node | string)[]) => h('td', null, ...parts);
  const ways: [string, HTMLElement, HTMLElement][] = [
    ['Scroll', or('Turn the wheel, use two fingers on a touchpad, or one on a touch screen'), or(...keys('↑', '↓'), ' or ', ...keys('Space'), ' for a whole screen')],
    ['Zoom', or('Ctrl and the wheel, or pinch. It zooms where the pointer is.'), or(...keys(key('zoom-in')), ' and ', ...keys(key('zoom-out')))],
    ['Move any way you like', or('Hold the wheel down and move the pointer; let go to stop. A quick click keeps going until the next click. Or hold Space and drag.'), or(...keys('←', '→', '↑', '↓'))],
    ['Turn the page', or('Click a page in the side list'), or(...keys('←', '→'), ' when the page fits the window')],
    ['Go to a page', or('Type its number in the page controls'), or(...keys(key('go-to-page')))],
    ['Go back to where you read', or(''), or(...keys(key('view-back')), ' and ', ...keys(key('view-forward')), ', for pages you stayed on for 5 seconds')],
  ];
  return h('div', { class: 'st-section' }, state,
    picks('What the mouse wheel does', 'A touchpad scrolls with two fingers and zooms with a pinch, whatever you choose here.', choose),
    h('h3', { class: 'st-sub' }, 'Smoothness and memory'),
    h('p', { class: 'st-lead' }, 'Point at a setting to see it off and on, side by side.'), ...rows,
    h('details', { class: 'st-more' }, h('summary', null, 'Rarely needed'),
      setting('Line pages up with the screen', 'Keeps the edges of letters from falling between two dots of the screen, which would blur them. Leave it on: on most screens you will not see a difference.', toggle(s.sharpScroll, v => saveSettings({ sharpScroll: v }), 'Line pages up with the screen'))),
    h('h3', { class: 'st-sub' }, 'Ways to move around'),
    h('table', { class: 'st-ways st-item', 'data-find': 'keyboard mouse touchpad keys shortcuts' }, h('thead', null, h('tr', null, h('th', null, 'To'), h('th', null, 'Mouse or touchpad'), h('th', null, 'Keyboard'))),
      h('tbody', null, ...ways.map(([to, mouse, keyboard]) => h('tr', null, h('th', { scope: 'row' }, to), mouse, keyboard)))));
}

/** After the section is drawn again, the keyboard goes back to the switch it was on. */
function refocus(label: string) { document.querySelector<HTMLElement>(`.settings .st-switch[aria-label="${label}"]`)?.focus({ preventScroll: true }); }

// ---- Window and toolbars ----

function toolbars(app: App): HTMLElement {
  const s = getSettings(), places: Record<BarPlace, Spot> = { title: 'title', tabs: 'tabs', bottom: 'bottom', floating: 'over' };
  const page = toolbarSettings(app);
  page.prepend(
    picks('Page number and zoom controls', `When they are hidden, ${keyLabel('go-to-page')} shows them and hides them again.`, cards(s.pageControls, [
      { id: 'hidden', name: 'Hidden', about: 'The whole window is for the page', art: where('none') },
      { id: 'floating', name: 'In the corners', about: 'Over the bottom of the page', art: where('corners') },
      { id: 'bar', name: 'Bottom bar', about: 'In a strip under the page', art: where('bottom') },
    ], v => saveSettings({ pageControls: v }))),
    picks('The Pages button opens', '', cards(s.pagesView, [
      { id: 'editor', name: 'Page editor', about: 'Fills the window: tick, turn, delete, insert and drag pages', art: where('full') },
      { id: 'sidebar', name: 'Side list', about: 'Narrow, and stays beside the document', art: where('side') },
    ], v => { saveSettings({ pagesView: v }); if (v === 'sidebar') app.pageEditor.close(); })),
    picks('Formatting bar', 'The colours, thickness and other choices for what you select or draw with.', cards(barPlace(s.styleBar), (Object.keys(BAR_PLACES) as BarPlace[]).map(id => ({ id, ...BAR_PLACES[id], art: where(places[id]) })), v => saveSettings({ styleBar: v }))),
    setting('Live preview', 'What you selected changes on the page while you drag a slider in the formatting bar. Off, it changes when you let go. Either way it is one Undo step.',
      toggle(s.livePreview, v => saveSettings({ livePreview: v }), 'Live preview')),
    h('h3', { class: 'st-sub' }, 'Tools on the toolbar'));
  return page;
}

// ---- Pen and tablet ----

function penAndTablet(app: App, redraw: () => void): HTMLElement {
  const pen = getSettings().pen;
  const set = (patch: Partial<PenSettings>) => { saveSettings({ pen: { ...getSettings().pen, ...patch } }); app.tools.syncCursor(); };
  const art = (inner: string) => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 40 40'); s.setAttribute('width', '40'); s.setAttribute('height', '40'); s.innerHTML = inner; return s; };
  const page = '<rect x="2" y="2" width="36" height="36" rx="5" fill="#fff"/><path d="M8 26c5-8 9 4 14-4s7 2 10-3" fill="none" stroke="#1a56db" stroke-width="2" stroke-linecap="round"/>';
  const pad = penTestPad(app);
  return h('div', { class: 'st-section' },
    h('p', { class: 'st-lead' }, 'Settings for writing with a graphics tablet or a pen screen. Each pen colour also keeps its own thickness and opacity: set the yellow marker thick once, and it stays thick.'),
    picks('Pointer while drawing', '', cards(pen.cursor, [
      { id: 'cross', name: 'Cross', about: 'Thin crosshair', art: art(`${page}<path d="M20 11v18M11 20h18" stroke="#111" stroke-width="1.4"/>`) },
      { id: 'dot', name: 'Dot', about: 'A small dot at the pen tip', art: art(`${page}<circle cx="20" cy="20" r="3" fill="#111" stroke="#fff" stroke-width="1.5"/>`) },
      { id: 'size', name: 'Pen size', about: 'A ring as wide as the stroke', art: art(`${page}<circle cx="20" cy="20" r="7" fill="none" stroke="#fff" stroke-width="3"/><circle cx="20" cy="20" r="7" fill="none" stroke="#111" stroke-width="1.2"/>`) },
      { id: 'arrow', name: 'Arrow', about: 'The normal pointer', art: art(`${page}<path d="M15 10v17l4.5-4.5 3 6.5 3-1.4-3-6.3h6z" fill="#111" stroke="#fff" stroke-width="1.2"/>`) },
      { id: 'none', name: 'Hidden', about: 'Only the ink shows', art: art(page) },
    ], v => set({ cursor: v }))),
    h('h3', { class: 'st-sub' }, 'Pen and mouse'),
    setting('What can draw', 'With "Only the pen", the mouse and fingers move the page while a drawing tool is chosen, so you never draw by accident.',
      choice(pen.drawWith, [['any', 'Pen, mouse and fingers'], ['pen', 'Only the pen']], v => set({ drawWith: v }), 'What can draw')),
    setting('Pen side button, while held', 'Assign Right Click to the pen button in your tablet driver, then hold it and touch the page.',
      choice(pen.sideButton, [['eraser', 'Erase'], ['select', 'Select by dragging a box'], ['pan', 'Move the page'], ['menu', 'Right-click menu (Windows default)']], v => set({ sideButton: v }), 'Pen side button')),
    setting('Back of the pen erases', 'Turn the pen over to erase, as with a pencil, if your pen has an eraser end.', toggle(pen.tailErases, v => set({ tailErases: v }), 'Back of the pen erases')),
    setting('Write straight away in Read', 'Touching a page with the pen starts writing in Ink, even without choosing a tool. The mouse still selects text.', toggle(pen.autoInk, v => set({ autoInk: v }), 'Write straight away')),
    setting('Smoothing', 'How much shaky lines are evened out. Off keeps every detail. Hold Shift while writing for a straight line.',
      choice(pen.smoothing, [['off', 'Off'], ['light', 'Light'], ['strong', 'Strong']], v => set({ smoothing: v }), 'Smoothing')),
    h('h3', { class: 'st-sub' }, 'Try it here'),
    h('p', { class: 'st-lead' }, 'For tablets such as the XPPen Deco mini7, enable Windows Ink in the tablet driver. The pad shows how Windows reports your pen, its buttons and pressure.'),
    pad,
    h('div', { class: 'row-gap' }, h('button', { class: 'btn small', onclick: () => { saveSettings({ pen: DEFAULT_PEN }); app.tools.syncCursor(); redraw(); toast('Pen settings are back to how they started.', 'ok'); } }, 'Reset pen settings')));
}

/** A small pad that draws and says what Windows reports: pen, mouse or touch, and the pressure. */
function penTestPad(app: App): HTMLElement {
  const canvas = h('canvas', { class: 'st-pad', width: 520, height: 150 });
  const info = h('div', { class: 'st-pad-info' }, 'Draw here with your pen.');
  const ctx = canvas.getContext('2d')!;
  let last: { x: number; y: number } | null = null;
  let pointerId: number | null = null;
  canvas.addEventListener('pointerdown', e => {
    if (pointerId !== null) return;
    pointerId = e.pointerId;
    if (e.isTrusted) canvas.setPointerCapture(e.pointerId);
    last = e.buttons & 1 ? point(e) : null;
    report(e);
  });
  canvas.addEventListener('pointermove', e => {
    report(e);
    if (pointerId !== e.pointerId) return;
    if (!(e.buttons & 1)) { last = null; return; }
    const p = point(e);
    if (!last) { last = p; return; }
    const st = app.tools.style('pen');
    ctx.strokeStyle = st.color;
    ctx.globalAlpha = st.opacity;
    ctx.lineCap = 'round';
    ctx.lineWidth = Math.max(1, st.width * 1.5);
    ctx.beginPath(); ctx.moveTo(last.x, last.y); ctx.lineTo(p.x, p.y); ctx.stroke();
    last = p;
  });
  const end = (e: PointerEvent) => {
    if (e.pointerId !== pointerId) return;
    last = null;
    pointerId = null;
    report(e);
  };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
  canvas.addEventListener('lostpointercapture', end);
  function point(e: PointerEvent) {
    const r = canvas.getBoundingClientRect();
    return { x: (e.clientX - r.left) * canvas.width / r.width, y: (e.clientY - r.top) * canvas.height / r.height };
  }
  function report(e: PointerEvent) {
    const what = e.pointerType === 'pen' ? 'a pen' : e.pointerType === 'touch' ? 'a finger' : 'a mouse';
    const tail = e.pointerType === 'pen' && (e.buttons & 32) ? ', eraser end' : e.pointerType === 'pen' && (e.buttons & 2) ? ', side button held' : '';
    const message = `Windows reports ${what}${tail}${e.pointerType === 'pen' ? `, pressure ${Math.round(e.pressure * 100)}%` : ''}.`
      + (e.pointerType === 'mouse' ? ' If you are using a tablet pen, check Windows Ink in the tablet driver. Mouse-mode pens can draw with "Pen, mouse and fingers".' : '');
    if (info.textContent !== message) info.textContent = message;
  }
  return h('div', { class: 'st-pad-box' }, canvas, info,
    h('button', { class: 'btn small', onclick: () => ctx.clearRect(0, 0, canvas.width, canvas.height) }, 'Clear'));
}

// ---- Opening and saving ----

function files(): HTMLElement {
  const s = getSettings();
  return h('div', { class: 'st-section' },
    h('h3', { class: 'st-sub' }, 'When Meletiq PDF starts'),
    setting('Reopen the files you had open', 'Your tabs come back in the same order, also after a crash. A file that has moved is skipped, and you are told.', toggle(s.reopenSession, v => saveSettings({ reopenSession: v }), 'Reopen the files you had open')),
    setting('Continue at the page you left', 'Each document opens where you stopped reading.', toggle(s.reopenAtLastPage, v => saveSettings({ reopenAtLastPage: v }), 'Continue at the page you left')),
    setting('Recently closed documents', `Kept for ${CLOSED_DAYS} days on the Home screen, then forgotten. Only a link to each file is kept, never a copy.`,
      h('button', { class: 'btn small', onclick: safe(async () => { await clearClosed(); toast('The recently closed list is empty.', 'ok'); }) }, 'Clear the list')),
    h('h3', { class: 'st-sub' }, 'Files that do things by themselves'),
    picks('Scripts in PDFs', 'Some PDFs run small programs: a button that plays a video, or a form that adds up totals. They cannot read your files, but they can show messages, open web pages and change form fields. Buttons that only go to a page or open a link always work.', options(s.pdfScripts, [
      { id: 'all', name: 'Run them in every PDF', about: 'Wherever the file came from.' },
      { id: 'own', name: 'Only in PDFs made on this PC', about: 'Files saved here by Meletiq PDF, or that you allowed. Others ask first.' },
      { id: 'off', name: 'Never', about: 'Uses the least memory.' },
    ], v => saveSettings({ pdfScripts: v }))),
    setting('Ask before a PDF opens a web page', 'You see the address first and choose. A script can put what you typed into a form in that address. Links you press yourself never ask, and neither do PDFs made on this PC.',
      toggle(s.askWebPages, v => saveSettings({ askWebPages: v }), 'Ask before a PDF opens a web page')),
    h('h3', { class: 'st-sub' }, 'When a file cannot be saved'),
    h('p', { class: 'st-lead' }, 'Meletiq PDF tells you why and offers Save as. Your file is never replaced by a damaged one.'),
    h('div', { class: 'st-film st-item', 'data-find': 'save pictures last resort' },
      h('div', { class: 'film both words', role: 'img', 'aria-label': 'Real words beside the same words saved as a picture, both at 500%' }, h('img', { src: 'settings/words.webp', alt: '', draggable: false }), h('span', { class: 'film-word' }, 'Real text'), h('span', { class: 'film-word on' }, 'As a picture')),
      h('div', { class: 'st-text' }, h('div', { class: 'st-label' }, 'Also offer a copy made of pictures'),
        h('div', { class: 'st-about' }, 'A separate file, only when no real copy can be made. Its words cannot be selected or searched, its links are gone, and it is many times bigger.'),
        h('ul', { class: 'st-facts' }, h('li', { class: s.pictureSave ? 'differs' : 'ok' }, 'Not recommended'))),
      h('div', { class: 'st-control' }, toggle(s.pictureSave, v => saveSettings({ pictureSave: v }), 'Also offer a copy made of pictures (not recommended)'))));
}

// ---- Study tools ----

function study(app: App): HTMLElement {
  const s = getSettings();
  return h('div', { class: 'st-section' },
    setting('Word lookup', 'When on, double-click a word to see its meaning, pronunciation and Arabic. Selecting text never opens it by itself: use the book button over a selection, or press D. Also on the Edit toolbar.',
      toggle(app.study.lookupOn, v => app.study.toggleLookup(v), 'Word lookup')),
    setting('Online dictionaries', 'When online, read the Cambridge, Oxford and Longman pages for the word, with their recordings.',
      toggle(s.onlineDict, v => saveSettings({ onlineDict: v }), 'Online dictionaries')),
    setting('Dictionary shown first', '', choice(s.dictTab, [['cambridge', 'Cambridge English–Arabic'], ['oxford', "Oxford Learner's"], ['longman', 'Longman'], ['quick', 'Quick (offline)']], v => saveSettings({ dictTab: v }), 'Dictionary shown first')),
    setting('Language in pictures', 'Used by Read picture and OCR.', choice(s.ocrLang, OCR_LANGUAGES.map(l => [l.value, l.label] as [string, string]), v => saveSettings({ ocrLang: v }), 'Language in pictures')),
    setting('Look of new Markdown notes', '', h('div', { class: 'row-gap' },
      choice(s.mdTheme, allThemes().map(t => [t.id, t.name] as [string, string]), v => saveSettings({ mdTheme: v }), 'Note look'),
      h('button', { class: 'btn small', onclick: safe(() => app.study.themesDialog(getSettings().mdTheme), 'Themes') }, 'Edit note themes…'))),
    readAloudSettings(setting));
}

// ---- Typing ----

function typing(redraw: () => void): HTMLElement {
  const s = getSettings();
  const words = ignoredWords();
  return h('div', { class: 'st-section' },
    h('p', { class: 'st-lead' }, 'While you type in text boxes, callouts, comments and Markdown notes. Only English words are changed; Arabic and other languages are left as typed. Press Backspace straight after a correction to put back what you typed.'),
    setting('Correct spelling as I type', 'Fixes common slips when you finish a word: "teh" becomes "the", "dont" becomes "don’t", a lone "i" becomes "I", and "THe" becomes "The".',
      toggle(s.autocorrect, v => { saveSettings({ autocorrect: v }); redraw(); }, 'Correct spelling as I type')),
    setting('Capital letter at the start of each sentence', 'After a full stop, question mark or exclamation mark, and at the start of a box or line. Short forms such as "e.g." do not count.',
      (() => { const t = toggle(s.autoCapitalize, v => saveSettings({ autoCapitalize: v }), 'Capital letter at the start of each sentence'); t.disabled = !s.autocorrect; return t; })()),
    setting('Words never corrected', words.length ? `Put back with Backspace, so they are left alone from now on: ${words.slice(0, 40).join(', ')}${words.length > 40 ? '…' : ''}` : 'None yet. A word you put back with Backspace after a correction is added here.',
      h('button', { class: 'btn small', disabled: !words.length, onclick: () => { clearIgnoredWords(); toast('Those words will be corrected again.', 'ok'); redraw(); } }, 'Clear the list')));
}

// ---- Quick setups ----

function setups(app: App, redraw: () => void): HTMLElement {
  const active = getSettings().prefSet;
  const grid = h('div', { class: 'set-grid st-item' });
  for (const set of allSets()) {
    grid.append(h('div', { class: `set-card${set.id === active ? ' on' : ''}` },
      h('div', { class: 'set-swatches' }, ...[set.highlight, set.pen, set.textColor].map(c => h('span', { style: { background: c } }))),
      h('div', { class: 'set-name' }, set.name),
      h('div', { class: 'set-about' }, set.about),
      h('div', { class: 'set-changes' }, `Sets: text in ${set.textFont} ${set.textSize} pt, highlight, pen and marker colours, the note look, ${set.reading === 'normal' ? 'normal' : set.reading} page colours, and word lookup ${set.lookup ? 'on' : 'off'}.`),
      h('div', { class: 'set-actions' },
        h('button', { class: 'btn small', 'data-set': set.id, onclick: safe(async () => { await app.study.applySet(set); redraw(); }, 'Applying') }, set.id === active ? 'In use' : 'Use this'),
        set.builtIn ? null : h('button', { class: 'btn small', onclick: () => { saveCustomSets(customSets().filter(x => x.id !== set.id)); redraw(); } }, 'Remove'))));
  }
  return h('div', { class: 'st-section' },
    h('p', { class: 'st-lead' }, 'A quick setup changes several tool settings at once, for a kind of work. It never changes the interface theme.'),
    grid,
    h('button', {
      class: 'btn small', onclick: safe(async () => {
        const f = await formDialog('Save your current tools as a setup', [{ key: 'name', label: 'Name', type: 'text', placeholder: 'My revision setup' }], 'Save');
        const name = f ? String(f.name).trim() : '';
        if (!name) return;
        const set = app.study.currentAsSet(name);
        saveCustomSets([...customSets(), set]);
        saveSettings({ prefSet: set.id });
        redraw();
      }, 'Saving the setup'),
    }, 'Save my current tools as a setup'));
}

// ---- General and help ----

function general(app: App): HTMLElement {
  const s = getSettings(), updates = updateControls();
  updates.classList.add('st-item');
  const author = h('input', { type: 'text', class: 'st-input', value: s.author, 'aria-label': 'Your name' });
  author.addEventListener('change', () => saveSettings({ author: author.value.trim() || 'Meletiq PDF user' }));
  return h('div', { class: 'st-section' },
    setting('Your name', 'Shown on comments and markups you add.', author),
    setting('AI agents', 'Allow agents on this Windows account to read and edit open PDFs. Agent additions are marked and can be undone. Scripts they add are trusted when saved here.',
      toggle(s.agentAccess, v => saveSettings({ agentAccess: v }), 'AI agents')),
    agentSetupLine() ? setting('Connect an agent', 'Once, for Claude Code: copy this line, paste it into a terminal and press Enter, then start Claude Code again. Other agents can use the same program with --mcp.',
      h('button', { class: 'btn small', onclick: safe(async () => { await navigator.clipboard.writeText(agentSetupLine()); toast('Copied. Paste it into a terminal.', 'ok'); }, 'Copying') }, 'Copy the setup line')) : null,
    updates,
    window.chrome?.webview ? setting('Error log', 'Every error, failed save and crash is written to a file beside the installed program, with the memory in use and what was pressed just before. It stays on this PC, and holds no document names or text.',
      h('button', { class: 'btn small', onclick: () => window.chrome?.webview?.postMessage({ type: 'open-log' }) }, 'Open the log folder')) : null,
    h('h3', { class: 'st-sub' }, 'Help'),
    setting('Feature guide', 'A short illustrated tour of what Meletiq PDF does that other PDF apps do not. It also opens by itself after each update.',
      h('button', { class: 'btn small', onclick: () => app.showGuide() }, 'Show the guide')),
    setting('Keyboard shortcuts', 'Xodo’s keys, plus Meletiq PDF’s own. Change any of them.', h('button', { class: 'btn small', onclick: () => app.showHelp() }, 'Show shortcuts')));
}
