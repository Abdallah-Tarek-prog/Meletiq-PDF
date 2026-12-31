// The Settings window. Each section changes something you can see straight away, and says plainly
// what it affects. Nothing here changes another section behind your back.

import { readAloudSettings } from './speechbar';
import { getSettings, saveSettings, DEFAULT_PEN, type PenSettings } from '../core/settings';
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
import { tellGraphics } from './graphics';
import {
  allUiThemes, applyUiTheme, contrast, currentUiTheme, deleteCustomUiTheme, deriveVars, saveCustomUiTheme, UI_THEMES, type CustomBase, type UiTheme,
} from './themes';
import { BAR_PLACES, barPlace, type BarPlace } from './selectionbar';
import { toolbarSettings } from './toolbarEditor';

export type SettingsSection = 'appearance' | 'toolbars' | 'pen' | 'pages' | 'study' | 'typing' | 'setups' | 'general';

const SECTIONS: { id: SettingsSection; icon: string; name: string }[] = [
  { id: 'appearance', icon: 'palette', name: 'Appearance' },
  { id: 'toolbars', icon: 'star', name: 'Toolbars and favourites' },
  { id: 'pen', icon: 'tablet', name: 'Pen and tablet' },
  { id: 'pages', icon: 'grid', name: 'Pages, scrolling and saving' },
  { id: 'study', icon: 'book', name: 'Study tools' },
  { id: 'typing', icon: 'text', name: 'Typing and auto-correct' },
  { id: 'setups', icon: 'sparkle', name: 'Quick setups' },
  { id: 'general', icon: 'settings', name: 'General and help' },
];

/** A row with a label, a short explanation and its control. */
function setting(label: string, about: string | HTMLElement, control: HTMLElement) {
  return h('div', { class: 'st-row' }, h('div', { class: 'st-text' }, h('div', { class: 'st-label' }, label), about ? h('div', { class: 'st-about' }, about) : null), h('div', { class: 'st-control' }, control));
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

/** Big clickable cards for a few clear choices, with a small picture each. */
function cards<T extends string>(value: T, options: { id: T; name: string; about?: string; art: HTMLElement | SVGElement }[], change: (v: T) => void) {
  const box = h('div', { class: 'st-cards', role: 'radiogroup' });
  for (const o of options) {
    const b = h('button', { class: `st-card${o.id === value ? ' on' : ''}`, role: 'radio', 'aria-checked': String(o.id === value), onclick: () => {
      box.querySelectorAll('.st-card').forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-checked', String(x === b)); });
      change(o.id);
    } }, h('span', { class: 'st-card-art' }, o.art), h('span', { class: 'st-card-name' }, o.name), o.about ? h('span', { class: 'st-card-about' }, o.about) : null);
    box.append(b);
  }
  return box;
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
  const nav = h('nav', { class: 'st-nav', 'aria-label': 'Settings sections' });
  const main = h('div', { class: 'st-main' });
  const draw = () => {
    clear(nav);
    for (const s of SECTIONS) nav.append(h('button', { class: `st-nav-item${s.id === section ? ' on' : ''}`, onclick: () => { section = s.id; draw(); } }, icon(s.icon, 17), h('span', null, s.name)));
    clear(main);
    const body = section === 'appearance' ? appearance(app, draw) : section === 'toolbars' ? toolbars(app) : section === 'pen' ? penAndTablet(app, draw) : section === 'pages' ? pages(app)
      : section === 'study' ? study(app) : section === 'typing' ? typing(draw) : section === 'setups' ? setups(app, draw) : general(app);
    main.append(h('h2', { class: 'st-h' }, SECTIONS.find(s => s.id === section)!.name), body);
    main.scrollTop = 0;
  };
  draw();
  await openDialog('Settings', h('div', { class: 'settings' }, nav, main), [{ label: 'Done', value: true, primary: true }], true, () => {
    // Start at the top of the section, with the keyboard on its name rather than on a control further down.
    (nav.querySelector('.st-nav-item.on') as HTMLElement | null)?.focus();
    main.scrollTop = 0;
  }, true);
  app.refreshStudy();
}

// ---- Appearance ----

function appearance(app: App, redraw: () => void): HTMLElement {
  const now = currentUiTheme();
  const gallery = h('div', { class: 'st-themes' });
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
    setting('Page colours', 'Changes only how the pages look while reading, never the saved file and never the interface.',
      choice(app.reading, [['normal', 'Normal'], ['night', 'Night: dark pages'], ['sepia', 'Sepia: warm pages']], v => app.setReading(v), 'Page colours')));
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

// ---- Toolbars and favourites ----

function toolbars(app: App): HTMLElement {
  const place = barPlace(getSettings().styleBar), about = Object.values(BAR_PLACES).map(p => `${p.name}: ${p.about[0].toLowerCase()}${p.about.slice(1)}.`).join(' ');
  const page = toolbarSettings(app);
  page.prepend(setting('Formatting bar', `The colours, thickness, angle and other choices for what you select or draw with. ${about}`,
    choice(place, (Object.keys(BAR_PLACES) as BarPlace[]).map(p => [p, BAR_PLACES[p].name] as [BarPlace, string]), v => saveSettings({ styleBar: v }), 'Formatting bar')),
  setting('Live preview', 'What you selected changes on the page while you drag a slider or type a number in the formatting bar. Off, it changes when you let go or press Enter. Either way it is one Undo step.',
    toggle(getSettings().livePreview, v => saveSettings({ livePreview: v }), 'Live preview')));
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
    h('h3', { class: 'st-sub' }, 'Pointer while drawing'),
    cards(pen.cursor, [
      { id: 'cross', name: 'Cross', about: 'Thin crosshair', art: art(`${page}<path d="M20 11v18M11 20h18" stroke="#111" stroke-width="1.4"/>`) },
      { id: 'dot', name: 'Dot', about: 'A small dot at the pen tip', art: art(`${page}<circle cx="20" cy="20" r="3" fill="#111" stroke="#fff" stroke-width="1.5"/>`) },
      { id: 'size', name: 'Pen size', about: 'A ring as wide as the stroke', art: art(`${page}<circle cx="20" cy="20" r="7" fill="none" stroke="#fff" stroke-width="3"/><circle cx="20" cy="20" r="7" fill="none" stroke="#111" stroke-width="1.2"/>`) },
      { id: 'arrow', name: 'Arrow', about: 'The normal pointer', art: art(`${page}<path d="M15 10v17l4.5-4.5 3 6.5 3-1.4-3-6.3h6z" fill="#111" stroke="#fff" stroke-width="1.2"/>`) },
      { id: 'none', name: 'Hidden', about: 'Only the ink shows', art: art(page) },
    ], v => set({ cursor: v })),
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

// ---- Pages, scrolling and saving ----

function pages(app: App): HTMLElement {
  const s = getSettings();
  return h('div', { class: 'st-section' },
    setting('The Pages button opens', 'The page editor fills the window with large pages to tick, rotate, delete, insert and drag. The side list is narrow and stays beside the document.',
      choice(s.pagesView, [['editor', 'Full-screen page editor'], ['sidebar', 'Side list']], v => { saveSettings({ pagesView: v }); if (v === 'sidebar') app.pageEditor.close(); }, 'Pages button')),
    setting('Mouse wheel zooms', 'On: the wheel zooms where the pointer is, and Shift with the wheel scrolls. Off: the wheel scrolls, and Ctrl with the wheel zooms. A touchpad pinch always zooms.',
      toggle(s.wheelZooms, v => saveSettings({ wheelZooms: v }), 'Mouse wheel zooms')),
    setting('Reopen last session', 'Reopens file tabs in their previous order after a restart or crash. Files that cannot be reopened are skipped with a short notice.', toggle(s.reopenSession, v => saveSettings({ reopenSession: v }), 'Reopen last session')),
    setting('Page and zoom controls', 'Hidden keeps the whole window for the page; Ctrl+G shows or hides them. Floating puts them in the bottom corners. Bottom bar puts them in a strip under the page.', choice(s.pageControls, [['hidden', 'Hidden'], ['floating', 'Floating'], ['bar', 'Bottom bar']], v => saveSettings({ pageControls: v }), 'Page and zoom controls')),
    setting('Reopen at the page I left', 'Documents open again where you stopped reading.', toggle(s.reopenAtLastPage, v => saveSettings({ reopenAtLastPage: v }), 'Reopen at the page I left')),
    setting('Scripts and actions in PDFs', 'Some PDFs run small programs: a button that plays a video, a message when a page opens, or a form that adds up totals. "All PDFs" runs them in any file, wherever it came from. They cannot read your files, but they can show messages, open web pages and change form fields. "Only PDFs made on this PC" runs them in files this app saved here, or that you allowed; others ask first. Off saves memory: the script engine is never loaded. Buttons that only go to a page or open a link always work.',
      choice(s.pdfScripts, [['all', 'All PDFs'], ['own', 'Only PDFs made on this PC'], ['off', 'Off']], v => saveSettings({ pdfScripts: v }), 'Scripts and actions in PDFs')),
    setting('Ask before a PDF opens a web page', 'A script in a PDF can open a web page by itself, and the address can carry what you typed into a form. Off, it opens straight away. On, you see the address first and choose. Links and buttons you press yourself, and PDFs made on this PC, never ask.',
      toggle(s.askWebPages, v => saveSettings({ askWebPages: v }), 'Ask before a PDF opens a web page')),
    h('h3', { class: 'st-sub' }, 'Scrolling and speed'),
    setting('Sharp, fast pages', 'Lines each page up with the pixels of your screen. Pages look sharper and scroll more smoothly.', toggle(s.sharpScroll, v => saveSettings({ sharpScroll: v }), 'Sharp, fast pages')),
    setting('Fast night and sepia', 'Paints the night or sepia look once for each page, so those modes scroll about as fast as normal pages. Uses about 10 MB more for each page on screen.', toggle(s.fastColours, v => saveSettings({ fastColours: v }), 'Fast night and sepia')),
    setting('Use the graphics card', 'Keeps scrolling at your screen’s full speed, 165 frames a second on a 165 Hz screen, but can use about 800 MB more memory. Takes effect the next time Meletiq PDF starts.', toggle(s.graphicsCard, v => {
      saveSettings({ graphicsCard: v });
      tellGraphics();
      toast(`The graphics card will be ${v ? 'used' : 'off'} the next time Meletiq PDF starts.`, 'ok');
    }, 'Use the graphics card')),
    setting('Smoother zoom (uses more memory)', 'Scales the pages immediately during a gesture and redraws them when you pause.', toggle(s.smootherZoom, v => saveSettings({ smootherZoom: v }), 'Smoother zoom (uses more memory)')),
    setting('Use less memory for page rendering', 'Uses smaller page images and skips the extra detail layer. Pages look softer at high zoom.', toggle(s.lowMemoryRendering, v => saveSettings({ lowMemoryRendering: v }), 'Use less memory for page rendering')),
    h('h3', { class: 'st-sub' }, 'Saving'),
    setting('Save as pictures when nothing else works', h('span', null, h('strong', { class: 'st-warn' }, 'Not recommended. '), 'Files grow many times bigger, and the real text, links and contents list are lost. If a file cannot be saved, Meletiq PDF shows why and offers Save as. With this on, a separate file made of page pictures is offered too, only when no real copy can be made. It never replaces your file.'),
      toggle(s.pictureSave, v => saveSettings({ pictureSave: v }), 'Save as pictures when nothing else works (not recommended)')),
    h('div', { class: 'st-tips' },
      h('h3', { class: 'st-sub' }, 'Ways to move around'),
      h('ul', null,
        h('li', null, 'Hold the mouse wheel down and move the pointer to scroll; let go to stop. Or click the wheel once, move to scroll, and click again to stop. Hold Space and drag to pan.'),
        h('li', null, 'Keyboard: arrows scroll, Left and Right turn the page when it fits the window, Space scrolls a screen (Shift+Space goes back), Ctrl+G goes to a page number, and Alt+Left and Alt+Right go back and forward through the pages you stayed on for 5 seconds or more.'),
        h('li', null, 'Pinch on the touchpad, or hold Ctrl and turn the wheel, to zoom right where the pointer is.'),
        h('li', null, 'On a touch screen, one finger moves the page and two fingers pinch to zoom.'),
        h('li', null, 'Two fingers on the touchpad scroll up, down and sideways.'))));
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
  const grid = h('div', { class: 'set-grid' });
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
  const s = getSettings();
  const author = h('input', { type: 'text', class: 'st-input', value: s.author, 'aria-label': 'Your name' });
  author.addEventListener('change', () => saveSettings({ author: author.value.trim() || 'Meletiq PDF user' }));
  return h('div', { class: 'st-section' },
    setting('Your name', 'Shown on comments and markups you add.', author),
    setting('AI agents', 'Allow agents on this Windows account to read and edit open PDFs. Agent additions are marked and can be undone. Scripts they add are trusted when saved here.',
      toggle(s.agentAccess, v => saveSettings({ agentAccess: v }), 'AI agents')),
    agentSetupLine() ? setting('Connect an agent', 'Once, for Claude Code: copy this line, paste it into a terminal and press Enter, then start Claude Code again. Other agents can use the same program with --mcp.',
      h('button', { class: 'btn small', onclick: safe(async () => { await navigator.clipboard.writeText(agentSetupLine()); toast('Copied. Paste it into a terminal.', 'ok'); }, 'Copying') }, 'Copy the setup line')) : null,
    updateControls(),
    setting('Recently closed documents', `Kept for ${CLOSED_DAYS} days on the Home screen, then forgotten. Only a link to each file is kept, never a copy.`,
      h('button', { class: 'btn small', onclick: safe(async () => { await clearClosed(); toast('The recently closed list is empty.', 'ok'); }) }, 'Clear the list')),
    window.chrome?.webview ? setting('Error log', 'Every error, failed save and crash is written to a file beside the installed program, with the memory in use and what was pressed just before. It stays on this PC, and holds no document names or text.',
      h('button', { class: 'btn small', onclick: () => window.chrome?.webview?.postMessage({ type: 'open-log' }) }, 'Open the log folder')) : null,
    h('h3', { class: 'st-sub' }, 'Help'),
    setting('Feature guide', 'A short illustrated tour of what Meletiq PDF does that other PDF apps do not. It also opens by itself after each update.',
      h('button', { class: 'btn small', onclick: () => app.showGuide() }, 'Show the guide')),
    setting('Keyboard shortcuts', 'Xodo’s keys, plus Meletiq PDF’s own. Change any of them.', h('button', { class: 'btn small', onclick: () => app.showHelp() }, 'Show shortcuts')));
}
