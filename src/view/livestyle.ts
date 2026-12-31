// Shows a change on the chosen objects while its control in the formatting bar is still being used. The document
// itself is changed once, when the control is let go.

import { linkEdits, type Edit } from '../core/objects';
import { getSettings } from '../core/settings';
import type { PageRef } from '../core/model';
import type { Session } from '../core/session';
import type { Viewer } from './viewer';

type Make = () => Edit[] | Promise<Edit[]>;

export class LiveStyle {
  /** A control is in use, so the bar must not be drawn again under the hand. */
  active = false;
  /** What the change is shown on, and which of those objects the file itself draws, which is held back meanwhile. */
  private on: { session: Session; page: PageRef; chosen: string; held: Set<string> } | null = null;
  /** The latest change asked for. */
  private make: Make | null = null;
  private frame = 0;
  private busy = false;
  private run = 0;

  constructor(private viewer: Viewer) {}

  /** Shows a change with the next frame. Of several asked for before then, only the last counts. */
  show(make: Make) {
    if (!getSettings().livePreview) return;
    this.check();
    const chosen = this.viewer.selectedAnnots(), { session } = this.viewer;
    if (!chosen || !session) return;
    this.on ??= { session, page: chosen.page, chosen: this.chosen(), held: new Set() };
    this.active = true;
    this.make = make;
    this.ask();
  }

  /** Shows the document as it is again. */
  back() {
    const { on } = this;
    this.stop();
    this.on = null;
    if (!on) return;
    const still = on.page.annots.filter(a => a.ghost && on.held.has(a.id));
    if (still.length) on.session.holdGhosts(on.page, still, false);
    const v = this.viewer.session === on.session ? this.viewer.views.get(on.page.id) : null;
    if (v?.live.size) this.viewer.drawAnnots(v);
  }

  /** The change is now being made for good. What is shown stays until it is, so nothing jumps back for a moment. */
  settle<T>(change: Promise<T>): Promise<T> {
    const { on } = this;
    this.stop();
    return change.finally(() => {
      if (this.on !== on) return;
      // The control may be in use again already.
      if (this.make) this.ask(); else this.back();
    });
  }

  /** Lets go when something else has been chosen or opened since. */
  check() {
    if (this.on && (this.viewer.session !== this.on.session || this.chosen() !== this.on.chosen)) this.back();
  }

  private chosen() { return JSON.stringify([this.viewer.selection, ...this.viewer.extra]); }

  private stop() {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.run++;
    this.make = null;
    this.active = false;
  }

  /** One frame at a time, and never while the one before is still being worked out, as a long note may be. */
  private ask() {
    if (!this.frame && !this.busy) this.frame = requestAnimationFrame(() => { this.frame = 0; void this.draw(); });
  }

  private async draw() {
    this.check();
    const { on, make, run } = this;
    if (!on || !make) return;
    let edits: Edit[] = [];
    this.busy = true;
    // What cannot be drawn is reported when the control is let go.
    try { edits = await make(); } catch { /* The object stays as it was. */ }
    this.busy = false;
    this.check();
    if (run === this.run) this.paint(on.session, on.page, on.held, edits);
    if (this.make && this.make !== make) this.ask();
  }

  private paint(session: Session, page: PageRef, held: Set<string>, edits: Edit[]) {
    const v = this.viewer.views.get(page.id), all = linkEdits(page.annots, edits);
    if (!v || all.some(e => !page.annots.includes(e.before))) return;
    const drawn = all.map(e => e.before).filter(a => a.ghost && !held.has(a.id));
    for (const a of drawn) held.add(a.id);
    if (drawn.length) session.holdGhosts(page, drawn, true);
    this.viewer.preview(v, all.map(e => e.after));
  }
}
