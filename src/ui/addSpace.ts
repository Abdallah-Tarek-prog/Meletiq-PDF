// The Add space window: blank room at any side of this page or of every page. What is on the page keeps its size.

import type { App } from '../app';
import { pageRotation } from '../core/model';
import { pageSize, withSpace, type Edge } from '../view/pageEdges';
import { formDialog } from './dialogs';
import { toast } from './dom';

const SIDES: [Edge, string][] = [['top', 'Top'], ['bottom', 'Bottom'], ['left', 'Left'], ['right', 'Right']];
const MM = 72 / 25.4;

/** Asks how much room to add, and adds it to one page, the current one unless told otherwise, or to every page. */
export async function showAddSpace(app: App, pageIndex = app.viewer.current): Promise<void> {
  const session = app.session, page = session?.pages[pageIndex];
  if (!session || !page) { toast('Open a PDF first.'); return; }
  await app.tools.settle();
  const total = session.pages.length;
  const f = await formDialog('Add space', [
    ...SIDES.map(([key, label]) => ({ key, label: `${label} (mm)`, type: 'number' as const, value: 0, step: 5 })),
    ...(total > 1 ? [{ key: 'pages', label: 'Pages', type: 'select' as const, value: 'one',
      options: [{ value: 'one', label: `This page (${pageIndex + 1})` }, { value: 'all', label: `All ${total} pages` }] }] : []),
  ], 'Add space', 'Adds blank room for notes and drawings. What is on the page keeps its size and place. A minus number takes away space added before.');
  if (!f) return;
  const space = Object.fromEntries(SIDES.map(([key]) => [key, Number(f[key]) * MM])) as Record<Edge, number>;

  const pages = f.pages === 'all' ? [...session.pages] : [page];
  // Only pages that have been read know their real size. A damaged one is left alone.
  for (const p of pages) if (!p.sized) await session.pdfPage(p).catch(() => null);
  if (!app.sessions.includes(session)) return;

  const crops = new Map<string, ReturnType<typeof withSpace>>();
  for (const p of pages) {
    const crop = withSpace(p, space);
    if (p.sized && session.indexOfPage(p) >= 0 && crop?.join() !== p.crop?.join()) crops.set(p.id, crop);
  }
  if (!crops.size) { toast('Nothing changed. Type how much space to add on at least one side.'); return; }
  const change = () => session.setCrop([...crops.keys()], p => crops.get(p.id)!, 'Add space');
  // What is being looked at stays where it is on the screen.
  if (app.viewer.session === session && session.indexOfPage(page) >= 0) app.viewer.keepPlace(page, change); else change();
  toast(f.pages === 'all' ? `The space on ${crops.size === 1 ? '1 page' : `${crops.size} pages`} was changed. Ctrl+Z to undo.`
    : `Page ${pageIndex + 1} is now ${pageSize(page.crop ?? page.view, pageRotation(page) % 180 !== 0)}. Ctrl+Z to undo.`, 'ok');
}
