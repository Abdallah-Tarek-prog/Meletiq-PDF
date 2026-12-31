// How pages look for reading. The night and sepia looks are painted once on a copy of each page's picture, beside the
// window. As a CSS filter they would be worked out again on every scroll frame.

import { getSettings } from '../core/settings';
import { h } from '../ui/dom';
import type { LookResult } from '../workers/look.worker';

export type Reading = 'normal' | 'night' | 'sepia';
const LOOKS: Record<Reading, string> = { normal: '', night: 'invert(1) hue-rotate(180deg)', sepia: 'sepia(0.5) brightness(0.97) contrast(0.96)' };

let worker: Worker | null = null, broken = false, jobs = 0;
const waiting = new Map<number, (picture: ImageBitmap | null) => void>();

async function paintAside(from: HTMLCanvasElement, look: string): Promise<ImageBitmap | null> {
  if (broken) return null;
  if (!worker) {
    worker = new Worker('look.worker.js', { type: 'module' });
    worker.onmessage = (e: MessageEvent<LookResult>) => { waiting.get(e.data.id)?.(e.data.picture); waiting.delete(e.data.id); };
    worker.onerror = () => { broken = true; worker?.terminate(); worker = null; for (const done of waiting.values()) done(null); waiting.clear(); };
  }
  const picture = await createImageBitmap(from), id = ++jobs;
  if (!worker) { picture.close(); return null; }
  const painted = new Promise<ImageBitmap | null>(done => waiting.set(id, done));
  worker.postMessage({ id, picture, look }, [picture]);
  return painted;
}

/** The page's picture with the look painted on, for showing in its place. Null when pages keep their own colours, or the stylesheet gives the look. */
export async function lookOf(from: HTMLCanvasElement, reading: Reading): Promise<HTMLCanvasElement | null> {
  if (reading === 'normal' || !getSettings().fastColours || !from.width) return null;
  const look = h('canvas', { class: 'look' });
  look.width = from.width; look.height = from.height;
  const painted = await paintAside(from, LOOKS[reading]).catch(() => null);
  if (painted) look.getContext('bitmaprenderer', { alpha: false })!.transferFromImageBitmap(painted);
  else if (from.width) {
    const ctx = look.getContext('2d', { alpha: false })!;
    ctx.filter = LOOKS[reading];
    ctx.drawImage(from, 0, 0);
  }
  return look;
}
