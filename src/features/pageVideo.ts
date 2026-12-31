// Page videos: a video on this PC that plays by itself when you stop on a page. The link is your own
// choice and stays on this PC. Nothing is written into the PDF, and nothing inside a PDF can add, change
// or start one. Videos that are in the PDF and sit on its pages (see view/media.ts) start and stop here too. Only file handles are kept, never a copy of the video. A document is recognised by asking
// the browser whether it is the same file on disk, never by its name alone.

import type { App } from '../app';
import { uid, type PageRef } from '../core/model';
import type { Session } from '../core/session';
import { openDialog } from '../ui/dialogs';
import { baseName, h, safe, toast } from '../ui/dom';
import { showVideoPlayer } from '../ui/video';
import { mediaHooks } from '../view/media';
import { readableHandle } from './location';
import { mayStartItself } from './scripts';

const DB = 'pdfy-page-videos';
const STORE = 'documents';
const VIDEO_TYPES: FilePickerType[] = [{ description: 'Video', accept: { 'video/*': ['.mp4', '.m4v', '.webm', '.mov', '.mkv'] } }];
const VIDEO_FILE = /\.(mp4|m4v|webm|mov|mkv)$/i;

/** One PDF on disk. Its pages are positions in that file, so they only count while it has this many pages. */
interface LinkedFile { id: string; handle: FileSystemFileHandle; count: number; pages: { page: number; video: FileSystemFileHandle }[] }

/** An open document's videos by page id, and the page ids in the order its file on disk has them. */
interface Links { order: string[]; videos: Map<string, FileSystemFileHandle> }

// ---- The kept links ----

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => { req.result.createObjectStore(STORE, { keyPath: 'id' }); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function use<T>(job: (db: IDBDatabase) => Promise<T>): Promise<T> {
  const db = await openDb();
  try { return await job(db); } finally { db.close(); }
}

async function recordsOf(db: IDBDatabase, handle: FileSystemFileHandle): Promise<LinkedFile[]> {
  const all = await new Promise<LinkedFile[]>((resolve, reject) => {
    const req = db.transaction(STORE).objectStore(STORE).getAll();
    req.onsuccess = () => resolve(req.result as LinkedFile[]);
    req.onerror = () => reject(req.error);
  });
  const name = handle.name.toLowerCase(), out: LinkedFile[] = [];
  // Only records with the same name can be the same file; the browser decides whether it is.
  for (const r of all) if (r.handle.name.toLowerCase() === name && await r.handle.isSameEntry(handle).catch(() => false)) out.push(r);
  return out;
}

let writes: Promise<unknown> = Promise.resolve();

function store(handle: FileSystemFileHandle, links: Links): Promise<void> {
  const count = links.order.length;
  const pages = links.order.flatMap((id, page) => { const video = links.videos.get(id); return video ? [{ page, video }] : []; });
  const job = writes.then(() => use(async db => {
    // Compared first: a write must not wait on anything else, or the database closes it early.
    const old = await recordsOf(db, handle);
    if (!old.length && !pages.length) return;
    await new Promise<void>((resolve, reject) => {
      const t = db.transaction(STORE, 'readwrite');
      for (const r of old) t.objectStore(STORE).delete(r.id);
      if (pages.length) t.objectStore(STORE).put({ id: uid(), handle, count, pages } satisfies LinkedFile);
      t.oncomplete = () => resolve();
      t.onerror = t.onabort = () => reject(t.error);
    });
  }));
  writes = job.catch(() => {});
  return job;
}

async function read(handle: FileSystemFileHandle, order: string[]): Promise<Links> {
  await writes;
  const videos = new Map<string, FileSystemFileHandle>();
  const [known] = await use(db => recordsOf(db, handle));
  // Another number of pages means another program changed the file, so the positions cannot be trusted.
  if (known?.count === order.length) for (const p of known.pages) if (order[p.page]) videos.set(order[p.page], p.video);
  return { order, videos };
}

const loaded = new WeakMap<Session, Promise<Links>>();

function linksOf(session: Session): Promise<Links> {
  let links = loaded.get(session);
  if (!links) {
    // The first source is the file itself; pages added since then are not in it yet.
    const file = session.handle ? [...session.sources.values()][0] : undefined;
    const order = Array<string>(file?.pdf.numPages ?? 0).fill('');
    if (file) for (const p of session.pages) if (p.source === file.id) order[p.index] ||= p.id;
    links = file ? read(session.handle!, order) : Promise.resolve({ order, videos: new Map() });
    loaded.set(session, links);
    // Not remembered as empty after a failed read, or the next change would erase the kept links.
    links.catch(() => loaded.delete(session));
  }
  return links;
}

/** The document was written to its file with its pages in this order, so its videos follow their pages. */
export async function pageVideosSaved(session: Session, order: string[]) {
  const handle = session.handle;
  if (!handle) return;
  try {
    const links = await linksOf(session);
    links.order = order;
    await store(handle, links);
  } catch (err) { console.warn('Page videos could not be kept', err); }
}

async function setVideo(session: Session, page: PageRef, video: FileSystemFileHandle | null) {
  const links = await linksOf(session);
  const before = links.videos.get(page.id);
  const put = (v: FileSystemFileHandle | null | undefined) => { if (v) links.videos.set(page.id, v); else links.videos.delete(page.id); };
  put(video);
  try { await store(session.handle!, links); }
  catch (err) { put(before); throw err; }
  return links;
}

// ---- Playing ----

/** How often a page is looked at while its video waits or plays. Other pages are looked at once. */
const STEP = 350;

/** One stay on a page. Its video starts at most once, so a video you closed stays closed until you come back. */
interface Visit { session: Session; page: PageRef; top: number; done: boolean; close: (() => void) | null }

let app: App | null = null;
let visit: Visit | null = null;
let timer = 0;
/** Videos already reported as out of reach, so passing their page again says nothing more. */
const reported = new WeakSet<FileSystemFileHandle>();

export function setupPageVideo(a: App) {
  app = a;
  window.addEventListener('focus', pageVideoInView);
  // A video on the page itself was started: like the others, it stops when its page is left or covered.
  mediaHooks.playing = (session, page, stop) => {
    if (!isHere({ session, page })) return;
    if (visit && isHere(visit)) { visit.done = true; visit.close = stop; } else { leave(); visit = { session, page, top: NaN, done: true, close: stop }; }
    look();
  };
}

/** The name of the video on this PC that is linked to a page, if any. */
export const linkedVideo = async (session: Session, page: PageRef) => (await linksOf(session)).videos.get(page.id)?.name ?? null;

/** The page on screen in the pane being used. None while Home or the page editor covers it. */
function pageNow(): Pick<Visit, 'session' | 'page'> | null {
  if (!app?.session || app.viewer.session !== app.session || app.pageEditor.isOpen) return null;
  const session = app.session, page = session.pages[app.viewer.current];
  return page && !document.querySelector('.start:not([hidden])') ? { session, page } : null;
}

function isHere(v: Pick<Visit, 'session' | 'page'>): boolean {
  const now = pageNow();
  return now?.session === v.session && now.page.id === v.page.id;
}

function leave() {
  const v = visit;
  visit = null;
  v?.close?.();
}

function look() {
  clearTimeout(timer);
  timer = window.setTimeout(() => { tick().catch(err => console.warn('Page video', err)); }, STEP);
}

/** A page or another document came into view, or was covered or shown again. Each call starts the wait again, so fast scrolling plays nothing. */
export function pageVideoInView() {
  if (!app) return;
  if (visit?.close && !isHere(visit)) leave();
  look();
}

async function tick() {
  const now = pageNow();
  // Home or the page editor covers the page, so its video stops. The app says when the page is back.
  if (!app || !now) { leave(); return; }
  if (!visit || !isHere(visit)) { leave(); visit = { ...now, top: NaN, done: false, close: null }; }
  const v = visit;
  if (v.done) { if (v.close) look(); return; }
  const video = (await linksOf(v.session)).videos.get(v.page.id), inside = v.page.annots.find(a => a.media?.autoplay && !a.hidden && !a.flat);
  if (visit !== v || v.done) return;
  if (!video && !inside) {
    // What is in the PDF is only known once its page has been read.
    if (v.page.source && !v.page.ghostsLoaded) look();
    return;
  }
  const top = app.viewer.logicalTop(), moved = top !== v.top;
  v.top = top;
  // In another program: coming back looks again, so nothing runs until then.
  if (document.hidden || !document.hasFocus()) return;
  // Still scrolling, or a window is open in front: wait.
  if (moved || document.querySelector('.overlay-bg')) { look(); return; }
  v.done = true;
  // A note already playing, or reading aloud, is not interrupted.
  if (document.querySelector('.video-player, .voice-player, .speech-bar:not([hidden])')) return;
  // Your own link comes first. One inside the PDF starts without sound, and only in a file that may do so.
  if (video) await play(v, video, false);
  else if (await mayStartItself(v.session, v.page, !!inside!.ghost) && visit === v && isHere(v)) app.viewer.views.get(v.page.id)?.media?.autoplay();
}

async function play(v: Visit, video: FileSystemFileHandle, asked: boolean) {
  // By itself this never opens a window or asks for access; only your own click may.
  const handle = await readableHandle(video, !asked);
  const file = await handle?.getFile().catch(() => null);
  if (!app || visit !== v || !isHere(v)) return;
  if (!file) {
    if (asked || !reported.has(video)) toast(`“${video.name}” could not be opened. It may have been moved, renamed or deleted. Use “Play video on page entry” to try again or replace it.`, 'info', 6000);
    reported.add(video);
    return;
  }
  const r = app.viewer.scroller.getBoundingClientRect();
  v.close = showVideoPlayer(file, baseName(video.name), { x: r.right - 464, y: r.top + 8 }, {
    change: safe(() => showPageVideo(app!), 'Page video'),
    closed: () => { v.close = null; },
  });
  look();
}

// ---- Choosing ----

/** The window for the page on screen: choose, replace, play or unlink its video. */
export async function showPageVideo(a: App) {
  app = a;
  const now = pageNow();
  if (!now) { toast('Go to the page first, then choose its video.', 'info'); return; }
  const { session, page } = now;
  if (!session.handle) { toast('Save the document first. A page video is linked to the file on disk.', 'info', 5000); return; }
  if (!window.showOpenFilePicker) { toast('Page videos need the desktop app.', 'info'); return; }
  const video = (await linksOf(session)).videos.get(page.id);
  const n = session.indexOfPage(page) + 1;
  const choice = await openDialog<'play' | 'pick' | 'unlink' | null>(`Video for page ${n}`,
    h('div', null,
      video ? h('p', { style: { overflowWrap: 'anywhere' } }, h('strong', null, video.name)) : null,
      h('p', null, video ? 'It plays by itself when you stop on this page.' : 'Choose a video on this PC. It plays by itself when you stop on this page.'),
      h('p', { class: 'muted' }, 'Only this PC remembers the link. The video is not copied or put in the PDF, so keep it where it is.')),
    video ? [{ label: 'Unlink', value: 'unlink' }, { label: 'Replace…', value: 'pick' }, { label: 'Play now', value: 'play', primary: true }]
      : [{ label: 'Cancel', value: null }, { label: 'Choose video…', value: 'pick', primary: true }], null);
  if (!choice) return;

  let chosen = video;
  if (choice === 'pick') {
    try { [chosen] = await window.showOpenFilePicker({ multiple: false, excludeAcceptAllOption: true, types: VIDEO_TYPES }); }
    catch (err) { if ((err as Error).name === 'AbortError') return; throw err; }
    if (!chosen) return;
    if (!VIDEO_FILE.test(chosen.name)) { toast('Choose a video file: MP4, WebM, MOV or MKV.', 'info'); return; }
  }
  // Closed, reloaded or changed while a window was open.
  if (!a.sessions.includes(session) || !session.pageById(page.id)) { toast('That page is no longer open, so nothing changed.', 'info'); return; }
  if (choice === 'unlink') {
    await setVideo(session, page, null);
    if (visit?.page.id === page.id) visit.close?.();
    toast(`Page ${n} no longer plays a video. The video file was not touched.`, 'ok');
    return;
  }
  if (choice === 'pick') {
    const { order } = await setVideo(session, page, chosen!);
    toast(`Page ${n} now plays “${chosen!.name}”.${order.includes(page.id) ? '' : ' This page is new: save the document to keep the link.'}`, 'ok');
  }
  if (!isHere({ session, page })) return;
  leave();
  visit = { session, page, top: NaN, done: true, close: null };
  await play(visit, chosen!, true);
}
