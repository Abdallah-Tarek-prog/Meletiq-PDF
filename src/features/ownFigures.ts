// Figure libraries you added yourself, kept in this app's own storage, and the public list to add more from.
// The internet is used only when you ask for that list or add a library from it.

import { uid } from '../core/model';
import { figureName, isObject, libraryFile, libraryItems, MAX_FILE_MB, type LibraryEntry, type LibraryItem, type Scene } from './excalidraw';
import type { FigureLibrary } from './figures';

const DB = 'pdfy-figures';
const STORE = 'libraries';
/** The library that figures you save yourself go to. */
const MINE = 'own-mine';

/** data is the library file, packed. from is where on the public list it came from. */
interface Kept { id: string; title: string; names: string[]; from?: string; data: Blob }

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => { req.result.createObjectStore(STORE, { keyPath: 'id' }); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function use<T>(mode: IDBTransactionMode, job: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const t = db.transaction(STORE, mode), req = job(t.objectStore(STORE));
      t.oncomplete = () => resolve(req.result);
      t.onerror = t.onabort = () => reject(t.error);
    });
  } finally { db.close(); }
}

const entry = ({ id, title, names, from }: Kept): FigureLibrary => ({ id, title, file: '', count: names.length, names, own: true, from });
const pack = (data: unknown) => new Response(new Blob([JSON.stringify(data)]).stream().pipeThrough(new CompressionStream('gzip'))).blob();
const unpack = async (blob: Blob): Promise<unknown> => JSON.parse(await new Response(blob.stream().pipeThrough(new DecompressionStream('gzip'))).text());

/** Your own libraries, or none where nothing can be kept. */
export async function ownLibraries(): Promise<FigureLibrary[]> {
  if (!globalThis.indexedDB) return [];
  const all = await use('readonly', store => store.getAll() as IDBRequest<Kept[]>).catch(() => []);
  return all.map(entry).sort((a, b) => a.title.localeCompare(b.title));
}

const keptLibrary = (id: string) => use('readonly', store => store.get(id) as IDBRequest<Kept | undefined>);

export async function readOwn(id: string): Promise<unknown> {
  const kept = await keptLibrary(id);
  if (!kept) throw new Error('That figure library is missing.');
  return unpack(kept.data);
}

async function keep(id: string, title: string, items: LibraryItem[], data: unknown, from?: string): Promise<FigureLibrary> {
  const kept: Kept = { id, title: title.replace(/\s+/g, ' ').trim().slice(0, 200) || 'My library', names: items.map((item, i) => figureName(item) || `Figure ${i + 1}`), from, data: await pack(data) };
  try { await use('readwrite', store => store.put(kept)); } catch { throw new Error('There is no room left to keep this library.'); }
  return entry(kept);
}

/** Keeps a library file. The same one from the public list replaces the copy that is already here. */
export async function addLibrary(title: string, data: unknown, from?: string): Promise<FigureLibrary> {
  const items = libraryItems(data);
  if (!items.some(i => Array.isArray(i.elements) && i.elements.length)) throw new Error('That library has no figures in it.');
  const same = from ? (await ownLibraries()).find(l => l.from === from) : undefined;
  return keep(same?.id ?? `own-${uid()}`, title, items, data, from);
}

/** Saves a drawing as a figure of your own. */
export async function saveFigure(name: string, { elements, files }: Pick<Scene, 'elements' | 'files'>): Promise<FigureLibrary> {
  const items = await keptLibrary(MINE) ? libraryItems(await readOwn(MINE)) : [];
  const data = libraryFile([...items.map(i => i.raw as LibraryEntry), { name: name.trim().slice(0, 200), elements, files }]);
  return keep(MINE, 'My figures', libraryItems(data), data);
}

export const removeLibrary = (id: string) => use('readwrite', store => store.delete(id));

// ---- The public list ----

const ONLINE = 'https://libraries.excalidraw.com/';

/** A library on the public list. source is its place there, such as "name/shapes.excalidrawlib". */
export interface OnlineLibrary { source: string; title: string; about: string; author: string; preview: string | null }

/** A plain place inside the list's own folder, so an entry cannot point anywhere else. */
const placeIn = (value: unknown, types: string) => (typeof value === 'string' && value.length < 300 && new RegExp(`^[^/\\\\?#%:]+(/[^/\\\\?#%:]+)*\\.(${types})$`, 'i').test(value) && !value.split('/').some(p => /^\.+$/.test(p)) ? value : null);
const addressOf = (place: string) => `${ONLINE}libraries/${place.split('/').map(encodeURIComponent).join('/')}`;

export function readOnlineList(data: unknown): OnlineLibrary[] {
  if (!Array.isArray(data)) throw new Error('The public list of libraries could not be read.');
  const line = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
  const out = new Map<string, OnlineLibrary>();
  for (const e of data.slice(0, 5000)) {
    const source = isObject(e) ? placeIn(e.source, 'excalidrawlib') : null;
    if (!source) continue;
    const preview = placeIn(e.preview, 'png|jpe?g|webp|svg');
    out.set(source, {
      source, title: line(e.name, 200) || source, about: line(e.description, 500), preview: preview && addressOf(preview),
      author: (Array.isArray(e.authors) ? e.authors as unknown[] : []).filter(isObject).map(a => line(a.name, 80)).filter(Boolean).slice(0, 4).join(', '),
    });
  }
  return [...out.values()].sort((a, b) => a.title.localeCompare(b.title));
}

async function download(address: string): Promise<unknown> {
  const r = await fetch(address, { credentials: 'omit', referrerPolicy: 'no-referrer' }).catch(() => { throw new Error('The public libraries cannot be reached. Check the internet connection.'); });
  if (!r.ok) throw new Error(`The public libraries answered with an error (${r.status}).`);
  const blob = await r.blob();
  if (blob.size > MAX_FILE_MB * 1024 * 1024) throw new Error('That figure library is too large.');
  try { return JSON.parse(await blob.text()); } catch { throw new Error('That figure library is damaged.'); }
}

export const onlineLibraries = async () => readOnlineList(await download(`${ONLINE}libraries.json`));
export const addOnline = async ({ source, title }: OnlineLibrary) => addLibrary(title, await download(addressOf(source)), source);

export const searchOnline = (list: OnlineLibrary[], query: string) => {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return list.filter(l => { const all = `${l.title} ${l.about} ${l.author}`.toLowerCase(); return words.every(w => all.includes(w)); });
};

/** True when a public library is already here, either added or installed with the app. */
export const alreadyHere = (libraries: FigureLibrary[], { source }: OnlineLibrary) => {
  const id = source.replace(/\.excalidrawlib$/i, '').toLowerCase().replace(/[^a-z0-9_-]+/g, '-');
  return libraries.some(l => l.from === source || (!l.own && l.id === id));
};
