// Blank room added at the edges of a page. The page's own content stays where it is, at the same size.

import { toPdf, viewportFor, type PageRef, type Viewport } from '../core/model';

/** A side of a page box: 0 left, 1 bottom, 2 right, 3 top, before the page is turned. */
export type Side = 0 | 1 | 2 | 3;
export type Edge = 'left' | 'bottom' | 'right' | 'top';
type PageBox = PageRef['view'];

/** The longest side a PDF page may have, in points. */
export const PAGE_LIMIT = 14400;

/** Which way each edge moves outwards on the screen. */
const OUTWARDS: Record<Edge, [number, number]> = { left: [-1, 0], bottom: [0, 1], right: [1, 0], top: [0, -1] };

/** The side of the page box seen at an edge on the screen, which differs on turned pages. */
export function sideAt(vp: Viewport, edge: Edge): Side {
  const [x0, y0] = toPdf(vp, 0, 0), [x1, y1] = toPdf(vp, ...OUTWARDS[edge]);
  const dx = x1 - x0, dy = y1 - y0;
  return Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 2 : 0) : dy > 0 ? 3 : 1;
}

/**
 * The page's box after one side is pulled outwards by some points. Room added earlier can be pushed
 * back in, but never further than the page as it was, so nothing on it is cut off.
 */
export function pulledBox(page: Pick<PageRef, 'view' | 'crop'>, side: Side, amount: number): PageBox {
  const box = [...(page.crop ?? page.view)] as PageBox;
  const out = side > 1 ? 1 : -1, along = side % 2;
  const added = Math.max(0, (box[side] - page.view[side]) * out);
  const room = Math.max(0, PAGE_LIMIT - (box[along + 2] - box[along]));
  if (Number.isFinite(amount)) box[side] += out * Math.max(-added, Math.min(room, Math.round(amount)));
  return box;
}

/** Such as "210 × 320 mm", as the page is seen. */
export function pageSize(box: PageBox, turned: boolean): string {
  const mm = [box[2] - box[0], box[3] - box[1]].map(v => Math.round((v * 25.4) / 72));
  return `${(turned ? mm.reverse() : mm).join(' × ')} mm`;
}

/**
 * What should show of a page with room added at its edges, in points and as the page is seen. A minus amount
 * takes away room added before. Null when that leaves the page as it was.
 */
export function withSpace(page: PageRef, space: Record<Edge, number>): PageRef['crop'] {
  const vp = viewportFor(page, 1);
  let crop = page.crop;
  for (const edge of Object.keys(space) as Edge[]) crop = pulledBox({ view: page.view, crop }, sideAt(vp, edge), space[edge]);
  return crop?.every((n, i) => n === page.view[i]) ? null : crop;
}
