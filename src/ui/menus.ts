// Which command goes where: the two toolbars, the Insert menu and the Actions menu. The commands
// themselves are made in app.ts; this file only puts them in order, and keeps the order you choose.

import { getSettings, saveSettings } from '../core/settings';
import type { Cmd, MenuSection } from './chrome';

type Commands = Record<string, Cmd>;
export type Mode = 'view' | 'edit';
/** A text between commands draws a line, and names the group after it for the More menu. '|' names nothing. */
export interface Layout { left: (Cmd | string)[]; right: (Cmd | string)[] }

// ---- The toolbars ----
//
// A toolbar is a list of command names, so it can be saved. '|' or '|Name' draws a line and starts a group,
// and what comes after END sits at the far end.

export const END = '>';
export const isLine = (id: string) => id[0] === '|';
export const FAVOURITES = '|Favourites';

/**
 * The toolbar for each mode, until you arrange your own. Edit follows Xodo's annotation bar, with figures
 * and everything else that can be added right after the drawing tools, and the study tools beside them.
 */
const USUAL: Record<Mode, string[]> = {
  view: ['open', 'save', 'saveAs', 'print', '|', 'actions', '|', 'pan',
    END, 'undo', 'redo', '|', 'editMode', '|', 'pagesPanel', 'outlinePanel', 'bookmarksPanel', 'commentsPanel', 'layersPanel', 'searchPanel', '|', 'viewMenu', 'moreMenu'],
  edit: ['closeMode', 'actions', '|Move', 'pan',
    '|Mark up', 'sticky', 'highlight', 'underline', 'strikeout', 'squiggly',
    '|Draw and write', 'ink', 'eraser', 'marker', 'textBox', 'callout', 'eyedropper',
    '|Insert', 'figures', 'insertMenu',
    '|Study', 'markdown', 'equation', 'readPicture', 'lookup',
    '|Shapes and measuring', 'square', 'oval', 'line', 'arrow', 'measureMenu', 'shapesMenu',
    '|Pictures and signing', 'imageMenu', 'stamper', 'rubberStamp', 'signature',
    '|Select and change', 'multiselect', 'lasso', 'redactMenu', 'formsMenu', 'editText', 'temporaryInk', 'clearTemporaryInk',
    END, 'layersPanel', '|', 'undo', 'redo'],
};

/** The ways to every other tool and to the other toolbar, which therefore cannot be taken off. */
const KEPT: Record<Mode, { first: string[]; last: string[] }> = {
  view: { first: ['actions'], last: ['editMode', 'moreMenu'] },
  edit: { first: ['closeMode', 'actions'], last: [] },
};
export const isKept = (mode: Mode, id: string) => id === END || KEPT[mode].first.includes(id) || KEPT[mode].last.includes(id);

const MAX_ITEMS = 200, MAX_NAME = 40;

/** Read has nothing to close. */
export const fits = (C: Commands, mode: Mode, id: string) => Object.hasOwn(C, id) && !(mode === 'view' && id === 'closeMode');

/** A list that is safe to show: known commands, once each, with one far end and everything that must stay. */
export function cleanToolbar(C: Commands, mode: Mode, ids: readonly unknown[]): string[] {
  const out: string[] = [], seen = new Set<string>();
  for (const id of ids.slice(0, MAX_ITEMS)) {
    if (typeof id !== 'string') continue;
    if (isLine(id)) { out.push(`|${id.slice(1).trim().slice(0, MAX_NAME)}`); continue; }
    if (seen.has(id) || (id !== END && !fits(C, mode, id))) continue;
    seen.add(id);
    out.push(id);
  }
  if (!seen.has(END)) out.push(END);
  const missing = (list: string[]) => list.filter(id => !seen.has(id) && fits(C, mode, id));
  return [...missing(KEPT[mode].first), ...out, ...missing(KEPT[mode].last)];
}

export function toolbarIds(C: Commands, mode: Mode): string[] {
  const own = getSettings().toolbars?.[mode];
  return cleanToolbar(C, mode, Array.isArray(own) ? own : USUAL[mode]);
}

/** Keeps a toolbar as arranged, or goes back to the usual one when ids is null. */
export function saveToolbar(C: Commands, mode: Mode, ids: readonly unknown[] | null) {
  const next = cleanToolbar(C, mode, ids ?? USUAL[mode]), usual = cleanToolbar(C, mode, USUAL[mode]);
  // Not kept when it is the usual one, so tools that come with an update appear on it.
  saveSettings({ toolbars: { ...getSettings().toolbars, [mode]: next.join('\n') === usual.join('\n') ? undefined : next } });
}

/** The same toolbar with a command in the Favourites group, which starts right after Actions. */
export function withFavourite(ids: string[], id: string): string[] {
  const out = ids.filter(x => x !== id), ends = (from: number) => { let i = from; while (i < out.length && !isLine(out[i]) && out[i] !== END) i++; return i; };
  let at = out.indexOf(FAVOURITES);
  if (at < 0) out.splice(at = ends(out.indexOf('actions') + 1), 0, FAVOURITES);
  out.splice(ends(at + 1), 0, id);
  return out;
}

export function toolbar(C: Commands, mode: Mode): Layout {
  const ids = toolbarIds(C, mode), items = ids.map(id => (isLine(id) ? id.slice(1) || '|' : C[id])), end = ids.indexOf(END);
  return { left: items.slice(0, end), right: items.slice(end + 1) };
}

// ---- The menus ----

export const insertSections = (C: Commands): MenuSection[] => [
  { name: 'Figures and pictures', items: [C.figures, C.stamper, C.pasteImage] },
  { name: 'Lessons and videos', items: [C.lesson, C.inlineVideo] },
  { name: 'Notes, files and links', items: [C.voice, C.videoNote, C.attach, C.link] },
  { name: 'Buttons and page actions', items: [C.fieldButton, C.pageOpen, C.pageVideo] },
];

const objectSection = (C: Commands): MenuSection => ({ name: 'Selected objects', items: [C.toFront, C.forward, C.backward, C.toBack, C.group, C.ungroup].filter(Boolean) });

/** Actions, by what you want to do, everyday jobs first. The object commands show only when they can be used. */
export const actionSections = (C: Commands, objectsChosen: boolean): MenuSection[] => [
  ...(objectsChosen ? [objectSection(C)] : []),
  { name: 'Insert', items: [C.figures, C.stamper, C.equation, C.lesson, C.inlineVideo, C.voice, C.videoNote, C.attach, C.pageVideo] },
  { name: 'Pages', items: [C.pageEditor, C.rescalePage, C.addSpace, C.insertPage, C.blank, C.fromFile, C.dupPages, C.delPages, C.rotL, C.rotR, C.crop] },
  { name: 'Whole file', items: [C.merge, C.split, C.extract, C.compress, C.compare, C.textCompare, C.batch, C.properties, C.check] },
  { name: 'Scans and pictures', items: [C.ocr, C.pageTheme, C.allImages, C.convertImage] },
  { name: 'Save PDF as', items: [C.toWord, C.toPpt, C.toExcel, C.toImages, C.toText, C.toHtml, C.pdfa] },
  { name: 'From other files', items: [C.imagesToPdf, C.officeToPdf, C.webToPdf, C.scan, C.wordEditor] },
  { name: 'Numbers and marks', items: [C.numbers, C.headerFooter, C.watermark, C.bates] },
  { name: 'Annotations', items: [C.flatten, C.flattenSome, C.exportNotes, C.importNotes] },
  { name: 'Protect and sign', items: [C.addPassword, C.removePassword, C.certSign, C.createId, C.findRedact, C.applyRedact, C.cleanMeta] },
  { name: 'Forms', items: [C.fieldText, C.fieldCheck, C.fieldRadio, C.fieldDropdown, C.fieldList, C.fieldSign, C.fieldButton, C.pageOpen, C.detectFields, C.flattenForms, C.formsHelp] },
];

/**
 * Everything on the toolbars and in their menus, so the Actions search finds any tool, also one you took off
 * its toolbar. Each group is named after the place it comes from, so a search also shows where to find the
 * tool next time.
 */
export function everyTool(C: Commands, inEdit: (c: Cmd) => Cmd): MenuSection[] {
  const out: MenuSection[] = [], loose: Cmd[] = [];
  const commands = (ids: string[]) => ids.filter(id => Object.hasOwn(C, id) && id !== 'actions' && id !== 'closeMode');
  for (const mode of ['view', 'edit'] as const) {
    const on = commands(toolbarIds(C, mode)), off = commands(USUAL[mode]).filter(id => !on.includes(id));
    // What was put here from Read, such as Save, does not need Edit.
    const ready = (id: string, c = C[id]) => (mode === 'edit' && USUAL.edit.includes(id) ? inEdit(c) : c);
    out.push({ name: mode === 'edit' ? 'Edit toolbar' : 'Toolbar', items: on.filter(id => !C[id].menu).map(id => ready(id)) });
    for (const id of [...on, ...off]) if (C[id].menu) out.push({ name: C[id].label, items: C[id].menu!().sections.flatMap(s => s.items).map(c => ready(id, c)) });
    loose.push(...off.filter(id => !C[id].menu).map(id => ready(id)));
  }
  // Found by name, although one has no button and the others are listed only while objects are chosen.
  out.push({ name: 'Not on a toolbar', items: loose }, { name: 'Bookmarks', items: [C.bookmarkPage] }, objectSection(C));
  return out;
}

/** What people call these tools elsewhere, so the search finds them by those words too. */
const ALSO: Record<string, string> = {
  figures: 'diagram drawing sketch icon symbol library', stamper: 'insert image picture photo', equation: 'math latex formula',
  lesson: 'steps step by step teach slides frames explain animation', inlineVideo: 'movie film mp4 webm embed insert play',
  voice: 'record audio sound', videoNote: 'record camera screen', attach: 'pin document',
  rescalePage: 'resize page size paper scale dimensions a4 letter all pages', addSpace: 'margin room bigger larger wider extend writing area notes', pageEditor: 'arrange reorder move organise pages', insertPage: 'add new page',
  delPages: 'remove', crop: 'trim cut margins', rotL: 'turn', rotR: 'turn',
  merge: 'combine join', split: 'separate divide', extract: 'export pages', compress: 'shrink reduce smaller file size pictures images png optimise optimize smart', compare: 'difference', batch: 'many files',
  ocr: 'recognise text searchable scanned', pageTheme: 'dark light invert colours', allImages: 'dark light theme',
  toWord: 'export convert docx', toPpt: 'export convert pptx slides', toExcel: 'export convert xlsx spreadsheet', toImages: 'export convert jpg png picture',
  toText: 'export convert txt', toHtml: 'export convert web', numbers: 'numbering', watermark: 'background text',
  flatten: 'merge annotations', addPassword: 'encrypt lock', removePassword: 'decrypt unlock', certSign: 'certificate',
  findRedact: 'black out hide', markRedact: 'black out hide', whiteout: 'cover erase',
  sticky: 'comment', ink: 'pen draw freehand handwriting', textBox: 'type write', square: 'rectangle box', oval: 'circle', markdown: 'note',
  temporaryInk: 'laser pointer presentation', night: 'dark mode', prefs: 'options', shortcuts: 'keys',
  present: 'slideshow slides projector animation', layersPanel: 'objects hide show lock rename animation', eyedropper: 'pick sample color colour dropper',
  toolbars: 'customize customise favourites favorites arrange buttons',
};

/** Tells each command its own name, and the search its other names. */
export function addSearchWords(C: Commands) {
  for (const [id, c] of Object.entries(C)) { c.id = id; if (ALSO[id]) c.find = ALSO[id]; }
}
