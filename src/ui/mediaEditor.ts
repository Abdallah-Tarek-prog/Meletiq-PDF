// Making and changing the lessons and videos on a page: the lesson window, the options of a video, and how
// both are put on the page. Playing them is in view/media.ts.

import type { App } from '../app';
import { drawLesson, lessonSize, readLesson, withSteps, type Lesson } from '../core/lesson';
import { pageRotation, type Annot, type Media, type PageRef } from '../core/model';
import type { Session } from '../core/session';
import { ownCopy } from '../core/stack';
import { closePictures, fitBox, freeName, lessonFile, lessonOf, lessonPictures, MAX_VIDEO_MB, mediaAnnot, videoStill, videoType } from '../features/media';
import { alertDialog, formDialog, openDialog } from './dialogs';
import { downloadBlob, h, icon, pickFiles, reportError, toast } from './dom';

const MAX_SIDE = 1600;

/** A picture small enough to keep in a lesson, as a data address. */
async function pictureAddress(blob: Blob): Promise<{ address: string; w: number; h: number }> {
  const bmp = await createImageBitmap(blob), k = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(bmp.width * k)), Math.max(1, Math.round(bmp.height * k)));
  canvas.getContext('2d')!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close();
  let out = await canvas.convertToBlob({ type: 'image/png' });
  if (out.size > 1.5 * 1024 * 1024) out = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.88 });
  const address = await new Promise<string>((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(String(r.result)); r.onerror = () => reject(r.error); r.readAsDataURL(out); });
  return { address, w: canvas.width, h: canvas.height };
}

const EMPTY = { title: 'Lesson', width: 1280, height: 640, steps: [{ caption: '' }] };

/** The window for making or changing a lesson. Null when it was cancelled. */
export async function editLesson(start: Lesson | null): Promise<Lesson | null> {
  let lesson = start ?? readLesson(EMPTY), at = 1, run = 0;
  const canvas = h('canvas', { class: 'le-view', width: 960, height: 540, 'aria-label': 'This step' }), list = h('div', { class: 'le-steps', role: 'listbox', 'aria-label': 'Steps' });
  const input = (label: string, el: HTMLElement) => h('label', { class: 'le-field' }, h('span', null, label), el);
  const name = h('input', { type: 'text', value: lesson.title, maxLength: 120 }), ms = h('input', { type: 'number', min: 0, max: 10, step: 0.1, value: lesson.ms / 1000, title: 'How long each step takes to come in' });
  const title = h('input', { type: 'text', maxLength: 200, placeholder: 'Heading, if you like' }), caption = h('textarea', { rows: 3, maxLength: 2000, placeholder: 'What this step shows' });
  const shapes = h('textarea', { class: 'le-shapes', rows: 8, spellcheck: false, 'aria-label': 'Shapes as data' }), wrong = h('p', { class: 'st-warn', role: 'status' });
  const button = (ic: string, label: string, click: () => unknown) => h('button', { class: 'btn small', title: label, 'aria-label': label, onclick: () => { void Promise.resolve(click()).catch(err => reportError(label, err)); } }, icon(ic, 14), label);
  const tool = (ic: string, label: string, order: () => number[] | null, to: () => number, blank = false) => {
    const b = button(ic, label, () => {
      const next = order();
      if (!next) return;
      const go = to();
      lesson = withSteps(lesson, next);
      at = Math.max(1, Math.min(lesson.steps.length, go));
      // The drawing goes on from the step before; only its words start empty.
      if (blank) lesson.steps[at - 1] = { ...lesson.steps[at - 1], title: undefined, caption: '' };
      draw();
      if (blank) caption.focus();
    });
    return b;
  };
  const all = () => lesson.steps.map((_, i) => i + 1), swapped = (a: number, b: number) => all().map(n => (n === a ? b : n === b ? a : n));
  const up = tool('chevUp', 'Up', () => (at > 1 ? swapped(at, at - 1) : null), () => at - 1), down = tool('chevDown', 'Down', () => (at < lesson.steps.length ? swapped(at, at + 1) : null), () => at + 1);
  const remove = tool('trash', 'Delete step', () => (lesson.steps.length > 1 ? all().filter(n => n !== at) : null), () => at);
  const tools = h('div', { class: 'le-tools' }, tool('plus', 'Add step', () => all().flatMap(n => (n === at ? [n, n] : [n])), () => at + 1, true), up, down, remove);
  const unpicture = button('close', 'Remove picture', () => { change({ picture: undefined }); draw(); });

  const change = (patch: Partial<Lesson['steps'][number]>) => { lesson = { ...lesson, steps: lesson.steps.map((s, i) => (i === at - 1 ? { ...s, ...patch } : s)) }; };
  async function setPicture(blob: Blob | undefined) {
    if (!blob) return;
    const { address, w, h: ht } = await pictureAddress(blob);
    // The first picture of an otherwise empty lesson gives it its shape.
    if (!lesson.shapes.length && !lesson.steps.some(s => s.picture)) lesson = { ...lesson, height: Math.max(100, Math.min(2560, Math.round((lesson.width * ht) / w))) };
    change({ picture: address });
    draw();
  }

  async function view() {
    const mine = ++run, { w, h: ht } = lessonSize(lesson), now = lesson, pictures = await lessonPictures(lesson, [lesson.steps[at - 1]]), k = canvas.width / w, ctx = canvas.getContext('2d');
    if (mine === run && ctx) {
      canvas.height = Math.round(ht * k);
      ctx.setTransform(k, 0, 0, k, 0, 0);
      drawLesson(ctx, now, at, 1, pictures);
    }
    closePictures(pictures);
  }
  function rows() {
    list.replaceChildren(...lesson.steps.map((s, i) => h('button', { class: `le-step${i + 1 === at ? ' on' : ''}`, role: 'option', 'aria-selected': String(i + 1 === at), onclick: () => { at = i + 1; draw(); } }, `${i + 1}. ${s.title || s.caption.split('\n')[0] || 'No words yet'}`)));
    up.disabled = at === 1; down.disabled = at === lesson.steps.length; remove.disabled = lesson.steps.length === 1;
  }
  function draw() {
    const step = lesson.steps[at - 1];
    title.value = step.title ?? '';
    caption.value = step.caption;
    unpicture.hidden = !step.picture;
    shapes.value = lesson.shapes.length ? `[\n${lesson.shapes.map(s => JSON.stringify(s)).join(',\n')}\n]` : '';
    wrong.textContent = '';
    rows();
    void view();
  }

  name.addEventListener('input', () => { lesson = { ...lesson, title: name.value.trim() || 'Lesson' }; });
  ms.addEventListener('change', () => { lesson = { ...lesson, ms: Math.max(0, Math.min(10000, Math.round((+ms.value || 0) * 1000))) }; });
  title.addEventListener('input', () => { change({ title: title.value.trim() || undefined }); rows(); void view(); });
  caption.addEventListener('input', () => { change({ caption: caption.value }); rows(); void view(); });
  shapes.addEventListener('change', () => {
    try { lesson = readLesson({ ...lesson, shapes: shapes.value.trim() ? JSON.parse(shapes.value) : [] }); wrong.textContent = ''; void view(); }
    catch (err) { wrong.textContent = `${err instanceof SyntaxError ? 'This is not valid data.' : (err as Error).message} The drawing was left as it was.`; }
  });

  const body = h('div', { class: 'lesson-editor' },
    h('div', { class: 'le-side' }, input('Name', name), list, tools, input('Seconds per step', ms)),
    h('div', { class: 'le-main' }, canvas, input('Heading', title), input('Caption', caption),
      h('div', { class: 'le-tools' }, button('image', 'Picture for this step…', async () => setPicture((await pickFiles('image/*'))[0])), unpicture, h('span', { class: 'muted' }, 'or paste one with Ctrl+V')),
      h('details', null, h('summary', null, 'Shapes'), h('p', { class: 'muted' }, 'Drawn over the picture. Each has a type and the first and last step it shows in, as from and to. Data only: nothing here can run.'), shapes, wrong),
      h('div', { class: 'le-tools' },
        button('open', 'Open lesson file…', async () => {
          const [file] = await pickFiles('.json');
          if (!file) return;
          lesson = readLesson(await file.text()); at = 1; name.value = lesson.title; ms.value = String(lesson.ms / 1000); draw();
        }),
        button('save', 'Save lesson file…', () => { const f = lessonFile(lesson); downloadBlob(f.blob!, f.name); }))));
  body.addEventListener('paste', e => {
    const file = [...(e as ClipboardEvent).clipboardData?.files ?? []].find(f => f.type.startsWith('image/'));
    if (!file) return;
    e.preventDefault();
    e.stopPropagation();
    void setPicture(file).catch(err => reportError('Pasting the picture', err));
  });
  body.addEventListener('keydown', e => e.stopPropagation()); // Typing here must not run the app's shortcuts.
  draw();
  const ok = await openDialog(start ? 'Edit lesson' : 'Interactive lesson', body, [{ label: 'Cancel', value: false }, { label: start ? 'Done' : 'Put on the page', value: true, primary: true }], false, undefined, true);
  return ok ? lesson : null;
}

async function videoOptions(name: string, now: Media, isNew: boolean): Promise<Media | null> {
  const f = await formDialog(isNew ? 'Video on the page' : 'Video options', [
    { key: 'autoplay', label: 'Start by itself, without sound, when the page comes into view', type: 'check', value: !!now.autoplay },
    { key: 'full', label: 'Fill the whole page while it plays', type: 'check', value: !!now.full },
    { key: 'loop', label: 'Start again at the end', type: 'check', value: !!now.loop },
  ], isNew ? 'Put on the page' : 'Done', `${name}. It stops when you leave the page.${isNew ? ' It is copied into the PDF, so the file grows by its size.' : ''}`);
  return f && { kind: 'video', ...(f.autoplay && { autoplay: true }), ...(f.full && { full: true }), ...(f.loop && { loop: true }) };
}

const still = (app: App, session: Session, page: PageRef) => app.sessions.includes(session) && session.pages.includes(page);
const inset = (page: PageRef, part: number): Annot['rect'] => { const [l, b, r, t] = page.crop ?? page.view, x = ((r - l) * (1 - part)) / 2, y = ((t - b) * (1 - part)) / 2; return [l + x, b + y, r - x, t - y]; };

function put(app: App, session: Session, page: PageRef, media: Media, file: NonNullable<Annot['attachment']>, size: { w: number; h: number }, label: string) {
  if (!still(app, session, page)) return;
  file.name = freeName(session, file.name);
  const a = mediaAnnot(fitBox(inset(page, 0.7), size.w, size.h, pageRotation(page) % 180 !== 0), media, file, app.authorName());
  session.addAnnots(page, [a], label);
  if (app.session === session) { app.setMode('edit'); app.tools.useReadingTool(); app.viewer.choose(page.id, [a.id]); app.onSelection(); }
  toast(`${media.kind === 'lesson' ? 'In Read, click it to go through the steps.' : 'In Read, press Play.'} Here in Edit, move or resize it, or double-click to change it.`, 'ok', 6000);
}

/** The page on screen, where new ones go. */
const target = (app: App) => { const at = app.session && app.viewer.pasteTarget(null); if (!at) toast('Open a PDF first.', 'info'); return at ? { session: app.session!, page: at.page } : null; };

export async function insertLesson(app: App) {
  const at = target(app), lesson = at && await editLesson(null);
  if (lesson) put(app, at.session, at.page, { kind: 'lesson' }, lessonFile(lesson), lessonSize(lesson), 'Add lesson');
}

export async function insertVideo(app: App) {
  const at = target(app), [file] = at ? await pickFiles('.mp4,.m4v,.mov,.webm') : [];
  if (!at || !file) return;
  const mime = await videoType(file);
  if (!mime || file.size > MAX_VIDEO_MB * 1024 * 1024) { await alertDialog('This video cannot be added', mime ? `Videos in a PDF are limited to ${MAX_VIDEO_MB} MB. Make a smaller copy of it first.` : 'Choose an MP4, MOV or WebM video.'); return; }
  const media = await videoOptions(file.name, { kind: 'video' }, true);
  if (!media) return;
  // Copied now, so moving the file later cannot break it.
  const blob = new Blob([await file.arrayBuffer()], { type: mime });
  put(app, at.session, at.page, media, { name: file.name, mime, blob }, await videoStill(blob) ?? { w: 16, h: 9 }, 'Add video');
}

/** Changes the steps of a lesson, or how a video plays. */
export async function editMedia(app: App, session: Session, page: PageRef, a: Annot) {
  const swap = (after: (now: Annot) => Annot, label: string) => {
    const now = page.annots.find(x => x.id === a.id);
    if (!now || !still(app, session, page)) { toast('It is no longer on the page, so nothing changed.', 'info'); return; }
    session.replaceAnnot(page, now, after(now), label);
  };
  if (a.locked) { toast('This is locked. Unlock it in the Layers panel first.', 'info'); return; }
  if (a.media?.kind === 'lesson') {
    const was = await lessonOf(session, page, a), lesson = await editLesson(was);
    if (!lesson || JSON.stringify(lesson) === JSON.stringify(was)) return;
    const file = lessonFile(lesson), size = lessonSize(lesson);
    swap(now => { const name = freeName(session, file.name, [now]); return { ...ownCopy(now), attachment: { ...file, name }, contents: name, rect: fitBox(now.rect, size.w, size.h, pageRotation(page) % 180 !== 0) }; }, 'Edit lesson');
  } else if (a.attachment) {
    const isNew = !a.media, media = await videoOptions(a.attachment.name, a.media ?? { kind: 'video' }, false);
    if (!media) return;
    swap(now => (isNew ? { ...ownCopy(now), media, attachment: { ...now.attachment!, video: true, voice: undefined }, rect: fitBox(inset(page, 0.7), 16, 9, pageRotation(page) % 180 !== 0) } : { ...now, media }), isNew ? 'Show video on the page' : 'Change video');
  }
}
