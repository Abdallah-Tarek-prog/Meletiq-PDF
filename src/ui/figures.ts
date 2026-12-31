// The Figures window: search the ready-made figures or browse them by topic, and click one to put it on
// the page. Excalidraw files, more libraries and your own figures come in and go out here too. Thumbnails
// are drawn only while they are in view, so thousands of figures open at once and use little memory.
import type { App } from '../app';
import { looksLikeExcalidraw, type Scene } from '../features/excalidraw';
import { drawFigure, figureTopics, loadCatalog, loadFigure, loadScene, recentFigures, rememberFigure, searchFigures, type FigureHit, type FigureLibrary, type FigureTopic, type InsertAs } from '../features/figures';
import { removeLibrary } from '../features/ownFigures';
import { confirmDialog, openDialog } from './dialogs';
import { h, reportError, toast } from './dom';
import { addDrawing, exportDrawing, insertAs, openFigureFile, readFigures, saveLibrary, setInsertAs, showOnline, type Spot } from './figureFiles';

const BATCH = 120;

const CSS = `
.dialog.wide:has(.fig-dialog){width:min(1000px,100%)}
.fig-dialog{display:grid;grid-template:auto minmax(0,1fr)/220px minmax(0,1fr);gap:12px 14px;height:min(640px,calc(100vh - 120px));padding:2px 8px 4px}
.fig-head{grid-column:1/-1;display:flex;flex-wrap:wrap;align-items:center;gap:6px 14px}
.fig-search{flex:1;min-width:0;height:36px;padding:0 12px;background:var(--surface-2);border:1px solid var(--border);border-radius:var(--radius)}
.fig-count,.fig-hint{color:var(--muted);font-size:12px}
.fig-count{font-variant-numeric:tabular-nums;white-space:nowrap}
.fig-tools{flex-basis:100%;display:flex;flex-wrap:wrap;align-items:center;gap:6px}
.fig-tools .fig-hint{flex:1;min-width:180px}
.fig-own{grid-column:1/-1;display:flex;align-items:center;gap:6px}
.fig-own .fig-title{flex:1}
.fig-more-dialog{display:grid;grid-template-rows:auto auto minmax(0,1fr);gap:10px;height:min(620px,calc(100vh - 180px));padding:2px 8px}
.fig-online{overflow-y:auto;display:flex;flex-direction:column;gap:2px}
.fig-row{display:grid;grid-template-columns:96px minmax(0,1fr) auto;align-items:center;gap:12px;padding:8px;border-bottom:1px solid var(--border)}
.fig-row img,.fig-blank{width:96px;height:64px;object-fit:contain;border-radius:5px;background:#fff}
.fig-row p{display:-webkit-box;overflow:hidden;color:var(--muted);font-size:12px;-webkit-box-orient:vertical;-webkit-line-clamp:2}
.fig-row small{margin-left:6px;color:var(--muted)}
.fig-libs,.fig-grid{overflow-y:auto;padding:2px}
.fig-libs{display:flex;flex-direction:column;gap:1px;padding-right:6px;border-right:1px solid var(--border)}
.fig-lib{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-shrink:0;padding:6px 8px;border-radius:6px;text-align:left}
.fig-lib.sub{padding-left:20px;font-size:12.5px}
.fig-lib span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.fig-lib small{color:var(--muted);font-size:11px;font-variant-numeric:tabular-nums}
.fig-lib:hover{background:var(--surface-2)}
.fig-lib.on{background:var(--accent-soft);color:var(--accent-text);font-weight:600}
.fig-lib:focus-visible,.fig-tile:focus-visible{outline-offset:-2px}
.fig-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(136px,1fr));gap:10px;align-content:start}
.fig-title{grid-column:1/-1;color:var(--muted);font-size:12px;font-weight:650}
.fig-tile+.fig-title{margin-top:8px}
.fig-tile{display:flex;flex-direction:column;min-width:0;padding:6px;border:1px solid var(--border);border-radius:var(--radius);background:var(--surface);text-align:left}
.fig-tile:hover:not(:disabled){border-color:var(--accent);background:var(--surface-2)}
.fig-tile.busy{border-color:var(--accent);opacity:.6}
.fig-thumb{display:block;width:100%;height:104px;border-radius:5px;background:#fff}
.fig-name{margin-top:6px;font-size:12px;font-weight:600;line-height:1.35}
.fig-from{color:var(--muted);font-size:11px;line-height:1.35}
.fig-name,.fig-from{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.fig-more{grid-column:1/-1;height:1px}
.fig-empty{grid-column:1/-1;display:grid;justify-items:center;gap:12px;padding:48px 12px;color:var(--muted);text-align:center}
@media (max-width:640px){.fig-dialog{grid-template:auto 128px minmax(0,1fr)/minmax(0,1fr)}.fig-libs{border-right:0;border-bottom:1px solid var(--border)}}
`;

let styled = false;
function ensureCss() {
  if (styled) return;
  styled = true;
  document.head.append(h('style', null, CSS));
}

/** Where you were looking last, so the next figure starts from there until the app closes. */
const last = { query: '', topic: '', library: '' };

/** The tile an arrow key goes to, or -1 for the search box. Rows can differ in length, so up and down go to the nearest one. */
export function nextTile(tiles: { offsetTop: number; offsetLeft: number }[], at: number, key: string): number {
  if (key === 'ArrowRight') return Math.min(tiles.length - 1, at + 1);
  if (key === 'ArrowLeft') return at - 1;
  const dir = key === 'ArrowDown' ? 1 : -1, from = tiles[at], away = (i: number) => Math.abs(tiles[i].offsetLeft - from.offsetLeft);
  let i = at + dir;
  while (tiles[i]?.offsetTop === from.offsetTop) i += dir;
  if (!tiles[i]) return dir < 0 ? -1 : at;
  let best = i;
  for (const row = tiles[i].offsetTop; tiles[i]?.offsetTop === row; i += dir) if (away(i) < away(best)) best = i;
  return best;
}

/** Chooses whether figures are added as shapes to edit, or as a picture. */
function asSwitch(): HTMLElement {
  const choices: [InsertAs, string, string][] = [
    ['shapes', 'Shapes', 'Add as shapes you can edit one by one'], ['picture', 'Picture', 'Add as one picture with the hand-drawn look'],
  ];
  const buttons = choices.map(([as, label, title]) => h('button', { class: 'seg-btn', title, onclick: () => { setInsertAs(as); mark(); } }, label));
  const mark = () => buttons.forEach((b, i) => { const on = choices[i][0] === insertAs(); b.classList.toggle('active', on); b.setAttribute('aria-pressed', String(on)); });
  mark();
  return h('div', { class: 'seg', role: 'group', 'aria-label': 'Add figures as' }, buttons);
}

/** Opens the window. The figure goes to the spot given, or the middle of what is showing of the current page. */
export async function showFigures(app: App, spot?: Spot) {
  const session = app.session, target = spot ?? app.viewer.pasteTarget(null);
  if (!session || !target) { toast('Open a PDF first.'); return; }
  const { page } = target;
  ensureCss();

  const search = h('input', { class: 'fig-search', type: 'search', placeholder: 'Search figures, such as graph, cell or circuit', 'aria-label': 'Search figures', spellcheck: false, value: last.query });
  const count = h('span', { class: 'fig-count', 'aria-live': 'polite' });
  const hint = h('p', { class: 'fig-hint' }, `Click a figure to put it ${spot ? 'where you clicked' : 'in the middle of what you see'} on page ${session.pages.indexOf(page) + 1}.`);
  const tool = (label: string, title: string, run: () => Promise<unknown>) => h('button', { class: 'btn small', title, onclick: () => void run().catch(err => reportError(label.replace('…', ''), err)) }, label);
  const tools = h('div', { class: 'fig-tools' }, asSwitch(), hint,
    tool('Open file…', 'Add a drawing or a library saved from Excalidraw. You can also paste what you copied there', openFile),
    tool('Get more…', 'Choose from the public Excalidraw libraries on the internet', getMore),
    tool('Export…', 'Copy or save the selected objects, or all on this page, for Excalidraw or as a figure of your own', exportThis));
  const libs = h('div', { class: 'fig-libs', role: 'group', 'aria-label': 'Topics' });
  const grid = h('div', { class: 'fig-grid', role: 'group', 'aria-label': 'Figures' });
  const more = h('div', { class: 'fig-more' });
  const body = h('div', { class: 'fig-dialog' }, h('div', { class: 'fig-head' }, search, count, tools), libs, grid);

  let catalog: FigureLibrary[] = [], recent: FigureHit[] = [], topics: FigureTopic[] = [];
  let hits: FigureHit[] = [], list: FigureHit[] = [], drawn = 0;
  let close = () => {}, busy = false, painting = false;

  // ---- Thumbnails ----

  const hitOf = new WeakMap<HTMLCanvasElement, FigureHit>();
  const shown = new Set<HTMLCanvasElement>(), waiting = new Set<HTMLCanvasElement>();
  const thumbs = new IntersectionObserver(entries => {
    for (const e of entries) {
      const canvas = e.target as HTMLCanvasElement;
      if (e.isIntersecting) { shown.add(canvas); waiting.add(canvas); }
      else { shown.delete(canvas); waiting.delete(canvas); canvas.width = 0; }
    }
    void paintWaiting();
  }, { root: grid, rootMargin: '200px' });

  async function paint(canvas: HTMLCanvasElement) {
    const { library, index } = hitOf.get(canvas)!;
    const figure = await loadFigure(library, index);
    if (!shown.has(canvas)) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2), pad = 16 * dpr;
    const w = canvas.width = Math.round(canvas.clientWidth * dpr), ht = canvas.height = Math.round(canvas.clientHeight * dpr);
    const k = Math.min((w - pad) / figure.width, (ht - pad) / figure.height, 1.5 * dpr);
    if (k <= 0) return;
    const ctx = canvas.getContext('2d')!;
    ctx.translate((w - figure.width * k) / 2, (ht - figure.height * k) / 2);
    drawFigure(ctx, figure, k, 0.7 * dpr);
  }

  /** Draws in short bursts, so scrolling and typing stay smooth. */
  async function paintWaiting() {
    if (painting) return;
    painting = true;
    let started = performance.now();
    for (const canvas of waiting) {
      waiting.delete(canvas);
      try { await paint(canvas); } catch (err) {
        const tile = canvas.closest('button');
        if (tile) { tile.disabled = true; tile.title = String((err as Error).message ?? err); }
      }
      if (performance.now() - started > 8) { await new Promise(requestAnimationFrame); started = performance.now(); }
    }
    painting = false;
  }

  // ---- The list ----

  const end = new IntersectionObserver(entries => { if (entries.some(e => e.isIntersecting)) addTiles(); }, { root: grid, rootMargin: '400px' });

  function tile(hit: FigureHit) {
    const canvas = h('canvas', { class: 'fig-thumb', 'aria-hidden': 'true' });
    hitOf.set(canvas, hit);
    thumbs.observe(canvas);
    const el: HTMLButtonElement = h('button', { class: 'fig-tile', title: `Insert ${hit.name} (${hit.library.title})`, onclick: () => void insert(hit, el) },
      canvas, h('span', { class: 'fig-name' }, hit.name), last.library ? null : h('span', { class: 'fig-from' }, hit.library.title));
    return el;
  }

  function addTiles() {
    const next = list.slice(drawn, drawn + BATCH);
    drawn += next.length;
    more.before(...next.map(tile));
    // Watching it afresh reports its place again, even if it is still in view.
    end.unobserve(more);
    if (drawn < list.length) end.observe(more);
  }

  function stop() {
    thumbs.disconnect();
    end.disconnect();
    shown.clear();
    waiting.clear();
  }

  const heading = (text: string) => h('h3', { class: 'fig-title' }, text);
  /** What you can do with a library you added. */
  const ownBar = (library: FigureLibrary) => h('div', { class: 'fig-own' }, heading(library.title),
    tool('Save as file…', 'Save this library for Excalidraw or another PC', () => saveLibrary(library)),
    tool('Remove', 'Remove this library from your figures. Figures already on a page stay', async () => {
      if (!await confirmDialog('Remove library', `Remove ${library.title} and its ${library.count.toLocaleString()} figure${library.count === 1 ? '' : 's'} from this app? Figures already on a page stay.`, 'Remove', true)) return;
      await removeLibrary(library.id);
      await reload();
    }));
  /** A message in place of the figures. */
  function say(text: string, ...extra: Node[]) {
    grid.replaceChildren(h('div', { class: 'fig-empty', role: 'status' }, h('p', null, text), ...extra));
    count.textContent = '';
  }

  function drawGrid() {
    stop();
    const libraries = new Set(topics.find(t => t.name === last.topic)?.libraries.map(l => l.library));
    list = last.library ? hits.filter(f => f.library.id === last.library) : last.topic ? hits.filter(f => libraries.has(f.library)) : hits;
    drawn = 0;
    grid.scrollTop = 0;
    if (!list.length) { say(`No figure matches “${last.query}”. Try one simpler word.`); return; }
    const first = !last.query && !last.topic && recent.length ? [heading('Recently used'), ...recent.map(tile), heading('All figures')] : [];
    const own = catalog.find(l => l.own && l.id === last.library);
    grid.replaceChildren(...first, ...(own ? [ownBar(own)] : []), more);
    addTiles();
    count.textContent = `${list.length.toLocaleString()} figure${list.length === 1 ? '' : 's'}`;
  }

  function drawTopics() {
    const row = (name: string, n: number, topic = '', library = '', open?: boolean) => {
      const on = topic === last.topic && library === last.library;
      return h('button', {
        class: `fig-lib${library ? ' sub' : ''}${on ? ' on' : ''}`, title: name, dataset: { key: `${topic}/${library}` },
        'aria-current': on ? 'true' : null, 'aria-expanded': open === undefined ? null : String(open),
        onclick: () => { last.topic = topic; last.library = library; draw(); },
      }, h('span', null, name), h('small', null, n.toLocaleString()));
    };
    const had = libs.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.key : undefined;
    // Only the topic you are in lists its libraries, so the whole list stays short.
    libs.replaceChildren(row('All figures', hits.length), ...topics.flatMap(t => {
      const open = t.name === last.topic, own = t.libraries.length > 1;
      return [row(t.name, t.count, t.name, '', own ? open : undefined), ...(open && own ? t.libraries.map(l => row(l.library.title, l.count, t.name, l.library.id)) : [])];
    }));
    // The rows are new, so the one just pressed gets the keyboard back.
    if (had !== undefined) ([...libs.children] as HTMLElement[]).find(b => b.dataset.key === had)?.focus();
  }

  function draw() {
    if (!catalog.length) return; // Still loading, or a message says what went wrong.
    last.query = search.value.trim();
    hits = searchFigures(catalog, last.query);
    topics = figureTopics(hits);
    // A topic or library with no match gives way to the wider list, so a search never looks empty by mistake.
    const topic = topics.find(t => t.name === last.topic);
    if (!topic) last.topic = '';
    if (!topic?.libraries.some(l => l.library.id === last.library)) last.library = '';
    drawTopics();
    drawGrid();
  }

  async function load() {
    say('Loading the figures…');
    try { catalog = await loadCatalog(); } catch (err) {
      say(String((err as Error).message ?? err), h('button', { class: 'btn small', onclick: () => { search.focus(); void load(); } }, 'Try again'));
      return;
    }
    if (!body.isConnected) return;
    recent = recentFigures(catalog);
    if (catalog.length) draw(); else say('No figures are installed.');
  }

  // Closing the window meanwhile means it is no longer wanted.
  const add = (scene: Scene, name: string, label: string) => addDrawing(app, session!, target!, scene, name, label, () => body.isConnected, () => close());

  async function insert(hit: FigureHit, el: HTMLElement) {
    if (busy) return;
    busy = true;
    el.classList.add('busy');
    try {
      if (await add(await loadScene(hit.library, hit.index), hit.name, 'Insert figure')) rememberFigure(hit);
    } catch (err) { reportError('Inserting the figure', err); }
    finally { busy = false; el.classList.remove('busy'); }
  }

  // ---- Files, more libraries and your own figures ----

  /** Reads the list again, and opens the library that was just added. */
  async function reload(open?: FigureLibrary) {
    catalog = await loadCatalog().catch(() => []);
    if (!body.isConnected) return;
    if (open) { search.value = ''; last.topic = figureTopics(searchFigures([open]))[0].name; last.library = open.id; }
    recent = recentFigures(catalog);
    if (catalog.length) draw(); else { libs.replaceChildren(); say('No figures are installed.'); }
  }

  async function take(read: { scene: Scene } | { library: FigureLibrary }, name: string) {
    if ('scene' in read) await add(read.scene, name, 'Insert drawing');
    else { toast(`${read.library.title} was added to your figures.`, 'ok'); await reload(read.library); }
  }
  async function openFile() { const read = await openFigureFile(); if (read) await take(read, read.name); }
  async function getMore() { const library = await showOnline(catalog); if (library) await reload(library); }
  async function exportThis() { const library = await exportDrawing(app, session!, page); if (library) { toast('Added to your figures.', 'ok'); await reload(library); } }

  body.addEventListener('paste', e => {
    const text = (e as ClipboardEvent).clipboardData?.getData('text/plain') ?? '';
    if (!looksLikeExcalidraw(text)) return;
    e.preventDefault();
    e.stopPropagation(); // Pasting on the page would add it a second time.
    void readFigures(text, 'Pasted library').then(read => take(read, 'Excalidraw drawing')).catch(err => reportError('Pasting', err));
  });

  // Escape also empties a search box, just after it has closed the window.
  search.addEventListener('input', () => { if (body.isConnected) draw(); });
  body.addEventListener('keydown', e => {
    e.stopPropagation(); // Typing here must not run the app's shortcuts.
    const on = document.activeElement as HTMLElement, arrow = e.key.startsWith('Arrow');
    const tiles = [...grid.querySelectorAll<HTMLElement>('.fig-tile:not(:disabled)')], at = tiles.indexOf(on);
    let to: HTMLElement | undefined;
    if (at >= 0 && arrow) { const i = nextTile(tiles, at, e.key); to = i < 0 ? search : tiles[i]; }
    else if (on === search && e.key === 'ArrowDown') to = tiles[0];
    else if (on === search && e.key === 'Enter' && last.query) { e.preventDefault(); tiles[0]?.click(); return; }
    else if (libs.contains(on) && arrow) {
      const rows = [...libs.children] as HTMLElement[], i = rows.indexOf(on);
      to = e.key === 'ArrowDown' ? rows[i + 1] : e.key === 'ArrowUp' ? rows[i - 1] ?? search : e.key === 'ArrowRight' ? tiles[0] : undefined;
    }
    if (to) { e.preventDefault(); to.focus(); }
  });

  const done = openDialog<null>('Excalidraw figures', body, [], null, c => { close = () => c(null); search.select(); }, true);
  await load();
  await done;
  stop();
}
