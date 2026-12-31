// Wraps pdf.js for loading and rendering. Three memory rules live here:
//  - Files are read in pieces on demand, never fully into memory.
//  - Each open document gets its own engine worker, and closing it returns all of that memory.
//  - One render at a time, and anything that scrolled away is cancelled.

import {
  getDocument, GlobalWorkerOptions, PDFDataRangeTransport, AnnotationMode, PasswordResponses, RenderingCancelledException,
  type PDFDocumentProxy, type PDFPageProxy,
} from 'pdfjs-dist';
import { makeViewport, type PageRef } from './model';

GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.mjs';
// Pages are drawn on a thread of their own, so a page that takes long to draw never holds up scrolling or zooming.
GlobalWorkerOptions.rendererSrc = 'draw.worker.js';

const BASE_OPTIONS = {
  cMapUrl: 'vendor/cmaps/',
  cMapPacked: true,
  standardFontDataUrl: 'vendor/standard_fonts/',
  wasmUrl: 'vendor/wasm/',
  iccUrl: 'vendor/iccs/',
  isEvalSupported: false,
  // Fetch only what the visible pages need.
  disableAutoFetch: true,
  disableStream: true,
  rangeChunkSize: 256 * 1024,
  maxImageSize: 64 * 1024 * 1024,
};

class BlobTransport extends PDFDataRangeTransport {
  /** A part could not be read, so what the engine has of the file is not all real. */
  failed = false;
  constructor(public blob: Blob) {
    super(blob.size, null as unknown as Uint8Array);
  }
  override requestDataRange(begin: number, end: number) {
    const from = this.blob;
    from.slice(begin, end).arrayBuffer().then(
      buf => this.onDataRange(begin, new Uint8Array(buf)),
      () => {
        // A safe copy may have taken its place meanwhile.
        if (this.blob !== from) { this.requestDataRange(begin, end); return; }
        this.failed = true;
        this.onDataRange(begin, new Uint8Array(end - begin));
      },
    );
  }
}

export interface OpenedPdf {
  pdf: PDFDocumentProxy;
  password?: string;
  close(): Promise<void>;
  /** Reads the rest of the file from this copy, which must have the same bytes. */
  readFrom(blob: Blob): void;
  /** False once a part of the file could not be read, as when another program changed it. */
  intact(): boolean;
}

export class PdfOpenError extends Error {
  constructor(message: string, readonly kind: 'empty' | 'invalid' | 'password-cancelled' | 'other') { super(message); }
}

export type AskPassword = (retry: boolean) => Promise<string | null>;

/** Opens a PDF. Every failure becomes a clear message instead of a crash. */
export async function openPdf(blob: Blob, askPassword?: AskPassword, signal?: AbortSignal): Promise<OpenedPdf> {
  if (blob.size === 0) throw new PdfOpenError('This file is empty.', 'empty');
  const transport = new BlobTransport(blob);
  const task = getDocument({ ...BASE_OPTIONS, range: transport } as Parameters<typeof getDocument>[0]);
  const abort = () => { void task.destroy(); };
  signal?.addEventListener('abort', abort, { once:true });
  let password: string | undefined;
  let cancelled = false;
  task.onPassword = async (update: (pw: string) => void, reason: number) => {
    const pw = askPassword ? await askPassword(reason === PasswordResponses.INCORRECT_PASSWORD) : null;
    if (pw == null) { cancelled = true; void task.destroy(); return; }
    password = pw;
    update(pw);
  };
  try {
    const pdf = await task.promise;
    handOver(pdf.canvasFactory as CanvasFactory);
    return { pdf, password, close: () => { signal?.removeEventListener('abort',abort); return shutDown(task); }, readFrom: b => { transport.blob = b; }, intact: () => !transport.failed };
  } catch (err) {
    signal?.removeEventListener('abort',abort);
    void task.destroy();
    if (cancelled) throw new PdfOpenError('Opening was cancelled.', 'password-cancelled');
    const name = (err as Error)?.name ?? '';
    if (name === 'InvalidPDFException') throw new PdfOpenError('This file is damaged or is not a PDF.', 'invalid');
    throw new PdfOpenError(`This file could not be opened: ${(err as Error)?.message ?? err}`, 'other');
  }
}

/**
 * Closes a document. The engine's own shutdown can wait forever on data it will never receive,
 * so it gets a moment, and then its worker is stopped outright. Either way the memory comes back.
 */
async function shutDown(task: ReturnType<typeof getDocument>): Promise<void> {
  const worker = (task as unknown as { _worker?: { destroy(): void } })._worker;
  let timer = 0;
  await Promise.race([
    task.destroy().catch(() => {}),
    new Promise<void>(res => { timer = window.setTimeout(res, 2000); }),
  ]);
  clearTimeout(timer);
  try { worker?.destroy(); } catch { /* Already gone. */ }
}

export const isCancelled = (err: unknown): boolean =>
  err instanceof RenderingCancelledException || (err as Error)?.name === 'RenderingCancelledException';

export function multiply(a: number[], b: number[]): number[] {
  return [
    a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5],
  ];
}

export function invert(m: number[]): number[] {
  const d = m[0] * m[3] - m[1] * m[2];
  return [m[3] / d, -m[1] / d, -m[2] / d, m[0] / d, (m[2] * m[5] - m[4] * m[3]) / d, (m[4] * m[1] - m[5] * m[0]) / d];
}

export interface RenderHandle {
  promise: Promise<void>;
  cancel(): void;
  /** Whether it is drawn on the thread for drawing, so the window stays free. Only when that thread cannot start is it not. */
  aside(): boolean;
}

type CanvasFactory = { getNoAlphaContext(canvas: HTMLCanvasElement): unknown };
/** The canvases of pages on screen, and whether their picture comes from the thread for drawing. */
const onScreen = new WeakMap<HTMLCanvasElement, () => boolean>();
/** Lets those canvases take over the finished picture. The engine would copy it, which blocks the window for 30 to 90 ms. */
function handOver(factory: CanvasFactory) {
  const usual = factory.getNoAlphaContext;
  factory.getNoAlphaContext = function (canvas) {
    if (!onScreen.get(canvas)?.()) return usual.call(this, canvas);
    return { drawImage: (picture: ImageBitmap) => canvas.getContext('bitmaprenderer', { alpha: false })!.transferFromImageBitmap(picture) };
  };
}

/**
 * Draws a page (or part of it) to a canvas. Handles crop, rotation and blank pages. Without the thread for drawing, the
 * engine draws in steps in the window itself: between() is told how long the last one blocked it, in ms, and the next one
 * waits for the promise it returns. Give it for a page on screen, whose canvas can then not be drawn on or read (see pixelsOf in pageColour.ts).
 */
export function renderToCanvas(
  pdfPage: PDFPageProxy | null,
  ref: PageRef,
  canvas: HTMLCanvasElement,
  pixelScale: number,
  offset: { x: number; y: number } = { x: 0, y: 0 },
  ocg?: Promise<unknown>,
  storage: boolean | 'content' = true,
  between?: (took: number) => Promise<void> | undefined,
): RenderHandle {
  if (!pdfPage) {
    const ctx = canvas.getContext('2d', { alpha: false })!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    return { promise: Promise.resolve(), cancel() {}, aside: () => true };
  }
  const rotation = (((ref.baseRotate + ref.rotate) % 360) + 360) % 360;
  const box = ref.crop ?? ref.view;
  const target = makeViewport(box, rotation, pixelScale).m as unknown as number[];
  const engineVp = pdfPage.getViewport({ scale: 1, rotation });
  const shifted = multiply([1, 0, 0, 1, -offset.x, -offset.y], target);
  const transform = multiply(shifted, invert(engineVp.transform as number[]));
  const task = pdfPage.render({
    canvas,
    viewport: engineVp,
    transform: transform as [number, number, number, number, number, number],
    // 'content' is the page alone, without anything placed on it.
    annotationMode: storage === 'content' ? AnnotationMode.DISABLE : storage ? AnnotationMode.ENABLE_STORAGE : AnnotationMode.ENABLE,
    optionalContentConfigPromise: ocg as never,
  });
  if (between) {
    onScreen.set(canvas, () => task.isWorkerRendering);
    let began = 0;
    task.onContinue = (next: () => void) => {
      if (task.isWorkerRendering) { next(); return; }
      const go = () => { requestAnimationFrame(() => { began = performance.now(); }); next(); };
      const wait = between(began ? performance.now() - began : 0);
      if (wait) void wait.then(go); else go();
    };
  }
  return { promise: task.promise, cancel: () => task.cancel(), aside: () => task.isWorkerRendering };
}

export { AnnotationMode };
export type { PDFDocumentProxy, PDFPageProxy };
