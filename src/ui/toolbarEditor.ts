// Arranging the toolbars: the page in Settings, the right-click menu on any tool, and the same for the connector.

import type { App } from '../app';
import { getSettings, saveSettings } from '../core/settings';
import { findCommands, type Cmd } from './chrome';
import { clear, h, icon } from './dom';
import { dragRows } from './draglist';
import { showMenu } from './menu';
import { cleanToolbar, END, fits, isKept, isLine, saveToolbar, toolbarIds, withFavourite, type Mode } from './menus';
import { BAR_PLACES, barPlace, type BarPlace } from './selectionbar';

const NAMES: Record<Mode, string> = { view: 'Read', edit: 'Edit' };
const commandsOf = (app: App): Record<string, Cmd> => app['cmd'];

/** Keeps a toolbar as arranged, or goes back to the usual one when ids is null, and shows it straight away. */
function arrange(app: App, mode: Mode, ids: string[] | null) {
  saveToolbar(commandsOf(app), mode, ids);
  app.setMode(app.mode);
}

/** The menu for a right-click on a tool, on a toolbar or in any menu. */
export function toolMenu(app: App, c: Cmd, x: number, y: number) {
  const { id } = c, { mode } = app;
  if (!id) return;
  const ids = toolbarIds(commandsOf(app), mode), bar = `the ${NAMES[mode]} toolbar`;
  showMenu(x, y, [
    { label: `Add to Favourites on ${bar}`, icon: 'star', disabled: isKept(mode, id), run: () => arrange(app, mode, withFavourite(ids, id)) },
    { label: `Take off ${bar}`, icon: 'close', disabled: !ids.includes(id) || isKept(mode, id), run: () => arrange(app, mode, ids.filter(i => i !== id)) },
    null,
    { label: 'Arrange toolbars…', icon: 'settings', run: () => app.settingsDialog('toolbars') },
  ]);
}

// ---- The page in Settings ----

export function toolbarSettings(app: App): HTMLElement {
  const C = commandsOf(app);
  let mode = app.mode;
  const list = h('div', { class: 'te-list', role: 'list', 'aria-label': 'Tools on the toolbar, in order' });
  const found = h('div', { class: 'te-found' });
  const search = h('input', { type: 'search', class: 'st-input te-search', placeholder: 'Find a tool to add', 'aria-label': 'Find a tool to add' });
  const reset = h('button', { class: 'btn small', onclick: () => change(null) }, 'Back to the usual toolbar');
  const modes = h('div', { class: 'seg te-modes', role: 'group', 'aria-label': 'Toolbar' }, ...(Object.keys(NAMES) as Mode[]).map(m => h('button', {
    class: 'seg-btn', 'data-mode': m, onclick: () => { mode = m; draw(); },
  }, `${NAMES[m]} toolbar`)));

  /** focus: the row the keyboard goes to afterwards. */
  const change = (ids: string[] | null, focus?: number) => {
    arrange(app, mode, ids);
    draw();
    if (focus !== undefined) (list.children[Math.min(focus, list.children.length - 1)] as HTMLElement | undefined)?.focus();
  };
  const move = (from: number, to: number) => {
    const ids = toolbarIds(C, mode);
    if (to < 0 || to >= ids.length) return;
    ids.splice(to, 0, ...ids.splice(from, 1));
    change(ids, to);
  };
  const remove = (i: number) => change(toolbarIds(C, mode).filter((_, k) => k !== i), i);

  const row = (id: string, i: number) => {
    const c = C[id], line = isLine(id), kept = isKept(mode, id), label = line ? 'Group' : c?.label ?? 'From here on, at the far end';
    const name = line ? h('input', { class: 'bm-title te-name', value: id.slice(1), placeholder: 'A line', maxlength: 40, 'aria-label': 'Name of the group' }) : null;
    // Kept while typing, with the list left as it is so the keyboard stays in the box.
    name?.addEventListener('input', () => { const ids = toolbarIds(C, mode); ids[i] = `|${name.value}`; arrange(app, mode, ids); reset.disabled = false; });
    const el = h('div', { class: `te-row${c ? '' : ' te-line'}`, role: 'listitem', tabindex: 0, 'data-key': String(i), draggable: true, 'aria-label': label },
      c ? icon(c.icon, 16) : null, name ?? h('span', { class: 'te-label' }, label),
      kept ? null : h('button', { class: 'icon-btn small', title: 'Take off the toolbar', 'aria-label': `Take off ${label}`, onclick: () => remove(i) }, icon('close', 14)));
    el.addEventListener('keydown', e => {
      if (e.target !== el) return;
      const dir = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
      if (dir && e.altKey) move(i, i + dir);
      else if (dir) (list.children[i + dir] as HTMLElement | undefined)?.focus();
      else if (e.key === 'Delete' && !kept) remove(i);
      else return;
      e.preventDefault();
    });
    return el;
  };

  const drawFound = () => {
    const ids = toolbarIds(C, mode), items = Object.keys(C).filter(id => fits(C, mode, id) && !ids.includes(id)).map(id => C[id]);
    const hits = findCommands([{ name: '', items }], search.value);
    found.replaceChildren(...hits.map(({ c }) => h('button', { class: 'te-add', title: c.title ?? c.label, onclick: () => { change(withFavourite(toolbarIds(C, mode), c.id!)); search.focus(); } },
      icon(c.icon, 16), h('span', { class: 'te-label' }, c.label), icon('plus', 13))));
    if (!hits.length) found.append(h('p', { class: 'empty' }, search.value.trim() ? 'No other tool has that name.' : 'Every tool is on this toolbar.'));
  };

  function draw() {
    const at = list.scrollTop;
    clear(list);
    list.append(...toolbarIds(C, mode).map(row));
    list.scrollTop = at;
    reset.disabled = !getSettings().toolbars[mode];
    for (const b of modes.children as HTMLCollectionOf<HTMLElement>) { b.classList.toggle('active', b.dataset.mode === mode); b.setAttribute('aria-pressed', String(b.dataset.mode === mode)); }
    drawFound();
  }

  dragRows(list, (key, above) => { const from = +key, to = above === null ? list.children.length : +above; move(from, to > from ? to - 1 : to); });
  search.addEventListener('input', drawFound);
  search.addEventListener('keydown', e => { if (e.key === 'Enter' && search.value.trim()) found.querySelector('button')?.click(); });
  draw();
  return h('div', { class: 'st-section' },
    h('p', { class: 'st-lead' }, 'Drag the tools into the order you like, or press Alt with the up and down arrows. A tool you add joins your Favourites, next to Actions. You can also right-click any tool, on a toolbar or in a menu, to add it. Whatever you take off stays in Actions.'),
    h('div', { class: 'te-head' }, modes, h('button', { class: 'btn small', onclick: () => { const ids = toolbarIds(C, mode); change([...ids.slice(0, ids.indexOf(END)), '|New group', ...ids.slice(ids.indexOf(END))]); } }, 'New group'), reset),
    h('div', { class: 'te-body' }, list, h('div', { class: 'te-side' }, search, found)));
}

// ---- For the connector ----

export interface ToolbarRequest {
  /** selection is the bar for what is chosen. It has a place, but its controls follow what is chosen. */
  toolbar: 'read' | 'edit' | 'selection';
  position?: BarPlace;
  /** The whole toolbar in order. '|' or '|Name' starts a group and '>' starts the far end. */
  items?: string[];
  /** Added to Favourites. */
  add?: string[];
  remove?: string[];
  /** Back to the usual toolbar, before any of the above. */
  reset?: boolean;
}

/** Reads and arranges the toolbars. Both answers list each toolbar and every command that can go on one. */
export function toolbarControl(app: App) {
  const read = () => {
    const C = commandsOf(app);
    return { read: toolbarIds(C, 'view'), edit: toolbarIds(C, 'edit'), selection_position: barPlace(getSettings().styleBar), commands: Object.entries(C).map(([id, c]) => ({ id, name: c.label, does: c.title })) };
  };
  return {
    read,
    change({ toolbar, items, add, remove, reset, position }: ToolbarRequest) {
      if (toolbar === 'selection') {
        if (items !== undefined || add !== undefined || remove !== undefined) throw new Error('The selection bar takes only position or reset. Its controls follow what is chosen.');
        if (position === undefined && !reset) throw new Error('Give position or reset.');
        if (position !== undefined && !Object.hasOwn(BAR_PLACES, String(position))) throw new Error(`position must be one of ${Object.keys(BAR_PLACES).join(', ')}.`);
        saveSettings({ styleBar: position ?? 'title' });
        return read();
      }
      if (toolbar !== 'read' && toolbar !== 'edit') throw new Error('toolbar must be read, edit or selection.');
      if (position !== undefined) throw new Error('position goes with the selection toolbar.');
      const C = commandsOf(app), mode: Mode = toolbar === 'edit' ? 'edit' : 'view';
      const check = (ids: unknown, name: string, lines = false): string[] => {
        if (ids === undefined) return [];
        if (!Array.isArray(ids)) throw new Error(`${name} must be a list of command ids.`);
        const wrong = ids.find(id => typeof id !== 'string' || !(fits(C, mode, id) || (lines && (isLine(id) || id === END))));
        if (wrong !== undefined) throw new Error(`${name}: ${JSON.stringify(wrong)} is not a command for the ${toolbar} toolbar.`);
        return ids as string[];
      };
      const adding = check(add, 'add').filter(id => !isKept(mode, id)), leaving = check(remove, 'remove'), stays = leaving.find(id => isKept(mode, id));
      if (stays) throw new Error(`${stays} cannot be taken off the ${toolbar} toolbar.`);
      const whole = items === undefined ? null : check(items, 'items', true);
      if (!whole && !adding.length && !leaving.length && !reset) throw new Error('Give items, add, remove or reset.');
      if (reset) saveToolbar(C, mode, null);
      const from = (whole ? cleanToolbar(C, mode, whole) : toolbarIds(C, mode)).filter(id => !leaving.includes(id));
      arrange(app, mode, adding.reduce(withFavourite, from));
      return read();
    },
  };
}
