// Agent requests use the same sessions, undo history and saving as the owner.
import type { App } from '../app';
import { describeAction } from '../core/actions';
import { uid, type Annot, type PageRef, type PdfAction } from '../core/model';
import type { Session } from '../core/session';
import { getSettings, onSettings } from '../core/settings';
import { loadGhosts } from '../view/widgets';
import { fileOpenAction } from './scripts';
import { rememberLocation } from './location';

type Args = Record<string, unknown>;
const OFF = 'AI agent access is off. Turn it on in Meletiq PDF → Settings → General and help → AI agents.';

function text(value: unknown, name: string, max = 64000): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new Error(`${name} must be nonempty text, at most ${max} characters.`);
  return value;
}

function action(value: unknown, count: number): PdfAction {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Give an action object, or null to remove a page action.');
  const a = value as Args;
  switch (a.kind) {
    case 'page':
      if (!Number.isInteger(a.page) || Number(a.page) < 1 || Number(a.page) > count) throw new Error(`Action page must be between 1 and ${count}.`);
      return { kind: 'page', page: Number(a.page) };
    case 'url': {
      const url = text(a.url, 'url', 8192);
      if (!/^https?:\/\//i.test(url)) throw new Error('Links must use http or https.');
      new URL(url);
      return { kind: 'url', url };
    }
    case 'play': return { kind: 'play', file: text(a.file, 'file', 255) };
    case 'message': return { kind: 'message', text: text(a.text, 'text') };
    case 'script': return { kind: 'script', js: text(a.js, 'js') };
    default: throw new Error('Action kind must be page, url, play, message or script.');
  }
}

async function readModel(s: Session, page: PageRef) {
  const pdf = await s.pdfPage(page);
  if (pdf) await loadGhosts(s, page, pdf);
  const content = await pdf?.getTextContent();
  return { pdf, items: content?.items ?? [] };
}

// Coordinates are PDF points with the origin at the bottom left, before page rotation.
function placement(page: PageRef, requested: unknown, width: number, height: number, obstacles: number[][]): Annot['rect'] {
  const box = page.crop ?? page.view;
  if (requested !== undefined) {
    if (!Array.isArray(requested) || requested.length !== 4 || !requested.every(v => typeof v === 'number' && Number.isFinite(v))) throw new Error('rect must be [left, bottom, right, top] in PDF points.');
    const [l, b, r, t] = requested;
    if (l < box[0] || b < box[1] || r > box[2] || t > box[3] || r <= l || t <= b) throw new Error('rect must have positive size and fit within the page crop box.');
    return [l, b, r, t];
  }
  const w = Math.min(width, box[2] - box[0] - 16), h = Math.min(height, box[3] - box[1] - 16);
  if (w <= 0 || h <= 0) throw new Error('This page is too small.');
  for (let top = box[3] - 24; top - h >= box[1] + 8; top -= 12) {
    for (let left = box[0] + 8; left + w <= box[2] - 8; left += 12) {
      const r: Annot['rect'] = [left, top - h, left + w, top];
      if (!obstacles.some(o => r[0] < o[2] + 4 && r[2] > o[0] - 4 && r[1] < o[3] + 18 && r[3] + 14 > o[1] - 4)) return r;
    }
  }
  throw new Error('No free spot of that size was found. Give rect to choose the position, or use a sticky note.');
}

export class AgentConnector {
  private queue: Promise<unknown> = Promise.resolve();
  constructor(private app: App) {}

  // Serialising calls keeps one agent's save from racing another agent's edits.
  call(name: string, args: Args = {}, client = 'MCP client', files: FileSystemFileHandle[] = []): Promise<unknown> {
    const job = this.queue.then(() => this.run(name, args, client, files));
    this.queue = job.catch(() => {});
    return job;
  }

  private async run(name: string, args: Args, client: string, files: FileSystemFileHandle[]) {
    const check = (s?: Session, page?: PageRef) => {
      if (getSettings().agentAccess !== true) throw new Error(OFF);
      if (s && !this.app.sessions.includes(s)) throw new Error('That document has closed. Call list_documents again.');
      if (s && page && !s.pages.includes(page)) throw new Error('That page was removed while the call was running. Call read_page again.');
    };
    await this.app.ready;
    check();
    if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error('arguments must be an object.');
    const author = `Agent: ${String(client).replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 80) || 'MCP client'}`;
    if (name === 'list_documents') return { documents: this.app.sessions.map(s => ({ id: s.id, name: s.name, page_count: s.pages.length, in_front: this.app.session === s, unsaved: s.dirty })) };
    if (name === 'open_document') {
      const handle = files[0];
      if (!handle) throw new Error('Opening a disk path requires the Windows app connector.');
      await rememberLocation(handle, text(args.path, 'path', 32767));
      check();
      const file = await handle.getFile();
      check();
      const opened = await this.app.openPdfBlob(file, handle.name, handle);
      if (!opened) throw new Error('The PDF was not opened. Opening was cancelled or the file could not be read.');
      return { opened: handle.name, document_id: opened.id };
    }
    const id = text(args.document_id, 'document_id', 100);
    const s = this.app.sessions.find(s => s.id === id);
    if (!s) throw new Error('No open document with that id. Call list_documents first.');
    if (name === 'save_document') {
      check(s);
      const saved = await this.app.saveSession(s);
      return { saved, name: s.name, unsaved: s.dirty, note: saved ? 'Saved through the app’s Save command.' : 'Save was cancelled or failed. The document remains open.' };
    }
    if (!['read_page', 'add_note', 'add_button', 'set_page_open_action', 'pin_file'].includes(name)) throw new Error(`Unknown tool: ${name}`);
    if (!Number.isInteger(args.page) || Number(args.page) < 1 || Number(args.page) > s.pages.length) throw new Error(`page must be between 1 and ${s.pages.length}.`);
    const page = s.pages[Number(args.page) - 1];
    const { pdf, items } = await readModel(s, page);
    check(s, page);
    const notes = page.annots.filter(a => !page.removed.includes(a.importedFrom ?? ''));
    if (name === 'read_page') {
      const openAction = page.openAction === undefined ? await fileOpenAction(s, s.pages.indexOf(page)) : page.openAction;
      return {
        document_id: s.id, page: args.page, box: page.crop ?? page.view,
        text: items.map(i => 'str' in i ? i.str + (i.hasEOL ? '\n' : ' ') : '').join(''),
        ocr_text: (s.ocrWords.get(page.id) ?? []).map(w => w.text).join(' '),
        annotations: notes.map(a => ({ id: a.id, kind: a.field?.type === 'button' ? 'button' : a.kind, rect: a.rect, text: a.text ?? a.contents, author: a.author, label: a.field?.label, action: a.field?.action, file: a.attachment?.name })),
        open_action: openAction,
        // Some external PDF widgets are not editable annotations in this app.
        file_buttons: (await pdf?.getAnnotations() ?? []).filter(a => a.subtype === 'Widget' && a.pushButton).map(a => ({ label: a.alternativeText, rect: a.rect, actions: a.actions instanceof Map ? Object.fromEntries(a.actions) : a.actions, url: a.url, dest: a.dest })),
      };
    }
    const obstacles = notes.map(a => a.rect as number[]);
    for (const i of items) if ('str' in i && i.str.trim()) {
      const [a, b, c, d, x, y] = i.transform;
      const ht = Math.max(i.height, Math.hypot(c, d), 1), len = Math.max(Math.hypot(a, b), 1);
      const dx = a / len * i.width, dy = b / len * i.width;
      obstacles.push([Math.min(x, x + dx) - ht, Math.min(y, y + dy) - ht, Math.max(x, x + dx) + ht, Math.max(y, y + dy) + ht]);
    }
    const base = { id: uid(), color: '#1f3fa8', opacity: 1, width: 1, author, created: Date.now() };
    let annot: Annot;
    if (name === 'add_note') {
      const body = text(args.text, 'text');
      const style = args.style ?? 'text';
      if (!['text', 'sticky', 'markdown'].includes(String(style))) throw new Error('style must be text, sticky or markdown.');
      const sticky = style === 'sticky';
      annot = { ...base, kind: sticky ? 'note' : 'text', rect: placement(page, args.rect, sticky ? 20 : 260, sticky ? 20 : Math.min(300, Math.max(80, body.split('\n').length * 18 + Math.ceil(body.length / 35) * 16)), obstacles), contents: body, text: sticky ? undefined : body, markdown: style === 'markdown', fontSize: 12, fill: '#f1f5ff' };
    } else if (name === 'add_button') {
      const label = text(args.caption, 'caption', 200);
      const a = action(args.action, s.pages.length);
      annot = { ...base, kind: 'rect', rect: placement(page, args.rect, 160, 36, obstacles), field: { type: 'button', name: `agent_${uid()}`, label, action: a } };
    } else if (name === 'pin_file') {
      const handle = files[0];
      if (!handle) throw new Error('Pinning a disk file requires the Windows app connector.');
      const file = await handle.getFile();
      if (file.size > 50 * 1024 * 1024) throw new Error('Pinned files are limited to 50 MB per call.');
      if (s.pages.some(p => p.annots.some(a => a.attachment?.name === file.name)) || s.attachments.some(a => a.name === file.name)) throw new Error('A file with that name is already pinned. Rename it first so play actions are unambiguous.');
      // Keep the bytes now, so moving the source file cannot break a later save.
      const blob = new Blob([await file.arrayBuffer()], { type: file.type });
      check(s, page);
      annot = { ...base, kind: 'attachment', rect: placement(page, args.rect, 24, 28, obstacles), contents: `${file.name}\n${author}`, attachment: { name: file.name, mime: blob.type || 'application/octet-stream', blob, voice: blob.type.startsWith('audio/'), video: blob.type.startsWith('video/') } };
    } else {
      if (!Object.hasOwn(args, 'action')) throw new Error('Give action, or null to remove it.');
      const a = args.action === null ? null : action(args.action, s.pages.length);
      annot = { ...base, kind: 'note', rect: placement(page, undefined, 20, 20, obstacles), contents: `Page-open action: ${describeAction(a)}\n${author}` };
      const before = page.openAction;
      const apply = () => { page.openAction = a; page.annots = [...page.annots, annot]; s.emit({ kind: 'annots', pageIds: [page.id] }); };
      const undo = () => { page.openAction = before; page.annots = page.annots.filter(n => n.id !== annot.id); s.emit({ kind: 'annots', pageIds: [page.id] }); };
      check(s, page);
      apply();
      s.record({ label: 'Agent: set page open action', undo, redo: apply });
      return { document_id: s.id, page: args.page, annotation_id: annot.id, action: a, author };
    }
    check(s, page);
    s.addAnnots(page, [annot], `Agent: ${name.replaceAll('_', ' ')}`);
    return { document_id: s.id, page: args.page, annotation_id: annot.id, rect: annot.rect, author };
  }
}

let exePath = '';
/** The line that connects Claude Code to this copy of the app, or empty outside the Windows app. */
export const agentSetupLine = () => (exePath ? `claude mcp add --scope user --transport stdio meletiq-pdf -- "${exePath}" --mcp` : '');

/** Only host messages reach this entry point; no web port or global editing API is exposed. */
export function installAgentConnector(app: App) {
  const connector = new AgentConnector(app);
  const sendSetting = () => window.chrome?.webview?.postMessage({ type: 'agent-settings', enabled: getSettings().agentAccess === true });
  onSettings(sendSetting);
  window.chrome?.webview?.addEventListener('message', e => {
    const m = e.data as { type?: string; id?: string; tool?: string; args?: Args; client?: string; exe?: string };
    if (m?.type === 'agent-info' && typeof m.exe === 'string') { exePath = m.exe; return; }
    if (m?.type !== 'agent-request' || typeof m.id !== 'string' || typeof m.tool !== 'string') return;
    void connector.call(m.tool, m.args, m.client, e.additionalObjects as FileSystemFileHandle[]).then(
      result => window.chrome?.webview?.postMessage({ type: 'agent-reply', id: m.id, ok: true, result }),
      error => window.chrome?.webview?.postMessage({ type: 'agent-reply', id: m.id, ok: false, error: String(error.message ?? error) }),
    );
  });
  sendSetting();
  return connector;
}
