// Videos and lessons that sit on the page itself. Both are files pinned in the PDF, so any PDF app can take
// them out, with a picture of them as the pin's look. Here they play in their place; see view/media.ts.

import { drawLesson, lessonBlob, lessonFileName, lessonSize, MAX_LESSON_MB, readLesson, type Lesson, type Pictures } from '../core/lesson';
import { uid, type Annot, type Media, type PageRef } from '../core/model';
import type { Session } from '../core/session';

export const MAX_VIDEO_MB = 100;
/** Pixels across the picture of a lesson or video that other apps, print and page previews show. */
const POSTER_WIDTH = 1600;

/** The bytes of a pinned file, whether it was added now or was already in the PDF. */
export async function pinnedBlob(session: Session, page: PageRef, a: Annot): Promise<Blob | null> {
  const f = a.attachment;
  if (!f || f.blob) return f?.blob ?? null;
  const src = page.source ? session.sources.get(page.source) : null;
  if (!src || !f.fileId) return null;
  const got = await src.pdf.getAttachmentContent(f.fileId) as unknown as { content?: Uint8Array } | Uint8Array | null;
  const bytes = got instanceof Uint8Array ? got : got?.content;
  if (!bytes) return null;
  // Kept on the note, so it plays at once next time and is saved again if the note is moved.
  f.blob = new Blob([bytes as BlobPart], { type: f.mime || (f.voice ? 'audio/webm' : f.video ? 'video/webm' : '') });
  return f.blob;
}

// ---- Lessons ----

const lessons = new WeakMap<Blob, Promise<Lesson>>();
export function lessonIn(blob: Blob): Promise<Lesson> {
  let l = lessons.get(blob);
  if (!l) {
    if (blob.size > MAX_LESSON_MB * 1024 * 1024) return Promise.reject(new Error(`Lessons are limited to ${MAX_LESSON_MB} MB.`));
    l = blob.text().then(readLesson);
    lessons.set(blob, l);
  }
  return l;
}

export async function lessonOf(session: Session, page: PageRef, a: Annot): Promise<Lesson> {
  const blob = a.media?.kind === 'lesson' ? await pinnedBlob(session, page, a) : null;
  if (!blob) throw new Error('The lesson could not be read from the PDF.');
  return lessonIn(blob);
}

/** The lesson's pictures, ready to draw. A damaged one is left out. */
export async function lessonPictures(lesson: Lesson, steps = lesson.steps): Promise<Pictures> {
  const out = new Map<string, ImageBitmap>();
  for (const { picture } of steps) {
    if (!picture || out.has(picture)) continue;
    try {
      const [head, data] = picture.split(','), bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0));
      out.set(picture, await createImageBitmap(new Blob([bytes], { type: head.slice(5, head.indexOf(';')) })));
    } catch (err) { console.warn('A picture in a lesson', err); }
  }
  return out;
}

/** Gives back the memory of pictures that will not be drawn again, without waiting for the browser to notice. */
export function closePictures(pictures: Pictures) {
  for (const p of pictures.values()) (p as Partial<ImageBitmap>).close?.();
}

/** One step as a picture, as wide as asked. */
export async function lessonPicture(lesson: Lesson, step: number, width: number, type: 'image/png' | 'image/jpeg'): Promise<Blob> {
  const { w, h } = lessonSize(lesson), k = width / w, canvas = new OffscreenCanvas(Math.round(width), Math.max(1, Math.round(h * k))), ctx = canvas.getContext('2d')!;
  ctx.scale(k, k);
  const pictures = await lessonPictures(lesson, [lesson.steps[step - 1]]);
  drawLesson(ctx, lesson, step, 1, pictures);
  closePictures(pictures);
  return canvas.convertToBlob({ type, quality: 0.88 });
}

export const lessonFile = (lesson: Lesson): NonNullable<Annot['attachment']> => ({ name: lessonFileName(lesson.title), mime: 'application/json', blob: lessonBlob(lesson) });

// ---- Videos ----

/** The kind of video by its contents, because a file name can say anything. Null when it is not one. */
export async function videoType(blob: Blob): Promise<string | null> {
  const head = new Uint8Array(await blob.slice(0, 12).arrayBuffer()), at = (i: number, ...bytes: number[]) => bytes.every((b, k) => head[i + k] === b);
  if (at(0, 0x1a, 0x45, 0xdf, 0xa3)) return 'video/webm';
  return at(4, 0x66, 0x74, 0x79, 0x70) ? 'video/mp4' : null;
}

interface Still { blob: Blob | null; w: number; h: number }
const stills = new WeakMap<Blob, Promise<Still | null>>();
/** An early frame of a video, and its size. Null where videos cannot be played, such as in the offline connector. */
export function videoStill(blob: Blob): Promise<Still | null> {
  let s = stills.get(blob);
  if (!s) { s = takeStill(blob).catch(err => { console.warn('Picture of a video', err); return null; }); stills.set(blob, s); }
  return s;
}
async function takeStill(blob: Blob): Promise<Still | null> {
  const video = document.createElement('video');
  if (typeof video.play !== 'function') return null;
  const url = URL.createObjectURL(blob);
  const wait = (event: string) => new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('The video took too long to open.')), 8000);
    video.addEventListener(event, () => { clearTimeout(timer); resolve(); }, { once: true });
    video.addEventListener('error', () => { clearTimeout(timer); reject(new Error('This video cannot be played here.')); }, { once: true });
  });
  try {
    video.muted = true;
    video.preload = 'auto';
    const loaded = wait('loadeddata');
    video.src = url;
    await loaded;
    if (Number.isFinite(video.duration) && video.duration > 0.5) { const moved = wait('seeked'); video.currentTime = Math.min(1, video.duration / 4); await moved; }
    const { videoWidth: w, videoHeight: h } = video;
    if (!w || !h) return null;
    const k = Math.min(1, POSTER_WIDTH / w), canvas = new OffscreenCanvas(Math.round(w * k), Math.round(h * k));
    canvas.getContext('2d')!.drawImage(video, 0, 0, canvas.width, canvas.height);
    return { blob: await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 }), w, h };
  } finally {
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
}

// ---- Both ----

const posters = new WeakMap<Blob, Promise<Blob | null>>();
/** What the saved file shows in its place: the finished drawing of a lesson, or an early frame of a video. */
export function posterOf(media: Media, blob: Blob): Promise<Blob | null> {
  if (media.kind === 'video') return videoStill(blob).then(s => s?.blob ?? null);
  let p = posters.get(blob);
  if (!p) { p = lessonIn(blob).then(l => lessonPicture(l, l.steps.length, POSTER_WIDTH, 'image/png')); posters.set(blob, p); }
  return p;
}

/** The largest box of these proportions in the middle of an area, in page points. turned says the page lies on its side. */
export function fitBox([l, b, r, t]: Annot['rect'], w: number, h: number, turned = false): Annot['rect'] {
  if (turned) [w, h] = [h, w];
  const k = Math.min((r - l) / w, (t - b) / h), x = (l + r) / 2, y = (b + t) / 2;
  return [x - (w * k) / 2, y - (h * k) / 2, x + (w * k) / 2, y + (h * k) / 2];
}

export const mediaAnnot = (rect: Annot['rect'], media: Media, attachment: NonNullable<Annot['attachment']>, author: string): Annot => ({
  id: uid(), kind: 'attachment', rect, media, attachment: media.kind === 'video' ? { ...attachment, video: true, voice: undefined } : attachment,
  contents: attachment.name, opacity: 1, width: 0.75, color: '#e8f0fe', author, created: Date.now(),
});

/** A name no other pinned file in the document has, so that buttons playing a file by its name stay clear. */
export function freeName(session: Session, name: string, except?: Annot[]): string {
  const taken = new Set([...session.attachments.map(a => a.name), ...session.pages.flatMap(p => p.annots.filter(a => !except?.includes(a)).map(a => a.attachment?.name ?? ''))].map(n => n.toLowerCase()));
  const [, base, end] = /^(.*?)((?:\.lesson)?\.[^.]+)?$/.exec(name)!;
  let out = name;
  for (let i = 2; taken.has(out.toLowerCase()); i++) out = `${base} (${i})${end ?? ''}`;
  return out;
}
