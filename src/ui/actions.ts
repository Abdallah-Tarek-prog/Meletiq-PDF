// The window for choosing what a button or a page does: play a pinned video or voice note, go to a
// page, open a link, show a message, or (for those who want it) run a script.

import type { PdfAction } from '../core/model';
import { openDialog } from './dialogs';
import { h } from './dom';

export interface ActionChoice { label?: string; action: PdfAction | null }

type K = PdfAction['kind'] | 'none';

/**
 * Asks what should happen. For a button, also its caption. Returns null when cancelled; for a
 * page, an action of null means "nothing happens when the page opens".
 */
export async function actionDialog(o: {
  title: string;
  /** Asking for a button: show the caption box. */
  button?: boolean;
  label?: string;
  action?: PdfAction | null;
  /** Names of video and voice notes and other files pinned in this document. */
  files: string[];
  pages: number;
}): Promise<ActionChoice | null> {
  const start: K = o.action?.kind ?? (o.files.length ? 'play' : o.button ? 'page' : 'message');
  const kinds: [K, string][] = [
    ['play', 'Play a video or voice note in this PDF'],
    ['page', 'Go to a page'],
    ['url', 'Open a web page'],
    ['message', 'Show a message'],
    ['script', 'Run a script (advanced)'],
  ];
  if (!o.button) kinds.unshift(['none', 'Nothing']);

  const label = h('input', { class: 'input', type: 'text', value: o.label ?? 'Watch the explanation', 'aria-label': 'Button caption' });
  const kind = h('select', { class: 'input', 'aria-label': o.button ? 'When pressed' : 'When the page opens' },
    ...kinds.map(([v, t]) => h('option', { value: v, selected: v === start }, t)));
  const fileSel = h('select', { class: 'input', 'aria-label': 'Which file' },
    ...o.files.map(f => h('option', { value: f, selected: o.action?.kind === 'play' && o.action.file === f }, f)));
  if (o.action?.kind === 'play' && !o.files.includes(o.action.file)) fileSel.append(h('option', { value: o.action.file, selected: true }, `${o.action.file} (not found)`));
  const page = h('input', { class: 'input', type: 'number', min: 1, max: o.pages, value: o.action?.kind === 'page' ? o.action.page : 1, 'aria-label': 'Page number' });
  const url = h('input', { class: 'input', type: 'url', placeholder: 'https://', value: o.action?.kind === 'url' ? o.action.url : '', 'aria-label': 'Web address' });
  const text = h('textarea', { class: 'input', rows: 3, 'aria-label': 'Message' }, o.action?.kind === 'message' ? o.action.text : '');
  const js = h('textarea', { class: 'input mono', rows: 7, spellcheck: false, 'aria-label': 'Script' }, o.action?.kind === 'script' ? o.action.js : 'app.alert("Hello");');

  const row = (name: string, ...kids: (Node | string)[]) => h('label', { class: 'act-row' }, h('span', { class: 'act-name' }, name), ...kids);
  const panes: Record<K, HTMLElement> = {
    none: h('p', { class: 'muted' }, 'The page opens as usual.'),
    play: o.files.length || o.action?.kind === 'play'
      ? h('div', null, row('Which one', fileSel), h('p', { class: 'muted' }, 'It plays in Meletiq PDF. Other PDF apps show the pinned file, which opens in the PC’s player.'))
      : h('p', { class: 'muted' }, 'There is no video or voice note in this PDF yet. Record one first from Insert, then come back here.'),
    page: row('Page', page, ` of ${o.pages}`),
    url: row('Address', url),
    message: row('Message', text),
    script: h('div', null, row('JavaScript', js),
      h('p', { class: 'muted' }, 'Written as for Adobe Acrobat. It runs in Meletiq PDF wherever scripts are allowed in Settings, and in Acrobat. Other PDF apps may ignore it.')),
  };
  const detail = h('div', { class: 'act-detail' });
  const show = () => detail.replaceChildren(panes[kind.value as K]);
  kind.addEventListener('change', show);
  show();

  const body = h('div', { class: 'act-dialog' },
    o.button ? row('Caption', label) : null,
    row(o.button ? 'When pressed' : 'When the page opens', kind),
    detail);

  for (;;) {
    const ok = await openDialog(o.title, body, [{ label: 'Cancel', value: false }, { label: 'OK', value: true, primary: true }], false);
    if (!ok) return null;
    const k = kind.value as K;
    const action: PdfAction | null =
      k === 'none' ? null
      : k === 'play' ? (fileSel.value ? { kind: 'play', file: fileSel.value } : null)
      : k === 'page' ? { kind: 'page', page: Math.max(1, Math.min(o.pages, Math.round(Number(page.value) || 1))) }
      : k === 'url' ? (url.value.trim() ? { kind: 'url', url: /^[a-z]+:/i.test(url.value.trim()) ? url.value.trim() : `https://${url.value.trim()}` } : null)
      : k === 'message' ? (text.value.trim() ? { kind: 'message', text: text.value.trim() } : null)
      : (js.value.trim() ? { kind: 'script', js: js.value } : null);
    // A button must do something; ask again rather than make one that does nothing.
    if (o.button && !action) continue;
    if (!o.button && k !== 'none' && !action) continue;
    return { label: o.button ? (label.value.trim() || 'Button') : undefined, action };
  }
}
