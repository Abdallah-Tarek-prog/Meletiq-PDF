/// <reference lib="webworker" />
// Paints the night or sepia look on a page's picture. A large page takes over 100 ms, so it is not done in the window.

export interface LookJob { id: number; picture: ImageBitmap; look: string }
export interface LookResult { id: number; picture: ImageBitmap | null }

const scope = self as unknown as DedicatedWorkerGlobalScope;
scope.onmessage = (e: MessageEvent<LookJob>) => {
  const { id, picture, look } = e.data;
  let painted: ImageBitmap | null = null;
  try {
    const canvas = new OffscreenCanvas(picture.width, picture.height), ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: true })!;
    ctx.filter = look;
    // Without filters here, the window paints it.
    if (ctx.filter === look) { ctx.drawImage(picture, 0, 0); painted = canvas.transferToImageBitmap(); }
  } catch { /* Out of memory: the window tries. */ }
  picture.close();
  scope.postMessage({ id, picture: painted } satisfies LookResult, painted ? [painted] : []);
};
