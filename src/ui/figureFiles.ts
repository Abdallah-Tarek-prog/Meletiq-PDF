// What goes in and out of the Figures window: Excalidraw files and text, the public libraries, and drawings
// saved for Excalidraw or kept as figures of your own.
import type { App } from '../app';
import type { Annot, PageRef } from '../core/model';
import type { Session } from '../core/session';
import { looksLikeExcalidraw, MAX_FILE_MB, readExcalidraw, sceneFile, type Note, type Scene } from '../features/excalidraw';
import { exportScene, placeScene, type FigureLibrary, type InsertAs } from '../features/figures';
import { addLibrary, addOnline, alreadyHere, onlineLibraries, readOwn, saveFigure, searchOnline, type OnlineLibrary } from '../features/ownFigures';
import { formDialog, openDialog } from './dialogs';
import { baseName, downloadBlob, h, pickFiles, reportError, toast } from './dom';

export interface Spot { page: PageRef; point: [number, number] }

const AS_KEY = 'pdfy.figuresAs';
/** How figures are added, as you last chose. */
export function insertAs(): InsertAs {
  try { return localStorage.getItem(AS_KEY) === 'picture' ? 'picture' : 'shapes'; } catch { return 'shapes'; }
}
export function setInsertAs(as: InsertAs) { try { localStorage.setItem(AS_KEY, as); } catch { /* Storage may be off. */ } }

const listNotes = (notes: Note[]) => notes.map(({ note, count }) => (count > 1 ? `${note} (${count})` : note)).join(' ');

function choose(app: App, page: PageRef, annots: Annot[]) {
  app.viewer.select(page.id, annots[0].id);
  if (annots.length > 1) {
    for (const a of annots.slice(1)) app.viewer.extra.add(a.id);
    const view = app.viewer.views.get(page.id);
    if (view) app.viewer.drawSelection(view);
  }
  app.onSelection();
}

/**
 * Puts a drawing around a spot and selects it. False when it is no longer wanted by the time it is ready,
 * because the file or page has closed or wanted says so. ready runs just before it is added.
 */
export async function addDrawing(app: App, session: Session, { page, point }: Spot, scene: Scene, name: string, label: string, wanted = () => true, ready = () => {}): Promise<boolean> {
  const { annots, notes } = await placeScene(page, scene, insertAs(), name, { point }, app.authorName(), app.preferredStyle());
  if (!wanted() || !app.sessions.includes(session) || !session.pages.includes(page)) return false;
  ready();
  session.addAnnots(page, annots, label);
  if (notes.length) toast(listNotes(notes), 'info', 7000);
  if (app.session !== session) return true;
  app.tools.useReadingTool();
  if (!app.viewer.views.has(page.id)) app.viewer.goTo(session.pages.indexOf(page));
  // Wait a frame so the page exists on screen before selecting.
  requestAnimationFrame(() => requestAnimationFrame(() => { if (app.session === session && session.pages.includes(page)) choose(app, page, annots); }));
  return true;
}

/** Reads Excalidraw text. A drawing is given back; a library is kept with your own. */
export async function readFigures(text: string, name: string): Promise<{ scene: Scene } | { library: FigureLibrary }> {
  const read = readExcalidraw(text);
  return read.kind === 'scene' ? { scene: read.scene } : { library: await addLibrary(name, read.data) };
}

async function readFigureFile(file: File) {
  if (file.size > MAX_FILE_MB * 1024 * 1024) throw new Error(`Excalidraw files are limited to ${MAX_FILE_MB} MB.`);
  const name = baseName(file.name).replace(/[-_]+/g, ' ');
  return { name, ...await readFigures(await file.text(), name) };
}

/** Lets you choose an Excalidraw file. Null when you did not. */
export async function openFigureFile() {
  const [file] = await pickFiles('.excalidraw,.excalidrawlib,.json');
  return file ? readFigureFile(file) : null;
}

type OpenSpot = Spot & { session: Session };
const libraryAdded = (library: FigureLibrary) => toast(`${library.title} was added to your figures.`, 'ok');

/**
 * Opens an Excalidraw file that was dropped or chosen like any other. A drawing goes on the page in view, or
 * on a new one when no document is open. A library joins your figures.
 */
export async function openExcalidraw(app: App, file: File, spotNow: () => OpenSpot | null) {
  const read = await readFigureFile(file);
  if ('library' in read) { libraryAdded(read.library); return; }
  let spot = spotNow();
  if (!spot) {
    const session = app.session ?? app.newDocument(), page = session.pages[app.viewer.current] ?? session.pages[0], [x0, y0, x1, y1] = page.crop ?? page.view;
    spot = { session, page, point: [(x0 + x1) / 2, (y0 + y1) / 2] };
  }
  await addDrawing(app, spot.session, spot, read.scene, read.name, 'Insert drawing');
}

/** Pastes what was copied in Excalidraw, or the contents of one of its files. False when the text is something else. */
export async function pasteExcalidraw(app: App, text: string, spot: OpenSpot, name = 'Excalidraw drawing'): Promise<boolean> {
  if (!looksLikeExcalidraw(text)) return false;
  const read = await readFigures(text, name);
  if ('scene' in read) await addDrawing(app, spot.session, spot, read.scene, name, 'Paste drawing');
  else libraryAdded(read.library);
  return true;
}

// ---- The public libraries ----

/** Lists the public libraries to add from. Gives the last one added, or null. */
export async function showOnline(here: FigureLibrary[]): Promise<FigureLibrary | null> {
  let list: OnlineLibrary[] = [], added: FigureLibrary | null = null;
  const search = h('input', { class: 'fig-search', type: 'search', placeholder: 'Search the public libraries', 'aria-label': 'Search the public libraries', spellcheck: false });
  const rows = h('div', { class: 'fig-online', role: 'list' });
  const say = (text: string, ...extra: Node[]) => rows.replaceChildren(h('div', { class: 'fig-empty', role: 'status' }, h('p', null, text), ...extra));

  function row(l: OnlineLibrary) {
    const known = alreadyHere(here, l);
    const button: HTMLButtonElement = h('button', { class: 'btn small', disabled: known, 'aria-label': `Add ${l.title}`, onclick: async () => {
      button.disabled = true;
      button.textContent = 'Adding…';
      try {
        added = await addOnline(l);
        here = [...here, added];
        button.textContent = 'Added';
      } catch (err) { button.disabled = false; button.textContent = 'Add'; reportError('Adding the library', err); }
    } }, known ? 'Added' : 'Add');
    return h('div', { class: 'fig-row', role: 'listitem' },
      l.preview ? h('img', { src: l.preview, alt: '', loading: 'lazy', referrerPolicy: 'no-referrer' }) : h('span', { class: 'fig-blank' }),
      h('div', null, h('b', null, l.title), l.author ? h('small', null, `by ${l.author}`) : null, h('p', null, l.about)), button);
  }
  function draw() {
    const found = searchOnline(list, search.value);
    if (found.length) rows.replaceChildren(...found.map(row)); else say(`No library matches “${search.value.trim()}”.`);
  }
  async function load() {
    say('Loading the public list…');
    try { list = await onlineLibraries(); draw(); } catch (err) { say(String((err as Error).message ?? err), h('button', { class: 'btn small', onclick: () => void load() }, 'Try again')); }
  }
  search.addEventListener('input', () => { if (list.length) draw(); });
  const body = h('div', { class: 'fig-more-dialog', onkeydown: (e: Event) => e.stopPropagation() },
    h('p', { class: 'fig-hint' }, 'Shared by their makers at libraries.excalidraw.com. What you add is kept on this PC and works offline.'), search, rows);
  void load();
  await openDialog('Get more figures', body, [{ label: 'Done', value: null, primary: true }], null, undefined, true);
  return added;
}

// ---- Out to Excalidraw ----

/** Saves a file where you choose. False when you did not choose a place. */
async function saveFile(data: unknown, name: string, description: string, extension: string): Promise<boolean> {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), file = `${name.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'Drawing'}${extension}`;
  if (!window.showSaveFilePicker) { downloadBlob(blob, file); return true; }
  let handle: FileSystemFileHandle;
  try { handle = await window.showSaveFilePicker({ suggestedName: file, types: [{ description, accept: { 'application/json': [extension] } }] }); } catch (err) {
    if ((err as Error).name === 'AbortError') return false;
    throw err;
  }
  const w = await handle.createWritable();
  try { await w.write(blob); await w.close(); } catch (err) { await w.abort().catch(() => {}); throw err; }
  return true;
}

export const saveLibrary = async (library: FigureLibrary) => saveFile(await readOwn(library.id), library.title, 'Excalidraw library', '.excalidrawlib');

/**
 * Offers the selected objects, or all on the page, as an Excalidraw drawing: to copy, to save as a file or to
 * keep as a figure of your own. Gives the library when it was kept.
 */
export async function exportDrawing(app: App, session: Session, page: PageRef): Promise<FigureLibrary | null> {
  const chosen = app.viewer.selectedAnnots(), selected = chosen?.page === page, number = session.pages.indexOf(page) + 1;
  const { scene, skipped, notes } = await exportScene(page, selected ? chosen.annots.map(a => a.id) : undefined), count = scene.elements.length;
  if (!count) { toast(selected ? 'Excalidraw has nothing like the selected objects.' : 'There are no drawings on this page yet.'); return null; }
  const name = `${baseName(session.name)} page ${number}`;
  const text = [`${count.toLocaleString()} shape${count === 1 ? '' : 's'} from ${selected ? 'your selection' : `page ${number}`}, to change in Excalidraw or use again here.`,
    skipped.length ? `${skipped.length} object${skipped.length === 1 ? '' : 's'} left out, because Excalidraw has nothing like ${skipped.length === 1 ? 'it' : 'them'}: ${[...new Set(skipped.map(s => s.kind))].join(', ')}.` : '', listNotes(notes)].filter(Boolean);
  const how = await openDialog<'copy' | 'keep' | 'save' | null>('Use this drawing elsewhere', h('div', null, ...text.map(t => h('p', null, t))),
    [{ label: 'Copy', value: 'copy' }, { label: 'Add to my figures', value: 'keep' }, { label: 'Save file…', value: 'save', primary: true }], null);
  if (how === 'copy') {
    await navigator.clipboard.writeText(JSON.stringify({ type: 'excalidraw/clipboard', elements: scene.elements, files: scene.files }));
    toast('Copied. Paste it in Excalidraw, or on a page here.', 'ok');
  } else if (how === 'save') {
    if (await saveFile(sceneFile(scene), name, 'Excalidraw drawing', '.excalidraw')) toast('Saved.', 'ok');
  } else if (how === 'keep') {
    const form = await formDialog('Add to my figures', [{ key: 'name', label: 'Name', type: 'text', value: selected ? '' : name, placeholder: 'Such as heart cycle' }], 'Add');
    if (form) return saveFigure(String(form.name) || name, scene);
  }
  return null;
}
