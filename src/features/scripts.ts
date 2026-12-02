// Scripts and actions inside PDFs: page-open actions, buttons and form calculations.
//
// Trust: by default only files this app saved on this PC run scripts. "Saved here" is a private list
// of the files' fingerprints (SHA-256), kept on this PC. A mark inside the file could be copied into
// anyone's PDF; this list cannot be reached from a file. Files you allow are added to the same list.
//
// Speed and memory: the common actions this app writes (play a pinned video or voice note, open a
// link, show a message, go to a page) run directly. Anything else uses pdf.js's script engine,
// which is about 600 KB and is only loaded when a trusted PDF really has such a script.

import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { PdfAction } from '../core/model';
import type { Session, Source } from '../core/session';
import { getSettings, onSettings } from '../core/settings';
import { h, toast } from '../ui/dom';

type Acts = Record<string, string[]>;
/** pdf.js hands script lists over as a Map; everything here reads them as a plain object. */
const plain = (m: unknown): Acts | null => {
  const o = m instanceof Map ? Object.fromEntries(m) : m && typeof m === 'object' ? m as Acts : null;
  return o && Object.keys(o).length ? o : null;
};

export interface ScriptDeps {
  goTo(session: Session, index: number): void;
  openUrl(url: string): void;
  playFile(session: Session, name: string, pdf: PDFDocumentProxy | null): Promise<void>;
  message(text: string): void;
  print(session: Session): void;
  /** Form values changed by a script: redraw the pages of that file. */
  redraw(session: Session): void;
}

let deps: ScriptDeps | null = null;
export function installScripts(d: ScriptDeps) {
  deps = d;
  window.addEventListener('updatefromsandbox', e => fromSandbox((e as CustomEvent).detail));
  onSettings(s => { if (s.pdfScripts === 'off') stopAll(); });
}

export { actionToJs, describeAction, jsToAction, simpleAction } from '../core/actions';
import { jsToAction, simpleAction } from '../core/actions';

// ---- Trust ----

const TRUST_KEY = 'pdfy.trustedFiles';
const MAX_TRUSTED = 3000;

function trustedList(): string[] {
  try { return JSON.parse(localStorage.getItem(TRUST_KEY) ?? '[]'); } catch { return []; }
}
function trustFingerprint(fp: string) {
  const list = [fp, ...trustedList().filter(x => x !== fp)].slice(0, MAX_TRUSTED);
  try { localStorage.setItem(TRUST_KEY, JSON.stringify(list)); } catch { /* Storage full: allowed for now only. */ }
}
const fingerprints = new WeakMap<Blob, Promise<string>>();
export function fingerprint(blob: Blob): Promise<string> {
  let p = fingerprints.get(blob);
  if (!p) {
    p = blob.arrayBuffer().then(b => crypto.subtle.digest('SHA-256', b)).then(d => [...new Uint8Array(d)].map(x => x.toString(16).padStart(2, '0')).join(''));
    fingerprints.set(blob, p);
  }
  return p;
}

/** Per open file: remembered as safe, allowed for now only, refused (asked once), or not yet known. */
const trust = new WeakMap<PDFDocumentProxy, 'yes' | 'once' | 'no'>();
const toldOff = new WeakSet<Session>();

/** "pressed" means the reader asked for it by pressing something, so a refused file asks again. */
async function mayRun(session: Session, src: Source | null, pressed = false): Promise<boolean> {
  const mode = getSettings().pdfScripts;
  if (mode === 'off') {
    if (!toldOff.has(session)) { toldOff.add(session); toast('This PDF has scripts or page actions. They are turned off in Settings.', 'info'); }
    return false;
  }
  if (mode === 'all' || !src) return true;
  const known = trust.get(src.pdf);
  if (known === 'yes' || known === 'once') return true;
  if (known === 'no' && !pressed) return false;
  const fp = await fingerprint(src.blob);
  if (trustedList().includes(fp)) { trust.set(src.pdf, 'yes'); return true; }
  trust.set(src.pdf, 'no');
  askToRun(session, src, fp);
  return false;
}

let bar: HTMLElement | null = null;
let barFor: Session | null = null;
function askToRun(session: Session, src: Source, fp: string) {
  bar?.remove();
  const allow = (always: boolean) => {
    if (always) trustFingerprint(fp);
    trust.set(src.pdf, always ? 'yes' : 'once');
    bar?.remove(); bar = null;
    // Run what was held back: the document's opening scripts and the page on screen.
    const at = lastShown.get(session);
    if (at !== undefined) void pageShown(session, at);
  };
  bar = h('div', { class: 'script-bar', role: 'status' },
    h('span', null, `“${src.name}” has scripts or page actions, such as buttons or form calculations. They did not run because the file was not made on this PC.`),
    h('button', { class: 'btn small', onclick: () => allow(false) }, 'Run them this time'),
    h('button', { class: 'btn small primary', onclick: () => allow(true) }, 'Always for this file'),
    h('button', { class: 'icon-btn small', title: 'Close', 'aria-label': 'Close', onclick: () => { bar?.remove(); bar = null; } }, '×'));
  barFor = session;
  document.body.append(bar);
}

/**
 * After saving: the new file is remembered as made on this PC, unless it carries scripts from
 * a file that was not trusted. Then it stays unknown and asks like before. Allowing a file "this
 * time" does not count, and a file with no scripts at all needs no remembering, so an ordinary
 * save is never slowed down.
 */
export async function rememberSaved(session: Session, blob: Blob) {
  try {
    const list = trustedList();
    const own = session.pages.some(p => p.openAction || p.annots.some(a => a.field?.action));
    const unknown: Source[] = [];
    let trusted = false;
    for (const src of session.sources.values()) {
      const safe = trust.get(src.pdf) === 'yes' || (list.length > 0 && list.includes(await fingerprint(src.blob)));
      if (safe) trusted = true; else unknown.push(src);
    }
    if (!own && !trusted) return;
    for (const src of unknown) if (await hasAnyScripts(src.pdf)) return;
    trustFingerprint(await fingerprint(blob));
  } catch (err) { console.warn('Remembering a saved file', err); }
}

// ---- What a file contains ----

const docScripts = new WeakMap<PDFDocumentProxy, Promise<{ doc: boolean; fields: boolean }>>();
function scriptsIn(pdf: PDFDocumentProxy) {
  let p = docScripts.get(pdf);
  if (!p) {
    p = (async () => {
      const [doc, fields] = await Promise.all([pdf.getJSActions().catch(() => null), pdf.getFieldObjects().catch(() => null)]);
      const hasFields = !!fields && [...(fields as unknown as Map<string, { actions?: unknown }[]>).values()].some(list => list.some(f => plain(f.actions)));
      return { doc: !!plain(doc), fields: hasFields };
    })();
    docScripts.set(pdf, p);
  }
  return p;
}

/** Any script anywhere in the file, looked for once. Very long files are assumed to have some. */
const anyScripts = new WeakMap<PDFDocumentProxy, Promise<boolean>>();
function hasAnyScripts(pdf: PDFDocumentProxy): Promise<boolean> {
  let p = anyScripts.get(pdf);
  if (!p) { p = findAnyScripts(pdf); anyScripts.set(pdf, p); p.catch(() => anyScripts.delete(pdf)); }
  return p;
}
async function findAnyScripts(pdf: PDFDocumentProxy): Promise<boolean> {
  const s = await scriptsIn(pdf);
  if (s.doc || s.fields) return true;
  if (pdf.numPages > 1500) return true;
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    if (plain(await page.getJSActions().catch(() => null))) return true;
    const annots = await page.getAnnotations({ intent: 'display' }).catch(() => []);
    if (annots.some((a: { actions?: unknown }) => plain(a.actions))) return true;
  }
  return false;
}

/** The page's own opening action, as written in the file. */
export async function fileOpenAction(session: Session, index: number): Promise<PdfAction | null> {
  const page = session.pages[index];
  if (!page) return null;
  const p = await session.pdfPage(page).catch(() => null);
  const list = plain(await p?.getJSActions().catch(() => null))?.PageOpen;
  return list?.length ? jsToAction(list.join('\n')) : null;
}

// ---- The script engine ----

interface Ctx {
  sandbox: { create(d: unknown): void; dispatchEvent(e: unknown): void; nukeSandbox(): void };
  session: Session;
  pdf: PDFDocumentProxy | null;
  sourceId: string | null;
  opened: boolean;
  visited: Set<number>;
  lastPage: number | null;
}

type Factory = (wasmUrl: string) => Promise<Ctx['sandbox']>;
let engine: Promise<Factory> | null = null;
const loadEngine = () => (engine ??= import(/* @vite-ignore */ new URL('vendor/pdf.sandbox.min.mjs', location.href).href).then(m => m.QuickJSSandbox as Factory));

const contexts = new Map<PDFDocumentProxy, Promise<Ctx | null>>();
let current: Ctx | null = null;
let ownCtx: Ctx | null = null;
let ownTimer = 0;

// Messages from scripts come back on the script engine's print line, marked, so that playing a
// pinned file, opening a link or showing a message work the way this app does them.
const MARK = '\u0001meletiq:';
const PRELUDE = 'var __mqSend=function(o){console.println("\\u0001meletiq:"+JSON.stringify(o))};'
  + 'var __mqExport=function(o){__mqSend({play:(o&&typeof o==="object")?String(o.cName):String(o)})};'
  + 'var __mqURL=function(u){__mqSend({url:String(u)})};'
  + 'var __mqAlert=function(m){__mqSend({message:String((m&&typeof m==="object")?m.cMsg:m)});return 1};\n';
function rewrite(js: string): string {
  return PRELUDE + js
    .replace(/\b(?:this|event\.target)\s*\.\s*exportDataObject\s*\(|(?<![.\w])exportDataObject\s*\(/g, '__mqExport(')
    .replace(/\bapp\s*\.\s*launchURL\s*\(/g, '__mqURL(')
    .replace(/\bapp\s*\.\s*alert\s*\(/g, '__mqAlert(');
}
const rewriteMap = (acts: Record<string, string[]> | null) => (acts ? Object.fromEntries(Object.entries(acts).map(([k, list]) => [k, list.map(rewrite)])) : null);
/** Field objects keep their values and names; only their scripts are rewritten. */
function rewriteFields(objects: Map<string, { actions?: unknown }[]>) {
  return Object.fromEntries([...objects.entries()].map(([name, list]) => [name, list.map(f => { const a = plain(f.actions); return a ? { ...f, actions: rewriteMap(a) } : f; })]));
}

async function makeCtx(session: Session, src: Source | null): Promise<Ctx | null> {
  try {
    const QuickJSSandbox = await loadEngine();
    const sandbox = await QuickJSSandbox(new URL('vendor/wasm/', location.href).href);
    const pdf = src?.pdf ?? null;
    const objects = pdf ? rewriteFields((await pdf.getFieldObjects().catch(() => null) ?? new Map()) as unknown as Map<string, { actions?: unknown }[]>) : {};
    const calculationOrder = pdf ? await pdf.getCalculationOrderIds().catch(() => null) : null;
    const info = pdf ? ((await pdf.getMetadata().catch(() => null))?.info ?? {}) : {};
    const actions = pdf ? rewriteMap(plain(await pdf.getJSActions().catch(() => null))) ?? {} : {};
    sandbox.create({
      objects, calculationOrder,
      appInfo: { platform: navigator.platform, language: navigator.language },
      docInfo: { ...info, filename: src?.name ?? session.name, numPages: pdf?.numPages ?? session.pages.length, actions },
    });
    const ctx: Ctx = { sandbox, session, pdf, sourceId: src?.id ?? null, opened: false, visited: new Set(), lastPage: null };
    // A script's own timers call back later: their messages still belong to this document.
    const support = (sandbox as unknown as { support?: { callSandboxFunction?: (n: string, a: unknown) => void } }).support;
    const call = support?.callSandboxFunction?.bind(support);
    if (support && call) support.callSandboxFunction = (n, a) => { current = ctx; call(n, a); };
    return ctx;
  } catch (err) {
    console.warn('The PDF script engine could not start', err);
    toast('This PDF’s scripts could not be run.', 'error');
    return null;
  }
}

function ctxFor(session: Session, src: Source): Promise<Ctx | null> {
  let c = contexts.get(src.pdf);
  if (!c) { c = makeCtx(session, src); contexts.set(src.pdf, c); }
  return c;
}

function dispatch(ctx: Ctx, event: Record<string, unknown>) {
  current = ctx;
  try { ctx.sandbox.dispatchEvent(event); }
  catch (err) { console.warn('PDF script', err); }
}

/** Scripts written in this app and not saved yet run in their own short-lived engine. */
async function runOwnScript(session: Session, js: string, index: number) {
  const page = session.pages[index];
  const src = page?.source ? session.sources.get(page.source) ?? null : null;
  if (ownCtx) { clearTimeout(ownTimer); ownCtx.sandbox.nukeSandbox(); ownCtx = null; }
  const ctx = await makeCtx(session, src);
  if (!ctx) return;
  ownCtx = ctx;
  const pageNumber = (src && page ? page.index : index) + 1;
  dispatch(ctx, { id: 'page', name: 'PageOpen', pageNumber, actions: { PageOpen: [rewrite(js)] } });
  // Kept a while for timers the script started, then freed.
  ownTimer = window.setTimeout(() => { if (ownCtx === ctx) { ctx.sandbox.nukeSandbox(); ownCtx = null; } }, 60_000);
}

function fromSandbox(detail: { id?: string; command?: string; value?: unknown; [k: string]: unknown }) {
  const ctx = current;
  if (!ctx || !deps || !detail) return;
  const session = ctx.session;
  if (detail.id) {
    // A field's value or look changed, for example a total worked out by the form.
    const storage = ctx.pdf?.annotationStorage;
    const update: Record<string, unknown> = {};
    if ('value' in detail) update.value = detail.value;
    if ('formattedValue' in detail) update.formattedValue = detail.formattedValue;
    if (storage && Object.keys(update).length) storage.setValue(detail.id, update);
    for (const el of document.querySelectorAll<HTMLInputElement>(`[data-annot-id="${CSS.escape(detail.id)}"]`)) {
      if (el.type === 'checkbox' || el.type === 'radio') el.checked = detail.value === true || (typeof detail.value === 'string' && detail.value !== 'Off');
      else if (document.activeElement !== el && ('formattedValue' in detail || 'value' in detail)) el.value = String(detail.formattedValue ?? detail.value ?? '');
    }
    deps.redraw(session);
    return;
  }
  const value = detail.value;
  const pageOf = (i: number) => (ctx.sourceId ? session.pages.findIndex(p => p.source === ctx.sourceId && p.index === i) : i);
  switch (detail.command) {
    case 'println': {
      const text = String(value ?? '');
      // pdf.js puts its own prefix in front of printed lines.
      const at = text.indexOf(MARK);
      if (at < 0) { console.info('PDF script:', text); return; }
      let msg: { play?: string; url?: string; message?: string };
      try { msg = JSON.parse(text.slice(at + MARK.length)); } catch { return; }
      if (msg.play) void deps.playFile(session, msg.play, ctx.pdf);
      else if (msg.url) deps.openUrl(msg.url);
      else if (msg.message !== undefined) deps.message(msg.message);
      return;
    }
    case 'page-num': { const at = pageOf(Number(value)); if (at >= 0) deps.goTo(session, at); return; }
    case 'FirstPage': deps.goTo(session, 0); return;
    case 'LastPage': deps.goTo(session, session.pages.length - 1); return;
    case 'NextPage': case 'PrevPage': {
      const now = lastShown.get(session) ?? 0;
      deps.goTo(session, Math.max(0, Math.min(session.pages.length - 1, now + (detail.command === 'NextPage' ? 1 : -1))));
      return;
    }
    case 'print': deps.print(session); return;
    case 'error': console.warn('PDF script error:', value); return;
  }
}

// ---- Running ----

/** Runs one action, from a button or a page made in this app, or a simple one from a file. */
export async function runAction(session: Session, a: PdfAction, index: number, pdf: PDFDocumentProxy | null = null) {
  if (!deps) return;
  switch (a.kind) {
    case 'page': if (a.page >= 1 && a.page <= session.pages.length) deps.goTo(session, a.page - 1); else toast(`This document has no page ${a.page}.`, 'info'); return;
    case 'url': deps.openUrl(a.url); return;
    case 'play': await deps.playFile(session, a.file, pdf); return;
    case 'message': deps.message(a.text); return;
    case 'script': {
      const simple = simpleAction(a.js);
      if (simple) return runAction(session, simple, index, pdf);
      return runOwnScript(session, a.js, index);
    }
  }
}

/** A button made in this app and not saved yet: it was made here, so it always runs unless scripts are off. */
export async function pressOwnButton(session: Session, a: PdfAction, index: number) {
  if (a.kind === 'script' && !simpleAction(a.js) && getSettings().pdfScripts === 'off') { toast('Scripts are turned off in Settings.', 'info'); return; }
  await runAction(session, a, index);
}

const lastShown = new WeakMap<Session, number>();
const timers = new WeakMap<Session, number>();

/**
 * The page now in view. Its opening action runs once the page has stayed in view for a moment,
 * so scrolling past a page does not set off its video.
 */
export function pageInView(session: Session, index: number) {
  if (lastShown.get(session) === index) return;
  lastShown.set(session, index);
  clearTimeout(timers.get(session));
  timers.set(session, window.setTimeout(() => { if (lastShown.get(session) === index) void pageShown(session, index); }, 500));
}

async function pageShown(session: Session, index: number) {
  const page = session.pages[index];
  if (!page || !deps) return;
  const src = page.source ? session.sources.get(page.source) ?? null : null;
  try {
    if (page.openAction) {
      // Off means nothing runs by itself, whatever it is.
      if (getSettings().pdfScripts === 'off') return;
      await runAction(session, page.openAction, index, src?.pdf ?? null);
      return;
    }
    if (page.openAction === null || !src) return;
    const pdfPage = await session.pdfPage(page);
    const acts = plain(await pdfPage?.getJSActions().catch(() => null));
    const open = acts?.PageOpen ?? [];
    const kinds = await scriptsIn(src.pdf);
    if (!open.length && !kinds.doc && !acts?.PageClose) return;
    if (!await mayRun(session, src)) return;
    // This app's own simple actions run without the script engine.
    const existing = contexts.get(src.pdf);
    if (!existing && !kinds.doc && !acts?.PageClose && open.length) {
      const simple = open.map(simpleAction);
      if (simple.every(Boolean)) { for (const s of simple) await runAction(session, s!, index, src.pdf); return; }
    }
    const ctx = await ctxFor(session, src);
    if (!ctx) return;
    if (!ctx.opened) { ctx.opened = true; dispatch(ctx, { id: 'doc', name: 'Open' }); }
    const n = page.index + 1;
    if (ctx.lastPage !== null && ctx.lastPage !== n) dispatch(ctx, { id: 'page', name: 'PageClose', pageNumber: ctx.lastPage });
    dispatch(ctx, { id: 'page', name: 'PageOpen', pageNumber: n, actions: ctx.visited.has(n) ? null : rewriteMap(acts) });
    ctx.visited.add(n);
    ctx.lastPage = n;
  } catch (err) { console.warn('Page action', err); }
}

/**
 * A push button or link in the file was pressed. Going to a page, opening a link or a pinned file
 * always works, like any link. Scripts follow the setting.
 */
export async function pressFileButton(session: Session, index: number, d: { id: string; actions?: unknown; url?: string; dest?: unknown; action?: string; attachment?: { filename?: string } }, followDest: (dest: unknown) => void) {
  if (!deps) return;
  const page = session.pages[index];
  const src = page?.source ? session.sources.get(page.source) ?? null : null;
  const acts = plain(d.actions);
  const names = Object.keys(acts ?? {}).filter(n => n === 'Mouse Up' || n === 'Action' || n === 'Mouse Down');
  if (names.length && src) {
    if (!await mayRun(session, src, true)) return;
    const scripts = names.flatMap(n => acts![n]);
    const simple = scripts.map(simpleAction);
    if (!contexts.get(src.pdf) && simple.every(Boolean)) { for (const s of simple) await runAction(session, s!, index, src.pdf); return; }
    const ctx = await ctxFor(session, src);
    if (!ctx) return;
    if (!ctx.opened) { ctx.opened = true; dispatch(ctx, { id: 'doc', name: 'Open' }); }
    for (const n of names) dispatch(ctx, { id: d.id, name: n });
    return;
  }
  if (d.url) deps.openUrl(d.url);
  else if (d.dest) followDest(d.dest);
  else if (d.attachment?.filename) await deps.playFile(session, d.attachment.filename, src?.pdf ?? null);
  else if (d.action) {
    const now = lastShown.get(session) ?? 0;
    const to = d.action === 'NextPage' ? now + 1 : d.action === 'PrevPage' ? now - 1 : d.action === 'FirstPage' ? 0 : d.action === 'LastPage' ? session.pages.length - 1 : -1;
    if (to >= 0 && to < session.pages.length) deps.goTo(session, to);
    else if (d.action === 'Print') deps.print(session);
  }
}

/** A form field was filled in: the form's own checks and totals run, if it has any. */
export async function fieldCommitted(session: Session, src: Source, id: string, value: unknown) {
  const kinds = await scriptsIn(src.pdf).catch(() => null);
  if (!kinds?.fields || getSettings().pdfScripts === 'off') return;
  if (!await mayRun(session, src)) return;
  const ctx = await ctxFor(session, src);
  if (!ctx) return;
  if (!ctx.opened) { ctx.opened = true; dispatch(ctx, { id: 'doc', name: 'Open' }); }
  dispatch(ctx, { id, name: 'Keystroke', value: typeof value === 'boolean' ? (value ? 'On' : 'Off') : Array.isArray(value) ? value.join(',') : String(value ?? ''), change: '', willCommit: true, commitKey: 1, selStart: 0, selEnd: 0 });
}

/** Frees the script engine of a closed document. */
export function closeScripts(session: Session) {
  for (const src of session.sources.values()) {
    const c = contexts.get(src.pdf);
    contexts.delete(src.pdf);
    void c?.then(ctx => ctx?.sandbox.nukeSandbox());
  }
  if (ownCtx?.session === session) { ownCtx.sandbox.nukeSandbox(); ownCtx = null; }
  if (current?.session === session) current = null;
  clearTimeout(timers.get(session));
  if (barFor === session) { bar?.remove(); bar = null; barFor = null; }
}

function stopAll() {
  for (const c of contexts.values()) void c.then(ctx => ctx?.sandbox.nukeSandbox());
  contexts.clear();
  if (ownCtx) { ownCtx.sandbox.nukeSandbox(); ownCtx = null; }
  current = null;
  bar?.remove(); bar = null;
}

/** For tests: whether the script engine was loaded at all. */
export const scriptEngineLoaded = () => engine !== null;
