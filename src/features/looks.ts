// The exact look of annotations already in the file, as sharp pictures. The page reader does not tell us
// everything about them (a box's fill, say), so one that must be shown without the engine is shown this way.

import { openPdf } from '../core/engine';
import { annotationLooks } from '../core/jobs';
import type { Annot, PageRef } from '../core/model';
import type { Session } from '../core/session';
import { restack, type StackMove } from '../core/stack';
import { h } from '../ui/dom';

/** A picture of an annotation, where it is on the page, and the one-page PDF it was drawn from. */
export interface Look { blob: Blob; width: number; height: number; rect: Annot['rect']; pdf: Blob; page: number }

/** The look of each of these existing annotations, or null where it cannot be read. upright: as it is before it is turned by its angle. */
export async function picturesOf(session: Session, page: PageRef, annots: Annot[], upright = false): Promise<(Look | null)[]> {
  const src = page.source ? session.sources.get(page.source) : null;
  const turns = annots.map(a => (upright && a.angle ? { rect: a.rect, angle: a.angle } : null));
  const looks = src && await annotationLooks({ id: src.id, blob: await session.keep(src), password: src.password }, page.index, annots.map(a => a.importedFrom!), turns);
  if (!looks?.pdf) return annots.map(() => null);
  const opened = await openPdf(looks.pdf);
  try {
    const out: (Look | null)[] = [];
    for (const at of looks.pages) {
      if (!at) { out.push(null); continue; }
      const sheet = await opened.pdf.getPage(at.index + 1);
      // About 4 pixels per point for small ones, capped so a page-sized picture stays light.
      const k = Math.max(1, Math.min(4, 2400 / Math.max(at.w, at.h)));
      const vp = sheet.getViewport({ scale: k });
      const canvas = h('canvas');
      canvas.width = Math.max(1, Math.round(vp.width)); canvas.height = Math.max(1, Math.round(vp.height));
      // Given only the canvas, the reader makes it solid, and see-through parts would come out black.
      await sheet.render({ canvas: null, canvasContext: canvas.getContext('2d')!, viewport: vp, background: 'rgba(0,0,0,0)' }).promise;
      const blob = await new Promise<Blob | null>(res => canvas.toBlob(res, 'image/png'));
      const { width, height } = canvas;
      canvas.width = 0; canvas.height = 0;
      out.push(blob && { blob, width, height, rect: [at.x, at.y, at.x + at.w, at.y + at.h], pdf: looks.pdf, page: at.index });
    }
    return out;
  } finally {
    await opened.close();
  }
}

/** Pictures already are their own look, and ink is known in full. */
export const lacksLook = (a: Annot) => !a.drawn && a.kind !== 'image' && a.kind !== 'ink';

/** The existing annotations that a move would take over from the engine, and whose look is not known yet. */
export function looksToRead(page: PageRef, annots: Annot[], move: StackMove): Annot[] {
  const taken = new Set(restack(page.annots, new Set(annots.map(a => a.id)), move)?.filter(a => a.restacked).map(a => a.id));
  return page.annots.filter(a => a.ghost && taken.has(a.id) && lacksLook(a));
}

/** Remembers the look of these annotations. One that cannot be read is drawn from what is known about it. */
export async function readLooks(session: Session, page: PageRef, annots: Annot[]): Promise<void> {
  if (!annots.length) return;
  try {
    const looks = await picturesOf(session, page, annots);
    annots.forEach((a, i) => { const look = looks[i]; if (look) a.drawn = { blob: look.blob, rect: look.rect }; });
  } catch (err) { console.warn('Reading the look of an annotation', err); }
}
