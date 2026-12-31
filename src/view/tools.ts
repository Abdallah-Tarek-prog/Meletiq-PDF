// What happens when the user clicks and drags on a page, for every tool.

import { annotBounds, bendThrough, defaultBend, measureLabel, noteRect, quadsBounds, segsToSvg, simplify, smoothPath } from '../core/geometry';
import { annotNode, frameAt, guideNodes, holdNode, turnNodes } from './overlay';
import { setMark, type MarkKind } from '../core/marks';
import { FONT_CSS, placeBox, pointsBounds, toPdf, toScreen, uid, viewportFor, type Annot, type FontFamily, type Kind, type PageRef, type PdfAction } from '../core/model';
import { angleOfAll, boundsOf, canHold, canTurn, connect, follows, frameOf, group, linkEdits, turn, turnChosen, turnObject, ungroup, uprightAngle, wholeTurn, type Edit, type End, type Rect } from '../core/objects';
import { ownCopy, paintOrder } from '../core/stack';
import { arranged, blocksOf, canPick, connects, holdAt, inFrame, moved, pickedWith, resized, stepInto, stretched, wholeGroups, type Arrange } from './diagram';
import { LiveStyle } from './livestyle';
import { neighbours, snapMove, snapPoint, snapSize, SNAP_REACH, type Side } from './snap';
import { fitMarkdown, marksFor } from '../study/box';
import { boxOfWords, caretNear, lettersChosen, placesChosen, wordAround } from '../study/words';
import { createMarkdownEditor } from '../study/md-editor';
import { attachAutocorrect } from '../study/autocorrect';
import { fontCss } from '../study/fonts';
import { h, reportError, s, safe } from '../ui/dom';
import { getSettings } from '../core/settings';
import type { PageView, Viewer } from './viewer';
import { erasePath } from '../core/ink';

export type Tool =
  | 'hand' | 'highlight' | 'underline' | 'strikeout' | 'squiggly'
  | 'pen' | 'marker' | 'temporary-ink' | 'eraser' | 'text' | 'callout' | 'note' | 'stamp' | 'signature'
  | 'rect' | 'ellipse' | 'diamond' | 'line' | 'arrow' | 'polygon' | 'polyline' | 'cloud'
  | 'curve' | 'curve-arrow' | 'double-arrow' | 'control-arrow'
  | 'distance' | 'perimeter' | 'area' | 'link' | 'whiteout' | 'redact' | 'edit-text' | 'snip' | 'crop' | 'crop-image' | 'cert-box' | 'attach'
  | 'markdown' | 'read-picture' | 'multiselect' | 'lasso'
  | 'field-text' | 'field-check' | 'field-radio' | 'field-dropdown' | 'field-list' | 'field-signature' | 'field-button';

export interface ToolStyle { color: string; width: number; opacity: number; fill: string | null; fontSize: number; font?: FontFamily; fontName?: string; bold?: boolean; italic?: boolean; dash?: Annot['dash']; round?: number; tips?: Annot['tips'] }

type Point = [number, number];

const MARKUP = new Set<Tool>(['highlight', 'underline', 'strikeout', 'squiggly']);
/** Shapes drawn by dragging a box, shown as they are while they are drawn. */
const SHAPES = new Set<Tool>(['rect', 'ellipse', 'diamond']);
const DRAG_BOX = new Set<Tool>([...SHAPES, 'whiteout', 'redact', 'link', 'snip', 'read-picture', 'crop', 'crop-image', 'cert-box', 'field-text', 'field-check', 'field-radio', 'field-dropdown', 'field-list', 'field-signature', 'field-button']);
const DRAG_LINE = new Set<Tool>(['line', 'arrow', 'distance', 'curve', 'curve-arrow', 'double-arrow']);
/** Shapes that are often drawn around something else, to frame it. */
const HOLLOW = new Set<Kind>(['rect', 'ellipse', 'diamond', 'polygon', 'cloud']);
/** How near, in screen pixels, an arrow's end must come to a shape's outline to hold on to it. */
const HOLD_REACH = 10;
const MULTI_CLICK = new Set<Tool>(['polygon', 'polyline', 'cloud', 'perimeter', 'area', 'control-arrow']);
/** Line tools that start out curved; the bend can be changed afterwards by its middle handle. */
const CURVED = new Set<Tool>(['curve', 'curve-arrow']);
/** Line tools with an arrowhead. Their ends hold on to shapes. */
const HEADED = new Set<Tool>(['arrow', 'curve-arrow', 'double-arrow', 'control-arrow']);
/** These stay active after use, because people usually do several in a row. */
const STICKY = new Set<Tool>(['pen', 'marker', 'eraser', 'highlight', 'underline', 'strikeout', 'squiggly', 'redact', 'whiteout', 'edit-text']);
/** Kinds whose outline can be dashed or dotted. */
export const DASHABLE = new Set<Kind>(['line', 'arrow', 'polyline', 'polygon', 'rect', 'ellipse', 'diamond']);
/** Kinds whose corners can be rounded. */
export const ROUNDABLE = new Set<Kind>(['rect', 'diamond']);
/** Pan is where every other tool returns to, as in Xodo. */
export const REST_TOOL: Tool = 'hand';
/** Pan keeps a chosen object chosen while also allowing page text selection. */
export const isReadingTool = (t: Tool) => t === 'hand';

export const DEFAULT_STYLES: Partial<Record<Tool, Partial<ToolStyle>>> = {
  highlight: { color: '#ffd400', opacity: 0.55, width: 1 },
  underline: { color: '#0b8a4f', width: 1.25 },
  strikeout: { color: '#d92d20', width: 1.25 },
  squiggly: { color: '#d92d20', width: 1 },
  pen: { color: '#1a56db', width: 1.75 },
  'temporary-ink': { color: '#d92d20', width: 2.5, opacity: 0.85 },
  marker: { color: '#ffd400', width: 11, opacity: 0.45 },
  text: { color: '#111111', fontSize: 13, width: 0 },
  callout: { color: '#1f2937', fontSize: 12, width: 1, fill: '#ffffff' },
  note: { color: '#ffe066', width: 0.75 },
  rect: { color: '#d92d20', width: 1.5 },
  ellipse: { color: '#d92d20', width: 1.5 },
  diamond: { color: '#d92d20', width: 1.5 },
  line: { color: '#d92d20', width: 1.5 },
  arrow: { color: '#d92d20', width: 1.5 },
  curve: { color: '#d92d20', width: 1.5 },
  'curve-arrow': { color: '#d92d20', width: 1.5 },
  'double-arrow': { color: '#d92d20', width: 1.5 },
  'control-arrow': { color: '#d92d20', width: 1.5 },
  polygon: { color: '#d92d20', width: 1.5 },
  polyline: { color: '#d92d20', width: 1.5 },
  cloud: { color: '#d92d20', width: 1.25 },
  distance: { color: '#1a56db', width: 1 },
  perimeter: { color: '#1a56db', width: 1 },
  area: { color: '#1a56db', width: 1, fill: '#1a56db', opacity: 0.25 },
  stamp: { color: '#d92d20', width: 2 },
};

const BASE: ToolStyle = { color: '#d92d20', width: 1.5, opacity: 1, fill: null, fontSize: 12 };

export interface ToolHooks {
  onTool?(t: Tool): void;
  onSelection?(): void;
  snip?(page: PageRef, rect: Annot['rect']): void;
  readPicture?(page: PageRef, rect: Annot['rect']): void;
  mdTheme?(): string;
  editEquation?(v: PageView, a: Annot): void;
  crop?(page: PageRef, rect: Annot['rect']): void;
  certBox?(page: PageRef, rect: Annot['rect']): void;
  cropImage?(v: PageView, box: { x0: number; y0: number; x1: number; y1: number }, pageRect: DOMRect): void;
  stampLabel?(): string;
  signatureAsset?(): Annot['image'] | null;
  attachmentAsset?(): Annot['attachment'] | null;
  openAttachment?(a: Annot): void;
  askLink?(): Promise<string | null>;
  askFieldName?(type: string): Promise<{ name: string; options?: string[]; label?: string; action?: PdfAction } | null>;
  /** Double-click on a button made here: change its caption or what it does. */
  editButton?(v: PageView, a: Annot): void;
  measure?(): { unit: string; scale: number };
  author?(): string;
}

const ctrlHeld = (e: { ctrlKey: boolean; metaKey: boolean }) => e.ctrlKey || e.metaKey;

function loadStyles(): Record<string, ToolStyle> {
  try { return JSON.parse(localStorage.getItem('pdfy.styles') ?? '{}'); } catch { return {}; }
}

export class Tools {
  tool: Tool = REST_TOOL;
  hooks: ToolHooks = {};
  private panHeld = false;
  private custom = loadStyles();
  /** Thickness and opacity per tool and colour, such as the yellow marker's own width. */
  private byColour: Record<string, Record<string, { width: number; opacity: number }>> = (() => {
    try { return JSON.parse(localStorage.getItem('pdfy.colourStyles') ?? '{}'); } catch { return {}; }
  })();
  private gesture: { move(e: PointerEvent): void; up(e: PointerEvent): void; cancel(): void } | null = null;
  private pointerId: number | null = null;
  private penContact = 0;
  private clickPts: { v: PageView; pts: number[]; node: SVGElement; shown?: SVGElement } | null = null;
  private editing: { commit(): void } | null = null;
  /** The page where the shape an arrow would start from is marked. */
  private hovered: PageView | null = null;
  /** Edits still being finished, such as a note waiting for its equations. Saving waits for them. */
  private pending = new Set<Promise<unknown>>();
  /** Ctrl is held while drawing: each object is left alone once placed and the tool stays in hand, ready for the next one. */
  private rapid = false;
  /** Something was placed that way, so letting go of Ctrl also puts the tool away, as after any other object. */
  private series = false;
  /** The text box whose words are being selected. */
  private picked: HTMLElement | null = null;
  /** Shows a change of style or angle while its control is still being used. */
  readonly live: LiveStyle;

  constructor(private viewer: Viewer) {
    this.live = new LiveStyle(viewer);
    const root = viewer.scroller;
    viewer.scroller.addEventListener('contextmenu', e => {
      if (performance.now() < this.noMenuUntil) { e.preventDefault(); e.stopImmediatePropagation(); }
    }, true);
    const begin = (e: PointerEvent) => {
      // The same pointer cannot be pressed twice, so a gesture still open for it lost its release
      // (let go outside the window, or swallowed by a dialog). Drop it rather than ignore every
      // press from now on, which made Pan feel stuck and stopped text selection.
      if (this.gesture && (e.isPrimary || e.pointerType !== 'touch' || e.pointerId === this.pointerId)) this.cancel();
      if (this.gesture) return;
      safe((ev: PointerEvent) => this.down(ev), 'Drawing')(e);
      this.pointerId = this.gesture ? e.pointerId : null;
      // The browser is selecting the page's own words now. Objects it is dragged across must not break that off.
      root.classList.toggle('page-words', !this.gesture && e.button === 0);
      this.penContact = this.gesture && e.pointerType === 'pen' ? e.buttons & (1 | 32) : 0;
    };
    root.addEventListener('pointerdown', begin);
    root.addEventListener('pointerdown', e => {
      if (this.tool !== 'hand' || e.button !== 0) return;
      const v = this.viewAt(e); if (!v) return;
      const [x, y] = this.pdfAt(v, e);
      const a = [...v.page.annots].reverse().find(a => a.kind === 'highlight' && canPick(a) && a.quads?.some(q => {
        const xs = [q[0], q[2], q[4], q[6]], ys = [q[1], q[3], q[5], q[7]];
        return x >= Math.min(...xs) && x <= Math.max(...xs) && y >= Math.min(...ys) && y <= Math.max(...ys);
      }));
      if (!a) return;
      const up = (m: PointerEvent) => { window.removeEventListener('pointerup', up); if (m.pointerId === e.pointerId && Math.hypot(m.clientX-e.clientX,m.clientY-e.clientY) < 3) { this.viewer.select(v.page.id,a.id); this.hooks.onSelection?.(); } };
      window.addEventListener('pointerup', up, { once: true });
    }, true);
    root.addEventListener('dblclick', e => safe((ev: MouseEvent) => this.dbl(ev), 'Editing')(e));
    const release = (e: PointerEvent) => {
      this.rapid = ctrlHeld(e) && this.drawingTool();
      const g = this.gesture;
      this.gesture = null;
      this.pointerId = null;
      root.classList.remove('page-words');
      if (g) safe(() => g.up(e), 'Drawing')();
      else if (MARKUP.has(this.tool)) safe(() => this.finishMarkup(), 'Marking text')();
    };
    window.addEventListener('pointermove', e => {
      // The release of Ctrl can go unseen, such as when a dialog had the keyboard.
      if (this.rapid && !ctrlHeld(e)) this.endRapid();
      // If the barrel button was already held, the tip touches down in a pointermove.
      if (!this.gesture && e.pointerType === 'pen' && e.button === 0 && (e.buttons & 3) === 3 &&
          getSettings().pen.sideButton !== 'menu' && e.target instanceof Element && root.contains(e.target)) begin(e);
      if (!this.gesture) this.hover(e);
      if (e.pointerId !== this.pointerId) return;
      // A pen can lift while its barrel button stays down. End the stroke at lift-off.
      const lifted = e.pointerType === 'pen' && this.penContact !== 0 && !(e.buttons & this.penContact);
      if ((lifted || (e.pointerType !== 'touch' && e.buttons === 0)) && this.gesture) { release(e); return; }
      try { this.gesture?.move(e); } catch (err) { console.error(err); }
    });
    window.addEventListener('pointerup', e => {
      if (e.button === 1) return;
      if (this.gesture && e.pointerId !== this.pointerId) return;
      release(e);
    });
    window.addEventListener('pointercancel', e => { if (e.pointerId === this.pointerId) this.cancel(); });
    window.addEventListener('blur', () => { this.cancel(); this.holdPan(false); this.endRapid(); });
    document.addEventListener('selectionchange', () => {
      const sel = window.getSelection();
      if (this.picked && (!sel || sel.isCollapsed || !this.picked.contains(sel.anchorNode))) this.pickWordsOf(null);
    });
    window.addEventListener('keyup', e => { if (e.key === 'Control' || e.key === 'Meta') this.endRapid(); }, true);
    this.applyMode();
  }

  /** Ctrl was let go. What is being drawn or typed is finished first, and then ends the way it always does. */
  private endRapid() {
    this.rapid = false;
    if (this.gesture || this.clickPts) this.series = false;
    else if (!this.editing) this.endSeries();
  }

  /** Back to Pan with nothing chosen. Not through setTool, which would close a comment being typed. */
  private endSeries() {
    if (!this.series) return;
    this.series = false;
    if (!this.drawingTool()) return;
    this.tool = REST_TOOL;
    this.applyMode();
    this.hooks.onTool?.(REST_TOOL);
  }

  style(t: Tool = this.tool): ToolStyle {
    return { ...BASE, ...DEFAULT_STYLES[t], ...this.custom[t] };
  }

  setStyle(patch: Partial<ToolStyle>, t: Tool = this.tool) {
    const next = { ...patch };
    if (next.color) {
      // Each colour remembers its own thickness and opacity, so a thin black pen and a thick
      // yellow one are one click apart. The colour being left keeps what it had.
      const was = this.style(t);
      const wasKey = was.color.toLowerCase();
      if (!this.byColour[t]?.[wasKey]) this.byColour[t] = { ...this.byColour[t], [wasKey]: { width: was.width, opacity: was.opacity } };
      const kept = this.byColour[t]?.[next.color.toLowerCase()];
      if (kept) Object.assign(next, kept, patch.width !== undefined ? { width: patch.width } : {}, patch.opacity !== undefined ? { opacity: patch.opacity } : {});
    }
    this.custom[t] = { ...this.custom[t], ...next } as ToolStyle;
    if (next.color || next.width !== undefined || next.opacity !== undefined) {
      const now = this.style(t);
      this.byColour[t] = { ...this.byColour[t], [now.color.toLowerCase()]: { width: now.width, opacity: now.opacity } };
      try { localStorage.setItem('pdfy.colourStyles', JSON.stringify(this.byColour)); } catch { /* Storage may be off. */ }
    }
    try { localStorage.setItem('pdfy.styles', JSON.stringify(this.custom)); } catch { /* Storage may be off. */ }
    this.syncCursor();
  }

  setTool(t: Tool) {
    this.cancel();
    this.commitEdit();
    this.tool = t;
    this.series = false;
    if (!isReadingTool(t)) { this.viewer.select(null); this.hooks.onSelection?.(); }
    window.getSelection()?.removeAllRanges();
    this.applyMode();
    this.hooks.onTool?.(t);
  }

  /** Leaves a drawing tool for Pan, so a chosen object can be moved. */
  useReadingTool() { if (!isReadingTool(this.tool)) this.setTool(REST_TOOL); }

  /** Space temporarily pans even when the pointer is over page text or an object. */
  holdPan(held: boolean) {
    this.panHeld = held;
    this.viewer.scroller.classList.toggle('pan-held', held);
  }

  /** The pointer over the page while drawing: a cross, a dot, a circle the size of the pen, an arrow or nothing. */
  syncCursor() {
    const sc = this.viewer.scroller;
    const kind = getSettings().pen.cursor;
    sc.dataset.cursor = kind;
    let css = 'crosshair';
    if (kind === 'arrow') css = 'default';
    else if (kind === 'none') css = 'none';
    // The eraser shows a ring as wide as what it removes.
    else if (this.tool === 'eraser') css = cursorCircle(Math.max(4, Math.min(120, getSettings().eraserSize)), false);
    else if (kind === 'dot') css = cursorCircle(3, true);
    else if (kind === 'size') {
      const st = this.style();
      css = cursorCircle(Math.max(3, Math.min(120, (st.width || 1) * this.viewer.scale)), false);
    }
    sc.style.setProperty('--draw-cursor', css);
  }

  private applyMode() {
    this.syncCursor();
    const t = this.tool;
    const mode = t === 'hand' ? 'hand'
      : MARKUP.has(t) ? 'markup'
      : t === 'edit-text' ? 'edit'
      : 'draw';
    this.viewer.scroller.dataset.mode = mode;
  }

  cancel() {
    this.viewer.scroller.classList.remove('page-words');
    this.gesture?.cancel();
    this.gesture = null;
    this.pointerId = null;
    this.unhover();
    if (this.clickPts) { this.clickPts.node.remove(); this.clickPts.shown?.remove(); this.clickPts = null; }
  }

  commitEdit() { this.editing?.commit(); }

  /** Finishes the open editor and waits for anything still being formatted. */
  async settle() {
    this.commitEdit();
    while (this.pending.size) await Promise.allSettled([...this.pending]);
  }

  private track(job: Promise<unknown>) {
    this.pending.add(job);
    void job.finally(() => this.pending.delete(job));
  }

  /** Enter finishes a polygon. Returns true if there was one. */
  finishClickShape(): boolean {
    if (!this.clickPts) return false;
    this.endClickShape();
    return true;
  }

  private viewAt(e: Event): PageView | null {
    const el = (e.target as Element).closest?.('.page') as HTMLElement | null;
    return el ? this.viewer.views.get(el.dataset.pageId!) ?? null : null;
  }

  private local(v: PageView, e: { clientX: number; clientY: number }): [number, number] {
    const r = v.el.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }

  private pdfAt(v: PageView, e: { clientX: number; clientY: number }): [number, number] {
    const [x, y] = this.local(v, e);
    return toPdf(v.vp, x, y);
  }

  // ---- Lining up and holding on ----

  /** How near something must come to be pulled into line, in page points. Holding Ctrl leaves everything free. */
  private reach(e: MouseEvent, pixels = SNAP_REACH) { return e.ctrlKey || e.metaKey ? 0 : pixels / this.viewer.scale; }

  /** What there is to line up with in the part of the page on the screen. */
  private around(v: PageView, moving: string[] = []): Rect[] {
    const host = this.viewer.scroller.getBoundingClientRect();
    const seen = pointsBounds([...this.pdfAt(v, { clientX: host.left, clientY: host.top }), ...this.pdfAt(v, { clientX: host.right, clientY: host.bottom })]);
    return neighbours(v.page, new Set(moving), seen);
  }

  /** The end of a line being dragged: on a shape it can hold on to, in line with something, or at 45° steps with Shift. */
  private aim(v: PageView, e: PointerEvent, line: { from?: Point; others: Rect[]; holds: boolean; skip?: string[] }) {
    const p = this.pdfAt(v, e), { from, others, holds, skip } = line;
    if (from && e.shiftKey) return { p: stepped(from, p), hold: null, marks: [] };
    const near = this.reach(e, HOLD_REACH), hold = holds && near ? holdAt(v.page.annots, p[0], p[1], near, skip) : null;
    if (hold) return { p: [hold.x, hold.y] as Point, hold, marks: [holdNode(hold.shape, v.vp)] };
    const at = snapPoint(p[0], p[1], from && others.length ? [...others, [...from, ...from]] : others, others.length ? this.reach(e) : 0);
    return { p: [at.x, at.y] as Point, hold: null, marks: guideNodes(at.guides, v.vp) };
  }

  /** Marks the shape an arrow would start from, before it is drawn. */
  private hover(e: PointerEvent) {
    // Words under the empty middle of a frame can be selected, though the pointer is on the frame.
    const on = this.tool === 'hand' ? (e.target as Element).closest?.('.annot') : null, over = on && this.viewAt(e);
    this.viewer.scroller.classList.toggle('over-words', !!over && !(e.target as Element).closest('.words') && !!this.wordsAt(e, over));
    const v = HEADED.has(this.tool) && this.viewer.session ? this.viewAt(e) : null;
    if (v !== this.hovered) this.unhover();
    if (!v) return;
    this.hovered = v;
    v.marksG.replaceChildren(...this.aim(v, e, { others: [], holds: true }).marks);
  }

  private unhover() {
    this.hovered?.marksG.replaceChildren();
    this.hovered = null;
  }

  /** Shows a change while it is being dragged, with the arrows that follow it. */
  private show(v: PageView, edits: Edit[], marks: SVGElement[]) {
    this.viewer.preview(v, linkEdits(v.page.annots, edits).map(e => e.after), marks);
  }

  /** Makes a dragged change, and the session moves the arrows. If an object changed meanwhile, say by an agent, that wins. */
  private commit(v: PageView, edits: Edit[], label: string) {
    const now = new Set(v.page.annots);
    if (edits.length && edits.every(e => now.has(e.before))) this.viewer.session!.replaceMany(v.page, edits, label);
    else this.viewer.drawAnnots(v);
  }

  // ---- Several objects at once, for menus, buttons and keys ----

  /** The chosen objects that can be moved. A highlight belongs to its words. */
  private movable(): { page: PageRef; annots: Annot[] } | null {
    const chosen = this.viewer.selectedAnnots(), annots = chosen?.annots.filter(a => canPick(a) && a.kind !== 'highlight') ?? [];
    return chosen && annots.length ? { page: chosen.page, annots } : null;
  }

  /** Changes several of the chosen objects as one undo step. False when there is nothing to change. */
  private apply(edits: Edit[] | null | undefined, label: string): boolean {
    const page = this.viewer.selectedAnnots()?.page;
    if (!page || !edits?.length) return false;
    this.viewer.session!.replaceMany(page, edits, label);
    this.hooks.onSelection?.();
    return true;
  }

  /** What can be done now with everything chosen, so that menus and buttons can grey out the rest. */
  together(): Record<'align' | 'space' | 'group' | 'ungroup', boolean> {
    const chosen = this.viewer.selectedAnnots(), blocks = chosen ? blocksOf(chosen.annots).length : 0;
    const all = chosen?.page.annots ?? [], ids = chosen?.annots.map(a => a.id) ?? [];
    return { align: blocks > 1, space: blocks > 2, group: !!group(all, ids), ungroup: !!ungroup(all, ids) };
  }

  /** Lines up the chosen objects, or spaces them evenly. */
  arrange(how: Arrange) {
    const chosen = this.viewer.selectedAnnots();
    return this.apply(chosen && arranged(chosen.page, chosen.annots, how), how === 'across' || how === 'down' ? 'Space evenly' : 'Align objects');
  }

  group() {
    const chosen = this.viewer.selectedAnnots();
    return this.apply(chosen && group(chosen.page.annots, chosen.annots.map(a => a.id)), 'Group');
  }

  ungroup() {
    const chosen = this.viewer.selectedAnnots();
    return this.apply(chosen && ungroup(chosen.page.annots, chosen.annots.map(a => a.id)), 'Ungroup');
  }

  /** Moves everything chosen by some points, to the right and down as the page is seen. */
  nudge(right: number, down: number) {
    const chosen = this.movable();
    if (!chosen) return false;
    const vp = viewportFor(chosen.page, 1), from = toPdf(vp, 0, 0), to = toPdf(vp, right, down);
    return this.apply(chosen.annots.map(before => ({ before, after: moved(before, to[0] - from[0], to[1] - from[1]) })), chosen.annots.length > 1 ? 'Move objects' : 'Move');
  }

  /** The angle of what is chosen, in degrees clockwise. now is null when the chosen objects differ. Null when nothing chosen can be turned. */
  angle(): { now: number | null } | null {
    const chosen = this.movable();
    if (!chosen?.annots.some(canTurn)) return null;
    const now = angleOfAll(chosen.page, chosen.annots);
    return { now: now === null ? null : wholeTurn(-now) };
  }

  /** What changes when everything chosen is turned to an exact angle, clockwise. */
  private turned(degrees: number) {
    const chosen = this.movable();
    return chosen && turnChosen(chosen.page, chosen.annots.map(a => a.id), { to: -degrees });
  }

  /** Turns everything chosen to an exact angle, clockwise. 0 puts it upright again. */
  turnTo(degrees: number) {
    const done = this.apply(this.turned(degrees), 'Turn');
    this.live.back();
    return done;
  }

  /** Shows what is chosen at an angle while it is still being typed. Null shows it as it is. */
  showTurn(degrees: number | null) {
    if (degrees === null) this.live.back();
    else this.live.show(() => this.turned(degrees) ?? []);
  }

  /** Puts what is chosen upright. A line is made level, pointing the way it does now. */
  straightenUp() {
    const now = this.angle()?.now ?? 0, chosen = this.movable()?.annots ?? [];
    const line = chosen.length === 1 && chosen[0].pts?.length === 4 && chosen[0].kind !== 'callout';
    return this.turnTo(line && now > 90 && now <= 270 ? 180 : 0);
  }

  /** Chooses an object the way a click does: with its group, or by itself once inside that group. */
  pick(page: PageRef, a: Annot) {
    const had = this.viewer.selectedAnnots(), chosen = had?.page === page ? had.annots : [];
    if (!chosen.includes(a)) this.viewer.choose(page.id, [a, ...pickedWith(page.annots, chosen, a)].map(x => x.id));
    this.hooks.onSelection?.();
  }

  private base(kind: Kind, t: Tool): Annot {
    const st = this.style(t);
    return {
      id: uid(), kind, rect: [0, 0, 0, 0], color: st.color, opacity: st.opacity, width: st.width, fill: st.fill,
      fontSize: st.fontSize, font: st.font, fontName: st.fontName, bold: st.bold, italic: st.italic,
      ...(st.dash && DASHABLE.has(kind) ? { dash: st.dash } : {}),
      ...(st.round && ROUNDABLE.has(kind) ? { round: st.round } : {}),
      ...(st.tips && HEADED.has(t) ? { tips: st.tips } : {}),
      author: this.hooks.author?.() ?? 'Meletiq PDF', created: Date.now(),
    };
  }

  private add(v: PageView, a: Annot, label?: string) {
    this.viewer.session!.addAnnots(v.page, [a], label);
  }

  private afterCreate(v: PageView, a: Annot, rapid = this.rapid) {
    if (!STICKY.has(this.tool)) {
      if (rapid) { this.series = true; return; }
      this.tool = REST_TOOL;
      this.applyMode();
      this.hooks.onTool?.(REST_TOOL);
      this.viewer.select(v.page.id, a.id);
      this.hooks.onSelection?.();
    }
  }

  // ---- Pointer down ----

  /** Tools that put marks on the page, as opposed to choosing or moving. */
  drawingTool(t: Tool = this.tool) { return !['hand', 'multiselect', 'lasso'].includes(t); }

  /** Whether this kind of pointer should draw with the current tool, by the pen settings. */
  drawsWith(pointerType: string) {
    return this.drawingTool() && (getSettings().pen.drawWith === 'any' || pointerType === 'pen');
  }

  /** The last kind of pointer used on the page, shown in Settings to help set a tablet up. */
  lastPointer = '';
  /** After the pen's side button is used, the right-click menu it also sends is ignored. */
  private noMenuUntil = 0;

  private down(e: PointerEvent) {
    const session = this.viewer.session;
    if (!session) return;
    this.lastPointer = e.pointerType;
    const pen = getSettings().pen;
    const isPen = e.pointerType === 'pen';
    // The back of the pen erases, and the side button does what Settings says, whatever the tool.
    let special: 'eraser' | 'select' | 'pan' | null = null;
    if (isPen && pen.tailErases && (e.button === 5 || (e.buttons & 32) !== 0)) special = 'eraser';
    else if (isPen && (e.button === 2 || (e.buttons & 2) !== 0) && pen.sideButton !== 'menu') {
      this.noMenuUntil = performance.now() + 1500;
      if (!(e.buttons & 1)) { e.preventDefault(); return; }
      special = pen.sideButton;
    }
    if (e.button !== 0 && !special) return;
    const target = e.target as Element;
    if (target.closest('.image-bar, .inline-editor')) return;
    // Drawing cancels the browser's own focus change, so a box used a moment ago (such as
    // Thickness) would keep the keyboard and swallow the next shortcut. Hand it back to the page.
    const focused = document.activeElement as HTMLElement | null;
    if (focused && focused !== this.viewer.scroller && !this.viewer.scroller.contains(focused) && focused.matches('input, select, textarea, button, [contenteditable=true]')) {
      this.viewer.scroller.focus({ preventScroll: true });
    }
    // Before what was being typed is placed, so that a press with Ctrl held leaves the tool as it is.
    this.rapid = ctrlHeld(e) && this.drawingTool();
    this.commitEdit();
    if (!this.rapid) this.endSeries();

    if (this.panHeld) { this.startPan(e); return; }

    if (special) {
      this.noMenuUntil = performance.now() + 1500;
      if (special === 'pan') { this.startPan(e); return; }
      const sv = this.viewAt(e);
      if (!sv) return;
      if (special === 'eraser') { this.startEraser(e, sv); return; }
      // Selecting with the side button returns to Pan, so what is chosen can be moved straight away.
      if (!isReadingTool(this.tool)) this.setTool(REST_TOOL);
      this.startMarquee(e, sv);
      return;
    }
    // "Only the pen draws": the mouse moves the page instead, so a tablet pen and a mouse can share the work.
    if (!isPen && e.pointerType === 'mouse' && pen.drawWith === 'pen' && this.drawingTool() && !MARKUP.has(this.tool)) { this.startPan(e); return; }
    // The pen inks straight away in Read, while the mouse still selects.
    if (isPen && pen.autoInk && isReadingTool(this.tool) && !target.closest('[data-id]:not(.flat, .locked), .sel-handle, .widgets *, .read-layer span')) {
      const iv = this.viewAt(e);
      if (iv) { this.startInk(e, iv, 'pen'); return; }
    }

    const v = this.viewAt(e);
    if (this.tool === 'hand') { this.downPan(e, v); return; }
    if (!v) {
      return;
    }

    switch (true) {
      case this.tool === 'multiselect': this.startMarquee(e, v); return;
      case this.tool === 'lasso': this.startLasso(e, v); return;
      case MARKUP.has(this.tool): this.downMarkup(e, v); return;
      case this.tool === 'pen' || this.tool === 'marker': this.startInk(e, v); return;
      case this.tool === 'temporary-ink': this.startTemporaryInk(e, v); return;
      case this.tool === 'eraser': this.startEraser(e, v); return;
      case DRAG_BOX.has(this.tool): this.startBox(e, v); return;
      case DRAG_LINE.has(this.tool): this.startLine(e, v); return;
      case MULTI_CLICK.has(this.tool): this.clickShape(e, v); return;
      case this.tool === 'text': this.placeText(e, v); return;
      case this.tool === 'markdown': this.placeMarkdown(e, v); return;
      case this.tool === 'callout': this.placeCallout(e, v); return;
      case this.tool === 'note': this.placeNote(e, v); return;
      case this.tool === 'stamp': this.placeStamp(e, v); return;
      case this.tool === 'signature': this.placeSignature(e, v); return;
      case this.tool === 'edit-text': this.startEditText(e, v); return;
      case this.tool === 'attach': this.placeAttachment(e, v); return;
    }
  }

  /**
   * Pan selects page text, selects/moves objects, and pans when a drag starts on blank space.
   * Ctrl+drag draws a box that adds the objects inside to the selection.
   */
  private downPan(e: PointerEvent, v: PageView | null) {
    const target = e.target as Element;
    // Form fields and their controls keep working, so a form can be filled in with Pan.
    if (target.closest('.widgets input, .widgets textarea, .widgets select, .own-fields')) return;
    const words = v && e.pointerType !== 'touch' && !e.ctrlKey && !e.metaKey && !e.shiftKey ? this.wordsAt(e, v) : null;
    if (v && words) { this.startWords(e, v, words); return; }
    if (v && (target.closest('.sel-handle') || this.annotNodeAt(e, v))) {
      window.getSelection()?.removeAllRanges();
      this.downSelect(e, v);
      return;
    }
    // Ctrl+drag adds objects. Shift+drag on blank space chooses afresh.
    if (v && (e.ctrlKey || e.metaKey || e.shiftKey)) { this.startMarquee(e, v, e.ctrlKey || e.metaKey); return; }
    if (this.viewer.selection) { this.viewer.select(null); this.hooks.onSelection?.(); }
    if (target.closest('.textLayer span, .read-layer span')) return;
    // A press in the gap between words or just beside a line still selects text, as in Xodo,
    // instead of moving the page. Only clearly blank space pans.
    if (v && e.pointerType !== 'touch' && !e.shiftKey && this.startNearText(e, v)) return;
    // A press on blank space or between pages ends any text selection, and its quick bar with it.
    window.getSelection()?.removeAllRanges();
    this.startPan(e);
  }

  /**
   * Starts a text selection from the character nearest the pointer, when it is pressed in the gap
   * between words or within a short reach of a line, and extends it as the pointer moves.
   */
  private startNearText(e: PointerEvent, v: PageView): boolean {
    const spans = textSpans(v.textHost);
    if (!spans.length) return false;
    const near = nearestSpan(spans, v.el.getBoundingClientRect(), e.clientX, e.clientY, false);
    if (!near) return false;
    const start = caretIn(near, e.clientX, e.clientY);
    const sel = window.getSelection();
    if (!start || !sel) return false;
    e.preventDefault();
    sel.setBaseAndExtent(start.node, start.offset, start.node, start.offset);
    v.textHost.classList.add('selecting');
    this.gesture = {
      move: m => {
        // Over a word, the browser says exactly where. Elsewhere, the nearest word on this page.
        const hit = document.caretRangeFromPoint?.(m.clientX, m.clientY);
        let to: { node: Node; offset: number } | null = null;
        if (hit && hit.startContainer.nodeType === Node.TEXT_NODE && hit.startContainer.parentElement?.closest('.textLayer')) to = { node: hit.startContainer, offset: hit.startOffset };
        else {
          const span = nearestSpan(spans, v.el.getBoundingClientRect(), m.clientX, m.clientY, true);
          if (span) to = caretIn(span, m.clientX, m.clientY);
        }
        if (to) { try { sel.extend(to.node, to.offset); } catch { /* The page scrolled away. */ } }
      },
      up: () => { v.textHost.classList.remove('selecting'); if (sel.isCollapsed) sel.removeAllRanges(); },
      cancel: () => v.textHost.classList.remove('selecting'),
    };
    return true;
  }

  /**
   * The words of a text box under the pointer. None where another object lies over them, or when the box is
   * chosen together with others, which are then moved together.
   */
  private wordsAt(e: { clientX: number; clientY: number; target: EventTarget | null }, v: PageView): { a: Annot; root: HTMLElement } | null {
    const node = this.annotNodeAt(e, v);
    for (const el of document.elementsFromPoint(e.clientX, e.clientY)) {
      const words = el.closest('.words'), own = words && v.annotsG.contains(words) ? words.closest('[data-id]') : null;
      const a = own && v.page.annots.find(x => x.id === own.getAttribute('data-id')), root = boxOfWords(words);
      if (a && root && (own === node || !canPick(a))) {
        const chosen = this.viewer.selectedAnnots()?.annots ?? [];
        return chosen.length > 1 && chosen.includes(a) ? null : { a, root };
      }
      if (node?.contains(el)) return null;
    }
    return null;
  }

  /** Only the box being read lets the browser select its words, so a selection never runs from one box into the next. */
  private pickWordsOf(root: HTMLElement | null) {
    if (this.picked !== root) this.picked?.classList.remove('picked');
    root?.classList.add('picked');
    this.picked = root;
  }

  /**
   * Selects words of a text box by dragging over them, as on the page itself. A press that goes nowhere chooses the
   * box. It is moved by its edge, or by the empty space beside its words.
   */
  private startWords(e: PointerEvent, v: PageView, { a, root }: { a: Annot; root: HTMLElement }) {
    e.preventDefault();
    const sel = window.getSelection(), from = caretNear(root, e.clientX, e.clientY);
    let picking = false;
    sel?.removeAllRanges();
    this.gesture = {
      move: m => {
        if (!from || !sel || (!picking && Math.hypot(m.clientX - e.clientX, m.clientY - e.clientY) < 3)) return;
        if (!picking && this.viewer.selection) { this.viewer.select(null); this.hooks.onSelection?.(); }
        picking = true;
        const to = caretNear(root, m.clientX, m.clientY);
        this.pickWordsOf(root);
        if (to) sel.setBaseAndExtent(from.node, from.offset, to.node, to.offset);
      },
      up: () => {
        if (picking) { if (MARKUP.has(this.tool)) this.finishMarkup(); else if (sel?.isCollapsed) sel.removeAllRanges(); return; }
        if (MARKUP.has(this.tool)) return;
        if (canPick(a)) this.pick(v.page, a);
        else if (this.viewer.selection) { this.viewer.select(null); this.hooks.onSelection?.(); }
      },
      cancel: () => sel?.removeAllRanges(),
    };
  }

  private startPan(e: PointerEvent) {
    const sc = this.viewer.scroller;
    const sx = e.clientX, sy = e.clientY;
    let lx = sx, ly = sy;
    let wantL = sc.scrollLeft, wantT = sc.scrollTop, gotL = wantL, gotT = wantT;
    let moved = false;
    sc.classList.add('panning');
    e.preventDefault();
    this.gesture = {
      move: m => {
        moved ||= Math.hypot(m.clientX - sx, m.clientY - sy) > 3;
        // Something else moved the view meanwhile (a page found its real size): carry on from there
        // rather than jumping back.
        if (Math.abs(sc.scrollLeft - gotL) > 2) wantL = sc.scrollLeft;
        if (Math.abs(sc.scrollTop - gotT) > 2) wantT = sc.scrollTop;
        wantL -= m.clientX - lx; wantT -= m.clientY - ly;
        lx = m.clientX; ly = m.clientY;
        sc.scrollLeft = wantL; sc.scrollTop = wantT;
        gotL = sc.scrollLeft; gotT = sc.scrollTop;
      },
      up: () => {
        sc.classList.remove('panning');
        // A drag that began on a link moves the page; it must not also follow the link.
        if (!moved) return;
        const swallow = (ev: Event) => { ev.preventDefault(); ev.stopPropagation(); };
        window.addEventListener('click', swallow, { capture: true, once: true });
        setTimeout(() => window.removeEventListener('click', swallow, true), 0);
      },
      cancel: () => sc.classList.remove('panning'),
    };
  }

  // ---- Select, move, resize ----

  private downSelect(e: PointerEvent, v: PageView) {
    const target = e.target as Element;
    const handle = target.closest('.sel-handle') as SVGElement | null;
    if (handle) {
      e.preventDefault();
      const point = handle.getAttribute('data-end') ?? handle.getAttribute('data-pt');
      if (point !== null) this.startPointDrag(e, v, +point);
      else if (handle.hasAttribute('data-bend')) this.startBendDrag(e, v);
      else if (handle.hasAttribute('data-turn')) this.startTurn(e, v);
      else this.startResize(e, v, handle);
      return;
    }
    const node = this.annotNodeAt(e, v);
    if (!node) {
      if (e.shiftKey) { this.startMarquee(e, v); return; }
      if (this.viewer.selection) { this.viewer.select(null); this.hooks.onSelection?.(); }
      return;
    }
    const a = v.page.annots.find(x => x.id === node.getAttribute('data-id'));
    if (!a) return;
    e.preventDefault();
    if (e.ctrlKey || e.metaKey) {
      // Adds the object with its group, or takes them away when they are all chosen already.
      const had = this.viewer.selectedAnnots(), chosen = had?.page === v.page ? had.annots : [];
      const whole = wholeGroups(v.page.annots, [a]), off = whole.every(x => chosen.includes(x));
      const part = off ? whole : pickedWith(v.page.annots, chosen, a);
      const next = off || part.every(x => chosen.includes(x)) ? chosen.filter(x => !part.includes(x)) : [...chosen, ...part];
      this.viewer.choose(v.page.id, next.map(x => x.id));
      this.hooks.onSelection?.();
      return;
    }
    this.pick(v.page, a);
    this.startMove(e, v);
  }

  /**
   * The object under the pointer. Where objects overlap, an unfilled rectangle, circle or cloud drawn
   * around something gives way to what is inside it, unless the press is on its outline. So pressing
   * the words of a framed text box edits the text, not the frame drawn after it.
   */
  annotNodeAt(e: { clientX: number; clientY: number; target: EventTarget | null }, v: PageView): SVGElement | null {
    const first = (e.target as Element | null)?.closest?.('[data-id]') as SVGElement | null;
    // The band around a chosen text box stands for the box.
    if (!first || first.classList.contains('sel-move')) return first;
    const nodes: SVGElement[] = [];
    for (const el of document.elementsFromPoint(e.clientX, e.clientY)) {
      const n = el.closest('[data-id]') as SVGElement | null;
      if (n && v.annotsG.contains(n) && !nodes.includes(n)) nodes.push(n);
    }
    // The words of a flattened or locked box can be selected, but the box itself cannot be chosen.
    const found = (nodes.length ? nodes : [first]).map(n => ({ n, a: v.page.annots.find(x => x.id === n.getAttribute('data-id')) })).filter(f => !f.a || canPick(f.a));
    if (found.length < 2) return found[0]?.n ?? null;
    const p = this.pdfAt(v, e as PointerEvent);
    const inside = (a: Annot) => {
      if (!HOLLOW.has(a.kind) || (a.fill && a.fill !== 'none' && a.fill !== 'transparent')) return false;
      const [x0, y0, x1, y1] = a.rect;
      const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
      // Into the shape's own frame, so a turned rectangle is measured along its sides.
      const t = -((a.angle ?? 0) * Math.PI) / 180;
      const dx = p[0] - cx, dy = p[1] - cy;
      const lx = dx * Math.cos(t) - dy * Math.sin(t), ly = dx * Math.sin(t) + dy * Math.cos(t);
      const rx = (x1 - x0) / 2, ry = (y1 - y0) / 2;
      // Within about 8 screen pixels of the outline still counts as the outline.
      const reach = (a.width || 1) / 2 + 8 / this.viewer.scale;
      if (a.kind === 'ellipse') {
        const r = Math.hypot(lx / Math.max(rx, 1e-6), ly / Math.max(ry, 1e-6));
        return (1 - r) * Math.min(rx, ry) > reach;
      }
      if (a.kind === 'diamond') return (1 - Math.abs(lx) / Math.max(rx, 1e-6) - Math.abs(ly) / Math.max(ry, 1e-6)) * (rx * ry) / Math.max(Math.hypot(rx, ry), 1e-6) > reach;
      return Math.min(rx - Math.abs(lx), ry - Math.abs(ly)) > reach;
    };
    const solid = found.find(f => f.a && !inside(f.a));
    if (solid) return solid.n;
    // Only frames' insides here, such as nested boxes: the innermost one.
    const area = (a?: Annot) => (a ? (a.rect[2] - a.rect[0]) * (a.rect[3] - a.rect[1]) : Infinity);
    return found.reduce((best, f) => (area(f.a) < area(best.a) ? f : best)).n;
  }

  /** Drags everything chosen. It is pulled into line on the way; Shift keeps it level or upright, and Ctrl leaves it free. */
  private startMove(e: PointerEvent, v: PageView) {
    const annots = this.movable()?.annots;
    if (!annots) return;
    const start = this.pdfAt(v, e), ids = annots.map(a => a.id), set = new Set(ids);
    // Arrows go where their shapes go, so the shapes are what is lined up.
    const lead = annots.filter(a => !follows(a, set)), box = boundsOf((lead.length ? lead : annots).map(ownCopy));
    let others: Rect[] | null = null, edits: Edit[] = [];
    this.gesture = {
      move: m => {
        const p = this.pdfAt(v, m), dx = p[0] - start[0], dy = p[1] - start[1];
        if (!others && Math.hypot(dx, dy) * this.viewer.scale < 3) return;
        others ??= this.around(v, ids);
        const at = snapMove(box, dx, dy, others, this.reach(m), m.shiftKey);
        edits = at.dx || at.dy ? annots.map(before => ({ before, after: moved(before, at.dx, at.dy) })) : [];
        this.show(v, edits, guideNodes(at.guides, v.vp));
      },
      up: () => {
        if (others) this.commit(v, edits, annots.length > 1 ? 'Move objects' : 'Move');
        // A click that does not move a pinned file or voice note opens it.
        else if (annots.length === 1 && annots[0].kind === 'attachment' && !annots[0].media) this.hooks.openAttachment?.(annots[0]);
      },
      cancel: () => this.viewer.drawAnnots(v),
    };
  }

  /**
   * Selects these objects. After Multi-select or Lasso, Pan takes over so they can be moved.
   * Adding keeps what was already chosen on the same page, as Ctrl+drag does.
   */
  private chooseAll(v: PageView, found: Annot[], add = false) {
    if (this.tool === 'multiselect' || this.tool === 'lasso') {
      this.tool = REST_TOOL;
      this.applyMode();
      this.hooks.onTool?.(REST_TOOL);
    }
    const had = add ? this.viewer.selectedAnnots() : null;
    const kept = had && had.page === v.page ? had.annots : [];
    this.viewer.choose(v.page.id, [...kept, ...wholeGroups(v.page.annots, found)].map(a => a.id));
    this.hooks.onSelection?.();
  }

  /** Draw a loop around objects. Everything whose middle is inside it is selected. */
  private startLasso(e: PointerEvent, v: PageView) {
    e.preventDefault();
    const pts: number[] = [...this.local(v, e)];
    const node = s('path', { class: 'rubber lasso', d: '' });
    v.selG.append(node);
    this.gesture = {
      move: m => {
        const [x, y] = this.local(v, m);
        if (Math.hypot(x - pts[pts.length - 2], y - pts[pts.length - 1]) < 3) return;
        pts.push(x, y);
        node.setAttribute('d', `M${pts.slice(0, 2).join(' ')}L${pts.slice(2).join(' ')}Z`);
      },
      up: () => {
        node.remove();
        const inside = (x: number, y: number) => {
          let hit = false;
          for (let i = 0, j = pts.length - 2; i < pts.length; j = i, i += 2) {
            const xi = pts[i], yi = pts[i + 1], xj = pts[j], yj = pts[j + 1];
            if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi || 1e-9) + xi) hit = !hit;
          }
          return hit;
        };
        const found = pts.length < 6 ? [] : v.page.annots.filter(a => {
          if (!canPick(a)) return false;
          const b = annotBounds(a);
          const c = toScreen(v.vp, (b[0] + b[2]) / 2, (b[1] + b[3]) / 2);
          return inside(c[0], c[1]);
        });
        this.chooseAll(v, found);
      },
      cancel: () => node.remove(),
    };
  }

  /** Ctrl+drag in Pan draws a box and selects everything inside it. */
  private startMarquee(e: PointerEvent, v: PageView, add = false) {
    e.preventDefault();
    window.getSelection()?.removeAllRanges();
    const [sx, sy] = this.local(v, e);
    const node = s('rect', { class: 'rubber', x: sx, y: sy, width: 0, height: 0 });
    v.selG.append(node);
    let end: [number, number] = [sx, sy];
    this.gesture = {
      move: m => {
        end = this.local(v, m);
        node.setAttribute('x', String(Math.min(sx, end[0])));
        node.setAttribute('y', String(Math.min(sy, end[1])));
        node.setAttribute('width', String(Math.abs(end[0] - sx)));
        node.setAttribute('height', String(Math.abs(end[1] - sy)));
      },
      up: () => {
        node.remove();
        const x0 = Math.min(sx, end[0]), x1 = Math.max(sx, end[0]), y0 = Math.min(sy, end[1]), y1 = Math.max(sy, end[1]);
        const inside = v.page.annots.filter(a => {
          if (!canPick(a)) return false;
          const b = annotBounds(a);
          const p0 = toScreen(v.vp, b[0], b[1]), p1 = toScreen(v.vp, b[2], b[3]);
          return Math.min(p0[0], p1[0]) < x1 && Math.max(p0[0], p1[0]) > x0 && Math.min(p0[1], p1[1]) < y1 && Math.max(p0[1], p1[1]) > y0;
        });
        this.chooseAll(v, inside, add);
      },
      cancel: () => node.remove(),
    };
  }

  /**
   * Drags a corner or side of everything chosen. Pictures and several objects keep their proportions, which
   * Shift turns around. The sides being dragged are pulled into line, and Ctrl leaves them free.
   */
  private startResize(e: PointerEvent, v: PageView, handle: SVGElement) {
    const annots = this.movable()?.annots;
    if (!annots) return;
    const one = annots.length === 1 ? annots[0] : null, ids = annots.map(a => a.id);
    // What is turned is scaled along its own sides, and the side or corner across from the handle stays where it is.
    const own = annots.map(ownCopy), frame = frameOf(v.page, own), turned = frame.angle !== 0;
    const from = turned ? frame.box : boundsOf(own), start = this.pdfAt(v, e), least = 4 / this.viewer.scale;
    // Which sides move in page terms, worked out from the screen, so a turned page is fine.
    const zero = toPdf(v.vp, 0, 0), out = toPdf(v.vp, +handle.getAttribute('data-fx')! * 2 - 1, +handle.getAttribute('data-fy')! * 2 - 1);
    const sign = (d: number) => Math.sign(Math.round(d * this.viewer.scale)) as Side['x'];
    const side: Side = { x: sign(out[0] - zero[0]), y: sign(out[1] - zero[1]) };
    const keep = !one || one.kind === 'image' || one.kind === 'stamp' || one.kind === 'math' || !!one.media;
    // The sides of a turned object are not level, so its box has nothing to line up.
    const t = (-frame.angle * Math.PI) / 180, cos = Math.cos(t), sin = Math.sin(t), scale = one ? stretched : resized;
    let others: Rect[] | null = null, edits: Edit[] = [];
    this.gesture = {
      move: m => {
        const p = this.pdfAt(v, m), dx = p[0] - start[0], dy = p[1] - start[1];
        others ??= turned ? [] : this.around(v, ids);
        const at = snapSize(from, side, dx * cos - dy * sin, dx * sin + dy * cos, others, turned ? 0 : this.reach(m), least, keep !== m.shiftKey);
        edits = annots.map(before => ({ before, after: turned ? inFrame(before, frame, at.box, scale) : scale(before, from, at.box) }));
        this.show(v, edits, guideNodes(at.guides, v.vp));
      },
      up: () => {
        if (!edits.some(x => x.after.markdown)) { this.commit(v, edits, 'Resize'); return; }
        // A new width changes how tall a note needs to be.
        this.track(Promise.all(edits.map(async x => (x.after.markdown ? { ...x, after: await fitMarkdown(x.after) } : x)))
          .then(done => this.commit(v, done, 'Resize')).catch(err => reportError('Resizing', err)));
      },
      cancel: () => this.viewer.drawAnnots(v),
    };
  }

  /**
   * Turns everything chosen around its middle, to any angle. Only Shift goes in steps of 15°. Arrows held by
   * what is turned follow.
   */
  private startTurn(e: PointerEvent, v: PageView) {
    const annots = this.movable()?.annots;
    if (!annots) return;
    const { angle, cx, cy } = frameOf(v.page, annots.map(ownCopy)), mid = toScreen(v.vp, cx, cy), first = this.local(v, e), start = wholeTurn(-angle);
    const way = ([x, y]: Point) => (Math.atan2(y - mid[1], x - mid[0]) * 180) / Math.PI;
    let edits: Edit[] = [], moving = false;
    this.gesture = {
      move: m => {
        const at = this.local(v, m);
        if (!moving && Math.hypot(at[0] - first[0], at[1] - first[1]) < 3) return;
        moving = true;
        const to = turnedTo(start + way(at) - way(first), m.shiftKey), by = wholeTurn(start - to);
        edits = by ? annots.map(before => ({ before, after: turnObject(before, by, cx, cy) })) : [];
        this.show(v, edits, turnNodes(mid, at, to));
      },
      up: () => { if (moving) this.commit(v, edits, 'Turn'); },
      cancel: () => this.viewer.drawAnnots(v),
    };
  }

  /** Drags the middle of a line or arrow to bend it. Shift snaps it back to straight. */
  private startBendDrag(e: PointerEvent, v: PageView) {
    const a = this.viewer.selectedAnnot()?.annot;
    if (a?.pts?.length !== 4 || !canPick(a)) return;
    let live = a;
    this.gesture = {
      move: m => {
        const [x, y] = this.pdfAt(v, m);
        const p = a.pts!;
        const mid = [(p[0] + p[2]) / 2, (p[1] + p[3]) / 2];
        // Close to the straight line, or with Shift, it snaps straight.
        const straight = m.shiftKey || Math.hypot(x - mid[0], y - mid[1]) * this.viewer.scale < 5;
        const next: Annot = { ...ownCopy(a) };
        if (straight) delete next.bend; else next.bend = bendThrough(a, x, y);
        next.rect = pointsBounds([...p, ...(next.bend ?? [])]);
        live = next;
        this.show(v, [{ before: a, after: live }], []);
      },
      up: () => { if (live !== a) this.commit(v, [{ before: a, after: live }], live.bend ? 'Bend line' : 'Straighten line'); },
      cancel: () => this.viewer.drawAnnots(v),
    };
  }

  /**
   * Drags one end or point of a line, arrow or distance, while the rest stays put. The end of an arrow holds
   * on to a shape it is brought to, and lets go when it is dragged away.
   */
  private startPointDrag(e: PointerEvent, v: PageView, index: number) {
    const a = this.viewer.selectedAnnot()?.annot;
    if (!a?.pts || a.pts.length < 4 || index * 2 + 1 >= a.pts.length || !canPick(a)) return;
    const own = ownCopy(a), last = a.pts.length / 2 - 1, two = last === 1, next = index ? index - 1 : 1;
    const point = (i: number): Point => [a.pts![i * 2], a.pts![i * 2 + 1]], from = point(next), was = point(index);
    const end: End | null = !canHold(a) ? null : index === 0 ? 'start' : index === last ? 'end' : null;
    // Both ends on one shape would leave no arrow to see.
    const far = end && a.binds?.[end === 'start' ? 'end' : 'start']?.id;
    const line = { from, others: a.kind === 'measure' ? [] : this.around(v, [a.id]), holds: !!end && connects(a), skip: far ? [a.id, far] : [a.id] };
    let live = a;
    this.gesture = {
      move: m => {
        const { p, hold, marks } = this.aim(v, m, line), pts = [...a.pts!];
        pts[index * 2] = p[0]; pts[index * 2 + 1] = p[1];
        live = { ...own, pts, rect: pointsBounds(pts) };
        if (own.bend && two) live.bend = carried(own.bend, from, was, p);
        if (end && (hold || a.binds?.[end])) {
          const kept = a.binds?.[end];
          live = connect(v.page.annots, live, end, hold?.shape ?? null, hold?.x, hold?.y, kept && kept.id === hold?.shape.id ? kept.gap : undefined);
        }
        // A distance shows its new length, unless its comment was written by hand.
        if (a.kind === 'measure' && (a.contents ?? '') === measureLabel(a)) live.contents = measureLabel(live);
        this.show(v, [{ before: a, after: live }], marks);
      },
      up: () => {
        const p = live.pts!;
        if (live === a || (two && Math.hypot(p[2] - p[0], p[3] - p[1]) * this.viewer.scale < 4)) this.viewer.drawAnnots(v);
        else this.commit(v, [{ before: a, after: live }], two ? 'Move line end' : 'Move point');
      },
      cancel: () => this.viewer.drawAnnots(v),
    };
  }

  /** Makes a curved line straight again, from a double-click on its bend handle. */
  straighten(v: PageView) {
    const a = this.viewer.selectedAnnot()?.annot;
    if (!a?.bend || !canPick(a)) return;
    const { bend: _b, ...rest } = ownCopy(a);
    this.commit(v, [{ before: a, after: { ...rest, rect: pointsBounds(rest.pts ?? []) } }], 'Straighten line');
  }

  // ---- Text markup ----

  private downMarkup(e: PointerEvent, v: PageView) {
    const target = e.target as Element, words = this.wordsAt(e, v);
    if (words) { this.startWords(e, v, words); return; }
    // Dragging over text selects it natively. Dragging on a scan draws a box instead.
    if (target.closest('.textLayer span')) return;
    const has = v.textHost.querySelector('span');
    if (has) return;
    this.startBox(e, v);
  }

  /** Marks the selected text with any kind, from the quick bar over a selection. */
  markSelection(kind: Tool) {
    // The current tool is left alone: switching it for a moment made the page redraw its bars as if
    // that tool had been chosen, and its colour bar then stayed on screen.
    this.finishMarkup(kind);
  }

  private finishMarkup(kind: Tool = this.tool) {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount || !this.viewer.session) return;
    const root = boxOfWords(sel.anchorNode);
    if (root) { this.markWords(root, sel, kind); return; }
    const made = this.quadsOf([...sel.getRangeAt(0).getClientRects()]);
    const text = sel.toString().trim();
    sel.removeAllRanges();
    for (const [v, quads] of made) this.addMarkup(v, quads, text, kind);
  }

  /**
   * Marks selected words of a text box. The mark becomes part of the text, so it stays on its words whatever happens
   * to the box. A box that cannot be changed any more gets it on top, as the page does.
   */
  private markWords(root: HTMLElement, sel: Selection, kind: Tool) {
    const v = [...this.viewer.views.values()].find(x => x.annotsG.contains(root)), range = sel.getRangeAt(0);
    const a = v?.page.annots.find(x => x.id === root.closest('[data-id]')?.getAttribute('data-id')), letters = lettersChosen(root, range);
    if (!v || !a || !letters) return;
    if (kind !== 'redact' && canPick(a)) {
      const { color, opacity } = this.style(kind), marks = setMark(a.marks, { kind: kind as MarkKind, ...letters, color, opacity });
      sel.removeAllRanges();
      this.viewer.session!.replaceAnnot(v.page, a, { ...ownCopy(a), marks }, 'Mark text');
      return;
    }
    // Lines are measured with the box put upright, and turned with it afterwards.
    const frame = root.closest('foreignObject')!.parentElement!, was = frame.getAttribute('transform')!, up = uprightAngle(v.page, 'text');
    frame.setAttribute('transform', frameAt(a, up));
    const quads = this.quadsOf(placesChosen(root, range)).get(v) ?? [];
    frame.setAttribute('transform', was);
    const cx = (a.rect[0] + a.rect[2]) / 2, cy = (a.rect[1] + a.rect[3]) / 2, by = (a.angle ?? 0) - up, text = sel.toString().trim();
    sel.removeAllRanges();
    if (quads.length) this.addMarkup(v, by ? quads.map(q => [0, 2, 4, 6].flatMap(i => turn(q[i], q[i + 1], cx, cy, by))) : quads, text, kind);
  }

  /** The lines that places in the window make on each page. */
  private quadsOf(places: DOMRect[]): Map<PageView, number[][]> {
    const rects = places.filter(r => r.width > 1 && r.height > 1), made = new Map<PageView, number[][]>();
    for (const v of this.viewer.views.values()) {
      const box = v.el.getBoundingClientRect();
      const lines: { x0: number; x1: number; y0: number; y1: number }[] = [];
      for (const r of rects) {
        const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
        if (cx < box.left || cx > box.right || cy < box.top || cy > box.bottom) continue;
        const x0 = r.left - box.left, x1 = r.right - box.left, y0 = r.top - box.top, y1 = r.bottom - box.top;
        const same = lines.find(l => Math.abs((l.y0 + l.y1) / 2 - (y0 + y1) / 2) < (y1 - y0) * 0.5);
        if (same) {
          same.x0 = Math.min(same.x0, x0); same.x1 = Math.max(same.x1, x1);
          same.y0 = Math.min(same.y0, y0); same.y1 = Math.max(same.y1, y1);
        } else lines.push({ x0, x1, y0, y1 });
      }
      if (lines.length) made.set(v, lines.map(l => this.quad(v, l.x0, l.y0, l.x1, l.y1)));
    }
    return made;
  }

  private quad(v: PageView, x0: number, y0: number, x1: number, y1: number): number[] {
    return [...toPdf(v.vp, x0, y0), ...toPdf(v.vp, x1, y0), ...toPdf(v.vp, x0, y1), ...toPdf(v.vp, x1, y1)];
  }

  private addMarkup(v: PageView, quads: number[][], text: string, kind: Tool) {
    if (kind === 'redact') {
      // A redaction covers each line separately.
      const annots = quads.map(q => {
        const r = this.base('redact', 'redact');
        r.rect = quadsBounds([q]);
        r.width = 0;
        r.opacity = 1;
        return r;
      });
      this.viewer.session!.addAnnots(v.page, annots, 'Mark for redaction');
      return;
    }
    const a = this.base(kind as Kind, kind);
    a.quads = quads;
    a.rect = quadsBounds(quads);
    if (text) a.contents = text;
    this.add(v, a, 'Mark text');
  }

  // ---- Ink ----

  private startInk(e: PointerEvent, v: PageView, t: Tool = this.tool) {
    e.preventDefault();
    const st = this.style(t);
    const smoothing = getSettings().pen.smoothing;
    const pts: number[] = [...this.pdfAt(v, e)];
    const start: [number, number] = [pts[0], pts[1]];
    const node = s('path', { class: t === 'marker' ? 'highlighter' : null, fill: 'none', stroke: st.color, 'stroke-width': st.width, opacity: st.opacity, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
    v.annotsG.append(node);
    let raf = 0;
    const redraw = () => { raf = 0; node.setAttribute('d', segsToSvg(smoothPath(pts))); };
    this.gesture = {
      move: m => {
        if (m.shiftKey) {
          // Shift draws a straight line from where the stroke began.
          const p = this.pdfAt(v, m);
          pts.length = 0;
          pts.push(start[0], start[1], p[0], p[1]);
        } else {
          const list = m.getCoalescedEvents?.() ?? [m];
          const { left, top } = v.el.getBoundingClientRect();
          for (const ev of (list.length ? list : [m])) {
            const [x, y] = toPdf(v.vp, ev.clientX - left, ev.clientY - top);
            const dx = x - pts[pts.length - 2], dy = y - pts[pts.length - 1];
            if (dx * dx + dy * dy > 0.04) pts.push(x, y);
          }
        }
        if (!raf) raf = requestAnimationFrame(redraw);
      },
      up: () => {
        cancelAnimationFrame(raf);
        node.remove();
        const a = this.base('ink', t);
        if (t === 'marker') a.marker = true;
        const path = simplify(smoothing === 'strong' ? average(pts) : pts, smoothing === 'off' ? 0.06 : smoothing === 'strong' ? 0.45 : 0.25);
        a.paths = [path];
        a.rect = pointsBounds(path, st.width / 2);
        this.add(v, a, 'Draw');
      },
      cancel: () => { cancelAnimationFrame(raf); node.remove(); },
    };
  }

  private startEraser(e: PointerEvent, v: PageView) {
    e.preventDefault();
    const session = this.viewer.session!, before = [...v.page.annots], mode = getSettings().eraserMode;
    const tempBefore = session.temporaryInk.get(v.page.id);
    let previous = this.pdfAt(v, e), changed = false;
    let drawn = new Map(v.page.annots.map(a => [a.id, a]));
    const r = Math.max(1, getSettings().eraserSize / 2) / this.viewer.scale;
    const erase = (list: Annot[], x: number, y: number) => list.flatMap(a => {
      if (a.kind !== 'ink' || !a.paths || !canPick(a)) return [a];
      const radius = r + a.width / 2, b = a.rect;
      if (x < b[0] - radius || x > b[2] + radius || y < b[1] - radius || y > b[3] + radius) return [a];
      const paths = a.paths.flatMap(p => erasePath(p, x, y, r + a.width / 2));
      if (paths.length === a.paths.length && paths.every((p, i) => p === a.paths![i])) return [a];
      if (mode === 'stroke' || !paths.length) return [];
      return [{ ...ownCopy(a), paths, rect: pointsBounds(paths.flat(), a.width / 2) }];
    });
    const hit = (m: { clientX: number; clientY: number }) => {
      let redrawn = false, tempChanged = false;
      const p = this.pdfAt(v, m), steps = Math.max(1, Math.ceil(Math.hypot(p[0] - previous[0], p[1] - previous[1]) / (r / 2)));
      for (let i = 1; i <= steps; i++) {
        const x = previous[0] + (p[0] - previous[0]) * i / steps, y = previous[1] + (p[1] - previous[1]) * i / steps;
        const next = erase(v.page.annots, x, y);
        if (next.length !== v.page.annots.length || next.some((a, j) => a !== v.page.annots[j])) { v.page.annots = next; changed = redrawn = true; }
        const temp = session.temporaryInk.get(v.page.id);
        if (temp) { const next = erase(temp, x, y); if (next.length !== temp.length || next.some((a, i) => a !== temp[i])) { session.temporaryInk.set(v.page.id, next); tempChanged = true; } }
      }
      previous = p;
      if (redrawn) {
        session.previewErasedInk(v.page, before, v.page.annots);
        // Busy pages: keep the drawings of untouched strokes and only rebuild the ones that were cut.
        const old = new Map<string, Element>();
        for (const node of Array.from(v.annotsG.children)) { const id = node.getAttribute('data-id'); if (id) old.set(id, node); }
        v.annotsG.replaceChildren(...paintOrder(v.page.annots).filter(a => !a.hidden).map(a =>(drawn.get(a.id) === a && old.get(a.id)) || annotNode(a)));
        drawn = new Map(v.page.annots.map(a => [a.id, a]));
        this.viewer.drawSelection(v);
      }
      if (tempChanged) this.viewer.drawTemporaryInk();
    };
    hit(e);
    this.gesture = { move: hit, up: m => { hit(m); if (changed) session.eraseInk(v.page, before, v.page.annots); }, cancel: () => { session.previewErasedInk(v.page, before, before); v.page.annots = before; if (tempBefore) session.temporaryInk.set(v.page.id, tempBefore); else session.temporaryInk.delete(v.page.id); this.viewer.drawAnnots(v); this.viewer.drawTemporaryInk(); } };
  }

  private startTemporaryInk(e: PointerEvent, v: PageView) {
    e.preventDefault();
    const session = this.viewer.session!, stroke = this.base('ink', 'temporary-ink');
    stroke.paths = [[...this.pdfAt(v, e)]];
    this.viewer.temporaryPreview = { pageId: v.page.id, stroke };
    let frame = 0;
    const draw = () => { frame = 0; this.viewer.drawTemporaryInk(); };
    const finish = () => { cancelAnimationFrame(frame); this.viewer.temporaryPreview = null; this.viewer.drawTemporaryInk(); };
    this.viewer.drawTemporaryInk();
    this.gesture = {
      move: m => { for (const ev of m.getCoalescedEvents?.().length ? m.getCoalescedEvents() : [m]) stroke.paths![0].push(...this.pdfAt(v, ev)); if (!frame) frame = requestAnimationFrame(draw); },
      up: () => { stroke.paths = [simplify(stroke.paths![0], 0.25 / this.viewer.scale)]; stroke.rect = pointsBounds(stroke.paths[0],stroke.width/2); session.temporaryInk.set(v.page.id, [...(session.temporaryInk.get(v.page.id) ?? []), stroke]); finish(); },
      cancel: finish,
    };
  }

  // ---- Boxes ----

  private startBox(e: PointerEvent, v: PageView) {
    e.preventDefault();
    const t = this.tool, shape = SHAPES.has(t) ? this.base(t as Kind, t) : null;
    // Shapes and form fields line up with what is there. Other boxes, such as a snip, go exactly where they are drawn.
    const line = { others: shape || t.startsWith('field-') ? this.around(v) : [], holds: false };
    const corner = (m: PointerEvent): Point => {
      if (!line.others.length) return this.local(v, m);
      const { p, marks } = this.aim(v, m, line);
      v.marksG.replaceChildren(...marks);
      return toScreen(v.vp, p[0], p[1]);
    };
    const [sx, sy] = corner(e);
    let node: SVGElement = shape ? s('g') : s('rect', { class: 'rubber', x: sx, y: sy, width: 0, height: 0 });
    (shape ? v.annotsG : v.selG).append(node);
    const done = () => { node.remove(); v.marksG.replaceChildren(); };
    let end: Point = [sx, sy];
    this.gesture = {
      move: m => {
        end = corner(m);
        if (shape) {
          if (m.shiftKey) {
            // Shift draws a square, a circle or an even diamond.
            const dx = end[0] - sx, dy = end[1] - sy, d = Math.max(Math.abs(dx), Math.abs(dy));
            end = [sx + (dx < 0 ? -d : d), sy + (dy < 0 ? -d : d)];
            v.marksG.replaceChildren();
          }
          const next = annotNode({ ...shape, rect: pointsBounds([...toPdf(v.vp, sx, sy), ...toPdf(v.vp, end[0], end[1])]) });
          node.replaceWith(next);
          node = next;
          return;
        }
        node.setAttribute('x', String(Math.min(sx, end[0])));
        node.setAttribute('y', String(Math.min(sy, end[1])));
        node.setAttribute('width', String(Math.abs(end[0] - sx)));
        node.setAttribute('height', String(Math.abs(end[1] - sy)));
      },
      up: () => {
        done();
        if (Math.abs(end[0] - sx) < 4 || Math.abs(end[1] - sy) < 4) return;
        void this.finishBox(v, sx, sy, end[0], end[1]);
      },
      cancel: done,
    };
  }

  private async finishBox(v: PageView, sx: number, sy: number, ex: number, ey: number) {
    const p0 = toPdf(v.vp, sx, sy), p1 = toPdf(v.vp, ex, ey);
    const rect = pointsBounds([p0[0], p0[1], p1[0], p1[1]]);
    const t = this.tool;

    if (MARKUP.has(t)) { this.addMarkup(v, [this.quad(v, sx, sy, ex, ey)], '', t); return; }
    if (t === 'snip') { this.hooks.snip?.(v.page, rect); this.setTool(REST_TOOL); return; }
    if (t === 'read-picture') { this.setTool(REST_TOOL); this.hooks.readPicture?.(v.page, rect); return; }
    if (t === 'crop') { this.hooks.crop?.(v.page, rect); this.setTool(REST_TOOL); return; }
    if (t === 'cert-box') { this.setTool(REST_TOOL); this.hooks.certBox?.(v.page, rect); return; }
    if (t === 'crop-image') {
      const b = v.el.getBoundingClientRect();
      this.hooks.cropImage?.(v, { x0: Math.min(sx, ex), y0: Math.min(sy, ey), x1: Math.max(sx, ex), y1: Math.max(sy, ey) }, b);
      this.setTool(REST_TOOL);
      return;
    }

    if (t === 'link') {
      const url = await this.hooks.askLink?.();
      if (!url) return;
      const a = this.base('link', t);
      a.rect = rect; a.url = url;
      this.add(v, a, 'Add link');
      this.afterCreate(v, a);
      return;
    }
    if (t.startsWith('field-')) {
      const type = t.slice(6) as NonNullable<Annot['field']>['type'];
      const info = await this.hooks.askFieldName?.(type);
      if (!info) return;
      const a = this.base('rect', t);
      a.rect = rect;
      a.color = '#0b57d0';
      a.field = { type, name: info.name, options: info.options, ...(type === 'button' ? { label: info.label, action: info.action } : {}) };
      this.add(v, a, 'Add form field');
      this.afterCreate(v, a);
      return;
    }
    const a = this.base(t as Kind, t);
    a.rect = rect;
    if (t === 'whiteout') { a.fill = '#ffffff'; a.width = 0; a.burn = true; a.opacity = 1; }
    if (t === 'redact') { a.width = 0; a.opacity = 1; }
    this.add(v, a, t === 'redact' ? 'Mark for redaction' : 'Add shape');
    this.afterCreate(v, a);
  }

  /** What a line tool makes: the kind, and whether it is curved or has two heads. */
  private lineKind(t: Tool): Pick<Annot, 'kind'> & Partial<Pick<Annot, 'heads' | 'smooth'>> {
    switch (t) {
      case 'distance': return { kind: 'measure' };
      case 'curve': return { kind: 'line' };
      case 'curve-arrow': return { kind: 'arrow' };
      case 'double-arrow': return { kind: 'arrow', heads: 'both' };
      case 'control-arrow': return { kind: 'polyline', smooth: true, heads: 'end' };
      default: return { kind: t as Kind };
    }
  }

  private startLine(e: PointerEvent, v: PageView) {
    e.preventDefault();
    const t = this.tool;
    const st = this.style(t);
    const { annots } = v.page, line = { others: t === 'distance' ? [] : this.around(v), holds: HEADED.has(t) };
    const first = this.aim(v, e, line), start = first.p;
    // The preview is the real thing, arrowheads, dashes and curve included, and held by the shapes it goes to.
    const preview = (end: Point, hold: typeof first.hold): Annot => {
      let a: Annot = { ...this.base('line', t), ...this.lineKind(t), pts: [start[0], start[1], end[0], end[1]] };
      if (CURVED.has(t)) a.bend = defaultBend(start[0], start[1], end[0], end[1]);
      a.rect = pointsBounds(a.pts!);
      if (first.hold) a = connect(annots, a, 'start', first.hold.shape, start[0], start[1]);
      if (hold) a = connect(annots, a, 'end', hold.shape, end[0], end[1]);
      return a;
    };
    let node: SVGElement = s('g');
    v.annotsG.append(node);
    v.marksG.replaceChildren(...first.marks);
    const done = () => { node.remove(); v.marksG.replaceChildren(); };
    let end = start, held: typeof first.hold = null;
    this.gesture = {
      move: m => {
        const at = this.aim(v, m, { ...line, from: start, skip: first.hold ? [first.hold.shape.id] : [] });
        end = at.p; held = at.hold;
        v.marksG.replaceChildren(...(first.hold ? first.marks : []), ...at.marks);
        const next = t === 'distance'
          ? s('path', { fill: 'none', stroke: st.color, 'stroke-width': st.width, d: `M${start[0]} ${start[1]}L${end[0]} ${end[1]}` })
          : annotNode(preview(end, held));
        node.replaceWith(next);
        node = next;
      },
      up: () => {
        done();
        if (Math.hypot(end[0] - start[0], end[1] - start[1]) * this.viewer.scale < 4) return;
        const a = t === 'distance' ? { ...this.base('measure', t), pts: [start[0], start[1], end[0], end[1]] } as Annot : preview(end, held);
        if (t === 'distance') { a.rect = pointsBounds(a.pts!); this.applyMeasure(a, 'distance'); }
        this.add(v, a, t === 'distance' ? 'Measure' : CURVED.has(t) ? 'Add curve' : 'Add line');
        this.afterCreate(v, a);
      },
      cancel: done,
    };
  }

  private applyMeasure(a: Annot, type: NonNullable<Annot['measureType']>) {
    const m = this.hooks.measure?.() ?? { unit: 'in', scale: 1 / 72 };
    a.measureType = type;
    a.measureUnit = m.unit;
    a.measureScale = m.scale;
    a.contents = measureLabel(a);
  }

  private clickShape(e: PointerEvent, v: PageView) {
    e.preventDefault();
    const p = this.pdfAt(v, e);
    const st = this.style();
    const t = this.tool;
    if (!this.clickPts || this.clickPts.v !== v) {
      this.cancel();
      const node = s('path', { fill: 'none', stroke: st.color, 'stroke-width': st.width });
      v.annotsG.append(node);
      const record: NonNullable<Tools['clickPts']> = { v, pts: [p[0], p[1]], node };
      this.clickPts = record;
      const onMove = (m: PointerEvent) => {
        if (this.clickPts !== record) { record.shown?.remove(); window.removeEventListener('pointermove', onMove); return; }
        const q = this.pdfAt(v, m);
        const all = record.pts;
        if (t === 'control-arrow') {
          // The control arrow shows its smooth curve and head through every point so far.
          const pts = [...all, q[0], q[1]];
          const a: Annot = { ...this.base('polyline', t), ...this.lineKind(t), pts, rect: pointsBounds(pts) };
          const next = annotNode(a);
          if (record.shown) record.shown.replaceWith(next); else node.after(next);
          record.shown = next;
          return;
        }
        let d = '';
        for (let i = 0; i + 1 < all.length; i += 2) d += `${i ? 'L' : 'M'}${all[i]} ${all[i + 1]}`;
        node.setAttribute('d', `${d}L${q[0]} ${q[1]}`);
      };
      window.addEventListener('pointermove', onMove);
      return;
    }
    const c = this.clickPts.pts;
    // Clicking near the first point closes the shape.
    if (c.length >= 6 && Math.hypot(p[0] - c[0], p[1] - c[1]) * this.viewer.scale < 10) { this.endClickShape(); return; }
    c.push(p[0], p[1]);
  }

  private endClickShape() {
    const c = this.clickPts;
    if (!c) return;
    this.clickPts = null;
    c.node.remove();
    c.shown?.remove();
    const min = this.tool === 'polyline' || this.tool === 'perimeter' || this.tool === 'control-arrow' ? 4 : 6;
    // A double-click adds the same point twice; that repeat is not a real point.
    const pts = [...c.pts];
    while (pts.length >= 4 && Math.hypot(pts[pts.length - 2] - pts[pts.length - 4], pts[pts.length - 1] - pts[pts.length - 3]) * this.viewer.scale < 3) pts.splice(-2, 2);
    c.pts = pts;
    if (c.pts.length < min) return;
    const t = this.tool;
    const isMeasure = t === 'perimeter' || t === 'area';
    let a: Annot = { ...this.base(isMeasure ? 'measure' : (t as Kind), t), ...(isMeasure ? {} : this.lineKind(t)) };
    a.pts = c.pts;
    a.rect = pointsBounds(a.pts);
    if (isMeasure) this.applyMeasure(a, t);
    // Ctrl leaves the ends exactly where they were put, as it does while drawing any other line.
    if (HEADED.has(t) && !this.rapid) for (const end of ['start', 'end'] as const) {
      const i = end === 'start' ? 0 : pts.length - 2, hold = holdAt(c.v.page.annots, pts[i], pts[i + 1], HOLD_REACH / this.viewer.scale, a.binds?.start ? [a.binds.start.id] : []);
      if (hold) a = connect(c.v.page.annots, a, end, hold.shape, hold.x, hold.y);
    }
    this.add(c.v, a, isMeasure ? 'Measure' : 'Add shape');
    this.afterCreate(c.v, a);
  }

  private dbl(e: MouseEvent) {
    if (MULTI_CLICK.has(this.tool)) { this.endClickShape(); return; }
    if (!isReadingTool(this.tool)) return;
    const v = this.viewAt(e);
    if (v && (e.target as Element).closest('[data-bend]')) { this.straighten(v); return; }
    if (v && (e.target as Element).closest('[data-turn]')) { this.straightenUp(); return; }
    const node = v ? this.annotNodeAt(e, v) : null;
    const fixed = v && !node ? this.wordsAt(e, v) : null, at = fixed && caretNear(fixed.root, e.clientX, e.clientY), word = at && wordAround(at);
    if (fixed && word) {
      // As on the page itself, where a double-click selects a word.
      this.pickWordsOf(fixed.root);
      window.getSelection()?.setBaseAndExtent(at.node, word.from, at.node, word.to);
    }
    if (!v || !node) return;
    const a = v.page.annots.find(x => x.id === node.getAttribute('data-id'));
    if (!a) return;
    // On a chosen group, a double-click goes into it rather than opening one of its parts.
    const had = this.viewer.selectedAnnots(), inner = had?.page === v.page ? stepInto(v.page.annots, had.annots, a) : null;
    if (inner) { this.viewer.choose(v.page.id, inner.map(x => x.id)); this.hooks.onSelection?.(); return; }
    if (a.kind === 'highlight' && getSettings().lookup) return;
    if (a.kind === 'attachment') this.hooks.openAttachment?.(a);
    else if (a.field?.type === 'button') this.hooks.editButton?.(v, a);
    else if (a.kind === 'math') this.hooks.editEquation?.(v, a);
    else if (a.kind === 'text' || a.kind === 'callout') this.openEditor(v, a, false);
    else if (a.kind === 'note' || a.kind !== 'image') this.openCommentEditor(v, a);
  }

  // ---- Text boxes ----

  private placeText(e: PointerEvent, v: PageView) {
    e.preventDefault();
    const [x, y] = this.local(v, e);
    const st = this.style();
    const box = placeBox(v.page, x / this.viewer.scale, y / this.viewer.scale, x / this.viewer.scale + 200, y / this.viewer.scale + st.fontSize * 1.8);
    const a = this.base('text', 'text');
    a.rect = box.rect; a.angle = box.angle; a.text = ''; a.textColor = st.color; a.width = 0;
    this.openEditor(v, a, true);
  }

  /** A box for Markdown. You type the marks, and it turns into formatted notes when you click away. */
  private placeMarkdown(e: PointerEvent, v: PageView) {
    e.preventDefault();
    const [x, y] = this.local(v, e);
    const k = this.viewer.scale;
    const box = placeBox(v.page, x / k, y / k, x / k + 300, y / k + 120);
    const a = this.base('text', 'markdown');
    a.rect = box.rect; a.angle = box.angle; a.text = ''; a.textColor = '#111111'; a.width = 0; a.fill = null; a.opacity = 1;
    a.markdown = true;
    a.mdTheme = this.hooks.mdTheme?.();
    this.openEditor(v, a, true);
  }

  private placeCallout(e: PointerEvent, v: PageView) {
    e.preventDefault();
    const tip = this.pdfAt(v, e);
    const [x, y] = this.local(v, e);
    const k = this.viewer.scale;
    const box = placeBox(v.page, x / k + 34, y / k - 60, x / k + 214, y / k - 20);
    const a = this.base('callout', 'callout');
    a.rect = box.rect; a.angle = box.angle; a.pts = [tip[0], tip[1]]; a.text = ''; a.textColor = '#111111';
    this.openEditor(v, a, true);
  }

  private placeNote(e: PointerEvent, v: PageView) {
    e.preventDefault();
    const [x, y] = this.pdfAt(v, e);
    const a = this.base('note', 'note');
    a.rect = noteRect(x, y);
    a.fill = a.color;
    this.add(v, a, 'Add note');
    this.afterCreate(v, a);
    this.openCommentEditor(v, a);
  }

  /** The file was chosen or recorded before the click, so this is only about where it goes. */
  private placeAttachment(e: PointerEvent, v: PageView) {
    e.preventDefault();
    const file = this.hooks.attachmentAsset?.();
    if (!file) return;
    const [x, y] = this.pdfAt(v, e);
    const a = this.base('attachment', 'note');
    a.rect = [x - 10, y - 12, x + 10, y + 12];
    a.attachment = file;
    a.contents = file.name;
    a.opacity = 1;
    a.width = 0.75;
    a.color = file.video ? '#ffd3dc' : file.voice ? '#c9e4ff' : '#ffe066';
    this.add(v, a, file.video ? 'Add video note' : file.voice ? 'Add voice note' : 'Attach file');
    this.afterCreate(v, a);
  }

  private placeStamp(e: PointerEvent, v: PageView) {
    e.preventDefault();
    const [x, y] = this.local(v, e);
    const k = this.viewer.scale;
    const label = this.hooks.stampLabel?.() ?? 'APPROVED';
    const w = Math.max(110, label.length * 13), ht = 38;
    const box = placeBox(v.page, x / k - w / 2, y / k - ht / 2, x / k + w / 2, y / k + ht / 2);
    const a = this.base('stamp', 'stamp');
    a.rect = box.rect; a.angle = box.angle; a.text = label; a.contents = label;
    this.add(v, a, 'Add stamp');
    this.afterCreate(v, a);
  }

  private placeSignature(e: PointerEvent, v: PageView) {
    e.preventDefault();
    const asset = this.hooks.signatureAsset?.();
    if (!asset) return;
    const [x, y] = this.local(v, e);
    const k = this.viewer.scale;
    const w = 170, ht = (w * asset.height) / (asset.width || 1);
    const box = placeBox(v.page, x / k - w / 2, y / k - ht / 2, x / k + w / 2, y / k + ht / 2);
    const a = this.base('image', 'signature');
    a.rect = box.rect; a.angle = box.angle; a.image = asset; a.opacity = 1; a.contents = 'Signature';
    this.add(v, a, 'Sign');
    this.afterCreate(v, a);
  }

  // ---- Inline editors ----

  /** Places a text area over the box, at the size the text will have on the page. */
  openEditor(v: PageView, a: Annot, isNew: boolean) {
    this.commitEdit();
    if (a.markdown) { this.openMarkdownEditor(v, a, isNew); return; }
    const editingSession = this.viewer.session!;
    const b = annotBounds({ ...a, pts: undefined, kind: 'text' });
    const p0 = toScreen(v.vp, b[0], b[1]), p1 = toScreen(v.vp, b[2], b[3]);
    const k = this.viewer.scale;
    const left = Math.min(p0[0], p1[0]), top = Math.min(p0[1], p1[1]);
    const ta = h('textarea', {
      class: 'inline-editor', dir: 'auto', value: a.text ?? '', spellcheck: false,
      style: {
        left: `${left}px`, top: `${top}px`,
        width: `${Math.max(60, Math.abs(p1[0] - p0[0]))}px`,
        minHeight: `${Math.max(24, Math.abs(p1[1] - p0[1]))}px`,
        fontSize: `${(a.fontSize ?? 12) * k}px`, color: a.textColor ?? a.color,
        fontWeight: a.bold ? '700' : '400', fontStyle: a.italic ? 'italic' : 'normal',
        fontFamily: a.fontName ? fontCss(a.fontName) : FONT_CSS[a.font ?? 'helvetica'],
        ...(a.align ? { textAlign: a.align } : {}),
      },
    });
    const minimum = Math.max(24, Math.abs(p1[1] - p0[1]));
    const grow = () => {
      const page = v.el.getBoundingClientRect(), visible = this.viewer.scroller.getBoundingClientRect();
      const editorTop = parseFloat(ta.style.top);
      const width = Math.max(1, Math.min(Math.max(60, Math.abs(p1[0] - p0[0])), v.el.clientWidth - 4, visible.width - 16));
      const minLeft = Math.max(2, visible.left - page.left + 8), maxLeft = Math.min(v.el.clientWidth - width - 2, visible.right - page.left - width - 8);
      ta.style.left = `${Math.max(2, Math.min(Math.max(minLeft, left), maxLeft))}px`;
      ta.style.width = `${width}px`;
      ta.style.maxWidth = `${width}px`;
      ta.style.overflowX = 'hidden';
      const room = Math.max(24, Math.min(v.el.clientHeight - editorTop - 2, visible.bottom - page.top - editorTop - 8));
      ta.style.minHeight = `${Math.min(minimum, room)}px`;
      ta.style.maxHeight = `${room}px`;
      ta.style.overflowY = 'auto';
      // Keep the focused editor's height stable while measuring; collapsing it scrolls the caret's ancestors.
      ta.style.height = `${Math.min(room, ta.scrollHeight + 2)}px`;
    };
    ta.addEventListener('input', () => { grow(); editingSession.markDirty(); });
    attachAutocorrect(ta);
    v.el.append(ta);
    grow();
    ta.focus();
    let done = false;
    const commit = (keep = true) => {
      if (done) return;
      done = true;
      const text = ta.value;
      // Measured at its natural height, so lines deleted after growing do not leave a tall box.
      ta.style.height = 'auto';
      const hPt = (ta.scrollHeight + 4) / k;
      ta.remove();
      this.editing = null;
      if (!keep) return;
      if (!text.trim()) {
        if (!isNew) editingSession.removeAnnot(v.page, a);
        return;
      }
      const r = a.rect;
      const newH = Math.max(r[3] - r[1], hPt);
      const updated: Annot = { ...ownCopy(a), text, contents: text, ...marksFor(a, text) };
      if (!a.angle) updated.rect = [r[0], r[3] - newH, r[2], r[3]];
      if (isNew) { editingSession.addAnnots(v.page, [updated], 'Add text'); if (this.viewer.session === editingSession) this.afterCreate(v, updated); }
      else editingSession.replaceAnnot(v.page, a, updated, 'Edit text');
    };
    this.editing = { commit: () => commit(true) };
    ta.addEventListener('keydown', e => {
      e.stopPropagation();
      if (e.key === 'Escape') { e.preventDefault(); commit(true); this.setTool(REST_TOOL); }
      if (e.key === 'Enter' && e.ctrlKey) commit(true);
    });
    ta.addEventListener('blur', () => setTimeout(() => commit(true), 0));
  }

  private openMarkdownEditor(v: PageView, a: Annot, isNew: boolean) {
    const session = this.viewer.session!, page = v.page, k = this.viewer.scale;
    const bounds = annotBounds(a), p0 = toScreen(v.vp, bounds[0], bounds[1]), p1 = toScreen(v.vp, bounds[2], bounds[3]);
    const anchor = { left: Math.min(p0[0],p1[0]), top: Math.min(p0[1],p1[1]) };
    let control: ReturnType<typeof createMarkdownEditor> | undefined, done = false;
    const grow = () => {
      if (!control?.el.isConnected) return;
      const paper = v.el.getBoundingClientRect(), visible = this.viewer.scroller.getBoundingClientRect();
      const width = Math.max(1, Math.min(Math.max(340, Math.abs(p1[0]-p0[0])), visible.width-24, paper.width-16));
      const left = Math.max(8, Math.min(Math.max(visible.left-paper.left+8, anchor.left), visible.right-paper.left-width-12, paper.width-width-8));
      const top = Math.max(visible.top-paper.top+8, Math.min(anchor.top, visible.bottom-paper.top-220));
      Object.assign(control.el.style, { left: `${left}px`, top: `${top}px`, width: `${width}px` });
      control.resize(Math.max(160, visible.bottom-paper.top-top-12));
    };
    const commit = () => {
      if (done || !control) return;
      done = true;
      const rapid = this.rapid;
      const editor = control, { text, mdTheme, fontSize } = editor.value();
      this.viewer.keepStill(() => editor.destroy()); this.editing = null;
      if (!text.trim()) { if (!isNew) session.removeAnnot(page,a); return; }
      const updated: Annot = { ...ownCopy(a), text, contents: text, mdTheme, fontSize, ...marksFor(a, text) };
      this.track((async () => {
        const fitted = await fitMarkdown(updated);
        if (isNew) { session.addAnnots(page,[fitted],'Add Markdown'); if (this.viewer.session === session) this.afterCreate(v,fitted,rapid); return; }
        const now = page.annots.find(note=>note.id === a.id); if (!now) return;
        const next = now === a ? fitted : await fitMarkdown({ ...ownCopy(now), text, contents: text, ...marksFor(now, text), ...(mdTheme !== a.mdTheme ? { mdTheme } : {}), ...(fontSize !== a.fontSize ? {fontSize} : {}) });
        session.replaceAnnot(page,now,next,'Edit Markdown');
      })().catch(error=>reportError('Formatting the note',error)));
    };
    control = createMarkdownEditor({ text: a.text ?? '', theme: a.mdTheme, size: a.fontSize ?? 12, scale: k,
      onInput: () => session.markDirty(), onResize: grow, onDone: back => { commit(); if (back) this.setTool(REST_TOOL); } });
    this.editing = { commit };
    // The formatting bar makes way for the editor's own, and comes back after it.
    const { el } = control;
    this.viewer.keepStill(() => v.el.append(el)); grow(); control.focus();
  }

  openCommentEditor(v: PageView, a: Annot) {
    this.commitEdit();
    const editingSession = this.viewer.session!;
    const b = annotBounds(a);
    const p = toScreen(v.vp, b[2], b[3]);
    const q = toScreen(v.vp, b[0], b[1]);
    const ta = h('textarea', {
      class: 'inline-editor comment', value: a.contents ?? '', placeholder: 'Add a comment…',
      style: { left: `${Math.max(p[0], q[0]) + 6}px`, top: `${Math.min(p[1], q[1])}px` },
    });
    v.el.append(ta);
    const width = Math.max(1, Math.min(220, v.el.clientWidth - 8, this.viewer.scroller.clientWidth - 16));
    ta.style.width = `${width}px`;
    ta.style.left = `${Math.max(2, Math.min(Math.max(p[0],q[0])+6, v.el.clientWidth-width-2))}px`;
    ta.addEventListener('input', () => editingSession.markDirty());
    attachAutocorrect(ta);
    ta.focus();
    let done = false;
    const commit = () => {
      if (done) return;
      done = true;
      const text = ta.value;
      ta.remove();
      this.editing = null;
      if (text !== (a.contents ?? '')) {
        const current = v.page.annots.find(x => x.id === a.id) ?? a;
        editingSession.replaceAnnot(v.page, current, { ...ownCopy(current), contents: text }, 'Edit comment');
      }
    };
    this.editing = { commit };
    ta.addEventListener('keydown', e => {
      e.stopPropagation();
      if (e.key === 'Escape') { e.preventDefault(); commit(); this.setTool(REST_TOOL); }
      else if (e.key === 'Enter' && e.ctrlKey) commit();
    });
    ta.addEventListener('blur', () => setTimeout(commit, 0));
  }

  // ---- Edit existing page text ----

  /**
   * Covers a line of the page's text with its own background and types the new text on top.
   * Fonts cannot always be matched, and the old text stays underneath unless redacted.
   */
  private startEditText(e: PointerEvent, v: PageView) {
    const span = (e.target as Element).closest('.textLayer span') as HTMLElement | null;
    if (!span || !span.textContent?.trim()) return;
    e.preventDefault();
    const box = v.el.getBoundingClientRect();
    const r = span.getBoundingClientRect();
    const x0 = r.left - box.left, y0 = r.top - box.top, x1 = r.right - box.left, y1 = r.bottom - box.top;
    const { bg, fg } = sampleColours(v, x0, y0, x1, y1);
    const k = this.viewer.scale;
    const page = v.page;
    const whiteBox = placeBox(page, x0 / k - 0.5, y0 / k - 0.5, x1 / k + 0.5, y1 / k + 0.5);

    const cover: Annot = {
      ...this.base('whiteout', 'whiteout'), rect: whiteBox.rect, angle: whiteBox.angle, fill: bg, width: 0, opacity: 1, burn: true,
    };
    const textA: Annot = {
      ...this.base('text', 'text'), rect: whiteBox.rect, angle: whiteBox.angle, text: span.textContent ?? '',
      textColor: fg, color: fg, width: 0, fontSize: Math.max(4, (y1 - y0) / k * 0.82), burn: true,
      font: familyOf(span), bold: false, italic: false,
    };
    // Widen the box so a longer replacement fits, and pad it so text lands in the same spot.
    textA.rect = [textA.rect[0] - 4, textA.rect[1] - 2, textA.rect[2] + 40, textA.rect[3] + 2];

    const ta = h('textarea', {
      class: 'inline-editor edit-line', value: textA.text, spellcheck: false,
      style: {
        left: `${Math.max(2, Math.min(x0 - 2, v.el.clientWidth - Math.min(x1-x0+40*k,v.el.clientWidth-4)-2))}px`, top: `${y0 - 2}px`, width: `${Math.max(1, Math.min(x1 - x0 + 40*k, v.el.clientWidth-4))}px`, height: `${y1 - y0 + 6}px`,
        fontSize: `${textA.fontSize! * k}px`, color: fg, background: bg,
      },
    });
    v.el.append(ta);
    ta.focus();
    ta.select();
    const editingSession = this.viewer.session!;
    ta.addEventListener('input', () => editingSession.markDirty());
    let done = false;
    const original = textA.text;
    const commit = (keep = true) => {
      if (done) return;
      done = true;
      const text = ta.value;
      ta.remove();
      this.editing = null;
      if (!keep || text === original) return;
      // Longer new text gets a wider box, so it stays on one line instead of being cut.
      let rect = textA.rect;
      if (!textA.angle) {
        const ctx = document.createElement('canvas').getContext('2d');
        if (ctx) {
          ctx.font = `${textA.fontSize}px ${FONT_CSS[textA.font ?? 'helvetica']}`;
          const need = ctx.measureText(text).width + 10;
          if (need > rect[2] - rect[0]) rect = [rect[0], rect[1], rect[0] + need, rect[3]];
        }
      }
      editingSession.addAnnots(page, [cover, { ...textA, rect, text, contents: text }], 'Edit page text');
    };
    this.editing = { commit: () => commit(true) };
    ta.addEventListener('keydown', ev => {
      ev.stopPropagation();
      if (ev.key === 'Escape') { ev.preventDefault(); commit(true); this.setTool(REST_TOOL); }
      if (ev.key === 'Enter') { ev.preventDefault(); commit(true); }
    });
    ta.addEventListener('blur', () => setTimeout(() => commit(true), 0));
  }

  viewportOf(p: PageRef) { return viewportFor(p, this.viewer.scale); }
}

interface SpanBox { span: HTMLElement; l: number; t: number; r: number; b: number }

/** The page's words, with their boxes measured once relative to the page, so dragging stays light. */
function textSpans(host: HTMLElement): SpanBox[] {
  const page = host.closest('.page')?.getBoundingClientRect();
  if (!page) return [];
  const out: SpanBox[] = [];
  for (const span of host.querySelectorAll<HTMLElement>('span')) {
    if (span.children.length || !span.textContent?.trim()) continue;
    const r = span.getBoundingClientRect();
    if (r.width < 0.5 || r.height < 0.5) continue;
    out.push({ span, l: r.left - page.left, t: r.top - page.top, r: r.right - page.left, b: r.bottom - page.top });
  }
  return out;
}

/**
 * The word nearest a point. Strict: only on the same line and within about two letters' height of
 * it, which is what a press must be to start selecting. Loose: anywhere on the page, for dragging.
 */
function nearestSpan(spans: SpanBox[], page: DOMRect, cx: number, cy: number, loose: boolean): HTMLElement | null {
  const x = cx - page.left, y = cy - page.top;
  let best: HTMLElement | null = null, bestD = Infinity;
  for (const s of spans) {
    const height = s.b - s.t;
    const dy = Math.max(s.t - y, 0, y - s.b);
    const dx = Math.max(s.l - x, 0, x - s.r);
    if (!loose && (dy > height * 0.3 || dx > Math.max(18, height * 2))) continue;
    const d = dx + dy * 3;
    if (d < bestD) { bestD = d; best = s.span; }
  }
  return best;
}

/** The text position inside a word closest to a point. */
function caretIn(span: HTMLElement, cx: number, cy: number): { node: Node; offset: number } | null {
  const text = [...span.childNodes].find(n => n.nodeType === Node.TEXT_NODE);
  if (!text) return null;
  const len = text.textContent?.length ?? 0;
  const r = span.getBoundingClientRect();
  const x = Math.max(r.left + 0.5, Math.min(r.right - 0.5, cx));
  const hit = document.caretRangeFromPoint?.(x, Math.max(r.top + 1, Math.min(r.bottom - 1, cy)));
  if (hit && hit.startContainer === text) return { node: text, offset: hit.startOffset };
  // Words are stretched to fit their place on the page, so the share of the width is a fair guess.
  if (cx <= r.left) return { node: text, offset: 0 };
  if (cx >= r.right) return { node: text, offset: len };
  return { node: text, offset: Math.round(((x - r.left) / (r.width || 1)) * len) };
}

/** The closest built-in font to the one on the page. */
function familyOf(span: HTMLElement): FontFamily {
  const f = getComputedStyle(span).fontFamily.toLowerCase();
  if (/mono|courier|consolas/.test(f)) return 'courier';
  if (/sans/.test(f)) return 'helvetica';
  if (/serif|times|georgia|garamond|cambria/.test(f)) return 'times';
  return 'helvetica';
}

function sampleColours(v: PageView, x0: number, y0: number, x1: number, y1: number): { bg: string; fg: string } {
  const c = v.canvas;
  if (!c) return { bg: '#ffffff', fg: '#000000' };
  const kx = c.width / parseFloat(v.el.style.width), ky = c.height / parseFloat(v.el.style.height);
  try {
    const ctx = c.getContext('2d')!;
    const data = ctx.getImageData(Math.max(0, x0 * kx), Math.max(0, y0 * ky), Math.max(1, (x1 - x0) * kx), Math.max(1, (y1 - y0) * ky)).data;
    const counts = new Map<number, number>();
    for (let i = 0; i < data.length; i += 4) {
      const key = ((data[i] >> 3) << 10) | ((data[i + 1] >> 3) << 5) | (data[i + 2] >> 3);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 32767;
    const px = (k: number): [number, number, number] => [((k >> 10) & 31) * 8 + 4, ((k >> 5) & 31) * 8 + 4, (k & 31) * 8 + 4];
    const bgRgb = px(top);
    let fgRgb = bgRgb, best = -1;
    for (const k of counts.keys()) {
      const q = px(k);
      const d = Math.abs(q[0] - bgRgb[0]) + Math.abs(q[1] - bgRgb[1]) + Math.abs(q[2] - bgRgb[2]);
      if (d > best) { best = d; fgRgb = q; }
    }
    const hex = (q: number[]) => '#' + q.map(n => Math.min(255, n).toString(16).padStart(2, '0')).join('');
    // Exact black and white are by far the most common, so snap to them when close.
    const snap = (q: [number, number, number]): number[] => (q.every(n => n > 240) ? [255, 255, 255] : q.every(n => n < 24) ? [0, 0, 0] : q);
    return { bg: hex(snap(bgRgb)), fg: hex(snap(fgRgb)) };
  } catch {
    return { bg: '#ffffff', fg: '#000000' };
  }
}

/** A round pointer drawn as a picture: a dark ring with a light edge, so it shows on any page. */
function cursorCircle(d: number, filled: boolean): string {
  const size = Math.ceil(d + 6), c = size / 2, r = d / 2;
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='${size}' height='${size}'>`
    + (filled ? `<circle cx='${c}' cy='${c}' r='${r}' fill='#111' stroke='#fff' stroke-width='1.5'/>`
      : `<circle cx='${c}' cy='${c}' r='${r}' fill='none' stroke='#fff' stroke-width='3'/><circle cx='${c}' cy='${c}' r='${r}' fill='none' stroke='#111' stroke-width='1.2'/>${d > 14 ? `<circle cx='${c}' cy='${c}' r='1' fill='#111'/>` : ''}`)
    + '</svg>';
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") ${Math.round(c)} ${Math.round(c)}, crosshair`;
}

/** The point nearest to where the pointer is that keeps a line straight, at 45° steps. */
function stepped(from: Point, p: Point): Point {
  const turn = Math.round(Math.atan2(p[1] - from[1], p[0] - from[0]) / (Math.PI / 4)) * (Math.PI / 4), length = Math.hypot(p[0] - from[0], p[1] - from[1]);
  return [from[0] + length * Math.cos(turn), from[1] + length * Math.sin(turn)];
}

/** The angle something is dragged to: any tenth of a degree, or in steps of 15°. */
const turnedTo = (degrees: number, steps: boolean) => wholeTurn(steps ? Math.round(degrees / 15) * 15 : Math.round(degrees * 10) / 10);

/** The bend of a curve whose one end moves, turned and stretched with it so the curve keeps its shape. */
function carried(bend: Point, fixed: Point, was: Point, now: Point): Point {
  const ox = was[0] - fixed[0], oy = was[1] - fixed[1], nx = now[0] - fixed[0], ny = now[1] - fixed[1], d = ox * ox + oy * oy || 1;
  const c = (ox * nx + oy * ny) / d, sn = (ox * ny - oy * nx) / d, x = bend[0] - fixed[0], y = bend[1] - fixed[1];
  return [fixed[0] + x * c - y * sn, fixed[1] + x * sn + y * c];
}

/** Evens out a shaky stroke by averaging each point with its neighbours. */
function average(pts: number[]): number[] {
  if (pts.length < 8) return pts;
  const out = [pts[0], pts[1]];
  for (let i = 2; i < pts.length - 2; i += 2) {
    out.push((pts[i - 2] + pts[i] * 2 + pts[i + 2]) / 4, (pts[i - 1] + pts[i + 1] * 2 + pts[i + 3]) / 4);
  }
  out.push(pts[pts.length - 2], pts[pts.length - 1]);
  return out;
}
