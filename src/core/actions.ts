// PDF actions as this app writes them, and how they are recognised again when a file is opened.
// Shared by the window and the save engine, so it uses nothing from the page.

import type { PdfAction } from './model';

/** The JavaScript a PDF action becomes, written so other PDF apps understand it too. */
export function actionToJs(a: PdfAction): string {
  switch (a.kind) {
    case 'play': return `this.exportDataObject({ cName: ${JSON.stringify(a.file)}, nLaunch: 2 });`;
    case 'url': return `app.launchURL(${JSON.stringify(a.url)}, true);`;
    case 'message': return `app.alert(${JSON.stringify(a.text)});`;
    case 'page': return `this.pageNum = ${Math.max(0, Math.round(a.page) - 1)};`;
    case 'script': return a.js;
  }
}

const STR = String.raw`("(?:[^"\\]|\\.)*")`;
const SIMPLE: [RegExp, (m: RegExpMatchArray) => PdfAction][] = [
  [new RegExp(String.raw`^(?:this\.)?exportDataObject\(\s*\{\s*cName\s*:\s*${STR}\s*(?:,\s*nLaunch\s*:\s*\d\s*)?\}\s*\);?$`), m => ({ kind: 'play', file: JSON.parse(m[1]) })],
  [new RegExp(String.raw`^app\.launchURL\(\s*${STR}\s*(?:,\s*(?:true|false))?\s*\);?$`), m => ({ kind: 'url', url: JSON.parse(m[1]) })],
  [new RegExp(String.raw`^app\.alert\(\s*${STR}\s*\);?$`), m => ({ kind: 'message', text: JSON.parse(m[1]) })],
  [/^this\.pageNum\s*=\s*(\d+)\s*;?$/, m => ({ kind: 'page', page: Number(m[1]) + 1 })],
];

/** One of the simple actions above, or null when the script does anything else. */
export function simpleAction(js: string): PdfAction | null {
  const t = js.trim();
  for (const [re, make] of SIMPLE) {
    const m = t.match(re);
    if (m) { try { return make(m); } catch { return null; } }
  }
  return null;
}

export const jsToAction = (js: string): PdfAction => simpleAction(js) ?? { kind: 'script', js };

/** A short description, for menus and the button editor. */
export function describeAction(a: PdfAction | null | undefined): string {
  if (!a) return 'Nothing';
  switch (a.kind) {
    case 'page': return `Go to page ${a.page}`;
    case 'url': return `Open ${a.url}`;
    case 'play': return `Play ${a.file}`;
    case 'message': return `Show “${a.text.length > 40 ? `${a.text.slice(0, 40)}…` : a.text}”`;
    case 'script': return 'Run a script';
  }
}

