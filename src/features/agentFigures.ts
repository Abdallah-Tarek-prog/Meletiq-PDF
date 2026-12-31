// What the connector adds around the figure tools in figures.ts: a look at a figure before it is used, and
// answers short enough for an agent to read.
import type { PageRef } from '../core/model';
import type { Session } from '../core/session';
import { flag, only, wholeNumber } from './agentDrawing';
import { base64 } from './agentPages';
import { drawFigure, FIGURE_TOOLS, figureTool, LIBRARY_TOOLS, loadCatalog, loadFigure } from './figures';

type Args = Record<string, unknown>;

/** Objects of a new or changed drawing named one by one. Any one of them stands for the whole group. */
const MAX_LISTED = 200;

/** Tools that only use the libraries, so they need no document. */
export const LIBRARY_ONLY = [...LIBRARY_TOOLS, 'preview_figure'];
export { FIGURE_TOOLS };

/** A figure as a picture on white paper. */
async function preview(args: Args, check: () => void) {
  only(args, ['library_id', 'index', 'max_side']);
  const side = wholeNumber(args.max_side ?? 600, 'max_side', 128, 1200), library = (await loadCatalog()).find(l => l.id === args.library_id);
  if (!library) throw new Error('No figure library with that library_id. Call search_figures first.');
  const figure = await loadFigure(library, wholeNumber(args.index, 'index', 1, library.count)), k = side / Math.max(figure.width, figure.height);
  check();
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(figure.width * k)), Math.max(1, Math.round(figure.height * k))), ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  drawFigure(ctx, figure, k, 1);
  return { data: await base64(await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.87 })) };
}

/** Runs one figure tool. check throws when access is off, or the document or page has gone. */
export async function agentFigures(name: string, args: Args, s: Session | undefined, page: PageRef | undefined, author: string, files: FileSystemFileHandle[], check: () => void) {
  if (name === 'preview_figure') return preview(args, check);
  const { offset, limit, pictures, ...rest } = args, run = async (given: Args) => (await figureTool(name, given, s, page, author, check, files)) as Args;

  if (name === 'inspect_figure') {
    const from = wholeNumber(offset ?? 0, 'offset', 0, 100_000), to = from + wholeNumber(limit ?? 50, 'limit', 1, 200);
    const { elements, ...figure } = await run(rest), all = elements as unknown[];
    return { ...figure, total: all.length, offset: from, next_offset: to < all.length ? to : null, elements: all.slice(from, to) };
  }
  if (name === 'export_excalidraw') {
    const keep = pictures !== undefined && flag(pictures, 'pictures'), result = await run(rest), scene = result.scene as { files: object }, count = Object.keys(scene.files).length;
    return keep || !count ? result : { ...result, scene: { ...scene, files: {} }, pictures_left_out: count };
  }
  const result = await run(args), objects = result.objects as unknown[] | undefined;
  return objects && objects.length > MAX_LISTED ? { ...result, objects: objects.slice(0, MAX_LISTED), objects_not_listed: objects.length - MAX_LISTED } : result;
}
