// The colour a page has where the pointer is, for a new page that should match it. It is read from the
// picture already on screen, so nothing is drawn again. The night and sepia looks are only laid over that
// picture, so what is read here is the page's own colour.

import type { PageView } from './viewer';

type Drawn = Pick<PageView, 'el' | 'canvas' | 'detail' | 'detailBox' | 'detailScale' | 'detailStale' | 'annotsG'>;

/** The colours in part of a page's picture, as red, green, blue and alpha for each pixel. The canvas only shows the picture, so a copy of that part is read. */
export function pixelsOf(canvas: HTMLCanvasElement, x: number, y: number, w = 1, h = 1): Uint8ClampedArray {
  const copy = document.createElement('canvas');
  copy.width = Math.max(1, Math.round(w)); copy.height = Math.max(1, Math.round(h));
  const ctx = copy.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(canvas, -Math.round(x), -Math.round(y));
  return ctx.getImageData(0, 0, copy.width, copy.height).data;
}

/** The picture that shows a point of a page, and the pixel in it. The point is given as shares of the page's width and height. */
export function pixelAt(v: Drawn, fx: number, fy: number, scale: number): { canvas: HTMLCanvasElement; x: number; y: number } | null {
  if (!(fx >= 0 && fx < 1 && fy >= 0 && fy < 1)) return null;
  const b = v.detailBox;
  // Zoomed far in, the part on screen has a sharper picture of its own.
  if (v.detail?.width && b && v.detailScale === scale && !v.detailStale) {
    const x = (fx * parseFloat(v.el.style.width) - b.x) / b.w, y = (fy * parseFloat(v.el.style.height) - b.y) / b.h;
    if (x >= 0 && x < 1 && y >= 0 && y < 1) return { canvas: v.detail, x: Math.floor(x * v.detail.width), y: Math.floor(y * v.detail.height) };
  }
  return v.canvas?.width ? { canvas: v.canvas, x: Math.floor(fx * v.canvas.width), y: Math.floor(fy * v.canvas.height) } : null;
}

/** The page's colour at a point on screen, as #rrggbb. Null when the point is off the page or the page is not drawn yet. */
export function pageColourAt(v: Drawn, clientX: number, clientY: number, scale: number): string | null {
  const r = v.el.getBoundingClientRect();
  try {
    const at = pixelAt(v, (clientX - r.left) / r.width, (clientY - r.top) / r.height, scale);
    const [red, green, blue, alpha] = at ? pixelsOf(at.canvas, at.x, at.y) : [0, 0, 0, 0];
    if (alpha < 255) return null;
    return '#' + withShapes(v, clientX, clientY, [red, green, blue]).map(c => Math.round(c).toString(16).padStart(2, '0')).join('');
  } catch { return null; }
}

/** Locked and flattened shapes look like part of the page, but are drawn above its picture. */
function withShapes(v: Drawn, clientX: number, clientY: number, rgb: number[]): number[] {
  for (const el of v.annotsG.querySelectorAll<SVGGeometryElement>(':is(.locked, .flat):not(.highlighter, .ghost) :is(rect, ellipse, path, polygon)')) {
    const look = getComputedStyle(el), fill = look.fill.match(/^rgba?\(([^)]+)\)$/)?.[1].split(',').map(Number);
    const toShape = fill && el.getScreenCTM()?.inverse();
    if (!toShape || !el.isPointInFill(new DOMPoint(clientX, clientY).matrixTransform(toShape))) continue;
    const solid = (fill[3] ?? 1) * +look.fillOpacity * +look.opacity * +getComputedStyle(el.closest('[data-id]')!).opacity;
    rgb = rgb.map((c, i) => c + (fill[i] - c) * solid);
  }
  return rgb;
}
