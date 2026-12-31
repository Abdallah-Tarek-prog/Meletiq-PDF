import type { App } from '../app';
import { toScreen, uid, viewportFor, pageRotation, type PageRef } from '../core/model';
import { cloneAnnots } from '../core/objects';
import type { Session } from '../core/session';
import { buildFile } from '../core/jobs';
import { makePaperPdf, PAPERS } from '../ui/createdoc';
import { COMMON, number, only, pagePoint } from './agentDrawing';
import { renderSavedPage, withSavedPdf } from './convert';
import { rescalePage } from './rescale';

type Args = Record<string, unknown>;

function integer(n: unknown, key: string, min: number, max: number) {
  if (typeof n !== 'number' || !Number.isInteger(n) || n < min || n > max) throw new Error(key + ' must be an integer between ' + min + ' and ' + max);
  return n;
}
function label(value: unknown) {
  if (typeof value !== 'string' || !value.trim() || value.length > 200) throw new Error('Use 1 to 200 characters.');
  return value.trim();
}

function paper(a: Args, title: string, page?: PageRef) {
  const template = PAPERS.find(p => p.id === (a.paper ?? 'blank'));
  if (!template) throw new Error('Unknown paper type.');
  const size = page && viewportFor(page, 1);
  const w = a.width === undefined ? size?.width ?? 612 : integer(a.width, 'width', 36, 14400);
  const h = a.height === undefined ? size?.height ?? 792 : integer(a.height, 'height', 36, 14400);
  const pages = page ? 1 : integer(a.pages ?? 1, 'pages', 1, 100);
  const background = a.background ?? '#ffffff';
  if (typeof background !== 'string' || !/^#[0-9a-f]{6}$/i.test(background)) throw new Error('Use a #RRGGBB background.');
  if (w > 14400 || h > 14400 || w <= 0 || h <= 0 || (template.id !== 'blank' && w * h > 16_000_000)) throw new Error('Choose smaller paper.');
  return makePaperPdf({ title, w, h, pages, background, paper: template.id });
}

export async function createDocument(app: App, args: Args) {
  const title = label(args.title).replace(/\.pdf$/i, '');
  if (!title || /[\\/:*?"<>|\x00-\x1f]/.test(title)) throw new Error('Use a file name without a path.');
  const opened = await app.openPdfBlob(paper(args, title), title + '.pdf');
  if (!opened) throw new Error('Could not create the document.');
  opened.markDirty();
  return { document_id: opened.id, name: opened.name, page_count: opened.pages.length };
}

export async function searchDocument(s: Session, args: Args, check: () => void) {
  const query = label(args.query).toLowerCase().replace(/\s+/g, ' ');
  const start = integer(args.start_page ?? 1, 'start_page', 1, s.pages.length);
  const end = Math.min(start + 99, s.pages.length);
  const matches = [];
  const revision = s.revision;
  for (let n = start; n <= end; n++) {
    const p = s.pages[n - 1];
    const pdf = await s.pdfPage(p);
    const content = await pdf?.getTextContent();
    check();
    if (s.revision !== revision) throw new Error('Document changed while searching. Search again.');
    const source = content?.items.map(i => 'str' in i ? i.str + (i.hasEOL ? ' ' : '') : '').join('');
    const pieces = [source, s.ocrWords.get(p.id)?.map(t => t.text).join(' '), ...p.annots.map(a => a.text ?? a.contents)];
    for (const piece of pieces) {
      if (!piece) continue;
      const normalized = piece.replace(/\s+/g, ' ');
      const pos = normalized.toLowerCase().indexOf(query);
      if (pos < 0) continue;
      matches.push({ page: n, snippet: normalized.slice(Math.max(0, pos - 65), pos + query.length + 85) });
      break;
    }
  }
  return { matches, next_page: end === s.pages.length ? null : end + 1 };
}

/** The page as it would be saved now, as a picture. scale gives its pixels per point from the page's longest side. */
async function picture(s: Session, page: PageRef, scale: (longest: number) => number, type: 'image/png' | 'image/jpeg', check: () => void) {
  const snapshot = await s.snapshotForSave();
  const copy = snapshot.pageById(page.id);
  if (!copy) throw new Error('Page changed. Request a new preview.');
  const { blob } = await buildFile(snapshot, { dropDocLevel: true, removePassword: true }, [copy]);
  check();
  return withSavedPdf(blob, undefined, async pdf => {
    const view = (await pdf.getPage(1)).getViewport({ scale: 1 });
    const result = await renderSavedPage(pdf, 0, 72 * scale(Math.max(view.width, view.height)), type, 0.87);
    check();
    return result.blob;
  });
}

async function preview(s: Session, page: PageRef, args: Args, check: () => void) {
  const max = integer(args.max_side ?? 1200, 'max_side', 256, 1800);
  const data = await base64(await picture(s, page, longest => max / longest, 'image/jpeg', check));
  check();
  return { data };
}

export const base64 = (blob: Blob) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result).split(',')[1]);
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
});

/** The average colour of a small square of the page, as it is seen. */
async function readColor(s: Session, page: PageRef, args: Args, check: () => void) {
  only(args, [...COMMON, 'point', 'size']);
  const point = pagePoint(page, args.point, 'point'), side = number(args.size ?? 1, 'size', 0.5, 72);
  // Two pixels per point keeps thin lines apart, within a size every computer can draw.
  const bitmap = await createImageBitmap(await picture(s, page, longest => Math.min(2, 4000 / longest), 'image/png', check));
  try {
    check();
    const vp = viewportFor(page, 1), k = bitmap.width / vp.width, [x, y] = toScreen(vp, ...point).map(v => v * k), n = Math.max(1, Math.round(side * k));
    const start = (at: number, length: number) => Math.max(0, Math.min(length - n, Math.round(at - n / 2)));
    const ctx = new OffscreenCanvas(n, n).getContext('2d')!;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, n, n);
    ctx.drawImage(bitmap, -start(x, bitmap.width), -start(y, bitmap.height));
    const { data } = ctx.getImageData(0, 0, n, n), sum = [0, 0, 0];
    for (let i = 0; i < data.length; i += 4) for (const c of [0, 1, 2]) sum[c] += data[i + c];
    return { document_id: s.id, page: s.indexOfPage(page) + 1, point, color: '#' + sum.map(v => Math.round(v / (n * n)).toString(16).padStart(2, '0')).join('') };
  } finally { bitmap.close(); }
}

export async function pageTool(name: string, args: Args, s: Session, p: PageRef, check: () => void) {
  const index = s.indexOfPage(p);
  let resultPage = index + 1;
  switch (name) {
    case 'render_page': return preview(s, p, args, check);
    case 'read_color': return readColor(s, p, args, check);
    case 'rescale_page': {
      if (args.mode !== 'common' && args.mode !== 'page' && args.mode !== 'custom') throw new Error('Choose common, page or custom.');
      const reference_page = args.mode === 'page' ? integer(args.reference_page, 'reference_page', 1, s.pages.length) : undefined;
      const dim = (v: unknown) => {
        if (typeof v !== 'number' || !Number.isFinite(v) || v < 36 || v > 14400) throw new Error('Dimensions must be 36 to 14400 points.');
        return v;
      };
      return rescalePage(s, p, { mode: args.mode, reference_page, ...(args.mode === 'custom' ? {width: dim(args.width), height: dim(args.height)} : {}) }, check);
    }
    case 'insert_page': {
      if (args.before !== undefined && typeof args.before !== 'boolean') throw new Error('before must be a boolean.');
      const [added] = await s.addSource(paper(args, 'New page', p), 'New page.pdf');
      check();
      const next = [...s.pages];
      const at = index + (args.before ? 0 : 1);
      next.splice(at, 0, added);
      s.setPages(next, 'Agent: insert page');
      resultPage = at + 1;
      break;
    }
    case 'duplicate_page': {
      const copy = { ...p, id: uid(), removed: [...p.removed], annots: cloneAnnots(p.annots, 'page') };
      const next = [...s.pages];
      next.splice(index + 1, 0, copy);
      s.setPages(next, 'Agent: duplicate page');
      resultPage++;
      break;
    }
    case 'move_page': {
      resultPage = integer(args.to_page, 'to_page', 1, s.pages.length);
      if (resultPage === index + 1) break;
      const next = [...s.pages];
      next.splice(index, 1);
      next.splice(resultPage - 1, 0, p);
      s.setPages(next, 'Agent: move page');
      break;
    }
    case 'rotate_page':
      if (args.degrees !== 90 && args.degrees !== 180 && args.degrees !== 270) throw new Error('Use 90, 180 or 270 degrees.');
      s.rotatePages([p.id], args.degrees);
      break;
    case 'crop_page': {
      const r = args.rect;
      if (r !== null && (!Array.isArray(r) || r.length !== 4 || !r.every(Number.isFinite) ||
        r[0] < p.view[0] || r[1] < p.view[1] || r[2] > p.view[2] || r[3] > p.view[3] || r[2] <= r[0] || r[3] <= r[1])) throw new Error('Use a positive rectangle inside the original page, or null.');
      s.setCrop([p.id], () => r as PageRef['crop']);
      break;
    }
    case 'extend_page': {
      const [l, b, r, t] = p.crop ?? p.view;
      const edge = (key: string) => integer(args[key] ?? 0, key, 0, 14400);
      const box: PageRef['view'] = [l-edge('left'), b-edge('bottom'), r+edge('right'), t+edge('top')];
      if (box[2]-box[0] > 14400 || box[3]-box[1] > 14400 || (box[2]-box[0] === r-l && box[3]-box[1] === t-b)) throw new Error('Add a margin without exceeding 14400 points per side.');
      s.setCrop([p.id], () => box);
      break;
    }
    case 'add_bookmark': {
      const mark = { id: uid(), title: label(args.title), pageId: p.id };
      const redo = () => { s.bookmarks.push(mark); s.emit({kind:'structure'}); };
      const undo = () => { s.bookmarks = s.bookmarks.filter(b => b.id !== mark.id); s.emit({kind:'structure'}); };
      redo();
      s.record({ label: 'Agent: bookmark page', redo, undo });
      break;
    }
    default: throw new Error('Unknown tool: ' + name);
  }
  const target = s.pages[resultPage-1];
  return { document_id: s.id, page: resultPage, page_count: s.pages.length, box: target.crop ?? target.view, rotation: pageRotation(target) };
}
