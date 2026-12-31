// Runs the app's real connector, document model, save engine and page reader in Node. The code is bundled
// from src each time it starts, so it is always the same code the app is built from.
import { build } from 'esbuild';
import { open, unlink } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { installBrowser } from './dom.mjs';
import * as print from './print.mjs';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const PDFJS = join(ROOT, 'node_modules/pdfjs-dist').replaceAll('\\', '/');

async function bundle(contents, plugins = []) {
  const made = await build({ stdin: { contents, resolveDir: ROOT, loader: 'ts' }, absWorkingDir: ROOT, bundle: true, write: false, format: 'esm', platform: 'node', logLevel: 'silent', plugins });
  return import('data:text/javascript;base64,' + Buffer.from(made.outputFiles[0].contents).toString('base64'));
}

/** Only two parts are swapped: the page reader for its Node build, and the Windows print engine. */
const nodeParts = {
  name: 'node-parts', setup(b) {
    b.onResolve({ filter: /^pdfjs-dist$/ }, () => ({ path: 'pdfjs', namespace: 'part' }));
    b.onResolve({ filter: /\/office$/ }, () => ({ path: 'print', namespace: 'part' }));
    b.onLoad({ filter: /.*/, namespace: 'part' }, ({ path }) => ({ contents: `module.exports = globalThis.__offline.${path};`, loader: 'js' }));
  },
};

/** The save engine, answering in this process instead of a background worker. */
async function startSaveEngine() {
  const engine = { onmessage: null, postMessage(data) { this.reply?.({ data }); } };
  globalThis.self = engine;
  await bundle(`import './src/workers/edit.worker.ts';`);
  globalThis.Worker = class {
    constructor(url) {
      if (url !== 'edit.worker.js') throw new Error('Changing picture colours needs the Windows app.');
      engine.reply = m => this.onmessage(m);
    }
    postMessage(data) { void engine.onmessage({ data: structuredClone(data) }); }
    terminate() {}
  };
}

/** A plain file name for the output folder: nothing that could point elsewhere or that Windows reserves. */
function plainName(value, ending) {
  if (typeof value !== 'string') throw new Error('file_name must be text.');
  const name = value.toLowerCase().endsWith(ending) ? value : value + ending;
  if (name.length > 150 || name !== basename(name) || /[\\/:*?"<>|\x00-\x1f]/.test(name) || /^[\s.]|[\s.]\.[a-z]+$/i.test(name) || /^(con|prn|aux|nul|com\d|lpt\d)\./i.test(name)) {
    throw new Error(`file_name must be a plain file name such as Lecture 3${ending}, without a folder.`);
  }
  return name;
}
export const pdfName = value => plainName(value, '.pdf');

/** Writes a new file. An existing one is never touched, and a write that fails leaves nothing behind. */
async function writeNew(path, bytes) {
  let file;
  try { file = await open(path, 'wx'); }
  catch (err) { throw new Error(err.code === 'EEXIST' ? `${basename(path)} already exists in the output folder. Choose another file_name.` : `The file could not be created: ${err.message}`); }
  try { await file.writeFile(bytes); await file.close(); }
  catch (err) { await file.close().catch(() => {}); await unlink(path).catch(() => {}); throw new Error(`The file could not be written: ${err.message}`); }
}

export async function startOffline({ outputDir = null, figuresDir = join(ROOT, 'dist/figures') } = {}) {
  installBrowser({ root: ROOT, figuresDir });
  const files = { cMapUrl: `${PDFJS}/cmaps/`, standardFontDataUrl: `${PDFJS}/standard_fonts/`, wasmUrl: `${PDFJS}/wasm/`, iccUrl: `${PDFJS}/iccs/` };
  globalThis.__offline = { print, pdfjs: { ...pdfjs, getDocument: options => pdfjs.getDocument({ ...options, ...files, verbosity: 0 }) } };
  await startSaveEngine();
  const m = await bundle(`
    export { AgentConnector } from './src/features/agents.ts';
    export { Session } from './src/core/session.ts';
    export { saveSettings } from './src/core/settings.ts';
    export { buildFile } from './src/core/jobs.ts';
    export { loadGhosts } from './src/view/widgets.ts';`, [nodeParts]);
  pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(`${PDFJS}/legacy/build/pdf.worker.mjs`).href;
  // The switch protects the owner's open documents. Here there are none, only the ones the agent makes.
  m.saveSettings({ agentAccess: true });

  /** What the connector needs from the app: a list of open documents, and a way to open a new one. */
  const app = {
    ready: Promise.resolve(), sessions: [], session: null,
    async openPdfBlob(blob, name) {
      const session = new m.Session(name);
      session.pages = await session.addSource(blob, name);
      app.sessions.push(session);
      app.session = session;
      return session;
    },
  };
  const connector = new m.AgentConnector(app);

  /** Reads a PDF back the way the app opens one, with every saved annotation editable again. */
  async function reopen(blob) {
    const session = new m.Session('Saved.pdf');
    session.pages = await session.addSource(blob, 'Saved.pdf');
    for (const page of session.pages) await m.loadGhosts(session, page, await session.pdfPage(page));
    return session;
  }

  async function saveAs({ document_id, file_name }) {
    if (!outputDir) throw new Error('Saving is off. Start the offline connector with --output-dir.');
    const session = app.sessions.find(s => s.id === document_id);
    if (!session) throw new Error('No open document with that id. Call list_documents first.');
    const name = pdfName(file_name ?? session.name), path = join(outputDir, name), { revision } = session;
    const snapshot = await session.snapshotForSave();
    const { blob, warnings } = await m.buildFile(snapshot, snapshot.pendingOptions);
    const saved = await reopen(blob), annotations = saved.pages.map(p => p.annots.length);
    await saved.close();
    await writeNew(path, new Uint8Array(await blob.arrayBuffer()));
    session.name = name;
    session.dirty = session.revision !== revision;
    return { saved: true, document_id, file: path, bytes: blob.size, page_count: annotations.length, annotations_per_page: annotations, warnings };
  }

  /** Writes a page's drawings to a new .excalidraw file, which any Excalidraw can open. */
  async function exportAs({ file_name, ...args }, client) {
    if (!outputDir) throw new Error('Saving is off. Start the offline connector with --output-dir.');
    const path = join(outputDir, plainName(file_name, '.excalidraw')), { scene, element_ids, ...rest } = await connector.call('export_excalidraw', { ...args, pictures: true }, client);
    const bytes = Buffer.from(JSON.stringify(scene, null, 2));
    await writeNew(path, bytes);
    return { ...rest, saved: true, file: path, bytes: bytes.length };
  }

  // One call at a time, so a save always holds every edit asked for before it.
  let queue = Promise.resolve();
  const call = (name, args, client) => {
    const job = queue.then(() => (name === 'save_document_as' ? saveAs(args) : name === 'export_excalidraw' && args.file_name !== undefined ? exportAs(args, client) : connector.call(name, args, client)));
    queue = job.catch(() => {});
    return job;
  };
  // The tests reach the connector itself, to hand it files the way the Windows app does.
  return { call, reopen, connector, app };
}
