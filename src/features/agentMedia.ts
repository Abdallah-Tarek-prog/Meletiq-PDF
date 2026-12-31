// Agent tools for lessons and videos that sit on a page, and for taking the place of an older way to play a
// file: a page-open action, its button and its pin. Everything is checked first, then done as one undo step.

import { describeAction, jsToAction, simpleAction } from '../core/actions';
import { lessonSize, readLesson, type Lesson } from '../core/lesson';
import { pageRotation, pointsBounds, type Annot, type Media, type PageRef, type PdfAction } from '../core/model';
import { Session } from '../core/session';
import { ownCopy } from '../core/stack';
import { loadGhosts } from '../view/widgets';
import { COMMON, flag, isObject, only, ownAnnot, pageArea, pageBox, text, wholeNumber } from './agentDrawing';
import { base64 } from './agentPages';
import { fitBox, freeName, lessonFile, lessonIn, lessonOf, lessonPicture, MAX_VIDEO_MB, mediaAnnot, pinnedBlob, videoStill, videoType } from './media';
import { linkedVideo } from './pageVideo';
import { fileOpenAction, plain } from './scripts';

type Args = Record<string, unknown>;

export const MEDIA_TOOLS = ['add_lesson', 'update_lesson', 'read_lesson', 'preview_lesson', 'add_video', 'update_video', 'inspect_media'];
const PAGE_OPEN = 'page-open';

// ---- What plays, and what starts it ----

/** One thing on a page that is, plays or records a pinned file. */
interface Item {
  id: string;
  type: 'page-open action' | 'button' | 'pinned file' | 'video' | 'lesson' | 'action note';
  /** The file it is, or that it plays and does nothing else. */
  file?: string;
  rect?: number[];
  action?: PdfAction;
  /** What it does, when that is not one of the actions made here. */
  does?: string;
  caption?: string;
  /** Made by an agent, or a page action, which agents may already change. Only those can be taken away. */
  agent: boolean;
  annot?: Annot;
}
const played = (a: PdfAction | null | undefined) => (a?.kind === 'play' ? a.file : undefined);
const NOTE = 'Page-open action: ';

async function itemsOn(s: Session, page: PageRef): Promise<Item[]> {
  const pdf = await s.pdfPage(page), out: Item[] = [];
  if (pdf && !page.ghostsLoaded) await loadGhosts(s, page, pdf);
  const open = page.openAction === undefined ? await fileOpenAction(s, s.pages.indexOf(page)) : page.openAction;
  if (open) out.push({ id: PAGE_OPEN, type: 'page-open action', action: open, file: played(open), agent: true });
  for (const a of page.annots) {
    if (page.removed.includes(a.importedFrom ?? '')) continue;
    const base = { id: a.id, rect: a.rect, annot: a, agent: !!a.author?.startsWith('Agent: ') && !a.locked };
    if (a.attachment) out.push({ ...base, type: a.media?.kind ?? 'pinned file', file: a.attachment.name });
    else if (a.field?.type === 'button') out.push({ ...base, type: 'button', caption: a.field.label, action: a.field.action, file: played(a.field.action) });
    else if (a.kind === 'note' && a.contents?.startsWith(NOTE)) out.push({ ...base, type: 'action note', file: /^Page-open action: Play (.+)$/.exec(a.contents.split('\n')[0])?.[1] });
  }
  // Buttons already saved belong to the PDF's form, not to the objects of the page.
  for (const w of await pdf?.getAnnotations() ?? []) {
    if (w.subtype !== 'Widget' || !w.pushButton || page.removed.includes(w.id)) continue;
    const scripts = Object.values(plain(w.actions) ?? {}).flat(), simple = scripts.map(simpleAction), files = new Set(simple.map(played));
    const agent = /^agent_/.test(w.fieldName ?? '') && /\[Agent: /.test(w.alternativeText ?? '');
    out.push({ id: w.id, type: 'button', rect: w.rect, caption: w.alternativeText, action: scripts.length ? jsToAction(scripts[0]) : w.url ? { kind: 'url', url: w.url } : undefined, does: !scripts.length && !w.url ? (w.dest ? 'Go to a page' : w.action || undefined) : undefined, file: files.size === 1 && !w.url && !w.dest ? [...files][0] : undefined, agent });
  }
  return out;
}

const sameFile = (a: string | undefined, b: string) => a?.toLowerCase() === b.toLowerCase();

/**
 * What to take away for replaces: only the things named, only on this page, and each only when all it does is
 * be, play or record that one file. The file itself goes only when nothing left in the document plays it.
 */
async function takeAway(s: Session, page: PageRef, value: unknown) {
  if (!isObject(value)) throw new Error('replaces must be an object with file and items.');
  only(value, ['file', 'items']);
  const file = text(value.file, 'replaces.file', 255), ids = value.items;
  if (!Array.isArray(ids) || !ids.length || ids.length > 20 || !ids.every(id => typeof id === 'string')) throw new Error('replaces.items must list 1 to 20 ids from inspect_media.');
  const found = await itemsOn(s, page), chosen = [...new Set(ids as string[])].map(id => {
    const item = found.find(i => i.id === id);
    if (!item) throw new Error(`Nothing on this page has the id ${id.slice(0, 60)}. Call inspect_media again. Nothing was changed.`);
    if (!sameFile(item.file, file)) throw new Error(`The ${item.type} ${id} does more than play ${file}, or something else, so it stays. Nothing was changed.`);
    if (!item.agent) throw new Error(`The ${item.type} ${id} is locked or was made by the owner, so an agent cannot take it away. Nothing was changed.`);
    return item;
  });
  if (chosen.some(i => i.annot?.attachment)) {
    for (const p of s.pages) for (const i of p === page ? found : await itemsOn(s, p)) {
      if (!chosen.includes(i) && i.type !== 'action note' && !i.annot?.attachment && sameFile(i.file, file)) throw new Error(`The ${i.type} ${i.id} on page ${s.pages.indexOf(p) + 1} still plays ${file}. Leave the file out of items, or name that too when it is on this page. Nothing was changed.`);
    }
  }
  return {
    chosen, remove: chosen.flatMap(i => i.annot ?? []), buttons: chosen.filter(i => i.type === 'button' && !i.annot).map(i => i.id),
    ...(chosen.some(i => i.id === PAGE_OPEN) ? { openAction: null } : {}),
  };
}

const digest = async (blob: Blob) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()))].map(b => b.toString(16).padStart(2, '0')).join('');

async function inspect(args: Args, s: Session, page: PageRef) {
  only(args, [...COMMON, 'file', 'saved']);
  const file = args.file === undefined ? undefined : text(args.file, 'file', 255), index = s.pages.indexOf(page);
  let from = s, at = page;
  if (args.saved !== undefined && flag(args.saved, 'saved')) {
    // Read again from the disk and apart from the open document, so it shows what was really written.
    if (!s.handle) throw new Error('This document has no file yet. Save it first.');
    const src = [...s.sources.values()][0];
    from = new Session(s.name);
    from.pages = await from.addSource(new Blob([await (await s.handle.getFile()).arrayBuffer()], { type: 'application/pdf' }), s.name, async again => (again ? null : src?.password ?? null));
    if (from.pages.length !== s.pages.length) { const n = from.pages.length; await from.close(); throw new Error(`The saved file has ${n} pages and the open document ${s.pages.length}. Save first.`); }
    at = from.pages[index];
  }
  try {
    const list = await itemsOn(from, at), elsewhere: { page: number; id: string; type: string }[] = [];
    if (file) for (const p of from.pages) if (p !== at) for (const i of await itemsOn(from, p)) if (sameFile(i.file, file)) elsewhere.push({ page: from.pages.indexOf(p) + 1, id: i.id, type: i.type });
    const items = [];
    for (const { annot, agent, ...i } of list) {
      if (file && !sameFile(i.file, file)) continue;
      const blob = annot ? await pinnedBlob(from, at, annot).catch(() => null) : null;
      const lesson = annot?.media?.kind === 'lesson' && blob ? await lessonIn(blob).catch(() => null) : null;
      items.push({
        ...i, removable: agent, author: annot?.author, options: annot?.media, does: i.does ?? (i.action && describeAction(i.action)), bytes: blob?.size, sha256: blob ? await digest(blob) : undefined,
        ...(lesson ? { title: lesson.title, steps: lesson.steps.length } : {}),
      });
    }
    // Set by the owner on this PC and not in the PDF, so it is only mentioned.
    const linked = from === s ? await linkedVideo(s, page).catch(() => null) : null;
    return { document_id: s.id, page: index + 1, read_from: from === s ? 'the open document, unsaved edits included' : 'the saved file on disk', items, elsewhere: file ? elsewhere : undefined, linked_video_on_this_pc: linked ?? undefined, unsaved: s.dirty };
  } finally { if (from !== s) await from.close(); }
}

// ---- Placing ----

async function givenLesson(args: Args, handle?: FileSystemFileHandle): Promise<Lesson | null> {
  if (args.lesson === undefined && args.path === undefined) return null;
  if (args.lesson !== undefined && args.path !== undefined) throw new Error('Give either lesson or path.');
  if (args.lesson !== undefined) return readLesson(args.lesson);
  if (!handle) throw new Error('Opening a disk path requires the Windows app connector. Give the lesson itself instead.');
  return readLesson(await (await handle.getFile()).text());
}

/** The area asked for, with the lesson or video in proportion in its middle. Without one, it goes where it was, or in the middle of the page. */
function place(page: PageRef, args: Args, size: { w: number; h: number }, was?: Annot): Annot['rect'] {
  const [l, b, r, t] = pageBox(page), side = pageRotation(page) % 180 !== 0;
  if (args.rect === undefined && was) return fitBox(was.rect, size.w, size.h, side);
  const area = args.rect === undefined ? [l + (r - l) * 0.15, b + (t - b) * 0.15, r - (r - l) * 0.15, t - (t - b) * 0.15] as Annot['rect'] : pageArea(page, args.rect);
  return fitBox(area, size.w, size.h, side);
}

const mine = (page: PageRef, args: Args, kind: Media['kind']) => {
  const a = ownAnnot(page, args.annotation_id);
  if (a.media?.kind !== kind) throw new Error(`That annotation is not a ${kind} on the page. inspect_media lists them.`);
  return a;
};
const told = (page: PageRef, a: Annot) => ({ annotation_id: a.id, rect: pointsBounds(a.rect), file: a.attachment!.name, page_rotation: pageRotation(page) || undefined });

/** Runs one of the tools above. check throws when access is off, or the document or page has gone. */
export async function agentMedia(name: string, args: Args, s: Session, page: PageRef, author: string, files: FileSystemFileHandle[], check: () => void) {
  check();
  const where = { document_id: s.id, page: args.page };
  if (name === 'inspect_media') return inspect(args, s, page);

  /** Adds something, in the place of what replaces names. */
  const add = async (a: Annot, label: string) => {
    const gone = args.replaces === undefined ? null : await takeAway(s, page, args.replaces);
    a.attachment!.name = freeName(s, a.attachment!.name, gone?.remove);
    a.contents = a.attachment!.name;
    check();
    if (gone && !gone.remove.every(x => page.annots.includes(x))) throw new Error('The page changed while the call was running. Call inspect_media again. Nothing was changed.');
    if (gone) s.exchange(page, { add: [a], remove: gone.remove, buttons: gone.buttons, ...('openAction' in gone ? { openAction: null } : {}) }, label);
    else s.addAnnots(page, [a], label);
    return { ...where, ...told(page, a), replaced: gone?.chosen.map(({ id, type, file }) => ({ id, type, file })), author };
  };
  const change = (before: Annot, after: Annot, label: string) => {
    check();
    if (!page.annots.includes(before)) throw new Error('That annotation changed while the call was running. Call inspect_media again.');
    s.replaceMany(page, [{ before, after }], label);
    return { ...where, ...told(page, after), author: after.author };
  };

  if (name === 'add_lesson') {
    only(args, [...COMMON, 'rect', 'lesson', 'path', 'replaces']);
    const lesson = await givenLesson(args, files[0]);
    if (!lesson) throw new Error('Give lesson or path.');
    const done = await add(mediaAnnot(place(page, args, lessonSize(lesson)), { kind: 'lesson' }, lessonFile(lesson), author), 'Agent: add lesson');
    return { ...done, title: lesson.title, steps: lesson.steps.length };
  }
  if (name === 'read_lesson') {
    only(args, [...COMMON, 'annotation_id', 'pictures']);
    const a = page.annots.find(x => x.id === args.annotation_id);
    if (!a) throw new Error('No annotation with that id on this page. Call inspect_media.');
    const lesson = await lessonOf(s, page, a), whole = args.pictures !== undefined && flag(args.pictures, 'pictures');
    return { ...where, ...told(page, a), lesson: whole ? lesson : { ...lesson, steps: lesson.steps.map(({ picture, ...step }) => (picture ? { ...step, picture_left_out: true } : step)) } };
  }
  if (name === 'preview_lesson') {
    only(args, [...COMMON, 'annotation_id', 'step', 'width']);
    const a = page.annots.find(x => x.id === args.annotation_id);
    if (!a) throw new Error('No annotation with that id on this page. Call inspect_media.');
    const lesson = await lessonOf(s, page, a), step = wholeNumber(args.step, 'step', 1, lesson.steps.length);
    return { data: await base64(await lessonPicture(lesson, step, wholeNumber(args.width ?? 1000, 'width', 200, 1800), 'image/jpeg')) };
  }
  if (name === 'update_lesson') {
    only(args, [...COMMON, 'annotation_id', 'rect', 'lesson', 'path', 'step', 'title', 'caption']);
    const before = mine(page, args, 'lesson'), was = await lessonOf(s, page, before);
    let lesson = await givenLesson(args, files[0]);
    if (args.step !== undefined) {
      if (lesson) throw new Error('Give a whole lesson, or one step to change, not both.');
      if (args.title === undefined && args.caption === undefined) throw new Error('Give title or caption for that step.');
      const n = wholeNumber(args.step, 'step', 1, was.steps.length);
      lesson = readLesson({ ...was, steps: was.steps.map((x, i) => (i === n - 1 ? { ...x, ...(args.title !== undefined && { title: args.title }), ...(args.caption !== undefined && { caption: args.caption }) } : x)) });
    } else if (args.title !== undefined || args.caption !== undefined) throw new Error('title and caption go with step.');
    if (!lesson && args.rect === undefined) throw new Error('Give lesson, path, step or rect.');
    const after: Annot = { ...ownCopy(before), rect: place(page, args, lessonSize(lesson ?? was), before) };
    if (lesson) { const file = lessonFile(lesson); after.attachment = { ...file, name: freeName(s, file.name, [before]) }; after.contents = after.attachment.name; }
    return { ...change(before, after, 'Agent: update lesson'), title: (lesson ?? was).title, steps: (lesson ?? was).steps.length };
  }

  const OPTIONS = ['autoplay', 'loop', 'full'] as const;
  const options = (was: Media = { kind: 'video' }): Media => {
    const out: Media = { ...was };
    for (const k of OPTIONS) if (args[k] !== undefined) { if (flag(args[k], k)) out[k] = true; else delete out[k]; }
    return out;
  };
  if (name === 'add_video') {
    only(args, [...COMMON, 'path', 'rect', 'replaces', ...OPTIONS]);
    const media = options();
    if (!files[0]) throw new Error('Adding a video from disk requires the Windows app connector.');
    const file = await files[0].getFile();
    if (!file.size || file.size > MAX_VIDEO_MB * 1024 * 1024) throw new Error(`Videos must not be empty and are limited to ${MAX_VIDEO_MB} MB.`);
    // Kept in the PDF from now on, so moving the source file cannot break it.
    const blob = new Blob([await file.arrayBuffer()]), mime = await videoType(blob);
    if (!mime) throw new Error('Only MP4, MOV and WebM videos can be added.');
    const video = blob.slice(0, blob.size, mime), size = await videoStill(video);
    return { ...await add(mediaAnnot(place(page, args, size ?? { w: 16, h: 9 }), media, { name: file.name, mime, blob: video }, author), 'Agent: add video'), options: media, bytes: blob.size };
  }
  if (name === 'update_video') {
    only(args, [...COMMON, 'annotation_id', 'rect', ...OPTIONS]);
    const a = ownAnnot(page, args.annotation_id);
    if (!a.attachment || a.media?.kind === 'lesson' || !(a.media || a.attachment.video || /\.(mp4|m4v|mov|webm)$/i.test(a.attachment.name))) throw new Error('That annotation is not a video. inspect_media lists them.');
    if (!a.media && args.rect === undefined) throw new Error('Give rect to show this pinned video on the page itself.');
    if (args.rect === undefined && OPTIONS.every(k => args[k] === undefined)) throw new Error(`Give rect, ${OPTIONS.join(', ')}.`);
    const media = options(a.media);
    // Only how it plays: the file's own annotation stays as it is.
    if (args.rect === undefined) return { ...change(a, { ...a, media }, 'Agent: update video'), options: media };
    const area = pageArea(page, args.rect), [x0, y0, x1, y1] = a.rect, rect = a.media ? fitBox(area, x1 - x0, y1 - y0) : fitBox(area, 16, 9, pageRotation(page) % 180 !== 0);
    return { ...change(a, { ...ownCopy(a), media, rect, attachment: { ...a.attachment, video: true, voice: undefined } }, 'Agent: update video'), options: media };
  }
  throw new Error(`Unknown tool: ${name}`);
}
